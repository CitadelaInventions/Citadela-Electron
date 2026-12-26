const { parentPort, workerData } = require('node:worker_threads');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const emit = (event) => parentPort.postMessage(event);
const io = (pin) => `io${pin}`;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const analogPins = {
  esp32: [0, 2, 4, 12, 13, 14, 15, 25, 26, 27, 32, 33, 34, 35, 36, 37, 38, 39],
  esp32s3: Array.from({ length: 20 }, (_, i) => i + 1),
  esp32c3: [0, 1, 2, 3, 4, 5], esp32c5: [1, 2, 3, 4, 5, 6],
  esp32c6: [0, 1, 2, 3, 4, 5, 6], esp32h2: [1, 2, 3, 4, 5],
  esp32p4: [16, 17, 18, 19, 20, 21, 22, 23],
};

function framePackets(bytes, visit) {
  const buffer = Buffer.from(bytes);
  for (let at = 0; at + 5 <= buffer.length;) {
    const size = buffer.readUInt32LE(at);
    if (!size || at + 4 + size > buffer.length) break;
    visit(buffer[at + 4], buffer.subarray(at + 5, at + 4 + size));
    at += 4 + size;
  }
}

function crcSensor(first, second) {
  let crc = 0xff;
  for (const byte of [first, second]) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = ((crc << 1) ^ (crc & 0x80 ? 0x31 : 0)) & 0xff;
  }
  return crc;
}

function createSht31(spec) {
  let values = spec, status = 0x8010, instruction = 0, offset = 0;
  function word(value) {
    const first = value >> 8, second = value & 255;
    return [first, second, crcSensor(first, second)];
  }
  return {
    set(next) { values = { ...values, ...next }; },
    transact(packet) {
      if (packet.write?.length >= 2) {
        instruction = packet.write[0] * 256 + packet.write[1];
        offset = 0;
        if (instruction === 0x30a2) status = 0x8010;
        if (instruction === 0x3041) status = 0;
        if (instruction === 0x306d) status |= 0x2000;
        if (instruction === 0x3066) status &= ~0x2000;
      }
      const temp = Math.round(clamp((values.temperature + 45) / 175, 0, 1) * 65535);
      const humidity = Math.round(clamp(values.humidity / 100, 0, 1) * 65535);
      const payload = instruction === 0xf32d ? word(status) : [...word(temp), ...word(humidity)];
      const size = Math.min(256, packet.readLen);
      const result = Uint8Array.from({ length: size }, (_, index) => payload[offset + index] ?? 0xff);
      offset += size;
      return values.powered ? result : null;
    },
  };
}

