import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { CATALOG } from '../src/componentCatalog.js';
import { validateGeneratedCircuit } from '../src/generatedCircuitValidator.js';
import { missingRequestedBehavior } from '../src/aiBehaviorValidator.js';

const require = createRequire(import.meta.url);
const { compileCircuitNets } = require('../electron/circuitNetProposal.cjs');
const catalog = Object.values(CATALOG).map((part) => ({
  type: part.type, pins: part.pins.map((pin) => pin.id), defaults: part.defaults,
}));
const prompt = 'Build a 1 Hz RC high-pass filter using a series capacitor, a resistor to ground, and a voltmeter across the resistor.';

function circuit(firstType, secondType) {
  const params = { capacitor: { capacitance: 0.000001 }, resistor: { resistance: 10000 } };
  const draft = { supported: true, reason: '', title: 'RC filter', summary: '', components: [
    { id: 'AC1', type: 'acsource', params: { amplitude: 5, frequency: 1 },
      nets: { p: 'IN', n: 'GND' } },
    { id: 'X1', type: firstType, params: params[firstType], nets: { a: 'IN', b: 'OUT' } },
    { id: 'X2', type: secondType, params: params[secondType], nets: { a: 'OUT', b: 'GND' } },
    { id: 'VM', type: 'voltmeter', params: {}, nets: { a: 'OUT', b: 'GND' } },
    { id: 'GND', type: 'ground', params: {}, nets: { g: 'GND' } },
  ] };
  return validateGeneratedCircuit({ proposal: compileCircuitNets(draft, catalog) }, prompt).document;
}

const highPass = circuit('capacitor', 'resistor');
const lowPass = circuit('resistor', 'capacitor');
assert.deepEqual(missingRequestedBehavior(prompt, highPass), []);
assert.match(missingRequestedBehavior(prompt, lowPass)[0], /source.*capacitor.*output.*resistor.*ground/i);
assert.deepEqual(missingRequestedBehavior('Make a resistor loop', lowPass), []);

const bothButtonsPrompt = 'Make a red LED turn on only while both of two buttons are held down, using a 5 V battery.';
function buttonLogicCircuit(parallel) {
  const draft = { supported: true, reason: '', title: 'Two-button LED', summary: '', components: [
    { id: 'B1', type: 'battery', params: { voltage: 5 }, nets: { p: 'LIVE', n: 'GND' } },
    { id: 'PB1', type: 'pushbutton', params: {},
      nets: { a: 'LIVE', b: parallel ? 'LOAD' : 'BETWEEN' } },
    { id: 'PB2', type: 'pushbutton', params: {},
      nets: { a: parallel ? 'LIVE' : 'BETWEEN', b: 'LOAD' } },
    { id: 'R1', type: 'resistor', params: { resistance: 220 },
      nets: { a: 'LOAD', b: 'ANODE' } },
    { id: 'LED1', type: 'led', params: { color: '#f56f57' },
      nets: { a: 'ANODE', b: 'GND' } },
    { id: 'GND', type: 'ground', params: {}, nets: { g: 'GND' } },
  ] };
  return validateGeneratedCircuit({ proposal: compileCircuitNets(draft, catalog) },
    bothButtonsPrompt).document;
}
assert.deepEqual(missingRequestedBehavior(bothButtonsPrompt, buttonLogicCircuit(false)), [],
  'Two buttons in series satisfy the AND condition');
assert.ok(missingRequestedBehavior(bothButtonsPrompt, buttonLogicCircuit(true)).length,
  'Two buttons in parallel must not satisfy the AND condition');
assert.ok(missingRequestedBehavior(bothButtonsPrompt, highPass).length,
  'A circuit without buttons must not satisfy the AND condition');

const eitherButtonPrompt = 'A pair of lamps should illuminate whenever either of two buttons is pressed, and go dark when neither is pressed. Use a 9 V battery.';
function eitherButtonCircuit(parallel) {
  const draft = { supported: true, reason: '', title: 'Either-button lamps', summary: '', components: [
    { id: 'B1', type: 'battery', params: { voltage: 9 }, nets: { p: 'LIVE', n: 'GND' } },
    { id: 'PB1', type: 'pushbutton', params: {},
      nets: { a: 'LIVE', b: parallel ? 'LOAD' : 'BETWEEN' } },
    { id: 'PB2', type: 'pushbutton', params: {},
      nets: { a: parallel ? 'LIVE' : 'BETWEEN', b: 'LOAD' } },
    { id: 'L1', type: 'lamp', params: {}, nets: { a: 'LOAD', b: 'GND' } },
    { id: 'L2', type: 'lamp', params: {}, nets: { a: 'LOAD', b: 'GND' } },
    { id: 'GND', type: 'ground', params: {}, nets: { g: 'GND' } },
  ] };
  return validateGeneratedCircuit({ proposal: compileCircuitNets(draft, catalog) },
    eitherButtonPrompt).document;
}
assert.deepEqual(missingRequestedBehavior(eitherButtonPrompt, eitherButtonCircuit(true)), [],
  'Two parallel buttons satisfy the OR condition');
