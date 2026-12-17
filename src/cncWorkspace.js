import { DEFAULT_MILLING_SETTINGS, effectiveCutDiameter, planPcbMilling } from './pcbMilling.js';
import { gcodePositionAt, parseGcode } from './gcodePreview.js';
import { createCncScene } from './cncScene.js';
import { createCncMachinePanel } from './cncMachinePanel.js';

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
  const machine = createCncMachinePanel({
    onLiveState: (state) => {
      liveState = state;
      scene?.setMachineState(state);
    },
    getSurface: () => previewSurface,
  });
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
    const [x, y, z, surface] = startInputs.map((input) => input.valueAsNumber);
    if (!Number.isFinite(surface) || Math.abs(surface) > 500) throw new Error('Enter a PCB surface Z between −500 and 500 mm.');
    const parsed = parseGcode(job.text, { start: { x, y, z } });
    previewSurface = surface;
    const view = getScene();
    view.setProgram(parsed, { surface, outline: job.outline });
    stop();
    source = job;
    program = parsed;
    elapsed = 0;
    element('cncFileName').textContent = job.file;
    const duration = Math.max(1, Math.ceil(parsed.seconds));
    element('cncJobSummary').textContent = `${parsed.moves.length.toLocaleString()} moves · ${Math.floor(duration / 60)}m ${duration % 60}s estimated`;
    element('cncError').textContent = '';
    seek.disabled = play.disabled = element('cncRestart').disabled = false;
    refreshBoard();
    paint();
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
    if (elapsed >= program.seconds) elapsed = 0;
    playing = true;
    play.textContent = 'Pause';
    animationId = requestAnimationFrame(tick);
  });
  element('cncRestart').addEventListener('click', () => {
    stop();
    elapsed = 0;
    paint();
  });
  seek.addEventListener('input', () => {
    if (!program) return;
    stop();
    elapsed = Number(seek.value) / 1000 * program.seconds;
    paint();
  });

  shapeChanged();
  return {
    refreshBoard,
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
