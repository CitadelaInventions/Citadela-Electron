import assert from 'node:assert/strict';
import { strFromU8, zipSync, strToU8 } from 'fflate';
import { readProject, writeProject } from '../src/projectStudio.js';
import { newPlanningBlock, normalizePlanning, planningExample, planningLinkError, planningSequence } from '../src/planningModel.js';
import { compileShapeProgram, forkProgram } from '../src/shapeProgram.js';
import shapeStreaming from '../electron/shapeStreaming.cjs';
import { gearContactOutlines, gearContacts, gearManufacturingProfiles, gearOutline } from '../src/mechanicalStudio.js';
import { driveRatios, gearConnections, gearTypes, stagesOf, turnDrive } from '../src/gearTrain.js';
import { floorHeight, restoreFloorHeights, setFloorHeight } from '../src/gearFloors.js';
import { assignPlanetaryRole, buildGearDrive, findLegacyPlanetarySets, planetaryMembers, planetaryRatios } from '../src/planetaryDrive.js';
import { gearGeometry } from '../src/gearScene.js';
import { DEFAULT_STOCK, planCncDesign } from '../src/cncDesignModel.js';
import { moistAir, resizePosition } from '../src/modelStudio.js';
import { faceResize } from '../src/solidFaceResize.js';
import { surfaceCatalog } from '../src/surfaceMaterials.js';
import { solidCatalog, solidGeometry } from '../src/solidCatalog.js';
import { applyVertexEdits } from '../src/solidVertices.js';
import { readSolidFiles, readSolidMesh } from '../src/solidImport.js';
import { turnAlongSurface } from '../src/windTracers.js';
import { readContraInvite } from '../src/accountsStudio.js';
import { Box3, Quaternion, Raycaster, Vector3 } from 'three';
import python from '../electron/microPython.cjs';

import { cncYPresentation, createCnc3018 } from '../src/cnc3018.js';
import { buildEngineering, engineeringExample, engineeringInterferences, evaluateDimension, normalizeEngineering, sketchDxf } from '../src/engineeringModel.js';

assert.deepEqual(cncYPresentation(155, 10, true), { frame: 33, stock: 0 });
assert.deepEqual(cncYPresentation(155, 10, false), { frame: 0, stock: -33 });
globalThis.document = { createElement: () => ({ getContext: () => ({
  createImageData: (width, height) => ({ data: new Uint8ClampedArray(width * height * 4) }),
  putImageData() {},
}) }) };
const machine = createCnc3018();
delete globalThis.document;
const bed = machine.root.getObjectByName('Four-slot aluminum worktable');
machine.root.updateMatrixWorld(true);
const worktableDepths = [10, 22.5, 50, 67.5, 90, 112.5, 130, 157.5, 170].map((y) => {
  const ray = new Raycaster(new Vector3(150, y, 10), new Vector3(0, 0, -1));
  return Number(ray.intersectObject(bed)[0].point.z.toFixed(2));
});
assert.deepEqual(worktableDepths, [-.95, -7.5, -.95, -7.5, -.95, -7.5, -.95, -7.5, -.95]);
assert.ok(machine.root.getObjectByName('Y stepper motor').position.y > 248);
const cutter = machine.root.getObjectByName('Cutter tip');
machine.place({ x: { min: -135 }, y: { min: -45 } }, null, 2);
for (const anchored of [false, true]) {
  for (const point of [{ x: -135, y: -45, z: 1.8 }, { x: 15, y: 45, z: 8 }, { x: 165, y: 135, z: 47 }]) {
    const stockY = machine.setTip(point, anchored);
    const tip = cutter.getWorldPosition(new Vector3());
    assert.ok(tip.distanceTo(new Vector3(point.x, point.y + stockY, point.z)) < 1e-8, 'The spindle follows the same work offset as the path');
    assert.equal(machine.root.getObjectByName('Y worktable').position.y, stockY);
    assert.equal(anchored ? stockY : machine.frame.position.y, 0);
  }
}
machine.dispose();
assert.equal(evaluateDimension('plate / 2 + 2^3', (name) => ({ plate: 76 })[name]), 46);
assert.throws(() => evaluateDimension('1/0', () => 0), /finite/);
const engineering = normalizeEngineering(engineeringExample());
const mountingPlate = buildEngineering(engineering);
assert.deepEqual([...mountingPlate.errors], []);
assert.equal(mountingPlate.parts.length, 1);
const calculated = 76 * 46 * 8 - Math.PI * 3.25 ** 2 * 8 * 4;
assert.ok(Math.abs(mountingPlate.parts[0].volume - calculated) < 3, mountingPlate.parts[0].volume);
assert.match(sketchDxf(mountingPlate.sketches.get('plate')), /LWPOLYLINE/);
assert.deepEqual(engineeringInterferences(mountingPlate.parts), []);
engineering.active = 'Wide';
const wide = buildEngineering(engineering);
assert.ok(wide.parts[0].volume > mountingPlate.parts[0].volume);
assert.deepEqual([...wide.errors], []);
mountingPlate.dispose(); wide.dispose();
engineering.variables.recursive = 'recursive+1';
const invalid = buildEngineering(engineering);
assert.match(invalid.variableErrors.get('recursive'), /Circular/);
invalid.dispose();

