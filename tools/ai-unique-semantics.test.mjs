import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { CATALOG } from '../src/componentCatalog.js';
import { validateGeneratedCircuit } from '../src/generatedCircuitValidator.js';
import { missingRequestedBehavior } from '../src/aiBehaviorValidator.js';
import { missingRequestedComponents } from '../src/aiPromptCoverage.js';
import { generateLocalScheme } from '../src/localCircuitPlanner.js';
import { generateFallbackCircuit } from '../src/aiFallbackBuilder.js';

const require = createRequire(import.meta.url);
const { compileCircuitNets } = require('../electron/circuitNetProposal.cjs');
const catalog = Object.values(CATALOG).map((part) => ({
  type: part.type, pins: part.pins.map((pin) => pin.id), defaults: part.defaults,
}));
const build = (components) => validateGeneratedCircuit({
  proposal: compileCircuitNets({ supported: true, reason: '',
    title: 'Held-out LED panel', summary: '', components }, catalog),
}, 'Make a status panel').document;

function statusPanel({ greenBehindButton = false, redBehindButton = true,
  greenColor = '#38c77b' } = {}) {
  return build([
    { id: 'B1', type: 'battery', params: { voltage: 5 },
      nets: { p: 'LIVE', n: 'GND' } },
    { id: 'PB1', type: 'pushbutton', params: {},
      nets: { a: 'LIVE', b: 'PRESSED' } },
    { id: 'VM1', type: 'voltmeter', params: {},
      nets: { a: 'PRESSED', b: 'GND' } },
    { id: 'R_RED', type: 'resistor', params: { resistance: 470 },
      nets: { a: redBehindButton ? 'PRESSED' : 'LIVE', b: 'RED' } },
    { id: 'LED_RED', type: 'led', params: { color: '#f56f57' },
      nets: { a: 'RED', b: 'GND' } },
    { id: 'R_GREEN', type: 'resistor', params: { resistance: 470 },
      nets: { a: greenBehindButton ? 'PRESSED' : 'LIVE', b: 'GREEN' } },
    { id: 'LED_GREEN', type: 'led', params: { color: greenColor },
      nets: { a: 'GREEN', b: 'GND' } },
    { id: 'GND', type: 'ground', params: {}, nets: { g: 'GND' } },
  ]);
}

const panelPrompt = 'Make two LEDs: the red LED lights only while a pushbutton is pressed, while the green LED remains on whether the button is pressed or released. Each LED has its own resistor.';
assert.deepEqual(missingRequestedBehavior(panelPrompt, statusPanel()), []);
assert.ok(missingRequestedBehavior(panelPrompt,
  statusPanel({ greenBehindButton: true })).some((issue) => /green.*stay on/i.test(issue)));
assert.ok(missingRequestedBehavior(panelPrompt,
  statusPanel({ redBehindButton: false })).some((issue) => /red.*only/i.test(issue)));
assert.ok(missingRequestedBehavior(panelPrompt,
  statusPanel({ greenColor: '#f56f57' })).some((issue) => /green LED.*missing/i.test(issue)));

function independentPanel({ sharedControl = false, sharedResistor = false,
  blueColor = '#478bff', swapValues = false } = {}) {
  const colors = [
    ['RED', '#f56f57', swapValues ? 470 : 330],
    ['GREEN', '#38c77b', swapValues ? 330 : 470],
    ['BLUE', blueColor, 680],
  ];
  return build([
    { id: 'B1', type: 'battery', params: { voltage: 9 },
      nets: { p: 'LIVE', n: 'GND' } },
    ...(sharedResistor ? [{ id: 'R_SHARED', type: 'resistor',
      params: { resistance: 330 }, nets: { a: 'LIVE', b: 'LIMITED' } }] : []),
    ...colors.flatMap(([label, color, resistance], index) => [
      { id: `SW_${label}`, type: 'switch', params: {},
        nets: { a: sharedResistor ? 'LIMITED' : 'LIVE',
          b: sharedControl ? 'SWITCHED' : `${label}_CONTROL` } },
      ...(sharedResistor ? [] : [{ id: `R_${label}`, type: 'resistor',
        params: { resistance }, nets: { a: sharedControl ? 'SWITCHED' : `${label}_CONTROL`,
          b: `${label}_ANODE` } }]),
      { id: `LED_${label}`, type: 'led', params: { color },
        nets: { a: sharedResistor ? (sharedControl ? 'SWITCHED' : `${label}_CONTROL`)
          : `${label}_ANODE`, b: 'GND' } },
    ]),
    { id: 'GND', type: 'ground', params: {}, nets: { g: 'GND' } },
  ]);
}

const rgbPrompt = 'Use a 9 V battery to power red, green and blue LEDs. Give each LED its own independent switch and a separate series resistor.';
assert.deepEqual(missingRequestedBehavior(rgbPrompt, independentPanel()), []);
assert.ok(missingRequestedBehavior(rgbPrompt,
  independentPanel({ sharedControl: true })).some((issue) => /separate branches/i.test(issue)));
assert.ok(missingRequestedBehavior(rgbPrompt,
  independentPanel({ sharedResistor: true })).some((issue) => /separate series resistor/i.test(issue)));
assert.ok(missingRequestedBehavior(rgbPrompt,
  independentPanel({ blueColor: '#f56f57' })).some((issue) => /blue LED.*missing/i.test(issue)));
