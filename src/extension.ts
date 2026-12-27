import { spawn } from 'node:child_process';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { promptFoundRepositories, promptRepository, selectRepositoryFolder } from './addRepository';
import { AppUrlParser, browserLaunchNames, BrowserLaunch } from './appUrls';
import { ensureConfiguration } from './configuration';
import { discoverRepository, findRepositories, withFoundRepositories } from './findRepositories';
import { parseConfig, pendingRepositories, runApps, setupRepositories, withAddedRepository, withClonedRepository, withHostApp, withRepositoryDirectory } from './repositories';
import { configurationState, LokalyftSidebarProvider } from './sidebar';

interface AppTerminal {
	name: string;
	running: boolean;
	url?: string;
	execution?: vscode.TerminalShellExecution;
	timer?: ReturnType<typeof setTimeout>;
	integrationListener?: vscode.Disposable;
	browserLaunch?: BrowserLaunch;
}

export function activate(context: vscode.ExtensionContext) {
	const output = vscode.window.createOutputChannel('Lokalyft');
	const appTerminals = new Map<vscode.Terminal, AppTerminal>();
	context.subscriptions.push(output);
	context.subscriptions.push(vscode.window.onDidCloseTerminal(terminal => {
		const app = appTerminals.get(terminal);
		if (app?.timer) {
			clearTimeout(app.timer);
		}
		app?.integrationListener?.dispose();
		app?.browserLaunch?.cancel(new Error(`${app.name} terminal closed before the browser opened.`));
		appTerminals.delete(terminal);
		void sidebar.refresh();
	}));
	context.subscriptions.push(vscode.window.onDidEndTerminalShellExecution(event => {
		const app = appTerminals.get(event.terminal);
		if (app && app.execution === event.execution) {
			app.running = false;
			app.url = undefined;
			app.browserLaunch?.cancel(new Error(`${app.name} exited before the browser opened.`));
			void sidebar.refresh();
		}
	}));
	context.subscriptions.push({
		dispose: () => {
			for (const app of appTerminals.values()) {
				if (app.timer) {
					clearTimeout(app.timer);
				}
				app.integrationListener?.dispose();
				app.browserLaunch?.cancel();
			}
		}
	});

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

	const sidebar = new LokalyftSidebarProvider(context.extensionUri, configurationUri,
		() => new Set([...appTerminals.values()].filter(app => app.running).map(app => app.name)));
	const configWatcher = vscode.workspace.createFileSystemWatcher(
		new vscode.RelativePattern(context.globalStorageUri, '.lokalyft.config.json')
	);
	context.subscriptions.push(
		vscode.window.registerWebviewViewProvider('lokalyft.actions', sidebar),
		vscode.commands.registerCommand('lokalyft.showActions', () => sidebar.showActions()),
		vscode.workspace.onDidSaveTextDocument(document => {
			if (document.uri.toString() === vscode.Uri.joinPath(context.globalStorageUri, '.lokalyft.config.json').toString()) {
				void sidebar.refresh(true);
			}
		}),
		configWatcher,
		configWatcher.onDidCreate(() => void sidebar.refresh(true)),
		configWatcher.onDidChange(() => void sidebar.refresh(true)),
		configWatcher.onDidDelete(() => void sidebar.refresh(true))
	);

	context.subscriptions.push(vscode.commands.registerCommand('lokalyft.openConfiguration', async () => {
		try {
			const document = await vscode.workspace.openTextDocument(await configurationUri());
			await vscode.window.showTextDocument(document);
		} catch (error) {
			reportError(error);
		}
	}));

	let addingRepository = false;
	context.subscriptions.push(vscode.commands.registerCommand('lokalyft.addRepository', async () => {
		if (addingRepository) {
			void vscode.window.showWarningMessage('Lokalyft: Finish the current repository operation first.');
			return;
		}
		addingRepository = true;
		try {
			const configUri = await configurationUri();
			const readConfiguration = async () => {
				if (vscode.workspace.textDocuments.some(document => document.uri.toString() === configUri.toString() && document.isDirty)) {
					throw new Error('Save the Lokalyft configuration before adding a repository.');
				}
				return Buffer.from(await vscode.workspace.fs.readFile(configUri)).toString('utf8');
			};
			const contents = await readConfiguration();
			const state = configurationState(contents);
			if (state.kind === 'invalid') {
				throw new Error(state.message);
			}
			const repository = await promptRepository(contents);
			if (!repository) {
				return;
			}
			const latestContents = await readConfiguration();
			await vscode.workspace.fs.writeFile(configUri, Buffer.from(withAddedRepository(latestContents, repository), 'utf8'));
			await sidebar.refresh(true);
			void vscode.window.showInformationMessage(`Lokalyft: Added ${repository.name}. Clone repositories to set it up locally.`);
		} catch (error) {
			reportError(error);
		} finally {
			addingRepository = false;
		}
	}));

	context.subscriptions.push(vscode.commands.registerCommand('lokalyft.findRepositories', async () => {
		if (addingRepository) {
			void vscode.window.showWarningMessage('Lokalyft: Finish the current repository operation first.');
			return;
		}
		addingRepository = true;
		try {
			const configUri = await configurationUri();
			const readConfiguration = async () => {
				if (vscode.workspace.textDocuments.some(document => document.uri.toString() === configUri.toString() && document.isDirty)) {
					throw new Error('Save the Lokalyft configuration before finding repositories.');
				}
				const contents = Buffer.from(await vscode.workspace.fs.readFile(configUri)).toString('utf8');
				const state = configurationState(contents);
				if (state.kind === 'invalid') {
					throw new Error(state.message);
				}
				return contents;
			};
			await readConfiguration();
			const destination = await selectRepositoryFolder(context.globalState, 'Select repository root folder');
			if (!destination) {
				return;
			}
			const found = await vscode.window.withProgress({
				location: vscode.ProgressLocation.Notification,
				title: 'Lokalyft: Finding local repositories'
			}, () => findRepositories(destination.fsPath));
			let selectedRepositories = found.repositories;
			if (found.repositories.length) {
				const selected = await promptFoundRepositories(found.repositories);
				if (selected === undefined) {
					return;
				}
				if (!selected.length) {
					void vscode.window.showInformationMessage('Lokalyft: No repositories selected.');
					return;
				}
				selectedRepositories = selected;
			}
			const result = withFoundRepositories(await readConfiguration(), selectedRepositories);
			const skipped = [...found.skipped, ...result.skipped];
			if (result.added || result.updated) {
				await vscode.workspace.fs.writeFile(configUri, Buffer.from(result.contents, 'utf8'));
				await sidebar.refresh(true);
			}
			if (skipped.length) {
				output.appendLine('\nItems skipped during discovery:');
				for (const reason of skipped) {
					output.appendLine(reason);
				}
				output.show(true);
				void vscode.window.showWarningMessage(`Lokalyft: Added ${result.added}, updated ${result.updated}, and skipped ${skipped.length} items. See the Lokalyft output for details.`);
			} else {
				void vscode.window.showInformationMessage(`Lokalyft: Added ${result.added} and updated ${result.updated} repositories.`);
			}
		} catch (error) {
			reportError(error);
		} finally {
			addingRepository = false;
		}
	}));

	context.subscriptions.push(vscode.commands.registerCommand('lokalyft.setupRepositories', async () => {
		if (addingRepository) {
			void vscode.window.showWarningMessage('Lokalyft: Finish the current repository operation first.');
			return;
		}
		addingRepository = true;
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
			if (configurationState(configContents).kind === 'empty') {
				void vscode.window.showInformationMessage('Lokalyft: No repositories are pending cloning.');
				return;
			}
			if (!pendingRepositories(parseConfig(configContents).repositories).length) {
				void vscode.window.showInformationMessage('Lokalyft: No repositories are pending cloning.');
				return;
			}
			const destination = await selectRepositoryFolder(context.globalState, 'Select repository destination');
			if (!destination) {
				return;
			}

			if (vscode.workspace.textDocuments.some(document => document.uri.toString() === configUri.toString() && document.isDirty)) {
				throw new Error('Save the Lokalyft configuration before running repository setup.');
			}
			const latestContents = Buffer.from(await vscode.workspace.fs.readFile(configUri)).toString('utf8');
			const config = parseConfig(latestContents);
			const repositories = pendingRepositories(config.repositories);
			if (!repositories.length) {
				void vscode.window.showInformationMessage('Lokalyft: No repositories are pending cloning.');
				return;
			}
			if (!config.repositoryDirectory) {
				await vscode.workspace.fs.writeFile(configUri, Buffer.from(withRepositoryDirectory(latestContents, destination.fsPath), 'utf8'));
			}
			output.clear();
			const skipped: string[] = [];
			await vscode.window.withProgress({
				location: vscode.ProgressLocation.Notification,
				title: 'Lokalyft: Setting up repositories'
			}, async progress => {
				await setupRepositories(repositories, destination.fsPath, async (command, args, cwd) => {
					progress.report({ message: `${command} ${args.join(' ')}` });
					output.appendLine(`\n> ${command} ${args.join(' ')} (in ${cwd})`);
					await runCommand(command, args, cwd, output);
				}, async (repository, target) => {
					progress.report({ message: `Discovering details for ${repository.name}` });
					const found = await discoverRepository(target);
					skipped.push(...found.skipped);
					for (const reason of found.skipped) { output.appendLine(`Skipped during discovery: ${reason}`); }
					if (!found.repository) {
						throw new Error(`Could not discover details for ${repository.name}: ${found.skipped.join(' ')}`);
					}
					if (vscode.workspace.textDocuments.some(document => document.uri.toString() === configUri.toString() && document.isDirty)) {
						throw new Error('Save the Lokalyft configuration before saving discovered repository details.');
					}
					const latest = Buffer.from(await vscode.workspace.fs.readFile(configUri)).toString('utf8');
					await vscode.workspace.fs.writeFile(configUri, Buffer.from(withClonedRepository(latest, repository, found.repository), 'utf8'));
					await sidebar.refresh(true);
					return found.repository;
				});
			});
			if (skipped.length) {
				output.show(true);
				void vscode.window.showWarningMessage(`Lokalyft: Repository setup completed with ${skipped.length} skipped items. See the Lokalyft output for details.`);
			} else {
				void vscode.window.showInformationMessage('Lokalyft: Repository setup completed.');
			}
		} catch (error) {
			reportError(error);
		} finally {
			addingRepository = false;
		}
	}));

	let startingApps = false;
	const startApps = async (selectedApp?: string) => {
		if (startingApps) {
			void vscode.window.showWarningMessage('Lokalyft: Apps are already starting.');
			return;
		}
		startingApps = true;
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
			const config = parseConfig(configContents);
			const { repositoryDirectory, hostApp } = config;
			const available = config.repositories.filter(repository => !repository.pendingDiscovery);
			const configuredNames = available.flatMap(repository => repository.apps.map(app => `${repository.name}/${app.name}`));
			if (selectedApp && !configuredNames.includes(selectedApp)) {
				throw new Error(`App not found or pending cloning: ${selectedApp}.`);
			}
			const running = new Set([...appTerminals.values()].filter(app => app.running).map(app => app.name));
			const repositories = available.map(repository => ({
				...repository,
				apps: repository.apps.filter(app => {
					const name = `${repository.name}/${app.name}`;
					return (!selectedApp || selectedApp === name) && !running.has(name);
				})
			})).filter(repository => repository.apps.length);
			if (!repositories.length) {
				void vscode.window.showInformationMessage('Lokalyft: No apps to start.');
				return;
			}
			const missing = repositoryDirectory ? [] : repositories.filter(repository => repository.apps.length && !repository.directory);
			if (missing.length) {
				const selected = await vscode.window.showErrorMessage(
					`Lokalyft: No folder configured for: ${missing.map(repository => repository.name).join(', ')}. Set repositoryDirectory or each repository's directory in the configuration.`,
					'Open Configuration'
				);
				if (selected === 'Open Configuration') {
					await vscode.commands.executeCommand('lokalyft.openConfiguration');
				}
				return;
			}

			let browserLaunch: BrowserLaunch | undefined;
			let browserTimeout: ReturnType<typeof setTimeout> | undefined;
			const launchNames = browserLaunchNames(configuredNames, hostApp, selectedApp);
			if (hostApp && launchNames) {
				browserLaunch = new BrowserLaunch(
					launchNames,
					hostApp,
					async url => vscode.env.openExternal(vscode.Uri.parse(url)),
					error => {
						if (browserTimeout) {
							clearTimeout(browserTimeout);
						}
						if (error) {
							reportError(error);
						}
					}
				);
				browserTimeout = setTimeout(() => browserLaunch?.cancel(
					new Error('Timed out waiting for app Local: URLs; the browser was not opened.')
				), 60000);
				for (const app of appTerminals.values()) {
					if (app.running && launchNames.includes(app.name)) {
						app.browserLaunch?.cancel();
						app.browserLaunch = browserLaunch;
						if (app.url) {
							browserLaunch.update(app.name, app.url);
						}
					}
				}
			} else if (!selectedApp) {
				void vscode.window.showWarningMessage(hostApp
					? 'Lokalyft: The host app is pending cloning; the browser will not open automatically.'
					: 'Lokalyft: hostApp is not configured; the browser will not open automatically.');
			}
			try {
				await runApps(repositories, repositoryDirectory, async (command, args, cwd, repository, configuredApp) => {
					const appName = `${repository.name}/${configuredApp.name}`;
					const terminal = vscode.window.createTerminal({
						name: `Lokalyft: ${appName}`,
						cwd: vscode.Uri.file(cwd)
					});
					const app: AppTerminal = { name: appName, running: true, browserLaunch };
					appTerminals.set(terminal, app);
					void sidebar.refresh();
					const start = (integration: vscode.TerminalShellIntegration) => {
						if (app.timer) {
							clearTimeout(app.timer);
							app.timer = undefined;
						}
						try {
							const execution = integration.executeCommand(command, args);
							app.execution = execution;
							const parser = new AppUrlParser();
							void (async () => {
								for await (const chunk of execution.read()) {
									const url = parser.push(chunk);
									if (url && !app.url && app.running && appTerminals.has(terminal)) {
										app.url = url;
										app.browserLaunch?.update(app.name, url);
									}
								}
							})().catch(error => {
								app.browserLaunch?.cancel();
								reportError(error);
							});
						} catch (error) {
							app.running = false;
							app.browserLaunch?.cancel();
							void sidebar.refresh();
							reportError(error);
						}
					};
					app.integrationListener = vscode.window.onDidChangeTerminalShellIntegration(event => {
						if (event.terminal === terminal && event.shellIntegration) {
							app.integrationListener?.dispose();
							app.integrationListener = undefined;
							start(event.shellIntegration);
						}
					});
					app.timer = setTimeout(() => {
						app.integrationListener?.dispose();
						app.integrationListener = undefined;
						app.timer = undefined;
						try {
							terminal.sendText(`${command} ${args.join(' ')}`);
							app.browserLaunch?.cancel();
							void vscode.window.showWarningMessage(`Lokalyft: Shell integration is unavailable for ${appName}; its URL cannot be tracked.`);
						} catch (error) {
							app.running = false;
							app.browserLaunch?.cancel();
							void sidebar.refresh();
							reportError(error);
						}
					}, 3000);
					if (terminal.shellIntegration) {
						app.integrationListener.dispose();
						app.integrationListener = undefined;
						start(terminal.shellIntegration);
					}
					terminal.show();
				});
			} catch (error) {
				browserLaunch?.cancel();
				throw error;
			}
		} catch (error) {
			reportError(error);
		} finally {
			startingApps = false;
		}
	};
	context.subscriptions.push(vscode.commands.registerCommand('lokalyft.runApps', () => startApps()));
	context.subscriptions.push(vscode.commands.registerCommand('lokalyft.runApp', (name: unknown) => {
		if (typeof name !== 'string' || !name) {
			reportError(new Error('Invalid app name.'));
			return;
		}
		return startApps(name);
	}));
	let settingHostApp = false;
	const updateHostApp = async (name: unknown, clear: boolean) => {
		if ((clear && (typeof name !== 'string' || !name)) ||
			(!clear && name !== undefined && (typeof name !== 'string' || !name))) {
			reportError(new Error('Invalid app name.'));
			return;
		}
		if (addingRepository || startingApps || settingHostApp) {
			void vscode.window.showWarningMessage('Lokalyft: Finish the current operation before changing the host app.');
			return;
		}
		settingHostApp = true;
		try {
			const configUri = await configurationUri();
			if (vscode.workspace.textDocuments.some(document => document.uri.toString() === configUri.toString() && document.isDirty)) {
				throw new Error('Save the Lokalyft configuration before changing the host app.');
			}
			const contents = Buffer.from(await vscode.workspace.fs.readFile(configUri)).toString('utf8');
			let hostApp = name;
			if (clear) {
				if (parseConfig(contents).hostApp !== name) {
					throw new Error('The host app has changed. Refresh the Actions panel and try again.');
				}
				hostApp = undefined;
			} else if (hostApp === undefined) {
				const config = parseConfig(contents);
				const apps = config.repositories.filter(repository => !repository.pendingDiscovery)
					.flatMap(repository => repository.apps.map(app => `${repository.name}/${app.name}`));
				hostApp = await vscode.window.showQuickPick(apps, { placeHolder: 'Select the app whose URL should open automatically' });
				if (!hostApp) {
					return;
				}
			}
			if (!clear && typeof hostApp !== 'string') {
				throw new Error('Invalid app name.');
			}
			await vscode.workspace.fs.writeFile(configUri, Buffer.from(withHostApp(contents, typeof hostApp === 'string' ? hostApp : undefined), 'utf8'));
			if (clear) {
				for (const app of appTerminals.values()) {
					app.browserLaunch?.cancel();
				}
			}
			await sidebar.refresh(true);
			void vscode.window.showInformationMessage(clear ? 'Lokalyft: Host app selection removed.' : `Lokalyft: ${hostApp} is now the host app.`);
		} catch (error) {
			reportError(error);
		} finally {
			settingHostApp = false;
		}
	};
	context.subscriptions.push(
		vscode.commands.registerCommand('lokalyft.setHostApp', (name: unknown) => updateHostApp(name, false)),
		vscode.commands.registerCommand('lokalyft.clearHostApp', (name: unknown) => updateHostApp(name, true))
	);

	const stopApps = (name?: string) => {
		if (startingApps) {
			void vscode.window.showWarningMessage('Lokalyft: Wait until apps have finished starting before stopping them.');
			return;
		}
		const terminals = [...appTerminals].filter(([, app]) => !name || app.name === name);
		if (!terminals.length) {
			void vscode.window.showInformationMessage(name ? `Lokalyft: No terminal for ${name}.` : 'Lokalyft: No app terminals to stop.');
			return;
		}

		for (const [terminal, app] of terminals) {
			if (app.timer) {
				clearTimeout(app.timer);
			}
			app.integrationListener?.dispose();
			app.browserLaunch?.cancel();
			appTerminals.delete(terminal);
			terminal.dispose();
		}
		void sidebar.refresh();
		void vscode.window.showInformationMessage(name ? `Lokalyft: ${name} stopped.` : 'Lokalyft: App terminals stopped.');
	};
	context.subscriptions.push(vscode.commands.registerCommand('lokalyft.stopApps', () => stopApps()));
	context.subscriptions.push(vscode.commands.registerCommand('lokalyft.stopApp', (name: unknown) => {
		if (typeof name !== 'string' || !name) {
			reportError(new Error('Invalid app name.'));
			return;
		}
		stopApps(name);
	}));
	context.subscriptions.push(vscode.commands.registerCommand('lokalyft.showAppTerminal', (name: unknown) => {
		if (typeof name !== 'string' || !name) {
			reportError(new Error('Invalid app name.'));
			return;
		}
		const terminal = [...appTerminals].find(([, app]) => app.name === name && app.running)?.[0];
		if (!terminal) {
			void vscode.window.showWarningMessage(`Lokalyft: No running terminal for ${name}.`);
			return;
		}
		terminal.show();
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