const source = { 'circuits/schematic.json': '{"components":[]}', 'ide/main.py': 'print("hello")',
  'pcb/source/copper.gbr': Uint8Array.of(10, 20, 255), 'cnc/program.nc': 'G21\nG1 X1' };
const plan = planningExample();
assert.match(planningLinkError(plan, 'verification', 'hardware', 'sequence'), /circular sequence/);
assert.equal(planningLinkError(plan, 'verification', 'hardware', 'reference'), '');
assert.match(planningLinkError(plan, 'design-phase', 'hardware', 'reference'), /different blocks/);
const sequence = planningSequence(plan, ['board', 'verification', 'control', 'hardware']);
assert.deepEqual(sequence.map(({ block }) => block.id), plan.order);
assert.deepEqual(sequence[1].blockedBy.map(({ id }) => id), ['hardware']);
plan.blocks.find(({ id }) => id === 'hardware').status = 'done';
assert.equal(planningSequence(plan)[1].blockedBy.length, 0);
const image = newPlanningBlock('image', 'image', 0, 0, { image: 'data:image/png;base64,abcd' });
plan.blocks.push(image, newPlanningBlock('bad-image', 'image', 0, 0, { image: 'data:image/svg+xml;base64,abcd' }));
plan.arrows.push({ id: 'loop', from: 'verification', to: 'hardware', kind: 'sequence', notes: 'Feedback' });
const normalizedPlan = normalizePlanning(plan);
assert.equal(normalizedPlan.arrows.at(-1).kind, 'reference');
assert.equal(normalizedPlan.blocks.find(({ id }) => id === 'image').image, image.image);
assert.equal(normalizedPlan.blocks.find(({ id }) => id === 'bad-image').image, '');
source['planning/board.json'] = JSON.stringify(normalizedPlan);
const packed = readProject(writeProject('Multidisciplinary test', source));
assert.deepEqual(Object.keys(packed.files), Object.keys(source));
assert.deepEqual(packed.files['pcb/source/copper.gbr'], source['pcb/source/copper.gbr']);
assert.equal(strFromU8(packed.files['ide/main.py']), source['ide/main.py']);
assert.deepEqual(normalizePlanning(JSON.parse(strFromU8(packed.files['planning/board.json']))), normalizedPlan);
const fork = compileShapeProgram(forkProgram('A dining fork, 190 mm long, with four tines.'))[0];
assert.equal(fork.name, 'Dining fork');
assert.equal(fork.size[2], 190);
assert.ok(fork.mesh.length > 200 && fork.mesh.every(Number.isFinite));
assert.equal(forkProgram('The front fork for a bicycle'), null);
assert.deepEqual(shapeStreaming.completedExpressions('{"solids":[{"op":"primitive","shape":"Box"},{"op":"loft","sections":['),
  [{ op: 'primitive', shape: 'Box' }]);
