import { getPcbFootprints, getPcbNets, normalizePcbLayout } from './pcbLayout.js';
import { normalizePcbFeatures } from './pcbFeatures.js';
import { findPcbRoute } from './pcbAutoRoute.js';
import { copperConflict, EPS, insideBoard, landingPoints, padDistance, pointSegmentDistance, segmentDistance,
  segmentsIntersect, sharedLandings, terminalKey as key } from './pcbRouteGeometry.js';

const DEFAULT_OPTIONS = Object.freeze({
  traceWidth: 0.5,
  traceColor: '#27a3a8',
  copperLayer: 'F.Cu',
  bendAngle: 45,
  gridSize: 0.5,
  clearance: 0.25,
  isolationWidth: 0.25,
  boardThickness: 1.6,
  solderMaskColor: '#157b78',
});
const MAX_TRACES = 2000;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const round = (value) => Math.round(value * 1000) / 1000;
const finite = (value, fallback) => Number.isFinite(Number(value)) ? Number(value) : fallback;
const color = (value, fallback) => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)
  ? value.toLowerCase() : fallback;
const canonicalRef = (ref) => ref?.viaId ? { viaId: ref.viaId } :
  ref?.junctionId ? { junctionId: ref.junctionId } : { componentId: ref.componentId, pinId: ref.pinId };
const same = (a, b) => Math.abs(a.x - b.x) < EPS && Math.abs(a.y - b.y) < EPS;
const point = (raw) => ({ x: round(Number(raw.x)), y: round(Number(raw.y)) });

export function normalizePcbOptions(input = {}) {
  const raw = input && typeof input === 'object' ? input : {};
  return {
    traceWidth: round(clamp(finite(raw.traceWidth, DEFAULT_OPTIONS.traceWidth), 0.15, 5)),
    traceColor: color(raw.traceColor, DEFAULT_OPTIONS.traceColor),
    copperLayer: raw.copperLayer === 'B.Cu' ? 'B.Cu' : 'F.Cu',
    bendAngle: raw.bendAngle === 90 ? 90 : 45,
    gridSize: round(clamp(finite(raw.gridSize, DEFAULT_OPTIONS.gridSize), 0.1, 5)),
    clearance: round(clamp(finite(raw.clearance, DEFAULT_OPTIONS.clearance), 0.1, 2)),
    isolationWidth: round(clamp(finite(raw.isolationWidth, DEFAULT_OPTIONS.isolationWidth), 0, 5)),
    fixedTraceIsolation: raw.fixedTraceIsolation === true,
    boardThickness: round(clamp(finite(raw.boardThickness, DEFAULT_OPTIONS.boardThickness), 0.6, 3.2)),
    solderMaskColor: color(raw.solderMaskColor, DEFAULT_OPTIONS.solderMaskColor),
  };
}

function padNets(document, pcb) {
  const byPin = new Map();
  const nets = getPcbNets(document, pcb);
  const byNetId = new Map(nets.map((net) => [net.id, net]));
  for (const net of nets) {
    for (const terminal of net.terminals) {
      if (Number.isFinite(terminal.x) && Number.isFinite(terminal.y)) {
        byPin.set(key(terminal), { netId: net.id, netName: net.name,
          x: terminal.x, y: terminal.y, layers: terminal.layers });
      }
    }
  }
  for (const via of pcb?.vias ?? []) {
    const net = byNetId.get(via.netId);
    if (net || pcb.native && !via.netId) byPin.set(key({ viaId: via.id }), { netId: net?.id || '',
      netName: net?.name || '', x: via.x, y: via.y, layers: via.layers });
  }
  for (const { id, x, y, netId, layer } of pcb?.junctions ?? []) {
    byPin.set(key({ junctionId: id }), { x, y, netId, layers: [layer] });
  }
  if (pcb.native && !document?.components?.length) {
    for (const footprint of getPcbFootprints(document, pcb)) for (const pad of footprint.pads) {
      if (!pad.netId && pad.layers?.length) byPin.set(key({ componentId: footprint.componentId, pinId: pad.pinId }),
        { x: pad.x, y: pad.y, netId: '', layers: pad.layers });
    }
  }
  return byPin;
}

