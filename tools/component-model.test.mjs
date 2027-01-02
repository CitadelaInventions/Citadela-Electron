import assert from 'node:assert/strict';
import { analyzeCircuit, createDefaultCircuit } from '../src/circuitModel.js';
import { createComponent } from '../src/componentCatalog.js';
import { createExampleCircuit } from '../src/examples.js';
import { advanceThermal, createThermalState } from '../src/thermalModel.js';

const close = (actual, expected, tolerance = 0.02) => {
  assert.ok(Math.abs(actual - expected) <= tolerance,
    `Expected ${actual} to be within ${tolerance} of ${expected}`);
};
const wire = (id, a, ap, b, bp) => ({ id,
  from: { componentId: a, pin: ap }, to: { componentId: b, pin: bp } });

const starter = createDefaultCircuit();
let state = null;
for (let step = 0; step < 100; step += 1) {
  const result = analyzeCircuit(starter, 1 / 30, state);
  state = result.state;
  assert.equal(result.converged, true);
  close(result.componentReadouts.R1.current, 0.5, 0.001);
  close(result.componentReadouts.R1.power, 6, 0.01);
}

const electricalHeat = analyzeCircuit(starter);
assert.deepEqual(electricalHeat.componentPaths.R1.map(({ fromPin, toPin }) =>
  `${fromPin}:${toPin}`), ['a:b']);
close(electricalHeat.componentPaths.R1[0].currentA,
  electricalHeat.componentReadouts.R1.current, 1e-9);

for (const [type, positive, ground] of [['usb_a', 'p1', 'p4'], ['usb_b', 'p1', 'p4'],
  ['usb_c', 'b9', 'a12'], ['usb_c_16', 'b9', 'b12'], ['usb_c_6', 'vbus', 'gnd'],
  ['usb_micro', 'p1', 'p5'], ['usb_mini', 'p1', 'p5']]) {
  const receptacle = createComponent(type, 0, 0, 'J1');
  const load = createComponent('resistor', 3, 0, 'R1');
  load.params.resistance = 100;
  const circuit = { components: [receptacle, load], wires: [
    wire('feed', 'J1', positive, 'R1', 'a'), wire('return', 'R1', 'b', 'J1', ground),
  ] };
  close(analyzeCircuit(circuit).componentReadouts.R1.current, 0, 1e-8);
  receptacle.params.usbPower = true;
  const enabled = analyzeCircuit(circuit);
  assert.equal(enabled.converged, true, type);
  close(enabled.componentReadouts.R1.current, .04987, .0002);
}

// Two copper feeds between the same terminals share current by conductance.
const parallel = structuredClone(starter);
const feed = parallel.wires[0];
parallel.wires.push({ ...feed, id: 'alternate' });
const feedOhms = new Map([[feed.id, 0.02], ['alternate', 0.04]]);
const copperCircuit = analyzeCircuit(parallel, 1 / 120, null, {}, { wireResistance: feedOhms });
const primary = copperCircuit.wireCurrents[feed.id];
const secondary = copperCircuit.wireCurrents.alternate;
assert.ok(Math.abs(primary) > 0.1);
close(primary / secondary, 2, 1e-9);
close(Math.abs(primary + secondary), copperCircuit.componentReadouts.R1.current, 1e-8);
close(copperCircuit.wireReadouts[feed.id].voltage, primary * 0.02, 1e-10);
close(copperCircuit.wireReadouts[feed.id].power, primary ** 2 * 0.02, 1e-10);

