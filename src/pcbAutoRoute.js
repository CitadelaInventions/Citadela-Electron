import { getPcbFootprints } from './pcbLayout.js';

const EPS = 1e-5;
const round = (value) => Math.round(value * 1000) / 1000;
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function pointSegmentDistance(point, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const length2 = dx * dx + dy * dy;
  if (length2 < EPS) return distance(point, a);
  const t = Math.max(0, Math.min(1,
    ((point.x - a.x) * dx + (point.y - a.y) * dy) / length2));
  return Math.hypot(point.x - a.x - t * dx, point.y - a.y - t * dy);
}

function cross(a, b, c) {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function segmentDistance(a, b, c, d) {
  const c1 = cross(a, b, c), c2 = cross(a, b, d);
  const c3 = cross(c, d, a), c4 = cross(c, d, b);
  if (c1 * c2 <= EPS && c3 * c4 <= EPS &&
      Math.max(Math.min(a.x, b.x), Math.min(c.x, d.x)) <=
        Math.min(Math.max(a.x, b.x), Math.max(c.x, d.x)) + EPS &&
      Math.max(Math.min(a.y, b.y), Math.min(c.y, d.y)) <=
        Math.min(Math.max(a.y, b.y), Math.max(c.y, d.y)) + EPS) return 0;
  return Math.min(pointSegmentDistance(a, c, d), pointSegmentDistance(b, c, d),
    pointSegmentDistance(c, a, b), pointSegmentDistance(d, a, b));
}

function insidePolygon(board, point) {
  if (point.x < 0 || point.y < 0 || point.x > board.width || point.y > board.height) return false;
  if (board.shape !== 'polygon') return true;
  let inside = false;
  for (let i = 0, j = board.points.length - 1; i < board.points.length; j = i++) {
    const a = board.points[i], b = board.points[j];
    if ((a.y > point.y) !== (b.y > point.y) &&
        point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

function axes(limit, step, first, last) {
  const values = [first, last];
  for (let value = step; value < limit; value += step) values.push(round(value));
  values.sort((a, b) => a - b);
  return values.filter((value, index) => !index || Math.abs(value - values[index - 1]) > EPS);
}

class MinHeap {
  values = [];
  push(item) {
    const values = this.values;
    values.push(item);
    let index = values.length - 1;
    while (index) {
      const parent = Math.floor((index - 1) / 2);
      if (values[parent].score <= item.score) break;
      values[index] = values[parent];
      index = parent;
    }
    values[index] = item;
  }
  pop() {
    const values = this.values;
    if (!values.length) return null;
    const first = values[0];
    const last = values.pop();
    if (values.length) {
      let index = 0;
      while (true) {
        const left = index * 2 + 1;
        if (left >= values.length) break;
        const right = left + 1;
        const child = right < values.length && values[right].score < values[left].score
          ? right : left;
        if (values[child].score >= last.score) break;
        values[index] = values[child];
        index = child;
      }
      values[index] = last;
    }
    return first;
  }
  get length() { return this.values.length; }
}

function obstacleGeometry(document, pcb, from, to, width, netId, layer) {
  const clearance = pcb.options.clearance;
  const pads = getPcbFootprints(document, pcb).flatMap((footprint) =>
    footprint.pads.filter((pad) => ![from, to].some((ref) =>
      ref.componentId === footprint.componentId && ref.pinId === pad.pinId))
      .map((pad) => ({ x: pad.x, y: pad.y,
        radius: pad.diameter / 2 + width / 2 + clearance })));
  const circles = [...pads,
    ...pcb.holes.map((hole) => ({ x: hole.x, y: hole.y,
      radius: hole.diameter / 2 + (hole.plated ? .6 : 0) + width / 2 + clearance })),
    ...pcb.vias.filter((via) => via.netId !== netId).map((via) => ({
      x: via.x, y: via.y,
      radius: via.diameter / 2 + width / 2 + clearance,
    }))];
  const tracks = pcb.traces.filter((trace) => trace.layer === layer).flatMap((trace) =>
    trace.points.slice(1).map((end, index) => ({
      a: trace.points[index], b: end,
      radius: (trace.width + width) / 2 + clearance,
      sameNet: trace.netId === netId,
    })));
  const edges = pcb.board.points.map((start, index, vertices) =>
    [start, vertices[(index + 1) % vertices.length]]);
  return { circles, tracks, edges, margin: width / 2 + clearance };
}

function validStep(board, obstacle, a, b) {
  const midpoint = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  if (![a, b, midpoint].every((point) => insidePolygon(board, point))) return false;
  if (obstacle.edges.some(([start, end]) =>
    segmentDistance(a, b, start, end) < obstacle.margin - EPS)) return false;
  if (obstacle.circles.some((circle) =>
    pointSegmentDistance(circle, a, b) < circle.radius - EPS)) return false;
  if (obstacle.tracks.some((track) => !track.sameNet &&
    segmentDistance(a, b, track.a, track.b) < track.radius - EPS)) return false;
  return true;
}

function simplify(points) {
  const result = [];
  for (const point of points) {
    result.push(point);
    while (result.length >= 3) {
      const last = result.length - 1;
      const a = result[last - 2], b = result[last - 1], c = result[last];
      if (Math.abs(cross(a, b, c)) > .0005) break;
      result.splice(last - 1, 1);
    }
  }
  return result;
}

function directPaths(a, b, bendAngle) {
  const dx = b.x - a.x, dy = b.y - a.y;
  if (Math.abs(dx) < EPS || Math.abs(dy) < EPS ||
      bendAngle === 45 && Math.abs(Math.abs(dx) - Math.abs(dy)) < .002) {
    return [[a, b]];
  }
  const paths = [[a, { x: b.x, y: a.y }, b],
    [a, { x: a.x, y: b.y }, b]];
  if (bendAngle === 45) {
    const diagonal = Math.min(Math.abs(dx), Math.abs(dy));
    paths.push([a, { x: a.x + Math.sign(dx) * diagonal,
      y: a.y + Math.sign(dy) * diagonal }, b]);
    const axisLength = Math.abs(dx) - Math.abs(dy);
    paths.push([a, axisLength >= 0
      ? { x: a.x + Math.sign(dx) * axisLength, y: a.y }
      : { x: a.x, y: a.y + Math.sign(dy) * -axisLength }, b]);
  }
  return paths.map((path) => path.map((point) => ({ x: round(point.x), y: round(point.y) })));
}

function pathCost(points) {
  return points.slice(1).reduce((sum, point, index) =>
    sum + distance(points[index], point), 0) + Math.max(0, points.length - 2) * .65;
}

function smooth(points, board, obstacles, bendAngle) {
  let route = simplify(points);
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 0; i < route.length - 2 && !changed; i += 1) {
      for (let j = route.length - 1; j > i + 1 && !changed; j -= 1) {
        const old = route.slice(i, j + 1);
        const candidates = directPaths(route[i], route[j], bendAngle)
          .filter((candidate) => candidate.slice(1).every((point, index) =>
            validStep(board, obstacles, candidate[index], point)))
          .sort((a, b) => pathCost(a) - pathCost(b));
        if (candidates.length && pathCost(candidates[0]) + .01 < pathCost(old)) {
          route = simplify([...route.slice(0, i), ...candidates[0], ...route.slice(j + 1)]);
          changed = true;
        }
      }
    }
  }
  return route;
}

/** Clearance-aware, compact grid route. Returns bend anchors, or null if no legal path exists. */
export function findPcbRoute(document, pcb, from, to, source, target,
  { width = pcb.options.traceWidth, layer = pcb.options.copperLayer,
    bendAngle = pcb.options.bendAngle } = {}) {
  const board = pcb.board;
  const step = Math.max(pcb.options.gridSize, board.width / 240, board.height / 240);
  const xs = axes(board.width, step, source.x, target.x);
  const ys = axes(board.height, step, source.y, target.y);
  const nx = xs.length, ny = ys.length;
  if (nx * ny > 100_000) return null;
  const startX = xs.findIndex((value) => Math.abs(value - source.x) < EPS);
  const startY = ys.findIndex((value) => Math.abs(value - source.y) < EPS);
  const endX = xs.findIndex((value) => Math.abs(value - target.x) < EPS);
  const endY = ys.findIndex((value) => Math.abs(value - target.y) < EPS);
  if ([startX, startY, endX, endY].some((value) => value < 0)) return null;
  const start = startY * nx + startX, goal = endY * nx + endX;
  const obstacles = obstacleGeometry(document, pcb, from, to, width, source.netId, layer);
  const directions = bendAngle === 90
    ? [[1, 0], [0, 1], [-1, 0], [0, -1]]
    : [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
  const headingCount = directions.length;
  const startState = start * headingCount + 0;
  const heap = new MinHeap();
  const best = new Map([[startState, 0]]);
  const parents = new Map();
  heap.push({ state: startState, node: start, heading: -1, cost: 0,
    score: distance(source, target) });
  let winner = null;
  let expanded = 0;
  while (heap.length && expanded < 160_000) {
    const entry = heap.pop();
    if (entry.cost > (best.get(entry.state) ?? Infinity) + EPS) continue;
    if (entry.node === goal) { winner = entry.state; break; }
    expanded += 1;
    const xIndex = entry.node % nx, yIndex = Math.floor(entry.node / nx);
    const a = { x: xs[xIndex], y: ys[yIndex] };
    for (const [heading, [dx, dy]] of directions.entries()) {
      const xx = xIndex + dx, yy = yIndex + dy;
      if (xx < 0 || yy < 0 || xx >= nx || yy >= ny) continue;
      const b = { x: xs[xx], y: ys[yy] };
      if (dx && dy && Math.abs(Math.abs(b.x - a.x) - Math.abs(b.y - a.y)) > .002) continue;
      if (!validStep(board, obstacles, a, b)) continue;
      const node = yy * nx + xx;
      const state = node * headingCount + heading;
      const turn = entry.heading < 0 || entry.heading === heading ? 0 : .65;
      const overlapPenalty = obstacles.tracks.some((track) => track.sameNet &&
        segmentDistance(a, b, track.a, track.b) <
          (track.radius - pcb.options.clearance) * .8) ? 5 * distance(a, b) : 0;
      const cost = entry.cost + distance(a, b) + turn + overlapPenalty;
      if (cost >= (best.get(state) ?? Infinity) - EPS) continue;
      best.set(state, cost);
      parents.set(state, entry.state);
      heap.push({ state, node, heading, cost,
        score: cost + distance(b, target) });
    }
  }
  if (winner === null) return null;
  const points = [];
  for (let state = winner; state !== undefined; state = parents.get(state)) {
    const node = Math.floor(state / headingCount);
    points.push({ x: xs[node % nx], y: ys[Math.floor(node / nx)] });
  }
  points.reverse();
  return (obstacles.tracks.some((track) => track.sameNet)
    ? simplify(points) : smooth(points, board, obstacles, bendAngle)).slice(1, -1);
}
