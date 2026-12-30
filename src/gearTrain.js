export const gearTypes = {
  spur: 'Spur gear', idler: 'Idler / reversing gear', helical: 'Helical gear',
  double: 'Double helical gear', herringbone: 'Herringbone gear', internal: 'Internal ring gear',
  compound: 'Compound gear', rack: 'Rack and pinion', bevel: 'Straight bevel gear',
  spiral: 'Spiral bevel gear', zerol: 'Zerol bevel gear', miter: 'Miter gear', 'spiral-miter': 'Spiral miter gear',
  worm: 'Worm', 'worm-wheel': 'Worm wheel',
  crown: 'Crown / face gear', crossed: 'Crossed helical gear',
};
export const pitchRadius = ({ teeth, module }) => teeth * module / 2;
const bevels = new Set(['bevel', 'spiral', 'zerol', 'miter', 'spiral-miter']);
const spiralTypes = new Set(['spiral', 'spiral-miter']), miterTypes = new Set(['miter', 'spiral-miter']);
const special = new Set([...bevels, 'worm', 'worm-wheel', 'crown', 'crossed']);
export const straightProfiles = new Set(['spur', 'idler', 'internal', 'compound', 'rack']);
const styleOf = (gear) => gear.kind ?? 'spur';

export function stagesOf(gear) {
  const first = { ...gear, stage: 0, elevation: gear.elevation ?? 0 };
  if (gear.kind !== 'compound') return [first];
  return [first, { ...first, teeth: gear.secondary, kind: 'spur', stage: 1, elevation: first.elevation + gear.width + gear.module }];
}

export function rackLength(gear) { return gear.teeth * Math.PI * gear.module; }
export function circleOutline(radius, count = 96) {
  return Array.from({ length: count }, (_, index) => {
    const theta = index * 2 * Math.PI / count;
    return { x: radius * Math.cos(theta), y: radius * Math.sin(theta) };
  });
}

export function gearDriveKind(a, b) {
  const first = styleOf(a), second = styleOf(b);
  if (first === 'rack' || second === 'rack') {
    const other = first === 'rack' ? second : first;
    return ['spur', 'idler', 'compound'].includes(other) ? 'rack' : null;
  }
  if (first === 'internal' || second === 'internal') {
    const other = first === 'internal' ? second : first;
    return ['spur', 'idler', 'compound'].includes(other) ? 'internal' : null;
  }
  if (bevels.has(first) && bevels.has(second)) {
    if ((miterTypes.has(first) || miterTypes.has(second)) && a.teeth !== b.teeth) return null;
    if ((first === 'zerol') !== (second === 'zerol') || spiralTypes.has(first) !== spiralTypes.has(second)) return null;
    return spiralTypes.has(first) && a.hand === b.hand ? null : 'bevel';
  }
  if (first === 'worm' && second === 'worm-wheel' || first === 'worm-wheel' && second === 'worm') return 'worm';
  if (first === 'crown' && ['spur', 'idler'].includes(second) || second === 'crown' && ['spur', 'idler'].includes(first)) return 'face';
  if (first === 'crossed' && second === 'crossed') return a.hand === b.hand ? 'crossed' : null;
  if (special.has(first) || special.has(second)) return null;
  if (first === 'helical' || second === 'helical') return first === second && a.hand !== b.hand ? 'external' : null;
  if (first === 'double' || first === 'herringbone' || second === 'double' || second === 'herringbone') {
    return first === second && a.hand !== b.hand ? 'external' : null;
  }
  return 'external';
}

export function gearSpacing(a, b, mode) {
  if (mode === 'internal') return Math.abs(pitchRadius(a) - pitchRadius(b));
  if (mode === 'rack') return pitchRadius(a.kind === 'rack' ? b : a);
  if (mode === 'worm') return pitchRadius(a.kind === 'worm' ? b : a) + 2.3 * a.module;
  return pitchRadius(a) + pitchRadius(b);
}

