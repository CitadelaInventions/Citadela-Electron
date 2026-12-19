export function createCncManualControls(act) {
  const field = (name) => document.getElementById(`cnc${name}`);
  const presets = field('PositionPresets');
  const rpm = field('SpindleRpm');
  const override = field('SpindleOverride');
  let live;
  let priorLimit;
  let overrideEdited = false;
  let updatingOverride = false;

  function paint(state) {
    live = state;
    const idle = state.connected && !state.busy && state.state === 'Idle';
    const ready = idle && state.workSystem === 'G54' && state.work && !state.positionUnverified;
    field('MinPos').disabled = field('MaxPos').disabled = !ready || !state.workArea?.z || state.spindle > 0;
    field('MachineStopMotion').hidden = !state.operation;
    const settings = new Map(state.settings);
    const min = Math.max(1, Math.ceil(Number(settings.get('31') ?? 0)));
    const max = Math.floor(Number(settings.get('30')));
    const valid = max >= min && Number(settings.get('32')) !== 1;
    if (valid && priorLimit !== `${min}:${max}`) {
      rpm.min = min;
      rpm.max = max;
      rpm.value = state.spindle > 0 ? state.spindle : Math.round((min + max) / 2);
      priorLimit = `${min}:${max}`;
    }
    rpm.disabled = !valid;
    field('SpindleCommandValue').textContent = valid ? `${rpm.value} rpm` : '—';
    field('SpindleOff').disabled = !idle;
    field('SpindleSet').disabled = !valid || !idle;
    const available = state.connected && !state.operation && ['Idle', 'Run', 'Hold'].includes(state.state) && Number.isFinite(state.spindleOverride);
    if (available && !overrideEdited && !updatingOverride) override.value = state.spindleOverride;
    override.disabled = !available || updatingOverride;
    field('SpindleOverrideSet').disabled = override.disabled || Number(override.value) === state.spindleOverride;
    field('SpindleOverrideValue').textContent = available
      ? `${override.value}% · live ${state.spindleOverride}%` : '—';
  }

  const storage = 'citadela-cnc-presets';
  try {
    const saved = JSON.parse(localStorage.getItem(storage) || '{}');
    for (const name of ['min', 'max', 'safe']) {
      if (typeof saved[name] === 'string') presets.elements[name].value = saved[name];
    }
  } catch { /* use initial values */ }
  presets.addEventListener('change', () => {
    try { localStorage.setItem(storage, JSON.stringify(Object.fromEntries(new FormData(presets)))); }
    catch { /* keep the session values */ }
  });
  presets.addEventListener('submit', (event) => {
    event.preventDefault();
    const name = event.submitter?.value;
    if (!['min', 'max'].includes(name) || event.submitter.disabled) return;
    const field = presets.elements[name];
    const values = field.value.trim().split(/\s*,\s*|\s+/);
    if (values.length !== 3 || !values.every((value) => /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value) && Number.isFinite(Number(value)))) {
      field.setCustomValidity('Enter X, Y, Z as three numbers, for example 0, 0, 0.');
      field.reportValidity();
      return;
    }
    const [x, y, z] = values.map(Number);
    if (!presets.elements.safe.reportValidity()) return;
    const safe = presets.elements.safe.valueAsNumber;
    const feed = Number(document.getElementById('cncJogZFeed').value);
    const fast = Number(document.getElementById('cncJogXyFeed').value);
    if (window.confirm(`Move to G54 X ${x}, Y ${y}, Z ${z} mm via Z ${Math.max(live.work.z, safe)} mm?`)) {
      void act('position-preset', { target: { x, y, z }, safe, fast, feed });
    }
  });
  for (const name of ['min', 'max']) presets.elements[name].addEventListener('input', (event) => event.target.setCustomValidity(''));
  field('MachineStopMotion').addEventListener('click', () => act('stop-motion'));
  rpm.addEventListener('input', () => paint(live));
  field('SpindleOff').addEventListener('click', () => act('spindle', { mode: 'off' }));
  field('SpindleSet').addEventListener('click', () => {
    const mode = field('SpindleDirection').value;
    const speed = rpm.valueAsNumber;
    if (window.confirm(`Run the spindle ${mode === 'cw' ? 'clockwise' : 'counterclockwise'} at ${speed} rpm?`)) {
      void act('spindle', { mode, rpm: speed });
    }
  });
  override.addEventListener('input', () => { overrideEdited = true; paint(live); });
  field('SpindleOverrideSet').addEventListener('click', async () => {
    updatingOverride = true;
    paint(live);
    try { await act('spindle-override', { percent: override.valueAsNumber }); }
    finally { updatingOverride = overrideEdited = false; paint(live); }
  });
  return { paint };
}
