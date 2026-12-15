import assert from 'node:assert/strict';
import { generateFallbackCircuit } from '../src/aiFallbackBuilder.js';
import { analyzeCircuit } from '../src/circuitModel.js';
import { missingRequestedBehavior } from '../src/aiBehaviorValidator.js';
import { missingRequestedValues } from '../src/aiValueCoverage.js';

const cases = [
  ['9 V battery with a switch, fuse, lamp, and voltmeter across the lamp',
    ['battery', 'switch', 'fuse', 'lamp', 'voltmeter', 'ground']],
  ['9 V battery powering a 1 kΩ resistor with a voltmeter across it',
    ['battery', 'resistor', 'voltmeter', 'ground']],
  ['9 V battery-powered buzzer controlled by a manual switch',
    ['battery', 'switch', 'buzzer', 'ground']],
  ['9 V battery powering two lamps in parallel',
    ['battery', 'lamp', 'lamp', 'ground']],
  ['Two lamps that light together from one 6 V battery',
    ['battery', 'lamp', 'lamp', 'ground']],
  ['9 V buzzer alarm with two switches in series',
    ['vsource', 'switch', 'switch', 'buzzer', 'ground']],
  ['5 V supply powering two LEDs in parallel',
    ['vsource', 'resistor', 'led', 'resistor', 'led', 'ground']],
  ['5 V battery, switch, and red LED with a 220 Ω current-limiting resistor',
    ['battery', 'switch', 'resistor', 'led', 'ground']],
  ['1 Hz RC high-pass filter using a 1 µF series capacitor and a 10 kΩ resistor to ground',
    ['acsource', 'capacitor', 'resistor', 'voltmeter', 'ground']],
  ['1uF 10k high-pass filter using a 5V AC source',
    ['acsource', 'capacitor', 'resistor', 'voltmeter', 'ground']],
  ['1 Hz RC low-pass filter using a 1 kΩ resistor and 1 µF capacitor to ground',
    ['acsource', 'resistor', 'capacitor', 'voltmeter', 'ground']],
  ['Smooth a 2 Hz AC signal with a 2 kΩ resistor followed by a 10 µF capacitor to ground. Measure the filtered node.',
    ['acsource', 'resistor', 'capacitor', 'voltmeter', 'ground']],
  ['Reject low frequencies using a 100 nF series capacitor then a 47 kΩ resistor to ground, driven by a 3 Hz AC source. Add an output voltmeter.',
    ['acsource', 'capacitor', 'resistor', 'voltmeter', 'ground']],
  ['Smooth high-frequency noise on an AC signal using a resistor at the input and a capacitor between the output and ground. Measure the output.',
    ['acsource', 'resistor', 'capacitor', 'voltmeter', 'ground']],
  ['Let faster changes through by placing a capacitor at the input and resistor from the output to ground on an AC signal. Measure the output.',
    ['acsource', 'capacitor', 'resistor', 'voltmeter', 'ground']],
  ['5 V potentiometer divider with a voltmeter at the wiper',
    ['vsource', 'potentiometer', 'voltmeter', 'ground']],
  ['Half-wave rectifier with a 5 V 1 Hz AC source, diode, and 1 kΩ load',
    ['acsource', 'diode', 'resistor', 'voltmeter', 'ground']],
  ['Light an LED when it gets dark with a photoresistor and transistor',
    ['vsource', 'photoresistor', 'resistor', 'resistor', 'led', 'nmos', 'ground']],
  ['Use a thermistor to turn on a fan when hot',
    ['vsource', 'thermistor', 'resistor', 'dc_motor', 'nmos', 'diode', 'ground']],
  ['Run a 12 V motor through a switch with a flyback diode',
    ['vsource', 'switch', 'dc_motor', 'diode', 'ground']],
  ['Make a door chime from a cell that sounds when pressed',
    ['battery', 'pushbutton', 'buzzer', 'ground']],
  ['At dusk, turn on an LED with a light-dependent resistor and a transistor',
    ['vsource', 'photoresistor', 'resistor', 'resistor', 'led', 'nmos', 'ground']],
  ['Put two manual switches in series to drive a buzzer',
    ['vsource', 'switch', 'switch', 'buzzer', 'ground']],
  ['Power five lamps from a 9 V battery in parallel',
    ['battery', 'lamp', 'lamp', 'lamp', 'lamp', 'lamp', 'ground']],
  ['Power two small red LEDs from a 6 V battery in parallel',
    ['battery', 'resistor', 'led', 'resistor', 'led', 'ground']],
  ['Power a lamp from an AC signal',
    ['acsource', 'lamp', 'ground']],
  ['Power a lamp from a 9 V battery and measure current through it',
    ['battery', 'ammeter', 'lamp', 'ground']],
  ['Use a 9 V battery, switch, incandescent lamp, and 220 ohm resistor in series',
    ['battery', 'switch', 'resistor', 'lamp', 'ground']],
  ['Charge a 100 uF capacitor from a 9 V battery through a 2 kOhm resistor',
    ['battery', 'resistor', 'capacitor', 'ground']],
  ['Use a 9 V battery, lamp, and capacitor in parallel',
    ['battery', 'lamp', 'capacitor', 'ground']],
  ['Power a silicon diode from a 5 V battery through a resistor',
    ['battery', 'resistor', 'diode', 'ground']],
  ['Ring a buzzer at high temperature using an NTC sensor and a transistor to switch a 5 V supply',
    ['vsource', 'thermistor', 'resistor', 'buzzer', 'nmos', 'ground']],
];

