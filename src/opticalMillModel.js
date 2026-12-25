const epsilon = .001;
const point2 = (p) => Boolean(p && Number.isFinite(p.x) && Number.isFinite(p.y));
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const within = (value, bounds) => bounds && value >= bounds.min && value <= bounds.max;
const format = (n) => Number(n.toFixed(3));

export function fitOpticalAlignment(planned, observed, tolerance = .3) {
  if (planned?.length !== 2 || observed?.length !== 2 || ![...planned, ...observed].every(point2)) {
    throw new Error('Capture both reference points.');
  }
  const [a, b] = planned;
  const [p, q] = observed;
  const nominal = distance(a, b), actual = distance(p, q);
  if (Math.min(nominal, actual) < 5) throw new Error('Use two board marks at least 5 mm apart.');
  const error = Math.abs(nominal - actual);
  if (error > tolerance) throw new Error(`The reference spacing differs by ${error.toFixed(2)} mm. Check the marks and camera offset.`);
  const angle = Math.atan2(q.y - p.y, q.x - p.x) - Math.atan2(b.y - a.y, b.x - a.x);
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const midX = (a.x + b.x) / 2, midY = (a.y + b.y) / 2;
  return { cos, sin, x: (p.x + q.x) / 2 - cos * midX + sin * midY,
    y: (p.y + q.y) / 2 - sin * midX - cos * midY, angle: Math.atan2(sin, cos), error };
}

export const unchangedAlignment = Object.freeze({ cos: 1, sin: 0, x: 0, y: 0, angle: 0, error: 0 });

export function opticalPoint({ cos, sin, x, y }, point) {
  return { x: x + cos * point.x - sin * point.y, y: y + sin * point.x + cos * point.y };
}

export function opticalCameraOffset(setup, crosshair, width, height) {
  const { offsetX, offsetY, pixelsPerMm, angle, mirror } = setup;
  const dx = (crosshair.x - .5) * width / pixelsPerMm * (mirror ? -1 : 1);
  const dy = (.5 - crosshair.y) * height / pixelsPerMm;
  const radians = angle * Math.PI / 180;
  return opticalPoint({ cos: Math.cos(radians), sin: Math.sin(radians), x: offsetX, y: offsetY }, { x: dx, y: dy });
}

export function opticalCutPaths(program, surface) {
  if (!Number.isFinite(surface)) throw new Error('Enter the original program’s material surface Z.');
  const paths = [];
  let path;
  let skipped = 0;
  let pendingPlunge = false;
  for (const move of program?.moves ?? []) {
    const { from, to } = move;
    const length = distance(from, to);
    if (move.dwell) continue;
    if (move.rapid || length < epsilon ||
        Math.max(from.z, to.z) >= surface - epsilon || Math.abs(from.z - to.z) > epsilon) {
      if (pendingPlunge) skipped += 1;
      pendingPlunge = !move.rapid && length < epsilon && to.z < surface - epsilon && to.z < from.z - epsilon;
      if (!move.rapid && length >= epsilon && Math.min(from.z, to.z) < surface - epsilon) skipped += 1;
      path = null;
      continue;
    }
    pendingPlunge = false;
    if (!path || distance(path.points.at(-1), from) > epsilon || Math.abs(path.z - to.z) > epsilon) {
      path = { id: paths.length, z: to.z, depth: surface - to.z, points: [from], lengths: [0], length: 0 };
      paths.push(path);
    }
    path.points.push(to);
    path.length += length;
    path.lengths.push(path.length);
  }
  if (pendingPlunge) skipped += 1;
  if (!paths.length) throw new Error('Load a program with horizontal isolation passes below its original surface Z.');
  return { paths, skipped };
}

function pointOnPath(path, length) {
  let lower = 1, upper = path.lengths.length - 1;
  while (lower < upper) {
    const mid = Math.floor((lower + upper) / 2);
    if (path.lengths[mid] < length) lower = mid + 1;
    else upper = mid;
  }
  const a = path.points[lower - 1], b = path.points[lower];
  const amount = (length - path.lengths[lower - 1]) / (path.lengths[lower] - path.lengths[lower - 1]);
  return { x: a.x + (b.x - a.x) * amount, y: a.y + (b.y - a.y) * amount, angle: Math.atan2(b.y - a.y, b.x - a.x) };
}

export function inspectionSamples(paths, spacing, limit = 1600) {
  if (!Number.isFinite(spacing) || spacing < .1 || spacing > 100) throw new Error('Use a sample spacing from 0.1 to 100 mm.');
  const samples = [];
  for (const path of paths) {
    const count = Math.ceil(path.length / spacing);
    if (samples.length + count > limit) throw new Error(`Increase sample spacing to stay within ${limit.toLocaleString()} camera stops.`);
    const width = path.length / count;
    for (let index = 0; index < count; index += 1) {
      const start = index * width, end = (index + 1) * width;
      samples.push({ id: samples.length, path: path.id, start, end, ...pointOnPath(path, (start + end) / 2) });
    }
  }
  return samples;
}

export function opticalFrame(live) {
  const axes = ['x', 'y', 'z'];
  if (!live?.connected || !/^G5[4-9]$/.test(live.workSystem ?? '') || !live.homed || live.positionUnverified ||
      !axes.every((axis) => Number.isFinite(live.work?.[axis]) && Number.isFinite(live.machine?.[axis]) &&
        Number.isFinite(live.workArea?.[axis]?.min) && Number.isFinite(live.workArea?.[axis]?.max))) return null;
  return { connectionId: live.connectionId, homeId: live.homeId, workSystem: live.workSystem,
    offset: Object.fromEntries(axes.map((axis) => [axis, live.machine[axis] - live.work[axis]])) };
}

