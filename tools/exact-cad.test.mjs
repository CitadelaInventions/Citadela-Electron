import assert from 'node:assert/strict';
import { Worker } from 'node:worker_threads';
import { engineeringExample, featureDefaults } from '../src/engineeringModel.js';
import { snapSketch, solveSketchPath } from '../src/sketchConstraints.js';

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
