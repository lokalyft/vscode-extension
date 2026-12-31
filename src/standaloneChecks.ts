import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';

type DiagnosticMap = Map<string, vscode.Diagnostic[]>;

export interface CheckScore {
	earned: number;
	total: number;
}

export interface StandaloneResult {
	code: number;
	score?: CheckScore;
	scoreError?: string;
}

function addDiagnostic(diagnostics: DiagnosticMap, file: string, line: number, column: number, severity: vscode.DiagnosticSeverity, message: string, source: string, code?: string | number): void {
	const position = new vscode.Position(Math.max(0, line - 1), Math.max(0, column - 1));
	const diagnostic = new vscode.Diagnostic(new vscode.Range(position, position), message, severity);
	diagnostic.source = source;
	diagnostic.code = code;
	const entries = diagnostics.get(file) ?? [];
	entries.push(diagnostic);
	diagnostics.set(file, entries);
}

export function parseTypescriptOutput(output: string, cwd: string, config = path.join(cwd, 'tsconfig.json')): DiagnosticMap {
	const diagnostics: DiagnosticMap = new Map();
	let previous: vscode.Diagnostic | undefined;
	for (const line of output.split(/\r?\n/)) {
		const match = /^(?:(.*)\((\d+),(\d+)\): )?(error|warning) (TS\d+): (.+)$/.exec(line);
		if (match) {
			const file = match[1] ? path.resolve(cwd, match[1]) : config;
			addDiagnostic(diagnostics, file, Number(match[2] ?? 1), Number(match[3] ?? 1),
				match[4] === 'error' ? vscode.DiagnosticSeverity.Error : vscode.DiagnosticSeverity.Warning, match[6], 'ts', match[5]);
			previous = diagnostics.get(file)?.at(-1);
		} else if (previous && /^\s+\S/.test(line)) {
			previous.message += `\n${line}`;
		} else {
			previous = undefined;
		}
	}
	return diagnostics;
}

export function parseEslintOutput(output: string, cwd: string): DiagnosticMap {
	const results: unknown = JSON.parse(output);
	if (!Array.isArray(results)) { throw new Error('ESLint returned an invalid JSON report.'); }
	const diagnostics: DiagnosticMap = new Map();
	for (const result of results) {
		if (!result || typeof result !== 'object' || typeof result.filePath !== 'string' || !Array.isArray(result.messages)) {
			throw new Error('ESLint returned an invalid file report.');
		}
		for (const message of result.messages) {
			if (!message || typeof message !== 'object' || typeof message.message !== 'string' ||
				(message.severity !== 1 && message.severity !== 2)) {
				throw new Error('ESLint returned an invalid diagnostic.');
			}
			const line = typeof message.line === 'number' && Number.isSafeInteger(message.line) ? message.line : 1;
			const column = typeof message.column === 'number' && Number.isSafeInteger(message.column) ? message.column : 1;
			addDiagnostic(diagnostics, path.resolve(cwd, result.filePath), line, column,
				message.severity === 2 ? vscode.DiagnosticSeverity.Error : vscode.DiagnosticSeverity.Warning,
				message.message, 'eslint', typeof message.ruleId === 'string' ? message.ruleId : undefined);
		}
	}
	return diagnostics;
}

async function executeCheck(name: 'TypeScript' | 'ESLint' | 'Prettier', binary: string, directory: string, args: string[], bundled: boolean): Promise<{ stdout: string; stderr: string; code: number }> {
	let command = binary;
	if (bundled) {
		args.unshift(binary);
		command = 'node';
	} else if (process.platform === 'win32') {
		const packageRoot = path.dirname(path.dirname(binary));
		if (name === 'Prettier') {
			const prettierRoot = path.join(packageRoot, 'prettier');
			const manifest: unknown = JSON.parse(await readFile(path.join(prettierRoot, 'package.json'), 'utf8'));
			if (!manifest || typeof manifest !== 'object' || !('bin' in manifest)) {
				throw new Error('Prettier has an invalid package manifest.');
			}
			const bin: unknown = manifest.bin;
			const entry = typeof bin === 'string' ? bin : bin && typeof bin === 'object' && 'prettier' in bin ? bin.prettier : undefined;
			if (typeof entry !== 'string' || !entry) { throw new Error('Prettier has no executable in its package manifest.'); }
			args.unshift(path.resolve(prettierRoot, entry));
		} else {
			args.unshift(path.join(packageRoot, name === 'TypeScript' ? 'typescript/bin/tsc' : 'eslint/bin/eslint.js'));
		}
		command = 'node';
	}
	return new Promise((resolve, reject) => {
		execFile(command, args, { cwd: directory, maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
			if (error && typeof error.code !== 'number') {
				reject(new Error(`${name} could not run: ${error.message}`));
				return;
			}
			resolve({ stdout, stderr, code: typeof error?.code === 'number' ? error.code : 0 });
		});
	});
}

