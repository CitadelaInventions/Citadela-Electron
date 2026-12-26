import assert from 'node:assert/strict';
import { COMPONENT_LIST, createComponent } from '../src/componentCatalog.js';
import { analyzeCircuit } from '../src/circuitModel.js';
import { electricalCatalogGroup, electricalModels, applyElectricalPreset } from '../src/electricalPartsCatalog.js';
import { hardwareDefinitions } from '../src/hardwareDefinitions.js';
import { espDefinitions } from '../src/microcontrollerBoards.js';
import { interactiveParts, interactiveBranches, updateInteractiveState } from '../src/interactiveParts.js';
import { catalogLabOptions, createExampleCircuit } from '../src/examples.js';
import { educationChipBranches, educationChipState } from '../src/educationChips.js';
import { logicIcDefinitions } from '../src/logicIcCatalog.js';
import { freeSpaceLink } from '../src/rfNetwork.js';
import { nominalPackageMm } from '../src/simulationPackages.js';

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

assert.equal(COMPONENT_LIST.length, 72 + hardwareDefinitions.length + interactiveParts.length + espDefinitions.length);
assert.equal(new Set(COMPONENT_LIST.map(({ type }) => type)).size, COMPONENT_LIST.length);
assert.equal(logicIcDefinitions.length, 97);
const def = (type) => COMPONENT_LIST.find((part) => part.type === type);
assert.ok(nominalPackageMm({ type: 'ultrasonic_hcsr04' }, def('ultrasonic_hcsr04'))[0] >
  5 * nominalPackageMm({ type: 'resistor' }, def('resistor'))[0]);
const rfLink = freeSpaceLink(3, 433.92, 0);
assert.ok(rfLink.delay > 9e-9 && rfLink.delay < 11e-9);
assert.ok(freeSpaceLink(6, 433.92, 0).powerDbm < rfLink.powerDbm - 6);
const rfSource = part('vsource', 'power', { voltage: 5, currentLimit: 2 });
const rfData = part('logic_input', 'data', { value: true });
const rfTx = part('rf_transmitter', 'tx');
const rfRx = part('rf_receiver', 'rx');
rfRx.x = 35;
const rfGround = part('ground', 'ground');
const rfCircuit = { components: [rfSource, rfData, rfTx, rfRx, rfGround], wires: [
  wire('rf1', 'power', 'p', 'tx', 'vcc'), wire('rf2', 'power', 'p', 'rx', 'vcc'),
  wire('rf3', 'ground', 'g', 'power', 'n'), wire('rf4', 'ground', 'g', 'tx', 'gnd'),
  wire('rf5', 'ground', 'g', 'rx', 'gnd'), wire('rf6', 'data', 'out', 'tx', 'data'),
] };
let rfState;
function radioStep() {
  const result = analyzeCircuit(rfCircuit, .001, rfState);
  rfState = result.state;
  assert.ok(result.converged);
  return result;
}
radioStep();
assert.equal(radioStep().rf.receivers.rx.high, false, 'A remote receiver cannot observe a newly transmitted edge immediately.');
assert.ok(radioStep().componentReadouts.rx.voltage > 4.5);
rfRx.params.frequencyMHz = 470;
assert.ok(radioStep().componentReadouts.rx.voltage < .01);
for (const definition of COMPONENT_LIST) {
  assert.ok(definition.pins.length >= 1, `${definition.type} has no pins`);
  assert.ok(createComponent(definition.type, 0, 0, definition.type).params,
    `${definition.type} cannot be created`);
}
for (const kind of ['distance-motion', 'environment-station', 'interactive-controls', 'signals-lab']) {
  const { document } = createExampleCircuit(kind);
  const report = analyzeCircuit(document, .0001);
  assert.ok(report.converged && document.components.length >= 8, kind);
}
assert.equal(new Set(catalogLabOptions.flatMap(({ types }) => types)).size, COMPONENT_LIST.length);
for (const { key, title } of catalogLabOptions) {
  assert.ok(analyzeCircuit(createExampleCircuit(key).document, .01).converged, title);
}
const micLab = createExampleCircuit('signals-lab').document;
const mic = micLab.components.find(({ type }) => type === 'microphone');
mic.params.liveAudio = { samples: new Float32Array([-.5, .5]), rate: 48000 };
assert.equal(analyzeCircuit(micLab, .001).componentReadouts[mic.id].setpoint, -.02);
const digital = (levels) => (pin) => levels[pin] ?? 0;
const firstCount = educationChipState('cd4017', digital({ vcc: 5, clock: 5 }));
assert.equal(firstCount.count, 1);
assert.ok(educationChipBranches('cd4017', digital({ vcc: 5, clock: 5 }), firstCount)
  .some(([pin, target]) => pin === 'q1' && target === 'vcc'));
