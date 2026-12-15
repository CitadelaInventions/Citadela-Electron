import { CATALOG } from './componentCatalog.js';
import { DEFAULT_BOARD_SIZE, MAX_BOARD_SIZE,
  minimumBoardSizeForDocument } from './editorBoardBounds.js';

const EPSILON = 1e-8;
const MIN_CENTER_SPACING = 3;
const BODY_HALF_WIDTH = 1.05;
const BODY_HALF_HEIGHT = 1.15;

const same = (a, b) => Math.abs(a - b) < EPSILON;

export function schemePinPosition(component, pinId) {
  const pin = CATALOG[component.type]?.pins.find((candidate) => candidate.id === pinId);
  if (!pin) return null;
  const angle = (component.rotation || 0) * Math.PI / 180;
  return {
    x: component.x + pin.x * Math.cos(angle) - pin.y * Math.sin(angle),
    y: component.y + pin.x * Math.sin(angle) + pin.y * Math.cos(angle),
  };
}

function simplify(points) {
  const result = [];
  for (const point of points) {
    if (result.length && same(result.at(-1).x, point.x) &&
        same(result.at(-1).y, point.y)) continue;
    while (result.length > 1) {
      const a = result.at(-2);
      const b = result.at(-1);
      if (!(same(a.x, b.x) && same(b.x, point.x) ||
          same(a.y, b.y) && same(b.y, point.y))) break;
      result.pop();
    }
    result.push(point);
  }
  return result;
}

/** Preserve saved bends while making every segment orthogonal after a resize. */
export function orthogonalSchemeWaypoints(start, requested, end) {
  const route = [start];
  for (const point of [...requested, end]) {
    const previous = route.at(-1);
    if (!same(previous.x, point.x) && !same(previous.y, point.y)) {
      route.push({ x: point.x, y: previous.y });
    }
    route.push({ x: point.x, y: point.y });
  }
  return simplify(route).slice(1, -1);
}

function segmentCrossesBody(a, b, component) {
  const left = component.x - BODY_HALF_WIDTH + EPSILON;
  const right = component.x + BODY_HALF_WIDTH - EPSILON;
  const bottom = component.y - BODY_HALF_HEIGHT + EPSILON;
  const top = component.y + BODY_HALF_HEIGHT - EPSILON;
  if (same(a.x, b.x)) return a.x > left && a.x < right &&
    Math.max(a.y, b.y) > bottom && Math.min(a.y, b.y) < top;
  if (same(a.y, b.y)) return a.y > bottom && a.y < top &&
    Math.max(a.x, b.x) > left && Math.min(a.x, b.x) < right;
  return true;
}

function routeCost(points, obstacles) {
  let crossings = 0;
  let length = 0;
  for (let index = 1; index < points.length; index += 1) {
    const a = points[index - 1];
    const b = points[index];
    length += Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
    for (const component of obstacles) {
      if (segmentCrossesBody(a, b, component)) crossings += 1;
    }
  }
  return crossings * 1000 + length + (points.length - 2) * 0.8;
}

function routeBodyCrossings(wire, waypoints, lookup) {
  const from = lookup.get(wire.from.componentId);
  const to = lookup.get(wire.to.componentId);
  const start = schemePinPosition(from, wire.from.pin);
  const end = schemePinPosition(to, wire.to.pin);
  const obstacles = [...lookup.values()].filter((component) =>
    component.id !== from.id && component.id !== to.id && component.type !== 'ground');
  const path = [start, ...waypoints, end];
  let crossings = 0;
  for (let index = 1; index < path.length; index += 1) {
    for (const component of obstacles) {
      if (segmentCrossesBody(path[index - 1], path[index], component)) crossings++;
    }
  }
  return crossings;
}

