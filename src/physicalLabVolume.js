import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';

export const tunnelDomain = { min: [-1.6, -.92, -.96], max: [1.6, .92, .96], dimensions: [38, 22, 23] };
export const thermalDomain = { min: [-.99, -.99, -.99], max: [.99, .99, .99], dimensions: [30, 30, 30] };
export function voxelizeLabMesh(geometry, domain, orientation = new THREE.Quaternion(), position = new THREE.Vector3()) {
  const { min, max, dimensions: [nx, ny, nz] } = domain;
  const steps = max.map((end, axis) => (end - min[axis]) / domain.dimensions[axis]);
  const solid = new Uint8Array(nx * ny * nz);
  if (!geometry) return solid;
  const tree = geometry.boundsTree ??= new MeshBVH(geometry, { maxLeafSize: 12, indirect: true });
  const inverse = orientation.clone().invert();
  const direction = new THREE.Vector3(1, 0, 0).applyQuaternion(inverse);
  const ray = new THREE.Ray(new THREE.Vector3(), direction);
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) {
    ray.origin.set(min[0] - 1, min[1] + steps[1] * (j + .5), min[2] + steps[2] * (k + .5)).sub(position).applyQuaternion(inverse);
    const hits = tree.raycast(ray, THREE.DoubleSide).map(({ distance }) => distance - 1).sort((a, b) => a - b)
      .filter((hit, index, list) => !index || Math.abs(hit - list[index - 1]) > 1e-5);
    if (!hits.length) continue;
    const start = (j + k * ny) * nx;
    let hit = 0;
    for (let i = 1; i < nx - 1; i++) {
      const x = (i + .5) * steps[0];
      while (hit < hits.length && hits[hit] < x) hit++;
      const filled = hit % 2 === 1 && hit < hits.length;
      const skin = Math.min(Math.abs((hits[hit] ?? Infinity) - x), Math.abs((hits[hit - 1] ?? Infinity) - x)) < steps[0] * .34;
      if (filled || skin) solid[start + i] = 1;
    }
  }
  return solid;
}

export function modelLabScale(geometry) {
  geometry.computeBoundingBox();
  const size = geometry.boundingBox.getSize(new THREE.Vector3());
  const millimetres = Math.max(size.x, size.y, size.z);
  if (!Number.isFinite(millimetres) || millimetres <= .01) throw new Error('Choose a model with a measurable size.');
  const center = geometry.boundingBox.getCenter(new THREE.Vector3());
  const scale = 1.48 / millimetres;
  geometry.translate(-center.x, -center.y, -center.z);
  geometry.scale(scale, scale, scale);
  geometry.computeVertexNormals();
  return { geometry, metrePerUnit: .001 / scale, millimetres };
}
