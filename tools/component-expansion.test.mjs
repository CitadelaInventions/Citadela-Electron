import assert from 'node:assert/strict';
import { COMPONENT_LIST, createComponent } from '../src/componentCatalog.js';
import { analyzeCircuit } from '../src/circuitModel.js';

const wire = (id, fromId, fromPin, toId, toPin) => ({ id,
  from: { componentId: fromId, pin: fromPin },
  to: { componentId: toId, pin: toPin } });
const part = (type, id, params = {}) => {
  const component = createComponent(type, 0, 0, id);
  Object.assign(component.params, params);
  return component;
};
const powered = (type, params = {}, volts = 5) => {
  const source = part('vsource', 'V', { voltage: volts, currentLimit: 100 });
  const device = part(type, 'D', params);
  const ground = part('ground', 'G');
  const circuit = { components: [source, device, ground], wires: [
    wire('w1', 'V', 'p', 'D', 'a'), wire('w2', 'D', 'b', 'G', 'g'),
    wire('w3', 'V', 'n', 'G', 'g'),
  ] };
  return analyzeCircuit(circuit);
};

assert.equal(COMPONENT_LIST.length, 72);
assert.equal(new Set(COMPONENT_LIST.map(({ type }) => type)).size, 72);
for (const definition of COMPONENT_LIST) {
  assert.ok(definition.pins.length >= 1, `${definition.type} has no pins`);
  assert.ok(createComponent(definition.type, 0, 0, definition.type).params,
    `${definition.type} cannot be created`);
}

for (const [type, resistance] of [['shunt_resistor', 0.01],
  ['heating_element', 24], ['loudspeaker', 8]]) {
  const result = powered(type, { resistance }, 5);
  assert.equal(result.converged, true, `${type} did not settle`);
  assert.ok(result.componentReadouts.D.current > 0);
  assert.ok(Math.abs(result.componentReadouts.D.resistance ?? resistance - resistance) < 1e-6);
}

for (const [type, coldParams, hotParams] of [
  ['ptc_thermistor', { sensedTemperature: 25 }, { sensedTemperature: 75 }],
  ['rtd_sensor', { sensedTemperature: 0 }, { sensedTemperature: 100 }],
  ['strain_gauge', { strain: 0 }, { strain: 0.01 }],
]) {
  const cold = powered(type, coldParams).componentReadouts.D;
  const hot = powered(type, hotParams).componentReadouts.D;
  assert.ok(hot.resistance > cold.resistance, `${type} resistance did not rise`);
  assert.ok(hot.current < cold.current, `${type} current did not fall`);
}

const varistorLow = powered('varistor', { clampVoltage: 14 }, 10);
const varistorHigh = powered('varistor', { clampVoltage: 14 }, 20);
assert.equal(varistorLow.componentReadouts.D.mode, 'off');
assert.equal(varistorHigh.componentReadouts.D.mode, 'clamping');
assert.ok(varistorHigh.componentReadouts.D.current > varistorLow.componentReadouts.D.current * 1e5);

for (const polarity of [-1, 1]) {
  const params = { breakdownVoltage: 14.7, bidirectional: true };
  const standing = powered('tvs_diode', params, polarity * 12).componentReadouts.D;
  const surge = powered('tvs_diode', params, polarity * 20).componentReadouts.D;
  assert.equal(standing.mode, 'off');
  assert.equal(surge.mode, 'breakdown');
  assert.ok(polarity * surge.current > 1);
}
assert.equal(powered('tvs_diode', {}, 5).componentReadouts.D.mode, 'forward');

const thermocouple = part('thermocouple', 'TC', { hotTemperature: 100,
  coldTemperature: 25, internalResistance: 10 });
