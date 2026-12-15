import { CATALOG, createComponent } from './componentCatalog.js';
import { analyzeCircuit } from './circuitModel.js';
import { generateTransistorCounter } from './transistorCounterPlanner.js';

const SUPPORTED = 'audio amplifier, LED dimmer, motor driver, RC low-pass filter, LED circuit, electromagnet, transistor inverter, transistor NAND gate, two-bit transistor counter, switched heater, or keyboard matrix';

export class UnsupportedPromptError extends Error {
  constructor(message = `Try asking for an ${SUPPORTED}.`, { terminal = false } = {}) {
    super(message);
    this.name = 'UnsupportedPromptError';
    this.terminal = terminal;
  }
}

const pinRef = (componentId, pin) => ({ componentId, pin });

function pinPosition(component, pinId) {
  const pin = CATALOG[component.type].pins.find((candidate) => candidate.id === pinId);
  if (!pin) throw new Error(`Unknown pin ${component.id}:${pinId}`);
  return { x: component.x + pin.x, y: component.y + pin.y };
}

function orthogonalWaypoints(start, requested, end) {
  const points = [...requested, end];
  const result = [];
  let previous = start;
  for (const [index, point] of points.entries()) {
    if (Math.abs(previous.x - point.x) > 1e-9 && Math.abs(previous.y - point.y) > 1e-9) {
      result.push({ x: point.x, y: previous.y });
    }
    if (index < requested.length &&
        (Math.abs(previous.x - point.x) > 1e-9 || Math.abs(previous.y - point.y) > 1e-9)) {
      result.push({ x: point.x, y: point.y });
    }
    previous = point;
  }
  return result;
}

class SchemeBuilder {
  constructor(title) {
    this.title = title;
    this.components = [];
    this.wires = [];
  }

  part(type, id, x, y, params = {}, name = '') {
    const component = createComponent(type, x, y, id);
    Object.assign(component.params, params);
    if (name) component.name = name;
    this.components.push(component);
    return component;
  }

  join(fromId, fromPin, toId, toPin, waypoints = []) {
    const from = this.components.find((part) => part.id === fromId);
    const to = this.components.find((part) => part.id === toId);
    if (!from || !to) throw new Error('A wire references a missing component.');
    this.wires.push({
      id: `W${this.wires.length + 1}`,
      from: pinRef(fromId, fromPin),
      to: pinRef(toId, toPin),
      waypoints: orthogonalWaypoints(
        pinPosition(from, fromPin), waypoints, pinPosition(to, toPin)),
    });
    return this;
  }

  document() {
    return { version: 1, title: this.title, components: this.components, wires: this.wires };
  }
}

function voltageRequested(prompt, fallback) {
  const found = prompt.match(/(?:^|\D)(\d+(?:\.\d+)?)\s*(?:v|volts?)\b/i);
  if (!found) return fallback;
  const voltage = Number(found[1]);
  if (voltage < 3 || voltage > 24) {
    throw new UnsupportedPromptError('This local generator supports 3–24 V example supplies.');
  }
  return voltage;
}

function gainRequested(prompt) {
  const found = prompt.match(/\bgain\s*(?:of|=|:|×|x)?\s*(\d+(?:\.\d+)?)/i)
    || prompt.match(/\b(\d+(?:\.\d+)?)\s*(?:x|×)\s*gain\b/i);
  if (!found) return 10;
  const gain = Number(found[1]);
  if (gain < 2 || gain > 40) {
    throw new UnsupportedPromptError('This local audio amplifier supports gain from 2× to 40×.');
  }
  return gain;
}

