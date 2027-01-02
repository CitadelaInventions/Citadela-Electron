import { findPcbLayerRoute } from './pcbAutoRoute.js';
import { addPcbFeature } from './pcbFeatures.js';
import { getPcbConnectionGroups, getRemainingPcbAirwires, normalizePcbRouting, routePcbPads } from './pcbRouting.js';
import { distance, terminalKey } from './pcbRouteGeometry.js';

const pairKey = ({ from, to }) => JSON.stringify([terminalKey(from), terminalKey(to)].sort());

function installLayerRoute(document, pcb, wire, legs, width) {
  let draft = pcb;
  const endpoints = [wire.from];
  for (const leg of legs.slice(0, -1)) {
    const { x, y } = leg.points.at(-1);
    draft = addPcbFeature(document, draft, 'via', x, y, { netId: wire.netId });
    endpoints.push({ viaId: draft.vias.at(-1).id });
  }
  endpoints.push(wire.to);
  for (const [index, { layer, points }] of legs.entries()) {
    draft = routePcbPads(document, draft, endpoints[index], endpoints[index + 1], {
      layer, width, waypoints: points.slice(1, -1), fixedPath: true,
    });
  }
  return draft;
}

function connect(document, pcb, wire) {
  try { return routePcbPads(document, pcb, wire.from, wire.to); }
  catch { /* Try the other copper layer through clear vias. */ }
  const surfaceContact = [wire.from, wire.to].some(({ layers }) => layers?.length === 1);
  const width = surfaceContact ? .15 : pcb.options.traceWidth;
  const layer = wire.from.layers?.[0] ?? wire.to.layers?.[0] ?? pcb.options.copperLayer;
  if (surfaceContact) {
    try { return routePcbPads(document, pcb, wire.from, wire.to, { width, layer }); }
    catch { /* A layer transition can still free the route. */ }
  }
  const excludedVias = new Set();
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const routing = width === pcb.options.traceWidth ? pcb : { ...pcb, options: { ...pcb.options, traceWidth: width } };
    const legs = findPcbLayerRoute(document, routing, { ...wire.from, netId: wire.netId }, wire.to, excludedVias);
    if (!legs) break;
    try { return installLayerRoute(document, pcb, wire, legs, width); }
    catch {
      // The completed route also checks clearance between new vias and its own trace segments.
      for (const { points } of legs.slice(0, -1)) {
        const { x, y } = points.at(-1);
        excludedVias.add(`${x},${y}`);
      }
    }
  }
  return null;
}

function alternatives({ netId, groups }, failed) {
  const candidates = [];
  for (const [index, first] of groups.entries()) {
    for (const second of groups.slice(index + 1)) {
      let closest = null;
      for (const from of first.members) for (const to of second.members) {
        const gap = distance(from, to);
        if (closest && gap >= closest.gap) continue;
        const pair = { from, to, netId, gap };
        if (!failed.has(pairKey(pair))) closest = pair;
      }
      if (closest) candidates.push(closest);
    }
  }
  return candidates.sort((a, b) => a.gap - b.gap);
}

function routePass(document, original, guides, onProgress) {
  const total = guides.length;
  let pcb = original;
  let routed = 0;
  const failed = new Set();
  function attempt(wire) {
    const next = connect(document, pcb, wire);
    if (next) { pcb = next; routed += 1; }
    else failed.add(pairKey(wire));
    onProgress({ total, routed, vias: pcb.vias.length - original.vias.length });
    return Boolean(next);
  }
  onProgress({ total, routed, vias: 0 });
  for (const wire of guides) attempt(wire);

  // When a nearest pad is blocked, try the other pads and already connected vias in its net.
  for (const { netId, groups } of getPcbConnectionGroups(document, pcb)) {
    let remaining = { netId, groups };
    const limit = Math.max(12, groups.length * 3);
    for (let tries = 0; tries < limit && remaining; tries += 1) {
      const alternative = alternatives(remaining, failed)[0];
      if (!alternative) break;
      if (attempt(alternative)) remaining = getPcbConnectionGroups(document, pcb).find((net) => net.netId === netId);
    }
  }
  const remaining = getRemainingPcbAirwires(document, pcb);
  return { pcb, total, remaining, routed: total - remaining.length, vias: pcb.vias.length - original.vias.length };
}

export function autoRoutePcb(document, { onProgress = () => {} } = {}) {
  const original = normalizePcbRouting(document);
  const guides = getRemainingPcbAirwires(document, original)
    .sort((a, b) => distance(a.from, a.to) - distance(b.from, b.to));
  const primary = routePass(document, original, guides, onProgress);
  if (!primary.routed || !primary.remaining.length) return primary;

  // Give blocked nets first choice of space on a retry. The saved copper is the same in both passes.
  const blocked = new Set(primary.remaining.map(({ netId }) => netId));
  const order = [...guides].sort((a, b) => Number(blocked.has(b.netId)) - Number(blocked.has(a.netId)));
  if (order.every((wire, index) => wire === guides[index])) return primary;
  const retry = routePass(document, original, order, (progress) => onProgress({ ...progress, retry: true }));
  return retry.routed > primary.routed || retry.routed === primary.routed && retry.vias < primary.vias ? retry : primary;
}
