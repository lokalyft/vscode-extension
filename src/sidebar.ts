import * as vscode from 'vscode';
import { parseConfig, Repository } from './repositories';

export function sidebarHtml(stylesheetUri: string, cspSource: string, clonedRepositories: string[] = [], pendingRepositories: string[] = [], repositories: Repository[] = [], runningApps: ReadonlySet<string> = new Set(), hostApp?: string): string {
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
	const services = repositories.flatMap(repository => {
		if (repository.pendingDiscovery && !repository.apps.length) {
			return [{ name: repository.name, pending: true, editable: false }];
		}
		return repository.apps.map(app => ({ name: `${repository.name}/${app.name}`, pending: repository.pendingDiscovery === true, editable: true }));
	});
	const runningCount = services.filter(service => !service.pending && runningApps.has(service.name)).length;
	const commandLink = (command: string, name: string) => `command:${command}?${encodeURIComponent(JSON.stringify([name]))}`;
	const serviceRows = services.map(service => {
		const running = !service.pending && runningApps.has(service.name);
		const isHost = hostApp === service.name;
		const name = escapeHtml(service.name);
		return `<li class="service-row${isHost ? ' host-app' : ''}">
			<span class="service-name">${name}</span>
			<span class="service-status ${service.pending ? 'needs-cloning' : running ? 'running' : ''}">${service.pending ? 'Needs cloning' : running ? 'Running' : 'Stopped'}</span>
			<div class="service-actions">${service.pending
				? '<a class="service-button clone-service" href="command:lokalyft.setupRepositories">Clone to Run</a>'
				: `${running
					? '<span class="service-button disabled" aria-disabled="true">Run</span>'
					: `<a class="service-button run-service" href="${commandLink('lokalyft.runApp', service.name)}" aria-label="Run ${name}">&#9654; Run</a>`}
				${running
					? `<a class="service-button stop-service" href="${commandLink('lokalyft.stopApp', service.name)}" aria-label="Stop ${name}">&#9632; Stop</a>`
					: '<span class="service-button disabled" aria-disabled="true">Stop</span>'}
				${running ? `<a class="service-button service-terminal" href="${commandLink('lokalyft.showAppTerminal', service.name)}" aria-label="Show terminal for ${name}" title="Show terminal for ${name}">${terminalIcon}</a>` : ''}
				${!isHost ? `<a class="service-button host-service" href="${commandLink('lokalyft.setHostApp', service.name)}" aria-label="Make ${name} the host app">Make Host</a>` : ''}`}
				${isHost ? `<a class="service-button host-service" href="${commandLink('lokalyft.clearHostApp', service.name)}" aria-label="Remove ${name} as host app">Remove Host</a>` : ''}
				${service.editable ? `<a class="service-button edit-service" href="${commandLink('lokalyft.editAppRunSettings', service.name)}" aria-label="Edit run settings for ${name}">Edit Run</a>` : ''}
			</div>
		</li>`;
	}).join('');
	return `<!DOCTYPE html>
<html lang="en">
<head>
	<meta charset="UTF-8">
	<meta name="viewport" content="width=device-width, initial-scale=1.0">
	<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${cspSource};">
	<link rel="stylesheet" href="${stylesheetUri}">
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
					<a class="service-button stop-service" href="command:lokalyft.stopApps">&#9632; Stop All</a>
				</div>
				${services.length ? `<ul class="service-list">${serviceRows}</ul>` : '<p class="services-empty">No app services configured.</p>'}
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
			enableCommandUris: [
				'lokalyft.addRepository', 'lokalyft.findRepositories', 'lokalyft.setupRepositories',
				'lokalyft.openConfiguration', 'lokalyft.runApps', 'lokalyft.stopApps', 'lokalyft.showActions',
				'lokalyft.runApp', 'lokalyft.stopApp', 'lokalyft.showAppTerminal', 'lokalyft.setHostApp', 'lokalyft.clearHostApp',
				'lokalyft.editAppRunSettings'
			]
		};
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
				state.kind === 'configured' ? state.hostApp : undefined
			)
			: setupHtml(stylesheet, view.webview.cspSource, logo, state);
	}
}
