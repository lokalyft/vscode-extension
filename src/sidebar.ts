import * as vscode from 'vscode';
import { CheckReport } from './appChecks';
import { AppRun } from './appLogs';
import { AuditReport, auditSeverities } from './dependencyAudit';
import { parseConfig, Repository } from './repositories';

export interface SidebarDiagnostic {
	file: string;
	line: number;
	message: string;
	severity: string;
	source?: string;
	fileKey?: string;
}

export function sidebarHtml(stylesheetUri: string, cspSource: string, clonedRepositories: string[] = [], pendingRepositories: string[] = [], repositories: Repository[] = [], runningApps: ReadonlySet<string> = new Set(), hostApp?: string, scriptUri = '', runs: ReadonlyMap<string, AppRun> = new Map(), checkReport?: CheckReport, diagnostics: SidebarDiagnostic[] = [], auditReport?: AuditReport): string {
	const errorIcon = '<svg class="log-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m9 9 6 6m0-6-6 6"/></svg>';
	const warningIcon = '<svg class="log-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4 2.5 20h19L12 4Zm0 6v4m0 3h.01"/></svg>';
	const refreshIcon = '<svg class="log-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 6.7M20 4v7h-7"/></svg>';
	const folderIcon = '<svg class="repository-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 19V5a2 2 0 0 1 2-2h4l2 3h8a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/></svg>';
	const cloneIcon = '<svg class="repository-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/></svg>';
	const repoIcon = '<svg class="repository-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 4a2 2 0 0 1 2-2h12v17H7a2 2 0 0 1-2-2V4Zm0 13a2 2 0 0 1 2-2h12M9 19v3l3-1.5 3 1.5v-3"/></svg>';
	const terminalIcon = '<svg class="terminal-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="m7 9 3 3-3 3m5 0h5"/></svg>';
	const runIcon = '<svg class="app-action-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4.8a1 1 0 0 1 1.5-.86l11 7.2a1 1 0 0 1 0 1.72l-11 7.2A1 1 0 0 1 7 19.2V4.8Z"/></svg>';
	const servicesIcon = '<svg class="panel-header-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="6" rx="2"/><rect x="3" y="14" width="18" height="6" rx="2"/><path d="M7 7h.01M7 17h.01M11 7h6M11 17h6"/></svg>';
	const checksIcon = '<svg class="panel-header-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 4H5a2 2 0 0 0-2 2v3m13-5h3a2 2 0 0 1 2 2v3M8 20H5a2 2 0 0 1-2-2v-3m13 5h3a2 2 0 0 0 2-2v-3M8 9l2.2 2.2L8 14m4 0h2"/><circle cx="16.5" cy="16.5" r="3.5"/><path d="m19 19 2 2"/></svg>';
	const shieldIcon = '<svg class="panel-header-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3 4 6v5c0 5 3.4 8.5 8 10 4.6-1.5 8-5 8-10V6l-8-3Z"/><path d="m9 12 2 2 4-4"/></svg>';
	const clockIcon = '<svg class="checks-empty-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';
	const fileIcon = '<svg class="checks-file-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 3h9l5 5v13H5z"/><path d="M14 3v5h5"/></svg>';
	const rerunIcon = '<svg class="app-action-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 6.7M20 4v7h-7"/></svg>';
	const stopIcon = '<svg class="app-action-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="1"/></svg>';
	const editIcon = '<svg class="app-action-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 5 4 4M4 20l4.5-1 10.2-10.2a2.1 2.1 0 0 0-3-3L5.5 16 4 20Z"/></svg>';
	const repositoryList = (label: string, names: string[], pending: boolean) => `
			<details class="repository-panel ${pending ? 'pending' : 'cloned'}" open data-panel="${pending ? 'pending' : 'cloned'}">
				<summary>
					${pending ? cloneIcon : folderIcon}
					<span class="repository-title">${label}</span>
					<span class="repository-count"><span aria-hidden="true" class="status-dot"></span>${names.length}</span>
				</summary>
				<div class="repository-panel-content">
					${names.length ? `<ul>${names.map(name => `<li>${repoIcon}<span class="repository-name">${escapeHtml(name)}</span><span class="repository-status">${pending ? 'Pending' : 'Cloned'}</span></li>`).join('')}</ul>` : '<p>No repositories</p>'}
					${pending ? `<a class="secondary-button clone-pending" href="command:lokalyft.setupRepositories">${cloneIcon}Clone Pending</a>` : ''}
				</div>
			</details>`;
	const serviceGroups = repositories.map(repository => ({
		name: repository.name,
		appCount: repository.apps.length,
		selectedAppCount: repository.enabled === false ? 0 : repository.apps.filter(app => app.enabled !== false).length,
		enabled: repository.enabled !== false && (repository.apps.length === 0 || repository.apps.every(app => app.enabled !== false)),
		partial: repository.enabled !== false && repository.apps.some(app => app.enabled !== false) && repository.apps.some(app => app.enabled === false),
		services: repository.pendingDiscovery && !repository.apps.length
			? [{ name: repository.name, repositoryName: repository.name, displayName: 'Apps awaiting discovery', pending: true, editable: false, enabled: true, repositoryEnabled: repository.enabled !== false }]
			: repository.apps.map(app => ({ name: `${repository.name}/${app.name}`, repositoryName: repository.name, displayName: app.name, pending: repository.pendingDiscovery === true, editable: true, enabled: repository.enabled !== false && app.enabled !== false, repositoryEnabled: repository.enabled !== false }))
	}));
	const services = serviceGroups.flatMap(group => group.services);
	const checkApps = repositories.filter(repository => !repository.pendingDiscovery && repository.enabled !== false)
		.flatMap(repository => repository.apps.filter(app => app.enabled !== false)
			.map(app => ({ id: `${repository.name}/${app.name}`, app: app.name, repository: repository.name })));
	const checkAppNameCounts = new Map<string, number>();
	for (const app of checkApps) {
		checkAppNameCounts.set(app.app, (checkAppNameCounts.get(app.app) ?? 0) + 1);
	}
	const selectedCheckApp = checkApps.some(app => app.id === checkReport?.app)
		? checkReport?.app : checkApps[0]?.id;
	const selectedAuditApp = checkApps.some(app => app.id === auditReport?.app) ? auditReport?.app : checkApps[0]?.id;
	const advisories = auditReport?.status === 'completed' ? auditReport.advisories : [];
	const auditCounts = new Map(auditSeverities.map(severity => [severity, advisories.filter(item => item.severity === severity).length]));
	const auditPaths = (item: typeof advisories[number]) => {
		const locations = item.pathKind === 'locations';
		const depth = (value: string) => locations ? (value.match(/(?:^|[/\\])node_modules(?=[/\\]|$)/g) ?? []).length : value.split('>').length;
		const paths = [...item.paths].sort((a, b) => depth(a) - depth(b));
		const row = (value: string) => `<p class="audit-path">${locations ? 'Installed path' : 'via dependency tree'}: ${escapeHtml(locations ? value : value.replace(/>/g, ' > '))}</p>`;
		return paths.length ? `${row(paths[0])}${paths.length > 1 ? `<details class="audit-more-paths"><summary>Show ${paths.length - 1} more ${locations ? 'installed' : 'dependency'} ${paths.length === 2 ? 'path' : 'paths'}</summary>${paths.slice(1).map(row).join('')}</details>` : ''}` : '';
	};
	const issueGroups = new Map<string, SidebarDiagnostic[]>();
	for (const diagnostic of diagnostics) {
		const key = diagnostic.fileKey ?? diagnostic.file;
		const group = issueGroups.get(key) ?? [];
		group.push(diagnostic);
		issueGroups.set(key, group);
	}
	const formattingOnly = [...issueGroups.values()].filter(group => group.length === 1 &&
		group[0].source === 'prettier' && group[0].severity === 'Warning' && group[0].line === 1 &&
		group[0].message === 'File is not formatted by Prettier.');
	const otherIssues = [...issueGroups.values()].filter(group => !formattingOnly.includes(group));
	const errors = diagnostics.filter(diagnostic => diagnostic.severity === 'Error').length;
	const warnings = diagnostics.filter(diagnostic => diagnostic.severity === 'Warning').length;
	const issueCount = (count: number, label: string) => `${count} ${label}${count === 1 ? '' : 's'}`;
	const scorePercent = (score: { earned: number; total: number }) => Math.floor(score.earned * 10000 / score.total) / 100;
	const scoreCard = (check: CheckReport['checks'][number]) => {
		const score = check.score;
		const percent = score ? scorePercent(score) : undefined;
		const previous = check.previousScore ? scorePercent(check.previousScore) : undefined;
		const difference = percent !== undefined && previous !== undefined ? Math.round((percent - previous) * 100) / 100 : undefined;
		const label = check.name === 'TypeScript' ? 'typed identifiers' : check.name === 'ESLint' ? 'clean files' : 'formatted files';
		const detail = check.name === 'Prettier'
			? check.warnings !== undefined ? issueCount(check.warnings, 'file') + ' unformatted' : check.status
			: check.errors !== undefined ? `${issueCount(check.errors, 'error')} · ${issueCount(check.warnings ?? 0, 'warning')}` : check.status;
		const type = check.name === 'TypeScript' ? 'typescript' : check.name === 'ESLint' ? 'eslint' : 'prettier';
		return `<div class="checks-score-card ${type}">
			<span class="checks-score-label"><span aria-hidden="true"></span>${escapeHtml(check.name)}</span>
			<div class="checks-score-value"><strong>${percent === undefined ? 'N/A' : `${percent}%`}</strong>${difference !== undefined && difference !== 0 ? `<span class="checks-score-change${difference < 0 ? ' negative' : ''}">${difference > 0 ? '+' : ''}${difference} pp</span>` : ''}</div>
			${percent === undefined ? '<div class="checks-score-placeholder"></div>' : `<progress max="100" value="${percent}" aria-label="${escapeHtml(check.name)} ${label}: ${percent}%"></progress>`}
			<p>${escapeHtml(score ? `${score.earned}/${score.total} ${label}` : check.scoreError ? `Score unavailable: ${check.scoreError}` : 'Score unavailable')}</p>
			<p>${escapeHtml(detail)}</p>
		</div>`;
	};
	const issueRow = (diagnostic: SidebarDiagnostic) => {
		const severity = diagnostic.severity.toLowerCase();
		const source = diagnostic.source === 'ts' ? 'TS' : diagnostic.source === 'eslint' ? 'ESLint'
			: diagnostic.source === 'prettier' ? 'Prettier' : diagnostic.source;
		return `<li class="checks-issue ${severity === 'error' ? 'error' : severity === 'warning' ? 'warning' : 'neutral'}" data-check-severity="${escapeHtml(severity)}">
			${severity === 'error' ? errorIcon : severity === 'warning' ? warningIcon : fileIcon}
			<div class="checks-issue-text"><strong>Line ${diagnostic.line}</strong><span>${escapeHtml(diagnostic.message)}</span></div>
			${source ? `<span class="checks-source${diagnostic.source === 'ts' ? ' typescript' : diagnostic.source === 'eslint' ? ' eslint' : diagnostic.source === 'prettier' ? ' prettier' : ''}">${escapeHtml(source)}</span>` : ''}
		</li>`;
	};
	const groupedIssues = otherIssues.map(group => {
		const groupErrors = group.filter(diagnostic => diagnostic.severity === 'Error').length;
		const groupWarnings = group.filter(diagnostic => diagnostic.severity === 'Warning').length;
		return `<details class="checks-file-group" data-check-group open>
			<summary class="checks-diagnostic-summary">${fileIcon}<span class="checks-file-name">${escapeHtml(group[0].file)}</span>
				<span class="checks-file-counts">${groupErrors ? `<span class="checks-count-badge error">${issueCount(groupErrors, 'error')}</span>` : ''}
				${groupWarnings ? `<span class="checks-count-badge warning">${issueCount(groupWarnings, 'warning')}</span>` : ''}</span>
			</summary><ul>${group.map(issueRow).join('')}</ul></details>`;
	}).join('');
	const formattingIssues = formattingOnly.length ? `<details class="checks-file-group checks-format-group" data-check-group open>
		<summary><span class="checks-format-dot" aria-hidden="true"></span><span class="checks-file-name">Formatting only (${formattingOnly.length} ${formattingOnly.length === 1 ? 'file' : 'files'})</span></summary>
		<ul>${formattingOnly.map(group => `<li class="checks-format-file" data-check-severity="${escapeHtml(group[0].severity.toLowerCase())}">${fileIcon}<span>${escapeHtml(group[0].file)}</span></li>`).join('')}</ul></details>` : '';
	const runningCount = services.filter(service => !service.pending && runningApps.has(service.name)).length;
	const commandLink = (command: string, name: string) => `command:${command}?${encodeURIComponent(JSON.stringify([name]))}`;
	const enabledCheckbox = (repository: string, app: string | undefined, enabled: boolean, partial = false) =>
		`<input type="checkbox" class="enabled-checkbox" data-repository="${escapeHtml(repository)}"${app === undefined ? '' : ` data-app="${escapeHtml(app)}"`}${partial ? ' data-indeterminate="true"' : ''} aria-label="Enable ${app === undefined ? `repository ${escapeHtml(repository)}` : escapeHtml(`${repository}/${app}`)}"${enabled ? ' checked' : ''}>`;
	const logAnalysis = (app: string) => {
		const run = runs.get(app);
		const analyzing = run?.analyzing || (runningApps.has(app) && run && !run.captured && !run.incomplete);
		const result = run?.captured ? run : undefined;
		const name = escapeHtml(app);
		const clean = result && !result.errors && !result.warnings;
		const severityLabels = ['critical', 'high', 'medium', 'low'] as const;
		const rank = (severity: string) => [...severityLabels, 'info'].indexOf(severity);
		const logs = analyzing ? [] : [...result?.logs ?? []].sort((a, b) => rank(a.severity) - rank(b.severity));
		const pill = (level: 'error' | 'warning', count: number | undefined) =>
			`<button type="button" class="log-pill ${clean ? 'neutral' : level}" data-log-group="${level}" aria-pressed="true" title="Toggle ${level} logs"${logs.some(log => level === 'error' ? log.severity === 'critical' || log.severity === 'high' : log.severity === 'medium') ? '' : ' disabled'}>${level === 'error' ? errorIcon : warningIcon}${count ?? '--'} ${level === 'error' ? 'Error' : 'Warning'}${count === 1 ? '' : 's'}</button>`;
		const button = `${refreshIcon}Refresh Logs`;
		const severityReport = severityLabels.map(severity =>
			`<button type="button" class="severity-count ${severity}" data-severity="${severity}" aria-pressed="true" title="Toggle ${severity} logs"${logs.some(log => log.severity === severity) ? '' : ' disabled'}><strong>${severity[0].toUpperCase()}${severity.slice(1)}</strong> ${result?.severityCounts[severity] ?? '--'}</button>`
		).join('');
		return `<div class="log-analysis">
				<span class="log-title">Log Analysis</span>
				${analyzing
				? `<span class="log-pill neutral"><span class="log-spinner" aria-hidden="true"></span>${run?.analyzing ? 'Refreshing...' : 'Analyzing...'}</span>`
				: `${pill('error', result?.errors)}${pill('warning', result?.warnings)}`}
				${analyzing || !runningApps.has(app)
				? `<span class="analyze-button disabled" aria-disabled="true">${button}</span>`
				: `<a class="analyze-button" href="${commandLink('lokalyft.analyzeLogs', app)}" aria-label="Refresh logs for ${name}">${button}</a>`}
				<span class="log-message" role="status">${analyzing
				? run?.analyzing ? 'Refreshing log report...' : 'Running log analysis on build output...'
				: result
					? analysisMessage(result)
					: !run ? 'No analysis run yet &bull; Run the app to start'
						: run.incomplete ? 'Logs could not be captured &bull; Check terminal shell integration'
							: 'No output captured &bull; Run the app to analyze its logs'}</span>
			</div>
			${logs.length ? `<details class="app-logs" data-log-app="${name}">
				<summary>View log report (${logs.length} recent ${logs.length === 1 ? 'issue' : 'issues'})</summary>
				<div class="log-severity-report" aria-label="Issues by severity">${severityReport}</div>
				<ul>${logs.map(log => `<li class="app-log ${log.severity}"><strong>${log.severity[0].toUpperCase()}${log.severity.slice(1)}</strong>${escapeHtml(log.message)}<div class="app-log-meta"><time data-captured-at="${log.capturedAt}" datetime="${new Date(log.capturedAt).toISOString()}">Calculating...</time> &bull; ${log.location ? `File: ${escapeHtml(log.location.file)}:${log.location.line}` : 'File and line unavailable'}</div></li>`).join('')}</ul>
			</details>` : ''}`;
	};
	const logToggle = (app: string) => {
		const run = runs.get(app);
		const result = run?.captured ? run : undefined;
		const count = (level: 'error' | 'warning', total: number | undefined) =>
			`<span class="log-toggle-count ${level}">${level === 'error' ? errorIcon : warningIcon}${total ?? '--'}</span>`;
		const label = `Logs for ${escapeHtml(app)}: ${result ? `${issueCount(result.errors, 'error')}, ${issueCount(result.warnings, 'warning')}` : 'no counts yet'}`;
		return `<button type="button" class="log-toggle" data-log-toggle="${escapeHtml(app)}" aria-expanded="false" aria-label="${label}" title="${label}">${count('error', result?.errors)}${count('warning', result?.warnings)}<svg class="log-toggle-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button>`;
	};
	const serviceRows = (groupServices: typeof services) => groupServices.map(service => {
		const running = !service.pending && runningApps.has(service.name);
		const isHost = hostApp === service.name;
		const name = escapeHtml(service.name);
		return `<li class="service-row${isHost ? ' host-app' : ''}">
			${service.editable ? enabledCheckbox(service.repositoryName, service.displayName, service.enabled) : ''}
			<div class="service-details">
				<span class="service-name">${escapeHtml(service.displayName)}</span>
				${isHost ? '<span class="service-host-label">Host</span>' : ''}
				<span class="service-status ${service.pending ? 'needs-cloning' : running ? 'running' : ''}">${!service.repositoryEnabled ? 'Repository disabled' : !service.enabled ? 'Disabled' : service.pending ? 'Needs cloning' : running ? 'Running' : 'Stopped'}</span>
			</div>
			<div class="service-actions">${service.pending || !service.editable ? '' : logToggle(service.name)}${service.pending
				? '<a class="service-button clone-service" href="command:lokalyft.setupRepositories">Clone to Run</a>'
				: `${!service.enabled || !service.repositoryEnabled
					? `<span class="service-button icon-action run-service disabled" aria-disabled="true" aria-label="Run ${name}" title="Run ${name}">${runIcon}</span>`
					: running
						? `<a class="service-button icon-action run-service" href="${commandLink('lokalyft.rerunApp', service.name)}" aria-label="Rerun ${name}" title="Rerun ${name}">${rerunIcon}</a>`
						: `<a class="service-button icon-action run-service" href="${commandLink('lokalyft.runApp', service.name)}" aria-label="Run ${name}" title="Run ${name}">${runIcon}</a>`}
				${running
					? `<a class="service-button icon-action stop-service" href="${commandLink('lokalyft.stopApp', service.name)}" aria-label="Stop ${name}" title="Stop ${name}">${stopIcon}</a>`
					: `<span class="service-button icon-action stop-service disabled" aria-disabled="true" aria-label="Stop ${name}" title="Stop ${name}">${stopIcon}</span>`}
				${running ? `<a class="service-button service-terminal" href="${commandLink('lokalyft.showAppTerminal', service.name)}" aria-label="Show terminal for ${name}" title="Show terminal for ${name}">${terminalIcon}</a>` : ''}`}
				${service.editable ? `<a class="service-button icon-action edit-service" href="${commandLink('lokalyft.editAppRunSettings', service.name)}" aria-label="Edit run settings for ${name}" title="Edit run settings for ${name}">${editIcon}</a>` : ''}
			</div>
			${service.pending || !service.editable ? '' : `<div class="service-logs" data-service-logs="${name}" hidden>${logAnalysis(service.name)}</div>`}
		</li>`;
	}).join('');
	type TileStat = { label: string; value: string | number; tone?: string; detail?: string; progress?: { value: number; max: number } };
	const tile = (view: string, icon: string, title: string, badge: string, stats: TileStat[], details: string[], badgeTone?: 'good' | 'warning' | 'error') => `
			<button type="button" class="view-tile ${view}-tile${badgeTone ? ` has-result ${badgeTone}` : ''}" data-open-view="${view}">
				<span class="view-tile-header">${icon}<strong>${title}</strong><span class="view-tile-badge">${badge}</span><span class="view-tile-chevron" aria-hidden="true">&#8250;</span></span>
				${stats.length ? `<span class="view-tile-stats">${stats.map(stat => `<span class="view-tile-stat${stat.tone ? ` ${stat.tone}` : ''}"><b>${stat.value}</b> <span>${stat.label}</span>${stat.progress ? `<progress max="${stat.progress.max}" value="${stat.progress.value}" aria-label="${stat.label}: ${stat.value}"></progress>` : ''}${stat.detail ? `<span class="view-tile-stat-detail">${stat.detail}</span>` : ''}</span>`).join('')}</span>` : ''}
				${details.map(detail => `<span class="view-tile-detail">${detail}</span>`).join('')}
			</button>`;
	const capturedRuns = services.flatMap(service => {
		const run = service.pending ? undefined : runs.get(service.name);
		return run?.captured ? [run] : [];
	});
	const logTotal = (level: 'errors' | 'warnings') => capturedRuns.length ? capturedRuns.reduce((total, run) => total + run[level], 0) : undefined;
	const pendingApps = services.filter(service => service.pending).length;
	const servicesTile = `<div class="view-tile-shell">${tile('services', servicesIcon, 'App Services',
		`${issueCount(services.length, 'app')} &bull; ${runningCount ? 'Active' : 'Idle'}`, [
		{ label: services.length === 1 ? 'App' : 'Apps', value: services.length, tone: 'app' },
		{ label: 'Running', value: runningCount, tone: 'running' },
		{ label: 'Log errors', value: logTotal('errors') ?? '--', tone: 'error' },
		{ label: 'Log warnings', value: logTotal('warnings') ?? '--', tone: 'warning' }
	], pendingApps ? [`${pendingApps} awaiting cloning`] : [])}
		${runningApps.size
			? `<a class="service-button icon-action stop-service tile-service-action" href="command:lokalyft.stopApps" aria-label="Stop All" title="Stop All">${stopIcon}</a>`
			: `<a class="service-button icon-action run-service tile-service-action" href="command:lokalyft.runApps" aria-label="Run All" title="Run All">${runIcon}</a>`}
		<div class="view-tile-host"><span>Host: ${hostApp ? escapeHtml(hostApp) : 'Not set'}</span><a class="secondary-button" href="command:lokalyft.setHostApp">${hostApp ? 'Change Host' : 'Configure Host'}</a></div>
	</div>`;
	const timeAgo = (startedAt: number) => `<time data-captured-at="${startedAt}" datetime="${new Date(startedAt).toISOString()}">just now</time>`;
	const checksRunning = checkReport?.checks.some(check => check.status === 'Starting' || check.status.startsWith('Running'));
	const checksFailed = checkReport?.checks.some(check => check.status.startsWith('Check failed'));
	const checksStatus = !checkReport ? 'Not run yet' : checksRunning ? 'Running checks...'
		: `${checksFailed ? 'Some checks failed &bull; ' : ''}${issueCount(errors, 'error')} &bull; ${issueCount(warnings, 'warning')}`;
	const checksBadgeTone = checkReport && !checksRunning
		? checksFailed || errors > 0 ? 'error' : warnings > 0 ? 'warning' : 'good'
		: undefined;
	const checksTileSummary = tile('checks', checksIcon, 'Code Checks', checksStatus, checkReport ? checkReport.checks.map(check => ({
		label: escapeHtml(check.name),
		tone: check.name === 'TypeScript' ? 'tool typescript' : check.name === 'ESLint' ? 'tool eslint' : check.name === 'Prettier' ? 'tool prettier' : undefined,
		value: check.score ? `${scorePercent(check.score)}%` : 'N/A',
		...(check.score ? { progress: { value: check.score.earned, max: check.score.total } } : {}),
		...(check.name === 'Prettier' && check.warnings !== undefined ? { detail: `${issueCount(check.warnings, 'file')} unformatted` } : {})
	})) : [], checkReport ? [
		checksStatus,
		`${escapeHtml(checkReport.app)}${checkReport.startedAt !== undefined ? ` &bull; ${timeAgo(checkReport.startedAt)}` : ''}`
	] : [], checksBadgeTone);
	const checksForm = (home = false) => `<div class="checks-form${home ? ' checks-home-form' : ''}">
		<div class="checks-app-row">
			<label class="checks-app-label" for="${home ? 'checks-home-app' : 'checks-app'}">App</label>
			<div class="checks-select-wrap">
				${folderIcon}
				<select id="${home ? 'checks-home-app' : 'checks-app'}"${checkApps.length ? '' : ' disabled'} aria-label="App to check">
					${checkApps.length ? checkApps.map(app => `<option value="${escapeHtml(app.id)}"${app.id === selectedCheckApp ? ' selected' : ''}>${escapeHtml((checkAppNameCounts.get(app.app) ?? 0) > 1 ? app.id : app.app)}</option>`).join('')
			: '<option value="">No enabled apps</option>'}
				</select>
				<span class="checks-select-chevron" aria-hidden="true">&#9662;</span>
			</div>
		</div>
		${home && checkReport ? '' : `<div class="checks-tools" aria-label="Checks that may run">
			<span class="checks-tool typescript"><span></span>TypeScript</span>
			<span class="checks-tool eslint"><span></span>ESLint</span>
			<span class="checks-tool prettier"><span></span>Prettier</span>
		</div>
		<p>Run TypeScript, ESLint, and Prettier checks using local tools when available, or bundled tools otherwise. TypeScript requires a configuration. Issues will appear below.</p>`}
		${selectedCheckApp
			? `<a class="service-button run-service checks-run-button" id="${home ? 'run-checks-home-button' : 'run-checks-button'}" href="${commandLink('lokalyft.runChecks', selectedCheckApp)}">${runIcon}Run Checks</a>`
			: `<span class="service-button run-service checks-run-button disabled" aria-disabled="true">${runIcon}Run Checks</span>`}
	</div>`;
	const checksTile = `<div class="view-tile-shell checks-tile-shell">${checksTileSummary}${checksForm(true)}</div>`;
	const auditStatus = !auditReport ? 'Not run yet' : auditReport.status === 'running' ? 'Running audit...'
		: auditReport.status === 'failed' ? 'Last audit failed'
			: advisories.length === 1 ? '1 vulnerability' : `${advisories.length} vulnerabilities`;
	const auditBadgeTone = auditReport?.status === 'failed' ? 'error'
		: auditReport?.status === 'completed'
			? advisories.some(item => item.severity === 'critical' || item.severity === 'high') ? 'error'
				: advisories.length ? 'warning' : 'good'
			: undefined;
	const auditForm = (home = false) => `<div class="audit-form${home ? ' audit-home-form' : ''}">
		<div class="checks-app-row">
			<label class="checks-app-label" for="${home ? 'audit-home-app' : 'audit-app'}">App</label>
			<div class="checks-select-wrap">${folderIcon}
				<select id="${home ? 'audit-home-app' : 'audit-app'}"${checkApps.length ? '' : ' disabled'} aria-label="App to audit">
					${checkApps.length ? checkApps.map(app => `<option value="${escapeHtml(app.id)}"${app.id === selectedAuditApp ? ' selected' : ''}>${escapeHtml((checkAppNameCounts.get(app.app) ?? 0) > 1 ? app.id : app.app)}</option>`).join('') : '<option value="">No enabled apps</option>'}
				</select><span class="checks-select-chevron" aria-hidden="true">&#9662;</span>
			</div>
		</div>
		${selectedAuditApp && auditReport?.status !== 'running'
			? `<a class="service-button run-service checks-run-button" id="${home ? 'run-audit-home-button' : 'run-audit-button'}" href="${commandLink('lokalyft.runAudit', selectedAuditApp)}">${runIcon}Run Audit</a>`
			: `<span class="service-button run-service checks-run-button disabled" aria-disabled="true">${runIcon}${auditReport?.status === 'running' ? 'Running Audit...' : 'Run Audit'}</span>`}
	</div>`;
	const auditTileSummary = tile('audit', shieldIcon, 'Dependency Audit', auditStatus, auditReport?.status === 'completed'
		? auditSeverities.filter(severity => severity !== 'info' || auditCounts.get(severity)).map(severity => ({
			label: severity[0].toUpperCase() + severity.slice(1),
			value: auditCounts.get(severity) ?? 0,
			tone: auditCounts.get(severity) ? severity === 'critical' || severity === 'high' ? 'error' : 'warning' : undefined,
			...(auditCounts.get(severity) ? { progress: { value: auditCounts.get(severity)!, max: advisories.length } } : {})
		})) : [], auditReport ? [
			auditStatus,
			`${escapeHtml(auditReport.app)} &bull; ${auditReport.packageManager} &bull; ${timeAgo(auditReport.startedAt)}`
		] : [], auditBadgeTone);
	const auditTile = `<div class="view-tile-shell audit-tile-shell">${auditTileSummary}${auditForm(true)}</div>`;
	const repositoriesTile = tile('repositories', folderIcon.replace('repository-icon', 'panel-header-icon'), 'Repositories',
		`${clonedRepositories.length} cloned${pendingRepositories.length ? ` &bull; ${pendingRepositories.length} pending` : ''}`, [],
		[`${pendingRepositories.length ? `${pendingRepositories.length} awaiting cloning &bull; ` : ''}${clonedRepositories.length} ${clonedRepositories.length === 1 ? 'repository' : 'repositories'} ready to use`]);
	const backButton = '<button type="button" class="back-button" data-open-view="home"><span aria-hidden="true">&#8592;</span> Back to dashboard</button>';
	return `<!DOCTYPE html>
<html lang="en">
<head>
	<meta charset="UTF-8">
	<meta name="viewport" content="width=device-width, initial-scale=1.0">
	<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${cspSource}; script-src ${cspSource};">
	<link rel="stylesheet" href="${stylesheetUri}">
	${scriptUri ? `<script src="${scriptUri}" defer></script>` : ''}
	<title>Lokalyft Actions</title>
</head>
<body>
	<main aria-label="Lokalyft actions">
		<div class="view" data-view="home">
		<nav class="view-tiles" aria-label="Tools">
			${repositoriesTile}
			${servicesTile}
			${checksTile}
			${auditTile}
		</nav>
		</div>
		<section class="view" data-view="repositories" aria-label="Repositories" hidden>
		${backButton}
		<div class="repository-counts">
			${repositoryList('Cloned Repositories', clonedRepositories, false)}
			${pendingRepositories.length ? repositoryList('Pending cloning', pendingRepositories, true) : ''}
		</div>
		</section>
		<section class="view" data-view="services" aria-label="App Services" hidden>
		${backButton}
		<div class="services-panel">
			<div class="services-header">
				<div class="services-header-content">
					${servicesIcon}<h2>App Services <span>(${services.length})</span></h2>
					<span class="service-status">${runningCount ? 'Active' : 'Idle'} &middot; ${runningCount}/${services.length} Running</span>
				</div>
			</div>
			<div class="service-content">
				${services.length ? '<div class="service-search"><input type="search" id="service-search" placeholder="Search apps" aria-label="Search apps by app or repository name"></div>' : ''}
				<div class="service-actions all-actions">
					<a class="service-button run-service" href="command:lokalyft.runApps">&#9654; Run All</a>
					${runningApps.size
			? '<a class="service-button stop-service" href="command:lokalyft.stopApps">&#9632; Stop All</a>'
			: '<span class="service-button disabled" aria-disabled="true">&#9632; Stop All</span>'}
					<span class="host-controls">
						<a class="service-button secondary-button host-service" href="command:lokalyft.setHostApp">${hostApp ? 'Change Host' : 'Set Host'}</a>
						<button class="host-help" type="button" aria-label="About the host app" aria-describedby="host-hint">?</button>
						<span class="host-hint" id="host-hint" role="tooltip">Optional: Choose a host app to open its URL in your browser when running apps.</span>
					</span>
					<button class="service-button icon-action expand-all-service" id="toggle-repositories" type="button" aria-label="Collapse All" title="Collapse All"${serviceGroups.length ? '' : ' disabled'}><svg class="app-action-icon collapse-all-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 16V4h12M8 8h12v12H8zM11 14h6"/></svg><svg class="app-action-icon expand-all-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 16V4h12M8 8h12v12H8zM11 14h6m-3-3v6"/></svg></button>
				</div>
				${serviceGroups.length ? serviceGroups.map(group => `<details class="service-group" data-repository="${escapeHtml(group.name)}" open>
					<summary class="service-group-title">${enabledCheckbox(group.name, undefined, group.enabled, group.partial)}${repoIcon}<span class="service-group-label"><span>${escapeHtml(group.name)}</span><span class="service-group-count">${group.selectedAppCount} / ${group.appCount} ${group.appCount === 1 ? 'app' : 'apps'} selected</span></span>
					</summary>
					<ul class="service-list">${serviceRows(group.services)}</ul>
				</details>`).join('') : '<p class="services-empty">No app services configured.</p>'}
				<p class="services-empty" id="service-search-empty" role="status" hidden>No apps match your search.</p>
			</div>
		</div>
		</section>
		<section class="view" data-view="checks" aria-label="Code Checks" hidden>
		${backButton}
		<div class="services-panel checks-panel">
			<div class="services-header checks-header"><div class="services-header-content">${checksIcon}<h2>Code Checks</h2><span class="checks-local-badge">Local</span></div></div>
			<div class="checks-content">
				${checksForm()}
				<div class="checks-results">
					${checkReport
			? `<div class="checks-result-heading checks-run-summary">${clockIcon}<div><div class="checks-run-title"><strong>Last run: ${escapeHtml(checkReport.app)}</strong>${checkReport.startedAt !== undefined ? `<time data-captured-at="${checkReport.startedAt}" datetime="${new Date(checkReport.startedAt).toISOString()}" aria-label="Run started">just now</time>` : ''}</div></div></div>
							<div class="checks-scores" aria-label="Code check scores">${checkReport.checks.map(scoreCard).join('')}</div>
							<div class="checks-issue-toolbar"><p class="checks-issue-count">Issues found (${diagnostics.length})</p>
							${diagnostics.length ? `<div class="checks-filters" role="group" aria-label="Filter code check issues">
								<button type="button" data-check-filter="all" aria-pressed="true">All (${diagnostics.length})</button>
								<button type="button" data-check-filter="error" aria-pressed="false">Errors (${errors})</button>
								<button type="button" data-check-filter="warning" aria-pressed="false">Warnings (${warnings})</button>
							</div>` : ''}</div>
							${diagnostics.length ? `<div class="checks-groups">${groupedIssues}${formattingIssues}</div><p class="checks-filter-empty" hidden>No issues match this filter.</p>` : '<p>No issues found.</p>'}`
			: `<div class="checks-result-heading">${clockIcon}<div><strong>No checks run yet.</strong><p>Click Run Checks to inspect your project.</p></div></div>`}
				</div>
			</div>
		</div>
		</section>
		<section class="view" data-view="audit" aria-label="Dependency Audit" hidden>
		${backButton}
		<div class="services-panel audit-panel">
			<div class="services-header"><div class="services-header-content">${shieldIcon}<h2>Dependency Audit</h2>
				${auditReport?.status === 'completed' ? `<span class="audit-badge${advisories.length ? ' has-issues' : ''}"><span class="status-dot"></span>${issueCount(advisories.length, 'vulnerability')}</span>` : ''}</div></div>
			<div class="audit-content">
				${auditReport ? `<p class="audit-last-run">Last run: ${auditReport.packageManager} audit &bull; ${escapeHtml(auditReport.app)} &bull; <time data-captured-at="${auditReport.startedAt}" datetime="${new Date(auditReport.startedAt).toISOString()}">just now</time></p>` : ''}
				${auditForm()}
				${!auditReport ? `<div class="checks-results"><div class="checks-result-heading">${clockIcon}<div><strong>No audit run yet.</strong><p>Click Run Audit to inspect your dependencies.</p></div></div></div>` : ''}
				${auditReport?.status === 'running' ? `<p role="status">Running ${auditReport.packageManager} audit...</p>`
			: auditReport?.status === 'failed' ? `<p class="audit-error" role="alert">Audit failed: ${escapeHtml(auditReport.error ?? 'Unknown error')}</p>`
				: auditReport?.status === 'completed' ? `
					<div class="audit-scores" aria-label="Vulnerabilities by severity">${auditSeverities.filter(severity => severity !== 'info' || auditCounts.get(severity)).map(severity => {
					const count = auditCounts.get(severity) ?? 0;
					return `<div class="audit-score ${severity}"><strong>${severity}</strong><b>${count}</b><span>Vulnerabilities</span><progress max="${Math.max(advisories.length, 1)}" value="${count}" aria-label="${severity}: ${count}"></progress></div>`;
				}).join('')}</div>
					<div class="checks-issue-toolbar"><p class="checks-issue-count">Vulnerabilities (${advisories.length})</p>
						${advisories.length ? `<div class="checks-filters audit-filters" role="group" aria-label="Filter vulnerabilities"><button type="button" data-audit-filter="all" aria-pressed="true">All (${advisories.length})</button>${auditSeverities.filter(severity => auditCounts.get(severity)).map(severity => `<button type="button" class="${severity}" data-audit-filter="${severity}" aria-pressed="false">${severity[0].toUpperCase() + severity.slice(1)} (${auditCounts.get(severity)})</button>`).join('')}</div>` : ''}</div>
					${advisories.length ? `<div class="audit-list">${advisories.map(item => `<article class="audit-advisory" data-audit-severity="${item.severity}">
						<div class="audit-advisory-heading"><span class="audit-severity ${item.severity}">${item.severity}</span><strong>${escapeHtml(item.name)}${item.versions.length ? ` @ ${escapeHtml(item.versions.join(', '))}` : ''}</strong>${item.patchedVersions && item.patchedVersions !== '<0.0.0' ? `<span class="audit-patched">Patched: ${escapeHtml(item.patchedVersions)}</span>` : ''}</div>
						<p>${escapeHtml(item.title || 'Vulnerability details unavailable')} &mdash; ${escapeHtml(item.cves.length ? item.cves.join(', ') : item.references?.length ? item.references.join(', ') : 'Advisory identifier unavailable')}</p>
						${item.affectedRange ? `<p class="audit-path">Affected versions: ${escapeHtml(item.affectedRange)}</p>` : ''}
						${auditPaths(item)}
						${item.recommendation ? `<p class="audit-recommendation">Recommendation: ${escapeHtml(item.recommendation)}</p>` : item.patchedVersions && item.patchedVersions !== '<0.0.0' ? `<p class="audit-recommendation">Recommendation: Use a patched version (${escapeHtml(item.patchedVersions)}).</p>` : ''}
					</article>`).join('')}</div><p class="audit-filter-empty" hidden>No vulnerabilities match this filter.</p>` : '<p>No vulnerabilities found.</p>'}`
					: ''}
			</div>
		</div>
		</section>
	</main>
</body>
</html>`;
}

