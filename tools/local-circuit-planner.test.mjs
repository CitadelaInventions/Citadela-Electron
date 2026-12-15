import assert from 'node:assert/strict';
import { analyzeCircuit } from '../src/circuitModel.js';
import { CATALOG } from '../src/componentCatalog.js';
import { advanceThermal, createThermalState } from '../src/thermalModel.js';
import { missingRequestedComponents, unmodeledRequestReason } from '../src/aiPromptCoverage.js';
import {
  generateLocalScheme, generateSchemeByKind, isCounterIntent, UnsupportedPromptError,
} from '../src/localCircuitPlanner.js';

const examples = new Map([
  ['audio-amplifier', 'Build a 12 V audio amplifier with volume control and gain of 10'],
  ['led-dimmer', 'Make an adjustable LED dimmer'],
  ['motor-driver', 'Create a DC motor driver'],
  ['rc-filter', 'Make an RC low-pass filter'],
  ['led', 'Build a 5 V LED circuit'],
  ['electromagnet', 'Create a switched electromagnet coil'],
  ['transistor-inverter', 'Create an NPN transistor inverter'],
  ['transistor-nand', 'Create a two-transistor NAND gate'],
  ['transistor-counter', 'Make counting transistor logic'],
  ['heater-switch', 'Build an electric heater with a switch'],
  ['keyboard-matrix', 'Make a keyboard using rows and columns and resistors'],
]);

for (const [kind, prompt] of examples) {
  const plan = generateLocalScheme(prompt);
  assert.equal(plan.kind, kind);
  assert.ok(plan.title && plan.summary && plan.focusId);
  assert.equal(plan.document.title, plan.title);
  assert.ok(plan.document.components.some((part) => part.id === plan.focusId));
  assert.ok(plan.document.wires.length >= 4);
  const byId = new Map(plan.document.components.map((part) => [part.id, part]));
  for (const wire of plan.document.wires) {
    const endpoints = [wire.from, wire.to].map((end) => {
      const part = byId.get(end.componentId);
      const pin = CATALOG[part.type].pins.find((item) => item.id === end.pin);
      return { x: part.x + pin.x, y: part.y + pin.y };
    });
    const path = [endpoints[0], ...wire.waypoints, endpoints[1]];
    for (let index = 1; index < path.length; index += 1) {
      assert.ok(Math.abs(path[index].x - path[index - 1].x) < 1e-9 ||
        Math.abs(path[index].y - path[index - 1].y) < 1e-9,
      `${kind} ${wire.id} must use only 90° segments`);
    }
  }
  let state = null;
  let result;
  for (let step = 0; step < 120; step += 1) {
    result = analyzeCircuit(plan.document, 1 / 60, state);
    state = result.state;
  }
  assert.equal(result.converged, true, `${kind} must converge`);
  assert.deepEqual(result.warnings, [], `${kind} must have no topology warnings`);
  assert.deepEqual(generateSchemeByKind(kind, prompt).document, plan.document,
    `${kind} should produce a stable local document`);
}

const audio = generateLocalScheme('Make an audio amplifier with volume control');
assert.deepEqual(missingRequestedComponents('Make an audio amplifier with volume control', audio.document), []);
assert.deepEqual(missingRequestedComponents('Make an audio amplifier with an NPN transistor', audio.document),
  ['NPN transistor']);
assert.ok(missingRequestedComponents('Make a motor driver with a switch',
  generateLocalScheme('Make a motor driver').document).includes('switch'));
assert.ok(missingRequestedComponents('Make a CMOS NAND gate',
  generateLocalScheme('Make a transistor NAND gate').document).includes('CMOS PMOS/NMOS pair'));
assert.match(unmodeledRequestReason('Build a WiFi radio transceiver with USB'), /Radio/);
assert.equal(unmodeledRequestReason('Build a high-pass RC filter'), null);
assert.equal(audio.document.components.find((part) => part.id === 'RLOAD').params.resistance, 8);
assert.match(audio.document.components.find((part) => part.id === 'RLOAD').name,
  /speaker load \(equivalent\)/);
