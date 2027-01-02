import { CATALOG } from './componentCatalog.js';
import { getPcbFootprints, getPcbNets } from './pcbLayout.js';
import { getRemainingPcbAirwires, normalizePcbRouting,
  validatePcbRouting } from './pcbRouting.js';

// KiCad 6 file versions are deliberately used: newer KiCad releases read them,
// and they are the oldest modern S-expression formats supported by EasyEDA's
// documented KiCad import path.
const SCHEMATIC_VERSION = '20211123';
const BOARD_VERSION = '20211014';
const SYMBOL_VERSION = '20211014';
const GENERATOR = 'citadela_electron';
const GRID = 2.54;
const VIRTUAL_TYPES = new Set(['ground', 'voltmeter', 'ammeter', 'logic_input',
  'clock', 'pwm_source', 'bench_supply', 'function_generator', 'microphone']);

function quote(value) {
  return `"${String(value ?? '').replace(/\\/g, '\\\\').replace(/"/g, '\\"')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')}"`;
}

function number(value, places = 4) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) throw new Error('CAD export contains a non-finite coordinate.');
  return String(Number(numeric.toFixed(places)));
}

function uuid() {
  return crypto.randomUUID();
}

function token(value) {
  return String(value || '').normalize('NFKD').replace(/[^A-Za-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '').slice(0, 60) || 'part';
}

function projectName(document) {
  return String(document?.title || 'Citadela_Circuit').normalize('NFKD')
    .replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '')
    .slice(0, 60) || 'Citadela_Circuit';
}

function prefixFor(type) {
  const def = CATALOG[type];
  const model = def?.electricalModel || type;
  if (type === 'ground') return '#PWR';
  if (['resistor', 'shunt_resistor', 'heating_element', 'thermistor',
    'photoresistor', 'ptc_thermistor', 'rtd_sensor', 'strain_gauge'].includes(model)) return 'R';
  if (model === 'potentiometer') return 'RV';
  if (['capacitor', 'supercapacitor', 'variable_capacitor'].includes(model)) return 'C';
  if (['inductor', 'ferrite_bead'].includes(model)) return 'L';
  if (['diode', 'schottky', 'zener', 'led', 'photodiode', 'rgb_led',
    'bridge_rectifier'].includes(model)) return 'D';
  if (['npn', 'pnp', 'nmos', 'pmos'].includes(model)) return 'Q';
  if (['switch', 'pushbutton', 'spdt_switch', 'reed_switch'].includes(model)) return 'SW';
  if (model === 'fuse') return 'F';
  if (model === 'relay') return 'K';
  if (model === 'battery') return 'BT';
  if (['vsource', 'acsource', 'isource'].includes(model)) return 'V';
  if (['dc_motor', 'servo'].includes(model)) return 'M';
  if (model === 'lamp') return 'DS';
  if (model === 'buzzer') return 'BZ';
  if (model === 'voltmeter') return 'VM';
  if (model === 'ammeter') return 'AM';
  return 'U';
}

