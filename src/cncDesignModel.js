import ClipperLib from 'clipper-lib';

export const DEFAULT_STOCK = Object.freeze({
  width: 100, height: 75, thickness: 3, diameter: 1.5, stepDown: .5,
  clearance: 3, feed: 220, plunge: 80, spindle: 10000,
});
const SCALE = 10000;
const MAX_LINES = 80000;
const fmt = (value) => Number(value.toFixed(4));
const xy = ({ x, y }) => `X${fmt(x)} Y${fmt(y)}`;
const lengths = (path) => path.slice(1).map((point, index) =>
  Math.hypot(point.x - path[index].x, point.y - path[index].y));
const loopArea = (path) => Math.abs(path.reduce((sum, point, index) => {
  const next = path[(index + 1) % path.length];
  return sum + point.x * next.y - next.x * point.y;
}, 0));

export function designGeometry(item, art = item.art) {
  const { type, x, y, rotation } = item;
  const w = item.width / 2, h = item.height / 2;
  const radians = rotation * Math.PI / 180;
  const sin = Math.sin(radians), cos = Math.cos(radians);
  const world = (point) => ({ x: x + point.x * cos - point.y * sin, y: y + point.x * sin + point.y * cos });
  if ((item.operation === 'drill' && !item.requiredDiameter) || type === 'point') {
    return [{ fraction: 1, paths: [[{ x, y }]], closed: false }];
  }
  if (art) return art.layers.map(({ fraction, paths }) => ({
    fraction, closed: item.operation !== 'drill' && !item.openGeometry,
    paths: paths.map((path) => path.map((point) => world({
      x: (point.x - .5) * (type === 'text' ? art.width : item.width),
      y: (.5 - point.y) * (type === 'text' ? art.height : item.height),
    }))),
  }));
  const points = type === 'circle' ? Array.from({ length: 96 }, (_, index) => {
    const theta = index * Math.PI * 2 / 96;
    return [w * Math.cos(theta), h * Math.sin(theta)];
  }) : type === 'triangle' ? [[-w, -h], [w, -h], [0, h]]
    : type === 'line' ? [[-w, 0], [w, 0]] : [[-w, -h], [w, -h], [w, h], [-w, h]];
  return [{ fraction: 1, paths: [points.map(([x, y]) => world({ x, y }))], closed: type !== 'line' }];
}

function offset(paths, distance) {
  const offsetter = new ClipperLib.ClipperOffset(2, SCALE * .015);
  offsetter.AddPaths(paths, ClipperLib.JoinType.jtRound, ClipperLib.EndType.etClosedPolygon);
  const result = [];
  offsetter.Execute(result, distance * SCALE);
  return result;
}

function estimatedPocketWidth(rings, diameter) {
  if (rings.reduce((count, ring) => count + ring.length, 0) > 5000) return null;
  let low = 0;
  let high = diameter;
  for (let pass = 0; pass < 12 && high - low > .001; pass += 1) {
    const midpoint = (low + high) / 2;
    if (offset(rings, -midpoint / 2).length) low = midpoint;
    else high = midpoint;
  }
  return Math.floor(low * 1000) / 1000;
}

function compensated(layer, operation, diameter, limit) {
  if (operation === 'path' || operation === 'drill') return { paths: layer.paths };
  if (!layer.closed) throw new Error('Choose Mill on path or Drill for open geometry.');
  const paths = layer.paths.map((path) => path.map(({ x, y }) => ({ X: Math.round(x * SCALE), Y: Math.round(y * SCALE) })));
  const rings = ClipperLib.Clipper.SimplifyPolygons(paths, ClipperLib.PolyFillType.pftEvenOdd);
  const sign = operation === 'outside' ? 1 : -1;
  let adjusted = offset(rings, sign * diameter / 2);
  if (!adjusted.length) return {
    paths: [],
    narrow: rings.length > 0 && sign < 0,
    maxWidth: rings.length && sign < 0 ? estimatedPocketWidth(rings, diameter) : null,
  };
  const results = [];
  let vertices = 0;
  for (let pass = 0; adjusted.length; pass += 1) {
    vertices += adjusted.reduce((count, path) => count + path.length, 0);
    if (pass >= 300 || vertices > limit) throw new Error('The pocket is too large for this bit and depth.');
    results.push(...adjusted.map((path) => path.map(({ X, Y }) => ({ x: X / SCALE, y: Y / SCALE }))));
    if (operation !== 'pocket') break;
    adjusted = offset(adjusted, -diameter * .45);
  }
  return { paths: results };
}

function tracePath(output, path, layer, cut, item, settings) {
  const positions = layer.closed ? [...path, path[0]] : path;
  const moves = lengths(positions);
  const total = moves.reduce((sum, length) => sum + length, 0);
  const tabZ = -Math.min(item.depth, settings.thickness) + item.tabHeight;
  const useTabs = item.tabs && layer.closed && cut < tabZ;
  const boundaries = [];
  if (useTabs) {
    const period = total / item.tabCount;
    const effectiveWidth = item.tabWidth + settings.diameter;
    if (effectiveWidth >= period) throw new Error('Holding tabs overlap. Reduce the width or count.');
    for (let index = 0; index < item.tabCount; index += 1) {
      const center = (index + .5) * period;
      boundaries.push([center - effectiveWidth / 2, tabZ], [center + effectiveWidth / 2, cut]);
    }
  }
  output.push(`G0 ${xy(path[0])}`, `G1 Z${fmt(cut)} F${settings.plunge}`);
  let feed = ` F${settings.feed}`;
  let traveled = 0;
  let boundary = 0;
  for (const [index, distance] of moves.entries()) {
    if (distance < .00001) continue;
    const from = positions[index], to = positions[index + 1];
    while (boundary < boundaries.length && boundaries[boundary][0] <= traveled + distance) {
      const [edge, z] = boundaries[boundary];
      const t = (edge - traveled) / distance;
      output.push(`G1 ${xy({ x: from.x + t * (to.x - from.x), y: from.y + t * (to.y - from.y) })}${feed}`,
        `G1 Z${fmt(z)} F${settings.plunge}`);
      feed = ` F${settings.feed}`;
      boundary += 1;
    }
    output.push(`G1 ${xy(to)}${feed}`);
    feed = '';
    traveled += distance;
  }
  output.push(`G0 Z${settings.clearance}`);
}

