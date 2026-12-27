const types = ['horizontal', 'vertical', 'length', 'coincident', 'parallel', 'perpendicular'];
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const finite = (n) => Number.isFinite(n) && Math.abs(n) <= 3000;

export function snapSketch(point, points, tolerance, grid = .5) {
  let nearest, limit = tolerance;
  for (const candidate of points) {
    const gap = distance(candidate, point);
    if (gap <= limit) { nearest = candidate; limit = gap; }
  }
  if (nearest) return { point: [...nearest], snapped: 'Endpoint' };
  const rounded = point.map((n) => Math.round(n / grid) * grid);
  return { point: distance(point, rounded) < tolerance * .58 ? rounded : [...point], snapped: '' };
}

function crosses(a, b, c, d) {
  const turn = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const epsilon = 1e-8;
  const on = (p, q, r) => Math.abs(turn(p, q, r)) < epsilon &&
    r.every((value, i) => value >= Math.min(p[i], q[i]) - epsilon && value <= Math.max(p[i], q[i]) + epsilon);
  return turn(a, b, c) * turn(a, b, d) < 0 && turn(c, d, a) * turn(c, d, b) < 0 ||
    on(a, b, c) || on(a, b, d) || on(c, d, a) || on(c, d, b);
}

export function solveSketchPath(raw, rules, number, fixedIndex = 0) {
  if (!Array.isArray(raw) || raw.length < 3 || raw.length > 120 || !raw.every((p) => Array.isArray(p) && p.length === 2 && p.every(finite))) {
    throw new Error('A closed sketch needs 3–120 valid vertices.');
  }
  if (!Array.isArray(rules) || rules.length > 80) throw new Error('Use up to 80 sketch constraints.');
  const points = raw.map((p) => [...p]), count = points.length;
  const index = (i) => Number.isInteger(i) && i >= 0 && i < count;
  const constraints = rules.map((rule) => {
    if (!types.includes(rule?.type) || !index(rule.a) ||
        (['parallel', 'perpendicular', 'coincident'].includes(rule.type) && !index(rule.b))) throw new Error('A constraint refers to a missing point or edge.');
    const value = rule.type === 'length' ? number(rule.value) : 0;
    if (rule.type === 'length' && !(value >= .05 && value <= 2500)) throw new Error('An edge length must be 0.05–2,500 mm.');
    return { ...rule, value };
  });
  const direction = (i) => [points[(i + 1) % count][0] - points[i][0], points[(i + 1) % count][1] - points[i][1]];
  function delta(rule) {
    const { type, a, b, value } = rule;
    const [x, y] = direction(a);
    if (type === 'horizontal') return [0, -y];
    if (type === 'vertical') return [-x, 0];
    if (type === 'coincident') return [points[a][0] - points[b][0], points[a][1] - points[b][1]];
    const length = Math.hypot(x, y);
    let targetX = x, targetY = y;
    if (type === 'length') {
      targetX = length > 1e-8 ? x * value / length : value;
      targetY = length > 1e-8 ? y * value / length : 0;
    } else {
      let [dx, dy] = direction(b);
      if (type === 'perpendicular') [dx, dy] = [-dy, dx];
      const reference = Math.hypot(dx, dy);
      if (reference > 1e-8) {
        const scale = (dx * x + dy * y < 0 ? -1 : 1) * length / reference;
        targetX = dx * scale; targetY = dy * scale;
      }
    }
    return [targetX - x, targetY - y];
  }
  for (let pass = 0; pass < 48; pass++) {
    for (const constraint of constraints) {
      const first = constraint.a;
      const second = constraint.type === 'coincident' ? constraint.b : (first + 1) % count;
      const diff = delta(constraint);
      const before = first === fixedIndex ? 0 : second === fixedIndex ? 1 : .5;
      for (let axis = 0; axis < 2; axis++) {
        points[first][axis] -= diff[axis] * before;
        points[second][axis] += diff[axis] * (1 - before);
      }
    }
  }
  if (constraints.some((rule) => Math.hypot(...delta(rule)) > .025)) throw new Error('The active constraints conflict at this position.');
  for (let i = 0; i < count; i++) {
    if (!points[i].every(finite) || distance(points[i], points[(i + 1) % count]) < .02) {
      throw new Error('The sketch contains a collapsed edge.');
    }
    for (let j = i + 2; j < count; j++) if (!(i === 0 && j === count - 1) &&
      crosses(points[i], points[(i + 1) % count], points[j], points[(j + 1) % count])) {
      throw new Error('A closed profile cannot cross itself.');
    }
  }
  return points;
}
