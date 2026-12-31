import { execFile } from 'node:child_process';
import * as vscode from 'vscode';
import { ConfiguredRepository } from './repositories';

export const auditSeverities = ['critical', 'high', 'moderate', 'low', 'info'] as const;
export type AuditSeverity = typeof auditSeverities[number];

export interface AuditAdvisory {
	name: string;
	severity: AuditSeverity;
	title: string;
	versions: string[];
	paths: string[];
	pathKind?: 'locations';
	affectedRange?: string;
	patchedVersions?: string;
	recommendation?: string;
	cves: string[];
	references?: string[];
}

export interface AuditReport {
	app: string;
	packageManager: ConfiguredRepository['packageManager'];
	startedAt: number;
	status: 'running' | 'completed' | 'failed';
	advisories: AuditAdvisory[];
	error?: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

function cveIdentifiers(value: unknown): string[] {
	if (!isRecord(value)) { return []; }
	const fields = [value.cves, value.cve, value.cve_id, value.title, value.url, value.identifiers];
	const collect = (field: unknown): string[] => {
		if (typeof field === 'string') { return field.match(/\bCVE-\d{4}-\d{4,}\b/gi) ?? []; }
		if (Array.isArray(field)) { return field.flatMap(collect); }
		if (isRecord(field)) { return [...collect(field.type), ...collect(field.value)]; }
		return [];
	};
	return [...new Set(fields.flatMap(collect).map(cve => cve.toUpperCase()))];
}

function advisoryReferences(value: unknown): string[] {
	if (!isRecord(value)) { return []; }
	const fields = [value.ghsa_id, value.github_advisory_id, value.url];
	const identifiers = fields.flatMap(field => typeof field === 'string'
		? field.match(/\bGHSA-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}\b/gi) ?? [] : []);
	if (identifiers.length) { return [...new Set(identifiers.map(id => id.toUpperCase()))]; }
	return typeof value.url === 'string' && value.url.trim() ? [value.url.trim()] : [];
}

export function parseAuditOutput(output: string, packageManager: ConfiguredRepository['packageManager'] = 'pnpm'): AuditAdvisory[] {
	const report: unknown = JSON.parse(output);
	if (isRecord(report) && isRecord(report.error)) {
		const message = typeof report.error.message === 'string' ? report.error.message : report.error.summary;
		if (typeof message === 'string' && message) { throw new Error(message); }
	}
	if (!isRecord(report) || !isRecord(report.metadata) ||
		!isRecord(report.metadata.vulnerabilities)) {
		throw new Error(`${packageManager} returned an invalid audit report.`);
	}
	const counts = report.metadata.vulnerabilities;
	if (auditSeverities.some(severity => typeof counts[severity] !== 'number' ||
		!Number.isSafeInteger(counts[severity]) || Number(counts[severity]) < 0)) {
		throw new Error(`${packageManager} returned invalid vulnerability counts.`);
	}
	if (packageManager === 'npm') {
		if (!isRecord(report.vulnerabilities)) { throw new Error('npm returned an invalid audit report.'); }
		const vulnerabilities = report.vulnerabilities;
		const findIdentifiers = (name: string, visited: Set<string>): { cves: string[]; references: string[] } => {
			if (visited.has(name)) { return { cves: [], references: [] }; }
			visited.add(name);
			const entry = vulnerabilities[name];
			if (!isRecord(entry) || !Array.isArray(entry.via)) { throw new Error('npm returned an invalid vulnerability.'); }
			const result = { cves: [] as string[], references: [] as string[] };
			for (const item of entry.via) {
				const identifiers = typeof item === 'string' ? findIdentifiers(item, visited)
					: { cves: cveIdentifiers(item), references: advisoryReferences(item) };
				result.cves.push(...identifiers.cves);
				result.references.push(...identifiers.references);
			}
			return result;
		};
		const advisories = Object.entries(vulnerabilities).map(([name, value]): AuditAdvisory => {
			if (!isRecord(value) || typeof value.severity !== 'string' ||
				!auditSeverities.some(severity => severity === value.severity) || !Array.isArray(value.via)) {
				throw new Error('npm returned an invalid vulnerability.');
			}
			const titles = value.via.filter(isRecord).map(item => item.title)
				.filter((title): title is string => typeof title === 'string' && title.length > 0);
			const indirect = value.via.filter((item): item is string => typeof item === 'string');
			const fix = value.fixAvailable;
			const identifiers = findIdentifiers(name, new Set());
			const recommendation = isRecord(fix) && typeof fix.name === 'string' && typeof fix.version === 'string'
				? `Update ${fix.name} to ${fix.version}${fix.isSemVerMajor === true ? ' (major version change)' : ''}`
				: fix === true ? 'A fix is available; run npm audit for details.'
				: fix === false ? 'No fix available.' : undefined;
			return {
				name, severity: auditSeverities.find(severity => severity === value.severity)!,
				title: [...titles, ...indirect.map(item => `Vulnerable through ${item}`)].join('; '),
				versions: [], paths: Array.isArray(value.nodes) ? value.nodes.filter((item): item is string => typeof item === 'string') : [],
				pathKind: 'locations', affectedRange: typeof value.range === 'string' ? value.range : undefined,
				recommendation, cves: [...new Set(identifiers.cves)],
				references: [...new Set(identifiers.references)]
			};
		}).sort((a, b) => auditSeverities.indexOf(a.severity) - auditSeverities.indexOf(b.severity));
		if (auditSeverities.some(severity => Number(counts[severity]) !== advisories.filter(item => item.severity === severity).length)) {
			throw new Error('npm returned an incomplete audit report.');
		}
		return advisories;
	}
	if (!isRecord(report.advisories)) { throw new Error('pnpm returned an invalid audit report.'); }
	const advisories = Object.values(report.advisories).map((value): AuditAdvisory => {
		if (!isRecord(value) || typeof value.module_name !== 'string' || typeof value.title !== 'string' ||
			typeof value.severity !== 'string' || !auditSeverities.some(severity => severity === value.severity) ||
			!Array.isArray(value.findings)) {
			throw new Error('pnpm returned an invalid audit advisory.');
		}
		const severity = auditSeverities.find(item => item === value.severity)!;
		const versions = new Set<string>();
		const paths = new Set<string>();
		for (const finding of value.findings) {
			if (!isRecord(finding) || typeof finding.version !== 'string' || !Array.isArray(finding.paths) ||
				finding.paths.some(item => typeof item !== 'string')) {
				throw new Error('pnpm returned invalid audit findings.');
			}
			versions.add(finding.version);
			for (const item of finding.paths) { if (typeof item === 'string') { paths.add(item); } }
		}
		return {
			name: value.module_name, title: value.title, severity,
			versions: [...versions], paths: [...paths],
			patchedVersions: typeof value.patched_versions === 'string' ? value.patched_versions : undefined,
			recommendation: typeof value.recommendation === 'string' ? value.recommendation : undefined,
			cves: cveIdentifiers(value), references: advisoryReferences(value)
		};
	}).sort((a, b) => auditSeverities.indexOf(a.severity) - auditSeverities.indexOf(b.severity));
	if (auditSeverities.some(severity => Number(counts[severity]) > 0 && !advisories.some(item => item.severity === severity))) {
		throw new Error('pnpm returned an incomplete audit report.');
	}
	return advisories;
}

