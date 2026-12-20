import { spawn } from 'node:child_process';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { ensureConfiguration } from './configuration';
import { parseConfig, setupRepositories } from './repositories';

export function activate(context: vscode.ExtensionContext) {
	const output = vscode.window.createOutputChannel('Lokalyft');
	context.subscriptions.push(output);

	const configurationUri = async () => vscode.Uri.file(await ensureConfiguration(
		context.globalStorageUri.fsPath,
		path.join(context.extensionPath, '.lokalyft.json')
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
			const repositories = parseConfig(Buffer.from(contents).toString('utf8'));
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
