import * as assert from 'node:assert/strict';
import { AppLogParser, AppLogStore } from '../appLogs';

suite('App log tracking', () => {
	test('distinguishes informational output, strips colors, and flushes the last line', () => {
		const parser = new AppLogParser();
		assert.deepEqual(parser.push('ready\r\n\u001b[31mFATAL\u001b[0m: crashed\n\u001b[33mWar'), [
			{ severity: 'info', message: 'ready' },
			{ severity: 'critical', message: 'FATAL: crashed' }
		]);
		assert.deepEqual(parser.push('ning\u001b[0m: slow\r\nerror and warning\nordinary output\nWARN: last'), [
			{ severity: 'medium', message: 'Warning: slow' },
			{ severity: 'high', message: 'error and warning' },
			{ severity: 'info', message: 'ordinary output' }
		]);
		assert.deepEqual(parser.finish(), [{ severity: 'medium', message: 'WARN: last' }]);
		assert.deepEqual(parser.finish(), []);
	});

	test('matches whole keywords case-insensitively and bounds long lines', () => {
		const parser = new AppLogParser();
		assert.deepEqual(parser.push('errorless prewarning\nERRORS found\nwarnings found\n'), [
			{ severity: 'info', message: 'errorless prewarning' },
			{ severity: 'high', message: 'ERRORS found' },
			{ severity: 'medium', message: 'warnings found' }
		]);
		const result = parser.push(`error ${'a'.repeat(10000)}\nwarning next\n`);
		assert.equal(result.length, 2);
		assert.equal(result[0].message.length, 8193);
		assert.ok(result[0].message.endsWith('…'));
		assert.deepEqual(result[1], { severity: 'medium', message: 'warning next' });
	});

	test('counts every line per app, keeps the latest 100, and marks manual analysis', async () => {
		const store = new AppLogStore();
		const web = store.start('repo/web');
		store.add(web, Array.from({ length: 101 }, (_, index) => ({ severity: 'high' as const, message: `error ${index}` })));
		await store.analyze('repo/web', async () => assert.equal(web.analyzing, true));
		assert.equal(web.analyzing, false);
		assert.equal(web.errors, 101);
		assert.equal(web.severityCounts.high, 101);
		assert.equal(web.logs.length, 100);
		assert.equal(web.logs[0].message, 'error 1');
		store.add(web, [
			{ severity: 'critical', message: 'fatal' },
			{ severity: 'medium', message: 'warning' },
			{ severity: 'low', message: 'LOW: issue' },
			{ severity: 'info', message: 'ready' }
		]);
		assert.deepEqual(web.severityCounts, { critical: 1, high: 101, medium: 1, low: 1 });
		assert.equal(web.errors, 102);
		assert.equal(web.warnings, 1);
		assert.equal(store.start('repo/web').errors, 0);
	});

	test('does not keep info output, so it cannot push out issues', () => {
		const store = new AppLogStore();
		const run = store.start('repo/web');
		store.add(run, [{ severity: 'high', message: 'error' }]);
		store.add(run, Array.from({ length: 500 }, () => ({ severity: 'info' as const, message: 'ready' })));
		assert.deepEqual(run.logs.map(log => log.message), ['error']);
	});

	test('records capture time and locations found on issue lines', () => {
		const store = new AppLogStore();
		const run = store.start('repo/web');
		const parser = new AppLogParser();
		const before = Date.now();
		store.add(run, parser.push(
			'error src/app.ts:42:5 broken\n' +
			'warning C:\\project\\app.ts(7,3): slow\n' +
			'error https://example.com:8080 unavailable\n' +
			'error src/app.ts:0 invalid\n'
		));
		const after = Date.now();
		assert.ok(run.logs.every(log => log.capturedAt >= before && log.capturedAt <= after));
		assert.deepEqual(run.logs.map(log => log.location), [
			{ file: 'src/app.ts', line: 42 },
			{ file: 'C:\\project\\app.ts', line: 7 },
			undefined,
			undefined
		]);
	});

	test('only counts explicitly marked low severity output as a low issue', () => {
		const parser = new AppLogParser();
		const store = new AppLogStore();
		const run = store.start('repo/web');
		const info = parser.push('Server ready\nINFO: listening on port 3000\nDEBUG: low traffic\n');
		store.add(run, info);
		assert.deepEqual(info.map(log => log.severity), ['info', 'info', 'info']);
		assert.deepEqual(run.severityCounts, { critical: 0, high: 0, medium: 0, low: 0 });
		const issues = parser.push('LOW: issue\n[low] issue\nseverity=low issue\nlow severity issue\n');
		store.add(run, issues);
		assert.deepEqual(issues.map(log => log.severity), ['low', 'low', 'low', 'low']);
		assert.deepEqual(run.severityCounts, { critical: 0, high: 0, medium: 0, low: 4 });
		assert.equal(run.errors, 0);
		assert.equal(run.warnings, 0);
	});

	test('ignores zero-count summaries', () => {
		const parser = new AppLogParser();
		assert.deepEqual(parser.push('Found 0 errors.\nno warnings\n10 errors\n0 errors, 2 warnings\n'), [
			{ severity: 'high', message: '10 errors' },
			{ severity: 'medium', message: '0 errors, 2 warnings' }
		]);
	});
});
