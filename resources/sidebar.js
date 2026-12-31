const vscode = acquireVsCodeApi();

const state = vscode.getState() ?? {};
const collapsedRepositories = new Set(state.collapsedRepositories ?? []);
const collapsedPanels = new Set(state.collapsedPanels ?? []);
const expandedLogs = new Set(state.expandedLogs ?? []);
let hiddenLogSeverities = state.hiddenLogSeverities ?? [];
const groups = [...document.querySelectorAll('.service-group')];
const toggleRepositories = document.getElementById('toggle-repositories');

const captureTimes = document.querySelectorAll('time[data-captured-at]');
if (captureTimes.length) {
	const updateCaptureTimes = () => {
		const now = Date.now();
		for (const time of captureTimes) {
			const seconds = Math.max(0, Math.floor((now - Number(time.dataset.capturedAt)) / 1000));
			if (seconds < 60) {
				time.textContent = 'just now';
			} else {
				const [value, unit] = seconds < 3600 ? [Math.floor(seconds / 60), 'minute']
					: seconds < 86400 ? [Math.floor(seconds / 3600), 'hour']
					: [Math.floor(seconds / 86400), 'day'];
				time.textContent = `${value} ${unit}${value === 1 ? '' : 's'} ago`;
			}
		}
	};
	updateCaptureTimes();
	setInterval(updateCaptureTimes, 60000);
}

for (const logs of document.querySelectorAll('[data-log-app]')) {
	logs.open = expandedLogs.has(logs.dataset.logApp);
	logs.addEventListener('toggle', () => {
		if (logs.open) {
			expandedLogs.add(logs.dataset.logApp);
		} else {
			expandedLogs.delete(logs.dataset.logApp);
		}
		vscode.setState({ ...vscode.getState(), expandedLogs: [...expandedLogs] });
	});
}

function updateGroupButtons(report) {
	const controls = report.previousElementSibling;
	if (!controls) { return; }
	for (const button of controls.querySelectorAll('.log-pill[data-log-group]')) {
		const severities = button.dataset.logGroup === 'error' ? ['critical', 'high'] : ['medium'];
		const available = severities.filter(severity =>
			[...report.querySelectorAll('.app-log')].some(log => log.classList.contains(severity)));
		const shown = available.filter(severity =>
			!hiddenLogSeverities.some(filter => filter.app === report.dataset.logApp && filter.severity === severity)).length;
		button.setAttribute('aria-pressed', shown === 0 ? 'false' : shown === available.length ? 'true' : 'mixed');
	}
}

for (const button of document.querySelectorAll('.severity-count[data-severity]')) {
	const report = button.closest('[data-log-app]');
	const app = report.dataset.logApp;
	const severity = button.dataset.severity;
	const updateFilter = () => {
		const hidden = hiddenLogSeverities.some(filter => filter.app === app && filter.severity === severity);
		button.setAttribute('aria-pressed', String(!hidden));
		for (const log of report.querySelectorAll('.app-log')) {
			if (log.classList.contains(severity)) {
				log.hidden = hidden;
			}
		}
		updateGroupButtons(report);
	};
	updateFilter();
	button.addEventListener('click', () => {
		const hidden = hiddenLogSeverities.some(filter => filter.app === app && filter.severity === severity);
		hiddenLogSeverities = hidden
			? hiddenLogSeverities.filter(filter => filter.app !== app || filter.severity !== severity)
			: [...hiddenLogSeverities, { app, severity }];
		updateFilter();
		vscode.setState({ ...vscode.getState(), hiddenLogSeverities });
	});
}

for (const button of document.querySelectorAll('.log-pill[data-log-group]')) {
	const report = button.closest('.log-analysis').nextElementSibling;
	if (!report) { continue; }
	const app = report.dataset.logApp;
	const group = button.dataset.logGroup === 'error' ? ['critical', 'high'] : ['medium'];
	button.addEventListener('click', () => {
		const controls = [...report.querySelectorAll('.severity-count[data-severity]')]
			.filter(control => !control.disabled && group.includes(control.dataset.severity));
		const show = !report.open || controls.some(control => control.getAttribute('aria-pressed') === 'false');
		report.open = true;
		expandedLogs.add(app);
		vscode.setState({ ...vscode.getState(), expandedLogs: [...expandedLogs] });
		for (const control of controls) {
			if ((control.getAttribute('aria-pressed') === 'true') !== show) {
				control.click();
			}
		}
	});
}

for (const panel of document.querySelectorAll('[data-panel]')) {
	panel.open = !collapsedPanels.has(panel.dataset.panel);
	panel.addEventListener('toggle', () => {
		if (panel.open) {
			collapsedPanels.delete(panel.dataset.panel);
		} else {
			collapsedPanels.add(panel.dataset.panel);
		}
		vscode.setState({ ...vscode.getState(), collapsedPanels: [...collapsedPanels] });
	});
}

