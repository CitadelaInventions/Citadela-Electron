import assert from 'node:assert/strict';
import { buildPromptScheme } from '../src/aiSchemePipeline.js';
import { analyzeCircuit } from '../src/circuitModel.js';

const prompt = 'dc motor controlled with a resistor to controll direction & speed + a lamp to show it\'s speed';
const proposal = await buildPromptScheme(prompt);
const document = proposal.document;
const parts = document.components;
const ofType = (type) => parts.filter((part) => part.type === type);
const motor = ofType('dc_motor')[0];
const lamp = ofType('lamp')[0];
const pot = ofType('potentiometer')[0];
const direction = ofType('logic_input')[0];

assert.ok(motor, 'The requested motor must be present.');
assert.ok(lamp, 'The requested lamp must be present.');
assert.ok(pot, 'A variable resistor must control speed.');
assert.ok(direction, 'A logic input must select the motor direction.');
assert.ok(ofType('not').length >= 1, 'The opposite bridge diagonal needs inverted logic.');
assert.ok(ofType('nmos').length + ofType('pmos').length >= 4,
  'Reversing motor polarity needs a four-switch bridge.');

function netMap(circuit) {
  const parent = new Map();
  const find = (key) => {
    if (!parent.has(key)) parent.set(key, key);
    const root = parent.get(key);
    if (root === key) return key;
    const result = find(root);
    parent.set(key, result);
    return result;
  };
  for (const wire of circuit.wires) {
    const a = `${wire.from.componentId}:${wire.from.pin}`;
    const b = `${wire.to.componentId}:${wire.to.pin}`;
    parent.set(find(b), find(a));
  }
  return (part, pin) => find(`${part.id}:${pin}`);
}

const net = netMap(document);
assert.deepEqual([net(motor, 'a'), net(motor, 'b')].sort(),
  [net(lamp, 'a'), net(lamp, 'b')].sort(),
  'The lamp should indicate the motor terminal voltage.');
assert.notEqual(net(motor, 'a'), net(motor, 'b'),
  'The motor terminals must remain distinct.');
assert.ok(net(pot, 'w') === net(pot, 'a') || net(pot, 'w') === net(pot, 'b'),
  'The potentiometer wiper should be tied to one end for rheostat use.');

function run(value, position) {
  const circuit = structuredClone(document);
  circuit.components.find((part) => part.id === direction.id).params.value = value;
  circuit.components.find((part) => part.id === pot.id).params.position = position;
  let state = null;
  let solved = null;
  for (let frame = 0; frame < 480; frame += 1) {
    solved = analyzeCircuit(circuit, 1 / 60, state);
    state = solved.state;
    assert.ok(solved.converged && solved.warnings.length === 0,
      `The bridge must solve cleanly: ${solved.warnings.join('; ')}`);
  }
  return {
    rpm: solved.componentReadouts[motor.id]?.rpm,
    motorVoltage: solved.componentReadouts[motor.id]?.voltage,
    lampPower: solved.componentReadouts[lamp.id]?.power,
  };
}

const forward = run(true, 0.1);
const reverse = run(false, 0.1);
assert.ok(Number.isFinite(forward.rpm) && Number.isFinite(reverse.rpm));
assert.ok(Math.abs(forward.rpm) > 5 && Math.abs(reverse.rpm) > 5,
  'Both control states should spin the motor.');
assert.ok(forward.rpm * reverse.rpm < 0,
  'Changing the logic input must reverse motor rotation.');
assert.ok(forward.motorVoltage * reverse.motorVoltage < 0,
  'The bridge must reverse voltage across the motor.');
assert.ok(forward.lampPower > 0 && reverse.lampPower > 0,
  'The indicator lamp should light in either direction.');

const lowSetting = run(true, 0.05);
const highSetting = run(true, 0.95);
const fast = Math.abs(lowSetting.rpm) > Math.abs(highSetting.rpm)
  ? lowSetting : highSetting;
const slow = fast === lowSetting ? highSetting : lowSetting;
assert.ok(Math.abs(fast.rpm) > Math.abs(slow.rpm) * 1.2 + 1,
  'Moving the variable resistor must change motor speed.');
assert.ok(fast.lampPower > slow.lampPower * 1.2 + 0.001,
  'Lamp brightness should track the motor drive voltage as speed changes.');

console.log(`Motor direction, variable speed, and lamp indicator request passed: ` +
  `${forward.rpm.toFixed(1)} / ${reverse.rpm.toFixed(1)} rpm, ` +
  `speed range ${Math.abs(slow.rpm).toFixed(1)}–${Math.abs(fast.rpm).toFixed(1)} rpm, ` +
  `lamp ${slow.lampPower.toFixed(3)}–${fast.lampPower.toFixed(3)} W.`);