function audioAmplifier(prompt) {
  const supply = voltageRequested(prompt, 12);
  const gain = gainRequested(prompt);
  const title = 'Audio amplifier concept';
  const s = new SchemeBuilder(title);
  const feedbackGround = 10000;
  s.part('acsource', 'VIN', -8, 3, {
    amplitude: Math.min(0.12, supply / (gain * 3)), frequency: 1, offset: 0,
  }, 'Audio input · slowed test tone');
  s.part('vsource', 'VCC', -8, -3, { voltage: supply, currentLimit: 2 }, `${supply} V supply`);
  s.part('capacitor', 'CIN', -5, 3, { capacitance: 0.00001 }, 'Input coupling');
  s.part('resistor', 'RB1', -4.5, -1, { resistance: 1000 }, 'Bias upper');
  s.part('resistor', 'RB2', -4.5, -3, { resistance: 1000 }, 'Bias lower');
  s.part('potentiometer', 'P1', -2, 0.5, { resistance: 100000, position: 0.3 }, 'Input volume');
  s.part('opamp', 'U1', 0, 3, {
    gain: 10000, highVoltage: supply, outputResistance: 0.5,
  }, `Non-inverting stage · ${gain}×`);
  s.part('resistor', 'RG', -1, -1, { resistance: feedbackGround }, 'Feedback to bias');
  s.part('resistor', 'RF', 2, 0, { resistance: (gain - 1) * feedbackGround }, 'Feedback');
  s.part('resistor', 'RLOAD', 5, 3, { resistance: 8 }, '8 Ω speaker load (equivalent)');
  s.part('ground', 'GND1', 8, -4);

  s.join('VIN', 'p', 'CIN', 'a', [{ x: -8, y: 3 }]);
  s.join('CIN', 'b', 'P1', 'a', [{ x: -3.8, y: 3 }, { x: -3.8, y: 0.5 }]);
  s.join('VIN', 'n', 'GND1', 'g', [{ x: -8, y: -5 }, { x: 8, y: -5 }]);
  s.join('VCC', 'n', 'GND1', 'g', [{ x: -8, y: -4.7 }, { x: 8, y: -4.7 }]);
  s.join('VCC', 'p', 'RB1', 'a', [{ x: -6.5, y: -2.35 }, { x: -6.5, y: -1 }]);
  s.join('RB1', 'b', 'RB2', 'a', [{ x: -3.1, y: -1 }, { x: -3.1, y: -3 }]);
  s.join('RB2', 'b', 'GND1', 'g', [{ x: -3, y: -4.4 }, { x: 8, y: -4.4 }]);
  s.join('RB1', 'b', 'P1', 'b', [
    { x: -3.5, y: -1 }, { x: -3.5, y: -0.3 },
    { x: -0.7, y: -0.3 }, { x: -0.7, y: 0.5 },
  ]);
  s.join('P1', 'w', 'U1', 'plus', [{ x: -2, y: 3.35 }]);
  s.join('U1', 'minus', 'RG', 'a', [{ x: -2, y: 2.65 }, { x: -2, y: -1 }]);
  s.join('RG', 'b', 'RB1', 'b', [{ x: -2.8, y: -1.5 }, { x: -3, y: -1.5 }]);
  s.join('U1', 'minus', 'RF', 'a', [{ x: 0.5, y: 2.65 }, { x: 0.5, y: 0 }]);
  s.join('RF', 'b', 'U1', 'out', [{ x: 3.5, y: 0 }, { x: 3.5, y: 3 }]);
  s.join('U1', 'out', 'RLOAD', 'a');
  s.join('RLOAD', 'b', 'GND1', 'g', [{ x: 8, y: 3 }]);

  return {
    kind: 'audio-amplifier', title, focusId: 'U1', document: s.document(),
    summary: `${supply} V non-inverting amplifier with feedback set for ${gain}× gain, input volume control, mid-supply bias, and an 8 Ω speaker-equivalent load. The 1 Hz test tone makes the waveform visible; this idealized stage is an educational concept, not a build-ready speaker amplifier.`,
  };
}

function ledDimmer(prompt) {
  const supply = voltageRequested(prompt, 12);
  const title = 'LED dimmer';
  const s = new SchemeBuilder(title);
  const fixed = Math.ceil(Math.max(100, (supply - 2) / 0.02) / 10) * 10;
  s.part('vsource', 'V1', -6, 0, { voltage: supply, currentLimit: 1 });
  s.part('potentiometer', 'P1', -2, 3, { resistance: 1000, position: 0.5 }, 'Brightness control');
  s.part('resistor', 'R1', 1, 3, { resistance: fixed }, 'Current limit');
  s.part('led', 'LED1', 4, 3);
  s.part('ground', 'GND1', 6, -3);
  s.join('V1', 'p', 'P1', 'a', [{ x: -6, y: 3 }]);
  s.join('P1', 'w', 'R1', 'a', [{ x: -1.5, y: 3.65 }, { x: -1.5, y: 3 }]);
  s.join('P1', 'b', 'P1', 'w');
  s.join('R1', 'b', 'LED1', 'a');
  s.join('LED1', 'b', 'GND1', 'g', [{ x: 6, y: 3 }]);
  s.join('GND1', 'g', 'V1', 'n', [{ x: 6, y: -3.7 }, { x: -6, y: -3.7 }]);
  return { kind: 'led-dimmer', title, focusId: 'P1', document: s.document(),
    summary: `${supply} V LED circuit with a variable resistor and fixed current limit. Move the potentiometer position to change brightness.` };
}

