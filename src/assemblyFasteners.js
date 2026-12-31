import * as THREE from 'three';
import { assemblyPartKey } from './assemblyModel.js';
import { collisionMesh } from './assemblyCollision.js';
import { detectAssemblyBores, matchingAssemblyBore } from './assemblyBores.js';
import { partQuaternion } from './assemblyPhysics.js';
import { writeAssemblyPose } from './assemblyMount.js';

export const fastenerStyles = {
  socket: 'Socket cap screw', hex: 'Hex bolt', button: 'Button head screw', pan: 'Pan head screw',
  flat: 'Countersunk screw', set: 'Set screw', washer: 'Flat washer', nut: 'Hex nut',
};
export const fastenerSizes = [2, 2.5, 3, 4, 5, 6, 8, 10, 12];
export const fastenerLengths = [4, 5, 6, 8, 10, 12, 16, 20, 25, 30, 35, 40, 50, 60, 75];
const pitches = [.4, .45, .5, .7, .8, 1, 1.25, 1.5, 1.75];
const yAxis = new THREE.Vector3(0, 1, 0);

function circle(radius, count = 40) {
  return Array.from({ length: count }, (_, i) => new THREE.Vector2(
    radius * Math.cos(i * 2 * Math.PI / count), radius * Math.sin(i * 2 * Math.PI / count)));
}

function annular(outer, inner, height, sides = 48) {
  const shape = new THREE.Shape(circle(outer, sides));
  shape.holes.push(new THREE.Path(circle(inner).reverse()));
  return new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false, curveSegments: 10 }).rotateX(-Math.PI / 2);
}

function thread(radius, pitch, length) {
  const sides = 24, steps = Math.min(350, Math.ceil(length / pitch * 7));
  const positions = [], indices = [];
  for (let row = 0; row <= steps; row++) {
    const height = -length * row / steps;
    for (let side = 0; side < sides; side++) {
      const t = side / sides, angle = 2 * Math.PI * t;
      const helix = t + height / pitch;
      const crest = 1 - 2 * Math.abs(helix - Math.floor(helix) - .5);
      const tip = row > steps - 3 ? (steps - row) / 3 * .13 + .87 : 1;
      const r = (radius - pitch * .23 * (1 - crest)) * tip;
      positions.push(r * Math.cos(angle), height, r * Math.sin(angle));
    }
  }
  for (let row = 0; row < steps; row++) for (let side = 0; side < sides; side++) {
    const a = row * sides + side, b = row * sides + (side + 1) % sides;
    indices.push(a, b, b + sides, a, b + sides, a + sides);
  }
  const start = positions.length / 3;
  positions.push(0, 0, 0, 0, -length, 0);
  for (let side = 0; side < sides; side++) {
    const next = (side + 1) % sides;
    indices.push(start, next, side, start + 1, steps * sides + side, steps * sides + next);
  }
  const geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices); geometry.computeVertexNormals();
  return geometry;
}

