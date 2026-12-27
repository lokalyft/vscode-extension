import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import { App, additionalScripts, AdditionalScripts, withAppRunSettings } from './repositories';

interface RunSettingsPanel {
	webview: {
		html: string;
		onDidReceiveMessage(listener: (message: unknown) => void): vscode.Disposable;
		postMessage(message: unknown): Thenable<boolean>;
	};
	onDidDispose(listener: () => void): vscode.Disposable;
	dispose(): void;
}

function escapeHtml(value: string): string {
	return value.replace(/[&<>"']/g, character => ({
		'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
	})[character]!);
}

export async function promptAppRunSettings(
	contents: string, name: string, app: App,
	validateCommands: (commands: string[]) => Promise<void>,
	createPanel: () => RunSettingsPanel = () => vscode.window.createWebviewPanel(
		'lokalyft.editAppRunSettings', `Edit Run: ${name}`, vscode.ViewColumn.Active,
		{ enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [] }
	)
): Promise<{ runCommand: string; runArgs: string[]; additionalScripts?: AdditionalScripts } | undefined> {
	const panel = createPanel();
	const nonce = randomBytes(16).toString('base64');
	const extra = additionalScripts(app);
	const scriptRow = (command: string, args: string, mode = 'parallel-sequential') => `<div class="script-row">
			<label>Additional package script<input class="additional-command" value="${escapeHtml(command)}" required></label>
			<label>Script arguments<input class="additional-args" value="${escapeHtml(args)}" placeholder="e.g. --port 5002"></label>
			<label>Run mode
				<select class="additional-mode">
					<option value="parallel-sequential"${mode === 'parallel-sequential' ? ' selected' : ''}>Sequentially alongside the previous script</option>
					<option value="concurrent"${mode === 'concurrent' ? ' selected' : ''}>Concurrently in its own terminal</option>
				</select>
			</label>
			<button type="button" class="remove-script">Remove script</button>
		</div>`;
	panel.webview.html = `<!DOCTYPE html>
<html lang="en">
<head>
	<meta charset="UTF-8">
	<meta name="viewport" content="width=device-width, initial-scale=1.0">
	<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
	<title>Edit Run Settings</title>
	<style>
		body { max-width: 600px; padding: 20px; color: var(--vscode-foreground); font-family: var(--vscode-font-family); }
		form { display: grid; gap: 14px; }
		label { display: grid; gap: 6px; }
		input, select { box-sizing: border-box; width: 100%; padding: 7px; color: var(--vscode-input-foreground); background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border, transparent); }
		input:focus, select:focus, button:focus-visible { outline: 1px solid var(--vscode-focusBorder); }
		.hint { color: var(--vscode-descriptionForeground); }
		#error { color: var(--vscode-errorForeground); }
		.actions { display: flex; gap: 8px; }
		.script-row { display: grid; gap: 8px; padding: 12px; border: 1px solid var(--vscode-panel-border); }
		button { padding: 7px 14px; border: 1px solid transparent; cursor: pointer; color: var(--vscode-button-foreground); background: var(--vscode-button-background); }
		button:hover { background: var(--vscode-button-hoverBackground); }
		#cancel { color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground); }
		#cancel:hover { background: var(--vscode-button-secondaryHoverBackground); }
	</style>
</head>
<body>
	<h1>Edit Run: ${escapeHtml(name)}</h1>
	<form id="settings">
		<label>Package script name
			<input id="runCommand" value="${escapeHtml(app.runCommand ?? 'dev')}" required>
		</label>
		<label>Script arguments
			<input id="runArgs" value="${escapeHtml((app.runArgs ?? []).join(' '))}" placeholder="e.g. --port 5001" aria-describedby="args-hint">
		</label>
		<div id="args-hint" class="hint">Separate arguments with spaces; omit the -- separator.</div>
		<div id="additionalScripts">${(extra?.scripts ?? []).map(script => scriptRow(script.command, script.args.join(' '), script.mode)).join('')}</div>
		<template id="scriptTemplate">${scriptRow('', '')}</template>
		<div><button type="button" id="addScript">Add script</button></div>
		<div class="hint">Sequential scripts wait for the previous script to succeed (or the app, if first). Concurrent scripts start independently in their own terminals after the app starts.</div>
		<div id="error" role="alert"></div>
		<div class="actions"><button type="submit">Save</button><button type="button" id="cancel">Cancel</button></div>
	</form>
	<script nonce="${nonce}">
		const vscode = acquireVsCodeApi();
		const scripts = document.getElementById('additionalScripts');
		document.getElementById('addScript').addEventListener('click', () => {
			scripts.appendChild(document.getElementById('scriptTemplate').content.cloneNode(true));
			scripts.lastElementChild.querySelector('.additional-command').focus();
		});
		scripts.addEventListener('click', event => {
			if (event.target.classList.contains('remove-script')) event.target.closest('.script-row').remove();
		});
		document.getElementById('settings').addEventListener('submit', event => {
			event.preventDefault();
			vscode.postMessage({ type: 'save', runCommand: document.getElementById('runCommand').value, runArgs: document.getElementById('runArgs').value,
				additionalScripts: Array.from(scripts.querySelectorAll('.script-row'), row => ({
					command: row.querySelector('.additional-command').value,
					args: row.querySelector('.additional-args').value,
					mode: row.querySelector('.additional-mode').value
				})) });
		});
		document.getElementById('cancel').addEventListener('click', () => vscode.postMessage({ type: 'cancel' }));
		window.addEventListener('message', event => { document.getElementById('error').textContent = event.data.error; });
	</script>
</body>
</html>`;
	return new Promise((resolve, reject) => {
		let disposed = false;
		let validating = false;
		panel.onDidDispose(() => {
			disposed = true;
			resolve(undefined);
		});
		panel.webview.onDidReceiveMessage(async message => {
			if (typeof message !== 'object' || message === null || !('type' in message)) {
				return;
			}
			if (message.type === 'cancel') {
				panel.dispose();
				return;
			}
			if (message.type !== 'save' || !('runCommand' in message) || typeof message.runCommand !== 'string' ||
				!('runArgs' in message) || typeof message.runArgs !== 'string' ||
				!('additionalScripts' in message) || !Array.isArray(message.additionalScripts) ||
				!message.additionalScripts.every((script: unknown) => typeof script === 'object' && script !== null &&
					'command' in script && typeof script.command === 'string' && 'args' in script && typeof script.args === 'string' &&
					'mode' in script && (script.mode === 'concurrent' || script.mode === 'parallel-sequential')) || validating) {
				return;
			}
			validating = true;
			const runCommand = message.runCommand.trim();
			const runArgs = message.runArgs.trim() ? message.runArgs.trim().split(/\s+/) : [];
			const scripts: AdditionalScripts['scripts'] = message.additionalScripts.map((script: { command: string; args: string; mode: AdditionalScripts['scripts'][number]['mode'] }) => ({
				command: script.command.trim(), args: script.args.trim() ? script.args.trim().split(/\s+/) : [], mode: script.mode
			}));
			const additional: AdditionalScripts | undefined = scripts.length ? { scripts } : undefined;
			try {
				withAppRunSettings(contents, name, runCommand, runArgs, additional);
				await validateCommands([runCommand, ...scripts.map(script => script.command)]);
			} catch (error) {
				validating = false;
				if (disposed) { return; }
				const text = error instanceof Error ? error.message : String(error);
				Promise.resolve(panel.webview.postMessage({ error: text })).then(delivered => {
					if (!delivered) { void vscode.window.showErrorMessage(`Lokalyft: ${text}`); }
				}, postError => {
					reject(postError);
					panel.dispose();
				});
				return;
			}
			if (disposed) { return; }
			resolve({ runCommand, runArgs, ...(additional ? { additionalScripts: additional } : {}) });
			panel.dispose();
		});
	});
}
