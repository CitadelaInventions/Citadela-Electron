const fs = require('node:fs/promises');
const path = require('node:path');
const { app, dialog, ipcMain } = require('electron');
const { checkWindowsRelease, installWindowsRelease, updateTarget } = require('./windowsUpdate.cjs');

function bindUpdateOptions(getWindow) {
  const root = path.join(app.getPath('userData'), 'maintenance');
  const target = () => app.isPackaged && process.platform === 'win32' && process.arch === 'x64'
    ? updateTarget(process.execPath, process.env.PORTABLE_EXECUTABLE_FILE) : null;
  let busy = false, latest;
  let view = { version: app.getVersion(), phase: 'idle' };
  function report(window, patch) {
    view = { ...view, ...patch };
    if (!window.isDestroyed()) window.webContents.send('updates:progress', view);
  }
  ipcMain.handle('updates:command', async (event, action) => {
    const window = getWindow();
    if (!window || event.sender !== window.webContents) throw new Error('Open Options in the main window.');
    if (action === 'status') {
      if (view.phase === 'idle') {
        const previous = await fs.readFile(path.join(root, 'last-attempt.json'), 'utf8').then(JSON.parse).catch(() => null);
        if (previous?.release === app.getVersion() && previous.version !== previous.release) {
          report(window, { message: `Installed Citadela ${app.getVersion()}`, phase: 'complete' });
        }
      }
      return view;
    }
    if (busy) return view;
    busy = true;
    const abort = new AbortController();
    const cancel = () => abort.abort();
    window.once('closed', cancel);
    try {
      const currentTarget = await target();
      if (action === 'check') {
        latest = null;
        report(window, { phase: 'check', percent: null, message: 'Checking GitHub…', canInstall: false });
        latest = await checkWindowsRelease({ version: app.getVersion(), target: currentTarget, signal: abort.signal });
        report(window, { phase: 'ready', available: latest.available, latest: latest.latest, notes: latest.notes,
          canInstall: Boolean(latest.update), percent: null,
          message: latest.available ? latest.update ? 'An update is available.' : 'Download this release from GitHub.'
            : 'Citadela is up to date.' });
      } else if (action === 'install' && latest?.update && currentTarget) {
        const response = await dialog.showMessageBox(window, {
          title: 'Update Citadela Electron', message: `Download and install Citadela ${latest.latest}?`,
          detail: 'Citadela will restart after the download. Save your open circuit before updating.',
          buttons: ['Cancel', 'Download and restart'], defaultId: 0, cancelId: 0,
        });
        if (response.response === 1 && await installWindowsRelease({
          root, version: app.getVersion(), target: currentTarget, update: latest.update, signal: abort.signal,
          visual: true,
          report: (message, percent, phase) => report(window, { message, percent, phase }),
        })) app.quit();
      }
    } catch (error) { report(window, { phase: 'error', percent: null, message: error.message }); }
    finally { busy = false; window.removeListener('closed', cancel); }
    return view;
  });
}

module.exports = { bindUpdateOptions };