function routeLeg(a, b, bendAngle) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (Math.abs(dx) < EPS || Math.abs(dy) < EPS ||
      bendAngle === 45 && Math.abs(Math.abs(dx) - Math.abs(dy)) <= .001 + EPS) return [a, b];
  if (bendAngle === 90) {
    return [a, Math.abs(dx) >= Math.abs(dy)
      ? { x: b.x, y: a.y } : { x: a.x, y: b.y }, b];
  }
  const diagonal = Math.min(Math.abs(dx), Math.abs(dy));
  return [a, { x: round(a.x + Math.sign(dx) * diagonal),
    y: round(a.y + Math.sign(dy) * diagonal) }, b];
}

function pathFor(start, end, waypoints, bendAngle) {
  const anchors = [start, ...waypoints, end];
  const path = [];
  for (let index = 1; index < anchors.length; index += 1) {
    for (const candidate of routeLeg(anchors[index - 1], anchors[index], bendAngle)) {
      if (!path.length || !same(path[path.length - 1], candidate)) path.push(point(candidate));
    }
  }
  return path;
}

function validRef(ref) {
  if (ref && typeof ref.viaId === 'string') return /^V[1-9][0-9]{0,5}$/.test(ref.viaId);
  if (ref && typeof ref.junctionId === 'string') return /^J[1-9][0-9]{0,5}$/.test(ref.junctionId);
  return ref && typeof ref.componentId === 'string' &&
    typeof ref.pinId === 'string' && ref.componentId.length <= 120 && ref.pinId.length <= 60;
}

/** Reconcile copper routes with schematic nets and moved footprint pads. */
export function normalizePcbRouting(document, pcb = document?.pcb) {
  const base = normalizePcbLayout(document, pcb);
  const features = normalizePcbFeatures(document, { ...pcb, board: base.board,
    placements: base.placements });
  const options = normalizePcbOptions(pcb?.options);
  if (base.native && Number.isFinite(pcb?.options?.boardThickness)) options.boardThickness = clamp(pcb.options.boardThickness, .05, 200);
  const junctions = base.native && Array.isArray(pcb?.junctions) ? pcb.junctions.slice(0, 40000).filter((entry) =>
    validRef({ junctionId: entry.id }) && Number.isFinite(entry.x) && Number.isFinite(entry.y) &&
    typeof entry.netId === 'string' && ['F.Cu', 'B.Cu'].includes(entry.layer)) : [];
  const byPin = padNets(document, { ...base, ...features, junctions });
  const seen = new Set();
  const traces = [];
  for (const raw of Array.isArray(pcb?.traces) ? pcb.traces.slice(0, base.native ? 20000 : MAX_TRACES) : []) {
    if (!raw || typeof raw.id !== 'string' || raw.id.length > 80 || !raw.id ||
        seen.has(raw.id) || !validRef(raw.from) || !validRef(raw.to) ||
        key(raw.from) === key(raw.to)) continue;
    const from = byPin.get(key(raw.from));
    const to = byPin.get(key(raw.to));
    if (!from || !to || from.netId !== to.netId) continue;
    const rawWaypoints = Array.isArray(raw.waypoints) ? raw.waypoints :
      Array.isArray(raw.points) ? raw.points.slice(1, -1) : [];
    const freeAngle = Boolean(base.native && raw.freeAngle);
    if (rawWaypoints.length > (freeAngle ? 200 : 60) || rawWaypoints.some((entry) =>
      !Number.isFinite(entry?.x) || !Number.isFinite(entry?.y) ||
      Math.abs(entry.x) > 1000 || Math.abs(entry.y) > 1000)) continue;
    const waypoints = rawWaypoints.map(point);
    const bendAngle = raw.bendAngle === 90 ? 90 : raw.bendAngle === 45 ? 45 : options.bendAngle;
    const trace = {
      id: raw.id, netId: from.netId,
      from: canonicalRef(raw.from),
      to: canonicalRef(raw.to),
      waypoints,
      points: freeAngle ? [point(from), ...waypoints, point(to)] : pathFor(from, to, waypoints, bendAngle),
      width: round(clamp(finite(raw.width, options.traceWidth), freeAngle ? .005 : .15, freeAngle ? 40 : 5)),
      isolation: round(clamp(finite(raw.isolation, options.isolationWidth), 0, 5)),
      color: color(raw.color, options.traceColor),
      layer: raw.layer === 'B.Cu' ? 'B.Cu' : 'F.Cu', bendAngle, ...(freeAngle && { freeAngle }),
    };
    if (trace.points.length < 2) continue;
    seen.add(trace.id);
    traces.push(trace);
  }
  return { ...base, ...features, options, traces, ...(base.native && { junctions }) };
}

