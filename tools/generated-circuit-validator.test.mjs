import assert from 'node:assert/strict';
import { CATALOG } from '../src/componentCatalog.js';
import { hardwareDefinitions } from '../src/hardwareDefinitions.js';
import { interactiveParts } from '../src/interactiveParts.js';
import { espDefinitions } from '../src/microcontrollerBoards.js';
import { analyzeCircuit } from '../src/circuitModel.js';
import { validateGeneratedCircuit } from '../src/generatedCircuitValidator.js';

const ref = (componentId, pin) => ({ componentId, pin });
const link = (a, ap, b, bp) => ({ from: ref(a, ap), to: ref(b, bp) });
const part = (id, type, params = {}) => ({ id, type, params });

function inverter(type, input) {
  const control = type === 'nmos' ? 'g' : 'b';
  const output = type === 'nmos' ? 'd' : 'c';
  const common = type === 'nmos' ? 's' : 'e';
  return { proposal: {
    title: `${type.toUpperCase()} inverter`,
    summary: 'A resistive pull-up and transistor invert a logic input.',
    components: [
      part('VCC', 'vsource', { voltage: 5 }),
      part('GND', 'ground'),
      part('RPU', 'resistor', { resistance: 1000 }),
      part('Q1', type),
      part('IN', 'logic_input', { value: input }),
      part('RB', 'resistor', { resistance: 1000 }),
      part('VM', 'voltmeter'),
    ],
    wires: [
      link('VCC', 'p', 'RPU', 'a'),
      link('RPU', 'b', 'Q1', output),
      link('Q1', common, 'GND', 'g'),
      link('VCC', 'n', 'GND', 'g'),
      link('IN', 'out', 'RB', 'a'),
      link('RB', 'b', 'Q1', control),
      link('VM', 'a', 'RPU', 'b'),
      link('VM', 'b', 'GND', 'g'),
    ],
  } };
}

function terminal(component, pinId) {
  const pin = CATALOG[component.type].pins.find((item) => item.id === pinId);
  const angle = component.rotation * Math.PI / 180;
  return {
    x: component.x + pin.x * Math.cos(angle) - pin.y * Math.sin(angle),
    y: component.y + pin.x * Math.sin(angle) + pin.y * Math.cos(angle),
  };
}

function assertOrthogonal(document) {
  const components = new Map(document.components.map((component) => [component.id, component]));
  for (const wire of document.wires) {
    const points = [
      terminal(components.get(wire.from.componentId), wire.from.pin),
      ...wire.waypoints,
      terminal(components.get(wire.to.componentId), wire.to.pin),
    ];
    for (let index = 1; index < points.length; index += 1) {
      assert.ok(Math.abs(points[index].x - points[index - 1].x) < 1e-8 ||
        Math.abs(points[index].y - points[index - 1].y) < 1e-8,
      `${wire.id} includes a diagonal segment`);
    }
  }
}

function outputVoltage(document) {
  let state = null;
  let result;
  for (let step = 0; step < 8; step += 1) {
    result = analyzeCircuit(document, 1 / 60, state);
    state = result.state;
  }
  assert.equal(result.converged, true);
  assert.deepEqual(result.warnings, []);
  return result.nodeVoltages[result.pinNodes['VM:a']];
}

for (const type of ['nmos', 'npn']) {
  const on = validateGeneratedCircuit(inverter(type, true), 'Build a transistor inverter');
  const off = validateGeneratedCircuit(inverter(type, false), 'Build a transistor inverter');
  assert.equal(on.document.title, `${type.toUpperCase()} inverter`);
  assert.equal(on.focusId, 'Q1');
  assert.equal(on.document.components.find((component) => component.id === 'Q1').type, type);
  assert.ok(outputVoltage(on.document) < 0.1, `${type} should pull the output low`);
  assert.ok(outputVoltage(off.document) > 4.9, `${type} should release the pull-up`);
  assert.deepEqual(validateGeneratedCircuit(inverter(type, true), 'Build a transistor inverter'), on,
    `${type} layout should be deterministic`);
  for (const component of on.document.components) {
    assert.ok(Math.abs(component.x) <= 7.65 && Math.abs(component.y) <= 4.35,
      `${component.id} must fit on the board`);
  }
  assertOrthogonal(on.document);
}

// Every available component can pass the same catalog-driven validation. Each
// terminal is wired through a resistor, so active outputs never short a supply.
for (const type of Object.keys(CATALOG)) {
  const candidate = CATALOG[type];
  const components = [
    part('VCC', 'vsource', { voltage: 5 }), part('GND', 'ground'),
    part('RCORE', 'resistor', { resistance: 1000 }), part('X', type),
  ];
  const wires = [
    link('VCC', 'p', 'RCORE', 'a'),
    link('RCORE', 'b', 'GND', 'g'),
    link('VCC', 'n', 'GND', 'g'),
  ];
  candidate.pins.forEach((pin, index) => {
    const id = `R${index + 1}`;
    components.push(part(id, 'resistor', { resistance: 1000 }));
    wires.push(link('X', pin.id, id, 'a'));
    wires.push(link(id, 'b', 'GND', 'g'));
  });
  const result = validateGeneratedCircuit({ proposal: { title: type, components, wires } });
  assert.equal(result.document.components.find((component) => component.id === 'X').type, type);
  assertOrthogonal(result.document);
}
assert.equal(Object.keys(CATALOG).length, 72 + hardwareDefinitions.length + interactiveParts.length + espDefinitions.length);

