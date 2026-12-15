import assert from 'node:assert/strict';
import { missingRequestedComponents } from '../src/aiPromptCoverage.js';
import { generateLocalScheme } from '../src/localCircuitPlanner.js';

const heaterPrompt = 'Build an electric heater with a switch';
const keyboardPrompt = 'Make a keyboard using rows and columns and resistors';
const counterPrompt = 'Make counting transistor logic';

const heater = generateLocalScheme(heaterPrompt).document;
const keyboard = generateLocalScheme(keyboardPrompt).document;
const counter = generateLocalScheme(counterPrompt).document;

for (const [prompt, document] of [
  [heaterPrompt, heater], [keyboardPrompt, keyboard], [counterPrompt, counter],
]) {
  assert.deepEqual(missingRequestedComponents(prompt, document), [],
    `A checked local plan should cover ${prompt}.`);
}

// Every expected heater component is still present, but the added wire makes
// the element stay powered when the switch opens.
const bypassedHeater = structuredClone(heater);
bypassedHeater.wires.push({
  id: 'BYPASS',
  from: { componentId: 'V1', pin: 'p' },
  to: { componentId: 'HEAT', pin: 'a' },
  waypoints: [],
});
assert.ok(missingRequestedComponents(heaterPrompt, bypassedHeater)
  .includes('switched heating load'));

// The keypad still has 9 keys, 3 row switches, and 3 pull-down resistors;
// removing row-to-key connections destroys the keyboard matrix.
const disconnectedKeyboard = structuredClone(keyboard);
disconnectedKeyboard.wires = disconnectedKeyboard.wires.filter((wire) =>
  !(wire.from.componentId.startsWith('ROW') &&
    wire.to.componentId.startsWith('KEY') && wire.to.pin === 'a'));
assert.ok(missingRequestedComponents(keyboardPrompt, disconnectedKeyboard)
  .includes('row-and-column key matrix'));

// Both counter meters now display the input clock directly. The transistors
// still exist, so a component-count-only check would accept this circuit.
const clockOnlyCounter = structuredClone(counter);
for (const wire of clockOnlyCounter.wires) {
  if (['Q0_METER', 'Q1_METER'].includes(wire.to.componentId) && wire.to.pin === 'a') {
    wire.from = { componentId: 'CLK', pin: 'out' };
  }
}
assert.ok(missingRequestedComponents(counterPrompt, clockOnlyCounter)
  .includes('clocked transistor counter output'));

for (const [request, simplePrompt, expected] of [
  ['Make an LED controlled by a light sensor', 'Make an LED circuit', 'light sensor'],
  ['Build an electric heater with a thermostat', heaterPrompt, 'thermostat sensor'],
  ['Make a flashing LED', 'Make an LED circuit', 'timing circuit for flashing light'],
  ['Build a reversing DC motor driver', 'Make a DC motor driver', 'motor direction control'],
]) {
  const shortcut = generateLocalScheme(simplePrompt).document;
  assert.ok(missingRequestedComponents(request, shortcut).includes(expected),
    `The checked simple circuit must not silently replace: ${request}`);
}

const oneOfEach = { components: [{ type: 'lamp' }, { type: 'switch' }] };
assert.ok(missingRequestedComponents('Use two lamps', oneOfEach).includes('2 lamps'));
assert.ok(missingRequestedComponents('Use two switches in series', oneOfEach)
  .includes('2 switches'));
assert.ok(missingRequestedComponents('Use five lamps', oneOfEach).includes('5 lamps'));
assert.ok(missingRequestedComponents('add 10 LEDs',
  { components: Array.from({ length: 9 }, () => ({ type: 'led' })) })
  .includes('10 leds'));
assert.ok(missingRequestedComponents('both of two buttons are pressed',
  { components: [{ type: 'pushbutton' }] }).includes('2 buttons'));
assert.ok(missingRequestedComponents('a pair of lamps', oneOfEach).includes('2 lamps'));
assert.ok(missingRequestedComponents('LED on only while a button is held',
  { components: [{ type: 'led' }] }).includes('button'));
assert.ok(missingRequestedComponents('Use two small red LEDs',
  { components: [{ type: 'led' }] }).includes('2 leds'));
assert.ok(missingRequestedComponents('Power a lamp from an AC signal',
  { components: [{ type: 'vsource' }, { type: 'lamp' }] }).includes('AC source'));
assert.ok(missingRequestedComponents('Measure current through a lamp',
  { components: [{ type: 'vsource' }, { type: 'lamp' }] }).includes('current meter'));
assert.ok(missingRequestedComponents('Measure the output',
  { components: [{ type: 'vsource' }, { type: 'resistor' }] }).includes('output meter'));
assert.ok(missingRequestedComponents('Build a 2-input AND gate with indicator LED',
  generateLocalScheme('Make an LED circuit').document).includes('AND gate'));
assert.ok(missingRequestedComponents('Use a resistor to control motor direction and speed',
  generateLocalScheme('Make a DC motor driver').document).includes('motor direction control'));

console.log('AI prompt coverage passed: checked plans accepted; bypassed, disconnected, clock-only, and oversimplified drafts rejected.');