function nextId(traces, limit = MAX_TRACES) {
  const used = new Set(traces.map((trace) => trace.id));
  for (let index = 1; index <= limit; index += 1) {
    if (!used.has(`T${index}`)) return `T${index}`;
  }
  throw new Error('The board has reached its trace limit.');
}

function routeIssue(document, pcb, traceId) {
  return validatePcbRouting(document, pcb).issues.find((issue) =>
    (issue.traceId === traceId || issue.otherTraceId === traceId) && ['outside-board', 'invalid-bend', 'short',
      'pad-clearance', 'hole-clearance', 'via-clearance', 'trace-overlap'].includes(issue.code));
}

export function routePcbPads(document, pcb, from, to, settings = {}) {
  const current = normalizePcbRouting(document, pcb);
  if (!validRef(from) || !validRef(to) || key(from) === key(to)) {
    throw new Error('Choose two different PCB pads.');
  }
  const byPin = padNets(document, current);
  const source = byPin.get(key(from));
  const target = byPin.get(key(to));
  if (!source || !target || source.netId !== target.netId) {
    throw new Error('Trace endpoints must belong to the same schematic net.');
  }
  const { traceWidth: width, copperLayer: layer, bendAngle } = normalizePcbOptions({
    ...current.options, traceWidth: settings.width ?? current.options.traceWidth,
    copperLayer: settings.layer ?? current.options.copperLayer, bendAngle: settings.bendAngle ?? current.options.bendAngle,
  });
  if ([source, target].some(({ layers }) => layers && !layers.includes(layer))) {
    throw new Error('Choose a copper layer available on both endpoints.');
  }
  let rawWaypoints = settings.waypoints ?? [];
  if (!Array.isArray(rawWaypoints) || rawWaypoints.length > 60 || rawWaypoints.some((entry) =>
    !Number.isFinite(entry?.x) || !Number.isFinite(entry?.y))) {
    throw new Error('Trace bends need valid board coordinates.');
  }
  if (!rawWaypoints.length && !settings.fixedPath) {
    rawWaypoints = findPcbRoute(document, current, from, to, source, target,
      { width, layer, bendAngle });
    if (!rawWaypoints) throw new Error('No clear trace route fits this layer. Move a part, use a via, or choose another layer.');
    if (rawWaypoints.length > 60) throw new Error('This route needs more than 60 bends. Use a via to split the route.');
  }
  const id = nextId(current.traces, current.native ? 20000 : MAX_TRACES);
  const result = normalizePcbRouting(document, { ...current, traces: [...current.traces, {
    id, from, to, waypoints: rawWaypoints,
    width,
    color: settings.color ?? current.options.traceColor,
    isolation: settings.isolation ?? current.options.isolationWidth,
    layer, bendAngle,
  }] });
  if (!result.traces.some((trace) => trace.id === id)) throw new Error('The trace needs a valid path between separate positions.');
  const issue = routeIssue(document, result, id);
  if (issue) throw new Error(issue.message);
  return result;
}

