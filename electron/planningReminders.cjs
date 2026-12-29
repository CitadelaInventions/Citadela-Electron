const fs = require('node:fs/promises');
const path = require('node:path');
const { app, ipcMain, Notification, shell } = require('electron');

const horizon = 2 ** 31 - 1;
const validId = (id) => typeof id === 'string' && /^[\w-]{1,80}$/.test(id);
const stamp = (value) => {
  const parsed = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(parsed) ? parsed : null;
};

function bindPlanningReminders(getWindow, trusted) {
  let chain = Promise.resolve(), timer, rows = [], loaded = false;
  const displayed = new Set();
  function registerPortableIdentity() {
    const launcher = process.env.PORTABLE_EXECUTABLE_FILE;
    if (!app.isPackaged || process.platform !== 'win32' || !launcher || !path.isAbsolute(launcher)) return;
    const shortcut = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Citadela Electron Notifications.lnk');
    let target;
    try { target = shell.readShortcutLink(shortcut).target; } catch {}
    if (target !== launcher) shell.writeShortcutLink(shortcut, 'create', {
      target: launcher, cwd: path.dirname(launcher), icon: launcher, iconIndex: 0,
      appUserModelId: 'com.citadela.electron', description: 'Open Citadela Electron',
    });
  }
  const dataPath = () => path.join(app.getPath('userData'), 'planning-reminders.json');
  async function load() {
    if (loaded) return;
    loaded = true;
    try {
      const saved = JSON.parse(await fs.readFile(dataPath(), 'utf8'));
      if (Array.isArray(saved)) rows = saved.slice(0, 2000).filter((row) =>
        validId(row?.plan) && validId(row.task) && Number.isFinite(row.when) &&
        typeof row.title === 'string' && typeof row.message === 'string');
    } catch { /* start with an empty reminder list */ }
  }
  async function persist() {
    const file = dataPath();
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file + '.new', JSON.stringify(rows));
    await fs.rename(file + '.new', file);
  }
  function display(row) {
    const window = getWindow();
    if (process.platform !== 'win32' || !Notification.isSupported()) {
      window?.webContents.send('planning-reminders:notice', row); return;
    }
    registerPortableIdentity();
    const toast = new Notification({ title: row.title || 'Citadela Planning', body: row.message || row.title,
      icon: path.join(__dirname, '..', 'assets', 'icon.png') });
    displayed.add(toast);
    for (const event of ['close', 'failed']) toast.once(event, () => displayed.delete(toast));
    toast.once('failed', () => { if (window && !window.isDestroyed()) window.webContents.send('planning-reminders:notice', row); });
    toast.once('click', () => {
      displayed.delete(toast);
      const current = getWindow();
      if (current && !current.isDestroyed()) {
        if (current.isMinimized()) current.restore();
        current.show(); current.focus(); current.webContents.send('planning-reminders:open', row);
      }
    });
    toast.show();
  }
  async function tick() {
    clearTimeout(timer);
    const now = Date.now(), due = rows.filter((row) => !row.fired && row.when <= now);
    if (due.length) {
      due.forEach((row) => { row.fired = true; });
      await persist();
      due.forEach(display);
    }
    const soonest = rows.reduce((time, row) => row.fired ? time : Math.min(time, row.when), Infinity);
    if (Number.isFinite(soonest)) {
      timer = setTimeout(() => { void run(tick).catch(() => {}); }, Math.min(horizon, Math.max(50, soonest - Date.now())));
      timer.unref();
    }
  }
  function run(action) {
    const next = chain.catch(() => {}).then(async () => { await load(); return action(); });
    chain = next;
    return next;
  }
  ipcMain.handle('planning-reminders:sync', (event, plan, tasks) => {
    if (!trusted(event) || !validId(plan) || !Array.isArray(tasks) || tasks.length > 160) throw new Error('Invalid reminder board.');
    return run(async () => {
      const existing = new Map(rows.filter((item) => item.plan === plan).map((item) => [item.task, item]));
      const next = new Map();
      for (const task of tasks) {
        const when = stamp(task?.when);
        if (!validId(task?.id) || when == null) continue;
        const old = existing.get(task.id);
        next.set(task.id, { plan, task: task.id, when,
          title: typeof task.title === 'string' ? task.title.slice(0, 120) : '',
          message: typeof task.message === 'string' ? task.message.slice(0, 240) : '',
          fired: Boolean(old?.when === when && old.fired) });
      }
      const updated = [...rows.filter((row) => row.plan !== plan), ...next.values()].filter((row) =>
        !row.fired || row.when > Date.now() - 90 * 86400000).slice(-2000);
      if (JSON.stringify(updated) !== JSON.stringify(rows)) { rows = updated; await persist(); }
      await tick();
    });
  });
  ipcMain.on('planning-reminders:ready', (event) => {
    if (trusted(event)) void run(tick).catch(() => {});
  });
  app.on('will-quit', () => clearTimeout(timer));
}
module.exports = { bindPlanningReminders };