assert.equal(audio.document.components.find((part) => part.id === 'P1').type, 'potentiometer');
assert.match(audio.summary, /educational concept/);

function outputSwing(position) {
  const plan = generateSchemeByKind('audio-amplifier');
  plan.document.components.find((part) => part.id === 'P1').params.position = position;
  let state = null;
  let minimum = Infinity;
  let maximum = -Infinity;
  for (let step = 0; step < 600; step += 1) {
    const result = analyzeCircuit(plan.document, 1 / 60, state);
    state = result.state;
    if (step > 480) {
      const output = result.nodeVoltages[result.pinNodes['U1:out']];
      minimum = Math.min(minimum, output);
      maximum = Math.max(maximum, output);
    }
  }
  return maximum - minimum;
}
assert.ok(outputSwing(0.01) > outputSwing(0.99) * 20,
  'The audio volume control should visibly attenuate the output');

function transistorOutput(kind, inputValues) {
  const plan = generateSchemeByKind(kind);
  const inputs = plan.document.components.filter((part) => part.type === 'logic_input');
  inputs.forEach((part, index) => { part.params.value = inputValues[index]; });
  let state = null;
  let result;
  for (let step = 0; step < 120; step += 1) {
    result = analyzeCircuit(plan.document, 1 / 60, state);
    state = result.state;
  }
  assert.equal(result.converged, true, `${kind} ${inputValues} must settle`);
  assert.deepEqual(result.warnings, [], `${kind} ${inputValues} must have no warnings`);
  return result.nodeVoltages[result.pinNodes['OUT:a']];
}
assert.ok(transistorOutput('transistor-inverter', [false]) > 4);
assert.ok(transistorOutput('transistor-inverter', [true]) < 0.5);
for (const [a, b, high] of [[false, false, true], [false, true, true],
  [true, false, true], [true, true, false]]) {
  const output = transistorOutput('transistor-nand', [a, b]);
  assert.ok(high ? output > 4 : output < 0.5,
    `NAND ${a}, ${b} should be ${high ? 'high' : 'low'}, got ${output} V`);
}

const heater = generateLocalScheme('Build a 12 V electric heater with a switch');
const element = heater.document.components.find((part) => part.id === 'HEAT');
assert.equal(element.type, 'resistor');
assert.match(element.name, /equivalent/);
assert.match(heater.summary, /DC.*equivalent heating load/s);
let heaterElectricalState = null;
let heaterThermalState = createThermalState();
let heaterAnalysis;
for (let step = 0; step < 60; step += 1) {
  heaterAnalysis = analyzeCircuit(heater.document, 1, heaterElectricalState);
  heaterElectricalState = heaterAnalysis.state;
  heaterThermalState = advanceThermal(heaterThermalState, heater.document, heaterAnalysis, 1);
}
assert.ok(heaterAnalysis.componentReadouts.HEAT.power > 9,
  'Closing the switch must make the heater dissipate power');
const hotTemperature = heaterThermalState.components.HEAT.temperatureC;
assert.ok(hotTemperature > 40, 'The powered element must heat up');
heater.document.components.find((part) => part.id === 'SW1').params.closed = false;
for (let step = 0; step < 60; step += 1) {
  heaterAnalysis = analyzeCircuit(heater.document, 1, heaterElectricalState);
  heaterElectricalState = heaterAnalysis.state;
  heaterThermalState = advanceThermal(heaterThermalState, heater.document, heaterAnalysis, 1);
}
assert.ok(heaterAnalysis.componentReadouts.HEAT.power < 1e-6,
  'Opening the switch must stop heater power');
assert.ok(heaterThermalState.components.HEAT.temperatureC < hotTemperature - 15,
  'The unpowered element must cool');

