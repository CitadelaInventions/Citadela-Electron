import { getPcbFootprints } from './pcbLayout.js';
import { DEFAULT_PCB_VIA } from './pcbFeatures.js';
import { copperConflict, cross, distance, EPS, insideBoard, landingPoints, padDistance,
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
  const footprints = getPcbFootprints(document, pcb);
  const landings = landingPoints(footprints, pcb.vias);
  const endpoints = [from, to].map(terminalKey);
  const pads = footprints.flatMap(({ componentId, pads }) => pads.filter((pad) =>
    (pad.mechanical || !pad.layers || pad.layers.includes(layer)) &&
    ![pad.pinId, ...(pad.aliases ?? [])].some((pinId) => endpoints.includes(terminalKey({ componentId, pinId })))));
  const circles = [...pcb.vias.filter((via) => !endpoints.includes(terminalKey({ viaId: via.id })))
    .map((via) => ({ x: via.x, y: via.y, radius: via.diameter / 2 + width / 2 + clearance })),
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
  return { pads, circles, tracks, edges, margin: width / 2 + clearance };
}

function validStep(board, obstacle, a, b) {
  const midpoint = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  if (![a, b, midpoint].every((point) => insideBoard(board, point))) return false;
  if (obstacle.edges.some(([start, end]) =>
    segmentDistance(a, b, start, end) < obstacle.margin - EPS)) return false;
  if (obstacle.circles.some((circle) =>
    pointSegmentDistance(circle, a, b) < circle.radius - EPS)) return false;
  if (obstacle.pads.some((pad) => pointSegmentDistance(pad, a, b) <
      Math.max(pad.width ?? 0, pad.height ?? 0, pad.diameter ?? 2.2) + obstacle.margin &&
      padDistance(pad, a, b) < obstacle.margin - EPS)) return false;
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

function searchGrid(board, source, target, step, bendAngle, obstacles, switchLayer) {
  const xs = axes(board.width, step, source.x, target.x);
  const ys = axes(board.height, step, source.y, target.y);
  const nx = xs.length, ny = ys.length;
  const layerSize = nx * ny;
  if (layerSize > 100_000) return null;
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
  const best = new Float64Array(layerSize * obstacles.length).fill(Infinity);
  const parents = new Int32Array(best.length).fill(-1);
  const checkedVia = switchLayer && new Uint8Array(layerSize);
  const pointFor = (index) => ({ x: xs[index % nx], y: ys[Math.floor(index / nx)] });
  const estimate = (position) => bendAngle === 90 ? minimumLength(position, target, 90) : distance(position, target);
  function offer(node, position, cost, parent) {
    if (cost >= best[node] - EPS) return;
    best[node] = cost;
    parents[node] = parent;
    heap.push({ node, cost, score: cost + estimate(position) });
  }
  for (const layer of switchLayer?.starts ?? [0]) offer(start + layer * layerSize, source, 0, -1);
  let winner = -1;
  let expanded = 0;
  while (heap.length && expanded < best.length) {
    const entry = heap.pop();
    if (entry.cost > best[entry.node] + EPS) continue;
    const level = Math.floor(entry.node / layerSize);
    const index = entry.node % layerSize;
    if (index === goal && (!switchLayer || switchLayer.ends.includes(level))) { winner = entry.node; break; }
    expanded += 1;
    const xIndex = index % nx, yIndex = Math.floor(index / nx);
    const a = { x: xs[xIndex], y: ys[yIndex] };
    for (const [dx, dy] of directions) {
      const xx = xIndex + dx, yy = yIndex + dy;
      if (xx < 0 || yy < 0 || xx >= nx || yy >= ny) continue;
      const b = { x: xs[xx], y: ys[yy] };
      if (dx && dy && Math.abs(Math.abs(b.x - a.x) - Math.abs(b.y - a.y)) > .001 + EPS) continue;
      if (!validStep(board, obstacles[level], a, b)) continue;
      const node = level * layerSize + yy * nx + xx;
      offer(node, b, entry.cost + distance(a, b), entry.node);
    }
    if (switchLayer) {
      if (!checkedVia[index]) checkedVia[index] = switchLayer.clear(a) ? 1 : 2;
      if (checkedVia[index] === 1) {
        offer((1 - level) * layerSize + index, a, entry.cost + switchLayer.cost, entry.node);
      }
    }
  }
  if (winner < 0) return null;
  const path = [];
  for (let node = winner; node >= 0; node = parents[node]) {
    path.push({ point: pointFor(node % layerSize), level: Math.floor(node / layerSize) });
  }
  return path.reverse();
}

function gridStep(pcb) {
  return Math.max(Math.min(pcb.options.gridSize, .25), pcb.board.width / 240, pcb.board.height / 240);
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
  const route = searchGrid(board, source, target, gridStep(pcb), bendAngle, [obstacles]);
  if (!route) return direct?.slice(1, -1) ?? null;
  const path = smooth(route.map(({ point }) => point), board, obstacles, bendAngle);
  return (direct && pathLength(direct) <= pathLength(path) ? direct : path).slice(1, -1);
}

export function findPcbLayerRoute(document, pcb, from, to, excludedVias = new Set()) {
  const { board, options } = pcb;
  const { traceWidth, bendAngle, copperLayer, boardThickness } = options;
  const layers = [copperLayer, copperLayer === 'F.Cu' ? 'B.Cu' : 'F.Cu'];
  const obstacles = layers.map((layer) => obstacleGeometry(document, pcb, from, to, traceWidth, from.netId, layer));
  const viaBoard = { ...pcb, options: { ...options, clearance: Math.max(.25, options.clearance) } };
  const viaObstacles = layers.map((layer) =>
    obstacleGeometry(document, viaBoard, null, null, DEFAULT_PCB_VIA.diameter, null, layer));
  const path = searchGrid(board, from, to, gridStep(pcb), bendAngle, obstacles, {
    cost: boardThickness,
    starts: [from.layers && !from.layers.includes(layers[0]) ? 1 : 0],
    ends: [to.layers && !to.layers.includes(layers[0]) ? 1 : 0],
    clear: (point) => !excludedVias.has(`${point.x},${point.y}`) &&
      viaObstacles.every((obstacle) => validStep(board, obstacle, point, point)),
  });
  if (!path) return null;
  const legs = [];
  for (const { point, level } of path) {
    if (legs.at(-1)?.layer !== layers[level]) legs.push({ layer: layers[level], points: [] });
    legs.at(-1).points.push(point);
  }
  const transitions = legs.slice(0, -1).map(({ points }) => points.at(-1));
  for (const [index, leg] of legs.entries()) {
    const otherVias = transitions.filter((_, via) => via !== index - 1 && via !== index);
    const base = obstacles[layers.indexOf(leg.layer)];
    const radius = (DEFAULT_PCB_VIA.diameter + traceWidth) / 2 + options.clearance;
    leg.points = smooth(leg.points, board, { ...base,
      circles: [...base.circles, ...otherVias.map((via) => ({ ...via, radius }))] }, bendAngle);
  }
  return legs;
}
