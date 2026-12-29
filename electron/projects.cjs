const fileManager = require('./fileManager.cjs');
const fs = require('node:fs/promises');
const path = require('node:path');
const { app, ipcMain } = require('electron');

const limit = 64 * 1024 ** 2;
const headers = { 'content-type': 'application/json' };
const codePattern = /^[A-Za-z0-9_-]{12,24}$/;
const { randomUUID } = require('node:crypto');
const drafts = require('./projectDrafts.cjs');
let recentTask = Promise.resolve();

function recentPath() { return path.join(app.getPath('userData'), 'recent-projects.json'); }
async function readRecent() {
  try {
    const file = recentPath();
    if ((await fs.stat(file)).size > 48_000) return [];
    const entries = JSON.parse(await fs.readFile(file, 'utf8'));
    return Array.isArray(entries) ? entries.filter((entry) => typeof entry?.id === 'string' &&
      typeof entry.file === 'string' && path.isAbsolute(entry.file) && /\.ci2e$/i.test(entry.file)).slice(0, 12) : [];
  } catch { return []; }
}
function rememberProject(file) {
  const task = recentTask.then(async () => {
    const records = await readRecent();
    const compare = (name) => process.platform === 'win32' ? name.toLowerCase() : name;
    const key = compare(file);
    const previous = records.find((item) => compare(item.file) === key);
    const entry = { id: previous?.id ?? randomUUID(), file, opened: Date.now() };
    const temporary = recentPath() + '.tmp';
    await fs.writeFile(temporary, JSON.stringify([entry, ...records.filter((item) => compare(item.file) !== key)].slice(0, 12)));
    await fs.rename(temporary, recentPath());
  });
  recentTask = task.catch(() => {});
  return recentTask;
}
async function openProject(filename) {
  const handle = await fs.open(filename, 'r');
  try {
    const { size } = await handle.stat();
    if (size > limit) throw new Error('Project exceeds 64 MB.');
    const data = Buffer.alloc(size);
    const { bytesRead } = await handle.read(data, { length: size });
    await rememberProject(filename);
    return { bytes: Uint8Array.from(data.subarray(0, bytesRead)), name: path.basename(filename) };
  } finally { await handle.close(); }
}

function bytesOf(value) {
  if (!ArrayBuffer.isView(value) || value.BYTES_PER_ELEMENT !== 1 || !value.byteLength || value.byteLength > limit) {
    throw new Error('Invalid project archive or archive exceeds 64 MB.');
  }
  return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
}

async function bodyOf(response, max) {
  const buffer = [];
  let length = 0;
  for await (const chunk of response.body) {
    length += chunk.length;
    if (length > max) throw new Error('Contra returned too much data.');
    buffer.push(chunk);
  }
  return Buffer.concat(buffer);
}

async function request(action, config) {
  const origin = new URL(config?.server);
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname);
  if ((origin.protocol !== 'https:' && !(origin.protocol === 'http:' && loopback)) ||
      origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) {
    throw new Error('Use an HTTPS Contra address for a remote server or HTTP on this computer.');
  }
  const args = { headers: { ...headers }, redirect: 'error', signal: AbortSignal.timeout(90000) };
  let endpoint, binary = false;
  if (action === 'health') endpoint = '/v1/health';
  else if (['login', 'register'].includes(action)) {
    if (typeof config.account !== 'string' || typeof config.password !== 'string' ||
        config.account.length > 40 || config.password.length > 256) throw new Error('Check the account and password.');
    args.method = 'POST';
    args.body = JSON.stringify({ account: config.account, password: config.password });
    endpoint = `/v1/${action}`;
  } else {
    if (!/^[\w-]{30,100}$/.test(config.token ?? '')) throw new Error('Sign in to your Contra account first.');
    args.headers.authorization = `Bearer ${config.token}`;
    if (action === 'logout') {
      endpoint = '/v1/logout'; args.method = 'POST';
    } else if (action === 'create') {
      endpoint = '/v1/projects'; args.method = 'POST'; args.body = bytesOf(config.bytes);
      args.headers['x-project-title'] = encodeURIComponent(String(config.title ?? '').slice(0, 100));
    } else {
      if (!codePattern.test(config.code)) throw new Error('Enter a valid project code.');
      endpoint = `/v1/projects/${config.code}`;
      if (action === 'push') {
        if (!Number.isSafeInteger(config.revision) || config.revision < 1) throw new Error('The project version is invalid.');
        args.method = 'PUT'; args.body = bytesOf(config.bytes);
        args.headers['if-match'] = String(config.revision);
      } else if (['join', 'pull'].includes(action)) {
        endpoint += action === 'join' ? '/join' : ''; args.method = action === 'join' ? 'POST' : 'GET'; binary = true;
      } else throw new Error('Unknown Contra action.');
    }
    if (args.body) args.headers['content-type'] = 'application/octet-stream';
  }
  let response;
  try { response = await fetch(new URL(endpoint, origin), args); }
  catch { throw new Error('Could not reach Contra. Check the server address and its HTTPS certificate.'); }
  if (!response.ok) {
    const data = await bodyOf(response, 4096);
    throw new Error(JSON.parse(data.toString('utf8')).error ?? 'Contra could not complete the request.');
  }
  if (!binary) return JSON.parse((await bodyOf(response, 4096)).toString('utf8'));
  const revision = Number(response.headers.get('x-project-revision'));
  if (!Number.isSafeInteger(revision) || revision < 1) throw new Error('Contra returned an invalid project revision.');
  return { code: config.code, revision, bytes: Uint8Array.from(await bodyOf(response, limit)) };
}

