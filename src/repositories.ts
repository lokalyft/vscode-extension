import { lstat, readFile, realpath, stat } from 'node:fs/promises';
import * as path from 'node:path';

type ScriptRunMode = 'concurrent' | 'parallel-sequential';
type LegacyScriptRunMode = 'sequential' | 'concurrent';
type AdditionalScript = { command: string; args: string[]; mode?: ScriptRunMode | 'sequential' };

export interface AdditionalScripts {
	scripts: { command: string; args: string[]; mode: ScriptRunMode }[];
}

export interface App {
	name: string;
	directory: string;
	enabled?: boolean;
	runCommand?: string;
	runArgs?: string[];
	additionalCommand?: {
		command: string;
		args: string[];
		mode: LegacyScriptRunMode;
	};
	additionalCommands?: AdditionalScript[];
	additionalMode?: LegacyScriptRunMode;
}

export function additionalScripts(app: App): AdditionalScripts | undefined {
	if (app.additionalCommands) {
		return {
			scripts: app.additionalCommands.map(script => ({
				...script,
				mode: (script.mode ?? app.additionalMode) === 'concurrent' ? 'concurrent' : 'parallel-sequential'
			}))
		};
	}
	if (app.additionalCommand) {
		const { command, args, mode } = app.additionalCommand;
		return { scripts: [{ command, args, mode: mode === 'concurrent' ? 'concurrent' : 'parallel-sequential' }] };
	}
	return undefined;
}

function validateScript(command: unknown, label: string): asserts command is string {
	if (typeof command !== 'string' || !/^[a-zA-Z0-9_][a-zA-Z0-9_.:-]*$/.test(command)) {
		throw new Error(`${label} must be a script name using letters, numbers, underscores, dots, colons or hyphens. Put script arguments in a separate array.`);
	}
}

function validateScriptArgs(args: unknown, label: string): asserts args is string[] {
	if (!Array.isArray(args) || !args.every((arg: unknown) =>
		typeof arg === 'string' && arg !== '--' && /^[a-zA-Z0-9_./:=-]+$/.test(arg))) {
		throw new Error(`${label} must be an array of nonempty arguments using letters, numbers, underscores, dots, slashes, colons, equals or hyphens; omit the -- separator.`);
	}
}

interface RepositoryBase {
	name: string;
	url: string;
	enabled?: boolean;
	directory?: string;
	apps: App[];
}

export type ConfiguredRepository = RepositoryBase & {
	mainBranch: string;
	packageManager: 'npm' | 'pnpm';
	pendingDiscovery?: never;
};

export type Repository = ConfiguredRepository | (RepositoryBase & {
	pendingDiscovery: true;
	mainBranch?: string;
	packageManager?: 'npm' | 'pnpm';
});

export function pendingRepositories(repositories: Repository[]): Repository[] {
	return repositories.filter(repository => repository.pendingDiscovery === true);
}

export interface LokalyftConfig {
	repositoryDirectory?: string;
	hostApp?: string;
	repositories: Repository[];
}

export type RunCommand = (command: string, args: string[], cwd: string) => Promise<void>;

