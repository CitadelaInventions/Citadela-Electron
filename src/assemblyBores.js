import { DoubleSide, Ray, Vector3 } from 'three';
import { collisionMesh } from './assemblyCollision.js';

const snap = (value, step) => Math.round(value / step);
const keyOf = (value, step = .015) => value.toArray().map((n) => snap(n, step)).join(',');
const planeNormal = new Vector3(), edgeA = new Vector3(), edgeB = new Vector3();

export function detectAssemblyBores(asset) {
  if (asset.bores) return asset.bores;
  const mesh = collisionMesh(asset);
  if (!mesh || mesh.geometry.index.count > 360_000) return (asset.bores = []);
  const { geometry, bvh } = mesh;
  const coordinates = geometry.attributes.position, indices = geometry.index.array;
  const planes = new Map(), points = new Map();
  const sample = [new Vector3(), new Vector3(), new Vector3()];
  for (let offset = 0; offset < indices.length; offset += 3) {
    sample.forEach((point, i) => point.fromBufferAttribute(coordinates, indices[offset + i]));
    planeNormal.crossVectors(edgeA.subVectors(sample[1], sample[0]), edgeB.subVectors(sample[2], sample[0]));
    if (planeNormal.lengthSq() < 1e-10) continue;
    planeNormal.normalize();
    const key = keyOf(planeNormal, .003) + '/' + snap(planeNormal.dot(sample[0]), .035);
    if (!planes.has(key)) planes.set(key, { normal: planeNormal.clone(), triangles: [] });
    planes.get(key).triangles.push(...indices.subarray(offset, offset + 3));
  }
  const bores = [];
  for (const { normal, triangles } of planes.values()) {
    if (triangles.length < 21) continue;
    const edges = new Map();
    for (let i = 0; i < triangles.length; i += 3) {
      const keys = [0, 1, 2].map((j) => {
        const point = sample[j].fromBufferAttribute(coordinates, triangles[i + j]), key = keyOf(point);
        if (!points.has(key)) points.set(key, point.clone());
        return key;
      });
      for (let j = 0; j < 3; j++) {
        const a = keys[j], b = keys[(j + 1) % 3], key = [a, b].sort().join('/');
        if (edges.has(key)) edges.get(key).count++;
        else edges.set(key, { a, b, count: 1 });
      }
    }
    const adjacency = new Map();
    for (const { a, b, count } of edges.values()) if (count === 1 && a !== b) {
      for (const [from, to] of [[a, b], [b, a]]) {
        if (!adjacency.has(from)) adjacency.set(from, []);
        adjacency.get(from).push(to);
      }
    }
    for (const first of adjacency.keys()) {
      const loop = [];
      let previous, current = first;
      while (adjacency.get(current)?.length === 2) {
        loop.push(points.get(current));
        const next = adjacency.get(current).find((key) => key !== previous);
        adjacency.delete(current);
        if (next === first || !next) { current = next; break; }
        previous = current; current = next;
      }
      if (current !== first || loop.length < 8) { adjacency.delete(first); continue; }
      const a = loop[0], b = loop[Math.floor(loop.length / 3)], c = loop[Math.floor(loop.length * 2 / 3)];
      const ab = b.clone().sub(a), ac = c.clone().sub(a), cross = ab.clone().cross(ac);
      const denominator = 2 * cross.lengthSq();
      if (denominator < 1e-7) continue;
      const center = ac.clone().cross(cross).multiplyScalar(ab.lengthSq()).add(cross.clone().cross(ab)
        .multiplyScalar(ac.lengthSq())).divideScalar(denominator).add(a);
      const radius = center.distanceTo(a);
      if (radius < .35 || radius > 400 || loop.some((point) => Math.abs(center.distanceTo(point) - radius) > Math.max(.055, radius * .018))) continue;
      const ray = new Ray(center.clone().addScaledVector(normal, .08), normal.clone().negate());
      const nearest = bvh.raycastFirst(ray, DoubleSide);
      if (nearest?.distance < .33) continue;
      if (bores.some((bore) => center.distanceToSquared(new Vector3(...bore.mouth)) < .015 && normal.dot(new Vector3(...bore.axis)) > .995)) continue;
      bores.push({ id: keyOf(center, .05) + '/' + keyOf(normal, .005), mouth: center.toArray(), axis: normal.toArray(),
        radius, depth: nearest ? nearest.distance - .08 : null });
    }
  }
  asset.bores = bores;
  return bores;
}

export function matchingAssemblyBore(asset, part, rotation, point, shaft, explicit) {
  const position = new Vector3(...part.position);
  const bores = detectAssemblyBores(asset);
  const matches = bores.filter((bore) => (!explicit || explicit === bore.id) && bore.radius + .035 >= shaft.radius);
  if (!matches.length) return null;
  return matches.sort((a, b) => score(a) - score(b))[0];
  function score(bore) {
    const center = new Vector3(...bore.mouth).applyQuaternion(rotation).add(position);
    const normal = new Vector3(...bore.axis).applyQuaternion(rotation);
    const facing = point ? 0 : (1 + normal.dot(shaft.axis)) * 4;
    return center.distanceTo(point ?? shaft.tip) + facing;
  }
}
