import { educationChips, educationChipBranches, educationChipState, isEducationChip } from './educationChips.js';
import { logicIcDefinitions, logicIcInfo, logicIcBranches, logicIcState } from './logicIcCatalog.js';

const pins = (left, right) => [left, right].flatMap((side, index) => side.map(([id, label], row) =>
  ({ id, label, x: index ? .65 : -.65, y: (side.length - 1 - row * 2) * .19 })));
const supply = [['vcc', 'VCC'], ['gnd', 'GND']];
const output = [['out', 'OUT']];
const pair = () => pins([['a', 'A']], [['b', 'B']]);
const range = (key, label, min, max, step, unit = '') => ({ key, label, min, max, step, unit });
const toggle = (key, label) => ({ key, label, toggle: true });
const sensor = (type, label, symbol, contactPins, defaults, controls, guide, datasheet) => ({
  type, label, symbol, category: 'Interactive sensors', electricalModel: 'interactive_part',
  pins: contactPins, defaults, controls, guide, datasheet,
});
const distance = range('distanceCm', 'Target distance', 2, 400, 1, 'cm');
export const interactiveParts = [
  sensor('ultrasonic_hcsr04', 'Ultrasonic distance sensor · HC-SR04', 'SONAR',
    pins([...supply, ['trig', 'TRIG']], [['echo', 'ECHO']]), { distanceCm: 80 }, [distance],
    'Power VCC from 5 V. Send a trigger pulse and measure the echo pulse width to determine distance.',
    'https://cdn.sparkfun.com/datasheets/Sensors/Proximity/HCSR04.pdf'),
  sensor('ultrasonic_ping', 'Ultrasonic distance sensor · PING)))', 'PING',
    pins(supply, [['sig', 'SIG']]), { distanceCm: 80 }, [distance],
    'Drive a short pulse on SIG, then change the controller pin to input to measure the return pulse.',
    'https://www.parallax.com/product/ping-ultrasonic-distance-sensor/'),
  sensor('tmp36', 'TMP36 analog temperature sensor', 'TMP36', pins(supply, output),
    { temperatureC: 25 }, [range('temperatureC', 'Temperature', -40, 125, 1, '°C')],
    'Measure OUT relative to ground. The output is 500 mV at 0 °C and rises 10 mV per °C.',
    'https://www.analog.com/media/en/technical-documentation/data-sheets/TMP35_36_37.pdf'),
  sensor('pir_motion', 'PIR motion detector', 'PIR', pins(supply, output),
    { motion: false }, [toggle('motion', 'Motion detected')],
    'Power the module and change the motion control to switch OUT between low and 3.3 V.'),
  sensor('soil_moisture', 'Analog soil moisture sensor', 'SOIL', pins(supply, output),
    { moisture: .3 }, [range('moisture', 'Soil moisture', 0, 1, .01, '%')],
    'Read the voltage on OUT while adjusting moisture. The model uses a rising ratiometric signal.'),
  sensor('hall_switch', 'Digital Hall-effect switch', 'HALL', pins(supply, output),
    { magneticField: false }, [toggle('magneticField', 'Magnet present')],
    'Use a pull-up resistor. The open-collector output pulls low when the magnet is present.'),
  sensor('ir_receiver', 'IR remote and demodulating receiver', 'IR', pins(supply, output),
    { transmit: false, irCommand: 69 }, [toggle('transmit', 'Transmit IR'), range('irCommand', 'Command byte', 0, 255, 1)],
    'Power the receiver and enable transmission to generate an active-low NEC frame on OUT.'),
  sensor('flex_sensor', 'Resistive flex sensor', 'FLEX', pair(),
    { angleDegrees: 0 }, [range('angleDegrees', 'Bend angle', 0, 180, 1, '°')],
    'Connect it in a voltage divider. Resistance increases as the sensor bends.'),
  sensor('force_sensor', 'Force-sensitive resistor', 'FSR', pair(),
    { forceN: 0 }, [range('forceN', 'Applied force', 0, 20, .1, 'N')],
    'Connect it in a divider. Increasing force lowers the resistance.'),
  sensor('tilt_sensor', 'Four-pin tilt switch', 'TILT',
    pins([['a', 'A1'], ['a2', 'A2']], [['b', 'B1'], ['b2', 'B2']]),
    { tilted: false }, [toggle('tilted', 'Tilt switch')],
    'Use one terminal from each pair. The two A leads share a contact and the two B leads share the other.'),
  sensor('gas_mq2', 'MQ-2 resistive gas sensor', 'MQ2',
    pins([['a', 'A1'], ['a2', 'A2'], ['h1', 'H1']], [['b', 'B1'], ['b2', 'B2'], ['h2', 'H2']]),
    { gasLevel: 0 }, [range('gasLevel', 'Relative gas concentration', 0, 1, .01, '%')],
    'Power the heater across H1/H2. Measure the A–B resistance through a divider as gas concentration changes.'),
  sensor('keypad4x4', '4 × 4 matrix keypad', 'KEYS',
    pins([1, 2, 3, 4].map((n) => [`r${n}`, `R${n}`]), [1, 2, 3, 4].map((n) => [`c${n}`, `C${n}`])),
    { keyIndex: 0 }, [{ key: 'keyIndex', label: 'Pressed key', options: ['Released', ...'123A456B789C*0#D'] }],
    'Scan the four rows and read the columns. Each key closes its row-to-column contact.'),
  sensor('dip_dpst', 'DPST DIP switch', 'DPST',
    pins([['a', 'A1'], ['a2', 'A2']], [['b', 'B1'], ['b2', 'B2']]),
    { closed: false }, [toggle('closed', 'Close both poles')],
    'The lever closes or opens two independent circuits together.'),
  ...educationChips,
  ...logicIcDefinitions,
];

