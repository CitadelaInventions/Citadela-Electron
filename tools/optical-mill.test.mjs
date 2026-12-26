import assert from 'node:assert/strict';
import { parseGcode } from '../src/gcodePreview.js';
import { planOpticalSweep } from '../src/opticalSweep.js';
import { detectBoardEdges, boardRectangle, matchBoardEdges } from '../src/opticalBoardEdges.js';
import { fitOpticalAlignment, opticalPoint, opticalCameraOffset, opticalCutPaths, inspectionSamples, inspectGroove,
  opticalSections, makeOpticalProgram, opticalFrame, sameOpticalFrame } from '../src/opticalMillModel.js';

const source = parseGcode('G21 G90 G54\nG0 Z5\nG0 X10 Y10\nG1 Z-.08 F30\nG1 X14 Y10 F90\nG0 Z5\nM2');
const { paths, skipped } = opticalCutPaths(source, 0);
const scanBounds = { x: { min: 0, max: 100 }, y: { min: 0, max: 100 } };
const scanArea = { minX: 20, minY: 20, maxX: 52, maxY: 45 };
const scan = planOpticalSweep(scanArea, { width: 640, height: 360 }, 20, { x: 2, y: 1 }, scanBounds, 45);
assert.equal(scan.stops.length, 12);
assert.ok(scan.stops[4].x > scan.stops[5].x && scan.stops[4].y === scan.stops[5].y);
assert.throws(() => planOpticalSweep(scanArea, { width: 640, height: 360 }, 20, { x: 50, y: 1 }, scanBounds), /outside homed travel/);
const fullTravel = { x: { min: 0, max: 290 }, y: { min: 0, max: 173 } };
const fullScan = planOpticalSweep({ minX: 2, minY: 2, maxX: 288, maxY: 171 },
  { width: 640, height: 360 }, 60, { x: 0, y: 0 }, fullTravel);
assert.ok(fullScan.stops.length > 180, 'Support a full-bed scan with the default camera calibration.');
assert.equal(skipped, 0);
assert.equal(paths.length, 1);
const mixedProgram = parseGcode('G21 G90 G54\nG0 Z5\nG0 X9 Y9\nG1 Z-.3 F30\nG4 P.1\nG0 Z5\nG0 X10 Y10\nG1 Z-.08 F30\nG4 P.1\nG1 X14 Y10 F90\nG0 Z5\nM2');
assert.equal(opticalCutPaths(mixedProgram, 0).skipped, 1);
assert.equal(opticalCutPaths(mixedProgram, 0).paths.length, 1);
const samples = inspectionSamples(paths, 1.5);
assert.equal(samples.length, 3);
assert.ok(samples.every(({ angle, y }) => angle === 0 && y === 10));
assert.throws(() => inspectionSamples(paths, .1, 5), /camera stops/);
const locate = fitOpticalAlignment([{ x: 0, y: 0 }, { x: 10, y: 0 }], [{ x: 25, y: 5 }, { x: 25, y: 15 }]);
assert.deepEqual(opticalPoint(locate, { x: 0, y: 0 }), { x: 25, y: 5 });
const pin = opticalPoint(locate, { x: 2, y: 3 });
assert.ok(Math.abs(pin.x - 22) < 1e-8 && Math.abs(pin.y - 7) < 1e-8);
assert.throws(() => fitOpticalAlignment([{ x: 0, y: 0 }, { x: 10, y: 0 }], [{ x: 0, y: 0 }, { x: 7, y: 0 }]), /spacing differs/);
const cameraSetup = { offsetX: 6, offsetY: 4, angle: 90, pixelsPerMm: 10, mirror: false };
assert.deepEqual(opticalCameraOffset(cameraSetup, { x: .5, y: .5 }, 640, 360), { x: 6, y: 4 });
const shifted = opticalCameraOffset(cameraSetup, { x: .625, y: .25 }, 640, 360);
assert.ok(Math.abs(shifted.x + 3) < 1e-8 && Math.abs(shifted.y - 12) < 1e-8);
const mirrored = opticalCameraOffset({ ...cameraSetup, mirror: true }, { x: .625, y: .25 }, 640, 360);
assert.ok(Math.abs(mirrored.x + 3) < 1e-8 && Math.abs(mirrored.y + 4) < 1e-8);

