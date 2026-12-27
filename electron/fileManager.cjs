const fs = require('node:fs/promises');
const path = require('node:path');
const { app, ipcMain } = require('electron');
const { randomUUID } = require('node:crypto');

const maxBytes = 96 * 1024 ** 2;
const pending = new Map();
let owner;
let recent;
const drives = () => Promise.all(Array.from('CDEFGHIJKLMNOPQRSTUVWXYZAB', async (letter) => {
  const directory = letter + ':\\';
  return await fs.stat(directory).then(() => directory, () => null);
})).then((items) => items.filter(Boolean));
const knownFolders = () => ['home', 'desktop', 'documents', 'downloads'].map((name) => ({
  name: name[0].toUpperCase() + name.slice(1), path: app.getPath(name),
}));
const trusted = (event) => owner && event.sender === owner.webContents && event.senderFrame === owner.webContents.mainFrame;
const canceled = { canceled: true, filePaths: [] };
const isName = (name) => typeof name === 'string' && name.length > 0 && name.length <= 240 &&
  !/[<>:"/\\|?*\x00-\x1f]/.test(name) && !/[. ]$/.test(name) &&
  !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name);
const fileFilter = (options) => options.filters?.flatMap(({ extensions }) => extensions)
  .filter((extension) => typeof extension === 'string').map((extension) => extension.toLowerCase()) ?? [];
const matches = (name, filters) => !filters.length || filters.includes('*') ||
  filters.some((extension) => name.toLowerCase().endsWith('.' + extension));

function bind(window) {
  owner = window;
  const clear = () => {
    for (const [id, request] of pending) {
      if (request.window !== window) continue;
      pending.delete(id);
      request.resolve(canceled);
    }
  };
  window.once('closed', clear);
  window.webContents.on('render-process-gone', clear);
}

async function choose(window, mode, options = {}) {
  if (!window || window.isDestroyed()) return canceled;
  const defaultPath = options.defaultPath || '';
  const folder = path.isAbsolute(defaultPath) ? path.dirname(defaultPath) : recent ?? app.getPath('documents');
  const initial = await fs.stat(folder).then((stat) => stat.isDirectory() ? folder : app.getPath('home'), () => app.getPath('home'));
  if (window.isDestroyed()) return canceled;
  return new Promise((resolve) => {
    const id = randomUUID();
    const filters = fileFilter(options);
    const multiple = Boolean(options.properties?.includes('multiSelections'));
    pending.set(id, { window, resolve, filters, mode, directory: initial, multiple, sequence: 0 });
    window.webContents.send('files:picker', { id, mode, title: options.title || (mode === 'save' ? 'Save file' : 'Open file'),
      initial, filename: mode === 'save' ? path.basename(defaultPath) : '', filters, multiple, places: knownFolders() });
  });
}

function requestFor(event, id) {
  const request = pending.get(id);
  if (!trusted(event) || request?.window !== owner) throw new Error('This file picker has closed.');
  return request;
}

ipcMain.handle('files:drives', (event, id) => {
  requestFor(event, id);
  return process.platform === 'win32' ? drives() : ['/'];
});

ipcMain.handle('files:list', async (event, id, location) => {
  const request = requestFor(event, id);
  if (typeof location !== 'string' || location.length > 4096 || !path.isAbsolute(location) ||
      location.startsWith('\\\\.\\') || location.startsWith('\\\\?\\')) throw new Error('Enter an absolute folder path.');
  const directory = path.normalize(location);
  const number = ++request.sequence;
  const entries = await fs.readdir(directory, { withFileTypes: true });
  const items = await Promise.all(entries.map(async (entry) => {
    const full = path.join(directory, entry.name);
    const type = entry.isSymbolicLink() ? await fs.stat(full).catch(() => null) : entry;
    if (type?.isDirectory()) return { name: entry.name, folder: true };
    return type?.isFile() && matches(entry.name, request.filters) ? { name: entry.name, folder: false } : null;
  }));
  if (number === request.sequence) request.directory = directory;
  return { directory, parent: path.dirname(directory), items: items.filter(Boolean).sort((a, b) =>
    Number(b.folder) - Number(a.folder) || a.name.localeCompare(b.name, undefined, { numeric: true })) };
});

