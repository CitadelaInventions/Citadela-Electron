import assert from 'node:assert/strict';
import { assemblyDemoCircuit, assemblyDemoGears } from '../src/assemblyDemo.js';
import { addAssemblyJoint, assemblyFile, normalizeAssembly } from '../src/assemblyModel.js';
import { createAssemblySimulation, initializeAssemblyPhysics } from '../src/assemblyPhysics.js';
import { readProject, writeProject } from '../src/projectStudio.js';
import { strFromU8 } from 'fflate';
import { BoxGeometry, CylinderGeometry, ExtrudeGeometry, Matrix4, Mesh, Path, Quaternion, Shape, Vector3 } from 'three';
import { collisionMesh, meshesInterfere } from '../src/assemblyCollision.js';
import { detectAssemblyBores } from '../src/assemblyBores.js';

const parts = [
  { id: 'motor', source: 'preview', ref: 'Motor', position: [0, 100, 0], anchored: true },
  { id: 'input', source: 'mechanical', ref: 'input', position: [0, 100, 0], collider: 'cylinder' },
  { id: 'output', source: 'mechanical', ref: 'output', position: [44, 100, 0], collider: 'cylinder' },
  { id: 'loose', source: 'engineering', ref: 'loose', position: [140, 50, 0], mass: .25 },
];
await initializeAssemblyPhysics();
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
assert.ok(Math.abs(physics.pose('motor').position.y - 100) < .001, 'The anchor keeps the motor housing fixed.');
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
  sim.destroy();
}
const ring = new Shape(), hole = new Path();
ring.absarc(0, 0, 12, 0, Math.PI * 2, false);
hole.absarc(0, 0, 4.5, 0, Math.PI * 2, true);
ring.holes.push(hole);
const sleeve = { object: new Mesh(new ExtrudeGeometry(ring, { depth: 4, bevelEnabled: false, curveSegments: 24 }).rotateX(-Math.PI / 2)) };
const pin = { object: new Mesh(new CylinderGeometry(1.7, 1.7, 8, 24)) };
const sleeveMesh = collisionMesh(sleeve), pinMesh = collisionMesh(pin);
assert.ok(!meshesInterfere(sleeveMesh, new Matrix4(), pinMesh, new Matrix4()), 'Open bore stays empty.');
assert.ok(meshesInterfere(sleeveMesh, new Matrix4(), pinMesh, new Matrix4().makeTranslation(4.5, 0, 0)), 'Bore wall triangles collide.');
assert.ok(detectAssemblyBores(sleeve).some(({ radius }) => Math.abs(radius - 4.5) < .02), 'Bore is detected from the CAD triangles.');
const shapes = normalizeAssembly({ parts: [
  { id: 'sleeve', source: 'engineering', ref: 'Sleeve', anchored: true, position: [0, 60, 0] },
  { id: 'pin', source: 'model', ref: 'Pin', position: [0, 90, 0] },
  { id: 'second', source: 'model', ref: 'Second pin', position: [8, 71, 0] },
] });
const boundsFor = (asset) => {
  const bounds = collisionMesh(asset).bounds;
  return { asset, bounds: { center: bounds.getCenter(new Vector3()).toArray(), size: bounds.getSize(new Vector3()).toArray() } };
};
const shapedPhysics = createAssemblySimulation(shapes, new Map([
  ['sleeve', boundsFor(sleeve)], ['pin', boundsFor(pin)], ['second', boundsFor(pin)],
]));
for (let index = 0; index < 28; index++) shapedPhysics.step();
assert.ok(shapedPhysics.pose('pin').position.y < 8, 'An exact-shaped pin drops through the bore.');
assert.ok(shapedPhysics.pose('second').position.y > 60, 'An off-centre pin lands on the actual ring surface.');
shapedPhysics.destroy();

const movingModel = addAssemblyJoint(normalizeAssembly({ parts: [...model.parts.slice(0, 3),
  { id: 'blade', source: 'model', ref: 'Blade', position: [44, 100, 0] },
  { id: 'stop', name: 'Fixed stop', source: 'engineering', ref: 'Stop', anchored: true, position: [53, 100, 9] },
], joints: model.joints }), { id: 'out', kind: 'shaft', a: 'output', b: 'blade' });
const movingAssets = new Map([...assets, ['blade', boundsFor({ object: new Mesh(new BoxGeometry(30, 2, 1)) })],
  ['stop', boundsFor({ object: new Mesh(new BoxGeometry(2, 8, 2)) })]]);
const jammed = createAssemblySimulation(movingModel, movingAssets, circuit, new Map([['mechanical', assemblyDemoGears]]));
let sawRotation = false;
for (let index = 0; index < 250; index++) { jammed.step(); sawRotation ||= Math.abs(jammed.rpm('output')) > 5; }
assert.ok(sawRotation, 'The gears move until the driven blade reaches the stop.');
assert.equal(jammed.obstruction?.obstacle, 'stop');
assert.equal(jammed.rpm('input'), 0);
assert.ok(jammed.readout('Motor').current > .95 && jammed.readout('Motor').backEmf < .01, 'The obstructed motor draws stall current.');
const contact = jammed.contactDetails.find(({ obstacle, estimated }) => obstacle === 'stop' && estimated);
assert.ok(contact?.point.every(Number.isFinite) && contact.force > 0, 'A stalled contact supplies a location and estimated force.');
const elapsed = jammed.time;
jammed.beginMove(['stop']);
jammed.move('stop', new Vector3(53, 140, 9), new Quaternion());
jammed.endMove();
for (let index = 0; index < 70; index++) jammed.step();
assert.ok(jammed.time > elapsed && !jammed.obstruction && jammed.rpm('input') > 40, 'Moving a stop clears a stall without restarting the solver.');
jammed.destroy(); physics.destroy();
console.log('Assembly archive, AVR drive, physical joints, exact bore fit, mesh contacts and motor stall passed.');