const load = part('resistor', 'R', { resistance: 100 });
const ground = part('ground', 'G');
let circuit = { components: [thermocouple, load, ground], wires: [
  wire('w1', 'TC', 'p', 'R', 'a'), wire('w2', 'TC', 'n', 'G', 'g'),
  wire('w3', 'R', 'b', 'G', 'g'),
] };
let result = analyzeCircuit(circuit);
assert.ok(result.converged);
assert.ok(Math.abs(result.componentReadouts.TC.setpoint - 0.003) < 1e-8);
assert.ok(result.componentReadouts.R.current > 0);
thermocouple.params.hotTemperature = 0;
result = analyzeCircuit(circuit);
assert.ok(result.componentReadouts.R.current < 0, 'Reversed thermocouple gradient should reverse polarity');

const solar = part('solar_cell', 'S');
circuit = { components: [solar, load, ground], wires: [
  wire('w1', 'S', 'p', 'R', 'a'), wire('w2', 'S', 'n', 'G', 'g'),
  wire('w3', 'R', 'b', 'G', 'g'),
] };
solar.params.lightLevel = 0;
const solarDark = analyzeCircuit(circuit).componentReadouts.R.current;
solar.params.lightLevel = 1;
const solarBright = analyzeCircuit(circuit);
assert.ok(solarBright.componentReadouts.R.current > solarDark + 0.001,
  'Illuminated solar cell should drive the load');

const source = part('vsource', 'V', { voltage: 5, currentLimit: 100 });
const spdt = part('spdt_switch', 'SW');
const a = part('resistor', 'A', { resistance: 100 });
const b = part('resistor', 'B', { resistance: 100 });
circuit = { components: [source, spdt, a, b, ground], wires: [
  wire('w1', 'V', 'p', 'SW', 'com'), wire('w2', 'SW', 'a', 'A', 'a'),
  wire('w3', 'SW', 'b', 'B', 'a'), wire('w4', 'A', 'b', 'G', 'g'),
  wire('w5', 'B', 'b', 'G', 'g'), wire('w6', 'V', 'n', 'G', 'g'),
] };
result = analyzeCircuit(circuit);
assert.ok(result.componentReadouts.A.current > 0.04);
assert.ok(Math.abs(result.componentReadouts.B.current) < 1e-6);
spdt.params.toB = true;
result = analyzeCircuit(circuit);
assert.ok(result.componentReadouts.B.current > 0.04);
assert.ok(Math.abs(result.componentReadouts.A.current) < 1e-6);

const transistor = part('phototransistor', 'P', { lightCurrent: 1e-5, gain: 100 });
circuit = { components: [source, a, transistor, ground], wires: [
  wire('w1', 'V', 'p', 'A', 'a'), wire('w2', 'A', 'b', 'P', 'c'),
  wire('w3', 'P', 'e', 'G', 'g'), wire('w4', 'V', 'n', 'G', 'g'),
] };
transistor.params.lightLevel = 0;
const darkCurrent = analyzeCircuit(circuit).componentReadouts.P.current;
transistor.params.lightLevel = 1;
const brightCurrent = analyzeCircuit(circuit).componentReadouts.P.current;
assert.ok(brightCurrent > darkCurrent + 0.0005,
  'Phototransistor should conduct when illuminated');

const bridge = part('bridge_rectifier', 'BR');
for (const reverse of [false, true]) {
  circuit = { components: [source, bridge, a, ground], wires: [
    wire('w1', 'V', 'p', 'BR', reverse ? 'ac2' : 'ac1'),
    wire('w2', 'V', 'n', 'BR', reverse ? 'ac1' : 'ac2'),
    wire('w3', 'BR', 'p', 'A', 'a'), wire('w4', 'A', 'b', 'G', 'g'),
    wire('w5', 'BR', 'n', 'G', 'g'),
  ] };
  result = analyzeCircuit(circuit);
  assert.ok(result.componentReadouts.A.current > 0.02,
    `Bridge failed to rectify ${reverse ? 'reverse' : 'forward'} polarity`);
}

console.log('Component expansion passed: 72 catalog entries and source, sensor, switch, diode, and transistor behavior.');
