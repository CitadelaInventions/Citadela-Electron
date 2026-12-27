import assert from 'node:assert/strict';
import { createDefaultCircuit } from '../src/circuitModel.js';
import { getPcbNets, movePcbComponent } from '../src/pcbLayout.js';
import { addPcbFeature } from '../src/pcbFeatures.js';
import { exportPcbSvg, getPcbLayerGeometry } from '../src/pcbIsolation.js';
import { compactPcb } from '../src/pcbCompact.js';
import { autoRoutePcb } from '../src/pcbRouteAll.js';
import { getRemainingPcbAirwires, movePcbTraceVertex, newPcbTraceConflict, normalizePcbRouting, removePcbTrace,
  routePcbPads, updatePcbOptions, updatePcbTrace, validatePcbRouting } from '../src/pcbRouting.js';

const circuit = createDefaultCircuit();
const compacted = compactPcb(circuit);
assert.ok(compacted.packed && compacted.pcb.board.width < normalizePcbRouting(circuit).board.width);
assert.equal(compacted.remaining.length, 0);
assert.ok(validatePcbRouting(circuit, compacted.pcb).valid);
const drilling = addPcbFeature(circuit, normalizePcbRouting(circuit), 'hole', 4, 4);
const originalArtwork = compactPcb({ ...circuit, pcb: drilling });
assert.ok(originalArtwork.locked);
assert.deepEqual(originalArtwork.pcb.holes, drilling.holes);

let pcb = normalizePcbRouting(circuit);
assert.equal(pcb.options.bendAngle, 45);
assert.equal(pcb.options.traceWidth, 0.5);
assert.equal(getRemainingPcbAirwires(circuit, pcb).length, 2);

pcb = updatePcbOptions(circuit, pcb, { bendAngle: 90, traceWidth: 0.8,
  traceColor: '#42b8aa', copperLayer: 'B.Cu', gridSize: 1,
  boardThickness: 2, solderMaskColor: '#287f83' });
assert.equal(pcb.options.bendAngle, 90);
assert.equal(pcb.options.copperLayer, 'B.Cu');
assert.equal(pcb.options.boardThickness, 2);

const plus = { componentId: 'V1', pinId: 'p' };
const resistorA = { componentId: 'R1', pinId: 'a' };
const minus = { componentId: 'V1', pinId: 'n' };
const resistorB = { componentId: 'R1', pinId: 'b' };
assert.throws(() => routePcbPads(circuit, pcb, plus, resistorB),
  /same schematic net/);
pcb = routePcbPads(circuit, pcb, plus, resistorA);
assert.equal(pcb.traces.length, 1);
assert.equal(pcb.traces[0].layer, 'B.Cu');
assert.equal(pcb.traces[0].width, 0.8);
assert.equal(pcb.traces[0].color, '#42b8aa');
for (const [start, end] of pcb.traces[0].points.slice(1).map((end, index) =>
  [pcb.traces[0].points[index], end])) {
  assert.ok(start.x === end.x || start.y === end.y,
    '90° routing must only create horizontal and vertical segments');
}
assert.equal(getRemainingPcbAirwires(circuit, pcb).length, 1);
const beforeBend = pcb.traces[0].points;
pcb = movePcbTraceVertex(circuit, pcb, 'T1', 1, 70, 42);
assert.notDeepEqual(pcb.traces[0].points, beforeBend,
  'Dragging a bend must reroute the copper path');
assert.equal(validatePcbRouting(circuit, pcb).valid, true);

pcb = routePcbPads(circuit, pcb, minus, resistorB);
assert.equal(getRemainingPcbAirwires(circuit, pcb).length, 0);
assert.equal(validatePcbRouting(circuit, pcb).valid, true);
pcb = updatePcbTrace(circuit, pcb, 'T1', { width: 1.1,
  color: '#ee9966', layer: 'F.Cu' });
assert.equal(pcb.traces[0].width, 1.1);
assert.equal(pcb.traces[0].color, '#ee9966');
assert.equal(pcb.traces[0].layer, 'F.Cu');
assert.equal(pcb.traces[0].isolation, .25);
pcb = updatePcbTrace(circuit, pcb, 'T1', { isolation: .64 });
assert.equal(normalizePcbRouting(circuit, JSON.parse(JSON.stringify(pcb))).traces[0].isolation, .64);
const exported = exportPcbSvg(circuit, pcb);
assert.equal(exported.filename, 'Citadela-PCB-back.svg');
assert.match(exported.contents, /width="\d+mm" height="\d+mm"/);
assert.match(exported.contents, /id="isolation"[^>]+><path d="M[^"]+Z"/);

