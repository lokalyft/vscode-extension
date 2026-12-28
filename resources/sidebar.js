const vscode = acquireVsCodeApi();

const state = vscode.getState() ?? {};
const collapsedRepositories = new Set(state.collapsedRepositories ?? []);
const collapsedPanels = new Set(state.collapsedPanels ?? []);
const groups = [...document.querySelectorAll('.service-group')];
const toggleRepositories = document.getElementById('toggle-repositories');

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