assert.throws(() => writeProject('Unsafe', { '../outside': 'bad' }), /invalid/i);
assert.throws(() => readProject(zipSync({ '../outside': strToU8('bad') })), /invalid/i);
const a = { teeth: 24, module: 2, width: 10, x: 0, y: 0, material: 'Steel' };
const b = { ...a, teeth: 16, x: 40 };
const [mesh] = gearContacts([a, b], 2, 300, .08);
assert.ok(mesh.contact > mesh.bending && mesh.heat > 0);
assert.equal(gearContacts([a, { ...b, x: 45 }], 2, 300, .08).length, 0);
const gears = gearManufacturingProfiles([{ ...a, bore: 6, angle: 0 }, { ...b, bore: 4, angle: .5 }], DEFAULT_STOCK);
assert.equal(gears.items[0].width, 52);
assert.equal(gears.items[0].art.layers[0].paths.length, 2);
assert.match(planCncDesign({ ...DEFAULT_STOCK, width: gears.width, height: gears.height }, gears.items).text, /Gear 1 - 24 teeth/);
assert.throws(() => planCncDesign({ ...DEFAULT_STOCK, width: gears.width, height: gears.height, diameter: 7 }, gears.items), /bore/);
const wheel = (id, x, teeth, kind = 'spur', extra = {}) => ({ ...a, id, x, teeth, kind, angle: 0, bore: 3, ...extra });
const chain = Array.from({ length: 72 }, (_, i) => wheel('gear-' + i, i * 40, 20, i % 2 ? 'idler' : 'spur'));
const chainLinks = gearConnections(chain), chainMotion = driveRatios(chainLinks, chain[0].id);
assert.equal(chainLinks.length, 71);
assert.equal(chainMotion.speeds.size, 72);
turnDrive(chain, chainMotion, .6);
assert.equal(chain.at(-1).angle, -.6);
const assembly = [wheel('compound', 0, 30, 'compound', { secondary: 12 }),
  wheel('motor', -54, 24), wheel('output', 32, 20, 'spur', { floor: 1 })];
const compound = driveRatios(gearConnections(assembly), 'motor');
assert.equal(compound.speeds.get('output'), .48);
const customHeights = setFloorHeight(new Map(), [0, 1, 2], 1, 43.8);
assert.equal(floorHeight(customHeights, 0), 0);
assert.equal(floorHeight(customHeights, 1), 44);
assert.equal(floorHeight(customHeights, 2), 56);
assert.deepEqual(restoreFloorHeights(Object.fromEntries(customHeights)), customHeights);
assert.equal(floorHeight(setFloorHeight(customHeights, [0, 1, 2], 1, 90), 1), 54);
assert.equal(stagesOf(assembly[0], customHeights)[1].elevation, 44);
assert.equal(driveRatios(gearConnections(assembly, [], customHeights), 'motor').speeds.get('output'), .48);
const verticalPair = [wheel('miterY', 0, 24, 'miter'), wheel('miterX', -24, 24, 'miter', { axis: 'X', elevation: 24 })];
const bevelFixture = [{ a: 'miterY', b: 'miterX', stageA: 0, stageB: 0 }];
assert.equal(gearConnections(verticalPair, bevelFixture)[0].mode, 'bevel');
assert.equal(driveRatios(gearConnections(verticalPair, bevelFixture, customHeights), 'miterY').speeds.get('miterX'), -1);
assert.equal(gearConnections([verticalPair[0], { ...verticalPair[1], axis: 'Z' }], bevelFixture).length, 0);
const ring = [wheel('ring', 0, 60, 'internal'), wheel('pinion', 40, 20)];
assert.equal(driveRatios(gearConnections(ring), 'ring').speeds.get('pinion'), 3);
const worm = [wheel('worm', 0, 20, 'worm', { starts: 2, axis: 'X' }), wheel('wheel', 44.6, 40, 'worm-wheel')];
assert.equal(driveRatios(gearConnections(worm, [{ a: 'worm', b: 'wheel', stageA: 0, stageB: 0 }]), 'worm').speeds.get('wheel'), -.05);
const rack = [wheel('pinion', 0, 20), wheel('rack', 0, 14, 'rack', { y: 20, travel: 0 })];
turnDrive(rack, driveRatios(gearConnections(rack), 'pinion'), .5);
assert.equal(rack[1].travel, -10);
for (const fixed of planetaryMembers) for (const input of planetaryMembers.filter((name) => name !== fixed)) {
  const rates = planetaryRatios(24, 60, 18, fixed, input);
  assert.equal(rates[fixed], 0);
  assert.equal(rates[input], 1);
  assert.ok(Math.abs((rates.sun - rates.carrier) * 24 + (rates.ring - rates.carrier) * 60) < 1e-10);
  assert.ok(Math.abs((rates.planet - rates.carrier) * 18 + (rates.sun - rates.carrier) * 24) < 1e-10);
}
const planetSet = { sun: 'sun', ring: 'ring', carrier: 'carrier', planets: ['p0', 'p1', 'p2'],
  fixed: 'ring', input: 'sun', output: 'carrier' };