function motorDriver(prompt) {
  const supply = voltageRequested(prompt, 12);
  const title = 'DC motor driver';
  const s = new SchemeBuilder(title);
  s.part('vsource', 'V1', -6, 0, { voltage: supply, currentLimit: 5 });
  s.part('dc_motor', 'M1', -1, 3);
  s.part('nmos', 'Q1', 3, 0, { thresholdVoltage: 2, onResistance: 0.25 }, 'Low-side switch');
  s.part('diode', 'D1', 1, 5, {}, 'Flyback diode');
  s.part('logic_input', 'CTRL', -5, -2, { value: true, highVoltage: 5 }, 'Motor on/off');
  s.part('resistor', 'RG', -1, -1.5, { resistance: 100 }, 'Gate resistor');
  s.part('resistor', 'RPD', 1, -3, { resistance: 10000 }, 'Gate pull-down');
  s.part('ground', 'GND1', 6, -4);
  s.join('V1', 'p', 'M1', 'a', [{ x: -6, y: 3 }]);
  s.join('M1', 'b', 'Q1', 'd', [{ x: 3.38, y: 3.65 }]);
  s.join('Q1', 's', 'GND1', 'g', [{ x: 3.38, y: -4 }]);
  s.join('V1', 'n', 'GND1', 'g', [{ x: -6, y: -4.7 }, { x: 6, y: -4.7 }]);
  s.join('CTRL', 'out', 'RG', 'a', [{ x: -2.3, y: -2 }, { x: -2.3, y: -1.5 }]);
  s.join('RG', 'b', 'Q1', 'g', [{ x: 1.5, y: -1.5 }, { x: 1.5, y: 0 }]);
  s.join('Q1', 'g', 'RPD', 'a', [{ x: 1.5, y: 0 }, { x: 1.5, y: -3 }]);
  s.join('RPD', 'b', 'GND1', 'g', [{ x: 3, y: -3.4 }, { x: 6, y: -3.4 }]);
  s.join('M1', 'b', 'D1', 'a', [{ x: 0.5, y: 3 }, { x: 0.5, y: 5 }]);
  s.join('D1', 'b', 'V1', 'p', [{ x: 3, y: 5 }, { x: 3, y: 6 }, { x: -6, y: 6 }]);
  return { kind: 'motor-driver', title, focusId: 'M1', document: s.document(),
    summary: `${supply} V motor switched by an N-channel MOSFET, with a gate pull-down and flyback diode. Toggle the logic input to start or stop the motor.` };
}

function rcFilter(prompt) {
  const supply = voltageRequested(prompt, 5);
  const title = 'RC low-pass filter';
  const s = new SchemeBuilder(title);
  s.part('acsource', 'VIN', -5, 0, { amplitude: supply, frequency: 0.5, offset: 0 });
  s.part('resistor', 'R1', -1, 3, { resistance: 1000 });
  s.part('capacitor', 'C1', 3, 3, { capacitance: 0.001 });
  s.part('voltmeter', 'VM1', 3, 0, {}, 'Filtered output');
  s.part('ground', 'GND1', 6, -3);
  s.join('VIN', 'p', 'R1', 'a', [{ x: -5, y: 3 }]);
  s.join('R1', 'b', 'C1', 'a');
  s.join('R1', 'b', 'VM1', 'a', [{ x: 1, y: 0 }]);
  s.join('C1', 'b', 'GND1', 'g', [{ x: 6, y: 3 }]);
  s.join('VM1', 'b', 'GND1', 'g', [{ x: 5, y: 0 }, { x: 5, y: -3 }]);
  s.join('GND1', 'g', 'VIN', 'n', [{ x: 6, y: -3.7 }, { x: -5, y: -3.7 }]);
  return { kind: 'rc-filter', title, focusId: 'C1', document: s.document(),
    summary: `A 1 kΩ and 1 mF low-pass filter with a 0.5 Hz test signal and output voltmeter. The approximate cutoff is 0.159 Hz.` };
}

function ledCircuit(prompt) {
  const supply = voltageRequested(prompt, 5);
  const title = 'LED circuit';
  const s = new SchemeBuilder(title);
  const resistance = Math.round(Math.max(100, (supply - 2) / 0.02) / 10) * 10;
  s.part('vsource', 'V1', -5, 0, { voltage: supply, currentLimit: 1 });
  s.part('resistor', 'R1', -1, 3, { resistance });
  s.part('led', 'LED1', 3, 3);
  s.part('ground', 'GND1', 5, -3);
  s.join('V1', 'p', 'R1', 'a', [{ x: -5, y: 3 }]);
  s.join('R1', 'b', 'LED1', 'a');
  s.join('LED1', 'b', 'GND1', 'g', [{ x: 5, y: 3 }]);
  s.join('GND1', 'g', 'V1', 'n', [{ x: 5, y: -3.7 }, { x: -5, y: -3.7 }]);
  return { kind: 'led', title, focusId: 'LED1', document: s.document(),
    summary: `${supply} V source, ${resistance} Ω current-limiting resistor, and LED in a closed loop.` };
}

