import * as vscode from 'vscode';
import { parseConfig, pendingRepositories } from './repositories';

export const actionGroups = [
	{
		label: 'Setup Repositories',
		actions: [
			{ label: 'Add Repository', command: 'lokalyft.addRepository' },
			{ label: 'Find Local Repositories', command: 'lokalyft.findRepositories' },
			{ label: 'Clone', command: 'lokalyft.setupRepositories' }
		]
	},
	{
		label: 'Run Apps',
		actions: [
			{ label: 'Run', command: 'lokalyft.runApps' },
			{ label: 'Stop', command: 'lokalyft.stopApps' }
		]
	},
	{
		label: 'Config',
		actions: [
			{ label: 'Open', command: 'lokalyft.openConfiguration' }
		]
	}
] as const;

export function sidebarHtml(stylesheetUri: string, cspSource: string, pendingCount = 0): string {
	const cards = actionGroups.map(group => `
		<details class="card" open>
			<summary>${group.label}</summary>
			<div class="actions">
				${group.actions.map(action => `
					<a${action.command === 'lokalyft.setupRepositories' && pendingCount ? ' class="pending-clone"' : ''} href="command:${action.command}" aria-label="${group.label}: ${action.label}${action.command === 'lokalyft.setupRepositories' && pendingCount ? `, ${pendingCount} pending` : ''}">
						<span>${action.label}</span>${action.command === 'lokalyft.setupRepositories' && pendingCount ? `<span class="pending-count" aria-hidden="true">${pendingCount} pending</span>` : '<span class="arrow" aria-hidden="true">&#8594;</span>'}
					</a>`).join('')}
			</div>
		</details>`).join('');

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
	<main aria-label="Lokalyft actions">${cards}
	</main>
</body>
</html>`;
}

export type ConfigurationState =
	| { kind: 'empty' }
	| { kind: 'configured'; pendingCount: number }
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
		const { repositories } = parseConfig(contents);
		return { kind: 'configured', pendingCount: pendingRepositories(repositories).length };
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
		private readonly configurationUri: () => Promise<vscode.Uri>
	) {}

	async resolveWebviewView(view: vscode.WebviewView): Promise<void> {
		this.view = view;
		const resources = vscode.Uri.joinPath(this.extensionUri, 'resources');
		view.webview.options = {
			localResourceRoots: [resources],
			enableCommandUris: [...actionGroups.flatMap(group => group.actions.map(action => action.command)), 'lokalyft.showActions']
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
			? sidebarHtml(stylesheet, view.webview.cspSource, state.kind === 'configured' ? state.pendingCount : 0)
			: setupHtml(stylesheet, view.webview.cspSource, logo, state);
	}
}
