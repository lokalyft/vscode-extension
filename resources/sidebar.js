const vscode = acquireVsCodeApi();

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
