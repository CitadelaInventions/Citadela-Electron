import { solveSketchPath } from './sketchConstraints.js';
import * as THREE from 'three';
import { Brush, Evaluator, ADDITION, SUBTRACTION, INTERSECTION } from 'three-bvh-csg';

export const engineeringStorage = 'citadela-engineering-v1';
export const engineeringMaterials = {
  'Aluminium': { color: '#a9bdc2', density: 2.7 }, 'Steel': { color: '#8598aa', density: 7.85 },
  'Brass': { color: '#bc9b61', density: 8.5 }, 'ABS': { color: '#559690', density: 1.04 },
};
export const featureTypes = ['sketch', 'extrude', 'revolve', 'pattern', 'mate', 'step', 'fillet', 'chamfer', 'face', 'surface', 'pose', 'mirror', 'forceback'];
export const featureDefaults = {
  sketch: { shape: 'rectangle', plane: 'XY', width: '60', height: '34', x: '0', y: '0', offset: '0', sides: '6', vertices: '[]', constraints: '[]' },
  extrude: { sketch: '', target: '', depth: '8', operation: 'new', material: 'Aluminium' },
  revolve: { sketch: '', target: '', operation: 'new', material: 'Aluminium' },
  pattern: { source: '', target: '', count: '4', spacing: '12', axis: 'X', operation: 'cut' },
  step: { material: 'Aluminium' },
  fillet: { target: '', amount: '1', selector: '' },
  chamfer: { target: '', amount: '.6', selector: '' },
  face: { target: '', amount: '2', selector: '' },
  surface: { target: '', selector: '', shape: 'rectangle', width: '8', height: '8', u: '0', v: '0', depth: '3', operation: 'join' },
  pose: { target: '', x: '0', y: '0', z: '0', angle: '0', axis: '[0,0,1]' },
  mirror: { target: '', axis: 'X', offset: '0' },
  forceback: { target: '', selector: '', clearance: '.10', maximum: '60' },
  mate: { body: '', reference: '', x: '0', y: '0', z: '0', angle: '0', type: 'fixed' },
};

export function surfaceBasis(normal) {
  const z = new THREE.Vector3(...normal).normalize();
  const x = new THREE.Vector3(Math.abs(z.x) < .85 ? 1 : 0, Math.abs(z.x) < .85 ? 0 : 1, 0);
  x.addScaledVector(z, -x.dot(z)).normalize();
  return { x, y: z.clone().cross(x), z };
}
const reservedVariables = new Set(['pi', '__proto__', 'constructor', 'prototype']);
const namePattern = /^[A-Za-z_][A-Za-z0-9_]{0,31}$/;
const axes = ['x', 'y', 'z'];
const limits = (value, min, max, label) => {
  if (value < min || value > max) throw new Error(`${label} must be ${min}–${max}.`);
  return value;
};

export function evaluateDimension(expression, variables) {
  const clean = String(expression ?? '').trim();
  if (!clean || clean.length > 200) throw new Error('Enter a dimension or a short expression.');
  const tokens = clean.match(/\d+(?:\.\d*)?|\.\d+|[A-Za-z_]\w*|[()+*/^-]|[^\s]/g) ?? [];
  let i = 0;
  function primary() {
    const next = tokens[i++];
    if (next === '(') {
      const value = sum();
      if (tokens[i++] !== ')') throw new Error('A closing parenthesis is missing.');
      return value;
    }
    if (next && /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(next)) return Number(next);
    if (next === 'pi') return Math.PI;
    if (next && namePattern.test(next)) return variables(next);
    throw new Error('Expected a number, variable, or parentheses.');
  }
  function factor() {
    if (tokens[i] === '+' || tokens[i] === '-') return (tokens[i++] === '-' ? -1 : 1) * factor();
    const base = primary();
    if (tokens[i] !== '^') return base;
    i++;
    return base ** factor();
  }
  function product() {
    let value = factor();
    while (tokens[i] === '*' || tokens[i] === '/') {
      const op = tokens[i++], right = factor();
      value = op === '*' ? value * right : value / right;
    }
    return value;
  }
  function sum() {
    let value = product();
    while (tokens[i] === '+' || tokens[i] === '-') {
      const op = tokens[i++], right = product();
      value = op === '+' ? value + right : value - right;
    }
    return value;
  }
  const value = sum();
  if (i !== tokens.length || !Number.isFinite(value) || Math.abs(value) > 1e7) throw new Error('The expression must produce a finite dimension.');
  return value;
}