export type ConfigurationState =
	| { kind: 'empty' }
	| { kind: 'configured'; clonedRepositories: string[]; pendingRepositories: string[]; repositories: Repository[]; hostApp?: string }
	| { kind: 'invalid'; message: string };

export function configurationState(contents: string): ConfigurationState {
	if (!contents.trim()) {
		return { kind: 'empty' };
	}
	try {
		const config: unknown = JSON.parse(contents);
		if (typeof config === 'object' && config !== null && !Array.isArray(config) &&
			(Object.keys(config).length === 0 ||
				('repositories' in config && Array.isArray(config.repositories) && config.repositories.length === 0))) {
			return { kind: 'empty' };
		}
		const { repositories, hostApp } = parseConfig(contents);
		return {
			kind: 'configured',
			clonedRepositories: repositories.filter(repository => repository.pendingDiscovery !== true).map(repository => repository.name),
			pendingRepositories: repositories.filter(repository => repository.pendingDiscovery === true).map(repository => repository.name),
			repositories,
			...(hostApp ? { hostApp } : {})
		};
	} catch (error) {
		return { kind: 'invalid', message: error instanceof Error ? error.message : String(error) };
	}
}

function analysisMessage({ errors, warnings, incomplete }: AppRun): string {
	const count = (total: number, noun: string) => `${total} ${noun}${total === 1 ? '' : 's'}`;
	const partial = incomplete ? ' (some output was not captured)' : '';
	if (!errors && !warnings) {
		return `${incomplete ? 'No issues in captured output' : 'Clean run, no errors or warnings'}${partial}`;
	}
	const message = !warnings ? `${count(errors, 'build error')} detected; no warnings`
		: !errors ? `No errors detected; ${count(warnings, 'warning')} found`
			: errors === 1 ? `1 build error, ${count(warnings, 'warning')} detected`
				: `Last analysis: ${errors + warnings} issues identified in build output`;
	return `${message}${partial}`;
}

