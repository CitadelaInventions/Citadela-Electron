import assert from 'node:assert/strict';
import { compileGroupPlan } from '../src/aiGroupCompiler.js';
import { missingSchemeRequirements } from '../src/aiSchemePipeline.js';
import { analyzeCircuit } from '../src/circuitModel.js';

const colors = { red: '#f56f57', green: '#38c77b', blue: '#478bff' };
const tenPrompt = 'Build a 5 V indicator panel with exactly ten LEDs in two independent banks. Five red LEDs are controlled by one toggle switch; five blue LEDs are controlled by a second toggle switch. Each LED has its own 330 Ω current-limit resistor. Turning on either bank must not light the other bank.';
const tenPlan = {
  supported: true, title: 'Two-color indicator panel',
  summary: 'Each color bank has an independent supply switch and individual current limits.',
  source: { type: 'vsource', voltage: 5 },
  groups: [
    { type: 'led', color: 'red', count: 5, resistorOhms: 330,
      controlType: 'switch', controlScope: 'group', controlKey: 'red_bank' },
    { type: 'led', color: 'blue', count: 5, resistorOhms: 330,
      controlType: 'switch', controlScope: 'group', controlKey: 'blue_bank' },
  ],
};

function solve(document, activeIds) {
  const circuit = structuredClone(document);
  for (const part of circuit.components) {
    if (part.type === 'switch') part.params.closed = activeIds.has(part.id);
    if (part.type === 'pushbutton') part.params.pressed = activeIds.has(part.id);
  }
  let state = null;
  let result;
  for (let frame = 0; frame < 20; frame += 1) {
    result = analyzeCircuit(circuit, 1 / 60, state);
    state = result.state;
  }
  assert.ok(result.converged && result.warnings.length === 0,
    `Compiled groups must solve: ${result.warnings.join('; ')}`);
  return result.componentReadouts;
}

function assertSpacedLayout(document) {
  assert.ok(document.boardSize?.width > 0 && document.boardSize?.height > 0,
    'Compiled circuit needs an automatically fitted board.');
  for (let first = 0; first < document.components.length; first += 1) {
    for (let second = first + 1; second < document.components.length; second += 1) {
      const a = document.components[first];
      const b = document.components[second];
      const gap = Math.hypot(a.x - b.x, a.y - b.y);
      assert.ok(gap >= 2.6, `${a.id} and ${b.id} overlap in the generated layout.`);
    }
  }
}

const current = (readouts, part) => Math.abs(readouts[part.id]?.current || 0);
const ten = compileGroupPlan(tenPlan, tenPrompt);
assertSpacedLayout(ten.document);
const tenLeds = ten.document.components.filter((part) => part.type === 'led');
const tenResistors = ten.document.components.filter((part) => part.type === 'resistor');
const bankSwitches = ten.document.components.filter((part) => part.type === 'switch');
assert.equal(tenLeds.length, 10);
assert.equal(tenResistors.length, 10);
assert.equal(bankSwitches.length, 2);
assert.equal(ten.document.components.filter((part) => part.type === 'vsource').length, 1);
assert.equal(tenLeds.filter((part) => part.params.color === colors.red).length, 5);
assert.equal(tenLeds.filter((part) => part.params.color === colors.blue).length, 5);
assert.ok(tenResistors.every((part) => part.params.resistance === 330));
assert.deepEqual(missingSchemeRequirements(tenPrompt, ten.document), []);
const allOff = solve(ten.document, new Set());
assert.ok(tenLeds.every((part) => current(allOff, part) < 0.0001));
const bankColors = new Set();
for (const control of bankSwitches) {
  const reading = solve(ten.document, new Set([control.id]));
  const lit = tenLeds.filter((part) => current(reading, part) > 0.0005);
  assert.equal(lit.length, 5, `Switch ${control.id} must light one five-LED bank.`);
  assert.equal(new Set(lit.map((part) => part.params.color)).size, 1);
  bankColors.add(lit[0].params.color);
}
assert.deepEqual([...bankColors].sort(), [colors.red, colors.blue].sort());
const bothOn = solve(ten.document, new Set(bankSwitches.map((part) => part.id)));
assert.ok(tenLeds.every((part) => current(bothOn, part) > 0.0005));

