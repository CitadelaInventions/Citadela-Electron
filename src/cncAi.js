import { addAdvancedValues } from './cncFormControls.js';

export function createCncAi({ command, showPath, getPrograms, runProgram }) {
  const field = (name) => document.getElementById(`cncAi${name}`);
  const form = field('Form');
  const error = field('Error');
  const answer = field('Answer');
  const code = field('Gcode');
  let live;
  let locked = false;
  let waiting = false;
  let running = false;
  let review;
  let runningKey;
  let lastPhase;
  let shownProgram;
  const stage = field('Stage');
  const programText = field('ProgramText');
  const advanced = addAdvancedValues(form, ['safe', 'xyFeed', 'zFeed']);
  const edited = new Set();
  form.addEventListener('input', ({ target }) => { if (target.name && target.name !== 'prompt') edited.add(target.name); });

  function log(message) {
    field('Activity').hidden = false;
    const item = document.createElement('li');
    item.textContent = message;
    field('ActivityLog').append(item);
  }

  function clearPlan() {
    review = null;
    code.textContent = '';
    code.hidden = true;
    field('ProgramReview').hidden = true;
    programText.value = '';
    shownProgram = null;
    showPath(null);
  }
  function paint(state, unavailable) {
    live = state;
    locked = unavailable;
    const connected = Boolean(state?.connected);
    const idle = connected && !state.busy && state.state === 'Idle';
    const homed = Boolean(connected && state.homed && !state.positionUnverified);
    const workSystem = state?.workSystem;
    field('SafeLabel').textContent = `Safe ${workSystem ?? 'work'} Z (mm)`;
    if (state?.work && state.workArea?.z && !edited.has('safe') && !advanced.open && !waiting && !running) {
      const auto = Math.min(state.workArea.z.max, Math.max(state.work.z, state.workArea.z.min, 5));
      form.elements.safe.value = auto.toFixed(3);
    }
    const ready = homed && idle && /^G5[4-9]$/.test(workSystem ?? '') && state.work && state.machine && state.workArea?.z &&
      state.spindle === 0 && !state.probeTriggered && !locked;
    field('Homing').textContent = !connected ? 'Connect the controller in Machine.'
      : !homed ? 'Homing required.' : ready ? `Homing verified · ${workSystem} ready.`
        : state.spindle !== 0 || state.probeTriggered ? 'Homing verified · stop the spindle and release the probe.'
          : 'Homing verified · waiting for an idle fixture and valid travel bounds.';
    field('Home').disabled = unavailable || waiting || running || !connected || state.busy || !['Idle', 'Alarm'].includes(state.state);
    field('Refresh').disabled = !connected;
    if (review && !running && (!homed || review.connectionId !== state.connectionId || review.homeId !== state.homeId || review.workSystem !== workSystem ||
      (state.work && ['x', 'y', 'z'].some((axis) => Math.abs(state.work[axis] - review.start[axis]) > .005)))) {
      clearPlan();
      answer.textContent = 'The machine setup changed. Preview a new plan.';
    }
    field('Prepare').disabled = !ready || waiting || running;
    field('Run').disabled = !review || !ready || waiting || running;
    const job = runningKey && state?.job?.key === runningKey ? state.job : null;
    field('Stop').disabled = state?.operation !== 'ai-motion' && (!job?.active || ['stopping', 'resetting'].includes(job.phase));
    if (job?.phase && job.phase !== lastPhase) {
      lastPhase = job.phase;
      const label = { streaming: 'Sending reviewed G-code', pausing: 'Requesting feed hold', paused: 'Feed held', step: 'Waiting for next step',
        stopping: 'Stopping the controller', resetting: 'Clearing the controller queue', complete: 'Controller confirmed the operation is complete',
        stopped: 'Controller stopped', failed: 'The controller reported a fault' }[job.phase];
      log(`${label}${job.message ? ` · ${job.message}` : ''}.`);
    }
  }
  async function act(action, request) {
    error.textContent = '';
    try { return await command(action, request); }
    catch (failure) { error.textContent = failure.message.replace(/^Error invoking remote method .*?: Error: /, ''); return null; }
  }
  field('Home').addEventListener('click', () => {
    clearPlan();
    if (window.confirm('Start the homing cycle? The machine will move.')) void act('home');
  });
  field('Refresh').addEventListener('click', () => act('status'));
  field('Stop').addEventListener('click', () => act(live?.operation === 'ai-motion' ? 'stop-motion' : 'stop-job'));
  function showStage() { programText.value = shownProgram?.stages[Number(stage.value)]?.text ?? ''; }
  stage.addEventListener('change', showStage);
  form.addEventListener('input', () => {
    if (!review) return;
    clearPlan();
    answer.textContent = '';
    paint(live, locked);
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (field('Prepare').disabled) return;
    const request = Object.fromEntries(new FormData(form));
    const { prompt, safe, xyFeed, zFeed } = request;
    const { connectionId, homeId, workSystem } = live;
    const programs = getPrograms();
    clearPlan();
    waiting = true;
    runningKey = lastPhase = null;
    field('ActivityLog').replaceChildren();
    log(`Verified homing and idle ${workSystem} at X ${live.work.x.toFixed(3)}, Y ${live.work.y.toFixed(3)}, Z ${live.work.z.toFixed(3)} mm.`);
    log(`Asked Qwen 4B to interpret the request with ${programs.length} available program${programs.length === 1 ? '' : 's'} and the homed workspace.`);
    answer.textContent = 'Qwen 4B is preparing a preview…';
    paint(live, locked);
    const result = await act('ai-prepare', { prompt, safe: Number(safe), xyFeed: Number(xyFeed), zFeed: Number(zFeed), programs });
    waiting = false;
    answer.textContent = result?.answer || '';
    if (result?.answer) log(`Model interpretation · ${result.answer}`);
    if (!result && error.textContent) log(error.textContent);
    if (result?.token && Object.entries(request).every(([name, value]) => form.elements[name].value === value)) {
      review = { ...result, connectionId, homeId, workSystem };
      for (const check of result.checks ?? []) log(check);
      log('Waiting for operator confirmation.');
      if (result.program) {
        shownProgram = result.program;
        field('ProgramReview').hidden = false;
        stage.replaceChildren(...result.program.stages.map((operation, index) =>
          new Option(`${index + 1} · ${operation.name}${operation.bit ? ` · ${operation.bit}` : ''}`, index)));
        showStage();
      } else {
        code.textContent = result.gcode;
        code.hidden = false;
      }
      if (result.path.length) showPath([result.start, ...result.path]);
    }
    paint(live, locked);
  });
  field('Run').addEventListener('click', async () => {
    if (field('Run').disabled) return;
    running = true;
    const currentReview = review;
    paint(live, locked);
    let result;
    log('Opened the confirmation for the reviewed commands.');
    try { result = currentReview.program ? await runProgram(currentReview) : await act('ai-run', { token: currentReview.token }); }
    catch (failure) { error.textContent = failure.message.replace(/^Error invoking remote method .*?: Error: /, ''); }
    running = false;
    if (result?.started) { runningKey = result.key; review = null; }
    else clearPlan();
    answer.textContent = result?.canceled ? 'Motion canceled.' : result?.position
      ? `Complete · ${live?.workSystem ?? 'Work'} X ${result.position.x.toFixed(3)} · Y ${result.position.y.toFixed(3)} · Z ${result.position.z.toFixed(3)} mm`
      : result?.started ? `Reviewed ${currentReview.program.name} · see live progress above.` : '';
    if (answer.textContent) log(answer.textContent);
    else if (error.textContent) log(error.textContent);
    paint(live, locked);
  });
  paint(null, false);
  return { paint, setActiveJob(key) { runningKey = key; lastPhase = null; }, showSources() {
    const programs = getPrograms();
    const loaded = programs.find(({ kind }) => kind === 'file');
    const macros = programs.filter(({ kind }) => kind === 'macro').map(({ name }) => name);
    field('Sources').textContent = [loaded ? `Loaded · ${loaded.name}` : 'Load a file in Simulation to run it here.',
      macros.length ? `Block macros · ${macros.join(', ')}` : 'Create block macros in Options.'].join(' · ');
  } };
}
