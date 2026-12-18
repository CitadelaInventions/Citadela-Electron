import { anglePath, evenOddRings, gap, joinCopper, shapePath, strokePaths, unionSolid } from './camImportGeometry.js';
import { easyLayer, editableBoard } from './pcbNativeImport.js';

const mil = .0254;
const std = (x, y) => ({ x: Number(x) * 10 * mil, y: -Number(y) * 10 * mil });
const pro = (x, y) => ({ x: Number(x) * mil, y: Number(y) * mil });
const rad = Math.PI / 180;
const close = (path) => path.length && gap(path[0], path.at(-1)) > .0001 ? [...path, path[0]] : path;
const rotate = ({ x, y }, a) => ({ x: x * Math.cos(a * rad) - y * Math.sin(a * rad), y: x * Math.sin(a * rad) + y * Math.cos(a * rad) });
const offset = (p, q) => ({ x: p.x + q.x, y: p.y + q.y });
const isCopper = (layer) => layer === 1 || layer === 2 || layer >= 15 && layer <= 46;

function collector(edge, multi) {
  const board = { outlinePaths: [], drills: [], warnings: [], layers: [] };
  const errors = new Set(), layers = new Map(), exposed = new Set([1, 2]);
  function add(layer, rings, compound = false) {
    if (layer === multi) {
      for (const id of exposed) add(id, rings, compound);
      return;
    }
    if (!isCopper(layer)) return;
    if (!layers.has(layer)) layers.set(layer, { solid: [], compound: [] });
    const target = layers.get(layer);
    if (compound) target.compound.push(rings);
    else target.solid.push(...rings);
  }
  return {
    board, add, exposed, problem: (message) => errors.add(message),
    stroke(layer, path, width) {
      if (layer === edge) board.outlinePaths.push(path);
      else if (isCopper(layer)) add(layer, strokePaths([path], width));
    },
    done() {
      for (const [layer, { solid, compound }] of layers) {
        const rings = compound.reduce((a, b) => joinCopper(a, b), unionSolid(solid));
        if (rings.length) board.layers.push({ name: layer === 1 ? 'Top Copper' : layer === 2 ? 'Bottom Copper' : `Inner Copper ${layer - 14}`,
          side: layer === 1 ? 'top' : layer === 2 ? 'bottom' : 'inner', rings });
      }
      board.warnings = [...errors];
      board.incomplete = errors.size > 0;
      return board;
    },
  };
}

function hole(board, center, width, height = width, angle = 0) {
  if (!(height > 0)) return;
  const distance = Math.max(0, width - height) / 2;
  const path = distance > .0001 ? [-distance, distance].map((x) => offset(center, rotate({ x, y: 0 }, angle))) : undefined;
  const drill = { ...center, diameter: height, path };
  board.drills.push(drill);
  return drill;
}

function stdArc(path) {
  const values = path.match(/[+-]?(?:\d*\.\d+|\d+)(?:e[+-]?\d+)?/gi)?.map(Number);
  if (!/^\s*M[^A-Za-z]+A/i.test(path) || values?.length !== 9) throw new Error('Unsupported Standard arc.');
  const [sx, sy, rx, ry, , large, sweep, ex, ey] = values;
  const a = std(sx, sy), b = std(ex, ey), length = gap(a, b);
  if (Math.abs(rx - ry) > .0001 || length < .0001) throw new Error('Unsupported elliptical or closed Standard arc.');
  const radius = Math.max(Math.abs(rx * 10 * mil), length / 2);
  const projection = Math.sqrt(Math.max(0, radius ** 2 - length ** 2 / 4)) * (large === sweep ? 1 : -1);
  const center = { x: (a.x + b.x) / 2 - (b.y - a.y) / length * projection,
    y: (a.y + b.y) / 2 + (b.x - a.x) / length * projection };
  const start = Math.atan2(a.y - center.y, a.x - center.x);
  let delta = Math.atan2(b.y - center.y, b.x - center.x) - start;
  if (sweep && delta > 0) delta -= 2 * Math.PI;
  if (!sweep && delta < 0) delta += 2 * Math.PI;
  return [a, ...anglePath(center, radius, start, delta).slice(1, -1), b];
}

const xyList = (raw) => {
  const values = raw.trim().split(/[ ,]+/);
  return values.flatMap((x, i) => i % 2 === 0 ? [std(x, values[i + 1])] : []);
};

