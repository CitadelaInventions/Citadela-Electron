import { electronDriftMetersPerSecond } from './electronPhysics.js';
import { SIGNAL_VISIBLE_CURRENT_A } from './signalFlow.js';
import { DEFAULT_METERS_PER_UNIT } from './timePhysics.js';

const MAX_MARKERS = 14000;
const MAX_HANDOFFS = 24;

export function createCarrierNetwork() {
  let particles = [];
  let edges = new Map();
  let nextId = 0;
  let previousTime;
  let previousMode;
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
    if (particles.length >= MAX_MARKERS) return;
    particles.push({ edge, distance, id: nextId++, visits: 0, alive: true });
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
      particle.previousEdge = edge;
      particle.edge = next;
      particle.distance = next.speed > 0 ? 0 : next.length;
    }
  }

  function update(routes, modelTime, { mode, signalSpeed, areaMm2 }) {
    if (mode !== previousMode || modelTime < previousTime) reset();
    const elapsed = Math.max(0, modelTime - (previousTime ?? modelTime));
    previousTime = modelTime;
    previousMode = mode;
    const signal = mode === 'signal';
    const old = edges;
    edges = new Map();
    outgoing.clear();
    incoming.clear();
    let activeLength = 0;
    for (const route of routes) {
      const active = Math.abs(route.currentA) > (signal ? SIGNAL_VISIBLE_CURRENT_A : 1e-12);
      if ((!active && signal) || !(route.length > 0)) continue;
      const speed = !active ? 0 : signal ? Math.sign(route.currentA) * signalSpeed
        : (electronDriftMetersPerSecond(route.currentA, { areaMm2 }) || 0) /
          DEFAULT_METERS_PER_UNIT * (route.holes ? -1 : 1);
      const start = speed > 0 ? route.from : route.to;
      const end = speed > 0 ? route.to : route.from;
      const edge = { ...route, speed, start, end };
      activeLength += edge.length;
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

    const densityBudget = signal ? 4600 : MAX_MARKERS;
    const spacing = Math.max(signal ? 1.65 : 0.026, activeLength / (densityBudget * 0.75));
    for (const edge of edges.values()) {
      if (!old.has(edge.id)) {
        const count = Math.max(1, Math.round(edge.length / spacing));
        for (let index = 0; index < count; index += 1) {
          addParticle(edge, edge.length * (index + 0.5) / count);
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
      for (let index = 0; index < count && particles.length < MAX_MARKERS; index += 1) {
        const travel = (flux % spacing + index * spacing);
        addParticle(edge, edge.speed > 0 ? 0 : edge.length);
        move(particles.at(-1), travel / speed);
        if (!particles.at(-1).alive) particles.pop();
      }
    }
    for (const id of sourcePhase.keys()) if (!edges.has(id)) sourcePhase.delete(id);
  }

  function draw(emit) {
    const signal = previousMode === 'signal';
    for (const { edge, previousEdge, id, distance } of particles) {
      const exit = edge.speed > 0 ? edge.length - distance : distance;
      const entrance = edge.length - exit;
      const edgeFade = Math.max(0.06, Math.min(1,
        incoming.has(edge.start) ? 1 : entrance / 0.16,
        outgoing.has(edge.end) ? 1 : exit / 0.16));
      const highlight = signal || id % 7 === 0;
      const brightness = edge.speed ? edgeFade * (highlight ? 1 : 0.43) : 0.24;
      edge.sample(distance, (x, y, z, tint, inside) => {
        const scale = 1 + inside * (signal ? 0.65 : highlight ? 1.8 : 0.55);
        emit(x, y, z, tint, brightness, scale, id);
      });
      if (!signal) continue;
      for (let index = 1; index <= 2; index += 1) {
        const tail = 0.14 * index;
        const current = entrance >= tail;
        const segment = current ? edge : previousEdge;
        if (!segment || !current && (segment.end !== edge.start || segment.length < tail - entrance)) continue;
        const along = current ? distance - Math.sign(edge.speed) * tail
          : segment.speed > 0 ? segment.length - (tail - entrance) : tail - entrance;
        segment.sample(along, (x, y, z, tint, inside) => {
          emit(x, y, z, tint, brightness * (1 - 0.27 * index), 1 + inside * 0.65, id);
        });
      }
    }
  }

  return { update, draw, reset, get markerCount() { return particles.length; },
    get completedHandoffs() { return completedHandoffs; },
    get terminalHandoffs() { return terminalHandoffs; } };
}
