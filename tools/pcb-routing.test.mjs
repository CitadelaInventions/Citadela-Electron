import assert from 'node:assert/strict';
import { createDefaultCircuit } from '../src/circuitModel.js';
import { movePcbComponent } from '../src/pcbLayout.js';
import { addPcbFeature } from '../src/pcbFeatures.js';
import { getRemainingPcbAirwires, movePcbTraceVertex, normalizePcbRouting, removePcbTrace,
  routePcbPads, updatePcbOptions, updatePcbTrace, validatePcbRouting } from '../src/pcbRouting.js';

const circuit = createDefaultCircuit();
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

console.log('PCB routing passed: net checks, bend options, widths, layers, movement, undo-safe JSON.');