function stdLinearPaths(svg) {
  if (!/^\s*M/.test(svg) || /[A-BD-KN-Ya-y]/.test(svg)) throw new Error('Unsupported Standard path commands.');
  return svg.split('M').slice(1).map((part) => {
    const closed = /z\s*$/i.test(part);
    const path = xyList(part.replace(/[LZ]/gi, ' '));
    if (path.some(({ x, y }) => !Number.isFinite(x) || !Number.isFinite(y))) throw new Error('Invalid Standard path coordinates.');
    return closed ? close(path) : path;
  });
}

export function standardDocuments(data, name) {
  if (typeof data === 'string') {
    try { data = JSON.parse(data); } catch { return []; }
  }
  if (!data || typeof data !== 'object') return [];
  if (Array.isArray(data)) return data.flatMap((entry) => standardDocuments(entry, name));
  const kind = typeof data.head === 'string' ? data.head.split('~')[0] : data.head?.docType ?? data.docType;
  if (Array.isArray(data.shape) && Number(kind) === 3) return [{ name: data.title || name, data }];
  return ['dataStr', 'documents', 'pcbs', 'pcb', 'data'].flatMap((key) => standardDocuments(data[key], name));
}

export function readEasyEdaStandard(data, editable = false) {
  const cam = collector(10, 11);
  const native = editable && editableBoard();
  if (native) cam.board.editable = native;
  const shapes = data.shape.flatMap((line) => {
    if (typeof line !== 'string') return [];
    if (!line.startsWith('LIB~')) return [{ line }];
    const [header, ...entries] = line.split('#@$');
    const [, x, y, info] = header.split('~');
    const ref = entries.find((entry) => entry.startsWith('TEXT~P~'))?.split('~')[10];
    const placed = { origin: std(x, y), name: /(?:^|`)package`([^`]+)/i.exec(info)?.[1], ref, pads: [] };
    if (native) native.footprints.push(placed);
    return entries.map((line) => ({ line, placed }));
  });
  for (const { line } of shapes) {
    const [type, ...f] = line.split('~');
    const candidate = Number(f[type === 'TRACK' || type === 'ARC' ? 1 : type === 'PAD' ? 5 : -1]);
    if (isCopper(candidate)) cam.exposed.add(candidate);
  }
  function fixed(layer, rings, zone = false) {
    if (native && isCopper(layer)) native.copper.push({ layer: easyLayer(layer), rings, zone });
  }
  for (const { line, placed } of shapes) {
    const [type, ...f] = line.split('~');
    const scale = 10 * mil;
    try {
      if (type === 'TRACK' || type === 'ARC' && (isCopper(Number(f[1])) || f[1] === '10')) {
        const layer = Number(f[1]), path = type === 'ARC' ? stdArc(f[3]) : xyList(f[3]);
        const width = Number(f[0]) * scale;
        cam.stroke(layer, path, width);
        if (native && isCopper(layer)) {
          if (placed) fixed(layer, strokePaths([path], width), true);
          else native.tracks.push({ layer: easyLayer(layer), points: path, width, net: f[2] });
        }
      }
      else if (type === 'CIRCLE') {
        const layer = Number(f[4]);
        if (layer === 10 || isCopper(layer)) {
          const path = anglePath(std(f[0], f[1]), Number(f[2]) * scale), width = Number(f[3]) * scale;
          cam.stroke(layer, path, width);
          if (native && isCopper(layer)) fixed(layer, strokePaths([path], width), Boolean(placed));
        }
      } else if (type === 'RECT' && (f[4] === '10' || isCopper(Number(f[4])))) {
        const [x, y, w, h] = f.map(Number);
        const path = [std(x, y), std(x + w, y), std(x + w, y + h), std(x, y + h), std(x, y)];
        if (f[4] === '10') cam.board.outlinePaths.push(path);
        else { cam.add(Number(f[4]), [path]); fixed(Number(f[4]), unionSolid([path]), Boolean(placed)); }
      } else if (type === 'VIA') {
        const center = std(f[0], f[1]), diameter = Number(f[2]) * scale;
        const drill = Number(f[4]) * 2 * scale;
        hole(cam.board, center, drill);
        cam.add(11, [shapePath(center, diameter, diameter, 'circle')]);
        if (native) native.vias.push({ ...center, diameter, drill, layers: ['F.Cu', 'B.Cu'], net: f[3] });
      } else if (type === 'HOLE') {
        const center = std(f[0], f[1]), drill = hole(cam.board, center, Number(f[2]) * scale);
        if (native && drill) {
          if (placed) placed.pads.push({ center, drill, rings: [], layers: [] });
          else native.holes.push(drill);
        }
      }
      else if (type === 'PAD') {
        const [kind, x, y, w, h, layer, net, number, radius, polygon, angle, , slotLength, ends, plated] = f;
        const center = std(x, y), diameter = 2 * Number(radius) * scale, degrees = Number(angle || 0);
        let drill;
        if (diameter > 0 && ends?.trim() && Number(slotLength) * scale > diameter + .0001) {
          const path = xyList(ends);
          if (path.length !== 2 || path.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y))) throw new Error('Unsupported Standard slot coordinates.');
          drill = { ...center, diameter, path };
          cam.board.drills.push(drill);
        } else drill = hole(cam.board, center, Number(slotLength) * scale || diameter, diameter, degrees);
        const layers = diameter > 0 && plated === 'N' ? [] : Number(layer) === 11 ? ['F.Cu', 'B.Cu'] : [easyLayer(Number(layer))];
        const shape = { ELLIPSE: 'ellipse', RECT: 'rect', OVAL: 'oval' }[kind];
        let rings = [];
        if (layers.length) {
          if (shape) rings = [shapePath(center, Number(w) * scale, Number(h) * scale, shape, degrees)];
          else if (kind === 'POLYGON' && polygon?.trim()) rings = [xyList(polygon)];
          else cam.problem(`Unsupported Standard pad shape ${kind}.`);
          cam.add(Number(layer), rings);
        }
        if (native) {
          const part = placed || { name: 'Board pad', origin: center, pads: [] };
          part.pads.push({ number, center, layers, net, rings, drill });
          if (!placed) native.footprints.push(part);
        }
      } else if (type === 'SOLIDREGION' && (isCopper(Number(f[0])) || f[0] === '10' || f[3] === 'npth')) {
        const path = /^\s*M/.test(f[2]) ? stdLinearPaths(f[2]) : [xyList(f[2])];
        if (f[3] === 'npth') cam.board.outlinePaths.push(...path.map(close));
        else if (f[3] === 'solid' && isCopper(Number(f[0]))) {
          cam.add(Number(f[0]), path);
          fixed(Number(f[0]), unionSolid(path), Boolean(placed));
        }
        else cam.problem('A Standard copper cutout needs a Gerber export.');
      } else if (type === 'COPPERAREA') {
        const filled = f[9] && JSON.parse(f[9]);
        if (Array.isArray(filled) && filled.length) {
          for (const region of filled) {
            const rings = evenOddRings(region.flatMap(stdLinearPaths));
            cam.add(Number(f[1]), rings, true);
            fixed(Number(f[1]), rings, true);
          }
        } else cam.problem('A Standard copper pour has no finished geometry. Repour and export the board or use Gerbers.');
      } else if (type === 'TEXT' && isCopper(Number(f[6]))) {
        for (const path of stdLinearPaths(f[10])) {
          const layer = Number(f[6]), width = Number(f[3]) * scale;
          cam.stroke(layer, path, width);
          if (native) fixed(layer, strokePaths([path], width), Boolean(placed));
        }
      } else if (type === 'SVGNODE' || type === 'DIMENSION' && (isCopper(Number(f[0])) || f[0] === '10')) {
        cam.problem('Some Standard artwork requires a Gerber export for milling.');
      }
    } catch (error) {
      cam.problem(`${type}: ${error.message}`);
    }
  }
  return cam.done();
}

function proArc(a, b, sweepDegrees, centerArc = false) {
  const sweep = Number(sweepDegrees) * rad;
  if (!Number.isFinite(sweep) || Math.abs(sweep) < .00001 || Math.abs(sweep) >= Math.PI * 2 - .00001) throw new Error('Invalid Pro arc angle.');
  if (centerArc) return anglePath(b, gap(a, b), Math.atan2(a.y - b.y, a.x - b.x), sweep);
  const factor = .5 / Math.tan(sweep / 2);
  const center = { x: (a.x + b.x) / 2 - (b.y - a.y) * factor, y: (a.y + b.y) / 2 + (b.x - a.x) * factor };
  return [a, ...anglePath(center, gap(a, center), Math.atan2(a.y - center.y, a.x - center.x), sweep).slice(1, -1), b];
}

function proPaths(data, legacy = false) {
  if (!Array.isArray(data) || !data.length) return [];
  if (Array.isArray(data[0])) return data.flatMap((path) => proPaths(path, legacy));
  if (data[0] === 'CIRCLE') return [anglePath(pro(data[1], data[2]), Number(data[3]) * mil)];
  if (data[0] === 'R') {
    const [, x, y, w, h, angle = 0, corner = 0, oldCorner] = data;
    const origin = pro(x, y);
    const path = shapePath(pro(w / 2, -h / 2), w * mil, h * mil, 'rect', 0,
      Number(legacy ? oldCorner ?? corner : corner) * mil);
    return [close(path.map((point) => offset(origin, rotate(point, angle))))];
  }
  if (typeof data[0] !== 'number' || typeof data[1] !== 'number') throw new Error('Unsupported Pro polygon.');
  const path = [pro(data[0], data[1])];
  for (let i = 2; i < data.length;) {
    const command = data[i++];
    if (command === 'L') {
      while (typeof data[i] === 'number' && typeof data[i + 1] === 'number') path.push(pro(data[i++], data[i++]));
    } else if (command === 'ARC' || command === 'CARC') {
      const degrees = data[i++];
      path.push(...proArc(path.at(-1), pro(data[i++], data[i++]), degrees, command === 'CARC').slice(1));
    } else throw new Error(`Unsupported Pro path command ${command}.`);
  }
  return [path];
}

export function readProLog(source) {
  const docs = [];
  let document;
  for (const raw of source.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const sep = line.indexOf('||');
    if (sep < 0 || !line.startsWith('{') || !line.endsWith('|')) continue;
    const head = JSON.parse(line.slice(0, sep));
    const body = line.slice(sep + 2, -1).trim();
    if (head.type === 'DOCHEAD') {
      const meta = JSON.parse(body);
      document = { meta, records: new Map() };
      docs.push(document);
    } else if (document && ['PCB', 'FOOTPRINT', 'DEVICE'].includes(document.meta.docType)) {
      const id = head.id || Symbol();
      const old = document.records.get(id);
      if (!old || (head.ticket || 0) >= old.ticket) {
        document.records.set(id, { type: head.type, id: head.id, ticket: head.ticket || 0, values: body ? JSON.parse(body) : null });
      }
    }
  }
  return docs.map(({ meta, records }) => ({ meta, rows: [...records.values()].filter((row) => row.values) }));
}

export function readProArrays(source) {
  return source.split(/\r?\n/).map((line) => line.trim()).filter((line) => line.startsWith('[')).map((line) => {
    const f = JSON.parse(line);
    const [type, id] = f;
    const values = {
      LINE: () => ({ layerId: f[4], startX: f[5], startY: f[6], endX: f[7], endY: f[8], width: f[9] }),
      ARC: () => ({ layerId: f[4], startX: f[5], startY: f[6], endX: f[7], endY: f[8], angle: f[9], width: f[10] }),
      POLY: () => ({ layerId: f[4], width: f[5], path: f[6] }),
      FILL: () => ({ layerId: f[4], path: f[7] }),
      POUR: () => ({ layerId: f[4] }),
      PAD: () => ({ layerId: f[4], netName: f[3], num: f[5], centerX: f[6], centerY: f[7], padAngle: f[8], relativeAngle: f[14],
        hole: f[9] && { holeType: f[9][0], width: f[9][1], height: f[9][2] },
        defaultPad: f[10] && { padType: f[10][0], width: f[10][1], height: f[10][2], radius: Number(f[10][3] || 0) * 2, path: f[10][1] } }),
      VIA: () => ({ centerX: f[5], centerY: f[6], holeDiameter: f[7], viaDiameter: f[8], netName: f[3] }),
      COMPONENT: () => ({ layerId: f[3], x: f[4], y: f[5], angle: f[6], attrs: f[7] }),
      ATTR: () => ({ parentId: f[3], key: f[7], value: f[8] }),
      PAD_NET: () => ({ component: f[1], number: f[2], padNet: f[3] }),
      CANVAS: () => ({ originX: f[1], originY: f[2] }),
      LAYER: () => ({ layerId: f[1], layerType: f[2] }),
    }[type]?.() || {};
    return { type, id, values };
  });
}

export function readEasyEdaPro(rows, footprints, devices, legacy = false, editable = false) {
  const cam = collector(11, 12);
  const native = editable && editableBoard();
  if (native) cam.board.editable = native;
  const attributes = new Map(), pours = new Map(), filled = new Set();
  const padNets = new Map();
  for (const { type, id, values: v } of rows) {
    const layer = Number(v.layerId);
    if (isCopper(layer) && (type !== 'LAYER' || String(v.layerType).includes('INNER'))) cam.exposed.add(layer);
    if (type === 'ATTR' && v.parentId) {
      if (!attributes.has(v.parentId)) attributes.set(v.parentId, {});
      attributes.get(v.parentId)[v.key] = v.value;
    } else if (type === 'POUR') pours.set(id, layer);
    else if (native && type === 'PAD_NET') {
      const [, component, number] = typeof id === 'string' && id.startsWith('[') ? JSON.parse(id) : [null, v.component, v.number];
      padNets.set(`${component}|${number}`, v.padNet);
    }
  }
  function fixed(layer, rings, zone = false) {
    if (native && isCopper(layer)) native.copper.push({ layer: easyLayer(layer), rings, zone });
  }
  function track(layer, points, width, net, placement) {
    if (!native || !isCopper(layer)) return;
    if (placement) fixed(layer, strokePaths([points], width), true);
    else native.tracks.push({ layer: easyLayer(layer), points, width, net });
  }
  function draw(row, placement) {
    const { type, id, values: v } = row;
    let layer = Number(v.layerId);
    const flip = placement?.back ? -1 : 1;
    if (placement?.back && (layer === 1 || layer === 2)) layer = 3 - layer;
    const turn = Number(placement?.angle || 0);
    const world = (p) => {
      if (!placement) return p;
      const q = { x: p.x - placement.anchor.x, y: flip * (p.y - placement.anchor.y) };
      return offset(placement.center, rotate(q, turn));
    };
    const pos = (x, y) => world(pro(x, y));
    if (type === 'LINE' || type === 'ARC') {
      if (!isCopper(layer) && layer !== 11) return;
      const a = pro(v.startX, v.startY), b = pro(v.endX, v.endY);
      const path = (type === 'LINE' ? [a, b] : proArc(a, b, v.angle, v.arcType === 'CENT')).map(world);
      const width = Number(v.width) * mil;
      cam.stroke(layer, path, width);
      track(layer, path, width, v.netName, placement);
    } else if (type === 'POLY' || type === 'BOARD') {
      if (type !== 'BOARD' && layer !== 11 && !isCopper(layer)) return;
      const paths = proPaths(v.path, legacy).map((path) => path.map(world));
      for (const path of paths) {
        const width = Number(v.width) * mil;
        cam.stroke(type === 'BOARD' ? 11 : layer, type === 'BOARD' ? close(path) : path, width);
        track(layer, path, width, v.netName, placement);
      }
    } else if (type === 'VIA') {
      const p = pos(v.centerX, v.centerY), width = Number(v.viaDiameter) * mil;
      const diameter = Number(v.holeDiameter) * mil;
      hole(cam.board, p, diameter);
      if (v.viaType && v.viaType !== 'NORMAL' || v.unusedInnerLayers?.length) cam.problem('A via uses a restricted copper layer span.');
      cam.add(12, [shapePath(p, width, width, 'circle')]);
      if (native) native.vias.push({ ...p, diameter: width, drill: diameter, layers: ['F.Cu', 'B.Cu'], net: v.netName });
    } else if (type === 'PAD') {
      const p = pos(v.centerX, v.centerY), degrees = flip * Number(v.padAngle || 0) + turn;
      const drill = v.hole;
      let cut, rings = [];
      if (Number(drill?.height) > 0) {
        const center = offset(p, rotate({ x: (v.padOffsetX || 0) * mil, y: flip * (v.padOffsetY || 0) * mil }, degrees));
        if (drill.holeType === 'ROUND' || drill.holeType === 'SLOT') cut = hole(cam.board, center,
          drill.holeType === 'SLOT' ? Number(drill.width) * mil : Number(drill.height) * mil,
          Number(drill.height) * mil, degrees + flip * Number(v.relativeAngle || 0));
        else cam.problem('A Pro pad uses a drill shape that needs a Gerber and drill export.');
      }
      if (v.specialPad?.length || placement?.layerIdReplacements && Object.keys(placement.layerIdReplacements).length) {
        cam.problem('A Pro component uses custom per-layer pads.');
      }
      const pad = v.defaultPad || {}, shape = { ELLIPSE: 'ellipse', RECT: 'rect', OVAL: 'oval' }[pad.padType];
      const hasCopper = v.plated !== false && (layer === 12 || isCopper(layer));
      if (hasCopper) {
        if (shape) rings = [shapePath(p, Number(pad.width) * mil, Number(pad.height) * mil, shape, degrees,
          Math.min(pad.width, pad.height) * mil * Number(pad.radius || 0) / 200)];
        else if (pad.path) rings = proPaths(pad.path, legacy).map((path) => path.map(world));
        else cam.problem('A Pro pad uses an unsupported shape.');
        cam.add(layer, rings);
      }
      if (native && (rings.length || cut)) {
        const model = placement?.model || { origin: p, name: 'Board pad', pads: [] };
        model.pads.push({ center: p, number: v.num, rings, drill: cut,
          layers: hasCopper ? layer === 12 ? ['F.Cu', 'B.Cu'] : [easyLayer(layer)] : [],
          net: padNets.get(`${placement?.id}|${v.num}`) ?? v.netName });
        if (!placement) native.footprints.push(model);
      }
    } else if (type === 'COMPONENT') {
      const attrs = attributes.get(id) || {};
      const dev = devices.get(attrs.Device)?.attributes || {};
      const library = attrs.Footprint || dev.Footprint || v.attrs?.Footprints;
      const footprint = footprints.get(library);
      if (!footprint) {
        cam.problem('Some footprint libraries are missing. Export the entire project or use Gerbers for complete pads and drills.');
        return;
      }
      const canvas = footprint.find((row) => row.type === 'CANVAS')?.values;
      const center = pro(v.x, v.y);
      const model = native ? { origin: center, ref: attrs.Designator,
        name: footprint.find((row) => row.type === 'ATTR' && row.values.key === 'Footprint')?.values.value || library, pads: [] } : null;
      const place = { center: pro(v.x, v.y), angle: v.angle, back: layer === 2, anchor: pro(canvas?.originX || 0, canvas?.originY || 0),
        layerIdReplacements: v.layerIdReplacements, model, id };
      for (const child of footprint) {
        if (child.type !== 'COMPONENT') safeDraw(child, place);
      }
      if (native) native.footprints.push(model);
    } else if (type === 'FILL' && isCopper(layer)) {
      if (v.fillStyle && v.fillStyle !== 'SOLID') cam.problem('A Pro copper fill uses a non-solid style.');
      else {
        const rings = proPaths(v.path, legacy).map((path) => path.map(world));
        cam.add(layer, rings);
        fixed(layer, unionSolid(rings), Boolean(placement));
      }
    } else if (type === 'POURED') {
      const parent = typeof id === 'string' && id.startsWith('[') ? JSON.parse(id)[1] : '';
      const layer = pours.get(parent);
      if (!isCopper(layer)) return;
      for (const fill of v.pourFill || []) {
        const paths = proPaths(fill.path, legacy);
        if (fill.fill) {
          const rings = evenOddRings(paths);
          cam.add(layer, rings, true);
          fixed(layer, rings, true);
        } else for (const path of paths) {
          const width = Number(fill.strokeWidth) * mil;
          cam.stroke(layer, path, width);
          if (native) fixed(layer, strokePaths([path], width), true);
        }
      }
      filled.add(parent);
    } else if (['TEARDROP', 'STRING', 'IMAGE', 'DIMENSION'].includes(type) && isCopper(layer)) {
      if (type === 'TEARDROP' && v.path) {
        const rings = proPaths(v.path, legacy).map((path) => path.map(world));
        cam.add(layer, rings);
        fixed(layer, unionSolid(rings), true);
      }
      else cam.problem('Some Pro copper artwork requires a Gerber export for milling.');
    }
  }
  function safeDraw(row, placement) {
    try { draw(row, placement); } catch (error) { cam.problem(`${row.type}: ${error.message}`); }
  }
  for (const row of rows) safeDraw(row);
  if ([...pours].some(([id, layer]) => isCopper(layer) && !filled.has(id))) {
    cam.problem('A Pro copper pour has no finished geometry. Repour and export the board or use Gerbers.');
  }
  return cam.done();
}
