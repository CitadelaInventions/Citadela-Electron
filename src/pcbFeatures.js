import { getPcbFootprints, getPcbNets } from './pcbLayout.js';

const MAX_FEATURES = 2000;
const round = (value) => Math.round(value * 1000) / 1000;
const finite = (value) => typeof value === 'number' && Number.isFinite(value);
const inRange = (value, min, max) => finite(value) && value >= min && value <= max;
const validId = (id, prefix) => typeof id === 'string' &&
  new RegExp(`^${prefix}[1-9][0-9]{0,5}$`).test(id);

function boardContains(board, point, margin = 0) {
  if (!board || !finite(point.x) || !finite(point.y) ||
      point.x < margin || point.y < margin ||
      point.x > board.width - margin || point.y > board.height - margin) return false;
  if (board.shape !== 'polygon') return true;
  const vertices = board.points;
  if (!Array.isArray(vertices) || vertices.length < 3) return false;
  // Check the entire circular feature against the outline, including concave edges.
  for (let step = 0; step < 16; step += 1) {
    const theta = step * Math.PI / 8;
    const sample = { x: point.x + margin * Math.cos(theta),
      y: point.y + margin * Math.sin(theta) };
    let inside = false;
    for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i++) {
      const a = vertices[i], b = vertices[j];
      if ((a.y > sample.y) !== (b.y > sample.y) &&
          sample.x < (b.x - a.x) * (sample.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
    }
    if (!inside) return false;
  }
  return true;
}

function normalizeVia(raw, board, nets, native) {
  if (native && validId(raw?.id, 'V') && inRange(raw.diameter, .01, 40) && inRange(raw.drill, .005, raw.diameter) &&
      finite(raw.x) && finite(raw.y) && (!raw.netId || nets.has(raw.netId))) {
    return { ...raw, layers: raw.layers?.filter((layer) => ['F.Cu', 'B.Cu'].includes(layer)) ?? ['F.Cu', 'B.Cu'] };
  }
  if (!validId(raw?.id, 'V') || !inRange(raw?.diameter, .4, 5) ||
      !inRange(raw?.drill, .2, 4) || raw.drill > raw.diameter - .3 ||
      !boardContains(board, raw, raw.diameter / 2 + .25)) return null;
  const netId = raw.netId == null || raw.netId === '' ? null : raw.netId;
  if (netId !== null && !nets.has(netId)) return null;
  return { id: raw.id, x: round(raw.x), y: round(raw.y),
    diameter: round(raw.diameter), drill: round(raw.drill), netId };
}

function normalizeHole(raw, board, native) {
  if (native && validId(raw?.id, 'H') && inRange(raw.diameter, .005, 60) && finite(raw.x) && finite(raw.y)) {
    return { ...raw, plated: Boolean(raw.plated) };
  }
  if (!validId(raw?.id, 'H') || !inRange(raw?.diameter, .3, 20) ||
      typeof raw.plated !== 'boolean' ||
      !boardContains(board, raw, raw.diameter / 2 + (raw.plated ? .6 : 0) + .25)) return null;
  return { id: raw.id, x: round(raw.x), y: round(raw.y),
    diameter: round(raw.diameter), plated: raw.plated };
}

function normalizeText(raw, board) {
  if (!validId(raw?.id, 'S') || !boardContains(board, raw) ||
      typeof raw.text !== 'string' || raw.text.length > 80 || !raw.text.trim() ||
      !inRange(raw.size, .6, 10) || !inRange(raw.rotation, 0, 359) ||
      !['F.SilkS', 'B.SilkS'].includes(raw.layer)) return null;
  return { id: raw.id, x: round(raw.x), y: round(raw.y), text: raw.text,
    size: round(raw.size), rotation: round(raw.rotation), layer: raw.layer };
}

function normalizeRows(rows, prefix, normalize, limit = MAX_FEATURES) {
  const result = [];
  const seen = new Set();
  for (const raw of Array.isArray(rows) ? rows.slice(0, limit) : []) {
    const feature = normalize(raw);
    if (!feature || seen.has(feature.id)) continue;
    seen.add(feature.id);
    result.push(feature);
  }
  return result;
}

/** Board features are saved as data; invalid imported records cannot create geometry. */
export function normalizePcbFeatures(document, pcb) {
  const board = pcb?.board;
  const nets = new Set(getPcbNets(document, pcb).map((net) => net.id));
  return {
    vias: normalizeRows(pcb?.vias, 'V', (raw) => normalizeVia(raw, board, nets, pcb.native), pcb.native ? 20000 : MAX_FEATURES),
    holes: normalizeRows(pcb?.holes, 'H', (raw) => normalizeHole(raw, board, pcb.native)),
    texts: normalizeRows(pcb?.texts, 'S', (raw) => normalizeText(raw, board)),
  };
}

const KEY = { via: ['vias', 'V'], hole: ['holes', 'H'], text: ['texts', 'S'] };
export const DEFAULT_PCB_VIA = Object.freeze({ diameter: 1.6, drill: .6, netId: null });
const DEFAULTS = {
  via: DEFAULT_PCB_VIA,
  hole: { diameter: 3.2, plated: false },
  text: { text: 'TEXT', size: 1.5, rotation: 0, layer: 'F.SilkS' },
};

function withFeatures(document, pcb) {
  return { ...pcb, ...normalizePcbFeatures(document, pcb) };
}

function nextId(rows, prefix) {
  const used = new Set(rows.map((item) => item.id));
  for (let index = 1; index <= MAX_FEATURES; index += 1) {
    if (!used.has(`${prefix}${index}`)) return `${prefix}${index}`;
  }
  throw new Error('The board has reached its feature limit.');
}

function ensureNormalized(document, pcb, kind, candidate) {
  const [list] = KEY[kind];
  const normalized = normalizePcbFeatures(document, { ...pcb,
    [list]: [candidate] })[list][0];
  if (!normalized || normalized.id !== candidate.id) {
    throw new Error(`${kind === 'via' ? 'Via' : kind === 'hole' ? 'Drill hole' : 'Silkscreen text'} must fit inside the board and use valid properties.`);
  }
  return normalized;
}

function pointSegmentDistance(point, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const length2 = dx * dx + dy * dy;
  if (length2 < 1e-8) return Math.hypot(point.x - a.x, point.y - a.y);
  const t = Math.max(0, Math.min(1,
    ((point.x - a.x) * dx + (point.y - a.y) * dy) / length2));
  return Math.hypot(point.x - a.x - t * dx, point.y - a.y - t * dy);
}

function ensureClearance(document, pcb, kind, candidate) {
  if (kind === 'text') return;
  const clearance = pcb.options?.clearance ?? .25;
  const radius = kind === 'via' ? candidate.diameter / 2 :
    candidate.diameter / 2 + (candidate.plated ? .6 : 0);
  const pads = getPcbFootprints(document, pcb).flatMap((footprint) => footprint.pads);
  if (pads.some((pad) => Math.hypot(candidate.x - pad.x, candidate.y - pad.y) <
      radius + pad.diameter / 2 + clearance)) {
    throw new Error('Move this item clear of component pads.');
  }
  const features = [...pcb.vias.map((via) => ({ kind: 'via', ...via })),
    ...pcb.holes.map((hole) => ({ kind: 'hole', ...hole }))];
  if (features.some((other) => other.id !== candidate.id &&
      Math.hypot(candidate.x - other.x, candidate.y - other.y) <
        radius + (other.kind === 'via' ? other.diameter / 2 :
          other.diameter / 2 + (other.plated ? .6 : 0)) + clearance)) {
    throw new Error('Move this item clear of other vias and holes.');
  }
  for (const trace of pcb.traces ?? []) {
    if (kind === 'via' && candidate.netId && candidate.netId === trace.netId) continue;
    if (trace.points?.slice(1).some((end, index) =>
      pointSegmentDistance(candidate, trace.points[index], end) <
        radius + trace.width / 2 + clearance)) {
      throw new Error('Move this item clear of copper traces.');
    }
  }
}

export function addPcbFeature(document, pcb, kind, x, y, settings = {}) {
  if (!KEY[kind]) throw new Error('Choose a supported PCB placement tool.');
  const current = withFeatures(document, pcb);
  const [list, prefix] = KEY[kind];
  const candidate = { ...DEFAULTS[kind], ...settings,
    id: nextId(current[list], prefix), x, y };
  const feature = ensureNormalized(document, current, kind, candidate);
  ensureClearance(document, current, kind, feature);
  return { ...current, [list]: [...current[list], feature] };
}

export function updatePcbFeature(document, pcb, kind, id, changes) {
  if (!KEY[kind]) throw new Error('Choose a supported PCB feature.');
  const current = withFeatures(document, pcb);
  const [list] = KEY[kind];
  const existing = current[list].find((item) => item.id === id);
  if (!existing) throw new Error('The selected PCB feature no longer exists.');
  if (kind === 'via' && changes.netId !== undefined && changes.netId !== existing.netId &&
      current.traces?.some((trace) => trace.from?.viaId === id || trace.to?.viaId === id)) {
    throw new Error('Remove traces attached to this via before changing its net.');
  }
  const updated = ensureNormalized(document, current, kind, { ...existing, ...changes, id });
  ensureClearance(document, current, kind, updated);
  return { ...current, [list]: current[list].map((item) => item.id === id ? updated : item) };
}

export function removePcbFeature(document, pcb, kind, id) {
  if (!KEY[kind]) throw new Error('Choose a supported PCB feature.');
  const current = withFeatures(document, pcb);
  const [list] = KEY[kind];
  return { ...current, [list]: current[list].filter((item) => item.id !== id) };
}