const bounded = (value, min, max) => Math.min(max, Math.max(min, value));
const sonar = (type) => type === 'ultrasonic_hcsr04' || type === 'ultrasonic_ping';

function infraredLow(seconds, command) {
  const us = (seconds * 1e6) % 110000;
  if (us < 9000) return true;
  if (us < 13500) return false;
  let time = us - 13500;
  const value = bounded(Math.round(command), 0, 255);
  for (const byte of [0, 255, value, value ^ 255]) {
    for (let bit = 0; bit < 8; bit += 1) {
      if (time < 562) return true;
      time -= byte & (1 << bit) ? 2250 : 1125;
      if (time < 0) return false;
    }
  }
  return time < 562;
}

export function interactiveBranches(type, p, differential, time, state = {}) {
  const chip = logicIcInfo(type);
  if (chip) return logicIcBranches(chip, differential, state);
  if (isEducationChip(type)) return educationChipBranches(type, differential, state);
  const switchR = (on) => on ? .05 : 1e10;
  if (type === 'flex_sensor') return [['a', 'b', 10000 + bounded(p.angleDegrees, 0, 180) * 167]];
  if (type === 'force_sensor') return [['a', 'b', p.forceN > 0 ? 32000 / p.forceN ** .8 : 1e7]];
  if (type === 'tilt_sensor') return [['a', 'a2', .03], ['b', 'b2', .03], ['a', 'b', switchR(p.tilted)]];
  if (type === 'dip_dpst') return [['a', 'b', switchR(p.closed)], ['a2', 'b2', switchR(p.closed)]];
  if (type === 'keypad4x4') {
    const index = Math.floor(bounded(p.keyIndex, 0, 16)) - 1;
    return index < 0 ? [] : [[`r${Math.floor(index / 4) + 1}`, `c${index % 4 + 1}`, .1]];
  }
  if (type === 'gas_mq2') {
    const hot = Math.abs(differential('h1', 'h2')) >= 4;
    return [['h1', 'h2', 31], ['a', 'a2', .04], ['b', 'b2', .04],
      ['a', 'b', hot ? 20000 / (1 + 9 * bounded(p.gasLevel, 0, 1)) : 1e6]];
  }
  const vcc = differential('vcc', 'gnd');
  const powered = vcc >= (sonar(type) ? 4 : 2.7);
  const branches = [['vcc', 'gnd', sonar(type) ? 333 : type === 'tmp36' ? 100000 : 1000]];
  if (!powered) return branches;
  if (sonar(type)) {
    const active = time >= (state.echoAt ?? Infinity) && time < state.echoUntil;
    if (type === 'ultrasonic_hcsr04' || active) branches.push([type === 'ultrasonic_ping' ? 'sig' : 'echo', 'gnd', 52, active ? vcc : 0]);
    return branches;
  }
  if (type === 'hall_switch') {
    if (p.magneticField) branches.push(['out', 'gnd', 15]);
    return branches;
  }
  const signal = type === 'tmp36' ? bounded(.5 + .01 * p.temperatureC, 0, vcc)
    : type === 'pir_motion' ? p.motion ? Math.min(vcc, 3.3) : 0
      : type === 'soil_moisture' ? vcc * (.1 + .8 * bounded(p.moisture, 0, 1))
        : p.transmit && infraredLow(Math.max(0, time - (state.irAt ?? time)), p.irCommand) ? 0 : vcc;
  branches.push(['out', 'gnd', 70, signal]);
  return branches;
}

export function updateInteractiveState(type, p, differential, time, previous = {}) {
  const chip = logicIcInfo(type);
  if (chip) return logicIcState(chip, differential, previous);
  if (isEducationChip(type)) return educationChipState(type, differential, previous);
  if (type === 'ir_receiver') return p.transmit ? { irAt: previous.irAt ?? time } : {};
  if (!sonar(type) || differential('vcc', 'gnd') < 4) return {};
  const shared = type === 'ultrasonic_ping';
  const active = time >= (previous.echoAt ?? Infinity) && time < previous.echoUntil;
  const high = differential(shared ? 'sig' : 'trig', 'gnd') >= 2.5;
  if (shared && active) return previous;
  if (high && previous.highAt == null) return { ...previous, highAt: time };
  if (high || previous.highAt == null) return previous;
  const next = { ...previous, highAt: null };
  if (time - previous.highAt >= (shared ? 2e-6 : 8e-6) && time >= (previous.echoUntil ?? 0)) {
    next.echoAt = time + (shared ? .00075 : .0002);
    next.echoUntil = next.echoAt + bounded(p.distanceCm, 2, shared ? 300 : 400) * .000058;
  }
  return next;
}

