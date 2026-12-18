import { unzipSync } from 'fflate';
import { gerberRole, readGerberBoard } from './camGerber.js';
import { readKiCad } from './camKiCad.js';
import { readEasyEdaPro, readEasyEdaStandard, readProArrays, readProLog, standardDocuments } from './camEasyEda.js';
import { chainOutlines, isolationRings, shapePath, strokePaths } from './camImportGeometry.js';

export const MAX_BOARD_INPUT = 64 * 1024 * 1024;
const supported = /\.(?:kicad_pcb|json|epcb[23]?|efoo[23]?|epro[23]?|epr[ju]|gbr|ger|gbx|pho|art|g[bt][lpos]|gko|gml|gm\d+|drl|xln|exc|tap|txt|boardoutline|rou|cnc|top|bot|oln)$/i;
const decoder = new TextDecoder();
const basename = (name) => name.split('/').at(-1);
const stem = (name) => basename(name).replace(/\.[^.]+$/, '');
const zip = (data) => data[0] === 0x50 && data[1] === 0x4b && data[2] === 0x03 && data[3] === 0x04;
const v3 = (source) => /^\s*\{"type"\s*:\s*"DOCHEAD"[^\n]*\|\|/m.test(source);

function extract({ name, data }) {
  if (!zip(data)) return [{ name, source: decoder.decode(data) }];
  let total = 0, count = 0;
  const files = unzipSync(data, { filter(entry) {
    if (!supported.test(entry.name) || entry.name.startsWith('__MACOSX/')) return false;
    total += entry.originalSize;
    count += 1;
    if (total > MAX_BOARD_INPUT || count > 256) throw new Error('This archive exceeds the PCB import size or file limit.');
    return true;
  } });
  return Object.entries(files).map(([name, data]) => ({ name, source: decoder.decode(data) }));
}

export function boardImportSources(inputs) {
  if (inputs.length > 256 || inputs.reduce((sum, { data }) => sum + data.byteLength, 0) > MAX_BOARD_INPUT) {
    throw new Error('Choose up to 256 files totaling 64 MB or less.');
  }
  const sources = [], errors = [], loose = [];
  function group(files, label) {
    const gerbers = [], proDocs = [], older = [], libs = new Map(), devices = new Map();
    const add = (name, read) => sources.push({ name, read });
    for (const file of files) {
      const { name, source } = file;
      try {
        if (/^\s*\(kicad_pcb\s/.test(source)) add(`KiCad · ${basename(name)}`, (editable) => readKiCad(source, editable));
        else if (v3(source)) proDocs.push(...readProLog(source));
        else if (/\.efoo$/i.test(name)) libs.set(stem(name), readProArrays(source));
        else if (/\.epcb[23]?$/i.test(name) && /^\s*\[/.test(source)) older.push(file);
        else if (/\.(json|eprj)$/i.test(name) && /^\s*[{[]/.test(source)) {
          const settings = JSON.parse(source);
          for (const [id, device] of Object.entries(settings.devices || {})) devices.set(id, device);
          for (const board of standardDocuments(settings, basename(name))) add(`EasyEDA Standard · ${board.name}`, (editable) => readEasyEdaStandard(board.data, editable));
        } else if (gerberRole(file)) gerbers.push(file);
      } catch (error) {
        errors.push(`${basename(name)}: ${error.message}`);
      }
    }
    for (const { meta, rows } of proDocs) {
      if (meta.docType === 'FOOTPRINT') libs.set(meta.uuid, rows);
      else if (meta.docType === 'DEVICE') {
        const attrs = Object.fromEntries(rows.filter((row) => row.type === 'ATTR').map(({ values }) => [values.key, values.value]));
        devices.set(meta.uuid, { attributes: attrs });
      }
    }
    const boards = proDocs.filter(({ meta }) => meta.docType === 'PCB');
    boards.forEach(({ meta, rows }, index) => add(`EasyEDA Pro · ${meta.title || (boards.length === 1 ? label : `${label} — board ${index + 1}`)}`,
      (editable) => readEasyEdaPro(rows, libs, devices, false, editable)));
    for (const { name, source } of older) add(`EasyEDA Pro · ${basename(name)}`, (editable) => readEasyEdaPro(readProArrays(source), libs, devices, true, editable));
    if (gerbers.length) add(`Gerber / drill · ${label}`, () => readGerberBoard(gerbers));
  }
  for (const file of inputs) {
    if (zip(file.data)) {
      try {
        group(extract(file), basename(file.name));
      } catch (error) { errors.push(`${basename(file.name)}: ${error.message}`); }
    } else loose.push(...extract(file));
  }
  if (loose.length) group(loose, loose.length === 1 ? basename(loose[0].name) : `${loose.length} files`);
  if (!sources.length) {
    throw new Error(errors[0] || 'No supported PCB data found. Choose a KiCad board, EasyEDA PCB or project, or Gerber and Excellon files. Other PCB editors can export a Gerber ZIP.');
  }
  return { sources, errors };
}

function bounds(board) {
  const box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  let count = 0;
  function include(path, margin = 0) {
    for (const { x, y } of path) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('The board contains invalid coordinates.');
      box.minX = Math.min(box.minX, x - margin);
      box.maxX = Math.max(box.maxX, x + margin);
      box.minY = Math.min(box.minY, y - margin);
      box.maxY = Math.max(box.maxY, y + margin);
      count += 1;
    }
  }
  for (const layer of board.layers) for (const path of layer.rings) include(path);
  for (const path of board.outlinePaths) include(path);
  for (const drill of board.drills) {
    if (!(drill.diameter > 0) || drill.diameter > 2000) throw new Error('Invalid drill diameter in the imported board.');
    include(drill.path || [drill], drill.diameter / 2);
  }
  if (count > 300000) throw new Error('This board has too much geometry for the CNC Designer. Import smaller Gerber layer sets.');
  return count ? box : null;
}

export function prepareBoardImport(board) {
  const box = bounds(board);
  if (!box) throw new Error(board.warnings.join(' ') || 'No visible copper, board outline or drill geometry was found.');
  const outline = chainOutlines(board.outlinePaths);
  const warnings = [...board.warnings];
  if (outline.open.length) warnings.push('Some board edges are open. Those edges appear as reference paths.');
  if (!outline.closed.length) warnings.push('No closed board outline was found. The stock uses the imported geometry bounds.');
  if (board.incomplete) warnings.push('Review the imported objects. Automatic isolation is available when the source has complete copper geometry.');
  const width = Math.max(.001, box.maxX - box.minX), height = Math.max(.001, box.maxY - box.minY);
  if (Math.max(width, height) > 2000) throw new Error('The imported PCB exceeds the 2,000 mm CNC workspace.');
  return { ...board, outline, box, width, height, warnings };
}

export function importedBoardDesign(board, { layerIndex = 0, mirror = false, isolation = .55, depth = .12, thickness = 1.6 } = {}) {
  const layer = board.layers[layerIndex];
  const width = Math.min(2000, Math.max(5, board.width + 2 * isolation));
  const height = Math.min(2000, Math.max(5, board.height + 2 * isolation));
  const shift = { x: (width - board.width) / 2, y: (height - board.height) / 2 };
  const normal = ({ x, y }) => ({
    x: (shift.x + (mirror ? board.box.maxX - x : x - board.box.minX)) / width,
    y: 1 - (shift.y + y - board.box.minY) / height,
  });
  const items = [];
  function add(name, operation, paths, cut, extra) {
    if (!paths.length) return;
    items.push({ name, operation, type: 'pcb', pcbImport: true, x: width / 2, y: height / 2, width, height, rotation: 0,
      enabled: false, depth: cut, tabs: false, tabCount: 2, tabWidth: 3, tabHeight: Math.min(.25, cut / 2),
      art: { width, height, layers: [{ fraction: 1, paths: paths.map((path) => path.map(normal)) }] }, ...extra });
  }
  if (layer && !board.incomplete && !['unknown', 'inner'].includes(layer.side)) {
    const holes = board.drills.flatMap((drill) => drill.path ? strokePaths([drill.path], drill.diameter)
      : [shapePath(drill, drill.diameter, drill.diameter, 'circle')]);
    add(`${layer.name} isolation`, 'pocket', isolationRings(layer.rings, board.outline.open.length ? [] : board.outline.closed, holes, isolation),
      depth, { enabled: true, pcbRole: 'isolation', pcbThickness: thickness });
  }
  if (layer) add(`${layer.name} copper reference`, 'path', layer.rings, depth, { referenceOnly: true, pcbRole: 'copper' });
  add('Board outline', 'outside', board.outline.closed, thickness, { referenceOnly: Boolean(board.incomplete || board.outline.open.length) });
  add('Open board edges', 'path', board.outline.open, thickness, { openGeometry: true, referenceOnly: true });
  const groups = new Map();
  for (const drill of board.drills) {
    const diameter = Number(drill.diameter.toFixed(3));
    const key = `${drill.path ? 'slot' : 'drill'}|${diameter < .01 ? drill.diameter : diameter}`;
    if (!groups.has(key)) groups.set(key, { paths: [], keys: new Set() });
    const { paths, keys } = groups.get(key);
    const path = drill.path || [drill];
    const signature = path.map(({ x, y }) => `${x.toFixed(4)},${y.toFixed(4)}`).join(':');
    if (!keys.has(signature)) paths.push(path);
    keys.add(signature);
  }
  for (const [key, { paths }] of groups) {
    const [type, size] = key.split('|');
    const slot = type === 'slot';
    add(`${slot ? 'Routed slots' : 'Drills'} · ${size} mm`, slot ? 'path' : 'drill', paths, thickness,
      { openGeometry: slot, requiredDiameter: Number(size), referenceOnly: Boolean(board.incomplete) });
  }
  return { items, stock: { width: Number(width.toFixed(4)), height: Number(height.toFixed(4)), thickness } };
}