const isolationFixture = {
  board: { points: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }, { x: 0, y: 20 }] },
  traces: [{ layer: 'F.Cu', width: 1, isolation: 1, points: [{ x: 1, y: 10 }, { x: 16, y: 10 }] }],
  vias: [], holes: [{ x: 6, y: 11.2, diameter: .6, plated: false }],
};
const layer = getPcbLayerGeometry(isolationFixture, [], 'F.Cu');
assert.equal(layer.copper.length, 1);
assert.equal(layer.drills.length, 1);
assert.ok(layer.isolation.length > 0);
const isolationVertices = layer.isolation.flatMap(({ outer, holes }) => [...outer, ...holes.flat()]);
assert.equal(Math.max(...isolationVertices.map(({ y }) => y)), 11.5);
assert.ok(isolationVertices.every(({ x }) => x >= 0), 'Isolation must clip to the board outline');
const pointInside = (points, { x, y }) => points.reduce((inside, a, index) => {
  const b = points.at(index - 1);
  return (a.y > y) !== (b.y > y) && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x ? !inside : inside;
}, false);
const inIsolation = (test) => layer.isolation.some(({ outer, holes }) =>
  pointInside(outer, test) && !holes.some((hole) => pointInside(hole, test)));
assert.equal(inIsolation({ x: 10, y: 11.2 }), true);
assert.equal(inIsolation({ x: 10, y: 10 }), false, 'Copper is outside the isolation band');
assert.equal(inIsolation({ x: 6, y: 11.2 }), false, 'Drills are excluded from the isolation band');
assert.equal(getPcbLayerGeometry(isolationFixture, [], 'B.Cu').isolation.length, 0);
const throughPad = { componentId: 'P1', pads: [{ pinId: 'a', x: 16, y: 10, diameter: 2, drill: .8 }] };
const padTrace = { ...isolationFixture.traces[0], to: { componentId: 'P1', pinId: 'a' } };
const withPad = getPcbLayerGeometry({ ...isolationFixture, traces: [padTrace] }, [throughPad], 'F.Cu');
assert.ok(withPad.isolation.some(({ outer }) => outer.some(({ x }) => x > 17.9)),
  'The isolation follows the copper around a connected pad');

const before = pcb.traces[0].points.at(-1);
const moved = movePcbComponent(circuit, pcb, 'R1', 70, 29);
pcb = normalizePcbRouting(circuit, { ...pcb, ...moved });
assert.notDeepEqual(pcb.traces[0].points.at(-1), before,
  'Copper endpoints must follow moved footprint pads');
assert.equal(pcb.traces.length, 2, 'Moving a footprint must keep saved routes');
assert.equal(normalizePcbRouting(circuit, JSON.parse(JSON.stringify(pcb))).traces.length, 2);

pcb = removePcbTrace(circuit, pcb, 'T1');
assert.equal(pcb.traces.length, 1);
assert.equal(getRemainingPcbAirwires(circuit, pcb).length, 1);

const obstructed = createDefaultCircuit();
let clearRoute = normalizePcbRouting(obstructed);
clearRoute = addPcbFeature(obstructed, clearRoute, 'hole', 50, 35,
  { diameter: 5, plated: false });
clearRoute = routePcbPads(obstructed, clearRoute, plus, resistorA);
assert.ok(clearRoute.traces[0].points.length >= 3,
  'Automatic routing bends around a mounting hole');
assert.equal(validatePcbRouting(obstructed, clearRoute).valid, true);
assert.throws(() => routePcbPads(obstructed, normalizePcbRouting(obstructed),
  plus, resistorA, { waypoints: [{ x: 17, y: 32.8 }] }),
/touches a pad/, 'Manual bends cannot cross a pad on another net');

