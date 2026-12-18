import { DEFAULT_MILLING_SETTINGS, effectiveCutDiameter, planPcbMilling } from './pcbMilling.js';
import { gcodePositionAt, parseGcode } from './gcodePreview.js';
import { createCncScene } from './cncScene.js';
import { createCncMachinePanel } from './cncMachinePanel.js';
import { createCncSenderOptions } from './cncSenderOptions.js';
import { trackLiveProgress } from './cncLiveProgress.js';

const STORAGE_KEY = 'citadela-cnc-tool-settings';

export function createCncWorkspace({ getDocument, openPreview, save }) {
  const element = (id) => document.getElementById(id);
  const form = element('pcbMillingSettings');
  const previewExport = element('cncExportJob');
  const setupExport = element('pcbExportGcode');
  const play = element('cncSimulate');
  const seek = element('cncProgress');
  const speed = element('cncPlaybackSpeed');
  const startInputs = ['cncStartX', 'cncStartY', 'cncStartZ', 'cncSurfaceZ'].map(element);
  let scene;
  let source;
  let generated;
  let program;
  let visible = false;
  let previewSurface = 0;
  let playing = false;
  let elapsed = 0;
  let lastFrame;
  let animationId;
  let liveState;
  let sender;
  let jobKey;
  let liveProgram;
  let progressFor;
  let liveJobId;
  let liveDisplay = false;
  let starting = false;
  const command = (action, data) => window.cncMachine?.command(action, data);
  const machine = createCncMachinePanel({
    onLiveState: (state) => {
      liveState = state;
      sender?.state(state);
      if (scene) scene.setMachineState(state);
      updateLiveJob();
    },
    getSurface: () => previewSurface,
    getSender: () => sender.settings,
  });
  sender = createCncSenderOptions(() => machine.refreshTransport());
  function getScene() {
    if (!scene) {
      scene = createCncScene(element('cncViewport'), machine.openMenu);
      scene.setVisible(visible);
      scene.setProgram(null, { surface: previewSurface });
      if (liveState) scene.setMachineState(liveState);
    }
    return scene;
  }
  const settings = { ...DEFAULT_MILLING_SETTINGS };
  try { Object.assign(settings, JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}')); } catch { /* use defaults */ }
  for (const key of Object.keys(DEFAULT_MILLING_SETTINGS)) {
    const input = form.elements.namedItem(key);
    if (input.type === 'checkbox') input.checked = Boolean(settings[key]);
    else input.value = settings[key];
  }

  function readSettings() {
    return Object.fromEntries(Object.keys(DEFAULT_MILLING_SETTINGS).map((key) => {
      const input = form.elements.namedItem(key);
      return [key, input.type === 'number' ? input.valueAsNumber
        : input.type === 'checkbox' ? input.checked : input.value];
    }));
  }

  function signature() {
    return JSON.stringify([getDocument()?.pcb, readSettings()]);
  }

  function refreshBoard() {
    const valid = generated && generated.key === signature();
    setupExport.disabled = !valid;
    previewExport.disabled = !source?.designer && (!valid || source !== generated);
    element('cncBackToSetup').textContent = source?.designer ? 'Back to CNC Designer' : 'PCB setup';
    if (generated && !valid) element('pcbMillingStatus').textContent = 'Preview again to include the latest board or tool settings.';
  }

  function showLive() {
    const state = liveState;
    const job = state?.job && state.job.key === jobKey ? state.job : null;
    const running = Boolean(state?.job?.active);
    const connectionReady = state?.connected && !state.busy && !state.positionUnverified &&
      state.state === 'Idle' && state.workSystem === 'G54' && state.work;
    element('cncRunStart').disabled = starting || !source || !connectionReady;
    element('cncRunPause').disabled = !job?.active || job.phase !== 'streaming';
    const resume = element('cncRunResume');
    resume.disabled = !job?.canResume;
    resume.textContent = job?.phase === 'step' ? 'Next step' : 'Resume';
    element('cncRunStop').disabled = !state?.connected || !running || ['stopping', 'resetting'].includes(state.job.phase);
    element('cncLoadFile').disabled = running || starting;
    element('cncApplyStart').disabled = running || starting;
    play.disabled = seek.disabled = element('cncRestart').disabled = !program || running || starting;
    element('cncRunFile').textContent = source?.file ?? 'Load a program in Simulation.';
    let status = 'Connect a controller in Machine.';
    if (state?.connected) {
      status = connectionReady ? 'Ready in G54.' : state.positionUnverified
        ? 'Home the machine to verify its position before restarting.'
        : state.state === 'Waiting for status' ? 'Use Refresh status in Machine for a fresh position.'
          : 'Wait for Idle and active G54 work coordinates.';
    }
    if (job) {
      const description = { streaming: 'Running', pausing: 'Requesting feed hold', paused: 'Paused',
        step: 'Waiting for next step', stopping: 'Stopping', resetting: 'Resetting controller',
        complete: 'Complete', stopped: 'Stopped', failed: 'Failed' }[job.phase];
      status = `${description} · ${job.accepted}/${job.total} blocks accepted`;
      if (job.message) status += ` · ${job.message}`;
    }
    element('cncRunStatus').textContent = status;
    return job;
  }

  function updateLiveJob() {
    const job = showLive();
    if (!job || !liveProgram || !scene) return;
    if (job.id !== liveJobId) {
      liveJobId = job.id;
      liveDisplay = true;
      progressFor = trackLiveProgress(liveProgram);
      scene.setProgram(liveProgram, { surface: previewSurface, outline: source.outline });
    }
    const progress = progressFor(job, liveState.work);
    if (liveDisplay) scene.displayLive(progress, liveProgram);
    element('cncRunProgress').value = progress.percent;
    element('cncRunPercent').textContent = `${progress.percent}%${progress.estimated && job.active ? ' estimated' : ''}${progress.line ? ` · Line ${progress.line}` : ''}`;
  }

  function shapeChanged() {
    const state = readSettings();
    for (const key of ['angle', 'tip']) {
      const field = form.elements.namedItem(key);
      field.closest('label').hidden = state.shape !== 'v';
      field.disabled = state.shape !== 'v';
    }
    const diameter = effectiveCutDiameter(state);
    element('pcbEffectiveDiameter').textContent = Number.isFinite(diameter) && diameter > 0
      ? `${diameter.toFixed(3)} mm` : '—';
    refreshBoard();
  }

  function paint() {
    if (!program) return;
    const position = gcodePositionAt(program, elapsed);
    scene.setPosition(position, program.moves[position.moveIndex]);
    seek.value = String(Math.round(elapsed / program.seconds * 1000));
    element('cncPosition').textContent = ['x', 'y', 'z'].map((axis) =>
      `${axis.toUpperCase()} ${position[axis].toFixed(3)}`).join('   ');
    const percent = Math.floor(elapsed / program.seconds * 100);
    element('cncProgressLabel').textContent = `${percent}% · Line ${position.line}`;
  }

  function stop() {
    playing = false;
    lastFrame = undefined;
    cancelAnimationFrame(animationId);
    play.textContent = 'Simulate';
  }

  function tick(now) {
    if (!playing) return;
    elapsed = Math.min(program.seconds,
      elapsed + Math.min(.25, (now - (lastFrame ?? now)) / 1000) * Number(speed.value));
    lastFrame = now;
    paint();
    if (elapsed === program.seconds) stop();
    else animationId = requestAnimationFrame(tick);
  }

  function load(job) {
    if (liveState?.job?.active || starting) throw new Error('Stop the live CNC job before replacing the program.');
    const [x, y, z, surface] = startInputs.map((input) => input.valueAsNumber);
    if (!Number.isFinite(surface) || Math.abs(surface) > 500) throw new Error('Enter a PCB surface Z between −500 and 500 mm.');
    const parsed = parseGcode(job.text, { start: { x, y, z } });
    previewSurface = surface;
    const view = getScene();
    view.setProgram(parsed, { surface, outline: job.outline });
    view.displayLive(null);
    stop();
    source = job;
    jobKey = crypto.randomUUID();
    liveProgram = null;
    progressFor = null;
    liveJobId = null;
    liveDisplay = false;
    program = parsed;
    elapsed = 0;
    element('cncFileName').textContent = job.file;
    const duration = Math.max(1, Math.ceil(parsed.seconds));
    element('cncJobSummary').textContent = `${parsed.moves.length.toLocaleString()} moves · ${Math.floor(duration / 60)}m ${duration % 60}s estimated`;
    element('cncError').textContent = '';
    seek.disabled = play.disabled = element('cncRestart').disabled = false;
    element('cncRunProgress').value = 0;
    element('cncRunPercent').textContent = '—';
    refreshBoard();
    paint();
    showLive();
  }

  form.addEventListener('input', shapeChanged);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    element('pcbPreviewGcode').click();
  });
  element('pcbPreviewGcode').addEventListener('click', () => {
    const output = element('pcbMillingStatus');
    try {
      if (!form.reportValidity()) return;
      const activeSettings = readSettings();
      const job = planPcbMilling(getDocument(), activeSettings);
      const warned = job.skipped ? ` · ${job.skipped} regions too narrow for this bit` : '';
      startInputs.forEach((field, index) => {
        field.value = [0, 0, job.startZ, job.surface][index];
      });
      load(job);
      generated = Object.assign(job, { key: signature() });
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(activeSettings)); } catch { /* preview still works */ }
      refreshBoard();
      output.textContent = `${job.contourCount} contours · ${job.diameter.toFixed(3)} mm cut width${warned}`;
      element('cncJobNotice').textContent = job.skipped ? `${job.skipped} isolation regions are too narrow for this bit.` : '';
      openPreview();
    } catch (error) {
      output.textContent = error.message;
    }
  });

  async function exportJob() {
    if (!generated || generated.key !== signature()) return;
    await save(generated);
  }
  setupExport.addEventListener('click', exportJob);
  previewExport.addEventListener('click', () => source?.designer ? save(source) : exportJob());

  element('cncLoadFile').addEventListener('change', async (event) => {
    const input = event.currentTarget;
    const file = input.files[0];
    if (!file) return;
    try {
      if (file.size > 10_000_000) throw new Error('Choose a G-code file up to 10 MB.');
      load({ file: file.name, text: await file.text() });
      element('cncJobNotice').textContent = '';
    } catch (error) {
      element('cncError').textContent = error.message;
    } finally { input.value = ''; }
  });

  element('cncApplyStart').addEventListener('click', () => {
    if (!source) {
      const surface = startInputs[3].valueAsNumber;
      if (Number.isFinite(surface)) {
        previewSurface = surface;
        scene?.setSurface(surface);
      }
      else element('cncError').textContent = 'Enter a valid surface Z.';
      return;
    }
    try { load(source); }
    catch (error) { element('cncError').textContent = error.message; }
  });
  play.addEventListener('click', () => {
    if (!program) return;
    if (playing) { stop(); return; }
    showSimulation();
    if (elapsed >= program.seconds) elapsed = 0;
    playing = true;
    play.textContent = 'Pause';
    animationId = requestAnimationFrame(tick);
  });
  element('cncRestart').addEventListener('click', () => {
    stop();
    showSimulation();
    elapsed = 0;
    paint();
  });
  seek.addEventListener('input', () => {
    if (!program) return;
    stop();
    showSimulation();
    elapsed = Number(seek.value) / 1000 * program.seconds;
    paint();
  });

  function showSimulation() {
    if (!liveDisplay) return;
    liveDisplay = false;
    scene.displayLive(null);
    scene.setProgram(program, { surface: previewSurface, outline: source.outline });
  }

  element('cncRunStart').addEventListener('click', async () => {
    if (element('cncRunStart').disabled || !source) return;
    const state = liveState;
    const file = source.file;
    if (!window.confirm(`Run ${file} on ${state.path} in G54? Verify work zero, cutter clearance and spindle setup. The machine may move immediately.`)) return;
    starting = true;
    stop();
    showLive();
    element('cncRunError').textContent = '';
    try {
      liveProgram = parseGcode(source.text, { start: state.work });
      await command('start-job', { key: jobKey, text: source.text, start: state.work });
    } catch (error) {
      liveProgram = null;
      element('cncRunError').textContent = error.message.replace(/^Error invoking remote method .*?: Error: /, '');
    } finally { starting = false; showLive(); }
  });
  for (const [id, action] of [['cncRunPause', 'pause-job'], ['cncRunResume', 'resume-job'], ['cncRunStop', 'stop-job']]) {
    element(id).addEventListener('click', async () => {
      try { await command(action); element('cncRunError').textContent = ''; }
      catch (error) { element('cncRunError').textContent = error.message.replace(/^Error invoking remote method .*?: Error: /, ''); }
    });
  }

  shapeChanged();
  showLive();
  return {
    refreshBoard,
    readMillingSettings: readSettings,
    isDesignerJob: () => Boolean(source?.designer),
    previewDesign(job) {
      startInputs.forEach((field, index) => { field.value = [0, 0, job.startZ, job.surface][index]; });
      load({ ...job, designer: true });
      element('cncJobNotice').textContent = job.notice;
      openPreview();
      element('cncSimulationTab').click();
    },
    setVisible(value) {
      visible = value;
      machine.setVisible(value);
      if (value) getScene().setVisible(true);
      else {
        stop();
        machine.closeMenu();
        scene?.setVisible(false);
      }
    },
    fit: () => scene?.fit(),
    dispose() { stop(); machine.dispose(); scene?.dispose(); },
  };
}
