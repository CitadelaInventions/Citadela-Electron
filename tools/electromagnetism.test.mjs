import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createComponent } from '../src/componentCatalog.js';
import { getPinWorldPosition, getWireWorldPolyline } from '../src/editorScene.js';
import {
  buildMagneticSources, createMagneticFieldOverlay, magneticFieldAt,
  MU0, SCENE_METERS_PER_UNIT,
} from '../src/electromagnetism.js';

const wire = { a: { x: -500, y: 0, z: 0 }, b: { x: 500, y: 0, z: 0 },
  current: 1 };
const above = { x: 0, y: 1, z: 0 };
const field = magneticFieldAt(above, [wire]);
const infiniteWireApproximation = MU0 / (2 * Math.PI * SCENE_METERS_PER_UNIT);
assert.ok(field.z > 0, 'right-hand rule for +x current and +y observation');
assert.ok(Math.abs(field.z / infiniteWireApproximation - 1) < 1e-4,
  'long finite wire approaches the infinite-wire field');
const reversed = magneticFieldAt(above, [{ ...wire, current: -1 }]);
assert.ok(Math.abs(field.z + reversed.z) < 1e-12, 'reversing current reverses B');
assert.ok(Math.abs(magneticFieldAt(above, [{ ...wire, current: 2 }]).z - 2 * field.z)
  < 1e-12, 'B scales linearly with current');
assert.deepEqual(magneticFieldAt(above, [{ ...wire, current: 0 }]),
  { x: 0, y: 0, z: 0 }, 'unpowered conductor has no modeled field');
assert.ok(Math.abs(magneticFieldAt(above,
  [wire, { ...wire, current: -1 }]).z) < 1e-12,
  'opposite currents cancel by superposition');
assert.ok(Math.hypot(...Object.values(magneticFieldAt({ x: 0, y: 10, z: 0 }, [wire])))
  < Math.abs(field.z), 'field weakens away from a conductor');

const loop = [];
for (let index = 0; index < 128; index += 1) {
  const first = index * 2 * Math.PI / 128;
  const second = (index + 1) * 2 * Math.PI / 128;
  loop.push({ a: { x: Math.cos(first), y: Math.sin(first), z: 0 },
    b: { x: Math.cos(second), y: Math.sin(second), z: 0 }, current: 1 });
}
const loopField = magneticFieldAt({ x: 0, y: 0, z: 0 }, loop);
const expectedLoop = MU0 / (2 * SCENE_METERS_PER_UNIT);
assert.ok(Math.abs(loopField.z / expectedLoop - 1) < 0.001,
  'polygonal loop approaches the circular-loop center field');

const options = { routeWire: getWireWorldPolyline, getPinPosition: getPinWorldPosition };
const capacitor = createComponent('capacitor', 0, 0, 'C1');
const displacement = buildMagneticSources({ components: [capacitor], wires: [] },
  { componentReadouts: { C1: { current: 1 } } }, options);
assert.equal(displacement.length, 1);
assert.equal(displacement[0].kind, 'displacement',
  'charging capacitor contributes an equivalent displacement-current field');

const inductor = createComponent('inductor', 0, 0, 'L1');
const coilSources = buildMagneticSources({ components: [inductor], wires: [] },
  { componentReadouts: { L1: { current: 1 } } }, options);
assert.equal(coilSources.length, 64, 'inductor uses the visible four-turn helix');
assert.ok(magneticFieldAt({ x: 0, y: 0, z: 0.51 }, coilSources).x > 0,
  'energized inductor has an axial field');
const limited = buildMagneticSources({ components: [inductor], wires: [] },
  { componentReadouts: { L1: { current: 1 } } }, { ...options, maxSources: 10 });
assert.equal(limited.length, 10, 'field work has a bounded conductor count');
assert.equal(limited.truncatedSources, 54);

const overlay = createMagneticFieldOverlay(new THREE.Scene(), {
  ...options, camera: new THREE.PerspectiveCamera(), target: new THREE.Vector3(),
});
overlay.setDocument({ components: [capacitor, inductor], wires: [] });
overlay.setAnalysis({ componentReadouts: { C1: { current: 0.5 },
  L1: { current: 1 } } });
assert.deepEqual(overlay.summary().activeComponentIds, ['C1', 'L1'],
  'magnetic response IDs update even when the visual layer is off');
assert.deepEqual(overlay.summary().coilComponentIds, ['L1']);
overlay.dispose();

console.log('Electromagnetic field checks passed: dimensional strength, direction, current scaling, decay, loop, coil, dielectric, source bound.');
