import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

function outline(points) {
  const shape = new THREE.Shape();
  for (const [i, [x, y]] of points.entries()) i ? shape.lineTo(x, y) : shape.moveTo(x, y);
  shape.closePath();
  return shape;
}

function extrude(shape, depth = 1) {
  return new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 18 })
    .rotateX(Math.PI / 2).translate(0, depth / 2, 0);
}

function radial(count, profile) {
  return Array.from({ length: count }, (_, index) => {
    const angle = index * Math.PI * 2 / count;
    return [profile[index % profile.length] * Math.cos(angle), profile[index % profile.length] * Math.sin(angle)];
  });
}

function washer(depth, segments = 48) {
  const shape = outline(radial(segments, [.5]));
  shape.holes.push(outline(radial(segments === 48 ? 40 : segments, [.32]).reverse()));
  return extrude(shape, depth);
}

function normalize(geometry) {
  geometry.computeBoundingBox();
  const extent = geometry.boundingBox.getSize(new THREE.Vector3());
  geometry.center().scale(1 / extent.x, 1 / extent.y, 1 / extent.z);
  geometry.clearGroups();
  return geometry;
}

function heart() {
  const s = new THREE.Shape();
  s.moveTo(0, -.5);
  s.bezierCurveTo(-.12, -.37, -.55, -.08, -.5, .15);
  s.bezierCurveTo(-.46, .42, -.14, .49, 0, .28);
  s.bezierCurveTo(.14, .49, .46, .42, .5, .15);
  s.bezierCurveTo(.55, -.08, .12, -.37, 0, -.5);
  return extrude(s, .35);
}

function arch() {
  const s = new THREE.Shape();
  s.moveTo(-.5, -.5); s.lineTo(-.5, 0); s.absarc(0, 0, .5, Math.PI, 0, true);
  s.lineTo(.5, -.5); s.lineTo(.3, -.5); s.lineTo(.3, 0); s.absarc(0, 0, .3, 0, Math.PI, false);
  s.lineTo(-.3, -.5); s.closePath();
  return extrude(s, .45).rotateX(-Math.PI / 2);
}

const entries = [
  ['Box', 'Solids', () => new THREE.BoxGeometry(1, 1, 1), [20, 20, 20]],
  ['Rounded box', 'Solids', () => new RoundedBoxGeometry(1, 1, 1, 4, .14), [20, 20, 20]],
  ['Sphere', 'Solids', () => new THREE.SphereGeometry(.5, 32, 20), [20, 20, 20]],
  ['Hemisphere', 'Solids', () => new THREE.LatheGeometry([
    new THREE.Vector2(0, 0), ...Array.from({ length: 17 }, (_, i) =>
      new THREE.Vector2(.5 * Math.cos(i * Math.PI / 32), .5 * Math.sin(i * Math.PI / 32))),
  ], 36), [20, 10, 20]],
  ['Cylinder', 'Solids', () => new THREE.CylinderGeometry(.5, .5, 1, 32), [20, 20, 20]],
  ['Cone', 'Solids', () => new THREE.ConeGeometry(.5, 1, 32), [20, 20, 20]],
  ['Pyramid', 'Solids', () => new THREE.ConeGeometry(.71, 1, 4), [16, 20, 16]],
  ['Roof', 'Solids', () => extrude(outline([[-.5, -.5], [.5, -.5], [0, .5]])).rotateX(-Math.PI / 2), [24, 14, 20]],
  ['Wedge', 'Solids', () => extrude(outline([[-.5, -.5], [.5, -.5], [-.5, .5]])).rotateX(-Math.PI / 2), [24, 15, 20]],
  ['Capsule', 'Solids', () => new THREE.CapsuleGeometry(.25, .5, 8, 24), [16, 29, 16]],
  ['Torus', 'Openings', () => new THREE.TorusGeometry(.35, .15, 16, 36), [26, 26, 22]],
  ['Tube', 'Openings', () => washer(1), [20, 19, 20]],
  ['Washer', 'Openings', () => washer(.16), [24, 4, 24]],
  ['Arch', 'Openings', arch, [24, 24, 12]],
  ['Triangular prism', 'Faceted', () => new THREE.CylinderGeometry(.5, .5, 1, 3), [20, 14, 20]],
  ['Hex prism', 'Faceted', () => new THREE.CylinderGeometry(.5, .5, 1, 6), [22, 14, 22]],
  ['Octahedron', 'Faceted', () => new THREE.OctahedronGeometry(.5), [20, 20, 20]],
  ['Dodecahedron', 'Faceted', () => new THREE.DodecahedronGeometry(.5), [20, 20, 20]],
  ['Icosahedron', 'Faceted', () => new THREE.IcosahedronGeometry(.5), [20, 20, 20]],
  ['Star', 'Patterns', () => extrude(outline(radial(10, [.5, .24])), .25), [24, 6, 24]],
  ['Heart', 'Patterns', heart, [24, 7, 24]],
  ['Arrow', 'Patterns', () => extrude(outline([[-.5, -.15], [.05, -.15], [.05, -.4], [.5, 0], [.05, .4],
    [.05, .15], [-.5, .15]]), .24), [26, 6, 20]],
  ['Cross', 'Patterns', () => extrude(outline([[-.5, -.18], [-.18, -.18], [-.18, -.5], [.18, -.5], [.18, -.18],
    [.5, -.18], [.5, .18], [.18, .18], [.18, .5], [-.18, .5], [-.18, .18], [-.5, .18]]), .22), [24, 6, 24]],
  ['Cog', 'Patterns', () => {
    const shape = outline(radial(64, [.41, .5, .5, .41]));
    shape.holes.push(outline(radial(24, [.16]).reverse()));
    return extrude(shape, .24);
  }, [26, 6, 26]],
];