for (const [prompt, types] of cases) {
  const result = generateFallbackCircuit(prompt);
  assert.ok(result, `Fallback should build: ${prompt}`);
  assert.deepEqual(result.document.components.map((part) => part.type), types, prompt);
  assert.deepEqual(missingRequestedBehavior(prompt, result.document), [], prompt);
  assert.deepEqual(missingRequestedValues(prompt, result.document), [], prompt);
}

function solvedCurrent(prompt, changedType, parameter, value, loadType) {
  const result = generateFallbackCircuit(prompt);
  const circuit = structuredClone(result.document);
  circuit.components.find((part) => part.type === changedType).params[parameter] = value;
  const load = circuit.components.find((part) => part.type === loadType);
  let state = null;
  let solved;
  for (let frame = 0; frame < 60; frame += 1) {
    solved = analyzeCircuit(circuit, 1 / 60, state);
    state = solved.state;
    assert.ok(solved.converged && !solved.warnings.length,
      `${prompt}: ${solved.warnings.join('; ')}`);
  }
  return Math.abs(solved.componentReadouts[load.id]?.current || 0);
}

const buzzer = '9 V battery-powered buzzer controlled by a manual switch';
const buzzerOff = solvedCurrent(buzzer, 'switch', 'closed', false, 'buzzer');
const buzzerOn = solvedCurrent(buzzer, 'switch', 'closed', true, 'buzzer');
assert.ok(buzzerOn > 0.01 && buzzerOn > buzzerOff * 20);

const darkness = 'Light an LED when it gets dark with a photoresistor and transistor';
const darkCurrent = solvedCurrent(darkness, 'photoresistor', 'lightLevel', 0, 'led');
const lightCurrent = solvedCurrent(darkness, 'photoresistor', 'lightLevel', 1, 'led');
assert.ok(darkCurrent > 0.005 && darkCurrent > lightCurrent * 1000);

const fan = 'Use a thermistor to turn on a fan when hot';
const coldFan = solvedCurrent(fan, 'thermistor', 'sensedTemperature', 25, 'dc_motor');
const hotFan = solvedCurrent(fan, 'thermistor', 'sensedTemperature', 45, 'dc_motor');
assert.ok(hotFan > 0.1 && hotFan > coldFan * 1000);

const hinted = generateFallbackCircuit('Make a door alert', {
  kind: 'simple-load', source: 'battery', loads: ['buzzer'],
  switch: true, voltage: 9,
});
assert.deepEqual(hinted.document.components.map((part) => part.type),
  ['battery', 'switch', 'buzzer', 'ground']);
const explicit = generateFallbackCircuit('5 V battery powering a 220 Ω resistor', {
  kind: 'simple-load', source: 'vsource', loads: ['led'], voltage: 12,
});
assert.deepEqual(explicit.document.components.map((part) => part.type),
  ['battery', 'resistor', 'ground']);
assert.equal(explicit.document.components.find((part) => part.type === 'battery').params.voltage, 5);
assert.equal(explicit.document.components.find((part) => part.type === 'resistor').params.resistance, 220);
const shorthand = generateFallbackCircuit('1uF 4.7k high-pass filter using a 5V AC source');
assert.equal(shorthand.document.components.find((part) => part.type === 'resistor').params.resistance, 4700);
const green = generateFallbackCircuit('Use a photoresistor to turn on a green LED in light');
assert.equal(green.document.components.find((part) => part.type === 'led').params.color, '#38c77b');

const tenLeds = generateFallbackCircuit('add 10 LEDs');
assert.ok(tenLeds, 'A quantity-only request should create a powered circuit.');
assert.equal(tenLeds.document.components.filter((part) => part.type === 'led').length, 10);
assert.equal(tenLeds.document.components.filter((part) =>
  part.name === 'LED current limit').length, 10);
assert.equal(tenLeds.document.components.filter((part) =>
  ['vsource', 'battery'].includes(part.type)).length, 1);