function electromagnet(prompt) {
  const supply = voltageRequested(prompt, 12);
  const title = 'Electromagnet coil';
  const s = new SchemeBuilder(title);
  const resistance = Math.round(Math.max(2, supply / 0.5 - 4) * 10) / 10;
  s.part('vsource', 'V1', -5, 0, { voltage: supply, currentLimit: 1 });
  s.part('switch', 'SW1', -2, 3, { closed: true }, 'Coil switch');
  s.part('resistor', 'R1', 1, 3, { resistance }, 'Current limit');
  s.part('inductor', 'L1', 4, 3, { inductance: 1, resistance: 4 }, 'Electromagnet coil');
  s.part('ground', 'GND1', 6, -3);
  s.join('V1', 'p', 'SW1', 'a', [{ x: -5, y: 3 }]);
  s.join('SW1', 'b', 'R1', 'a');
  s.join('R1', 'b', 'L1', 'a');
  s.join('L1', 'b', 'GND1', 'g', [{ x: 6, y: 3 }]);
  s.join('GND1', 'g', 'V1', 'n', [{ x: 6, y: -3.7 }, { x: -5, y: -3.7 }]);
  return { kind: 'electromagnet', title, focusId: 'L1', document: s.document(),
    summary: `${supply} V source and a switched 1 H coil. Enable Magnetic field to see the current-driven field around the winding.` };
}

function switchedHeater(prompt) {
  if (/\b(mains|wall outlet|household|line voltage|ac heater)\b/i.test(prompt)) {
    throw new UnsupportedPromptError('The switched heater example models a low-voltage DC resistive load, not a mains appliance.');
  }
  if (/\b(transistors?|mosfets?|relays?|thermostats?|thermistors?|arduino|nand|logic gates?)\b/i.test(prompt)) {
    throw new UnsupportedPromptError('This heater example uses a manual switch and resistive load; the requested control circuit needs a different design.');
  }
  const supply = voltageRequested(prompt, 12);
  const resistance = Math.round(supply / 0.8 * 10) / 10;
  const title = 'Switched resistive heater';
  const s = new SchemeBuilder(title);
  s.part('vsource', 'V1', -6, 0, { voltage: supply, currentLimit: 3 }, `${supply} V DC supply`);
  s.part('switch', 'SW1', -3, 3, { closed: true }, 'Heater power switch');
  s.part('ammeter', 'AM1', 0, 3, {}, 'Heater current');
  s.part('resistor', 'HEAT', 3, 3,
    { resistance, thermalResistance: 3, thermalCapacity: 5 },
    'Heater element · resistive equivalent');
  s.part('voltmeter', 'VM1', 3, 0, {}, 'Heater voltage');
  s.part('ground', 'GND1', 6, -3);
  s.join('V1', 'p', 'SW1', 'a', [{ x: -6, y: 3 }]);
  s.join('SW1', 'b', 'AM1', 'a');
  s.join('AM1', 'b', 'HEAT', 'a');
  s.join('HEAT', 'b', 'GND1', 'g', [{ x: 6, y: 3 }]);
  s.join('HEAT', 'a', 'VM1', 'a', [{ x: 1.5, y: 0 }]);
  s.join('VM1', 'b', 'GND1', 'g', [{ x: 6, y: 0 }]);
  s.join('GND1', 'g', 'V1', 'n', [{ x: 6, y: -3.7 }, { x: -6, y: -3.7 }]);
  return {
    kind: 'heater-switch', title, focusId: 'HEAT', document: s.document(),
    summary: `${supply} V DC switched heater example. The ${resistance} Ω resistor is an equivalent heating load: close the switch to dissipate about ${Math.round(supply * supply / resistance)} W and watch its lumped temperature rise. It does not model a mains heater's construction or heat transfer to a room.`,
  };
}

function keyboardDimensions(prompt) {
  const words = { one: 1, two: 2, three: 3, four: 4, five: 5,
    six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
    eleven: 11, twelve: 12, thirteen: 13, fourteen: 14,
    fifteen: 15, sixteen: 16 };
  const number = '(\\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen)';
  const parse = (value) => words[value?.toLowerCase()] ?? Number(value);
  const size = prompt.match(/\b(\d+)\s*(?:x|×|by)\s*(\d+)\b/i)
    || prompt.match(new RegExp(`\\b${number}\\s+rows?\\b.*\\b${number}\\s+columns?\\b`, 'i'));
  const reversed = !size && prompt.match(new RegExp(
    `\\b${number}\\s+columns?\\b.*\\b${number}\\s+rows?\\b`, 'i'));
  const rows = size ? parse(size[1]) : reversed ? parse(reversed[2]) : 3;
  const columns = size ? parse(size[2]) : reversed ? parse(reversed[1]) : 3;
  const keyCount = prompt.match(new RegExp(`\\b${number}\\s*[- ]?keys?\\b`, 'i'));
  if (rows < 2 || rows > 4 || columns < 2 || columns > 4 ||
      keyCount && parse(keyCount[1]) !== rows * columns) {
    throw new UnsupportedPromptError('This local keyboard matrix supports 2–4 rows and 2–4 columns, up to 16 keys.', { terminal: true });
  }
  return { rows, columns };
}