const satellites = planetSet.planets.map((id, i) => {
  const phase = i * Math.PI * 2 / 3;
  return wheel(id, 42 * Math.cos(phase), 18, 'idler', { y: 42 * Math.sin(phase) });
});
const legacy = [wheel('sun', 0, 24), wheel('ring', 0, 60, 'internal'), ...satellites];
assert.equal(findLegacyPlanetarySets(legacy).length, 1);
const parts = [...legacy, wheel('carrier', 0, 24, 'carrier', { orbitRadius: 42, pinHeight: 12 }), wheel('shaftOutput', 0, 24, 'spur', { floor: 1 })];
const shafts = [{ a: 'carrier', b: 'shaftOutput', kind: 'shaft' }];
const planetaryPlan = buildGearDrive(parts, shafts, [planetSet], 'sun');
assert.equal(planetaryPlan.locked, false);
assert.ok(Math.abs(planetaryPlan.speeds.get('shaftOutput') - 2 / 7) < 1e-10);
assert.ok(Math.abs(buildGearDrive(parts, shafts, [planetSet], 'sun', customHeights).speeds.get('shaftOutput') - 2 / 7) < 1e-10);
turnDrive(parts, planetaryPlan, Math.PI / 2);
assert.ok(Math.abs(satellites[0].x - 42 * Math.cos(Math.PI / 7)) < 1e-9);
assert.ok(Math.abs(satellites[0].y - 42 * Math.sin(Math.PI / 7)) < 1e-9);
assert.equal(legacy[1].angle, 0, 'The ring stays fixed');
assignPlanetaryRole(planetSet, 'fixed', 'carrier');
assert.equal(planetSet.output, 'ring');
const where = [satellites[0].x, satellites[0].y, satellites[0].angle];
turnDrive(parts, buildGearDrive(parts, [], [planetSet], 'sun'), .4);
assert.deepEqual([satellites[0].x, satellites[0].y], where.slice(0, 2));
assert.notEqual(satellites[0].angle, where[2]);
assert.equal(gearConnections([wheel('a', 0, 24), wheel('b', 40, 16, 'spur', { floor: 1 })]).length, 0);
const carrierGeometry = gearGeometry(parts[5], gearOutline);
assert.ok(carrierGeometry.attributes.position.array.every(Number.isFinite));
carrierGeometry.dispose();
assert.equal(driveRatios([{ first: { id: 'a' }, second: { id: 'b' }, ratio: -1 },
  { first: { id: 'b' }, second: { id: 'c' }, ratio: -1 }, { first: { id: 'c' }, second: { id: 'a' }, ratio: -1 }], 'a').locked, true);