function updateToggleRepositories() {
	const action = groups.some(group => group.open) ? 'Collapse All' : 'Expand All';
	toggleRepositories.setAttribute('aria-label', action);
	toggleRepositories.title = action;
	toggleRepositories.dataset.action = action === 'Expand All' ? 'expand' : 'collapse';
}

function saveCollapsedRepositories() {
	vscode.setState({ ...vscode.getState(), collapsedRepositories: [...collapsedRepositories] });
}

for (const group of groups) {
	group.open = !collapsedRepositories.has(group.dataset.repository);
	group.addEventListener('toggle', () => {
		if (group.open) {
			collapsedRepositories.delete(group.dataset.repository);
		} else {
			collapsedRepositories.add(group.dataset.repository);
		}
		saveCollapsedRepositories();
		updateToggleRepositories();
	});
}
updateToggleRepositories();

toggleRepositories.addEventListener('click', () => {
	const open = !groups.some(group => group.open);
	for (const group of groups) {
		group.open = open;
		if (open) {
			collapsedRepositories.delete(group.dataset.repository);
		} else {
			collapsedRepositories.add(group.dataset.repository);
		}
	}
	saveCollapsedRepositories();
	updateToggleRepositories();
});

const checksApp = document.getElementById('checks-app');
const runChecksButton = document.getElementById('run-checks-button');
if (checksApp && runChecksButton && typeof checksApp.value === 'string') {
	checksApp.addEventListener('change', () => {
		runChecksButton.href = `command:lokalyft.runChecks?${encodeURIComponent(JSON.stringify([checksApp.value]))}`;
	});
}

const auditApp = document.getElementById('audit-app');
const runAuditButton = document.getElementById('run-audit-button');
if (auditApp && runAuditButton && typeof auditApp.value === 'string') {
	auditApp.addEventListener('change', () => {
		runAuditButton.href = `command:lokalyft.runAudit?${encodeURIComponent(JSON.stringify([auditApp.value]))}`;
	});
}

const auditFilters = [...document.querySelectorAll('[data-audit-filter]')];
if (auditFilters.length) {
	const items = [...document.querySelectorAll('[data-audit-severity]')];
	const empty = document.querySelector('.audit-filter-empty');
	const applyAuditFilter = filter => {
		for (const button of auditFilters) {
			button.setAttribute('aria-pressed', String(button.dataset.auditFilter === filter));
		}
		let visible = 0;
		for (const item of items) {
			item.hidden = filter !== 'all' && item.dataset.auditSeverity !== filter;
			if (!item.hidden) { visible++; }
		}
		if (empty) { empty.hidden = visible !== 0; }
	};
	const saved = vscode.getState()?.auditFilter;
	applyAuditFilter(auditFilters.some(button => button.dataset.auditFilter === saved) ? saved : 'all');
	for (const button of auditFilters) {
		button.addEventListener('click', () => {
			applyAuditFilter(button.dataset.auditFilter);
			vscode.setState({ ...vscode.getState(), auditFilter: button.dataset.auditFilter });
		});
	}
}

const checkFilters = [...document.querySelectorAll('[data-check-filter]')];
if (checkFilters.length) {
	const checkGroups = [...document.querySelectorAll('[data-check-group]')];
	const empty = document.querySelector('.checks-filter-empty');
	const applyCheckFilter = filter => {
		for (const button of checkFilters) {
			button.setAttribute('aria-pressed', String(button.dataset.checkFilter === filter));
		}
		let visible = 0;
		for (const group of checkGroups) {
			let groupVisible = 0;
			for (const issue of group.querySelectorAll('[data-check-severity]')) {
				issue.hidden = filter !== 'all' && issue.dataset.checkSeverity !== filter;
				if (!issue.hidden) { groupVisible++; }
			}
			group.hidden = groupVisible === 0;
			visible += groupVisible;
		}
		if (empty) { empty.hidden = visible !== 0; }
	};
	const saved = vscode.getState()?.checkFilter;
	applyCheckFilter(['all', 'error', 'warning'].includes(saved) ? saved : 'all');
	for (const button of checkFilters) {
		button.addEventListener('click', () => {
			const filter = button.dataset.checkFilter;
			applyCheckFilter(filter);
			vscode.setState({ ...vscode.getState(), checkFilter: filter });
		});
	}
}

for (const checkbox of document.querySelectorAll('.enabled-checkbox[data-indeterminate="true"]')) {
	checkbox.indeterminate = true;
}

document.addEventListener('change', event => {
	const checkbox = event.target;
	if (!(checkbox instanceof HTMLInputElement) || !checkbox.classList.contains('enabled-checkbox')) {
		return;
	}
	const enabled = checkbox.checked;
	checkbox.checked = checkbox.dataset.indeterminate === 'true' ? false : !enabled;
	checkbox.indeterminate = checkbox.dataset.indeterminate === 'true';
	checkbox.disabled = true;
	vscode.postMessage({
		type: 'setEnabled',
		repository: checkbox.dataset.repository,
		app: checkbox.dataset.app ?? null,
		enabled
	});
});