const statusPrompt = 'Make a 5 V status panel with exactly two LEDs. The red LED lights only while a pushbutton is held. The green LED stays lit whether the button is pressed or released. Give each LED its own 470 Ω current-limit resistor.';
const status = compileGroupPlan({
  supported: true, title: 'Status panel', summary: 'Red follows the button; green stays on.',
  source: { type: 'vsource', voltage: 5 },
  groups: [
    { type: 'led', color: 'red', count: 1, resistorOhms: 470,
      controlType: 'pushbutton', controlScope: 'group', controlKey: 'status' },
    { type: 'led', color: 'green', count: 1, resistorOhms: 470,
      controlType: 'none', controlScope: 'none', controlKey: '' },
  ],
}, statusPrompt);
assertSpacedLayout(status.document);
assert.deepEqual(missingSchemeRequirements(statusPrompt, status.document), []);
const statusLeds = status.document.components.filter((part) => part.type === 'led');
const red = statusLeds.find((part) => part.params.color === colors.red);
const green = statusLeds.find((part) => part.params.color === colors.green);
const button = status.document.components.find((part) => part.type === 'pushbutton');
const released = solve(status.document, new Set());
const pressed = solve(status.document, new Set([button.id]));
assert.ok(current(released, red) < 0.0001 && current(pressed, red) > 0.0005);
assert.ok(current(released, green) > 0.0005 && current(pressed, green) > 0.0005);

const shared = compileGroupPlan({
  supported: true, title: 'Mixed alert', summary: 'One switch feeds a lamp and LED.',
  source: { type: 'battery', voltage: 12 },
  groups: [
    { type: 'lamp', color: 'none', count: 1, resistorOhms: 0,
      controlType: 'switch', controlScope: 'group', controlKey: 'alert' },
    { type: 'led', color: 'red', count: 1, resistorOhms: 680,
      controlType: 'switch', controlScope: 'group', controlKey: 'alert' },
  ],
}, 'Use one switch to power a lamp and red LED together from a 12 V battery.');
const sharedControl = shared.document.components.filter((part) => part.type === 'switch');
assert.equal(sharedControl.length, 1, 'Matching control keys should share a physical switch.');
const sharedLoads = shared.document.components.filter((part) =>
  part.type === 'lamp' || part.type === 'led');
assert.ok(sharedLoads.every((part) => current(solve(shared.document, new Set()), part) < 0.0001));
assert.ok(sharedLoads.every((part) => current(solve(shared.document,
  new Set([sharedControl[0].id])), part) > 0.0005));

const each = compileGroupPlan({
  supported: true, title: 'Three separate indicators', summary: '',
  source: { type: 'vsource', voltage: 9 },
  groups: [{ type: 'led', color: 'green', count: 3, resistorOhms: 470,
    controlType: 'switch', controlScope: 'each', controlKey: '' }],
}, 'Make three green LEDs, each with its own switch and 470 Ω resistor.');
const eachControls = each.document.components.filter((part) => part.type === 'switch');
const eachLeds = each.document.components.filter((part) => part.type === 'led');
assert.equal(eachControls.length, 3);
const affected = new Set();
for (const control of eachControls) {
  const reading = solve(each.document, new Set([control.id]));
  const lit = eachLeds.filter((part) => current(reading, part) > 0.0005);
  assert.equal(lit.length, 1, 'An individual switch must light only one LED.');
  affected.add(lit[0].id);
}
assert.equal(affected.size, 3);

console.log('AI group compiler passed independent banks, selective status, shared mixed control, and per-LED switching.');