export function getCadReferenceMap(document) {
  const references = new Map();
  const used = new Set();
  const counters = new Map();
  for (const component of document?.components || []) {
    if (!CATALOG[component.type] || typeof component.id !== 'string') continue;
    const prefix = prefixFor(component.type);
    const candidate = component.id.toUpperCase();
    const ownReference = new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[1-9][0-9]*$`, 'i');
    if (prefix !== '#PWR' && ownReference.test(candidate) && !used.has(candidate)) {
      references.set(component.id, candidate);
      used.add(candidate);
    }
  }
  for (const component of document?.components || []) {
    if (!CATALOG[component.type] || typeof component.id !== 'string' || references.has(component.id)) continue;
    const prefix = prefixFor(component.type);
    let counter = counters.get(prefix) || 0;
    let reference;
    do { counter += 1; reference = prefix === '#PWR'
      ? `${prefix}${String(counter).padStart(2, '0')}` : `${prefix}${counter}`; }
    while (used.has(reference));
    counters.set(prefix, counter);
    used.add(reference);
    references.set(component.id, reference);
  }
  return references;
}

function pinKey(componentId, pinId) {
  return `${componentId}\u0000${pinId}`;
}

export function buildCadNetlist(document, references = getCadReferenceMap(document)) {
  const valid = (document?.components || []).filter((part) =>
    CATALOG[part?.type] && references.has(part.id));
  const parent = new Map();
  const members = new Map();
  for (const part of valid) {
    for (const pin of CATALOG[part.type].pins) {
      const key = pinKey(part.id, pin.id);
      parent.set(key, key);
      members.set(key, { componentId: part.id, pinId: pin.id });
    }
  }
  function find(key) {
    const first = parent.get(key);
    if (first === undefined) return null;
    if (first === key) return key;
    const result = find(first);
    parent.set(key, result);
    return result;
  }
  function union(a, b) {
    const ra = find(a), rb = find(b);
    if (ra && rb && ra !== rb) parent.set(rb, ra);
  }
  const warnings = [];
  for (const wire of document?.wires || []) {
    const a = pinKey(wire?.from?.componentId, wire?.from?.pin);
    const b = pinKey(wire?.to?.componentId, wire?.to?.pin);
    if (find(a) && find(b)) union(a, b);
    else warnings.push(`Ignored invalid wire ${wire?.id || ''}.`.trim());
  }
  const grounds = valid.filter((part) => part.type === 'ground')
    .map((part) => pinKey(part.id, 'g'));
  for (let i = 1; i < grounds.length; i += 1) union(grounds[0], grounds[i]);
  const groundRoot = grounds.length ? find(grounds[0]) : null;
  const byRoot = new Map();
  for (const [key, member] of members) {
    const root = find(key);
    if (!byRoot.has(root)) byRoot.set(root, []);
    byRoot.get(root).push(member);
  }
  let serial = 0;
  const nets = [];
  const pinNets = new Map();
  for (const [root, terminals] of byRoot) {
    if (terminals.length < 2 && root !== groundRoot) continue;
    const name = root === groundRoot ? 'GND' : `N${++serial}`;
    const net = { name, number: nets.length + 1, terminals };
    nets.push(net);
    for (const terminal of terminals) pinNets.set(pinKey(terminal.componentId, terminal.pinId), net);
  }
  return { nets, pinNets, warnings };
}

function valueFor(part) {
  const params = part.params || {};
  const model = CATALOG[part.type]?.electricalModel || part.type;
  const configured = {
    resistor: ['resistance', 'Ω'], shunt_resistor: ['resistance', 'Ω'],
    heating_element: ['resistance', 'Ω'], capacitor: ['capacitance', 'F'],
    supercapacitor: ['capacitance', 'F'], variable_capacitor: ['capacitance', 'F'],
    inductor: ['inductance', 'H'], ferrite_bead: ['inductance', 'H'],
    potentiometer: ['resistance', 'Ω'], battery: ['voltage', 'V'],
    vsource: ['voltage', 'V'], acsource: ['amplitude', 'V'],
    isource: ['current', 'A'], fuse: ['rating', 'A'],
  }[model];
  if (part.partNumber) return part.partNumber;
  if (configured && Number.isFinite(Number(params[configured[0]]))) {
    return `${Number(params[configured[0]])} ${configured[1]}`;
  }
  return part.name || CATALOG[part.type]?.label || part.type;
}

function symbolGeometry(definition, numberMap = null) {
  const pins = definition.pins;
  const leftCount = Math.ceil(pins.length / 2);
  const rightCount = pins.length - leftCount;
  const sideY = (index, count) => (count - 1 - index * 2) * GRID;
  const geometry = pins.map((pin, index) => {
    const left = index < leftCount;
    return { ...pin, number: String(numberMap?.get(pin.id) || index + 1),
      side: left ? 'left' : 'right',
      x: left ? -10.16 : 10.16,
      y: sideY(left ? index : index - leftCount, left ? leftCount : rightCount) };
  });
  const tallest = Math.max(leftCount, rightCount, 1);
  const halfHeight = Math.max(3.81, (tallest - 1) * GRID + GRID);
  return { pins: geometry, halfHeight };
}

function symbolDefinition(definition, embedded, numberMap = null) {
  const name = token(definition.type);
  const libId = embedded ? `Citadela:${name}` : name;
  const geometry = symbolGeometry(definition, numberMap);
  const ref = prefixFor(definition.type);
  const onBoard = definition.type === 'ground' ? 'no' : 'yes';
  const pins = geometry.pins.map((pin) =>
    `      (pin passive line (at ${number(pin.x)} ${number(pin.y)} ${pin.side === 'left' ? 0 : 180}) (length 5.08)\n` +
    `        (name ${quote(pin.label || pin.id)} (effects (font (size 1.27 1.27))))\n` +
    `        (number ${quote(pin.number)} (effects (font (size 1.27 1.27)))))`).join('\n');
  return `  (symbol ${quote(libId)} (pin_names (offset 0.762)) (in_bom ${onBoard}) (on_board ${onBoard})\n` +
    `    (property "Reference" ${quote(ref)} (id 0) (at 0 ${number(geometry.halfHeight + 3.81)} 0) (effects (font (size 1.27 1.27))))\n` +
    `    (property "Value" ${quote(definition.label)} (id 1) (at 0 ${number(-geometry.halfHeight - 3.81)} 0) (effects (font (size 1.27 1.27))))\n` +
    `    (property "Footprint" "" (id 2) (at 0 0 0) (effects (font (size 1.27 1.27)) hide))\n` +
    `    (property "Datasheet" "" (id 3) (at 0 0 0) (effects (font (size 1.27 1.27)) hide))\n` +
    `    (symbol ${quote(`${name}_0_1`)}\n` +
    `      (rectangle (start -5.08 ${number(-geometry.halfHeight)}) (end 5.08 ${number(geometry.halfHeight)})\n` +
    `        (stroke (width 0.254) (type default) (color 0 0 0 0)) (fill (type background))))\n` +
    `    (symbol ${quote(`${name}_1_1`)}\n${pins}\n    ))`;
}

function schematicLayout(components) {
  const count = components.length;
  const columns = Math.min(20, Math.max(1, Math.ceil(Math.sqrt(count * 1.5))));
  const rows = Math.max(1, Math.ceil(count / columns));
  const rowHeights = Array.from({ length: rows }, (_, row) => {
    const inRow = components.slice(row * columns, (row + 1) * columns);
    const tallest = Math.max(1, ...inRow.map((part) => symbolGeometry(CATALOG[part.type]).halfHeight));
    return Math.max(35.56, tallest * 2 + 17.78);
  });
  const totalWidth = Math.max(297, 35 + columns * 60.96);
  const totalHeight = Math.max(210, 35 + rowHeights.reduce((sum, h) => sum + h, 0));
  const position = new Map();
  let y = 30;
  rowHeights.forEach((height, row) => {
    for (let col = 0; col < columns; col += 1) {
      const part = components[row * columns + col];
      if (part) position.set(part.id, { x: 30 + col * 60.96, y: y + height / 2 });
    }
    y += height;
  });
  const standard = totalWidth <= 297 && totalHeight <= 210 ? 'A4'
    : totalWidth <= 420 && totalHeight <= 297 ? 'A3'
      : totalWidth <= 594 && totalHeight <= 420 ? 'A2'
        : totalWidth <= 841 && totalHeight <= 594 ? 'A1'
          : totalWidth <= 1189 && totalHeight <= 841 ? 'A0' : null;
  return { position, paper: standard ? quote(standard)
    : `${quote('User')} ${number(totalWidth)} ${number(totalHeight)}` };
}

function schematicFile(document, context) {
  const { project, components, references, netlist, footprintIds, symbolUuids,
    pinNumbers } = context;
  const rootUuid = context.rootUuid;
  const layout = schematicLayout(components);
  const types = [...new Set(components.map((part) => part.type))];
  const libSymbols = types.map((type) => symbolDefinition(CATALOG[type], true,
    pinNumbers.get(type))).join('\n');
  const symbols = [];
  const wires = [];
  const labels = [];
  const noConnects = [];
  const instances = [];
  for (const part of components) {
    const def = CATALOG[part.type];
    const position = layout.position.get(part.id);
    const geometry = symbolGeometry(def, pinNumbers.get(part.type));
    const ref = references.get(part.id);
    const value = valueFor(part);
    const foot = footprintIds.get(part.id) || '';
    const onBoard = foot ? 'yes' : 'no';
    const id = symbolUuids.get(part.id);
    const propertyY = position.y - geometry.halfHeight - 3.81;
    const propValueY = position.y + geometry.halfHeight + 3.81;
    const pins = geometry.pins.map((pin) => `    (pin ${quote(pin.number)} (uuid ${uuid()}))`).join('\n');
    symbols.push(`  (symbol (lib_id ${quote(`Citadela:${token(part.type)}`)}) (at ${number(position.x)} ${number(position.y)} 0) (unit 1)\n` +
      `    (in_bom ${onBoard}) (on_board ${onBoard}) (uuid ${id})\n` +
      `    (property "Reference" ${quote(ref)} (id 0) (at ${number(position.x)} ${number(propertyY)} 0) (effects (font (size 1.27 1.27))))\n` +
      `    (property "Value" ${quote(value)} (id 1) (at ${number(position.x)} ${number(propValueY)} 0) (effects (font (size 1.27 1.27))))\n` +
      `    (property "Footprint" ${quote(foot)} (id 2) (at ${number(position.x)} ${number(position.y)} 0) (effects (font (size 1.27 1.27)) hide))\n` +
      `    (property "Datasheet" "" (id 3) (at ${number(position.x)} ${number(position.y)} 0) (effects (font (size 1.27 1.27)) hide))\n` +
      `${pins}\n  )`);
    instances.push(`    (path ${quote(`/${id}`)} (reference ${quote(ref)}) (unit 1) (value ${quote(value)}) (footprint ${quote(foot)}))`);
    for (const pin of geometry.pins) {
      const x = position.x + pin.x;
      const y = position.y - pin.y;
      const net = netlist.pinNets.get(pinKey(part.id, pin.id));
      if (!net) {
        noConnects.push(`  (no_connect (at ${number(x)} ${number(y)}) (uuid ${uuid()}))`);
        continue;
      }
      const endX = x + (pin.side === 'left' ? -5.08 : 5.08);
      wires.push(`  (wire (pts (xy ${number(x)} ${number(y)}) (xy ${number(endX)} ${number(y)}))\n` +
        `    (stroke (width 0) (type solid) (color 0 0 0 0)) (uuid ${uuid()}))`);
      labels.push(`  (label ${quote(net.name)} (at ${number(endX)} ${number(y)} 0)\n` +
        `    (effects (font (size 1.27 1.27)) (justify ${pin.side === 'left' ? 'right' : 'left'} bottom)) (uuid ${uuid()}))`);
    }
  }
  return `(kicad_sch (version ${SCHEMATIC_VERSION}) (generator ${GENERATOR})\n` +
    `  (uuid ${rootUuid})\n  (paper ${layout.paper})\n` +
    `  (title_block (title ${quote(document?.title || project)}))\n` +
    `  (lib_symbols\n${libSymbols}\n  )\n` +
    `${wires.join('\n')}\n${labels.join('\n')}\n${noConnects.join('\n')}\n` +
    `${symbols.join('\n')}\n` +
    `  (sheet_instances (path "/" (page "1")))\n` +
    `  (symbol_instances\n${instances.join('\n')}\n  )\n)\n`;
}

function symbolLibraryFile(components, pinNumbers) {
  const types = [...new Set(components.map((part) => part.type))];
  return `(kicad_symbol_lib (version ${SYMBOL_VERSION}) (generator ${GENERATOR})\n` +
    `${types.map((type) => symbolDefinition(CATALOG[type], false,
      pinNumbers.get(type))).join('\n')}\n)\n`;
}

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i += 1) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function zipFiles(files) {
  const encoder = new TextEncoder();
  const entries = files.map(({ name, contents }) => {
    const filename = encoder.encode(name);
    const bytes = encoder.encode(contents);
    return { filename, bytes, crc: crc32(bytes) };
  });
  const localSize = entries.reduce((sum, entry) => sum + 30 + entry.filename.length + entry.bytes.length, 0);
  const centralSize = entries.reduce((sum, entry) => sum + 46 + entry.filename.length, 0);
  const zip = new Uint8Array(localSize + centralSize + 22);
  const view = new DataView(zip.buffer);
  let offset = 0;
  const write16 = (value) => { view.setUint16(offset, value, true); offset += 2; };
  const write32 = (value) => { view.setUint32(offset, value, true); offset += 4; };
  const localOffsets = [];
  for (const entry of entries) {
    localOffsets.push(offset);
    write32(0x04034b50); write16(20); write16(0x0800); write16(0); // UTF-8, stored
    write16(0); write16(0x0021); // 1980-01-01 00:00
    write32(entry.crc); write32(entry.bytes.length); write32(entry.bytes.length);
    write16(entry.filename.length); write16(0);
    zip.set(entry.filename, offset); offset += entry.filename.length;
    zip.set(entry.bytes, offset); offset += entry.bytes.length;
  }
  const centralOffset = offset;
  entries.forEach((entry, index) => {
    write32(0x02014b50); write16(20); write16(20); write16(0x0800); write16(0);
    write16(0); write16(0x0021); write32(entry.crc);
    write32(entry.bytes.length); write32(entry.bytes.length);
    write16(entry.filename.length); write16(0); write16(0); write16(0); write16(0);
    write32(0); write32(localOffsets[index]);
    zip.set(entry.filename, offset); offset += entry.filename.length;
  });
  const centralDirectorySize = offset - centralOffset;
  write32(0x06054b50); write16(0); write16(0);
  write16(entries.length); write16(entries.length);
  write32(centralDirectorySize); write32(centralOffset); write16(0);
  return zip;
}

export { zipFiles as createZipArchive };

function padLine(pad, net = null, inLibrary = false) {
  if (pad.width && pad.height) {
    const mode = pad.mechanical ? 'np_thru_hole' : pad.drill ? 'thru_hole' : 'smd';
    const at = `(at ${number(pad.localX)} ${number(pad.localY)})`;
    const size = `(size ${number(pad.width)} ${number(pad.height)})`;
    const slot = pad.localDrill?.path;
    const drill = slot ? ` (drill oval ${number(Math.abs(slot[1].x - slot[0].x) + pad.drill)} ${number(Math.abs(slot[1].y - slot[0].y) + pad.drill)})`
      : pad.drill ? ` (drill ${number(pad.drill)})` : '';
    const layers = pad.drill ? '"*.Cu" "*.Mask"' : '"F.Cu" "F.Paste" "F.Mask"';
    const corner = pad.shape === 'roundrect' ? ` (roundrect_rratio ${number(pad.cornerRatio ?? .25)})` : '';
    const connection = inLibrary || pad.mechanical ? '' : ` (net ${net?.number || 0} ${quote(net?.name || '')})`;
    return `    (pad ${quote(pad.number)} ${mode} ${pad.shape} ${at} ${size}${drill} (layers ${layers})${corner}${connection} (tstamp ${uuid()}))`;
  }
  const connection = inLibrary ? '' : ` (net ${net?.number || 0} ${quote(net?.name || '')})`;
  const diameter = number(pad.diameter ?? 2.2);
  const drill = number(pad.drill ?? .8);
  return `    (pad ${quote(pad.number)} thru_hole ${pad.number === '1' ? 'rect' : 'circle'}` +
    ` (at ${number(pad.localX)} ${number(pad.localY)}) (size ${diameter} ${diameter}) (drill ${drill})` +
    ` (layers "*.Cu" "*.Mask")${connection} (pinfunction ${quote(pad.label)})` +
    ` (pintype "passive") (tstamp ${uuid()}))`;
}

function footprintBody(footprint, reference, value, context) {
  const halfWidth = footprint.width / 2;
  const halfHeight = footprint.height / 2;
  const x1 = -halfWidth, x2 = halfWidth, y1 = -halfHeight, y2 = halfHeight;
  const outline = [[x1, y1, x2, y1], [x2, y1, x2, y2],
    [x2, y2, x1, y2], [x1, y2, x1, y1]];
  const lines = outline.map(([a, b, c, d]) =>
    `    (fp_line (start ${number(a)} ${number(b)}) (end ${number(c)} ${number(d)})` +
    ` (layer "F.SilkS") (width 0.12) (tstamp ${uuid()}))`).join('\n');
  const pads = footprint.pads.map((pad) => padLine(pad,
    [pad.pinId, ...(pad.aliases ?? [])].map((id) => context?.netlist.pinNets.get(pinKey(footprint.componentId, id))).find(Boolean),
    !context)).join('\n');
  return `    (fp_text reference ${quote(reference)} (at 0 ${number(-halfHeight - 2.2)}) (layer "F.SilkS")` +
    ` (effects (font (size 1 1) (thickness 0.15))) (tstamp ${uuid()}))\n` +
    `    (fp_text value ${quote(value)} (at 0 ${number(halfHeight + 2.2)}) (layer "F.Fab")` +
    ` (effects (font (size 1 1) (thickness 0.15))) (tstamp ${uuid()}))\n` +
    `    (fp_text user "${'${REFERENCE}'}" (at 0 0) (layer "F.Fab")` +
    ` (effects (font (size 1 1) (thickness 0.15))) (tstamp ${uuid()}))\n` +
    `${lines}\n${pads}`;
}

function boardFootprint(footprint, context) {
  const component = context.componentsById.get(footprint.componentId);
  const reference = context.references.get(footprint.componentId);
  const id = context.footprintIds.get(footprint.componentId);
  const value = valueFor(component);
  const x = 25 + footprint.x;
  const y = 25 + footprint.y;
  // The PCB editor's positive angles rotate clockwise in screen coordinates;
  // KiCad's positive footprint angles rotate counter-clockwise.
  const angle = -footprint.rotation;
  return `  (footprint ${quote(id)} (layer "F.Cu")\n` +
    `    (tedit 0) (tstamp ${uuid()}) (at ${number(x)} ${number(y)} ${number(angle)})\n` +
    `    (descr ${quote('Citadela provisional placement geometry; verify physical footprint before fabrication')})\n` +
    `    (property "Sheetfile" ${quote(`${context.project}.kicad_sch`)})\n` +
    `    (property "Sheetname" "")\n` +
    `    (path ${quote(`/${context.symbolUuids.get(footprint.componentId)}`)})\n` +
    `    (attr through_hole)\n` +
    `${footprintBody(footprint, reference, value, context)}\n  )`;
}

function footprintLibraryFile(name, footprint) {
  return `(footprint ${quote(name)} (version ${BOARD_VERSION}) (generator ${GENERATOR})\n` +
    `  (layer "F.Cu") (tedit 0)\n` +
    `  (descr ${quote('Citadela provisional footprint; replace with a verified physical package')})\n` +
    `  (attr through_hole)\n` +
    `${footprintBody(footprint, 'REF**', name, null)}\n)\n`;
}

function boardHole(hole, index) {
  const x = number(25 + hole.x);
  const y = number(25 + hole.y);
  const drill = number(hole.diameter);
  const size = number(hole.plated ? Math.max(hole.diameter + 1.2,
    hole.diameter * 1.35) : hole.diameter);
  const kind = hole.plated ? 'thru_hole' : 'np_thru_hole';
  const label = hole.plated ? 'PlatedHole' : 'MountingHole';
  const ref = `H${index + 1}`;
  return `  (footprint ${quote(`Citadela:${label}`)} (layer "F.Cu")\n` +
    `    (tedit 0) (tstamp ${uuid()}) (at ${x} ${y})\n` +
    `    (descr ${quote('Citadela board drill feature; verify mechanical dimensions')})\n` +
    `    (attr through_hole)\n` +
    `    (fp_text reference ${quote(ref)} (at 0 ${number(-size / 2 - 1.8)})` +
    ` (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))) (tstamp ${uuid()}))\n` +
    `    (fp_text value ${quote(`${label}_${drill}mm`)} (at 0 ${number(size / 2 + 1.8)})` +
    ` (layer "F.Fab") (effects (font (size 1 1) (thickness 0.15))) (tstamp ${uuid()}))\n` +
    `    (pad ${quote(hole.plated ? '1' : '')} ${kind} circle (at 0 0)` +
    ` (size ${size} ${size}) (drill ${drill}) (layers "*.Cu" "*.Mask")` +
    `${hole.plated ? ' (net 0 "")' : ''} (tstamp ${uuid()}))\n  )`;
}

function boardText(label) {
  return `  (gr_text ${quote(label.text)} (at ${number(25 + label.x)}` +
    ` ${number(25 + label.y)} ${number(-label.rotation)})` +
    ` (layer ${quote(label.layer)})` +
    ` (effects (font (size ${number(label.size)} ${number(label.size)})` +
    ` (thickness ${number(Math.max(.12, label.size * .12))})))` +
    ` (tstamp ${uuid()}))`;
}

function boardFile(context) {
  const width = context.pcb.board.width + 50;
  const height = context.pcb.board.height + 50;
  const paper = width <= 297 && height <= 210 ? '"A4"'
    : width <= 420 && height <= 297 ? '"A3"'
      : width <= 594 && height <= 420 ? '"A2"'
        : width <= 841 && height <= 594 ? '"A1"'
          : width <= 1189 && height <= 841 ? '"A0"'
            : `"User" ${number(width)} ${number(height)}`;
  const nets = [`  (net 0 "")`, ...context.netlist.nets.map((net) =>
    `  (net ${net.number} ${quote(net.name)})`)].join('\n');
  const outline = context.pcb.board.points.map((point, index, points) => {
    const next = points[(index + 1) % points.length];
    return `  (gr_line (start ${number(25 + point.x)} ${number(25 + point.y)})` +
      ` (end ${number(25 + next.x)} ${number(25 + next.y)})` +
      ` (layer "Edge.Cuts") (width 0.05) (tstamp ${uuid()}))`;
  }).join('\n');
  const footprints = context.footprints.map((footprint) =>
    boardFootprint(footprint, context)).join('\n');
  const holes = (context.pcb.holes ?? []).map(boardHole).join('\n');
  const labels = (context.pcb.texts ?? []).map(boardText).join('\n');
  const vias = (context.pcb.vias ?? []).map((via) =>
    `  (via (at ${number(25 + via.x)} ${number(25 + via.y)})` +
    ` (size ${number(via.diameter)}) (drill ${number(via.drill)})` +
    ` (layers "F.Cu" "B.Cu") (net ${context.pcbNetNumbers.get(via.netId) || 0})` +
    ` (tstamp ${uuid()}))`).join('\n');
  const tracks = context.pcb.traces.flatMap((trace) => {
    const netNumber = context.pcbNetNumbers.get(trace.netId) || 0;
    if (!netNumber) return [];
    return trace.points.slice(1).flatMap((end, index) => {
      const start = trace.points[index];
      if (Math.hypot(end.x - start.x, end.y - start.y) < 1e-5) return [];
      return [`  (segment (start ${number(25 + start.x)} ${number(25 + start.y)})` +
        ` (end ${number(25 + end.x)} ${number(25 + end.y)})` +
        ` (width ${number(trace.width)}) (layer ${quote(trace.layer)})` +
        ` (net ${netNumber}) (tstamp ${uuid()}))`];
    });
  }).join('\n');
  return `(kicad_pcb (version ${BOARD_VERSION}) (generator ${GENERATOR})\n` +
    `  (general (thickness ${number(context.pcb.options.boardThickness)}))\n  (paper ${paper})\n` +
    `  (layers\n` +
    `    (0 "F.Cu" signal) (31 "B.Cu" signal)\n` +
    `    (32 "B.Adhes" user) (33 "F.Adhes" user)\n` +
    `    (34 "B.Paste" user) (35 "F.Paste" user)\n` +
    `    (36 "B.SilkS" user) (37 "F.SilkS" user)\n` +
    `    (38 "B.Mask" user) (39 "F.Mask" user)\n` +
    `    (40 "Dwgs.User" user) (41 "Cmts.User" user)\n` +
    `    (42 "Eco1.User" user) (43 "Eco2.User" user)\n` +
    `    (44 "Edge.Cuts" user) (45 "Margin" user)\n` +
    `    (46 "B.CrtYd" user) (47 "F.CrtYd" user)\n` +
    `    (48 "B.Fab" user) (49 "F.Fab" user)\n` +
    `    (50 "User.1" user) (51 "User.2" user) (52 "User.3" user)\n` +
    `    (53 "User.4" user) (54 "User.5" user) (55 "User.6" user)\n` +
    `    (56 "User.7" user) (57 "User.8" user) (58 "User.9" user)\n` +
    `  )\n` +
    `  (setup (pad_to_mask_clearance 0))\n` +
    `${nets}\n${footprints}\n${holes}\n${labels}\n${tracks}\n${vias}\n${outline}\n)\n`;
}

function exportNotes(context, warnings) {
  return `# Citadela Electron CAD export\n\n` +
    `This archive contains a KiCad 6-compatible schematic, board, symbol library, and local placeholder footprint library.\n\n` +
    `Open ${context.project}.kicad_pro in KiCad. EasyEDA Standard and Pro can import a ZIP of KiCad files through their KiCad import tool.\n\n` +
    `The schematic uses net labels to preserve every circuit connection. The PCB contains the selected board outline, placements, pad nets, ${context.pcb.traces.length} routed trace(s), ${context.pcb.vias?.length || 0} via(s), and ${context.pcb.holes?.length || 0} drill hole(s).\n\n` +
    `## Review before fabrication\n\n${warnings.map((warning) => `- ${warning}`).join('\n')}\n\n` +
    `Assign verified physical components and footprints, finish any unrouted connections, then run KiCad electrical and design-rule checks.\n\n` +
    `KiCad format reference: https://dev-docs.kicad.org/en/file-formats/\n` +
    `EasyEDA Standard import: https://docs.easyeda.com/en/Import/Import-KiCAD/\n` +
    `EasyEDA Pro converter: https://prodocs.easyeda.com/en/import-export/easyeda-pro-format-converter/\n`;
}

