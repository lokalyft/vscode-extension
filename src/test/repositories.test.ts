import * as assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { discoverRepository, findRepositories, withFoundRepositories } from '../findRepositories';
import { additionalScripts, parseConfig, pendingRepositories, Repository, runApps, scriptArgs, setupRepositories, validateAppRunCommand, withAddedRepository, withAppRunSettings, withClonedRepository, withEnabledState, withHostApp, withRepositoryDirectory } from '../repositories';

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

	test('synchronizes repository and app enabled settings', () => {
		const repository = { name: 'repo', mainBranch: 'main', url: 'source', packageManager: 'npm', custom: true,
			apps: [{ name: 'web', directory: '.', custom: 1 }, { name: 'api', directory: '.', enabled: false }] };
		const contents = JSON.stringify({ custom: 'kept', repositories: [repository] });
		const appDisabled = withEnabledState(contents, 'repo', 'web', false);
		const repoDisabled = withEnabledState(appDisabled, 'repo', undefined, false);
		const repoEnabled = withEnabledState(repoDisabled, 'repo', undefined, true);
		assert.deepEqual(JSON.parse(repoEnabled), { custom: 'kept', repositories: [{
			...repository, enabled: true, apps: [{ ...repository.apps[0], enabled: true }, { ...repository.apps[1], enabled: true }]
		}] });
		const oneEnabled = withEnabledState(repoDisabled, 'repo', 'web', true);
		assert.deepEqual(parseConfig(oneEnabled).repositories[0].apps.map(app => app.enabled), [true, false]);
		assert.equal(parseConfig(oneEnabled).repositories[0].enabled, true);
		const noneEnabled = withEnabledState(oneEnabled, 'repo', 'web', false);
		assert.equal(parseConfig(noneEnabled).repositories[0].enabled, false);
		const bothEnabled = withEnabledState(oneEnabled, 'repo', 'api', true);
		assert.deepEqual(parseConfig(bothEnabled).repositories[0].apps.map(app => app.enabled), [true, true]);
		const legacyDisabled = JSON.stringify({ repositories: [{ ...repository, enabled: false }] });
		assert.deepEqual(parseConfig(withEnabledState(legacyDisabled, 'repo', 'web', true)).repositories[0].apps.map(app => app.enabled), [true, false]);
		assert.throws(() => withEnabledState(contents, 'missing', undefined, false), /Repository not found/);
		assert.throws(() => withEnabledState(contents, 'repo', 'missing', false), /App not found/);
		assert.throws(() => parseConfig(JSON.stringify({ repositories: [{ ...repository, enabled: 'false' }] })), /enabled must be a boolean/);
		assert.throws(() => parseConfig(JSON.stringify({ repositories: [{ ...repository, apps: [{ name: 'web', directory: '.', enabled: 0 }] }] })), /enabled must be a boolean/);
		const pending = { name: 'repo', url: 'source', pendingDiscovery: true as const, enabled: false,
			apps: [{ name: 'web', directory: '.', enabled: false }] };
		const cloned = withClonedRepository(JSON.stringify({ repositories: [pending] }), pending, {
			...repository, packageManager: 'npm', directory: temp, apps: [{ name: 'web', directory: '.' }]
		});
		const discovered = parseConfig(cloned).repositories[0];
		assert.strictEqual(discovered.enabled, false);
		assert.strictEqual(discovered.apps[0].enabled, false);
	});

		test('updates only the selected app run settings and validates them', () => {
			const config = {
				custom: true, hostApp: 'repo/web', repositories: [{
					name: 'repo', mainBranch: 'main', url: 'source', packageManager: 'npm', custom: 1,
					apps: [
						{ name: 'web', directory: '.', custom: 'kept', runCommand: 'dev', runArgs: ['--port', '3000'] },
						{ name: 'api', directory: 'api', runCommand: 'start' }
					]
				}]
			};
			const contents = JSON.stringify(config);
			const updated = JSON.parse(withAppRunSettings(contents, 'repo/web', 'serve', ['--port', '5001']));
			assert.deepEqual(updated, {
				...config, repositories: [{
					...config.repositories[0], apps: [
						{ ...config.repositories[0].apps[0], runCommand: 'serve', runArgs: ['--port', '5001'] },
						config.repositories[0].apps[1]
					]
				}]
			});
			assert.deepEqual(parseConfig(withAppRunSettings(contents, 'repo/web', 'dev', [])).repositories[0].apps[0].runArgs, []);
			assert.throws(() => withAppRunSettings(contents, 'repo/missing', 'dev', []), /App not found/);
			assert.throws(() => withAppRunSettings(contents, 'repo/web', 'dev;exit', []), /runCommand/);
			assert.throws(() => withAppRunSettings(contents, 'repo/web', 'dev', ['--']), /runArgs/);
			const additional = { command: 'watch:css', args: ['--port', '5002'], mode: 'concurrent' as const };
			const scripts = [
				{ command: additional.command, args: additional.args, mode: 'concurrent' as const },
				{ command: 'watch:js', args: [], mode: 'parallel-sequential' as const },
				{ command: 'build', args: [], mode: 'parallel-sequential' as const }
			];
			const saved = withAppRunSettings(contents, 'repo/web', 'dev', [], { scripts });
			assert.deepEqual(parseConfig(saved).repositories[0].apps[0].additionalCommands, scripts);
			assert.equal(parseConfig(saved).repositories[0].apps[0].additionalMode, undefined);
			assert.equal(parseConfig(withAppRunSettings(saved, 'repo/web', 'dev', [])).repositories[0].apps[0].additionalCommands, undefined);
			assert.throws(() => withAppRunSettings(contents, 'repo/web', 'dev', [], { scripts: [...scripts, { command: 'dev;exit', args: [], mode: 'parallel-sequential' }] }), /additionalCommands/);
			assert.throws(() => withAppRunSettings(contents, 'repo/web', 'dev', [], { scripts: [{ command: 'dev', args: ['--'], mode: 'parallel-sequential' }] }), /additionalCommands/);
			const legacy = JSON.stringify({ ...config, repositories: [{
				...config.repositories[0], apps: [{ name: 'web', directory: '.', additionalCommand: additional }]
			}] });
			assert.deepEqual(parseConfig(legacy).repositories[0].apps[0].additionalCommand, additional);
			const migrated = withAppRunSettings(legacy, 'repo/web', 'dev', [], { scripts });
			assert.ok(!('additionalCommand' in JSON.parse(migrated).repositories[0].apps[0]));
			assert.ok(!('additionalCommand' in JSON.parse(withAppRunSettings(legacy, 'repo/web', 'dev', [])).repositories[0].apps[0]));
			assert.throws(() => parseConfig(JSON.stringify({ repositories: [{
				...config.repositories[0], apps: [{ name: 'web', directory: '.', additionalCommands: scripts, additionalMode: 'parallel' }]
			}] })), /additionalMode/);
			assert.throws(() => parseConfig(JSON.stringify({ repositories: [{
				...config.repositories[0], apps: [{ name: 'web', directory: '.', additionalCommands: [{ ...scripts[0], mode: 'parallel' }] }]
			}] })), /mode must be sequential, concurrent or parallel-sequential/);
			assert.throws(() => parseConfig(JSON.stringify({ repositories: [{
				...config.repositories[0], apps: [{ name: 'web', directory: '.', additionalCommand: additional, additionalCommands: scripts, additionalMode: 'concurrent' }]
			}] })), /both/);
			assert.throws(() => parseConfig(JSON.stringify({ repositories: [{
				...config.repositories[0], apps: [{ name: 'web', directory: '.', additionalCommand: { ...additional, mode: 'parallel' } }]
			}] })), /additionalCommand mode/);
			assert.throws(() => parseConfig(JSON.stringify({ repositories: [{
				...config.repositories[0], apps: [{ name: 'web', directory: '.', additionalCommand: { command: 'dev' } }]
			}] })), /additionalCommand/);
			const oldGroupedConfig = JSON.stringify({ ...config, repositories: [{
				...config.repositories[0], apps: [{
					name: 'web', directory: '.', additionalMode: 'concurrent',
					additionalCommands: [{ command: 'watch:css', args: [] }, { command: 'watch:js', args: [] }]
				}]
			}] });
			assert.deepEqual(parseConfig(oldGroupedConfig).repositories[0].apps[0].additionalCommands?.map(script => script.mode),
				['concurrent', 'concurrent']);
			assert.deepEqual(additionalScripts({ name: 'web', directory: '.', additionalCommand: { ...additional, mode: 'sequential' } })?.scripts[0].mode, 'parallel-sequential');
			assert.deepEqual(additionalScripts({ name: 'web', directory: '.', additionalCommands: [
				{ command: 'a', args: [], mode: 'sequential' }, { command: 'b', args: [] }, { command: 'c', args: [], mode: 'concurrent' }
			], additionalMode: 'sequential' })?.scripts.map(script => script.mode), ['parallel-sequential', 'parallel-sequential', 'concurrent']);
			const oldSequentialConfig = JSON.stringify({ ...config, repositories: [{
				...config.repositories[0], apps: [{ name: 'web', directory: '.', additionalMode: 'sequential',
					additionalCommands: [{ command: 'a', args: [], mode: 'sequential' }, { command: 'b', args: [] }] }]
			}] });
			assert.deepEqual(parseConfig(oldSequentialConfig).repositories[0].apps[0].additionalCommands?.map(script => script.mode),
				['parallel-sequential', 'parallel-sequential']);
			assert.deepEqual(scriptArgs('npm', additional.command, additional.args), ['run', 'watch:css', '--', '--port', '5002']);
			assert.deepEqual(scriptArgs('pnpm', additional.command, additional.args), ['run', 'watch:css', '--port', '5002']);
		});

	test('adds a repository to empty or existing configuration without losing other fields', () => {
		const repo: Repository = { name: 'app', mainBranch: 'main', url: 'https://example.com/app.git', packageManager: 'npm', apps: [] };
		for (const empty of ['', '{}', '{"repositories":[]}']) {
			assert.deepEqual(parseConfig(withAddedRepository(empty, repo)).repositories, [repo]);
		}
		const existing = JSON.stringify({ customValue: 'retained', repositories: [repo] });
		const updated = JSON.parse(withAddedRepository(existing, { ...repo, name: 'other' }));
		assert.equal(updated.customValue, 'retained');
		assert.deepEqual(updated.repositories.map((item: Repository) => item.name), ['app', 'other']);
		assert.throws(() => withAddedRepository(existing, { ...repo, name: 'APP' }), /Duplicate repository/);
		assert.throws(() => withAddedRepository('{', repo), /Invalid/);
		assert.throws(() => withAddedRepository('{"repositories":"bad"}', repo), /repositories array/);
		assert.throws(() => withAddedRepository('{"repositories":[{}]}', repo), /Repository 1/);
	});

	test('finds nested Git repositories and worktrees without entering dependencies or symlinks', async () => {
		const project = path.join(temp, 'group', 'project');
		const local = path.join(temp, 'local');
		const ignored = path.join(temp, 'node_modules', 'ignored');
		for (const directory of [project, local, ignored]) {
			await mkdir(directory, { recursive: true });
			execFileSync('git', ['init', '-b', 'main'], { cwd: directory, stdio: 'pipe' });
		}
		execFileSync('git', ['remote', 'add', 'origin', 'https://example.com/project.git'], { cwd: project });
		execFileSync('git', ['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/develop'], { cwd: project });
		await writeFile(path.join(project, 'pnpm-lock.yaml'), '');
		await writeFile(path.join(project, 'tracked.txt'), 'test');
		execFileSync('git', ['add', 'tracked.txt'], { cwd: project });
		execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'test'], { cwd: project, stdio: 'pipe' });
		const worktree = path.join(temp, 'worktree');
		execFileSync('git', ['worktree', 'add', '-b', 'feature', worktree], { cwd: project, stdio: 'pipe' });
		await symlink(project, path.join(temp, 'linked'), 'dir');
		const found = await findRepositories(temp);
		assert.deepEqual(found.skipped, []);
		assert.deepEqual(found.repositories.map(repo => repo.name).sort(), ['local', 'project', 'worktree']);
		const repo = found.repositories.find(item => item.name === 'project');
		assert.deepEqual(repo, {
			name: 'project', directory: project, url: 'https://example.com/project.git', mainBranch: 'develop', packageManager: 'pnpm', apps: []
		});
		assert.equal(found.repositories.find(item => item.name === 'local')?.url, local);
		assert.equal(found.repositories.find(item => item.name === 'local')?.mainBranch, 'main');
		assert.equal(found.repositories.find(item => item.name === 'worktree')?.mainBranch, 'develop');
	});

	test('discovers root and nested apps from package scripts while ignoring non-app packages and dependencies', async () => {
		const project = path.join(temp, 'project');
		const api = path.join(project, 'apps', 'api');
		const library = path.join(project, 'packages', 'library');
		const invalid = path.join(project, 'packages', 'invalid');
		const dependency = path.join(project, 'node_modules', 'dependency');
		for (const directory of [api, library, invalid, dependency]) {
			await mkdir(directory, { recursive: true });
		}
		execFileSync('git', ['init', '-b', 'main'], { cwd: project, stdio: 'pipe' });
		await writeFile(path.join(project, 'package.json'), JSON.stringify({
			scripts: { dev: 'run-dev', start: 'run-start', serve: 'run-serve' }
		}));
		await writeFile(path.join(api, 'package.json'), JSON.stringify({ scripts: { start: 'run-api' } }));
		await writeFile(path.join(library, 'package.json'), JSON.stringify({ scripts: { test: 'run-tests' } }));
		await writeFile(path.join(invalid, 'package.json'), '{ invalid');
		await writeFile(path.join(dependency, 'package.json'), JSON.stringify({ scripts: { dev: 'do-not-run' } }));

		const found = await findRepositories(project);
		assert.deepEqual(found.skipped, [`${path.join(invalid, 'package.json')}: invalid package.json; app was not added.`]);
		assert.deepEqual(found.repositories[0].apps, [
			{ name: 'project', directory: '.', runCommand: 'dev' },
			{ name: 'api', directory: 'apps/api', runCommand: 'start' }
		]);
	});

	test('merges discovered paths without losing app settings or overwriting conflicts', () => {
		const original: Repository = { name: 'project', url: 'https://example.com/project.git', mainBranch: 'develop', packageManager: 'pnpm',
			apps: [{ name: 'web', directory: '.', runCommand: 'start' }] };
		const found = [
			{ ...original, mainBranch: 'main', packageManager: 'npm' as const, apps: [], directory: path.join(temp, 'project') },
			{ ...original, name: 'new', apps: [], directory: path.join(temp, 'new') },
			{ ...original, name: 'PROJECT', url: 'https://example.com/other.git', directory: path.join(temp, 'other') }
		];
		const result = withFoundRepositories(JSON.stringify({ customValue: true, hostApp: 'project/web', repositories: [original] }), found);
		const config = JSON.parse(result.contents);
		assert.equal(result.added, 1);
		assert.equal(result.updated, 1);
		assert.equal(result.skipped.length, 1);
		assert.deepEqual(config.repositories[0], { ...original, directory: found[0].directory });
		assert.equal(config.hostApp, 'project/web');
		assert.equal(config.customValue, true);
		assert.equal(config.repositories[1].name, 'new');
		const conflict = withFoundRepositories(JSON.stringify({ repositories: [original] }), [
			{ ...found[0], url: 'https://example.com/different.git' }
		]);
		assert.equal(conflict.skipped.length, 1);
		assert.equal(conflict.updated, 0);
		assert.equal(parseConfig(withFoundRepositories('{}', [found[0]]).contents).repositories[0].directory, found[0].directory);
	});

	test('adds newly discovered app folders to existing repositories without replacing configured apps', () => {
		const original: Repository = {
			name: 'project', url: 'https://example.com/project.git', mainBranch: 'main', packageManager: 'npm',
			apps: [{ name: 'web', directory: '.', runCommand: 'start' }]
		};
		const discovered: Repository & { directory: string } = {
			...original, directory: path.join(temp, 'project'),
			apps: [
				{ name: 'project', directory: '.', runCommand: 'dev' },
				{ name: 'web', directory: 'apps/web', runCommand: 'dev' },
				{ name: 'api', directory: 'apps/api', runCommand: 'start' }
			]
		};
		const result = withFoundRepositories(JSON.stringify({ repositories: [original] }), [discovered]);
		const updated = parseConfig(result.contents).repositories[0];
		assert.deepEqual(updated.apps, [
			{ name: 'web', directory: '.', runCommand: 'start' },
			{ name: 'web-2', directory: 'apps/web', runCommand: 'dev' },
			{ name: 'api', directory: 'apps/api', runCommand: 'start' }
		]);
		assert.equal(updated.directory, discovered.directory);
	});

	test('skips repositories with password-bearing remotes', async () => {
		execFileSync('git', ['init', '-b', 'main'], { cwd: temp, stdio: 'pipe' });
		execFileSync('git', ['remote', 'add', 'origin', 'https://user:secret@example.com/project.git'], { cwd: temp });
		const result = await findRepositories(temp);
		assert.deepEqual(result.repositories, []);
		assert.equal(result.skipped.length, 1);
		assert.ok(!result.skipped[0].includes('secret'));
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

	test('changes the host app without dropping other configuration values', () => {
		const contents = JSON.stringify({
			customValue: 'retained',
			hostApp: 'frontend/web',
			repositories: [
				{ name: 'frontend', mainBranch: 'main', url: 'source', packageManager: 'npm', apps: [{ name: 'web', directory: '.' }] },
				{ name: 'backend', mainBranch: 'main', url: 'source', packageManager: 'pnpm', apps: [{ name: 'api', directory: '.' }] },
				{ name: 'pending', url: 'source', pendingDiscovery: true, apps: [{ name: 'worker', directory: '.' }] }
			]
		});
		const updated = JSON.parse(withHostApp(contents, 'backend/api'));
		assert.equal(updated.hostApp, 'backend/api');
		assert.equal(updated.customValue, 'retained');
		assert.equal(parseConfig(withHostApp(contents, 'backend/api')).hostApp, 'backend/api');
		const cleared = JSON.parse(withHostApp(contents, undefined));
		assert.ok(!('hostApp' in cleared));
		assert.equal(cleared.customValue, 'retained');
		assert.deepEqual(cleared.repositories, JSON.parse(contents).repositories);
		assert.equal(parseConfig(JSON.stringify(cleared)).hostApp, undefined);
		assert.throws(() => withHostApp(contents, 'pending/worker'), /not found or pending cloning/);
		assert.throws(() => withHostApp(contents, 'missing/app'), /not found or pending cloning/);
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

	test('clones URL-only entries on the default branch and saves discovered details before installing', async () => {
		const source = path.join(temp, 'source');
		const destination = path.join(temp, 'destination');
		await mkdir(source);
		await mkdir(destination);
		const git = (args: string[], cwd: string) => execFileSync('git', args, { cwd, stdio: 'pipe' });
		git(['init', '-b', 'develop'], source);
		await writeFile(path.join(source, 'package.json'), JSON.stringify({ scripts: { start: 'node app.js' } }));
		await writeFile(path.join(source, 'pnpm-lock.yaml'), '');
		git(['add', '.'], source);
		git(['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'test'], source);
		const pending: Repository = {
			name: 'project', url: source, apps: [], pendingDiscovery: true
		};
		let contents = withAddedRepository('{"custom":true}', pending);
		assert.deepEqual(JSON.parse(contents).repositories[0], pending);
		assert.deepEqual(parseConfig(contents).repositories[0], pending);
		const commands: string[] = [];
		const configured: Repository = { name: 'existing', url: source, mainBranch: 'develop', packageManager: 'npm', apps: [] };
		await mkdir(path.join(destination, configured.name));
		await setupRepositories(pendingRepositories([configured, pending]), destination, async (command, args, cwd) => {
			commands.push(`${command} ${args[0]}`);
			if (command === 'git') {
				git(args, cwd);
			} else {
				assert.equal(parseConfig(contents).repositories[0].mainBranch, 'develop');
				assert.equal(command, 'pnpm');
			}
		}, async (original, target) => {
			const found = await discoverRepository(target);
			assert.deepEqual(found.skipped, []);
			assert.ok(found.repository);
			contents = withClonedRepository(contents, original, found.repository);
			return found.repository;
		});
		assert.deepEqual(commands, ['git clone', 'pnpm install']);
		assert.deepEqual(pendingRepositories([configured]), []);
		assert.deepEqual(parseConfig(contents).repositories[0], {
			name: 'project', url: source, mainBranch: 'develop', packageManager: 'pnpm',
			directory: path.join(destination, 'project'), apps: [{ name: 'project', directory: '.', runCommand: 'start' }]
		});
		assert.equal(JSON.parse(contents).custom, true);
		assert.throws(() => withClonedRepository(contents, pending, {
			...pending, mainBranch: 'develop', packageManager: 'pnpm', pendingDiscovery: undefined
		}), /changed during cloning/);
	});

	test('resolves pending repository details when finding an existing local clone', () => {
		const pending: Repository = {
			name: 'project', url: 'https://example.com/project.git', apps: [], pendingDiscovery: true
		};
		const found = {
			name: 'project', url: pending.url, mainBranch: 'develop', packageManager: 'pnpm' as const,
			directory: path.join(temp, 'project'), apps: [{ name: 'web', directory: '.', runCommand: 'dev' }]
		};
		const contents = withAddedRepository('{}', pending);
		const result = withFoundRepositories(contents, [found]);
		assert.deepEqual(parseConfig(result.contents).repositories[0], found);
		const legacy = { ...pending, mainBranch: 'main', packageManager: 'npm' as const };
		assert.deepEqual(parseConfig(withFoundRepositories(withAddedRepository('{}', legacy), [found]).contents).repositories[0], found);
		assert.throws(() => withClonedRepository(
			withAddedRepository('{}', { ...pending, mainBranch: 'custom' }), pending, found
		), /changed during cloning/);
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

	test('validates a script against the selected app manifest before saving', async () => {
		const repo = path.join(temp, 'custom');
		const app = path.join(repo, 'apps', 'web');
		await mkdir(app, { recursive: true });
		await writeFile(path.join(repo, 'package.json'), JSON.stringify({ scripts: { root: 'run' } }));
		await writeFile(path.join(app, 'package.json'), JSON.stringify({ scripts: { dev: 'run', 'start:local': 'run' } }));
		const contents = JSON.stringify({ repositoryDirectory: temp, repositories: [{
			name: 'repo', directory: repo, mainBranch: 'main', url: 'source', packageManager: 'npm',
			apps: [{ name: 'web', directory: 'apps/web' }]
		}] });
		await validateAppRunCommand(contents, 'repo/web', 'start:local');
		await assert.rejects(validateAppRunCommand(contents, 'repo/web', 'root'), /Script "root" was not found/);
		await assert.rejects(validateAppRunCommand(contents, 'repo/web', 'toString'), /was not found/);
		await assert.rejects(validateAppRunCommand(contents, 'repo/missing', 'dev'), /App not found/);
		await writeFile(path.join(app, 'package.json'), '{');
		await assert.rejects(validateAppRunCommand(contents, 'repo/web', 'dev'), /Invalid package.json/);
		await rm(path.join(app, 'package.json'));
		await assert.rejects(validateAppRunCommand(contents, 'repo/web', 'dev'), /Could not read/);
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
