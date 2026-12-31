import { spawn } from 'node:child_process';
import { realpath, stat } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { promptFoundRepositories, promptRepository, selectRepositoryFolder } from './addRepository';
import { promptAppRunSettings } from './appRunSettings';
import { AppChecks } from './appChecks';
import { AppLogParser, AppLogStore } from './appLogs';
import { AppUrlParser, browserLaunchNames, BrowserLaunch } from './appUrls';
import { ensureConfiguration } from './configuration';
import { DependencyAudit } from './dependencyAudit';
import { discoverRepository, findRepositories, withFoundRepositories } from './findRepositories';
import { additionalScripts, LokalyftConfig, parseConfig, pendingRepositories, runApps, scriptArgs, setupRepositories, validateAppRunCommand, withAddedRepository, withAppRunSettings, withClonedRepository, withEnabledState, withHostApp, withRepositoryDirectory } from './repositories';
import { configurationState, LokalyftSidebarProvider } from './sidebar';

interface AppTerminal {
	name: string;
	primary: boolean;
	running: boolean;
	url?: string;
	execution?: vscode.TerminalShellExecution;
	startNext?: () => void;
	timer?: ReturnType<typeof setTimeout>;
	integrationListener?: vscode.Disposable;
	startListener?: vscode.Disposable;
	browserLaunch?: BrowserLaunch;
}

type HostPickItem = vscode.QuickPickItem & { hostApp: string | null };

export async function downloadConfiguration(
	source: vscode.Uri,
	showSaveDialog: (options: vscode.SaveDialogOptions) => Thenable<vscode.Uri | undefined> = options => vscode.window.showSaveDialog(options)
): Promise<vscode.Uri | undefined> {
	const ensureSaved = () => {
		if (vscode.workspace.textDocuments.some(document => document.uri.toString() === source.toString() && document.isDirty)) {
			throw new Error('Save the Lokalyft configuration before downloading it.');
		}
	};
	ensureSaved();
	const folder = vscode.workspace.workspaceFolders?.[0]?.uri ?? vscode.Uri.file(os.homedir());
	const destination = await showSaveDialog({
		defaultUri: vscode.Uri.joinPath(folder, 'lokalyft.config.json'),
		filters: { 'JSON files': ['json'] },
		saveLabel: 'Download Configuration'
	});
	if (!destination) {
		return;
	}
	ensureSaved();
	if (destination.toString() === source.toString()) {
		throw new Error('Choose a different destination for the configuration copy.');
	}
	const contents = await vscode.workspace.fs.readFile(source);
	ensureSaved();
	await vscode.workspace.fs.writeFile(destination, contents);
	return destination;
}

interface ImportPrompts {
	select(options: vscode.OpenDialogOptions): Thenable<vscode.Uri[] | undefined>;
	preview(uri: vscode.Uri): Thenable<unknown>;
	confirm(removedDirectories: string[], pendingRepositories: string[]): Thenable<string | undefined>;
}