const supply = createComponent('vsource', 0, 0, 'src');
Object.assign(supply.params, { voltage: 5, internalResistance: 0.01 });
const series = createComponent('resistor', 0, 0, 'series');
series.params.resistance = 20;
const reference = createComponent('ground', 0, 0, 'ref');
for (const type of ['capacitor', 'inductor']) {
  const reactive = createComponent(type, 0, 0, 'storage');
  Object.assign(reactive.params, type === 'capacitor'
    ? { capacitance: 0.005 } : { inductance: 1, resistance: 0 });
  const circuit = { components: [supply, series, reactive, reference], wires: [
    wire('feed', 'src', 'p', 'series', 'a'), wire('mid', 'series', 'b', 'storage', 'a'),
    wire('return', 'storage', 'b', 'ref', 'g'), wire('common', 'src', 'n', 'ref', 'g'),
  ] };
  let stepResult;
  for (let step = 0; step < 100; step++) {
    stepResult = analyzeCircuit(circuit, 0.001, stepResult?.state, {}, { integrate: true });
  }
  const resistance = 20.01;
  const readout = stepResult.componentReadouts.storage;
  if (type === 'capacitor') {
    close(readout.voltage, 5 * (1 - Math.exp(-0.1 / (resistance * 0.005))), 0.001);
  } else {
    close(readout.current, 5 / resistance * (1 - Math.exp(-0.1 * resistance)), 0.0001);
  }
  assert.ok(stepResult.converged);
  const sample = analyzeCircuit(circuit, 0, stepResult.state, {}, { sampleOnly: true });
  assert.equal(sample.state.time, stepResult.state.time);
  assert.deepEqual(sample.state.capacitorVoltages, stepResult.state.capacitorVoltages);
  assert.deepEqual(sample.state.inductorCurrents, stepResult.state.inductorCurrents);
}
let thermal = createThermalState(22);
for (let step = 0; step < 150; step += 1) {
  thermal = advanceThermal(thermal, starter, electricalHeat, 1 / 30);
}
assert.ok(thermal.components.R1.temperatureC > 50,
  'The powered resistor should warm above ambient');
assert.ok(thermal.components.V1.temperatureC < 23,
  'Source temperature must use internal I²R rather than terminal power');
const hotResistor = thermal.components.R1.temperatureC;
const cooledCircuit = structuredClone(starter);
cooledCircuit.components.find((item) => item.id === 'V1').params.voltage = 0;
const cooledElectrical = analyzeCircuit(cooledCircuit);
for (let step = 0; step < 150; step += 1) {
  thermal = advanceThermal(thermal, cooledCircuit, cooledElectrical, 1 / 30);
}
assert.ok(thermal.components.R1.temperatureC < hotResistor - 10,
  'The resistor should cool after power is removed');

const limited = createDefaultCircuit();
limited.components.find((item) => item.id === 'R1').params.resistance = 0.1;
limited.components.find((item) => item.id === 'V1').params.currentLimit = 1;
const limitedResult = analyzeCircuit(limited);
close(limitedResult.componentReadouts.R1.current, 1, 0.001);
assert.equal(limitedResult.componentReadouts.V1.currentLimited, true);

const board = createComponent('arduino_uno', 0, 0, 'U');
board.params.d2High = true;
const source = createComponent('vsource', 0, 0, 'V');
source.params.voltage = 5;
const load = createComponent('resistor', 0, 0, 'R');
load.params.resistance = 100;
const ground = createComponent('ground', 0, 0, 'G');
const arduinoCircuit = { components: [source, board, load, ground], wires: [
  wire('W1', 'V', 'p', 'U', 'vcc'), wire('W2', 'V', 'n', 'G', 'g'),
  wire('W3', 'U', 'gnd', 'G', 'g'), wire('W4', 'U', 'd2', 'R', 'a'),
  wire('W5', 'R', 'b', 'G', 'g'),
] };
const arduino = analyzeCircuit(arduinoCircuit);
assert.equal(arduino.converged, true);
assert.equal(arduino.componentReadouts.U.powered, true);
close(arduino.componentReadouts.U.d2Current, 0.04, 0.002);
close(arduino.componentReadouts.U.supplyCurrent, 0.06, 0.002);

const thermistor = createComponent('thermistor', 0, 0, 'T');
const sensorCircuit = { components: [source, thermistor, ground], wires: [
  wire('W1', 'V', 'p', 'T', 'a'), wire('W2', 'T', 'b', 'G', 'g'),
  wire('W3', 'V', 'n', 'G', 'g'),
] };
const cold = analyzeCircuit(sensorCircuit).componentReadouts.T.current;
thermistor.params.sensedTemperature = 50;
const warm = analyzeCircuit(sensorCircuit).componentReadouts.T.current;
assert.ok(warm > cold * 2, 'NTC current must increase as sensed temperature rises');

