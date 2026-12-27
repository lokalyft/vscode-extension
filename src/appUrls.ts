import { stripVTControlCharacters } from 'node:util';

export class AppUrlParser {
	private pending = '';

	push(chunk: string): string | undefined {
		this.pending += chunk;
		const lines = this.pending.split(/[\r\n]/);
		this.pending = lines.pop()!.slice(-8192);
		for (const line of lines) {
			const match = stripVTControlCharacters(line).match(
				/^\s*(?:[➜>~-]\s*)?local:\s*(https?:\/\/(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])(?::\d{1,5})?(?=[/?#\s<>"'`),;]|$)(?:[/?#][^\s<>"'`]*)?)/i
			);
			if (!match) {
				continue;
			}
			try {
				return new URL(match[1].replace(/[),;]+$/, '')).href;
			} catch {
				continue;
			}
		}
		return undefined;
	}
}

export function browserLaunchNames(names: string[], host: string | undefined, selectedApp: string | undefined): string[] | undefined {
	if (!host || !names.includes(host)) {
		return undefined;
	}
	if (selectedApp) {
		return selectedApp === host ? [host] : undefined;
	}
	return names;
}

export class BrowserLaunch {
	private readonly urls = new Map<string, string>();
	private active = true;
	private opening = false;

	constructor(
		private readonly names: readonly string[],
		private readonly host: string,
		private readonly open: (url: string) => Promise<boolean>,
		private readonly finished: (error?: Error) => void
	) {}

	update(name: string, url: string): void {
		if (!this.active || !this.names.includes(name) || this.urls.has(name)) {
			return;
		}
		this.urls.set(name, url);
		if (this.urls.size === this.names.length && !this.opening) {
			this.opening = true;
			void this.launch();
		}
	}

	cancel(error?: Error): void {
		if (this.active) {
			this.active = false;
			this.finished(error);
		}
	}

	private async launch(): Promise<void> {
		try {
			const hostUrl = this.urls.get(this.host);
			if (!hostUrl) {
				throw new Error(`Browser host ${this.host} is not configured.`);
			}
			if (!await this.open(hostUrl)) {
				throw new Error('Could not open the host app in the browser.');
			}
			if (this.active) {
				this.active = false;
				this.finished();
			}
		} catch (error) {
			this.cancel(error instanceof Error ? error : new Error(String(error)));
		}
	}
}
