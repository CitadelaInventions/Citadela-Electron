import Clipper from 'clipper-lib';

const units = 10000;
const { ClipType, PolyType, PolyFillType, JoinType, EndType } = Clipper;
const integer = ({ x, y }) => {
  if (!Number.isFinite(x) || !Number.isFinite(y) || Math.max(Math.abs(x), Math.abs(y)) > 1e5) {
    throw new Error('The board contains unsupported coordinates.');
  }
  return { X: Math.round(x * units), Y: Math.round(y * units) };
};
const millimetres = ({ X, Y }) => ({ x: X / units, y: Y / units });
export const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const tau = Math.PI * 2;

export function anglePath(center, radius, start = 0, sweep = tau) {
  const count = Math.max(4, Math.min(256, Math.ceil(Math.abs(sweep) * Math.max(7, Math.sqrt(radius / .025)))));
  return Array.from({ length: count + 1 }, (_, index) => {
    const theta = start + sweep * index / count;
    return { x: center.x + radius * Math.cos(theta), y: center.y + radius * Math.sin(theta) };
  });
}

export function arcThrough(a, middle, b) {
  const bx = middle.x - a.x, by = middle.y - a.y, cx = b.x - a.x, cy = b.y - a.y;
  const twice = 2 * (bx * cy - by * cx);
  if (Math.abs(twice) < 1e-8) return [a, middle, b];
  const bs = bx * bx + by * by, cs = cx * cx + cy * cy;
  const center = { x: a.x + (cy * bs - by * cs) / twice, y: a.y + (bx * cs - cx * bs) / twice };
  const angle = ({ x, y }) => Math.atan2(y - center.y, x - center.x);
  const start = angle(a);
  const forward = (angle(b) - start + tau) % tau;
  const sweep = (angle(middle) - start + tau) % tau <= forward ? forward : forward - tau;
  const path = anglePath(center, gap(a, center), start, sweep);
  path[0] = a;
  path[path.length - 1] = b;
  return path;
}

export function shapePath(center, width, height, shape, degrees = 0, radius = 0) {
  if (!(width > 0) || !(height > 0)) throw new Error('A pad or aperture has invalid dimensions.');
  const radians = degrees * Math.PI / 180;
  const x = width / 2, y = height / 2;
  let local;
  if (shape === 'ellipse' || shape === 'circle') {
    const radius = Math.max(x, y);
    local = anglePath({ x: 0, y: 0 }, radius).slice(0, -1)
      .map((point) => ({ x: point.x * x / radius, y: point.y * y / radius }));
  } else {
    const rounding = Math.min(x, y, shape === 'oval' ? Math.min(x, y) : radius);
    const corners = [[x, y], [-x, y], [-x, -y], [x, -y]];
    local = rounding > 0
      ? corners.flatMap(([px, py], index) => anglePath({
        x: px - Math.sign(px) * rounding, y: py - Math.sign(py) * rounding,
      }, rounding, index * Math.PI / 2, Math.PI / 2))
      : corners.map(([x, y]) => ({ x, y }));
  }
  const cos = Math.cos(radians), sin = Math.sin(radians);
  return local.map(({ x, y }) => ({ x: center.x + x * cos - y * sin, y: center.y + x * sin + y * cos }));
}

export function strokePaths(paths, width) {
  if (!(width > 0)) throw new Error('An imported trace has an invalid width.');
  const offset = new Clipper.ClipperOffset(2, units * .006);
  offset.AddPaths(paths.filter((path) => path.length >= 2).map((path) => path.map(integer)),
    JoinType.jtRound, EndType.etOpenRound);
  const solution = [];
  offset.Execute(solution, width * units / 2);
  return solution.map((ring) => ring.map(millimetres));
}

function oriented(rings) {
  return rings.filter((path) => path.length >= 3).map((path) => {
    const ring = path.map(integer);
    return Clipper.Clipper.Orientation(ring) ? ring : ring.reverse();
  });
}

function clip(first, mask, operation, rule = PolyFillType.pftNonZero) {
  if (!first.length && operation !== ClipType.ctUnion) return [];
  const engine = new Clipper.Clipper();
  engine.AddPaths(first, PolyType.ptSubject, true);
  if (mask.length) engine.AddPaths(mask, PolyType.ptClip, true);
  const result = [];
  engine.Execute(operation, result, rule, rule);
  return result;
}
const asInts = (rings) => rings.map((path) => path.map(integer));
const asPoints = (rings) => rings.map((path) => path.map(millimetres));

export function unionSolid(rings) {
  return asPoints(clip(oriented(rings), [], ClipType.ctUnion));
}

export function joinCopper(a, b, clear = false) {
  return asPoints(clip(asInts(a), asInts(b), clear ? ClipType.ctDifference : ClipType.ctUnion));
}

export function evenOddRings(rings) {
  return asPoints(clip(asInts(rings), [], ClipType.ctUnion, PolyFillType.pftEvenOdd));
}

export function isolationRings(copper, outline, drills, width) {
  if (!(width > 0) || !copper.length) return [];
  const source = asInts(copper);
  const offset = new Clipper.ClipperOffset(2, units * .007);
  offset.AddPaths(source, JoinType.jtRound, EndType.etClosedPolygon);
  const expanded = [];
  offset.Execute(expanded, width * units);
  const copperAndHoles = clip(source, oriented(drills), ClipType.ctUnion);
  const isolation = clip(expanded, copperAndHoles, ClipType.ctDifference);
  return asPoints(outline.length ? clip(isolation, asInts(evenOddRings(outline)), ClipType.ctIntersection) : isolation);
}

export function chainOutlines(paths) {
  const pending = paths.filter((path) => path.length > 1).map((path) => [...path]);
  const closed = [], open = [];
  while (pending.length) {
    let path = pending.shift();
    while (gap(path[0], path.at(-1)) > .015) {
      const last = path.at(-1);
      const index = pending.findIndex((other) => gap(last, other[0]) <= .015 || gap(last, other.at(-1)) <= .015);
      if (index < 0) break;
      const [next] = pending.splice(index, 1);
      if (gap(last, next[0]) > .015) next.reverse();
      path = path.concat(next.slice(1));
    }
    if (path.length > 3 && gap(path[0], path.at(-1)) <= .015) closed.push(path.slice(0, -1));
    else open.push(path);
  }
  return { closed, open };
}
