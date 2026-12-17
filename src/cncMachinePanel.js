const formatAxes = (point) => point
  ? `X ${point.x.toFixed(3)}   Y ${point.y.toFixed(3)}   Z ${point.z.toFixed(3)}` : 'XYZ —';

const SETTING_NAMES = {
  10: 'Status report', 13: 'Report inches', 20: 'Soft limits', 21: 'Hard limits',
  22: 'Homing cycle', 23: 'Homing direction', 24: 'Homing feed', 25: 'Homing seek',
  27: 'Homing pull-off', 30: 'Max spindle speed', 100: 'X steps/mm', 101: 'Y steps/mm',
  102: 'Z steps/mm', 110: 'X max feed', 111: 'Y max feed', 112: 'Z max feed',
  130: 'X travel', 131: 'Y travel', 132: 'Z travel',
};

export function createCncMachinePanel({ onLiveState, getSurface, getSender }) {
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
  const jogButtons = [...node('cncMachinePanel').querySelectorAll('[data-jog]')];
  const lines = [];
  let live = { connected: false, state: 'Disconnected', settings: [] };
  let switching = false;
  let settingsKey = '';
  let target;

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
    if (live.workSystem !== 'G54' || !live.work) return 'Workspace jogging requires a live G54 work position.';
    const minimumZ = jogClearance();
    if (!Number.isFinite(minimumZ)) return 'Enter a valid surface Z and clearance.';
    if (live.work.z + .0005 < minimumZ) return `Raise Z to at least ${minimumZ.toFixed(3)} mm before jogging in XY.`;
    return '';
  }

  function paint() {
    const options = getSender();
    const tcp = options.driver === 'tcp';
    const job = live.job?.active;
    const idle = live.connected && !live.busy && live.state === 'Idle';
    const idleOrAlarm = idle || (live.connected && !live.busy && live.state === 'Alarm');
    connect.textContent = live.connected ? 'Disconnect' : 'Connect';
    connect.disabled = switching || job || (!live.connected && !(tcp ? options.host : port.value));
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
    node('cncHold').disabled = !live.connected || job;
    node('cncResume').disabled = !live.connected || job || live.state !== 'Hold';
    node('cncCancelJog').disabled = !live.connected || job;
    node('cncZeroWork').disabled = !idle || live.workSystem !== 'G54' || !live.work;
    node('cncReadSettings').disabled = !idleOrAlarm;
    node('cncWriteSetting').disabled = !idle || !settings.value;
    node('cncConsoleSend').disabled = !idleOrAlarm && !(live.connected && !live.busy && live.state === 'Check');
    jogButtons.forEach((button) => { button.disabled = !idle; });
    node('cncMachineState').textContent = live.connected
      ? `${live.path} · ${live.state}${live.workSystem ? ` · ${live.workSystem}` : ''}${live.identity ? ` · ${live.identity}` : ''}`
      : 'Disconnected';
    node('cncMachineCoordinates').textContent = `Machine · ${formatAxes(live.machine)}`;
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
    if (live.fault) showError(live.fault);
  }

  function event(message) {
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

  function chooseTab(machine) {
    for (const [kind, selected] of [['Simulation', !machine], ['Machine', machine]]) {
      node(`cnc${kind}Tab`).setAttribute('aria-selected', String(selected));
      node(`cnc${kind}Panel`).hidden = !selected;
    }
    if (machine && !live.connected && getSender().driver === 'serial') void list();
  }
  node('cncSimulationTab').addEventListener('click', () => chooseTab(false));
  node('cncMachineTab').addEventListener('click', () => chooseTab(true));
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
  node('cncCancelJog').addEventListener('click', () => act('cancel-jog'));
  node('cncZeroWork').addEventListener('click', () => {
    const axes = node('cncZeroAxes').value;
    if (window.confirm(`Set G54 work zero for ${axes.toUpperCase()} at the current position?`)) void act('zero', { axes });
  });
  for (const button of jogButtons) {
    button.addEventListener('click', () => act('jog', {
      mode: 'step', axis: button.dataset.jog[0],
      distance: node('cncJogStep').valueAsNumber * (button.dataset.jog.endsWith('+') ? 1 : -1),
      feed: node('cncJogFeed').valueAsNumber,
    }));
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
    if (point && window.confirm(`Jog to G54 X ${point.x.toFixed(3)}, Y ${point.y.toFixed(3)} mm? Z stays at ${live.work.z.toFixed(3)} mm.`)) {
      void act('jog', { mode: 'work', x: point.x, y: point.y,
        minimumZ: jogClearance(), feed: node('cncJogFeed').valueAsNumber });
    }
  });
  function clickOutside(event) { if (!menu.hidden && !menu.contains(event.target)) closeMenu(); }
  function escapeMenu(event) { if (event.key === 'Escape') closeMenu(); }
  document.addEventListener('pointerdown', clickOutside);
  document.addEventListener('keydown', escapeMenu);
  return {
    closeMenu,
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
      document.removeEventListener('keydown', escapeMenu);
    },
  };
}
