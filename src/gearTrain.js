export const gearTypes = {
  spur: 'Spur gear', idler: 'Idler / reversing gear', helical: 'Helical gear',
  double: 'Double helical gear', herringbone: 'Herringbone gear', internal: 'Internal ring gear',
  compound: 'Compound gear', rack: 'Rack and pinion', bevel: 'Straight bevel gear',
  spiral: 'Spiral bevel gear', zerol: 'Zerol bevel gear', miter: 'Miter gear', 'spiral-miter': 'Spiral miter gear',
  worm: 'Worm', 'worm-wheel': 'Worm wheel',
  crown: 'Crown / face gear', crossed: 'Crossed helical gear',
};
export const pitchRadius = ({ teeth, module }) => teeth * module / 2;
export const floorPitch = 28;
export const maxGearFloor = 63;
export const gearFloor = (gear) => gear.floor ?? 0;
export const gearHeight = (gear) => gearFloor(gear) * floorPitch + (gear.elevation ?? 0);
const bevels = new Set(['bevel', 'spiral', 'zerol', 'miter', 'spiral-miter']);
const spiralTypes = new Set(['spiral', 'spiral-miter']), miterTypes = new Set(['miter', 'spiral-miter']);
const special = new Set([...bevels, 'worm', 'worm-wheel', 'crown', 'crossed']);
export const straightProfiles = new Set(['spur', 'idler', 'internal', 'compound', 'rack', 'carrier']);
const styleOf = (gear) => gear.kind ?? 'spur';

export function stagesOf(gear) {
  const first = { ...gear, stage: 0, elevation: gearHeight(gear) };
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
export function carrierExtent(gear) { return gear.orbitRadius + gear.module * 2.8; }
export function gearContactPitch({ a, b, mode }) {
  const rack = a.kind === 'rack' ? a : b.kind === 'rack' ? b : null;
  if (rack) return { x: (rack === a ? b : a).x, y: rack.y };
  const dx = b.x - a.x, dy = b.y - a.y;
  const sign = mode === 'internal' && a.kind !== 'internal' ? -1 : 1;
  const share = sign * pitchRadius(a) / (Math.hypot(dx, dy) || 1);
  return { x: a.x + dx * share, y: a.y + dy * share };
}
export function contactAt(pair, positions) {
  const pose = (gear) => {
    const current = positions.get(gear.id);
    return current ? { ...gear, x: current.x, y: current.y, angle: current.angle, travel: current.travel } : gear;
  };
  return { ...pair, a: pose(pair.a), b: pose(pair.b) };
}

export function gearDriveKind(a, b) {
  const first = styleOf(a), second = styleOf(b);
  if (first === 'carrier' || second === 'carrier') return null;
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
  if (gearFloor(a) !== gearFloor(b)) return null;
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
    if (fixture?.kind === 'shaft') {
      if (first.kind !== 'rack' && second.kind !== 'rack' && !first.tilt && !second.tilt &&
          gearFloor(first) !== gearFloor(second) && Math.hypot(first.x - second.x, first.y - second.y) < .02) {
        result.push({ mode: 'shaft', ratio: 1, first, second, a: stages.get(first)[0], b: stages.get(second)[0] });
      }
      continue;
    }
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
  if (drive.orbits?.length && delta && fraction) {
    const members = new Map(gears.map((gear) => [gear.id, gear]));
    for (const { carrier, planets } of drive.orbits) {
      const step = (drive.speeds.get(carrier) ?? 0) * delta * fraction;
      const axle = members.get(carrier);
      if (!axle || !step) continue;
      const sin = Math.sin(step), cos = Math.cos(step);
      for (const id of planets) {
        const gear = members.get(id);
        if (!gear) continue;
        const x = gear.x - axle.x, y = gear.y - axle.y;
        gear.x = axle.x + x * cos - y * sin;
        gear.y = axle.y + x * sin + y * cos;
      }
    }
  }
  return fraction < 1;
}