async function prepareImportedConfiguration(contents: Uint8Array): Promise<{ contents: Uint8Array; removedDirectories: string[]; pendingRepositories: string[] }> {
	let config: unknown;
	try {
		config = JSON.parse(Buffer.from(contents).toString('utf8'));
	} catch {
		throw new Error('The selected configuration is not valid JSON.');
	}
	const removedDirectories: string[] = [];
	const pendingRepositories: string[] = [];
	const isRecord = (value: unknown): value is Record<string, unknown> =>
		typeof value === 'object' && value !== null && !Array.isArray(value);
	const isDirectory = async (directory: string): Promise<boolean> => {
		if (!directory.trim() || !path.isAbsolute(directory) || directory.includes('\0')) { return false; }
		try {
			return (await stat(directory)).isDirectory();
		} catch (error) {
			if (error instanceof Error && 'code' in error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) {
				return false;
			}
			throw error;
		}
	};
	const checkDirectory = async (item: Record<string, unknown>, key: string, label: string) => {
		const directory = item[key];
		if (typeof directory !== 'string' || directory === '') { return false; }
		if (!await isDirectory(directory)) {
			delete item[key];
			removedDirectories.push(`${label}: ${directory}`);
			return true;
		}
		return false;
	};
	if (isRecord(config)) {
		await checkDirectory(config, 'repositoryDirectory', 'Repository root');
		if (Array.isArray(config.repositories)) {
			for (const [index, repository] of config.repositories.entries()) {
				if (isRecord(repository)) {
					const name = typeof repository.name === 'string' ? repository.name : `Repository ${index + 1}`;
					const invalidDirectory = await checkDirectory(repository, 'directory', name);
					const ownDirectory = typeof repository.directory === 'string' && repository.directory !== '' ? repository.directory : undefined;
					const root = typeof config.repositoryDirectory === 'string' && config.repositoryDirectory !== '' ? config.repositoryDirectory : undefined;
					const validName = typeof repository.name === 'string' && /^[a-zA-Z0-9._-]+$/.test(repository.name) &&
						repository.name !== '.' && repository.name !== '..';
					const location = ownDirectory ?? (root && validName && typeof repository.name === 'string' ? path.join(root, repository.name) : undefined);
					if ((invalidDirectory || !location || !await isDirectory(location)) && validName &&
						(!('pendingDiscovery' in repository) || repository.pendingDiscovery === true)) {
						if (repository.pendingDiscovery !== true) { pendingRepositories.push(name); }
						repository.pendingDiscovery = true;
					}
				}
			}
		}
	}
	const updated = removedDirectories.length || pendingRepositories.length ? Buffer.from(`${JSON.stringify(config, null, 2)}\n`, 'utf8') : contents;
	const state = configurationState(Buffer.from(updated).toString('utf8'));
	if (state.kind === 'invalid') {
		throw new Error(`Invalid configuration: ${state.message}`);
	}
	return { contents: updated, removedDirectories, pendingRepositories };
}

export async function importConfiguration(destination: vscode.Uri, prompts: ImportPrompts = {
	select: options => vscode.window.showOpenDialog(options),
	preview: async uri => vscode.window.showTextDocument(await vscode.workspace.openTextDocument(uri), { preview: true }),
	confirm: (removedDirectories, pendingRepositories) => vscode.window.showWarningMessage(
		'Replace the shared Lokalyft configuration with the file shown in the editor?',
		{ modal: true, detail: `Existing configuration will be replaced. Review repository paths and scripts before importing.${
			removedDirectories.length ? `\n\nThese invalid folders will be removed:\n${removedDirectories.join('\n')}` : ''
		}${pendingRepositories.length ? `\n\nRepositories marked pending cloning:\n${pendingRepositories.join('\n')}` : ''}` },
		'Import Configuration'
	)
}): Promise<{ removedDirectories: string[]; pendingRepositories: string[] } | undefined> {
	const ensureSaved = (uri: vscode.Uri) => {
		if (vscode.workspace.textDocuments.some(document => document.uri.toString() === uri.toString() && document.isDirty)) {
			throw new Error('Save or discard configuration edits before importing.');
		}
	};
	ensureSaved(destination);
	const selected = await prompts.select({
		canSelectMany: false, canSelectFiles: true, canSelectFolders: false,
		filters: { 'JSON files': ['json'] }, openLabel: 'Select Configuration',
		defaultUri: vscode.Uri.file(os.homedir())
	});
	if (!selected?.length) { return; }
	const source = selected[0];
	if (source.toString() === destination.toString()) {
		throw new Error('Choose a configuration file other than the current shared configuration.');
	}
	ensureSaved(source);
	ensureSaved(destination);
	const original = await vscode.workspace.fs.readFile(destination);
	const contents = await vscode.workspace.fs.readFile(source);
	const prepared = await prepareImportedConfiguration(contents);
	await prompts.preview(source);
	if (await prompts.confirm(prepared.removedDirectories, prepared.pendingRepositories) !== 'Import Configuration') { return; }
	ensureSaved(source);
	ensureSaved(destination);
	if (!Buffer.from(original).equals(await vscode.workspace.fs.readFile(destination)) ||
		!Buffer.from(contents).equals(await vscode.workspace.fs.readFile(source))) {
		throw new Error('A configuration file changed during import. Try again.');
	}
	const latest = await prepareImportedConfiguration(contents);
	if (!Buffer.from(prepared.contents).equals(latest.contents)) {
		throw new Error('A configuration directory changed during import. Try again.');
	}
	ensureSaved(source);
	ensureSaved(destination);
	await vscode.workspace.fs.writeFile(destination, prepared.contents);
	return { removedDirectories: prepared.removedDirectories, pendingRepositories: prepared.pendingRepositories };
}

