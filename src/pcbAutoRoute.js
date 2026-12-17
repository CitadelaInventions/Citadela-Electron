import { getPcbFootprints } from './pcbLayout.js';
import { copperConflict, cross, distance, EPS, insideBoard, landingPoints,
  pointSegmentDistance, segmentDistance, sharedLandings, terminalKey } from './pcbRouteGeometry.js';

const round = (value) => Math.round(value * 1000) / 1000;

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
  const landings = landingPoints(getPcbFootprints(document, pcb), pcb.vias);
  const endpoints = [from, to].map(terminalKey);
  const pads = [...landings].filter(([key]) => !endpoints.includes(key))
    .map(([, pad]) => ({ x: pad.x, y: pad.y, radius: pad.radius + width / 2 + clearance }));
  const circles = [...pads,
    ...pcb.holes.map((hole) => ({ x: hole.x, y: hole.y,
      radius: hole.diameter / 2 + (hole.plated ? .6 : 0) + width / 2 + clearance }))];
  const tracks = pcb.traces.filter((trace) => trace.layer === layer).flatMap((trace) => {
    const shared = sharedLandings({ from, to, width, netId }, trace, landings, clearance);
    return trace.points.slice(1).map((end, index) => ({
      a: trace.points[index], b: end,
      radius: (trace.width + width) / 2 + clearance,
      shared,
    }));
  });
  const edges = pcb.board.points.map((start, index, vertices) =>
    [start, vertices[(index + 1) % vertices.length]]);
  return { circles, tracks, edges, margin: width / 2 + clearance };
}

function validStep(board, obstacle, a, b) {
  const midpoint = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  if (![a, b, midpoint].every((point) => insideBoard(board, point))) return false;
  if (obstacle.edges.some(([start, end]) =>
    segmentDistance(a, b, start, end) < obstacle.margin - EPS)) return false;
  if (obstacle.circles.some((circle) =>
    pointSegmentDistance(circle, a, b) < circle.radius - EPS)) return false;
  if (obstacle.tracks.some((track) =>
    copperConflict(a, b, track.a, track.b, track.radius, track.shared))) return false;
  return true;
}

function simplify(points) {
  const result = [];
  for (const point of points) {
    result.push(point);
    while (result.length >= 3) {
      const last = result.length - 1;
      const a = result[last - 2], b = result[last - 1], c = result[last];
      if (Math.abs(cross(a, b, c)) > EPS || (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y) < 0) break;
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
    const axial = axisLength >= 0 ? { x: Math.sign(dx) * axisLength, y: 0 }
      : { x: 0, y: Math.sign(dy) * -axisLength };
    paths.push([a, { x: a.x + axial.x, y: a.y + axial.y }, b]);
    const middle = { x: a.x + axial.x / 2, y: a.y + axial.y / 2 };
    paths.push([a, middle, { x: middle.x + Math.sign(dx) * diagonal,
      y: middle.y + Math.sign(dy) * diagonal }, b]);
  }
  return paths.map((path) => path.map((point) => ({ x: round(point.x), y: round(point.y) })));
}

function pathLength(points) {
  return points.slice(1).reduce((sum, point, index) =>
    sum + distance(points[index], point), 0);
}

function shortestClearPath(from, to, board, obstacles, bendAngle) {
  return directPaths(from, to, bendAngle)
    .filter((points) => points.slice(1).every((point, index) => validStep(board, obstacles, points[index], point)))
    .sort((a, b) => pathLength(a) - pathLength(b) || a.length - b.length)[0];
}

function minimumLength(a, b, bendAngle) {
  const dx = Math.abs(b.x - a.x), dy = Math.abs(b.y - a.y);
  return dx + dy - (bendAngle === 45 ? (2 - Math.SQRT2) * Math.min(dx, dy) : 0);
}

function smooth(points, board, obstacles, bendAngle) {
  let route = simplify(points);
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 0; i < route.length - 2 && !changed; i += 1) {
      for (let j = route.length - 1; j > i + 1 && !changed; j -= 1) {
        const old = route.slice(i, j + 1);
        const candidate = shortestClearPath(route[i], route[j], board, obstacles, bendAngle);
        if (!candidate) continue;
        const difference = pathLength(candidate) - pathLength(old);
        if (difference < -EPS || Math.abs(difference) <= EPS && candidate.length < old.length) {
          route = simplify([...route.slice(0, i), ...candidate, ...route.slice(j + 1)]);
          changed = true;
        }
      }
    }
  }
  return route;
}

/** Minimize route length on the routing grid, with direct clearance-checked shortcuts. */
export function findPcbRoute(document, pcb, from, to, source, target,
  { width = pcb.options.traceWidth, layer = pcb.options.copperLayer,
    bendAngle = pcb.options.bendAngle } = {}) {
  const board = pcb.board;
  const obstacles = obstacleGeometry(document, pcb, from, to, width, source.netId, layer);
  const direct = shortestClearPath(source, target, board, obstacles, bendAngle);
  const lowerBound = minimumLength(source, target, bendAngle);
  if (direct && pathLength(direct) <= lowerBound + EPS) return direct.slice(1, -1);
  const step = Math.max(Math.min(pcb.options.gridSize, .25), board.width / 240, board.height / 240);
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
  const directions = bendAngle === 90
    ? [[1, 0], [0, 1], [-1, 0], [0, -1]]
    : [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
  const heap = new MinHeap();
  const best = new Float64Array(nx * ny).fill(Infinity);
  const parents = new Int32Array(nx * ny).fill(-1);
  best[start] = 0;
  const estimate = (position) => bendAngle === 90 ? minimumLength(position, target, 90) : distance(position, target);
  heap.push({ node: start, cost: 0, score: estimate(source) });
  let winner = -1;
  let expanded = 0;
  while (heap.length && expanded < nx * ny) {
    const entry = heap.pop();
    if (entry.cost > best[entry.node] + EPS) continue;
    if (entry.node === goal) { winner = entry.node; break; }
    expanded += 1;
    const xIndex = entry.node % nx, yIndex = Math.floor(entry.node / nx);
    const a = { x: xs[xIndex], y: ys[yIndex] };
    for (const [dx, dy] of directions) {
      const xx = xIndex + dx, yy = yIndex + dy;
      if (xx < 0 || yy < 0 || xx >= nx || yy >= ny) continue;
      const b = { x: xs[xx], y: ys[yy] };
      if (dx && dy && Math.abs(Math.abs(b.x - a.x) - Math.abs(b.y - a.y)) > .001 + EPS) continue;
      if (!validStep(board, obstacles, a, b)) continue;
      const node = yy * nx + xx;
      const cost = entry.cost + distance(a, b);
      if (cost >= best[node] - EPS) continue;
      best[node] = cost;
      parents[node] = entry.node;
      heap.push({ node, cost, score: cost + estimate(b) });
    }
  }
  if (winner < 0) return direct?.slice(1, -1) ?? null;
  const points = [];
  for (let node = winner; node >= 0; node = parents[node]) {
    points.push({ x: xs[node % nx], y: ys[Math.floor(node / nx)] });
  }
  points.reverse();
  const path = smooth(points, board, obstacles, bendAngle);
  return (direct && pathLength(direct) <= pathLength(path) ? direct : path).slice(1, -1);
}
