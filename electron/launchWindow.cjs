const { ipcMain, WebContentsView } = require('electron');
const path = require('node:path');
const { performance } = require('node:perf_hooks');

const STAGES = {
  workspace: ['Loading workspace', 30],
  graphics: ['Starting 3D rendering', 48],
  tools: ['Setting up schematic, PCB and CNC tools', 68],
  circuit: ['Preparing the starting circuit', 88],
  ready: ['Workspace ready', 100],
  degraded: ['Opening workspace', 100],
};

function centered(display, width, height) {
  const area = display.workArea;
  width = Math.min(width, area.width);
  height = Math.min(height, area.height);
  return { x: area.x + Math.round((area.width - width) / 2),
    y: area.y + Math.round((area.height - height) / 2), width, height };
}

function startWindow(window, display, workspaceFile, prepareWorkspace) {
  const target = centered(display, 1500, 950);
  window.setBounds(centered(display, 690, 415));
  const view = new WebContentsView({
    webPreferences: { preload: path.join(__dirname, 'launch-preload.cjs'), sandbox: true },
  });
  window.contentView.addChildView(view);
  const layout = () => {
    const [width, height] = window.getContentSize();
    view.setBounds({ x: 0, y: 0, width, height });
  };
  window.on('resize', layout);
  layout();

  let latest = ['Starting Citadela Electron', 8];
  let paintedAt;
  let scheduled;
  let timeout;
  let introFallback;
  let resizeTick;
  let finished = false;
  let loading = false;
  function show(latestStep, finishing = false) {
    if (!view.webContents.isDestroyed() && paintedAt !== undefined) {
      view.webContents.send('launch:status', { label: latestStep[0], value: latestStep[1], finishing });
    }
  }
  function dispose() {
    clearTimeout(scheduled);
    clearTimeout(timeout);
    clearTimeout(introFallback);
    clearInterval(resizeTick);
    ipcMain.removeListener('launch:progress', progress);
    ipcMain.removeListener('launch:introduced', introduced);
    window.removeListener('resize', layout);
    window.removeListener('closed', dispose);
    if (!window.isDestroyed()) window.contentView.removeChildView(view);
    if (!view.webContents.isDestroyed()) view.webContents.close();
  }

  function reveal(reducedMotion) {
    if (finished || window.isDestroyed()) return;
    finished = true;
    show(latest, true);
    const finish = () => {
      if (window.isDestroyed()) return;
      window.setBounds(target);
      window.setMinimumSize(Math.min(target.width, 1080), Math.min(target.height, 680));
      window.webContents.send('launch:reveal', reducedMotion);
      dispose();
    };
    if (reducedMotion) { finish(); return; }
    const from = window.getBounds();
    const started = performance.now();
    resizeTick = setInterval(() => {
      if (window.isDestroyed()) { clearInterval(resizeTick); return; }
      const progress = Math.min(1, (performance.now() - started) / 340);
      const ease = 1 - (1 - progress) ** 3;
      window.setBounds(Object.fromEntries(Object.keys(target).map((field) =>
        [field, Math.round(from[field] + (target[field] - from[field]) * ease)])));
      if (progress === 1) finish();
    }, 16);
  }

  function schedule(reducedMotion) {
    if (paintedAt === undefined || scheduled) return;
    scheduled = setTimeout(() => reveal(reducedMotion), Math.max(0, 260 - (performance.now() - paintedAt)));
  }

  function progress(event, stage, reducedMotion) {
    const next = Object.hasOwn(STAGES, stage) ? STAGES[stage] : null;
    if (event.sender !== window.webContents || !next || next[1] < latest[1]) return;
    latest = next;
    show(latest);
    if (stage === 'ready' || stage === 'degraded') {
      schedule(Boolean(reducedMotion));
    }
  }
  function introduced(event) {
    if (event.sender === view.webContents && paintedAt !== undefined) void loadWorkspace();
  }
  async function loadWorkspace() {
    if (window.isDestroyed() || loading) return;
    loading = true;
    clearTimeout(introFallback);
    latest = ['Loading workspace', 18];
    show(latest);
    try {
      await new Promise((resolve) => setImmediate(resolve));
      if (window.isDestroyed()) return;
      prepareWorkspace?.();
      timeout = setTimeout(() => reveal(false), 18000);
      await window.loadFile(workspaceFile);
    } catch (error) {
      if (!window.isDestroyed()) {
        console.error('Could not open the Citadela workspace.', error);
        show(['Could not open the workspace. Close the window to try again.', latest[1]]);
        clearTimeout(timeout);
      }
    }
  }
  ipcMain.on('launch:progress', progress);
  ipcMain.on('launch:introduced', introduced);
  window.once('closed', dispose);
  (async () => {
    let introLoaded = true;
    try { await view.webContents.loadFile(path.join(__dirname, 'launch.html')); }
    catch (error) {
      introLoaded = false;
      console.error('Could not show the Citadela launch screen.', error);
    }
    if (window.isDestroyed()) return;
    paintedAt = performance.now();
    show(latest);
    window.show();
    if (introLoaded) {
      introFallback = setTimeout(loadWorkspace, 1400);
      view.webContents.send('launch:intro');
    } else {
      await loadWorkspace();
    }
  })();
}

module.exports = { startWindow };
