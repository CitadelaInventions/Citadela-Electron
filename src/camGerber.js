import { parse } from '@tracespace/parser';
import { plot } from '@tracespace/plotter';
import { identifyLayers } from '@tracespace/identify-layers';
import { anglePath, evenOddRings, gap, joinCopper, shapePath, strokePaths, unionSolid } from './camImportGeometry.js';

const filename = (name) => name.split('/').at(-1);
const tau = Math.PI * 2;
const point = ([x, y], scale) => ({ x: x * scale, y: y * scale });

export function gerberRole({ name, source }) {
  const functionFields = /(?:%TF\.FileFunction,|;\s*#@!\s*TF\.FileFunction,)([^*\r\n%]+)/i.exec(source)?.[1];
  if (functionFields) {
    const [type, layer, side] = functionFields.toLowerCase().split(',');
    if (type === 'copper') return { type: 'copper', side: side === 'top' || side === 'bot' ? (side === 'top' ? 'top' : 'bottom') : 'inner', layer };
    if (type === 'profile') return { type: 'outline' };
    if (['plated', 'nonplated', 'drill'].includes(type)) return { type: 'drill' };
    return null;
  }
  const recognized = identifyLayers(filename(name))[filename(name)];
  if (['copper', 'outline', 'drill'].includes(recognized?.type)) return recognized;
  if (recognized?.type) return null;
  if (/^\s*(?:;[^\n]*\n\s*)*M48\b/m.test(source)) return { type: 'drill' };
  if (/%FS[LT][AI]X\d\dY\d\d\*%/.test(source)) return { type: 'copper', side: 'unknown' };
  return null;
}

function subpaths(segments, scale) {
  const paths = [];
  for (const segment of segments) {
    const start = point(segment.start, scale), end = point(segment.end, scale);
    let path = paths.at(-1);
    if (!path || gap(path.at(-1), start) > .0001) {
      path = [start];
      paths.push(path);
    }
    if (segment.type === 'arc') {
      const startAngle = segment.start[2], endAngle = segment.end[2];
      const sweep = endAngle - startAngle;
      if (!Number.isFinite(sweep) || Math.abs(sweep) > tau + .001) throw new Error('A Gerber arc has invalid angles.');
      path.push(...anglePath(point(segment.center, scale), segment.radius * scale, startAngle, sweep).slice(1, -1), end);
    } else path.push(end);
  }
  return paths;
}

function simpleRings(shape, scale) {
  switch (shape.type) {
    case 'circle': return [shapePath(point([shape.cx, shape.cy], scale), 2 * shape.r * scale, 2 * shape.r * scale, 'circle')];
    case 'rectangle': return [shapePath(point([shape.x + shape.xSize / 2, shape.y + shape.ySize / 2], scale),
      shape.xSize * scale, shape.ySize * scale, 'rect', 0, (shape.r || 0) * scale)];
    case 'polygon': return [shape.points.map((vertex) => point(vertex, scale))];
    case 'outline': return subpaths(shape.segments, scale);
    default: throw new Error('The board contains an unsupported Gerber aperture.');
  }
}

function plotGroups(source, role) {
  const formatHint = /(?:METRIC|INCH),[LT]Z,(0+)\.(0+)/i.exec(source);
  if (formatHint) source = `;FORMAT=${formatHint[1].length}:${formatHint[2].length}\n${source}`;
  if (role === 'drill' && !/FORMAT[=:{ ]+\d:\d/i.test(source)
      && /^(?:G0[01235])?[XY][+-]?\d+(?=[XYIJG*\r\n]|$)/m.test(source)) {
    throw new Error('The drill file uses integer coordinates without a declared format. Export decimal coordinates or include its format in the drill file.');
  }
  if (/%(?:IPNEG|FS[LT]I|LM(?!N\*)|LR(?!0(?:\.0+)?\*)|LS(?!1(?:\.0+)?\*)|AB)|(?:^|\n)\s*G91\b|\bG85\b/i.test(source)
    || /%SR(?=[^%\n]*[XY](?:[2-9]|\d{2,}))/i.test(source)) {
    throw new Error('This export uses transforms, panel repeats or canned drill slots. Flatten the board and export separate Gerber and drill layers.');
  }
  const tree = parse(source);
  if (tree.children.filter((node) => node.type === 'loadPolarity').length > 40) throw new Error('The Gerber layer has too many polarity changes.');
  if (tree.children.some((node) => node.type === 'unimplemented'
      && !/^%?(?:T[FAOD]|L[MRSc]|SR\*|LN|IPPOS)/i.test(node.code ?? node.command ?? node.value ?? ''))) {
    throw new Error('The export contains a Gerber or drill command the importer cannot verify.');
  }
  const chunks = [], history = [];
  let clear = false, consumed = 0;
  function flush() {
    if (!history.length) return;
    const image = plot({ ...tree, children: [...history, { type: 'done' }] });
    const graphics = image.children.slice(consumed);
    if (graphics.length) chunks.push({ clear, scale: image.units === 'in' ? 25.4 : 1, graphics });
    consumed = image.children.length;
    history.push({ type: 'done' });
  }
  for (const node of tree.children) {
    if (node.type !== 'loadPolarity') history.push(node);
    else {
      flush();
      clear = node.polarity === 'clear';
    }
  }
  flush();
  return chunks;
}

export function readGerberBoard(files) {
  const board = { layers: [], outlinePaths: [], drills: [], warnings: [] };
  for (const file of files) {
    const role = gerberRole(file);
    if (!role) continue;
    try {
      if (role.type === 'drill' && /(?:^|\n)\s*(?:G0[012]|M15)\b/im.test(file.source)) {
        board.warnings.push(`${filename(file.name)} contains routed slots. Slots are shown as paths and require the matching cutter size.`);
      }
      let rings = [];
      for (const { clear, scale, graphics } of plotGroups(file.source, role.type)) {
        const simple = [], compound = [];
        for (const item of graphics) {
          if (role.type === 'drill') {
            if (item.type === 'imageShape' && item.shape.type === 'circle') {
              const { cx, cy, r } = item.shape;
              board.drills.push({ ...point([cx, cy], scale), diameter: 2 * r * scale });
            } else if (item.type === 'imagePath') {
              for (const path of subpaths(item.segments, scale)) board.drills.push({ ...path[0], diameter: item.width * scale, path });
            } else throw new Error('An unsupported drill shape was encountered.');
          } else if (role.type === 'outline') {
            if (item.segments?.length) board.outlinePaths.push(...subpaths(item.segments, scale));
            else throw new Error('A flashed Gerber board edge cannot be interpreted as a contour.');
          } else if (item.type === 'imagePath') {
            simple.push(...strokePaths(subpaths(item.segments, scale), item.width * scale));
          } else if (item.type === 'imageRegion') {
            compound.push(evenOddRings(subpaths(item.segments, scale)));
          } else if (item.shape.type === 'layeredShape') {
            compound.push(item.shape.shapes.reduce((shape, layer) =>
              joinCopper(shape, unionSolid(simpleRings(layer, scale)), layer.erase), []));
          } else simple.push(...simpleRings(item.shape, scale));
        }
        let geometry = unionSolid(simple);
        for (const area of compound) geometry = joinCopper(geometry, area);
        rings = joinCopper(rings, geometry, clear);
      }
      if (role.type === 'copper' && rings.length) board.layers.push({ name: filename(file.name), side: role.side, rings });
    } catch (error) {
      board.warnings.push(`${filename(file.name)}: ${error.message}`);
      board.incomplete = true;
    }
  }
  if (board.layers.some((layer) => layer.side === 'unknown')) {
    board.warnings.push('At least one Gerber has no copper layer identifier. Verify its role before milling.');
  }
  return board;
}