const combined = opticalSections(paths, [samples[1], samples[0]]);
assert.equal(combined.length, 1);
assert.equal(combined[0].points[0].x, 10);
assert.ok(Math.abs(combined[0].points.at(-1).x - (10 + 8 / 3)) < 1e-8);
assert.equal(opticalSections(paths, [samples[0], samples[2]]).length, 2);
const setup = { surface: .1, safe: 5, spindle: 8000, feed: 90, plunge: 30 };
const limits = Object.fromEntries(['x', 'y', 'z'].map((axis) => [axis, { min: -20, max: 40 }]));
const repair = makeOpticalProgram(combined, locate, setup, limits);
assert.match(repair, /G0 Z5\nM3 S8000\nG0 X15 Y15\nG1 Z0.02 F30\nG1 X15 Y17.667 F90/);
assert.match(repair, /G0 Z5\nM5\nM2\n$/);
assert.equal(parseGcode(makeOpticalProgram(combined, locate, { ...setup, workSystem: 'G55' }, limits)).workSystem, 'G55');
assert.ok(parseGcode(repair).moves.every(({ to }) => to.x <= 15));
assert.throws(() => makeOpticalProgram(combined, locate, setup, { ...limits, y: { min: 18, max: 20 } }), /XY travel/);

const settings = { center: { x: 60, y: 60 }, angle: 0, pixelsPerMm: 60, width: .25,
  span: .7, threshold: 22, coverage: .82, polarity: 'dark' };
const image = (draw) => {
  const data = new Uint8ClampedArray(120 * 120 * 4);
  for (let y = 0; y < 120; y += 1) for (let x = 0; x < 120; x += 1) {
    const n = draw(x, y), i = (y * 120 + x) * 4;
    data.set([n, n, n, 255], i);
  }
  return { data, width: 120, height: 120 };
};
assert.equal(inspectGroove(image((_, y) => Math.abs(y - 60) < 7 ? 55 : 182), settings).state, 'pass');
assert.equal(inspectGroove(image((x, y) => Math.abs(y - 60) < 7 && x < 61 ? 55 : 182), settings).state, 'review');
assert.equal(inspectGroove(image(() => 180), settings).state, 'review');
assert.match(inspectGroove(image(() => 255), settings).reason, /overexposed/);
assert.equal(inspectGroove(image((x) => Math.abs(x - 60) < 7 ? 210 : 100),
  { ...settings, polarity: 'light', angle: Math.PI / 2 }).state, 'pass');
const machine = { connected: true, homed: true, homeId: 1, connectionId: 7, workSystem: 'G54',
  work: { x: 10, y: 15, z: 5 }, machine: { x: 30, y: 24, z: 6 }, workArea: limits };
assert.ok(sameOpticalFrame(opticalFrame(machine), opticalFrame({ ...machine,
  work: { ...machine.work, x: 12 }, machine: { ...machine.machine, x: 32 } })));
assert.equal(sameOpticalFrame(opticalFrame(machine), opticalFrame({ ...machine, homeId: 2 })), false);
assert.equal(opticalFrame({ ...machine, workSystem: 'G55' }).workSystem, 'G55');
assert.equal(sameOpticalFrame(opticalFrame(machine), opticalFrame({ ...machine, workSystem: 'G55' })), false);
const cameraRectangle = (paint, width = 300, height = 220) => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const value = paint(x, y);
    data.set([value, value, value, 255], (y * width + x) * 4);
  }
  return { width, height, data };
};
const tilt = .24;
const camFit = detectBoardEdges(cameraRectangle((x, y) => {
  const localX = (x - 130) * Math.cos(tilt) + (y - 100) * Math.sin(tilt);
  const localY = -(x - 130) * Math.sin(tilt) + (y - 100) * Math.cos(tilt);
  return Math.abs(localX) <= 68 && Math.abs(localY) <= 39 ? 202 : 36;
}));
assert.ok(Math.abs(camFit.center.x - 130) < 1 && Math.abs(camFit.center.y - 100) < 1);
const match = [0, 1, 2, 3].map((orientation) => {
  try { return matchBoardEdges({ width: 136, height: 78, angle: 0, center: { x: 0, y: 0 } },
    camFit, orientation, { x: 1.25, y: -.5, angle: .02 }); } catch { return null; }
}).find(Boolean);
assert.ok(match && Math.abs(match.x - camFit.center.x - 1.25) < 1e-8);
assert.throws(() => detectBoardEdges(cameraRectangle(() => 126)), /low contrast/);
assert.throws(() => detectBoardEdges(cameraRectangle((x, y) => x < 170 && y < 160 ? 200 : 20)), /entire/);
assert.throws(() => matchBoardEdges(boardRectangle([{ x: 0, y: 0 }, { x: 3, y: 0 }, { x: 3, y: 4 }, { x: 0, y: 4 }]),
  camFit, 0, { x: 0, y: 0, angle: 0 }), /differs/);
console.log('Optical mill geometry, frame validation, groove contrast, coverage and bounded repair paths passed.');
