import assert from 'node:assert/strict';
import { createDefaultCircuit, analyzeCircuit } from '../src/circuitModel.js';
import { generateLocalScheme } from '../src/localCircuitPlanner.js';
import { applyCircuitEdit } from '../src/aiCircuitEditor.js';

const none = { type: 'none', count: 0, logic: 'none' };

function preserve(original, edited) {
  for (const part of original.components) {
    assert.deepEqual(edited.components.find((item) => item.id === part.id), part,
      `${part.id} must retain all original properties.`);
  }
  for (const wire of original.wires) {
    assert.deepEqual(edited.wires.find((item) => item.id === wire.id), wire,
      `${wire.id} must retain both endpoints and route.`);
  }
}

function settled(document, change = () => {}) {
  const trial = structuredClone(document);
  change(trial);
  let state = null;
  let result;
  for (let frame = 0; frame < 24; frame += 1) {
    result = analyzeCircuit(trial, 1 / 60, state);
    state = result.state;
    assert.ok(result.converged && !result.warnings.length,
      result.warnings.join('; '));
  }
  return result;
}

const starter = createDefaultCircuit();
const starterCopy = structuredClone(starter);
const ten = applyCircuitEdit(starter, {
  intent: 'add', objective: 'power_addition',
  components: [{ type: 'led', count: 10 }],
  targetIds: [], connection: 'parallel', control: none,
}, 'add 10 LEDs');
assert.deepEqual(starter, starterCopy, 'The edit must not mutate the source document.');
preserve(starter, ten.document);
assert.equal(ten.document.components.filter((part) => part.type === 'led').length, 10);
assert.equal(ten.document.components.filter((part) =>
  part.name === 'LED current limit').length, 10);
const added = ten.document.components.slice(starter.components.length);
const originalRight = Math.max(...starter.components.map((part) => part.x));
for (const part of added) {
  assert.ok(part.x >= originalRight + 2.5,
    `${part.id} belongs in a clear section beside the existing diagram.`);
  assert.ok(Math.abs(part.x) <= ten.document.boardSize.width / 2 - 1.5 &&
    Math.abs(part.y) <= ten.document.boardSize.height / 2 - 1.5,
  `${part.id} must fit on the expanded editor board.`);
  assert.ok(ten.document.components.filter((item) => item.id !== part.id)
    .every((other) => Math.hypot(part.x - other.x, part.y - other.y) >= 2.3),
  `${part.id} must not overlap another part.`);
}
for (let index = 0; index < added.length; index += 2) {
  assert.equal(added[index].type, 'resistor');
  assert.equal(added[index + 1].type, 'led');
  assert.equal(added[index].y, added[index + 1].y,
    'Each LED must align with its current-limit resistor.');
}
const powered = settled(ten.document);
for (const led of ten.document.components.filter((part) => part.type === 'led')) {
  assert.ok(Math.abs(powered.componentReadouts[led.id]?.current || 0) > 0.001,
    `${led.id} must receive power.`);
}

const styled = applyCircuitEdit(starter, {
  intent: 'add', objective: 'power_addition',
  components: [{ type: 'led', count: 1 }], targetIds: [],
  connection: 'parallel', control: none,
}, 'Add a blue LED with a 470 Ω resistor');
const styledLed = styled.document.components.find((part) => part.id === styled.focusId);
assert.equal(styledLed.params.color, '#478bff');
assert.equal(styled.document.components.find((part) =>
  part.name === 'LED current limit').params.resistance, 470);
preserve(starter, styled.document);

const independent = applyCircuitEdit(starter, {
  intent: 'add', objective: 'power_addition',
  components: [{ type: 'led', count: 2 }], targetIds: [],
  connection: 'parallel',
  control: { type: 'switch', count: 2, logic: 'any' },
}, 'Add one red LED with its own 330 Ω resistor and one blue LED with its own 680 Ω resistor. Each LED needs a separate toggle switch.');
preserve(starter, independent.document);
const newParts = independent.document.components.slice(starter.components.length);
const branchLeds = newParts.filter((part) => part.type === 'led');
const branchResistors = newParts.filter((part) => part.type === 'resistor');
const branchSwitches = newParts.filter((part) => part.type === 'switch');
assert.equal(branchLeds.length, 2);
assert.equal(branchSwitches.length, 2);
assert.deepEqual(branchLeds.map((part) => part.params.color).sort(),
  ['#478bff', '#f56f57']);
