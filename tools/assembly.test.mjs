import assert from 'node:assert/strict';
import { assemblyDemoCircuit, assemblyDemoGears } from '../src/assemblyDemo.js';
import { addAssemblyJoint, assemblyFile, normalizeAssembly } from '../src/assemblyModel.js';
import { createAssemblySimulation } from '../src/assemblyPhysics.js';
import { readProject, writeProject } from '../src/projectStudio.js';
import { strFromU8 } from 'fflate';

const parts = [
  { id: 'motor', source: 'preview', ref: 'Motor', position: [0, 100, 0], anchored: true },
  { id: 'input', source: 'mechanical', ref: 'input', position: [0, 100, 0], collider: 'cylinder' },
  { id: 'output', source: 'mechanical', ref: 'output', position: [44, 100, 0], collider: 'cylinder' },
  { id: 'loose', source: 'engineering', ref: 'loose', position: [140, 50, 0], mass: .25 },
];
let model = normalizeAssembly({ sources: ['preview', 'mechanical', 'ide', 'engineering'], parts });
model = addAssemblyJoint(model, { id: 'j1', kind: 'shaft', a: 'motor', b: 'input', axis: 'Y' });
assert.throws(() => addAssemblyJoint(model, { id: 'j2', kind: 'glue', a: 'input', b: 'motor' }), /already have a joint/);
const exported = readProject(writeProject('Motor assembly', { [assemblyFile]: JSON.stringify(model) }));
assert.deepEqual(normalizeAssembly(JSON.parse(strFromU8(exported.files[assemblyFile]))), model);

const assets = new Map([
  ['motor', { circuitId: 'Motor', actuator: { type: 'motor', axis: [0, 1, 0] } }],
  ['input', { gear: assemblyDemoGears.gears[0], rotation: [0, 0, 0] }],
  ['output', { gear: assemblyDemoGears.gears[1], rotation: [0, 0, 0] }],
  ['loose', {}],
].map(([id, asset]) => [id, { asset, bounds: { center: [0, 0, 0], size: [10, 10, 10] } }]));
const circuit = assemblyDemoCircuit();
// ATmega328P instructions set the D9 port to output-high, then loop.
const bytes = [0x02, 0xe0, 0x04, 0xb9, 0x05, 0xb9, 0xff, 0xcf];
const checksum = (256 - (bytes.reduce((a, b) => a + b, bytes.length) % 256)) % 256;
circuit.components.find(({ id }) => id === 'Uno').firmware = {
  hex: ':08000000' + [...bytes, checksum].map((byte) => byte.toString(16).padStart(2, '0')).join('') + '\n:00000001FF',
};
const physics = createAssemblySimulation(model, assets, circuit, new Map([['mechanical', assemblyDemoGears]]));
for (let index = 0; index < 140; index++) physics.step();
assert.ok(physics.readout('Uno').d9High);
assert.ok(physics.rpm('input') > 50, 'Motor circuit drives the input gear.');
assert.ok(Math.abs(physics.rpm('output') / physics.rpm('input') + 16 / 28) < 1e-8, 'The gears use the Mechanical ratio.');
assert.ok(physics.pose('loose').position.y > 0 && physics.pose('loose').position.y < 8, 'A free solid settles on the work surface.');
physics.brake('output', 1);
for (let index = 0; index < 80; index++) physics.step();
assert.ok(Math.abs(physics.rpm('input')) < 5, 'The output brake reflects load back to the motor.');
assert.equal(physics.pose('motor').position.y, 100, 'The anchor keeps the motor housing fixed.');
const anchoredFrame = normalizeAssembly({ parts: [
  { id: 'frame', source: 'engineering', ref: 'frame', position: [0, 100, 0], anchored: true },
  { id: 'arm', source: 'model', ref: 'arm', position: [24, 100, 0], mass: .2 },
] });
const fixture = new Map(anchoredFrame.parts.map(({ id }) =>
  [id, { asset: {}, bounds: { center: [0, 0, 0], size: [10, 10, 10] } }]));
for (const kind of ['glue', 'weld', 'hinge']) {
  const joined = addAssemblyJoint(anchoredFrame, { id: kind, kind, a: 'frame', b: 'arm', axis: 'Z' });
  const sim = createAssemblySimulation(joined, fixture);
  for (let index = 0; index < 70; index++) sim.step();
  assert.ok(sim.pose('arm').position.y > 97, kind + ' supports the attached body above the ground');
}
console.log('CI2E assembly round-trip, live AVR output, motor, gear ratio, brake, gravity and collision passed.');
