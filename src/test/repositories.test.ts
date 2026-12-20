import * as assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { parseConfig, Repository, setupRepositories } from '../repositories';

suite('Repository setup', () => {
	let temp: string;

	setup(async () => {
		temp = await mkdtemp(path.join(os.tmpdir(), 'lokalyft-test-'));
	});

	teardown(async () => {
		await rm(temp, { recursive: true, force: true });
	});

	test('validates the entire configuration and rejects unsafe or duplicate folder names', () => {
		const repo = { name: 'app', mainBranch: 'main', url: 'https://example.com/app.git', packageManager: 'pnpm' };
		assert.deepEqual(parseConfig(JSON.stringify({ repositories: [repo] })), [repo]);
		for (const name of ['../app', 'app/other', 'app\\other', '.', 'NUL.txt']) {
			assert.throws(() => parseConfig(JSON.stringify({ repositories: [{ ...repo, name }] })), /valid folder name/);
		}
		assert.throws(() => parseConfig(JSON.stringify({ repositories: [repo, { ...repo, name: 'APP' }] })), /Duplicate/);
		assert.throws(() => parseConfig(JSON.stringify({ repositories: [{ ...repo, packageManager: 'yarn' }] })), /packageManager/);
		assert.throws(() => parseConfig(JSON.stringify({ repositories: [{ ...repo, mainBranch: '--help' }] })), /mainBranch/);
		assert.throws(() => parseConfig('{"repositories":[]}'), /at least one/);
		assert.throws(() => parseConfig('{'), /Invalid/);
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
			{ name: 'first', mainBranch: 'main', url: source, packageManager: 'pnpm' },
			{ name: 'second', mainBranch: 'main', url: source, packageManager: 'npm' }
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
			name, mainBranch: 'main', url: 'source', packageManager: 'npm'
		}));
		let called = false;
		await assert.rejects(setupRepositories(repositories, temp, async () => { called = true; }), /already exists/);
		assert.equal(called, false);
	});

	test('stops immediately when a command fails', async () => {
		const repositories: Repository[] = [
			{ name: 'first', mainBranch: 'main', url: 'source', packageManager: 'pnpm' },
			{ name: 'second', mainBranch: 'main', url: 'source', packageManager: 'npm' }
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
