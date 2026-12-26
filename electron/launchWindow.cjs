const { ipcMain, WebContentsView } = require('electron');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const READY_HOLD_MS = 2000;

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

function startWindow(window, display, workspaceFile, prepareWorkspace, fitWorkspace) {
  const target = fitWorkspace ? display.workArea : centered(display, 1500, 950);
  window.setBounds(centered(display, 690, 415));
  const view = new WebContentsView({
    webPreferences: { preload: path.join(__dirname, 'launch-preload.cjs'), sandbox: true },
  });
  view.setBackgroundColor('#00000000');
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
  let fadeTimeout;
  let resizeTimer;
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
    clearTimeout(fadeTimeout);
    clearTimeout(resizeTimer);
    ipcMain.removeListener('launch:progress', progress);
    ipcMain.removeListener('launch:introduced', introduced);
    ipcMain.removeListener('launch:finished', fadeFinished);
    window.removeListener('resize', layout);
    window.removeListener('closed', dispose);
    if (!window.isDestroyed()) window.contentView.removeChildView(view);
    if (!view.webContents.isDestroyed()) view.webContents.close();
  }

  function reveal(reducedMotion) {
    if (finished || window.isDestroyed()) return;
    finished = true;
    clearTimeout(timeout);
    const start = window.getBounds();
    const startTime = performance.now();
    function fade() {
      if (fitWorkspace) fitWorkspace();
      else {
        window.setBounds(target);
        window.setMinimumSize(Math.min(target.width, 1080), Math.min(target.height, 680));
      }
      if (window.isDestroyed()) return;
      if (reducedMotion || view.webContents.isDestroyed()) { finishReveal(); return; }
      window.webContents.send('launch:reveal', 'underlay');
      fadeTimeout = setTimeout(() => {
        show(latest, true);
        fadeTimeout = setTimeout(finishReveal, 550);
      }, 50);
    }
    if (reducedMotion) { fade(); return; }
    function expand() {
      if (window.isDestroyed()) return;
      const progress = Math.min(1, (performance.now() - startTime) / 340);
      if (progress === 1) { fade(); return; }
      const eased = 1 - (1 - progress) ** 3;
      window.setBounds(Object.fromEntries(['x', 'y', 'width', 'height'].map((key) =>
        [key, Math.round(start[key] + (target[key] - start[key]) * eased)])));
      resizeTimer = setTimeout(expand, 28);
    }
    expand();
  }

  function finishReveal() {
    dispose();
    if (!window.isDestroyed()) window.webContents.send('launch:reveal', true);
  }

  function fadeFinished(event) {
    if (event.sender === view.webContents && finished) finishReveal();
  }

  function schedule(reducedMotion) {
    if (paintedAt === undefined || scheduled) return;
    clearTimeout(timeout);
    scheduled = setTimeout(() => reveal(reducedMotion), READY_HOLD_MS);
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
      const proceed = await prepareWorkspace?.((label) => {
        latest = [label, 18];
        show(latest);
      });
      if (proceed === false || window.isDestroyed()) return;
      latest = ['Loading workspace', 18];
      show(latest);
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
  ipcMain.on('launch:finished', fadeFinished);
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
