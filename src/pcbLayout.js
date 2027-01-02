import { getComponentDefinition } from './componentCatalog.js';
import { UNO_ALIASES, UNO_BOARD } from './arduinoUno.js';
import { getElectricalModel } from './electricalPartsCatalog.js';
import { componentPackage, packagePinAliases } from './componentPackages.js';

/** PCB coordinates are millimetres, with (0, 0) at the board's upper-left. */
const MIN_SIZE = 10;
const MAX_SIZE = 500;
const EDGE_GAP = 2;
const FOOTPRINT_IDS = Object.freeze({
  resistor: 'Resistor_THT:R_Axial_DIN0207_L6.3mm_D2.5mm_P7.62mm_Horizontal',
  diode: 'Diode_THT:D_DO-35_SOD27_P7.62mm_Horizontal',
  led: 'LED_THT:LED_D5.0mm',
});

const number = (value, fallback) => Number.isFinite(value) ? value : fallback;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const round = (value) => Math.round(value * 100) / 100;
const rotatePoint = (x, y, angle) => {
  const radians = angle * Math.PI / 180;
  const c = Math.cos(radians);
  const s = Math.sin(radians);
  return { x: x * c - y * s, y: x * s + y * c };
};
const componentKey = (componentId, pinId) => `${componentId}:${pinId}`;

export function validateNativePcbData(input) {
  const native = input?.native;
  if (!native) return;
  const validPoint = (p) => Boolean(p && Number.isFinite(p.x) && Number.isFinite(p.y) && Math.abs(p.x) <= 1000 && Math.abs(p.y) <= 1000);
  const validPath = (path) => Array.isArray(path) && path.length <= 8000 && path.every(validPoint);
  const validRings = (rings) => Array.isArray(rings) && rings.every(validPath);
  const validLayers = (values) => Array.isArray(values) && values.every((layer) => ['F.Cu', 'B.Cu'].includes(layer));
  const validPads = (pads) => Array.isArray(pads) && pads.length <= 4000 && pads.every((pad) =>
    validPoint(pad) && typeof pad.pinId === 'string' && validLayers(pad.layers) && validRings(pad.rings) &&
    (!pad.drill || validPoint(pad.drill) && Number.isFinite(pad.drill.diameter) &&
      (!pad.drill.path || validPath(pad.drill.path))));
  if (!Array.isArray(native.parts) || native.parts.length > 3000 || !native.parts.every((part) =>
      part && /^PCB-\d+$/.test(part.id) && typeof part.ref === 'string' && typeof part.name === 'string' &&
      Number.isFinite(part.width) && Number.isFinite(part.height) && validPads(part.pads)) ||
    !Array.isArray(native.nets) || !native.nets.every((net) => net && /^N\d+$/.test(net.id) && typeof net.name === 'string') ||
    !Array.isArray(native.copper) || !native.copper.every((group) => group && validLayers([group.layer]) && validRings(group.rings)) ||
    !validRings(native.cutouts) || !Array.isArray(native.warnings) || !native.warnings.every((warning) => typeof warning === 'string') ||
    !Array.isArray(input.placements) || !input.placements.every(validPoint) ||
    !Array.isArray(input.junctions) || !input.junctions.every(validPoint)) {
    throw new Error('Invalid editable PCB data in the saved project.');
  }
}

function footprintSize(component) {
  const profile = componentPackage(component.type);
  if (profile) return { width: profile.width, height: profile.height };
  const model = getComponentDefinition(component.type)?.electricalModel ?? component.type;
  const packageSize = getElectricalModel(component.catalogPartId)?.dimensionsMm;
  if (packageSize?.length >= 2) {
    return { width: Math.max(6, packageSize[0] + 2.6), height: Math.max(5, packageSize[1] + 2.6) };
  }
  if (component.type === 'arduino_uno') return { width: UNO_BOARD.widthMm, height: UNO_BOARD.heightMm };
  if (component.type === 'arduino_nano') return { width: 45, height: 18 };
  if (model === 'resistor') return { width: 10, height: 3.2 };
  if (model === 'led' || component.type === 'rgb_led') return { width: 6, height: 6 };
  if (['diode', 'schottky', 'zener', 'photodiode'].includes(model)) {
    return { width: 9, height: 3.5 };
  }
  if (model === 'capacitor') return { width: 6, height: 5 };
  if (model === 'inductor') return { width: 8, height: 6 };
  if (['npn', 'pnp', 'nmos', 'pmos'].includes(model)) return { width: 6, height: 5 };
  if (model === 'dc_motor' || model === 'servo') return { width: 18, height: 13 };
  if (model === 'relay') return { width: 18, height: 13 };
  if (model === 'battery') return { width: 20, height: 10 };
  if (['and', 'or', 'not', 'nand', 'nor', 'xor', 'xnor', 'comparator', 'opamp'].includes(model)) {
    return { width: 10, height: 8 };
  }
  return { width: 10, height: 7 };
}