export function engineeringExample() {
  const solid = (id, kind, name, input) => ({ id, kind, name, input: { ...featureDefaults[kind], ...input } });
  return { version: 1, title: 'Mounting plate', active: 'Standard',
    variables: { plate_width: '76', plate_height: '46', thickness: '8', bore: '6.5', edge: '9' },
    configurations: [{ name: 'Standard', overrides: {} }, { name: 'Wide', overrides: { plate_width: '98' } }],
    features: [
      solid('plate', 'sketch', 'Plate perimeter', { width: 'plate_width', height: 'plate_height' }),
      solid('body', 'extrude', 'Plate body', { sketch: 'plate', depth: 'thickness' }),
      ...['Front', 'Rear'].flatMap((side, index) => {
        const id = side.toLowerCase();
        return [
          solid(id, 'sketch', side + ' pilot location', { shape: 'circle', width: 'bore', x: 'edge-plate_width/2',
            y: index ? 'plate_height/2-edge' : 'edge-plate_height/2', offset: '-1' }),
          solid(id + '-tool', 'extrude', side + ' drill tool', { sketch: id, depth: 'thickness+2' }),
          solid(id + '-holes', 'pattern', side + ' mounting pair', { source: id + '-tool', target: 'body',
            count: '2', spacing: 'plate_width-2*edge', operation: 'cut' }),
        ];
      }),
    ],
  };
}

const validReferencePose = (value, limit) => Array.isArray(value) && value.length === 3 &&
  value.every((coordinate) => Number.isFinite(coordinate) && Math.abs(coordinate) <= limit) ? value.slice() : null;

export function normalizeEngineering(input) {
  if (!input || input.version !== 1 || !Array.isArray(input.features)) throw new Error('Choose a Citadela engineering model.');
  const str = (value, length = 200) => String(value ?? '').slice(0, length);
  const names = new Set();
  const features = input.features.slice(0, 100).map((feature) => {
    const id = str(feature?.id, 80);
    if (!id || names.has(id) || !featureTypes.includes(feature?.kind)) throw new Error('The engineering history contains an invalid feature.');
    names.add(id);
    return { id, kind: feature.kind, name: str(feature.name, 72) || feature.kind, suppressed: Boolean(feature.suppressed),
      input: Object.fromEntries(Object.entries(featureDefaults[feature.kind]).map(([key, fallback]) => [key, str(feature.input?.[key] ?? fallback, ['vertices', 'constraints'].includes(key) ? 16000 : 200)])) };
  });
  const cleanVariables = (values) => Object.fromEntries(Object.entries(values ?? {}).slice(0, 80)
    .filter(([id]) => !reservedVariables.has(id) && namePattern.test(id)).map(([id, value]) => [id, str(value)]));
  const configurations = (Array.isArray(input.configurations) ? input.configurations : []).slice(0, 24)
    .map((config) => ({ name: str(config?.name, 50), overrides: cleanVariables(config?.overrides) }))
    .filter((config, index, list) => config.name && list.findIndex(({ name }) => config.name === name) === index);
  if (!configurations.length) configurations.push({ name: 'Standard', overrides: {} });
  let remaining = 8_000_000;
  const stepFiles = Object.fromEntries(features.filter(({ kind }) => kind === 'step').flatMap(({ id }) => {
    const source = Object.hasOwn(input.stepFiles ?? {}, id) ? input.stepFiles[id] : null;
    if (typeof source !== 'string' || source.length > remaining || !source.trimStart().startsWith('ISO-10303-21;')) return [];
    remaining -= source.length;
    return [[id, source]];
  }));
  const references = (Array.isArray(input.references) ? input.references : []).slice(0, 8).flatMap((asset) =>
    Array.isArray(asset?.size) && asset.size.length === 3 && asset.size.every((value) => Number.isFinite(value) && value > 0 && value <= (asset.kind === 'pcb' ? 1000 : 500)) &&
    Array.isArray(asset.mesh) && asset.mesh.length >= 9 && asset.mesh.length <= 216000 && asset.mesh.length % 9 === 0 &&
    asset.mesh.every((value) => Number.isFinite(value) && Math.abs(value) < .51)
      ? [{ name: str(asset.name, 80), size: asset.size.slice(), mesh: asset.mesh.slice(),
        ...(asset.kind === 'pcb' && { kind: 'pcb',
          position: validReferencePose(asset.position, 5000) ?? [0, 0, asset.size[1] / 2],
          rotation: validReferencePose(asset.rotation, Math.PI * 4) ?? [0, 0, 0] }) }] : []);
  return { version: 1, stepFiles, ...(references.length && { references }), title: str(input.title, 90) || 'Untitled model', variables: cleanVariables(input.variables),
    configurations, active: configurations.some(({ name }) => name === input.active) ? input.active : configurations[0].name, features };
}

