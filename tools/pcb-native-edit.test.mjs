import assert from 'node:assert/strict';
import { strToU8, zipSync } from 'fflate';
import { boardImportSources } from '../src/camBoardImport.js';
import { createEditablePcb } from '../src/pcbNativeImport.js';
import { getPcbFootprints, movePcbComponent } from '../src/pcbLayout.js';
import { getRemainingPcbAirwires, insertPcbTraceBend, normalizePcbRouting, updatePcbTrace } from '../src/pcbRouting.js';
import { createPcbCncDesign } from '../src/pcbCncDesign.js';
import { getPcbLayerGeometry } from '../src/pcbIsolation.js';

export const kicadFixture = `(kicad_pcb
  (general (thickness 1.2))
  (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user))
  (net 1 "SIGNAL")
  (gr_rect (start 0 0) (end 36 24) (layer "Edge.Cuts"))
  (footprint "Example:Driver" (layer "F.Cu") (at 6 6 90) (property "Reference" "U1")
    (pad "1" smd rect (at 0 0 90) (size 2.4 1.4) (layers "F.Cu") (net 1 "SIGNAL")))
  (footprint "Example:Load" (layer "B.Cu") (at 25 12) (property "Reference" "J1")
    (pad "1" thru_hole oval (at 0 0) (size 2.4 1.4) (drill oval 1.3 .8) (layers "*.Cu") (net 1 "SIGNAL")))
  (segment (start 6 6) (end 12 9) (width .13) (layer "F.Cu") (net 1))
  (segment (start 12 9) (end 18 12) (width .13) (layer "F.Cu") (net 1))
  (via (at 18 12) (size .7) (drill .3) (layers "F.Cu" "B.Cu") (net 1))
  (segment (start 18 12) (end 25 12) (width .23) (layer "B.Cu") (net 1)))`;

const decode = (name, data) => createEditablePcb(boardImportSources([{ name, data }]).sources[0].read(true), name);
const kicad = decode('fixture.kicad_pcb', strToU8(kicadFixture));
kicad.pcb = normalizePcbRouting(kicad);
assert.deepEqual([kicad.pcb.board.width, kicad.pcb.board.height, kicad.pcb.options.boardThickness], [36, 24, 1.2]);
assert.equal(kicad.pcb.traces.length, 3);
assert.equal(kicad.pcb.traces[0].width, .13);
assert.equal(getRemainingPcbAirwires(kicad).length, 0);
const [driver] = getPcbFootprints(kicad);
assert.deepEqual(driver.pads[0].layers, ['F.Cu']);
assert.equal(driver.reference, 'U1');
const moved = normalizePcbRouting(kicad, { ...kicad.pcb, ...movePcbComponent(kicad, kicad.pcb, driver.componentId, 8, 7) });
assert.deepEqual(moved.traces[0].points[0], { x: 8, y: 7 });
assert.deepEqual(moved.traces[0].points.at(-1), { x: 12, y: 9 });
const bent = insertPcbTraceBend(kicad, moved, moved.traces[0].id, { x: 10, y: 8 });
assert.equal(bent.traces[0].points.length, 3);
const edited = updatePcbTrace(kicad, bent, bent.traces[0].id, { width: .3 });
assert.equal(edited.traces[0].width, .3);
const modified = { ...kicad, pcb: JSON.parse(JSON.stringify(edited)) };
const design = createPcbCncDesign(modified, { depth: .08 });
assert.ok(design.items.some(({ pcbRole, enabled }) => pcbRole === 'isolation' && enabled));
assert.ok(design.items.some(({ name, openGeometry }) => name.startsWith('PCB slots') && openGeometry));
const top = getPcbLayerGeometry(edited, getPcbFootprints(modified), 'F.Cu');
const back = getPcbLayerGeometry(edited, getPcbFootprints(modified), 'B.Cu');
assert.ok(top.copper.some(({ outer }) => outer.some(({ x }) => x <= 8)));
assert.ok(back.copper.every(({ outer }) => outer.every(({ x }) => x > 15)), 'The front SMD pad must not appear on the back.');

const std = decode('std.json', strToU8(JSON.stringify({ head: '3~1~', shape: [
  'RECT~0~0~100~80~10~board',
  'LIB~20~20~package`R_0603`~~~~#@$TEXT~P~20~19~0.7~0~~3~~4.5~R1~M0 0~id#@$PAD~RECT~20~20~4~5~1~NET~1~0~~0~pad',
  'TRACK~0.7~1~NET~20 20 60 60~track',
] })));
std.pcb = normalizePcbRouting(std);
assert.equal(getPcbFootprints(std)[0].reference, 'R1');
assert.equal(std.pcb.traces[0].from.componentId, std.pcb.placements[0].componentId);
const rows = [
  ['DOCHEAD', null, { docType: 'FOOTPRINT', uuid: 'footprint' }],
  ['PAD', 'pad', { layerId: 1, num: '1', centerX: 0, centerY: 0, defaultPad: { padType: 'RECT', width: 30, height: 45 } }],
  ['DOCHEAD', null, { docType: 'PCB', uuid: 'board' }],
  ['POLY', 'outline', { layerId: 11, path: ['R', 0, 0, 800, 600, 0, 0] }],
  ['LINE', 'track', { layerId: 1, netName: 'NET', startX: 150, startY: -250, endX: 280, endY: -250, width: 8 }],
  ['COMPONENT', 'U1', { layerId: 1, x: 150, y: -250, angle: 90 }],
  ['ATTR', 'value', { parentId: 'U1', key: 'Footprint', value: 'footprint' }],
  ['PAD_NET', '["PAD_NET","U1","1"]', { padNet: 'NET' }],
];
const log = rows.map(([type, id, body], ticket) => `${JSON.stringify({ type, id, ticket })}||${JSON.stringify(body)}|`).join('\n');
const pro = decode('test.epro2', zipSync({ 'test.epru': strToU8(log) }));
pro.pcb = normalizePcbRouting(pro);
assert.equal(pro.pcb.traces[0].from.componentId, pro.pcb.placements[0].componentId);
assert.equal(pro.pcb.traces[0].width, .203);
console.log('Native boards preserve editable footprints, trace junctions, outer layers, and updated CNC geometry.');