function isBoardPart(component) {
  // Ground is an electrical reference, not a component to place on the PCB.
  return component?.type !== 'ground' && Boolean(getComponentDefinition(component?.type));
}

function padLocals(component, width, height) {
  const definition = getComponentDefinition(component.type);
  const pins = definition?.pins ?? [];
  const model = definition?.electricalModel ?? component.type;
  if (component.type === 'arduino_uno') {
    return pins.map((pin, index) => ({ pin, number: `${index + 1}`,
      x: round(pin.x / UNO_BOARD.width * width), y: round(pin.y / UNO_BOARD.height * height) }));
  }
  if (component.type === 'resistor') {
    return pins.map((pin, index) => ({ pin, number: `${index + 1}`,
      x: index ? 3.81 : -3.81, y: 0 }));
  }
  if (component.type === 'led') {
    return pins.map((pin) => ({ pin, number: pin.id === 'a' ? '2' : '1',
      x: pin.id === 'a' ? -1.27 : 1.27, y: 0 }));
  }
  if (model === 'diode' && component.type === 'diode') {
    return pins.map((pin) => ({ pin, number: pin.id === 'a' ? '2' : '1',
      x: pin.id === 'a' ? -3.81 : 3.81, y: 0 }));
  }
  if (definition?.hardware) {
    const extent = Math.max(.5, ...pins.map(({ y }) => Math.abs(y)));
    return pins.map((pin) => ({ pin,
      number: /^p\d+$/.test(pin.id) ? pin.id.slice(1) : pin.id.toUpperCase(),
      x: round(Math.sign(pin.x) * (width / 2 - 1.3)), y: round(-pin.y / extent * (height / 2 - 1.3)) }));
  }
  return pins.map((pin, index) => ({ pin, number: `${index + 1}`,
    x: round(clamp(pin.x / 0.65 * (width / 2 - 1.3), -width / 2, width / 2)),
    y: round(clamp(pin.y / 0.65 * (height / 2 - 1.3), -height / 2, height / 2)) }));
}

function contactOutline(x, y, width, height, radius) {
  if (!radius) return [{ x: x - width / 2, y: y - height / 2 }, { x: x + width / 2, y: y - height / 2 },
    { x: x + width / 2, y: y + height / 2 }, { x: x - width / 2, y: y + height / 2 }];
  return [[1, 1], [-1, 1], [-1, -1], [1, -1]].flatMap(([sx, sy], quadrant) =>
    Array.from({ length: 7 }, (_, index) => {
      const angle = (quadrant + index / 6) * Math.PI / 2;
      return { x: x + sx * (width / 2 - radius) + Math.cos(angle) * radius,
        y: y + sy * (height / 2 - radius) + Math.sin(angle) * radius };
    }));
}

function packagePad(placement, definition, pad, index) {
  const { pin, number, x, y, width, height, shape, drill, aliases } = pad;
  const world = (point) => {
    const rotated = rotatePoint(point.x, point.y, placement.rotation);
    return { x: placement.x + rotated.x, y: placement.y + rotated.y };
  };
  const shortSide = Math.min(width, height);
  const radius = shape === 'rect' ? 0 : shortSide * (pad.cornerRatio ?? .5);
  const center = world(pad);
  const localRings = pin ? [contactOutline(x, y, width, height, radius)] : [];
  const diameter = drill ? Math.min(...drill) : 0;
  let localDrill;
  if (drill) {
    const dx = (drill[0] - diameter) / 2, dy = (drill[1] - diameter) / 2;
    localDrill = { x, y, diameter, ...(dx || dy ? { path: [{ x: x - dx, y: y - dy }, { x: x + dx, y: y + dy }] } : {}) };
  }
  return { ...center, localX: x, localY: y, pinId: pin ?? `mount-${index}`, aliases, number,
    label: definition.pins.find(({ id }) => id === pin)?.label ?? 'Mounting hole',
    width, height, shape, cornerRatio: pad.cornerRatio, diameter: shortSide, drill: diameter, localDrill, mechanical: !pin,
    layers: !pin ? [] : drill ? ['F.Cu', 'B.Cu'] : ['F.Cu'], localRings, rings: localRings.map((ring) => ring.map(world)),
    drillGeometry: localDrill && { ...center, diameter, ...(localDrill.path && { path: localDrill.path.map(world) }) } };
}

function rectPoints(width, height) {
  return [{ x: 0, y: 0 }, { x: width, y: 0 },
    { x: width, y: height }, { x: 0, y: height }];
}

function area(points) {
  return points.reduce((sum, point, index) => {
    const next = points[(index + 1) % points.length];
    return sum + point.x * next.y - next.x * point.y;
  }, 0) / 2;
}

