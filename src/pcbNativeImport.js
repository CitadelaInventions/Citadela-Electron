import { chainOutlines, gap } from './camImportGeometry.js';
import { pointSegmentDistance } from './pcbRouteGeometry.js';

export const editableBoard = (thickness = 1.6) => ({
  footprints: [], tracks: [], vias: [], holes: [], copper: [], thickness,
});
export const outerSide = (layer) => ['F.Cu', 'B.Cu'].includes(layer);
export const easyLayer = (id) => id === 1 ? 'F.Cu' : id === 2 ? 'B.Cu' : '';
const round = (n) => Math.round(n * 10000) / 10000;
const pathBounds = (path) => path.reduce((box, { x, y }) => ({
  left: Math.min(box.left, x), right: Math.max(box.right, x),
  bottom: Math.min(box.bottom, y), top: Math.max(box.top, y),
}), { left: Infinity, right: -Infinity, bottom: Infinity, top: -Infinity });
const totalArea = (path) => Math.abs(path.reduce((sum, p, i) => {
  const q = path[(i + 1) % path.length];
  return sum + p.x * q.y - q.x * p.y;
}, 0));
const suffix = (name) => String(name || '').slice(0, 100);
const netName = (net) => String(net ?? '').slice(0, 160);
const same = (a, b) => gap(a, b) < .006;