export async function promptHostApp(
	config: LokalyftConfig,
	pick: (items: HostPickItem[], options: vscode.QuickPickOptions) => Thenable<HostPickItem | undefined> =
		(items, options) => vscode.window.showQuickPick(items, options)
): Promise<string | null | undefined> {
	const items: HostPickItem[] = config.repositories.filter(repository => !repository.pendingDiscovery && repository.enabled !== false)
		.flatMap(repository => repository.apps.filter(app => app.enabled !== false).map(app => {
			const name = `${repository.name}/${app.name}`;
			return { label: name, description: name === config.hostApp ? 'Current host' : undefined, hostApp: name };
		}));
	if (config.hostApp) {
		items.push({ label: 'Remove host selection', hostApp: null });
	}
	if (!items.length) {
		void vscode.window.showInformationMessage('Lokalyft: No enabled apps available to set as host.');
		return undefined;
	}
	return (await pick(items, { placeHolder: 'Select the app whose URL should open automatically' }))?.hostApp;
}

export function activate(context: vscode.ExtensionContext) {
	const output = vscode.window.createOutputChannel('Lokalyft');
	const appTerminals = new Map<vscode.Terminal, AppTerminal>();
	const appLogs = new AppLogStore();
	context.subscriptions.push(output);
	context.subscriptions.push(vscode.window.onDidCloseTerminal(terminal => {
		const app = appTerminals.get(terminal);
		if (app?.timer) {
			clearTimeout(app.timer);
		}
		app?.integrationListener?.dispose();
		app?.startListener?.dispose();
		app?.browserLaunch?.cancel(new Error(`${app.name} terminal closed before the browser opened.`));
		appTerminals.delete(terminal);
		void sidebar.refresh();
	}));
	context.subscriptions.push(vscode.window.onDidEndTerminalShellExecution(event => {
		const app = appTerminals.get(event.terminal);
		if (app && app.execution === event.execution) {
			app.startListener?.dispose();
			app.startListener = undefined;
			if (app.startNext && event.exitCode === 0) {
				const startNext = app.startNext;
				app.startNext = undefined;
				startNext();
				return;
			}
			if (app.startNext && event.exitCode === undefined) {
				reportError(new Error(`${app.name}: Could not determine the script's exit status; remaining scripts were not started.`));
			} else if (app.startNext && event.exitCode !== 0) {
				reportError(new Error(`${app.name}: Script exited with code ${event.exitCode}; remaining scripts were not started.`));
			}
			app.startNext = undefined;
			app.running = false;
			app.url = undefined;
			app.browserLaunch?.cancel(new Error(`${app.name} exited before the browser opened.`));
			void sidebar.refresh();
		}
	}));
	let logRefreshTimer: ReturnType<typeof setTimeout> | undefined;
	// Each refresh redraws the sidebar, so limit how often noisy output can trigger one.
	const scheduleLogRefresh = () => {
		logRefreshTimer ??= setTimeout(() => {
			logRefreshTimer = undefined;
			void sidebar.refresh();
		}, 1000);
	};
	context.subscriptions.push({
		dispose: () => {
			clearTimeout(logRefreshTimer);
			for (const app of appTerminals.values()) {
				if (app.timer) {
					clearTimeout(app.timer);
				}
				app.integrationListener?.dispose();
				app.startListener?.dispose();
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

	const checks = new AppChecks(() => { void sidebar.refresh(); }, output, context.extensionPath);
	const audit = new DependencyAudit(() => { void sidebar.refresh(); }, output);
	const sidebar = new LokalyftSidebarProvider(context.extensionUri, configurationUri,
		() => new Set([...appTerminals.values()].filter(app => app.running).map(app => app.name)),
		() => appLogs.runs, () => checks.report, () => checks.results(), () => audit.report);
	context.subscriptions.push(checks);
	let startingChecks = false;
	let startingAudit = false;
	const runAppCheck = async (kind: 'checks' | 'audit', requestedApp?: unknown) => {
		if (kind === 'checks' ? startingChecks : startingAudit) {
			reportError(new Error(`${kind === 'checks' ? 'Code checks are' : 'A dependency audit is'} already running.`));
			return;
		}
		if (kind === 'checks') { startingChecks = true; } else { startingAudit = true; }
		try {
			if (vscode.workspace.workspaceFolders?.length && !vscode.workspace.isTrusted) {
				throw new Error(`Trust this workspace before running ${kind}.`);
			}
			const uri = await configurationUri();
			if (vscode.workspace.textDocuments.some(document => document.uri.toString() === uri.toString() && document.isDirty)) {
				throw new Error(`Save the Lokalyft configuration before running ${kind}.`);
			}
			const config = parseConfig(Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('utf8'));
			const repositories = config.repositories.filter(repository => !repository.pendingDiscovery && repository.enabled !== false);
			const choices = repositories.flatMap(repository => repository.apps.filter(app => app.enabled !== false)
				.map(app => ({ label: `${repository.name}/${app.name}`, repository, app })));
			if (!choices.length) {
				throw new Error(`No enabled apps are available for ${kind}.`);
			}
			if (requestedApp !== undefined && typeof requestedApp !== 'string') {
				throw new Error(`Invalid app selection for ${kind}.`);
			}
			const selected = typeof requestedApp === 'string'
				? choices.find(choice => choice.label === requestedApp)
				: await vscode.window.showQuickPick(choices, { placeHolder: kind === 'audit' ? 'Select an app to audit' : 'Select an app to check' });
			if (typeof requestedApp === 'string' && !selected) {
				throw new Error('The selected app is no longer enabled. Refresh the sidebar and try again.');
			}
			if (!selected) { return; }
			await runApps([{ ...selected.repository, apps: [selected.app] }], config.repositoryDirectory, async (_command, _args, cwd, repository) => {
				if (kind === 'audit') {
					await audit.run(selected.label, cwd, repository.packageManager);
				} else {
					const target = repository.directory ?? (config.repositoryDirectory ? path.join(config.repositoryDirectory, repository.name) : undefined);
					if (!target) { throw new Error(`No folder configured for repository: ${repository.name}.`); }
					await checks.run(selected.label, cwd, await realpath(target));
				}
			});
		} catch (error) {
			reportError(error);
		} finally {
			if (kind === 'checks') { startingChecks = false; } else { startingAudit = false; }
		}
	};
	context.subscriptions.push(
		vscode.commands.registerCommand('lokalyft.runChecks', (requestedApp?: unknown) => runAppCheck('checks', requestedApp)),
		vscode.commands.registerCommand('lokalyft.runAudit', (requestedApp?: unknown) => runAppCheck('audit', requestedApp))
	);
	context.subscriptions.push(vscode.commands.registerCommand('lokalyft.analyzeLogs', async (name: unknown) => {
		if (typeof name !== 'string' || !name) {
			reportError(new Error('Invalid app name.'));
			return;
		}
		try {
			await appLogs.analyze(name, () => {
				void sidebar.refresh();
				// Keeps the progress state visible; counting the captured lines is instant.
				return new Promise(resolve => setTimeout(resolve, 600));
			});
		} finally {
			await sidebar.refresh();
		}
	}));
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
		configWatcher.onDidCreate(() => { void sidebar.refresh(true); void reconcileEnabledApps(); }),
		configWatcher.onDidChange(() => { void sidebar.refresh(true); void reconcileEnabledApps(); }),
		configWatcher.onDidDelete(() => void sidebar.refresh(true))
	);

	let addingRepository = false;
	let editingApp = false;
	let changingEnabled = false;
	let startingApps = false;
	let settingHostApp = false;
	let importingConfiguration = false;
	context.subscriptions.push(vscode.commands.registerCommand('lokalyft.openConfiguration', async () => {
		try {
			const document = await vscode.workspace.openTextDocument(await configurationUri());
			await vscode.window.showTextDocument(document);
		} catch (error) {
			reportError(error);
		}
	}));

	context.subscriptions.push(vscode.commands.registerCommand('lokalyft.downloadConfiguration', async () => {
		try {
			const destination = await downloadConfiguration(await configurationUri());
			if (destination) {
				void vscode.window.showInformationMessage(`Lokalyft: Configuration saved to ${destination.fsPath}.`);
			}
		} catch (error) {
			reportError(error);
		}
	}));

	context.subscriptions.push(vscode.commands.registerCommand('lokalyft.importConfiguration', async () => {
		if (importingConfiguration || addingRepository || editingApp || changingEnabled || startingApps || settingHostApp) {
			void vscode.window.showWarningMessage('Lokalyft: Finish the current operation before importing configuration.');
			return;
		}
		if ([...appTerminals.values()].some(app => app.running)) {
			void vscode.window.showWarningMessage('Lokalyft: Stop running apps before importing configuration.');
			return;
		}
		importingConfiguration = true;
		try {
			const imported = await importConfiguration(await configurationUri());
			if (imported) {
				await sidebar.refresh(true);
				if (imported.removedDirectories.length || imported.pendingRepositories.length) {
					const removed = imported.removedDirectories.length ? ` Removed invalid folders: ${imported.removedDirectories.join('; ')}.` : '';
					const pending = imported.pendingRepositories.length ? ` Pending cloning: ${imported.pendingRepositories.join(', ')}.` : '';
					void vscode.window.showWarningMessage(`Lokalyft: Configuration imported.${removed}${pending} Clone or find local repositories before running apps.`);
				} else {
					void vscode.window.showInformationMessage('Lokalyft: Configuration imported.');
				}
			}
		} catch (error) {
			reportError(error);
		} finally {
			importingConfiguration = false;
		}
	}));

	context.subscriptions.push(vscode.commands.registerCommand('lokalyft.addRepository', async () => {
		if (addingRepository || editingApp || changingEnabled || importingConfiguration) {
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
		if (addingRepository || editingApp || changingEnabled || importingConfiguration) {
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
		if (addingRepository || editingApp || changingEnabled || importingConfiguration) {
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

	const disposeAppTerminals = (name?: string): number => {
		const terminals = [...appTerminals].filter(([, app]) => !name || app.name === name);
		for (const [terminal, app] of terminals) {
			if (app.timer) {
				clearTimeout(app.timer);
			}
			app.integrationListener?.dispose();
			app.startListener?.dispose();
			app.browserLaunch?.cancel();
			appTerminals.delete(terminal);
			terminal.dispose();
		}
		return terminals.length;
	};

	let reconciliationVersion = 0;
	async function reconcileEnabledApps(): Promise<void> {
		const version = ++reconciliationVersion;
		try {
			const contents = Buffer.from(await vscode.workspace.fs.readFile(await configurationUri())).toString('utf8');
			const state = configurationState(contents);
			if (version !== reconciliationVersion || state.kind !== 'configured') {
				return;
			}
			const disabled = new Set(state.repositories.flatMap(repository => repository.apps
				.filter(app => repository.enabled === false || app.enabled === false)
				.map(app => `${repository.name}/${app.name}`)));
			for (const name of disabled) {
				disposeAppTerminals(name);
			}
			if (disabled.size) { void sidebar.refresh(); }
		} catch (error) {
			reportError(error);
		}
	}

	const closeAppTerminals = async (name: string): Promise<void> => {
		const terminals = [...appTerminals].filter(([, app]) => app.name === name);
		if (terminals.some(([, app]) => app.running && !app.execution && !app.timer)) {
			throw new Error(`Cannot rerun ${name} without shell integration to confirm its scripts have stopped. Stop the app before running it again.`);
		}
		const executing = new Map(terminals.filter(([, app]) => app.running && app.execution)
			.map(([terminal, app]) => [terminal, app.execution!]));
		for (const [, app] of terminals) {
			if (app.timer) { clearTimeout(app.timer); app.timer = undefined; }
			app.integrationListener?.dispose();
			app.integrationListener = undefined;
			app.startNext = undefined;
			app.startListener?.dispose();
			app.startListener = undefined;
			app.browserLaunch?.cancel();
		}
		if (executing.size) {
			let endListener: vscode.Disposable | undefined;
			let closeListener: vscode.Disposable | undefined;
			let timer: ReturnType<typeof setTimeout> | undefined;
			try {
				await new Promise<void>((resolve, reject) => {
					timer = setTimeout(() => reject(new Error(`Timed out waiting for ${name} scripts to stop.`)), 10000);
					endListener = vscode.window.onDidEndTerminalShellExecution(event => {
						if (executing.get(event.terminal) === event.execution) {
							executing.delete(event.terminal);
							if (!executing.size) { resolve(); }
						}
					});
					closeListener = vscode.window.onDidCloseTerminal(terminal => {
						if (executing.has(terminal)) {
							reject(new Error(`${name} terminal closed before its script stopped.`));
						}
					});
					for (const [terminal] of terminals) {
						if (executing.has(terminal)) { terminal.sendText('\x03', false); }
					}
				});
			} finally {
				if (timer) { clearTimeout(timer); }
				endListener?.dispose();
				closeListener?.dispose();
			}
		}
		const remaining = new Set(terminals.filter(([terminal]) => appTerminals.has(terminal)).map(([terminal]) => terminal));
		if (!remaining.size) {
			return;
		}
		await new Promise<void>((resolve, reject) => {
			const timer = setTimeout(() => {
				listener.dispose();
				reject(new Error(`Timed out waiting for ${name} terminals to close.`));
			}, 10000);
			const listener = vscode.window.onDidCloseTerminal(terminal => {
				remaining.delete(terminal);
				if (!remaining.size) {
					clearTimeout(timer);
					listener.dispose();
					resolve();
				}
			});
			disposeAppTerminals(name);
		});
	};

	const startApps = async (selectedApp?: string, rerun = false) => {
		if (startingApps || editingApp || changingEnabled || importingConfiguration) {
			void vscode.window.showWarningMessage('Lokalyft: Finish the current app operation first.');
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
			const enabledNames = available.filter(repository => repository.enabled !== false)
				.flatMap(repository => repository.apps.filter(app => app.enabled !== false).map(app => `${repository.name}/${app.name}`));
			if (selectedApp && !enabledNames.includes(selectedApp)) {
				throw new Error(`App or repository is disabled: ${selectedApp}.`);
			}
			const running = new Set([...appTerminals.values()].filter(app => app.running).map(app => app.name));
			const repositories = available.map(repository => ({
				...repository,
				apps: repository.apps.filter(app => {
					const name = `${repository.name}/${app.name}`;
					return enabledNames.includes(name) && (!selectedApp || selectedApp === name) && (rerun || !running.has(name));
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
			const launchNames = browserLaunchNames(enabledNames, hostApp, selectedApp);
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
					if (app.primary && app.running && launchNames.includes(app.name) && !(rerun && app.name === selectedApp)) {
						app.browserLaunch?.cancel();
						app.browserLaunch = browserLaunch;
						if (app.url) {
							browserLaunch.update(app.name, app.url);
						}
					}
				}
			} else if (!selectedApp) {
				void vscode.window.showWarningMessage(hostApp
					? 'Lokalyft: The host app is disabled or pending cloning; the browser will not open automatically.'
					: 'Lokalyft: hostApp is not configured; the browser will not open automatically.');
			}
			try {
				await runApps(repositories, repositoryDirectory, async (command, args, cwd, repository, configuredApp) => {
					const appName = `${repository.name}/${configuredApp.name}`;
					if (rerun) {
						await closeAppTerminals(appName);
					}
					const run = appLogs.start(appName);
					const additional = additionalScripts(configuredApp);
					const extraScripts = additional?.scripts ?? [];
					const primarySequence: string[][] = [];
					const concurrentSequences: { index: number; args: string[][] }[] = [];
					let sequence = primarySequence;
					extraScripts.forEach((script, index) => {
						if (script.mode === 'concurrent') {
							sequence = [];
							concurrentSequences.push({ index: index + 1, args: sequence });
						}
						sequence.push(scriptArgs(repository.packageManager, script.command, script.args));
					});
					const launchTerminal = (terminalArgs: string[], primary: boolean, nextArgs: string[][] = [], suffix = '', onStarted?: () => void) => {
						const terminal = vscode.window.createTerminal({
							name: `Lokalyft: ${appName}${primary ? '' : ` (${suffix})`}`,
							cwd: vscode.Uri.file(cwd)
						});
						const app: AppTerminal = { name: appName, primary, running: true, browserLaunch: primary ? browserLaunch : undefined };
						appTerminals.set(terminal, app);
						void sidebar.refresh();
						const start = (integration: vscode.TerminalShellIntegration) => {
							if (app.timer) {
								clearTimeout(app.timer);
								app.timer = undefined;
							}
							const execute = (executionArgs: string[]) => {
								try {
									if (onStarted) {
										app.startListener = vscode.window.onDidStartTerminalShellExecution(event => {
											if (event.terminal === terminal && event.execution === app.execution) {
												app.startListener?.dispose();
												app.startListener = undefined;
												const callback = onStarted;
												onStarted = undefined;
												try {
													callback?.();
												} catch (error) {
													reportError(error);
												}
											}
										});
									}
									const execution = integration.executeCommand(command, executionArgs);
									app.execution = execution;
									const parser = new AppUrlParser();
									const logParser = new AppLogParser();
									void (async () => {
										for await (const chunk of execution.read()) {
											if (appTerminals.get(terminal) === app) {
												const entries = logParser.push(chunk);
												if (!run.captured || entries.length) {
													run.captured = true;
													appLogs.add(run, entries);
													scheduleLogRefresh();
												}
											}
											const url = parser.push(chunk);
											if (url && !app.url && app.running && appTerminals.has(terminal)) {
												app.url = url;
												app.browserLaunch?.update(app.name, url);
											}
										}
										if (appTerminals.get(terminal) === app) {
											const entries = logParser.finish();
											if (entries.length) {
												appLogs.add(run, entries);
												scheduleLogRefresh();
											}
										}
									})().catch(error => {
										run.incomplete = true;
										scheduleLogRefresh();
										app.browserLaunch?.cancel();
										reportError(error);
									});
								} catch (error) {
									app.startListener?.dispose();
									app.startListener = undefined;
									app.running = false;
									app.startNext = undefined;
									app.browserLaunch?.cancel();
									void sidebar.refresh();
									reportError(error);
								}
							};
							let nextIndex = 0;
							const startNext = () => {
								const args = nextArgs[nextIndex++];
								app.startNext = nextIndex < nextArgs.length ? startNext : undefined;
								execute(args);
							};
							if (nextArgs.length) {
								app.startNext = startNext;
							}
							execute(terminalArgs);
						};
						app.integrationListener = vscode.window.onDidChangeTerminalShellIntegration(event => {
							if (event.terminal === terminal && event.shellIntegration) {
								app.integrationListener?.dispose();
								app.startListener?.dispose();
								app.integrationListener = undefined;
								start(event.shellIntegration);
							}
						});
						app.timer = setTimeout(() => {
							app.integrationListener?.dispose();
							app.integrationListener = undefined;
							app.timer = undefined;
							run.incomplete = true;
							scheduleLogRefresh();
							try {
								terminal.sendText(`${command} ${terminalArgs.join(' ')}`);
								onStarted?.();
								onStarted = undefined;
								if (nextArgs.length) {
									reportError(new Error(`${appName}: Shell integration is required to run the following scripts sequentially; they were not started.`));
								}
								app.browserLaunch?.cancel();
								void vscode.window.showWarningMessage(`Lokalyft: Shell integration is unavailable for ${appName}; its URL and logs cannot be tracked.`);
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
					};
					launchTerminal(args, true, primarySequence, '', () => {
						concurrentSequences.forEach(({ index, args }) => {
							launchTerminal(args[0], false, args.slice(1), `additional ${index}`);
						});
					});
				});
			} catch (error) {
				browserLaunch?.cancel();
				throw error;
			}
		} catch (error) {
			reportError(error);
		} finally {
			await reconcileEnabledApps();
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
	context.subscriptions.push(vscode.commands.registerCommand('lokalyft.rerunApp', (name: unknown) => {
		if (typeof name !== 'string' || !name) {
			reportError(new Error('Invalid app name.'));
			return;
		}
		return startApps(name, true);
	}));
	const updateHostApp = async (name: unknown, clear: boolean) => {
		if ((clear && (typeof name !== 'string' || !name)) ||
			(!clear && name !== undefined && (typeof name !== 'string' || !name))) {
			reportError(new Error('Invalid app name.'));
			return;
		}
		if (addingRepository || startingApps || settingHostApp || editingApp || changingEnabled || importingConfiguration) {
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
			const config = parseConfig(contents);
			let hostApp = name;
			if (clear) {
				if (config.hostApp !== name) {
					throw new Error('The host app has changed. Refresh the Actions panel and try again.');
				}
				hostApp = undefined;
			} else if (hostApp === undefined) {
				hostApp = await promptHostApp(config);
				if (hostApp === undefined) {
					return;
				}
				if (vscode.workspace.textDocuments.some(document => document.uri.toString() === configUri.toString() && document.isDirty) ||
					Buffer.from(await vscode.workspace.fs.readFile(configUri)).toString('utf8') !== contents) {
					throw new Error('The Lokalyft configuration changed while selecting a host app. Try again.');
				}
			}
			if (!clear && hostApp !== null && typeof hostApp !== 'string') {
				throw new Error('Invalid app name.');
			}
			const selectedHost = typeof hostApp === 'string' ? hostApp : undefined;
			await vscode.workspace.fs.writeFile(configUri, Buffer.from(withHostApp(contents, selectedHost), 'utf8'));
			if (config.hostApp !== selectedHost) {
				for (const app of appTerminals.values()) {
					app.browserLaunch?.cancel();
				}
			}
			await sidebar.refresh(true);
			void vscode.window.showInformationMessage(selectedHost === undefined ? 'Lokalyft: Host app selection removed.' : `Lokalyft: ${selectedHost} is now the host app.`);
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

	context.subscriptions.push(vscode.commands.registerCommand('lokalyft.setEnabled', async (repository: unknown, app: unknown, enabled: unknown) => {
		if (typeof repository !== 'string' || !repository || (app !== null && (typeof app !== 'string' || !app)) || typeof enabled !== 'boolean') {
			reportError(new Error('Invalid repository or app enable setting.'));
			return;
		}
		if (addingRepository || startingApps || settingHostApp || editingApp || changingEnabled || importingConfiguration) {
			void vscode.window.showWarningMessage('Lokalyft: Finish the current operation before changing enabled settings.');
			return;
		}
		changingEnabled = true;
		try {
			const uri = await configurationUri();
			if (vscode.workspace.textDocuments.some(document => document.uri.toString() === uri.toString() && document.isDirty)) {
				throw new Error('Save the Lokalyft configuration before changing enabled settings.');
			}
			const contents = Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('utf8');
			const updated = withEnabledState(contents, repository, typeof app === 'string' ? app : undefined, enabled);
			await vscode.workspace.fs.writeFile(uri, Buffer.from(updated, 'utf8'));
			if (!enabled) {
				for (const terminal of appTerminals.values()) {
					if (typeof app === 'string' ? terminal.name === `${repository}/${app}` : terminal.name.startsWith(`${repository}/`)) {
						disposeAppTerminals(terminal.name);
					}
				}
			}
			await sidebar.refresh(true);
		} catch (error) {
			reportError(error);
		} finally {
			changingEnabled = false;
		}
	}));

	context.subscriptions.push(vscode.commands.registerCommand('lokalyft.editAppRunSettings', async (name: unknown) => {
		if (typeof name !== 'string' || !name) {
			reportError(new Error('Invalid app name.'));
			return;
		}
		if (addingRepository || startingApps || settingHostApp || editingApp || changingEnabled || importingConfiguration) {
			void vscode.window.showWarningMessage('Lokalyft: Finish the current operation before editing run settings.');
			return;
		}
		editingApp = true;
		try {
			const configUri = await configurationUri();
			const readConfiguration = async () => {
				if (vscode.workspace.textDocuments.some(document => document.uri.toString() === configUri.toString() && document.isDirty)) {
					throw new Error('Save the Lokalyft configuration before editing run settings.');
				}
				return Buffer.from(await vscode.workspace.fs.readFile(configUri)).toString('utf8');
			};
			const findApp = (contents: string) => parseConfig(contents).repositories.flatMap(repository =>
				repository.apps.filter(app => `${repository.name}/${app.name}` === name)
			)[0];
			const contents = await readConfiguration();
			const app = findApp(contents);
			if (!app) {
				throw new Error(`App not found in configuration: ${name}.`);
			}
			let validatedContents: string | undefined;
			const settings = await promptAppRunSettings(contents, name, app, async commands => {
				const latest = await readConfiguration();
				if (JSON.stringify(findApp(latest)) !== JSON.stringify(app)) {
					throw new Error(`${name} changed while editing. Close the editor and try again.`);
				}
				for (const command of commands) {
					await validateAppRunCommand(latest, name, command);
				}
				validatedContents = latest;
			});
			if (!settings) { return; }
			const latest = await readConfiguration();
			if (latest !== validatedContents) {
				throw new Error('The Lokalyft configuration changed after validation. Try editing the app again.');
			}
			await vscode.workspace.fs.writeFile(configUri, Buffer.from(withAppRunSettings(latest, name, settings.runCommand, settings.runArgs, settings.additionalScripts), 'utf8'));
			await sidebar.refresh(true);
			void vscode.window.showInformationMessage(`Lokalyft: Run settings saved for ${name}. Restart the app to apply them.`);
		} catch (error) {
			reportError(error);
		} finally {
			editingApp = false;
		}
	}));

	const stopApps = (name?: string) => {
		if (startingApps) {
			void vscode.window.showWarningMessage('Lokalyft: Wait until apps have finished starting before stopping them.');
			return;
		}
		if (!disposeAppTerminals(name)) {
			void vscode.window.showInformationMessage(name ? `Lokalyft: No terminal for ${name}.` : 'Lokalyft: No app terminals to stop.');
			return;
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
