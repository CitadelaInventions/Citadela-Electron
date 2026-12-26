import { getComponentDefinition } from './componentCatalog.js';

const chipForProfile = {
  esp32_dev: 'esp32', esp32_wrover: 'esp32', esp32_s3: 'esp32s3', esp32_c3: 'esp32c3',
  esp32_c5: 'esp32c5', esp32_c6: 'esp32c6', esp32_h2: 'esp32h2', esp32_p4: 'esp32p4',
};
export const compiledEspChip = (partType) => chipForProfile[partType] ?? null;
const gpioNumber = (pin) => /^io\d+$/.test(pin ?? '') ? Number(pin.slice(2)) : null;
const terminal = ({ componentId, pin }) => `${componentId}:${pin}`;

export function espCircuitConnections(circuit, board) {
  const nets = new Map();
  for (const { from, to } of circuit.wires) {
    const first = terminal(from), second = terminal(to);
    if (!nets.has(first)) nets.set(first, []);
    if (!nets.has(second)) nets.set(second, []);
    nets.get(first).push(second);
    nets.get(second).push(first);
  }
  const pins = getComponentDefinition(board.type).pins.map(({ id }) => gpioNumber(id)).filter((pin) => pin !== null);
  const links = new Map();
  for (const pin of pins) {
    const root = `${board.id}:io${pin}`;
    if (!nets.has(root)) continue;
    const visited = new Set([root]), queue = [root];
    for (let at = 0; at < queue.length; at += 1) {
      for (const neighbor of nets.get(queue[at]) ?? []) {
        if (!visited.has(neighbor)) { visited.add(neighbor); queue.push(neighbor); }
      }
    }
    for (const key of visited) links.set(key, links.has(key) ? null : pin);
  }
  const sensors = [];
  for (const part of circuit.components) {
    if (part.type !== 'sht31') continue;
    const scl = links.get(`${part.id}:scl`), sda = links.get(`${part.id}:sda`);
    if (Number.isInteger(scl) && Number.isInteger(sda) && scl !== sda) {
      sensors.push({ id: part.id, scl, sda, address: part.params.alternateAddress ? 0x45 : 0x44 });
    }
  }
  return { pins, wired: pins.filter((pin) => nets.has(`${board.id}:io${pin}`)), sensors: sensors.slice(0, 8) };
}