assert.equal(educationChipState('cd4017', digital({ vcc: 5, reset: 5 }), firstCount).count, 0);
const shift = educationChipState('sn74hc595', digital({ vcc: 5, clear: 5, clock: 5, data: 5 }));
assert.equal(shift.shift, 1);
assert.equal(educationChipState('sn74hc595', digital({ vcc: 5, clear: 5, latch: 5 }), shift).store, 1);
assert.equal(educationChipState('ne555', digital({ vcc: 5, reset: 5, trig: 0 })).out, true);
let sonar = {};
const distance = { distanceCm: 75 };
const sonarPins = (high) => (pin) => pin === 'vcc' || pin === 'trig' && high ? 5 : 0;
sonar = updateInteractiveState('ultrasonic_hcsr04', distance, sonarPins(true), .001, sonar);
sonar = updateInteractiveState('ultrasonic_hcsr04', distance, sonarPins(false), .00102, sonar);
assert.ok(Math.abs((sonar.echoUntil - sonar.echoAt) - 75 * 58e-6) < 1e-10);
assert.equal(interactiveBranches('ultrasonic_hcsr04', distance, sonarPins(false), sonar.echoAt + .001, sonar)[1][3], 5);
assert.equal(interactiveBranches('ultrasonic_hcsr04', distance, sonarPins(false), sonar.echoUntil + .001, sonar)[1][3], 0);
assert.equal(interactiveBranches('tmp36', { temperatureC: 25 }, sonarPins(false), 0)[1][3], .75);
assert.deepEqual(interactiveBranches('keypad4x4', { keyIndex: 6 }, () => 0, 0), [['r2', 'c2', .1]]);
for (const [type, count] of [['usb_a', 20], ['usb_b', 15], ['usb_c', 20], ['usb_micro', 20],
  ['usb_mini', 10], ['rf_antenna', 20], ['peltier', 20], ['segment_display', 20], ['i2c_screen', 4]]) {
  const models = electricalModels.filter((model) => electricalCatalogGroup(model.type) === type);
  assert.ok(models.length >= count, `Missing ${type} options`);
  assert.ok(models.every((model) => model.source.startsWith('https://')), `Missing ${type} datasheet URLs`);
}

for (const polarity of [-1, 1]) {
  const result = powered('peltier', { resistance: 2, ratedCurrent: 6, maxHeatPumped: 40 }, polarity * 5);
  const readout = result.componentReadouts.D;
  assert.equal(readout.coldSide, polarity > 0 ? 'Marked face' : 'Reverse face');
  assert.ok(readout.heatPumpedAtZeroDelta > 15 && readout.heatPumpedAtZeroDelta < 18);
}
const segmentSource = part('vsource', 'SEG-V', { voltage: 5 });
const segmentGround = part('ground', 'SEG-G');
const segment = part('segment_display', 'SEG');
const segmentResistor = part('resistor', 'SEG-R', { resistance: 330 });
const segmentCircuit = { components: [segmentSource, segmentGround, segment, segmentResistor], wires: [
  wire('sg1', 'SEG-V', 'n', 'SEG-G', 'g'), wire('sg2', 'SEG-V', 'p', 'SEG-R', 'a'),
  wire('sg3', 'SEG-R', 'b', 'SEG', 'dp'), wire('sg4', 'SEG', 'com', 'SEG-G', 'g'),
] };
let display = analyzeCircuit(segmentCircuit).componentReadouts.SEG;
assert.ok(display.segments.dp > .5 && display.segments.a < .01);
const anode = electricalModels.find(({ type, subtype }) => type === 'segment_display' && subtype === 'Common anode');
applyElectricalPreset(segment, anode);
assert.equal(segment.params.commonAnode, true);
segmentCircuit.wires[2].to.pin = 'com';
segmentCircuit.wires[3].from.pin = 'dp';
display = analyzeCircuit(segmentCircuit).componentReadouts.SEG;
assert.ok(display.segments.dp > .5 && display.segments.a < .01);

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

console.log(`Component expansion passed: ${COMPONENT_LIST.length} types, sourced hardware models and electrical behavior.`);
