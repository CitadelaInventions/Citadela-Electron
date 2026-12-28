const { app, ipcMain, session, WebContentsView } = require('electron');
const partition = 'persist:citadela-workspace-browser';
const maximumTabs = 16;

function browserAddress(input) {
  const text = typeof input === 'string' ? input.trim() : '';
  if (!text || text.length > 4096) throw new Error('Enter a website address or search term.');
  const withScheme = /^[a-z][a-z\d+.-]*:/i.test(text) && !/^(?:localhost|[\w.-]+\.[a-z]+|(?:\d+\.){3}\d+):\d+/i.test(text);
  const candidate = withScheme ? text : /^(?:localhost|\[[a-f\d:]+\]|\S+\.\S+)(?::\d+)?(?:[/?#]\S*)?$/i.test(text) && !/\s/.test(text)
    ? 'https://' + text : 'https://www.google.com/search?q=' + encodeURIComponent(text);
  const url = new URL(candidate);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Use an HTTP or HTTPS website address.');
  }
  return url.href;
}

function permitted(url) {
  try { return ['http:', 'https:'].includes(new URL(url).protocol); }
  catch { return false; }
}

function bindWorkspaceBrowser(getWindow, trusted) {
  const tabs = new Map();
  let nextId = 0, selected, shown = false, bounds, owner, browserSession;
  const active = () => tabs.get(selected);
  function snapshot() {
    return { selected, tabs: [...tabs.values()].map(({ id, view, error }) => {
      const contents = view.webContents, url = contents.getURL();
      return { id, url: permitted(url) ? url : '', title: permitted(url) ? contents.getTitle().slice(0, 130) : 'New tab', error,
        loading: contents.isLoadingMainFrame(), back: contents.navigationHistory.canGoBack(), forward: contents.navigationHistory.canGoForward() };
    }) };
  }
  function notify() {
    if (owner && !owner.isDestroyed()) owner.webContents.send('workspace-browser:state', snapshot());
  }
  function layout() {
    const window = getWindow();
    if (!window || window.isDestroyed()) return;
    const area = window.getContentBounds();
    const x = Math.max(0, Math.min(area.width, Math.ceil(bounds?.x ?? 0)));
    const y = Math.max(0, Math.min(area.height, Math.ceil(bounds?.y ?? 0)));
    const width = Math.min(area.width - x, Math.floor(bounds?.width ?? 0));
    const height = Math.min(area.height - y, Math.floor(bounds?.height ?? 0));
    for (const { id, view } of tabs.values()) {
      const visible = shown && selected === id && width > 1 && height > 1 && permitted(view.webContents.getURL());
      view.setVisible(visible);
      if (visible) view.setBounds({ x, y, width, height });
    }
  }
  function openTab(url) {
    if (tabs.size >= maximumTabs) throw new Error('Close a browser tab before opening another.');
    const window = getWindow();
    if (!window || window.isDestroyed()) throw new Error('The Citadela window is unavailable.');
    if (owner !== window) {
      owner = window;
      window.on('resize', layout);
      window.once('closed', () => {
        for (const { view } of tabs.values()) if (!view.webContents.isDestroyed()) view.webContents.close({ waitForBeforeUnload: false });
        tabs.clear(); selected = owner = bounds = undefined; shown = false;
      });
    }
    if (!browserSession) {
      browserSession = session.fromPartition(partition);
      browserSession.setPermissionCheckHandler(() => false);
      browserSession.setPermissionRequestHandler((_contents, _permission, finish) => finish(false));
    }
    const view = new WebContentsView({ webPreferences: { session: browserSession, sandbox: true, contextIsolation: true,
      nodeIntegration: false, webviewTag: false, webSecurity: true, navigateOnDragDrop: false } });
    const contents = view.webContents;
    view.setVisible(false);
    window.contentView.addChildView(view);
    const entry = { id: ++nextId, view, error: '' };
    tabs.set(entry.id, entry); selected = entry.id;
    const update = () => { if (tabs.has(entry.id)) { layout(); notify(); } };
    contents.setWindowOpenHandler(({ url: target }) => {
      if (permitted(target)) setImmediate(() => {
        try { openTab(target); } catch (error) { entry.error = error.message; update(); }
      });
      return { action: 'deny' };
    });
    const check = (event, url) => {
      if (!permitted(event.url ?? url)) event.preventDefault();
    };
    contents.on('will-navigate', check);
    contents.on('will-redirect', check);
    contents.on('did-start-loading', () => { entry.error = ''; update(); });
    contents.on('did-fail-load', (_event, code, description, _url, isMainFrame) => {
      if (isMainFrame && code !== -3) { entry.error = description || 'This page could not be loaded.'; update(); }
    });
    for (const event of ['did-navigate', 'did-navigate-in-page', 'did-stop-loading', 'page-title-updated']) contents.on(event, update);
    contents.on('render-process-gone', () => { entry.error = 'This page stopped responding. Reload it to try again.'; update(); });
    if (url) void contents.loadURL(url).catch(() => {});
    update();
    return entry;
  }
  ipcMain.handle('workspace-browser:command', (event, name, input) => {
    if (!trusted(event)) throw new Error('Use the integrated browser from the Citadela workspace.');
    const entry = active(), contents = entry?.view.webContents;
    if (name === 'new') openTab();
    else if (name === 'select' && tabs.has(input)) selected = input;
    else if (name === 'close' && tabs.has(input)) {
      const { view } = tabs.get(input);
      getWindow()?.contentView.removeChildView(view);
      tabs.delete(input);
      view.webContents.close({ waitForBeforeUnload: false });
      if (selected === input) selected = [...tabs.keys()].at(-1);
    } else if (name === 'go') {
      const url = browserAddress(input);
      const tab = entry ?? openTab();
      void tab.view.webContents.loadURL(url).catch(() => {});
    } else if (name === 'back' && contents?.navigationHistory.canGoBack()) contents.navigationHistory.goBack();
    else if (name === 'forward' && contents?.navigationHistory.canGoForward()) contents.navigationHistory.goForward();
    else if (name === 'reload') { if (contents?.isLoadingMainFrame()) contents.stop(); else contents?.reload(); }
    else if (name === 'layout') {
      shown = input?.visible === true;
      bounds = ['x', 'y', 'width', 'height'].every((key) => Number.isFinite(input?.[key])) ? input : undefined;
      layout();
      return;
    }
    layout(); return snapshot();
  });
  app.on('will-quit', () => { void browserSession?.flushStorageData(); });
}

module.exports = { bindWorkspaceBrowser, browserAddress };
