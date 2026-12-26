import { AVRADC, AVRClock, AVREEPROM, AVRIOPort, AVRSPI, AVRTimer, AVRTWI, AVRUSART,
  AVRWatchdog, CPU, EEPROMMemoryBackend, PinState, adcConfig, avrInstruction, portBConfig,
  portCConfig, portDConfig, spiConfig, timer0Config, timer1Config, timer2Config, twiConfig,
  usart0Config, watchdogConfig } from 'avr8js';
import { UNO_ANALOG_PINS, UNO_CLOCK_HZ, UNO_IO_PINS, UNO_PWM_PINS, unoProgram } from './arduinoUno.js';

const SERIAL_LIMIT = 12_000;
const pinMapping = UNO_IO_PINS.map((pin, index) => ({ pin,
  port: index < 8 ? 'd' : index < 14 ? 'b' : 'c',
  bit: index < 8 ? index : index < 14 ? index - 8 : index - 14,
}));

export function createUnoRuntime(hex) {
  const program = unoProgram(hex);
  const eeprom = new EEPROMMemoryBackend(1024);
  const decoder = new TextDecoder();
  let serial = '';
  let rx = [];
  let cpu, ports, adc, uart, timing;
  let powered = false;
  let resetHeld = false;
  let targetCycles = 0;
  let latestOutputs = {};

  function boot() {
    cpu = new CPU(program, 2048);
    ports = { b: new AVRIOPort(cpu, portBConfig), c: new AVRIOPort(cpu, portCConfig),
      d: new AVRIOPort(cpu, portDConfig) };
    adc = new AVRADC(cpu, adcConfig);
    const clock = new AVRClock(cpu, UNO_CLOCK_HZ);
    new AVRWatchdog(cpu, watchdogConfig, clock);
    new AVREEPROM(cpu, eeprom);
    new AVRTimer(cpu, timer0Config);
    new AVRTimer(cpu, timer1Config);
    new AVRTimer(cpu, timer2Config);
    new AVRSPI(cpu, spiConfig, UNO_CLOCK_HZ);
    new AVRTWI(cpu, twiConfig, UNO_CLOCK_HZ);
    uart = new AVRUSART(cpu, usart0Config, UNO_CLOCK_HZ);
    uart.onByteTransmit = (byte) => {
      serial = (serial + decoder.decode(Uint8Array.of(byte), { stream: true })).slice(-SERIAL_LIMIT);
    };
    timing = {};
    for (const { pin, port, bit } of pinMapping) {
      const state = timing[pin] = { changedAt: 0, lastHigh: false, highCycles: 0, edges: 0,
        risingAt: null, fallingAt: -Infinity, pulseSeconds: null };
      ports[port].addListener(() => {
        const high = ports[port].pinState(bit) === PinState.High;
        if (high === state.lastHigh) return;
        if (state.lastHigh) {
          state.highCycles += cpu.cycles - state.changedAt;
          if (state.risingAt !== null) {
            state.fallingAt = cpu.cycles;
            state.pulseSeconds = (state.fallingAt - state.risingAt) / UNO_CLOCK_HZ;
          }
        } else state.risingAt = cpu.cycles;
        state.changedAt = cpu.cycles;
        state.lastHigh = high;
        state.edges += 1;
      });
    }
    targetCycles = 0;
    latestOutputs = {};
  }
  boot();

  function advance(seconds, signals = {}) {
    if (!signals.powered || signals.resetLow) {
      if (powered || resetHeld !== Boolean(signals.resetLow)) boot();
      powered = false;
      resetHeld = Boolean(signals.resetLow);
      return {};
    }
    powered = true;
    resetHeld = false;
    const supply = Math.max(0.1, signals.supply || 5);
    const voltages = signals.pinVoltages || {};
    adc.avcc = supply;
    adc.aref = Math.max(0.001, voltages.aref ?? 0);
    UNO_ANALOG_PINS.forEach((pin, index) => { adc.channelValues[index] = voltages[pin] || 0; });
    for (const { pin, port, bit } of pinMapping) {
      const value = voltages[pin];
      ports[port].setPin(bit, value != null ? value >= supply * 0.6
        : ports[port].pinState(bit) === PinState.InputPullUp);
    }

    const start = cpu.cycles;
    for (const state of Object.values(timing)) {
      state.changedAt = start;
      state.highCycles = 0;
      state.edges = 0;
    }
    targetCycles += seconds * UNO_CLOCK_HZ;
    while (cpu.cycles < targetCycles) {
      if (rx.length && !uart.rxBusy && uart.writeByte(rx[0], false)) rx.shift();
      avrInstruction(cpu);
      cpu.tick();
    }

    const elapsed = cpu.cycles - start;
    latestOutputs = {};
    for (const { pin, port, bit } of pinMapping) {
      const state = ports[port].pinState(bit);
      if (state === PinState.InputPullUp) latestOutputs[pin] = { pullup: true };
      else if (state === PinState.High || state === PinState.Low) {
        const high = state === PinState.High;
        const sample = timing[pin];
        const averaged = UNO_PWM_PINS.has(pin) && sample.edges >= 2 && elapsed > 0;
        const duty = averaged ? (sample.highCycles + (sample.lastHigh ? cpu.cycles - sample.changedAt : 0)) / elapsed
          : Number(high);
        const pulseSeconds = cpu.cycles - sample.fallingAt <= UNO_CLOCK_HZ / 10 ? sample.pulseSeconds : null;
        latestOutputs[pin] = { high, duty, pulseSeconds };
      }
    }
    return latestOutputs;
  }

  return { advance, boot, serial: () => serial, clearSerial: () => { serial = ''; },
    send(value) {
      const bytes = new TextEncoder().encode(value);
      if (rx.length + bytes.length > 1024) return false;
      rx.push(...bytes);
      return true;
    },
    get powered() { return powered; },
  };
}

/** Runtime state is separate from the saved circuit and the electrical solver's history. */
export function createUnoFleet() {
  const boards = new Map();
  return {
    sync(components) {
      const active = new Set();
      for (const part of components) {
        if (!['arduino_uno', 'arduino_nano'].includes(part.type) || !part.firmware?.hex) continue;
        active.add(part.id);
        if (boards.get(part.id)?.hex !== part.firmware.hex) {
          boards.set(part.id, { hex: part.firmware.hex, runtime: createUnoRuntime(part.firmware.hex) });
        }
      }
      for (const id of boards.keys()) if (!active.has(id)) boards.delete(id);
    },
    advance(seconds, readouts) {
      const outputs = {};
      for (const [id, { runtime }] of boards) outputs[id] = runtime.advance(seconds, readouts?.[id]);
      return outputs;
    },
    get: (id) => boards.get(id)?.runtime,
    hasBoards: () => boards.size > 0,
    clear: () => boards.clear(),
  };
}