function keyboardMatrix(prompt) {
  if (/\b(diodes?|transistors?|mosfets?|arduino|microcontrollers?|encoders?|decoders?|nand|automatic(?:ally)? scan)\b/i.test(prompt)) {
    throw new UnsupportedPromptError('This keyboard example is a manually selected row-and-column matrix; the requested controller or extra logic needs a different design.');
  }
  const supply = voltageRequested(prompt, 5);
  if (supply !== 5) {
    throw new UnsupportedPromptError('The checked keyboard matrix example uses a 5 V DC supply.');
  }
  const { rows, columns } = keyboardDimensions(prompt);
  const title = `${rows}×${columns} keyboard matrix`;
  const s = new SchemeBuilder(title);
  const rowY = (row) => 3.2 - row * 1.8;
  const columnX = (column) => -2.3 + column * 2.15;
  s.part('vsource', 'VCC', -7.2, 1, { voltage: 5, currentLimit: 1 }, '5 V row supply');
  s.part('ground', 'GND', 6.5, -5.3);
  for (let row = 0; row < rows; row += 1) {
    s.part('switch', `ROW${row}`, -5, rowY(row),
      { closed: row === 0 }, `Select row ${row + 1}`);
    s.join('VCC', 'p', `ROW${row}`, 'a', [{ x: -6.5, y: rowY(row) }]);
    for (let column = 0; column < columns; column += 1) {
      const key = `KEY${row}${column}`;
      s.part('pushbutton', key, columnX(column), rowY(row),
        { pressed: false }, `Key ${row + 1},${column + 1}`);
      s.join(`ROW${row}`, 'b', key, 'a');
      if (row > 0) s.join(`KEY${row - 1}${column}`, 'b', key, 'b');
    }
  }
  for (let column = 0; column < columns; column += 1) {
    const x = columnX(column);
    const key = `KEY${rows - 1}${column}`;
    const pull = `PULL${column}`;
    const meter = `COL${column}`;
    s.part('resistor', pull, x, -3.9, { resistance: 10000 },
      `Column ${column + 1} pull-down`);
    s.part('voltmeter', meter, x, -5.3, {}, `Column ${column + 1} output`);
    s.join(key, 'b', pull, 'a', [
      { x: x + 0.65, y: -3.2 }, { x: x - 0.65, y: -3.2 },
    ]);
    s.join(pull, 'a', meter, 'a');
    s.join(pull, 'b', 'GND', 'g', [{ x: x + 0.65, y: -4.65 }, { x: 6.5, y: -4.65 }]);
    s.join(meter, 'b', 'GND', 'g', [{ x: x + 0.65, y: -5.8 }, { x: 6.5, y: -5.8 }]);
  }
  s.join('VCC', 'n', 'GND', 'g', [{ x: -7.2, y: -6.2 }, { x: 6.5, y: -6.2 }]);
  return {
    kind: 'keyboard-matrix', title, focusId: 'KEY00', document: s.document(),
    summary: `${rows}×${columns} keypad matrix with row-select switches, key pushbuttons, and 10 kΩ column pull-down resistors. Select one row at a time and press a key; the column voltmeters show which column is active. This matrix front end does not scan or decode keys automatically.`,
  };
}

function transistorInverter(prompt) {
  const supply = voltageRequested(prompt, 5);
  const highVoltage = Math.min(supply, 5);
  const title = 'NPN transistor inverter';
  const s = new SchemeBuilder(title);
  s.part('vsource', 'VCC', -6, 1, { voltage: supply, currentLimit: 1 }, `${supply} V supply`);
  s.part('logic_input', 'IN', -6, -2, { value: false, highVoltage }, 'Toggle input');
  s.part('resistor', 'RB', -2.5, -2, { resistance: 4700 }, 'Base resistor');
  s.part('resistor', 'RC', 1, 3, { resistance: 1000 }, 'Collector pull-up');
  s.part('npn', 'Q1', 1, 0, {}, 'NPN switch');
  s.part('voltmeter', 'OUT', 5, 0, {}, 'Inverted output');
  s.part('ground', 'GND', 6, -3);
  s.join('VCC', 'p', 'RC', 'a', [{ x: -6, y: 3 }]);
  s.join('RC', 'b', 'Q1', 'c', [{ x: 2, y: 3 }, { x: 2, y: 0.65 }]);
  s.join('Q1', 'c', 'OUT', 'a', [{ x: 3, y: 0.65 }, { x: 3, y: 0 }]);
  s.join('IN', 'out', 'RB', 'a');
  s.join('RB', 'b', 'Q1', 'b');
  s.join('Q1', 'e', 'GND', 'g', [{ x: 1.38, y: -3 }]);
  s.join('OUT', 'b', 'GND', 'g', [{ x: 6, y: 0 }]);
  s.join('VCC', 'n', 'GND', 'g', [{ x: -6, y: -3.7 }, { x: 6, y: -3.7 }]);
  return { kind: 'transistor-inverter', title, focusId: 'Q1', document: s.document(),
    summary: `${supply} V NPN common-emitter NOT gate. Toggle the input; the collector output goes low when the input goes high. The voltmeter shows the output.` };
}

