import { driveRatios, gearConnections, gearFloor, pitchRadius } from './gearTrain.js';

export const planetaryMembers = ['sun', 'ring', 'carrier'];
export const planetaryRoles = ['fixed', 'input', 'output'];
export const memberNames = { sun: 'Sun', ring: 'Ring', carrier: 'Carrier' };
export const membersOf = (set) => [...planetaryMembers.map((member) => set[member]), ...set.planets];

export function assignPlanetaryRole(set, role, member) {
  const prior = planetaryRoles.find((key) => set[key] === member);
  if (!prior || !planetaryRoles.includes(role) || prior === role) return;
  [set[prior], set[role]] = [set[role], member];
}

export function planetaryRatios(sunTeeth, ringTeeth, planetTeeth, fixed, input) {
  const coefficient = { sun: sunTeeth, ring: ringTeeth, carrier: -sunTeeth - ringTeeth };
  const output = planetaryMembers.find((key) => key !== fixed && key !== input);
  if (!planetTeeth || !output || !planetaryMembers.includes(fixed) || !planetaryMembers.includes(input) || fixed === input) return null;
  const rates = { [fixed]: 0, [input]: 1, [output]: -coefficient[input] / coefficient[output] };
  rates.planet = rates.carrier - sunTeeth / planetTeeth * (rates.sun - rates.carrier);
  return rates;
}

export function findLegacyPlanetarySets(gears) {
  const results = [], claimed = new Set();
  for (const ring of gears) {
    if (ring.kind !== 'internal') continue;
    const sun = gears.find((gear) => gear.kind === 'spur' && !claimed.has(gear.id) &&
      gear.module === ring.module && gearFloor(gear) === gearFloor(ring) && Math.hypot(gear.x - ring.x, gear.y - ring.y) < .01);
    if (!sun || (ring.teeth + sun.teeth) % 3) continue;
    const teeth = (ring.teeth - sun.teeth) / 2, orbit = pitchRadius(sun) + teeth * sun.module / 2;
    const planets = gears.filter((gear) => gear.kind === 'idler' && !claimed.has(gear.id) &&
      gear.teeth === teeth && gear.module === sun.module && gearFloor(gear) === gearFloor(sun) &&
      Math.abs(Math.hypot(gear.x - sun.x, gear.y - sun.y) - orbit) < .02);
    if (planets.length !== 3) continue;
    const phase = (gear) => Math.atan2(gear.y - sun.y, gear.x - sun.x);
    const start = phase(planets[0]);
    if (planets.slice(1).some((planet) => Math.abs(Math.cos(phase(planet) - start) + .5) > .01) ||
        Math.abs(Math.cos(phase(planets[1]) - phase(planets[2])) + .5) > .01) continue;
    results.push({ ring, sun, planets, start, orbit });
    for (const gear of [ring, sun, ...planets]) claimed.add(gear.id);
  }
  return results;
}

export function buildGearDrive(gears, attachments, assemblies, sourceId, heights) {
  const byId = new Map(gears.map((gear) => [gear.id, gear]));
  const setFor = new Map(), fixed = new Set(), mobile = new Set();
  const virtualLinks = [];
  for (const set of assemblies) {
    const sun = byId.get(set.sun), ring = byId.get(set.ring), planet = byId.get(set.planets[0]);
    const rates = sun && ring && planet && planetaryRatios(sun.teeth, ring.teeth, planet.teeth, set.fixed, set.input);
    if (!rates) continue;
    const input = byId.get(set[set.input]);
    for (const id of membersOf(set)) setFor.set(id, set);
    for (const id of set.planets) mobile.add(id);
    fixed.add(set[set.fixed]);
    const add = (id, ratio) => {
      const second = byId.get(id);
      if (second && second !== input && ratio) virtualLinks.push({ first: input, second, ratio });
    };
    for (const member of planetaryMembers) add(set[member], rates[member]);
    for (const id of set.planets) add(id, rates.planet);
  }
  const actual = gearConnections(gears, attachments, heights).filter(({ first, second }) => {
    const assembly = setFor.get(first.id);
    return (!assembly || assembly !== setFor.get(second.id)) && !mobile.has(first.id) && !mobile.has(second.id);
  });
  const plan = driveRatios([...actual, ...virtualLinks], sourceId);
  for (const id of fixed) {
    if (plan.speeds.has(id)) plan.locked = true;
    plan.speeds.set(id, 0);
  }
  return { ...plan, fixed, orbits: assemblies };
}
