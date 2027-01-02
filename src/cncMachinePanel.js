import { createCncManualControls } from './cncManualControls.js';

const formatAxes = (point) => point
  ? `X ${point.x.toFixed(3)}   Y ${point.y.toFixed(3)}   Z ${point.z.toFixed(3)}` : 'XYZ —';

const JOG_KEYS = new Map([
  ['ArrowLeft', 'x-'], ['ArrowRight', 'x+'], ['ArrowDown', 'y-'], ['ArrowUp', 'y+'],
  ['PageDown', 'z-'], ['PageUp', 'z+'],
]);

const SETTING_NAMES = {
  10: 'Status report', 13: 'Report inches', 20: 'Soft limits', 21: 'Hard limits',
  22: 'Homing cycle', 23: 'Homing direction', 24: 'Homing feed', 25: 'Homing seek',
  27: 'Homing pull-off', 30: 'Max spindle speed', 100: 'X steps/mm', 101: 'Y steps/mm',
  102: 'Z steps/mm', 110: 'X max feed', 111: 'Y max feed', 112: 'Z max feed',
  130: 'X travel', 131: 'Y travel', 132: 'Z travel',
};

export function createCncMachinePanel({ onLiveState, onSurfaceSample, onTab, getSurface, getSender }) {
  const node = (id) => document.getElementById(id);
  const api = window.cncMachine;
  const port = node('cncMachinePort');
  const baud = node('cncBaud');
  const firmware = node('cncFirmware');
  const connect = node('cncConnect');
  const refresh = node('cncRefreshPorts');
  const errorOutput = node('cncMachineError');
  const settings = node('cncSetting');
  const settingValue = node('cncSettingValue');
  const log = node('cncConsoleLog');
  const menu = node('cncContextMenu');
  const jogHere = node('cncJogHere');
  const machinePanel = node('cncMachinePanel');
  const keyboardJog = node('cncKeyboardJog');
  const activeWorkSystem = node('cncActiveWorkSystem');
  const isWorkSystem = (value) => /^G5[4-9]$/.test(value ?? '');
  const jogButtons = [...machinePanel.querySelectorAll('[data-jog]')];
  const jogFields = { xy: { step: node('cncJogXyStep'), feed: node('cncJogXyFeed') },
    z: { step: node('cncJogZStep'), feed: node('cncJogZFeed') } };
  const lines = [];
  let live = { connected: false, state: 'Disconnected', settings: [] };
  let switching = false;
  let settingsKey = '';
  let target;
  let visible = false;
  let keyboardArmed = false;
  let stepPending = false;
  const manual = createCncManualControls(act);

  for (const fields of Object.values(jogFields)) for (const input of Object.values(fields)) {
    const key = `citadela.${input.id}`;
    try {
      input.value = localStorage.getItem(key) ?? input.defaultValue;
      if (input === fields.feed && Number.isFinite(input.valueAsNumber)) input.valueAsNumber = Math.round(input.valueAsNumber);
      if (!input.checkValidity()) input.value = input.defaultValue;
    } catch { input.value = input.defaultValue; }
    input.addEventListener('change', () => {
      if (!input.checkValidity()) return;
      try { localStorage.setItem(key, input.value); } catch { /* Jog settings remain editable. */ }
    });
    if (input === fields.feed) input.addEventListener('input', paintJog);
  }

  function showError(error) {
    errorOutput.textContent = String(error?.message ?? error).replace(/^Error invoking remote method .*?: Error: /, '');
  }

  async function send(action, request) {
    if (!api) throw new Error('Use Citadela Electron to open a local serial port.');
    return api.command(action, request);
  }

  async function act(action, request) {
    errorOutput.textContent = '';
    try { return await send(action, request); }
    catch (error) { showError(error); }
  }

  function refreshSettingValue() {
    settingValue.value = live.settings.find(([id]) => id === settings.value)?.[1] ?? '';
  }

  function jogClearance() {
    const height = node('cncJogClearance').valueAsNumber;
    const surface = getSurface();
    return Number.isFinite(surface) && height >= .1 && height <= 100 ? surface + height : NaN;
  }

  function currentJogBlock() {
    if (!live.connected) return 'Connect a CNC controller to jog.';
    if (live.state !== 'Idle' || live.busy) return 'Wait for Idle before jogging.';
    if (live.positionUnverified || (live.softLimits !== null && (!live.homed || !live.workArea))) {
      return 'Home the machine to verify the jogging limits.';
    }
    if (!isWorkSystem(live.workSystem) || !live.work) return 'Workspace jogging requires a live work position.';
    const minimumZ = jogClearance();
    if (!Number.isFinite(minimumZ)) return 'Enter a valid surface Z and clearance.';
    if (live.work.z + .0005 < minimumZ) return `Raise Z to at least ${minimumZ.toFixed(3)} mm before jogging in XY.`;
    return '';
  }

  function canStep() {
    return live.connected && !live.busy && !live.job?.active && live.state === 'Idle' && !stepPending &&
      !live.positionUnverified && (live.softLimits === null || Boolean(live.homed && live.workArea && live.work));
  }

  function paintJog() {
    const ready = canStep();
    for (const button of jogButtons) {
      button.disabled = !ready || !(jogFields[button.dataset.jog.startsWith('z') ? 'z' : 'xy'].feed.valueAsNumber > 0);
    }
    keyboardJog.disabled = !keyboardArmed && (!ready || !visible || machinePanel.hidden);
    keyboardJog.setAttribute('aria-pressed', String(keyboardArmed));
    keyboardJog.title = keyboardArmed ? 'Turn off keyboard jogging' : 'Turn on keyboard jogging';
    node('cncJogKeys').hidden = !keyboardArmed;
  }

  function disarmKeyboard() {
    if (!keyboardArmed) return;
    keyboardArmed = false;
    paintJog();
  }

  async function step(direction) {
    if (!visible || machinePanel.hidden || !canStep()) return;
    const axis = direction[0];
    const fields = jogFields[axis === 'z' ? 'z' : 'xy'];
    if (!fields.step.reportValidity() || !fields.feed.reportValidity() || fields.feed.valueAsNumber <= 0) return;
    stepPending = true;
    paintJog();
    try {
      await act('jog', { mode: 'step', axis,
        distance: fields.step.valueAsNumber * (direction.endsWith('+') ? 1 : -1),
        feed: fields.feed.valueAsNumber });
    } finally {
      stepPending = false;
      paintJog();
    }
  }

  function keyboardStep(event) {
    if (!keyboardArmed || !visible || machinePanel.hidden || !menu.hidden || event.defaultPrevented ||
      event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
      document.querySelector('dialog[open]') ||
      event.target.closest?.('input, textarea, select, [contenteditable], [role="textbox"]')) return;
    const direction = JOG_KEYS.get(event.key);
    if (!direction && event.key !== 'Escape') return;
    event.preventDefault();
    if (event.repeat) return;
    if (direction) void step(direction);
    else {
      disarmKeyboard();
      if (stepPending || live.state === 'Jog') void act('cancel-jog');
    }
  }

  function paint() {
    const rates = new Map(live.settings);
    const maximum = (...ids) => {
      const values = ids.map((id) => Number(rates.get(id))).filter((value) => Number.isFinite(value) && value > 0);
      return values.length ? Math.floor(Math.min(...values)) : 5000;
    };
    for (const [field, max] of [[jogFields.xy.feed, maximum('110', '111')], [jogFields.z.feed, maximum('112')]]) {
      if (+field.max === max) continue;
      field.max = max;
      if (field.valueAsNumber > max) field.valueAsNumber = max;
    }
    const options = getSender();
    const tcp = options.driver === 'tcp';
    const job = live.job?.active;
    const idle = live.connected && !live.busy && live.state === 'Idle';
    const idleOrAlarm = idle || (live.connected && !live.busy && live.state === 'Alarm');
    connect.textContent = live.connected ? 'Disconnect' : 'Connect';
    connect.disabled = switching || job || Boolean(live.operation) || (!live.connected && !(tcp ? options.host : port.value));
    refresh.disabled = switching || live.connected || tcp;
    refresh.hidden = tcp;
    node('cncMachineDeviceField').hidden = tcp;
    node('cncMachineBaudField').hidden = tcp;
    node('cncMachineEndpoint').hidden = !tcp;
    node('cncMachineEndpoint').textContent = options.host
      ? `Network · ${options.host}:${options.networkPort}` : 'Set the controller address in Options → Sender Options.';
    node('cncRefreshStatus').disabled = !live.connected;
    for (const field of [port, baud, firmware]) field.disabled = live.connected || switching;
    node('cncHome').disabled = !idleOrAlarm;
    node('cncHold').disabled = !live.connected || job || Boolean(live.operation);
    node('cncResume').disabled = !live.connected || job || live.state !== 'Hold';
    node('cncCancelJog').disabled = !live.connected || job || Boolean(live.operation);
    activeWorkSystem.disabled = !idle || !isWorkSystem(live.workSystem);
    if (activeWorkSystem.value !== live.workSystem) activeWorkSystem.value = isWorkSystem(live.workSystem) ? live.workSystem : '';
    node('cncZeroWork').disabled = !idle || !isWorkSystem(live.workSystem) || !live.work;
    node('cncZeroWork').textContent = live.workSystem ? `Set ${live.workSystem} zero` : 'Set work zero';
    node('cncReadSettings').disabled = !idleOrAlarm;
    node('cncWriteSetting').disabled = !idle || !settings.value;
    node('cncConsoleSend').disabled = !idleOrAlarm && !(live.connected && !live.busy && live.state === 'Check');
    if (!live.connected || job || ['Alarm', 'Door', 'Estop', 'Connection error'].includes(live.state)) disarmKeyboard();
    paintJog();
    node('cncMachineState').textContent = live.connected
      ? `${live.path} · ${live.state}${live.workSystem ? ` · ${live.workSystem}` : ''}${live.identity ? ` · ${live.identity}` : ''}`
      : 'Disconnected';
    node('cncMachineCoordinates').textContent = `Machine · ${formatAxes(live.machine)}`;
    const sizes = live.travel && ['x', 'y', 'z'].map((axis) => live.travel[axis]);
    node('cncSoftLimitState').textContent = `Firmware soft limits ($20) · ${live.softLimits == null ? '—' : live.softLimits ? 'On' : 'Off'}` +
      (sizes?.every(Number.isFinite) ? ` · XYZ travel ${sizes.join(' × ')} mm` : '') +
      (live.homed && live.workArea ? ' · Citadela jog bounds active.'
        : live.connected ? ' · Home in Citadela to enable bounded jogging.' : '');
    const activePosition = live.work ?? live.machine;
    for (const axis of ['x', 'y', 'z']) node(`cncDro-${axis}`).textContent = activePosition?.[axis].toFixed(3) ?? '—';
    const frame = live.work ? (live.workSystem || 'Work') : live.machine ? 'Machine' : 'Live machine';
    node('cncDroFrame').textContent = `${frame} · mm`;
    node('cncDroMachine').textContent = formatAxes(live.machine);
    node('cncDroWork').textContent = formatAxes(live.work);
    node('cncDroFeed').textContent = Number.isFinite(live.feed) ? `${live.feed.toFixed(1)} mm/min` : '—';
    node('cncDroSpindle').textContent = Number.isFinite(live.spindle) ? `${live.spindle.toFixed(0)} rpm` : '—';
    if (live.workArea || !live.homed) node('cncTravelLegend').hidden = !live.workArea;
    const block = currentJogBlock();
    jogHere.disabled = Boolean(block);
    jogHere.title = block;
    manual.paint(live);
    if (live.fault) showError(live.fault);
  }

  function event(message) {
    if (message.type === 'surface-sample') { onSurfaceSample(message); return; }
    if (message.type === 'console') {
      lines.push(message.message);
      if (lines.length > 200) lines.shift();
      const follow = log.scrollHeight - log.clientHeight - log.scrollTop < 24;
      log.textContent = lines.join('\n');
      if (follow) log.scrollTop = log.scrollHeight;
      return;
    }
    if (message.type !== 'state') return;
    live = message;
    const key = JSON.stringify(live.settings);
    if (key !== settingsKey) {
      settingsKey = key;
      const selected = settings.value;
      settings.replaceChildren(...live.settings.map(([id]) =>
        new Option(`$${id}${SETTING_NAMES[id] ? ` · ${SETTING_NAMES[id]}` : ''}`, id)));
      settings.value = live.settings.some(([id]) => selected === id) ? selected : live.settings[0]?.[0] ?? '';
      refreshSettingValue();
    }
    paint();
    onLiveState(live);
  }
  const unsubscribe = api?.onEvent(event);

  async function list() {
    const devices = await act('list');
    if (!devices) return;
    const selected = port.value;
    port.replaceChildren(new Option(devices.length ? 'Choose a port' : 'No serial ports detected', ''),
      ...devices.map((device) => new Option([device.path, device.manufacturer].filter(Boolean).join(' · '), device.path)));
    port.value = devices.some((device) => device.path === selected) ? selected
      : devices.length === 1 ? devices[0].path : '';
    paint();
  }

  function closeMenu() {
    menu.hidden = true;
    target = null;
  }

  const tabs = ['Simulation', 'Machine', 'Surface', 'Macro', 'Ai'];
  function chooseTab(tab) {
    for (const kind of tabs) {
      const selected = kind === tab;
      node(`cnc${kind}Tab`).setAttribute('aria-selected', String(selected));
      node(`cnc${kind}Panel`).hidden = !selected;
    }
    if (tab !== 'Machine') disarmKeyboard();
    paintJog();
    if (tab === 'Machine' && !live.connected && getSender().driver === 'serial') void list();
    onTab(tab);
  }
  for (const tab of tabs) {
    node(`cnc${tab}Tab`).addEventListener('click', () => chooseTab(tab));
  }
  refresh.addEventListener('click', list);
  node('cncRefreshStatus').addEventListener('click', () => act('status'));
  port.addEventListener('change', paint);
  connect.addEventListener('click', async () => {
    switching = true;
    paint();
    try {
      if (live.connected) await act('disconnect');
      else await act('connect', { ...getSender(), path: port.value, firmware: firmware.value, baud: Number(baud.value) });
    } finally { switching = false; paint(); }
  });
  node('cncHome').addEventListener('click', () => {
    if (window.confirm('Start the controller’s homing cycle? The machine will move.')) void act('home');
  });
  node('cncHold').addEventListener('click', () => act('hold'));
  node('cncResume').addEventListener('click', () => {
    if (window.confirm('Resume the controller’s paused motion?')) void act('resume');
  });
  node('cncCancelJog').addEventListener('click', () => {
    disarmKeyboard();
    void act('cancel-jog');
  });
  keyboardJog.addEventListener('click', () => {
    if (keyboardArmed) disarmKeyboard();
    else if (visible && !machinePanel.hidden && canStep()) { keyboardArmed = true; paintJog(); }
  });
  node('cncZeroWork').addEventListener('click', () => {
    const axes = node('cncZeroAxes').value;
    if (window.confirm(`Set ${live.workSystem} work zero for ${axes.toUpperCase()} at the current position?`)) void act('zero', { axes });
  });
  activeWorkSystem.addEventListener('change', async () => {
    const workSystem = activeWorkSystem.value;
    activeWorkSystem.disabled = true;
    if (workSystem) await act('work-system', { workSystem });
    paint();
  });
  for (const button of jogButtons) {
    button.addEventListener('click', () => step(button.dataset.jog));
  }
  node('cncReadSettings').addEventListener('click', () => act('read-settings'));
  settings.addEventListener('change', () => { refreshSettingValue(); paint(); });
  node('cncWriteSetting').addEventListener('click', () => {
    const id = settings.value;
    const value = settingValue.value;
    if (value && window.confirm(`Write $${id}=${value} to the controller?`)) void act('setting', { id, value });
  });
  node('cncConsoleForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = node('cncConsoleInput');
    if (!input.value.trim()) return;
    void act('console', { line: input.value });
    input.value = '';
  });
  node('cncCopyCoordinates').addEventListener('click', async () => {
    const point = target;
    closeMenu();
    if (!point) return;
    try { await navigator.clipboard.writeText(formatAxes(point).replace(/ {3}/g, ' ')); }
    catch (error) { showError(error); }
  });
  jogHere.addEventListener('click', () => {
    const point = target;
    closeMenu();
    const block = currentJogBlock();
    if (block) { showError(block); return; }
    if (!jogFields.xy.feed.reportValidity()) return;
    if (point && window.confirm(`Jog to ${live.workSystem} X ${point.x.toFixed(3)}, Y ${point.y.toFixed(3)} mm? Z stays at ${live.work.z.toFixed(3)} mm.`)) {
      void act('jog', { mode: 'work', x: point.x, y: point.y,
        minimumZ: jogClearance(), feed: jogFields.xy.feed.valueAsNumber });
    }
  });
  function clickOutside(event) { if (!menu.hidden && !menu.contains(event.target)) closeMenu(); }
  function escapeMenu(event) { if (event.key === 'Escape') closeMenu(); }
  function visibilityChanged() { if (document.hidden) disarmKeyboard(); }
  document.addEventListener('pointerdown', clickOutside);
  document.addEventListener('keydown', keyboardStep, true);
  document.addEventListener('keydown', escapeMenu);
  document.addEventListener('visibilitychange', visibilityChanged);
  window.addEventListener('blur', disarmKeyboard);
  return {
    closeMenu,
    setVisible(value) {
      visible = value;
      if (!visible) disarmKeyboard();
      paintJog();
    },
    refreshTransport() {
      paint();
      if (!live.connected && getSender().driver === 'serial' && !node('cncMachinePanel').hidden) void list();
    },
    openMenu(event, point) {
      target = point;
      node('cncContextCoordinates').textContent = formatAxes(point);
      const block = currentJogBlock();
      jogHere.disabled = Boolean(block);
      jogHere.title = block;
      menu.hidden = false;
      const bounds = menu.parentElement.getBoundingClientRect();
      menu.style.left = `${Math.max(4, Math.min(event.clientX - bounds.left, bounds.width - menu.offsetWidth - 4))}px`;
      menu.style.top = `${Math.max(4, Math.min(event.clientY - bounds.top, bounds.height - menu.offsetHeight - 4))}px`;
      node('cncCopyCoordinates').focus({ preventScroll: true });
    },
    dispose() {
      unsubscribe?.();
      document.removeEventListener('pointerdown', clickOutside);
      document.removeEventListener('keydown', keyboardStep, true);
      document.removeEventListener('keydown', escapeMenu);
      document.removeEventListener('visibilitychange', visibilityChanged);
      window.removeEventListener('blur', disarmKeyboard);
    },
  };
}