export function parseConfig(contents: string): LokalyftConfig {
	let config: unknown;
	try {
		config = JSON.parse(contents);
	} catch (error) {
		throw new Error(`Invalid config: ${error instanceof Error ? error.message : String(error)}`);
	}

	if (typeof config !== 'object' || config === null || !('repositories' in config) || !Array.isArray(config.repositories)) {
		throw new Error('No repositories are configured.');
	}
	if (config.repositories.length === 0) {
		throw new Error('Add at least one repository to the configuration.');
	}

	let repositoryDirectory: string | undefined;
	if ('repositoryDirectory' in config) {
		repositoryDirectory = parseDirectory(config.repositoryDirectory, '.lokalyft.config.json repositoryDirectory');
	}

	const names = new Set<string>();
	const repositories: Repository[] = config.repositories.map((item: unknown, index: number) => {
		const label = `Repository ${index + 1}`;
		if (typeof item !== 'object' || item === null) {
			throw new Error(`${label} must be an object.`);
		}
		if (!('name' in item) || typeof item.name !== 'string' ||
			!/^[a-zA-Z0-9._-]+$/.test(item.name) || item.name === '.' || item.name === '..' ||
			item.name.endsWith('.') || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(item.name)) {
			throw new Error(`${label} must have a valid folder name using letters, numbers, dots, underscores or hyphens.`);
		}
		const name = item.name.toLowerCase();
		if (names.has(name)) {
			throw new Error(`Duplicate repository name: ${item.name}.`);
		}
		names.add(name);
		if ('enabled' in item && typeof item.enabled !== 'boolean') {
			throw new Error(`${label} enabled must be a boolean.`);
		}
		const pending = 'pendingDiscovery' in item && item.pendingDiscovery === true;
		if ('pendingDiscovery' in item && !pending) {
			throw new Error(`${label} pendingDiscovery must be true when present.`);
		}
		const mainBranch = 'mainBranch' in item ? item.mainBranch : undefined;
		if ((!pending || mainBranch !== undefined) && (typeof mainBranch !== 'string' ||
			!mainBranch.trim() || mainBranch.startsWith('-'))) {
			throw new Error(`${label} must have a mainBranch that does not start with a hyphen.`);
		}
		if (!('url' in item) || typeof item.url !== 'string' || !item.url.trim() || item.url.startsWith('-')) {
			throw new Error(`${label} must have a repository url that does not start with a hyphen.`);
		}
		const packageManager = 'packageManager' in item ? item.packageManager : undefined;
		if ((!pending || packageManager !== undefined) && packageManager !== 'npm' && packageManager !== 'pnpm') {
			throw new Error(`${label} must have a packageManager of npm or pnpm.`);
		}
		if ('runCommand' in item) {
			throw new Error(`${label} has a repository-level runCommand. Move it into an apps entry.`);
		}
		if (!('apps' in item) || !Array.isArray(item.apps)) {
			throw new Error(`${label} must have an apps array. Update your shared configuration.`);
		}
		const appNames = new Set<string>();
		const apps: App[] = item.apps.map((app: unknown, appIndex: number) => {
			const appLabel = `${label} app ${appIndex + 1}`;
			if (typeof app !== 'object' || app === null ||
				!('name' in app) || typeof app.name !== 'string' ||
				!/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(app.name)) {
				throw new Error(`${appLabel} must have a name using letters, numbers, underscores, dots or hyphens.`);
			}
			if (appNames.has(app.name.toLowerCase())) {
				throw new Error(`Duplicate app name in ${item.name}: ${app.name}.`);
			}
			appNames.add(app.name.toLowerCase());
			if ('enabled' in app && typeof app.enabled !== 'boolean') {
				throw new Error(`${appLabel} enabled must be a boolean.`);
			}
			if (!('directory' in app) || typeof app.directory !== 'string' || !app.directory.trim() ||
				path.isAbsolute(app.directory) || path.win32.isAbsolute(app.directory) ||
				app.directory.split(/[\\/]/).includes('..') || /[\\:\0]/.test(app.directory)) {
				throw new Error(`${appLabel} directory must be a relative path inside the repository (use "." for the root).`);
			}
			let runCommand: string | undefined;
			if ('runCommand' in app) {
				validateScript(app.runCommand, `${appLabel} runCommand`);
				runCommand = app.runCommand;
			}
			let runArgs: string[] | undefined;
			if ('runArgs' in app) {
				validateScriptArgs(app.runArgs, `${appLabel} runArgs`);
				runArgs = app.runArgs;
			}
			let additionalCommand: App['additionalCommand'];
			if ('additionalCommand' in app) {
				const additional = app.additionalCommand;
				if (typeof additional !== 'object' || additional === null || Array.isArray(additional) ||
					!('command' in additional) || !('args' in additional) || !('mode' in additional)) {
					throw new Error(`${appLabel} additionalCommand must contain command, args and mode.`);
				}
				validateScript(additional.command, `${appLabel} additionalCommand command`);
				validateScriptArgs(additional.args, `${appLabel} additionalCommand args`);
				if (additional.mode !== 'sequential' && additional.mode !== 'concurrent') {
					throw new Error(`${appLabel} additionalCommand mode must be sequential or concurrent.`);
				}
				additionalCommand = { command: additional.command, args: additional.args, mode: additional.mode };
			}
			let extra: AdditionalScripts | undefined;
			if ('additionalCommands' in app || 'additionalMode' in app) {
				if (additionalCommand) {
					throw new Error(`${appLabel} cannot contain both additionalCommand and additionalCommands.`);
				}
				if (!('additionalCommands' in app) || !Array.isArray(app.additionalCommands) ||
					('additionalMode' in app && app.additionalMode !== 'sequential' && app.additionalMode !== 'concurrent')) {
					throw new Error(`${appLabel} additionalCommands must be an array, with an optional additionalMode of sequential or concurrent.`);
				}
				const legacyMode = 'additionalMode' in app ? app.additionalMode : undefined;
				const scripts = app.additionalCommands.map((script: unknown, index: number) => {
					const scriptLabel = `${appLabel} additionalCommands ${index + 1}`;
					if (typeof script !== 'object' || script === null || Array.isArray(script) ||
						!('command' in script) || !('args' in script)) {
						throw new Error(`${scriptLabel} must contain command and args.`);
					}
					validateScript(script.command, `${scriptLabel} command`);
					validateScriptArgs(script.args, `${scriptLabel} args`);
					const scriptMode: unknown = 'mode' in script ? script.mode : undefined;
					if (scriptMode !== undefined && scriptMode !== 'sequential' && scriptMode !== 'concurrent' && scriptMode !== 'parallel-sequential') {
						throw new Error(`${scriptLabel} mode must be sequential, concurrent or parallel-sequential.`);
					}
					const mode: ScriptRunMode = (scriptMode ?? legacyMode) === 'concurrent' ? 'concurrent' : 'parallel-sequential';
					return {
						command: script.command,
						args: script.args,
						mode
					};
				});
				extra = { scripts };
			}
			return { name: app.name, directory: app.directory, ...('enabled' in app && typeof app.enabled === 'boolean' ? { enabled: app.enabled } : {}), ...(runCommand ? { runCommand } : {}), ...(runArgs ? { runArgs } : {}),
				...(additionalCommand ? { additionalCommand } : {}),
				...(extra ? { additionalCommands: extra.scripts } : {}) };
		});
		const directory = 'directory' in item ? parseDirectory(item.directory, `${label} directory`) : undefined;
		const common = {
			name: item.name,
			url: item.url,
			...('enabled' in item && typeof item.enabled === 'boolean' ? { enabled: item.enabled } : {}),
			...(directory ? { directory } : {}),
			apps
		};
		if (pending) {
			return {
				...common, pendingDiscovery: true,
				...(typeof mainBranch === 'string' ? { mainBranch } : {}),
				...(packageManager === 'npm' || packageManager === 'pnpm' ? { packageManager } : {})
			};
		}
		if (typeof mainBranch !== 'string' || (packageManager !== 'npm' && packageManager !== 'pnpm')) {
			throw new Error(`${label} requires a branch and package manager.`);
		}
		return { ...common, mainBranch, packageManager };
	});
	let hostApp: string | undefined;
	if ('hostApp' in config) {
		if (typeof config.hostApp !== 'string' || !repositories.some(repository =>
			repository.apps.some(app => `${repository.name}/${app.name}` === config.hostApp)
		)) {
			throw new Error('hostApp must match a configured app as repository/app (case-sensitive).');
		}
		hostApp = config.hostApp;
	}
	return { ...(repositoryDirectory ? { repositoryDirectory } : {}), ...(hostApp ? { hostApp } : {}), repositories };
}