/** Choose a short Manhattan lane that avoids unrelated component bodies. */
export function routeSchemeWire(wire, components) {
  const lookup = components instanceof Map ? components : new Map(
    components.map((component) => [component.id, component]));
  const from = lookup.get(wire.from.componentId);
  const to = lookup.get(wire.to.componentId);
  const start = schemePinPosition(from, wire.from.pin);
  const end = schemePinPosition(to, wire.to.pin);
  if (!start || !end) return [];
  if (wire.waypoints?.length) {
    return orthogonalSchemeWaypoints(start, wire.waypoints, end);
  }
  const obstacles = [...lookup.values()].filter((component) =>
    component.id !== from.id && component.id !== to.id && component.type !== 'ground');
  const all = [...lookup.values()];
  const outerX = Math.max(...all.map((component) => component.x)) + 1.65;
  const innerX = Math.min(...all.map((component) => component.x)) - 1.65;
  const outerY = Math.max(...all.map((component) => component.y)) + 1.75;
  const innerY = Math.min(...all.map((component) => component.y)) - 1.75;
  const xLanes = new Set([(start.x + end.x) / 2, innerX, outerX]);
  const yLanes = new Set([(start.y + end.y) / 2, innerY, outerY]);
  for (const component of obstacles) {
    xLanes.add(component.x - 1.35);
    xLanes.add(component.x + 1.35);
    yLanes.add(component.y - 1.45);
    yLanes.add(component.y + 1.45);
  }
  const candidates = [
    simplify([start, { x: end.x, y: start.y }, end]),
    simplify([start, { x: start.x, y: end.y }, end]),
  ];
  for (const x of xLanes) {
    candidates.push(simplify([start, { x, y: start.y }, { x, y: end.y }, end]));
  }
  for (const y of yLanes) {
    candidates.push(simplify([start, { x: start.x, y }, { x: end.x, y }, end]));
  }
  let best = candidates[0];
  let bestCost = routeCost(best, obstacles);
  for (const candidate of candidates.slice(1)) {
    const cost = routeCost(candidate, obstacles);
    if (cost < bestCost - EPSILON) {
      best = candidate;
      bestCost = cost;
    }
  }
  return best.slice(1, -1);
}

/** Expand a newly generated scheme; component geometry and connectivity stay unchanged. */
export function polishGeneratedSchemeLayout(original) {
  if (!original?.components?.length) return original;
  const components = original.components.map((component) => ({ ...component }));
  const wires = (original.wires || []).map((wire) => ({ ...wire,
    waypoints: (wire.waypoints || []).map((point) => ({ ...point })) }));
  const ordinary = components.filter((component) => component.type !== 'ground');
  let nearest = Infinity;
  for (let index = 0; index < ordinary.length; index += 1) {
    for (let next = index + 1; next < ordinary.length; next += 1) {
      nearest = Math.min(nearest, Math.hypot(
        ordinary[index].x - ordinary[next].x,
        ordinary[index].y - ordinary[next].y));
    }
  }
  const minX = Math.min(...components.map((component) => component.x));
  const maxX = Math.max(...components.map((component) => component.x));
  const minY = Math.min(...components.map((component) => component.y));
  const maxY = Math.max(...components.map((component) => component.y));
  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;
  const requestedScale = nearest >= EPSILON
    ? Math.max(1, MIN_CENTER_SPACING / nearest) : 1;
  const safeScale = Math.min(requestedScale,
    (MAX_BOARD_SIZE.width - 6) / Math.max(1, maxX - minX),
    (MAX_BOARD_SIZE.height - 6) / Math.max(1, maxY - minY));
  const scale = Math.max(1, safeScale);
  const transform = (point) => ({
    x: (point.x - centerX) * scale,
    y: (point.y - centerY) * scale,
  });
  for (const component of components) Object.assign(component, transform(component));
  for (const wire of wires) wire.waypoints = wire.waypoints.map(transform);
  const lookup = new Map(components.map((component) => [component.id, component]));
  for (const wire of wires) {
    const retained = routeSchemeWire(wire, lookup);
    const rerouted = routeSchemeWire({ ...wire, waypoints: [] }, lookup);
    wire.waypoints = routeBodyCrossings(wire, rerouted, lookup) <
      routeBodyCrossings(wire, retained, lookup) ? rerouted : retained;
  }
  const document = { ...original, components, wires };
  const required = minimumBoardSizeForDocument(document);
  document.boardSize = {
    width: Math.min(MAX_BOARD_SIZE.width,
      Math.max(DEFAULT_BOARD_SIZE.width, required.width + 2)),
    height: Math.min(MAX_BOARD_SIZE.height,
      Math.max(DEFAULT_BOARD_SIZE.height, required.height + 2)),
  };
  return document;
}