export function movePcbTraceVertex(document, pcb, traceId, pointIndex, x, y) {
  const current = normalizePcbRouting(document, pcb);
  const trace = current.traces.find((item) => item.id === traceId);
  const terminal = pointIndex === 0 ? trace?.from : pointIndex === trace?.points.length - 1 ? trace?.to : null;
  if (!trace || !Number.isInteger(pointIndex) || pointIndex < 0 ||
      pointIndex >= trace.points.length || terminal && !terminal.junctionId || !Number.isFinite(x) || !Number.isFinite(y)) {
    throw new Error('Select an interior trace bend to move.');
  }
  const next = { x: round(x), y: round(y) };
  const waypoints = trace.points.slice(1, -1);
  if (!terminal) waypoints[pointIndex - 1] = next;
  const junctions = current.junctions?.map((node) => node.id === terminal?.junctionId ? { ...node, ...next } : node);
  const result = normalizePcbRouting(document, { ...current,
    junctions,
    traces: current.traces.map((item) => item.id === traceId ?
      { ...item, waypoints } : item) });
  const issue = routeIssue(document, result, traceId);
  if (issue) throw new Error(issue.message);
  return result;
}

export function insertPcbTraceBend(document, pcb, traceId, coordinate) {
  const current = normalizePcbRouting(document, pcb);
  const trace = current.traces.find(({ id }) => id === traceId);
  if (!trace?.freeAngle || trace.waypoints.length >= 200) return current;
  const path = trace.points;
  let best = null;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i], dx = b.x - a.x, dy = b.y - a.y;
    const t = ((coordinate.x - a.x) * dx + (coordinate.y - a.y) * dy) / (dx * dx + dy * dy);
    if (!(t > .01 && t < .99)) continue;
    const point = { x: a.x + t * dx, y: a.y + t * dy };
    const gap = Math.hypot(point.x - coordinate.x, point.y - coordinate.y);
    if (!best || gap < best.gap) best = { point, gap, index: i - 1 };
  }
  if (!best) return current;
  const waypoints = [...trace.waypoints];
  waypoints.splice(best.index, 0, best.point);
  return normalizePcbRouting(document, { ...current, traces: current.traces.map((item) =>
    item.id === traceId ? { ...item, waypoints } : item) });
}

export function updatePcbTrace(document, pcb, traceId, changes) {
  const current = normalizePcbRouting(document, pcb);
  const trace = current.traces.find((item) => item.id === traceId);
  if (!trace) throw new Error('The selected trace is no longer on this board.');
  if (changes.width !== undefined && (!Number.isFinite(changes.width) ||
      changes.width < (trace.freeAngle ? .005 : .15) || changes.width > (trace.freeAngle ? 40 : 5))) {
    throw new Error(trace.freeAngle ? 'Trace width must be 0.005–40 mm.' : 'Trace width must be 0.15–5 mm.');
  }
  if (changes.color !== undefined && !/^#[0-9a-f]{6}$/i.test(changes.color)) {
    throw new Error('Choose a six-digit trace color.');
  }
  if (changes.layer !== undefined && !['F.Cu', 'B.Cu'].includes(changes.layer)) {
    throw new Error('Choose the top or bottom copper layer.');
  }
  if (changes.layer && changes.layer !== trace.layer) {
    const pins = padNets(document, current);
    if ([trace.from, trace.to].some((ref) => {
      const { layers } = pins.get(key(ref)) || {};
      return layers && !layers.includes(changes.layer);
    })) throw new Error('One or both endpoints are unavailable on that layer.');
  }
  if (changes.isolation !== undefined && (!Number.isFinite(changes.isolation) ||
      changes.isolation < 0 || changes.isolation > 5)) throw new Error('Trace isolation must be 0–5 mm.');
  const result = normalizePcbRouting(document, { ...current,
    traces: current.traces.map((item) => item.id === traceId ?
      { ...item, ...changes } : item) });
  const issue = routeIssue(document, result, traceId);
  if (issue) throw new Error(issue.message);
  return result;
}

