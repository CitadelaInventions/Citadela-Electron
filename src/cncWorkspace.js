import { DEFAULT_MILLING_SETTINGS, effectiveCutDiameter, planPcbMilling } from './pcbMilling.js';
import { gcodePositionAt, parseGcode } from './gcodePreview.js';
import { createCncScene } from './cncScene.js';
import { createCncMachinePanel } from './cncMachinePanel.js';
import { createCncSenderOptions } from './cncSenderOptions.js';
import { trackLiveProgress } from './cncLiveProgress.js';
import { readCncSequence, retargetCncSequence } from './cncSequence.js';
import { createCncToolChange } from './cncToolChange.js';
import { createCncSurfaceProbe } from './cncSurfaceProbe.js';
import { createCncMacros } from './cncMacros.js';
import { createCncAi } from './cncAi.js';
import { addAdvancedValues } from './cncFormControls.js';

const STORAGE_KEY = 'citadela-cnc-tool-settings';

export function createCncWorkspace({ getDocument, openPreview, save }) {
  const element = (id) => document.getElementById(id);
  const form = element('pcbMillingSettings');
  addAdvancedValues(form, ['name', 'stepDown', 'stepover', 'feed', 'plunge', 'spindle', 'mirrorBack']);
  const previewExport = element('cncExportJob');
  const setupExport = element('pcbExportGcode');
  const play = element('cncSimulate');
  const seek = element('cncProgress');
  const speed = element('cncPlaybackSpeed');
  const startInputs = ['cncStartX', 'cncStartY', 'cncStartZ', 'cncSurfaceZ'].map(element);
  const stagePicker = element('cncStagePicker');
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
  let stageIndex = 0;
  let sequence;
  let aiProgramKey;
  let recoveryReview;
  let recoveryShown;
  const recoveryDialog = element('cncRecoveryDialog');
  const recoveryCheck = element('cncRecoveryConfirm');
  const recoveryClearance = element('cncRecoveryClearance');
  const recoveryEnabled = element('cncRecordRecovery');
  try {
    recoveryClearance.value = localStorage.getItem('citadela-recovery-z') ?? '3';
    recoveryEnabled.checked = localStorage.getItem('citadela-record-recovery') !== 'false';
  } catch {}
  for (const [input, key] of [[recoveryClearance, 'citadela-recovery-z'], [recoveryEnabled, 'citadela-record-recovery']]) {
    input.addEventListener('change', () => {
      if (input.checkValidity()) try { localStorage.setItem(key, input.type === 'checkbox' ? input.checked : input.value); } catch {}
    });
  }
  const activeWorkSystem = () => /^G5[4-9]$/.test(liveState?.workSystem ?? '') ? liveState.workSystem : null;
  const spindleLimit = (state) => Number(state?.settings?.find(([key]) => key === '30')?.[1]) || 0;
  const jobWorkSystem = () => source?.workSystem ?? source?.optical?.frame?.workSystem ?? program?.workSystem;
  const command = (action, data) => window.cncMachine?.command(action, data);
  const surface = createCncSurfaceProbe({ command, show: (drawing) => getScene().setMeasuredSurface(drawing), fit: () => getScene().fit() });
  const macros = createCncMacros(command);
  const ai = createCncAi({ command, getPrograms: aiPrograms, runProgram: runAiProgram,
    showPath: (path) => { if (path || scene) getScene().setAiPath(path); } });
  const machine = createCncMachinePanel({
    onLiveState: (state) => {
      const previousOffset = activeWorkSystem();
      const previousSpindleLimit = spindleLimit(liveState);
      liveState = state;
      if (previousOffset !== activeWorkSystem() || previousSpindleLimit !== spindleLimit(state)) {
        element('cncJobCheckStatus').textContent = '';
        refreshBoard();
      }
      sender?.state(state);
      if (scene) scene.setMachineState(state);
      updateLiveJob();
      surface.paint(state);
      toolChange.update();
    },
    onSurfaceSample: surface.sample,
    onTab: (tab) => {
      if (tab === 'Ai') ai.showSources();
      if (scene) {
        scene.setMeasuredVisibility(tab === 'Surface');
        scene.setAiVisibility(tab === 'Ai');
        scene.fit();
      }
    },
    getSurface: () => previewSurface,
    getSender: () => sender.settings,
  });
  sender = createCncSenderOptions(() => machine.refreshTransport());
  const toolChange = createCncToolChange({ command, getState: () => liveState, continueJob: nextOperation,
    endJob: () => {
      if (liveState?.state === 'Jog') void command('cancel-jog').catch(() => {});
      endSequence('Multi-operation job ended.');
    } });
  function getScene() {
    if (!scene) {
      scene = createCncScene(element('cncViewport'), machine.openMenu);
      scene.setVisible(visible);
      scene.setAnchorY(anchorY);
      scene.setProgram(null, { surface: previewSurface });
      scene.setMeasuredVisibility(!element('cncSurfacePanel').hidden);
      scene.setAiVisibility(!element('cncAiPanel').hidden);
      if (liveState) scene.setMachineState(liveState);
    }
    return scene;
  }
  const modelToggle = element('cncMachineModel');
  const anchorToggle = element('cncAnchorY');
  let anchorY = true;
  try { anchorY = localStorage.getItem('citadela-cnc-anchor-y') !== 'false'; } catch {}
  anchorToggle.setAttribute('aria-pressed', String(anchorY));
  anchorToggle.addEventListener('click', () => {
    anchorY = !anchorY;
    anchorToggle.setAttribute('aria-pressed', String(anchorY));
    try { localStorage.setItem('citadela-cnc-anchor-y', String(anchorY)); } catch {}
    scene?.setAnchorY(anchorY);
  });
  modelToggle.addEventListener('click', () => {
    const next = modelToggle.getAttribute('aria-pressed') !== 'true';
    modelToggle.setAttribute('aria-pressed', String(next));
    anchorToggle.disabled = !next;
    scene?.showMachine(next);
  });
  const settings = { ...DEFAULT_MILLING_SETTINGS, workSystem: 'active' };
  try { Object.assign(settings, JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}')); } catch { /* use defaults */ }
  for (const key of Object.keys(DEFAULT_MILLING_SETTINGS)) {
    const input = form.elements.namedItem(key);
    if (input.type === 'checkbox') input.checked = Boolean(settings[key]);
    else input.value = settings[key];
  }

  function readSettings(resolveWorkSystem = true) {
    const values = Object.fromEntries(Object.keys(DEFAULT_MILLING_SETTINGS).map((key) => {
      const input = form.elements.namedItem(key);
      return [key, input.type === 'number' ? input.valueAsNumber
        : input.type === 'checkbox' ? input.checked : input.value];
    }));
    if (resolveWorkSystem && values.workSystem === 'active') values.workSystem = activeWorkSystem() ?? 'G54';
    if (resolveWorkSystem) {
      values.stepDown = Math.min(values.stepDown, values.depth);
      const maximumRpm = spindleLimit(liveState);
      if (maximumRpm > 0) values.spindle = Math.min(values.spindle, maximumRpm);
    }
    return values;
  }

  function signature() {
    return JSON.stringify([getDocument()?.pcb, readSettings()]);
  }

  function refreshBoard() {
    const valid = generated && generated.key === signature();
    setupExport.disabled = !valid;
    previewExport.disabled = !source?.designer && (!valid || source !== generated);
    previewExport.textContent = source?.stages ? 'Export CNC job' : 'Export G-code';
    element('cncBackToSetup').textContent = source?.designer ? 'Back to CNC Designer' : 'PCB setup';
    if (generated && !valid) element('pcbMillingStatus').textContent = 'Preview again to include the latest board or tool settings.';
  }

  function showLive() {
    const state = liveState;
    const job = state?.job && state.job.key === jobKey ? state.job : null;
    const macro = state?.job?.key?.startsWith('macro-') ? state.job : null;
    const controlJob = job ?? macro;
    const running = Boolean(state?.job?.active);
    const locked = running || starting || Boolean(sequence);
    macros.paint(state, locked);
    ai.paint(state, locked);
    const connectionReady = state?.connected && !state.busy && !state.positionUnverified &&
      state.state === 'Idle' && activeWorkSystem() && state.work;
    const targetWorkSystem = jobWorkSystem();
    const mismatch = Boolean(targetWorkSystem && activeWorkSystem() && targetWorkSystem !== activeWorkSystem());
    const selectOffset = element('cncSelectJobOffset');
    selectOffset.hidden = !mismatch || locked;
    selectOffset.disabled = !connectionReady;
    selectOffset.textContent = targetWorkSystem ? `Select ${targetWorkSystem} for this file` : '';
    const retarget = element('cncRetargetSequence');
    retarget.hidden = !source?.stages || !mismatch || locked;
    retarget.disabled = !connectionReady;
    retarget.textContent = `Use ${activeWorkSystem() ?? 'active work offset'} for this job`;
    element('cncRunStart').disabled = locked || !source || !connectionReady || mismatch || Boolean(source.stages && !state.machine);
    const check = element('cncCheckJob');
    check.hidden = !source || Boolean(source.optical || source.stages);
    check.disabled = element('cncRunStart').disabled;
    element('cncRunPause').disabled = !controlJob?.active || controlJob.phase !== 'streaming';
    const resume = element('cncRunResume');
    resume.disabled = !controlJob?.canResume;
    resume.textContent = controlJob?.phase === 'step' ? 'Next step' : 'Resume';
    const stopButton = element('cncRunStop');
    stopButton.textContent = state?.operation ? 'Stop motion' : 'Stop';
    stopButton.disabled = !state?.connected || (!state.operation && (!running || ['stopping', 'resetting'].includes(state.job.phase)));
    const globalStop = element('stopCncAiGlobal');
    const aiMotion = state?.operation === 'ai-motion';
    const aiProgramRunning = running && state.job.key === aiProgramKey;
    globalStop.hidden = !aiMotion && !aiProgramRunning;
    globalStop.disabled = stopButton.disabled;
    element('cncLoadFile').disabled = locked;
    element('cncApplyStart').disabled = locked;
    element('cncUseLiveStart').disabled = locked || !source || !state?.work || mismatch;
    stagePicker.disabled = locked;
    play.disabled = seek.disabled = element('cncRestart').disabled = !program || locked;
    element('cncRunFile').textContent = sequence ? `Operation ${sequence.index + 1} of ${source.stages.length} · ${source.stages[sequence.index].name}`
      : source?.file ?? 'Load a program in Simulation.';
    let status = 'Connect a controller in Machine.';
    if (state?.connected) {
      status = mismatch ? `File requires ${targetWorkSystem}. Controller is using ${activeWorkSystem()}.`
        : connectionReady ? `Ready in ${activeWorkSystem()}${state.softLimits ? ' · firmware soft limits on' : ''}.` : state.positionUnverified
        ? 'Home the machine to verify its position before restarting.'
        : state.state === 'Waiting for status' ? 'Use Refresh status in Machine for a fresh position.'
          : 'Wait for Idle and a live work position.';
    }
    if (controlJob) {
      const description = { streaming: 'Running', pausing: 'Requesting feed hold', paused: 'Paused',
        step: 'Waiting for next step', stopping: 'Stopping', resetting: 'Resetting controller',
        complete: 'Complete', stopped: 'Stopped', failed: 'Failed' }[controlJob.phase];
      status = `${macro ? 'Macro · ' : ''}${description} · ${controlJob.accepted}/${controlJob.total} blocks accepted`;
      if (controlJob.message) status += ` · ${controlJob.message}`;
    }
    if (state?.operation === 'surface-scan') status = 'Probing the surface.';
    if (state?.operation === 'position-preset') status = 'Moving to the position preset.';
    if (state?.operation === 'ai-motion') status = 'Running reviewed AI motion.';
    if (sequence?.phase === 'tool-change') status = 'Waiting for the next bit and verified work Z.';
    element('cncRunStatus').textContent = status;
    const record = state?.recovery;
    const recorded = record?.checkpoint;
    const eligible = Boolean(source?.text && !source.stages && !source.optical);
    const statusText = recorded
      ? `${record.file} · ${record.workSystem} · Last verified cut line ${recorded.lastCut}${recorded.lastCutCommand ? ' (' + recorded.lastCutCommand + ')' : ''} · Retract at line ${recorded.line}${!locked && !state?.homed ? ' · Home the controller to recover.' : !locked && !eligible ? ' · Open the original job file.' : ''}`
      : controlJob?.recoveryNotice || 'No verified checkpoint saved.';
    if (element('cncRecoveryStatus').textContent !== statusText) element('cncRecoveryStatus').textContent = statusText;
    if (recorded && !locked && recoveryShown !== record.savedAt) {
      element('cncRecoveryPanel').open = true;
      recoveryShown = record.savedAt;
    }
    element('cncReviewRecovery').disabled = !recorded || !eligible || !connectionReady || !state.homed || locked;
    element('cncDiscardRecovery').disabled = !recorded || locked;
    recoveryClearance.disabled = !recoveryEnabled.checked || locked;
    recoveryEnabled.disabled = locked;
    return job;
  }

  recoveryEnabled.addEventListener('change', () => showLive());

  function updateLiveJob() {
    if (sequence && (!liveState?.connected || liveState.connectionId !== sequence.id || liveState.positionUnverified)) {
      endSequence('The multi-operation job ended when the verified connection or position was lost.');
    }
    const job = showLive();
    if (!job || !liveProgram || !scene) return;
    if (job.id !== liveJobId) {
      liveJobId = job.id;
      liveDisplay = true;
      progressFor = trackLiveProgress(liveProgram);
      scene.setProgram(liveProgram, { surface: previewSurface, outline: source?.outline });
    }
    const progress = progressFor(job, liveState.work);
    if (liveDisplay) scene.displayLive(progress, liveProgram);
    const percent = sequence ? Math.floor((sequence.index * 100 + progress.percent) / source.stages.length) : progress.percent;
    element('cncRunProgress').value = percent;
    element('cncRunPercent').textContent = `${percent}%${progress.estimated && job.active ? ' estimated' : ''}${progress.line ? ` · Line ${progress.line}` : ''}`;
    if (sequence?.phase === 'running' && !starting) {
      if (job.phase === 'complete') {
        const index = sequence.index + 1;
        if (index >= source.stages.length) endSequence();
        else {
          sequence.phase = 'tool-change';
          toolChange.open({ ...sequence, index, count: source.stages.length, stage: source.stages[index] });
          showLive();
        }
      } else if (['failed', 'stopped'].includes(job.phase)) endSequence();
    }
  }

  function endSequence(message) {
    if (sequence?.reviewToken) void command('ai-discard', { token: sequence.reviewToken }).catch(() => {});
    sequence = null;
    toolChange.close();
    if (message) element('cncRunError').textContent = message;
    showLive();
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

  function load(job, index = 0) {
    if (liveState?.job?.active || starting || sequence) throw new Error('End the live CNC job before replacing the program.');
    const [x, y, z, surface] = startInputs.map((input) => input.valueAsNumber);
    if (!Number.isFinite(surface) || Math.abs(surface) > 500) throw new Error('Enter a PCB surface Z between −500 and 500 mm.');
    const parsed = parseGcode(job.stages?.[index].text ?? job.text, { start: { x, y, z } });
    previewSurface = surface;
    const view = getScene();
    view.setProgram(parsed, { surface, outline: job.outline });
    view.displayLive(null);
    stop();
    source = job;
    stageIndex = index;
    element('cncStageField').hidden = !job.stages;
    stagePicker.replaceChildren(...(job.stages ?? []).map(({ name, bit }, i) => new Option(`${i + 1}. ${name} · ${bit}`, String(i))));
    stagePicker.value = String(index);
    jobKey = crypto.randomUUID();
    liveProgram = null;
    progressFor = null;
    liveJobId = null;
    liveDisplay = false;
    program = parsed;
    elapsed = 0;
    element('cncFileName').textContent = job.file;
    element('cncJobCheckStatus').textContent = '';
    const duration = Math.max(1, Math.ceil(parsed.seconds));
    element('cncJobSummary').textContent = `${job.stages ? `Operation ${index + 1} of ${job.stages.length} · ` : ''}${parsed.moves.length.toLocaleString()} moves · ${Math.floor(duration / 60)}m ${duration % 60}s estimated`;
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
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(readSettings(false))); } catch { /* preview still works */ }
      refreshBoard();
      output.textContent = `${job.contourCount} contours · ${job.diameter.toFixed(3)} mm cut width · ${activeSettings.spindle} RPM${warned}`;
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
      const text = await file.text();
      const job = /\.citadela-cnc$/i.test(file.name) ? readCncSequence(text, file.name) : { file: file.name, text };
      if (job.stages) { loadSequence(job); }
      else load(job);
      element('cncJobNotice').textContent = job.notice || '';
    } catch (error) {
      element('cncError').textContent = error.message;
    } finally { input.value = ''; }
  });
  stagePicker.addEventListener('change', () => {
    try { loadSequence(source, Number(stagePicker.value)); }
    catch (error) { element('cncError').textContent = error.message; }
  });
  function loadSequence(job, index = 0) {
    startInputs.forEach((field, i) => { field.value = [0, 0, job.stages[index].startZ, 0][i]; });
    load({ ...job, designer: true }, index);
    element('cncJobNotice').textContent = [job.notice, job.stages[index].notice].filter(Boolean).join(' · ');
  }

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
    try { load(source, stageIndex); }
    catch (error) { element('cncError').textContent = error.message; }
  });
  element('cncUseLiveStart').addEventListener('click', () => {
    if (!source || !liveState?.work) return;
    ['x', 'y', 'z'].forEach((axis, index) => { startInputs[index].valueAsNumber = liveState.work[axis]; });
    try { load(source, stageIndex); }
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

  async function runStage(stage, setup, state = liveState) {
    starting = true;
    stop();
    showLive();
    element('cncRunError').textContent = '';
    try {
      liveProgram = parseGcode(stage.text, { start: state.work });
      jobKey = crypto.randomUUID();
      if (source.stages) {
        stageIndex = sequence.index;
        stagePicker.value = String(stageIndex);
        program = liveProgram;
        previewSurface = 0;
      }
      if (sequence?.reviewToken) {
        aiProgramKey = jobKey;
        await command('ai-next', { token: sequence.reviewToken, key: jobKey, setup });
        ai.setActiveJob(jobKey);
      }
      else if (stage.optical) await command('start-optical-job', { key: jobKey, text: stage.text, start: state.work,
        frame: stage.optical.frame, clearance: stage.startZ, spindle: stage.optical.spindle });
      else {
        if (!setup && recoveryEnabled.checked && !recoveryClearance.checkValidity()) throw new Error('Enter a valid recovery clearance Z.');
        const confirmedFrame = state.machine && { id: state.connectionId, homeId: state.homeId,
          offset: Object.fromEntries(['x', 'y', 'z'].map((axis) => [axis, state.machine[axis] - state.work[axis]])) };
        await command('start-job', { key: jobKey, text: stage.text, start: state.work, workSystem: state.workSystem, setup, confirmedFrame,
          ...(!setup && recoveryEnabled.checked && { recovery: { clearance: recoveryClearance.valueAsNumber, file: source.file } }) });
      }
    } catch (error) {
      liveProgram = null;
      throw error;
    } finally { starting = false; updateLiveJob(); }
  }

  function aiPrograms() {
    const saved = macros.blockPrograms();
    return source ? [{ id: 'loaded', name: source.file.slice(0, 200), kind: 'file',
      stages: source.stages ?? [{ name: source.file.slice(0, 200), text: source.text }] }, ...saved] : saved;
  }

  async function runAiProgram(review) {
    const { program: selected, token } = review;
    const current = aiPrograms().find(({ id }) => id === selected.id);
    if (!current || JSON.stringify(current) !== JSON.stringify(selected)) throw new Error('The saved macro or loaded program changed. Preview it again.');
    if (starting || sequence || liveState?.job?.active) throw new Error('Finish the active CNC job first.');
    const state = liveState;
    const key = selected.kind === 'macro' ? `macro-${crypto.randomUUID()}` : crypto.randomUUID();
    aiProgramKey = key;
    starting = true;
    stop();
    showLive();
    try {
      let parsed;
      try { parsed = parseGcode(selected.stages[0].text, { start: state.work }); }
      catch (error) {
        if (selected.kind !== 'macro' || error.message !== 'The file has no XYZ moves to preview.') throw error;
      }
      const result = await command('ai-run', { token, key });
      if (!result?.started) return result;
      jobKey = key;
      liveProgram = parsed;
      if (selected.stages.length > 1) {
        stageIndex = 0;
        stagePicker.value = '0';
        program = parsed;
        previewSurface = 0;
        sequence = { id: state.connectionId, x: state.machine.x - state.work.x, y: state.machine.y - state.work.y,
          workSystem: state.workSystem, index: 0, phase: 'running', reviewToken: token };
      }
      return { ...result, key };
    } finally { starting = false; updateLiveJob(); }
  }
  async function nextOperation(setup) {
    if (!sequence || sequence.phase !== 'tool-change') throw new Error('No tool change is pending.');
    const session = sequence;
    session.index += 1;
    session.phase = 'running';
    try { await runStage(source.stages[session.index], setup); }
    catch (error) {
      if (sequence === session) { session.index -= 1; session.phase = 'tool-change'; showLive(); }
      throw error;
    }
    if (sequence === session && session.phase === 'running') toolChange.close();
  }
  element('cncRunStart').addEventListener('click', async () => {
    if (element('cncRunStart').disabled || !source) return;
    const state = liveState;
    const first = source.stages?.[0];
    const label = first ? `${source.stages.length} operations starting with ${first.name} using ${first.bit}` : source.file;
    const format = (point) => ['x', 'y', 'z'].map((axis) => `${axis.toUpperCase()} ${point[axis].toFixed(3)}`).join('  ');
    const origin = state.machine && Object.fromEntries(['x', 'y', 'z'].map((axis) => [axis, state.machine[axis] - state.work[axis]]));
    if (!window.confirm(`Run ${label} on ${state.path} in ${state.workSystem}?\n\nLive start · ${format(state.work)}` +
        (origin ? `\n${state.workSystem} zero in machine coordinates · ${format(origin)}` : '') +
        '\n\nVerify stock alignment, cutter clearance and spindle setup. The machine may move immediately.')) return;
    let setup;
    if (first) {
      const { connectionId: id, work, machine } = state;
      const x = machine.x - work.x, y = machine.y - work.y, z = machine.z - work.z;
      setup = { id, x, y, z, workSystem: state.workSystem, clearance: first.startZ };
      sequence = { id, x, y, workSystem: state.workSystem, index: 0, phase: 'running' };
    }
    try { await runStage(first ?? source, setup, state); }
    catch (error) { endSequence(error.message.replace(/^Error invoking remote method .*?: Error: /, '')); }
  });
  element('cncReviewRecovery').addEventListener('click', async () => {
    const chosen = source;
    const out = element('cncRunError');
    try {
      const review = await command('review-recovery', { text: chosen.text });
      if (source !== chosen) throw new Error('The selected file changed. Review recovery again.');
      recoveryReview = { ...review, source: chosen };
      recoveryCheck.checked = false;
      element('cncRecoverJob').disabled = true;
      const { x, y, z } = review.checkpoint.point;
      element('cncRecoveryReview').textContent = `Last verified cut line ${review.checkpoint.lastCut}${review.checkpoint.lastCutCommand ? ' (' + review.checkpoint.lastCutCommand + ')' : ''}. Resume after retract line ${review.checkpoint.line} in ${review.workSystem}. The tool will travel at Z ${review.approachZ.toFixed(3)} mm to X ${x.toFixed(3)}, Y ${y.toFixed(3)}, then return to checkpoint Z ${z.toFixed(3)}. ${review.remaining} blocks remain. An interrupted cut after the checkpoint may be repeated.`;
      out.textContent = '';
      recoveryDialog.showModal();
    } catch (error) { out.textContent = error.message.replace(/^Error invoking remote method .*?: Error: /, ''); }
  });
  recoveryCheck.addEventListener('change', () => { element('cncRecoverJob').disabled = !recoveryCheck.checked; });
  recoveryDialog.addEventListener('close', () => { if (!recoveryDialog.open) recoveryReview = null; });
  element('cncRecoverJob').addEventListener('click', async () => {
    if (!recoveryCheck.checked || !recoveryReview || recoveryReview.source !== source || starting) return;
    const { token, start } = recoveryReview;
    recoveryDialog.close();
    starting = true;
    stop();
    showLive();
    try {
      liveProgram = parseGcode(source.text, { start });
      jobKey = crypto.randomUUID();
      await command('run-recovery', { token, key: jobKey });
      element('cncRunError').textContent = '';
    } catch (error) {
      liveProgram = null;
      element('cncRunError').textContent = error.message.replace(/^Error invoking remote method .*?: Error: /, '');
    } finally { starting = false; updateLiveJob(); }
  });
  element('cncDiscardRecovery').addEventListener('click', async () => {
    if (!window.confirm('Discard the saved CNC recovery checkpoint?')) return;
    try { await command('discard-recovery'); }
    catch (error) { element('cncRunError').textContent = error.message.replace(/^Error invoking remote method .*?: Error: /, ''); }
  });
  element('cncSelectJobOffset').addEventListener('click', async () => {
    const workSystem = jobWorkSystem();
    if (!workSystem) return;
    try { await command('work-system', { workSystem }); element('cncRunError').textContent = ''; }
    catch (error) { element('cncRunError').textContent = error.message.replace(/^Error invoking remote method .*?: Error: /, ''); }
  });
  element('cncRetargetSequence').addEventListener('click', () => {
    const workSystem = activeWorkSystem();
    if (!source?.stages || !workSystem || element('cncRetargetSequence').disabled) return;
    if (!window.confirm(`Use ${workSystem} for every operation in this job? Confirm the stock is set to the ${workSystem} work zero. The job’s coordinates stay the same.`)) return;
    try { loadSequence(retargetCncSequence(source, workSystem)); element('cncRunError').textContent = ''; }
    catch (error) { element('cncRunError').textContent = error.message; }
  });
  element('cncCheckJob').addEventListener('click', async () => {
    if (!source || element('cncCheckJob').disabled) return;
    const output = element('cncRunError');
    output.textContent = '';
    const status = element('cncJobCheckStatus');
    status.textContent = '';
    try {
      const state = liveState;
      const result = await command('check-job', { key: jobKey, text: source.text, start: state.work, workSystem: state.workSystem });
      status.textContent = `Checked ${result.blocks} blocks in ${result.workSystem}. ` +
        (result.checkedTravel ? 'Within the verified travel bounds.' : result.softLimits
          ? 'Firmware soft limits are on. Home in Citadela to check the full toolpath before sending.'
          : result.softLimits === false ? 'Firmware soft limits are off.' : 'Firmware soft limit status is unavailable.');
    } catch (error) { output.textContent = error.message.replace(/^Error invoking remote method .*?: Error: /, ''); }
  });
  for (const [id, action] of [['cncRunPause', 'pause-job'], ['cncRunResume', 'resume-job'], ['cncRunStop', 'stop-job']]) {
    element(id).addEventListener('click', async () => {
      try { await command(action === 'stop-job' && liveState?.operation ? 'stop-motion' : action); element('cncRunError').textContent = ''; }
      catch (error) { element('cncRunError').textContent = error.message.replace(/^Error invoking remote method .*?: Error: /, ''); }
    });
  }
  element('stopCncAiGlobal').addEventListener('click', () => {
    openPreview();
    element('cncRunStop').click();
  });

  shapeChanged();
  showLive();
  return {
    refreshBoard,
    snapshot: () => source?.text ? { file: source.file, text: source.text, start: startInputs.map((input) => input.valueAsNumber) } : null,
    prepareProject(data) {
      if (liveState?.job?.active || starting || sequence) throw new Error('End the live CNC job before opening a project.');
      if (!data) return null;
      const start = Array.isArray(data.start) && data.start.length === 4 && data.start.every((value) => Number.isFinite(value) && Math.abs(value) <= 500)
        ? data.start : [0, 0, 0, 0];
      if (typeof data.text !== 'string' || data.text.length > 8_000_000) throw new Error('Invalid project G-code.');
      parseGcode(data.text, { start: { x: start[0], y: start[1], z: start[2] } });
      return { file: typeof data.file === 'string' ? data.file.slice(0, 120) : 'program.nc', text: data.text, start };
    },
    loadProject(data) {
      if (data) {
        startInputs.forEach((field, index) => { field.value = data.start[index]; });
        load(data);
        return;
      }
      stop(); source = null; program = null; liveProgram = null; jobKey = null; progressFor = null;
      scene?.setProgram(null, { surface: 0 });
      element('cncFileName').textContent = 'No G-code loaded';
      element('cncJobSummary').textContent = '';
      element('cncStageField').hidden = true;
      seek.disabled = play.disabled = element('cncRestart').disabled = true;
      paint();
    },
    readMillingSettings: readSettings,
    activeWorkSystem,
    isDesignerJob: () => Boolean(source?.designer),
    inspectionSource() {
      return source && program ? { file: source.file, program, surface: previewSurface, outline: source.outline } : null;
    },
    previewOptical(job) {
      startInputs.forEach((field, index) => { field.value = [job.start.x, job.start.y, job.startZ, job.surface][index]; });
      load(job);
      element('cncJobNotice').textContent = job.notice;
      openPreview();
      element('cncSimulationTab').click();
    },
    previewDesign(job) {
      if (job.stages) { loadSequence(job); openPreview(); element('cncSimulationTab').click(); return; }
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
    dispose() { stop(); toolChange.close(); machine.dispose(); scene?.dispose(); },
  };
}
