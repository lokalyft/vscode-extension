import * as assert from 'node:assert/strict';
import { AppUrlParser, browserLaunchNames, BrowserLaunch } from '../appUrls';
import { parseConfig } from '../repositories';

suite('App URL tracking', () => {
	test('detects a colored URL split across output chunks', () => {
		const parser = new AppUrlParser();
		assert.equal(parser.push('  \u001b[32mLocal:\u001b[0m http://local'), undefined);
		assert.equal(parser.push('host:5173/\r\n'), 'http://localhost:5173/');
	});

	test('ignores remote and invalid URLs and accepts loopback IPv6', () => {
		const parser = new AppUrlParser();
		assert.equal(parser.push('Local: https://localhost.example:443/\nLocal: http://127.999.0.1:3000/\n'), undefined);
		assert.equal(parser.push('Local: http://[::1]:8080/path\n'), 'http://[::1]:8080/path');
	});

	test('ignores asset and other unlabeled URLs before the app startup URL', () => {
		const parser = new AppUrlParser();
		assert.equal(parser.push('Downloaded http://localhost:5001/@mf-types.zip\n'), undefined);
		assert.equal(parser.push('  ➜  Local:   http://localhost:5173/base/\n'), 'http://localhost:5173/base/');
	});

	test('waits for all apps then opens the host URL directly once', async () => {
		const host = 'http://localhost:5173/base/';
		const opened: string[] = [];
		let resolveFinished: (error?: Error) => void = () => {};
		const finished = new Promise<Error | undefined>(resolve => { resolveFinished = resolve; });
		const launch = new BrowserLaunch(
			['react-vite-host/react-vite-host', 'repo/app'], 'react-vite-host/react-vite-host',
			async url => { opened.push(url); return true; }, resolveFinished
		);
		launch.update('repo/app', 'http://localhost:5001/');
		assert.equal(opened.length, 0);
		launch.update('react-vite-host/react-vite-host', host);
		assert.equal(await finished, undefined);
		launch.update('repo/app', 'http://localhost:9999/');
		assert.equal(opened.length, 1);
		assert.equal(opened[0], host);
	});

	test('opens the browser when only the selected host app is started', async () => {
		const names = browserLaunchNames(['project/web', 'project/api'], 'project/web', 'project/web');
		assert.ok(names);
		assert.deepEqual(names, ['project/web']);
		assert.equal(browserLaunchNames(['project/web', 'project/api'], 'project/web', 'project/api'), undefined);
		assert.deepEqual(browserLaunchNames(['project/web', 'project/api'], 'project/web', undefined), ['project/web', 'project/api']);

		const opened: string[] = [];
		const finished = new Promise<void>((resolve, reject) => {
			const launch = new BrowserLaunch(
				names,
				'project/web',
				async url => { opened.push(url); return true; },
				error => { if (error) { reject(error); } else { resolve(); } }
			);
			launch.update('project/web', 'http://localhost:5173/');
		});
		await finished;
		assert.deepEqual(opened, ['http://localhost:5173/']);
	});

	test('does not open after cancellation', async () => {
		let opened = false;
		const launch = new BrowserLaunch(['host'], 'host', async () => { opened = true; return true; }, () => {});
		launch.cancel();
		launch.update('host', 'http://localhost:5173/');
		assert.equal(opened, false);
	});

	test('opens the selected host from configuration rather than a fixed app', async () => {
		const repositories = [{ name: 'project', mainBranch: 'main', url: 'source', packageManager: 'npm',
			apps: [{ name: 'first', directory: '.' }, { name: 'second', directory: '.' }] }];
		for (const [hostApp, port] of [['project/first', '5173'], ['project/second', '5174']] as const) {
			const config = parseConfig(JSON.stringify({ repositories, hostApp }));
			const opened = await new Promise<string>((resolve, reject) => {
				const launch = new BrowserLaunch(
					config.repositories.flatMap(repo => repo.apps.map(app => `${repo.name}/${app.name}`)),
					config.hostApp!,
					async url => { resolve(url); return true; },
					error => { if (error) { reject(error); } }
				);
				launch.update('project/first', 'http://localhost:5173/');
				launch.update('project/second', 'http://localhost:5174/');
			});
			assert.equal(new URL(opened).port, port);
		}
	});

	test('reports when opening the browser fails', async () => {
		const error = await new Promise<Error | undefined>(resolve => {
			const launch = new BrowserLaunch(['host'], 'host', async () => false, resolve);
			launch.update('host', 'http://localhost:5173/');
		});
		assert.match(error?.message ?? '', /Could not open/);
	});
});