function escapeHtml(text: string): string {
	return text.replace(/[&<>"']/g, character => ({
		'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
	})[character]!);
}

export function setupHtml(stylesheetUri: string, cspSource: string, logoUri: string, state: ConfigurationState): string {
	const importAction = `<div class="import-action">
		<a class="secondary-button" href="command:lokalyft.importConfiguration"><svg class="action-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7"/><path d="M13 3v6h6M12 12v7m-3-3 3 3 3-3M15 4l5 5"/></svg><span>Import configuration</span></a>
		<button class="import-help" type="button" aria-label="About importing configuration" aria-describedby="import-hint">?</button>
		<p id="import-hint" role="tooltip">Use a configuration shared by a teammate to get their list of repositories and apps, or restore your own backup.</p>
	</div>`;
	const content = state.kind === 'invalid' ? `
		<section class="welcome" aria-labelledby="setup-title">
			<h1 id="setup-title">Configuration needs attention</h1>
			<p>${escapeHtml(state.message)}</p>
			<a class="primary-button" href="command:lokalyft.openConfiguration">Open configuration</a>
			${importAction}
			<a class="secondary-link" href="command:lokalyft.showActions">Open Actions panel</a>
		</section>` : `
		<section class="welcome" aria-labelledby="setup-title">
			<div class="welcome-header">
				<div class="brand-mark"><img src="${logoUri}" alt=""></div>
				<h1 id="setup-title">Welcome to Lokalyft!</h1>
				<p>Let&#39;s get your development workspace set up.</p>
			</div>
			<ol class="setup-steps">
				<li class="setup-step current">
					<span class="step-number">1</span>
					<div><strong>Add a repository</strong><p>Configure a repository to get started.</p></div>
				</li>
				<li class="setup-step">
					<span class="step-number">2</span>
					<div><strong>Clone Repositories</strong><p>Clone repositories to a local folder.</p></div>
				</li>
				<li class="setup-step">
					<span class="step-number">3</span>
					<div><strong>Run your apps</strong><p>Configure app scripts and start your apps.</p></div>
				</li>
			</ol>
			<div class="setup-actions">
				<a class="primary-button" href="command:lokalyft.addRepository"><svg class="action-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg><span>Add Repository</span><span class="action-trailing" aria-hidden="true">&#8594;</span></a>
				<a class="secondary-button" href="command:lokalyft.findRepositories"><svg class="action-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 20V5a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v3"/><circle cx="16" cy="16" r="4"/><path d="m19 19 2 2"/></svg><span>Find Local Repositories</span></a>
				${importAction}
				<a class="secondary-link" href="command:lokalyft.openConfiguration"><svg class="action-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h7"/><path d="M13 3v6h6M13 3l6 6"/><circle cx="17" cy="17" r="3"/><path d="m19.2 19.2 1.8 1.8"/></svg><span>Open configuration</span></a>
			</div>
			<p class="setup-footer">You can update your configuration anytime from the Config menu.</p>
		</section>`;
	return `<!DOCTYPE html>
<html lang="en">
<head>
	<meta charset="UTF-8">
	<meta name="viewport" content="width=device-width, initial-scale=1.0">
	<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${cspSource}; img-src ${cspSource};">
	<link rel="stylesheet" href="${stylesheetUri}">
	<title>Lokalyft Setup</title>
</head>
<body><main>${content}</main></body>
</html>`;
}

