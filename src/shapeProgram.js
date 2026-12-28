import * as THREE from 'three';
import { solidNames } from './solidDefinitions.js';

export const modelingLanguage = 'Citadela shape program';
const binary = { union: 'Union', subtract: 'Subtract', intersect: 'Intersect' };
const scalar = (n, min, max, label) => {
  if (!Number.isFinite(n) || n < min || n > max) throw new Error(label + ' must be within ' + min + '–' + max + '.');
  return n;
};
const triple = (value, min, max, label) => {
  if (!Array.isArray(value) || value.length !== 3) throw new Error(label + ' requires three numbers.');
  return value.map((n) => scalar(n, min, max, label));
};
const angle = THREE.MathUtils.degToRad;
const id = () => globalThis.crypto.randomUUID();

function ring(input) {
  if (!Array.isArray(input) || input.length < 3 || input.length > 72) throw new Error('Each profile needs 3–72 vertices.');
  const result = input.map((point) => {
    if (!Array.isArray(point) || point.length !== 2) throw new Error('A profile vertex needs X and Z.');
    return point.map((n) => scalar(n, -250, 250, 'Profile coordinate'));
  });
  const vectors = result.map(([x, y]) => new THREE.Vector2(x, y));
  if (Math.abs(THREE.ShapeUtils.area(vectors)) < .01) throw new Error('A profile has zero area.');
  return THREE.ShapeUtils.isClockWise(vectors) ? result.toReversed() : result;
}

function loft(sections) {
  if (!Array.isArray(sections) || sections.length < 2 || sections.length > 20) throw new Error('Lofts support 2–20 sections.');
  const layers = sections.map((section) => ({ y: scalar(section?.y, -250, 250, 'Section Y'), points: ring(section?.points) }));
  const count = layers[0].points.length;
  if (layers.some((s, i) => s.points.length !== count || i && s.y <= layers[i - 1].y)) {
    throw new Error('Loft rings need matching vertex counts and strictly ascending Y.');
  }
  const vertices = layers.flatMap(({ points, y }) => points.map(([x, z]) => [x, y, z]));
  const indices = [];
  for (let layer = 0; layer < layers.length - 1; layer++) for (let i = 0; i < count; i++) {
    const a = i + layer * count, b = (i + 1) % count + layer * count;
    indices.push(a, a + count, b, b, a + count, b + count);
  }
  for (const layer of [0, layers.length - 1]) {
    const triangles = THREE.ShapeUtils.triangulateShape(layers[layer].points.map(([x, z]) => new THREE.Vector2(x, z)), []);
    if (triangles.length !== count - 2) throw new Error('A loft end must be a simple closed polygon.');
    for (const triangle of triangles) indices.push(...(layer ? triangle.toReversed() : triangle).map((i) => i + layer * count));
  }
  const bounds = new THREE.Box3().setFromPoints(vertices.map((p) => new THREE.Vector3(...p)));
  const size = bounds.getSize(new THREE.Vector3()).toArray();
  if (size.some((n) => n < .1 || n > 500)) throw new Error('A loft must have nonzero dimensions up to 500 mm.');
  const position = bounds.getCenter(new THREE.Vector3()).toArray();
  const mesh = indices.flatMap((index) => vertices[index].map((n, k) => (n - position[k]) / size[k]));
  return { id: id(), shape: 'Imported mesh', name: 'Procedural loft', mesh, size, position, angles: [0, 0, 0] };
}

function groupTransform(body, transform) {
  const pos = transform.pos ? triple(transform.pos, -600, 600, 'Position') : [0, 0, 0];
  const rot = transform.rot ? triple(transform.rot, -360, 360, 'Rotation') : [0, 0, 0];
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot.map(angle)));
  const orientation = new THREE.Quaternion().setFromEuler(new THREE.Euler(...body.angles.map(angle))).premultiply(q);
  body.position = new THREE.Vector3(...body.position).applyQuaternion(q).add(new THREE.Vector3(...pos)).toArray();
  body.angles = new THREE.Euler().setFromQuaternion(orientation).toArray().slice(0, 3).map(THREE.MathUtils.radToDeg);
  return body;
}

export function forkProgram(prompt) {
  if (!/\b(?:(?:dining|table|dinner|salad|eating)\s+fork|fork\s+(?:for eating|utensil)|fork)\b/i.test(prompt) ||
      /\b(?:bicycle|bike|motorcycle|suspension|forklift|tuning|repository|software|forked)\b/i.test(prompt)) return null;
  const found = prompt.match(/\b(\d{1,3}(?:\.\d+)?)\s*(mm|cm)\s+(?:long|length)\b/i);
  const length = found ? Math.max(50, Math.min(380, Number(found[1]) * (found[2].toLowerCase() === 'cm' ? 10 : 1))) : 185;
  const tineMatch = prompt.match(/\b([2-8]|two|three|four|five|six|seven|eight)[ -]+(?:tines?|prongs?)\b/i);
  const words = ['two', 'three', 'four', 'five', 'six', 'seven', 'eight'];
  const count = tineMatch ? Number(tineMatch[1]) || words.indexOf(tineMatch[1].toLowerCase()) + 2 : 4;
  return JSON.stringify({ solids: [{ op: 'fork', size: [length * .15, length, 2.6], tines: count, color: '#b7c8cd' }] }, null, 2);
}

