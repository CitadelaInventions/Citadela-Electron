import { getWireWorldPolyline } from './editorScene.js';
import { getComponentDefinition } from './componentCatalog.js';

export const plotterStorage = 'citadela-plotter-v1';
export const plotterDefaults = { width: 120, height: 80, up: 4, down: .3, feed: 500, plunge: 120 };
const mm = (value) => Number(value.toFixed(3));
const point = (p) => p && Number.isFinite(p.x) && Number.isFinite(p.y);

export function normalizePlotter(data) {
  const values = { ...plotterDefaults };
  for (const key of Object.keys(values)) if (Number.isFinite(data?.settings?.[key])) values[key] = data.settings[key];
  let total = 0;
  const strokes = (Array.isArray(data?.strokes) ? data.strokes : []).slice(0, 1800)
    .filter((path) => Array.isArray(path) && path.length >= 2 && (total += path.length) <= 50000 &&
      path.every((p) => point(p) && Math.abs(p.x) < 5000 && Math.abs(p.y) < 5000))
    .map((path) => path.map(({ x, y }) => ({ x: mm(x), y: mm(y) })));
  return { settings: values, strokes };
}

export function plotterProgram({ settings, strokes }, workSystem) {
  const { width, height, up, down, feed, plunge } = settings;
  if (![width, height].every((v) => Number.isFinite(v) && v >= 10 && v <= 1000) ||
      ![up, down].every((v) => Number.isFinite(v) && Math.abs(v) <= 1000) || up < down + .1 ||
      !Number.isFinite(feed) || feed < 1 || feed > 5000 || !Number.isFinite(plunge) || plunge < 1 || plunge > 1500) {
    throw new Error('Review the paper size, pen heights, and feed rates. Pen up must be above pen down.');
  }
  if (!strokes.length) throw new Error('Draw or import at least one stroke.');
  if (workSystem && !/^G5[4-9]$/.test(workSystem)) throw new Error('Use a G54–G59 work offset.');
  const xy = ({ x, y }) => 'X' + mm(x) + ' Y' + mm(height - y);
  const lines = ['; Citadela Plotter Scribble', `G21 G90 G17 G94 ${workSystem || 'G54'}`, 'M5 M9', 'G0 Z' + mm(up)];
  for (const path of strokes) {
    if (path.some((p) => !point(p) || p.x < 0 || p.y < 0 || p.x > width || p.y > height)) throw new Error('A stroke lies outside the paper. Fit the artwork or increase the paper size.');
    lines.push('G0 ' + xy(path[0]), `G1 Z${mm(down)} F${mm(plunge)}`, `G1 ${xy(path[1])} F${mm(feed)}`);
    for (const p of path.slice(2)) lines.push('G1 ' + xy(p));
    lines.push('G0 Z' + mm(up));
  }
  lines.push('M5 M9', 'M30');
  return lines.join('\n') + '\n';
}

export function fitPlotter(strokes, { width, height }, margin = 4) {
  const points = strokes.flat();
  if (!points.length) return [];
  let xMin = Infinity, yMin = Infinity, xMax = -Infinity, yMax = -Infinity;
  for (const { x, y } of points) {
    xMin = Math.min(xMin, x); xMax = Math.max(xMax, x); yMin = Math.min(yMin, y); yMax = Math.max(yMax, y);
  }
  const scale = Math.min((width - 2 * margin) / Math.max(.001, xMax - xMin), (height - 2 * margin) / Math.max(.001, yMax - yMin));
  if (!(scale > 0) || !Number.isFinite(scale)) throw new Error('Choose a larger paper size.');
  return strokes.map((line) => line.map(({ x, y }) => ({
    x: mm((x - (xMin + xMax) / 2) * scale + width / 2), y: mm((y - (yMin + yMax) / 2) * scale + height / 2),
  })));
}

export function schematicStrokes(document) {
  const components = new Map(document.components.map((part) => [part.id, part]));
  const strokes = document.wires.map((wire) => getWireWorldPolyline(wire, components).map(({ x, y }) => ({ x, y: -y })));
  for (const part of components.values()) {
    const definition = getComponentDefinition(part.type);
    if (!definition) continue;
    const theta = (part.rotation || 0) * Math.PI / 180;
    const project = ([x, y]) => ({ x: part.x + x * Math.cos(theta) - y * Math.sin(theta),
      y: -(part.y + x * Math.sin(theta) + y * Math.cos(theta)) });
    const symbol = {
      resistor: [[[-.56, 0], [-.36, 0], [-.25, .16], [-.14, -.16], [-.02, .16], [.1, -.16], [.22, .16], [.34, 0], [.56, 0]]],
      capacitor: [[[-.55, 0], [-.12, 0]], [[-.12, -.3], [-.12, .3]], [[.12, -.3], [.12, .3]], [[.12, 0], [.55, 0]]],
      diode: [[[-.56, 0], [-.24, 0]], [[-.24, -.25], [-.24, .25], [.20, 0], [-.24, -.25]], [[.20, -.26], [.20, .26]], [[.20, 0], [.56, 0]]],
      ground: [[[0, .35], [0, -.05]], [[-.3, -.05], [.3, -.05]], [[-.2, -.15], [.2, -.15]], [[-.1, -.25], [.1, -.25]]],
    }[definition.visualModel ?? part.type];
    if (symbol) strokes.push(...symbol.map((path) => path.map(project)));
    else {
      const px = Math.max(.33, ...definition.pins.map((pin) => Math.abs(pin.x) * .75));
      const py = Math.max(.34, ...definition.pins.map((pin) => Math.abs(pin.y) * .75));
      strokes.push([[-px,-py],[px,-py],[px,py],[-px,py],[-px,-py]].map(project));
      for (const pin of definition.pins) strokes.push([[pin.x * .75, pin.y * .75], [pin.x, pin.y]].map(project));
    }
  }
  return strokes.filter((path) => path.length >= 2);
}

