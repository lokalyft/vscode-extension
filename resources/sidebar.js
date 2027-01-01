const vscode = acquireVsCodeApi();

const state = vscode.getState() ?? {};
const collapsedRepositories = new Set(state.collapsedRepositories ?? []);
const collapsedPanels = new Set(state.collapsedPanels ?? []);
const expandedLogs = new Set(state.expandedLogs ?? []);
const expandedApps = new Set(state.expandedApps ?? []);
for (const button of document.querySelectorAll('[data-log-toggle]')) {
	const app = button.dataset.logToggle;
	const panel = [...document.querySelectorAll('[data-service-logs]')].find(item => item.dataset.serviceLogs === app);
	const show = expanded => {
		panel.hidden = !expanded;
		button.setAttribute('aria-expanded', String(expanded));
	};
	show(expandedApps.has(app));
	button.addEventListener('click', () => {
		const expanded = panel.hidden;
		if (expanded) {
			expandedApps.add(app);
		} else {
			expandedApps.delete(app);
		}
		show(expanded);
		vscode.setState({ ...vscode.getState(), expandedApps: [...expandedApps] });
	});
}
let hiddenLogSeverities = state.hiddenLogSeverities ?? [];
const groups = [...document.querySelectorAll('.service-group')];
const toggleRepositories = document.getElementById('toggle-repositories');

const views = [...document.querySelectorAll('[data-view]')];
const showView = name => {
	const active = views.some(view => view.dataset.view === name) ? name : 'home';
	for (const view of views) {
		view.hidden = view.dataset.view !== active;
	}
};
showView(state.activeView);
for (const button of document.querySelectorAll('[data-open-view]')) {
	button.addEventListener('click', () => {
		const target = button.dataset.openView;
		const previous = vscode.getState()?.activeView;
		showView(target);
		vscode.setState({ ...vscode.getState(), activeView: target });
		window.scrollTo(0, 0);
		document.querySelector(target === 'home'
			? `[data-open-view="${previous}"]`
			: `[data-view="${target}"] .back-button`)?.focus();
	});
}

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
		// Groups are expanded temporarily while searching, so keep the saved state.
		if (state.serviceSearch) {
			return;
		}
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

const serviceSearch = document.getElementById('service-search');
if (serviceSearch && typeof serviceSearch.value === 'string') {
	const empty = document.getElementById('service-search-empty');
	const applySearch = () => {
		const query = serviceSearch.value.trim().toLowerCase();
		state.serviceSearch = query;
		let matches = 0;
		for (const group of groups) {
			let groupMatches = 0;
			for (const row of group.querySelectorAll('.service-row')) {
				const name = `${group.dataset.repository}/${row.querySelector('.service-name').textContent}`;
				row.hidden = !name.toLowerCase().includes(query);
				if (!row.hidden) { groupMatches++; }
			}
			group.hidden = query !== '' && groupMatches === 0;
			group.open = query !== '' || !collapsedRepositories.has(group.dataset.repository);
			matches += groupMatches;
		}
		empty.hidden = query === '' || matches !== 0;
		toggleRepositories.disabled = query !== '' || !groups.length;
		updateToggleRepositories();
	};
	const saveSearch = focused => vscode.setState({ ...vscode.getState(), serviceSearch: serviceSearch.value, serviceSearchFocused: focused });
	serviceSearch.value = state.serviceSearch ?? '';
	applySearch();
	serviceSearch.addEventListener('input', () => {
		applySearch();
		saveSearch(true);
	});
	serviceSearch.addEventListener('focus', () => saveSearch(true));
	serviceSearch.addEventListener('blur', () => saveSearch(false));
	// Sidebar refreshes replace the page, so return the cursor to an active search.
	if (state.serviceSearchFocused) {
		serviceSearch.focus();
	}
}

for (const [appId, buttonId] of [['checks-app', 'run-checks-button'], ['checks-home-app', 'run-checks-home-button']]) {
	const app = document.getElementById(appId);
	const button = document.getElementById(buttonId);
	if (app && button && typeof app.value === 'string' && 'href' in button) {
		app.addEventListener('change', () => {
			button.href = `command:lokalyft.runChecks?${encodeURIComponent(JSON.stringify([app.value]))}`;
		});
	}
}

for (const [appId, buttonId] of [['audit-app', 'run-audit-button'], ['audit-home-app', 'run-audit-home-button']]) {
	const app = document.getElementById(appId);
	const button = document.getElementById(buttonId);
	if (app && button && typeof app.value === 'string' && 'href' in button) {
		app.addEventListener('change', () => {
			button.href = `command:lokalyft.runAudit?${encodeURIComponent(JSON.stringify([app.value]))}`;
		});
	}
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