export function withEnabledState(contents: string, repositoryName: string, appName: string | undefined, enabled: boolean): string {
	parseConfig(contents);
	const config: unknown = JSON.parse(contents);
	if (typeof config !== 'object' || config === null || !('repositories' in config) || !Array.isArray(config.repositories)) {
		throw new Error('.lokalyft.config.json must contain a repositories array.');
	}
	let found = false;
	const repositories = config.repositories.map((repository: unknown) => {
		if (typeof repository !== 'object' || repository === null || !('name' in repository) || repository.name !== repositoryName ||
			!('apps' in repository) || !Array.isArray(repository.apps)) {
			return repository;
		}
		if (appName === undefined) {
			found = true;
			return { ...repository, enabled, apps: repository.apps.map((app: object) => ({ ...app, enabled })) };
		}
		const apps = repository.apps.map((app: unknown) => {
			if (typeof app === 'object' && app !== null && 'name' in app && app.name === appName) {
				found = true;
				return { ...app, enabled };
			}
			return 'enabled' in repository && repository.enabled === false && typeof app === 'object' && app !== null ? { ...app, enabled: false } : app;
		});
		return { ...repository, enabled: apps.some((app: unknown) =>
			typeof app === 'object' && app !== null && (!('enabled' in app) || app.enabled !== false)), apps };
	});
	if (!found) {
		throw new Error(`${appName === undefined ? 'Repository' : 'App'} not found in configuration: ${repositoryName}${appName === undefined ? '' : `/${appName}`}.`);
	}
	const updated = JSON.stringify({ ...config, repositories }, null, 2);
	parseConfig(updated);
	return `${updated}\n`;
}

