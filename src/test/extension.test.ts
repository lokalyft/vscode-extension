import * as assert from 'assert';
import * as vscode from 'vscode';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { actionGroups, sidebarHtml } from '../sidebar';

suite('Extension Test Suite', () => {
	vscode.window.showInformationMessage('Start all tests.');

	test('Activity Bar cards retain each grouped action', () => {
		assert.deepStrictEqual(actionGroups.map(group => ({
			label: group.label,
			commands: group.actions.map(action => action.command)
		})), [
			{ label: 'Setup Repositories', commands: ['lokalyft.setupRepositories', 'lokalyft.updateRepositoryDirectory', 'lokalyft.updateRepositoryPath'] },
			{ label: 'Run Apps', commands: ['lokalyft.runApps', 'lokalyft.stopApps'] },
			{ label: 'Config', commands: ['lokalyft.openConfiguration'] }
		]);
		const html = sidebarHtml('vscode-resource:/sidebar.css', 'vscode-resource:');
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