const keyboard = generateLocalScheme('Make a keyboard using rows and columns and resistors');
assert.equal(keyboard.document.components.filter((part) => part.type === 'pushbutton').length, 9);
assert.equal(keyboard.document.components.filter((part) => part.id.startsWith('ROW')).length, 3);
assert.equal(keyboard.document.components.filter((part) => part.id.startsWith('PULL')).length, 3);
assert.ok(keyboard.document.components.filter((part) => part.id.startsWith('PULL'))
  .every((part) => part.params.resistance === 10000));
assert.match(keyboard.summary, /does not scan or decode keys automatically/);

function keyboardColumns(document) {
  const analysis = analyzeCircuit(document);
  assert.equal(analysis.converged, true);
  assert.deepEqual(analysis.warnings, []);
  return document.components.filter((part) => part.id.startsWith('COL'))
    .map((part) => analysis.componentReadouts[part.id].voltage);
}

const fourByFour = generateLocalScheme('Make a 4x4 keypad matrix');
assert.equal(fourByFour.document.components.filter((part) => part.type === 'pushbutton').length, 16);
for (let row = 0; row < 4; row += 1) {
  for (let column = 0; column < 4; column += 1) {
    for (const part of fourByFour.document.components) {
      if (part.id.startsWith('ROW')) part.params.closed = part.id === `ROW${row}`;
      if (part.id.startsWith('KEY')) part.params.pressed = part.id === `KEY${row}${column}`;
    }
    const outputs = keyboardColumns(fourByFour.document);
    outputs.forEach((voltage, index) => {
      assert.ok(index === column ? voltage > 4.9 : voltage < 0.1,
        `Key ${row},${column} should energize only column ${column}; column ${index} was ${voltage} V`);
    });
  }
}
fourByFour.document.components.find((part) => part.id === 'ROW0').params.closed = true;
fourByFour.document.components.find((part) => part.id === 'ROW3').params.closed = false;
fourByFour.document.components.find((part) => part.id === 'KEY30').params.pressed = true;
assert.ok(keyboardColumns(fourByFour.document).every((voltage) => voltage < 0.1),
  'A key on an unselected row must not raise a sensed column');
assert.equal(generateLocalScheme('3 rows and 2 columns keyboard matrix').document.components
  .filter((part) => part.type === 'pushbutton').length, 6);
assert.equal(generateLocalScheme('2 columns and 3 rows keypad').document.components
  .filter((part) => part.type === 'pushbutton').length, 6);
assert.equal(generateLocalScheme('A keypad has three rows and two columns.').document.components
  .filter((part) => part.type === 'pushbutton').length, 6);
assert.equal(generateLocalScheme('Build a keypad with two columns and three rows.').document.components
  .filter((part) => part.type === 'pushbutton').length, 6);

for (const prompt of [
  'counting transistor logic',
  'make a transistor counter',
  'build a 2-bit binary counter from transistors',
  'count clock pulses with transistor logic',
]) {
  assert.equal(isCounterIntent(prompt), true);
  assert.equal(generateLocalScheme(prompt).kind, 'transistor-counter',
    `${prompt} must never be treated as another transistor circuit`);
  assert.equal(generateSchemeByKind('transistor-counter', prompt).kind, 'transistor-counter');
  assert.throws(() => generateSchemeByKind('transistor-nand', prompt), UnsupportedPromptError);
  assert.throws(() => generateSchemeByKind('transistor-inverter', prompt), UnsupportedPromptError);
}
assert.throws(() => generateSchemeByKind('transistor-counter', 'build transistor logic'),
  UnsupportedPromptError, 'A counter kind override needs explicit counter intent');