const photoresistor = createComponent('photoresistor', 0, 0, 'L');
sensorCircuit.components[1] = photoresistor;
sensorCircuit.wires[0].to.componentId = 'L';
sensorCircuit.wires[1].from.componentId = 'L';
photoresistor.params.lightLevel = 0;
const dark = analyzeCircuit(sensorCircuit).componentReadouts.L.current;
photoresistor.params.lightLevel = 1;
const bright = analyzeCircuit(sensorCircuit).componentReadouts.L.current;
assert.ok(bright > dark * 100, 'Photoresistor current must rise with light');

const motor = createComponent('dc_motor', 0, 0, 'M');
const motorCircuit = { components: [source, motor, ground], wires: [
  wire('W1', 'V', 'p', 'M', 'a'), wire('W2', 'M', 'b', 'G', 'g'),
  wire('W3', 'V', 'n', 'G', 'g'),
] };
state = null;
const motorCurrents = [];
let motorResult;
for (let step = 0; step < 100; step += 1) {
  motorResult = analyzeCircuit(motorCircuit, 1 / 30, state);
  state = motorResult.state;
  motorCurrents.push(motorResult.componentReadouts.M.current);
}
assert.ok(motorResult.componentReadouts.M.rpm > 0);
assert.ok(motorCurrents[0] < motorCurrents[1],
  'Motor winding inductance should make current rise after switch-on');
assert.ok(motorResult.componentReadouts.M.current < Math.max(...motorCurrents.slice(0, 20)),
  'Back EMF should reduce current as the motor speeds up');
assert.ok(motorResult.componentReadouts.M.storedEnergy > 0);
close(motorResult.componentPaths.M[0].currentA,
  motorResult.componentReadouts.M.current, 1e-9);

const stalledMotorCircuit = structuredClone(motorCircuit);
stalledMotorCircuit.components.find((part) => part.id === 'M').params.loadTorque = 1;
state = null;
let stalledStartCurrent = 0;
let stalledResult;
for (let step = 0; step < 60; step += 1) {
  stalledResult = analyzeCircuit(stalledMotorCircuit, 1 / 30, state);
  state = stalledResult.state;
  if (step === 0) stalledStartCurrent = stalledResult.componentReadouts.M.current;
}
assert.equal(stalledResult.componentReadouts.M.rpm, 0,
  'A load above starting torque should stall the rotor');
assert.ok(stalledResult.componentReadouts.M.current > stalledStartCurrent,
  'A stalled motor should still build winding current');
close(stalledResult.componentReadouts.M.current, source.params.voltage / motor.params.windingResistance, 0.005);

const rgb = createComponent('rgb_led', 0, 0, 'LED');
const rgbCircuit = { components: [source, load, rgb, ground], wires: [
  wire('W1', 'V', 'p', 'R', 'a'), wire('W2', 'R', 'b', 'LED', 'r'),
  wire('W3', 'LED', 'k', 'G', 'g'), wire('W4', 'V', 'n', 'G', 'g'),
] };
const rgbResult = analyzeCircuit(rgbCircuit);
assert.ok(rgbResult.componentReadouts.LED.redCurrent > 0.02);
assert.ok(rgbResult.componentReadouts.LED.greenCurrent < 1e-6);
assert.equal(rgbResult.componentPaths.LED.length, 3);
close(rgbResult.componentPaths.LED.find((path) => path.fromPin === 'r').currentA,
  rgbResult.componentReadouts.LED.redCurrent, 1e-9);

const servo = createComponent('servo', 0, 0, 'S');
const servoCircuit = { components: [source, servo, ground], wires: [
  wire('W1', 'V', 'p', 'S', 'vcc'), wire('W2', 'V', 'p', 'S', 'signal'),
  wire('W3', 'S', 'gnd', 'G', 'g'), wire('W4', 'V', 'n', 'G', 'g'),
] };
state = null;
let servoResult;
for (let step = 0; step < 60; step += 1) {
  servoResult = analyzeCircuit(servoCircuit, 1 / 30, state);
  state = servoResult.state;
}
assert.ok(servoResult.componentReadouts.S.angleDegrees > 150);