type AuditExecutor = (directory: string, packageManager: ConfiguredRepository['packageManager']) => Promise<{ stdout: string; stderr: string; code: number }>;

const executeAudit: AuditExecutor = (directory, packageManager) => new Promise((resolve, reject) => {
	const windows = process.platform === 'win32';
	execFile(windows ? 'cmd.exe' : packageManager, windows ? ['/d', '/s', '/c', `${packageManager}.cmd audit --json`] : ['audit', '--json'],
		{ cwd: directory, maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
			if (error && typeof error.code !== 'number') {
				reject(new Error(`${packageManager} audit could not run: ${error.message}`));
				return;
			}
			resolve({ stdout, stderr, code: typeof error?.code === 'number' ? error.code : 0 });
		});
});

export class DependencyAudit {
	report?: AuditReport;
	private running = false;

	constructor(private readonly changed: () => void, private readonly output: vscode.OutputChannel,
		private readonly execute: AuditExecutor = executeAudit) {}

	async run(app: string, directory: string, packageManager: ConfiguredRepository['packageManager']): Promise<void> {
		if (this.running) { throw new Error('A dependency audit is already running.'); }
		this.running = true;
		const report: AuditReport = { app, packageManager, startedAt: Date.now(), status: 'running', advisories: [] };
		this.report = report;
		this.changed();
		try {
			const result = await this.execute(directory, packageManager);
			if (result.stderr) { this.output.appendLine(result.stderr); }
			if (result.code !== 0 && result.code !== 1) {
				throw new Error(result.stderr.trim() || `${packageManager} audit exited with code ${result.code}.`);
			}
			report.advisories = parseAuditOutput(result.stdout, packageManager);
			if (result.code === 1 && !report.advisories.length) {
				throw new Error(`${packageManager} audit failed without returning any advisories.`);
			}
			report.status = 'completed';
		} catch (error) {
			report.status = 'failed';
			report.error = error instanceof Error ? error.message : String(error);
			this.output.appendLine(`Dependency audit failed for ${app}: ${report.error}`);
			this.output.show(true);
		} finally {
			this.running = false;
			this.changed();
		}
	}
}