export function resolveDimensions(doc) {
  const override = doc.configurations.find(({ name }) => name === doc.active)?.overrides;
  const source = { ...doc.variables, ...override };
  const visiting = new Set(), values = new Map(), errors = new Map();
  function variable(name) {
    if (values.has(name)) return values.get(name);
    if (!Object.hasOwn(source, name)) throw new Error(`Unknown variable ${name}.`);
    if (visiting.has(name)) throw new Error(`Circular variable reference involving ${name}.`);
    visiting.add(name);
    try {
      const value = evaluateDimension(source[name], variable);
      values.set(name, value);
      return value;
    } finally { visiting.delete(name); }
  }
  for (const name of Object.keys(source)) {
    try { variable(name); } catch (error) { errors.set(name, error.message); }
  }
  return { number: (value) => evaluateDimension(value, variable), values, errors };
}

export function makeSketch(input, number) {
  const { shape, plane } = input;
  if (!['XY', 'XZ', 'YZ'].includes(plane)) throw new Error('Choose a sketch plane.');
  if (shape === 'freeform') {
    const path = solveSketchPath(JSON.parse(input.vertices), JSON.parse(input.constraints), number);
    const points = path.map(([x, y]) => new THREE.Vector2(x, y));
    const offset = limits(number(input.offset), -3000, 3000, 'Offset');
    const xs = path.map(([x]) => x), ys = path.map(([, y]) => y);
    return { plane, offset, points, width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
  }
  const width = limits(number(input.width), .1, 2000, 'Width');
  const height = ['rectangle', 'slot'].includes(shape) ? limits(number(input.height), .1, 2000, 'Height') : width;
  const x = number(input.x), y = number(input.y), offset = number(input.offset);
  for (const value of [x, y, offset]) limits(value, -3000, 3000, 'Offset');
  let points;
  if (shape === 'rectangle') points = [[-width / 2, -height / 2], [width / 2, -height / 2], [width / 2, height / 2], [-width / 2, height / 2]];
  else if (shape === 'slot') {
    if (width <= height) throw new Error('A slot length must exceed its width.');
    const radius = height / 2, straight = (width - height) / 2;
    points = [1, -1].flatMap((sign, half) => Array.from({ length: 33 }, (_, i) => {
      const radians = (half - .5 + i / 32) * Math.PI;
      return [sign * straight + radius * Math.cos(radians), radius * Math.sin(radians)];
    }));
  } else if (shape === 'circle' || shape === 'polygon') {
    const sides = shape === 'circle' ? 96 : Math.round(limits(number(input.sides), 3, 32, 'Sides'));
    points = Array.from({ length: sides }, (_, i) => [Math.cos(i * 2 * Math.PI / sides) * width / 2,
      Math.sin(i * 2 * Math.PI / sides) * width / 2]);
  } else throw new Error('Choose a closed sketch profile.');
  return { plane, offset, width, height, shape, x, y, points: points.map(([u, v]) => new THREE.Vector2(u + x, v + y)) };
}

function putOnPlane(geometry, plane, offset) {
  if (plane === 'XY') geometry.translate(0, 0, offset);
  if (plane === 'XZ') { geometry.rotateX(Math.PI / 2); geometry.translate(0, offset, 0); }
  if (plane === 'YZ') { geometry.rotateY(Math.PI / 2); geometry.rotateX(Math.PI / 2); geometry.translate(offset, 0, 0); }
  return geometry;
}

function massProperties(geometry) {
  const points = geometry.attributes.position, indices = geometry.index;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), center = new THREE.Vector3(), cross = new THREE.Vector3();
  let volume = 0, surface = 0;
  const count = indices?.count ?? points.count;
  for (let i = 0; i + 2 < count; i += 3) {
    a.fromBufferAttribute(points, indices ? indices.getX(i) : i);
    b.fromBufferAttribute(points, indices ? indices.getX(i + 1) : i + 1);
    c.fromBufferAttribute(points, indices ? indices.getX(i + 2) : i + 2);
    const tetrahedron = a.dot(cross.crossVectors(b, c)) / 6;
    center.addScaledVector(a, tetrahedron / 4).addScaledVector(b, tetrahedron / 4).addScaledVector(c, tetrahedron / 4);
    volume += tetrahedron;
    surface += cross.crossVectors(b.sub(a), c.sub(a)).length() / 2;
  }
  if (Math.abs(volume) > 1e-8) center.divideScalar(volume);
  return { volume: Math.abs(volume), center: center.toArray(), surface };
}

