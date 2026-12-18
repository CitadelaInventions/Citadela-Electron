import { getPcbFootprints } from './pcbLayout.js';
import { getPcbLayerGeometry } from './pcbIsolation.js';
import { normalizePcbRouting } from './pcbRouting.js';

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
    notice: referenceOnly ? 'PCB imported. Copper isolation is for reference until the source geometry and fills are verified.' : undefined };
}