function segmentsCross(a, b, c, d) {
  const orient = (p, q, r) => (q.x - p.x) * (r.y - p.y) -
    (q.y - p.y) * (r.x - p.x);
  const abC = orient(a, b, c);
  const abD = orient(a, b, d);
  const cdA = orient(c, d, a);
  const cdB = orient(c, d, b);
  return abC * abD < -1e-8 && cdA * cdB < -1e-8;
}

function validPolygon(points) {
  if (!Array.isArray(points) || points.length < 3 || points.length > 64 ||
      points.some((point) => !Number.isFinite(point?.x) || !Number.isFinite(point?.y) ||
        point.x < 0 || point.y < 0 || point.x > MAX_SIZE || point.y > MAX_SIZE) ||
      Math.abs(area(points)) < 100) return false;
  for (let i = 0; i < points.length; i += 1) {
    for (let j = i + 1; j < points.length; j += 1) {
      if (j === i + 1 || i === 0 && j === points.length - 1) continue;
      if (segmentsCross(points[i], points[(i + 1) % points.length],
        points[j], points[(j + 1) % points.length])) return false;
    }
  }
  return true;
}

function boardFrom(input, fallback) {
  const raw = input?.board;
  if (input?.native && raw?.shape === 'polygon' && Array.isArray(raw.points) && raw.points.length >= 3 &&
      raw.points.length <= 8000 && raw.points.every(({ x, y }) =>
        Number.isFinite(x) && Number.isFinite(y) && x >= 0 && y >= 0 && x <= MAX_SIZE && y <= MAX_SIZE)) {
    return { shape: 'polygon', points: raw.points, width: Math.max(...raw.points.map((p) => p.x)),
      height: Math.max(...raw.points.map((p) => p.y)) };
  }
  if (raw?.shape === 'polygon' && validPolygon(raw.points)) {
    const points = raw.points.map((point) => ({ x: round(point.x), y: round(point.y) }));
    return { shape: 'polygon', width: Math.max(...points.map((point) => point.x)),
      height: Math.max(...points.map((point) => point.y)), points };
  }
  const width = clamp(number(raw?.width, fallback.width), input?.native ? .1 : MIN_SIZE, MAX_SIZE);
  const height = clamp(number(raw?.height, fallback.height), input?.native ? .1 : MIN_SIZE, MAX_SIZE);
  return { shape: 'rectangle', width: round(width), height: round(height),
    points: rectPoints(round(width), round(height)) };
}