export function removePcbTrace(document, pcb, traceId) {
  const current = normalizePcbRouting(document, pcb);
  return normalizePcbRouting(document, { ...current,
    traces: current.traces.filter((item) => item.id !== traceId) });
}

export function updatePcbOptions(document, pcb, changes) {
  const current = normalizePcbRouting(document, pcb);
  return normalizePcbRouting(document, { ...current,
    options: { ...current.options, ...changes } });
}

/** Connected copper groups for each net, including vias attached to a schematic terminal. */
export function getPcbConnectionGroups(document, current) {
  const result = [];
  for (const net of getPcbNets(document, current)) {
    const terminals = net.terminals.filter((item) => Number.isFinite(item.x) && Number.isFinite(item.y));
    if (terminals.length < 2) continue;
    const viaTerminals = current.vias.filter((via) => via.netId === net.id)
      .map((via) => ({ viaId: via.id, x: via.x, y: via.y }));
    const junctionTerminals = (current.junctions || []).filter((junction) => junction.netId === net.id)
      .map(({ id, x, y }) => ({ junctionId: id, x, y }));
    const parent = new Map([...terminals, ...viaTerminals, ...junctionTerminals].map((terminal) =>
      [key(terminal), key(terminal)]));
    const find = (value) => {
      if (!parent.has(value)) return null;
      const ancestor = parent.get(value);
      if (ancestor === value) return value;
      const root = find(ancestor);
      parent.set(value, root);
      return root;
    };
    const join = (a, b) => {
      const rootA = find(a), rootB = find(b);
      if (rootA && rootB && rootA !== rootB) parent.set(rootB, rootA);
    };
    const sharedPads = new Map();
    for (const terminal of terminals) {
      const location = JSON.stringify([terminal.componentId, terminal.x, terminal.y]);
      if (sharedPads.has(location)) join(key(terminal), sharedPads.get(location));
      else sharedPads.set(location, key(terminal));
    }
    for (const trace of current.traces.filter((item) => item.netId === net.id)) {
      join(key(trace.from), key(trace.to));
      for (const via of viaTerminals) {
        const fullVia = current.vias.find((item) => item.id === via.viaId);
        if (fullVia && traceSegments(trace).some(([a, b]) =>
          pointSegmentDistance(fullVia, a, b) <=
            fullVia.diameter / 2 + trace.width / 2 + EPS)) {
          join(key(trace.from), key(via));
        }
      }
    }
    const groups = new Map();
    for (const terminal of terminals) {
      const root = find(key(terminal));
      if (!groups.has(root)) groups.set(root, { pads: [], members: [] });
      groups.get(root).pads.push(terminal);
      groups.get(root).members.push(terminal);
    }
    for (const via of viaTerminals) groups.get(find(key(via)))?.members.push(via);
    if (groups.size > 1) result.push({ netId: net.id, netName: net.name, groups: [...groups.values()] });
  }
  return result;
}

/** Ratsnest guides between copper-connected groups; routed pairs disappear. */
export function getRemainingPcbAirwires(document, pcb = document?.pcb) {
  const current = normalizePcbRouting(document, pcb);
  const guides = [];
  for (const { netId, netName, groups } of getPcbConnectionGroups(document, current)) {
    const groupsLeft = [...groups];
    while (groupsLeft.length > 1) {
      let nearest = null;
      for (const [a, first] of groupsLeft.entries()) {
        for (let b = a + 1; b < groupsLeft.length; b += 1) {
          for (const from of first.pads) for (const to of groupsLeft[b].pads) {
            const distance = (from.x - to.x) ** 2 + (from.y - to.y) ** 2;
            if (!nearest || distance < nearest.distance) nearest = { from, to, distance, a, b };
          }
        }
      }
      if (!nearest) break;
      guides.push({ netId, netName, from: { ...nearest.from }, to: { ...nearest.to } });
      const [joined] = groupsLeft.splice(nearest.b, 1);
      groupsLeft[nearest.a] = { pads: [...groupsLeft[nearest.a].pads, ...joined.pads] };
    }
  }
  return guides;
}

