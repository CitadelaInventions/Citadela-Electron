import assert from 'node:assert/strict';
import { archiveMesh, restoreMesh, MAX_MESH_TRIANGLES } from '../src/solidArchive.js';
import { readSolidMesh, meshGeometry } from '../src/solidImport.js';
import { sculptMesh, sculptPositions } from '../src/solidSculpt.js';

function stl(triangles) {
  const buffer = new ArrayBuffer(84 + triangles * 50), view = new DataView(buffer);
  view.setUint32(80, triangles, true);
  for (let i = 0; i < triangles; i++) {
    const x = i % 600 * .24, y = Math.floor(i / 600) * .24, z = (i % 7) * .15;
    for (const [j, value] of [x, y, z, x + .24, y, z, x, y + .24, z].entries()) {
      view.setFloat32(84 + i * 50 + 12 + j * 4, value, true);
    }
  }
  return buffer;
}
const asset = readSolidMesh('dense.stl', stl(MAX_MESH_TRIANGLES));
assert.equal(asset.mesh.length / 9, 400000);
assert.throws(() => readSolidMesh('over-budget.stl', stl(MAX_MESH_TRIANGLES + 1)), /400,000 triangles/);
const stored = archiveMesh(asset.mesh), reloaded = restoreMesh(JSON.parse(JSON.stringify(stored)));
assert.equal(reloaded.length, asset.mesh.length);
for (const index of [0, 463, 43859, reloaded.length - 1]) assert.equal(reloaded[index], asset.mesh[index]);
assert.equal(restoreMesh({ ...stored, count: stored.count + 9 }), null);
const geometry = meshGeometry(new Float32Array([0, 0, 0, .4, .4, 0, 0, .4, .3]));
const surface = sculptMesh(geometry, 'dent');
const changed = sculptPositions(surface, 'dent', { center: [0, 0, 0], normal: [0, 1, 0], radius: .4, strength: .8 });
assert.ok(surface.length > 9);
assert.equal(surface[1], 0);
assert.ok(changed[1] < -.1);
assert.ok(sculptPositions(surface, 'twist')[surface.length - 1] !== surface[surface.length - 1]);
geometry.dispose();
console.log('400,000 triangles, archived mesh round-trip, and non-destructive sculpting passed.');
