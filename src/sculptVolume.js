import * as THREE from 'three';
import { ADDITION, Brush, Evaluator, SUBTRACTION } from 'three-bvh-csg';
import { MAX_MESH_COORDINATES } from './solidArchive.js';

export function sculptVolume(coordinates, scale, tool, stamps) {
  const evaluator = new Evaluator();
  evaluator.useGroups = false;
  evaluator.attributes = ['position', 'normal'];
  let geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(coordinates, 3));
  geometry.scale(...scale);
  geometry.computeVertexNormals();
  try {
    for (const { center, radius } of stamps) {
      const sphere = new THREE.SphereGeometry(radius, 16, 10).translate(...center);
      const target = new Brush(geometry), stamp = new Brush(sphere);
      try {
        target.updateMatrixWorld(); stamp.updateMatrixWorld();
        const result = evaluator.evaluate(target, stamp, tool === 'add' ? ADDITION : SUBTRACTION).geometry;
        geometry.dispose();
        geometry = result;
        const count = geometry.index?.count ?? geometry.attributes.position.count;
        if (!count) throw new Error('This stroke would remove the entire body. Use a smaller brush.');
        if (count * 3 > MAX_MESH_COORDINATES) throw new Error('This stroke exceeds 400,000 triangles. Lower the detail or shorten the stroke.');
      } finally { sphere.dispose(); }
    }
    const points = geometry.attributes.position, index = geometry.index;
    const result = new Float32Array((index?.count ?? points.count) * 3);
    for (let i = 0; i < result.length / 3; i++) {
      const vertex = index ? index.getX(i) : i;
      result[i * 3] = points.getX(vertex) / scale[0];
      result[i * 3 + 1] = points.getY(vertex) / scale[1];
      result[i * 3 + 2] = points.getZ(vertex) / scale[2];
    }
    if (!result.every(Number.isFinite)) throw new Error('The stroke produced invalid geometry. Try a smaller brush on a closed body.');
    return result;
  } finally { geometry.dispose(); }
}
