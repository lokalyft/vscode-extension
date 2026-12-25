import * as vscode from 'vscode';
import * as os from 'node:os';
import { Repository, withAddedRepository } from './repositories';
import type { FoundRepository } from './findRepositories';

interface Prompts {
	input(options: vscode.InputBoxOptions): Thenable<string | undefined>;
}

interface FolderState {
	get<T>(key: string): T | undefined;
	update(key: string, value: string): Thenable<void>;
}

export async function selectRepositoryFolder(
	state: FolderState,
	openLabel: string,
	showDialog: (options: vscode.OpenDialogOptions) => Thenable<vscode.Uri[] | undefined> = options => vscode.window.showOpenDialog(options)
): Promise<vscode.Uri | undefined> {
	const lastFolder = state.get<string>('lastRepositoryFolder');
	const workspaceFolder = vscode.workspace.workspaceFolders?.find(folder => folder.uri.scheme === 'file')?.uri;
	const destination = await showDialog({
		canSelectFiles: false,
		canSelectFolders: true,
		canSelectMany: false,
		openLabel,
		defaultUri: lastFolder ? vscode.Uri.file(lastFolder) : workspaceFolder ?? vscode.Uri.file(os.homedir())
	});
	if (!destination?.length) {
		return;
	}
	if (destination[0].scheme !== 'file') {
		throw new Error('Please select a local folder.');
	}
	await state.update('lastRepositoryFolder', destination[0].fsPath);
	return destination[0];
}

type RepositoryPickItem = vscode.QuickPickItem & { repository: FoundRepository };

interface RepositorySelectionPrompts {
	pick(items: RepositoryPickItem[], options: vscode.QuickPickOptions & { canPickMany: true }): Thenable<RepositoryPickItem[] | undefined>;
}

export async function promptFoundRepositories(
	repositories: FoundRepository[],
	prompts: RepositorySelectionPrompts = {
		pick: (items, options) => vscode.window.showQuickPick(items, options)
	}
): Promise<FoundRepository[] | undefined> {
	const selected = await prompts.pick(
		repositories.map(repository => ({
			label: repository.name,
			description: repository.directory,
			detail: `${repository.mainBranch} branch (${repository.packageManager})${
				repository.apps.length ? `; ${repository.apps.length} app${repository.apps.length === 1 ? '' : 's'} found` : ''
			}`,
			repository
		})),
		{
			title: 'Select repositories to add',
			placeHolder: 'Choose one or more repositories',
			canPickMany: true,
			ignoreFocusOut: true
		}
	);
	return selected?.map(item => item.repository);
}

function validationError(contents: string, repository: Repository): string | undefined {
	try {
		withAddedRepository(contents, repository);
		return undefined;
	} catch (error) {
		return error instanceof Error ? error.message : String(error);
	}
}

function validateRemoteUrl(value: string): string | undefined {
	if (!value || /\s/.test(value)) {
		return 'Enter a remote Git URL without spaces.';
	}
	if (/^[^/@:\s]+@[^/:\s]+:[^\s]+$/.test(value)) {
		return undefined;
	}
	try {
		const url = new URL(value);
		if (['https:', 'http:', 'ssh:', 'git:'].includes(url.protocol) && url.hostname && url.pathname !== '/' && !url.password) {
			return undefined;
		}
	} catch {
		// The input may be incomplete while the user is typing.
	}
	return 'Enter an HTTP(S), SSH, Git, or user@host:path repository URL without a password.';
}

export async function promptRepository(contents: string, prompts: Prompts = {
	input: options => vscode.window.showInputBox(options)
}): Promise<Repository | undefined> {
	const fromUrl = (url: string): Repository => {
		const pathname = /^[^/@:\s]+@[^/:\s]+:/.test(url) ? url.slice(url.indexOf(':') + 1) : new URL(url).pathname;
		const name = pathname.replace(/\/+$/, '').split('/').pop()?.replace(/\.git$/, '') ?? '';
		return { name, url, apps: [], pendingDiscovery: true };
	};
	const url = await prompts.input({
		title: 'Add repository',
		prompt: 'Enter the remote Git repository URL',
		placeHolder: 'https://github.com/owner/repository.git',
		ignoreFocusOut: true,
		validateInput: value => validateRemoteUrl(value) ?? validationError(contents, fromUrl(value))
	});
	if (url === undefined) { return; }
	const error = validateRemoteUrl(url);
	if (error) { throw new Error(error); }
	return fromUrl(url);
}