export function fastenerAsset(ref) {
  const [style, sizeText, lengthText] = String(ref).split(':'), diameter = Number(sizeText), length = Number(lengthText);
  if (!Object.hasOwn(fastenerStyles, style) || !fastenerSizes.includes(diameter) || !fastenerLengths.includes(length)) return null;
  const object = new THREE.Group(), radius = diameter / 2, pitch = pitches[fastenerSizes.indexOf(diameter)];
  const metal = new THREE.MeshStandardMaterial({ color: '#b3c5ca', roughness: .36, metalness: .68 });
  const add = (geometry, y = 0) => {
    const part = new THREE.Mesh(geometry, metal);
    part.position.y = y; object.add(part);
  };
  const isScrew = !['nut', 'washer'].includes(style);
  const headHeight = style === 'hex' ? diameter * .63 : style === 'socket' ? diameter * .89 : diameter * .49;
  if (isScrew) {
    add(thread(radius, pitch, length));
    if (style === 'socket') add(annular(radius * 1.68, radius * .57, headHeight));
    if (style === 'hex') add(new THREE.CylinderGeometry(radius * 1.8, radius * 1.8, headHeight, 6), headHeight / 2);
    if (style === 'button' || style === 'pan') {
      add(new THREE.LatheGeometry([new THREE.Vector2(0, 0), new THREE.Vector2(radius * 1.88, 0),
        new THREE.Vector2(radius * 1.88, headHeight * .42), new THREE.Vector2(radius * 1.6, headHeight * .88),
        new THREE.Vector2(radius * .63, headHeight), new THREE.Vector2(0, headHeight)], 32));
    }
    if (style === 'flat') add(new THREE.CylinderGeometry(radius * 1.87, radius, headHeight, 32), headHeight / 2);
    if (style === 'set') add(annular(radius, radius * .44, diameter * .3));
  } else add(annular(radius * (style === 'nut' ? 1.83 : 2), radius + .14, style === 'nut' ? headHeight : diameter * .2,
    style === 'nut' ? 6 : 40));
  const size = isScrew ? `M${diameter} × ${length} mm` : `M${diameter}`;
  return { source: 'hardware', ref, key: assemblyPartKey('hardware', ref), name: `${size} ${fastenerStyles[style]}`,
    object, position: [0, isScrew ? length + .05 : .05, 0], rotation: [0, 0, 0],
    mass: Math.max(.001, diameter ** 2 * (isScrew ? length : diameter) * .0000062),
    fastener: { diameter, length, style, isScrew }, bores: isScrew ? [] : [
      { id: 'fastener-bore', axis: [0, -1, 0], mouth: [0, 0, 0], radius: radius + .14, depth: headHeight },
    ] };
}

export function seatFastener(hardware, definition, part, asset, point, boreId, alreadySeated) {
  if (!definition.fastener?.isScrew) throw new Error('Select a bolt or screw to fasten parts.');
  const { diameter, length } = definition.fastener, orientation = partQuaternion(part);
  if (alreadySeated) {
    const position = new THREE.Vector3(...hardware.position), direction = yAxis.clone().negate().applyQuaternion(partQuaternion(hardware));
    const inverse = orientation.clone().invert();
    const ray = new THREE.Ray(position.clone().sub(new THREE.Vector3(...part.position)).applyQuaternion(inverse),
      direction.clone().applyQuaternion(inverse));
    const contact = collisionMesh(asset)?.bvh.raycastFirst(ray, THREE.DoubleSide);
    const meetsHole = detectAssemblyBores(asset).some((bore) => {
      const offset = new THREE.Vector3(...bore.mouth).sub(ray.origin);
      const insertion = offset.dot(ray.direction);
      return insertion >= -.05 && insertion <= length && offset.addScaledVector(ray.direction, -insertion).length() < .75 &&
        new THREE.Vector3(...bore.axis).dot(ray.direction) < -.95 && bore.radius + .05 >= diameter / 2;
    });
    if (!meetsHole && !(contact && contact.distance <= length + .05)) throw new Error('The bolt does not reach that backing part. Check the hole alignment or choose a longer fastener.');
    return;
  }
  const reference = { radius: diameter / 2, axis: yAxis.clone().negate(), tip: new THREE.Vector3(...hardware.position) };
  const bore = matchingAssemblyBore(asset, part, orientation, point, reference, boreId);
  if (!bore) throw new Error('Choose a matching mounting hole for this fastener.');
  const axis = new THREE.Vector3(...bore.axis).applyQuaternion(orientation);
  const mouth = new THREE.Vector3(...bore.mouth).applyQuaternion(orientation).add(new THREE.Vector3(...part.position));
  if (Number.isFinite(bore.depth) && bore.depth > length) throw new Error('This fastener is shorter than the selected hole.');
  writeAssemblyPose(hardware, mouth.addScaledVector(axis, .015), new THREE.Quaternion().setFromUnitVectors(yAxis, axis));
}
