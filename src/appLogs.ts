import { stripVTControlCharacters } from 'node:util';

export type AppLogSeverity = 'critical' | 'high' | 'medium' | 'low';

export interface AppLog {
	severity: AppLogSeverity | 'info';
	message: string;
}

export interface StoredAppLog extends AppLog {
	capturedAt: number;
	location?: { file: string; line: number };
}

export interface AppRun {
	logs: StoredAppLog[];
	errors: number;
	warnings: number;
	severityCounts: Record<AppLogSeverity, number>;
	captured: boolean;
	incomplete: boolean;
	analyzing?: boolean;
}

export class AppLogStore {
	readonly runs = new Map<string, AppRun>();

	start(name: string): AppRun {
		const run: AppRun = {
			logs: [], errors: 0, warnings: 0,
			severityCounts: { critical: 0, high: 0, medium: 0, low: 0 },
			captured: false, incomplete: false
		};
		this.runs.set(name, run);
		return run;
	}

	add(run: AppRun, entries: AppLog[]): void {
		const capturedAt = Date.now();
		for (const entry of entries) {
			if (entry.severity !== 'info') { run.severityCounts[entry.severity]++; }
			if (entry.severity === 'critical' || entry.severity === 'high') { run.errors++; }
			if (entry.severity === 'medium') { run.warnings++; }
			if (entry.severity !== 'info') {
				const match = /(?:^|[\s("'`])((?:[A-Za-z]:[\\/]|\/|\.{1,2}[\\/])?(?:[\w@.-]+[\\/])*[\w@.-]+\.[A-Za-z][\w-]*)(?::(\d+)(?::\d+)?|\((\d+)(?:,\d+)?\))(?=$|[\s),\]:])/u.exec(entry.message);
				const line = match ? Number(match[2] ?? match[3]) : 0;
				const location = match && Number.isSafeInteger(line) && line > 0 ? { file: match[1], line } : undefined;
				run.logs.push({ ...entry, capturedAt, location });
			}
		}
		if (run.logs.length > 100) { run.logs.splice(0, run.logs.length - 100); }
	}

	async analyze(name: string, progress: () => Promise<unknown>): Promise<void> {
		const run = this.runs.get(name) ?? this.start(name);
		if (run.analyzing) { return; }
		run.analyzing = true;
		try {
			await progress();
		} finally {
			run.analyzing = false;
		}
	}
}

export class AppLogParser {
	private pending = '';
	private truncated = false;

	push(chunk: string): AppLog[] {
		const logs: AppLog[] = [];
		const parts = chunk.split(/[\r\n]/);
		for (let index = 0; index < parts.length; index++) {
			const available = 8192 - this.pending.length;
			this.pending += parts[index].slice(0, available);
			this.truncated ||= parts[index].length > available;
			if (index < parts.length - 1) {
				const log = this.finishLine();
				if (log) { logs.push(log); }
			}
		}
		return logs;
	}

	finish(): AppLog[] {
		const log = this.finishLine();
		return log ? [log] : [];
	}

	private finishLine(): AppLog | undefined {
		const message = stripVTControlCharacters(this.pending).trim();
		const truncated = this.truncated;
		this.pending = '';
		this.truncated = false;
		if (!message || /^(?:found\s+)?(?:0|no) (?:errors?|warnings?)[.!]?$/i.test(message)) {
			return;
		}
		const text = message.replace(/\b(?:0|no) (?:errors?|warnings?)\b/gi, '');
		const severity: AppLog['severity'] = /\b(?:critical|fatal|panic|emergency)\b/i.test(text) ? 'critical'
			: /\b(?:errors?|exceptions?|failed|failure)\b/i.test(text) ? 'high'
			: /\bwarn(?:ing)?s?\b/i.test(text) ? 'medium'
			: /(?:^low\s*[:-]|\[low\]|\bseverity\s*[:=]\s*low\b|\blow\s+severity\b)/i.test(text) ? 'low'
			: 'info';
		return { severity, message: `${message}${truncated ? '…' : ''}` };
	}
}
