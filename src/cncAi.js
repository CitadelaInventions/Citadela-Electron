export function createCncAi({ command, showPath }) {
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

  function clearPlan() {
    review = null;
    code.textContent = '';
    code.hidden = true;
    showPath(null);
  }
  function paint(state, unavailable) {
    live = state;
    locked = unavailable;
    const connected = Boolean(state?.connected);
    const idle = connected && !state.busy && state.state === 'Idle';
    const homed = Boolean(connected && state.homed && !state.positionUnverified);
    const ready = homed && idle && state.workSystem === 'G54' && state.work && state.machine && state.workArea?.z &&
      state.spindle === 0 && !state.probeTriggered && !locked;
    field('Homing').textContent = !connected ? 'Connect the controller in Machine.'
      : !homed ? 'Homing required.' : ready ? 'Homing verified · G54 ready.'
        : state.spindle !== 0 || state.probeTriggered ? 'Homing verified · stop the spindle and release the probe.'
          : 'Homing verified · waiting for idle G54 and valid travel bounds.';
    field('Home').disabled = unavailable || waiting || running || !connected || state.busy || !['Idle', 'Alarm'].includes(state.state);
    field('Refresh').disabled = !connected;
    if (review && !running && (!homed || review.connectionId !== state.connectionId || review.homeId !== state.homeId ||
      (state.work && ['x', 'y', 'z'].some((axis) => Math.abs(state.work[axis] - review.start[axis]) > .005)))) {
      clearPlan();
      answer.textContent = 'The machine setup changed. Preview a new plan.';
    }
    field('Prepare').disabled = !ready || waiting || running;
    field('Run').disabled = !review || !ready || waiting || running;
    field('Stop').disabled = state?.operation !== 'ai-motion';
    for (const input of form.querySelectorAll('input, textarea')) input.disabled = waiting || running;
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
  field('Stop').addEventListener('click', () => act('stop-motion'));
  form.addEventListener('input', () => {
    if (!review) return;
    clearPlan();
    answer.textContent = '';
    paint(live, locked);
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (field('Prepare').disabled) return;
    const { prompt, safe, xyFeed, zFeed } = Object.fromEntries(new FormData(form));
    const { connectionId, homeId } = live;
    clearPlan();
    waiting = true;
    answer.textContent = 'Qwen 4B is preparing a preview…';
    paint(live, locked);
    const result = await act('ai-prepare', { prompt, safe: Number(safe), xyFeed: Number(xyFeed), zFeed: Number(zFeed) });
    waiting = false;
    answer.textContent = result?.answer || '';
    if (result?.token) {
      review = { ...result, connectionId, homeId };
      code.textContent = result.gcode;
      code.hidden = false;
      showPath([result.start, ...result.path]);
    }
    paint(live, locked);
  });
  field('Run').addEventListener('click', async () => {
    if (field('Run').disabled) return;
    running = true;
    const token = review.token;
    paint(live, locked);
    const result = await act('ai-run', { token });
    running = false;
    clearPlan();
    answer.textContent = result?.canceled ? 'Motion canceled.' : result?.position
      ? `Complete · G54 X ${result.position.x.toFixed(3)} · Y ${result.position.y.toFixed(3)} · Z ${result.position.z.toFixed(3)} mm` : '';
    paint(live, locked);
  });
  paint(null, false);
  return { paint };
}
