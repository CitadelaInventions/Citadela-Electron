export function installUpdatePanel() {
  const panel = document.getElementById('workspaceUpdatesPanel');
  const api = window.appUpdates;
  const status = panel.querySelector('[data-update-status]');
  if (!api) { status.textContent = 'Available in Citadela Electron.'; return; }
  const current = panel.querySelector('[data-update-version]');
  const latest = panel.querySelector('[data-update-latest]');
  const notes = panel.querySelector('[data-update-notes]');
  const progress = panel.querySelector('progress');
  const check = panel.querySelector('[data-update-check]');
  const install = panel.querySelector('[data-update-install]');
  function paint(state) {
    current.textContent = state.version;
    latest.textContent = state.latest || '—';
    notes.textContent = state.notes || 'No release notes loaded.';
    status.textContent = state.message || 'Check GitHub for the latest stable release.';
    check.disabled = ['check', 'download', 'install'].includes(state.phase);
    install.hidden = !state.canInstall;
    install.disabled = check.disabled;
    progress.hidden = !check.disabled;
    if (Number.isFinite(state.percent)) progress.value = state.percent;
    else progress.removeAttribute('value');
  }
  const run = (action) => api.command(action).then(paint).catch((error) => { status.textContent = error.message; });
  api.onProgress(paint);
  check.addEventListener('click', () => void run('check'));
  install.addEventListener('click', () => void run('install'));
  void run('status');
}
