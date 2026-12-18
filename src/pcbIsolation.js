import ClipperLib from 'clipper-lib';
import { getPcbFootprints } from './pcbLayout.js';
import { normalizePcbRouting } from './pcbRouting.js';

const UNIT = 1000;
const { ClipType, PolyType, PolyFillType, JoinType, EndType } = ClipperLib;
const integerPoint = ({ x, y }) => ({ X: Math.round(x * UNIT), Y: Math.round(y * UNIT) });
const mmPoint = ({ X, Y }) => ({ x: X / UNIT, y: Y / UNIT });

function disk(x, y, radius) {
  const steps = 48;
  return Array.from({ length: steps }, (_, index) => {
    const angle = index * 2 * Math.PI / steps;
    return integerPoint({ x: x + radius * Math.cos(angle), y: y + radius * Math.sin(angle) });
  });
}

function bufferTrace(points, radius) {
  const result = [];
  const offset = new ClipperLib.ClipperOffset(2, 0.008 * UNIT);
  offset.AddPath(points.map(integerPoint), JoinType.jtRound, EndType.etOpenRound);
  offset.Execute(result, radius * UNIT);
  return result;
}

function clip(subject, mask, operation, result = []) {
  if (!subject.length) return result;
  const clipper = new ClipperLib.Clipper();
  clipper.AddPaths(subject, PolyType.ptSubject, true);
  if (mask.length) clipper.AddPaths(mask, PolyType.ptClip, true);
  clipper.Execute(operation, result, PolyFillType.pftNonZero, PolyFillType.pftNonZero);
  return result;
}

function collectPolygons(tree) {
  const polygons = [];
  function visit(parent) {
    for (const outer of parent.Childs()) {
      polygons.push({ outer: outer.Contour().map(mmPoint),
        holes: outer.Childs().map((hole) => hole.Contour().map(mmPoint)) });
      for (const hole of outer.Childs()) visit(hole);
    }
  }
  visit(tree);
  return polygons;
}

