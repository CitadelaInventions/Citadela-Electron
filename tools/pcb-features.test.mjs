import assert from 'node:assert/strict';
import { createDefaultCircuit } from '../src/circuitModel.js';
import { getPcbFootprints, getPcbNets } from '../src/pcbLayout.js';
import { addPcbFeature, removePcbFeature, updatePcbFeature } from '../src/pcbFeatures.js';
import { getRemainingPcbAirwires, normalizePcbRouting,
  routePcbPads, validatePcbRouting } from '../src/pcbRouting.js';

const circuit = createDefaultCircuit();
let pcb = normalizePcbRouting(circuit);
const net = getPcbNets(circuit, pcb).find((item) => item.name !== 'GND');
pcb = addPcbFeature(circuit, pcb, 'via', 50, 20, { netId: net.id });
pcb = addPcbFeature(circuit, pcb, 'hole', 25, 55);
pcb = addPcbFeature(circuit, pcb, 'hole', 70, 55, { plated: true });
pcb = addPcbFeature(circuit, pcb, 'text', 50, 55,
  { text: 'CITADELA', size: 2, layer: 'F.SilkS' });
assert.deepEqual([pcb.vias.length, pcb.holes.length, pcb.texts.length], [1, 2, 1]);
assert.equal(pcb.vias[0].netId, net.id);
assert.throws(() => addPcbFeature(circuit, pcb, 'via', 17, 37.2),
  /clear of component pads/);
assert.throws(() => addPcbFeature(circuit, pcb, 'hole', 50, 20),
  /other vias and holes/);
const pad = getPcbFootprints(circuit, pcb).flatMap((footprint) => footprint.pads)[0];
const importedOverlap = normalizePcbRouting(circuit, { ...pcb,
  vias: [{ id: 'V2', x: pad.x, y: pad.y,
    diameter: 1.6, drill: .6, netId: null }] });
assert.ok(validatePcbRouting(circuit, importedOverlap).issues.some((issue) =>
  issue.code === 'feature-clearance' && issue.featureId === 'V2'),
'Board check reports imported or moved features overlapping component pads');

pcb = routePcbPads(circuit, pcb,
  { componentId: 'V1', pinId: 'p' }, { viaId: 'V1' }, { layer: 'F.Cu' });
pcb = routePcbPads(circuit, pcb,
  { viaId: 'V1' }, { componentId: 'R1', pinId: 'a' }, { layer: 'B.Cu' });
assert.equal(getRemainingPcbAirwires(circuit, pcb).length, 1,
  'Front and back copper joined by a via complete their schematic net');
assert.equal(validatePcbRouting(circuit, pcb).valid, true);
assert.throws(() => addPcbFeature(circuit, pcb, 'hole', 60, 28),
  /clear of copper traces/);
const saved = JSON.parse(JSON.stringify(pcb));
assert.deepEqual(normalizePcbRouting(circuit, saved).vias, pcb.vias,
  'Via geometry and net assignment survive JSON save and reload');
pcb = updatePcbFeature(circuit, pcb, 'text', 'S1',
  { text: 'CITADELA PCB', rotation: 90, layer: 'B.SilkS' });
assert.equal(pcb.texts[0].text, 'CITADELA PCB');
pcb = removePcbFeature(circuit, pcb, 'hole', 'H1');
assert.equal(pcb.holes.length, 1);
console.log('PCB features passed: placement clearance, via layer bridge, editing, and persistence.');
