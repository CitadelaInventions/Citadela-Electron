import * as THREE from 'three';
import { Brush, ADDITION, SUBTRACTION, INTERSECTION } from 'three-bvh-csg';
import { solidGeometry } from './solidCatalog.js';
import { applyVertexEdits } from './solidVertices.js';
import { meshGeometry } from './solidImport.js';

export const solidOperations = { Union: ADDITION, Subtract: SUBTRACTION, Intersect: INTERSECTION };

export function evaluateSolid(body, evaluator, local = false, capture = false, limit = Infinity) {
  let geometry;
  if (body.parts) {
    const left = new Brush(evaluateSolid(body.parts[0], evaluator, false, false, limit));
    let right;
    try {
      right = new Brush(evaluateSolid(body.parts[1], evaluator, false, false, limit));
      left.updateMatrixWorld(); right.updateMatrixWorld();
      geometry = evaluator.evaluate(left, right, solidOperations[body.shape]).geometry;
    } finally { left.geometry.dispose(); right?.geometry.dispose(); }
  } else geometry = body.mesh ? meshGeometry(body.mesh) : solidGeometry(body.shape, body.detail);
  if ((geometry.index?.count ?? geometry.attributes.position.count) > limit) {
    geometry.dispose(); throw new Error('This feature exceeds the geometry budget. Reduce its detail or use fewer Boolean operations.');
  }
  geometry.clearGroups();
  applyVertexEdits(geometry, body.vertices, capture);
  if (!local) {
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(...body.angles.map(THREE.MathUtils.degToRad)));
    geometry.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(...body.position), q, new THREE.Vector3(...body.size)));
  }
  return geometry;
}