function pointInPolygon(point, vertices) {
  let inside = false;
  for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i++) {
    const a = vertices[i];
    const b = vertices[j];
    if ((a.y > point.y) !== (b.y > point.y) &&
      point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

function bodyCorners(x, y, width, height, rotation) {
  return [[-width / 2, -height / 2], [width / 2, -height / 2],
    [width / 2, height / 2], [-width / 2, height / 2]].map(([localX, localY]) => {
    const rotated = rotatePoint(localX, localY, rotation);
    return { x: x + rotated.x, y: y + rotated.y };
  });
}

function rectanglesOverlap(a, b) {
  const axes = [];
  for (const corners of [a, b]) {
    for (let index = 0; index < 2; index += 1) {
      const start = corners[index];
      const end = corners[index + 1];
      const dx = end.x - start.x;
      const dy = end.y - start.y;
      const length = Math.hypot(dx, dy);
      axes.push({ x: -dy / length, y: dx / length });
    }
  }
  return axes.every((axis) => {
    const aProjection = a.map((point) => point.x * axis.x + point.y * axis.y);
    const bProjection = b.map((point) => point.x * axis.x + point.y * axis.y);
    return Math.min(...aProjection) < Math.max(...bProjection) - 0.1 &&
      Math.min(...bProjection) < Math.max(...aProjection) - 0.1;
  });
}

function fitsBoard(board, x, y, width, height, rotation, gap = EDGE_GAP) {
  const corners = bodyCorners(x, y, width, height, rotation);
  if (board.shape === 'rectangle') return corners.every((point) =>
    point.x >= gap && point.x <= board.width - gap &&
    point.y >= gap && point.y <= board.height - gap);
  // Pads and body must stay within the polygon. Sampling the edge midpoint also
  // catches many concave cut-outs that a corner-only test misses.
  return corners.every((point, index) => {
    const next = corners[(index + 1) % corners.length];
    return pointInPolygon(point, board.points) &&
      pointInPolygon({ x: (point.x + next.x) / 2, y: (point.y + next.y) / 2 },
        board.points);
  });
}

function fitPlacement(board, placement, component) {
  const { width, height } = footprintSize(component);
  const rotation = ((number(placement.rotation, 0) % 360) + 360) % 360;
  const corners = bodyCorners(0, 0, width, height, rotation);
  const halfX = Math.max(...corners.map((point) => Math.abs(point.x)));
  const halfY = Math.max(...corners.map((point) => Math.abs(point.y)));
  const x = round(clamp(number(placement.x, board.width / 2),
    halfX + EDGE_GAP, Math.max(halfX + EDGE_GAP, board.width - halfX - EDGE_GAP)));
  const y = round(clamp(number(placement.y, board.height / 2),
    halfY + EDGE_GAP, Math.max(halfY + EDGE_GAP, board.height - halfY - EDGE_GAP)));
  if (board.shape === 'rectangle' || fitsBoard(board, x, y, width, height, rotation)) {
    return { ...placement, x, y, rotation };
  }
  const center = { x: board.points.reduce((sum, point) => sum + point.x, 0) / board.points.length,
    y: board.points.reduce((sum, point) => sum + point.y, 0) / board.points.length };
  let nearest = null;
  let nearestDistance = Infinity;
  const test = (candidateX, candidateY) => {
    if (!fitsBoard(board, candidateX, candidateY, width, height, rotation)) return;
    const distance = (candidateX - x) ** 2 + (candidateY - y) ** 2;
    if (distance < nearestDistance) {
      nearestDistance = distance;
      nearest = { x: round(candidateX), y: round(candidateY) };
    }
  };
  for (let step = 0; step <= 100; step += 1) {
    const ratio = step / 100;
    test(x + (center.x - x) * ratio, y + (center.y - y) * ratio);
  }
  if (!nearest) {
    for (let yy = EDGE_GAP; yy <= board.height - EDGE_GAP; yy += 2) {
      for (let xx = EDGE_GAP; xx <= board.width - EDGE_GAP; xx += 2) test(xx, yy);
    }
  }
  return { ...placement, x: nearest?.x ?? x, y: nearest?.y ?? y, rotation };
}

function defaultSize(components) {
  const count = components.filter(isBoardPart).length;
  const columns = Math.max(1, Math.ceil(Math.sqrt(count * 1.4)));
  const rows = Math.max(1, Math.ceil(count / columns));
  const sizes = components.filter(isBoardPart).map(footprintSize);
  const maxWidth = Math.max(0, ...sizes.map((size) => size.width));
  const maxHeight = Math.max(0, ...sizes.map((size) => size.height));
  const area = sizes.reduce((sum, size) => sum +
    (size.width + 3) * (size.height + 3), 0);
  const areaSide = Math.sqrt(area / 0.48);
  return { width: Math.min(MAX_SIZE, Math.max(100, columns * 18 + 24,
    maxWidth + 12, areaSide * 1.35)),
  height: Math.min(MAX_SIZE, Math.max(70, rows * 17 + 24,
    maxHeight + 12, areaSide)) };
}

function nextFreePosition(board, placements, component) {
  const size = footprintSize(component);
  const stepX = 18;
  const stepY = 17;
  for (let y = size.height / 2 + EDGE_GAP + 3; y < board.height; y += stepY) {
    for (let x = size.width / 2 + EDGE_GAP + 3; x < board.width; x += stepX) {
      if (!fitsBoard(board, x, y, size.width, size.height, 0)) continue;
      const clear = placements.every((entry) => {
        const other = entry.component;
        const otherSize = footprintSize(other);
        const otherCorners = bodyCorners(0, 0, otherSize.width, otherSize.height,
          entry.rotation ?? 0);
        const otherHalfX = Math.max(...otherCorners.map((point) => Math.abs(point.x)));
        const otherHalfY = Math.max(...otherCorners.map((point) => Math.abs(point.y)));
        return Math.abs(entry.x - x) >= size.width / 2 + otherHalfX + 2 ||
          Math.abs(entry.y - y) >= size.height / 2 + otherHalfY + 2;
      });
      if (clear) return { x: round(x), y: round(y) };
    }
  }
  return { x: round(board.width / 2), y: round(board.height / 2) };
}

/** Use the available board area without squeezing a small scheme into one corner. */
function spreadPositions(board, components) {
  if (!components.length) return [];
  if (board.shape !== 'rectangle') return null;
  const count = components.length;
  const preferred = count <= 3 ? count :
    Math.round(Math.sqrt(count * board.width / board.height));
  const candidates = Array.from({ length: Math.min(count, 40) }, (_, index) => index + 1)
    .sort((a, b) => Math.abs(a - preferred) - Math.abs(b - preferred) || b - a);
  const sizes = components.map(footprintSize);
  for (const columns of candidates) {
    const rows = [];
    for (let index = 0; index < count; index += columns) {
      rows.push(components.slice(index, index + columns).map((component, rowIndex) => ({
        component, size: sizes[index + rowIndex], index: index + rowIndex,
      })));
    }
    const heights = rows.map((row) => Math.max(...row.map((entry) => entry.size.height)));
    const heightSum = heights.reduce((sum, height) => sum + height, 0);
    if (heightSum + 4 * (rows.length - 1) + EDGE_GAP * 2 > board.height ||
      rows.some((row) => row.reduce((sum, entry) => sum + entry.size.width, 0) +
        4 * (row.length - 1) + EDGE_GAP * 2 > board.width)) continue;
    const wantedMarginY = Math.max(EDGE_GAP, board.height * 0.12);
    const marginY = Math.max(EDGE_GAP,
      Math.min(wantedMarginY, (board.height - heightSum - 4 * (rows.length - 1)) / 2));
    const rowGap = rows.length > 1
      ? (board.height - 2 * marginY - heightSum) / (rows.length - 1) : 0;
    const positions = Array(count);
    let rowTop = rows.length === 1 ? (board.height - heights[0]) / 2 : marginY;
    rows.forEach((row, rowIndex) => {
      const widthSum = row.reduce((sum, entry) => sum + entry.size.width, 0);
      const wantedMarginX = Math.max(EDGE_GAP, board.width * 0.12);
      const marginX = Math.max(EDGE_GAP,
        Math.min(wantedMarginX, (board.width - widthSum - 4 * (row.length - 1)) / 2));
      const columnGap = row.length > 1
        ? (board.width - 2 * marginX - widthSum) / (row.length - 1) : 0;
      let left = row.length === 1 ? (board.width - widthSum) / 2 : marginX;
      for (const entry of row) {
        positions[entry.index] = { x: round(left + entry.size.width / 2),
          y: round(rowTop + heights[rowIndex] / 2) };
        left += entry.size.width + columnGap;
      }
      rowTop += heights[rowIndex] + rowGap;
    });
    if (positions.every((position, index) => fitsBoard(board, position.x, position.y,
      sizes[index].width, sizes[index].height, 0))) return positions;
  }
  return null;
}

/** Reconcile the saved PCB with the schematic; unchanged placements retain their positions. */
export function normalizePcbLayout(document, input = document?.pcb) {
  const components = Array.isArray(document?.components) ? document.components.filter(isBoardPart) : [];
  const board = boardFrom(input, defaultSize(components));
  const existing = new Map((Array.isArray(input?.placements) ? input.placements : [])
    .filter((entry) => typeof entry?.componentId === 'string')
    .map((entry) => [entry.componentId, entry]));
  const spread = existing.size ? null : spreadPositions(board, components);
  const placements = [];
  for (const [index, component] of components.entries()) {
    const saved = existing.get(component.id);
    const free = saved ? null : spread?.[index] ?? nextFreePosition(board, placements, component);
    const defaultFootprintId = componentPackage(component.type)?.library ?? FOOTPRINT_IDS[component.type] ?? null;
    const rawId = saved?.footprintId;
    const footprintId = typeof rawId === 'string' && rawId.length <= 160 &&
      /^[A-Za-z0-9_.+-]+:[A-Za-z0-9_.+-]+$/.test(rawId)
      ? rawId : rawId === null ? null : defaultFootprintId;
    const normalized = fitPlacement(board, {
      componentId: component.id, x: saved ? saved.x : free.x,
      y: saved ? saved.y : free.y, rotation: saved ? saved.rotation : 0,
      footprintId,
    }, component);
    placements.push({ ...normalized, component });
  }
  const entries = placements.map(({ component, ...placement }) => placement);
  const native = input?.native;
  if (native?.cutouts.length) board.cutouts = native.cutouts;
  for (const part of native?.parts ?? []) {
    const saved = existing.get(part.id);
    if (!saved) continue;
    entries.push({ componentId: part.id, x: number(saved.x, 0), y: number(saved.y, 0),
      rotation: ((number(saved.rotation, 0) % 360) + 360) % 360, footprintId: null });
  }
  return { board, placements: entries, ...(native && { native }) };
}

/** Physical pad locations are planning geometry, not verified library footprints. */
export function getPcbFootprints(document, pcb = document?.pcb) {
  const layout = normalizePcbLayout(document, pcb);
  const byId = new Map((document?.components ?? []).map((component) => [component.id, component]));
  const native = new Map((layout.native?.parts ?? []).map((part) => [part.id, part]));
  return layout.placements.map((placement) => {
    const component = byId.get(placement.componentId);
    const imported = native.get(placement.componentId);
    if (!component && imported) {
      const { x, y, rotation } = placement;
      const world = (point) => {
        const moved = rotatePoint(point.x, point.y, rotation);
        return { x: x + moved.x, y: y + moved.y };
      };
      const pads = imported.pads.map((pad) => {
        const center = world(pad);
        let radius = .15;
        for (const path of pad.rings) for (const vertex of path) radius = Math.max(radius, Math.hypot(vertex.x - pad.x, vertex.y - pad.y));
        const drill = pad.drill && { ...world(pad.drill), diameter: pad.drill.diameter,
          ...(pad.drill.path && { path: pad.drill.path.map(world) }) };
        return { ...center, localX: pad.x, localY: pad.y, pinId: pad.pinId, number: pad.number, label: pad.number,
          diameter: radius * 2, drill: drill?.diameter || 0, drillGeometry: drill,
          localDrill: pad.drill, localRings: pad.rings, rings: pad.rings.map((ring) => ring.map(world)),
          layers: pad.layers, netId: pad.netId };
      });
      return { ...placement, ...{ width: imported.width, height: imported.height, pads }, label: imported.name,
        reference: imported.ref, footprintSource: 'imported', imported: true, provisional: false };
    }
    const definition = getComponentDefinition(component.type);
    const { width, height } = footprintSize(component);
    const profile = componentPackage(component.type);
    const suggested = profile?.library ?? FOOTPRINT_IDS[component.type] ?? null;
    const footprintSource = !placement.footprintId ? suggested && profile ? 'package' : 'unmapped' :
      placement.footprintId === suggested ? 'suggested' : 'assigned';
    const localPads = padLocals(component, width, height);
    const pads = profile ? profile.pads.map((pad, index) => packagePad(placement, definition, pad, index)) : localPads.map((pad) => {
      const rotated = rotatePoint(pad.x, pad.y, placement.rotation);
      const nearest = Math.min(...localPads.filter((other) => other !== pad)
        .map((other) => Math.hypot(other.x - pad.x, other.y - pad.y)));
      const diameter = round(Math.max(1, Math.min(2.2,
        Number.isFinite(nearest) ? nearest - .3 : 2.2)));
      return { pinId: pad.pin.id, number: pad.number, label: pad.pin.label,
        localX: pad.x, localY: pad.y, diameter,
        drill: round(Math.min(.8, diameter * .42)),
        x: round(placement.x + rotated.x), y: round(placement.y + rotated.y) };
    });
    return { ...placement, footprintId: placement.footprintId ?? profile?.library ?? null, type: component.type,
      label: component.name || definition.label, width, height, pads,
      footprintSource, provisional: !profile?.library || Boolean(placement.footprintId && placement.footprintId !== suggested) };
  });
}

function updatePlacement(document, pcb, componentId, mutate) {
  const layout = normalizePcbLayout(document, pcb);
  const component = document?.components?.find((part) => part.id === componentId && isBoardPart(part));
  const native = layout.native?.parts.find((part) => part.id === componentId);
  if (!component && !native) return layout;
  return normalizePcbLayout(document, { ...layout, placements: layout.placements.map((placement) => {
    if (placement.componentId !== componentId) return placement;
    const next = mutate(placement);
    if (!native) return next;
    return { ...next, x: clamp(next.x, 0, layout.board.width), y: clamp(next.y, 0, layout.board.height) };
  }) });
}

export function movePcbComponent(document, pcb, componentId, x, y) {
  return updatePlacement(document, pcb, componentId, (placement) => ({
    ...placement, x: number(x, placement.x), y: number(y, placement.y) }));
}

export function rotatePcbComponent(document, pcb, componentId, rotation) {
  return updatePlacement(document, pcb, componentId, (placement) => ({
    ...placement, rotation: number(rotation, placement.rotation) }));
}

export function assignPcbFootprint(document, pcb, componentId, footprintId) {
  if (footprintId !== null && (typeof footprintId !== 'string' ||
      !/^[A-Za-z0-9_.+-]+:[A-Za-z0-9_.+-]+$/.test(footprintId))) {
    throw new Error('Use a library-qualified footprint ID, such as LED_THT:LED_D5.0mm.');
  }
  return updatePlacement(document, pcb, componentId, (placement) => ({
    ...placement, footprintId }));
}

export function resizePcbBoard(document, pcb, width, height) {
  if (!Number.isFinite(width) || !Number.isFinite(height) ||
      width < MIN_SIZE || height < MIN_SIZE || width > MAX_SIZE || height > MAX_SIZE) {
    throw new Error('PCB dimensions must be between 10 and 500 mm.');
  }
  return normalizePcbLayout(document, { ...normalizePcbLayout(document, pcb),
    board: { shape: 'rectangle', width, height } });
}

export function fitPcbBoardToContents(document, pcb) {
  const footprints = getPcbFootprints(document, pcb);
  if (!footprints.length) throw new Error('Place a component before fitting the board.');
  const gap = Math.max(EDGE_GAP + .1, (pcb.options?.clearance ?? .25) + .1);
  const bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  const include = ({ x, y }, radius = 0) => {
    bounds.minX = Math.min(bounds.minX, x - radius);
    bounds.minY = Math.min(bounds.minY, y - radius);
    bounds.maxX = Math.max(bounds.maxX, x + radius);
    bounds.maxY = Math.max(bounds.maxY, y + radius);
  };
  for (const footprint of footprints) {
    bodyCorners(footprint.x, footprint.y, footprint.width, footprint.height, footprint.rotation)
      .forEach((corner) => include(corner));
    for (const pad of footprint.pads) include(pad, pad.diameter / 2);
  }
  for (const trace of pcb.traces ?? []) for (const point of trace.points) include(point, trace.width / 2);
  for (const via of pcb.vias ?? []) include(via, via.diameter / 2);
  for (const hole of pcb.holes ?? []) include(hole, hole.diameter / 2 + (hole.plated ? .6 : 0));
  for (const group of pcb.native?.copper ?? []) for (const ring of group.rings) for (const point of ring) include(point);
  for (const contour of pcb.native?.cutouts ?? []) for (const point of contour) include(point);
  for (const text of pcb.texts ?? []) {
    bodyCorners(text.x, text.y, Math.min(42, Math.max(text.size, text.text.length * text.size * .62)),
      text.size * 1.5, text.rotation).forEach((corner) => include(corner));
  }
  const left = Math.floor((bounds.minX - gap) * 100) / 100;
  const top = Math.floor((bounds.minY - gap) * 100) / 100;
  const width = Math.max(MIN_SIZE, Math.ceil((bounds.maxX + gap - left) * 100) / 100);
  const height = Math.max(MIN_SIZE, Math.ceil((bounds.maxY + gap - top) * 100) / 100);
  if (width > MAX_SIZE || height > MAX_SIZE) throw new Error('The board contents need more than the maximum 500 mm board size.');
  const shift = (point) => ({ ...point, x: Math.round((point.x - left) * 1000) / 1000,
    y: Math.round((point.y - top) * 1000) / 1000 });
  return {
    ...pcb, board: { shape: 'rectangle', width, height },
    ...(pcb.native && {
      native: { ...pcb.native, copper: pcb.native.copper.map((group) => ({ ...group, rings: group.rings.map((ring) => ring.map(shift)) })),
        cutouts: pcb.native.cutouts.map((ring) => ring.map(shift)) },
      junctions: pcb.junctions.map(shift),
    }),
    placements: pcb.placements.map(shift),
    vias: pcb.vias.map(shift), holes: pcb.holes.map((hole) => ({ ...shift(hole), ...(hole.path && { path: hole.path.map(shift) }) })),
    texts: pcb.texts.map(shift),
    traces: pcb.traces.map((trace) => ({ ...trace, waypoints: trace.waypoints.map(shift), points: trace.points.map(shift) })),
  };
}

export function setPcbPolygon(document, pcb, points) {
  if (!validPolygon(points)) throw new Error('The board outline needs 3–64 non-intersecting points and at least 100 mm² of area.');
  return normalizePcbLayout(document, { ...normalizePcbLayout(document, pcb),
    board: { shape: 'polygon', points } });
}

export function autoArrangePcb(document, pcb = document?.pcb) {
  const current = normalizePcbLayout(document, pcb);
  const components = (document?.components ?? []).filter(isBoardPart);
  const spread = spreadPositions(current.board, components);
  const placements = [];
  for (const [index, component] of components.entries()) {
    const position = spread?.[index] ?? nextFreePosition(current.board, placements, component);
    const old = current.placements.find((placement) => placement.componentId === component.id);
    placements.push({ componentId: component.id, ...position, rotation: 0,
      footprintId: old?.footprintId ?? componentPackage(component.type)?.library ?? FOOTPRINT_IDS[component.type] ?? null,
      component });
  }
  return normalizePcbLayout(document, { ...current,
    placements: placements.map(({ component, ...placement }) => placement) });
}

/** Deterministic electrical nets from wires, shared by PCB guides and CAD export. */
export function getPcbNets(document, pcb = document?.pcb) {
  const parent = new Map();
  const references = new Map();
  for (const component of document?.components ?? []) {
    for (const pin of getComponentDefinition(component.type)?.pins ?? []) {
      const key = componentKey(component.id, pin.id);
      parent.set(key, key);
      references.set(key, { componentId: component.id, pinId: pin.id });
    }
  }
  const find = (key) => {
    if (!parent.has(key)) return null;
    while (parent.get(key) !== key) {
      parent.set(key, parent.get(parent.get(key)));
      key = parent.get(key);
    }
    return key;
  };
  const join = (first, second) => {
    const a = find(first);
    const b = find(second);
    if (a && b && a !== b) parent.set(b, a);
  };
  const groundKeys = (document?.components ?? []).filter((component) => component.type === 'ground')
    .map((component) => componentKey(component.id, 'g'));
  for (const key of groundKeys.slice(1)) join(groundKeys[0], key);
  for (const component of document?.components ?? []) {
    for (const [pin, alias] of packagePinAliases(component.type)) join(componentKey(component.id, pin), componentKey(component.id, alias));
    if (component.type !== 'arduino_uno') continue;
    for (const [pin, alias] of UNO_ALIASES) join(componentKey(component.id, pin), componentKey(component.id, alias));
  }
  const connected = new Set(groundKeys);
  for (const wire of document?.wires ?? []) {
    const from = componentKey(wire.from?.componentId, wire.from?.pin);
    const to = componentKey(wire.to?.componentId, wire.to?.pin);
    if (!parent.has(from) || !parent.has(to)) continue;
    join(from, to);
    connected.add(from);
    connected.add(to);
  }
  const groups = new Map();
  for (const key of connected) {
    const root = find(key);
    if (!root) continue;
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(key);
  }
  const footprints = getPcbFootprints(document, pcb);
  const padByKey = new Map(footprints.flatMap((footprint) =>
    [...footprint.pads].reverse().flatMap((pad) => [pad.pinId, ...(pad.aliases ?? [])]
      .map((pin) => [componentKey(footprint.componentId, pin), pad]))));
  const schematic = [...groups.values()].map((keys) => {
    keys.sort();
    const id = keys[0];
    const isGround = keys.some((key) => groundKeys.includes(key));
    const name = isGround ? 'GND' : `Net-${id.replace(/[^A-Za-z0-9_+-]/g, '-')}`;
    const terminals = keys.map((key) => {
      const ref = references.get(key);
      const pad = padByKey.get(key);
      return { ...ref, x: pad?.x ?? null, y: pad?.y ?? null, layers: pad?.layers };
    });
    return { id, name, terminals };
  });
  const imported = new Map((pcb?.native?.nets ?? []).map(({ id, name }) => [id, { id, name, terminals: [] }]));
  if (imported.size) {
    for (const footprint of footprints) {
      for (const { netId, pinId, x, y, layers } of footprint.pads) {
        if (layers?.length) imported.get(netId)?.terminals.push({ componentId: footprint.componentId, pinId, x, y, layers });
      }
    }
  }
  return [...schematic, ...imported.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Straight connection guides. They are not copper tracks or routed traces. */
export function getPcbAirwires(document, pcb = document?.pcb) {
  const guides = [];
  for (const net of getPcbNets(document, pcb)) {
    const placed = net.terminals.filter((terminal) => Number.isFinite(terminal.x) &&
      Number.isFinite(terminal.y));
    if (placed.length < 2) continue;
    const connected = [placed[0]];
    const remaining = placed.slice(1);
    while (remaining.length) {
      let candidate = null;
      for (const from of connected) {
        for (const to of remaining) {
          const distance = (from.x - to.x) ** 2 + (from.y - to.y) ** 2;
          if (!candidate || distance < candidate.distance) candidate = { from, to, distance };
        }
      }
      guides.push({ netId: net.id, netName: net.name,
        from: { ...candidate.from }, to: { ...candidate.to } });
      connected.push(candidate.to);
      remaining.splice(remaining.indexOf(candidate.to), 1);
    }
  }
  return guides;
}

/** Geometry validation is separate from manufacturing package verification. */
export function validatePcbLayout(document, pcb = document?.pcb) {
  const layout = normalizePcbLayout(document, pcb);
  const issues = [];
  const footprints = getPcbFootprints(document, layout);
  for (const footprint of footprints) {
    if (!fitsBoard(layout.board, footprint.x, footprint.y,
      footprint.width, footprint.height, footprint.rotation, 0)) {
      issues.push({ code: 'outside-board', componentId: footprint.componentId,
        message: `${footprint.componentId} extends beyond the board outline.` });
    }
    if (!footprint.footprintId && !footprint.imported) {
      issues.push({ code: 'unmapped-footprint', componentId: footprint.componentId,
        message: `${footprint.componentId} needs a physical footprint assignment before fabrication.` });
    }
  }
  for (let i = 0; i < footprints.length; i += 1) {
    const a = footprints[i];
    const aCorners = bodyCorners(a.x, a.y, a.width, a.height, a.rotation);
    for (let j = i + 1; j < footprints.length; j += 1) {
      const b = footprints[j];
      const bCorners = bodyCorners(b.x, b.y, b.width, b.height, b.rotation);
      if (rectanglesOverlap(aCorners, bCorners)) {
        issues.push({ code: 'overlap', componentId: a.componentId,
          message: `${a.componentId} overlaps ${b.componentId}.` });
      }
    }
  }
  return { valid: !issues.some((issue) => issue.code === 'outside-board' || issue.code === 'overlap'),
    manufacturingReady: false, issues };
}