export function createEspFirmwareBench({ getDocument, getReadouts, report }) {
  const api = window.citadelaIde;
  const $ = (id) => document.getElementById(id);
  let active, starting = false, pending = [], last = '', lastAt = 0;
  const receiver = $('ideEspBleDevices'), bleInfo = $('ideEspBleStatus');
  const controls = $('ideEspControls');
  function radioControl(action, input = {}) {
    if (active) api.espControl({ token: active.token, action, ...input });
  }
  function event(message) {
    if (message.token !== active?.token) {
      if (starting && pending.length < 24) pending.push(message);
      return;
    }
    if (message.type === 'serial') active.text = (active.text + message.text).slice(-10000);
    if (message.type === 'pins') active.modes = message.modes;
    if (message.type === 'fault') {
      active.modes = {}; active.text = (active.text + `\n${message.text}\n`).slice(-10000);
      report('ESP firmware halted. See the simulated serial output.');
    }
    if (message.type === 'notice') active.text += `\n${message.text}\n`;
    if (message.type === 'ble') {
      const current = receiver.value;
      receiver.replaceChildren(new Option('Choose a virtual BLE device', ''));
      for (const device of message.devices) {
        const address = device.address.match(/../g).join(':').toUpperCase();
        const option = new Option(`${device.name || address} · ${device.rssi} dBm`, device.address);
        option.disabled = !device.connectable;
        receiver.add(option);
      }
      if ([...receiver.options].some(({ value }) => value === current)) receiver.value = current;
      if (message.message) bleInfo.textContent = message.message;
      $('ideEspBleDisconnect').disabled = message.connection == null;
      $('ideEspBleRead').disabled = message.connection == null;
    }
    if (message.type === 'ble-att') bleInfo.textContent = `GATT reply · ${message.hex}`;
  }
  api?.onEsp(event);

  function values(sensors) {
    const circuit = getDocument(), solved = getReadouts();
    return sensors.map(({ id }) => {
      const part = circuit.components.find((component) => component.id === id);
      return { powered: Boolean(part && solved?.[id]?.powered),
        temperature: solved?.[id]?.temperatureC ?? part?.params.temperatureC,
        humidity: solved?.[id]?.humidityPct ?? part?.params.humidityPct };
    });
  }

  async function run(part, request) {
    if (!api) throw new Error('ESP firmware runs inside the Windows desktop app.');
    const circuit = getDocument(), wiring = espCircuitConnections(circuit, part);
    const readings = values(wiring.sensors);
    const settings = { pins: wiring.pins, sensors: wiring.sensors.map(({ scl, sda, address }, index) =>
      ({ scl, sda, address, ...readings[index] })),
    ssid: $('ideEspSsid').value, password: $('ideEspPassword').value };
    starting = true;
    pending = [];
    try {
      const result = await api.command('esp-run', { ...request, ...settings });
      if (!getDocument().components.some(({ id, type }) => id === part.id && type === part.type)) {
        await api.command('esp-stop', { token: result.token });
        throw new Error('The board was removed while the sketch was compiling.');
      }
      active = { ...result, id: part.id, type: part.type, text: '', modes: {}, wiring };
      last = ''; lastAt = 0;
      receiver.replaceChildren(new Option('Choose a virtual BLE device', ''));
      $('ideEspBleDisconnect').disabled = true;
      $('ideEspBleRead').disabled = true;
      bleInfo.textContent = 'Start a virtual BLE scan to look for firmware advertisements.';
      $('ideEspSession').textContent = `${result.chip.toUpperCase()} firmware · ${result.sensors} I²C sensor${result.sensors === 1 ? '' : 's'}`;
      for (const message of pending) event(message);
      return result;
    } finally { starting = false; pending = []; }
  }

  function stop(id) {
    if (active?.id !== id) return false;
    void api.command('esp-stop', { token: active.token }).catch((error) => report(error.message));
    active = null;
    $('ideEspSession').textContent = '';
    return true;
  }

  function sync() {
    const now = performance.now();
    if (!active || now - lastAt < 45) return;
    lastAt = now;
    const readout = getReadouts()?.[active.id];
    if (!readout) return;
    const inputs = active.wiring.wired.map((pin) => [pin, Math.max(0,
      Math.min(3300, Math.round((readout.pinVoltages?.[`io${pin}`] ?? 0) * 1000)))]);
    const board = getDocument().components.find(({ id }) => id === active.id);
    const state = { pins: inputs, sensors: values(active.wiring.sensors), power: Boolean(board?.params.usbPower || readout.powered) };
    const signature = JSON.stringify(state);
    if (signature !== last) { last = signature; radioControl('inputs', state); }
  }

  $('ideEspScan').addEventListener('click', () => radioControl('ble-scan'));
  $('ideEspBleConnect').addEventListener('click', () => radioControl('ble-connect', { address: receiver.value }));
  $('ideEspBleDisconnect').addEventListener('click', () => radioControl('ble-disconnect'));
  $('ideEspBleRead').addEventListener('click', () => radioControl('ble-read', { handle: $('ideEspGattHandle').valueAsNumber }));
  $('ideEspReset').addEventListener('click', () => radioControl('restart'));
  $('ideEspSerialSend').addEventListener('submit', (event) => {
    event.preventDefault();
    const input = event.currentTarget.querySelector('input');
    radioControl('serial', { text: input.value });
    input.value = '';
  });

  return {
    run, stop, sync,
    documentChanged() {
      if (!active) return;
      const doc = getDocument(), part = doc.components.find(({ id, type }) => id === active.id && type === active.type);
      if (part) active.wiring.wired = espCircuitConnections(doc, part).wired;
      else stop(active.id);
    },
    pause: (paused) => radioControl('pause', { paused }),
    outputs(outputs) { if (active) outputs[active.id] = active.modes; },
    getRuntime(id) { return active?.id === id ? { serial: () => active?.text ?? '' } : null; },
    getPwm(id, pin) { return active?.id === id && typeof active.modes[pin] === 'object' ? active.modes[pin] : null; },
    paint(part, engine) {
      const chip = compiledEspChip(part?.type);
      controls.hidden = !chip || engine !== 'compiled';
      const ready = Boolean(active && active.id === part?.id);
      const hasWifi = Boolean(chip && !['esp32h2', 'esp32p4'].includes(chip));
      $('ideEspWifi').hidden = !hasWifi;
      $('ideEspBle').hidden = !chip || chip === 'esp32p4';
      $('ideEspScan').disabled = !ready;
      $('ideEspBleConnect').disabled = !ready;
      $('ideEspReset').disabled = !ready;
      $('ideEspSerialSend').hidden = !ready;
    },
  };
}
