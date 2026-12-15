import assert from 'node:assert/strict';
import { createComponent } from '../src/componentCatalog.js';
import { createDefaultCircuit } from '../src/circuitModel.js';
import {
  normalizePcbLayout, getPcbFootprints, movePcbComponent, rotatePcbComponent,
  assignPcbFootprint, resizePcbBoard, setPcbPolygon, autoArrangePcb,
  getPcbNets, getPcbAirwires, validatePcbLayout,
} from '../src/pcbLayout.js';

const ref = (componentId, pin) => ({ componentId, pin });
const wire = (id, from, to) => ({ id, from, to });
const starter = createDefaultCircuit();
const starterPcb = normalizePcbLayout(starter);
const starterPlaces = starterPcb.placements;
assert.equal(starterPlaces.length, 2);
assert.ok(starterPlaces[1].x - starterPlaces[0].x > starterPcb.board.width / 2,
  'Starter footprints should use the board width.');
assert.ok(Math.abs((starterPlaces[0].x + starterPlaces[1].x) / 2 -
  starterPcb.board.width / 2) < 1, 'Starter footprints should be centered.');
assert.ok(starterPlaces.every((place) => Math.abs(place.y - starterPcb.board.height / 2) < 1));
assert.equal(validatePcbLayout(starter, starterPcb).valid, true);
const starterMoved = movePcbComponent(starter, starterPcb, 'R1', 42, 25);
assert.deepEqual(normalizePcbLayout(starter, starterMoved).placements,
  starterMoved.placements, 'Manual placements must survive reconciliation.');
assert.deepEqual(autoArrangePcb(starter, starterMoved).placements, starterPlaces,
  'Arrange should restore a balanced row.');

const document = {
  components: [
    createComponent('vsource', -3, 0, 'V1'),
    createComponent('resistor', 0, 0, 'R1'),
    createComponent('led', 3, 0, 'D1'),
    createComponent('ground', 4, -2, 'GND1'),
    createComponent('ground', -4, -2, 'GND2'),
  ],
  wires: [
    wire('W1', ref('V1', 'p'), ref('R1', 'a')),
    wire('W2', ref('R1', 'b'), ref('D1', 'a')),
    wire('W3', ref('D1', 'b'), ref('GND1', 'g')),
    wire('W4', ref('GND2', 'g'), ref('V1', 'n')),
  ],
};

const initial = normalizePcbLayout(document);
assert.deepEqual(initial.board.points, [
  { x: 0, y: 0 }, { x: initial.board.width, y: 0 },
  { x: initial.board.width, y: initial.board.height }, { x: 0, y: initial.board.height },
]);
assert.deepEqual(initial.placements.map((item) => item.componentId), ['V1', 'R1', 'D1']);
assert.equal(initial.placements.find((item) => item.componentId === 'R1').footprintId,
  'Resistor_THT:R_Axial_DIN0207_L6.3mm_D2.5mm_P7.62mm_Horizontal');

const footprints = getPcbFootprints(document, initial);
assert.equal(footprints.length, 3);
assert.deepEqual(footprints.find((item) => item.componentId === 'R1').pads.map((pad) =>
  [pad.pinId, pad.number]), [['a', '1'], ['b', '2']]);
assert.deepEqual(footprints.find((item) => item.componentId === 'D1').pads.map((pad) =>
  [pad.pinId, pad.number]), [['a', '2'], ['b', '1']]);
assert.equal(footprints.every((item) => item.provisional), true);
assert.equal(footprints.find((item) => item.componentId === 'V1').footprintSource, 'unmapped');

const moved = movePcbComponent(document, initial, 'R1', 42.5, 28.5);
assert.deepEqual(moved.placements.find((item) => item.componentId === 'R1'), {
  ...initial.placements.find((item) => item.componentId === 'R1'), x: 42.5, y: 28.5,
});
assert.deepEqual(initial.placements.find((item) => item.componentId === 'R1'),
  normalizePcbLayout(document).placements.find((item) => item.componentId === 'R1'));
const clamped = movePcbComponent(document, moved, 'R1', -100, 10000);
const resistor = clamped.placements.find((item) => item.componentId === 'R1');
assert.ok(resistor.x >= 7 && resistor.y < clamped.board.height);

