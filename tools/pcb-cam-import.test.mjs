import assert from 'node:assert/strict';
import { strToU8, zipSync } from 'fflate';
import { boardImportSources, importedBoardDesign, prepareBoardImport } from '../src/camBoardImport.js';
import { DEFAULT_STOCK, designGeometry, planCncDesign } from '../src/cncDesignModel.js';

const input = (name, source) => ({ name, data: strToU8(source) });
const getBoard = (...files) => prepareBoardImport(boardImportSources(files).sources[0].read());
const copper = '%FSLAX24Y24*%%MOMM*%%TF.FileFunction,Copper,L1,Top*%%LPD*%%ADD10R,2X1*%D10*X050000Y100000D03*%LPC*%%ADD11C,0.5*%D11*X050000Y100000D03*M02*';
const outline = '%FSLAX24Y24*%%MOMM*%%ADD10C,0.05*%D10*X0Y0D02*X200000Y0D01*X200000Y170000D01*X0Y170000D01*X0Y0D01*M02*';
const drills = 'M48\n;FORMAT=3:3\nMETRIC,LZ\nT01C0.8\n%\nG90\nG05\nT01\nX5.000Y10.000\nT00\nM30\n';
const bundle = zipSync({ 'test-F_Cu.gbr': strToU8(copper), 'test-Edge_Cuts.gbr': strToU8(outline), 'test-PTH.drl': strToU8(drills) });
const board = getBoard({ name: 'fabrication.zip', data: bundle });
assert.deepEqual([board.width, board.height, board.outline.closed.length], [20, 17, 1]);
assert.deepEqual(board.drills, [{ x: 5, y: 10, diameter: .8 }]);
assert.equal(board.layers[0].rings.length, 2, 'The clear flash must cut a hole in the previous dark flash.');
assert.equal(Math.min(...board.layers[0].rings.flat().map(({ x }) => x)), 4, 'Rectangle coordinates are the aperture lower-left.');
const { stock, items } = importedBoardDesign(board);
const isolation = items.find((item) => item.pcbRole === 'isolation');
assert.ok(isolation.enabled);
const cut = planCncDesign({ ...DEFAULT_STOCK, ...stock, diameter: .25 }, items);
assert.match(cut.text, /G1 Z-0\.12/);
const mirrored = importedBoardDesign(board, { mirror: true });
assert.ok(Math.abs(designGeometry(items.at(-1))[0].paths[0][0].x + designGeometry(mirrored.items.at(-1))[0].paths[0][0].x - stock.width) < .001);

const kicad = getBoard(input('fixture.kicad_pcb', `(kicad_pcb
  (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user))
  (gr_rect (start 0 0) (end 24 16) (layer "Edge.Cuts"))
  (segment (start 5 5) (end 7 11) (width .3) (layer "F.Cu"))
  (footprint "Example" (layer "F.Cu") (at 4 9 90)
    (pad "1" thru_hole oval (at 6 2 90) (size 2.4 1.4) (drill oval 1.3 .8) (layers "*.Cu" "*.Mask"))))`));
assert.deepEqual([kicad.width, kicad.height], [24, 16]);
assert.equal(kicad.drills[0].diameter, .8);
assert.ok(Math.abs(kicad.drills[0].x - 6) < .00001 && Math.abs(kicad.drills[0].y + 3) < .00001);
const custom = getBoard(input('custom.kicad_pcb', `(kicad_pcb
  (layers (0 "F.Cu" signal))
  (gr_rect (start 0 0) (end 12 10) (layer "Edge.Cuts"))
  (footprint "Example" (at 3 3) (pad "1" smd custom (at 0 0) (size 1 1) (layers "F.Cu"))))`));
assert.ok(custom.incomplete);
assert.ok(importedBoardDesign(custom).items.every((item) => item.referenceOnly));

const standard = getBoard(input('std.json', JSON.stringify({ head: { docType: '3' }, shape: [
  'RECT~0~0~100~50~10~outline', 'TRACK~2~1~GND~10 10 90 40~track', 'HOLE~50~35~4~hole',
  'VIA~10~10~6~GND~1.5~via', 'COPPERAREA~1~2~GND~0 0 5 5~.5~solid~pour~direct~yes~[["M1,1 9,1 9,9 1,9z"]]',
] })));
assert.equal(standard.width, 25.4);
assert.equal(standard.height, 12.7);
assert.equal(standard.incomplete, false);
assert.equal(standard.drills[0].diameter, 1.016);
assert.equal(standard.drills[1].y, -2.54);

const lines = [
  ['DOCHEAD', null, { docType: 'FOOTPRINT', uuid: 'footprint' }],
  ['PAD', 'pad', { layerId: 1, centerX: 100, centerY: 0, padAngle: 0, defaultPad: { padType: 'RECT', width: 35, height: 40 } }],
  ['DOCHEAD', null, { docType: 'PCB', uuid: 'board' }],
  ['POLY', 'outline', { layerId: 11, path: ['R', 0, 0, 800, 600, 0, 0] }],
  ['LINE', 'deleted', { layerId: 1, startX: -500, startY: -10, endX: -100, endY: -10, width: 10 }],
  ['LINE', 'deleted', null],
  ['LINE', 'track', { layerId: 1, startX: 50, startY: -50, endX: 100, endY: -50, width: 10 }],
  ['COMPONENT', 'U1', { layerId: 1, x: 150, y: -250, angle: 90 }],
  ['ATTR', 'value', { parentId: 'U1', key: 'Footprint', value: 'footprint' }],
].map(([type, id, body], ticket) => `${JSON.stringify({ type, id, ticket })}||${body ? JSON.stringify(body) : ''}|`).join('\n');
const archive = { data: zipSync({ 'Example.epru': strToU8(lines) }) };
for (const name of ['Example.epro2', 'Example.epro3']) {
  const pro = getBoard({ name, ...archive });
  assert.ok(Math.abs(pro.width - 20.32) < .00001 && Math.abs(pro.height - 15.24) < .00001);
  assert.equal(pro.layers[0].rings.length, 2, 'Placed footprint copper must appear alongside the track.');
  assert.equal(pro.incomplete, false);
}
const old = getBoard(input('old.epcb', [
  ['CANVAS', 0, 0, 'mil'], ['POLY', 'b', 0, '', 11, 5, ['R', 0, 0, 800, 600, 0, 0]],
  ['LINE', 'a', 0, 'GND', 1, 100, -100, 500, -100, 8],
  ['VIA', 'v', 0, 'GND', 'via', 100, -100, 30, 55],
].map((row) => JSON.stringify(row)).join('\n')));
assert.ok(Math.abs(old.width - 20.32) < .00001);
assert.ok(Math.abs(old.drills[0].diameter - .762) < .00001);
assert.ok(readDrillWarning());
function readDrillWarning() {
  const result = getBoard(input('test-F_Cu.gbr', copper), input('test-PTH.drl', drills.replace(';FORMAT=3:3\n', '').replace('5.000Y10.000', '5000Y10000')));
  return result.incomplete && result.warnings.some((warning) => warning.includes('without a declared format'));
}
console.log('Gerber polarity, Excellon, mil and pixel units, native PCB geometry and CNC isolation passed.');
