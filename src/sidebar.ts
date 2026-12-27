import * as vscode from 'vscode';
import { parseConfig, Repository } from './repositories';

export function sidebarHtml(stylesheetUri: string, cspSource: string, clonedRepositories: string[] = [], pendingRepositories: string[] = [], repositories: Repository[] = [], runningApps: ReadonlySet<string> = new Set(), hostApp?: string, scriptUri = ''): string {
	const folderIcon = '<svg class="repository-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 19V5a2 2 0 0 1 2-2h4l2 3h8a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/></svg>';
	const cloneIcon = '<svg class="repository-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/></svg>';
	const repoIcon = '<svg class="repository-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 4a2 2 0 0 1 2-2h12v17H7a2 2 0 0 1-2-2V4Zm0 13a2 2 0 0 1 2-2h12M9 19v3l3-1.5 3 1.5v-3"/></svg>';
	const terminalIcon = '<svg class="terminal-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="m7 9 3 3-3 3m5 0h5"/></svg>';
	const repositoryList = (label: string, names: string[], pending: boolean) => `
			<details class="repository-panel ${pending ? 'pending' : 'cloned'}" open>
				<summary>
					${pending ? cloneIcon : folderIcon}
					<span class="repository-title">${label}</span>
					<span class="repository-count"><span aria-hidden="true" class="status-dot"></span>${names.length}</span>
				</summary>
				<div class="repository-panel-content">
					${names.length ? `<ul>${names.map(name => `<li>${repoIcon}<span class="repository-name">${escapeHtml(name)}</span><span class="repository-status">${pending ? 'Pending' : 'Cloned'}</span></li>`).join('')}</ul>` : '<p>No repositories</p>'}
					${pending && names.length ? `<a class="secondary-button clone-pending" href="command:lokalyft.setupRepositories">${cloneIcon}Clone Pending</a>` : ''}
				</div>
			</details>`;
	const serviceGroups = repositories.map(repository => ({
		name: repository.name,
		appCount: repository.apps.length,
		enabled: repository.enabled !== false && (repository.apps.length === 0 || repository.apps.every(app => app.enabled !== false)),
		partial: repository.enabled !== false && repository.apps.some(app => app.enabled !== false) && repository.apps.some(app => app.enabled === false),
		services: repository.pendingDiscovery && !repository.apps.length
			? [{ name: repository.name, repositoryName: repository.name, displayName: 'Apps awaiting discovery', pending: true, editable: false, enabled: true, repositoryEnabled: repository.enabled !== false }]
			: repository.apps.map(app => ({ name: `${repository.name}/${app.name}`, repositoryName: repository.name, displayName: app.name, pending: repository.pendingDiscovery === true, editable: true, enabled: repository.enabled !== false && app.enabled !== false, repositoryEnabled: repository.enabled !== false }))
	}));
	const services = serviceGroups.flatMap(group => group.services);
	const runningCount = services.filter(service => !service.pending && runningApps.has(service.name)).length;
	const commandLink = (command: string, name: string) => `command:${command}?${encodeURIComponent(JSON.stringify([name]))}`;
	const enabledCheckbox = (repository: string, app: string | undefined, enabled: boolean, partial = false) =>
		`<input type="checkbox" class="enabled-checkbox" data-repository="${escapeHtml(repository)}"${app === undefined ? '' : ` data-app="${escapeHtml(app)}"`}${partial ? ' data-indeterminate="true"' : ''} aria-label="Enable ${app === undefined ? `repository ${escapeHtml(repository)}` : escapeHtml(`${repository}/${app}`)}"${enabled ? ' checked' : ''}>`;
	const serviceRows = (groupServices: typeof services) => groupServices.map(service => {
		const running = !service.pending && runningApps.has(service.name);
		const isHost = hostApp === service.name;
		const name = escapeHtml(service.name);
		return `<li class="service-row${isHost ? ' host-app' : ''}">
			${service.editable ? enabledCheckbox(service.repositoryName, service.displayName, service.enabled) : ''}
			<div class="service-details">
				<span class="service-name">${escapeHtml(service.displayName)}</span>
				${isHost ? '<span class="service-host-label">Host</span>' : ''}
				<span class="service-status ${service.pending ? 'needs-cloning' : running ? 'running' : ''}">${!service.repositoryEnabled ? 'Repository disabled' : !service.enabled ? 'Disabled' : service.pending ? 'Needs cloning' : running ? 'Running' : 'Stopped'}</span>
			</div>
			<div class="service-actions">${service.pending
				? '<a class="service-button clone-service" href="command:lokalyft.setupRepositories">Clone to Run</a>'
				: `${!service.enabled || !service.repositoryEnabled
					? '<span class="service-button disabled" aria-disabled="true">Run</span>'
					: running
					? `<a class="service-button run-service" href="${commandLink('lokalyft.rerunApp', service.name)}" aria-label="Rerun ${name}">&#9654; Rerun</a>`
					: `<a class="service-button run-service" href="${commandLink('lokalyft.runApp', service.name)}" aria-label="Run ${name}">&#9654; Run</a>`}
				${running
					? `<a class="service-button stop-service" href="${commandLink('lokalyft.stopApp', service.name)}" aria-label="Stop ${name}">&#9632; Stop</a>`
					: '<span class="service-button disabled" aria-disabled="true">Stop</span>'}
				${running ? `<a class="service-button service-terminal" href="${commandLink('lokalyft.showAppTerminal', service.name)}" aria-label="Show terminal for ${name}" title="Show terminal for ${name}">${terminalIcon}</a>` : ''}`}
				${service.editable ? `<a class="service-button edit-service" href="${commandLink('lokalyft.editAppRunSettings', service.name)}" aria-label="Edit run settings for ${name}">Edit Run</a>` : ''}
			</div>
		</li>`;
	}).join('');
	return `<!DOCTYPE html>
<html lang="en">
<head>
	<meta charset="UTF-8">
	<meta name="viewport" content="width=device-width, initial-scale=1.0">
	<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${cspSource}; script-src ${cspSource};">
	<link rel="stylesheet" href="${stylesheetUri}">
	${scriptUri ? `<script src="${scriptUri}" defer></script>` : ''}
	<title>Lokalyft Actions</title>
</head>
<body>
	<main aria-label="Lokalyft actions">
		<section class="repository-counts" aria-label="Repository counts">
			${repositoryList('Cloned Repositories', clonedRepositories, false)}
			${repositoryList('Pending cloning', pendingRepositories, true)}
		</section>
		<details class="services-panel" aria-label="App Services" open>
			<summary class="services-header">
				<h2>App Services <span>(${services.length})</span></h2>
				<span class="service-status">${runningCount ? 'Active' : 'Idle'} &middot; ${runningCount}/${services.length} Running</span>
			</summary>
			<div class="service-content">
				<div class="service-actions all-actions">
					<a class="service-button run-service" href="command:lokalyft.runApps">&#9654; Run All</a>
					${runningApps.size
						? '<a class="service-button stop-service" href="command:lokalyft.stopApps">&#9632; Stop All</a>'
						: '<span class="service-button disabled" aria-disabled="true">&#9632; Stop All</span>'}
					<a class="service-button host-service" href="command:lokalyft.setHostApp">Set Host</a>
				</div>
				${serviceGroups.length ? serviceGroups.map(group => `<section class="service-group">
					<h3 class="service-group-title">${enabledCheckbox(group.name, undefined, group.enabled, group.partial)}${repoIcon}${escapeHtml(group.name)} <span class="service-group-count">(${group.appCount} ${group.appCount === 1 ? 'app' : 'apps'})</span>
					</h3>
					<ul class="service-list">${serviceRows(group.services)}</ul>
				</section>`).join('') : '<p class="services-empty">No app services configured.</p>'}
			</div>
		</details>
	</main>
</body>
</html>`;
}

