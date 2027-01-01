import * as assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import { runInNewContext } from 'node:vm';
import * as vscode from 'vscode';
import { AuditReport, DependencyAudit, parseAuditOutput } from '../dependencyAudit';
import { parseConfig } from '../repositories';
import { sidebarHtml } from '../sidebar';

suite('Dependency audit', () => {
	const counts = { info: 0, low: 0, moderate: 0, high: 1, critical: 0 };
	const advisory = {
		module_name: 'example', title: 'Unsafe <input>', severity: 'high',
		findings: [{ version: '1.0.0', paths: ['app>example'] }],
		patched_versions: '>=1.1.0', recommendation: 'Upgrade to 1.1.0', cves: ['CVE-2024-1234']
	};
	const report = JSON.stringify({ advisories: { 1: advisory }, metadata: { vulnerabilities: counts } });
	const output = vscode.window.createOutputChannel('Lokalyft audit test');
	suiteTeardown(() => output.dispose());

	test('parses advisories and rejects incomplete or error reports', () => {
		assert.deepEqual(parseAuditOutput(report), [{
			name: 'example', title: 'Unsafe <input>', severity: 'high', versions: ['1.0.0'],
			paths: ['app>example'], patchedVersions: '>=1.1.0',
			recommendation: 'Upgrade to 1.1.0', cves: ['CVE-2024-1234'], references: []
		}]);
		assert.deepEqual(parseAuditOutput(JSON.stringify({ advisories: {}, metadata: {
			vulnerabilities: { ...counts, high: 0 }
		} })), []);
		assert.throws(() => parseAuditOutput(JSON.stringify({ advisories: {}, metadata: { vulnerabilities: counts } })), /incomplete/);
		assert.throws(() => parseAuditOutput(JSON.stringify({ error: { message: 'Registry unavailable' } })), /Registry unavailable/);
		assert.throws(() => parseAuditOutput('not JSON'));
	});

	test('preserves GHSA identifiers and advisory URLs for pnpm and npm', () => {
		const pnpm = (fields: object) => parseAuditOutput(JSON.stringify({
			advisories: { 1: { ...advisory, cves: [], ...fields } }, metadata: { vulnerabilities: counts }
		}))[0];
		assert.deepEqual(pnpm({ ghsa_id: 'GHSA-abcd-1234-efgh', url: 'https://example.test/1' }).references, ['GHSA-ABCD-1234-EFGH']);
		assert.deepEqual(pnpm({ github_advisory_id: 'GHSA-abcd-1234-efgh' }).references, ['GHSA-ABCD-1234-EFGH']);
		assert.deepEqual(pnpm({ url: 'https://github.com/advisories/GHSA-abcd-1234-efgh' }).references, ['GHSA-ABCD-1234-EFGH']);
		assert.deepEqual(pnpm({ url: 'https://example.test/advisory' }).references, ['https://example.test/advisory']);
		const npm = parseAuditOutput(JSON.stringify({
			vulnerabilities: {
				parent: { severity: 'high', via: ['child'] },
				child: { severity: 'moderate', via: [{ url: 'https://github.com/advisories/GHSA-abcd-1234-efgh' }] }
			}, metadata: { vulnerabilities: { ...counts, moderate: 1 } }
		}), 'npm');
		assert.deepEqual(npm.map(item => item.references), [['GHSA-ABCD-1234-EFGH'], ['GHSA-ABCD-1234-EFGH']]);
	});

	test('accepts vulnerability exit code and surfaces execution failures', async () => {
		let resolveRun: ((value: { stdout: string; stderr: string; code: number }) => void) | undefined;
		const audit = new DependencyAudit(() => {}, output, () => new Promise(resolve => { resolveRun = resolve; }));
		const run = audit.run('repo/web', '/app', 'pnpm');
		assert.equal(audit.report?.status, 'running');
		await assert.rejects(audit.run('repo/web', '/app', 'pnpm'), /already running/);
		assert.ok(resolveRun);
		resolveRun({ stdout: report, stderr: '', code: 1 });
		await run;
		assert.equal(audit.report?.status, 'completed');
		assert.equal(audit.report?.advisories.length, 1);
		const failed = new DependencyAudit(() => {}, output, async () => ({ stdout: '{}', stderr: 'Registry unavailable', code: 2 }));
		await failed.run('repo/web', '/app', 'pnpm');
		assert.equal(failed.report?.status, 'failed');
		assert.equal(failed.report?.error, 'Registry unavailable');
	});

	test('runs pnpm against a local registry and reads its report', async function () {
		this.timeout(30000);
		const directory = await mkdtemp(path.join(os.tmpdir(), 'lokalyft-audit-'));
		const server = http.createServer((request, response) => {
			request.resume();
			response.setHeader('content-type', 'application/json');
			response.end(JSON.stringify(request.url?.endsWith('/bulk') ? {
				example: [{ id: 123, url: 'https://example.invalid/advisory', title: 'Test advisory',
					severity: 'high', vulnerable_versions: '<1.1.0', patched_versions: '>=1.1.0' }]
			} : {}));
		});
		try {
			await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
			const address = server.address();
			if (!address || typeof address === 'string') { throw new Error('No local registry address.'); }
			await writeFile(path.join(directory, '.npmrc'), `registry=http://127.0.0.1:${address.port}/\n`);
			await writeFile(path.join(directory, 'package.json'), '{"name":"audit-test","version":"1.0.0","dependencies":{"example":"1.0.0"}}');
			await writeFile(path.join(directory, 'pnpm-lock.yaml'), "lockfileVersion: '9.0'\nimporters:\n  .:\n    dependencies:\n      example:\n        specifier: 1.0.0\n        version: 1.0.0\npackages:\n  example@1.0.0:\n    resolution: {integrity: sha512-test}\nsnapshots:\n  example@1.0.0: {}\n");
			const audit = new DependencyAudit(() => {}, output);
			await audit.run('repo/web', directory, 'pnpm');
			assert.equal(audit.report?.status, 'completed', audit.report?.error);
			assert.equal(audit.report?.advisories[0]?.name, 'example');
			assert.deepEqual(audit.report?.advisories[0]?.versions, ['1.0.0']);
			assert.equal(audit.report?.advisories[0]?.severity, 'high');
		} finally {
			await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
			await rm(directory, { recursive: true, force: true });
		}
	});

	test('parses npm direct and indirect vulnerabilities and CVE identifiers', () => {
		const npmReport = JSON.stringify({
			vulnerabilities: {
				parent: { severity: 'high', via: ['child'], nodes: ['node_modules/parent'], range: '<2.0.0', fixAvailable: { name: 'parent', version: '2.0.0', isSemVerMajor: true } },
				child: { severity: 'moderate', via: [{ title: 'CVE-2024-1234', identifiers: [{ type: 'CVE', value: 'CVE-2024-5678' }] }], fixAvailable: false }
			},
			metadata: { vulnerabilities: { info: 0, low: 0, moderate: 1, high: 1, critical: 0, total: 2 } }
		});
		const entries = parseAuditOutput(npmReport, 'npm');
		assert.deepEqual(entries.map(({ name, cves }) => ({ name, cves })), [
			{ name: 'parent', cves: ['CVE-2024-1234', 'CVE-2024-5678'] },
			{ name: 'child', cves: ['CVE-2024-1234', 'CVE-2024-5678'] }
		]);
		assert.equal(entries[0].title, 'Vulnerable through child');
		assert.deepEqual(entries[0].paths, ['node_modules/parent']);
		assert.equal(entries[0].affectedRange, '<2.0.0');
		assert.equal(entries[0].recommendation, 'Update parent to 2.0.0 (major version change)');
		assert.equal(entries[1].recommendation, 'No fix available.');
		assert.throws(() => parseAuditOutput(JSON.stringify({
			vulnerabilities: {}, metadata: { vulnerabilities: counts }
		}), 'npm'), /incomplete/);
	});

	test('runs npm against a local registry and reads its report', async function () {
		this.timeout(30000);
		const directory = await mkdtemp(path.join(os.tmpdir(), 'lokalyft-npm-audit-'));
		const server = http.createServer((request, response) => {
			request.resume();
			response.setHeader('content-type', 'application/json');
			response.end(JSON.stringify(request.url?.endsWith('/bulk') ? {
				example: [{ id: 123, url: 'https://example.invalid/advisory', title: 'Test advisory',
					severity: 'high', vulnerable_versions: '<1.1.0' }]
			} : { name: 'example', 'dist-tags': { latest: '1.1.0' },
				versions: { '1.0.0': { name: 'example', version: '1.0.0' }, '1.1.0': { name: 'example', version: '1.1.0' } } }));
		});
		try {
			await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
			const address = server.address();
			if (!address || typeof address === 'string') { throw new Error('No local registry address.'); }
			await writeFile(path.join(directory, '.npmrc'), `registry=http://127.0.0.1:${address.port}/\n`);
			await writeFile(path.join(directory, 'package.json'), '{"name":"audit-test","version":"1.0.0","dependencies":{"example":"1.0.0"}}');
			await writeFile(path.join(directory, 'package-lock.json'), JSON.stringify({
				name: 'audit-test', version: '1.0.0', lockfileVersion: 3, requires: true,
				packages: { '': { name: 'audit-test', version: '1.0.0', dependencies: { example: '1.0.0' } },
					'node_modules/example': { version: '1.0.0', resolved: 'http://127.0.0.1/example.tgz' } }
			}));
			const audit = new DependencyAudit(() => {}, output);
			await audit.run('repo/web', directory, 'npm');
			assert.equal(audit.report?.status, 'completed', audit.report?.error);
			assert.equal(audit.report?.packageManager, 'npm');
			assert.equal(audit.report?.advisories[0]?.name, 'example');
			assert.equal(audit.report?.advisories[0]?.severity, 'high');
			assert.equal(audit.report?.advisories[0]?.title, 'Test advisory');
		} finally {
			await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
			await rm(directory, { recursive: true, force: true });
		}
	});

	test('renders detailed audit cards and failure states safely', () => {
		const config = parseConfig(JSON.stringify({ repositories: [{
			name: 'repo', mainBranch: 'main', url: 'source', packageManager: 'pnpm',
			apps: [{ name: 'web', directory: '.' }, { name: 'disabled', directory: '.', enabled: false }]
		}] }));
		const audit = { app: 'repo/web', packageManager: 'pnpm' as const, startedAt: 123456789, status: 'completed' as const, advisories: parseAuditOutput(report) };
		const render = (value: AuditReport | undefined) => sidebarHtml('style', 'source', [], [], config.repositories,
			new Set(), undefined, '', new Map(), undefined, [], value);
		const html = render(audit);
		assert.match(html, /Dependency Audit/);
		assert.match(html, /command:lokalyft\.runAudit\?%5B%22repo%2Fweb%22%5D/);
		assert.match(html, /data-open-view="audit">[\s\S]*?<\/button><div class="audit-form audit-home-form">/);
		assert.match(html, /id="run-audit-home-button" href="command:lokalyft\.runAudit\?%5B%22repo%2Fweb%22%5D"/);
		assert.doesNotMatch(html, /<option value="repo\/disabled"/);
		assert.match(html, /data-audit-filter="high"/);
		assert.match(html, /<strong>example @ 1\.0\.0<\/strong>/);
		assert.match(html, /Unsafe &lt;input&gt; &mdash; CVE-2024-1234/);
		assert.match(html, /Patched: &gt;=1\.1\.0/);
		assert.match(html, /via dependency tree: app &gt; example/);
		assert.match(html, /Recommendation: Upgrade to 1\.1\.0/);
		assert.match(render({ ...audit, advisories: [{ ...audit.advisories[0], recommendation: undefined }] }),
			/Recommendation: Use a patched version \(&gt;=1\.1\.0\)/);
		const initial = render(undefined);
		assert.doesNotMatch(initial, /audit-last-run[^>]*>No audit run yet/);
		assert.match(initial, /class="checks-result-heading"><svg class="checks-empty-icon"[\s\S]*?<strong>No audit run yet\.<\/strong><p>Click Run Audit to inspect your dependencies\./);
		assert.match(initial, /id="audit-home-app" aria-label="App to audit">[\s\S]*?<option value="repo\/web" selected>web<\/option>/);
		assert.match(initial, /id="run-audit-home-button" href="command:lokalyft\.runAudit\?%5B%22repo%2Fweb%22%5D"/);
		const running = render({ ...audit, status: 'running' });
		assert.doesNotMatch(running, /id="run-audit(?:-home)?-button"/);
		assert.equal((running.match(/Running Audit\.\.\./g) ?? []).length, 2);
		const noApps = sidebarHtml('style', 'source');
		assert.match(noApps, /id="audit-home-app" disabled aria-label="App to audit"/);
		assert.doesNotMatch(noApps, /id="run-audit-home-button"/);
		const npmHtml = render({ ...audit, packageManager: 'npm',
			advisories: [{ ...audit.advisories[0], cves: [] }] });
		assert.match(npmHtml, /Last run: npm audit/);
		assert.match(npmHtml, /Advisory identifier unavailable/);
		const npmDetails = render({ ...audit, packageManager: 'npm', advisories: [{
			name: '<package>', severity: 'moderate', title: 'Vulnerable through child', versions: [], paths: ['node_modules/<package>'],
			pathKind: 'locations', affectedRange: '<2.0.0', cves: [], recommendation: 'Update <package> to 2.0.0'
		}] });
		assert.match(npmDetails, /&lt;package&gt;/);
		assert.match(npmDetails, /Affected versions: &lt;2\.0\.0/);
		assert.match(npmDetails, /Installed path: node_modules\/&lt;package&gt;/);
		assert.match(npmDetails, /Recommendation: Update &lt;package&gt; to 2\.0\.0/);
		const failed = sidebarHtml('style', 'source', [], [], config.repositories, new Set(), undefined, '', new Map(),
			undefined, [], { ...audit, status: 'failed', error: '<offline>' });
		assert.match(failed, /Audit failed: &lt;offline&gt;/);
		assert.doesNotMatch(failed, /No vulnerabilities found/);
	});

	test('shows preferred identifiers and collapses longer dependency paths', () => {
		const item = parseAuditOutput(report)[0];
		const render = (entry: typeof item) => sidebarHtml('style', 'source', [], [], [], new Set(), undefined, '',
			new Map(), undefined, [], { app: 'repo/app', packageManager: 'pnpm', startedAt: 1234, status: 'completed', advisories: [entry] });
		const html = render({ ...item, references: ['GHSA-AAAA-BBBB-CCCC'], paths: ['app>very>long>example', 'app>example', 'app>mid>example'] });
		assert.match(html, /CVE-2024-1234/);
		assert.doesNotMatch(html, /GHSA-AAAA-BBBB-CCCC/);
		assert.match(html, /via dependency tree: app &gt; example<\/p><details class="audit-more-paths"><summary>Show 2 more dependency paths<\/summary><p class="audit-path">via dependency tree: app &gt; mid &gt; example<\/p><p class="audit-path">via dependency tree: app &gt; very &gt; long &gt; example<\/p><\/details>/);
		assert.match(render({ ...item, cves: [], references: ['GHSA-AAAA-BBBB-CCCC'] }), /GHSA-AAAA-BBBB-CCCC/);
		assert.match(render({ ...item, cves: [], references: ['https:\/\/example.test\/\?a=1&b=2'] }), /https:\/\/example\.test\/\?a=1&amp;b=2/);
		assert.doesNotMatch(render(item), /audit-more-paths/);
		const locations = render({ ...item, pathKind: 'locations', paths: [
			'node_modules/parent/node_modules/example', 'node_modules/example'
		] });
		assert.match(locations, /Installed path: node_modules\/example<\/p><details class="audit-more-paths"><summary>Show 1 more installed path<\/summary>/);
	});

	test('changes the selected app and filters advisories', async () => {
		const script = await readFile(path.resolve(__dirname, '../../resources/sidebar.js'), 'utf8');
		let state: { auditFilter?: string } = { auditFilter: 'high' };
		let change = () => {};
		const select = { value: 'repo/web', addEventListener: (_: string, listener: () => void) => { change = listener; } };
		const run = { href: '' };
		let homeChange = () => {};
		const homeSelect = { value: 'repo/web', addEventListener: (_: string, listener: () => void) => { homeChange = listener; } };
		const homeRun = { href: '' };
		const button = (filter: string) => ({
			dataset: { auditFilter: filter }, pressed: '', click: () => {},
			setAttribute(_: string, value: string) { this.pressed = value; },
			addEventListener(_: string, listener: () => void) { this.click = listener; }
		});
		const all = button('all');
		const high = button('high');
		const critical = { dataset: { auditSeverity: 'critical' }, hidden: false };
		const highItem = { dataset: { auditSeverity: 'high' }, hidden: false };
		const toggle = { setAttribute: () => {}, addEventListener: () => {}, dataset: {}, title: '' };
		runInNewContext(script, {
			acquireVsCodeApi: () => ({ getState: () => state, setState: (value: typeof state) => { state = value; } }),
			document: {
				getElementById: (id: string) => id === 'audit-app' ? select : id === 'run-audit-button' ? run
					: id === 'audit-home-app' ? homeSelect : id === 'run-audit-home-button' ? homeRun : toggle,
				querySelectorAll: (selector: string) => selector === '[data-audit-filter]' ? [all, high]
					: selector === '[data-audit-severity]' ? [critical, highItem] : [],
				querySelector: () => ({ hidden: true }),
				addEventListener: () => {}
			}
		});
		assert.equal(critical.hidden, true);
		assert.equal(highItem.hidden, false);
		all.click();
		assert.equal(critical.hidden, false);
		assert.equal(state.auditFilter, 'all');
		select.value = 'repo/api';
		change();
		assert.equal(run.href, 'command:lokalyft.runAudit?%5B%22repo%2Fapi%22%5D');
		homeSelect.value = 'repo/other';
		homeChange();
		assert.equal(homeRun.href, 'command:lokalyft.runAudit?%5B%22repo%2Fother%22%5D');
	});
});
