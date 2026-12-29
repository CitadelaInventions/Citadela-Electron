const path = require('node:path');
const { clipboard, ipcMain, WebContentsView } = require('electron');
const { isWebsite } = require('./browserImages.cjs');

const destinations = {
  image: [['planning', 'Planning'], ['designer', 'CNC Designer'], ['plotter', 'Plotter'], ['project', 'Project files'],
    ['documentation', 'Documentation']],
  text: [['ide', 'Citadela IDE'], ['planning', 'Planning'], ['plotter', 'Plotter'], ['designer', 'CNC Designer'],
    ['pcb', 'PCB silkscreen'], ['project', 'Project files'], ['documentation', 'Documentation']],
};

function pageChoices(contents, params) {
  const { editFlags = {}, linkURL, isEditable } = params;
  const navigation = contents.navigationHistory;
  if (isEditable) return [['cut', 'Cut', !editFlags.canCut], ['copy-field', 'Copy', !editFlags.canCopy],
    ['paste', 'Paste', !editFlags.canPaste], ['select', 'Select all', !editFlags.canSelectAll],
    ['undo', 'Undo', !editFlags.canUndo], ['redo', 'Redo', !editFlags.canRedo], ['reload', 'Reload']];
  if (isWebsite(linkURL)) return [['open-link', 'Open in new tab'], ['copy-link', 'Copy link'],
    ['back', 'Back', !navigation.canGoBack()], ['forward', 'Forward', !navigation.canGoForward()], ['reload', 'Reload']];
  return [['back', 'Back', !navigation.canGoBack()], ['forward', 'Forward', !navigation.canGoForward()],
    ['reload', 'Reload'], ['open-page', 'Duplicate tab'], ['copy-page', 'Copy page link'], ['select', 'Select all'],
    ['paste', 'Paste', true]];
}

function createBrowserWheel(takeImage, deliver, openTab) {
  let owner, layer, ready, menu, serial = 0, canAnimate = true, hideTimer;
  function hide() {
    clearTimeout(hideTimer);
    if (layer && !layer.webContents.isDestroyed()) layer.setVisible(false);
    menu = undefined;
  }
  function contentsFor(window) {
    if (owner === window && layer && !layer.webContents.isDestroyed()) return ready;
    owner = window;
    const view = new WebContentsView({ webPreferences: { sandbox: true, contextIsolation: true,
      nodeIntegration: false, preload: path.join(__dirname, 'browserWheelPreload.cjs') } });
    layer = view;
    view.setBackgroundColor('#00000000');
    view.setVisible(false);
    const contents = view.webContents;
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-navigate', (event) => event.preventDefault());
    window.once('closed', () => {
      if (!contents.isDestroyed()) contents.close({ waitForBeforeUnload: false });
      if (layer === view) { layer = ready = owner = menu = undefined; }
    });
    ready = contents.loadFile(path.join(__dirname, 'browserWheel.html'));
    return ready;
  }
  async function show(window, bounds, contents, params, motion) {
    hide();
    const isImage = params.mediaType === 'image' && params.hasImageContents && params.srcURL;
    const kind = params.selectionText?.trim() && !isImage && !params.isEditable ? 'text' : isImage ? 'image' : 'page';
    if (bounds.width < 2 || bounds.height < 2) return;
    const token = ++serial;
    const choices = kind === 'page' ? pageChoices(contents, params) : [['copy', kind === 'image' ? 'Copy image' : 'Copy text'], ...destinations[kind]];
    const selection = kind === 'text' ? params.selectionText : '';
    canAnimate = motion;
    menu = { token, contents, params, kind, choices, selection, working: false };
    try { await contentsFor(window); }
    catch { if (menu?.token === token) hide(); return; }
    if (menu?.token !== token || window.isDestroyed() || contents.isDestroyed()) return;
    window.contentView.addChildView(layer);
    layer.setBounds(bounds);
    layer.webContents.send('browser-wheel:show', {
      token, kind, choices, x: params.x, y: params.y, motion, length: selection.length,
    });
    layer.setVisible(true);
    layer.webContents.focus();
  }
  function dismiss(current, restoreFocus) {
    if (menu !== current) return;
    menu = undefined;
    if (!layer || layer.webContents.isDestroyed()) return;
    layer.webContents.send('browser-wheel:dismiss');
    hideTimer = setTimeout(() => {
      if (menu) return;
      layer?.setVisible(false);
      if (restoreFocus && !current.contents.isDestroyed()) current.contents.focus();
    }, canAnimate ? 155 : 0);
  }
  ipcMain.handle('browser-wheel:select', async (event, token, action) => {
    const current = menu;
    if (!layer || event.sender !== layer.webContents || event.senderFrame !== layer.webContents.mainFrame ||
        !current || current.token !== token) return;
    if (action === 'cancel') { dismiss(current, true); return; }
    if (current.working || !current.choices.some(([name, , disabled]) => name === action && !disabled)) return;
    current.working = true;
    try {
      const { contents, params, kind, selection } = current;
      if (contents.isDestroyed()) throw new Error('The browser tab has closed.');
      if (kind === 'page') {
        const page = contents.getURL();
        if (action === 'open-link' || action === 'open-page') {
          const target = action === 'open-link' ? params.linkURL : page;
          if (isWebsite(target)) openTab(target);
        }
        if (action === 'copy-link' || action === 'copy-page') {
          const target = action === 'copy-link' ? params.linkURL : page;
          if (isWebsite(target)) clipboard.writeText(target);
        }
        if (action === 'back' && contents.navigationHistory.canGoBack()) contents.navigationHistory.goBack();
        if (action === 'forward' && contents.navigationHistory.canGoForward()) contents.navigationHistory.goForward();
        if (action === 'reload') contents.reload();
        const edit = { cut: 'cut', 'copy-field': 'copy', paste: 'paste', select: 'selectAll', undo: 'undo', redo: 'redo' };
        if (Object.hasOwn(edit, action)) { contents.focus(); contents[edit[action]](); }
      } else if (action === 'copy') {
        if (kind === 'image') contents.copyImageAt(params.x, params.y);
        else clipboard.writeText(selection);
      } else {
        if (selection.length > 100_000) throw new Error('Select up to 100,000 characters for this transfer.');
        const payload = kind === 'image' ? await takeImage(contents, params) : { text: selection, title: contents.getTitle().slice(0, 100) };
        if (menu !== current) return;
        deliver({ kind, destination: action, ...payload });
      }
      dismiss(current, action === 'copy' || kind === 'page' && !['open-link', 'open-page'].includes(action));
    } finally { current.working = false; }
  });
  return { show, hide };
}

module.exports = { createBrowserWheel };