export type ConfigurationState =
	| { kind: 'empty' }
	| { kind: 'configured'; clonedRepositories: string[]; pendingRepositories: string[]; repositories: Repository[]; hostApp?: string }
	| { kind: 'invalid'; message: string };

export function configurationState(contents: string): ConfigurationState {
	if (!contents.trim()) {
		return { kind: 'empty' };
	}
	try {
		const config: unknown = JSON.parse(contents);
		if (typeof config === 'object' && config !== null && !Array.isArray(config) &&
			(Object.keys(config).length === 0 ||
				('repositories' in config && Array.isArray(config.repositories) && config.repositories.length === 0))) {
			return { kind: 'empty' };
		}
		const { repositories, hostApp } = parseConfig(contents);
		return {
			kind: 'configured',
			clonedRepositories: repositories.filter(repository => repository.pendingDiscovery !== true).map(repository => repository.name),
			pendingRepositories: repositories.filter(repository => repository.pendingDiscovery === true).map(repository => repository.name),
			repositories,
			...(hostApp ? { hostApp } : {})
		};
	} catch (error) {
		return { kind: 'invalid', message: error instanceof Error ? error.message : String(error) };
	}
}

function escapeHtml(text: string): string {
	return text.replace(/[&<>"']/g, character => ({
		'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
	})[character]!);
}

