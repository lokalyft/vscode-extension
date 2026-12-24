import { spawn } from 'node:child_process';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { ensureConfiguration } from './configuration';
import { parseConfig, runApps, setupRepositories, withRepositoryDirectory, withRepositoryPath } from './repositories';

export function activate(context: vscode.ExtensionContext) {
	const output = vscode.window.createOutputChannel('Lokalyft');
	const appTerminals = new Set<vscode.Terminal>();
	context.subscriptions.push(output);
	context.subscriptions.push(vscode.window.onDidCloseTerminal(terminal => appTerminals.delete(terminal)));

	const configurationUri = async () => vscode.Uri.file(await ensureConfiguration(
		context.globalStorageUri.fsPath,
		path.join(context.extensionPath, '.lokalyft.config.json')
	));
	const reportError = (error: unknown) => {
		const message = error instanceof Error ? error.message : String(error);
		output.appendLine(`\nError: ${message}`);
		output.show(true);
		void vscode.window.showErrorMessage(`Lokalyft: ${message} See the Lokalyft output for details.`);
	};

	context.subscriptions.push(vscode.commands.registerCommand('lokalyft.openConfiguration', async () => {
		try {
			const document = await vscode.workspace.openTextDocument(await configurationUri());
			await vscode.window.showTextDocument(document);
		} catch (error) {
			reportError(error);
		}
	}));

	context.subscriptions.push(vscode.commands.registerCommand('lokalyft.updateRepositoryDirectory', async () => {
		try {
			const configUri = await configurationUri();
			if (vscode.workspace.textDocuments.some(document => document.uri.toString() === configUri.toString() && document.isDirty)) {
				throw new Error('Save the Lokalyft configuration before updating the repository folder.');
			}
			let contents: Uint8Array;
			try {
				contents = await vscode.workspace.fs.readFile(configUri);
			} catch (error) {
				throw new Error(`Could not read ${configUri.toString()}: ${error instanceof Error ? error.message : String(error)}`);
			}
			const configContents = Buffer.from(contents).toString('utf8');
			parseConfig(configContents);
			const destination = await vscode.window.showOpenDialog({
				canSelectFiles: false,
				canSelectFolders: true,
				canSelectMany: false,
				openLabel: 'Select repository root folder'
			});
			if (!destination?.length) {
				return;
			}
			if (destination[0].scheme !== 'file') {
				throw new Error('Please select a local folder as the repository root.');
			}

			await vscode.workspace.fs.writeFile(
				configUri,
				Buffer.from(withRepositoryDirectory(configContents, destination[0].fsPath), 'utf8')
			);
			void vscode.window.showInformationMessage(`Lokalyft: Repository root updated to ${destination[0].fsPath}.`);
		} catch (error) {
			reportError(error);
		}
	}));

	context.subscriptions.push(vscode.commands.registerCommand('lokalyft.updateRepositoryPath', async () => {
		try {
			const configUri = await configurationUri();
			if (vscode.workspace.textDocuments.some(document => document.uri.toString() === configUri.toString() && document.isDirty)) {
				throw new Error('Save the Lokalyft configuration before updating a repository folder.');
			}
			let contents: Uint8Array;
			try {
				contents = await vscode.workspace.fs.readFile(configUri);
			} catch (error) {
				throw new Error(`Could not read ${configUri.toString()}: ${error instanceof Error ? error.message : String(error)}`);
			}
			const configContents = Buffer.from(contents).toString('utf8');
			const { repositories } = parseConfig(configContents);
			const repositoryName = await vscode.window.showQuickPick(
				repositories.map(repository => repository.name),
				{ placeHolder: 'Select a repository to update' }
			);
			if (!repositoryName) {
				return;
			}
			const destination = await vscode.window.showOpenDialog({
				canSelectFiles: false,
				canSelectFolders: true,
				canSelectMany: false,
				openLabel: `Select ${repositoryName} folder`
			});
			if (!destination?.length) {
				return;
			}
			if (destination[0].scheme !== 'file') {
				throw new Error('Please select a local folder for the repository.');
			}

			await vscode.workspace.fs.writeFile(
				configUri,
				Buffer.from(withRepositoryPath(configContents, repositoryName, destination[0].fsPath), 'utf8')
			);
			void vscode.window.showInformationMessage(`Lokalyft: Folder for ${repositoryName} updated to ${destination[0].fsPath}.`);
		} catch (error) {
			reportError(error);
		}
	}));

	context.subscriptions.push(vscode.commands.registerCommand('lokalyft.setupRepositories', async () => {
		try {
			if (vscode.workspace.workspaceFolders?.length && !vscode.workspace.isTrusted) {
				throw new Error('Trust this workspace before running repository setup.');
			}

			const configUri = await configurationUri();
			if (vscode.workspace.textDocuments.some(document => document.uri.toString() === configUri.toString() && document.isDirty)) {
				throw new Error('Save the Lokalyft configuration before running repository setup.');
			}
			let contents: Uint8Array;
			try {
				contents = await vscode.workspace.fs.readFile(configUri);
			} catch (error) {
				throw new Error(`Could not read ${configUri.toString()}: ${error instanceof Error ? error.message : String(error)}`);
			}
			const configContents = Buffer.from(contents).toString('utf8');
			const { repositories } = parseConfig(configContents);
			const destination = await vscode.window.showOpenDialog({
				canSelectFiles: false,
				canSelectFolders: true,
				canSelectMany: false,
				openLabel: 'Select repository destination'
			});
			if (!destination?.length) {
				return;
			}
			if (destination[0].scheme !== 'file') {
				throw new Error('Please select a local folder as the repository destination.');
			}

			await vscode.workspace.fs.writeFile(configUri, Buffer.from(withRepositoryDirectory(configContents, destination[0].fsPath), 'utf8'));
			output.clear();
			await vscode.window.withProgress({
				location: vscode.ProgressLocation.Notification,
				title: 'Lokalyft: Setting up repositories'
			}, async progress => {
				await setupRepositories(repositories, destination[0].fsPath, async (command, args, cwd) => {
					progress.report({ message: `${command} ${args.join(' ')}` });
					output.appendLine(`\n> ${command} ${args.join(' ')} (in ${cwd})`);
					await runCommand(command, args, cwd, output);
				});
			});
			void vscode.window.showInformationMessage('Lokalyft: Repository setup completed.');
		} catch (error) {
			reportError(error);
		}
	}));

	context.subscriptions.push(vscode.commands.registerCommand('lokalyft.runApps', async () => {
		try {
			if (vscode.workspace.workspaceFolders?.length && !vscode.workspace.isTrusted) {
				throw new Error('Trust this workspace before running apps.');
			}

			const configUri = await configurationUri();
			if (vscode.workspace.textDocuments.some(document => document.uri.toString() === configUri.toString() && document.isDirty)) {
				throw new Error('Save the Lokalyft configuration before running apps.');
			}
			let contents: Uint8Array;
			try {
				contents = await vscode.workspace.fs.readFile(configUri);
			} catch (error) {
				throw new Error(`Could not read ${configUri.toString()}: ${error instanceof Error ? error.message : String(error)}`);
			}
			const configContents = Buffer.from(contents).toString('utf8');
			const { repositories, repositoryDirectory } = parseConfig(configContents);
			const missing = repositoryDirectory ? [] : repositories.filter(repository => !repository.directory);
			if (missing.length) {
				const rootAction = 'Choose Shared Root';
				const individualAction = 'Choose Repository Folder';
				const selected = await vscode.window.showErrorMessage(
					`Lokalyft: No folder configured for: ${missing.map(repository => repository.name).join(', ')}.`,
					rootAction,
					individualAction
				);
				if (selected === rootAction) {
					await vscode.commands.executeCommand('lokalyft.updateRepositoryDirectory');
				} else if (selected === individualAction) {
					await vscode.commands.executeCommand('lokalyft.updateRepositoryPath');
				}
				return;
			}

			await runApps(repositories, repositoryDirectory, async (command, args, cwd) => {
				const terminal = vscode.window.createTerminal({
					name: `Lokalyft: ${path.basename(cwd)}`,
					cwd: vscode.Uri.file(cwd)
				});
				appTerminals.add(terminal);
				terminal.show();
				terminal.sendText(`${command} ${args.join(' ')}`);
			});
		} catch (error) {
			reportError(error);
		}
	}));

	context.subscriptions.push(vscode.commands.registerCommand('lokalyft.stopApps', () => {
		if (!appTerminals.size) {
			void vscode.window.showInformationMessage('Lokalyft: No app terminals to stop.');
			return;
		}

		for (const terminal of appTerminals) {
			terminal.dispose();
		}
		appTerminals.clear();
		void vscode.window.showInformationMessage('Lokalyft: App terminals stopped.');
	}));
}

function runCommand(command: string, args: string[], cwd: string, output: vscode.OutputChannel): Promise<void> {
	return new Promise((resolve, reject) => {
		// Windows package-manager shims are batch files and require cmd.exe.
		const isWindowsPackageManager = process.platform === 'win32' && (command === 'npm' || command === 'pnpm');
		const executable = isWindowsPackageManager ? 'cmd.exe' : command;
		const commandArgs = isWindowsPackageManager ? ['/d', '/s', '/c', `${command} install`] : args;
		const child = spawn(executable, commandArgs, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
		child.stdout.on('data', (data: Buffer) => output.append(data.toString()));
		child.stderr.on('data', (data: Buffer) => output.append(data.toString()));
		child.on('error', error => reject(new Error(`Could not start ${command}: ${error.message}`)));
		child.on('close', (code, signal) => {
			if (code === 0) {
				resolve();
			} else {
				reject(new Error(`${command} failed ${signal ? `with signal ${signal}` : `with exit code ${code}`}.`));
			}
		});
	});
}

export function deactivate() {}
