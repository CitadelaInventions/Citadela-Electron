import * as THREE from 'three';
import { Evaluator } from 'three-bvh-csg';
import { evaluateSolid } from './solidEvaluation.js';
import { compileShapeProgram } from './shapeProgram.js';
import { validMeshCoordinates } from './solidImport.js';

self.onmessage = ({ data: { code } }) => {
  try {
    const bodies = compileShapeProgram(code);
    const evaluator = new Evaluator();
    evaluator.useGroups = false;
    evaluator.attributes = ['position', 'normal'];
    let budget = 100000;
    for (const [index, body] of bodies.entries()) {
      const evaluated = evaluateSolid(body, evaluator, false, false, Math.min(46000, budget));
      const triangles = evaluated.index ? evaluated.toNonIndexed() : evaluated;
      try {
        const points = triangles.getAttribute('position');
        budget -= points.count;
        if (points.count < 3 || budget < 0 || !points.array.every(Number.isFinite)) {
          throw new Error('A shape is empty or beyond the preview geometry budget.');
        }
        let editable = body;
        if (body.parts) {
          triangles.computeBoundingBox();
          const center = triangles.boundingBox.getCenter(new THREE.Vector3());
          const size = triangles.boundingBox.getSize(new THREE.Vector3());
          if (size.toArray().some((value) => value < .1 || value > 500)) throw new Error('Boolean solids must have measurable dimensions between 0.1 and 500 mm.');
          const mesh = Array.from(points.array, (value, axis) => Number(((value - center.getComponent(axis % 3)) / size.getComponent(axis % 3)).toFixed(6)));
          if (!validMeshCoordinates(mesh)) throw new Error('A Boolean result exceeds the saved-mesh budget.');
          editable = { id: body.id, shape: 'Imported mesh', name: body.shape, color: body.color, size: size.toArray(),
            position: center.toArray(), angles: [0, 0, 0], mesh };
        }
        const positions = Float32Array.from(points.array);
        self.postMessage({ type: 'body', index, total: bodies.length, body: editable, positions }, [positions.buffer]);
      } finally { if (triangles !== evaluated) triangles.dispose(); evaluated.dispose(); }
    }
    self.postMessage({ type: 'done' });
  } catch (error) { self.postMessage({ type: 'error', message: error.message || 'The shape could not be built.' }); }
};