function bindProjects(getWindow, trusted) {
  const guard = (event) => {
    if (!trusted(event)) throw new Error('Open the project workspace in Citadela.');
  };
  drafts.bind(getWindow, trusted);
  ipcMain.handle('project:draft-write', (event, id, name, bytes) => { guard(event); return drafts.record(id, name, bytesOf(bytes)); });
  ipcMain.handle('project:draft-forget', (event, id) => { guard(event); return drafts.forget(id); });
  ipcMain.handle('project:request', (event, action, config) => { guard(event); return request(action, config); });
  ipcMain.handle('project:local', async (event) => {
    guard(event);
    const validPort = (port) => Number.isInteger(port) && port > 0 && port < 65536;
    const override = Number(process.env.CITADELA_CONTRA_PORT);
    if (validPort(override)) return `http://127.0.0.1:${override}`;
    try {
      const file = path.join(process.env.LOCALAPPDATA || app.getPath('userData'), 'Citadela Contra', 'connection.json');
      if ((await fs.stat(file)).size <= 1024) {
        const { port } = JSON.parse(await fs.readFile(file, 'utf8'));
        if (validPort(port)) return `http://127.0.0.1:${port}`;
      }
    } catch { /* use the default local port */ }
    return 'http://127.0.0.1:8765';
  });
  ipcMain.handle('project:open', async (event) => {
    guard(event);
    const result = await fileManager.showOpenDialog(getWindow(), { title: 'Open Citadela project', properties: ['openFile'],
      filters: [{ name: 'Citadela project', extensions: ['ci2e'] }] });
    if (result.canceled || !result.filePaths[0]) return { canceled: true };
    return openProject(result.filePaths[0]);
  });
  ipcMain.handle('project:recent', async (event) => {
    guard(event);
    await recentTask;
    const saved = (await readRecent()).map(({ id, file, opened }) => ({ id, name: path.basename(file), folder: path.dirname(file), opened }));
    return [...await drafts.recent(), ...saved].sort((a, b) => b.opened - a.opened).slice(0, 24);
  });
  ipcMain.handle('project:open-recent', async (event, id) => {
    guard(event);
    if (typeof id === 'string' && id.startsWith('draft:')) return drafts.open(id, limit);
    await recentTask;
    const record = (await readRecent()).find((entry) => entry.id === id);
    if (!record) throw new Error('The recent project is no longer listed.');
    return openProject(record.file).catch((error) => {
      if (error.code === 'ENOENT') throw new Error('That project moved or was removed. Use Open project to find it.');
      throw error;
    });
  });
  ipcMain.handle('project:save', async (event, name, bytes) => {
    guard(event);
    const data = bytesOf(bytes);
    const result = await fileManager.showSaveDialog(getWindow(), { title: 'Save Citadela project',
      defaultPath: path.join(app.getPath('documents'), typeof name === 'string' && /^[^\\/:*?"<>|]+\.ci2e$/i.test(name)
        ? name.slice(0, 100) : 'Citadela Project.CI2E'), filters: [{ name: 'Citadela project', extensions: ['ci2e'] }] });
    if (result.canceled || !result.filePath) return { canceled: true };
    await fs.writeFile(result.filePath, data);
    await rememberProject(result.filePath);
    return { path: result.filePath };
  });
}

module.exports = { bindProjects };
