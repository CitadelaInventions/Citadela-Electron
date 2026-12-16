import { getPcbFootprints, getPcbNets, normalizePcbLayout } from './pcbLayout.js';
import { normalizePcbFeatures } from './pcbFeatures.js';
import { findPcbRoute } from './pcbAutoRoute.js';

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
const EPS = 1e-5;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const round = (value) => Math.round(value * 1000) / 1000;
const finite = (value, fallback) => Number.isFinite(Number(value)) ? Number(value) : fallback;
const color = (value, fallback) => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)
  ? value.toLowerCase() : fallback;
const key = (ref) => ref?.viaId ? `via\u0000${ref.viaId}` :
  `${ref?.componentId ?? ''}\u0000${ref?.pinId ?? ''}`;
const canonicalRef = (ref) => ref?.viaId ? { viaId: ref.viaId } :
  { componentId: ref.componentId, pinId: ref.pinId };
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
          x: terminal.x, y: terminal.y });
      }
    }
  }
  for (const via of pcb?.vias ?? []) {
    const net = byNetId.get(via.netId);
    if (net) byPin.set(key({ viaId: via.id }), { netId: net.id,
      netName: net.name, x: via.x, y: via.y });
  }
  return byPin;
}

function routeLeg(a, b, bendAngle) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (Math.abs(dx) < EPS || Math.abs(dy) < EPS ||
      bendAngle === 45 && Math.abs(Math.abs(dx) - Math.abs(dy)) < EPS) return [a, b];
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
  return ref && typeof ref.componentId === 'string' &&
    typeof ref.pinId === 'string' && ref.componentId.length <= 120 && ref.pinId.length <= 60;
}

/** Reconcile copper routes with schematic nets and moved footprint pads. */
export function normalizePcbRouting(document, pcb = document?.pcb) {
  const base = normalizePcbLayout(document, pcb);
  const features = normalizePcbFeatures(document, { ...pcb, board: base.board,
    placements: base.placements });
  const options = normalizePcbOptions(pcb?.options);
  const byPin = padNets(document, { ...base, ...features });
  const seen = new Set();
  const traces = [];
  for (const raw of Array.isArray(pcb?.traces) ? pcb.traces.slice(0, MAX_TRACES) : []) {
    if (!raw || typeof raw.id !== 'string' || raw.id.length > 80 || !raw.id ||
        seen.has(raw.id) || !validRef(raw.from) || !validRef(raw.to) ||
        key(raw.from) === key(raw.to)) continue;
    const from = byPin.get(key(raw.from));
    const to = byPin.get(key(raw.to));
    if (!from || !to || from.netId !== to.netId) continue;
    const rawWaypoints = Array.isArray(raw.waypoints) ? raw.waypoints :
      Array.isArray(raw.points) ? raw.points.slice(1, -1) : [];
    if (rawWaypoints.length > 60 || rawWaypoints.some((entry) =>
      !Number.isFinite(entry?.x) || !Number.isFinite(entry?.y) ||
      Math.abs(entry.x) > 1000 || Math.abs(entry.y) > 1000)) continue;
    const waypoints = rawWaypoints.map(point);
    const bendAngle = raw.bendAngle === 90 ? 90 : raw.bendAngle === 45 ? 45 : options.bendAngle;
    const trace = {
      id: raw.id, netId: from.netId,
      from: canonicalRef(raw.from),
      to: canonicalRef(raw.to),
      waypoints,
      points: pathFor(from, to, waypoints, bendAngle),
      width: round(clamp(finite(raw.width, options.traceWidth), 0.15, 5)),
      isolation: round(clamp(finite(raw.isolation, options.isolationWidth), 0, 5)),
      color: color(raw.color, options.traceColor),
      layer: raw.layer === 'B.Cu' ? 'B.Cu' : 'F.Cu', bendAngle,
    };
    if (trace.points.length < 2) continue;
    seen.add(trace.id);
    traces.push(trace);
  }
  return { ...base, ...features, options, traces };
}

function nextId(traces) {
  const used = new Set(traces.map((trace) => trace.id));
  for (let index = 1; index <= MAX_TRACES; index += 1) {
    if (!used.has(`T${index}`)) return `T${index}`;
  }
  throw new Error('The board has reached its trace limit.');
}

