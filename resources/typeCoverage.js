const path = require('node:path');

async function main() {
	const { lint } = require(process.argv[2]);
	const configs = JSON.parse(process.argv[3]);
	const files = new Map();
	for (const config of configs) {
		const result = await lint(config, { fileCounts: true, enableCache: false });
		for (const [file, counts] of result.fileCounts) {
			const key = path.resolve(file);
			if (!files.has(key)) { files.set(key, counts); }
		}
	}
	let correctCount = 0;
	let totalCount = 0;
	for (const counts of files.values()) {
		correctCount += counts.correctCount;
		totalCount += counts.totalCount;
	}
	process.stdout.write(JSON.stringify({ correctCount, totalCount }));
}

main().catch(error => {
	console.error(error);
	process.exitCode = 1;
});
