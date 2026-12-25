const errorText = (error) => String(error?.message ?? error).replace(/^Error invoking remote method .*?: Error: /, '');

export function createCncToolChange({ command, getState, continueJob, endJob }) {
  const field = (name) => document.getElementById(`cncToolChange${name}`);
  const dialog = document.getElementById('cncToolChange');
  const height = field('Height'), step = field('Step'), feed = field('Feed');
  const next = field('Continue'), note = field('Status'), error = field('Error');
  const probe = field('ProbeForm');
  const key = 'citadela-cnc-tool-probe';
  let task;
  let touch;
  let pending = false;
  let probing = false;

  function idle(state) {
    return state?.connected && !state.busy && !state.job?.active && !state.positionUnverified &&
      state.state === 'Idle' && state.workSystem === task?.workSystem && state.work && state.machine &&
      state.connectionId === task?.id && !(state.spindle > 0);
  }
  function fixtureMatches(state) {
    return idle(state) && Math.abs(state.machine.x - state.work.x - task.x) <= .005 &&
      Math.abs(state.machine.y - state.work.y - task.y) <= .005;
  }
  function update() {
    if (!task) return;
    const state = getState();
    const ready = Boolean(idle(state)) && !pending;
    const fixture = fixtureMatches(state);
    field('ZLabel').textContent = `${task.workSystem} work Z`;
    field('Z').value = state?.work && state.workSystem === task.workSystem ? `${state.work.z.toFixed(3)} mm` : '—';
    field('Set').disabled = !(ready && fixture);
    field('Probe').disabled = !(ready && fixture) || Boolean(state?.probeTriggered);
    field('ProbeStop').disabled = state?.operation !== 'tool-probe';
    field('ProbeInput').textContent = `Probe input · ${state?.probeTriggered === true ? 'triggered' : state?.probeTriggered === false ? 'open' : 'unavailable'}`;
    for (const input of probe.querySelectorAll('input')) input.disabled = probing;
    field('Up').disabled = field('Down').disabled = !ready || !fixture;
    field('CancelJog').disabled = !state?.connected || (state.state !== 'Jog' && !pending);
    field('Refresh').disabled = !state?.connected;
    field('End').disabled = pending;
    if (touch?.acknowledged && !touch.verified && fixture &&
      Math.abs(state.machine.z - touch.machineZ) <= .005 && Math.abs(state.work.z - touch.height) <= .005) {
      touch.offset = state.machine.z - state.work.z;
      touch.verified = true;
    }
    const referenced = fixture && touch?.verified && Math.abs(state.machine.z - state.work.z - touch.offset) <= .005;
    next.disabled = !(ready && referenced && state.work.z + .0005 >= task.stage.startZ);
    note.textContent = probing ? 'Probing and retracting…' : pending ? 'Waiting for the controller…'
      : !idle(state) ? `Waiting for an idle ${task.workSystem} position and stopped spindle.`
        : !fixture ? `${task.workSystem} XY origin changed. Restore it or end this job.`
          : touch && !touch.verified ? 'Waiting for the controller to report the new work Z.'
            : referenced && touch.probed && state.work.z + .0005 >= task.stage.startZ ? 'Work Z set and bit retracted. Remove the probe plate and lead before continuing.'
              : referenced ? `Work Z set. Retract to at least Z ${task.stage.startZ} mm before continuing.`
                : 'Jog to the touch-off point or use the automatic touch probe.';
  }
  async function act(action, data) {
    try { await command(action, data); }
    catch (failure) { error.textContent = errorText(failure); return false; }
    return true;
  }
  async function jog(sign) {
    if (!task || !fixtureMatches(getState()) || pending || !step.reportValidity() || !feed.reportValidity()) return;
    error.textContent = '';
    pending = true;
    update();
    await act('jog', { mode: 'step', axis: 'z', distance: sign * step.valueAsNumber, feed: feed.valueAsNumber });
    pending = false;
    update();
  }
  field('Up').addEventListener('click', () => jog(1));
  field('Down').addEventListener('click', () => jog(-1));
  field('Refresh').addEventListener('click', () => act('status'));
  field('CancelJog').addEventListener('click', () => act('cancel-jog'));
  field('ProbeStop').addEventListener('click', () => act('stop-motion'));
  height.addEventListener('input', () => { touch = null; update(); });
  field('Set').addEventListener('click', async () => {
    const state = getState();
    if (!task || !fixtureMatches(state) || pending || !height.reportValidity()) return;
    error.textContent = '';
    const value = height.valueAsNumber;
    const confirmation = { height: value, machineZ: state.machine.z, acknowledged: false, verified: false };
    touch = confirmation;
    pending = true;
    update();
    const ok = await act('tool-touch-off', { id: task.id, workSystem: task.workSystem, height: value, machineZ: state.machine.z });
    if (touch === confirmation) {
      if (ok) touch.acknowledged = true;
      else touch = null;
    }
    pending = false;
    update();
  });
  probe.addEventListener('submit', async (event) => {
    event.preventDefault();
    const state = getState();
    if (!task || !fixtureMatches(state) || pending || field('Probe').disabled) return;
    const { id, x, y, stage, workSystem } = task;
    const values = Object.fromEntries([...new FormData(probe)].map(([name, value]) => [name, Number(value)]));
    if (!window.confirm(`Probe down up to ${values.travel} mm in ${workSystem}. Verify the spindle is stopped and the touch plate is directly below the bit.`)) return;
    const fast = feed.valueAsNumber;
    if (!feed.reportValidity()) return;
    error.textContent = '';
    touch = null;
    pending = probing = true;
    update();
    try { localStorage.setItem(key, JSON.stringify(values)); } catch { /* use initial values next time */ }
    try {
      const { offset } = await command('tool-probe', { ...values, id, x, y, workSystem, fast,
        limit: state.work.z - values.travel, clearance: stage.startZ });
      if (task?.id === id) touch = { offset, verified: true, probed: true };
    } catch (failure) { error.textContent = errorText(failure); }
    finally { pending = probing = false; update(); }
  });
  next.addEventListener('click', async () => {
    update();
    if (!task || next.disabled || pending) return;
    if (touch.probed && !window.confirm('Confirm that the touch probe plate and lead have been removed from the work area.')) return;
    pending = true;
    error.textContent = '';
    const { id, x, y, stage, workSystem } = task;
    const setup = { id, x, y, z: touch.offset, workSystem, clearance: stage.startZ };
    update();
    try { await continueJob(setup); }
    catch (failure) { error.textContent = errorText(failure); }
    finally { pending = false; update(); }
  });
  field('End').addEventListener('click', () => {
    if (!pending) endJob();
  });
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    if (!pending && getState()?.state === 'Jog') void act('cancel-jog');
  });
  return {
    update,
    open(info) {
      task = { ...info, workSystem: info.workSystem ?? 'G54' };
      touch = null;
      pending = false;
      probing = false;
      height.value = '0';
      step.value = document.getElementById('cncJogZStep').value;
      feed.value = document.getElementById('cncJogZFeed').value;
      try {
        const values = JSON.parse(localStorage.getItem(key) || '{}');
        for (const name of ['thickness', 'travel', 'feed']) {
          if (Number.isFinite(values[name])) probe.elements[name].value = values[name];
        }
        probe.elements.safe.value = Math.max(5, info.stage.startZ, probe.elements.thickness.valueAsNumber + 1, values.safe || 0);
      } catch { probe.elements.safe.value = Math.max(5, info.stage.startZ); }
      error.textContent = '';
      field('Operation').textContent = `Operation ${info.index + 1} of ${info.count} · ${info.stage.name}`;
      field('Bit').textContent = info.stage.bit;
      update();
      if (!dialog.open) dialog.showModal();
    },
    close() {
      task = null;
      touch = null;
      if (dialog.open) dialog.close();
    },
  };
}