function traceSegments(trace) {
  return trace.points.slice(1).map((end, index) => [trace.points[index], end]);
}

function traceConflicts(pcb, footprints) {
  const issues = [];
  const landings = landingPoints(footprints, pcb.vias, pcb.junctions);
  const tracks = pcb.traces.map((trace, order) => {
    const padding = trace.width / 2 + pcb.options.clearance / 2;
    const xs = trace.points.map(({ x }) => x), ys = trace.points.map(({ y }) => y);
    return { trace, order, segments: traceSegments(trace), minX: Math.min(...xs) - padding, maxX: Math.max(...xs) + padding,
      minY: Math.min(...ys) - padding, maxY: Math.max(...ys) + padding };
  });
  tracks.sort((a, b) => a.minX - b.minX);
  for (const [index, { trace: a, order: aOrder, segments: first, maxX, maxY, minY }] of tracks.entries()) {
    for (let next = index + 1; next < tracks.length; next += 1) {
      const { trace: b, order: bOrder, segments: second, minX: x, minY: bottom, maxY: top } = tracks[next];
      if (x > maxX) break;
      if (bottom > maxY || top < minY) continue;
      if (a.layer !== b.layer) continue;
      if (a.freeAngle && b.freeAngle && a.netId && a.netId === b.netId) continue;
      const clearance = (a.width + b.width) / 2 + pcb.options.clearance;
      const shared = sharedLandings(a, b, landings, pcb.options.clearance);
      if (!first.some(([p, q]) => second.some(([r, s]) => copperConflict(p, q, r, s, clearance, shared)))) continue;
      const [earlier, later] = aOrder < bOrder ? [a, b] : [b, a];
      issues.push({ first: Math.min(aOrder, bOrder), second: Math.max(aOrder, bOrder),
        issue: { code: a.netId === b.netId ? 'trace-overlap' : 'short', traceId: later.id, otherTraceId: earlier.id,
          message: `Traces ${earlier.id} and ${later.id} cross or violate clearance on ${a.layer}.` } });
    }
  }
  return issues.sort((a, b) => a.first - b.first || a.second - b.second).map(({ issue }) => issue);
}

export function newPcbTraceConflict(document, previous, next) {
  if (next.traces.length < 2) return null;
  const now = traceConflicts(next, getPcbFootprints(document, next));
  if (!now.length) return null;
  const pair = ({ traceId, otherTraceId }) => JSON.stringify([traceId, otherTraceId].sort());
  const before = new Set(traceConflicts(previous, getPcbFootprints(document, previous)).map(pair));
  return now.find((issue) => !before.has(pair(issue))) ?? null;
}

