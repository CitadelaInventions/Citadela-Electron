import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { CATALOG } from '../src/componentCatalog.js';
import { analyzeCircuit } from '../src/circuitModel.js';
import { validateGeneratedCircuit } from '../src/generatedCircuitValidator.js';

const require = createRequire(import.meta.url);
const { circuitNetSchema, compileCircuitNets, runDraftRepairLoop,
  requiredNamedParts } =
  require('../electron/circuitNetProposal.cjs');

const catalog = Object.values(CATALOG).map((part) => ({
  type: part.type, label: part.label,
  pins: part.pins.map((pin) => pin.id), defaults: part.defaults,
}));

const highPass = {
  supported: true, reason: '', title: 'RC high-pass filter',
  summary: 'The capacitor is in series and the output is across the resistor.',
  components: [
    { id: 'AC1', type: 'acsource', params: { amplitude: 5, frequency: 10 },
      nets: { p: 'IN', n: 'GND' } },
    { id: 'C1', type: 'capacitor', params: { capacitance: 0.000001 },
      nets: { a: 'IN', b: 'OUT' } },
    { id: 'R1', type: 'resistor', params: { resistance: 10000 },
      nets: { a: 'OUT', b: 'GND' } },
    { id: 'VM', type: 'voltmeter', params: {}, nets: { a: 'OUT', b: 'GND' } },
  ],
};

const schema = circuitNetSchema(catalog);
assert.ok(schema.properties.components.items.properties.nets);
assert.equal(schema.properties.components.items.properties.wires, undefined);
assert.deepEqual(requiredNamedParts('A battery powers two lamps in parallel.', catalog)
  .filter((part) => ['battery', 'lamp'].includes(part.type)),
[{ type: 'lamp', count: 2 }, { type: 'battery', count: 1 }]);
assert.deepEqual(requiredNamedParts('add 10 leds', catalog)
  .filter((part) => part.type === 'led'), [{ type: 'led', count: 10 }]);
assert.deepEqual(requiredNamedParts('ten red LEDs', catalog)
  .filter((part) => part.type === 'led'), [{ type: 'led', count: 10 }]);
assert.deepEqual(requiredNamedParts('a pair of lamps', catalog)
  .filter((part) => part.type === 'lamp'), [{ type: 'lamp', count: 2 }]);
assert.deepEqual(requiredNamedParts('two buttons and a bulb', catalog)
  .filter((part) => ['pushbutton', 'lamp'].includes(part.type)),
[{ type: 'lamp', count: 1 }, { type: 'pushbutton', count: 2 }]);
const motorParts = requiredNamedParts('Drive a DC motor using an N-channel MOSFET, logic input, and flyback diode.', catalog);
for (const type of ['dc_motor', 'nmos', 'logic_input', 'diode']) {
  assert.ok(motorParts.some((part) => part.type === type));
}
assert.equal(motorParts.some((part) => part.type === 'and'), false);

// The model can name GND and omit a redundant ground component. The compiler
// adds only that unambiguous reference, then the existing solver validator runs.
const compiled = compileCircuitNets(highPass, catalog);
assert.equal(compiled.components.find((part) => part.type === 'ground').id, 'GND');
assert.equal(compiled.wires.length, 6);
const checked = validateGeneratedCircuit({ proposal: compiled }, 'Make an RC high-pass filter');
assert.equal(checked.document.components.find((part) => part.id === 'C1').type, 'capacitor');
assert.equal(checked.document.wires.length, 6);

const missingPin = structuredClone(highPass);
missingPin.components[1].nets = { a: 'IN', cathode: 'OUT' };
assert.throws(() => compileCircuitNets(missingPin, catalog), /C1 has no pin cathode; use a, b/);

const floating = structuredClone(highPass);
floating.components[3].nets.a = 'FLOAT';
assert.throws(() => compileCircuitNets(floating, catalog), /Net FLOAT has only VM.a/);
const twoFloating = structuredClone(highPass);
twoFloating.components[3].nets = { a: 'FLOAT_A', b: 'FLOAT_B' };
assert.throws(() => compileCircuitNets(twoFloating, catalog),
  /Unconnected nets \(2\): Net FLOAT_A has only VM.a; Net FLOAT_B has only VM.b/,
  'One draft failure should tell the model about every disconnected pin.');

const noGroundName = structuredClone(highPass);
for (const part of noGroundName.components) {
  for (const [pin, net] of Object.entries(part.nets)) {
    if (net === 'GND') part.nets[pin] = 'RETURN';
  }
}
assert.equal(compileCircuitNets(noGroundName, catalog).components.some((part) =>
  part.type === 'ground'), false, 'Do not infer a ground from an arbitrary net name.');