ipcMain.handle('files:new-folder', async (event, id, name) => {
  const request = requestFor(event, id);
  if (!isName(name)) throw new Error('Choose a valid Windows folder name.');
  const destination = path.join(request.directory, name);
  await fs.mkdir(destination);
  return destination;
});

ipcMain.handle('files:finish', async (event, id, names, overwrite) => {
  const request = requestFor(event, id);
  let result = canceled;
  if (names !== null) {
    if (!Array.isArray(names) || !names.length || names.length > (request.multiple ? 128 : 1) ||
        names.some((name) => !isName(name))) throw new Error('Choose a valid file name.');
    const paths = names.map((name) => path.join(request.directory, name));
    if (request.mode === 'open') {
      const stats = await Promise.all(paths.map((file) => fs.stat(file)));
      if (stats.some((stat) => !stat.isFile()) || names.some((name) => !matches(name, request.filters))) {
        throw new Error('Choose a supported file.');
      }
      result = { canceled: false, filePaths: paths };
    } else {
      const extension = request.filters.find((filter) => filter !== '*');
      const final = extension && !matches(names[0], request.filters) ? paths[0] + '.' + extension : paths[0];
      const stat = await fs.stat(final).catch((error) => { if (error.code !== 'ENOENT') throw error; });
      if (stat?.isDirectory()) throw new Error('A folder already uses that name.');
      if (stat && overwrite !== path.basename(final)) return { overwrite: path.basename(final) };
      result = { canceled: false, filePath: final };
    }
    recent = request.directory;
  }
  pending.delete(id);
  request.resolve(result);
  return {};
});

ipcMain.handle('files:import', async (event, title, accept, multiple) => {
  if (!trusted(event)) throw new Error('Files are available in the main window.');
  const extensions = String(accept || '').split(',').map((item) => item.trim().toLowerCase()).flatMap((item) => {
    if (/^\.[a-z0-9._+-]{1,14}$/.test(item)) return [item.slice(1)];
    if (item === 'image/*') return ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif', 'svg', 'avif', 'ico', 'jfif', 'tif', 'tiff'];
    if (item.startsWith('image/')) return item === 'image/jpeg' ? ['jpg', 'jpeg'] : [item.slice(6).replace('+xml', '')];
    if (item === 'application/json') return ['json'];
    if (item === 'text/plain') return ['txt'];
    return ['*'];
  });
  const result = await module.exports.showOpenDialog(owner, {
    title: typeof title === 'string' ? title.slice(0, 100) : 'Open file',
    filters: [{ extensions }], properties: multiple ? ['openFile', 'multiSelections'] : ['openFile'],
  });
  if (result.canceled) return [];
  let total = 0;
  const opened = [];
  for (const file of result.filePaths) {
    const handle = await fs.open(file, 'r');
    try {
      const { size, mtimeMs } = await handle.stat();
      total += size;
      if (total > maxBytes) throw new Error('Select up to 96 MB at a time.');
      const bytes = Buffer.alloc(size);
      const { bytesRead } = await handle.read(bytes, 0, size, 0);
      opened.push({ name: path.basename(file), modified: mtimeMs, bytes: bytes.subarray(0, bytesRead) });
    } finally { await handle.close(); }
  }
  return opened;
});

ipcMain.handle('files:export', async (event, name, bytes) => {
  if (!trusted(event) || !isName(name) || !ArrayBuffer.isView(bytes) || bytes.BYTES_PER_ELEMENT !== 1 || bytes.byteLength > maxBytes) {
    throw new Error('This export exceeds 96 MB or has an invalid filename.');
  }
  const extension = path.extname(name).slice(1);
  const result = await module.exports.showSaveDialog(owner, { defaultPath: name,
    title: 'Export ' + name, filters: extension ? [{ extensions: [extension] }] : [] });
  if (!result.canceled) await fs.writeFile(result.filePath, bytes);
  return result;
});

module.exports = {
  bind,
  showOpenDialog: (window, options) => choose(window, 'open', options),
  showSaveDialog: (window, options) => choose(window, 'save', options),
};