/** Planning DRC: checks board bounds, bend modes, pads and same-layer shorts. */
export function validatePcbRouting(document, pcb = document?.pcb) {
  const current = normalizePcbRouting(document, pcb);
  const issues = [];
  const footprints = getPcbFootprints(document, current);
  const pads = footprints.flatMap((footprint) =>
    footprint.pads.map((pad) => ({ ...pad, componentId: footprint.componentId })));
  const byPin = padNets(document, current);
  const boardEdges = [current.board.points, ...(current.board.cutouts || [])].flatMap((ring) =>
    ring.map((start, index) => [start, ring[(index + 1) % ring.length]]));
  const features = [
    ...current.vias.map((via) => ({ ...via, radius: via.diameter / 2,
      label: `Via ${via.id}` })),
    ...current.holes.map((hole) => ({ ...hole,
      radius: hole.diameter / 2 + (hole.plated ? .6 : 0),
      label: `Drill hole ${hole.id}` })),
  ];
  for (const [index, feature] of features.entries()) {
    const pad = pads.find((item) => Math.hypot(feature.x - item.x,
      feature.y - item.y) < feature.radius + item.diameter / 2 +
      current.options.clearance - EPS);
    if (pad) issues.push({ code: 'feature-clearance', featureId: feature.id,
      message: `${feature.label} is too close to pad ${pad.componentId}:${pad.pinId}.` });
    const other = features.slice(index + 1).find((item) =>
      Math.hypot(feature.x - item.x, feature.y - item.y) <
      feature.radius + item.radius + current.options.clearance - EPS);
    if (other) issues.push({ code: 'feature-clearance', featureId: feature.id,
      message: `${feature.label} is too close to ${other.label.toLowerCase()}.` });
  }
  for (const trace of current.traces) {
    const segments = traceSegments(trace);
    const clearance = trace.width / 2 + current.options.clearance;
    if (segments.some(([a, b]) => !insideBoard(current.board, a) ||
        !insideBoard(current.board, b) || !insideBoard(current.board,
          { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }) ||
        boardEdges.some(([c, d]) => segmentDistance(a, b, c, d) < clearance - EPS) ||
        current.board.shape === 'polygon' && boardEdges.some(([c, d]) =>
          segmentsIntersect(a, b, c, d) && !same(a, c) && !same(a, d) &&
          !same(b, c) && !same(b, d)))) {
      issues.push({ code: 'outside-board', traceId: trace.id,
        message: `Trace ${trace.id} leaves the board outline.` });
    }
    if (!trace.freeAngle && segments.some(([a, b]) => {
      const dx = Math.abs(b.x - a.x), dy = Math.abs(b.y - a.y);
      return dx > EPS && dy > EPS && (trace.bendAngle === 90 || Math.abs(dx - dy) > 0.002);
    })) issues.push({ code: 'invalid-bend', traceId: trace.id,
      message: `Trace ${trace.id} has a segment outside its ${trace.bendAngle}° routing mode.` });
    for (const pad of pads) {
      if (!pad.mechanical && pad.layers && !pad.layers.includes(trace.layer)) continue;
      if (trace.freeAngle && trace.netId && pad.netId === trace.netId) continue;
      if ([trace.from, trace.to].some((ref) => ref.componentId === pad.componentId &&
          [pad.pinId, ...(pad.aliases ?? [])].includes(ref.pinId))) continue;
      if (segments.some(([a, b]) => padDistance(pad, a, b) < clearance - EPS)) {
        const padNet = [pad.pinId, ...(pad.aliases ?? [])].map((pinId) => byPin.get(key({ componentId: pad.componentId, pinId }))?.netId).find(Boolean);
        const otherNet = padNet !== trace.netId;
        issues.push({ code: otherNet ? 'short' : 'pad-clearance', traceId: trace.id,
          message: otherNet ? `Trace ${trace.id} touches a pad on another net.` :
            `Trace ${trace.id} crosses an unrelated pad on its own net.` });
        break;
      }
    }
    for (const hole of current.holes) {
      if (segments.some(([a, b]) => pointSegmentDistance(hole, a, b) <
          clearance + hole.diameter / 2 + (hole.plated ? .6 : 0) - EPS)) {
        issues.push({ code: 'hole-clearance', traceId: trace.id,
          message: `Trace ${trace.id} is too close to drill hole ${hole.id}.` });
        break;
      }
    }
    for (const via of current.vias) {
      if (via.layers && !via.layers.includes(trace.layer)) continue;
      if (trace.freeAngle && trace.netId && via.netId === trace.netId) continue;
      if (trace.from.viaId === via.id || trace.to.viaId === via.id) continue;
      if (segments.some(([a, b]) => pointSegmentDistance(via, a, b) <
          clearance + via.diameter / 2 - EPS)) {
        issues.push({ code: 'via-clearance', traceId: trace.id,
          message: `Trace ${trace.id} is too close to via ${via.id}.` });
        break;
      }
    }
  }
  for (const issue of traceConflicts(current, footprints)) issues.push(issue);
  const remainingAirwires = getRemainingPcbAirwires(document, current).length;
  return { valid: !issues.length, manufacturingReady: false, issues, remainingAirwires };
}