function parseDirectory(directory: unknown, label: string): string | undefined {
	if (typeof directory !== 'string') {
		throw new Error(`${label} must be an absolute folder path or empty.`);
	}
	if (directory === '') {
		return undefined;
	}
	if (!directory.trim() || !path.isAbsolute(directory)) {
		throw new Error(`${label} must be an absolute folder path.`);
	}
	return directory;
}

export function withAddedRepository(contents: string, repository: Repository): string {
	let config: unknown;
	try {
		config = contents.trim() ? JSON.parse(contents) : {};
	} catch (error) {
		throw new Error(`Invalid .lokalyft.config.json: ${error instanceof Error ? error.message : String(error)}`);
	}
	if (typeof config !== 'object' || config === null || Array.isArray(config)) {
		throw new Error('.lokalyft.config.json must contain a configuration object.');
	}
	const repositories = 'repositories' in config ? config.repositories : [];
	if (!Array.isArray(repositories)) {
		throw new Error('.lokalyft.config.json must contain a repositories array.');
	}
	const updated = JSON.stringify({ ...config, repositories: [...repositories, repository] }, null, 2);
	parseConfig(updated);
	return `${updated}\n`;
}

export function withRepositoryDirectory(contents: string, repositoryDirectory: string): string {
	if (!path.isAbsolute(repositoryDirectory)) {
		throw new Error('Repository directory must be an absolute folder path.');
	}
	parseConfig(contents);
	const config: unknown = JSON.parse(contents);
	if (typeof config !== 'object' || config === null || Array.isArray(config)) {
		throw new Error('.lokalyft.config.json must contain a configuration object.');
	}
	return `${JSON.stringify({ ...config, repositoryDirectory }, null, 2)}\n`;
}

export function withHostApp(contents: string, hostApp: string | undefined): string {
	const config = parseConfig(contents);
	if (hostApp !== undefined && !config.repositories.some(repository =>
		!repository.pendingDiscovery && repository.apps.some(app => `${repository.name}/${app.name}` === hostApp)
	)) {
		throw new Error(`Host app not found or pending cloning: ${hostApp}.`);
	}
	const parsed: unknown = JSON.parse(contents);
	if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
		throw new Error('.lokalyft.config.json must contain a configuration object.');
	}
	const updated = JSON.stringify({ ...parsed, hostApp }, null, 2);
	parseConfig(updated);
	return `${updated}\n`;
}