const valuePrompt = 'Give the red LED its own 330 Ω resistor, the green LED its own 470 Ω resistor, and the blue LED its own 680 Ω resistor.';
assert.deepEqual(missingRequestedBehavior(valuePrompt, independentPanel()), []);
assert.ok(missingRequestedBehavior(valuePrompt, independentPanel({ swapValues: true }))
  .some((issue) => /red LED.*330 Ω/i.test(issue)));

const steady = generateLocalScheme('Make an LED circuit').document;
assert.ok(missingRequestedBehavior('Make an LED light after a 3 second delay.', steady)
  .some((issue) => /wait about 3 s/i.test(issue)));
assert.ok(missingRequestedBehavior('Make an LED light after a three second delay.', steady)
  .some((issue) => /wait about 3 s/i.test(issue)));
const tenSteady = generateFallbackCircuit('add 10 LEDs').document;
assert.ok(missingRequestedBehavior('Make 10 LEDs light one after another as a running chaser.',
  tenSteady).some((issue) => /timing circuit|one after another|running sequence/i.test(issue)));

function twoBankPanel(sharedOutput = false) {
  return build([
    { id: 'B1', type: 'battery', params: { voltage: 9 },
      nets: { p: 'LIVE', n: 'GND' } },
    { id: 'SW_RED', type: 'switch', params: {},
      nets: { a: 'LIVE', b: 'RED_BUS' } },
    { id: 'SW_BLUE', type: 'switch', params: {},
      nets: { a: 'LIVE', b: sharedOutput ? 'RED_BUS' : 'BLUE_BUS' } },
    ...Array.from({ length: 10 }, (_, index) => {
      const red = index < 5;
      const label = red ? 'RED' : 'BLUE';
      const number = index + 1;
      return [
        { id: `R${number}`, type: 'resistor', params: { resistance: 330 },
          nets: { a: `${label}_BUS`, b: `ANODE${number}` } },
        { id: `LED${number}`, type: 'led',
          params: { color: red ? '#f56f57' : '#478bff' },
          nets: { a: `ANODE${number}`, b: 'GND' } },
      ];
    }).flat(),
    { id: 'GND', type: 'ground', params: {}, nets: { g: 'GND' } },
  ]);
}
const bankPrompt = 'Build exactly ten LEDs in two independent banks. Five red LEDs are controlled by one toggle switch; five blue LEDs are controlled by a second toggle switch.';
const banks = twoBankPanel();
assert.deepEqual(missingRequestedBehavior(bankPrompt, banks), []);
assert.ok(missingRequestedBehavior(bankPrompt, twoBankPanel(true))
  .some((issue) => /independently operate the LED banks/i.test(issue)));
assert.deepEqual(missingRequestedComponents(bankPrompt, banks), []);
const extraLed = structuredClone(banks);
extraLed.components.push({ ...extraLed.components.find((part) => part.type === 'led'), id: 'EXTRA' });
assert.ok(missingRequestedComponents(bankPrompt, extraLed).includes('10 leds'),
  'Exactly ten LEDs must reject an eleventh LED.');

const extraRed = structuredClone(banks);
extraRed.components.push({ ...extraRed.components.find((part) =>
  part.type === 'led' && part.params.color === '#f56f57'), id: 'EXTRA_RED' });
assert.ok(missingRequestedBehavior('Make five red LEDs and five blue LEDs', extraRed)
  .some((issue) => /exactly 5 red LEDs.*6/i.test(issue)),
  'A five-red request must reject six red LEDs even when the blue count is correct.');
assert.ok(missingRequestedBehavior('Make at least five red LEDs and five blue LEDs', extraRed)
  .every((issue) => !/red LEDs/i.test(issue)),
  'An explicit minimum may include additional red LEDs.');
assert.ok(missingRequestedBehavior('Build red and blue LEDs', {
  components: [{ id: 'BLUE', type: 'led', params: { color: '#478bff' } }], wires: [],
}).some((issue) => /red LED is missing/i.test(issue)),
'Coordinated color lists must include every named color.');

function switchedBlue(bypass = false) {
  return build([
    { id: 'B1', type: 'battery', params: { voltage: 5 },
      nets: { p: 'LIVE', n: 'GND' } },
    { id: 'SW1', type: 'switch', params: {},
      nets: { a: 'LIVE', b: 'SWITCHED' } },
    { id: 'VM1', type: 'voltmeter', params: {},
      nets: { a: 'SWITCHED', b: 'GND' } },
    { id: 'R1', type: 'resistor', params: { resistance: 330 },
      nets: { a: bypass ? 'LIVE' : 'SWITCHED', b: 'ANODE' } },
    { id: 'LED1', type: 'led', params: { color: '#478bff' },
      nets: { a: 'ANODE', b: 'GND' } },
    { id: 'GND', type: 'ground', params: {}, nets: { g: 'GND' } },
  ]);
}
const blueSwitchPrompt = 'Make a blue LED with a toggle switch that only lights when closed.';
assert.deepEqual(missingRequestedBehavior(blueSwitchPrompt, switchedBlue()), []);
assert.ok(missingRequestedBehavior(blueSwitchPrompt, switchedBlue(true))
  .some((issue) => /blue LED must turn on only/i.test(issue)),
  'An always-lit LED must not pass a closed-switch-only request.');

console.log('Unique LED semantic checks passed: color, selective controls, independent branches, timing, and sequence.');
