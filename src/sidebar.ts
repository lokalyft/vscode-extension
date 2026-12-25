import * as vscode from 'vscode';

export const actionGroups = [
	{
		label: 'Setup Repositories',
		actions: [
			{ label: 'Clone', command: 'lokalyft.setupRepositories' },
			{ label: 'Update Root Folder', command: 'lokalyft.updateRepositoryDirectory' },
			{ label: 'Update Individual Repository Folder', command: 'lokalyft.updateRepositoryPath' }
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

export function sidebarHtml(stylesheetUri: string, cspSource: string): string {
	const cards = actionGroups.map(group => `
		<details class="card" open>
			<summary>${group.label}</summary>
			<div class="actions">
				${group.actions.map(action => `
					<a href="command:${action.command}" aria-label="${group.label}: ${action.label}">
						<span>${action.label}</span><span class="arrow" aria-hidden="true">&#8594;</span>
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

export class LokalyftSidebarProvider implements vscode.WebviewViewProvider {
	constructor(private readonly extensionUri: vscode.Uri) {}

	resolveWebviewView(view: vscode.WebviewView): void {
		const resources = vscode.Uri.joinPath(this.extensionUri, 'resources');
		view.webview.options = {
			localResourceRoots: [resources],
			enableCommandUris: actionGroups.flatMap(group => group.actions.map(action => action.command))
		};
		const stylesheet = view.webview.asWebviewUri(vscode.Uri.joinPath(resources, 'sidebar.css'));
		view.webview.html = sidebarHtml(stylesheet.toString(), view.webview.cspSource);
	}
}
