const fs = require('node:fs/promises');
const path = require('node:path');
const { app, ipcMain } = require('electron');
const { randomUUID } = require('node:crypto');
const validId = (id) => typeof id === 'string' && /^[a-f0-9-]{36}$/i.test(id);
let transaction = Promise.resolve();
const closing = new WeakMap();
const home = () => path.join(app.getPath('userData'), 'Project Drafts');
const index = () => path.join(home(), 'drafts.json');
const file = (id) => path.join(home(), `${id}.CI2E`);

async function read() {
  try {
    const raw = JSON.parse(await fs.readFile(index(), 'utf8'));
    return Array.isArray(raw) ? raw.filter((entry) => validId(entry?.id) && typeof entry.name === 'string' &&
      Number.isFinite(entry.opened)) : [];
  } catch { return []; }
}
async function atomic(filename, value) {
  const tmp = filename + '.' + randomUUID() + '.tmp';
  try { await fs.writeFile(tmp, value); await fs.rename(tmp, filename); }
  finally { await fs.unlink(tmp).catch(() => {}); }
}
function ordered(task) {
  const next = transaction.then(task);
  transaction = next.catch(() => {});
  return next;
}
function record(id, title, bytes) {
  if (!validId(id)) throw new Error('Invalid project draft.');
  return ordered(async () => {
    await fs.mkdir(home(), { recursive: true });
    await atomic(file(id), bytes);
    const prior = await read();
    const current = { id, name: String(title || 'Untitled project').slice(0, 100), opened: Date.now() };
    await atomic(index(), JSON.stringify([current, ...prior.filter((item) => item.id !== id)]));
    return current.opened;
  });
}
function forget(id) {
  if (!validId(id)) return;
  return ordered(async () => {
    const prior = await read(), kept = prior.filter((entry) => entry.id !== id);
    if (kept.length === prior.length) return;
    await atomic(index(), JSON.stringify(kept));
    await fs.unlink(file(id)).catch(() => {});
  });
}
async function recent() {
  await transaction;
  return (await read()).slice(0, 24).map(({ id, name, opened }) =>
    ({ id: 'draft:' + id, name, opened, kind: 'draft', folder: 'Unsaved draft' }));
}
async function open(key, maximum) {
  const id = typeof key === 'string' && key.startsWith('draft:') ? key.slice(6) : '';
  if (!validId(id)) throw new Error('Invalid project draft.');
  await transaction;
  const record = (await read()).find((entry) => entry.id === id);
  if (!record) throw new Error('This draft is no longer listed.');
  const handle = await fs.open(file(id), 'r');
  try {
    const stat = await handle.stat();
    if (stat.size > maximum) throw new Error('Project draft exceeds 64 MB.');
    return { bytes: new Uint8Array(await handle.readFile()), draftId: id, name: record.name };
  } finally { await handle.close(); }
}
function bind(getWindow, trusted) {
  ipcMain.on('project:draft-active', (event, active) => {
    if (!trusted(event)) return;
    const state = closing.get(getWindow());
    if (state) state.active = active === true;
  });
  ipcMain.on('project:draft-flushed', (event, token) => {
    if (!trusted(event)) return;
    const state = closing.get(getWindow());
    if (state?.token === token) state.finish?.();
  });
}
function protectClose(window, allowed) {
  const state = { active: false, allowed: false };
  closing.set(window, state);
  window.on('close', (event) => {
    if (state.allowed || !state.active || !allowed() || window.webContents.isDestroyed()) return;
    event.preventDefault();
    if (state.finish) return;
    state.token = randomUUID();
    const timeout = setTimeout(() => state.finish?.(), 4500);
    state.finish = () => {
      clearTimeout(timeout);
      state.finish = undefined; state.allowed = true;
      if (!window.isDestroyed()) window.close();
    };
    window.webContents.send('project:draft-flush', state.token);
  });
}
module.exports = { record, forget, recent, open, bind, protectClose };
