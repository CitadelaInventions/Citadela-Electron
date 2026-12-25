import ClipperLib from 'clipper-lib';
import { getPcbFootprints } from './pcbLayout.js';
import { normalizePcbRouting } from './pcbRouting.js';
import { getPcbLayerGeometry } from './pcbIsolation.js';

const SCALE = 1000;
const GEOMETRY_MARGIN_MM = 0.015;
const LIMIT = 80_000;

export const DEFAULT_MILLING_SETTINGS = Object.freeze({
  name: 'PCB engraving bit', shape: 'v', diameter: 3.175, angle: 30, tip: 0.1,
  depth: 0.08, stepDown: 0.08, stepover: 45, clearance: 2, surface: 0,
  feed: 120, plunge: 40, spindle: 10000, mirrorBack: true, workSystem: 'G54',
});

export function effectiveCutDiameter({ shape, diameter, angle, tip, depth }) {
  if (shape === 'v') return Math.min(diameter, tip + 2 * depth * Math.tan(angle * Math.PI / 360));
  if (shape === 'ball' && depth < diameter / 2) return 2 * Math.sqrt(depth * (diameter - depth));
  return diameter;
}

function validate(input) {
  const settings = { ...DEFAULT_MILLING_SETTINGS, ...input };
  if (!/^G5[4-9]$/.test(settings.workSystem)) throw new Error('Select a job work offset from G54 to G59.');
  if (!['flat', 'v', 'ball'].includes(settings.shape)) throw new Error('Choose a supported bit shape.');
  const fields = [
    ['diameter', 'Bit diameter', 0.01, 20], ['depth', 'Cut depth', 0.001, 3],
    ['stepDown', 'Step-down', 0.001, 3], ['stepover', 'Stepover', 10, 70],
    ['clearance', 'Clearance height', 0.1, 200], ['surface', 'PCB surface Z', -500, 500],
    ['feed', 'Cut feed', 1, 20000], ['plunge', 'Plunge feed', 1, 20000],
    ['spindle', 'Spindle speed', 1, 100000],
  ];
  if (settings.shape === 'v') {
    fields.push(['angle', 'Included angle', 1, 179], ['tip', 'Tip diameter', 0, settings.diameter]);
  }
  for (const [key, label, min, max] of fields) {
    if (!Number.isFinite(settings[key]) || settings[key] < min || settings[key] > max) {
      throw new Error(`${label} must be between ${min} and ${max}.`);
    }
  }
  settings.name = String(settings.name).replace(/[^\p{L}\p{N} ._+-]/gu, ' ').trim().slice(0, 60);
  return settings;
}

function inset(paths, millimetres) {
  const offset = new ClipperLib.ClipperOffset(2, 0.003 * SCALE);
  offset.AddPaths(paths, ClipperLib.JoinType.jtRound, ClipperLib.EndType.etClosedPolygon);
  const result = [];
  offset.Execute(result, -millimetres * SCALE);
  return result;
}

export function planPcbMilling(document, input) {
  const settings = validate(input);
  const board = normalizePcbRouting(document);
  if (board.native?.incomplete || board.native?.fixedZones) {
    throw new Error('Review or refill the PCB in the source CAD and use its Gerber export for milling this copper.');
  }
  if (settings.depth >= board.options.boardThickness) throw new Error('Isolation cut depth must be less than the PCB thickness.');
  const layer = board.options.copperLayer;
  const back = layer === 'B.Cu';
  const geometry = getPcbLayerGeometry(board, getPcbFootprints(document, board), layer);
  const diameter = effectiveCutDiameter(settings);
  if (diameter < 0.01) throw new Error('Choose a bit and depth with an effective cut width of at least 0.01 mm.');
  const safeZ = settings.surface + settings.clearance;
  const transform = ({ x, y }) => ({
    x: back && settings.mirrorBack ? board.board.width - x : x,
    y: board.board.height - y,
  });
  const rings = [];
  let vertices = 0;
  let skipped = 0;
  for (const shape of geometry.isolation) {
    const raw = [shape.outer, ...shape.holes].map((ring) => ring.map(({ x, y }) =>
      ({ X: Math.round(x * SCALE), Y: Math.round(y * SCALE) })));
    if (!ClipperLib.Clipper.Orientation(raw[0])) raw.forEach((ring) => ring.reverse());
    let paths = inset(raw, diameter / 2 + GEOMETRY_MARGIN_MM);
    if (!paths.length) skipped += 1;
    for (let pass = 0; paths.length; pass += 1) {
      vertices += paths.reduce((sum, ring) => sum + ring.length + 4, 0);
      if (pass >= 250 || vertices > LIMIT) throw new Error('The isolation toolpath is too large. Increase the stepover or choose a larger bit.');
      for (const ring of paths) {
        rings.push(ring.map(({ X, Y }) => transform({ x: X / SCALE, y: Y / SCALE })));
      }
      paths = inset(paths, Math.max(0.002, diameter * settings.stepover / 100));
    }
  }
  if (!rings.length) throw new Error(geometry.isolation.length
    ? 'The cutter does not fit the isolation areas. Use a smaller cutting diameter or wider isolation.'
    : 'There are no isolation areas on this copper layer.');
  const depthPasses = Math.ceil(settings.depth / settings.stepDown);
  if (vertices * depthPasses > LIMIT) throw new Error('The job has too many moves. Increase the step-down or stepover.');
  const fmt = (value) => String(Number(value.toFixed(4)));
  const xy = ({ x, y }) => `X${fmt(x)} Y${fmt(y)}`;
  const output = [
    '; Citadela Electron PCB isolation',
    `; ${back ? 'Back' : 'Front'} copper${back && settings.mirrorBack ? ', mirrored in X' : ''}`,
    `; Tool: ${settings.name || settings.shape} | effective diameter ${fmt(diameter)} mm`,
    `; PCB surface (${settings.workSystem} Z): ${fmt(settings.surface)} mm. XY origin: lower left of the machining side.`,
    `G21 G90 G17 G94 ${settings.workSystem} G40 G49 G80`,
    `G0 Z${fmt(safeZ)}`,
    `M3 S${Math.round(settings.spindle)}`,
  ];
  for (let pass = 1; pass <= depthPasses; pass += 1) {
    const cutZ = settings.surface - Math.min(pass * settings.stepDown, settings.depth);
    for (const ring of rings) {
      output.push(`G0 ${xy(ring[0])}`, `G1 Z${fmt(cutZ)} F${fmt(settings.plunge)}`);
      output.push(`G1 ${xy(ring[1])} F${fmt(settings.feed)}`);
      for (let index = 2; index < ring.length; index += 1) output.push(`G1 ${xy(ring[index])}`);
      output.push(`G1 ${xy(ring[0])}`, `G0 Z${fmt(safeZ)}`);
    }
  }
  output.push('M5', 'M30', '');
  return {
    file: `Citadela-Isolation-${back ? 'back' : 'front'}.nc`,
    text: output.join('\n'), diameter, contourCount: rings.length, skipped,
    outline: board.board.points.map(transform), surface: settings.surface, startZ: safeZ,
  };
}