async function start() {
  const { runtime, chip, flash, elf, pins, wifi, sensors } = workerData;
  const asset = (name) => path.join(runtime, name);
  const wasm = await import(pathToFileURL(asset('esp_emu.mjs')));
  const { esp_cosim: { v1: { EmulatorMessage } } } = await import(pathToFileURL(asset('esp_cosim_pb.mjs')));
  await wasm.default({ module_or_path: await readFile(asset('esp_emu_bg.wasm')) });
  const emu = new wasm.WasmEmulator(chip);
  emu.load_default_rom();
  emu.set_boot_from_rom(true);
  if (wifi) { emu.set_wifi_config(wifi.ssid, wifi.password); emu.net_enable(true); }
  emu.load_firmware(flash);
  if (elf) emu.load_app_elf(elf);

  const allowed = new Set(pins);
  const analog = new Set(pins.filter((pin) => analogPins[chip]?.includes(pin)));
  const pwm = new Map(), lastInput = new Map(), rejected = new Set();
  const i2c = new Map(sensors.map((part, i) => [`sensor${i}`, createSht31(part)]));
  const peers = ['scope', ...[...analog].map((pin) => `adc${pin}`), ...i2c.keys()];
  const bleDevices = new Map();
  let connection = null, paused = false, power = true, failed = false, lastSnapshot = '', lastAt = 0, uart = '';

  function send(peer, message) {
    emu.cosim_push_inbound(peer, EmulatorMessage.encode(message).finish());
  }
  const register = (name, claims) => send(name, { register: { name, protoVersion: 1, claims } });
  emu.cosim_attach(1000);
  register('scope', [{ gpio: { pwmPins: pins.reduce((mask, pin) => mask + 2 ** pin, 0) } }]);
  for (const pin of analog) register(`adc${pin}`, [{ analog: { pin } }]);
  for (const [index, [peer]] of [...i2c].entries()) {
    const { scl, sda, address } = sensors[index];
    register(peer, [{ i2c: { addr: address, sclPin: scl, sdaPin: sda } }]);
  }

  function dispatchCosim() {
    for (let count = 0; count < 512; count += 1) {
      const next = emu.cosim_take_outbound();
      if (!next?.length) break;
      const frame = Buffer.from(next);
      if (frame.length < 2) break;
      const length = frame.readUInt16LE();
      const topic = frame.toString('utf8', 2, 2 + length);
      const peer = topic.startsWith('@') ? topic.slice(1) : null;
      const message = EmulatorMessage.decode(frame.subarray(2 + length));
      if (message.registerAck && !message.registerAck.accepted && peers.includes(peer)) {
        rejected.add(peer);
        if (!peer.startsWith('adc')) emit({ type: 'notice', text: `${peer}: ${message.registerAck.rejectReason}` });
      }
      if (message.pwmState) {
        const { pin, periodNs, highNs } = message.pwmState;
        const period = Number(periodNs), high = Number(highNs);
        if (period > 0) pwm.set(pin, { duty: clamp(high / period, 0, 1), periodSeconds: period / 1e9, pulseSeconds: high / 1e9 });
        else pwm.delete(pin);
      }
      if (message.busRequest?.i2c && i2c.has(peer)) {
        const { correlationId, i2c: packet } = message.busRequest;
        const response = i2c.get(peer).transact(packet);
        send(peer, { busReply: { correlationId, ack: Boolean(response), data: response ?? new Uint8Array(), op: 1 } });
        emu.cosim_service();
      }
      if (message.chipReset) { pwm.clear(); lastInput.clear(); }
    }
  }

  function bleTraffic() {
    if (chip === 'esp32p4') return;
    framePackets(emu.ble_event_drain(), (type, data) => {
      if (type === 1 && data.length >= 10) {
        const address = data.subarray(0, 6).toString('hex');
        let name = '';
        const advert = data.subarray(10, 10 + data[9]);
        for (let index = 0; index < advert.length && advert[index]; index += advert[index] + 1) {
          if (advert[index + 1] === 8 || advert[index + 1] === 9) name = advert.toString('utf8', index + 2, index + 1 + advert[index]);
        }
        bleDevices.set(address, { address, name: name.slice(0, 60), rssi: data.readInt8(8), connectable: Boolean(data[7]) });
        emit({ type: 'ble', devices: [...bleDevices.values()], connection });
      }
      if (type === 2 && data.length >= 9) {
        connection = data[8] === 0 ? data.readUInt16LE() : null;
        emit({ type: 'ble', devices: [...bleDevices.values()], connection, message: connection === null ? 'BLE connection failed' : 'BLE connected' });
      }
      if (type === 3) {
        connection = null;
        emit({ type: 'ble', devices: [...bleDevices.values()], connection, message: 'BLE disconnected' });
      }
      if (type === 4 && data.length >= 3) emit({ type: 'ble-att', hex: data.subarray(2, 258).toString('hex').match(/../g)?.join(' ') || '' });
    });
  }

  function networkTraffic() {
    if (!wifi) return;
    framePackets(emu.net_event_drain(), (type, bytes) => {
      if (type === 1 && bytes.length >= 4) emu.net_tcp_opened(bytes.readUInt32LE(), false);
    });
  }

  function snapshot() {
    const [low, high, enableLow, enableHigh] = emu.gpio_state();
    const modes = {};
    for (const pin of allowed) {
      const offset = pin % 32, en = pin < 32 ? enableLow : enableHigh, levels = pin < 32 ? low : high;
      if (pwm.has(pin)) modes[io(pin)] = pwm.get(pin);
      else if ((en >>> offset) & 1) modes[io(pin)] = ((levels >>> offset) & 1) ? 2 : 1;
    }
    const state = JSON.stringify(modes);
    if (lastSnapshot !== state) {
      lastSnapshot = state;
      emit({ type: 'pins', modes });
    }
  }

  let timer;
  function tick() {
    timer = null;
    if (paused || !power) return;
    try {
      const end = performance.now() + 8;
      do {
        uart += emu.run_batch(12000);
        dispatchCosim();
        if (emu.faulted()) throw new Error(emu.fault_report() || 'The ESP firmware stopped.');
        if (emu.needs_restart()) { emu.restart(); break; }
      } while (performance.now() < end && emu.throttle_delay_ms(performance.now()) <= 0);
      const now = performance.now();
      if (now - lastAt > 32) {
        if (uart) { emit({ type: 'serial', text: uart.slice(-8000) }); uart = ''; }
        snapshot(); bleTraffic(); networkTraffic(); lastAt = now;
      }
      timer = setTimeout(tick, clamp(emu.throttle_delay_ms(performance.now()), 1, 18));
    } catch (error) {
      failed = true;
      if (uart) emit({ type: 'serial', text: uart.slice(-8000) });
      emit({ type: 'fault', text: String(error.message || error).slice(0, 3000) });
    }
  }

  parentPort.on('message', (message) => {
    try {
      const { action } = message;
      if (action === 'inputs') {
        if (power !== message.power) {
          power = message.power;
          emu.set_en(power);
          if (!power) { pwm.clear(); lastInput.clear(); emit({ type: 'pins', modes: {} }); }
        }
        const [, , enableLow, enableHigh] = emu.gpio_state();
        const supplied = new Set();
        for (const [pin, mv] of message.pins) {
          if (!allowed.has(pin) || ((pin < 32 ? enableLow : enableHigh) >>> (pin % 32)) & 1 || pwm.has(pin)) continue;
          supplied.add(pin);
          if (lastInput.get(pin) === mv) continue;
          lastInput.set(pin, mv);
          emu.gpio_set_input(pin, mv >= 2000);
          const peer = `adc${pin}`;
          if (analog.has(pin) && !rejected.has(peer)) send(peer, { analogDrive: { pin, millivolts: mv } });
        }
        for (const pin of lastInput.keys()) {
          if (supplied.has(pin)) continue;
          lastInput.delete(pin);
          emu.gpio_set_input(pin, true);
          if (analog.has(pin) && !rejected.has(`adc${pin}`)) send(`adc${pin}`, { analogDrive: { pin, millivolts: 0 } });
        }
        for (const [i, values] of message.sensors.entries()) i2c.get(`sensor${i}`)?.set(values);
        emu.cosim_service();
        if (power && !paused && !timer && !failed) timer = setTimeout(tick, 0);
      } else if (action === 'pause') {
        paused = message.paused;
        if (!paused && power && !timer && !failed) timer = setTimeout(tick, 0);
      } else if (action === 'restart') {
        emu.restart(); failed = false; pwm.clear(); lastInput.clear(); lastSnapshot = ''; uart = '';
        if (!paused && power && !timer) timer = setTimeout(tick, 0);
      } else if (action === 'serial') emu.uart_input(new TextEncoder().encode(message.text + '\n'));
      else if (action === 'ble-scan' && chip !== 'esp32p4') {
        bleDevices.clear(); emu.ble_scan(false); emu.ble_scan(true);
        emit({ type: 'ble', devices: [], connection, message: 'Scanning for virtual BLE advertisers' });
      } else if (action === 'ble-connect' && bleDevices.get(message.address)?.connectable) {
        emu.ble_connect(Buffer.from(message.address, 'hex'));
      } else if (action === 'ble-disconnect' && connection !== null) emu.ble_disconnect(connection);
      else if (action === 'ble-read' && connection !== null) {
        emu.ble_att_send(connection, Uint8Array.of(0x0a, message.handle & 255, message.handle >> 8));
      }
    } catch (error) { emit({ type: 'notice', text: String(error.message || error).slice(0, 1000) }); }
  });
  emu.cosim_service();
  dispatchCosim();
  emit({ type: 'ready', chip });
  timer = setTimeout(tick, 0);
}

start().catch((error) => emit({ type: 'fault', text: String(error.stack || error).slice(0, 3500) }));