export function setupHtml(stylesheetUri: string, cspSource: string, logoUri: string, state: ConfigurationState): string {
	const content = state.kind === 'invalid' ? `
		<section class="welcome" aria-labelledby="setup-title">
			<h1 id="setup-title">Configuration needs attention</h1>
			<p>${escapeHtml(state.message)}</p>
			<a class="primary-button" href="command:lokalyft.openConfiguration">Open configuration</a>
			<a class="secondary-link" href="command:lokalyft.showActions">Open Actions panel</a>
		</section>` : `
		<section class="welcome" aria-labelledby="setup-title">
			<div class="welcome-header">
				<div class="brand-mark"><img src="${logoUri}" alt=""></div>
				<h1 id="setup-title">Welcome to Lokalyft!</h1>
				<p>Let&#39;s get your development workspace set up.</p>
			</div>
			<ol class="setup-steps">
				<li class="setup-step current">
					<span class="step-number">1</span>
					<div><strong>Add a repository</strong><p>Configure a repository to get started.</p></div>
				</li>
				<li class="setup-step">
					<span class="step-number">2</span>
					<div><strong>Clone Repositories</strong><p>Clone repositories to a local folder.</p></div>
				</li>
				<li class="setup-step">
					<span class="step-number">3</span>
					<div><strong>Run your apps</strong><p>Configure app scripts and start your apps.</p></div>
				</li>
			</ol>
			<div class="setup-actions">
				<a class="primary-button" href="command:lokalyft.addRepository">Add repository <span aria-hidden="true">&#8594;</span></a>
				<a class="secondary-button" href="command:lokalyft.findRepositories">Find Local Repositories</a>
				<a class="secondary-link" href="command:lokalyft.openConfiguration">Open configuration</a>
				<a class="secondary-link" href="command:lokalyft.showActions">Skip setup, open Actions</a>
			</div>
			<p class="setup-footer">You can update your configuration anytime from the Config menu.</p>
		</section>`;
	return `<!DOCTYPE html>
<html lang="en">
<head>
	<meta charset="UTF-8">
	<meta name="viewport" content="width=device-width, initial-scale=1.0">
	<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${cspSource}; img-src ${cspSource};">
	<link rel="stylesheet" href="${stylesheetUri}">
	<title>Lokalyft Setup</title>
</head>
<body><main>${content}</main></body>
</html>`;
}