function transistorNand(prompt) {
  const supply = voltageRequested(prompt, 5);
  if (supply !== 5) {
    throw new UnsupportedPromptError('The checked transistor NAND example uses a 5 V supply.');
  }
  const highVoltage = Math.min(supply, 5);
  const title = 'Two-transistor NAND gate';
  const s = new SchemeBuilder(title);
  s.part('vsource', 'VCC', -7, 1, { voltage: supply, currentLimit: 1 }, `${supply} V supply`);
  s.part('logic_input', 'A', -7, -1, { value: false, highVoltage }, 'Input A');
  s.part('logic_input', 'B', -7, -4, { value: false, highVoltage }, 'Input B');
  s.part('resistor', 'RA', -3, -1, { resistance: 4700 }, 'Base resistor A');
  s.part('resistor', 'RB', -3, -4, { resistance: 4700 }, 'Base resistor B');
  s.part('resistor', 'RC', 1, 4, { resistance: 100 }, 'Output pull-up');
  s.part('npn', 'Q1', 1, 1, {}, 'Upper NPN');
  s.part('npn', 'Q2', 1, -2, {}, 'Lower NPN');
  s.part('resistor', 'RLEAK', 4, -2.5, { resistance: 1000 }, 'Midpoint reference');
  s.part('voltmeter', 'OUT', 5, 1, {}, 'NAND output');
  s.part('ground', 'GND', 6, -5);
  s.join('VCC', 'p', 'RC', 'a', [{ x: -7, y: 4 }]);
  s.join('RC', 'b', 'Q1', 'c', [{ x: 2, y: 4 }, { x: 2, y: 1.65 }]);
  s.join('Q1', 'c', 'OUT', 'a', [{ x: 3, y: 1.65 }, { x: 3, y: 1 }]);
  s.join('Q1', 'e', 'Q2', 'c', [{ x: 2, y: 0.35 }, { x: 2, y: -1.35 }]);
  s.join('Q2', 'c', 'RLEAK', 'a', [{ x: 2.5, y: -1.35 }, { x: 2.5, y: -2.5 }]);
  s.join('RLEAK', 'b', 'GND', 'g', [{ x: 6, y: -2.5 }]);
  s.join('Q2', 'e', 'GND', 'g', [{ x: 1.38, y: -5 }]);
  s.join('A', 'out', 'RA', 'a');
  s.join('RA', 'b', 'Q1', 'b');
  s.join('B', 'out', 'RB', 'a');
  s.join('RB', 'b', 'Q2', 'b');
  s.join('OUT', 'b', 'GND', 'g', [{ x: 6, y: 1 }]);
  s.join('VCC', 'n', 'GND', 'g', [{ x: -7, y: -5.7 }, { x: 6, y: -5.7 }]);
  return { kind: 'transistor-nand', title, focusId: 'Q1', document: s.document(),
    summary: `${supply} V NAND gate made from two NPN switches in series and a collector pull-up. Toggle A and B; the output goes low only when both inputs are high.` };
}

function rejectUnsupportedRequests(text) {
  if (/\b(rf|radio|microwave|antenna|transmitter|transceiver|receiver|wi-?fi|wireless|bluetooth|usb)\b/.test(text)) {
    throw new UnsupportedPromptError('This local version cannot build radio, wireless, or USB circuits.');
  }
  if (/\b(high[ -]?pass|band[ -]?pass|band[ -]?stop|notch)\b/.test(text)) {
    throw new UnsupportedPromptError('This local version can build an RC low-pass filter.');
  }
}

/** Counter wording must never be treated as a generic transistor NAND request. */
export function isCounterIntent(prompt) {
  const text = String(prompt ?? '').toLowerCase().replace(/\bcounter[- ]clockwise\b/g, '');
  return /\bcounters?\b/.test(text) ||
    /\b(?:count|counts|counting)\b/.test(text) &&
      /\b(?:transistor|bjt|npn|mosfet|binary|logic|clock|pulses?|bits?|circuit)\b/.test(text);
}