assert.deepEqual(branchResistors.map((part) => part.params.resistance).sort((a, b) => a - b),
  [330, 680]);
for (const active of branchSwitches) {
  const readings = settled(independent.document, (circuit) => {
    for (const control of circuit.components.filter((part) =>
      branchSwitches.some((item) => item.id === part.id))) {
      control.params.closed = control.id === active.id;
    }
  }).componentReadouts;
  assert.equal(branchLeds.filter((part) =>
    Math.abs(readings[part.id]?.current || 0) > 0.0005).length, 1,
  'Operating one added branch switch must light only one added LED.');
}

const colorBanks = applyCircuitEdit(starter, {
  intent: 'add', objective: 'power_addition',
  components: [{ type: 'led', count: 10 }], targetIds: [],
  connection: 'parallel', control: none,
}, 'Add five red LEDs and five blue LEDs, with a 330 Ω resistor for each LED.');
const bankLeds = colorBanks.document.components.filter((part) => part.type === 'led');
assert.equal(bankLeds.filter((part) => part.params.color === '#f56f57').length, 5);
assert.equal(bankLeds.filter((part) => part.params.color === '#478bff').length, 5);

const motor = generateLocalScheme('Make a DC motor driver').document;
const metered = applyCircuitEdit(motor, {
  intent: 'measure', objective: 'measure_load_voltage',
  components: [{ type: 'voltmeter', count: 1 }],
  targetIds: ['M1'], connection: 'across', control: none,
}, 'Add a voltmeter across the motor terminals');
preserve(motor, metered.document);
const reading = settled(metered.document);
assert.ok(Math.abs(reading.componentReadouts[metered.focusId].voltage -
  reading.componentReadouts.M1.voltage) < 0.001,
'The added meter must read motor terminal voltage.');

const counter = generateLocalScheme('make counting transistor logic').document;
const counterMeter = applyCircuitEdit(counter, {
  intent: 'measure', objective: 'measure_load_voltage',
  components: [{ type: 'voltmeter', count: 1 }],
  targetIds: ['B0_NC_PU'], connection: 'across', control: none,
});
preserve(counter, counterMeter.document);
assert.equal(counterMeter.document.components.length, counter.components.length + 1);

const heater = generateLocalScheme('Build an electric heater with a switch').document;
const indicator = applyCircuitEdit(heater, {
  intent: 'add', objective: 'other',
  components: [{ type: 'led', count: 1 }, { type: 'switch', count: 1 },
    { type: 'resistor', count: 1 }],
  targetIds: ['SW1'], connection: 'auto', control: none,
}, 'Add an LED indicator that lights only while the heater switch is closed');
preserve(heater, indicator.document);
const lampCurrent = (closed) => {
  const result = settled(indicator.document, (document) => {
    document.components.find((part) => part.id === 'SW1').params.closed = closed;
  });
  return Math.abs(result.componentReadouts[indicator.focusId]?.current || 0);
};
const off = lampCurrent(false);
const on = lampCurrent(true);
assert.ok(on > 0.001 && off < on * 0.1,
  'The indicator must respond to the existing heater switch.');

const changed = applyCircuitEdit(starter, {
  intent: 'change', objective: 'set_value', components: [],
  targetIds: ['R1'], connection: 'auto', control: none,
  changes: [{ id: 'R1', parameter: 'resistance', value: '470 Ω' }],
}, 'Set R1 to 470 ohms');
assert.equal(changed.document.components.find((part) => part.id === 'R1').params.resistance, 470);
for (const part of starter.components.filter((item) => item.id !== 'R1')) {
  assert.deepEqual(changed.document.components.find((item) => item.id === part.id), part);
}
assert.deepEqual(changed.document.wires, starter.wires);
assert.equal(starter.components.find((part) => part.id === 'R1').params.resistance, 24);

assert.throws(() => applyCircuitEdit(starter, {
  intent: 'change', objective: 'set_value', components: [],
  targetIds: ['R1'], connection: 'auto', control: none,
  changes: [{ id: 'R1', parameter: 'resistance', value: '-1 Ω' }],
}), /could not match the requested value/i);

assert.throws(() => applyCircuitEdit(starter, {
  intent: 'add', objective: 'other', components: [{ type: 'led', count: 1 }],
  targetIds: [], connection: 'auto', control: none,
}), /could not connect this edit safely/i);
assert.deepEqual(starter, starterCopy);

console.log('AI circuit editor passed additive preservation, exact counts, placement, meter, and switch behavior.');