export class LokalyftSidebarProvider implements vscode.WebviewViewProvider {
	private view?: vscode.WebviewView;
	private showingActions = false;
	private refreshVersion = 0;

	constructor(
		private readonly extensionUri: vscode.Uri,
		private readonly configurationUri: () => Promise<vscode.Uri>,
		private readonly runningApps: () => ReadonlySet<string>,
		private readonly runs: () => ReadonlyMap<string, AppRun> = () => new Map(),
		private readonly checks: () => CheckReport | undefined = () => undefined,
		private readonly checkResults: () => { uri: vscode.Uri; diagnostic: vscode.Diagnostic }[] = () => [],
		private readonly audit: () => AuditReport | undefined = () => undefined
	) { }

	async resolveWebviewView(view: vscode.WebviewView): Promise<void> {
		this.view = view;
		const resources = vscode.Uri.joinPath(this.extensionUri, 'resources');
		view.webview.options = {
			localResourceRoots: [resources],
			enableScripts: true,
			enableCommandUris: [
				'lokalyft.addRepository', 'lokalyft.findRepositories', 'lokalyft.setupRepositories',
				'lokalyft.openConfiguration', 'lokalyft.importConfiguration', 'lokalyft.runApps', 'lokalyft.stopApps', 'lokalyft.showActions',
				'lokalyft.runApp', 'lokalyft.rerunApp', 'lokalyft.stopApp', 'lokalyft.showAppTerminal', 'lokalyft.setHostApp', 'lokalyft.clearHostApp',
				'lokalyft.editAppRunSettings', 'lokalyft.analyzeLogs', 'lokalyft.runChecks', 'lokalyft.runAudit'
			]
		};
		view.webview.onDidReceiveMessage(async (message: unknown) => {
			if (typeof message !== 'object' || message === null || !('type' in message) || message.type !== 'setEnabled' ||
				!('repository' in message) || typeof message.repository !== 'string' ||
				!('app' in message) || (message.app !== null && typeof message.app !== 'string') ||
				!('enabled' in message) || typeof message.enabled !== 'boolean') {
				void vscode.window.showErrorMessage('Lokalyft: Invalid enabled setting.');
				await this.refresh();
				return;
			}
			try {
				await vscode.commands.executeCommand('lokalyft.setEnabled', message.repository, message.app, message.enabled);
			} catch (error) {
				void vscode.window.showErrorMessage(`Lokalyft: Could not change enabled setting: ${error instanceof Error ? error.message : String(error)}`);
			} finally {
				await this.refresh();
			}
		});
		view.onDidDispose(() => {
			this.view = undefined;
			this.refreshVersion++;
		});
		await this.refresh();
		view.onDidChangeVisibility(() => {
			if (view.visible) {
				void this.refresh();
			}
		});
	}

