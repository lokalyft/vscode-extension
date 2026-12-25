import * as assert from 'assert';
import * as vscode from 'vscode';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { promptFoundRepositories, promptRepository, selectRepositoryFolder } from '../addRepository';
import { actionGroups, configurationState, setupHtml, sidebarHtml } from '../sidebar';

suite('Extension Test Suite', () => {
	vscode.window.showInformationMessage('Start all tests.');

	test('Activity Bar cards retain each grouped action', () => {
		assert.deepStrictEqual(actionGroups.map(group => ({
			label: group.label,
			commands: group.actions.map(action => action.command)
		})), [
			{ label: 'Setup Repositories', commands: ['lokalyft.addRepository', 'lokalyft.findRepositories', 'lokalyft.setupRepositories'] },
			{ label: 'Run Apps', commands: ['lokalyft.runApps', 'lokalyft.stopApps'] },
			{ label: 'Config', commands: ['lokalyft.openConfiguration'] }
		]);
		const html = sidebarHtml('vscode-resource:/sidebar.css', 'vscode-resource:');
		assert.ok(html.includes('class="secondary-button" href="command:lokalyft.findRepositories"'));
		assert.ok(html.includes('<span>Find Local Repositories</span>'));
		const cards = [...html.matchAll(/<details class="card" open>([\s\S]*?)<\/details>/g)];
		assert.strictEqual(cards.length, actionGroups.length);
		actionGroups.forEach((group, index) => {
			assert.ok(cards[index][1].includes(`<summary>${group.label}</summary>`));
			assert.deepStrictEqual(
				[...cards[index][1].matchAll(/href="command:([^"]+)"/g)].map(match => match[1]),
				group.actions.map(action => action.command)
			);
		});
	});

	test('distinguishes empty, configured and invalid configurations', () => {
		for (const contents of ['', '  ', '{}', '{"repositories":[]}']) {
			assert.deepStrictEqual(configurationState(contents), { kind: 'empty' });
		}
		assert.deepStrictEqual(configurationState(JSON.stringify({
			repositories: [{ name: 'app', mainBranch: 'main', url: 'source', packageManager: 'npm', apps: [] }]
		})), { kind: 'configured', pendingCount: 0 });
		assert.strictEqual(configurationState('{"repositories":').kind, 'invalid');
		assert.strictEqual(configurationState('{"repositories":[{}]}').kind, 'invalid');
	});

	test('highlights Clone only while repositories are pending', () => {
		const configured = { name: 'ready', mainBranch: 'main', url: 'source', packageManager: 'npm', apps: [] };
		const pending = { name: 'new', url: 'source', apps: [], pendingDiscovery: true };
		const state = configurationState(JSON.stringify({ repositories: [configured, pending] }));
		assert.deepStrictEqual(state, { kind: 'configured', pendingCount: 1 });
		assert.ok(sidebarHtml('style', 'source', state.kind === 'configured' ? state.pendingCount : 0)
			.includes('class="pending-clone" href="command:lokalyft.setupRepositories" aria-label="Setup Repositories: Clone, 1 pending"'));
		assert.ok(!sidebarHtml('style', 'source', 0).includes('class="pending-clone"'));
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
				repositories: ['first', 'second'].map(name => ({
					name, mainBranch: 'main', url: 'source', packageManager: 'npm',
					apps: name === 'first'
						? [{ name: 'web', directory: '.' }, { name: 'admin', directory: 'admin' }]
						: [{ name: 'web', directory: '.' }]
				}))
			})));
			await vscode.commands.executeCommand('lokalyft.runApps');
			assert.ok(vscode.window.terminals.some(terminal => terminal.name === 'Lokalyft: first/web'));
			assert.ok(vscode.window.terminals.some(terminal => terminal.name === 'Lokalyft: first/admin'));
			assert.ok(vscode.window.terminals.some(terminal => terminal.name === 'Lokalyft: second/web'));
			unrelated = vscode.window.createTerminal('Unrelated test terminal');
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
