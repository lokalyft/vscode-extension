import * as assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { parseConfig, Repository, runApps, setupRepositories, withRepositoryDirectory, withRepositoryPath } from '../repositories';

suite('Repository setup', () => {
	let temp: string;

	setup(async () => {
		temp = await mkdtemp(path.join(os.tmpdir(), 'lokalyft-test-'));
	});

	teardown(async () => {
		await rm(temp, { recursive: true, force: true });
	});

	test('validates the entire configuration and rejects unsafe or duplicate folder names', () => {
		const repo = { name: 'app', mainBranch: 'main', url: 'https://example.com/app.git', packageManager: 'pnpm', apps: [] };
		assert.deepEqual(parseConfig(JSON.stringify({ repositories: [repo] })), { repositories: [repo] });
		assert.deepEqual(parseConfig(JSON.stringify({ repositoryDirectory: '', repositories: [repo] })), { repositories: [repo] });
		assert.deepEqual(parseConfig(JSON.stringify({ repositoryDirectory: temp, repositories: [repo] })), {
			repositoryDirectory: temp,
			repositories: [repo]
		});
		assert.deepEqual(parseConfig(JSON.stringify({ repositories: [{ ...repo, directory: temp }] })).repositories[0], {
			...repo,
			directory: temp
		});
		assert.deepEqual(parseConfig(JSON.stringify({ repositories: [{ ...repo, directory: '' }] })).repositories[0], repo);
		for (const name of ['../app', 'app/other', 'app\\other', '.', 'NUL.txt']) {
			assert.throws(() => parseConfig(JSON.stringify({ repositories: [{ ...repo, name }] })), /valid folder name/);
		}
		assert.throws(() => parseConfig(JSON.stringify({ repositories: [repo, { ...repo, name: 'APP' }] })), /Duplicate/);
		assert.throws(() => parseConfig(JSON.stringify({ repositories: [{ ...repo, packageManager: 'yarn' }] })), /packageManager/);
		assert.throws(() => parseConfig(JSON.stringify({ repositories: [{ ...repo, mainBranch: '--help' }] })), /mainBranch/);
		assert.throws(() => parseConfig(JSON.stringify({ repositoryDirectory: 'relative/path', repositories: [repo] })), /absolute folder path/);
		assert.throws(() => parseConfig(JSON.stringify({ repositories: [{ ...repo, directory: 'relative/path' }] })), /absolute folder path/);
		assert.throws(() => parseConfig('{"repositories":[]}'), /at least one/);
		assert.throws(() => parseConfig('{'), /Invalid/);
	});

	test('saves the selected repository directory without dropping other configuration values', () => {
		const config = JSON.stringify({
			customValue: 'retained',
			repositories: [{ name: 'app', mainBranch: 'main', url: 'https://example.com/app.git', packageManager: 'npm', apps: [] }]
		});

		const updated = JSON.parse(withRepositoryDirectory(config, temp));
		assert.equal(updated.repositoryDirectory, temp);
		assert.equal(updated.customValue, 'retained');
	});

	test('accepts a configured host app and rejects missing or invalid references', () => {
		const repositories = [
			{ name: 'frontend', mainBranch: 'main', url: 'source', packageManager: 'npm', apps: [{ name: 'web', directory: '.' }] },
			{ name: 'backend', mainBranch: 'main', url: 'source', packageManager: 'pnpm', apps: [{ name: 'api', directory: '.' }] }
		];
		assert.equal(parseConfig(JSON.stringify({ repositories, hostApp: 'backend/api' })).hostApp, 'backend/api');
		assert.equal(parseConfig(JSON.stringify({ repositories })).hostApp, undefined);
		for (const hostApp of ['', 'backend', 'backend/missing', 'BACKEND/api', 'backend/API', 'backend/api/extra', null, 2]) {
			assert.throws(() => parseConfig(JSON.stringify({ repositories, hostApp })), /hostApp must match/);
		}
	});

	test('saves an individual repository folder without dropping other configuration values', () => {
		const config = JSON.stringify({
			customValue: 'retained',
			repositories: [{ name: 'app', mainBranch: 'main', url: 'https://example.com/app.git', packageManager: 'npm', apps: [] }]
		});
		const updated = withRepositoryPath(config, 'app', temp);
		assert.equal(parseConfig(updated).repositories[0].directory, temp);
		assert.equal(JSON.parse(updated).customValue, 'retained');
	});

	test('validates configured run script names', () => {
		const repo = { name: 'app', mainBranch: 'main', url: 'source', packageManager: 'npm' };
		const app = { name: 'web', directory: '.' };
		assert.equal(parseConfig(JSON.stringify({ repositories: [{ ...repo, apps: [{ ...app, runCommand: 'start:local' }] }] })).repositories[0].apps[0].runCommand, 'start:local');
		for (const runCommand of ['', ' ', '-dev', 'dev; echo unwanted', 'dev\nother', 42]) {
			assert.throws(() => parseConfig(JSON.stringify({ repositories: [{ ...repo, apps: [{ ...app, runCommand }] }] })), /runCommand/);
		}
		assert.throws(() => parseConfig(JSON.stringify({ repositories: [repo] })), /apps array/);
		assert.throws(() => parseConfig(JSON.stringify({ repositories: [{ ...repo, runCommand: 'dev', apps: [app] }] })), /Move it/);
		for (const directory of ['', '../outside', 'foo/../outside', '/absolute', 'C:\\absolute', 'C:outside', 'foo\\bar', 'foo\0bar']) {
			assert.throws(() => parseConfig(JSON.stringify({ repositories: [{ ...repo, apps: [{ ...app, directory }] }] })), /relative path/);
		}
		assert.throws(() => parseConfig(JSON.stringify({ repositories: [{ ...repo, apps: [app, { ...app, name: 'WEB' }] }] })), /Duplicate app/);
	});

	test('validates script arguments as safe individual shell tokens', () => {
		const repo = { name: 'app', mainBranch: 'main', url: 'source', packageManager: 'npm' };
		const app = { name: 'web', directory: '.', runArgs: ['--port', '5001'] };
		assert.deepEqual(parseConfig(JSON.stringify({ repositories: [{ ...repo, apps: [app] }] })).repositories[0].apps[0].runArgs, ['--port', '5001']);
		for (const runArgs of ['--port 5001', [1], [''], ['--'], ['foo bar'], ['$(whoami)'], ['x;echo'], ['a&b'], ['%PATH%'], ['x\ncmd']]) {
			assert.throws(() => parseConfig(JSON.stringify({ repositories: [{ ...repo, apps: [{ ...app, runArgs }] }] })), /runArgs/);
		}
	});

	test('passes script arguments to npm and pnpm without forwarding the npm separator', async () => {
		await mkdir(path.join(temp, 'project'));
		await writeFile(path.join(temp, 'project', 'package.json'), JSON.stringify({
			name: 'argument-test', version: '1.0.0', scripts: { dev: 'node args.js' }
		}));
		await writeFile(path.join(temp, 'project', 'args.js'), 'console.log("ARGS=" + JSON.stringify(process.argv.slice(2)))');
		const repositories: Repository[] = ['npm', 'pnpm'].map(packageManager => ({
			name: packageManager, mainBranch: 'main', url: 'source',
			packageManager: packageManager === 'npm' ? 'npm' : 'pnpm', directory: path.join(temp, 'project'),
			apps: [{ name: 'web', directory: '.', runCommand: 'dev', runArgs: ['--port', '5001'] }]
		}));
		const received: string[][] = [];
		await runApps(repositories, undefined, async (command, args, cwd) => {
			const windows = process.platform === 'win32';
			const executable = windows ? 'cmd.exe' : command;
			const commandArgs = windows ? ['/d', '/s', '/c', [command, ...args].join(' ')] : args;
			const output = execFileSync(executable, commandArgs, { cwd, encoding: 'utf8' });
			const line = output.split(/\r?\n/).find(value => value.startsWith('ARGS='));
			assert.ok(line);
			received.push(JSON.parse(line.slice(5)));
		});
		assert.deepEqual(received, [['--port', '5001'], ['--port', '5001']]);
	});

	test('clones a real repository, checks out the configured branch, then installs with each manager', async () => {
		const source = path.join(temp, 'source');
		const destination = path.join(temp, 'destination');
		await mkdir(source);
		await mkdir(destination);
		const git = (args: string[], cwd: string) => execFileSync('git', args, { cwd, stdio: 'pipe' });
		git(['init', '-b', 'feature'], source);
		await writeFile(path.join(source, 'branch.txt'), 'feature');
		await writeFile(path.join(source, 'package.json'), JSON.stringify({ name: 'lokalyft-test', version: '1.0.0' }));
		git(['add', '.'], source);
		git(['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'feature'], source);
		git(['switch', '-c', 'main'], source);
		await writeFile(path.join(source, 'branch.txt'), 'main');
		git(['add', '.'], source);
		git(['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'main'], source);
		git(['switch', 'feature'], source);

		const repositories: Repository[] = [
			{ name: 'first', mainBranch: 'main', url: source, packageManager: 'pnpm', apps: [] },
			{ name: 'second', mainBranch: 'main', url: source, packageManager: 'npm', apps: [] }
		];
		const installs: string[] = [];
		await setupRepositories(repositories, destination, async (command, args, cwd) => {
			if (command === 'git') {
				git(args, cwd);
			} else {
				assert.deepEqual(args, ['install']);
				assert.equal(await readFile(path.join(cwd, 'branch.txt'), 'utf8'), 'main');
				const executable = process.platform === 'win32' ? 'cmd.exe' : command;
				const installArgs = process.platform === 'win32' ? ['/d', '/s', '/c', `${command} install`] : args;
				execFileSync(executable, installArgs, { cwd, stdio: 'pipe', env: { ...process.env, CI: 'true' } });
				installs.push(`${path.basename(cwd)}:${command}`);
			}
		});
		assert.deepEqual(installs, ['first:pnpm', 'second:npm']);
		await readFile(path.join(destination, 'first', 'pnpm-lock.yaml'));
		await readFile(path.join(destination, 'second', 'package-lock.json'));
	});

	test('does not start any commands if a destination already exists', async () => {
		await mkdir(path.join(temp, 'second'));
		const repositories: Repository[] = ['first', 'second'].map(name => ({
			name, mainBranch: 'main', url: 'source', packageManager: 'npm', apps: []
		}));
		let called = false;
		await assert.rejects(setupRepositories(repositories, temp, async () => { called = true; }), /already exists/);
		assert.equal(called, false);
	});

	test('runs each configured app with its package manager dev script', async () => {
		const repositories: Repository[] = [
			{ name: 'first', mainBranch: 'main', url: 'source', packageManager: 'pnpm', apps: [{ name: 'web', directory: '.' }] },
			{ name: 'second', mainBranch: 'main', url: 'source', packageManager: 'npm', apps: [{ name: 'web', directory: '.' }] }
		];
		await mkdir(path.join(temp, 'first'));
		await mkdir(path.join(temp, 'second'));
		const commands: string[] = [];
		await runApps(repositories, temp, async (command, args, cwd) => {
			commands.push(`${command} ${args.join(' ')} in ${path.basename(cwd)}`);
		});
		assert.deepEqual(commands, ['pnpm run dev in first', 'npm run dev in second']);
	});

	test('runs each configured script while defaulting omitted scripts to dev', async () => {
		const config = parseConfig(JSON.stringify({ repositories: [
			{ name: 'first', mainBranch: 'main', url: 'source', packageManager: 'pnpm', apps: [{ name: 'one', directory: 'one', runCommand: 'start:local' }, { name: 'two', directory: 'two' }] },
			{ name: 'second', mainBranch: 'main', url: 'source', packageManager: 'npm', apps: [{ name: 'one', directory: '.' }] }
		] }));
		await mkdir(path.join(temp, 'first'));
		await mkdir(path.join(temp, 'first', 'one'));
		await mkdir(path.join(temp, 'first', 'two'));
		await mkdir(path.join(temp, 'second'));
		const commands: string[] = [];
		await runApps(config.repositories, temp, async (command, args, cwd, repo, app) => {
			commands.push(`${repo.name}/${app.name}: ${command} ${args.join(' ')} in ${path.basename(cwd)}`);
		});
		assert.deepEqual(commands, ['first/one: pnpm run start:local in one', 'first/two: pnpm run dev in two', 'second/one: npm run dev in second']);
	});

	test('uses an individual repository directory ahead of the shared root', async () => {
		const individual = path.join(temp, 'custom-first');
		const repositories: Repository[] = [
			{ name: 'first', mainBranch: 'main', url: 'source', packageManager: 'pnpm', directory: individual, apps: [{ name: 'web', directory: '.' }] },
			{ name: 'second', mainBranch: 'main', url: 'source', packageManager: 'npm', apps: [{ name: 'web', directory: '.' }] }
		];
		await mkdir(individual);
		await mkdir(path.join(temp, 'second'));
		const commands: string[] = [];
		await runApps(repositories, temp, async (_command, _args, cwd, repository) => {
			commands.push(`${repository.name}:${path.basename(cwd)}`);
		});
		assert.deepEqual(commands, ['first:custom-first', 'second:second']);
	});

	test('does not launch any apps when a configured repository folder is missing', async () => {
		const repositories: Repository[] = [
			{ name: 'first', mainBranch: 'main', url: 'source', packageManager: 'pnpm', apps: [{ name: 'web', directory: '.' }] },
			{ name: 'second', mainBranch: 'main', url: 'source', packageManager: 'npm', apps: [{ name: 'web', directory: '.' }] }
		];
		await mkdir(path.join(temp, 'first'));
		let called = false;
		await assert.rejects(runApps(repositories, temp, async () => { called = true; }), /Repository folder does not exist/);
		assert.equal(called, false);
	});

	test('validates all app folders before launching and rejects symlinks outside the repository', async () => {
		const repo = path.join(temp, 'repo');
		await mkdir(repo);
		await mkdir(path.join(repo, 'valid'));
		const repositories: Repository[] = [{
			name: 'repo', mainBranch: 'main', url: 'source', packageManager: 'npm',
			apps: [{ name: 'one', directory: 'valid' }, { name: 'two', directory: 'missing' }]
		}];
		let called = false;
		await assert.rejects(runApps(repositories, temp, async () => { called = true; }), /App folder does not exist/);
		assert.equal(called, false);
		await symlink(temp, path.join(repo, 'outside'), 'dir');
		repositories[0].apps[1].directory = 'outside';
		await assert.rejects(runApps(repositories, temp, async () => { called = true; }), /outside repository/);
		assert.equal(called, false);
	});

	test('stops immediately when a command fails', async () => {
		const repositories: Repository[] = [
			{ name: 'first', mainBranch: 'main', url: 'source', packageManager: 'pnpm', apps: [] },
			{ name: 'second', mainBranch: 'main', url: 'source', packageManager: 'npm', apps: [] }
		];
		const commands: string[] = [];
		await assert.rejects(setupRepositories(repositories, temp, async (command, args) => {
			commands.push(`${command} ${args[0]}`);
			if (args[0] === 'switch') {
				throw new Error('checkout failed');
			}
		}), /checkout failed/);
		assert.deepEqual(commands, ['git clone', 'git switch']);
	});
});
