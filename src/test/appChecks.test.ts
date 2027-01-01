import * as assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { runInNewContext } from 'node:vm';
import * as vscode from 'vscode';
import { AppChecks, findLocalCheck } from '../appChecks';
import { LokalyftSidebarProvider, sidebarHtml } from '../sidebar';
import { parseEslintOutput, parseTypescriptOutput } from '../standaloneChecks';

suite('Code checks', () => {
	const output = vscode.window.createOutputChannel('Lokalyft checks test');
	suiteTeardown(() => output.dispose());
	test('finds local tools only within the repository', async () => {
		const root = await mkdtemp(path.join(os.tmpdir(), 'lokalyft-checks-'));
		const app = path.join(root, 'apps', 'web');
		const binary = path.join(root, 'node_modules', '.bin', process.platform === 'win32' ? 'tsc.cmd' : 'tsc');
		try {
			await mkdir(app, { recursive: true });
			await mkdir(path.dirname(binary), { recursive: true });
			await writeFile(binary, '');
			assert.equal(await findLocalCheck(app, root, 'tsc'), binary);
			assert.equal(await findLocalCheck(app, root, 'eslint'), undefined);
			assert.equal(await findLocalCheck(root, `${root}${path.sep}`, 'eslint'), undefined);
			await assert.rejects(findLocalCheck(path.dirname(root), root, 'tsc'), /outside/);
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	});

	test('shows check statuses and the issues from the run', () => {
		const html = sidebarHtml('style', 'source', [], [], [], new Set(), undefined, '', new Map(),
			{ app: 'repo/<app>', checks: [{ name: 'TypeScript', status: 'Skipped: no tsconfig.json' }] },
			[{ file: 'src/<file>.ts', line: 2, message: '<unsafe>', severity: 'Error' }]);
		assert.match(html, /Code Checks/);
		assert.match(html, /Last run:/);
		assert.match(html, /Local/);
		assert.match(html, /<option value="">No enabled apps<\/option>/);
		assert.match(html, /Run TypeScript, ESLint, and Prettier checks using local tools when available, or bundled tools otherwise/);
		assert.doesNotMatch(html, /Open Problems|command:workbench\.actions\.view\.problems/);
		assert.match(html, /repo\/&lt;app&gt;/);
		assert.match(html, /Skipped: no tsconfig\.json/);
		assert.match(html, /Issues found \(1\)/);
		assert.match(html, /src\/&lt;file&gt;\.ts/);
		assert.match(html, /Line 2<\/strong><span>&lt;unsafe&gt;/);
		const initialHtml = sidebarHtml('style', 'source', [], [], [{
			name: 'repo', mainBranch: 'main', url: 'source', packageManager: 'npm',
			apps: [{ name: 'web', directory: '.' }]
		}]);
		assert.match(initialHtml, /No checks run yet\.<\/strong><p>Click Run Checks to inspect your project\./);
		assert.match(initialHtml, /class="view-tile-shell checks-tile-shell">[\s\S]*?data-open-view="checks"[\s\S]*?<\/button><div class="checks-form checks-home-form">/);
		assert.match(initialHtml, /<select id="checks-home-app" aria-label="App to check">[\s\S]*?<option value="repo\/web" selected>web<\/option>/);
		assert.match(initialHtml, /id="run-checks-home-button" href="command:lokalyft\.runChecks\?%5B%22repo%2Fweb%22%5D"/);
		const reportHtml = sidebarHtml('style', 'source', [], [], [{
			name: 'repo', mainBranch: 'main', url: 'source', packageManager: 'npm',
			apps: [{ name: 'web', directory: '.' }]
		}], new Set(), undefined, '', new Map(), { app: 'repo/web', checks: [{ name: 'ESLint', status: 'Completed' }] });
		assert.match(reportHtml, /data-open-view="checks"[\s\S]*?<\/button><div class="checks-form checks-home-form">/);
		assert.match(reportHtml, /<option value="repo\/web" selected>web<\/option>/);
		assert.match(reportHtml, /id="run-checks-home-button" href="command:lokalyft\.runChecks\?%5B%22repo%2Fweb%22%5D"/);
	});

	test('hides the dashboard form description after a scan starts', () => {
		const repositories = [{
			name: 'repo', mainBranch: 'main', url: 'source', packageManager: 'npm' as const,
			apps: [{ name: 'web', directory: '.' }]
		}];
		const render = (status: string, severities: string[]) => sidebarHtml('style', 'source', [], [], repositories,
			new Set(), undefined, '', new Map(), { app: 'repo/web', checks: [{ name: 'ESLint', status }] },
			severities.map(severity => ({ file: 'index.ts', line: 1, message: 'Issue', severity })));
		const dashboard = (html: string) => html.slice(html.indexOf('class="view-tile-shell checks-tile-shell"'), html.indexOf('</nav>'));
		for (const [html, tone] of [
			[render('Completed', []), 'good'],
			[render('Completed', ['Warning']), 'warning'],
			[render('Completed', ['Error']), 'error']
		]) {
			assert.ok(dashboard(html).includes(`checks-tile has-result ${tone}`));
			assert.doesNotMatch(dashboard(html), /checks-tools|Run TypeScript, ESLint, and Prettier/);
			assert.match(dashboard(html), /id="checks-home-app"/);
			assert.match(dashboard(html), /id="run-checks-home-button"/);
			assert.match(html.slice(html.indexOf('data-view="checks"')), /checks-tools[\s\S]*?Run TypeScript, ESLint, and Prettier/);
		}
		const running = render('Running', ['Warning']);
		assert.doesNotMatch(dashboard(running), /checks-tools|Run TypeScript, ESLint, and Prettier/);
		assert.match(running.slice(running.indexOf('data-view="checks"')), /checks-tools[\s\S]*?Run TypeScript, ESLint, and Prettier/);
	});

	test('shows all run issues in the sidebar beyond the previous limit', async () => {
		const root = await mkdtemp(path.join(os.tmpdir(), 'lokalyft-checks-'));
		const config = vscode.Uri.file(path.join(root, 'config.json'));
		const webview = {
			options: {}, html: '', cspSource: 'vscode-resource:',
			asWebviewUri: (uri: vscode.Uri) => uri,
			onDidReceiveMessage: () => new vscode.Disposable(() => {})
		};
		const view = {
			webview, visible: true,
			onDidDispose: () => new vscode.Disposable(() => {}),
			onDidChangeVisibility: () => new vscode.Disposable(() => {})
		};
		try {
			await writeFile(config.fsPath, JSON.stringify({ repositories: [{
				name: 'repo', mainBranch: 'main', url: 'source', packageManager: 'npm', apps: [
					{ name: 'web', directory: '.' }, { name: 'api', directory: '.' }, { name: 'hidden', directory: '.', enabled: false }
				]
			}, {
				name: 'other', mainBranch: 'main', url: 'other-source', packageManager: 'npm', apps: [{ name: 'web', directory: '.' }]
			}] }));
			const uri = vscode.Uri.file(path.join(root, 'problem.ts'));
			const results = Array.from({ length: 25 }, (_, i) => ({
				uri, diagnostic: new vscode.Diagnostic(new vscode.Range(i, 0, i, 1), `Issue ${i + 1}`)
			}));
			const longMessage = 'long diagnostic '.repeat(25);
			results.push({ uri, diagnostic: new vscode.Diagnostic(new vscode.Range(25, 0, 25, 1), longMessage) });
			const provider = new LokalyftSidebarProvider(vscode.Uri.file(root), async () => config, () => new Set(),
				() => new Map(), () => ({ app: 'repo/web', checks: [] }), () => results);
			await provider.resolveWebviewView(view as unknown as vscode.WebviewView);
			assert.match(webview.html, /<option value="repo\/web" selected>repo\/web<\/option>/);
			assert.match(webview.html, /<option value="repo\/api">api<\/option>/);
			assert.match(webview.html, /<option value="other\/web">other\/web<\/option>/);
			assert.doesNotMatch(webview.html, /<option value="repo\/hidden"/);
			assert.match(webview.html, /class="service-button run-service checks-run-button" id="run-checks-button" href="command:lokalyft\.runChecks\?%5B%22repo%2Fweb%22%5D"/);
			assert.match(webview.html, /Issues found \(26\)/);
			for (let i = 1; i <= 25; i++) {
				assert.ok(webview.html.includes(`Line ${i}</strong><span>Issue ${i}</span>`));
			}
			assert.ok(webview.html.includes(longMessage));
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	});

	test('groups diagnostics by file and separates formatting-only files', () => {
		const html = sidebarHtml('style', 'source', [], [], [], new Set(), undefined, '', new Map(),
			{ app: 'repo/app', startedAt: 123456789, checks: [
				{ name: 'TypeScript', status: 'Exited with code 2' },
				{ name: 'Prettier', status: 'Exited with code 1 (bundled)' }
			] }, [
				{ file: 'src/a.ts', line: 2, message: 'bad type', severity: 'Error', source: 'ts' },
				{ file: 'src/a.ts', line: 1, message: 'File is not formatted by Prettier.', severity: 'Warning', source: 'prettier' },
				{ file: 'src/b.ts', line: 1, message: 'File is not formatted by Prettier.', severity: 'Warning', source: 'prettier' },
				{ file: 'src/c.ts', line: 3, message: 'Additional info', severity: 'Info' }
			]);
		assert.doesNotMatch(html, /checks-status/);
		assert.match(html, /data-captured-at="123456789"/);
		assert.match(html, /Issues found \(4\)/);
		assert.match(html, /Errors \(1\)/);
		assert.match(html, /Warnings \(2\)/);
		assert.match(html, /<summary class="checks-diagnostic-summary">/);
		assert.match(html, /class="checks-file-counts"/);
		assert.match(html, /1 error/);
		assert.match(html, /1 warning/);
		assert.match(html, /Formatting only \(1 file\)/);
		assert.match(html, /src\/b\.ts/);
		assert.match(html, /Additional info/);
		assert.doesNotMatch(html, /Format All|Fix All/);
	});

	test('renders score cards and unavailable scores without hiding status', () => {
		const html = sidebarHtml('style', 'source', [], [], [], new Set(), undefined, '', new Map(), {
			app: 'repo/app', checks: [
				{ name: 'TypeScript', status: 'Completed', score: { earned: 3, total: 4 }, previousScore: { earned: 1, total: 2 }, errors: 0, warnings: 0 },
				{ name: 'ESLint', status: 'Exited with code 2', scoreError: 'Invalid <config>' },
				{ name: 'Prettier', status: 'Completed', score: { earned: 1, total: 2 }, warnings: 1 }
			]
		});
		assert.match(html, /75%<\/strong><span class="checks-score-change">\+25 pp/);
		assert.match(html, /value="75" aria-label="TypeScript typed identifiers: 75%"/);
		assert.match(html, /3\/4 typed identifiers/);
		assert.match(html, /Score unavailable: Invalid &lt;config&gt;/);
		assert.match(html, /1\/2 formatted files/);
		assert.match(html, /<p>Exited with code 2<\/p>/);
	});

	test('computes actual scores from checked identifiers and files', async function () {
		this.timeout(30000);
		const app = await realpath(await mkdtemp(path.join(os.tmpdir(), 'lokalyft-score-')));
		const checks = new AppChecks(() => {}, output);
		try {
			await writeFile(path.join(app, 'tsconfig.json'), JSON.stringify({ compilerOptions: { types: [], noImplicitAny: false }, files: ['types.ts'] }));
			await writeFile(path.join(app, 'types.ts'), 'export const typed: number = 1;\nexport const untyped: any = 1;\n');
			await writeFile(path.join(app, 'eslint.config.mjs'), "export default [{ ignores: ['eslint.config.mjs'] }, { files: ['**/*.js'], rules: { 'no-unused-vars': 'error' } }];\n");
			await writeFile(path.join(app, '.prettierignore'), 'eslint.config.mjs\ntsconfig.json\n');
			await writeFile(path.join(app, 'good.js'), 'console.log(1);\n');
			await writeFile(path.join(app, 'bad.js'), 'const unused=1;\n');
			await checks.run('repo/app', app, app);
			const [ts, eslint, prettier] = checks.report!.checks;
			assert.deepEqual(ts.score, { earned: 1, total: 2 });
			assert.deepEqual(eslint.score, { earned: 1, total: 2 });
			assert.deepEqual(prettier.score, { earned: 2, total: 3 });
			assert.equal(await readFile(path.join(app, 'bad.js'), 'utf8'), 'const unused=1;\n');
			await writeFile(path.join(app, 'bad.js'), 'console.log(2);\n');
			await checks.run('repo/app', app, app);
			assert.deepEqual(checks.report?.checks[1].score, { earned: 2, total: 2 });
			assert.deepEqual(checks.report?.checks[1].previousScore, { earned: 1, total: 2 });
			assert.deepEqual(checks.report?.checks[2].score, { earned: 3, total: 3 });
			assert.deepEqual(checks.report?.checks[2].previousScore, { earned: 2, total: 3 });
			await checks.run('repo/other', app, app);
			assert.equal(checks.report?.checks[1].previousScore, undefined);
		} finally {
			checks.dispose();
			await rm(app, { recursive: true, force: true });
		}
	});

	test('filters grouped code check issues and restores the selected filter', async () => {
		const script = await readFile(path.resolve(__dirname, '../../resources/sidebar.js'), 'utf8');
		let state: { checkFilter?: string } = { checkFilter: 'warning' };
		const button = (filter: string) => {
			let click = () => {};
			return {
				dataset: { checkFilter: filter }, pressed: '',
				setAttribute(_name: string, value: string) { this.pressed = value; },
				addEventListener(_name: string, listener: () => void) { click = listener; },
				click() { click(); }
			};
		};
		const all = button('all');
		const error = button('error');
		const warning = button('warning');
		const errorIssue = { dataset: { checkSeverity: 'error' }, hidden: false };
		const warningIssue = { dataset: { checkSeverity: 'warning' }, hidden: false };
		const infoIssue = { dataset: { checkSeverity: 'info' }, hidden: false };
		const group = (issues: typeof errorIssue[]) => ({ hidden: false, querySelectorAll: () => issues });
		const mixed = group([errorIssue, warningIssue]);
		const infoOnly = group([infoIssue]);
		const empty = { hidden: true };
		const toggle = { setAttribute: () => {}, addEventListener: () => {}, dataset: {}, title: '' };
		runInNewContext(script, {
			acquireVsCodeApi: () => ({ getState: () => state, setState: (value: typeof state) => { state = value; } }),
			document: {
				getElementById: (id: string) => id === 'toggle-repositories' ? toggle : null,
				querySelector: () => empty,
				querySelectorAll: (selector: string) => selector === '[data-check-filter]' ? [all, error, warning]
					: selector === '[data-check-group]' ? [mixed, infoOnly] : [],
				addEventListener: () => {}
			}
		});
		assert.equal(warning.pressed, 'true');
		assert.equal(errorIssue.hidden, true);
		assert.equal(warningIssue.hidden, false);
		assert.equal(infoOnly.hidden, true);
		error.click();
		assert.equal(state.checkFilter, 'error');
		assert.equal(warningIssue.hidden, true);
		assert.equal(errorIssue.hidden, false);
		all.click();
		assert.equal(infoOnly.hidden, false);
		assert.equal(infoIssue.hidden, false);
		assert.equal(empty.hidden, true);
	});

	test('skips TypeScript without a configuration and uses bundled tools', async function () {
		this.timeout(30000);
		const root = await mkdtemp(path.join(os.tmpdir(), 'lokalyft-checks-'));
		const binary = path.join(root, 'node_modules', '.bin', process.platform === 'win32' ? 'tsc.cmd' : 'tsc');
		const checks = new AppChecks(() => {}, output);
		try {
			await mkdir(path.dirname(binary), { recursive: true });
			await writeFile(binary, '');
			await writeFile(path.join(root, 'empty.js'), 'console.log("ok");\n');
			await checks.run('repo/app', root, root);
			assert.equal(checks.report?.checks[0].status, 'Skipped: no tsconfig.json in app folder');
			assert.match(checks.report?.checks[1].status ?? '', /^Exited with code 2 \(bundled\)$/);
			assert.equal(checks.report?.checks[1].score, undefined);
			assert.match(checks.report?.checks[1].scoreError ?? '', /complete report/);
			assert.equal(checks.report?.checks[2].status, 'Completed (bundled)');
		} finally {
			checks.dispose();
			await rm(root, { recursive: true, force: true });
		}
	});

	test('runs bundled tools on the selected app without local packages', async function () {
		this.timeout(30000);
		const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'lokalyft-bundled-checks-')));
		const app = path.join(root, 'app');
		const other = path.join(root, 'other');
		const checks = new AppChecks(() => {}, output);
		try {
			await Promise.all([mkdir(app), mkdir(other)]);
			await writeFile(path.join(app, 'tsconfig.json'), JSON.stringify({ compilerOptions: { strict: true, types: [] }, files: ['problem.ts'] }));
			await writeFile(path.join(app, 'eslint.config.mjs'), "export default [{ files: ['**/*.js'], rules: { 'no-unused-vars': 'error' } }];\n");
			await writeFile(path.join(app, 'problem.ts'), 'const value: number = "wrong";\n');
			await writeFile(path.join(app, 'problem.js'), 'const unused=1;\n');
			await writeFile(path.join(other, 'other.js'), 'const ignored=1;\n');
			await checks.run('repo/app', app, root);
			assert.deepEqual(checks.report?.checks.map(check => check.status), [
				'Exited with code 2 (bundled)', 'Exited with code 1 (bundled)', 'Exited with code 1 (bundled)'
			]);
			const issues = checks.results();
			assert.ok(issues.some(({ uri, diagnostic }) => uri.fsPath === path.join(app, 'problem.ts') && diagnostic.source === 'ts'));
			assert.ok(issues.some(({ uri, diagnostic }) => uri.fsPath === path.join(app, 'problem.js') && diagnostic.source === 'eslint'));
			assert.ok(issues.some(({ uri, diagnostic }) => uri.fsPath === path.join(app, 'problem.js') && diagnostic.source === 'prettier'));
			assert.ok(issues.every(({ uri }) => !uri.fsPath.startsWith(other)));
			assert.equal(await readFile(path.join(app, 'problem.js'), 'utf8'), 'const unused=1;\n');
		} finally {
			checks.dispose();
			await rm(root, { recursive: true, force: true });
		}
	});

	test('checks only the selected app with local Prettier and refreshes diagnostics', async () => {
		const root = await mkdtemp(path.join(os.tmpdir(), 'lokalyft-checks-'));
		const first = path.join(root, 'first');
		const second = path.join(root, 'second');
		const bin = path.join(root, 'node_modules', '.bin');
		const packageDir = path.join(root, 'node_modules', 'prettier');
		const binary = path.join(bin, process.platform === 'win32' ? 'prettier.cmd' : 'prettier');
		const script = `#!/usr/bin/env node
const fs = require('node:fs');
if (JSON.stringify(process.argv.slice(2)) !== JSON.stringify(['--list-different', '.', '--no-color'])) process.exit(2);
if (fs.readFileSync('problem.ts', 'utf8') === 'bad') { console.log('problem.ts'); process.exit(1); }
`;
		const checks = new AppChecks(() => {}, output);
		try {
			await Promise.all([mkdir(first), mkdir(second), mkdir(bin, { recursive: true }), mkdir(packageDir, { recursive: true })]);
			await writeFile(path.join(first, 'problem.ts'), 'bad');
			await writeFile(path.join(second, 'problem.ts'), 'good');
			await writeFile(binary, script);
			await chmod(binary, 0o755);
			await writeFile(path.join(packageDir, 'package.json'), JSON.stringify({ bin: { prettier: 'cli.js' } }));
			await writeFile(path.join(packageDir, 'cli.js'), script);
			await checks.run('repo/first', first, root);
			assert.equal(checks.report?.checks[2].status, 'Exited with code 1');
			assert.deepEqual(checks.results().map(({ uri, diagnostic }) => [uri.fsPath, diagnostic.source]), [
				[path.join(first, 'problem.ts'), 'prettier']
			]);
			assert.equal(await readFile(path.join(first, 'problem.ts'), 'utf8'), 'bad');
			await checks.run('repo/second', second, root);
			assert.equal(checks.report?.checks[2].status, 'Completed');
			assert.deepEqual(checks.results(), []);
		} finally {
			checks.dispose();
			await rm(root, { recursive: true, force: true });
		}
	});

	test('keeps errors after multi-line messages and merges repeated results', async function () {
		if (process.platform === 'win32') { this.skip(); return; }
		const app = await mkdtemp(path.join(os.tmpdir(), 'lokalyft-checks-'));
		const bin = path.join(app, 'node_modules', '.bin');
		const file = path.join(app, 'problem.js');
		const checks = new AppChecks(() => {}, output);
		const report = JSON.stringify([{ filePath: file, messages: [
			{ line: 1, column: 1, severity: 1, message: 'First.\nMore detail' },
			{ line: 1, column: 1, severity: 2, message: 'First.\nMore detail' },
			{ line: 1, column: 1, severity: 2, message: 'First.\nMore detail', ruleId: 'other-rule' },
			{ line: 1, column: 5, severity: 2, message: 'First.\nMore detail' },
			{ line: 2, column: 1, severity: 2, message: 'Later' }
		] }]);
		try {
			await mkdir(bin, { recursive: true });
			await writeFile(path.join(app, 'report.json'), report);
			await writeFile(path.join(bin, 'eslint'), '#!/bin/sh\ncat report.json\nexit 1\n');
			await chmod(path.join(bin, 'eslint'), 0o755);
			await checks.run('repo/app', app, app);
			assert.deepEqual(checks.results().filter(({ diagnostic }) => diagnostic.source === 'eslint').map(({ diagnostic }) => [diagnostic.message, diagnostic.severity]), [
				['First.\nMore detail', vscode.DiagnosticSeverity.Error],
				['First.\nMore detail', vscode.DiagnosticSeverity.Error],
				['First.\nMore detail', vscode.DiagnosticSeverity.Error],
				['Later', vscode.DiagnosticSeverity.Error]
			]);
		} finally {
			checks.dispose();
			await rm(app, { recursive: true, force: true });
		}
	});

	test('parses standalone diagnostics and rejects invalid ESLint output', () => {
		const cwd = path.join(os.tmpdir(), 'app');
		const ts = parseTypescriptOutput('src/a.ts(2,3): error TS1234: broken\n  More detail.\nerror TS18003: no inputs\nFound 2 errors.\n', cwd);
		assert.equal(ts.get(path.join(cwd, 'src/a.ts'))?.[0].range.start.line, 1);
		assert.equal(ts.get(path.join(cwd, 'src/a.ts'))?.[0].code, 'TS1234');
		assert.equal(ts.get(path.join(cwd, 'src/a.ts'))?.[0].message, 'broken\n  More detail.');
		assert.equal(ts.get(path.join(cwd, 'tsconfig.json'))?.[0].code, 'TS18003');
		const eslint = parseEslintOutput(JSON.stringify([{ filePath: 'src/a.js', messages: [
			{ line: 3, column: 2, severity: 1, message: 'unused', ruleId: 'rule' }
		] }]), cwd);
		assert.equal(eslint.get(path.join(cwd, 'src/a.js'))?.[0].severity, vscode.DiagnosticSeverity.Warning);
		assert.throws(() => parseEslintOutput('{"bad":true}', cwd), /invalid JSON report/);
	});

	test('checks solution references and ESLint and refreshes their diagnostics', async function () {
		this.timeout(30000);
		const root = path.resolve(__dirname, '../..');
		const app = await mkdtemp(path.join(root, '.lokalyft-check-test-'));
		const first = path.join(app, 'first.ts');
		const second = path.join(app, 'nested', 'second.ts');
		const lintFile = path.join(app, 'problem.js');
		const checks = new AppChecks(() => {}, output);
		try {
			if (!await findLocalCheck(app, root, 'tsc') || !await findLocalCheck(app, root, 'eslint')) {
				this.skip();
				return;
			}
			await mkdir(path.dirname(second));
			await writeFile(first, "export const first: number = 'wrong';\n");
			await writeFile(second, "export const second: boolean = 'wrong';\n");
			await writeFile(lintFile, 'const unused = 1;\n');
			await writeFile(path.join(app, 'tsconfig.json'), JSON.stringify({
				files: [], references: [{ path: './tsconfig.first.json' }, { path: './nested' }, { path: './tsconfig.solution.json' }]
			}));
			await writeFile(path.join(app, 'tsconfig.first.json'), JSON.stringify({
				compilerOptions: { skipLibCheck: true, types: [] }, files: ['first.ts']
			}));
			await writeFile(path.join(app, 'tsconfig.solution.json'), JSON.stringify({
				files: [], references: [{ path: './nested' }]
			}));
			await writeFile(path.join(app, 'nested', 'tsconfig.json'), JSON.stringify({
				compilerOptions: { skipLibCheck: true, types: [] }, files: ['second.ts']
			}));
			await writeFile(path.join(app, 'eslint.config.mjs'), "export default [{ files: ['**/*.js'], rules: { 'no-unused-vars': 'error' } }];\n");
			await checks.run('repo/app', app, root);
			const issues = checks.results();
			assert.ok(issues.some(({ uri, diagnostic }) => uri.fsPath === first && diagnostic.code === 'TS2322'));
			assert.ok(issues.some(({ uri, diagnostic }) => uri.fsPath === second && diagnostic.code === 'TS2322'));
			assert.ok(issues.some(({ uri, diagnostic }) => uri.fsPath === lintFile && diagnostic.code === 'no-unused-vars'));
			assert.equal(issues.filter(({ uri, diagnostic }) => uri.fsPath === second && diagnostic.code === 'TS2322').length, 1);
			assert.ok(checks.report?.checks[0].score, checks.report?.checks[0].scoreError);
			assert.ok(checks.report?.checks.slice(0, 2).every(check => check.status.startsWith('Exited with code')));
			await writeFile(first, 'export const first: number = 1;\n');
			await writeFile(second, 'export const second: boolean = true;\n');
			await writeFile(lintFile, 'console.log(1);\n');
			await checks.run('repo/app', app, root);
			assert.deepEqual(checks.report?.checks.slice(0, 2).map(check => check.status), ['Completed', 'Completed']);
			assert.deepEqual(checks.results().filter(({ diagnostic }) => diagnostic.source !== 'prettier'), []);
		} finally {
			checks.dispose();
			await rm(app, { recursive: true, force: true });
		}
	});

	test('runs standalone checks and publishes diagnostics with installed tools', async function () {
		this.timeout(30000);
		const root = path.resolve(__dirname, '../..');
		const app = await mkdtemp(path.join(root, '.lokalyft-check-test-'));
		const tsFile = path.join(app, 'problem.ts');
		const jsFile = path.join(app, 'problem.js');
		const checks = new AppChecks(() => {}, output);
		try {
			if (!await findLocalCheck(app, root, 'tsc') || !await findLocalCheck(app, root, 'eslint')) {
				this.skip();
				return;
			}
			await writeFile(tsFile, "const value: number = 'wrong';\n");
			await writeFile(jsFile, 'const unused = 1;\n');
			await writeFile(path.join(app, 'tsconfig.json'), JSON.stringify({
				compilerOptions: { strict: true, skipLibCheck: true, types: [] }, files: ['problem.ts']
			}));
			await writeFile(path.join(app, 'eslint.config.mjs'), "export default [{ files: ['**/*.js'], rules: { 'no-unused-vars': 'error' } }];\n");
			await checks.run('repo/app', app, root);
			assert.deepEqual(checks.report?.checks.slice(0, 2).map(check => check.status), ['Exited with code 2', 'Exited with code 1']);
			assert.ok(vscode.languages.getDiagnostics(vscode.Uri.file(tsFile)).some(diagnostic =>
				diagnostic.message.includes("Type 'string' is not assignable")));
			assert.ok(vscode.languages.getDiagnostics(vscode.Uri.file(jsFile)).some(diagnostic =>
				diagnostic.message.includes("'unused' is assigned a value")));
			await writeFile(tsFile, 'const value: number = 1;\n');
			await writeFile(jsFile, 'console.log(1);\n');
			await checks.run('repo/app', app, root);
			assert.deepEqual(checks.report?.checks.slice(0, 2).map(check => check.status), ['Completed', 'Completed']);
			assert.equal(vscode.languages.getDiagnostics(vscode.Uri.file(tsFile)).filter(diagnostic => diagnostic.source === 'ts').length, 0);
			assert.equal(vscode.languages.getDiagnostics(vscode.Uri.file(jsFile)).filter(diagnostic => diagnostic.source === 'eslint').length, 0);
		} finally {
			checks.dispose();
			await rm(app, { recursive: true, force: true });
		}
	});
});
