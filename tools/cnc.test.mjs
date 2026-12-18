import assert from 'node:assert/strict';
import { createDefaultCircuit } from '../src/circuitModel.js';
import ClipperLib from 'clipper-lib';
import { normalizePcbRouting, routePcbPads, updatePcbOptions } from '../src/pcbRouting.js';
import { getPcbFootprints } from '../src/pcbLayout.js';
import { getPcbLayerGeometry } from '../src/pcbIsolation.js';
import { DEFAULT_MILLING_SETTINGS, effectiveCutDiameter, planPcbMilling } from '../src/pcbMilling.js';
import { gcodePositionAt, parseGcode } from '../src/gcodePreview.js';

const settings = { ...DEFAULT_MILLING_SETTINGS, surface: 1.15, clearance: 2, depth: .12, stepDown: .06 };
assert.equal(effectiveCutDiameter({ ...settings, shape: 'flat', diameter: .2 }), .2);
assert.ok(Math.abs(effectiveCutDiameter({ ...settings, shape: 'v', angle: 90, tip: .1 }) - .34) < 1e-10);
assert.equal(effectiveCutDiameter({ ...settings, shape: 'ball', diameter: .5, depth: .25 }), .5);

const document = createDefaultCircuit();
document.pcb = routePcbPads(document, normalizePcbRouting(document),
  { componentId: 'V1', pinId: 'p' }, { componentId: 'R1', pinId: 'a' });
const job = planPcbMilling(document, settings);
assert.match(job.text, /G21 G90 G17 G94 G54/);
assert.match(job.text, /G0 Z3\.15\nM3 S/);
assert.match(job.text, /G1 Z1\.09 F40/);
assert.match(job.text, /G1 Z1\.03 F40/);
const program = parseGcode(job.text, { start: { x: 0, y: 0, z: 5 } });
assert.ok(job.contourCount > 0 && program.cutCount > 0);
assert.equal(gcodePositionAt(program, 0).z, 5);
assert.equal(gcodePositionAt(program, program.seconds).z, 3.15);
assert.ok(program.moves.filter((move) => move.rapid &&
  (move.from.x !== move.to.x || move.from.y !== move.to.y))
  .every(({ from, to }) => from.z === 3.15 && to.z === 3.15));
assert.ok(program.moves.filter(({ rapid }) => !rapid)
  .every(({ to }) => to.z >= 1.03 && to.z < 1.15));
const isolation = getPcbLayerGeometry(document.pcb, getPcbFootprints(document, document.pcb), 'F.Cu').isolation;
const scaled = ({ x, y }) => ({ X: Math.round(x * 1000), Y: Math.round(y * 1000) });
const pockets = isolation.map(({ outer, holes }) => ({ outer: outer.map(scaled), holes: holes.map((ring) => ring.map(scaled)) }));
const insideRing = (point, ring) => ClipperLib.Clipper.PointInPolygon(point, ring) !== 0;
const contained = (point) => pockets.some(({ outer, holes }) =>
  insideRing(point, outer) && !holes.some((hole) => insideRing(point, hole)));
for (const { from, to, rapid } of program.moves) {
  if (rapid || from.x === to.x && from.y === to.y) continue;
  for (const fraction of [0, .25, .5, .75, 1]) {
    for (let index = 0; index < 8; index += 1) {
      const angle = index * Math.PI / 4;
      const x = from.x + (to.x - from.x) * fraction + job.diameter / 2 * Math.cos(angle);
      const y = from.y + (to.y - from.y) * fraction + job.diameter / 2 * Math.sin(angle);
      assert.ok(contained(scaled({ x, y: document.pcb.board.height - y })),
        'The effective cutter sweep must remain in the PCB isolation area');
    }
  }
}
assert.throws(() => planPcbMilling(document, { ...settings, shape: 'flat', diameter: 10 }), /cutter does not fit/);
assert.throws(() => planPcbMilling(document, { ...settings, depth: 2 }), /PCB thickness/);

const arcJob = parseGcode('(inch arc)\nG20 G90 G17\nG0 X1 Y0\nG3 X0 Y1 I-1 J0 F10\nG91\nG1 X.25\nM30');
assert.equal(arcJob.moves[0].to.x, 25.4);
assert.ok(arcJob.moves.filter(({ line }) => line === 4).length > 15);
assert.ok(arcJob.moves.some(({ line, to }) => line === 4 && to.x > 15 && to.y > 15));
assert.equal(gcodePositionAt(arcJob, arcJob.seconds).x, 6.35);
assert.throws(() => parseGcode('G21\nG53 G0 Z0'), /Line 2: G53/);
assert.throws(() => parseGcode('G80\nX5'), /Line 2:/);
const offset = parseGcode('G21\nG92 Z0\nG0 Z2', { start: { x: 0, y: 0, z: 7 } });
assert.equal(offset.moves[0].to.z, 9);

document.pcb = updatePcbOptions(document, document.pcb, { copperLayer: 'B.Cu' });
const back = planPcbMilling(document, settings);
const unmirrored = planPcbMilling(document, { ...settings, mirrorBack: false });
const firstXY = (text) => Number(text.match(/G0 X([\d.]+)/)[1]);
assert.ok(Math.abs(firstXY(back.text) + firstXY(unmirrored.text) - document.pcb.board.width) < 0.0002);

const original = document.pcb.traces[0];
const paired = { ...document, pcb: normalizePcbRouting(document, { ...document.pcb, traces: [
  { ...original, isolation: .08 }, { ...original, id: 'T2', layer: 'B.Cu', isolation: .7 },
] }) };
const layerIsolation = (pcb, layer) => getPcbLayerGeometry(pcb, getPcbFootprints(paired, pcb), layer).isolation;
const fixed = updatePcbOptions(paired, paired.pcb, { isolationWidth: .45, fixedTraceIsolation: true });
assert.deepEqual(fixed.traces.map(({ isolation }) => isolation), [.08, .7], 'Remember per-trace values in fixed mode.');
assert.deepEqual(layerIsolation(fixed, 'F.Cu'), layerIsolation(fixed, 'B.Cu'), 'Use the fixed width on both sides.');
assert.notDeepEqual(layerIsolation(paired.pcb, 'F.Cu'), layerIsolation(fixed, 'F.Cu'));
const restored = updatePcbOptions(paired, fixed, { fixedTraceIsolation: false, isolationWidth: paired.pcb.options.isolationWidth });
assert.deepEqual(layerIsolation(restored, 'B.Cu'), layerIsolation(paired.pcb, 'B.Cu'));
const zero = updatePcbOptions(paired, fixed, { isolationWidth: 0 });
assert.deepEqual(layerIsolation(zero, 'F.Cu'), []);
assert.deepEqual(layerIsolation(zero, 'B.Cu'), []);
console.log('CNC tests passed: cutter geometry, isolation fit, depth passes, retracts, mirroring, and G-code playback.');
