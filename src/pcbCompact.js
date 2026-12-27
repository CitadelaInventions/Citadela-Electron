import { fitPcbBoardToContents, getPcbFootprints, getPcbNets } from './pcbLayout.js';
import { autoRoutePcb } from './pcbRouteAll.js';
import { getRemainingPcbAirwires, normalizePcbRouting, validatePcbRouting } from './pcbRouting.js';

function footprintBox(part) {
  const theta = part.rotation * Math.PI / 180;
  const cosine = Math.abs(Math.cos(theta)), sine = Math.abs(Math.sin(theta));
  const halfX = (part.width * cosine + part.height * sine) / 2;
  const halfY = (part.width * sine + part.height * cosine) / 2;
  return { ...part,
    left: Math.max(halfX, ...part.pads.map((pad) => part.x - pad.x + pad.diameter / 2)),
    right: Math.max(halfX, ...part.pads.map((pad) => pad.x - part.x + pad.diameter / 2)),
    top: Math.max(halfY, ...part.pads.map((pad) => part.y - pad.y + pad.diameter / 2)),
    bottom: Math.max(halfY, ...part.pads.map((pad) => pad.y - part.y + pad.diameter / 2)),
  };
}

function pack(parts, initial, space, ratio) {
  const occupiedArea = parts.reduce((area, part) => area + (part.left + part.right + space) * (part.top + part.bottom + space), 0);
  const edge = Math.max(2.5, space);
  const target = Math.max(...parts.map((part) => part.left + part.right), Math.sqrt(occupiedArea * ratio)) + edge * 2;
  let left = edge, top = edge, row = 0, right = 0;
  const coordinates = new Map();
  for (const part of parts) {
    const width = part.left + part.right;
    if (left > edge && left + width + edge > target) {
      left = edge;
      top += row + space;
      row = 0;
    }
    coordinates.set(part.componentId, { x: left + part.left, y: top + part.top });
    right = Math.max(right, left + width);
    row = Math.max(row, part.top + part.bottom);
    left += width + space;
  }
  const width = Math.max(10, Math.ceil((right + edge) * 100) / 100);
  const height = Math.max(10, Math.ceil((top + row + edge) * 100) / 100);
  if (width > 500 || height > 500) return null;
  return { ...initial,
    board: { shape: 'rectangle', width, height },
    placements: initial.placements.map((part) => ({ ...part, ...coordinates.get(part.componentId) })),
    traces: [], vias: [],
  };
}

function netOrder(document, pcb, parts) {
  const byId = new Map(parts.map((part) => [part.componentId, part]));
  const adjacency = new Map(parts.map((part) => [part.componentId, new Map()]));
  for (const net of getPcbNets(document, pcb)) {
    const ids = [...new Set(net.terminals.map((ref) => ref.componentId).filter((id) => byId.has(id)))];
    for (const a of ids) for (const b of ids) {
      if (a !== b) adjacency.get(a).set(b, (adjacency.get(a).get(b) ?? 0) + 1);
    }
  }
  const sortByNeighbors = (a, b) => adjacency.get(b.componentId).size - adjacency.get(a.componentId).size;
  const waiting = new Set(parts.toSorted(sortByNeighbors).map((part) => part.componentId));
  const order = [];
  while (waiting.size) {
    const previous = order.at(-1)?.componentId;
    const linked = [...(adjacency.get(previous) ?? [])].filter(([id]) => waiting.has(id)).sort((a, b) => b[1] - a[1]);
    const next = linked[0]?.[0] ?? waiting.values().next().value;
    order.push(byId.get(next));
    waiting.delete(next);
  }
  return order;
}

export function compactPcb(document, { onProgress = () => {} } = {}) {
  const original = normalizePcbRouting(document);
  const parts = getPcbFootprints(document, original).map(footprintBox);
  if (!parts.length) throw new Error('Place at least one footprint before running Compact Automagic.');
  const locked = Boolean(original.native || original.board.shape !== 'rectangle' || original.holes.length ||
    original.texts.length || original.vias.some((via) => !via.netId));
  const originalRemaining = getRemainingPcbAirwires(document, original).length;
  const baseGap = Math.max(.65, original.options.clearance * 2 + original.options.traceWidth);
  const order = locked ? parts : netOrder(document, original, parts);
  const layouts = locked ? [] : [[1, 1.15], [1, 1.95], [1.65, 1.2], [2.4, .9], [3.8, 1.55], [5.5, 1.15]];
  let best;
  for (let index = 0; index <= layouts.length; index += 1) {
    const settings = layouts[index];
    const draft = settings ? pack(order, original, baseGap * settings[0], settings[1]) : original;
    if (!draft) continue;
    try {
      const offer = (progress) => onProgress({ ...progress, candidate: index + 1, candidates: layouts.length + 1 });
      const result = autoRoutePcb({ ...document, pcb: draft }, { onProgress: offer });
      const board = locked ? result.pcb : fitPcbBoardToContents(document, result.pcb);
      const pcb = normalizePcbRouting(document, board);
      const remaining = getRemainingPcbAirwires(document, pcb);
      if (settings && (remaining.length || !validatePcbRouting(document, pcb).valid)) continue;
      const area = pcb.board.width * pcb.board.height;
      if (!best || remaining.length < best.remaining.length || remaining.length === best.remaining.length && area < best.area) {
        best = { ...result, pcb, remaining, area, packed: Boolean(settings), locked };
      }
      if (best?.packed && index >= 1 && (!settings || settings[0] > 1)) break;
    } catch (error) {
      if (!settings) throw error;
    }
  }
  if (!best) throw new Error('No compact placement fit this board.');
  return { ...best, routed: Math.max(best.routed, originalRemaining - best.remaining.length) };
}
