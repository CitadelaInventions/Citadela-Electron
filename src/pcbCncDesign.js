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
  if (geometry.isolation.length) items.push(item(`${prefix} isolation`, 'pocket', allRings(geometry.isolation), depth, true,
    { pcbRole: 'isolation', pcbThickness: thickness }));
  if (geometry.copper.length) items.push(item(`${prefix} copper reference`, 'path', allRings(geometry.copper), depth, false));
  items.push(item('PCB outline', 'outside', [board.points], thickness, false));
  const holes = new Map();
  for (const hole of [...footprints.flatMap(({ pads }) => pads), ...pcb.vias, ...pcb.holes]) {
    const diameter = Number((hole.drill ?? hole.diameter ?? .8).toFixed(3));
    if (diameter < .05 || hole.x < 0 || hole.y < 0 || hole.x > board.width || hole.y > board.height) continue;
    if (!holes.has(diameter)) holes.set(diameter, []);
    const positions = holes.get(diameter);
    if (!positions.some((path) => Math.hypot(path[0].x - hole.x, path[0].y - hole.y) < .001)) {
      positions.push([{ x: hole.x, y: hole.y }]);
    }
  }
  for (const [diameter, points] of holes) {
    items.push(item(`PCB drills · ${diameter} mm`, 'drill', points, thickness, false, { requiredDiameter: diameter }));
  }
  return { items, stock: { width: board.width, height: board.height, thickness } };
}
