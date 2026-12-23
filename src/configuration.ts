import { constants } from 'node:fs';
import { copyFile, mkdir } from 'node:fs/promises';
import * as path from 'node:path';

export async function ensureConfiguration(storageDirectory: string, defaultConfiguration: string): Promise<string> {
	await mkdir(storageDirectory, { recursive: true });
	const configuration = path.join(storageDirectory, '.lokalyft.config.json');
	const legacyConfiguration = path.join(storageDirectory, '.lokalyft.json');
	try {
		await copyFile(legacyConfiguration, configuration, constants.COPYFILE_EXCL);
	} catch (error) {
		if (error instanceof Error && 'code' in error && error.code === 'EEXIST') {
			return configuration;
		}
		if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) {
			throw error;
		}
		try {
			await copyFile(defaultConfiguration, configuration, constants.COPYFILE_EXCL);
		} catch (copyError) {
			if (!(copyError instanceof Error && 'code' in copyError && copyError.code === 'EEXIST')) {
				throw copyError;
			}
		}
	}
	return configuration;
}
