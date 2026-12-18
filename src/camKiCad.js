import { anglePath, arcThrough, evenOddRings, gap, joinCopper, shapePath, strokePaths, unionSolid } from './camImportGeometry.js';
import { editableBoard } from './pcbNativeImport.js';

function readTree(source) {
  const root = [], stack = [root];
  for (const [token] of source.matchAll(/\(|\)|"(?:\\.|[^"\\])*"|[^\s()]+/g)) {
    if (token === '(') {
      const branch = [];
      stack.at(-1).push(branch);
      stack.push(branch);
      if (stack.length > 100) throw new Error('The KiCad file is too deeply nested.');
    } else if (token === ')') {
      if (stack.length === 1) throw new Error('Malformed KiCad board.');
      stack.pop();
    } else stack.at(-1).push(token.startsWith('"') ? token.slice(1, -1).replace(/\\(["\\])/g, '$1') : token);
  }
  if (stack.length !== 1 || root.length !== 1 || root[0]?.[0] !== 'kicad_pcb') throw new Error('Expected a KiCad .kicad_pcb board.');
  return root[0];
}

const children = (node, key) => (node || []).filter((child) => Array.isArray(child) && child[0] === key);
const part = (node, key) => children(node, key)[0];
const xy = ([, x, y] = []) => ({ x: Number(x), y: -Number(y) });
const points = (node) => children(part(node, 'pts'), 'xy').map(xy);
const copperLayer = (name) => /\.Cu$/.test(name);
const rotation = (node) => Number(part(node, 'at')?.[3] || 0);

function transform(point, center, degrees) {
  const angle = degrees * Math.PI / 180;
  return { x: center.x + point.x * Math.cos(angle) - point.y * Math.sin(angle),
    y: center.y + point.x * Math.sin(angle) + point.y * Math.cos(angle) };
}

function graphicPath(node) {
  const start = xy(part(node, 'start')), end = xy(part(node, 'end'));
  switch (node[0].slice(3)) {
    case 'line': return [start, end];
    case 'rect': return [start, { x: start.x, y: end.y }, end, { x: end.x, y: start.y }, start];
    case 'arc': {
      const mid = part(node, 'mid');
      if (mid) return arcThrough(start, xy(mid), end);
      const sweep = Number(part(node, 'angle')?.[1]) * -Math.PI / 180;
      if (!Number.isFinite(sweep)) return null;
      return anglePath(start, gap(start, end), Math.atan2(end.y - start.y, end.x - start.x), sweep);
    }
    case 'circle': {
      const center = xy(part(node, 'center'));
      return anglePath(center, gap(center, end));
    }
    case 'poly': {
      const vertices = points(node);
      return vertices.length >= 3 ? [...vertices, vertices[0]] : null;
    }
    default: return null;
  }
}

export function readKiCad(source, editable = false) {
  const tree = readTree(source);
  const board = { layers: [], outlinePaths: [], drills: [], warnings: [] };
  const native = editable && editableBoard(Number(part(part(tree, 'general'), 'thickness')?.[1]) || 1.6);
  if (native) board.editable = native;
  const nets = new Map(children(tree, 'net').map(([, id, name]) => [id, name]));
  const netOf = (node) => {
    const [, id, name] = part(node, 'net') || [];
    return name ?? nets.get(id) ?? id ?? '';
  };
  const names = (part(tree, 'layers') || []).filter(Array.isArray).map((definition) => definition[1]).filter(copperLayer);
  const layers = new Map(names.map((name) => [name, { solid: [], zones: [] }]));
  const problems = new Set();
  function add(name, rings, compound = false) {
    const layer = layers.get(name);
    if (!layer) return;
    if (compound) layer.zones.push(rings);
    else layer.solid.push(...rings);
  }
  function drill(center, definition, angle = 0) {
    const [, first, second, third] = definition;
    const oval = first === 'oval';
    const w = Number(oval ? second : first), h = oval ? Number(third) : w;
    const offset = part(definition, 'offset');
    if (offset) center = transform(xy(offset), center, angle);
    const diameter = Math.min(w, h);
    if (!(diameter > 0)) throw new Error('A KiCad hole has an invalid diameter.');
    const distance = Math.abs(w - h) / 2;
    const slot = oval && distance > .001 ? [1, -1].map((sign) => transform(
      { x: w > h ? sign * distance : 0, y: h > w ? sign * distance : 0 }, center, angle)) : undefined;
    const hole = { ...center, diameter, path: slot };
    board.drills.push(hole);
    return hole;
  }
  function graphic(node, center = { x: 0, y: 0 }, angle = 0) {
    const name = part(node, 'layer')?.[1];
    if (name !== 'Edge.Cuts' && !copperLayer(name)) return;
    const geometry = graphicPath(node);
    if (!geometry) {
      problems.add(`Unsupported ${node[0]} artwork on ${name}.`);
      return;
    }
    const path = geometry.map((point) => transform(point, center, angle));
    if (name === 'Edge.Cuts') board.outlinePaths.push(path);
    else {
      const width = Number(part(part(node, 'stroke'), 'width')?.[1] ?? part(node, 'width')?.[1] ?? 0);
      const fill = part(node, 'fill')?.[1];
      const rings = fill === 'solid' || fill === 'yes' ? [path] : [];
      if (width > 0) rings.push(...strokePaths([path], width));
      add(name, rings);
      if (native && rings.length) native.copper.push({ layer: name, rings: unionSolid(rings) });
    }
  }
  function footprint(node) {
    const center = xy(part(node, 'at')), angle = rotation(node);
    const title = children(node, 'property').find((entry) => entry[1] === 'Reference')?.[2]
      || children(node, 'fp_text').find((entry) => entry[1] === 'reference')?.[2];
    const model = { name: node[1], ref: title, origin: center, pads: [] };
    for (const pad of children(node, 'pad')) {
      const [, number, type, shape] = pad;
      const pos = transform(xy(part(pad, 'at')), center, angle);
      const degrees = rotation(pad);
      const [, w, h] = part(pad, 'size') || [];
      const drillData = part(pad, 'drill');
      const hole = drillData && drill(pos, drillData, degrees);
      const padLayers = part(pad, 'layers')?.slice(1) || [];
      const usedLayers = type === 'np_thru_hole' ? [] : padLayers.includes('*.Cu') ? names : padLayers.filter(copperLayer);
      const editablePad = { number, center: pos, layers: usedLayers, net: netOf(pad), rings: [], drill: hole };
      if (native && (usedLayers.length || hole)) model.pads.push(editablePad);
      if (!usedLayers.length) continue;
      if (!['circle', 'oval', 'rect', 'roundrect'].includes(shape) || part(pad, 'chamfer') || part(pad, 'padstack')) {
        problems.add(`Pad ${number || 'without number'} uses unsupported ${shape} or padstack geometry.`);
        continue;
      }
      const rounding = Number(part(pad, 'roundrect_rratio')?.[1] || 0) * Math.min(Number(w), Number(h));
      const path = shapePath(pos, Number(w), Number(h), shape, degrees, rounding);
      for (const name of usedLayers) add(name, [path]);
      if (native) editablePad.rings = [path];
    }
    if (native) native.footprints.push(model);
    for (const child of node) if (Array.isArray(child) && child[0].startsWith('fp_')) graphic(child, center, angle);
  }
  for (const node of tree.slice(1).filter(Array.isArray)) {
    const type = node[0], name = part(node, 'layer')?.[1];
    if (type === 'footprint' || type === 'module') footprint(node);
    else if (type === 'segment' || type === 'arc') {
      const start = xy(part(node, 'start')), end = xy(part(node, 'end'));
      const path = type === 'arc' ? arcThrough(start, xy(part(node, 'mid')), end) : [start, end];
      const width = Number(part(node, 'width')?.[1]);
      add(name, strokePaths([path], width));
      if (native) native.tracks.push({ layer: name, points: path, width, net: netOf(node) });
    } else if (type === 'via') {
      const center = xy(part(node, 'at'));
      const hole = drill(center, part(node, 'drill'));
      const [, first, last] = part(node, 'layers') || [];
      const start = names.indexOf(first), end = names.indexOf(last);
      if (start < 0 || end < 0 || part(node, 'padstack')) problems.add('A via uses an unsupported layer span or padstack.');
      else {
        const diameter = Number(part(node, 'size')?.[1]);
        const ring = shapePath(center, diameter, diameter, 'circle');
        const span = names.slice(Math.min(start, end), Math.max(start, end) + 1);
        for (const layer of span) add(layer, [ring]);
        if (native) native.vias.push({ ...center, diameter, drill: hole.diameter, layers: span, net: netOf(node) });
      }
    } else if (type === 'zone') {
      if (part(node, 'keepout') || part(node, 'rule_area')) continue;
      const filled = children(node, 'filled_polygon');
      if (!filled.length && part(node, 'fill')?.[1] === 'yes') problems.add('A copper zone is unfilled. Refill zones in KiCad and save the board.');
      for (const polygon of filled) {
        const layer = part(polygon, 'layer')?.[1] || name;
        if (layer) {
          const rings = evenOddRings([points(polygon)]);
          add(layer, rings, true);
          if (native) native.copper.push({ layer, rings, zone: true });
        }
        else problems.add('A filled zone has no copper layer.');
      }
    } else if (type.startsWith('gr_')) graphic(node);
    else if (type === 'dimension' && (copperLayer(name) || name === 'Edge.Cuts')) problems.add(`Unsupported dimension artwork on ${name}.`);
  }
  for (const [name, { solid, zones }] of layers) {
    const rings = zones.reduce((result, zone) => joinCopper(result, zone), unionSolid(solid));
    if (rings.length) board.layers.push({ name, side: name === 'F.Cu' ? 'top' : name === 'B.Cu' ? 'bottom' : 'inner', rings });
  }
  board.warnings = [...problems];
  board.incomplete = problems.size > 0;
  return board;
}