function twoStageMesh(a, b, fixture) {
  if (Math.abs(a.module - b.module) > .001) return null;
  const mode = gearDriveKind(a, b);
  if (!mode) return null;
  if (mode === 'internal') {
    const ring = a.kind === 'internal' ? a : b, pinion = ring === a ? b : a;
    if (ring.teeth - pinion.teeth < 8) return null;
  }
  const expected = gearSpacing(a, b, mode);
  const axial = Math.min(a.elevation + a.width, b.elevation + b.width) - Math.max(a.elevation, b.elevation);
  if (mode === 'rack') {
    const rack = a.kind === 'rack' ? a : b, pinion = rack === a ? b : a;
    const travel = rack.travel ?? 0;
    if (axial <= .01 || Math.abs(pinion.x - rack.x - travel) >= rackLength(rack) / 2 ||
        Math.abs(Math.abs(rack.y - pinion.y) - expected) > a.module * .25) return null;
    const sign = rack.y > pinion.y ? -1 : 1;
    const motion = sign * pitchRadius(pinion);
    return { mode, ratio: a === pinion ? motion : 1 / motion, a, b, overlap: axial };
  }
  if (Math.abs(Math.hypot(a.x - b.x, a.y - b.y) - expected) > a.module * .25) return null;
  if (!fixture && (special.has(a.kind) || special.has(b.kind))) return null;
  if (!fixture && axial <= .01) return null;
  const teethA = a.kind === 'worm' ? a.starts : a.teeth, teethB = b.kind === 'worm' ? b.starts : b.teeth;
  const ratio = (mode === 'internal' ? 1 : -1) * teethA / teethB;
  return { mode, ratio, a, b, overlap: axial > .01 ? axial : Math.min(a.width, b.width) };
}

export function gearConnections(gears, attachments = []) {
  const links = new Map(attachments.map((link) => [[link.a, link.b].sort().join('\u0000'), link]));
  const stages = new Map(gears.map((gear) => [gear, stagesOf(gear)]));
  const sweep = gears.map((gear, index) => {
    const r = gear.kind === 'rack' ? rackLength(gear) * .5 + Math.abs(gear.travel ?? 0)
      : Math.max(...stages.get(gear).map(pitchRadius), gear.module * 2.3) + gear.module;
    return { gear, index, left: gear.x - r, right: gear.x + r, radius: r };
  }).sort((a, b) => a.left - b.left);
  const result = [];
  for (const [i, entry] of sweep.entries()) for (let j = i + 1; j < sweep.length; j++) {
    const candidate = sweep[j];
    if (candidate.left > entry.right) break;
    if (Math.abs(entry.gear.y - candidate.gear.y) > entry.radius + candidate.radius) continue;
    const first = entry.index < candidate.index ? entry.gear : candidate.gear;
    const second = first === entry.gear ? candidate.gear : entry.gear;
    const fixture = links.get([first.id, second.id].sort().join('\u0000'));
    for (const a of stages.get(first)) for (const b of stages.get(second)) {
      if (fixture && ((fixture.a === first.id ? fixture.stageA : fixture.stageB) !== a.stage ||
          (fixture.a === first.id ? fixture.stageB : fixture.stageA) !== b.stage)) continue;
      const link = twoStageMesh(a, b, fixture);
      if (link) result.push({ ...link, first, second });
    }
  }
  return result;
}

export function driveRatios(links, sourceId) {
  const graph = new Map(), speeds = new Map([[sourceId, 1]]), pending = [sourceId];
  let locked = false;
  function add(from, to, ratio) {
    if (!graph.has(from)) graph.set(from, []);
    graph.get(from).push({ to, ratio });
  }
  for (const { first, second, ratio } of links) { add(first.id, second.id, ratio); add(second.id, first.id, 1 / ratio); }
  for (const from of pending) for (const { to, ratio } of graph.get(from) ?? []) {
    const value = speeds.get(from) * ratio;
    if (!speeds.has(to)) { speeds.set(to, value); pending.push(to); }
    else if (Math.abs(speeds.get(to) - value) > 1e-8 * Math.max(1, Math.abs(value))) locked = true;
  }
  return { speeds, locked };
}

export function turnDrive(gears, drive, delta) {
  if (drive.locked || !Number.isFinite(delta)) return false;
  let fraction = 1;
  for (const gear of gears) {
    const ratio = drive.speeds.get(gear.id);
    if (gear.kind !== 'rack' || !ratio || !delta) continue;
    const end = rackLength(gear) * .45, distance = ratio * delta;
    const proposed = (gear.travel ?? 0) + distance;
    if (Math.abs(proposed) > end) fraction = Math.min(fraction, Math.max(0, (Math.sign(distance) * end - (gear.travel ?? 0)) / distance));
  }
  for (const gear of gears) {
    const step = (drive.speeds.get(gear.id) ?? 0) * delta * fraction;
    if (gear.kind === 'rack') gear.travel = (gear.travel ?? 0) + step;
    else gear.angle = (gear.angle + step) % (2 * Math.PI);
  }
  return fraction < 1;
}
