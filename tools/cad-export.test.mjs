import assert from 'node:assert/strict';
import { createComponent } from '../src/componentCatalog.js';
import { createDefaultCircuit } from '../src/circuitModel.js';
import { buildCadNetlist, exportKiCadProject } from '../src/cadExport.js';
import { getPcbFootprints, getPcbNets } from '../src/pcbLayout.js';
import { addPcbFeature } from '../src/pcbFeatures.js';
import { routePcbPads, updatePcbOptions } from '../src/pcbRouting.js';

function parseSexpr(source) {
  const tokens = [];
  for (let i = 0; i < source.length;) {
    const char = source[i];
    if (/\s/.test(char)) { i += 1; continue; }
    if (char === '(' || char === ')') { tokens.push(char); i += 1; continue; }
    if (char === '"') {
      let value = '';
      i += 1;
      let closed = false;
      while (i < source.length) {
        if (source[i] === '"') { i += 1; closed = true; break; }
        if (source[i] === '\\') {
          i += 1;
          if (i >= source.length) throw new Error('Dangling string escape');
        }
        value += source[i];
        i += 1;
      }
      if (!closed) throw new Error('Unclosed string');
      tokens.push(value);
      continue;
    }
    let end = i + 1;
    while (end < source.length && !/[\s()]/.test(source[end])) end += 1;
    tokens.push(source.slice(i, end));
    i = end;
  }
  let at = 0;
  function expression() {
    assert.equal(tokens[at++], '(');
    const items = [];
    while (tokens[at] !== ')') {
      assert.ok(at < tokens.length, 'unclosed S-expression');
      items.push(tokens[at] === '(' ? expression() : tokens[at++]);
    }
    at += 1;
    return items;
  }
  const tree = expression();
  assert.equal(at, tokens.length, 'trailing S-expression tokens');
  return tree;
}

const children = (node, head) => node.filter((item) =>
  Array.isArray(item) && item[0] === head);
const child = (node, head) => children(node, head)[0];
const content = (result, extension) => result.files.find((file) =>
  file.name.endsWith(extension)).contents;

function readStoredZip(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder();
  const files = new Map();
  let offset = 0;
  while (offset + 4 <= bytes.length && view.getUint32(offset, true) === 0x04034b50) {
    const method = view.getUint16(offset + 8, true);
    const length = view.getUint32(offset + 18, true);
    const nameLength = view.getUint16(offset + 26, true);
    const extraLength = view.getUint16(offset + 28, true);
    assert.equal(method, 0, 'ZIP entries are stored without compression');
    const dataStart = offset + 30 + nameLength + extraLength;
    const name = decoder.decode(bytes.subarray(offset + 30, offset + 30 + nameLength));
    files.set(name, decoder.decode(bytes.subarray(dataStart, dataStart + length)));
    offset = dataStart + length;
  }
  assert.equal(view.getUint32(offset, true), 0x02014b50, 'central directory follows entries');
  assert.equal(view.getUint32(bytes.length - 22, true), 0x06054b50, 'ZIP ends with end record');
  assert.equal(view.getUint32(bytes.length - 10, true),
    bytes.length - 22 - offset, 'central directory length is exact');
  assert.equal(view.getUint32(bytes.length - 6, true), offset,
    'central directory offset is exact');
  return files;
}

const basic = exportKiCadProject(createDefaultCircuit());
assert.equal(basic.filename, 'Citadela_Circuit.zip');
const archive = readStoredZip(basic.bytes);
assert.deepEqual([...archive.keys()], basic.files.map((file) => file.name));
assert.match(archive.get('EXPORT_NOTES.md'), /provisional/i);
assert.equal(parseSexpr(content(basic, '.kicad_sch'))[0], 'kicad_sch');
assert.equal(parseSexpr(content(basic, '.kicad_pcb'))[0], 'kicad_pcb');
assert.equal(parseSexpr(content(basic, '.kicad_sym'))[0], 'kicad_symbol_lib');
assert.equal(JSON.parse(content(basic, '.kicad_pro')).meta.version, 1);

const routed = createDefaultCircuit();
routed.pcb = updatePcbOptions(routed, routed.pcb, {
  boardThickness: 2, traceWidth: 0.8, copperLayer: 'B.Cu', bendAngle: 90,
});
routed.pcb = routePcbPads(routed, routed.pcb,
  { componentId: 'V1', pinId: 'p' }, { componentId: 'R1', pinId: 'a' });
