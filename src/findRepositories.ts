import { execFile } from 'node:child_process';
import { readFile, readdir, stat } from 'node:fs/promises';
import * as path from 'node:path';
import { promisify } from 'node:util';
import { App, ConfiguredRepository, parseConfig, withAddedRepository, withClonedRepository, withRepositoryDiscovery } from './repositories';

const execFileAsync = promisify(execFile);
const ignoredDirectories = new Set(['.git', '.hg', '.svn', 'node_modules']);
export type FoundRepository = ConfiguredRepository & { directory: string };

function runnableScript(manifest: unknown): string | undefined {
	if (typeof manifest !== 'object' || manifest === null || Array.isArray(manifest) || !('scripts' in manifest)) {
		return undefined;
	}
	const scripts: unknown = manifest.scripts;
	if (typeof scripts !== 'object' || scripts === null || Array.isArray(scripts)) {
		return undefined;
	}
	for (const name of ['dev', 'start', 'serve']) {
		const script = Object.getOwnPropertyDescriptor(scripts, name)?.value;
		if (typeof script === 'string' && script.trim()) {
			return name;
		}
	}
	return undefined;
}

function appName(directory: string, relativeDirectory: string, repositoryName: string, names: Set<string>): string {
	const baseName = (relativeDirectory === '.' ? repositoryName : path.basename(directory))
		.replace(/^[^a-zA-Z0-9_]+/, '').replace(/[^a-zA-Z0-9_.-]/g, '-') || 'app';
	let name = baseName;
	if (names.has(name.toLowerCase())) {
		const suffix = relativeDirectory.replace(/[\\/]/g, '-').replace(/[^a-zA-Z0-9_.-]/g, '-').replace(/^[^a-zA-Z0-9_]+/, '');
		name = `${baseName}-${suffix || 'app'}`;
		let index = 2;
		while (names.has(name.toLowerCase())) {
			name = `${baseName}-${suffix || 'app'}-${index++}`;
		}
	}
	names.add(name.toLowerCase());
	return name;
}

async function findApps(root: string, repositoryName: string, skipped: string[]): Promise<App[]> {
	const apps: App[] = [];
	const names = new Set<string>();

	async function visit(directory: string): Promise<void> {
		const entries = await readdir(directory, { withFileTypes: true });
		if (directory !== root && entries.some(entry => entry.name === '.git' && (entry.isDirectory() || entry.isFile()))) {
			return;
		}
		const manifestEntry = entries.find(entry => entry.name === 'package.json' && entry.isFile());
		if (manifestEntry) {
			const manifestPath = path.join(directory, manifestEntry.name);
			let contents: string;
			try {
				contents = await readFile(manifestPath, 'utf8');
			} catch (error) {
				if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') {
					contents = '';
				} else {
					throw new Error(`Could not read app manifest ${manifestPath}: ${error instanceof Error ? error.message : String(error)}`);
				}
			}
			if (contents) {
				let manifest: unknown;
				try {
					manifest = JSON.parse(contents);
				} catch {
					skipped.push(`${manifestPath}: invalid package.json; app was not added.`);
				}
				const runCommand = runnableScript(manifest);
				if (runCommand) {
					const relativeDirectory = path.relative(root, directory).split(path.sep).join('/') || '.';
					apps.push({
						name: appName(directory, relativeDirectory, repositoryName, names),
						directory: relativeDirectory,
						runCommand
					});
				}
			}
		}
		for (const entry of entries) {
			if (entry.isDirectory() && !ignoredDirectories.has(entry.name)) {
				await visit(path.join(directory, entry.name));
			}
		}
	}

	await visit(root);
	return apps;
}

function mergeDiscoveredApps(configured: App[], discovered: App[]): App[] {
	const apps = [...configured];
	const directories = new Set(apps.map(app => path.normalize(app.directory)));
	const names = new Set(apps.map(app => app.name.toLowerCase()));
	for (const app of discovered) {
		if (directories.has(path.normalize(app.directory))) {
			continue;
		}
		let name = app.name;
		let suffix = 2;
		while (names.has(name.toLowerCase())) {
			name = `${app.name}-${suffix++}`;
		}
		apps.push({ ...app, name });
		names.add(name.toLowerCase());
		directories.add(path.normalize(app.directory));
	}
	return apps;
}

async function git(directory: string, args: string[]): Promise<string | undefined> {
	try {
		const { stdout } = await execFileAsync('git', args, { cwd: directory, encoding: 'utf8' });
		return stdout.trim() || undefined;
	} catch (error) {
		if (typeof error === 'object' && error !== null && 'code' in error && error.code === 1) {
			return undefined;
		}
		throw new Error(`Could not read Git metadata in ${directory}.`);
	}
}

