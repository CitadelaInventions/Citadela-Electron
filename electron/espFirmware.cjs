const fs = require('node:fs/promises');
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const { randomUUID } = require('node:crypto');

const targets = { esp32: 'esp32', esp32wrover: 'esp32', esp32s3: 'esp32s3', esp32c3: 'esp32c3',
  esp32c5: 'esp32c5', esp32c6: 'esp32c6', esp32h2: 'esp32h2', esp32p4: 'esp32p4' };
const whole = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
const pad = (value) => whole(value, 0, 48);
const sensorValue = (value, min, max, fallback) => Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;

function espEmulationConfig(input) {
  const [owner, platform, board] = String(input.fqbn).split(':');
  const chip = owner === 'esp32' && platform === 'esp32' ? targets[board] : null;
  if (!chip || typeof chip !== 'string') throw new Error('Choose an ESP32, S3, C3, C5, C6, H2 or P4 board with compiled support.');
  const pins = [...new Set((Array.isArray(input.pins) ? input.pins : []).filter(pad))].slice(0, 38);
  if (!pins.length) throw new Error('Place the selected ESP board in the circuit before running the sketch.');
  const ssid = typeof input.ssid === 'string' ? input.ssid : 'Citadela Lab';
  const password = typeof input.password === 'string' ? input.password : '';
  if (!Buffer.byteLength(ssid) || Buffer.byteLength(ssid) > 32 ||
      (password !== '' && !whole(Buffer.byteLength(password), 8, 63))) {
    throw new Error('Wi-Fi needs an SSID of 1–32 bytes and an optional password of 8–63 bytes.');
  }
  const sensors = (Array.isArray(input.sensors) ? input.sensors : []).slice(0, 8)
    .filter((sensor) => pins.includes(sensor?.scl) && pins.includes(sensor?.sda) && sensor.scl !== sensor.sda)
    .map((sensor) => ({
      scl: sensor.scl, sda: sensor.sda, address: sensor.address === 0x45 ? 0x45 : 0x44,
      temperature: sensorValue(sensor.temperature, -40, 125, 22), humidity: sensorValue(sensor.humidity, 0, 100, 50),
      powered: Boolean(sensor.powered),
    }));
  return { chip, pins, sensors, wifi: ['esp32h2', 'esp32p4'].includes(chip) ? null : { ssid, password } };
}

function createEspFirmware({ runtime, workerFile }) {
  let active;
  async function stop(token) {
    if (!active || (token && active.token !== token)) return;
    const old = active; active = null;
    await old.thread.terminate();
  }
  async function start(config, folder, emit) {
    const fromBuild = async (name, cap) => {
      const file = path.join(folder, name);
      if (!await fs.stat(file).then(({ size }) => size > 0 && size <= cap, () => false)) {
        throw new Error(`The ESP32 compiler did not export ${name}. Update the selected board package and verify the sketch.`);
      }
      return Uint8Array.from(await fs.readFile(file));
    };
    const [flash, elf] = await Promise.all([
      fromBuild('CitadelaSketch.ino.merged.bin', 32 * 1024 ** 2),
      fromBuild('CitadelaSketch.ino.elf', 32 * 1024 ** 2),
    ]);
    await stop();
    const token = randomUUID();
    const thread = new Worker(workerFile, {
      workerData: { runtime, ...config, flash, elf }, transferList: [flash.buffer, elf.buffer],
      stdout: true, stderr: true,
    });
    thread.stdout.resume(); thread.stderr.resume();
    active = { token, thread };
    try {
      await new Promise((resolve, reject) => {
        let ready = false;
        const timer = setTimeout(() => reject(new Error('The Espressif emulator did not start.')), 12000);
        thread.on('message', (message) => {
          if (active?.token !== token) return;
          if (message.type === 'ready') { ready = true; clearTimeout(timer); resolve(); }
          else if (message.type === 'fault' && !ready) { clearTimeout(timer); reject(new Error(message.text)); }
          emit({ token, ...message });
        });
        thread.on('error', (error) => {
          clearTimeout(timer);
          if (!ready) reject(error);
          else if (active?.token === token) emit({ token, type: 'fault', text: error.message });
        });
        thread.on('exit', (code) => {
          clearTimeout(timer);
          if (active?.token !== token) return;
          active = null;
          if (!ready) reject(new Error('The Espressif emulator exited during startup.'));
          else if (code) emit({ token, type: 'fault', text: 'The ESP firmware emulator exited.' });
        });
      });
      return { token, chip: config.chip, wifi: config.wifi?.ssid ?? null, sensors: config.sensors.length };
    } catch (error) { await stop(token); throw error; }
  }
  function command(input) {
    if (!active || active.token !== input?.token) return;
    const { action } = input;
    let data = {};
    if (action === 'inputs') {
      const pins = (Array.isArray(input.pins) ? input.pins : []).slice(0, 40)
        .filter((entry) => Array.isArray(entry) && pad(entry[0]) && whole(entry[1], 0, 3300));
      const sensors = (Array.isArray(input.sensors) ? input.sensors : []).slice(0, 8).map((value) => ({
        temperature: sensorValue(value?.temperature, -40, 125, 22), humidity: sensorValue(value?.humidity, 0, 100, 50),
        powered: Boolean(value?.powered),
      }));
      data = { pins, sensors, power: Boolean(input.power) };
    } else if (action === 'pause') data = { paused: Boolean(input.paused) };
    else if (action === 'serial' && typeof input.text === 'string') data = { text: input.text.slice(0, 256) };
    else if (action === 'ble-connect' && /^[a-f0-9]{12}$/.test(input.address)) data = { address: input.address };
    else if (action === 'ble-read' && whole(input.handle, 1, 65535)) data = { handle: input.handle };
    else if (!['restart', 'ble-scan', 'ble-disconnect'].includes(action)) return;
    active.thread.postMessage({ action, ...data });
  }
  return { start, stop, command };
}

module.exports = { createEspFirmware, espEmulationConfig };