const routedExport = exportKiCadProject(routed);
const routedBoard = parseSexpr(content(routedExport, '.kicad_pcb'));
const segments = children(routedBoard, 'segment');
assert.ok(segments.length >= 1, 'Routed copper is emitted as KiCad track segments');
assert.equal(child(child(routedBoard, 'general'), 'thickness')?.[1], '2');
assert.ok(segments.every((segment) => child(segment, 'width')?.[1] === '0.8'));
assert.ok(segments.every((segment) => child(segment, 'layer')?.[1] === 'B.Cu'));
const routedNet = buildCadNetlist(routed).pinNets.get('V1\u0000p');
assert.ok(segments.every((segment) => child(segment, 'net')?.[1] === String(routedNet.number)));
assert.match(routedExport.files.find((file) => file.name === 'EXPORT_NOTES.md').contents,
  /routed/i);

const featured = createDefaultCircuit();
let features = updatePcbOptions(featured, featured.pcb, { bendAngle: 45 });
const plusNet = getPcbNets(featured, features).find((net) => net.name !== 'GND');
features = addPcbFeature(featured, features, 'via', 50, 20, { netId: plusNet.id });
features = routePcbPads(featured, features,
  { componentId: 'V1', pinId: 'p' }, { viaId: 'V1' }, { layer: 'F.Cu' });
features = routePcbPads(featured, features,
  { viaId: 'V1' }, { componentId: 'R1', pinId: 'a' }, { layer: 'B.Cu' });
features = addPcbFeature(featured, features, 'hole', 25, 55);
features = addPcbFeature(featured, features, 'hole', 70, 55, { plated: true });
features = addPcbFeature(featured, features, 'text', 50, 55,
  { text: 'CITADELA', size: 2, layer: 'F.SilkS' });
const featureBoard = parseSexpr(content(exportKiCadProject(featured, features), '.kicad_pcb'));
assert.equal(children(featureBoard, 'via').length, 1, 'Via exports as KiCad copper via');
const via = children(featureBoard, 'via')[0];
assert.equal(child(via, 'drill')[1], '0.6');
assert.equal(child(via, 'net')[1], String(buildCadNetlist(featured).pinNets.get('V1\u0000p').number));
const holes = children(featureBoard, 'footprint').filter((footprint) =>
  String(footprint[1]).startsWith('Citadela:MountingHole') ||
  String(footprint[1]).startsWith('Citadela:PlatedHole'));
assert.equal(holes.length, 2, 'Plated and non-plated holes export as footprints');
assert.ok(holes.flatMap((hole) => children(hole, 'pad')).some((pad) =>
  pad[2] === 'np_thru_hole'));
assert.ok(holes.flatMap((hole) => children(hole, 'pad')).some((pad) =>
  pad[2] === 'thru_hole'));
assert.ok(children(featureBoard, 'gr_text').some((item) => item[1] === 'CITADELA'));
assert.ok(children(featureBoard, 'segment').some((segment) =>
  child(segment, 'layer')?.[1] === 'B.Cu'), 'Back-layer trace through via exports');