export function sameOpticalFrame(a, b) {
  return Boolean(a && b && a.connectionId === b.connectionId && a.homeId === b.homeId &&
    a.workSystem === b.workSystem &&
    ['x', 'y', 'z'].every((axis) => Math.abs(a.offset[axis] - b.offset[axis]) <= .005));
}

// Each cross-section compares the expected groove against copper on both
// sides. A median makes the result resistant to isolated shiny pixels.
export function inspectGroove(frame, { center, angle, pixelsPerMm, width, span, threshold, coverage, polarity, mirror = false }) {
  const { data, width: w, height: h } = frame;
  const halfGroove = width * pixelsPerMm / 2;
  if (!Number.isFinite(halfGroove) || halfGroove < 2) return { state: 'review', reason: 'Magnify the image until the groove is at least four pixels wide.' };
  const ux = Math.cos(angle) * (mirror ? -1 : 1), uy = -Math.sin(angle);
  const nx = -uy, ny = ux;
  const length = Math.max(2, Math.min(60, span * pixelsPerMm / 2));
  const values = (offset, t) => {
    const x = Math.round(center.x + ux * t + nx * offset);
    const y = Math.round(center.y + uy * t + ny * offset);
    if (x < 0 || y < 0 || x >= w || y >= h) return null;
    const i = (y * w + x) * 4;
    return data[i] * .2126 + data[i + 1] * .7152 + data[i + 2] * .0722;
  };
  const median = (series) => series.sort((a, b) => a - b)[1];
  const scores = [];
  let clipped = 0;
  for (let row = -5; row <= 5; row += 1) {
    const t = row / 5 * length;
    const left = [-2.2, -1.8, -1.45].map((x) => values(x * halfGroove, t));
    const center = [-.52, 0, .52].map((x) => values(x * halfGroove, t));
    const right = [1.45, 1.8, 2.2].map((x) => values(x * halfGroove, t));
    const readings = [...left, ...center, ...right];
    if (readings.includes(null)) return { state: 'review', reason: 'The expected groove or a shoulder leaves the camera frame.' };
    clipped += readings.filter((n) => n <= 3 || n >= 252).length;
    const middle = median(center), first = median(left), second = median(right);
    scores.push(polarity === 'light' ? middle - Math.max(first, second) : Math.min(first, second) - middle);
  }
  if (clipped > 48) return { state: 'review', reason: 'The image is overexposed or too dark for a reliable comparison.' };
  const score = scores.filter((value) => value >= threshold).length / scores.length;
  return { state: score >= coverage ? 'pass' : 'review', score, contrast: Math.round(scores.reduce((sum, n) => sum + n, 0) / scores.length),
    reason: score >= coverage ? 'Expected groove visible.' : 'The expected groove is faint or interrupted.' };
}

function subsection(path, start, end) {
  return [pointOnPath(path, start), ...path.points.filter((_, i) => path.lengths[i] > start + epsilon && path.lengths[i] < end - epsilon),
    pointOnPath(path, end)];
}

export function opticalSections(paths, samples) {
  if (samples === null) return paths.map(({ id, depth, points }) => ({ path: id, depth, points }));
  const sorted = [...samples].sort((a, b) => a.path - b.path || a.start - b.start);
  const spans = [];
  for (const { path, start, end } of sorted) {
    const last = spans.at(-1);
    if (last?.path === path && start <= last.end + epsilon) last.end = Math.max(last.end, end);
    else spans.push({ path, start, end });
  }
  return spans.map(({ path, start, end }) => {
    const source = paths[path];
    return { path, depth: source.depth, points: subsection(source, start, end) };
  });
}

export function makeOpticalProgram(sections, alignment, setup, limits) {
  const { surface, safe, spindle, feed, plunge, workSystem = 'G54' } = setup;
  if (!/^G5[4-9]$/.test(workSystem)) throw new Error('Select a work offset from G54 to G59 before previewing.');
  if (![surface, safe, spindle, feed, plunge].every(Number.isFinite) || safe < surface + .05 ||
      !Number.isInteger(spindle) || spindle < 1 || spindle > 100_000 || feed < 1 || feed > 5000 ||
      plunge < 1 || plunge > 500) throw new Error('Set the board top, clearance, spindle RPM, cutting feed and plunge feed.');
  if (!sections.length) throw new Error('Select at least one path to preview.');
  const lines = [`G21 G17 G90 G94 ${workSystem}`, 'M5', `G0 Z${format(safe)}`, `M3 S${spindle}`];
  if (!within(safe, limits?.z)) throw new Error('The clearance is outside homed Z travel.');
  for (const { depth, points } of sections) {
    const z = format(surface - depth);
    if (!(depth > epsilon) || !within(z, limits?.z) || z >= surface) throw new Error('A cutting depth is outside homed Z travel.');
    const coordinates = points.map((point) => {
      const { x, y } = opticalPoint(alignment, point);
      if (!within(format(x), limits?.x) || !within(format(y), limits?.y)) throw new Error('A transformed cutting point is outside homed XY travel.');
      return `X${format(x)} Y${format(y)}`;
    });
    lines.push(`G0 ${coordinates[0]}`, `G1 Z${z} F${plunge}`);
    for (const xy of coordinates.slice(1)) lines.push(`G1 ${xy} F${feed}`);
    lines.push(`G0 Z${format(safe)}`);
  }
  lines.push('M5', 'M2');
  if (lines.length > 100_000) throw new Error('The aligned program has too many moves for one job.');
  return lines.join('\n') + '\n';
}