	showActions(): void {
		this.showingActions = true;
		void this.refresh();
	}

	async refresh(resetActions = false): Promise<void> {
		if (resetActions) {
			this.showingActions = false;
		}
		const view = this.view;
		if (!view) {
			return;
		}
		const version = ++this.refreshVersion;
		const resources = vscode.Uri.joinPath(this.extensionUri, 'resources');
		const stylesheet = view.webview.asWebviewUri(vscode.Uri.joinPath(resources, 'sidebar.css')).toString();
		const script = view.webview.asWebviewUri(vscode.Uri.joinPath(resources, 'sidebar.js')).toString();
		const logo = view.webview.asWebviewUri(vscode.Uri.joinPath(resources, 'lokalyft-logo.jpg')).toString();
		let state: ConfigurationState;
		try {
			const contents = await vscode.workspace.fs.readFile(await this.configurationUri());
			state = configurationState(Buffer.from(contents).toString('utf8'));
		} catch (error) {
			state = { kind: 'invalid', message: error instanceof Error ? error.message : String(error) };
		}
		if (version !== this.refreshVersion || this.view !== view) {
			return;
		}
		const issues = this.checkResults().map(({ uri, diagnostic }) => ({
			file: vscode.workspace.asRelativePath(uri),
			line: diagnostic.range.start.line + 1,
			message: diagnostic.message,
			source: diagnostic.source,
			fileKey: uri.toString(),
			severity: diagnostic.severity === vscode.DiagnosticSeverity.Error ? 'Error'
				: diagnostic.severity === vscode.DiagnosticSeverity.Warning ? 'Warning'
					: diagnostic.severity === vscode.DiagnosticSeverity.Information ? 'Info' : 'Hint',
			rank: diagnostic.severity
		})).sort((a, b) => a.rank - b.rank);
		view.webview.html = state.kind === 'configured' || this.showingActions
			? sidebarHtml(
				stylesheet,
				view.webview.cspSource,
				state.kind === 'configured' ? state.clonedRepositories : [],
				state.kind === 'configured' ? state.pendingRepositories : [],
				state.kind === 'configured' ? state.repositories : [],
				this.runningApps(),
				state.kind === 'configured' ? state.hostApp : undefined,
				script,
				this.runs(),
				this.checks(),
				issues,
				this.audit()
			)
			: setupHtml(stylesheet, view.webview.cspSource, logo, state);
	}
}
