import * as assert from 'assert';
import * as vscode from 'vscode';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { runInNewContext } from 'node:vm';
import { promptFoundRepositories, promptRepository, selectRepositoryFolder } from '../addRepository';
import { AppRun } from '../appLogs';
import { promptAppRunSettings } from '../appRunSettings';
import { downloadConfiguration, importConfiguration, promptHostApp } from '../extension';
import { parseConfig } from '../repositories';
import { configurationState, LokalyftSidebarProvider, setupHtml, sidebarHtml } from '../sidebar';

suite('Extension Test Suite', () => {
	vscode.window.showInformationMessage('Start all tests.');

	test('Actions title gear menu provides setup and configuration commands', () => {
		const extension = vscode.extensions.getExtension('lokalyft.lokalyft');
		assert.ok(extension);
		const contributes = extension.packageJSON.contributes;
		assert.deepStrictEqual(contributes.submenus.find((menu: { id: string }) => menu.id === 'lokalyft.setupAndConfig'), {
			id: 'lokalyft.setupAndConfig',
			label: 'Setup and Configuration',
			icon: '$(gear)'
		});
		assert.deepStrictEqual(contributes.menus['view/title'], [{
			submenu: 'lokalyft.setupAndConfig',
			when: 'view == lokalyft.actions',
			group: 'navigation'
		}]);
		assert.deepStrictEqual(contributes.menus['lokalyft.setupAndConfig'], [
			{ command: 'lokalyft.addRepository', group: '1_setup@1' },
			{ command: 'lokalyft.findRepositories', group: '1_setup@2' },
			{ command: 'lokalyft.setupRepositories', group: '1_setup@3' },
			{ command: 'lokalyft.openConfiguration', group: '2_config@1' },
			{ command: 'lokalyft.downloadConfiguration', group: '2_config@2' },
			{ command: 'lokalyft.importConfiguration', group: '2_config@3' }
		]);
		assert.ok(contributes.commands.some((command: { command: string }) => command.command === 'lokalyft.downloadConfiguration'));
		assert.ok(contributes.commands.some((command: { command: string }) => command.command === 'lokalyft.importConfiguration'));
	});

	test('imports only validated, reviewed, unchanged configuration after confirmation', async () => {
		const temp = await mkdtemp(path.join(os.tmpdir(), 'lokalyft-import-test-'));
		const source = vscode.Uri.file(path.join(temp, 'source.json'));
		const destination = vscode.Uri.file(path.join(temp, 'current.json'));
		const current = Buffer.from('{"repositories":[]}\n');
		const incoming = Buffer.from(JSON.stringify({ custom: 'preserved', repositories: [{
			name: 'repo', directory: temp, mainBranch: 'main', url: 'source', packageManager: 'npm', apps: [{ name: 'web', directory: '.' }]
		}] }));
		let previews = 0;
		let confirmations = 0;
		const prompts = {
			select: async (options: vscode.OpenDialogOptions) => {
				assert.strictEqual(options.defaultUri?.toString(), vscode.Uri.file(os.homedir()).toString());
				return [source];
			},
			preview: async (uri: vscode.Uri) => { assert.strictEqual(uri.toString(), source.toString()); previews++; },
			confirm: async () => { confirmations++; return 'Import Configuration'; }
		};
		try {
			await vscode.workspace.fs.writeFile(destination, current);
			await vscode.workspace.fs.writeFile(source, incoming);
			assert.strictEqual(await importConfiguration(destination, { ...prompts, select: async () => undefined }), undefined);
			assert.strictEqual(await importConfiguration(destination, { ...prompts, confirm: async () => undefined }), undefined);
			assert.deepStrictEqual(await vscode.workspace.fs.readFile(destination), current);
			await vscode.workspace.fs.writeFile(source, Buffer.from('{"repositories":[{}]}'));
			await assert.rejects(importConfiguration(destination, prompts), /Invalid configuration/);
			await vscode.workspace.fs.writeFile(source, Buffer.from('{'));
			await assert.rejects(importConfiguration(destination, prompts), /valid JSON/);
			await vscode.workspace.fs.writeFile(source, incoming);
			await assert.rejects(importConfiguration(destination, { ...prompts, confirm: async () => {
				await vscode.workspace.fs.writeFile(destination, Buffer.from('{}'));
				return 'Import Configuration';
			} }), /changed during import/);
			await vscode.workspace.fs.writeFile(destination, current);
			await assert.rejects(importConfiguration(destination, { ...prompts, confirm: async () => {
				await vscode.workspace.fs.writeFile(source, Buffer.from('{}'));
				return 'Import Configuration';
			} }), /changed during import/);
			await vscode.workspace.fs.writeFile(source, incoming);
			await assert.rejects(importConfiguration(destination, { ...prompts, select: async () => [destination] }), /other than/);
			const document = await vscode.workspace.openTextDocument(destination);
			const edit = new vscode.WorkspaceEdit();
			edit.insert(destination, new vscode.Position(0, 0), ' ');
			assert.ok(await vscode.workspace.applyEdit(edit));
			await assert.rejects(importConfiguration(destination, prompts), /Save or discard/);
			assert.ok(await document.save());
			await vscode.workspace.fs.writeFile(destination, current);
			assert.deepStrictEqual(await importConfiguration(destination, prompts), { removedDirectories: [], pendingRepositories: [] });
			assert.deepStrictEqual(await vscode.workspace.fs.readFile(destination), incoming);
			assert.ok(previews >= 4);
			assert.strictEqual(confirmations, 1);
		} finally {
			await rm(temp, { recursive: true, force: true });
		}
	});

	test('import removes invalid local folders and reports them before confirmation', async () => {
		const temp = await mkdtemp(path.join(os.tmpdir(), 'lokalyft-import-paths-'));
		const source = vscode.Uri.file(path.join(temp, 'source.json'));
		const destination = vscode.Uri.file(path.join(temp, 'current.json'));
		const valid = path.join(temp, 'valid');
		const file = path.join(temp, 'not-a-folder');
		const missing = path.join(temp, 'missing');
		const repo = { mainBranch: 'main', url: 'source', packageManager: 'npm', apps: [{ name: 'web', directory: 'apps/web' }] };
		try {
			await mkdir(valid);
			await writeFile(file, 'file');
			await vscode.workspace.fs.writeFile(destination, Buffer.from('{}'));
			await vscode.workspace.fs.writeFile(source, Buffer.from(JSON.stringify({
				custom: 'preserved', repositoryDirectory: missing, repositories: [
					{ ...repo, name: 'valid', directory: valid },
					{ ...repo, name: 'missing', directory: missing },
					{ ...repo, name: 'file', directory: file },
					{ ...repo, name: 'relative', directory: 'relative/path' },
					{ ...repo, name: 'empty', directory: '' }
				]
			})));
			const expected = [`Repository root: ${missing}`, `missing: ${missing}`, `file: ${file}`, 'relative: relative/path'];
			const result = await importConfiguration(destination, {
				select: async () => [source],
				preview: async () => {},
				confirm: async (removed, pending) => {
					assert.deepStrictEqual(removed, expected);
					assert.deepStrictEqual(pending, ['missing', 'file', 'relative', 'empty']);
					return 'Import Configuration';
				}
			});
			assert.deepStrictEqual(result?.removedDirectories, expected);
			assert.deepStrictEqual(result?.pendingRepositories, ['missing', 'file', 'relative', 'empty']);
			const saved = JSON.parse(Buffer.from(await vscode.workspace.fs.readFile(destination)).toString());
			assert.strictEqual(saved.custom, 'preserved');
			assert.ok(!('repositoryDirectory' in saved));
			assert.strictEqual(saved.repositories[0].directory, valid);
			assert.strictEqual(saved.repositories[0].pendingDiscovery, undefined);
			for (const repository of saved.repositories.slice(1, 4)) {
				assert.ok(!('directory' in repository));
				assert.strictEqual(repository.apps[0].directory, 'apps/web');
				assert.strictEqual(repository.pendingDiscovery, true);
			}
			assert.strictEqual(saved.repositories[4].directory, '');
			assert.strictEqual(saved.repositories[4].pendingDiscovery, true);
		} finally {
			await rm(temp, { recursive: true, force: true });
		}
	});

	test('import checks repository folders derived from the shared root', async () => {
		const temp = await mkdtemp(path.join(os.tmpdir(), 'lokalyft-import-root-'));
		const source = vscode.Uri.file(path.join(temp, 'source.json'));
		const destination = vscode.Uri.file(path.join(temp, 'current.json'));
		const repo = { mainBranch: 'main', url: 'source', packageManager: 'npm', apps: [{ name: 'web', directory: '.' }] };
		try {
			await mkdir(path.join(temp, 'present'));
			await vscode.workspace.fs.writeFile(destination, Buffer.from('{}'));
			await vscode.workspace.fs.writeFile(source, Buffer.from(JSON.stringify({ repositoryDirectory: temp, repositories: [
				{ ...repo, name: 'present' },
				{ ...repo, name: 'absent' },
				{ ...repo, name: 'pending', pendingDiscovery: true },
				{ ...repo, name: 'override', directory: temp }
			] })));
			const result = await importConfiguration(destination, {
				select: async () => [source], preview: async () => {},
				confirm: async (_removed, pending) => { assert.deepStrictEqual(pending, ['absent']); return 'Import Configuration'; }
			});
			assert.deepStrictEqual(result?.pendingRepositories, ['absent']);
			const repos = parseConfig(Buffer.from(await vscode.workspace.fs.readFile(destination)).toString()).repositories;
			assert.strictEqual(repos[0].pendingDiscovery, undefined);
			assert.strictEqual(repos[1].pendingDiscovery, true);
			assert.strictEqual(repos[2].pendingDiscovery, true);
			assert.strictEqual(repos[3].pendingDiscovery, undefined);
		} finally {
			await rm(temp, { recursive: true, force: true });
		}
	});

	test('downloads the saved configuration, supports cancellation, and protects the source', async () => {
		const temp = await mkdtemp(path.join(os.tmpdir(), 'lokalyft-download-test-'));
		const source = vscode.Uri.file(path.join(temp, 'source.json'));
		const destination = vscode.Uri.file(path.join(temp, 'copy.json'));
		const contents = Buffer.from('{\n  "repositories": [],\n  "custom": true\n}\n');
		try {
			await vscode.workspace.fs.writeFile(source, contents);
			const result = await downloadConfiguration(source, async options => {
				assert.ok(options.defaultUri?.path.endsWith('/.lokalyft.config.json'));
				return destination;
			});
			assert.strictEqual(result?.toString(), destination.toString());
			assert.deepStrictEqual(await vscode.workspace.fs.readFile(destination), contents);
			assert.strictEqual(await downloadConfiguration(source, async () => undefined), undefined);
			await assert.rejects(downloadConfiguration(source, async () => source), /different destination/);
			assert.deepStrictEqual(await vscode.workspace.fs.readFile(source), contents);
			await assert.rejects(downloadConfiguration(source, async () => vscode.Uri.file(temp)));
			const document = await vscode.workspace.openTextDocument(source);
			const edit = new vscode.WorkspaceEdit();
			edit.insert(source, new vscode.Position(0, 0), ' ');
			await assert.rejects(downloadConfiguration(source, async () => {
				assert.ok(await vscode.workspace.applyEdit(edit));
				return destination;
			}), /Save the Lokalyft configuration/);
			await assert.rejects(downloadConfiguration(source, async () => destination), /Save the Lokalyft configuration/);
			assert.deepStrictEqual(await vscode.workspace.fs.readFile(destination), contents);
			assert.ok(await document.save());
		} finally {
			await rm(temp, { recursive: true, force: true });
		}
	});

	test('Actions view provides run and stop all controls', () => {
		const html = sidebarHtml('vscode-resource:/sidebar.css', 'vscode-resource:');
		assert.match(html, /<section class="view" data-view="services" aria-label="App Services" hidden>\s*<button[^>]*data-open-view="home">[\s\S]*?Back<\/button>[\s\S]*?class="service-content"[\s\S]*?Run All[\s\S]*?Stop All[\s\S]*?<\/section>/);
		assert.match(html, /<div class="services-header-content">\s*<svg class="panel-header-icon"[^>]*aria-hidden="true">[\s\S]*?<\/svg><h2>App Services <span>\(0\)<\/span><\/h2>\s*<span class="service-status">Idle &middot; 0\/0 Running<\/span>\s*<\/div>/);
		assert.match(html, /href="command:lokalyft.runApps"[^>]*>.*Run All<\/a>/);
		assert.match(html, /<span class="service-button disabled" aria-disabled="true">.*Stop All<\/span>/);
		assert.match(html, /<button class="service-button icon-action expand-all-service" id="toggle-repositories" type="button" aria-label="Collapse All" title="Collapse All" disabled><svg/);
		assert.ok(!html.includes('href="command:lokalyft.stopApps"'));
		assert.ok(html.includes('No app services configured.'));
		const active = sidebarHtml('style', 'source', [], [], [], new Set(['repo/web']));
		assert.match(active, /href="command:lokalyft.stopApps"[^>]*>.*Stop All<\/a>/);
		assert.match(active, /<\/button>\s*<a class="service-button icon-action stop-service tile-service-action" href="command:lokalyft.stopApps" aria-label="Stop All" title="Stop All"><svg/);
	});

	test('main view tiles summarize each section', () => {
		const empty = sidebarHtml('style', 'source');
		assert.match(empty, /data-open-view="services">[\s\S]*?<\/button>\s*<a class="service-button icon-action run-service tile-service-action" href="command:lokalyft.runApps" aria-label="Run All" title="Run All"><svg/);
		const repositoryTile = (html: string) => {
			const match = /<button[^>]*data-open-view="repositories">[\s\S]*?<\/button>/.exec(html);
			assert.ok(match);
			return match[0];
		};
		assert.doesNotMatch(repositoryTile(empty), /view-tile-stats/);
		const withPending = repositoryTile(sidebarHtml('style', 'source', ['ready'], ['new']));
		assert.doesNotMatch(withPending, /view-tile-stats/);
		assert.match(withPending, /1 cloned &bull; 1 pending/);
		assert.match(withPending, /1 awaiting cloning &bull; 1 repository ready to use/);
		assert.match(empty, /<b>--<\/b> <span>Log errors<\/span>/);
		assert.doesNotMatch(empty, /view-tile-detail">No checks run yet</);
		assert.doesNotMatch(empty, /view-tile-detail">No audit run yet</);
		assert.match(empty, /class="view-tile checks-tile"/);
		assert.match(empty, /class="view-tile audit-tile"/);
		const html = sidebarHtml('style', 'source', [], [], [], new Set(), undefined, '', new Map(),
			{ app: 'repo/web', checks: [{ name: 'ESLint', status: 'Completed', score: { earned: 1, total: 3 } }] }, [],
			{ app: 'repo/web', packageManager: 'pnpm', startedAt: 0, status: 'completed', advisories: [
				{ name: 'dep', severity: 'high', title: '', versions: [], paths: [], cves: [] }
			] });
		assert.match(html, /class="view-tile checks-tile has-result good"/);
		assert.match(html, /class="view-tile audit-tile has-result error"/);
		assert.match(html, /view-tile-stat tool eslint"><b>33\.33%<\/b> <span>ESLint<\/span><progress max="3" value="1" aria-label="ESLint: 33\.33%"/);
		assert.match(html, /view-tile-stat error"><b>1<\/b> <span>High<\/span>/);
		assert.match(html, /view-tile-detail">repo\/web &bull; pnpm &bull; <time/);
		assert.match(empty, /href="command:lokalyft.setHostApp">Configure Host<\/a>/);
	});

	test('distinguishes empty, configured and invalid configurations', () => {
		for (const contents of ['', '  ', '{}', '{"repositories":[]}']) {
			assert.deepStrictEqual(configurationState(contents), { kind: 'empty' });
		}
		const repository = { name: 'app', mainBranch: 'main', url: 'source', packageManager: 'npm', apps: [] };
		const state = configurationState(JSON.stringify({ repositories: [repository] }));
		assert.strictEqual(state.kind, 'configured');
		if (state.kind === 'configured') {
			assert.deepStrictEqual(state.clonedRepositories, ['app']);
			assert.deepStrictEqual(state.pendingRepositories, []);
		}
		assert.strictEqual(configurationState('{"repositories":').kind, 'invalid');
		assert.strictEqual(configurationState('{"repositories":[{}]}').kind, 'invalid');
	});

	test('lists cloned and pending repositories in separate expandable counts', () => {
		const configured = { name: 'ready', mainBranch: 'main', url: 'source', packageManager: 'npm', apps: [] };
		const pending = { name: 'new', url: 'source', apps: [], pendingDiscovery: true };
		const state = configurationState(JSON.stringify({ repositories: [configured, pending] }));
		assert.strictEqual(state.kind, 'configured');
		if (state.kind === 'configured') {
			assert.deepStrictEqual(state.clonedRepositories, ['ready']);
			assert.deepStrictEqual(state.pendingRepositories, ['new']);
		}
		const html = sidebarHtml('style', 'source',
			state.kind === 'configured' ? state.clonedRepositories : [],
			state.kind === 'configured' ? state.pendingRepositories : []);
		const panels = [...html.matchAll(/<details class="repository-panel (cloned|pending)" open data-panel="\1">([\s\S]*?)<\/details>/g)];
		assert.strictEqual(panels.length, 2);
		assert.match(panels[0][2], /Cloned Repositories/);
		assert.match(panels[0][2], /class="repository-name">ready<\/span><span class="repository-status">Cloned/);
		assert.match(panels[1][2], /Pending cloning/);
		assert.match(panels[1][2], /class="repository-name">new<\/span><span class="repository-status">Pending/);
		assert.match(panels[1][2], /href="command:lokalyft.setupRepositories"[\s\S]*?Clone Pending<\/a>/);
		assert.ok(!panels[0][2].includes('command:lokalyft.setupRepositories'));
		assert.ok(!sidebarHtml('style', 'source', ['ready']).includes('Pending cloning'));
		assert.ok(sidebarHtml('style', 'source', ['<repo>']).includes('class="repository-name">&lt;repo&gt;</span>'));
	});

	test('app services show running, stopped and pending actions', () => {
		const state = configurationState(JSON.stringify({ repositories: [
			{ name: 'ready', mainBranch: 'main', url: 'source', packageManager: 'npm', apps: [
				{ name: 'web', directory: '.' }, { name: 'api', directory: '.' }
			] },
			{ name: 'pending', url: 'source', apps: [], pendingDiscovery: true }
		] }));
		assert.strictEqual(state.kind, 'configured');
		if (state.kind !== 'configured') { return; }
		const html = sidebarHtml('style', 'source', state.clonedRepositories, state.pendingRepositories, state.repositories, new Set(['ready/web']));
		assert.ok(html.includes('Active &middot; 1/3 Running'));
		assert.match(html, /<div class="service-details">\s*<span class="service-name">web<\/span>\s*<span class="service-status running">Running<\/span>\s*<\/div>/);
		assert.match(html, /<div class="service-details">\s*<span class="service-name">api<\/span>\s*<span class="service-status ">Stopped<\/span>\s*<\/div>/);
		assert.match(html, /<div class="service-details">\s*<span class="service-name">Apps awaiting discovery<\/span>\s*<span class="service-status needs-cloning">Needs cloning<\/span>\s*<\/div>/);
		assert.match(html, /href="command:lokalyft.rerunApp\?%5B%22ready%2Fweb%22%5D" aria-label="Rerun ready\/web" title="Rerun ready\/web"><svg class="app-action-icon"/);
		assert.ok(!html.includes('command:lokalyft.rerunApp?%5B%22ready%2Fapi%22%5D'));
		assert.match(html, /href="command:lokalyft.runApp\?%5B%22ready%2Fapi%22%5D" aria-label="Run ready\/api" title="Run ready\/api"><svg class="app-action-icon"/);
		assert.ok(html.includes('command:lokalyft.stopApp?%5B%22ready%2Fweb%22%5D'));
		assert.match(html, /href="command:lokalyft.stopApp\?%5B%22ready%2Fweb%22%5D" aria-label="Stop ready\/web" title="Stop ready\/web"><svg class="app-action-icon"/);
		assert.match(html, /href="command:lokalyft.editAppRunSettings\?%5B%22ready%2Fweb%22%5D" aria-label="Edit run settings for ready\/web" title="Edit run settings for ready\/web"><svg class="app-action-icon"/);
		assert.ok(html.includes('command:lokalyft.showAppTerminal?%5B%22ready%2Fweb%22%5D'));
		assert.match(html, /class="service-button service-terminal"[^>]*aria-label="Show terminal for ready\/web"[^>]*><svg class="terminal-icon"[^>]*aria-hidden="true">[\s\S]*?<\/svg><\/a>/);
		assert.ok(!html.includes('command:lokalyft.showAppTerminal?%5B%22ready%2Fapi%22%5D'));
		assert.ok(html.includes('command:lokalyft.runApp?%5B%22ready%2Fapi%22%5D'));
		assert.ok(html.includes('command:lokalyft.editAppRunSettings?%5B%22ready%2Fweb%22%5D'));
		assert.ok(html.includes('command:lokalyft.editAppRunSettings?%5B%22ready%2Fapi%22%5D'));
		assert.ok(!html.includes('command:lokalyft.editAppRunSettings?%5B%22pending%22%5D'));
		assert.ok(html.includes('href="command:lokalyft.setHostApp">Set Host</a>'));
		assert.match(html, /<button class="host-help" type="button" aria-label="About the host app" aria-describedby="host-hint">\?<\/button>\s*<span class="host-hint" id="host-hint" role="tooltip">Optional: Choose a host app to open its URL in your browser when running apps\.<\/span>/);
		assert.ok(!html.includes('command:lokalyft.setHostApp?'));
		const hostHtml = sidebarHtml('style', 'source', state.clonedRepositories, state.pendingRepositories, state.repositories, new Set(['ready/web']), 'ready/web');
		assert.ok(hostHtml.includes('<li class="service-row host-app">'));
		assert.ok(hostHtml.includes('href="command:lokalyft.setHostApp">Change Host</a>'));
		assert.ok(hostHtml.includes('aria-describedby="host-hint"'));
		assert.ok(hostHtml.includes('<span class="service-host-label">Host</span>'));
		assert.ok(!hostHtml.includes('command:lokalyft.clearHostApp'));
		assert.ok(html.includes('Needs cloning'));
		assert.ok(html.includes('Clone to Run'));
	});

	test('renders each log analysis state from the design', () => {
		const config = parseConfig(JSON.stringify({ repositories: [{
			name: 'repo', mainBranch: 'main', url: 'source', packageManager: 'npm', apps: [{ name: 'web', directory: '.' }]
		}] }));
		const render = (run?: Partial<AppRun>, running = false) => sidebarHtml('style', 'source', [], [], config.repositories,
			new Set(running ? ['repo/web'] : []), undefined, '',
			new Map(run ? [['repo/web', {
				logs: [], errors: 0, warnings: 0, severityCounts: { critical: 0, high: 0, medium: 0, low: 0 },
				captured: false, incomplete: false, ...run
			}]] : []));
		const result = (errors: number, warnings: number, incomplete = false) => render({ errors, warnings, incomplete, captured: true });
		for (const [errors, warnings, message] of [
			[2, 5, 'Last analysis: 7 issues identified in build output'],
			[1, 3, '1 build error, 3 warnings detected'],
			[3, 0, '3 build errors detected; no warnings'],
			[0, 1, 'No errors detected; 1 warning found'],
			[0, 0, 'Clean run, no errors or warnings']
		] as const) {
			const html = result(errors, warnings);
			assert.ok(html.includes(`</svg>${errors} Error${errors === 1 ? '' : 's'}</button>`));
			assert.ok(html.includes(`</svg>${warnings} Warning${warnings === 1 ? '' : 's'}</button>`));
			assert.ok(html.includes(`>${message}</span>`));
			assert.strictEqual(html.includes('log-pill neutral'), !errors && !warnings);
		}
		assert.ok(!result(0, 0, true).includes('Clean run'));

		const initial = render();
		assert.ok(initial.includes('</svg>-- Errors</button>'));
		assert.ok(initial.includes('</svg>-- Warnings</button>'));
		assert.ok(initial.includes('No analysis run yet'));
		assert.ok(!initial.includes('command:lokalyft.analyzeLogs'));
		assert.match(initial, /class="analyze-button disabled"[^>]*>[\s\S]*?<\/svg>Refresh Logs<\/span>/);
		assert.ok(!render({ captured: true }).includes('command:lokalyft.analyzeLogs'));
		const running = render({ captured: true }, true);
		assert.ok(running.includes('href="command:lokalyft.analyzeLogs?%5B%22repo%2Fweb%22%5D"'));
		assert.match(running, /aria-label="Refresh logs for repo\/web">[\s\S]*?<\/svg>Refresh Logs<\/a>/);

		const analyzing = render({ analyzing: true });
		assert.ok(analyzing.includes('Refreshing...'));
		assert.ok(analyzing.includes('Refreshing log report...'));

		assert.ok(!analyzing.includes('command:lokalyft.analyzeLogs'));
		assert.ok(render({}, true).includes('Analyzing...'));
		assert.ok(render({}).includes('No output captured'));
		assert.ok(render({ incomplete: true }, true).includes('Logs could not be captured'));
	});

	test('renders escaped log lines under their corresponding app', () => {
		const config = parseConfig(JSON.stringify({ repositories: [{
			name: 'repo', mainBranch: 'main', url: 'source', packageManager: 'npm',
			apps: [{ name: 'web', directory: '.' }, { name: 'api', directory: '.' }]
		}] }));
		const html = sidebarHtml('style', 'source', [], [], config.repositories, new Set(['repo/web']), undefined, '', new Map<string, AppRun>([
			['repo/web', {
				errors: 3, warnings: 0, severityCounts: { critical: 2, high: 1, medium: 0, low: 0 },
				captured: true, incomplete: false, logs: [
					{ severity: 'high', message: 'error: <script>alert("x")</script>', capturedAt: 0, location: { file: 'src/<app>.ts', line: 42 } }
				]
			}],
			['repo/api', {
				errors: 2, warnings: 1, severityCounts: { critical: 1, high: 1, medium: 1, low: 1 },
				captured: true, incomplete: false, logs: [
					{ severity: 'low', message: 'LOW: api', capturedAt: 0 },
					{ severity: 'medium', message: 'warning: api', capturedAt: 0 },
					{ severity: 'high', message: 'error: api', capturedAt: 0 },
					{ severity: 'critical', message: 'fatal: api', capturedAt: 0 }
				]
			}]
		]));
		const web = html.indexOf('data-log-app="repo/web"');
		const api = html.indexOf('data-log-app="repo/api"');
		assert.ok(web >= 0 && api > web);
		assert.ok(html.slice(web, api).includes('error: &lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;'));
		assert.match(html.slice(api), /fatal: api[\s\S]*error: api[\s\S]*warning: api[\s\S]*LOW: api/);
		assert.match(html.slice(web, api), /Issues by severity[\s\S]*?Critical<\/strong> 2[\s\S]*?High<\/strong> 1[\s\S]*?Medium<\/strong> 0[\s\S]*?Low<\/strong> 0/);
		assert.match(html.slice(web, api), /<button[^>]*data-severity="critical"[^>]* disabled>/);
		assert.match(html.slice(web, api), /<button[^>]*data-severity="medium"[^>]* disabled>/);
		assert.match(html.slice(web, api), /<button[^>]*data-severity="high"[^>]*aria-pressed="true"[^>]*><strong>High/);
		assert.doesNotMatch(html.slice(web, api), /<button[^>]*data-severity="high"[^>]* disabled>/);
		assert.match(html.slice(web, api), /<li class="app-log high"><strong>High<\/strong>/);
		assert.ok(html.slice(web, api).includes('datetime="1970-01-01T00:00:00.000Z"'));
		assert.ok(html.slice(web, api).includes('data-captured-at="0"'));
		assert.ok(!html.slice(web, api).includes('Captured:'));
		assert.ok(html.slice(web, api).includes('File: src/&lt;app&gt;.ts:42'));
		assert.ok(html.slice(api).includes('File and line unavailable'));
		assert.match(html.slice(web, api), /View log report \(1 recent issue\)/);
		assert.match(html.slice(api), /<li class="app-log medium"><strong>Medium<\/strong>/);
		assert.ok(!html.includes('<script>alert("x")</script>'));
		assert.match(html.slice(0, web), /data-log-group="error"[^>]*aria-pressed="true"[^>]*>/);
		assert.match(html.slice(0, web), /data-log-group="warning"[^>]* disabled>/);
	});

	test('error and warning controls expand reports and toggle matching severities', async () => {
		const extension = vscode.extensions.getExtension('lokalyft.lokalyft');
		assert.ok(extension);
		const script = await readFile(path.join(extension.extensionPath, 'resources', 'sidebar.js'), 'utf8');
		let state: { expandedLogs?: string[]; hiddenLogSeverities?: { app: string; severity: string }[] } = {};
		const render = () => {
			const logs = ['critical', 'high', 'medium', 'low'].map(severity => ({
				hidden: false, classList: { contains: (value: string) => value === severity }
			}));
			const report = {
				dataset: { logApp: 'repo/web' }, open: false, toggle: () => {},
				addEventListener(_name: string, listener: () => void) { this.toggle = listener; },
				previousElementSibling: { querySelectorAll: () => groupButtons },
				querySelectorAll(selector: string) {
					return selector === '.app-log' ? logs : severityButtons;
				}
			};
			const severityButtons = ['critical', 'high', 'medium', 'low'].map(severity => ({
				dataset: { severity }, disabled: false, pressed: '', click: () => {},
				closest: () => report,
				setAttribute(_name: string, value: string) { this.pressed = value; },
				getAttribute: (): string => '',
				addEventListener(_name: string, listener: () => void) { this.click = listener; }
			}));
			for (const button of severityButtons) {
				button.getAttribute = () => button.pressed;
			}
			const groupButtons = ['error', 'warning'].map(logGroup => ({
				dataset: { logGroup }, pressed: '', click: () => {},
				closest: () => ({ nextElementSibling: report }),
				setAttribute(_name: string, value: string) { this.pressed = value; },
				addEventListener(_name: string, listener: () => void) { this.click = listener; }
			}));
			runInNewContext(script, {
				acquireVsCodeApi: () => ({ getState: () => state, setState: (value: typeof state) => { state = value; } }),
				document: {
					getElementById: () => ({ dataset: {}, setAttribute: () => {}, addEventListener: () => {} }),
					querySelectorAll: (selector: string) => selector === '[data-log-app]' ? [report]
						: selector === '.severity-count[data-severity]' ? severityButtons
						: selector === '.log-pill[data-log-group]' ? groupButtons : [],
					addEventListener: () => {}
				}
			});
			return { report, logs, severityButtons, groupButtons };
		};
		let { report, logs, severityButtons, groupButtons } = render();
		groupButtons[0].click();
		assert.equal(report.open, true);
		assert.ok(state.expandedLogs?.includes('repo/web'));
		report.toggle();
		assert.deepEqual(logs.map(log => log.hidden), [false, false, false, false]);
		groupButtons[0].click();
		assert.deepEqual(logs.map(log => log.hidden), [true, true, false, false]);
		assert.equal(groupButtons[0].pressed, 'false');
		severityButtons[0].click();
		assert.equal(groupButtons[0].pressed, 'mixed');
		groupButtons[0].click();
		assert.deepEqual(logs.map(log => log.hidden), [false, false, false, false]);
		groupButtons[1].click();
		assert.deepEqual(logs.map(log => log.hidden), [false, false, true, false]);
		({ report, logs, severityButtons, groupButtons } = render());
		assert.equal(report.open, true);
		assert.equal(logs[2].hidden, true);
		assert.equal(groupButtons[1].pressed, 'false');
		report.open = false;
		report.toggle();
		groupButtons[1].click();
		assert.equal(report.open, true);
		assert.equal(logs[2].hidden, false);
	});

	test('filters logs by severity independently per app and preserves filters on refresh', async () => {
		const extension = vscode.extensions.getExtension('lokalyft.lokalyft');
		assert.ok(extension);
		const script = await readFile(path.join(extension.extensionPath, 'resources', 'sidebar.js'), 'utf8');
		let state: { hiddenLogSeverities?: { app: string; severity: string }[] } = {};
		const render = () => {
			const report = (app: string) => {
				const logs = ['high', 'medium'].map(severity => ({
					hidden: false, classList: { contains: (value: string) => value === severity }
				}));
				const element = {
					dataset: { logApp: app },
					querySelectorAll: () => logs
				};
				const buttons = ['high', 'medium'].map(severity => ({
					dataset: { severity }, pressed: '', click: () => {},
					closest: () => element,
					setAttribute(_name: string, value: string) { this.pressed = value; },
					addEventListener(_name: string, listener: () => void) { this.click = listener; }
				}));
				return { logs, buttons };
			};
			const web = report('repo/web');
			const api = report('repo/api');
			runInNewContext(script, {
				acquireVsCodeApi: () => ({ getState: () => state, setState: (value: typeof state) => { state = value; } }),
				document: {
					getElementById: () => ({ dataset: {}, setAttribute: () => {}, addEventListener: () => {} }),
					querySelectorAll: (selector: string) => selector === '.severity-count[data-severity]' ? [...web.buttons, ...api.buttons] : [],
					addEventListener: () => {}
				}
			});
			return { web, api };
		};
		let { web, api } = render();
		assert.equal(web.buttons[0].pressed, 'true');
		web.buttons[0].click();
		assert.equal(web.buttons[0].pressed, 'false');
		assert.equal(web.logs[0].hidden, true);
		assert.equal(web.logs[1].hidden, false);
		assert.equal(api.logs[0].hidden, false);
		({ web, api } = render());
		assert.equal(web.buttons[0].pressed, 'false');
		assert.equal(web.logs[0].hidden, true);
		assert.equal(api.logs[0].hidden, false);
		web.buttons[0].click();
		assert.equal(web.buttons[0].pressed, 'true');
		assert.equal(web.logs[0].hidden, false);
		assert.equal(state.hiddenLogSeverities?.length, 0);
	});

	test('updates relative capture times while the report is open', async () => {
		const extension = vscode.extensions.getExtension('lokalyft.lokalyft');
		assert.ok(extension);
		const script = await readFile(path.join(extension.extensionPath, 'resources', 'sidebar.js'), 'utf8');
		const time = { dataset: { capturedAt: '1000000' }, textContent: '' };
		let now = 1000000;
		let interval = 0;
		let update: () => void = () => { throw new Error('No time update scheduled'); };
		runInNewContext(script, {
			acquireVsCodeApi: () => ({ getState: () => undefined }),
			document: {
				getElementById: () => ({ dataset: {}, setAttribute: () => {}, addEventListener: () => {} }),
				querySelectorAll: (selector: string) => selector === 'time[data-captured-at]' ? [time] : [],
				addEventListener: () => {}
			},
			Date: { now: () => now },
			setInterval: (callback: () => void, delay: number) => { update = callback; interval = delay; }
		});
		assert.equal(interval, 60000);
		assert.equal(time.textContent, 'just now');
		for (const [elapsed, expected] of [
			[59000, 'just now'],
			[60000, '1 minute ago'],
			[120000, '2 minutes ago'],
			[3600000, '1 hour ago'],
			[86400000, '1 day ago']
		] as const) {
			now = 1000000 + elapsed;
			update();
			assert.equal(time.textContent, expected);
		}
	});

	test('preserves expanded app logs across sidebar refreshes', async () => {
		const extension = vscode.extensions.getExtension('lokalyft.lokalyft');
		assert.ok(extension);
		const script = await readFile(path.join(extension.extensionPath, 'resources', 'sidebar.js'), 'utf8');
		let state: { expandedLogs?: string[] } = {};
		const render = () => {
			const logs = {
				dataset: { logApp: 'repo/web' }, open: false, toggle: () => {},
				addEventListener(_name: string, listener: () => void) { this.toggle = listener; }
			};
			runInNewContext(script, {
				acquireVsCodeApi: () => ({ getState: () => state, setState: (value: typeof state) => { state = value; } }),
				document: {
					getElementById: () => ({ dataset: {}, setAttribute: () => {}, addEventListener: () => {} }),
					querySelectorAll: (selector: string) => selector === '[data-log-app]' ? [logs] : [],
					addEventListener: () => {}
				}
			});
			return logs;
		};
		const logs = render();
		logs.open = true;
		logs.toggle();
		assert.strictEqual(render().open, true);
	});

	test('groups app services by repository, including pending discovery', () => {
		const state = configurationState(JSON.stringify({ repositories: [
			{ name: 'first', mainBranch: 'main', url: 'source', packageManager: 'npm', apps: [
				{ name: 'web', directory: '.' }, { name: 'api', directory: '.' }
			] },
			{ name: 'second', mainBranch: 'main', url: 'source', packageManager: 'npm', apps: [
				{ name: 'web', directory: '.' }
			] },
			{ name: 'pending', url: 'source', apps: [], pendingDiscovery: true },
			{ name: 'empty', mainBranch: 'main', url: 'source', packageManager: 'npm', apps: [] }
		] }));
		assert.strictEqual(state.kind, 'configured');
		if (state.kind !== 'configured') { return; }
		const html = sidebarHtml('style', 'source', [], [], state.repositories, new Set(['second/web']));
		const groups = [...html.matchAll(/<details class="service-group" data-repository="[^"]+" open>([\s\S]*?)<\/details>/g)].map(match => match[1]);
		assert.strictEqual(groups.length, 4);
		assert.match(groups[0], /<summary class="service-group-title">[\s\S]*?<\/svg><span class="service-group-label"><span>first<\/span><span class="service-group-count">2 \/ 2 apps selected<\/span><\/span>[\s\S]*?<\/summary>[\s\S]*?class="service-name">web<\/span>[\s\S]*?class="service-name">api<\/span>/);
		assert.ok(groups[0].includes('command:lokalyft.runApp?%5B%22first%2Fweb%22%5D'));
		assert.match(groups[1], /<span>second<\/span><span class="service-group-count">1 \/ 1 app selected<\/span>[\s\S]*?<\/summary>[\s\S]*?class="service-name">web<\/span>[\s\S]*?Running[\s\S]*?command:lokalyft.stopApp\?%5B%22second%2Fweb%22%5D/);
		assert.match(groups[2], /<span>pending<\/span><span class="service-group-count">0 \/ 0 apps selected<\/span>[\s\S]*?<\/summary>[\s\S]*?Apps awaiting discovery[\s\S]*?Needs cloning[\s\S]*?Clone to Run/);
		assert.match(groups[3], /<span>empty<\/span><span class="service-group-count">0 \/ 0 apps selected<\/span>/);
		assert.ok(html.includes('Active &middot; 1/4 Running'));
	});

	test('checkboxes show disabled repositories and partial selections', () => {
		const config = parseConfig(JSON.stringify({ repositories: [{
			name: 'repo', mainBranch: 'main', url: 'source', packageManager: 'npm', enabled: false,
			apps: [{ name: 'web', directory: '.' }, { name: 'api', directory: '.', enabled: false }]
		}] }));
		const html = sidebarHtml('style', 'source', [], [], config.repositories);
		assert.match(html, /<span class="service-group-count">0 \/ 2 apps selected<\/span>/);
		assert.match(html, /<input type="checkbox" class="enabled-checkbox" data-repository="repo" aria-label="Enable repository repo">/);
		assert.match(html, /<input type="checkbox" class="enabled-checkbox" data-repository="repo" data-app="web" aria-label="Enable repo\/web">/);
		assert.match(html, /<input type="checkbox" class="enabled-checkbox" data-repository="repo" data-app="api" aria-label="Enable repo\/api">/);
		assert.ok(html.includes('Repository disabled'));
		assert.ok(!html.includes('command:lokalyft.runApp?'));
		const partial = sidebarHtml('style', 'source', [], [], parseConfig(JSON.stringify({ repositories: [{
			name: 'repo', mainBranch: 'main', url: 'source', packageManager: 'npm',
			apps: [{ name: 'web', directory: '.' }, { name: 'api', directory: '.', enabled: false }]
		}] })).repositories);
		assert.match(partial, /data-repository="repo" data-indeterminate="true" aria-label="Enable repository repo">/);
		assert.match(partial, /<span class="service-group-count">1 \/ 2 apps selected<\/span>/);
		assert.ok(partial.includes('command:lokalyft.runApp?%5B%22repo%2Fweb%22%5D'));
		assert.ok(!partial.includes('command:lokalyft.runApp?%5B%22repo%2Fapi%22%5D'));
	});

	test('new repositories and apps have checked enable checkboxes', () => {
		const config = parseConfig(JSON.stringify({ repositories: [
			{ name: 'new', url: 'source', pendingDiscovery: true, apps: [] },
			{ name: 'ready', mainBranch: 'main', url: 'source', packageManager: 'npm', apps: [{ name: 'web', directory: '.' }] }
		] }));
		const html = sidebarHtml('style', 'source', [], [], config.repositories);
		assert.match(html, /data-repository="new" aria-label="Enable repository new" checked/);
		assert.match(html, /data-repository="ready" aria-label="Enable repository ready" checked/);
		assert.match(html, /data-repository="ready" data-app="web" aria-label="Enable ready\/web" checked/);
	});

	test('single-app rows preserve host, pending and disabled states', () => {
		const makeHtml = (repositoryEnabled: boolean, appEnabled: boolean, pending = false) => sidebarHtml(
			'style', 'source', [], [], parseConfig(JSON.stringify({ repositories: [{
				name: 'repo', mainBranch: 'main', url: 'source', packageManager: 'npm', enabled: repositoryEnabled,
				...(pending ? { pendingDiscovery: true } : {}), apps: [{ name: 'repo', directory: '.', enabled: appEnabled }]
			}] })).repositories, new Set(['repo/repo']), 'repo/repo'
		);
		const enabled = makeHtml(true, true);
		assert.match(enabled, /<li class="service-row host-app">/);
		assert.match(enabled, /data-repository="repo" aria-label="Enable repository repo" checked/);
		assert.doesNotMatch(enabled, /class="service-app-name"/);
		assert.match(enabled, /class="service-host-label">Host/);
		assert.match(enabled, /aria-label="Rerun repo\/repo"/);
		assert.doesNotMatch(enabled, /id="toggle-repositories"[^>]* disabled>/);
		assert.match(enabled, /<details class="service-group" data-repository="repo" open>/);
		for (const html of [makeHtml(false, true), makeHtml(true, false)]) {
			assert.match(html, /data-repository="repo" aria-label="Enable repository repo">/);
			assert.match(html, /class="service-button icon-action run-service disabled"/);
		}
		const pending = makeHtml(true, true, true);
		assert.match(pending, /Needs cloning/);
		assert.match(pending, /Clone to Run/);
	});

	test('checkbox changes request the corresponding persisted enabled setting', async () => {
		const extension = vscode.extensions.getExtension('lokalyft.lokalyft');
		assert.ok(extension);
		const script = await readFile(path.join(extension.extensionPath, 'resources', 'sidebar.js'), 'utf8');
		let change: (event: { target: unknown }) => void = () => { throw new Error('No change listener'); };
		let message: unknown;
		class Checkbox {
			classList = { contains: (name: string) => name === 'enabled-checkbox' };
			disabled = false;
			indeterminate = false;
			constructor(public checked: boolean, public dataset: { repository: string; app?: string }) {}
		}
		const partial = new Checkbox(false, { repository: 'mixed' });
		runInNewContext(script, {
			acquireVsCodeApi: () => ({ getState: () => undefined, postMessage: (value: unknown) => { message = value; } }),
			document: { getElementById: () => ({ dataset: {}, setAttribute: () => {}, addEventListener: () => {} }), querySelectorAll: (selector: string) => selector === '.enabled-checkbox[data-indeterminate="true"]' ? [partial] : [], addEventListener: (_name: string, listener: typeof change) => { change = listener; } },
			HTMLInputElement: Checkbox
		});
		assert.strictEqual(partial.indeterminate, true);
		const app = new Checkbox(false, { repository: 'repo', app: 'web' });
		change({ target: app });
		assert.deepStrictEqual(JSON.parse(JSON.stringify(message)), { type: 'setEnabled', repository: 'repo', app: 'web', enabled: false });
		assert.strictEqual(app.checked, true);
		assert.strictEqual(app.disabled, true);
		const repository = new Checkbox(true, { repository: 'repo' });
		change({ target: repository });
		assert.deepStrictEqual(JSON.parse(JSON.stringify(message)), { type: 'setEnabled', repository: 'repo', app: null, enabled: true });
	});

	test('selected Code Checks app updates the run command link', async () => {
		const extension = vscode.extensions.getExtension('lokalyft.lokalyft');
		assert.ok(extension);
		const script = await readFile(path.join(extension.extensionPath, 'resources', 'sidebar.js'), 'utf8');
		let selectionChanged: () => void = () => { throw new Error('No app selection listener'); };
		const appSelect = {
			value: 'repo/web',
			addEventListener(_name: string, listener: () => void) { selectionChanged = listener; }
		};
		let homeSelectionChanged = () => {};
		const homeAppSelect = {
			value: 'repo/web',
			addEventListener(_name: string, listener: () => void) { homeSelectionChanged = listener; }
		};
		const runButton = { href: '' };
		const homeRunButton = { href: '' };
		const toggleRepositories = {
			dataset: {}, title: '',
			setAttribute: () => {},
			addEventListener: () => {}
		};
		runInNewContext(script, {
			acquireVsCodeApi: () => ({ getState: () => undefined }),
			document: {
				getElementById: (id: string) => id === 'checks-app' ? appSelect
					: id === 'checks-home-app' ? homeAppSelect
					: id === 'run-checks-button' ? runButton
					: id === 'run-checks-home-button' ? homeRunButton : toggleRepositories,
				querySelectorAll: () => [],
				addEventListener: () => {}
			}
		});
		homeAppSelect.value = 'repo/api';
		homeSelectionChanged();
		assert.strictEqual(homeRunButton.href, 'command:lokalyft.runChecks?%5B%22repo%2Fapi%22%5D');
		appSelect.value = 'other/api';
		selectionChanged();
		assert.strictEqual(runButton.href, 'command:lokalyft.runChecks?%5B%22other%2Fapi%22%5D');
	});

	test('repository expansion state survives sidebar refreshes', async () => {
		const extension = vscode.extensions.getExtension('lokalyft.lokalyft');
		assert.ok(extension);
		const script = await readFile(path.join(extension.extensionPath, 'resources', 'sidebar.js'), 'utf8');
		let state: { collapsedRepositories: string[]; other: boolean } = { collapsedRepositories: ['first'], other: true };
		const group = (repository: string) => ({
			dataset: { repository }, open: true, toggle: () => {},
			addEventListener(_name: string, listener: () => void) { this.toggle = listener; }
		});
		const first = group('first');
		const second = group('second');
		const toggleAll = {
			dataset: { action: '' }, label: '', title: '', click: () => {},
			setAttribute(_name: string, value: string) { this.label = value; },
			addEventListener(_name: string, listener: () => void) { this.click = listener; }
		};
		runInNewContext(script, {
			acquireVsCodeApi: () => ({ getState: () => state, setState: (value: typeof state) => { state = value; } }),
			document: { getElementById: () => toggleAll, querySelectorAll: (selector: string) => selector === '.service-group' ? [first, second] : [], addEventListener: () => {} }
		});
		assert.strictEqual(first.open, false);
		assert.strictEqual(second.open, true);
		assert.strictEqual(toggleAll.label, 'Collapse All');
		assert.strictEqual(toggleAll.title, 'Collapse All');
		assert.strictEqual(toggleAll.dataset.action, 'collapse');
		toggleAll.click();
		assert.strictEqual(first.open, false);
		assert.strictEqual(second.open, false);
		assert.strictEqual(toggleAll.label, 'Expand All');
		assert.strictEqual(toggleAll.title, 'Expand All');
		assert.strictEqual(toggleAll.dataset.action, 'expand');
		assert.deepStrictEqual(JSON.parse(JSON.stringify(state)), { collapsedRepositories: ['first', 'second'], other: true });
		toggleAll.click();
		assert.strictEqual(first.open, true);
		assert.strictEqual(second.open, true);
		assert.strictEqual(toggleAll.label, 'Collapse All');
		assert.deepStrictEqual(JSON.parse(JSON.stringify(state)), { collapsedRepositories: [], other: true });
		first.open = false;
		first.toggle();
		second.open = false;
		second.toggle();
		assert.strictEqual(toggleAll.label, 'Expand All');
		assert.deepStrictEqual(JSON.parse(JSON.stringify(state)), { collapsedRepositories: ['first', 'second'], other: true });
		first.open = true;
		first.toggle();
		assert.strictEqual(toggleAll.label, 'Collapse All');
		assert.deepStrictEqual(JSON.parse(JSON.stringify(state)), { collapsedRepositories: ['second'], other: true });
	});

	test('tiles open a section view, Back returns, and the view survives refreshes', async () => {
		const extension = vscode.extensions.getExtension('lokalyft.lokalyft');
		assert.ok(extension);
		const script = await readFile(path.join(extension.extensionPath, 'resources', 'sidebar.js'), 'utf8');
		let state: { activeView?: string } = {};
		const render = () => {
			const views = ['home', 'services', 'checks'].map(view => ({ dataset: { view }, hidden: view !== 'home' }));
			const buttons = ['checks', 'home'].map(openView => ({
				dataset: { openView }, click: () => {},
				addEventListener(_name: string, listener: () => void) { this.click = listener; }
			}));
			runInNewContext(script, {
				acquireVsCodeApi: () => ({ getState: () => state, setState: (value: typeof state) => { state = value; } }),
				window: { scrollTo: () => {} },
				document: {
					getElementById: () => ({ dataset: {}, setAttribute: () => {}, addEventListener: () => {} }),
					querySelector: () => null,
					querySelectorAll: (selector: string) => selector === '[data-view]' ? views
						: selector === '[data-open-view]' ? buttons : [],
					addEventListener: () => {}
				}
			});
			return { visible: () => views.filter(view => !view.hidden).map(view => view.dataset.view), buttons };
		};
		let page = render();
		assert.deepStrictEqual(Array.from(page.visible()), ['home']);
		page.buttons[0].click();
		assert.deepStrictEqual(Array.from(page.visible()), ['checks']);
		page = render();
		assert.deepStrictEqual(Array.from(page.visible()), ['checks']);
		page.buttons[1].click();
		assert.deepStrictEqual(Array.from(page.visible()), ['home']);
		assert.deepStrictEqual(Array.from(render().visible()), ['home']);
	});

	test('app search filters rows without losing collapsed groups across refreshes', async () => {
		const extension = vscode.extensions.getExtension('lokalyft.lokalyft');
		assert.ok(extension);
		const script = await readFile(path.join(extension.extensionPath, 'resources', 'sidebar.js'), 'utf8');
		let state: Record<string, unknown> = { collapsedRepositories: ['shop'] };
		const render = () => {
			const rows = ['web', 'api'].map(textContent => ({ querySelector: () => ({ textContent }), hidden: false }));
			const group = { dataset: { repository: 'shop' }, open: true, hidden: false, toggle: () => {},
				querySelectorAll: () => rows,
				addEventListener(_name: string, listener: () => void) { this.toggle = listener; } };
			const listeners: Record<string, () => void> = {};
			const search = { value: '', focused: false, focus() { this.focused = true; },
				addEventListener: (name: string, listener: () => void) => { listeners[name] = listener; } };
			const empty = { hidden: true };
			const other = { dataset: {}, setAttribute: () => {}, addEventListener: () => {} };
			runInNewContext(script, {
				acquireVsCodeApi: () => ({ getState: () => state, setState: (value: typeof state) => { state = value; } }),
				document: {
					getElementById: (id: string) => id === 'service-search' ? search : id === 'service-search-empty' ? empty : other,
					querySelectorAll: (selector: string) => selector === '.service-group' ? [group] : [],
					addEventListener: () => {}
				}
			});
			const type = (value: string) => { search.value = value; listeners.input(); group.toggle(); };
			return { rows, group, search, empty, type };
		};
		let page = render();
		page.type('API');
		assert.deepStrictEqual(page.rows.map(row => row.hidden), [true, false]);
		assert.strictEqual(page.group.open, true);
		page = render();
		assert.strictEqual(page.search.value, 'API');
		assert.strictEqual(page.search.focused, true);
		assert.deepStrictEqual(page.rows.map(row => row.hidden), [true, false]);
		page.type('missing');
		assert.strictEqual(page.group.hidden, true);
		assert.strictEqual(page.empty.hidden, false);
		page.type('');
		assert.deepStrictEqual(page.rows.map(row => row.hidden), [false, false]);
		assert.strictEqual(page.group.open, false);
		assert.deepStrictEqual(Array.from(state.collapsedRepositories as string[]), ['shop']);
	});

	test('each app shows log counts and remembers whether its logs are expanded', async () => {
		const config = parseConfig(JSON.stringify({ repositories: [{ name: 'repo', mainBranch: 'main', url: 'source', packageManager: 'npm', apps: [{ name: 'web', directory: '.' }] }] }));
		const html = sidebarHtml('style', 'source', [], [], config.repositories, new Set(), undefined, '', new Map([
			['repo/web', { captured: true, errors: 2, warnings: 1, logs: [], severityCounts: {} } as unknown as AppRun]
		]));
		assert.match(html, /aria-label="Logs for repo\/web: 2 errors, 1 warning"/);
		assert.match(html, /class="log-toggle-count error"[\s\S]*?<\/svg>2<\/span><span class="log-toggle-count warning"[\s\S]*?<\/svg>1<\/span>/);
		const noCapture = sidebarHtml('style', 'source', [], [], config.repositories);
		assert.match(noCapture, /class="log-toggle-count error"[\s\S]*?<\/svg>--<\/span><span class="log-toggle-count warning"[\s\S]*?<\/svg>--<\/span>/);
		assert.match(html, /<div class="service-logs" data-service-logs="repo\/web" hidden>/);
		const extension = vscode.extensions.getExtension('lokalyft.lokalyft');
		assert.ok(extension);
		const script = await readFile(path.join(extension.extensionPath, 'resources', 'sidebar.js'), 'utf8');
		let state: { expandedApps?: string[] } = {};
		const render = () => {
			const panel = { dataset: { serviceLogs: 'repo/web' }, hidden: true };
			const button = { dataset: { logToggle: 'repo/web' }, click: () => {}, setAttribute: () => {},
				addEventListener(_name: string, listener: () => void) { this.click = listener; } };
			runInNewContext(script, {
				acquireVsCodeApi: () => ({ getState: () => state, setState: (value: typeof state) => { state = value; } }),
				document: {
					getElementById: () => ({ dataset: {}, setAttribute: () => {}, addEventListener: () => {} }),
					querySelectorAll: (selector: string) => selector === '[data-log-toggle]' ? [button]
						: selector === '[data-service-logs]' ? [panel] : [],
					addEventListener: () => {}
				}
			});
			return { panel, button };
		};
		render().button.click();
		const page = render();
		assert.strictEqual(page.panel.hidden, false);
		page.button.click();
		assert.strictEqual(render().panel.hidden, true);
	});

	test('top-level panel expansion state survives sidebar refreshes independently', async () => {
		const extension = vscode.extensions.getExtension('lokalyft.lokalyft');
		assert.ok(extension);
		const script = await readFile(path.join(extension.extensionPath, 'resources', 'sidebar.js'), 'utf8');
		let state: { collapsedPanels?: string[]; collapsedRepositories: string[]; other: boolean } = { collapsedRepositories: ['repo'], other: true };
		const render = () => {
			const panels = ['cloned', 'pending', 'services'].map(panel => ({
				dataset: { panel }, open: true, toggle: () => {},
				addEventListener(_name: string, listener: () => void) { this.toggle = listener; }
			}));
			runInNewContext(script, {
				acquireVsCodeApi: () => ({ getState: () => state, setState: (value: typeof state) => { state = value; } }),
				document: {
					getElementById: () => ({ dataset: {}, setAttribute: () => {}, addEventListener: () => {} }),
					querySelectorAll: (selector: string) => selector === '[data-panel]' ? panels : [],
					addEventListener: () => {}
				}
			});
			return panels;
		};
		let panels = render();
		assert.deepStrictEqual(panels.map(panel => panel.open), [true, true, true]);
		panels[0].open = false;
		panels[0].toggle();
		panels[2].open = false;
		panels[2].toggle();
		assert.deepStrictEqual(JSON.parse(JSON.stringify(state)), { collapsedRepositories: ['repo'], collapsedPanels: ['cloned', 'services'], other: true });
		panels = render();
		assert.deepStrictEqual(panels.map(panel => panel.open), [false, true, false]);
		panels[0].open = true;
		panels[0].toggle();
		panels[1].open = false;
		panels[1].toggle();
		panels = render();
		assert.deepStrictEqual(panels.map(panel => panel.open), [true, false, false]);
		assert.deepStrictEqual(JSON.parse(JSON.stringify(state)), { collapsedRepositories: ['repo'], collapsedPanels: ['services', 'pending'], other: true });
	});

	test('sidebar checkbox messages persist settings and refresh their checked state', async () => {
		await vscode.commands.executeCommand('lokalyft.openConfiguration');
		const config = vscode.window.activeTextEditor?.document.uri;
		assert.ok(config);
		const originalConfig = await vscode.workspace.fs.readFile(config);
		const extension = vscode.extensions.getExtension('lokalyft.lokalyft');
		assert.ok(extension);
		let receive: (message: unknown) => Promise<void> = async () => { throw new Error('No message listener'); };
		const webview = {
			options: {}, html: '', cspSource: 'vscode-resource:',
			asWebviewUri: (uri: vscode.Uri) => uri,
			onDidReceiveMessage: (listener: typeof receive) => { receive = listener; return new vscode.Disposable(() => {}); }
		};
		const view = {
			webview, visible: true,
			onDidDispose: () => new vscode.Disposable(() => {}),
			onDidChangeVisibility: () => new vscode.Disposable(() => {})
		};
		try {
			await vscode.workspace.fs.writeFile(config, Buffer.from(JSON.stringify({ repositories: [{
				name: 'repo', mainBranch: 'main', url: 'source', packageManager: 'npm', apps: [{ name: 'web', directory: '.' }, { name: 'api', directory: '.' }]
			}] })));
			const provider = new LokalyftSidebarProvider(extension.extensionUri, async () => config, () => new Set());
			await provider.resolveWebviewView(view as unknown as vscode.WebviewView);
			assert.match(webview.html, /data-app="web" aria-label="Enable repo\/web" checked/);
			assert.match(webview.html, /<script src="[^"]*sidebar\.js" defer><\/script>/);
			await receive({ type: 'setEnabled', repository: 'repo', app: 'web', enabled: false });
			assert.strictEqual(parseConfig(Buffer.from(await vscode.workspace.fs.readFile(config)).toString()).repositories[0].apps[0].enabled, false);
			assert.match(webview.html, /data-app="web" aria-label="Enable repo\/web">/);
			assert.match(webview.html, /data-repository="repo" data-indeterminate="true" aria-label="Enable repository repo">/);
			await receive({ type: 'setEnabled', repository: 'repo', app: null, enabled: false });
			assert.strictEqual(parseConfig(Buffer.from(await vscode.workspace.fs.readFile(config)).toString()).repositories[0].enabled, false);
			assert.match(webview.html, /data-repository="repo" aria-label="Enable repository repo">/);
			assert.match(webview.html, /data-app="api" aria-label="Enable repo\/api">/);
			await receive({ type: 'setEnabled', repository: 'repo', app: 'web', enabled: true });
			assert.match(webview.html, /data-repository="repo" data-indeterminate="true" aria-label="Enable repository repo">/);
			assert.match(webview.html, /data-app="web" aria-label="Enable repo\/web" checked/);
			await receive({ type: 'setEnabled', repository: 'repo', app: 'api', enabled: true });
			assert.match(webview.html, /data-repository="repo" aria-label="Enable repository repo" checked/);
		} finally {
			await vscode.workspace.fs.writeFile(config, originalConfig);
		}
	});

	test('host picker lists available apps and supports clearing or cancelling', async () => {
		const config = parseConfig(JSON.stringify({ hostApp: 'first/web', repositories: [
			{ name: 'first', mainBranch: 'main', url: 'source', packageManager: 'npm', apps: [{ name: 'web', directory: '.' }] },
			{ name: 'second', mainBranch: 'main', url: 'source', packageManager: 'npm', apps: [{ name: 'web', directory: '.' }] },
			{ name: 'disabled', mainBranch: 'main', url: 'source', packageManager: 'npm', enabled: false, apps: [{ name: 'web', directory: '.' }] },
			{ name: 'partial', mainBranch: 'main', url: 'source', packageManager: 'npm', apps: [{ name: 'web', directory: '.', enabled: false }] },
			{ name: 'pending', url: 'source', pendingDiscovery: true, apps: [{ name: 'web', directory: '.' }] }
		] }));
		const picked = await promptHostApp(config, async items => {
			assert.deepStrictEqual(items.map(item => item.label), ['first/web', 'second/web', 'Remove host selection']);
			assert.strictEqual(items[0].description, 'Current host');
			return items[1];
		});
		assert.strictEqual(picked, 'second/web');
		assert.strictEqual(await promptHostApp(config, async items => items[2]), null);
		assert.strictEqual(await promptHostApp(config, async () => undefined), undefined);
	});

	test('edits both app run settings together, validates them, and supports cancellation', async () => {
		const app = { name: 'web', directory: '.', runArgs: ['--port', '3000'] };
		const contents = JSON.stringify({ repositories: [
			{ name: 'ready', mainBranch: 'main', url: 'source', packageManager: 'npm', apps: [app] }
		] });
		const makePanel = () => {
			let receive: (message: unknown) => void = () => { throw new Error('No message listener'); };
			let onDispose: () => void = () => { throw new Error('No dispose listener'); };
			const errors: unknown[] = [];
			const panel = {
				webview: {
					html: '',
					onDidReceiveMessage: (listener: (message: unknown) => void) => {
						receive = listener;
						return new vscode.Disposable(() => {});
					},
					postMessage: async (message: unknown) => { errors.push(message); return true; }
				},
				onDidDispose: (listener: () => void) => { onDispose = listener; return new vscode.Disposable(() => {}); },
				dispose: () => onDispose()
			};
			return { panel, errors, send: (message: object) => {
				const value = { additionalScripts: [], ...message } as { additionalScripts: { command: string; args: string; mode?: string }[] };
				receive({
					...value,
					additionalScripts: value.additionalScripts.map(script => ({ ...script, mode: script.mode ?? 'parallel-sequential' }))
				});
			} };
		};
		const validate = async (commands: string[]) => {
			for (const command of commands) {
				if (command !== 'dev' && command !== 'start:dev') {
					throw new Error(`Script "${command}" was not found.`);
				}
			}
		};
		const form = makePanel();
		const result = promptAppRunSettings(contents, 'ready/web', app, validate, () => form.panel);
		assert.match(form.panel.webview.html, /id="runCommand" value="dev"/);
		assert.match(form.panel.webview.html, /id="runArgs" value="--port 3000"/);
		await form.send({ type: 'save', runCommand: 'dev', runArgs: '--' });
		assert.match(JSON.stringify(form.errors), /runArgs/);
		await form.send({ type: 'save', runCommand: 'missing', runArgs: '' });
		assert.match(JSON.stringify(form.errors), /Script.*missing.*not found/);
		await form.send({ type: 'save', runCommand: 'dev', runArgs: '', additionalScripts: [
			{ command: 'dev', args: '' }, { command: 'missing', args: '' }
		] });
		assert.match(JSON.stringify(form.errors), /Script.*missing.*not found/);
		await form.send({ type: 'save', runCommand: 'dev', runArgs: '', additionalScripts: [{ command: '', args: '--port' }] });
		assert.match(JSON.stringify(form.errors), /additionalCommands/);
		await form.send({ type: 'save', runCommand: 'start:dev', runArgs: '  --port  5001  ',
			additionalScripts: [
				{ command: 'dev', args: '--port 5002', mode: 'concurrent' },
				{ command: 'start:dev', args: '', mode: 'parallel-sequential' },
				{ command: 'dev', args: '', mode: 'parallel-sequential' }
			] });
		assert.deepStrictEqual(await result, { runCommand: 'start:dev', runArgs: ['--port', '5001'],
			additionalScripts: { scripts: [
				{ command: 'dev', args: ['--port', '5002'], mode: 'concurrent' },
				{ command: 'start:dev', args: [], mode: 'parallel-sequential' },
				{ command: 'dev', args: [], mode: 'parallel-sequential' }
			] } });
		assert.match(form.panel.webview.html, /id="addScript"/);
		assert.match(form.panel.webview.html, /class="remove-script"/);
		assert.match(form.panel.webview.html, /class="additional-mode"/);
		assert.match(form.panel.webview.html, /value="parallel-sequential"/);
		assert.match(form.panel.webview.html, /Sequentially alongside the previous script/);
		assert.doesNotMatch(form.panel.webview.html, /value="sequential"/);
		const chainForm = makePanel();
		const chainResult = promptAppRunSettings(contents, 'ready/web', {
			...app, additionalCommands: [{ command: 'dev', args: [], mode: 'parallel-sequential' }]
		}, validate, () => chainForm.panel);
		assert.match(chainForm.panel.webview.html, /value="parallel-sequential" selected/);
		chainForm.send({ type: 'cancel' });
		await chainResult;
		const legacyForm = makePanel();
		const legacyApp = { ...app, additionalCommand: { command: 'start:dev', args: ['--port', '42'], mode: 'concurrent' as const } };
		const legacyResult = promptAppRunSettings(contents, 'ready/web', legacyApp, validate, () => legacyForm.panel);
		assert.match(legacyForm.panel.webview.html, /class="additional-command" value="start:dev"/);
		assert.match(legacyForm.panel.webview.html, /class="additional-args" value="--port 42"/);
		assert.match(legacyForm.panel.webview.html, /value="concurrent" selected/);
		legacyForm.send({ type: 'cancel' });
		await legacyResult;
		const existing = makePanel();
		const existingResult = promptAppRunSettings(contents, 'ready/web', {
			...app, additionalCommands: [{ command: 'dev', args: [] }, { command: 'start:dev', args: ['--port', '42'] }],
			additionalMode: 'sequential'
		}, validate, () => existing.panel);
		assert.match(existing.panel.webview.html, /class="additional-command" value="dev"[\s\S]*class="additional-command" value="start:dev"/);
		assert.match(existing.panel.webview.html, /value="parallel-sequential" selected/);
		await existing.send({ type: 'save', runCommand: 'dev', runArgs: '', additionalScripts: [{ command: 'start:dev', args: '--port 42' }] });
		assert.deepStrictEqual(await existingResult, { runCommand: 'dev', runArgs: [], additionalScripts: {
			scripts: [{ command: 'start:dev', args: ['--port', '42'], mode: 'parallel-sequential' }]
		} });
		const empty = makePanel();
		const emptyResult = promptAppRunSettings(contents, 'ready/web', app, validate, () => empty.panel);
		empty.send({ type: 'save', runCommand: 'dev', runArgs: '' });
		assert.deepStrictEqual(await emptyResult, { runCommand: 'dev', runArgs: [] });
		for (const close of [false, true]) {
			const cancelled = makePanel();
			const cancelledResult = promptAppRunSettings(contents, 'ready/web', app, validate, () => cancelled.panel);
			if (close) { cancelled.panel.dispose(); } else { cancelled.send({ type: 'cancel' }); }
			assert.strictEqual(await cancelledResult, undefined);
		}
		let finishValidation: (() => void) | undefined;
		const pending = makePanel();
		const pendingResult = promptAppRunSettings(contents, 'ready/web', app, () => new Promise(resolve => {
			finishValidation = resolve;
		}), () => pending.panel);
		const saving = pending.send({ type: 'save', runCommand: 'dev', runArgs: '' });
		pending.panel.dispose();
		finishValidation?.();
		await saving;
		assert.strictEqual(await pendingResult, undefined);
	});

	test('setup screen provides configuration actions and escapes errors', () => {
		const html = setupHtml('vscode-resource:/sidebar.css', 'vscode-resource:', 'vscode-resource:/logo.svg', { kind: 'empty' });
		assert.ok(html.includes('Welcome to Lokalyft!'));
		assert.ok(html.includes('href="command:lokalyft.addRepository"><svg class="action-icon"'));
		assert.ok(html.includes('href="command:lokalyft.findRepositories"><svg class="action-icon"'));
		assert.ok(html.includes('href="command:lokalyft.openConfiguration"><svg class="action-icon"'));
		assert.ok(html.includes('href="command:lokalyft.importConfiguration"'));
		assert.ok(html.includes('<span>Add Repository</span><span class="action-trailing"'));
		assert.ok(!html.includes('Skip setup, open Actions'));
		const invalid = setupHtml('vscode-resource:/sidebar.css', 'vscode-resource:', 'vscode-resource:/logo.svg',
			{ kind: 'invalid', message: '<invalid & unsafe>' });
		assert.ok(invalid.includes('&lt;invalid &amp; unsafe&gt;'));
		assert.ok(invalid.includes('href="command:lokalyft.importConfiguration"'));
		assert.ok(!invalid.includes('<invalid & unsafe>'));
		for (const page of [html, invalid]) {
			assert.match(page, /href="command:lokalyft.importConfiguration"><svg class="action-icon"[\s\S]*?<\/svg><span>Import configuration<\/span><\/a>\s*<button class="import-help" type="button" aria-label="About importing configuration" aria-describedby="import-hint">\?<\/button>/);
			assert.ok(page.includes('id="import-hint" role="tooltip"'));
			assert.ok(page.includes('Use a configuration shared by a teammate to get their list of repositories and apps, or restore your own backup.'));
		}
	});

	test('prompts only for a remote URL and validates the derived repository name', async () => {
		let inputs = 0;
		const repository = await promptRepository('{}', {
			input: async options => {
				inputs++;
				assert.ok(await options.validateInput?.('/local/path'));
				assert.ok(await options.validateInput?.('https://user:secret@example.com/repo'));
				assert.ok(await options.validateInput?.('https://example.com/org/NUL.git'));
				assert.strictEqual(await options.validateInput?.('git@github.com:org/project.git'), undefined);
				return 'git@github.com:org/project.git';
			}
		});
		assert.deepStrictEqual(repository, {
			url: 'git@github.com:org/project.git', name: 'project', apps: [], pendingDiscovery: true
		});
		assert.strictEqual(inputs, 1);
		const duplicate = JSON.stringify({ repositories: [repository] });
		await promptRepository(duplicate, {
			input: async options => {
				assert.ok(await options.validateInput?.('https://github.com/org/project.git'));
				assert.strictEqual(await options.validateInput?.('https://github.com/org/other.git/?ref=main'), undefined);
				return undefined;
			}
		});
	});

	test('prompts for discovered repositories and returns only the selected entries', async () => {
		const repositories = [
			{ name: 'first', directory: '/repos/first', url: 'source', mainBranch: 'main', packageManager: 'npm' as const, apps: [] },
			{ name: 'second', directory: '/repos/second', url: 'source', mainBranch: 'develop', packageManager: 'pnpm' as const, apps: [] }
		];
		const selected = await promptFoundRepositories(repositories, {
			pick: async (items, options) => {
				assert.deepStrictEqual(items.map(item => item.label), ['first', 'second']);
				assert.deepStrictEqual(items.map(item => item.description), ['/repos/first', '/repos/second']);
				assert.strictEqual(options.canPickMany, true);
				return [items[1]];
			}
		});
		assert.deepStrictEqual(selected, [repositories[1]]);
	});

	test('remembers the selected folder across repository pickers without changing it on cancellation', async () => {
		const values = new Map<string, string>();
		const state = {
			get<T>(key: string): T | undefined { return values.get(key) as T | undefined; },
			async update(key: string, value: string) { values.set(key, value); }
		};
		const folder = vscode.Uri.file(path.join(os.tmpdir(), 'lokalyft-selected-folder'));
		const initial = vscode.workspace.workspaceFolders?.find(item => item.uri.scheme === 'file')?.uri ?? vscode.Uri.file(os.homedir());
		assert.strictEqual((await selectRepositoryFolder(state, 'Find', async options => {
			assert.strictEqual(options.defaultUri?.toString(), initial.toString());
			return [folder];
		}))?.toString(), folder.toString());
		assert.strictEqual(await selectRepositoryFolder(state, 'Clone', async options => {
			assert.strictEqual(options.defaultUri?.toString(), folder.toString());
			return undefined;
		}), undefined);
		assert.strictEqual(values.get('lastRepositoryFolder'), folder.fsPath);
		await assert.rejects(selectRepositoryFolder(state, 'Find', async () => [vscode.Uri.parse('untitled:/folder')]), /local folder/);
		assert.strictEqual(values.get('lastRepositoryFolder'), folder.fsPath);
	});

	test('cancels repository setup without returning a partial repository', async () => {
		const repository = await promptRepository('{}', {
			input: async () => undefined
		});
		assert.strictEqual(repository, undefined);
	});

	test('clone leaves configuration unchanged when nothing is pending', async () => {
		await vscode.commands.executeCommand('lokalyft.openConfiguration');
		const config = vscode.window.activeTextEditor?.document.uri;
		assert.ok(config);
		const original = await vscode.workspace.fs.readFile(config);
		try {
			for (const contents of ['{}', JSON.stringify({
				repositories: [{ name: 'ready', url: 'source', mainBranch: 'main', packageManager: 'npm', apps: [] }]
			})]) {
				await vscode.workspace.fs.writeFile(config, Buffer.from(contents));
				await vscode.commands.executeCommand('lokalyft.setupRepositories');
				assert.strictEqual(Buffer.from(await vscode.workspace.fs.readFile(config)).toString(), contents);
			}
		} finally {
			await vscode.workspace.fs.writeFile(config, original);
		}
	});

	test('sets and saves the selected host app from its service action', async () => {
		await vscode.commands.executeCommand('lokalyft.openConfiguration');
		const configUri = vscode.window.activeTextEditor?.document.uri;
		assert.ok(configUri);
		const original = await vscode.workspace.fs.readFile(configUri);
		try {
			await vscode.workspace.fs.writeFile(configUri, Buffer.from(JSON.stringify({
				repositories: [
					{ name: 'frontend', mainBranch: 'main', url: 'source', packageManager: 'npm', apps: [{ name: 'web', directory: '.' }] },
					{ name: 'backend', mainBranch: 'main', url: 'source', packageManager: 'pnpm', apps: [{ name: 'api', directory: '.' }] }
				]
			})));
			await vscode.commands.executeCommand('lokalyft.setHostApp', 'backend/api');
			const saved = JSON.parse(Buffer.from(await vscode.workspace.fs.readFile(configUri)).toString());
			assert.equal(saved.hostApp, 'backend/api');
			await vscode.commands.executeCommand('lokalyft.clearHostApp', 'backend/api');
			const cleared = JSON.parse(Buffer.from(await vscode.workspace.fs.readFile(configUri)).toString());
			assert.ok(!('hostApp' in cleared));
			assert.deepStrictEqual(cleared.repositories, saved.repositories);
		} finally {
			await vscode.workspace.fs.writeFile(configUri, original);
		}
	});

	test('Sample test', () => {
		assert.strictEqual(-1, [1, 2, 3].indexOf(5));
		assert.strictEqual(-1, [1, 2, 3].indexOf(0));
	});

	test('runs multiple additional scripts sequentially or concurrently and stops all terminals', async function () {
		this.timeout(60000);
		const temp = await mkdtemp(path.join(os.tmpdir(), 'lokalyft-extra-test-'));
		await vscode.commands.executeCommand('lokalyft.openConfiguration');
		const config = vscode.window.activeTextEditor?.document.uri;
		assert.ok(config);
		const originalConfig = await vscode.workspace.fs.readFile(config);
		const executionStarts: string[] = [];
		const startListener = vscode.window.onDidStartTerminalShellExecution(event => {
			if (event.terminal.name.startsWith('Lokalyft: repo/web')) {
				executionStarts.push(event.terminal.name);
			}
		});
		const waitFor = async (file: string) => {
			const deadline = Date.now() + 12000;
			while (Date.now() < deadline) {
				try {
					return await readFile(path.join(temp, file), 'utf8');
				} catch (error) {
					if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) { throw error; }
				}
				await new Promise(resolve => setTimeout(resolve, 100));
			}
			throw new Error(`Timed out waiting for ${file}`);
		};
		try {
			await writeFile(path.join(temp, 'package.json'), JSON.stringify({ scripts: {
				first: 'node first.js', fail: 'node fail.js', extra: 'node extra.js', extra2: 'node extra2.js', after: 'node after.js',
				worker: 'node worker.js'
			} }));
			await writeFile(path.join(temp, 'first.js'),
				"const fs = require('fs'); fs.writeFileSync('started', 'yes'); const wait = () => fs.existsSync('continue') ? fs.writeFileSync('first', 'done') : setTimeout(wait, 50); wait();");
			await writeFile(path.join(temp, 'fail.js'), "require('fs').writeFileSync('failed', 'done'); process.exit(1)");
			await writeFile(path.join(temp, 'extra.js'),
				"require('fs').writeFileSync('extra', JSON.stringify({ first: require('fs').existsSync('first'), args: process.argv.slice(2) }))");
			await writeFile(path.join(temp, 'extra2.js'),
				"require('fs').writeFileSync('extra2', JSON.stringify({ first: require('fs').existsSync('first'), extra: require('fs').existsSync('extra') }))");
			await writeFile(path.join(temp, 'after.js'), "require('fs').writeFileSync('after', 'done')");
			await writeFile(path.join(temp, 'worker.js'),
				"const fs = require('fs'); fs.writeFileSync('worker-started', 'yes'); const wait = () => fs.existsSync('worker-continue') ? fs.writeFileSync('worker-done', 'yes') : setTimeout(wait, 50); wait();");
			const configure = async (command: string, mode: 'sequential' | 'concurrent', failing = false, legacy = false) => {
				await vscode.workspace.fs.writeFile(config, Buffer.from(JSON.stringify({ repositories: [{
					name: 'repo', directory: temp, mainBranch: 'main', url: 'source', packageManager: 'npm',
					apps: [{ name: 'web', directory: '.', runCommand: command, ...(legacy
						? { additionalCommand: { command: 'extra', args: ['--port', '5002'], mode } }
						: { additionalMode: mode, additionalCommands: [
							{ command: 'extra', args: ['--port', '5002'] },
							...(failing ? [{ command: 'fail', args: [] }] : []),
							{ command: 'extra2', args: [] }
						] }) }]
				}] })));
			};
			await configure('first', 'sequential');
			await vscode.commands.executeCommand('lokalyft.runApp', 'repo/web');
			await waitFor('started');
			await assert.rejects(readFile(path.join(temp, 'extra')), /ENOENT/);
			await writeFile(path.join(temp, 'continue'), '');
			assert.deepStrictEqual(JSON.parse(await waitFor('extra')), { first: true, args: ['--port', '5002'] });
			assert.deepStrictEqual(JSON.parse(await waitFor('extra2')), { first: true, extra: true });
			assert.deepStrictEqual(executionStarts.slice(0, 2), ['Lokalyft: repo/web', 'Lokalyft: repo/web']);
			await vscode.commands.executeCommand('lokalyft.stopApp', 'repo/web');
			for (const file of ['first', 'extra', 'extra2', 'started', 'continue']) { await rm(path.join(temp, file)); }

			await configure('first', 'sequential', true);
			await vscode.commands.executeCommand('lokalyft.runApp', 'repo/web');
			await waitFor('started');
			await writeFile(path.join(temp, 'continue'), '');
			await waitFor('failed');
			await new Promise(resolve => setTimeout(resolve, 1500));
			await assert.rejects(readFile(path.join(temp, 'extra2')), /ENOENT/);
			await vscode.commands.executeCommand('lokalyft.stopApp', 'repo/web');
			for (const file of ['first', 'extra', 'failed', 'started', 'continue']) { await rm(path.join(temp, file)); }

			await configure('first', 'concurrent');
			await vscode.commands.executeCommand('lokalyft.runApp', 'repo/web');
			await waitFor('started');
			assert.deepStrictEqual(JSON.parse(await waitFor('extra')), { first: false, args: ['--port', '5002'] });
			assert.strictEqual(JSON.parse(await waitFor('extra2')).first, false);
			assert.ok(vscode.window.terminals.some(terminal => terminal.name === 'Lokalyft: repo/web (additional 1)'));
			assert.ok(vscode.window.terminals.some(terminal => terminal.name === 'Lokalyft: repo/web (additional 2)'));
			await writeFile(path.join(temp, 'continue'), '');
			await waitFor('first');
			await vscode.commands.executeCommand('lokalyft.stopApp', 'repo/web');
			const deadline = Date.now() + 5000;
			while (vscode.window.terminals.some(terminal => terminal.name.startsWith('Lokalyft: repo/web')) && Date.now() < deadline) {
				await new Promise(resolve => setTimeout(resolve, 50));
			}
			assert.ok(!vscode.window.terminals.some(terminal => terminal.name.startsWith('Lokalyft: repo/web')));
			for (const file of ['first', 'extra', 'extra2', 'started', 'continue']) { await rm(path.join(temp, file)); }
			await vscode.workspace.fs.writeFile(config, Buffer.from(JSON.stringify({ repositories: [{
				name: 'repo', directory: temp, mainBranch: 'main', url: 'source', packageManager: 'npm',
				apps: [{ name: 'web', directory: '.', runCommand: 'first', additionalCommands: [
					{ command: 'extra', args: ['--port', '5002'], mode: 'concurrent' },
					{ command: 'extra2', args: [], mode: 'sequential' }
				] }]
			}] })));
			await vscode.commands.executeCommand('lokalyft.runApp', 'repo/web');
			await waitFor('started');
			assert.deepStrictEqual(JSON.parse(await waitFor('extra')), { first: false, args: ['--port', '5002'] });
			assert.deepStrictEqual(JSON.parse(await waitFor('extra2')), { first: false, extra: true });
			await writeFile(path.join(temp, 'continue'), '');
			await waitFor('first');
			await vscode.commands.executeCommand('lokalyft.stopApp', 'repo/web');
			for (const file of ['first', 'extra', 'extra2', 'started', 'continue']) { await rm(path.join(temp, file)); }
			await vscode.workspace.fs.writeFile(config, Buffer.from(JSON.stringify({ repositories: [{
				name: 'repo', directory: temp, mainBranch: 'main', url: 'source', packageManager: 'npm',
				apps: [{ name: 'web', directory: '.', runCommand: 'first', additionalCommands: [
					{ command: 'extra', args: ['--port', '5002'], mode: 'parallel-sequential' },
					{ command: 'after', args: [], mode: 'sequential' },
					{ command: 'extra2', args: [], mode: 'parallel-sequential' }
				] }]
			}] })));
			await vscode.commands.executeCommand('lokalyft.runApp', 'repo/web');
			await waitFor('started');
			await assert.rejects(readFile(path.join(temp, 'extra')), /ENOENT/);
			await writeFile(path.join(temp, 'continue'), '');
			assert.deepStrictEqual(JSON.parse(await waitFor('extra')), { first: true, args: ['--port', '5002'] });
			await waitFor('after');
			assert.deepStrictEqual(JSON.parse(await waitFor('extra2')), { first: true, extra: true });
			await vscode.commands.executeCommand('lokalyft.stopApp', 'repo/web');
			for (const file of ['first', 'extra', 'extra2', 'after', 'started', 'continue']) { await rm(path.join(temp, file)); }

			await vscode.workspace.fs.writeFile(config, Buffer.from(JSON.stringify({ repositories: [{
				name: 'repo', directory: temp, mainBranch: 'main', url: 'source', packageManager: 'npm',
				apps: [{ name: 'web', directory: '.', runCommand: 'first', additionalCommands: [
					{ command: 'fail', args: [], mode: 'parallel-sequential' },
					{ command: 'extra2', args: [], mode: 'parallel-sequential' }
				] }]
			}] })));
			await vscode.commands.executeCommand('lokalyft.runApp', 'repo/web');
			await waitFor('started');
			await writeFile(path.join(temp, 'continue'), '');
			await waitFor('failed');
			await new Promise(resolve => setTimeout(resolve, 1500));
			await assert.rejects(readFile(path.join(temp, 'extra2')), /ENOENT/);
			assert.ok(vscode.window.terminals.some(terminal => terminal.name === 'Lokalyft: repo/web'));
			await waitFor('first');
			await vscode.commands.executeCommand('lokalyft.stopApp', 'repo/web');
			for (const file of ['first', 'failed', 'started', 'continue']) { await rm(path.join(temp, file)); }

			await vscode.workspace.fs.writeFile(config, Buffer.from(JSON.stringify({ repositories: [{
				name: 'repo', directory: temp, mainBranch: 'main', url: 'source', packageManager: 'npm',
				apps: [{ name: 'web', directory: '.', runCommand: 'fail', additionalCommands: [
					{ command: 'extra', args: [], mode: 'parallel-sequential' }
				] }]
			}] })));
			await vscode.commands.executeCommand('lokalyft.runApp', 'repo/web');
			await waitFor('failed');
			await new Promise(resolve => setTimeout(resolve, 500));
			await assert.rejects(readFile(path.join(temp, 'extra')), /ENOENT/);
			await vscode.commands.executeCommand('lokalyft.stopApp', 'repo/web');
			await rm(path.join(temp, 'failed'));
			await vscode.workspace.fs.writeFile(config, Buffer.from(JSON.stringify({ repositories: [{
				name: 'repo', directory: temp, mainBranch: 'main', url: 'source', packageManager: 'npm',
				apps: [{ name: 'web', directory: '.', runCommand: 'first', additionalCommands: [
					{ command: 'worker', args: [], mode: 'concurrent' },
					{ command: 'extra2', args: [], mode: 'parallel-sequential' },
					{ command: 'after', args: [], mode: 'concurrent' }
				] }]
			}] })));
			await vscode.commands.executeCommand('lokalyft.runApp', 'repo/web');
			await waitFor('started');
			await waitFor('worker-started');
			await waitFor('after');
			await assert.rejects(readFile(path.join(temp, 'extra2')), /ENOENT/);
			await writeFile(path.join(temp, 'worker-continue'), '');
			await waitFor('worker-done');
			assert.deepStrictEqual(JSON.parse(await waitFor('extra2')), { first: false, extra: false });
			assert.ok(vscode.window.terminals.some(terminal => terminal.name === 'Lokalyft: repo/web (additional 1)'));
			assert.ok(vscode.window.terminals.some(terminal => terminal.name === 'Lokalyft: repo/web (additional 3)'));
			await writeFile(path.join(temp, 'continue'), '');
			await waitFor('first');
			await vscode.commands.executeCommand('lokalyft.stopApp', 'repo/web');
			for (const file of ['first', 'started', 'continue', 'worker-started', 'worker-continue', 'worker-done', 'extra2', 'after']) {
				await rm(path.join(temp, file));
			}
			await vscode.workspace.fs.writeFile(config, Buffer.from(JSON.stringify({ repositories: [{
				name: 'repo', directory: temp, mainBranch: 'main', url: 'source', packageManager: 'npm',
				apps: [{ name: 'web', directory: '.', runCommand: 'first', additionalCommands: [
					{ command: 'fail', args: [], mode: 'concurrent' },
					{ command: 'extra2', args: [], mode: 'parallel-sequential' },
					{ command: 'after', args: [], mode: 'concurrent' }
				] }]
			}] })));
			await vscode.commands.executeCommand('lokalyft.runApp', 'repo/web');
			await waitFor('started');
			await waitFor('failed');
			await waitFor('after');
			await new Promise(resolve => setTimeout(resolve, 500));
			await assert.rejects(readFile(path.join(temp, 'extra2')), /ENOENT/);
			await writeFile(path.join(temp, 'continue'), '');
			await waitFor('first');
			await vscode.commands.executeCommand('lokalyft.stopApp', 'repo/web');
			for (const file of ['first', 'started', 'continue', 'failed', 'after']) { await rm(path.join(temp, file)); }
			await configure('first', 'concurrent', false, true);
			await vscode.commands.executeCommand('lokalyft.runApp', 'repo/web');
			await waitFor('started');
			assert.deepStrictEqual(JSON.parse(await waitFor('extra')), { first: false, args: ['--port', '5002'] });
			await writeFile(path.join(temp, 'continue'), '');
			await waitFor('first');
		} finally {
			startListener.dispose();
			await vscode.commands.executeCommand('lokalyft.stopApps');
			await vscode.workspace.fs.writeFile(config, originalConfig);
			await rm(temp, { recursive: true, force: true });
		}
	});

	test('reruns one app with updated settings and replaces all its terminals', async function () {
		this.timeout(30000);
		const temp = await mkdtemp(path.join(os.tmpdir(), 'lokalyft-rerun-test-'));
		await vscode.commands.executeCommand('lokalyft.openConfiguration');
		const config = vscode.window.activeTextEditor?.document.uri;
		assert.ok(config);
		const originalConfig = await vscode.workspace.fs.readFile(config);
		const waitForLines = async (count: number) => {
			const deadline = Date.now() + 12000;
			while (Date.now() < deadline) {
				try {
					const lines = (await readFile(path.join(temp, 'starts'), 'utf8')).trim().split('\n');
					if (lines.length >= count) { return lines; }
				} catch (error) {
					if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) { throw error; }
				}
				await new Promise(resolve => setTimeout(resolve, 100));
			}
			throw new Error(`Timed out waiting for ${count} script starts`);
		};
		const configure = async (directory: string, command: string) => {
			await vscode.workspace.fs.writeFile(config, Buffer.from(JSON.stringify({ repositories: [{
				name: 'repo', directory, mainBranch: 'main', url: 'source', packageManager: 'npm',
				apps: [
					{ name: 'web', directory: '.', runCommand: command, additionalCommands: [{ command: 'worker', args: [], mode: 'concurrent' }] },
					{ name: 'other', directory: '.', runCommand: 'other' }
				]
			}] })));
		};
		try {
			await writeFile(path.join(temp, 'package.json'), JSON.stringify({ scripts: {
				first: 'node app.js first', second: 'node app.js second',
				worker: 'node app.js worker', other: 'node app.js other'
			} }));
			await writeFile(path.join(temp, 'app.js'), `
				const fs = require('fs');
				const name = process.argv[2];
				const started = () => fs.appendFileSync('starts', name + '\\n');
				if (name === 'first' || name === 'second') {
					const port = name === 'first' ? 0 : Number(fs.readFileSync('port', 'utf8'));
					const server = require('net').createServer();
					server.on('error', error => fs.appendFileSync('starts', 'error:' + error.code + '\\n'));
					server.listen(port, '127.0.0.1', () => {
						if (name === 'first') { fs.writeFileSync('port', String(server.address().port)); }
						started();
					});
				} else {
					started();
					setInterval(() => {}, 1000);
				}
			`);
			await configure(temp, 'first');
			await vscode.commands.executeCommand('lokalyft.runApp', 'repo/web');
			await vscode.commands.executeCommand('lokalyft.runApp', 'repo/other');
			assert.deepStrictEqual((await waitForLines(3)).sort(), ['first', 'other', 'worker']);
			const oldTerminals = vscode.window.terminals.filter(terminal => terminal.name.startsWith('Lokalyft: repo/web'));
			assert.strictEqual(oldTerminals.length, 2);
			const other = vscode.window.terminals.find(terminal => terminal.name === 'Lokalyft: repo/other');
			assert.ok(other);

			await configure(path.join(temp, 'missing'), 'second');
			await vscode.commands.executeCommand('lokalyft.rerunApp', 'repo/web');
			assert.ok(oldTerminals.every(terminal => vscode.window.terminals.includes(terminal)));

			await configure(temp, 'second');
			await vscode.commands.executeCommand('lokalyft.rerunApp', 'repo/web');
			const starts = await waitForLines(5);
			assert.ok(!starts.some(line => line.startsWith('error:')), starts.join(', '));
			assert.strictEqual(starts.filter(line => line === 'first').length, 1);
			assert.strictEqual(starts.filter(line => line === 'second').length, 1);
			assert.strictEqual(starts.filter(line => line === 'worker').length, 2);
			assert.ok(oldTerminals.every(terminal => !vscode.window.terminals.includes(terminal)));
			assert.strictEqual(vscode.window.terminals.filter(terminal => terminal.name.startsWith('Lokalyft: repo/web')).length, 2);
			assert.ok(vscode.window.terminals.includes(other));
		} finally {
			await vscode.commands.executeCommand('lokalyft.stopApps');
			await vscode.workspace.fs.writeFile(config, originalConfig);
			await rm(temp, { recursive: true, force: true });
		}
	});

	test('enables and disables repositories and apps across startup and configuration changes', async function () {
		this.timeout(30000);
		const temp = await mkdtemp(path.join(os.tmpdir(), 'lokalyft-enabled-test-'));
		await vscode.commands.executeCommand('lokalyft.openConfiguration');
		const config = vscode.window.activeTextEditor?.document.uri;
		assert.ok(config);
		const originalConfig = await vscode.workspace.fs.readFile(config);
		const terminals = (name: string) => vscode.window.terminals.filter(terminal => terminal.name === `Lokalyft: repo/${name}`);
		const waitFor = async (condition: () => boolean) => {
			const deadline = Date.now() + 5000;
			while (!condition() && Date.now() < deadline) { await new Promise(resolve => setTimeout(resolve, 50)); }
			assert.ok(condition(), 'Timed out waiting for terminal state');
		};
		try {
			await writeFile(path.join(temp, 'package.json'), JSON.stringify({ scripts: { dev: 'node -e "setInterval(() => {}, 1000)"' } }));
			await vscode.workspace.fs.writeFile(config, Buffer.from(JSON.stringify({ repositories: [{
				name: 'repo', directory: temp, mainBranch: 'main', url: 'source', packageManager: 'npm',
				apps: [{ name: 'web', directory: '.' }, { name: 'api', directory: '.' }]
			}] })));
			await vscode.commands.executeCommand('lokalyft.runApps');
			assert.strictEqual(terminals('web').length, 1);
			assert.strictEqual(terminals('api').length, 1);
			await vscode.commands.executeCommand('lokalyft.setEnabled', 'repo', 'web', false);
			await waitFor(() => terminals('web').length === 0);
			assert.strictEqual(terminals('api').length, 1);
			await vscode.commands.executeCommand('lokalyft.runApp', 'repo/web');
			await vscode.commands.executeCommand('lokalyft.rerunApp', 'repo/web');
			assert.strictEqual(terminals('web').length, 0);
			await vscode.commands.executeCommand('lokalyft.setEnabled', 'repo', null, false);
			await waitFor(() => terminals('api').length === 0);
			await vscode.commands.executeCommand('lokalyft.runApps');
			assert.strictEqual(terminals('api').length, 0);
			await vscode.commands.executeCommand('lokalyft.setEnabled', 'repo', null, true);
			await vscode.commands.executeCommand('lokalyft.runApps');
			assert.strictEqual(terminals('web').length, 1);
			assert.strictEqual(terminals('api').length, 1);
			const saved = JSON.parse(Buffer.from(await vscode.workspace.fs.readFile(config)).toString());
			assert.strictEqual(saved.repositories[0].apps[0].enabled, true);
			saved.repositories[0].apps[1].enabled = false;
			await vscode.workspace.fs.writeFile(config, Buffer.from(JSON.stringify(saved)));
			await waitFor(() => terminals('api').length === 0);
			await vscode.commands.executeCommand('lokalyft.stopApp', 'repo/web');
			await waitFor(() => terminals('web').length === 0);
			await vscode.commands.executeCommand('lokalyft.setEnabled', 'repo', 'web', true);
			await vscode.commands.executeCommand('lokalyft.runApp', 'repo/web');
			assert.strictEqual(terminals('web').length, 1);
		} finally {
			await vscode.commands.executeCommand('lokalyft.stopApps');
			await vscode.workspace.fs.writeFile(config, originalConfig);
			await rm(temp, { recursive: true, force: true });
		}
	});

	test('runs apps in separate terminals and stops only those terminals', async function () {
		this.timeout(30000);
		const temp = await mkdtemp(path.join(os.tmpdir(), 'lokalyft-url-test-'));
		await vscode.commands.executeCommand('lokalyft.openConfiguration');
		const config = vscode.window.activeTextEditor?.document.uri;
		assert.ok(config);
		const originalConfig = await vscode.workspace.fs.readFile(config);
		let unrelated: vscode.Terminal | undefined;
		try {
			for (const [name, port] of [['first', 5173], ['second', 5174]] as const) {
				const directory = path.join(temp, name);
				await mkdir(directory);
				await writeFile(path.join(directory, 'package.json'), JSON.stringify({ scripts: { dev: 'node server.js' } }));
				await writeFile(path.join(directory, 'server.js'),
					`console.log('Local: http://localhost:${port}/'); setInterval(() => {}, 1000);`);
			}
			await mkdir(path.join(temp, 'first', 'admin'));
			await vscode.workspace.fs.writeFile(config, Buffer.from(JSON.stringify({
				repositoryDirectory: temp,
				repositories: [...['first', 'second'].map(name => ({
					name, mainBranch: 'main', url: 'source', packageManager: 'npm',
					apps: name === 'first'
						? [{ name: 'web', directory: '.' }, { name: 'admin', directory: 'admin' }]
						: [{ name: 'web', directory: '.' }]
				})), { name: 'pending', url: 'source', pendingDiscovery: true, apps: [{ name: 'web', directory: '.' }] }]
			})));
			await vscode.commands.executeCommand('lokalyft.runApp', 'first/web');
			assert.ok(vscode.window.terminals.some(terminal => terminal.name === 'Lokalyft: first/web'));
			assert.ok(!vscode.window.terminals.some(terminal => terminal.name === 'Lokalyft: first/admin'));
			await vscode.commands.executeCommand('lokalyft.runApps');
			assert.strictEqual(vscode.window.terminals.filter(terminal => terminal.name === 'Lokalyft: first/web').length, 1);
			assert.ok(vscode.window.terminals.some(terminal => terminal.name === 'Lokalyft: first/admin'));
			assert.ok(vscode.window.terminals.some(terminal => terminal.name === 'Lokalyft: second/web'));
			assert.ok(!vscode.window.terminals.some(terminal => terminal.name === 'Lokalyft: pending/web'));
			unrelated = vscode.window.createTerminal('Unrelated test terminal');
			await vscode.commands.executeCommand('lokalyft.stopApp', 'first/admin');
			assert.ok(vscode.window.terminals.some(terminal => terminal.name === 'Lokalyft: first/web'));
			assert.ok(vscode.window.terminals.some(terminal => terminal.name === 'Lokalyft: second/web'));
			await vscode.commands.executeCommand('lokalyft.stopApps');
			assert.ok(vscode.window.terminals.includes(unrelated));
		} finally {
			unrelated?.dispose();
			await vscode.commands.executeCommand('lokalyft.stopApps');
			await vscode.workspace.fs.writeFile(config, originalConfig);
			await rm(temp, { recursive: true, force: true });
		}
	});
});