const battery = createComponent('battery', 0, 0, 'B');
battery.params.capacityAh = 0.001;
const batteryCircuit = { components: [battery, load, ground], wires: [
  wire('W1', 'B', 'p', 'R', 'a'), wire('W2', 'R', 'b', 'G', 'g'),
  wire('W3', 'B', 'n', 'G', 'g'),
] };
const batteryResult = analyzeCircuit(batteryCircuit, 0.25);
assert.ok(batteryResult.componentReadouts.B.stateOfCharge < 1);

const arduinoExample = createExampleCircuit('arduino');
assert.equal(arduinoExample.focusId, 'U1');
assert.equal(arduinoExample.document.components.length, 6);
state = null;
let exampleResult;
for (let step = 0; step < 20; step += 1) {
  exampleResult = analyzeCircuit(arduinoExample.document, 1 / 30, state);
  state = exampleResult.state;
}
assert.equal(exampleResult.converged, true);
assert.equal(exampleResult.componentReadouts.U1.powered, true);
assert.ok(exampleResult.componentReadouts.LED1.current > 0.005);
assert.ok(exampleResult.componentReadouts.S1.angleDegrees > 0);

const ledExample = createExampleCircuit('led').document;
const ledPowered = analyzeCircuit(ledExample);
assert.ok(ledPowered.componentReadouts.X1.brightness > 0,
  'A forward-biased LED should emit light');
const ledUnpowered = structuredClone(ledExample);
ledUnpowered.components.find((part) => part.id === 'V1').params.voltage = 0;
assert.ok(analyzeCircuit(ledUnpowered).componentReadouts.X1.brightness < 1e-6,
  'An unpowered LED should be dark');
const ledReversed = structuredClone(ledExample);
ledReversed.components.find((part) => part.id === 'V1').params.voltage = -12;
assert.ok(analyzeCircuit(ledReversed).componentReadouts.X1.brightness < 1e-6,
  'A reverse-biased LED should not emit light');

const capacitorExample = createExampleCircuit('capacitor').document;
let capacitorState = null;
let capacitorResult;
for (let step = 0; step < 30; step += 1) {
  capacitorResult = analyzeCircuit(capacitorExample, 1 / 60, capacitorState);
  capacitorState = capacitorResult.state;
}
const capacitor = capacitorExample.components.find((part) => part.type === 'capacitor');
assert.ok(capacitor);
assert.equal(capacitorResult.componentPaths[capacitor.id].length, 1);
assert.deepEqual(capacitorResult.componentPaths[capacitor.id].map(({ fromPin, toPin }) =>
  `${fromPin}:${toPin}`), ['a:b']);
close(capacitorResult.componentPaths[capacitor.id][0].currentA,
  capacitorResult.componentReadouts[capacitor.id].current, 1e-9);

const motorExample = createExampleCircuit('motor');
assert.equal(motorExample.focusId, 'M1');
assert.equal(motorExample.document.components.length, 5);
assert.equal(motorExample.document.wires.length, 5);
state = null;
let motorExampleResult;
for (let step = 0; step < 100; step += 1) {
  motorExampleResult = analyzeCircuit(motorExample.document, 1 / 30, state);
  state = motorExampleResult.state;
}
assert.equal(motorExampleResult.converged, true);
assert.ok(motorExampleResult.componentReadouts.M1.rpm > 100,
  'The motor example should visibly spin');
assert.ok(motorExampleResult.componentReadouts.L1.storedEnergy > 0.1,
  'The inductor should store magnetic energy');
assert.equal(motorExampleResult.componentReadouts.K1.closed, true,
  'The relay should pull in when its coil is energized');
assert.ok(motorExampleResult.componentReadouts.K1.coilCurrent > 0.02);

console.log('Component model checks passed: starter, source limit, thermal response, Arduino I/O/example, sensors, LED emission, motor transients/stall, magnetic example, RGB, servo, battery.');
