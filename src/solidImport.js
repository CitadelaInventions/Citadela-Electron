import * as THREE from 'three';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';

export const MAX_MESH_COORDINATES = 216000;
export const validMeshCoordinates = (coordinates) => Array.isArray(coordinates) && coordinates.length >= 9 &&
  coordinates.length <= MAX_MESH_COORDINATES && coordinates.length % 9 === 0 &&
  coordinates.every((value) => Number.isFinite(value) && Math.abs(value) < .51);

export function meshGeometry(coordinates) {
  const geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(coordinates, 3));
  geometry.computeVertexNormals();
  return geometry;
}

export function readSolidMesh(name, contents) {
  const stl = /\.stl$/i.test(name);
  if (!stl && !/\.obj$/i.test(name)) throw new Error('Choose an STL or OBJ mesh.');
  const root = stl ? new THREE.Mesh(new STLLoader().parse(contents)) : new OBJLoader().parse(contents);
  const bounds = new THREE.Box3();
  const point = new THREE.Vector3();
  let triangles = [];
  root.updateMatrixWorld(true);
  try {
    root.traverse((part) => {
      if (!part.isMesh) return;
      const { index, attributes } = part.geometry;
      const count = index?.count ?? attributes.position.count;
      if (count % 3 || triangles.length + count * 3 > MAX_MESH_COORDINATES) throw new Error('The mesh must contain at most 24,000 triangles.');
      for (let vertex = 0; vertex < count; vertex += 1) {
        point.fromBufferAttribute(attributes.position, index ? index.getX(vertex) : vertex).applyMatrix4(part.matrixWorld);
        bounds.expandByPoint(point);
        triangles.push(point.x, point.y, point.z);
      }
    });
    const center = bounds.getCenter(point).toArray(), size = bounds.getSize(new THREE.Vector3()).toArray().map((n) => Math.max(.1, n));
    if (!triangles.length || size.some((length) => !Number.isFinite(length) || length > 500)) throw new Error('Choose a mesh up to 500 mm per axis.');
    triangles = triangles.map((value, i) => Number(((value - center[i % 3]) / size[i % 3]).toFixed(6)));
    if (!validMeshCoordinates(triangles)) throw new Error('The imported mesh contains invalid vertices.');
    return { name: name.replace(/\.(obj|stl)$/i, '').slice(0, 80), shape: 'Imported mesh', size, mesh: triangles };
  } finally {
    root.traverse((part) => {
      part.geometry?.dispose();
      for (const material of [part.material].flat()) material?.dispose();
    });
  }
}
