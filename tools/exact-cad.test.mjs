import assert from 'node:assert/strict';
import { Worker } from 'node:worker_threads';
import { engineeringExample, featureDefaults } from '../src/engineeringModel.js';
import { snapSketch, solveSketchPath } from '../src/sketchConstraints.js';
import { BoxGeometry, Vector3 } from 'three';
import { createEngineeringPhysics } from '../src/engineeringPhysics.js';

const sketch = [[0, 0], [9, 1], [10, 10], [0, 10]];
const constrained = solveSketchPath(sketch, [{ type: 'horizontal', a: 0 }, { type: 'length', a: 0, value: '12' }], Number);
assert.ok(Math.abs(constrained[1][0] - 12) < .02 && Math.abs(constrained[1][1]) < .02);
assert.deepEqual(snapSketch([.1, .2], [[0, 0]], .4), { point: [0, 0], snapped: 'Endpoint' });
assert.throws(() => solveSketchPath([[0, 0], [10, 10], [0, 10], [10, 0]], [], Number), /cannot cross/);

const worker = new Worker(new URL('../electron/cadWorker.cjs', import.meta.url));
let id = 0;
const run = (model, action = 'build') => new Promise((resolve, reject) => {
  worker.once('error', reject);
  worker.once('message', ({ error, result }) => {
    worker.off('error', reject);
    if (error) reject(new Error(error));
    else resolve(result);
  });
  worker.postMessage({ id: ++id, model, action });
});