export function withAppRunSettings(contents: string, name: string, runCommand: string, runArgs: string[], extra?: AdditionalScripts): string {
	parseConfig(contents);
	const config: unknown = JSON.parse(contents);
	if (typeof config !== 'object' || config === null || Array.isArray(config) ||
		!('repositories' in config) || !Array.isArray(config.repositories)) {
		throw new Error('.lokalyft.config.json must contain a repositories array.');
	}
	let found = false;
	const repositories = config.repositories.map((repository: unknown) => {
		if (typeof repository !== 'object' || repository === null || !('name' in repository) ||
			!('apps' in repository) || !Array.isArray(repository.apps)) {
			return repository;
		}
		const apps = repository.apps.map((app: unknown) => {
			if (typeof app === 'object' && app !== null && 'name' in app && `${repository.name}/${app.name}` === name) {
				found = true;
				return { ...app, runCommand, runArgs, additionalCommand: undefined, additionalMode: undefined,
					additionalCommands: extra?.scripts };
			}
			return app;
		});
		return { ...repository, apps };
	});
	if (!found) {
		throw new Error(`App not found in configuration: ${name}.`);
	}
	const updated = JSON.stringify({ ...config, repositories }, null, 2);
	parseConfig(updated);
	return `${updated}\n`;
}

export function withRepositoryDiscovery(contents: string, repositoryName: string, directory: string, apps: App[]): string {
	if (!path.isAbsolute(directory)) {
		throw new Error('Repository directory must be an absolute folder path.');
	}
	parseConfig(contents);
	const config: unknown = JSON.parse(contents);
	if (typeof config !== 'object' || config === null || Array.isArray(config) ||
		!('repositories' in config) || !Array.isArray(config.repositories)) {
		throw new Error('.lokalyft.config.json must contain a repositories array.');
	}
	let found = false;
	const repositories = config.repositories.map((item: unknown) => {
		if (typeof item === 'object' && item !== null && 'name' in item && item.name === repositoryName) {
			found = true;
			return { ...item, directory, apps };
		}
		return item;
	});
	if (!found) {
		throw new Error(`Repository not found in configuration: ${repositoryName}.`);
	}
	const updated = JSON.stringify({ ...config, repositories }, null, 2);
	parseConfig(updated);
	return `${updated}\n`;
}

export function withClonedRepository(contents: string, original: Repository, discovered: ConfiguredRepository): string {
	const current = parseConfig(contents).repositories.find(repository => repository.name === original.name);
	if (!current) {
		throw new Error(`Repository ${original.name} was removed during cloning.`);
	}
	const expected = parseConfig(JSON.stringify({ repositories: [original] })).repositories[0];
	if (!current.pendingDiscovery || JSON.stringify(current) !== JSON.stringify(expected)) {
		throw new Error(`Repository ${original.name} changed during cloning. Save its discovered details manually.`);
	}
	const config: unknown = JSON.parse(contents);
	if (typeof config !== 'object' || config === null || !('repositories' in config) || !Array.isArray(config.repositories)) {
		throw new Error('.lokalyft.config.json must contain a repositories array.');
	}
	const repositories = config.repositories.map((item: unknown) => {
		if (typeof item === 'object' && item !== null && 'name' in item && item.name === original.name &&
			'pendingDiscovery' in item) {
			const { pendingDiscovery: _pendingDiscovery, ...other } = item;
			const apps = discovered.apps.map(app => {
				const previous = current.apps.find(existing => existing.name.toLowerCase() === app.name.toLowerCase());
				return previous?.enabled === undefined ? app : { ...app, enabled: previous.enabled };
			});
			return { ...other, mainBranch: discovered.mainBranch, packageManager: discovered.packageManager, directory: discovered.directory, apps };
		}
		return item;
	});
	const updated = JSON.stringify({ ...config, repositories }, null, 2);
	parseConfig(updated);
	return `${updated}\n`;
}

export async function setupRepositories(
	repositories: Repository[], destination: string, run: RunCommand,
	discover?: (repository: Repository, target: string) => Promise<ConfiguredRepository>
): Promise<void> {
	if (!discover && repositories.some(repository => repository.pendingDiscovery)) {
		throw new Error('Cannot discover details for repositories awaiting cloning.');
	}
	for (const repository of repositories) {
		const target = path.join(destination, repository.name);
		try {
			await lstat(target);
		} catch (error) {
			if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
				continue;
			}
			throw error;
		}
		throw new Error(`Destination already exists: ${target}. No repositories were cloned.`);
	}

	for (const repository of repositories) {
		const target = path.join(destination, repository.name);
		await run('git', ['clone', '--progress', '--', repository.url, target], destination);
		let prepared: ConfiguredRepository;
		if (repository.pendingDiscovery) {
			if (!discover) { throw new Error(`Cannot discover details for ${repository.name}.`); }
			prepared = await discover(repository, target);
		} else {
			await run('git', ['switch', '--', repository.mainBranch], target);
			prepared = repository;
		}
		await run(prepared.packageManager, ['install'], target);
	}
}