const operations = { join: ADDITION, cut: SUBTRACTION, intersect: INTERSECTION };

export function buildEngineering(document) {
  const { number, values, errors: variableErrors } = resolveDimensions(document);
  const sketches = new Map(), bodies = new Map(), errors = new Map();
  const evaluator = new Evaluator();
  evaluator.useGroups = false;
  evaluator.attributes = ['position', 'normal'];
  function existing(id, set, label) {
    const value = set.get(id);
    if (!value) throw new Error(`Choose an available earlier ${label}.`);
    return value;
  }
  function combine(target, tool, operation) {
    if (!Object.hasOwn(operations, operation)) throw new Error('Choose a valid Boolean operation.');
    const a = new Brush(target), b = new Brush(tool);
    a.updateMatrixWorld(); b.updateMatrixWorld();
    return evaluator.evaluate(a, b, operations[operation]).geometry;
  }
  function setBody(feature, geometry, target, toolOnly = false) {
    const old = bodies.get(target || feature.id);
    old?.geometry.dispose();
    bodies.set(target || feature.id, { geometry, toolOnly: old?.toolOnly ?? toolOnly,
      name: old?.name ?? feature.name, material: old?.material ?? feature.input.material ?? 'Aluminium' });
  }
  for (const feature of document.features) {
    if (feature.suppressed || ['step', 'fillet', 'chamfer', 'face', 'forceback'].includes(feature.kind)) continue;
    const input = feature.input;
    try {
      if (feature.kind === 'sketch') {
        sketches.set(feature.id, makeSketch(input, number));
      } else if (feature.kind === 'extrude' || feature.kind === 'revolve') {
        const sketch = existing(input.sketch, sketches, 'sketch');
        let geometry;
        if (feature.kind === 'extrude') {
          const depth = number(input.depth);
          limits(Math.abs(depth), .05, 2000, 'Depth');
          const profile = new THREE.Shape(sketch.points);
          profile.closePath();
          geometry = new THREE.ExtrudeGeometry(profile, { depth: Math.abs(depth), bevelEnabled: false });
          if (depth < 0) geometry.translate(0, 0, depth);
        } else {
          if (sketch.points.some(({ x }) => x <= .01)) throw new Error('The section must be fully to the right of the revolve axis.');
          const outline = [...sketch.points.toReversed(), sketch.points.at(-1)];
          geometry = new THREE.LatheGeometry(outline, 72);
        }
        putOnPlane(geometry, sketch.plane, sketch.offset);
        geometry.clearGroups();
        if (input.operation === 'new') setBody(feature, geometry);
        else {
          try {
            const target = existing(input.target, bodies, 'target body');
            const result = combine(target.geometry, geometry, input.operation);
            if (!result.attributes.position.count) { result.dispose(); throw new Error('This operation would leave an empty body.'); }
            setBody(feature, result, input.target);
          } finally { geometry.dispose(); }
        }
      } else if (feature.kind === 'pattern') {
        const original = existing(input.source, bodies, 'pattern tool');
        const target = existing(input.target, bodies, 'target body');
        const count = Math.round(limits(number(input.count), 1, 16, 'Instances'));
        const spacing = number(input.spacing), axis = axes.indexOf(input.axis.toLowerCase());
        if (axis < 0 || Math.abs(spacing) < .05 || Math.abs(spacing * count) > 2500 || input.source === input.target) {
          throw new Error('Use two different bodies and a nonzero spacing on X, Y, or Z.');
        }
        let result = target.geometry.clone();
        try {
          for (let i = 0; i < count; i++) {
            const shift = new THREE.Vector3().setComponent(axis, i * spacing);
            const tool = original.geometry.clone().translate(...shift.toArray());
            let next;
            try { next = combine(result, tool, input.operation); } finally { tool.dispose(); }
            if (!next.attributes.position.count) { next.dispose(); throw new Error('The pattern would leave an empty body.'); }
            result.dispose();
            result = next;
          }
          setBody(feature, result, input.target);
          original.toolOnly = true;
        } catch (error) { result.dispose(); throw error; }
      } else if (feature.kind === 'mate') {
        const body = existing(input.body, bodies, 'body to position');
        const reference = existing(input.reference, bodies, 'reference body');
        if (body === reference) throw new Error('Choose two different assembly bodies.');
        const position = new THREE.Vector3(...axes.map((axis) => limits(number(input[axis]), -2000, 2000, 'Mate offset')));
        const fixed = input.type === 'fixed';
        if (!fixed && input.type !== 'hinge') throw new Error('Choose a fixed or hinge mate.');
        const angle = fixed ? 0 : THREE.MathUtils.degToRad(number(input.angle));
        const source = body.geometry.clone();
        const pivot = new THREE.Box3().setFromBufferAttribute(source.attributes.position).getCenter(new THREE.Vector3());
        const anchor = new THREE.Box3().setFromBufferAttribute(reference.geometry.attributes.position).getCenter(new THREE.Vector3());
        source.translate(-pivot.x, -pivot.y, -pivot.z);
        source.rotateZ(angle);
        source.translate(...anchor.add(position).toArray());
        setBody(feature, source, input.body);
      } else if (feature.kind === 'pose') {
        const body = existing(input.target, bodies, 'body to move'), geometry = body.geometry.clone();
        const axis = new THREE.Vector3(...JSON.parse(input.axis)).normalize();
        const center = new THREE.Box3().setFromBufferAttribute(geometry.attributes.position).getCenter(new THREE.Vector3());
        geometry.translate(...center.clone().negate().toArray());
        geometry.applyMatrix4(new THREE.Matrix4().makeRotationAxis(axis, THREE.MathUtils.degToRad(number(input.angle))));
        geometry.translate(...center.add(new THREE.Vector3(number(input.x), number(input.y), number(input.z))).toArray());
        setBody(feature, geometry, input.target);
      } else if (feature.kind === 'mirror') {
        const body = existing(input.target, bodies, 'body to mirror'), axis = 'XYZ'.indexOf(input.axis);
        if (axis < 0) throw new Error('Choose a mirror plane.');
        const geometry = body.geometry.index ? body.geometry.toNonIndexed() : body.geometry.clone();
        const scale = new THREE.Vector3(1, 1, 1).setComponent(axis, -1);
        geometry.scale(...scale.toArray());
        geometry.translate(...new THREE.Vector3().setComponent(axis, 2 * number(input.offset)).toArray());
        for (const { array, itemSize } of Object.values(geometry.attributes)) {
          for (let i = 0; i < array.length; i += itemSize * 3) for (let j = 0; j < itemSize; j++) {
            const a = i + itemSize + j, b = a + itemSize;
            [array[a], array[b]] = [array[b], array[a]];
          }
        }
        setBody({ ...feature, input: { ...input, material: body.material } }, geometry);
      }
    } catch (error) { errors.set(feature.id, error.message); }
  }
  const parts = [...bodies.entries()].filter(([, body]) => !body.toolOnly).map(([id, body]) => {
    const properties = massProperties(body.geometry);
    const density = engineeringMaterials[body.material]?.density ?? 2.7;
    return { id, ...body, ...properties, mass: properties.volume * density / 1000 };
  });
  return { sketches, bodies, parts, errors, values, variableErrors,
    dispose: () => { for (const body of bodies.values()) body.geometry.dispose(); } };
}