const rotated = rotatePcbComponent(document, moved, 'R1', 90);
const rotatedPads = getPcbFootprints(document, rotated)
  .find((item) => item.componentId === 'R1').pads;
assert.equal(rotatedPads[0].x, rotatedPads[1].x);
assert.ok(rotatedPads[0].y < rotatedPads[1].y);

const assigned = assignPcbFootprint(document, moved, 'V1', 'Connector_PinHeader_2.54mm:PinHeader_1x02_P2.54mm_Vertical');
assert.equal(getPcbFootprints(document, assigned)
  .find((item) => item.componentId === 'V1').footprintSource, 'assigned');
assert.throws(() => assignPcbFootprint(document, moved, 'V1', '../bad'),
  /library-qualified/);

const changed = { ...document, components: [...document.components,
  createComponent('capacitor', 5, 2, 'C1')].filter((item) => item.id !== 'D1'),
  wires: document.wires.filter((item) => item.from.componentId !== 'D1' &&
    item.to.componentId !== 'D1') };
const reconciled = normalizePcbLayout(changed, moved);
assert.equal(reconciled.placements.some((item) => item.componentId === 'D1'), false);
assert.equal(reconciled.placements.some((item) => item.componentId === 'C1'), true);
assert.deepEqual(reconciled.placements.find((item) => item.componentId === 'R1'),
  moved.placements.find((item) => item.componentId === 'R1'));
assert.deepEqual(normalizePcbLayout(changed, JSON.parse(JSON.stringify(reconciled))), reconciled);

const rectangle = resizePcbBoard(document, moved, 80, 60);
assert.equal(rectangle.board.shape, 'rectangle');
assert.equal(rectangle.board.width, 80);
assert.deepEqual(rectangle.placements.find((item) => item.componentId === 'R1'),
  moved.placements.find((item) => item.componentId === 'R1'));
assert.throws(() => resizePcbBoard(document, moved, 9, 60), /10 and 500/);
const polygon = setPcbPolygon(document, moved, [
  { x: 0, y: 0 }, { x: 80, y: 0 }, { x: 80, y: 60 },
  { x: 40, y: 45 }, { x: 0, y: 60 },
]);
assert.equal(polygon.board.shape, 'polygon');
assert.equal(polygon.board.points.length, 5);
const polygonMoved = movePcbComponent(document, polygon, 'R1', 40, 54);
assert.equal(validatePcbLayout(document, polygonMoved).issues.some((issue) =>
  issue.code === 'outside-board' && issue.componentId === 'R1'), false);
assert.throws(() => setPcbPolygon(document, moved, [
  { x: 0, y: 0 }, { x: 80, y: 60 }, { x: 0, y: 60 }, { x: 80, y: 0 },
]), /non-intersecting/);

const nets = getPcbNets(document, moved);
assert.equal(nets.length, 3);
assert.equal(nets.find((net) => net.name === 'GND').terminals.length, 4);
assert.deepEqual(getPcbNets({ ...document, wires: [...document.wires].reverse() }, moved), nets);
const guides = getPcbAirwires(document, moved);
assert.equal(guides.length, 3);
assert.ok(guides.every((guide) => Number.isFinite(guide.from.x) &&
  Number.isFinite(guide.to.y)));

const arranged = autoArrangePcb(document, moved);
assert.equal(validatePcbLayout(document, arranged).valid, true);
const overlapped = movePcbComponent(document, moved, 'D1', 42.5, 28.5);
assert.equal(validatePcbLayout(document, overlapped).valid, false);
assert.ok(validatePcbLayout(document, overlapped).issues.some((issue) =>
  issue.code === 'overlap'));
const tooSmall = resizePcbBoard({ components: [
  createComponent('arduino_uno', 0, 0, 'U1')], wires: [] }, null, 10, 10);
assert.equal(validatePcbLayout({ components: [
  createComponent('arduino_uno', 0, 0, 'U1')], wires: [] }, tooSmall).valid, false);
const review = validatePcbLayout(document, initial);
assert.equal(review.manufacturingReady, false);
assert.ok(review.issues.some((issue) => issue.code === 'unmapped-footprint' &&
  issue.componentId === 'V1'));

console.log(JSON.stringify({ placements: initial.placements.length,
  nets: nets.length, airwires: guides.length, polygonPoints: polygon.board.points.length }));
