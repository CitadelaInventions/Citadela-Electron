const { app, BrowserWindow, screen } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { startWindow } = require('./launchWindow.cjs');

app.setName('Citadela Electron');
if (process.platform === 'win32') app.commandLine.appendSwitch('force_high_performance_gpu');

const assets = path.join(__dirname, '..', 'assets');
const workspace = path.join(__dirname, '..', 'dist', 'index.html');
let mainWindow;

function openWorkspace() {
  if (mainWindow && !mainWindow.isDestroyed()) return mainWindow;
  const window = mainWindow = new BrowserWindow({
    width: 690,
    height: 415,
    backgroundColor: '#d7e8e9',
    icon: path.join(assets, process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const lifecycle = new AbortController();
  let maintenance = null;
  const showMaintenance = (message) => {
    maintenance = message;
    if (!window.isDestroyed()) window.webContents.send('startup:maintenance', message);
  };
  window.once('closed', () => lifecycle.abort());
  window.webContents.once('did-finish-load', () => {
    if (maintenance) showMaintenance(maintenance);
  });
  const editorUrl = pathToFileURL(workspace).href;
  const trustedEditor = (contents, details) => contents === window.webContents && details.isMainFrame &&
    (details.requestingUrl || contents.getURL()).split(/[?#]/)[0] === editorUrl;
  window.webContents.session.setPermissionCheckHandler((contents, permission, _origin, details) =>
    permission === 'media' && ['video', 'audio', 'unknown', undefined].includes(details.mediaType) && trustedEditor(contents, details));
  window.webContents.session.setPermissionRequestHandler((contents, permission, reply, details) => {
    reply(permission === 'media' && details.mediaTypes?.length === 1 && ['video', 'audio'].includes(details.mediaTypes[0]) &&
      trustedEditor(contents, details));
  });
  startWindow(window, display, workspace, async (report) => {
    if (app.isPackaged && process.platform === 'win32' && process.arch === 'x64') {
      const { maintainWindows } = require('./windowsMaintenance.cjs');
      const restarting = await maintainWindows({ app, signal: lifecycle.signal, report, showMaintenance });
      if (restarting) { app.quit(); return false; }
    }
    if (window.isDestroyed()) return false;
    require('./main.cjs').bindMainWindow(window, openWorkspace);
    return true;
  });
  return window;
}

if (!app.requestSingleInstanceLock()) app.quit();
else app.whenReady().then(() => {
  if (process.platform === 'darwin') app.dock.setIcon(path.join(assets, 'icon.png'));
  openWorkspace();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) openWorkspace();
  });
});

app.on('second-instance', () => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
