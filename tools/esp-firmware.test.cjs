const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const { Worker } = require('node:worker_threads');
const { setTimeout: delay } = require('node:timers/promises');
const { espEmulationConfig } = require('../electron/espFirmware.cjs');

const root = path.join(__dirname, '..');
const runtime = path.join(root, 'build', 'esp-emulator');
const fixture = process.env.CITADELA_ESP_TEST_FIRMWARE;

async function exercise(flash, elf, configuration, verify) {
  const events = [];
  const worker = new Worker(path.join(root, 'electron', 'espFirmwareWorker.cjs'), {
    workerData: { runtime, flash, elf, ...configuration }, stdout: true, stderr: true,
  });
  worker.stdout.resume(); worker.stderr.resume();
  worker.on('message', (event) => events.push(event));
  worker.on('error', (error) => events.push({ type: 'fault', text: error.message }));
  async function waitFor(predicate, message, timeout = 12000) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      const fault = events.find(({ type }) => type === 'fault');
      if (fault) throw new Error(fault.text);
      if (predicate(events)) return;
      await delay(50);
    }
    const diagnostics = [...events.filter(({ type }) => ['notice', 'ble'].includes(type)).slice(-8), ...events.slice(-5)];
    throw new Error(`${message}\n${diagnostics.map((event) => JSON.stringify(event)).join('\n')}`);
  }
  try {
    await waitFor((list) => list.some(({ type }) => type === 'ready'), 'Emulator did not start');
    await verify({ send: (action, data) => worker.postMessage({ action, ...data }), waitFor });
  } finally { await worker.terminate(); }
}

async function main() {
  const config = espEmulationConfig({ fqbn: 'esp32:esp32:esp32c3', pins: [3, 4, 5, 6, 7] });
  assert.equal(config.chip, 'esp32c3');
  assert.throws(() => espEmulationConfig({ fqbn: 'esp32:esp32:esp32s2' }), /compiled support/);
  const load = (name) => fs.readFile(path.join(root, 'build', 'esp-fixtures', name));
  await exercise(await load('adc-c3.bin'), null, config, async ({ send, waitFor }) => {
    send('inputs', { pins: [[3, 650]], sensors: [], power: true });
    const reading = (events) => events.filter(({ type }) => type === 'serial').map(({ text }) => text).join('');
    await waitFor((events) => /ADC:\s+.*raw=(?!2048)\d+/.test(reading(events)), 'Firmware did not read the injected ADC voltage');
  });
  await exercise(await load('servo-c3.bin'), null, config, async ({ waitFor }) => {
    await waitFor((events) => events.some(({ modes }) => Math.abs((modes?.io4?.periodSeconds ?? 0) - .02) < .001),
      'No 50 Hz PWM waveform reached the circuit');
  });
  if (fixture) {
    const real = { ...config, sensors: [{ scl: 7, sda: 6, address: 0x44, powered: true, temperature: 24, humidity: 55 }] };
    const flash = await fs.readFile(path.join(fixture, 'CitadelaSketch.ino.merged.bin'));
    const elf = await fs.readFile(path.join(fixture, 'CitadelaSketch.ino.elf'));
    await exercise(flash, elf, real, async ({ send, waitFor }) => {
      const log = (events) => events.filter(({ type }) => type === 'serial').map(({ text }) => text).join('');
      send('inputs', { pins: [[3, 650]], sensors: real.sensors, power: true });
      await waitFor((events) => events.some(({ modes }) => modes?.io5 === 2 && modes?.io4?.duty > .3),
        'Arduino sketch did not drive digital GPIO and PWM', 22000);
      await waitFor((events) => /ADC=\d+/.test(log(events)) && /SHT31=25840/.test(log(events)),
        'Arduino sketch did not read its ADC and I²C sensor', 22000);
      await waitFor((events) => /WiFi IP=192\.168\./.test(log(events)), 'Arduino Wi-Fi did not acquire an IP', 24000);
      send('ble-scan');
      let found;
      await waitFor((events) => Boolean(found = events.flatMap(({ devices }) => devices ?? []).find(({ connectable }) => connectable)),
        'No BLE advertisement from Arduino firmware', 18000);
      send('ble-connect', { address: found.address });
      await waitFor((events) => events.some(({ message }) => message === 'BLE connected'), 'Virtual BLE connection failed');
    });
    console.log('Compiled Arduino ESP32-C3 verified Wi-Fi DHCP, Bluetooth LE, GPIO, PWM, ADC and SHT31 I²C.');
  } else console.log('Espressif compiled firmware verified live PWM and ADC through the emulator worker.');
}

void main();