export function engineeringInterferences(parts) {
  const result = [];
  const evaluator = new Evaluator();
  evaluator.useGroups = false;
  evaluator.attributes = ['position', 'normal'];
  const hulls = parts.map(({ geometry }) => new THREE.Box3().setFromBufferAttribute(geometry.attributes.position));
  for (let i = 0; i < parts.length; i++) for (let j = i + 1; j < parts.length; j++) {
    if (!hulls[i].intersectsBox(hulls[j])) continue;
    const bounds = hulls[i].clone().intersect(hulls[j]).getSize(new THREE.Vector3());
    if (bounds.x * bounds.y * bounds.z <= .001) continue;
    const a = new Brush(parts[i].geometry), b = new Brush(parts[j].geometry);
    a.updateMatrixWorld(); b.updateMatrixWorld();
    const intersection = evaluator.evaluate(a, b, INTERSECTION).geometry;
    const volume = massProperties(intersection).volume;
    intersection.dispose();
    if (volume > .001) result.push({ a: parts[i].name, b: parts[j].name, volume });
  }
  return result;
}

export function sketchDxf(profile) {
  const pairs = profile.points.map(({ x, y }) => `10\n${x.toFixed(5)}\n20\n${y.toFixed(5)}`).join('\n');
  return `0\nSECTION\n2\nHEADER\n9\n\$INSUNITS\n70\n4\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n0\nLWPOLYLINE\n100\nAcDbEntity\n8\nSketch\n100\nAcDbPolyline\n90\n${profile.points.length}\n70\n1\n${pairs}\n0\nENDSEC\n0\nEOF\n`;
}
