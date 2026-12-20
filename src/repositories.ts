import { lstat } from 'node:fs/promises';
import * as path from 'node:path';

export interface Repository {
	name: string;
	mainBranch: string;
	url: string;
	packageManager: 'npm' | 'pnpm';
}

export type RunCommand = (command: string, args: string[], cwd: string) => Promise<void>;

export function parseConfig(contents: string): Repository[] {
	let config: unknown;
	try {
		config = JSON.parse(contents);
	} catch (error) {
		throw new Error(`Invalid .lokalyft.json: ${error instanceof Error ? error.message : String(error)}`);
	}

	if (typeof config !== 'object' || config === null || !('repositories' in config) || !Array.isArray(config.repositories)) {
		throw new Error('.lokalyft.json must contain a repositories array.');
	}
	if (config.repositories.length === 0) {
		throw new Error('Add at least one repository to .lokalyft.json.');
	}

	const names = new Set<string>();
	return config.repositories.map((item: unknown, index: number) => {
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
		return { name: item.name, mainBranch: item.mainBranch, url: item.url, packageManager: item.packageManager };
	});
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
