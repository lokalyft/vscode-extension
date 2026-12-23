import { lstat } from 'node:fs/promises';
import * as path from 'node:path';

export interface Repository {
	name: string;
	mainBranch: string;
	url: string;
	packageManager: 'npm' | 'pnpm';
	directory?: string;
	runCommand?: string;
}

export interface LokalyftConfig {
	repositoryDirectory?: string;
	repositories: Repository[];
}

export type RunCommand = (command: string, args: string[], cwd: string) => Promise<void>;

export function parseConfig(contents: string): LokalyftConfig {
	let config: unknown;
	try {
		config = JSON.parse(contents);
	} catch (error) {
		throw new Error(`Invalid .lokalyft.config.json: ${error instanceof Error ? error.message : String(error)}`);
	}

	if (typeof config !== 'object' || config === null || !('repositories' in config) || !Array.isArray(config.repositories)) {
		throw new Error('.lokalyft.config.json must contain a repositories array.');
	}
	if (config.repositories.length === 0) {
		throw new Error('Add at least one repository to .lokalyft.config.json.');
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
		if (!('mainBranch' in item) || typeof item.mainBranch !== 'string' ||
			!item.mainBranch.trim() || item.mainBranch.startsWith('-')) {
			throw new Error(`${label} must have a mainBranch that does not start with a hyphen.`);
		}
		if (!('url' in item) || typeof item.url !== 'string' || !item.url.trim() || item.url.startsWith('-')) {
			throw new Error(`${label} must have a repository url that does not start with a hyphen.`);
		}
		if (!('packageManager' in item) || (item.packageManager !== 'npm' && item.packageManager !== 'pnpm')) {
			throw new Error(`${label} must have a packageManager of npm or pnpm.`);
		}
		let runCommand: string | undefined;
		if ('runCommand' in item) {
			if (typeof item.runCommand !== 'string' || !/^[a-zA-Z0-9_][a-zA-Z0-9_.:-]*$/.test(item.runCommand)) {
				throw new Error(`${label} runCommand must be a script name using letters, numbers, underscores, dots, colons or hyphens.`);
			}
			runCommand = item.runCommand;
		}
		const directory = 'directory' in item ? parseDirectory(item.directory, `${label} directory`) : undefined;
		return {
			name: item.name,
			mainBranch: item.mainBranch,
			url: item.url,
			packageManager: item.packageManager,
			...(directory ? { directory } : {}),
			...(runCommand ? { runCommand } : {})
		};
	});
	return { ...(repositoryDirectory ? { repositoryDirectory } : {}), repositories };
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

export function withRepositoryPath(contents: string, repositoryName: string, directory: string): string {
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
			return { ...item, directory };
		}
		return item;
	});
	if (!found) {
		throw new Error(`Repository not found in configuration: ${repositoryName}.`);
	}
	return `${JSON.stringify({ ...config, repositories }, null, 2)}\n`;
}

export async function setupRepositories(repositories: Repository[], destination: string, run: RunCommand): Promise<void> {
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
		await run('git', ['switch', '--', repository.mainBranch], target);
		await run(repository.packageManager, ['install'], target);
	}
}

export async function runApps(repositories: Repository[], destination: string | undefined, run: RunCommand): Promise<void> {
	const directories: string[] = [];
	for (const repository of repositories) {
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
		directories.push(target);
	}

	for (const [index, repository] of repositories.entries()) {
		await run(repository.packageManager, ['run', repository.runCommand ?? 'dev'], directories[index]);
	}
}
