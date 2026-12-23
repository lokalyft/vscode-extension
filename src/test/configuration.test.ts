import * as assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { ensureConfiguration } from '../configuration';

suite('Shared configuration', () => {
	let temp: string;

	setup(async () => {
		temp = await mkdtemp(path.join(os.tmpdir(), 'lokalyft-config-test-'));
	});

	teardown(async () => {
		await rm(temp, { recursive: true, force: true });
	});

	test('copies the bundled default once and preserves user edits', async () => {
		const template = path.join(temp, 'default.json');
		const storage = path.join(temp, 'storage', 'lokalyft');
		await writeFile(template, '{"repositories":[]}');
		const config = await ensureConfiguration(storage, template);
		assert.equal(await readFile(config, 'utf8'), '{"repositories":[]}');
		await writeFile(config, '{"repositories":["edited"]}');
		await writeFile(template, '{"repositories":["new default"]}');
		assert.equal(await ensureConfiguration(storage, template), config);
		assert.equal(await readFile(config, 'utf8'), '{"repositories":["edited"]}');
	});

	test('reports missing bundled configuration', async () => {
		await assert.rejects(ensureConfiguration(path.join(temp, 'storage'), path.join(temp, 'missing.json')), /ENOENT/);
	});

	test('migrates the existing shared configuration to the new filename', async () => {
		const storage = path.join(temp, 'storage');
		const legacy = path.join(storage, '.lokalyft.json');
		const template = path.join(temp, 'default.json');
		await mkdir(storage);
		await writeFile(legacy, '{"repositories":["existing"]}');
		await writeFile(template, '{"repositories":["default"]}');

		const config = await ensureConfiguration(storage, template);

		assert.equal(path.basename(config), '.lokalyft.config.json');
		assert.equal(await readFile(config, 'utf8'), '{"repositories":["existing"]}');
	});
});