const base = engineeringExample();
base.features.length = 2;
const withOperation = (kind, input) => ({
  ...base, features: [...base.features, { id: 'op', kind, name: kind, input: { ...featureDefaults[kind], ...input } }],
});
try {
  const box = (await run(base)).parts[0];
  const face = box.faces.find(({ pick }) => pick?.normal[2] > .99).pick;
  const reflected = await run(withOperation('mirror', { target: 'body', axis: 'X', offset: '32' }));
  assert.deepEqual(reflected.errors, {});
  assert.ok(Math.abs(reflected.parts[1].center[0] + box.center[0] - 64) < .001);
  assert.ok(Math.abs(reflected.parts[1].volume - box.volume) < .01);
  const wall = { ...base, features: [...base.features,
    { id: 'wall-outline', kind: 'sketch', name: 'Wall', input: { ...featureDefaults.sketch, width: '12', height: '10', offset: '7' } },
    { id: 'wall', kind: 'extrude', name: 'Wall', input: { ...featureDefaults.extrude, sketch: 'wall-outline', depth: '5' } },
    { id: 'retreat', kind: 'forceback', name: 'Forceback Colission', input: { ...featureDefaults.forceback, target: 'body', selector: JSON.stringify(face) } },
  ] };
  const cleared = await run(wall);
  assert.deepEqual(cleared.errors, {});
  assert.ok(Math.abs(cleared.edits.retreat.distance - 1.1) < .005);
  assert.deepEqual((await run(wall, 'interference')).collisions, []);
  const track = [
    { id: 'slider', name: 'Slider', geometry: new BoxGeometry(12, 9.8, 5).translate(-12, 0, 5) },
    { id: 'left', name: 'Left guide', geometry: new BoxGeometry(62, 3, 10).translate(0, -6.5, 5) },
    { id: 'right', name: 'Right guide', geometry: new BoxGeometry(62, 3, 10).translate(0, 6.5, 5) },
    { id: 'stop', name: 'End stop', geometry: new BoxGeometry(4, 10, 10).translate(25, 0, 5) },
  ];
  const motion = await createEngineeringPhysics(track, 'slider', { axis: 'X', gravity: true });
  motion.begin(); motion.move(new Vector3(80, 5, 10)); motion.end();
  const slide = motion.current().displacement;
  assert.equal(motion.stoppedBy, 'End stop');
  assert.ok(slide.x >= 28 && slide.x <= 29.1 && Math.abs(slide.y) + Math.abs(slide.z) < .001);
  motion.destroy();
  const angle = Math.PI / 5;
  const axis = new Vector3(Math.cos(angle), Math.sin(angle), 0);
  const angledTrack = [
    { id: 'slider', name: 'Slider', geometry: new BoxGeometry(12, 9.8, 5).rotateZ(angle).translate(0, 0, 5) },
    ...track.slice(1, 3).map((part) => ({ ...part, geometry: part.geometry.clone().rotateZ(angle) })),
  ];
  const angled = await createEngineeringPhysics(angledTrack, 'slider', { gravity: false,
    rail: { start: axis.clone().multiplyScalar(-31).toArray(), end: axis.clone().multiplyScalar(31).toArray() } });
  angled.begin();
  for (const direction of [1, -1]) {
    angled.move(axis.clone().multiplyScalar(direction * 200).add(new Vector3(0, 0, 24)));
    assert.equal(angled.stoppedBy, 'rail end');
    assert.ok(angled.current().displacement.distanceTo(axis.clone().multiplyScalar(direction * 25)) < .03);
  }
  angled.end(); angled.destroy();
  for (const { geometry } of angledTrack) geometry.dispose();
  const fallingBox = new BoxGeometry(6, 6, 6).translate(0, 0, 33);
  const fall = await createEngineeringPhysics([{ id: 'free', name: 'Block', geometry: fallingBox }], 'free', { axis: 'free', gravity: true });
  for (let i = 0; i < 80; i++) fall.step(1 / 120);
  assert.ok(fall.current().displacement.z < -27 && fall.current().displacement.z > -33);
  fall.destroy();
  for (const { geometry } of track) geometry.dispose();
  fallingBox.dispose();
  for (const [amount, multiplier] of [['2', 1.25], ['-2', .75]]) {
    const changed = await run(withOperation('face', { target: 'body', amount, selector: JSON.stringify(face) }));
    assert.deepEqual(changed.errors, {});
    assert.ok(Math.abs(changed.parts[0].volume - box.volume * multiplier) < .02);
  }
  for (const kind of ['fillet', 'chamfer']) {
    const changed = await run(withOperation(kind, { target: 'body', amount: '1', selector: JSON.stringify(box.edges[0].pick) }));
    assert.deepEqual(changed.errors, {});
    assert.ok(changed.parts[0].volume < box.volume);
  }
  for (const [shape, operation, delta] of [['rectangle', 'join', 6 * 4 * 3], ['circle', 'cut', -Math.PI * 3 ** 2 * 3]]) {
    const changed = await run(withOperation('surface', { target: 'body', selector: JSON.stringify(face),
      shape, width: '6', height: '4', depth: '3', operation }));
    assert.deepEqual(changed.errors, {});
    assert.ok(Math.abs(changed.parts[0].volume - box.volume - delta) < .02);
  }
  const side = box.faces.find(({ pick }) => pick?.normal[0] > .99).pick;
  const sidePad = await run(withOperation('surface', { target: 'body', selector: JSON.stringify(side),
    shape: 'circle', width: '4', height: '4', depth: '2', operation: 'join' }));
  assert.deepEqual(sidePad.errors, {});
  assert.ok(Math.abs(sidePad.parts[0].volume - box.volume - Math.PI * 8) < .02);
  const detached = await run(withOperation('surface', { target: 'body', selector: JSON.stringify(face), u: '120' }));
  assert.match(detached.errors.op, /chosen face/);
  assert.equal(detached.parts[0].volume, box.volume);
  const translated = await run(withOperation('pose', { target: 'body', x: '10', y: '-3', z: '1', angle: '90' }));
  assert.deepEqual(translated.errors, {});
  assert.ok(Math.abs(translated.parts[0].volume - box.volume) < .02);
  assert.deepEqual(translated.parts[0].center.map(Math.round), box.center.map((point, axis) => Math.round(point + [10, -3, 1][axis])));
  const span = (part, axis) => {
    const values = part.vertices.filter((_, index) => index % 3 === axis);
    return Math.max(...values) - Math.min(...values);
  };
  assert.ok(Math.abs(span(translated.parts[0], 0) - span(box, 1)) < .02);
  const sample = engineeringExample();
  const exact = await run(sample, 'build');
  const exported = await run(sample, 'export');
  assert.match(exported.file, /ISO-10303-21/);
  const roundTrip = await run({ ...base, features: [{ id: 'step', kind: 'step', input: {}, name: 'STEP test' }], stepFiles: { step: exported.file } });
  assert.deepEqual(roundTrip.errors, {});
  assert.equal(roundTrip.parts.length, exact.parts.length);
  assert.ok(Math.abs(roundTrip.parts[0].volume - exact.parts[0].volume) < .02);
  console.log('Sketch constraints, face offsets, pads, pockets, body transforms, edge treatments and STEP round-trip passed.');
} finally {
  await worker.terminate();
}