export function planCncDesign(settings, items) {
  const workSystem = settings.workSystem ?? 'G54';
  if (!/^G5[4-9]$/.test(workSystem)) throw new Error('Select a job work offset from G54 to G59.');
  items = items.filter((item) => item.enabled !== false && !item.referenceOnly);
  if (!items.length) throw new Error('Include at least one object in the toolpath.');
  const outline = [{ x: 0, y: 0 }, { x: settings.width, y: 0 },
    { x: settings.width, y: settings.height }, { x: 0, y: settings.height }];
  const output = ['; Citadela CNC Designer', `; ${workSystem} X0 Y0 at lower left, Z0 on stock surface`,
    `; Stock ${settings.width} x ${settings.height} x ${settings.thickness} mm, bit ${settings.diameter} mm`,
    `G21 G90 G17 G94 ${workSystem} G40 G49 G80`, `G0 Z${settings.clearance}`];
  if (settings.spindle) output.push(`M3 S${settings.spindle}`);
  const ordered = [...items].sort((a, b) => Number(a.operation === 'outside') - Number(b.operation === 'outside'));
  let overcut = 0;
  const skipped = [];
  for (const item of ordered) {
    if ((item.operation === 'drill' || item.openGeometry) && item.requiredDiameter && Math.abs(settings.diameter - item.requiredDiameter) > .005) {
      throw new Error(`${item.name} requires a ${item.requiredDiameter} mm bit. Enable Multi-operation job to schedule different bits together.`);
    }
    if (item.depth > settings.thickness) overcut += 1;
    const layers = designGeometry(item, item.renderArt || item.art);
    if (layers.some(({ paths }) => paths.some((path) => path.some(({ x, y }) =>
      x < -.001 || x > settings.width + .001 || y < -.001 || y > settings.height + .001)))) {
      throw new Error(`${item.name} extends outside the stock. Move or resize it before generating G-code.`);
    }
    if (item.tabs && (!(item.tabHeight < Math.min(item.depth, settings.thickness)) || item.tabCount < 2)) {
      throw new Error(`${item.name} needs at least two tabs and a tab height below the cut depth and stock thickness.`);
    }
    output.push(`; ${item.name.replace(/[^\p{L}\p{N} ._+-]+/gu, ' ')}`);
    let hasCut = false;
    let narrow = false;
    let maxWidth = 0;
    for (const layer of layers) {
      const depth = item.depth * layer.fraction;
      const passes = Math.max(1, Math.ceil(depth / settings.stepDown - 1e-10));
      if (passes > MAX_LINES / 4) throw new Error('The depth and step-down produce too many passes.');
      const { paths, narrow: tooNarrow, maxWidth: layerWidth } =
        compensated(layer, item.operation, settings.diameter, MAX_LINES - output.length);
      narrow ||= Boolean(tooNarrow);
      maxWidth = Math.max(maxWidth, layerWidth ?? 0);
      if (item.type === 'gear' && item.operation === 'outside') {
        if (item.gearBore > 0 && paths.length < 2) throw new Error(`${item.name}: the selected bit does not fit the shaft bore.`);
        const ordered = paths.toSorted((a, b) => loopArea(a) - loopArea(b));
        for (const [index, path] of ordered.entries()) for (let pass = 1; pass <= passes; pass += 1) {
          tracePath(output, path, layer, -Math.min(depth, pass * settings.stepDown),
            index === ordered.length - 1 ? item : { ...item, tabs: false }, settings);
          if (output.length > MAX_LINES) throw new Error('The toolpath has too many moves. Increase the step-down or simplify the artwork.');
          hasCut = true;
        }
        continue;
      }
      for (let pass = 1; pass <= passes; pass += 1) {
        const cut = -Math.min(depth, pass * settings.stepDown);
        for (const path of paths) {
          tracePath(output, path, layer, cut, item, settings);
          if (output.length > MAX_LINES) throw new Error('The toolpath has too many moves. Increase the step-down or simplify the artwork.');
          hasCut = true;
        }
      }
    }
    if (!hasCut) {
      const operation = { pocket: 'Mill pocket', inside: 'Inside profile', outside: 'Outside profile',
        path: 'Mill on path', drill: 'Drill' }[item.operation];
      const reason = narrow
        ? `the ${fmt(settings.diameter)} mm cutting width does not fit inside this geometry.${maxWidth
          ? ` The widest region starts to fit a cutter around ${maxWidth} mm wide.` : ''}`
        : 'this object has no usable geometry for the selected operation.';
      skipped.push(`${item.name} (${operation}) — ${reason}`);
    }
  }
  if (skipped.length) throw new Error(skipped.join('\n'));
  output.push('M5', 'M30', '');
  return { file: 'Citadela-CNC-Design.nc', text: output.join('\n'), outline, surface: 0, startZ: settings.clearance,
    notice: overcut ? `${overcut} object(s) cut deeper than the stock thickness.` : '' };
}
