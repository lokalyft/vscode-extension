import * as assert from 'assert';
import * as vscode from 'vscode';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { promptFoundRepositories, promptRepository, selectRepositoryFolder } from '../addRepository';
import { configurationState, setupHtml, sidebarHtml } from '../sidebar';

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
			{ command: 'lokalyft.openConfiguration', group: '2_config@1' }
		]);
	});

	test('Actions view provides run and stop all controls', () => {
		const html = sidebarHtml('vscode-resource:/sidebar.css', 'vscode-resource:');
		assert.match(html, /<details class="services-panel" aria-label="App Services" open>[\s\S]*?<summary class="services-header">[\s\S]*?App Services[\s\S]*?<\/summary>[\s\S]*?class="service-content"[\s\S]*?Run All[\s\S]*?Stop All[\s\S]*?<\/details>/);
		assert.match(html, /href="command:lokalyft.runApps"[^>]*>.*Run All<\/a>/);
		assert.match(html, /href="command:lokalyft.stopApps"[^>]*>.*Stop All<\/a>/);
		assert.ok(html.includes('No app services configured.'));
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
		const panels = [...html.matchAll(/<details class="repository-panel (cloned|pending)" open>([\s\S]*?)<\/details>/g)];
		assert.strictEqual(panels.length, 2);
		assert.match(panels[0][2], /Cloned Repositories/);
		assert.match(panels[0][2], /class="repository-name">ready<\/span><span class="repository-status">Cloned/);
		assert.match(panels[1][2], /Pending cloning/);
		assert.match(panels[1][2], /class="repository-name">new<\/span><span class="repository-status">Pending/);
		assert.match(panels[1][2], /href="command:lokalyft.setupRepositories"[\s\S]*?Clone Pending<\/a>/);
		assert.ok(!panels[0][2].includes('command:lokalyft.setupRepositories'));
		const emptyPending = sidebarHtml('style', 'source', ['ready']);
		assert.match(emptyPending, /class="repository-panel pending" open>[\s\S]*?Pending cloning[\s\S]*?<p>No repositories<\/p>/);
		assert.ok(!emptyPending.includes('command:lokalyft.setupRepositories'));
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
		assert.ok(html.includes('command:lokalyft.stopApp?%5B%22ready%2Fweb%22%5D'));
		assert.ok(html.includes('command:lokalyft.showAppTerminal?%5B%22ready%2Fweb%22%5D'));
		assert.match(html, /class="service-button service-terminal"[^>]*aria-label="Show terminal for ready\/web"[^>]*><svg class="terminal-icon"[^>]*aria-hidden="true">[\s\S]*?<\/svg><\/a>/);
		assert.ok(!html.includes('command:lokalyft.showAppTerminal?%5B%22ready%2Fapi%22%5D'));
		assert.ok(html.includes('command:lokalyft.runApp?%5B%22ready%2Fapi%22%5D'));
		assert.ok(html.includes('command:lokalyft.setHostApp?%5B%22ready%2Fapi%22%5D'));
		assert.ok(html.includes('aria-label="Make ready/web the host app"'));
		const hostHtml = sidebarHtml('style', 'source', state.clonedRepositories, state.pendingRepositories, state.repositories, new Set(['ready/web']), 'ready/web');
		assert.ok(hostHtml.includes('<li class="service-row host-app">'));
		assert.ok(!hostHtml.includes('<span class="service-button disabled host-service"'));
		assert.ok(hostHtml.includes('command:lokalyft.clearHostApp?%5B%22ready%2Fweb%22%5D'));
		assert.ok(hostHtml.includes('aria-label="Remove ready/web as host app"'));
		assert.ok(!html.includes('command:lokalyft.clearHostApp'));
		assert.ok(html.includes('Needs cloning'));
		assert.ok(html.includes('Clone to Run'));
	});

	test('setup screen provides configuration and skip actions and escapes errors', () => {
		const html = setupHtml('vscode-resource:/sidebar.css', 'vscode-resource:', 'vscode-resource:/logo.svg', { kind: 'empty' });
		assert.ok(html.includes('Welcome to Lokalyft!'));
		assert.ok(html.includes('href="command:lokalyft.addRepository"'));
		assert.ok(html.includes('class="secondary-button" href="command:lokalyft.findRepositories">Find Local Repositories</a>'));
		assert.ok(html.includes('href="command:lokalyft.openConfiguration"'));
		assert.ok(html.includes('href="command:lokalyft.showActions"'));
		const invalid = setupHtml('vscode-resource:/sidebar.css', 'vscode-resource:', 'vscode-resource:/logo.svg',
			{ kind: 'invalid', message: '<invalid & unsafe>' });
		assert.ok(invalid.includes('&lt;invalid &amp; unsafe&gt;'));
		assert.ok(!invalid.includes('<invalid & unsafe>'));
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