for (const prompt of [
  'build a 1-bit transistor counter', 'build a 3-bit transistor counter',
  'build a 4 bit binary counter', 'build a three-bit counter',
  'build a decimal counter', 'build a mod-10 counter', 'build a modulus 4 counter',
  'build a 3-stage transistor counter', 'build a 9 V transistor counter',
  'build an NPN BJT counter', 'build a NAND gate transistor counter',
]) {
  assert.throws(() => generateLocalScheme(prompt), (error) =>
    error instanceof UnsupportedPromptError && error.terminal === true,
  `${prompt} should report the counter generator's fixed topology`);
}
for (const prompt of ['5x5 keyboard matrix', '1x4 keypad matrix', '9-key 4x4 keyboard matrix',
  'five rows and two columns keypad', 'six keys with two rows and two columns keypad']) {
  assert.throws(() => generateLocalScheme(prompt), (error) =>
    error instanceof UnsupportedPromptError && error.terminal === true,
  `${prompt} should report the supported keyboard dimensions`);
}
assert.equal(isCounterIntent('counter-clockwise motor'), false);
for (const prompt of [
  'make transistor logic gates',
  'make a keyboard matrix and an electric heater',
  'make a transistor-controlled electric heater with a switch',
  'make a keyboard matrix with transistor logic',
  'make a NAND gate and keyboard matrix',
]) {
  assert.throws(() => generateLocalScheme(prompt), UnsupportedPromptError,
    `${prompt} should not become an unrelated built-in template`);
}
assert.throws(() => generateSchemeByKind('transistor-nand',
  'make a NAND gate counter from transistors'), UnsupportedPromptError);
assert.throws(() => generateSchemeByKind('heater-switch',
  'make a keyboard-controlled electric heater'), UnsupportedPromptError);

for (const voltage of [3, 24]) {
  const plan = generateLocalScheme(`Build a ${voltage} V LED dimmer`);
  const fixed = plan.document.components.find((part) => part.id === 'R1').params.resistance;
  assert.ok(fixed >= Math.max(100, (voltage - 2) / 0.02));
  plan.document.components.find((part) => part.id === 'P1').params.position = 0.001;
  const result = analyzeCircuit(plan.document);
  assert.ok(result.componentReadouts.LED1.current <= 0.021,
    `${voltage} V dimmer should limit LED current even at full brightness`);
}

const higherGain = generateLocalScheme('Make a 9 V audio amp with gain 20');
assert.equal(higherGain.document.components.find((part) => part.id === 'VCC').params.voltage, 9);
assert.equal(higherGain.document.components.find((part) => part.id === 'RF').params.resistance, 190000);
assert.equal(generateLocalScheme('a light brightness controller',
  { kindOverride: 'led-dimmer' }).kind, 'led-dimmer');

for (const request of ['', 'radio transmitter', 'high-pass filter', 'make a 230 V LED',
  'audio amplifier with gain 100', '9 V transistor NAND gate', 'LED '.repeat(151),
  'mains electric heater with a switch', '24 V keypad matrix', '5x5 keyboard matrix',
  '9-key 4x4 keyboard matrix']) {
  assert.throws(() => generateLocalScheme(request), UnsupportedPromptError);
}
assert.throws(() => generateSchemeByKind('radio-transmitter'), UnsupportedPromptError);
assert.throws(() => generateLocalScheme('Build a radio transmitter',
  { kindOverride: 'radio-transmitter' }), UnsupportedPromptError);
assert.throws(() => generateLocalScheme('Build a WiFi radio transceiver with a USB interface',
  { kindOverride: 'rc-filter' }), UnsupportedPromptError);
assert.throws(() => generateSchemeByKind('rc-filter', 'Build an air filter'),
  UnsupportedPromptError);
assert.throws(() => generateLocalScheme('Build an LED circuit',
  { kindOverride: 'audio-amplifier' }), UnsupportedPromptError);

console.log('Local circuit planner checks passed: eleven schemes, transistor truth tables, two-bit counter intent, heater thermal behavior, keyboard matrix scanning, topology, live behavior, current limit, parameter parsing, and unsupported prompts.');
