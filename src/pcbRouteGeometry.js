export const EPS = 1e-5;
export const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
export const terminalKey = (ref) => ref?.viaId ? `via\u0000${ref.viaId}` :
  ref?.junctionId ? `junction\u0000${ref.junctionId}` : `${ref?.componentId ?? ''}\u0000${ref?.pinId ?? ''}`;

export function pointSegmentDistance(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const denominator = dx * dx + dy * dy;
  if (denominator < EPS * EPS) return distance(p, a);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / denominator));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

export function cross(a, b, c) {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

export function segmentsIntersect(a, b, c, d) {
  const c1 = cross(a, b, c), c2 = cross(a, b, d);
  const c3 = cross(c, d, a), c4 = cross(c, d, b);
  const overlaps = (a1, a2, b1, b2) =>
    Math.max(Math.min(a1, a2), Math.min(b1, b2)) <= Math.min(Math.max(a1, a2), Math.max(b1, b2)) + EPS;
  const straddles = (first, last) => Math.min(first, last) <= EPS && Math.max(first, last) >= -EPS;
  return straddles(c1, c2) && straddles(c3, c4) && overlaps(a.x, b.x, c.x, d.x) && overlaps(a.y, b.y, c.y, d.y);
}

export function segmentDistance(a, b, c, d) {
  if (segmentsIntersect(a, b, c, d)) return 0;
  return Math.min(pointSegmentDistance(a, c, d), pointSegmentDistance(b, c, d),
    pointSegmentDistance(c, a, b), pointSegmentDistance(d, a, b));
}

export function insideBoard(board, p) {
  if (p.x < -EPS || p.y < -EPS || p.x > board.width + EPS || p.y > board.height + EPS) return false;
  return (board.shape !== 'polygon' || insideRing(board.points, p)) &&
    !(board.cutouts ?? []).some((ring) => insideRing(ring, p));
}

function insideRing(points, p) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[j], b = points[i];
    if (pointSegmentDistance(p, a, b) < EPS) return true;
    if ((a.y > p.y) !== (b.y > p.y) &&
        p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

export function landingPoints(footprints, vias, junctions = []) {
  return new Map([
    ...footprints.flatMap(({ componentId, pads }) => [...pads].reverse().flatMap((pad) => [pad.pinId, ...(pad.aliases ?? [])].map((pinId) =>
      [terminalKey({ componentId, pinId }), { ...pad, radius: pad.diameter / 2 }]))),
    ...vias.map((via) => [terminalKey({ viaId: via.id }), { ...via, radius: via.diameter / 2 }]),
    ...junctions.map(({ id, x, y }) => [terminalKey({ junctionId: id }), { x, y, radius: 0 }]),
  ]);
}

export function padDistance(pad, a, b) {
  const drill = pad.drillGeometry;
  if (pad.mechanical && drill?.path) return segmentDistance(a, b, ...drill.path) - drill.diameter / 2;
  if (!pad.rings?.length) return pointSegmentDistance(pad, a, b) - (pad.diameter ?? 2.2) / 2;
  let minimum = Infinity;
  for (const ring of pad.rings) {
    if (insideRing(ring, a) || insideRing(ring, b)) return 0;
    for (let index = 0; index < ring.length; index += 1) {
      minimum = Math.min(minimum, segmentDistance(a, b, ring[index], ring[(index + 1) % ring.length]));
    }
  }
  return minimum;
}

export function sharedLandings(first, second, landings, clearance) {
  const endpoints = [second.from, second.to].map(terminalKey);
  const allowance = Math.max(first.width, second.width) / 2 + clearance;
  if (first.netId !== second.netId) return [];
  return [first.from, first.to].map(terminalKey).filter((key) => endpoints.includes(key) && landings.has(key))
    .map((key) => {
      const pad = landings.get(key);
      return { x: pad.x, y: pad.y, radius: pad.radius + allowance };
    });
}

function outsideLanding(a, b, landing) {
  const x = b.x - a.x, y = b.y - a.y;
  const length = x * x + y * y;
  if (length < EPS * EPS) return distance(a, landing) < landing.radius ? [] : [[a, b]];
  const center = ((landing.x - a.x) * x + (landing.y - a.y) * y) / length;
  const gap = Math.hypot(a.x + x * center - landing.x, a.y + y * center - landing.y);
  if (gap >= landing.radius) return [[a, b]];
  const half = Math.sqrt((landing.radius ** 2 - gap ** 2) / length);
  const start = center - half, end = center + half;
  if (start >= 1 || end <= 0) return [[a, b]];
  const point = (fraction) => ({ x: a.x + x * fraction, y: a.y + y * fraction });
  return [...(start > 0 ? [[a, point(start)]] : []), ...(end < 1 ? [[point(end), b]] : [])];
}

export function copperConflict(a, b, c, d, clearance, landings) {
  if (Math.max(a.x, b.x) + clearance < Math.min(c.x, d.x) ||
      Math.max(c.x, d.x) + clearance < Math.min(a.x, b.x) ||
      Math.max(a.y, b.y) + clearance < Math.min(c.y, d.y) ||
      Math.max(c.y, d.y) + clearance < Math.min(a.y, b.y)) return false;
  if (segmentDistance(a, b, c, d) >= clearance - EPS) return false;
  if (!landings.length) return true;
  let first = [[a, b]], second = [[c, d]];
  for (const landing of landings) {
    first = first.flatMap(([p, q]) => outsideLanding(p, q, landing));
    second = second.flatMap(([p, q]) => outsideLanding(p, q, landing));
  }
  return first.some(([p, q]) => second.some(([r, s]) => segmentDistance(p, q, r, s) < clearance - EPS));
}