/** The current discrete counter generator has one checked, two-bit topology. */
export function validateCounterRequest(prompt) {
  const text = String(prompt ?? '').toLowerCase();
  const numberedBits = text.match(/\b(\d+)\s*[- ]?\s*bits?\b/)
    || text.match(/\bbits?\s*(?:[:=]|of)?\s*(\d+)\b/);
  const wordBits = text.match(/\b(one|two|three|four|five|six|seven|eight|nine|ten)\s*[- ]?\s*bits?\b/);
  const wordCounts = { one: 1, two: 2, three: 3, four: 4, five: 5,
    six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
  const bits = numberedBits ? Number(numberedBits[1])
    : wordBits ? wordCounts[wordBits[1]] : null;
  if (bits !== null && bits !== 2) {
    throw new UnsupportedPromptError('The checked local transistor counter supports exactly 2 bits.', { terminal: true });
  }
  const stages = text.match(/\b(\d+)\s*[- ]?\s*stages?\b/);
  if (stages && Number(stages[1]) !== 2) {
    throw new UnsupportedPromptError('The checked local transistor counter supports exactly 2 counting stages.', { terminal: true });
  }
  if (/\b(?:mod|modulo|modulus|decimal|decade|bcd|synchronous|down|up[-/]down|ring|johnson|gray)\b|\bmod[- ]?\d+\b|\bcounts?\s+(?:to|up to|from)\s+\d+\b/i.test(text)) {
    throw new UnsupportedPromptError('The checked local transistor counter is a 2-bit asynchronous binary up counter; decimal, modulus, and other counter variants need a different design.', { terminal: true });
  }
  const requestedVoltage = text.match(/(?:^|\D)(\d+(?:\.\d+)?)\s*(?:v|volts?)\b/);
  if (requestedVoltage && Number(requestedVoltage[1]) !== 5) {
    throw new UnsupportedPromptError('The checked local transistor counter uses a 5 V supply.', { terminal: true });
  }
  if (/\b(?:bjt|npn|pnp|nand|not[- ]?and|ttl|cmos)\b/.test(text)) {
    throw new UnsupportedPromptError('The checked local transistor counter uses discrete NMOS transistor NOR stages.', { terminal: true });
  }
}

function namedCircuitIntents(text) {
  return {
    counterIntent: isCounterIntent(text),
    heaterIntent: /\b(heater|heating|heat element)\b/.test(text),
    keyboardIntent: /\b(keyboard|keypad|key matrix)\b/.test(text),
  };
}

function rejectMixedCircuitIntents({ counterIntent, heaterIntent, keyboardIntent }) {
  if (Number(counterIntent) + Number(heaterIntent) + Number(keyboardIntent) > 1) {
    throw new UnsupportedPromptError('This request combines different circuits. Describe one circuit at a time.');
  }
}

function hasKindEvidence(kind, text) {
  switch (kind) {
    case 'transistor-inverter':
      return /\b(inverter|not gate|invert(?:s|ed|ing)?)\b/.test(text);
    case 'transistor-nand':
      return /\b(nand|not[- ]?and)\b/.test(text);
    case 'transistor-counter':
      return isCounterIntent(text);
    case 'audio-amplifier':
      return /\b(audio|sound|speaker|microphone|music|headphone|amplif(?:ier|y|ication)|amp|volume)\b/.test(text);
    case 'led-dimmer':
      return /\b(led|light[ -]?emitting diode|lamp|light)\b/.test(text) &&
        /\b(dim(?:mer|mable)?|brightness|adjustable|variable|control(?:ler)?)\b/.test(text);
    case 'motor-driver':
      return /\b(motor|fan)\b/.test(text);
    case 'rc-filter':
      return /\b(rc|low[ -]?pass)\b/.test(text) ||
        /\bfilter\b/.test(text) && /\b(circuit|electronic|resistor|capacitor)\b/.test(text);
    case 'led':
      return /\b(led|light[ -]?emitting diode)\b/.test(text);
    case 'electromagnet':
      return /\b(electromagnet|solenoid|magnetic|coil)\b/.test(text);
    case 'heater-switch':
      return /\b(heater|heating|heat element)\b/.test(text);
    case 'keyboard-matrix':
      return /\b(keyboard|keypad|key matrix)\b/.test(text);
    default:
      return false;
  }
}

function classify(prompt) {
  const text = prompt.toLowerCase();
  rejectUnsupportedRequests(text);
  const { counterIntent, heaterIntent, keyboardIntent } = namedCircuitIntents(text);
  rejectMixedCircuitIntents({ counterIntent, heaterIntent, keyboardIntent });
  if (counterIntent) {
    validateCounterRequest(prompt);
    return generateTransistorCounter;
  }
  if (heaterIntent) return switchedHeater;
  if (keyboardIntent) return keyboardMatrix;
  if (!/\bcmos\b/.test(text) && /\b(nand)\b/.test(text)) return transistorNand;
  if (!/\bcmos\b/.test(text) && /\b(inverter|not gate|invert)\b/.test(text)) return transistorInverter;
  if (/\b(audio|sound|speaker|microphone|music|headphone|amplif(?:ier|y|ication)|amp)\b/.test(text)) return audioAmplifier;
  if (/\b(led|light[ -]?emitting diode)\b/.test(text) &&
      /\b(dim(?:mer)?|brightness|adjustable|variable|control)\b/.test(text)) return ledDimmer;
  if (/\b(motor|fan)\b/.test(text)) return motorDriver;
  if (/\b(rc|low[ -]?pass|filter)\b/.test(text)) return rcFilter;
  if (/\b(electromagnet|solenoid|magnetic|coil)\b/.test(text)) return electromagnet;
  if (/\b(led|light[ -]?emitting diode)\b/.test(text)) return ledCircuit;
  throw new UnsupportedPromptError(`I can build an ${SUPPORTED} locally. Try one of those circuits.`);
}

const BUILDERS = Object.freeze({
  'transistor-inverter': transistorInverter,
  'transistor-nand': transistorNand,
  'transistor-counter': generateTransistorCounter,
  'audio-amplifier': audioAmplifier,
  'led-dimmer': ledDimmer,
  'motor-driver': motorDriver,
  'rc-filter': rcFilter,
  led: ledCircuit,
  electromagnet,
  'heater-switch': switchedHeater,
  'keyboard-matrix': keyboardMatrix,
});

function validatePlan(plan) {
  const { document, focusId } = plan;
  const ids = new Set();
  for (const part of document.components) {
    if (!CATALOG[part.type] || !part.id || ids.has(part.id) ||
        !Number.isFinite(part.x) || !Number.isFinite(part.y)) {
      throw new Error('The generated circuit contains an invalid component.');
    }
    ids.add(part.id);
  }
  if (!ids.has(focusId)) throw new Error('The generated circuit has no focus component.');
  const wireIds = new Set();
  for (const wire of document.wires) {
    const from = document.components.find((part) => part.id === wire.from.componentId);
    const to = document.components.find((part) => part.id === wire.to.componentId);
    if (wireIds.has(wire.id) || !from || !to ||
        !CATALOG[from.type].pins.some((pin) => pin.id === wire.from.pin) ||
        !CATALOG[to.type].pins.some((pin) => pin.id === wire.to.pin) ||
        wire.from.componentId === wire.to.componentId && wire.from.pin === wire.to.pin) {
      throw new Error('The generated circuit contains an invalid wire.');
    }
    wireIds.add(wire.id);
  }
  if (!document.components.some((part) => part.type === 'ground') ||
      !document.components.some((part) => ['vsource', 'acsource', 'battery'].includes(part.type))) {
    throw new Error('The generated circuit is missing its supply or ground.');
  }
  const analysis = analyzeCircuit(document);
  if (analysis.warnings.some((warning) => /invalid wire|unknown or duplicate|ground is not connected|no ground reference/i.test(warning))) {
    throw new Error(`The generated circuit failed validation: ${analysis.warnings.join(' ')}`);
  }
  return plan;
}

/** Build one of the supported schemes after a local classifier resolves its kind. */
export function generateSchemeByKind(kind, prompt = '') {
  const build = Object.hasOwn(BUILDERS, kind) ? BUILDERS[kind] : null;
  if (!build) throw new UnsupportedPromptError(`Unsupported circuit type. Try an ${SUPPORTED}.`);
  if (typeof prompt !== 'string' || prompt.length > 500) {
    throw new UnsupportedPromptError('Keep the request under 500 characters.');
  }
  if (prompt.trim()) {
    const text = prompt.toLowerCase();
    rejectUnsupportedRequests(text);
    const intents = namedCircuitIntents(text);
    rejectMixedCircuitIntents(intents);
    if (intents.counterIntent && kind !== 'transistor-counter' ||
        intents.heaterIntent && kind !== 'heater-switch' ||
        intents.keyboardIntent && kind !== 'keyboard-matrix') {
      throw new UnsupportedPromptError('The selected circuit type does not match the request.');
    }
    if (kind === 'transistor-counter') validateCounterRequest(prompt);
    if (!hasKindEvidence(kind, text)) {
      throw new UnsupportedPromptError(`The request does not describe an ${SUPPORTED}. Describe the circuit you want in more detail.`);
    }
  }
  return validatePlan(build(prompt));
}

/** Build a validated, simulation-ready example from a prompt, entirely on device. */
export function generateLocalScheme(prompt, { kindOverride } = {}) {
  if (typeof prompt !== 'string' || !prompt.trim()) {
    throw new UnsupportedPromptError('Describe the circuit you want to build.');
  }
  const clean = prompt.trim();
  if (clean.length > 500) throw new UnsupportedPromptError('Keep the request under 500 characters.');
  if (kindOverride !== undefined) return generateSchemeByKind(kindOverride, clean);
  return validatePlan(classify(clean)(clean));
}