assert.ok(missingRequestedBehavior(eitherButtonPrompt, eitherButtonCircuit(false)).length,
  'Two buttons in series must not satisfy the OR condition');
assert.ok(missingRequestedBehavior(eitherButtonPrompt, highPass).length,
  'A circuit without buttons must not satisfy the OR condition');

const mixedLoadPrompt = 'A 5 V battery powers a red LED and a buzzer. One pushbutton should activate the LED and buzzer together.';
function mixedLoadCircuit(buzzerBypassesButton) {
  const draft = { supported: true, reason: '', title: 'Pushbutton indicator', summary: '', components: [
    { id: 'B1', type: 'battery', params: { voltage: 5 }, nets: { p: 'LIVE', n: 'GND' } },
    { id: 'PB1', type: 'pushbutton', params: {}, nets: { a: 'LIVE', b: 'LOAD' } },
    { id: 'R1', type: 'resistor', params: { resistance: 220 },
      nets: { a: 'LOAD', b: 'ANODE' } },
    { id: 'LED1', type: 'led', params: { color: '#f56f57' },
      nets: { a: 'ANODE', b: 'GND' } },
    { id: 'BZ1', type: 'buzzer', params: {},
      nets: { a: buzzerBypassesButton ? 'LIVE' : 'LOAD', b: 'GND' } },
    { id: 'GND', type: 'ground', params: {}, nets: { g: 'GND' } },
  ] };
  return validateGeneratedCircuit({ proposal: compileCircuitNets(draft, catalog) },
    mixedLoadPrompt).document;
}
assert.deepEqual(missingRequestedBehavior(mixedLoadPrompt, mixedLoadCircuit(false)), [],
  'One button controlling both loads satisfies the request');
assert.ok(missingRequestedBehavior(mixedLoadPrompt, mixedLoadCircuit(true)).length,
  'An always-powered buzzer must not satisfy shared button control');

const flashingPrompt = 'Make a 2 Hz flashing LED using a clock output.';
function flashingLedCircuit(clockControlsLed) {
  const draft = { supported: true, reason: '', title: 'Flashing LED', summary: '', components: [
    ...(clockControlsLed ? [] : [
      { id: 'B1', type: 'battery', params: { voltage: 5 },
        nets: { p: 'LIVE', n: 'GND' } },
      { id: 'VM', type: 'voltmeter', params: {},
        nets: { a: 'CLOCK', b: 'GND' } },
    ]),
    { id: 'CLK', type: 'clock', params: { frequency: 2, highVoltage: 5 },
      nets: { out: 'CLOCK' } },
    { id: 'R1', type: 'resistor', params: { resistance: 220 },
      nets: { a: clockControlsLed ? 'CLOCK' : 'LIVE', b: 'ANODE' } },
    { id: 'LED1', type: 'led', params: {}, nets: { a: 'ANODE', b: 'GND' } },
    { id: 'GND', type: 'ground', params: {}, nets: { g: 'GND' } },
  ] };
  return validateGeneratedCircuit({ proposal: compileCircuitNets(draft, catalog) },
    flashingPrompt).document;
}
assert.deepEqual(missingRequestedBehavior(flashingPrompt, flashingLedCircuit(true)), [],
  'A clock switching LED current satisfies a flashing request');
assert.ok(missingRequestedBehavior(flashingPrompt, flashingLedCircuit(false)).length,
  'A continuously lit LED with an unrelated clock must be rejected');

const heaterIndicatorPrompt = 'Add an LED indicator that lights only while the heater switch is closed, with its own resistor.';
function heaterIndicatorCircuit(indicatorBypassesSwitch) {
  const draft = { supported: true, reason: '', title: 'Heater status', summary: '', components: [
    { id: 'B1', type: 'battery', params: { voltage: 12 }, nets: { p: 'LIVE', n: 'GND' } },
    { id: 'SW1', type: 'switch', params: { closed: true },
      nets: { a: 'LIVE', b: 'SWITCHED' } },
    { id: 'HEAT', type: 'resistor', params: { resistance: 15 },
      nets: { a: 'SWITCHED', b: 'GND' } },
    { id: 'RL', type: 'resistor', params: { resistance: 470 },
      nets: { a: indicatorBypassesSwitch ? 'LIVE' : 'SWITCHED', b: 'ANODE' } },
    { id: 'LED1', type: 'led', params: {}, nets: { a: 'ANODE', b: 'GND' } },
    { id: 'GND', type: 'ground', params: {}, nets: { g: 'GND' } },
  ] };
  return validateGeneratedCircuit({ proposal: compileCircuitNets(draft, catalog) },
    heaterIndicatorPrompt).document;
}
assert.deepEqual(missingRequestedBehavior(heaterIndicatorPrompt, heaterIndicatorCircuit(false)), [],
  'A status LED on the switched node follows heater power');
assert.ok(missingRequestedBehavior(heaterIndicatorPrompt, heaterIndicatorCircuit(true)).length,
  'A status LED always across supply must not be accepted');

console.log('AI behavior checks passed: high-pass, button logic, shared control, flashing output, and heater indicator.');