const circuit = {
  title: 'LED + diode polarity',
  components: [
    createComponent('vsource', 0, 0, 'V1'),
    createComponent('led', 2, 0, 'LED_A'),
    createComponent('diode', 4, 0, 'D2'),
    createComponent('ground', 6, 0, 'GND1'),
  ],
  wires: [
    { id: 'W1', from: { componentId: 'V1', pin: 'p' },
      to: { componentId: 'LED_A', pin: 'a' } },
    { id: 'W2', from: { componentId: 'LED_A', pin: 'b' },
      to: { componentId: 'D2', pin: 'a' } },
    { id: 'W3', from: { componentId: 'D2', pin: 'b' },
      to: { componentId: 'GND1', pin: 'g' } },
    { id: 'W4', from: { componentId: 'GND1', pin: 'g' },
      to: { componentId: 'V1', pin: 'n' } },
  ],
};
const result = exportKiCadProject(circuit);
const schematic = parseSexpr(content(result, '.kicad_sch'));
const board = parseSexpr(content(result, '.kicad_pcb'));
const netlist = buildCadNetlist(circuit);
const symbols = child(schematic, 'lib_symbols');
const schematicSymbols = children(schematic, 'symbol');
const footprints = children(board, 'footprint');
assert.equal(schematicSymbols.length, 4);
assert.equal(footprints.length, 3, 'all components except ground transferred to PCB');
assert.equal(children(board, 'net').length, netlist.nets.length + 1);
assert.equal(children(board, 'gr_line').length, 4, 'rectangle outline is four Edge.Cuts segments');
for (const type of ['led', 'diode']) {
  const libSymbol = children(symbols, 'symbol').find((entry) => entry[1] === `Citadela:${type}`);
  assert.ok(libSymbol, `${type} symbol is embedded`);
  const pins = children(libSymbol, 'symbol').flatMap((unit) => children(unit, 'pin'));
  const anode = pins.find((pin) => child(pin, 'name')?.[1] === 'A');
  assert.equal(child(anode, 'number')?.[1], '2', `${type} anode is physical pin 2`);
  const part = circuit.components.find((component) => component.type === type);
  const padGeometry = getPcbFootprints(circuit).find((footprint) =>
    footprint.componentId === part.id);
  const expected = netlist.pinNets.get(`${part.id}\u0000a`);
  const footprint = footprints.find((item) =>
    children(item, 'fp_text').some((label) => label[1] === 'reference' &&
      label[2] === (type === 'led' ? 'D1' : 'D2')));
  assert.ok(footprint, `${type} footprint exists`);
  const pad = children(footprint, 'pad').find((item) => item[1] === '2');
  assert.equal(child(pad, 'net')?.[2], expected.name,
    `${type} board pad 2 has the anode net`);
  assert.equal(child(pad, 'at')?.[1], String(padGeometry.pads.find((item) =>
    item.pinId === 'a').localX), `${type} anode local X matches editor`);
}

const rotated = structuredClone(circuit);
rotated.pcb = { board: { shape: 'polygon', points: [
  { x: 0, y: 0 }, { x: 120, y: 0 }, { x: 110, y: 80 }, { x: 0, y: 80 },
] }, placements: [{ componentId: 'LED_A', x: 52, y: 42, rotation: 90,
  footprintId: 'LED_THT:LED_D5.0mm' }] };
const rotatedExport = exportKiCadProject(rotated);
const rotatedBoard = parseSexpr(content(rotatedExport, '.kicad_pcb'));
assert.equal(children(rotatedBoard, 'gr_line').length, 4, 'polygon outline exported');
const ledFootprint = children(rotatedBoard, 'footprint').find((entry) =>
  entry[1] === 'LED_THT:LED_D5.0mm');
assert.deepEqual(child(ledFootprint, 'at').slice(1), ['77', '67', '-90'],
  'PCB placement and rotation match the editor coordinate system');
assert.match(rotatedExport.warnings.join(' '), /verify package/i);

const assigned = structuredClone(circuit);
assigned.title = 'Amp "quoted" / schematic';
assigned.components[0].name = 'Source "custom"';
assigned.pcb = { board: { width: 120, height: 80 }, placements: [
  { componentId: 'LED_A', x: 45, y: 30, rotation: 0,
    footprintId: 'LED_SMD:LED_0805_2012Metric' },
] };
const assignedExport = exportKiCadProject(assigned);
assert.equal(assignedExport.filename, 'Amp_quoted_schematic.zip');
assert.equal(parseSexpr(content(assignedExport, '.kicad_sch'))[0], 'kicad_sch',
  'quoted names remain valid S-expressions');
assert.ok(content(assignedExport, '.kicad_pcb').includes(
  '(footprint "LED_SMD:LED_0805_2012Metric"'), 'assigned KiCad ID is preserved');
assert.match(assignedExport.warnings.join(' '), /provisional/i,
  'assigned physical package is still marked for geometry review');

const large = { title: 'Many LEDs', components: Array.from({ length: 241 }, (_, i) =>
  createComponent('led', i, 0, `LED_${i}`)), wires: [] };
assert.ok(/\(paper "User" [0-9.]+ [0-9.]+\)/.test(
  content(exportKiCadProject(large), '.kicad_sch')),
  'large schematic uses valid custom paper syntax');

console.log('CAD export passed: ZIP, KiCad S-expressions, nets, pads, outlines, routed copper, placement.');