export const solidCatalog = new Map(entries.map(([name, family, make, size]) => [name, { name, family, make, size }]));
const legacyShapes = new Set(['Box', 'Sphere', 'Cylinder', 'Cone', 'Pyramid', 'Wedge', 'Torus', 'Capsule']);
const tessellated = {
  Box: (n) => new THREE.BoxGeometry(1, 1, 1, Math.ceil(n / 8), Math.ceil(n / 8), Math.ceil(n / 8)),
  'Rounded box': (n) => new RoundedBoxGeometry(1, 1, 1, Math.ceil(n / 13), .14),
  Sphere: (n) => new THREE.SphereGeometry(.5, n, Math.max(3, Math.round(n * .625))),
  Hemisphere: (n) => new THREE.LatheGeometry([
    new THREE.Vector2(0, 0), ...Array.from({ length: Math.ceil(n / 2) + 1 }, (_, i) =>
      new THREE.Vector2(.5 * Math.cos(i * Math.PI / (2 * Math.ceil(n / 2))),
        .5 * Math.sin(i * Math.PI / (2 * Math.ceil(n / 2))))),
  ], n),
  Cylinder: (n) => new THREE.CylinderGeometry(.5, .5, 1, n),
  Cone: (n) => new THREE.ConeGeometry(.5, 1, n),
  Torus: (n) => new THREE.TorusGeometry(.35, .15, Math.max(3, Math.round(n / 2)), n),
  Capsule: (n) => new THREE.CapsuleGeometry(.25, .5, Math.max(3, Math.round(n / 4)), n),
  Tube: (n) => washer(1, n),
  Washer: (n) => washer(.16, n),
};
function refine(geometry, detail) {
  const passes = Math.min(2, Math.floor(detail / 28));
  if (!passes) return geometry;
  const original = geometry.index ? geometry.toNonIndexed() : geometry;
  let positions = original.getAttribute('position').array;
  for (let pass = 0; pass < passes; pass += 1) {
    const output = new Float32Array(positions.length * 4);
    for (let i = 0; i < positions.length; i += 9) {
      const a = positions.subarray(i, i + 3), b = positions.subarray(i + 3, i + 6), c = positions.subarray(i + 6, i + 9);
      const midpoint = (u, v) => [0, 1, 2].map((k) => (u[k] + v[k]) / 2);
      const ab = midpoint(a, b), bc = midpoint(b, c), ca = midpoint(c, a);
      output.set([...a, ...ab, ...ca, ...ab, ...b, ...bc, ...ca, ...bc, ...c, ...ab, ...bc, ...ca], i * 4);
    }
    positions = output;
  }
  if (original !== geometry) original.dispose();
  geometry.dispose();
  const result = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  result.computeVertexNormals();
  return result;
}

export const supportsSolidDetail = (name) => solidCatalog.has(name);
export const solidGeometry = (name, detail) => {
  const shape = solidCatalog.get(name);
  const geometry = Number.isInteger(detail) && tessellated[name] ? tessellated[name](Math.min(96, Math.max(4, detail))) :
    Number.isInteger(detail) ? refine(shape.make(), detail) : shape.make();
  return legacyShapes.has(name) ? geometry : normalize(geometry);
};

export function solidThumbnail(shape, canvas) {
  const geometry = solidGeometry(shape.name), { position } = geometry.attributes;
  const index = geometry.index;
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(.59, -.68, .10));
  const points = Array.from({ length: position.count }, (_, i) =>
    new THREE.Vector3().fromBufferAttribute(position, i).multiply(new THREE.Vector3(...shape.size)).applyQuaternion(q));
  const box = new THREE.Box3().setFromPoints(points), center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const scale = 45 / Math.max(size.x, size.y);
  const faces = [], normal = new THREE.Vector3(), edge = new THREE.Vector3();
  for (let i = 0, n = index?.count ?? points.length; i + 2 < n; i += 3) {
    const [a, b, c] = [i, i + 1, i + 2].map((at) => points[index ? index.getX(at) : at]);
    normal.subVectors(b, a).cross(edge.subVectors(c, a)).normalize();
    if (normal.z <= 0) continue;
    faces.push({ a, b, c, depth: a.z + b.z + c.z, light: Math.max(0, (.2 * normal.x + .6 * normal.y + .7 * normal.z)) });
  }
  const context = canvas.getContext('2d');
  for (const { a, b, c, light } of faces.sort((a, b) => a.depth - b.depth)) {
    context.beginPath();
    for (const p of [a, b, c]) context.lineTo(34 + (p.x - center.x) * scale, 33 - (p.y - center.y) * scale);
    context.closePath();
    context.fillStyle = `hsl(${171 + light * 12} 43% ${32 + light * 27}%)`;
    context.strokeStyle = context.fillStyle; context.lineWidth = .55; context.stroke(); context.fill();
  }
  geometry.dispose();
}
