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
  const editorUrl = pathToFileURL(workspace).href;
  const trustedEditor = (contents, details) => contents === window.webContents && details.isMainFrame &&
    (details.requestingUrl || contents.getURL()).split(/[?#]/)[0] === editorUrl;
  window.webContents.session.setPermissionCheckHandler((contents, permission, _origin, details) =>
    permission === 'media' && ['video', 'audio', 'unknown', undefined].includes(details.mediaType) && trustedEditor(contents, details));
  window.webContents.session.setPermissionRequestHandler((contents, permission, reply, details) => {
    reply(permission === 'media' && details.mediaTypes?.length === 1 && ['video', 'audio'].includes(details.mediaTypes[0]) &&
      trustedEditor(contents, details));
  });
  startWindow(window, display, workspace, () => {
    require('./main.cjs').bindMainWindow(window, openWorkspace);
  });
  return window;
}

app.whenReady().then(() => {
  if (process.platform === 'darwin') app.dock.setIcon(path.join(assets, 'icon.png'));
  openWorkspace();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) openWorkspace();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