export async function runApps(repositories: Repository[], destination: string | undefined, run: (command: string, args: string[], cwd: string, repository: ConfiguredRepository, app: App) => Promise<void>): Promise<void> {
	const commands: { repository: ConfiguredRepository; app: App; cwd: string }[] = [];
	for (const repository of repositories) {
		if (!repository.apps.length) {
			continue;
		}

		if (repository.pendingDiscovery) {
			throw new Error(`Repository ${repository.name} must be discovered before running its apps.`);
		}
		const target = repository.directory ?? (destination ? path.join(destination, repository.name) : undefined);
		if (!target) {
			throw new Error(`No folder configured for repository: ${repository.name}. Set its directory or a shared repositoryDirectory.`);
		}
		let entry;
		try {
			entry = await lstat(target);
		} catch (error) {
			if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
				throw new Error(`Repository folder does not exist: ${target}.`);
			}
			throw error;
		}
		if (!entry.isDirectory()) {
			throw new Error(`Repository path is not a folder: ${target}.`);
		}
		const root = await realpath(target);
		for (const app of repository.apps) {
			const appPath = path.resolve(root, app.directory);
			let resolved: string;
			try {
				resolved = await realpath(appPath);
			} catch (error) {
				if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
					throw new Error(`App folder does not exist: ${appPath}.`);
				}
				throw error;
			}
			const relative = path.relative(root, resolved);
			if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
				throw new Error(`App folder is outside repository: ${appPath}.`);
			}
			if (!(await stat(resolved)).isDirectory()) {
				throw new Error(`App path is not a folder: ${appPath}.`);
			}
			commands.push({ repository, app, cwd: resolved });
		}
	}

	for (const { repository, app, cwd } of commands) {
		const args = scriptArgs(repository.packageManager, app.runCommand ?? 'dev', app.runArgs ?? []);
		await run(repository.packageManager, args, cwd, repository, app);
	}
}

export function scriptArgs(packageManager: ConfiguredRepository['packageManager'], command: string, args: string[]): string[] {
	return ['run', command, ...(args.length && packageManager === 'npm' ? ['--'] : []), ...args];
}

export async function validateAppRunCommand(contents: string, name: string, runCommand: string): Promise<void> {
	const config = parseConfig(contents);
	const repository = config.repositories.find(item => item.apps.some(app => `${item.name}/${app.name}` === name));
	const app = repository?.apps.find(item => `${repository.name}/${item.name}` === name);
	if (!repository || !app) {
		throw new Error(`App not found in configuration: ${name}.`);
	}
	await runApps([{ ...repository, apps: [app] }], config.repositoryDirectory, async (_command, _args, cwd) => {
		const manifestPath = path.join(cwd, 'package.json');
		let contents: string;
		try {
			contents = await readFile(manifestPath, 'utf8');
		} catch (error) {
			throw new Error(`Could not read ${manifestPath}: ${error instanceof Error ? error.message : String(error)}`);
		}
		let manifest: unknown;
		try {
			manifest = JSON.parse(contents);
		} catch (error) {
			throw new Error(`Invalid package.json at ${manifestPath}: ${error instanceof Error ? error.message : String(error)}`);
		}
		if (typeof manifest !== 'object' || manifest === null || !('scripts' in manifest) ||
			typeof manifest.scripts !== 'object' || manifest.scripts === null || Array.isArray(manifest.scripts) ||
			typeof Object.getOwnPropertyDescriptor(manifest.scripts, runCommand)?.value !== 'string') {
			throw new Error(`Script "${runCommand}" was not found in ${manifestPath}.`);
		}
	});
}