export function getPcbLayerGeometry(pcb, footprints, layer) {
  const outline = [pcb.board.points.map(integerPoint)];
  if (!ClipperLib.Clipper.Orientation(outline[0])) outline[0].reverse();
  for (const cutout of pcb.native?.cutouts ?? []) {
    const ring = cutout.map(integerPoint);
    if (ClipperLib.Clipper.Orientation(ring)) ring.reverse();
    outline.push(ring);
  }
  const copper = [];
  const expanded = [];
  const drills = [];
  const endpointIsolation = new Map();
  const defaultIsolation = pcb.options?.isolationWidth ?? 0;
  const fixed = pcb.options?.fixedTraceIsolation === true;
  const refKey = (ref) => ref.viaId ? `via:${ref.viaId}` :
    ref.junctionId ? `junction:${ref.junctionId}` : `pad:${ref.componentId}:${ref.pinId}`;
  for (const trace of pcb.traces) {
    if (trace.layer !== layer) continue;
    const isolation = fixed ? defaultIsolation : trace.isolation;
    copper.push(...bufferTrace(trace.points, trace.width / 2));
    if (isolation > 0) expanded.push(...bufferTrace(trace.points, trace.width / 2 + isolation));
    for (const endpoint of [trace.from, trace.to].filter(Boolean)) {
      const key = refKey(endpoint);
      endpointIsolation.set(key, Math.max(endpointIsolation.get(key) ?? 0, isolation));
    }
  }
  function addRings(rings, isolation) {
    copper.push(...rings);
    if (isolation > 0) {
      const offset = new ClipperLib.ClipperOffset(2, .008 * UNIT), result = [];
      offset.AddPaths(rings, JoinType.jtRound, EndType.etClosedPolygon);
      offset.Execute(result, isolation * UNIT);
      expanded.push(...result);
    }
  }
  function addDrill(drill) {
    if (!drill || !(drill.diameter > 0)) return;
    if (drill.path?.length > 1) drills.push(...bufferTrace(drill.path, drill.diameter / 2));
    else drills.push(disk(drill.x, drill.y, drill.diameter / 2));
  }
  function addCopperDisk(x, y, radius, drill, isolation) {
    copper.push(disk(x, y, radius));
    if (drill > 0) drills.push(disk(x, y, drill));
    if (isolation > 0) expanded.push(disk(x, y, radius + isolation));
  }
  for (const { componentId, pads } of footprints) {
    for (const pad of pads) {
      const isolation = endpointIsolation.get(refKey({ componentId, pinId: pad.pinId })) ?? defaultIsolation;
      if (pad.layers) {
        addDrill(pad.drillGeometry);
        if (pad.layers.includes(layer)) addRings(pad.rings.map((path) => {
          const ring = path.map(integerPoint);
          return ClipperLib.Clipper.Orientation(ring) ? ring : ring.reverse();
        }), isolation);
      } else addCopperDisk(pad.x, pad.y, (pad.diameter ?? 2.2) / 2, (pad.drill ?? 0.8) / 2, isolation);
    }
  }
  for (const artwork of pcb.native?.copper ?? []) {
    if (artwork.layer === layer) addRings(artwork.rings.map((path) => path.map(integerPoint).reverse()), defaultIsolation);
  }
  for (const via of pcb.vias) {
    if (via.layers && !via.layers.includes(layer)) { addDrill({ ...via, diameter: via.drill }); continue; }
    addCopperDisk(via.x, via.y, via.diameter / 2, via.drill / 2,
      endpointIsolation.get(refKey({ viaId: via.id })) ?? defaultIsolation);
  }
  for (const hole of pcb.holes) {
    if (hole.plated) addCopperDisk(hole.x, hole.y, hole.diameter / 2 + 0.6, hole.diameter / 2, defaultIsolation);
    else addDrill(hole);
  }
  const copperInBoard = clip(copper, outline, ClipType.ctIntersection);
  const areaAroundTraces = clip(expanded, outline, ClipType.ctIntersection);
  return {
    copper: collectPolygons(clip(copperInBoard, drills, ClipType.ctDifference, new ClipperLib.PolyTree())),
    isolation: collectPolygons(clip(areaAroundTraces, [...copper, ...drills],
      ClipType.ctDifference, new ClipperLib.PolyTree())),
    drills: collectPolygons(clip(drills, outline, ClipType.ctIntersection, new ClipperLib.PolyTree())),
  };
}

function closedPath(points) {
  return `M${points.map(({ x, y }) => `${x} ${y}`).join('L')}Z`;
}

export function pcbPolygonPath(polygons) {
  return polygons.flatMap(({ outer, holes }) => [outer, ...holes]).map(closedPath).join('');
}

export function exportPcbSvg(document, pcb = document?.pcb) {
  const layout = normalizePcbRouting(document, pcb);
  const { board, options } = layout;
  const layer = options.copperLayer;
  const geometry = getPcbLayerGeometry(layout, getPcbFootprints(document, layout), layer);
  const suffix = layer === 'B.Cu' ? 'back' : 'front';
  return {
    filename: `Citadela-PCB-${suffix}.svg`,
    layer,
    contents: [
      '<?xml version="1.0" encoding="UTF-8"?>',
      `<svg xmlns="http://www.w3.org/2000/svg" width="${board.width}mm" height="${board.height}mm" viewBox="0 0 ${board.width} ${board.height}">`,
      `<title>Citadela PCB ${suffix} copper and isolation</title>`,
      `<g id="copper" fill="#955221" fill-rule="evenodd"><path d="${pcbPolygonPath(geometry.copper)}"/></g>`,
      `<g id="isolation" fill="#d9a14b" fill-rule="evenodd"><path d="${pcbPolygonPath(geometry.isolation)}"/></g>`,
      `<g id="drills" fill="none" stroke="#15406b" stroke-width="0.05"><path d="${pcbPolygonPath(geometry.drills)}"/></g>`,
      `<g id="board-outline" fill="none" stroke="#142a30" stroke-width="0.05"><path d="${closedPath(board.points)}"/></g>`,
      '</svg>',
    ].join('\n'),
  };
}
