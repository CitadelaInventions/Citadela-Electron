import { electronDriftMetersPerSecond } from './electronPhysics.js';
import { DEFAULT_METERS_PER_UNIT } from './timePhysics.js';

export const MAX_CLOUD_MARKERS = 75_000;
const MAX_HANDOFFS = 24;
const WIRE_DENSITY = 1200;
const BODY_DENSITY = 280;

function randomFraction(seed) {
  let value = seed ^ (seed >>> 16);
  value = Math.imul(value, 0x7feb352d);
  value ^= value >>> 15;
  value = Math.imul(value, 0x846ca68b);
  return ((value ^ (value >>> 16)) >>> 0) / 4294967296;
}

export function createCarrierNetwork() {
  let particles = [];
  let edges = new Map();
  let nextId = 0;
  let previousTime;
  let wireRadius = 0.043;
  let completedHandoffs = 0;
  let terminalHandoffs = 0;
  const outgoing = new Map();
  const incoming = new Set();
  const sourcePhase = new Map();

  function reset() {
    particles = [];
    edges.clear();
    sourcePhase.clear();
    previousTime = undefined;
    nextId = 0;
    completedHandoffs = 0;
    terminalHandoffs = 0;
  }

  function addParticle(edge, distance) {
    if (particles.length >= MAX_CLOUD_MARKERS) return;
    const id = nextId++;
    const radius = Math.sqrt(randomFraction(id + 487));
    const angle = 2 * Math.PI * randomFraction(id + 857);
    particles.push({ edge, distance, id, visits: 0, alive: true,
      radialX: radius * Math.cos(angle), radialY: radius * Math.sin(angle) });
  }

  function move(particle, elapsed) {
    for (let visit = 0; visit < MAX_HANDOFFS && elapsed > 0; visit += 1) {
      const { edge, distance } = particle;
      if (edge.speed === 0) return;
      const remaining = edge.speed > 0 ? edge.length - distance : distance;
      const travel = Math.abs(edge.speed) * elapsed;
      if (travel <= remaining) {
        particle.distance += edge.speed * elapsed;
        return;
      }
      const choices = outgoing.get(edge.end);
      if (!choices?.length) {
        particle.alive = false;
        return;
      }
      elapsed -= remaining / Math.abs(edge.speed);
      const total = choices.reduce((sum, option) => sum + Math.abs(option.currentA), 0);
      particle.visits += 1;
      let weight = ((Math.imul(particle.id + 1, 2654435761) +
        Math.imul(particle.visits, 1597334677)) >>> 0) / 4294967296 * total;
      let next = choices.at(-1);
      for (const option of choices) {
        weight -= Math.abs(option.currentA);
        if (weight < 0) { next = option; break; }
      }
      completedHandoffs += 1;
      if (edge.inside !== next.inside) terminalHandoffs += 1;
      particle.edge = next;
      particle.distance = next.speed > 0 ? 0 : next.length;
    }
  }

  function update(routes, modelTime, { areaMm2 }) {
    if (modelTime < previousTime) reset();
    const elapsed = Math.max(0, modelTime - (previousTime ?? modelTime));
    previousTime = modelTime;
    wireRadius = Math.sqrt(areaMm2 / Math.PI) / 10 * 0.76;
    const old = edges;
    edges = new Map();
    outgoing.clear();
    incoming.clear();
    let wireLength = 0;
    let bodyLength = 0;
    for (const route of routes) {
      if (!(route.length > 0)) continue;
      const speed = Math.abs(route.currentA) <= 1e-12 ? 0
        : (electronDriftMetersPerSecond(route.currentA, { areaMm2 }) || 0) /
          DEFAULT_METERS_PER_UNIT * (route.holes ? -1 : 1);
      const start = speed > 0 ? route.from : route.to;
      const end = speed > 0 ? route.to : route.from;
      const edge = { ...route, speed, start, end };
      if (edge.inside) bodyLength += edge.length;
      else wireLength += edge.length;
      edges.set(edge.id, edge);
      if (!speed) continue;
      if (!outgoing.has(start)) outgoing.set(start, []);
      outgoing.get(start).push(edge);
      incoming.add(end);
    }

    particles = particles.filter((particle) => {
      const edge = edges.get(particle.edge.id);
      if (!edge) return false;
      particle.distance *= edge.length / particle.edge.length;
      particle.edge = edge;
      move(particle, elapsed);
      return particle.alive;
    });

    const wireSpacing = Math.max(1 / WIRE_DENSITY, wireLength / 50_000);
    const bodySpacing = Math.max(1 / BODY_DENSITY, bodyLength / 25_000);
    for (const edge of edges.values()) {
      const spacing = edge.inside ? bodySpacing : wireSpacing;
      if (!old.has(edge.id)) {
        const count = Math.max(1, Math.round(edge.length / spacing));
        for (let index = 0; index < count; index += 1) {
          const jitter = 0.1 + 0.8 * randomFraction(nextId + 977);
          addParticle(edge, edge.length * (index + jitter) / count);
        }
      }
      if (!edge.speed || incoming.has(edge.start)) {
        sourcePhase.delete(edge.id);
        continue;
      }
      const previous = sourcePhase.get(edge.id);
      const speed = Math.abs(edge.speed);
      const flux = previous?.start === edge.start ? previous.phase + speed * elapsed : 0;
      sourcePhase.set(edge.id, { start: edge.start, phase: flux % spacing });
      const count = Math.min(256, Math.floor(flux / spacing));
      for (let index = 0; index < count && particles.length < MAX_CLOUD_MARKERS; index += 1) {
        const travel = (flux % spacing + index * spacing);
        addParticle(edge, edge.speed > 0 ? 0 : edge.length);
        move(particles.at(-1), travel / speed);
        if (!particles.at(-1).alive) particles.pop();
      }
    }
    for (const id of sourcePhase.keys()) if (!edges.has(id)) sourcePhase.delete(id);
  }

  function draw(emit) {
    for (const { edge, radialX, radialY, id, distance } of particles) {
      const exit = edge.speed > 0 ? edge.length - distance : distance;
      const entrance = edge.length - exit;
      const edgeFade = Math.max(0.06, Math.min(1,
        incoming.has(edge.start) ? 1 : entrance / 0.16,
        outgoing.has(edge.end) ? 1 : exit / 0.16));
      const wireHighlight = id % 512 < 18;
      const bodyHighlight = id % 11 === 0;
      const nearEnd = Math.min(distance, edge.length - distance);
      const crossSection = Math.min(1, nearEnd / 0.16);
      const terminalRadius = Math.min(0.018, wireRadius);
      let radius = terminalRadius + ((edge.inside ? 0.018 : wireRadius) - terminalRadius) * crossSection;
      if (edge.plateEnd !== undefined) {
        const plateDistance = edge.plateEnd ? edge.length - distance : distance;
        radius *= 0.17 + 0.83 * Math.min(1, plateDistance / 0.08);
      }
      const first = radialX * radius;
      const second = radialY * radius;
      edge.sample(distance, (x, y, z, tint, inside, nx, ny, vertical) => {
        const wireBrightness = wireHighlight ? 1 : 0.08;
        const bodyBrightness = bodyHighlight ? 1 : 0.24;
        const brightness = edge.speed ? edgeFade * (wireBrightness + (bodyBrightness - wireBrightness) * inside)
          : 0.08 + 0.10 * inside;
        const scale = 1 + inside * (bodyHighlight ? 1.8 : 0.55);
        // All routes use the same cross-section at an actual terminal so a
        // group retains its lateral position during the handoff.
        emit(x + first * (1 + (nx - 1) * crossSection),
          y + (second * (1 - crossSection) + (first * ny + (vertical ? second : 0)) * crossSection),
          z + (vertical ? 0 : second * crossSection), tint, brightness, scale, id, inside);
      });
    }
  }

  return { update, draw, reset, get markerCount() { return particles.length; },
    get completedHandoffs() { return completedHandoffs; },
    get terminalHandoffs() { return terminalHandoffs; } };
}