export class LokalyftSidebarProvider implements vscode.WebviewViewProvider {
	private view?: vscode.WebviewView;
	private showingActions = false;
	private refreshVersion = 0;

	constructor(
		private readonly extensionUri: vscode.Uri,
		private readonly configurationUri: () => Promise<vscode.Uri>,
		private readonly runningApps: () => ReadonlySet<string>
	) {}

	async resolveWebviewView(view: vscode.WebviewView): Promise<void> {
		this.view = view;
		const resources = vscode.Uri.joinPath(this.extensionUri, 'resources');
		view.webview.options = {
			localResourceRoots: [resources],
			enableScripts: true,
			enableCommandUris: [
				'lokalyft.addRepository', 'lokalyft.findRepositories', 'lokalyft.setupRepositories',
				'lokalyft.openConfiguration', 'lokalyft.runApps', 'lokalyft.stopApps', 'lokalyft.showActions',
				'lokalyft.runApp', 'lokalyft.rerunApp', 'lokalyft.stopApp', 'lokalyft.showAppTerminal', 'lokalyft.setHostApp', 'lokalyft.clearHostApp',
				'lokalyft.editAppRunSettings'
			]
		};
		view.webview.onDidReceiveMessage(async (message: unknown) => {
			if (typeof message !== 'object' || message === null || !('type' in message) || message.type !== 'setEnabled' ||
				!('repository' in message) || typeof message.repository !== 'string' ||
				!('app' in message) || (message.app !== null && typeof message.app !== 'string') ||
				!('enabled' in message) || typeof message.enabled !== 'boolean') {
				void vscode.window.showErrorMessage('Lokalyft: Invalid enabled setting.');
				await this.refresh();
				return;
			}
			try {
				await vscode.commands.executeCommand('lokalyft.setEnabled', message.repository, message.app, message.enabled);
			} catch (error) {
				void vscode.window.showErrorMessage(`Lokalyft: Could not change enabled setting: ${error instanceof Error ? error.message : String(error)}`);
			} finally {
				await this.refresh();
			}
		});
		view.onDidDispose(() => {
			this.view = undefined;
			this.refreshVersion++;
		});
		await this.refresh();
		view.onDidChangeVisibility(() => {
			if (view.visible) {
				void this.refresh();
			}
		});
	}

	showActions(): void {
		this.showingActions = true;
		void this.refresh();
	}

	async refresh(resetActions = false): Promise<void> {
		if (resetActions) {
			this.showingActions = false;
		}
		const view = this.view;
		if (!view) {
			return;
		}
		const version = ++this.refreshVersion;
		const resources = vscode.Uri.joinPath(this.extensionUri, 'resources');
		const stylesheet = view.webview.asWebviewUri(vscode.Uri.joinPath(resources, 'sidebar.css')).toString();
		const script = view.webview.asWebviewUri(vscode.Uri.joinPath(resources, 'sidebar.js')).toString();
		const logo = view.webview.asWebviewUri(vscode.Uri.joinPath(resources, 'lokalyft.svg')).toString();
		let state: ConfigurationState;
		try {
			const contents = await vscode.workspace.fs.readFile(await this.configurationUri());
			state = configurationState(Buffer.from(contents).toString('utf8'));
		} catch (error) {
			state = { kind: 'invalid', message: error instanceof Error ? error.message : String(error) };
		}
		if (version !== this.refreshVersion || this.view !== view) {
			return;
		}
		view.webview.html = state.kind === 'configured' || this.showingActions
			? sidebarHtml(
				stylesheet,
				view.webview.cspSource,
				state.kind === 'configured' ? state.clonedRepositories : [],
				state.kind === 'configured' ? state.pendingRepositories : [],
				state.kind === 'configured' ? state.repositories : [],
				this.runningApps(),
				state.kind === 'configured' ? state.hostApp : undefined,
				script
			)
			: setupHtml(stylesheet, view.webview.cspSource, logo, state);
	}
}