const tenLedState = analyzeCircuit(tenLeds.document, 1 / 60);
assert.ok(tenLedState.converged && !tenLedState.warnings.length);
for (const led of tenLeds.document.components.filter((part) => part.type === 'led')) {
  assert.ok(tenLedState.componentReadouts[led.id]?.brightness > 0,
    `${led.id} must be connected and lit.`);
}

const greenBank = generateFallbackCircuit(
  'five green LEDs each with its own 470Ω resistor in parallel from 9V');
assert.ok(greenBank);
assert.equal(greenBank.document.components.filter((part) => part.type === 'led').length, 5);
assert.equal(greenBank.document.components.filter((part) =>
  part.name === 'LED current limit' && part.params.resistance === 470).length, 5);
assert.ok(greenBank.document.components.filter((part) => part.type === 'led')
  .every((part) => part.params.color === '#38c77b'));

const plannedMixedPrompt =
  'When I press a button, turn on an LED and buzzer from a 9 V battery';
const plannedMixed = generateFallbackCircuit(plannedMixedPrompt, {
  kind: 'simple-load', source: 'battery', topology: 'parallel',
  loads: [{ type: 'led', count: 1 }, { type: 'buzzer', count: 1 }],
  switch: true, switchCount: 1, switchType: 'button', switchLogic: 'all',
});
assert.ok(plannedMixed, 'The semantic plan should compile into an editable mixed circuit.');
assert.deepEqual(plannedMixed.document.components.map((part) => part.type),
  ['battery', 'pushbutton', 'resistor', 'led', 'buzzer', 'ground']);
for (const held of [false, true]) {
  const document = structuredClone(plannedMixed.document);
  document.components.find((part) => part.type === 'pushbutton').params.pressed = held;
  const result = analyzeCircuit(document, 1 / 60);
  assert.ok(result.converged && !result.warnings.length);
  for (const load of document.components.filter((part) =>
    part.type === 'led' || part.type === 'buzzer')) {
    assert.equal(Math.abs(result.componentReadouts[load.id]?.current || 0) > 0.001, held,
      `${load.type} should follow the shared pushbutton.`);
  }
}

const bothButtons = generateFallbackCircuit(
  'LED on only while both of two buttons are held');
assert.ok(bothButtons);
const buttons = bothButtons.document.components.filter((part) => part.type === 'pushbutton');
assert.equal(buttons.length, 2);
const lit = solvedCurrent(
  'LED on only while both of two buttons are held', 'pushbutton',
  'pressed', true, 'led');
assert.ok(lit > 0.001);
for (const button of buttons) {
  const document = structuredClone(bothButtons.document);
  document.components.find((part) => part.id === button.id).params.pressed = false;
  const state = analyzeCircuit(document, 1 / 60);
  assert.ok(Math.abs(state.componentReadouts[bothButtons.focusId]?.current || 0) < lit / 20,
    `Releasing ${button.id} should extinguish the LED.`);
}

const eitherButtonPrompt =
  'A pair of lamps should illuminate whenever either of two buttons is pressed, and go dark when neither is pressed. Use a 9 V battery.';
const eitherButton = generateFallbackCircuit(eitherButtonPrompt);
assert.ok(eitherButton);
assert.equal(eitherButton.document.components.filter((part) => part.type === 'lamp').length, 2);
const orButtons = eitherButton.document.components.filter((part) => part.type === 'pushbutton');
assert.equal(orButtons.length, 2);
for (const activeId of [null, ...orButtons.map((part) => part.id)]) {
  const document = structuredClone(eitherButton.document);
  for (const part of document.components.filter((item) => item.type === 'pushbutton')) {
    part.params.pressed = part.id === activeId;
  }
  const result = analyzeCircuit(document, 1 / 60);
  assert.ok(result.converged && !result.warnings.length);
  for (const lamp of document.components.filter((item) => item.type === 'lamp')) {
    const current = Math.abs(result.componentReadouts[lamp.id]?.current || 0);
    assert.equal(current > 0.001, Boolean(activeId),
      `${lamp.id} should follow ${activeId || 'neither'} button.`);
  }
}

for (const prompt of [
  'Build a USB radio transceiver',
  'Build a 2-bit transistor counter',
  'Make a bridge rectifier',
  'Build a 30 °C thermostatic fan',
  'Put a lamp and buzzer together',
  'Put two lamps in series and parallel',
  'Random unrecognized idea',
  'Let higher frequencies from a 3 Hz AC signal pass using a 100 nF capacitor and 47 kΩ resistor. Measure the output.',
]) assert.equal(generateFallbackCircuit(prompt), null, prompt);

console.log(`Fallback builder passed ${cases.length} circuits, sensor and switch behavior, hint precedence, and unsupported cases.`);