const isolatedSwitchInput = {
  supported: true, reason: '', title: 'Switched LED branch', summary: '',
  components: [
    { id: 'V1', type: 'vsource', params: { voltage: 5 },
      nets: { p: 'SUPPLY', n: 'GND' } },
    { id: 'S1', type: 'switch', params: {},
      nets: { a: 'S1_CTRL', b: 'LOAD' } },
    { id: 'R1', type: 'resistor', params: { resistance: 330 },
      nets: { a: 'LOAD', b: 'LED_IN' } },
    { id: 'LED1', type: 'led', params: {},
      nets: { a: 'LED_IN', b: 'GND' } },
    { id: 'GND', type: 'ground', params: {}, nets: { g: 'GND' } },
  ],
};
const completedSwitch = compileCircuitNets(isolatedSwitchInput, catalog);
assert.ok(completedSwitch.wires.some((wire) =>
  wire.from.componentId === 'V1' && wire.from.pin === 'p' &&
  wire.to.componentId === 'S1' && wire.to.pin === 'a'),
'The compiler should close an unambiguous high-side switch input to the sole DC rail.');
const switchedDocument = validateGeneratedCircuit({ proposal: completedSwitch },
  'Make a switched LED').document;
const ledCurrent = (scheme, closed) => {
  const document = structuredClone(scheme);
  document.components.find((part) => part.id === 'S1').params.closed = closed;
  const result = analyzeCircuit(document);
  assert.equal(result.converged, true);
  assert.deepEqual(result.warnings, []);
  return Math.abs(result.componentReadouts.LED1.current);
};
assert.ok(ledCurrent(switchedDocument, false) < 0.0001 &&
  ledCurrent(switchedDocument, true) > 0.0005,
  'The repaired switch must genuinely control LED current.');

const isolatedSwitchAndCathode = structuredClone(isolatedSwitchInput);
isolatedSwitchAndCathode.components.find((part) => part.id === 'LED1')
  .nets.b = 'R_A_1_N';
const completedBoth = compileCircuitNets(isolatedSwitchAndCathode, catalog);
assert.ok(completedBoth.wires.some((wire) =>
  wire.from.componentId === 'V1' && wire.from.pin === 'p' &&
  wire.to.componentId === 'S1' && wire.to.pin === 'a'));
assert.ok(completedBoth.wires.some((wire) =>
  [wire.from, wire.to].some((end) => end.componentId === 'LED1' && end.pin === 'b') &&
  [wire.from, wire.to].some((end) =>
    end.componentId === 'V1' && end.pin === 'n' ||
    end.componentId === 'GND' && end.pin === 'g')),
'The compiler should connect a current-limited LED cathode to the sole return.');
const bothDocument = validateGeneratedCircuit({ proposal: completedBoth },
  'Make a switched LED').document;
assert.ok(ledCurrent(bothDocument, false) < 0.0001 &&
  ledCurrent(bothDocument, true) > 0.0005,
  'The combined repairs must leave the switch in control of LED current.');

const unsafeCathode = structuredClone(isolatedSwitchAndCathode);
unsafeCathode.components = unsafeCathode.components.filter((part) => part.id !== 'R1');
unsafeCathode.components.find((part) => part.id === 'S1').nets.b = 'LED_IN';
assert.throws(() => compileCircuitNets(unsafeCathode, catalog),
  /Net R_A_1_N has only LED1.b/,
  'A cathode must not be completed without a path through a current limiter.');

const ambiguousSupplies = structuredClone(isolatedSwitchInput);
ambiguousSupplies.components.push({ id: 'V2', type: 'vsource',
  params: { voltage: 5 }, nets: { p: 'OTHER_SUPPLY', n: 'GND' } });
assert.throws(() => compileCircuitNets(ambiguousSupplies, catalog),
  /Net (?:SUPPLY|S1_CTRL|OTHER_SUPPLY) has only/,
  'A dangling switch must not be guessed when the supply rail is ambiguous.');

let calls = 0;
const repair = await runDraftRepairLoop({
  messages: [{ role: 'user', content: 'Make an RC high-pass filter' }],
  maxAttempts: 3,
  callModel: async (history) => {
    calls += 1;
    if (calls === 1) return '{not json';
    if (calls === 2) {
      assert.match(history.at(-1).content, /failed this check/);
      return JSON.stringify(floating);
    }
    assert.match(history.at(-1).content, /Net FLOAT has only VM.a/);
    assert.equal(history.length, 3,
      'Internal repair should keep only the latest failed draft and feedback.');
    assert.match(history[1].content, /"FLOAT"/);
    return JSON.stringify(highPass);
  },
  validateDraft: (draft) => compileCircuitNets(draft, catalog),
});
assert.equal(calls, 3);
assert.equal(repair.attempts, 3);
assert.equal(repair.value.wires.length, 6);

console.log('Circuit net proposal passed: high-pass, safe switch and LED-return repair, ambiguous-net rejection, ground inference, and three-step feedback.');