/** Source geometry is in millimetres with Y up. Editor coordinates increase downward. */
export function createEditablePcb(board, title) {
  const source = board.editable;
  if (!source) throw new Error('Choose a native KiCad or EasyEDA board to edit footprints and traces.');
  const { closed, open } = chainOutlines(board.outlinePaths);
  const [outline, ...cutouts] = closed.sort((a, b) => totalArea(b) - totalArea(a));
  const geometry = source.footprints.flatMap(({ pads, origin }) => [origin, ...pads.flatMap(({ center, rings }) => [center, ...rings.flat()])]);
  const box = pathBounds(outline || [...geometry, ...source.tracks.flatMap(({ points }) => points),
    ...source.vias, ...source.holes, ...source.copper.flatMap(({ rings }) => rings.flat()), ...open.flat()]);
  if (!Number.isFinite(box.left + box.top)) throw new Error('The board contains no editable PCB geometry.');
  const margin = outline ? 0 : 2;
  const width = Math.max(.1, round(box.right - box.left + margin * 2));
  const height = Math.max(.1, round(box.top - box.bottom + margin * 2));
  if (width > 500 || height > 500) throw new Error('The PCB editor supports boards up to 500 × 500 mm.');
  if (source.tracks.length > 20000 || source.footprints.length > 3000 || source.vias.length > 20000) {
    throw new Error('This PCB exceeds the editable board size limit.');
  }
  const point = ({ x, y }) => ({ x: round(x - box.left + margin), y: round(box.top - y + margin) });
  const warnings = [...board.warnings];
  if (!outline) warnings.push('No closed board outline was found. A stock rectangle surrounds the imported geometry.');
  if (open.length && outline) warnings.push('The source has open board edges.');
  const netIds = new Map();
  function net(value) {
    const name = netName(value);
    if (!name || name === '0') return '';
    if (!netIds.has(name)) netIds.set(name, `N${netIds.size + 1}`);
    return netIds.get(name);
  }
  const parts = [], placements = [], ports = new Map();
  const key = (layer, net, { x, y }) => `${layer}/${net}/${Math.round(x * 1000)}/${Math.round(y * 1000)}`;
  function register(layers, id, coordinate, ref) {
    for (const layer of layers) if (outerSide(layer)) ports.set(key(layer, id, coordinate), ref);
  }
  for (const [index, footprint] of source.footprints.entries()) {
    const id = `PCB-${index + 1}`, pads = [];
    const size = pathBounds(footprint.pads.flatMap((pad) => [pad.center, ...pad.rings.flat()]));
    const center = Number.isFinite(size.left) ? { x: (size.left + size.right) / 2, y: (size.bottom + size.top) / 2 } : footprint.origin;
    const pivot = point(center);
    const local = (p) => {
      const { x, y } = point(p);
      return { x: round(x - pivot.x), y: round(y - pivot.y) };
    };
    for (const [index, raw] of footprint.pads.entries()) {
      const pinId = `p${index + 1}`, ref = { componentId: id, pinId }, netId = net(raw.net);
      const drill = raw.drill ? { ...local(raw.drill), diameter: raw.drill.diameter,
        ...(raw.drill.path && { path: raw.drill.path.map(local) }) } : null;
      const layers = raw.layers.filter(outerSide);
      if (raw.rings.length) register(layers, netId, point(raw.center), ref);
      pads.push({ pinId, number: suffix(raw.number || index + 1), ...local(raw.center), layers, netId, drill,
        rings: raw.rings.map((ring) => ring.map(local)) });
    }
    parts.push({ id, ref: suffix(footprint.ref || `P${index + 1}`), name: suffix(footprint.name || 'Imported footprint'),
      width: Number.isFinite(size.left) ? Math.max(.7, size.right - size.left) : 2,
      height: Number.isFinite(size.bottom) ? Math.max(.7, size.top - size.bottom) : 2, pads });
    placements.push({ componentId: id, ...pivot, rotation: 0, footprintId: null });
  }
  const vias = source.vias.map((via, i) => {
    const id = `V${i + 1}`, p = point(via), netId = net(via.net);
    const layers = via.layers.filter(outerSide);
    register(layers, netId, p, { viaId: id });
    return { id, ...p, netId: netId || null, diameter: via.diameter, drill: via.drill, layers };
  });
  const junctions = [];
  function endpoint(layer, netId, coordinate) {
    const positionKey = key(layer, netId, coordinate);
    if (ports.has(positionKey)) return ports.get(positionKey);
    const id = `J${junctions.length + 1}`, ref = { junctionId: id };
    junctions.push({ id, ...coordinate, layer, netId });
    ports.set(positionKey, ref);
    return ref;
  }
  const tracks = source.tracks.filter(({ layer, points, width }) => outerSide(layer) && points.length >= 2 && width > 0)
    .map((track) => ({ ...track, points: track.points.map(point), netId: net(track.net) }));
  const endpoints = new Map(), traces = [];
  for (const { layer, netId, points } of tracks) {
    const id = `${layer}/${netId}`;
    if (!endpoints.has(id)) endpoints.set(id, new Map());
    const group = endpoints.get(id);
    for (const entry of [points[0], points.at(-1)]) group.set(key(layer, netId, entry), entry);
  }
  for (const { layer, netId, points, width } of tracks) {
    const candidates = endpoints.get(`${layer}/${netId}`);
    let path = [points[0]];
    function finish() {
      if (path.length > 1 && !same(path[0], path.at(-1))) {
        traces.push({ id: `T${traces.length + 1}`, layer, width, netId, freeAngle: true, waypoints: path.slice(1, -1),
          from: endpoint(layer, netId, path[0]), to: endpoint(layer, netId, path.at(-1)) });
      }
      path = [path.at(-1)];
    }
    for (const [index, b] of points.slice(1).entries()) {
      const a = points[index];
      if (same(a, b)) continue;
      const split = [...candidates.values()].filter((p) => !same(a, p) && !same(b, p) && pointSegmentDistance(p, a, b) < .003);
      for (const p of split.sort((u, v) => gap(u, a) - gap(v, a))) { path.push(p); finish(); }
      path.push(b);
      if (path.length >= 200 || candidates.has(key(layer, netId, b))) finish();
    }
    finish();
  }
  const copper = source.copper.filter(({ layer }) => outerSide(layer))
    .map(({ layer, rings }) => ({ layer, rings: rings.map((ring) => ring.map(point)) }));
  if (source.copper.some(({ zone, layer }) => zone && outerSide(layer))) {
    warnings.push('Filled copper zones are imported as fixed geometry. Refill zones in the source CAD after changing their connections.');
  }
  if (source.tracks.some(({ layer }) => !outerSide(layer))) warnings.push('Inner copper layers remain in the source CAD project.');
  const holes = source.holes.map((hole, index) => ({ id: `H${index + 1}`, ...point(hole), diameter: hole.diameter,
    plated: Boolean(hole.plated), ...(hole.path && { path: hole.path.map(point) }) }));
  const nets = [...netIds].map(([name, id]) => ({ name, id }));
  return { title: suffix(title), components: [], wires: [],
    pcb: {
      board: outline ? { shape: 'polygon', points: outline.map(point), width, height } : { shape: 'rectangle', width, height },
      placements, traces, vias, holes, junctions, options: { boardThickness: source.thickness },
      native: { parts, nets, copper, cutouts: cutouts.map((path) => path.map(point)), warnings,
        incomplete: Boolean(board.incomplete || open.length), fixedZones: source.copper.some(({ zone, layer }) => zone && outerSide(layer)) },
    } };
}