export async function discoverRepository(directory: string): Promise<{ repository?: FoundRepository; skipped: string[] }> {
	const skipped: string[] = [];
	const entries = await readdir(directory, { withFileTypes: true });
	if (!entries.some(entry => entry.name === '.git' && (entry.isDirectory() || entry.isFile()))) {
		throw new Error(`Not a Git repository: ${directory}.`);
	}
	const name = path.basename(directory);
	const url = await git(directory, ['config', '--local', '--get', 'remote.origin.url']) ?? directory;
	const remoteBranch = await git(directory, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']);
	const branch = remoteBranch?.startsWith('origin/') ? remoteBranch.slice('origin/'.length)
		: await git(directory, ['symbolic-ref', '--quiet', '--short', 'HEAD']);
	let unsafeUrl = false;
	try {
		unsafeUrl = Boolean(new URL(url).password);
	} catch {
		// SCP-style and local Git URLs are not standard URLs.
	}
	if (unsafeUrl) {
		skipped.push(`${directory}: remote URL contains a password.`);
	} else if (!branch) {
		skipped.push(`${directory}: no default or checked-out branch was found.`);
	} else {
		const packageManager = entries.some(entry => entry.name === 'pnpm-lock.yaml') ? 'pnpm' : 'npm';
		const apps = await findApps(directory, name, skipped);
		const repository: FoundRepository = { name, url, mainBranch: branch, packageManager, directory, apps };
		try {
			withAddedRepository('{}', repository);
			return { repository, skipped };
		} catch (error) {
			skipped.push(`${directory}: ${error instanceof Error ? error.message : String(error)}`);
		}
	}
	return { skipped };
}

export async function findRepositories(root: string): Promise<{ repositories: FoundRepository[]; skipped: string[] }> {
	const repositories: FoundRepository[] = [];
	const skipped: string[] = [];

	async function visit(directory: string): Promise<void> {
		const entries = await readdir(directory, { withFileTypes: true });
		if (entries.some(entry => entry.name === '.git' && (entry.isDirectory() || entry.isFile()))) {
			const found = await discoverRepository(directory);
			skipped.push(...found.skipped);
			if (found.repository) { repositories.push(found.repository); }
		}
		for (const entry of entries) {
			if (entry.isDirectory() && !ignoredDirectories.has(entry.name)) {
				await visit(path.join(directory, entry.name));
			}
		}
	}

	if (!(await stat(root)).isDirectory()) {
		throw new Error(`Repository root is not a folder: ${root}.`);
	}
	await visit(root);
	return { repositories, skipped };
}

export function withFoundRepositories(contents: string, found: FoundRepository[]): { contents: string; added: number; updated: number; skipped: string[] } {
	let updatedContents = contents;
	let added = 0;
	let updated = 0;
	const skipped: string[] = [];
	const seen = new Set<string>();
	for (const repository of found) {
		const name = repository.name.toLowerCase();
		if (seen.has(name)) {
			skipped.push(`${repository.directory}: another discovered repository has the same name.`);
			continue;
		}
		seen.add(name);
		const config: unknown = updatedContents.trim() ? JSON.parse(updatedContents) : {};
		const hasRepositories = typeof config === 'object' && config !== null && 'repositories' in config &&
			Array.isArray(config.repositories) && config.repositories.length > 0;
		const existing = hasRepositories ? parseConfig(updatedContents) : undefined;
		const match = existing?.repositories.find(item => item.name.toLowerCase() === repository.name.toLowerCase());
		if (match) {
			const currentPath = match.directory ?? (existing?.repositoryDirectory && path.join(existing.repositoryDirectory, match.name));
			if (match.url !== repository.url && (!currentPath || path.resolve(currentPath) !== path.resolve(repository.directory))) {
				skipped.push(`${repository.directory}: repository name conflicts with an existing configuration.`);
				continue;
			}
			const apps = mergeDiscoveredApps(match.apps, repository.apps);
			updatedContents = match.pendingDiscovery
				? withClonedRepository(updatedContents, match, { ...repository, apps })
				: withRepositoryDiscovery(updatedContents, match.name, repository.directory, apps);
			updated++;
		} else {
			updatedContents = withAddedRepository(updatedContents, repository);
			added++;
		}
	}
	return { contents: updatedContents, added, updated, skipped };
}