function utensilFork(node) {
  const [width, length, thickness] = triple(node.size, .6, 380, 'Fork width, length and thickness');
  const count = scalar(node.tines ?? 4, 2, 8, 'Tine count');
  if (!Number.isInteger(count)) throw new Error('Tine count must be an integer.');
  const points = [[-.14,-.5],[-.18,-.474],[-.13,-.05],[-.17,.085],[-.27,.155],[-.48,.235],[-.5,.477],[-.479,.5]];
  const gap = .29 / (count - 1), tooth = .958 - gap * (count - 1);
  for (let i = 0; i < count; i++) {
    const end = -.479 + tooth * (i + 1) / count + gap * i;
    points.push([end - .008,.5], [end,.476]);
    if (i < count - 1) points.push([end,.293], [end + gap,.293], [end + gap,.476], [end + gap + .008,.5]);
  }
  points.push([.5,.453],[.48,.235],[.27,.155],[.17,.085],[.13,-.05],[.18,-.474],[.14,-.5]);
  const profile = points.map(([x, z]) => [x * width, z * length]);
  const body = loft([{ y: -thickness / 2, points: profile }, { y: thickness / 2, points: profile }]);
  body.name = 'Dining fork';
  return body;
}

export function compileShapeProgram(input) {
  if (typeof input !== 'string' || input.length > 60000) throw new Error('The shape program exceeds 60,000 characters.');
  const document = JSON.parse(input);
  if (!Array.isArray(document?.solids) || document.solids.length < 1 || document.solids.length > 12) {
    throw new Error('Provide a solids array with 1–12 solid expressions.');
  }
  let remaining = 74;
  const boolean = (operation, items) => {
    if (items.length === 1) return items[0];
    const half = Math.floor(items.length / 2);
    return { id: id(), shape: operation, size: [1, 1, 1], position: [0, 0, 0], angles: [0, 0, 0],
      parts: [boolean(operation, items.slice(0, half)), boolean(operation, items.slice(half))] };
  };
  function evaluate(node, depth) {
    if (!node || --remaining < 0 || depth > 7 || typeof node !== 'object') throw new Error('The program exceeds its geometry or nesting budget.');
    let body;
    if (node.op === 'primitive') {
      if (!solidNames.has(node.shape)) throw new Error('Unknown primitive ' + node.shape + '.');
      body = { id: id(), shape: node.shape, size: triple(node.size, .1, 500, 'Primitive size'), position: [0, 0, 0], angles: [0, 0, 0] };
      if (Number.isInteger(node.detail)) body.detail = scalar(node.detail, 4, 96, 'Detail');
    } else if (node.op === 'loft') body = loft(node.sections);
    else if (node.op === 'fork') body = utensilFork(node);
    else if (Object.hasOwn(binary, node.op)) {
      if (!Array.isArray(node.items) || node.items.length < 2 || node.items.length > 14 || (node.op === 'subtract' && node.items.length !== 2)) {
        throw new Error('Boolean operations need 2–14 solids. Subtract takes one body and one cutter.');
      }
      remaining -= node.items.length - 2;
      body = boolean(binary[node.op], node.items.map((item) => evaluate(item, depth + 1)));
    } else if (node.op === 'linear' || node.op === 'radial') {
      const count = scalar(node.count, 2, 20, 'Pattern count');
      if (!Number.isInteger(count)) throw new Error('Pattern count must be an integer.');
      const step = node.op === 'linear' ? triple(node.step, -250, 250, 'Pattern step') : [0, 0, 0];
      const degrees = node.op === 'radial' ? scalar(node.degrees ?? 360, 1, 360, 'Sweep angle') : 0;
      remaining -= count - 2;
      body = boolean('Union', Array.from({ length: count }, (_, i) => groupTransform(evaluate(node.item, depth + 1),
        { pos: step.map((n) => n * i), rot: [0, degrees * i / count, 0] })));
    } else throw new Error('Unknown geometry operation ' + node.op + '.');
    if (/^#[0-9a-f]{6}$/i.test(node.color ?? '')) body.color = node.color;
    return groupTransform(body, node);
  }
  const solids = document.solids.map((node) => evaluate(node, 0));
  const size = (body, depth = 0) => {
    if (depth >= 9) throw new Error('The expanded feature tree is too deep.');
    for (const part of body.parts ?? []) size(part, depth + 1);
    triple(body.position, -2000, 2000, 'Position');
  };
  solids.forEach((body) => size(body));
  return solids;
}
