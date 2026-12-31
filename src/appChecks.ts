import { access } from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { CheckScore, runStandaloneCheck } from './standaloneChecks';

export interface CheckResult {
	name: string;
	status: string;
	score?: CheckScore;
	scoreError?: string;
	previousScore?: CheckScore;
	errors?: number;
	warnings?: number;
}

export interface CheckReport {
	app: string;
	checks: CheckResult[];
	startedAt?: number;
}

async function exists(file: string): Promise<boolean> {
	try {
		await access(file);
		return true;
	} catch (error) {
		if (error instanceof Error && 'code' in error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) {
			return false;
		}
		throw error;
	}
}

export async function findLocalCheck(directory: string, root: string, name: 'tsc' | 'eslint' | 'prettier'): Promise<string | undefined> {
	const relative = path.relative(root, directory);
	if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
		throw new Error('App folder is outside its repository.');
	}
	let current = directory;
	while (true) {
		const binary = path.join(current, 'node_modules', '.bin', process.platform === 'win32' ? `${name}.cmd` : name);
		if (await exists(binary)) { return binary; }
		if (!path.relative(root, current)) { return; }
		current = path.dirname(current);
	}
}

export class AppChecks implements vscode.Disposable {
	report?: CheckReport;
	private readonly typescriptDiagnostics = vscode.languages.createDiagnosticCollection('lokalyft-typescript');
	private readonly eslintDiagnostics = vscode.languages.createDiagnosticCollection('lokalyft-eslint');
	private readonly prettierDiagnostics = vscode.languages.createDiagnosticCollection('lokalyft-prettier');
	private readonly previousScores = new Map<string, Map<string, CheckScore>>();
	private running = false;

	constructor(private readonly changed: () => void, private readonly output: vscode.OutputChannel,
		private readonly extensionRoot = path.resolve(__dirname, '..')) {}

	/** Results of the last run, with repeated diagnostics merged. */
	results(): { uri: vscode.Uri; diagnostic: vscode.Diagnostic }[] {
		const merged = new Map<string, { uri: vscode.Uri; diagnostic: vscode.Diagnostic }>();
		for (const collection of [this.typescriptDiagnostics, this.eslintDiagnostics, this.prettierDiagnostics]) {
			collection.forEach((uri, entries) => {
				for (const diagnostic of entries) {
					const key = JSON.stringify([uri.toString(), diagnostic.range.start.line, diagnostic.range.start.character,
						diagnostic.source, diagnostic.code, diagnostic.message]);
					const existing = merged.get(key);
					if (!existing || diagnostic.severity < existing.diagnostic.severity) {
						merged.set(key, { uri, diagnostic });
					}
				}
			});
		}
		return [...merged.values()];
	}

	async run(app: string, directory: string, root: string): Promise<void> {
		if (this.running) {
			throw new Error('Checks are already running. Wait for them to finish before starting another run.');
		}
		this.running = true;
		try {
			const [tsc, eslint, prettier, hasConfig] = await Promise.all([
				findLocalCheck(directory, root, 'tsc'),
				findLocalCheck(directory, root, 'eslint'),
				findLocalCheck(directory, root, 'prettier'),
				exists(path.join(directory, 'tsconfig.json'))
			]);
			const bundledRoot = path.join(this.extensionRoot, 'dist', 'check-tools', 'node_modules');
			const tools = [
				{ binary: tsc ?? path.join(bundledRoot, 'typescript', 'bin', 'tsc'), bundled: !tsc },
				{ binary: eslint ?? path.join(bundledRoot, 'eslint', 'bin', 'eslint.js'), bundled: !eslint },
				{ binary: prettier ?? path.join(bundledRoot, 'prettier', 'bin', 'prettier.cjs'), bundled: !prettier }
			];
			const checks: CheckResult[] = [
				{ name: 'TypeScript', status: !hasConfig ? 'Skipped: no tsconfig.json in app folder' : 'Starting' },
				{ name: 'ESLint', status: 'Starting' },
				{ name: 'Prettier', status: 'Starting' }
			];
			const previous = this.previousScores.get(app);
			for (const check of checks) { check.previousScore = previous?.get(check.name); }
			this.report = { app, checks, startedAt: Date.now() };
			this.typescriptDiagnostics.clear();
			this.eslintDiagnostics.clear();
			this.prettierDiagnostics.clear();
			this.changed();
			const candidates = [
				hasConfig ? { name: 'TypeScript' as const, ...tools[0], result: checks[0], collection: this.typescriptDiagnostics } : undefined,
				{ name: 'ESLint' as const, ...tools[1], result: checks[1], collection: this.eslintDiagnostics },
				{ name: 'Prettier' as const, ...tools[2], result: checks[2], collection: this.prettierDiagnostics }
			];
			if (candidates.some(Boolean)) { this.output.show(true); }
			await Promise.all(candidates.map(async check => {
				if (!check) { return; }
				const source = check.bundled ? ' (bundled)' : '';
				check.result.status = `Running${source}`;
				this.changed();
				try {
					const result = await runStandaloneCheck(check.name, check.binary, directory, this.output, check.collection, check.bundled, this.extensionRoot);
					check.result.score = result.score;
					check.result.scoreError = result.scoreError;
					const diagnostics = this.results().filter(item =>
						item.diagnostic.source === (check.name === 'TypeScript' ? 'ts' : check.name.toLowerCase()));
					check.result.errors = diagnostics.filter(item => item.diagnostic.severity === vscode.DiagnosticSeverity.Error).length;
					check.result.warnings = diagnostics.filter(item => item.diagnostic.severity === vscode.DiagnosticSeverity.Warning).length;
					check.result.status = `${result.code === 0 ? 'Completed' : `Exited with code ${result.code}`}${source}`;
				} catch (error) {
					check.result.status = `Check failed${source}: ${error instanceof Error ? error.message : String(error)}`;
					this.output.appendLine(check.result.status);
					this.output.show(true);
				} finally {
					this.changed();
				}
			}));
			this.previousScores.set(app, new Map(checks.filter(check => check.score).map(check => [check.name, check.score!])));
		} finally {
			this.running = false;
		}
	}

	dispose(): void {
		this.typescriptDiagnostics.dispose();
		this.eslintDiagnostics.dispose();
		this.prettierDiagnostics.dispose();
	}
}