const original = normalizePcbRouting(circuit);
const [net1, net2] = getPcbNets(circuit, original);
const via = (number) => ({ viaId: `V${number}` });
function boardWithVias(points) {
  const vias = points.map(([x, y, net], index) => ({
    id: `V${index + 1}`, x, y, netId: net.id, diameter: .6, drill: .3,
  }));
  return normalizePcbRouting(circuit, { ...original, vias });
}
const shortest = routePcbPads(circuit, boardWithVias([[8, 8, net1], [29, 18, net1]]), via(1), via(2));
const points = shortest.traces[0].points;
const length = points.slice(1).reduce((sum, p, index) =>
  sum + Math.hypot(p.x - points[index].x, p.y - points[index].y), 0);
assert.ok(Math.abs(length - (11 + 10 * Math.SQRT2)) < .001, '45° routing minimizes trace length');

let parallel = boardWithVias([[7, 9, net1], [33, 9, net1], [7, 10.1, net2], [33, 10.1, net2]]);
parallel = routePcbPads(circuit, parallel, via(1), via(2));
parallel = routePcbPads(circuit, parallel, via(3), via(4), { width: .8 });
assert.equal(validatePcbRouting(circuit, parallel).valid, true);
assert.throws(() => updatePcbTrace(circuit, parallel, 'T1', { width: 1 }),
  /Traces T1 and T2 cross or violate clearance/, 'Widening the earlier trace must check both trace IDs');
const movedVia = normalizePcbRouting(circuit, { ...parallel,
  vias: parallel.vias.map((entry) => entry.id === 'V1' ? { ...entry, y: 12 } : entry) });
assert.equal(newPcbTraceConflict(circuit, parallel, movedVia)?.traceId, 'T2',
  'Moving a connected via cannot introduce a trace crossing');

let sameNet = boardWithVias([[9, 14, net1], [34, 14, net1], [23, 8, net1], [23, 24, net1], [9, 24, net1]]);
sameNet = routePcbPads(circuit, sameNet, via(1), via(2));
assert.throws(() => routePcbPads(circuit, sameNet, via(3), via(4),
  { waypoints: [{ x: 23, y: 14 }] }), /Traces T1 and T2 cross or violate clearance/,
  'A same-net crossing away from a shared landing is blocked');
const detour = routePcbPads(circuit, sameNet, via(3), via(4));
assert.ok(detour.traces[1].points.length > 2, 'The automatic router detours around an existing trace');
assert.equal(validatePcbRouting(circuit, detour).valid, true);
const branch = routePcbPads(circuit, sameNet, via(1), via(5));
assert.equal(validatePcbRouting(circuit, branch).valid, true, 'Branches can meet at a shared via');

const directBatch = autoRoutePcb(circuit);
assert.equal(directBatch.routed, 2);
assert.equal(directBatch.vias, 0, 'Use the active copper layer when it has room');
assert.equal(directBatch.remaining.length, 0);
assert.equal(validatePcbRouting(circuit, directBatch.pcb).valid, true);
assert.equal(autoRoutePcb({ ...circuit, pcb: directBatch.pcb }).routed, 0);

let barrier = addPcbFeature(circuit, original, 'via', 50, 1.05, { netId: net2.id });
barrier = addPcbFeature(circuit, barrier, 'via', 50, original.board.height - 1.05, { netId: net2.id });
barrier = routePcbPads(circuit, barrier, via(1), via(2));
assert.throws(() => routePcbPads(circuit, barrier, minus, resistorB), /No clear trace route/);
const bridgedBatch = autoRoutePcb({ ...circuit, pcb: barrier });
assert.equal(bridgedBatch.remaining.length, 0);
assert.ok(bridgedBatch.vias >= 2 && bridgedBatch.pcb.traces.some(({ layer }) => layer === 'B.Cu'));
assert.deepEqual(bridgedBatch.pcb.traces[0], barrier.traces[0], 'Batch routing keeps the existing copper');
assert.equal(validatePcbRouting(circuit, bridgedBatch.pcb).valid, true);

const blocked = routePcbPads(circuit, barrier, via(1), via(2), { layer: 'B.Cu' });
const failedBatch = autoRoutePcb({ ...circuit, pcb: blocked });
assert.equal(failedBatch.remaining.length, 2);
assert.equal(failedBatch.vias, 0, 'Failed attempts must leave no orphan vias');
assert.deepEqual(failedBatch.pcb, blocked);

console.log('PCB routing passed: net checks, bend options, widths, layers, movement, undo-safe JSON.');