for (const kind of Object.keys(gearTypes)) {
  const preview = gearGeometry(wheel(kind, 0, 28, kind, { secondary: 14, starts: 2, hand: 1 }), gearOutline);
  assert.ok(preview.attributes.position.count > 6 && preview.attributes.position.array.every(Number.isFinite), kind);
  preview.dispose();
}
assert.ok(moistAir({ temperature: 20, humidity: 50, pressure: 101325 }) < moistAir({ temperature: 20, humidity: 0, pressure: 101325 }));
assert.ok(solidCatalog.size >= 24);
for (const name of solidCatalog.keys()) {
  const geometry = solidGeometry(name);
  assert.ok(geometry.attributes.position.count > 6, name);
  assert.ok(geometry.attributes.position.array.every(Number.isFinite), name);
  geometry.dispose();
}
const box = solidGeometry('Box');
const dense = solidGeometry('Box', 64);
assert.ok(dense.index.count > box.index.count);
dense.dispose();
const limits = new Box3(new Vector3(-.5, -.5, -.5), new Vector3(.5, .5, .5));
assert.deepEqual(resizePosition([0, 0, 0], [20, 20, 20], [30, 20, 20], limits, new Quaternion(), 'negative'), [5, 0, 0]);
assert.deepEqual(resizePosition([0, 0, 0], [20, 20, 20], [30, 20, 20], limits, new Quaternion(), 'center'), [0, 0, 0]);
const update = { size: [10, 20, 30], position: new Vector3(), bounds: limits, orientation: new Quaternion() };
const independentFace = faceResize(update, 0, 1, 4, { min: .1, max: 500 });
assert.deepEqual(independentFace.size, [14, 20, 30]);
assert.deepEqual(independentFace.position.toArray(), [2, 0, 0], 'The opposite face remains fixed.');
const negativeFace = faceResize(update, 1, -1, -4, { min: .1, max: 500 });
assert.deepEqual(negativeFace.position.toArray(), [0, -2, 0]);
const symmetricFace = faceResize(update, 0, 1, 4, { symmetric: true, min: .1, max: 500 });
assert.deepEqual(symmetricFace.size, [18, 20, 30]);
assert.deepEqual(symmetricFace.position.toArray(), [0, 0, 0]);
const uniformFace = faceResize(update, 1, 1, 5, { uniform: true, min: .1, max: 500 });
assert.deepEqual(uniformFace.size, [15, 30, 45]);
const asymmetric = { ...update, bounds: new Box3(new Vector3(1, -1, -1), new Vector3(2, 1, 1)),
  orientation: new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), Math.PI / 2) };
const inward = faceResize(asymmetric, 0, -1, -3, { min: .1, max: 500 });
assert.ok(inward.position.distanceTo(new Vector3(0, -6, 0)) < 1e-8, 'Anchor follows the orientation and asymmetric bounds.');
assert.equal(surfaceCatalog.size, 100);
const flanks = gearContactOutlines({ ...mesh, a: { ...a, angle: 0 }, b: { ...b, angle: .5 } });
assert.equal(flanks.segments.length, 2);
assert.ok(flanks.segments.every(({ points }) => points.length >= 2 && points.every(({ x, y }) => Math.hypot(x - 24, y) < 7)));
applyVertexEdits(box, [[0, .8, .7, .6]], true);
assert.equal(box.userData.vertexGroups.length, 8);
assert.ok(box.userData.vertexGroups[0].length > 1);
for (const at of box.userData.vertexGroups[0]) assert.ok(Math.abs(box.attributes.position.getX(at) - .8) < .001);
box.dispose();
const sampleMesh = readSolidMesh('face.obj', 'v 0 0 0\nv 4 0 2\nv 0 5 0\nf 1 2 3\n');
assert.deepEqual(sampleMesh.size, [4, 5, 2]);
assert.equal(sampleMesh.mesh.length, 9);
const plyText = 'ply\nformat ascii 1.0\nelement vertex 3\nproperty float x\nproperty float y\nproperty float z\nelement face 1\nproperty list uchar int vertex_indices\nend_header\n0 0 0\n4 0 2\n0 5 0\n3 0 1 2\n';
const scanned = await readSolidFiles([new File([plyText], 'sample.ply')]);
assert.deepEqual(scanned.size, [4, 5, 2]);
const wall = new Vector3(-1, 0, 0);
const turned = turnAlongSurface(new Vector3(1, 0, 0), wall, new Vector3(0, 0, 1), new Vector3());
assert.ok(turned.dot(wall) > 0 && turned.z > .95);
const invitation = (host) => 'CT1.' + Buffer.from(host).toString('base64url');
assert.equal(readContraInvite(invitation('machine.office.ts.net')), 'https://machine.office.ts.net');
assert.throws(() => readContraInvite(invitation('machine.office.ts.net@example.test')), /Tailscale/);
assert.deepEqual(python.target('esp32:esp32:esp32c3'), { chip: 'esp32c3', offset: 0 });
assert.deepEqual(python.target('arduino:esp32:nano_nora'), { chip: 'esp32s3', offset: 0 });
assert.throws(() => python.target('arduino:avr:uno'), /MicroPython/);
const original = 'print("Hello from a Python script")\n';
assert.ok(python.uploadProgram(original).includes(Buffer.from(original).toString('base64')));
console.log('CI2E archive round trip, traversal protection, gear stress, humidity and MicroPython targets passed.');