function routeIssue(document, pcb, traceId) {
  return validatePcbRouting(document, pcb).issues.find((issue) =>
    issue.traceId === traceId && ['outside-board', 'invalid-bend', 'short',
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
  let rawWaypoints = settings.waypoints ?? [];
  if (!Array.isArray(rawWaypoints) || rawWaypoints.length > 60 || rawWaypoints.some((entry) =>
    !Number.isFinite(entry?.x) || !Number.isFinite(entry?.y))) {
    throw new Error('Trace bends need valid board coordinates.');
  }
  if (!rawWaypoints.length) {
    rawWaypoints = findPcbRoute(document, current, from, to, source, target,
      { width: settings.width ?? current.options.traceWidth,
        layer: settings.layer ?? current.options.copperLayer,
        bendAngle: settings.bendAngle ?? current.options.bendAngle });
    if (!rawWaypoints) throw new Error('No clear trace route fits this layer. Move a part, use a via, or choose another layer.');
  }
  const id = nextId(current.traces);
  const result = normalizePcbRouting(document, { ...current, traces: [...current.traces, {
    id, from, to, waypoints: rawWaypoints,
    width: settings.width ?? current.options.traceWidth,
    color: settings.color ?? current.options.traceColor,
    isolation: settings.isolation ?? current.options.isolationWidth,
    layer: settings.layer ?? current.options.copperLayer,
    bendAngle: settings.bendAngle ?? current.options.bendAngle,
  }] });
  const issue = routeIssue(document, result, id);
  if (issue) throw new Error(issue.message);
  return result;
}

export function movePcbTraceVertex(document, pcb, traceId, pointIndex, x, y) {
  const current = normalizePcbRouting(document, pcb);
  const trace = current.traces.find((item) => item.id === traceId);
  if (!trace || !Number.isInteger(pointIndex) || pointIndex <= 0 ||
      pointIndex >= trace.points.length - 1 || !Number.isFinite(x) || !Number.isFinite(y)) {
    throw new Error('Select an interior trace bend to move.');
  }
  const waypoints = trace.points.slice(1, -1);
  waypoints[pointIndex - 1] = { x: round(x), y: round(y) };
  const result = normalizePcbRouting(document, { ...current,
    traces: current.traces.map((item) => item.id === traceId ?
      { ...item, waypoints } : item) });
  const issue = routeIssue(document, result, traceId);
  if (issue) throw new Error(issue.message);
  return result;
}

export function updatePcbTrace(document, pcb, traceId, changes) {
  const current = normalizePcbRouting(document, pcb);
  const trace = current.traces.find((item) => item.id === traceId);
  if (!trace) throw new Error('The selected trace is no longer on this board.');
  if (changes.width !== undefined && (!Number.isFinite(changes.width) ||
      changes.width < 0.15 || changes.width > 5)) throw new Error('Trace width must be 0.15–5 mm.');
  if (changes.color !== undefined && !/^#[0-9a-f]{6}$/i.test(changes.color)) {
    throw new Error('Choose a six-digit trace color.');
  }
  if (changes.layer !== undefined && !['F.Cu', 'B.Cu'].includes(changes.layer)) {
    throw new Error('Choose the top or bottom copper layer.');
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

/** Ratsnest guides between copper-connected groups; routed pairs disappear. */
export function getRemainingPcbAirwires(document, pcb = document?.pcb) {
  const current = normalizePcbRouting(document, pcb);
  const guides = [];
  for (const net of getPcbNets(document, current)) {
    const terminals = net.terminals.filter((item) => Number.isFinite(item.x) && Number.isFinite(item.y));
    if (terminals.length < 2) continue;
    const viaTerminals = current.vias.filter((via) => via.netId === net.id)
      .map((via) => ({ viaId: via.id, x: via.x, y: via.y }));
    const parent = new Map([...terminals, ...viaTerminals].map((terminal) =>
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
    while (new Set(terminals.map((terminal) => find(key(terminal)))).size > 1) {
      let nearest = null;
      for (let a = 0; a < terminals.length; a += 1) {
        for (let b = a + 1; b < terminals.length; b += 1) {
          const from = terminals[a], to = terminals[b];
          if (find(key(from)) === find(key(to))) continue;
          const distance = (from.x - to.x) ** 2 + (from.y - to.y) ** 2;
          if (!nearest || distance < nearest.distance) nearest = { from, to, distance };
        }
      }
      if (!nearest) break;
      guides.push({ netId: net.id, netName: net.name,
        from: { ...nearest.from }, to: { ...nearest.to } });
      join(key(nearest.from), key(nearest.to));
    }
  }
  return guides;
}

function pointSegmentDistance(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const denominator = dx * dx + dy * dy;
  if (denominator < EPS) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / denominator, 0, 1);
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

function cross(a, b, c) {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function segmentsIntersect(a, b, c, d) {
  const c1 = cross(a, b, c), c2 = cross(a, b, d);
  const c3 = cross(c, d, a), c4 = cross(c, d, b);
  return c1 * c2 <= EPS && c3 * c4 <= EPS &&
    Math.max(Math.min(a.x, b.x), Math.min(c.x, d.x)) <=
      Math.min(Math.max(a.x, b.x), Math.max(c.x, d.x)) + EPS &&
    Math.max(Math.min(a.y, b.y), Math.min(c.y, d.y)) <=
      Math.min(Math.max(a.y, b.y), Math.max(c.y, d.y)) + EPS;
}

function segmentDistance(a, b, c, d) {
  if (segmentsIntersect(a, b, c, d)) return 0;
  return Math.min(pointSegmentDistance(a, c, d), pointSegmentDistance(b, c, d),
    pointSegmentDistance(c, a, b), pointSegmentDistance(d, a, b));
}

function insideBoard(board, p) {
  if (p.x < -EPS || p.y < -EPS || p.x > board.width + EPS || p.y > board.height + EPS) return false;
  if (board.shape !== 'polygon') return true;
  let inside = false;
  const points = board.points;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[j], b = points[i];
    if (pointSegmentDistance(p, a, b) < EPS) return true;
    if ((a.y > p.y) !== (b.y > p.y) &&
        p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

function traceSegments(trace) {
  return trace.points.slice(1).map((end, index) => [trace.points[index], end]);
}

/** Planning DRC: checks board bounds, bend modes, pads and same-layer shorts. */
export function validatePcbRouting(document, pcb = document?.pcb) {
  const current = normalizePcbRouting(document, pcb);
  const issues = [];
  const pads = getPcbFootprints(document, current).flatMap((footprint) =>
    footprint.pads.map((pad) => ({ ...pad, componentId: footprint.componentId })));
  const byPin = padNets(document, current);
  const boardEdges = current.board.points.map((start, index, vertices) =>
    [start, vertices[(index + 1) % vertices.length]]);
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
    if (segments.some(([a, b]) => {
      const dx = Math.abs(b.x - a.x), dy = Math.abs(b.y - a.y);
      return dx > EPS && dy > EPS && (trace.bendAngle === 90 || Math.abs(dx - dy) > 0.002);
    })) issues.push({ code: 'invalid-bend', traceId: trace.id,
      message: `Trace ${trace.id} has a segment outside its ${trace.bendAngle}° routing mode.` });
    for (const pad of pads) {
      if ([trace.from, trace.to].some((ref) => key(ref) === key(pad))) continue;
      if (segments.some(([a, b]) => pointSegmentDistance(pad, a, b) <
          clearance + (pad.diameter ?? 2.2) / 2 - EPS)) {
        const otherNet = byPin.get(key(pad))?.netId !== trace.netId;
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
      if (via.netId === trace.netId) continue;
      if (segments.some(([a, b]) => pointSegmentDistance(via, a, b) <
          clearance + via.diameter / 2 - EPS)) {
        issues.push({ code: 'via-clearance', traceId: trace.id,
          message: `Trace ${trace.id} is too close to via ${via.id}.` });
        break;
      }
    }
  }
  for (let i = 0; i < current.traces.length; i += 1) {
    const a = current.traces[i];
    for (let j = i + 1; j < current.traces.length; j += 1) {
      const b = current.traces[j];
      if (a.layer !== b.layer) continue;
      const clearance = (a.width + b.width) / 2 + current.options.clearance;
      const tooClose = traceSegments(a).some(([p1, p2]) => traceSegments(b)
        .some(([q1, q2]) => segmentDistance(p1, p2, q1, q2) < clearance - EPS));
      if (a.netId !== b.netId && tooClose) {
        issues.push({ code: 'short', traceId: b.id,
          message: `Traces ${a.id} and ${b.id} cross different nets on ${a.layer}.` });
      } else if (a.netId === b.netId && traceSegments(a).some(([p1, p2]) =>
        traceSegments(b).some(([q1, q2]) => {
          if (Math.abs(cross(p1, p2, q1)) > .002 ||
              Math.abs(cross(p1, p2, q2)) > .002) return false;
          const dx = Math.abs(p2.x - p1.x) >= Math.abs(p2.y - p1.y);
          const [a1, a2, b1, b2] = dx
            ? [p1.x, p2.x, q1.x, q2.x] : [p1.y, p2.y, q1.y, q2.y];
          return Math.min(Math.max(a1, a2), Math.max(b1, b2)) -
            Math.max(Math.min(a1, a2), Math.min(b1, b2)) > .2;
        }))) {
        issues.push({ code: 'trace-overlap', traceId: b.id,
          message: `Traces ${a.id} and ${b.id} overlap on ${a.layer}.` });
      }
    }
  }
  const remainingAirwires = getRemainingPcbAirwires(document, current).length;
  return { valid: !issues.length, manufacturingReady: false, issues, remainingAirwires };
}
