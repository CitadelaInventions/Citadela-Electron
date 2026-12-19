import { getPcbFootprints, getPcbNets } from './pcbLayout.js';
import { getPcbLayerGeometry } from './pcbIsolation.js';
import { normalizePcbRouting } from './pcbRouting.js';

function pcbBrowser(document, pcb, footprints, layer, normalized) {
  const netList = getPcbNets(document, pcb);
  const nets = new Map(netList.map(({ id, name }) => [id, name]));
  const groups = new Map();
  function add(net, id, label, paths, closed = false) {
    const key = net || 'unassigned';
    if (!groups.has(key)) groups.set(key, { id: key, name: nets.get(key) || 'Other PCB parts', parts: [] });
    groups.get(key).parts.push({ id: `pcb:${id}`, name: label, closed, paths: paths.map((path) => path.map(normalized)) });
  }
  function roundShape({ x, y }, diameter) {
    return Array.from({ length: 20 }, (_, i) => {
      const angle = i * 2 * Math.PI / 20;
      return { x: x + Math.cos(angle) * diameter / 2, y: y + Math.sin(angle) * diameter / 2 };
    });
  }
  for (const trace of pcb.traces) {
    if (trace.layer === layer) add(trace.netId, `trace:${trace.id}`, `Trace ${trace.id} · ${trace.width} mm`, [trace.points]);
  }
  for (const via of pcb.vias) {
    if (!via.layers || via.layers.includes(layer)) add(via.netId, `via:${via.id}`, `Via ${via.id} · Ø ${via.drill} mm`, [roundShape(via, via.diameter)], true);
  }
  const pinNets = new Map();
  for (const net of netList) for (const terminal of net.terminals) {
    pinNets.set(`${terminal.componentId}:${terminal.pinId}`, net.id);
  }
  for (const part of footprints) for (const pad of part.pads) {
    if (pad.layers && !pad.layers.includes(layer)) continue;
    const key = `${part.componentId}:${pad.pinId}`;
    add(pinNets.get(key), `pad:${key}`, `${part.reference || part.componentId} · Pad ${pad.number}`,
      pad.rings?.length ? pad.rings : [roundShape(pad, pad.diameter)], true);
  }
  for (const hole of pcb.holes) add('', `hole:${hole.id}`, `Hole ${hole.id} · Ø ${hole.diameter} mm`,
    hole.path ? [hole.path] : [roundShape(hole, hole.diameter)], !hole.path);
  return [...groups.values()].sort((a, b) => Number(a.id === 'unassigned') - Number(b.id === 'unassigned') || a.name.localeCompare(b.name));
}

export function createPcbCncDesign(document, { mirrorBack, depth }) {
  const pcb = normalizePcbRouting(document);
  const { board, options } = pcb;
  const layer = options.copperLayer;
  const back = layer === 'B.Cu';
  const prefix = back ? 'PCB back' : 'PCB front';
  const thickness = options.boardThickness;
  const referenceOnly = Boolean(pcb.native?.incomplete || pcb.native?.fixedZones);
  const footprints = getPcbFootprints(document, pcb);
  const geometry = getPcbLayerGeometry(pcb, footprints, layer);
  const normalized = ({ x, y }) => ({
    x: (back && mirrorBack ? board.width - x : x) / board.width, y: y / board.height,
  });
  const allRings = (polygons) => polygons.flatMap(({ outer, holes }) => [outer, ...holes]);
  function item(name, operation, paths, cut, enabled, extra = {}) {
    return {
      name, operation, enabled, width: board.width, height: board.height, depth: cut,
      x: board.width / 2, y: board.height / 2, type: 'pcb', rotation: 0, pcbImport: true,
      tabs: false, tabCount: 2, tabWidth: 3, tabHeight: Math.min(.3, cut / 2),
      art: { width: board.width, height: board.height, layers: [{ fraction: 1,
        paths: paths.map((path) => path.map(normalized)) }] },
      ...extra,
    };
  }
  const items = [];
  if (geometry.isolation.length) items.push(item(`${prefix} isolation`, 'pocket', allRings(geometry.isolation), depth, !referenceOnly,
    { pcbRole: 'isolation', pcbThickness: thickness, referenceOnly }));
  if (geometry.copper.length) items.push(item(`${prefix} copper reference`, 'path', allRings(geometry.copper), depth, false, { referenceOnly: true }));
  items.push(item('PCB outline', 'outside', [board.points, ...(pcb.native?.cutouts || [])], thickness, false,
    { referenceOnly: Boolean(pcb.native?.incomplete) }));
  const holes = new Map();
  const slots = new Map();
  const pads = footprints.flatMap(({ pads }) => pads.flatMap((pad) => pad.layers ? pad.drillGeometry || [] : pad));
  for (const hole of [...pads, ...pcb.vias, ...pcb.holes]) {
    const diameter = Number((hole.drill ?? hole.diameter ?? .8).toFixed(3));
    if (diameter < .05 || hole.x < 0 || hole.y < 0 || hole.x > board.width || hole.y > board.height) continue;
    const slot = hole.path?.length > 1;
    const group = slot ? slots : holes;
    if (!group.has(diameter)) group.set(diameter, []);
    const positions = group.get(diameter);
    if (!positions.some((path) => Math.hypot(path[0].x - hole.x, path[0].y - hole.y) < .001)) {
      positions.push(slot ? hole.path : [{ x: hole.x, y: hole.y }]);
    }
  }
  for (const [diameter, points] of holes) {
    items.push(item(`PCB drills · ${diameter} mm`, 'drill', points, thickness, false, { requiredDiameter: diameter }));
  }
  for (const [diameter, paths] of slots) {
    items.push(item(`PCB slots · ${diameter} mm`, 'path', paths, thickness, false,
      { requiredDiameter: diameter, openGeometry: true }));
  }
  return { items, stock: { width: board.width, height: board.height, thickness },
    browser: pcbBrowser(document, pcb, footprints, layer, normalized),
    notice: referenceOnly ? 'PCB imported. Copper isolation is for reference until the source geometry and fills are verified.' : undefined };
}