async function runTypescriptChecks(binary: string, directory: string, output: vscode.OutputChannel, bundled: boolean): Promise<{ code: number; diagnostics: DiagnosticMap; configs: string[]; configsValid: boolean }> {
	const diagnostics: DiagnosticMap = new Map();
	const pending = [path.join(directory, 'tsconfig.json')];
	const visited = new Set<string>();
	let code = 0;
	let configsValid = true;
	while (pending.length) {
		const config = pending.pop()!;
		if (visited.has(config)) { continue; }
		visited.add(config);
		const resolved = await executeCheck('TypeScript', binary, directory, ['--showConfig', '--project', config], bundled);
		if (resolved.code === 0) {
			const parsed: unknown = JSON.parse(resolved.stdout);
			if (!parsed || typeof parsed !== 'object' || ('references' in parsed && !Array.isArray(parsed.references))) {
				throw new Error(`TypeScript returned an invalid configuration for ${config}.`);
			}
			if ('references' in parsed && Array.isArray(parsed.references)) {
				for (const reference of parsed.references) {
					if (!reference || typeof reference !== 'object' || typeof reference.path !== 'string') {
						throw new Error(`TypeScript returned an invalid project reference for ${config}.`);
					}
					const target = path.resolve(path.dirname(config), reference.path);
					pending.push(target.toLowerCase().endsWith('.json') ? target : path.join(target, 'tsconfig.json'));
				}
			}
		} else {
			configsValid = false;
			output.appendLine(`Could not resolve TypeScript configuration ${config}:`);
			if (resolved.stdout) { output.appendLine(resolved.stdout); }
			if (resolved.stderr) { output.appendLine(resolved.stderr); }
		}
		const result = await executeCheck('TypeScript', binary, directory, ['--noEmit', '--pretty', 'false', '--locale', 'en', '--project', config], bundled);
		output.appendLine(`\nTypeScript check in ${config} (exit code ${result.code})`);
		if (result.stderr) { output.appendLine(result.stderr); }
		if (result.stdout) { output.appendLine(result.stdout); }
		code ||= result.code || resolved.code;
		for (const [file, entries] of parseTypescriptOutput(result.stdout, directory, config)) {
			diagnostics.set(file, [...(diagnostics.get(file) ?? []), ...entries]);
		}
	}
	return { code, diagnostics, configs: [...visited], configsValid };
}

async function typeCoverage(configs: string[], directory: string, extensionRoot: string): Promise<CheckScore> {
	const worker = path.join(extensionRoot, 'resources', 'typeCoverage.js');
	const core = path.join(extensionRoot, 'dist', 'check-tools', 'node_modules', 'type-coverage-core');
	const result = await new Promise<string>((resolve, reject) => {
		execFile('node', [worker, core, JSON.stringify(configs)], { cwd: directory, maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
			if (error) { reject(new Error(stderr.trim() || error.message)); return; }
			resolve(stdout);
		});
	});
	const parsed: unknown = JSON.parse(result);
	if (!parsed || typeof parsed !== 'object' || !('correctCount' in parsed) || !('totalCount' in parsed) ||
		typeof parsed.correctCount !== 'number' || typeof parsed.totalCount !== 'number' ||
		!Number.isSafeInteger(parsed.correctCount) || !Number.isSafeInteger(parsed.totalCount) ||
		parsed.totalCount <= 0 || parsed.correctCount < 0 || parsed.correctCount > parsed.totalCount) {
		throw new Error('Type coverage returned no valid measured identifiers.');
	}
	return { earned: parsed.correctCount, total: parsed.totalCount };
}