/**
 * Build a self-contained ZIP for KiCad or EasyEDA KiCad import.
 * Returns {filename, bytes, files, warnings}. All PCB footprints are planning
 * geometry and need verification against a real part before fabrication.
 */
export function exportKiCadProject(document, pcb = document?.pcb) {
  if (!document || !Array.isArray(document.components) || !Array.isArray(document.wires)) {
    throw new Error('A circuit with components and wires is required for CAD export.');
  }
  const project = projectName(document);
  const layout = normalizePcbRouting(document, pcb);
  const footprints = getPcbFootprints(document, layout);
  const components = document.components.filter((part) => CATALOG[part?.type]);
  const references = getCadReferenceMap({ components });
  const netlist = buildCadNetlist(document, references);
  const pcbNetNumbers = new Map(getPcbNets(document, layout).map((net) =>
    [net.id, net.terminals.map((terminal) => netlist.pinNets.get(
      pinKey(terminal.componentId, terminal.pinId))?.number).find(Boolean) || 0]));
  const componentsById = new Map(components.map((part) => [part.id, part]));
  const symbolUuids = new Map(components.map((part) => [part.id, uuid()]));
  const footprintIds = new Map();
  const pinNumbers = new Map();
  const localFootprints = new Map();
  const warnings = [...netlist.warnings];
  const externalIds = [];
  for (const footprint of footprints) {
    const validId = typeof footprint.footprintId === 'string' &&
      /^[A-Za-z0-9_.+-]+:[A-Za-z0-9_.+-]+$/.test(footprint.footprintId);
    const localName = token(footprint.type);
    const id = validId ? footprint.footprintId : `Citadela:${localName}`;
    footprintIds.set(footprint.componentId, id);
    if (validId) externalIds.push(`${references.get(footprint.componentId)} → ${id}`);
    else localFootprints.set(localName, footprint);
    if (!pinNumbers.has(footprint.type)) pinNumbers.set(footprint.type, new Map());
    const map = pinNumbers.get(footprint.type);
    for (const pad of footprint.pads) map.set(pad.pinId, pad.number);
  }
  if (localFootprints.size) warnings.push(`${localFootprints.size} component type(s) use generated Citadela placeholder footprints.`);
  if (externalIds.length) warnings.push(`Embedded geometry for ${externalIds.length} named KiCad footprint(s) is provisional; verify package and pad numbering: ${externalIds.join(', ')}.`);
  const virtual = footprints.filter((footprint) => VIRTUAL_TYPES.has(footprint.type));
  if (virtual.length) warnings.push(`${virtual.length} simulator source, meter, or logic input item(s) are represented by provisional pads and need real hardware equivalents.`);
  warnings.push('PCB pads and body dimensions are planning geometry, not verified manufacturing footprints.');
  const routingCheck = validatePcbRouting(document, layout);
  for (const issue of routingCheck.issues) warnings.push(issue.message);
  const remaining = getRemainingPcbAirwires(document, layout).length;
  if (remaining) warnings.push(`${remaining} PCB connection(s) still need copper routing.`);
  warnings.push('Screen trace colors are display settings; CAD exports copper layer and width. Run ERC/DRC in CAD.');
  const context = { project, pcb: layout, footprints, components, componentsById,
    references, netlist, symbolUuids, footprintIds, pinNumbers,
    pcbNetNumbers, rootUuid: uuid() };
  const files = [
    { name: `${project}.kicad_sch`, contents: schematicFile(document, context) },
    { name: `${project}.kicad_pcb`, contents: boardFile(context) },
    { name: `${project}.kicad_pro`, contents: '{"meta":{"version":1}}\n' },
    { name: 'Citadela.kicad_sym', contents: symbolLibraryFile(components, pinNumbers) },
    { name: 'sym-lib-table', contents: '(sym_lib_table (lib (name "Citadela") (type "KiCad") (uri "${KIPRJMOD}/Citadela.kicad_sym") (options "") (descr "Citadela symbols")))\n' },
    { name: 'fp-lib-table', contents: '(fp_lib_table (lib (name "Citadela") (type "KiCad") (uri "${KIPRJMOD}/Citadela.pretty") (options "") (descr "Citadela provisional footprints")))\n' },
    ...[...localFootprints].map(([name, footprint]) => ({
      name: `Citadela.pretty/${name}.kicad_mod`,
      contents: footprintLibraryFile(name, footprint),
    })),
    { name: 'EXPORT_NOTES.md', contents: exportNotes(context, warnings) },
  ];
  return { filename: `${project}.zip`, bytes: zipFiles(files), files, warnings };
}