const coloredLed = validateGeneratedCircuit({ proposal: {
  title: 'Green LED loop',
  components: [part('VCC', 'vsource', { voltage: 5 }), part('R1', 'resistor', { resistance: 330 }),
    part('LED1', 'led', { color: 'green' }), part('GND', 'ground')],
  wires: [link('VCC', 'p', 'R1', 'a'), link('R1', 'b', 'LED1', 'a'),
    link('LED1', 'b', 'GND', 'g'), link('VCC', 'n', 'GND', 'g')],
} });
assert.equal(coloredLed.document.components.find((component) => component.id === 'LED1').params.color,
  '#38c77b');

function namedGate(type) {
  const unary = type === 'not';
  return { proposal: {
    title: `${type.toUpperCase()} gate`,
    components: [
      part('A', 'logic_input'),
      ...(unary ? [] : [part('B', 'logic_input')]),
      part('U1', type), part('OUT', 'voltmeter'), part('GND', 'ground'),
    ],
    wires: [
      link('A', 'out', 'U1', unary ? 'in' : 'in1'),
      ...(unary ? [] : [link('B', 'out', 'U1', 'in2')]),
      link('U1', 'out', 'OUT', 'a'),
      link('OUT', 'b', 'GND', 'g'),
    ],
  } };
}

for (const type of ['not', 'nand', 'nor', 'and', 'or', 'xor', 'xnor']) {
  const result = validateGeneratedCircuit(namedGate(type), `Make a ${type.toUpperCase()} gate`);
  assert.equal(result.document.components.find((component) => component.id === 'U1').type, type);
  assertOrthogonal(result.document);
}
assert.throws(() => validateGeneratedCircuit(namedGate('nand'), 'Make a NOR gate'),
  /NOR truth table is wrong/i,
  'a convergent NAND must not be accepted as a requested NOR');

const base = inverter('nmos', true);
const invalid = (mutate, message) => {
  const proposal = structuredClone(base);
  mutate(proposal.proposal);
  assert.throws(() => validateGeneratedCircuit(proposal), message);
};
invalid((p) => { p.components[3].type = 'magic_component'; }, /unknown component type/i);
invalid((p) => { p.components[3].id = 'VCC'; }, /duplicate component id/i);
invalid((p) => { p.wires[1].to.pin = 'base'; }, /unknown nmos pin/i);
invalid((p) => { p.wires.push(structuredClone(p.wires[0])); }, /duplicates an existing connection/i);
invalid((p) => { p.components[2].params.resistance = 0; }, /greater than zero/i);
invalid((p) => { p.components[2].params.resistance = Number.NaN; }, /finite number/i);
invalid((p) => { p.components[3].params.gateLeakage = 5; }, /supported range/i);
invalid((p) => { p.components[2].params.resistanceOhms = 1000; }, /no parameter named/i);
invalid((p) => { p.components[3].x = 97; p.components[3].y = 0; }, /outside the circuit board/i);
invalid((p) => { p.components[3].x = 0; }, /both x and y/i);
invalid((p) => { p.components[3].rotation = 45; }, /rotation must be/i);
invalid((p) => { p.wires[0].waypoints = [{ x: Infinity, y: 0 }]; }, /invalid or excessive waypoints/i);
invalid((p) => { p.components[3].params.thresholdVoltage = -1; }, /cannot be negative/i);
invalid((p) => { p.components[4].params.value = 'true'; }, /true or false/i);
invalid((p) => { p.components.push(...Array.from({ length: 40 }, (_, index) =>
  part(`EXTRA${index}`, 'resistor'))); }, /2–40 components/i);

assert.throws(() => validateGeneratedCircuit({
  components: [part('VCC', 'vsource'), part('R', 'resistor')],
  wires: [link('VCC', 'p', 'R', 'a'), link('VCC', 'n', 'R', 'b')],
}), /ground reference/i);

assert.throws(() => validateGeneratedCircuit({
  components: [part('VCC', 'vsource'), part('R', 'resistor'), part('GND', 'ground')],
  wires: [
    link('VCC', 'p', 'R', 'a'), link('R', 'b', 'GND', 'g'),
    link('VCC', 'n', 'GND', 'g'), link('VCC', 'p', 'GND', 'g'),
  ],
}), /same wire node/i);

assert.throws(() => validateGeneratedCircuit({
  components: [part('VCC', 'vsource'), part('R', 'resistor'),
    part('GND', 'ground'), part('FLOAT', 'resistor')],
  wires: [
    link('VCC', 'p', 'R', 'a'), link('R', 'b', 'GND', 'g'),
    link('VCC', 'n', 'GND', 'g'), link('FLOAT', 'a', 'FLOAT', 'b'),
  ],
}), /not connected to the grounded circuit/i);

const withDiagonal = inverter('nmos', true);
withDiagonal.proposal.components.forEach((component, index) => {
  component.x = -6 + index * 1.8;
  component.y = index % 2 ? 1 : -1;
});
withDiagonal.proposal.wires[0].waypoints = [{ x: -3, y: 2 }];
const routed = validateGeneratedCircuit(withDiagonal);
assertOrthogonal(routed.document);
assert.ok(routed.document.wires[0].waypoints.length >= 1);

const namedSupply = validateGeneratedCircuit({ proposal: {
  components: [part('V', 'bench_supply'), part('R', 'resistor'), part('G', 'ground')],
  wires: [link('V', 'p', 'R', 'a'), link('R', 'b', 'G', 'g'),
    link('V', 'n', 'G', 'g')],
} });
assert.ok(namedSupply.document.boardSize);
assertOrthogonal(namedSupply.document);

console.log(`Generated circuit validation passed: ${Object.keys(CATALOG).length} component types, transistor inverter behavior, seven gate truth tables, mislabeled NAND rejection, routing, layout, topology, and unsafe proposals.`);