async function measureScore(name: string, output: vscode.OutputChannel, measure: () => Promise<CheckScore>): Promise<Pick<StandaloneResult, 'score' | 'scoreError'>> {
	try {
		return { score: await measure() };
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		output.appendLine(`${name} score unavailable: ${message}`);
		return { scoreError: message };
	}
}

export async function runStandaloneCheck(
	name: 'TypeScript' | 'ESLint' | 'Prettier', binary: string, directory: string, output: vscode.OutputChannel,
	collection: vscode.DiagnosticCollection, bundled = false, extensionRoot = path.resolve(__dirname, '..')
): Promise<StandaloneResult> {
	if (name === 'TypeScript') {
		const result = await runTypescriptChecks(binary, directory, output, bundled);
		collection.set([...result.diagnostics].map(([file, entries]) => [vscode.Uri.file(file), entries]));
		const score = await measureScore(name, output, async () => {
			if (!result.configsValid) { throw new Error('TypeScript configuration could not be resolved.'); }
			return typeCoverage(result.configs, directory, extensionRoot);
		});
		return { code: result.code, ...score };
	}
	if (name === 'Prettier') {
		const result = await executeCheck(name, binary, directory, ['--list-different', '.', '--no-color'], bundled);
		output.appendLine(`\nPrettier check in ${directory} (exit code ${result.code})`);
		if (result.stdout) { output.appendLine(result.stdout); }
		if (result.stderr) { output.appendLine(result.stderr); }
		const diagnostics: DiagnosticMap = new Map();
		for (const file of result.stdout.split(/\r?\n/)) {
			if (file) {
				addDiagnostic(diagnostics, path.resolve(directory, file), 1, 1, vscode.DiagnosticSeverity.Warning,
					'File is not formatted by Prettier.', 'prettier');
			}
		}
		collection.set([...diagnostics].map(([file, entries]) => [vscode.Uri.file(file), entries]));
		const score = await measureScore(name, output, async () => {
			if (result.code > 1) { throw new Error('Prettier did not complete successfully.'); }
			const checked = await executeCheck(name, binary, directory, ['--debug-check', '.', '--no-color'], bundled);
			if (checked.code !== 0) { throw new Error(checked.stderr.trim() || `Prettier file enumeration exited with code ${checked.code}.`); }
			const files = new Set(checked.stdout.split(/\r?\n/).filter(Boolean).map(file => path.resolve(directory, file)));
			if (!files.size || [...diagnostics.keys()].some(file => !files.has(file))) {
				throw new Error('Prettier did not provide a complete list of checked files.');
			}
			return { earned: files.size - diagnostics.size, total: files.size };
		});
		return { code: result.code, ...score };
	}
	const result = await executeCheck(name, binary, directory, ['.', '--format', 'json', '--no-color'], bundled);
	output.appendLine(`\n${name} check in ${directory} (exit code ${result.code})`);
	if (result.stderr) { output.appendLine(result.stderr); }
	if (result.code === 0 && !result.stdout.trim()) {
		throw new Error('ESLint returned an empty JSON report.');
	}
	let diagnostics: DiagnosticMap;
	try {
		diagnostics = result.stdout.trim() ? parseEslintOutput(result.stdout, directory) : new Map();
	} catch (error) {
		output.appendLine(result.stdout);
		throw error;
	}
	for (const [file, entries] of diagnostics) {
		for (const { range, severity, message, code } of entries) {
			const level = severity === vscode.DiagnosticSeverity.Error ? 'error' : 'warning';
			output.appendLine(`${file}:${range.start.line + 1}:${range.start.character + 1} ${level} ${message}${code ? ` (${code})` : ''}`);
		}
	}
	collection.set([...diagnostics].map(([file, entries]) => [vscode.Uri.file(file), entries]));
	const score = await measureScore(name, output, async () => {
		if (result.code > 1 || !result.stdout.trim()) { throw new Error('ESLint did not produce a complete report.'); }
		const files: unknown = JSON.parse(result.stdout);
		if (!Array.isArray(files) || !files.length) { throw new Error('ESLint reported no checked files.'); }
		return { earned: files.filter(file => file.messages.length === 0).length, total: files.length };
	});
	return { code: result.code, ...score };
}
