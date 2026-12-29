import * as THREE from 'three';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { unzipSync } from 'fflate';
import { MAX_MESH_COORDINATES, MAX_MESH_TRIANGLES, validMeshCoordinates } from './solidArchive.js';

export { MAX_MESH_COORDINATES, validMeshCoordinates } from './solidArchive.js';
export const modelExtensions = ['stl', 'obj', 'glb', 'gltf', 'ply', '3mf', 'fbx', 'dae', 'amf', '3ds', 'vtk'];

export function meshGeometry(coordinates) {
  const geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(coordinates, 3));
  geometry.computeVertexNormals();
  return geometry;
}

function solidFromScene(name, root) {
  const bounds = new THREE.Box3();
  const point = new THREE.Vector3();
  root.updateMatrixWorld(true);
  try {
    let pairs = 0;
    root.traverse((part) => {
      if (!part.isMesh) return;
      const count = part.geometry.index?.count ?? part.geometry.attributes.position.count;
      pairs += count;
      if (count % 3 || pairs * 3 > MAX_MESH_COORDINATES) {
        throw new Error(`The mesh must contain at most ${MAX_MESH_TRIANGLES.toLocaleString('en-US')} triangles.`);
      }
    });
    const triangles = new Float32Array(pairs * 3);
    let at = 0;
    root.traverse((part) => {
      if (!part.isMesh) return;
      const { index, attributes } = part.geometry;
      const count = index?.count ?? attributes.position.count;
      for (let vertex = 0; vertex < count; vertex += 1) {
        point.fromBufferAttribute(attributes.position, index ? index.getX(vertex) : vertex).applyMatrix4(part.matrixWorld);
        bounds.expandByPoint(point);
        triangles[at++] = point.x; triangles[at++] = point.y; triangles[at++] = point.z;
      }
    });
    const center = bounds.getCenter(point).toArray(), size = bounds.getSize(new THREE.Vector3()).toArray().map((n) => Math.max(.1, n));
    if (!triangles.length || size.some((length) => !Number.isFinite(length) || length > 500)) throw new Error('Choose a mesh up to 500 mm per axis.');
    for (let index = 0; index < triangles.length; index++) triangles[index] = (triangles[index] - center[index % 3]) / size[index % 3];
    if (!validMeshCoordinates(triangles)) throw new Error('The imported mesh contains invalid vertices.');
    return { name: name.replace(/\.[^.]+$/, '').slice(0, 80), shape: 'Imported mesh', size, mesh: triangles };
  } finally {
    root.traverse((part) => {
      part.geometry?.dispose();
      for (const material of [part.material].flat()) material?.dispose();
    });
  }
}

export function readSolidMesh(name, contents) {
  const stl = /\.stl$/i.test(name);
  if (!stl && !/\.obj$/i.test(name)) throw new Error('Choose an STL or OBJ mesh.');
  return solidFromScene(name, stl ? new THREE.Mesh(new STLLoader().parse(contents)) : new OBJLoader().parse(contents));
}

export async function readStepMeshes(file, engine) {
  if (!engine) throw new Error('STEP import needs the desktop Engineering engine.');
  if (file.size > 8_000_000) throw new Error('Choose a STEP assembly smaller than 8 MB.');
  const source = await file.text();
  if (!source.trimStart().startsWith('ISO-10303-21;')) throw new Error('Choose a valid STEP assembly.');
  const model = { version: 1, title: file.name, features: [{ id: 'step', kind: 'step', input: {} }], stepFiles: { step: source } };
  const { parts, errors } = await engine.run(model, 'build');
  if (!parts.length) throw new Error(errors?.step || 'This STEP file has no tessellated solids.');
  if (parts.length > 32) throw new Error('This STEP assembly has more than 32 bodies.');
  let left = Infinity, bottom = Infinity, front = Infinity;
  const result = parts.map(({ vertices, triangles }, index) => {
    const name = file.name.replace(/\.[^.]+$/, '') + (parts.length > 1 ? ' · ' + (index + 1) : '');
    const geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(vertices, 3));
    geometry.setIndex(new THREE.BufferAttribute(triangles, 1));
    geometry.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geometry);
    geometry.computeBoundingBox();
    const bounds = geometry.boundingBox, center = bounds.getCenter(new THREE.Vector3()).toArray();
    left = Math.min(left, bounds.min.x); bottom = Math.min(bottom, bounds.min.y); front = Math.min(front, bounds.min.z);
    return { ...solidFromScene(name + '.step', mesh), position: center };
  });
  return result.map((asset) => ({ ...asset, position: asset.position.map((value, axis) => value - [left, bottom, front][axis]) }));
}

function inspectArchive(buffer) {
  if (new Uint8Array(buffer, 0, Math.min(2, buffer.byteLength)).join(',') !== '80,75') return;
  let bytes = 0, items = 0;
  unzipSync(new Uint8Array(buffer), { filter(entry) {
    bytes += entry.originalSize;
    if (++items > 256 || bytes > 64 * 1024 ** 2) throw new Error('The model archive expands beyond 64 MB.');
    return false;
  } });
}

export async function readSolidFiles(files) {
  const suffix = (file) => file.name.split('.').at(-1).toLowerCase();
  const models = files.filter((file) => modelExtensions.includes(suffix(file)));
  if (models.length !== 1) throw new Error('Choose one model and any external resources it needs.');
  if (files.length > 32 || files.reduce((total, file) => total + file.size, 0) > 40 * 1024 ** 2) {
    throw new Error('Choose up to 32 files totaling 40 MB.');
  }
  const file = models[0], format = suffix(file);
  if (format === 'stl' || format === 'obj') return readSolidMesh(file.name, format === 'stl' ? await file.arrayBuffer() : await file.text());
  const sidecars = new Map(), urls = new Map(), manager = new THREE.LoadingManager();
  for (const resource of files.filter((entry) => entry !== file)) {
    if (sidecars.has(resource.name.toLowerCase())) throw new Error('Two model resources have the same filename.');
    sidecars.set(resource.name.toLowerCase(), resource);
  }
  manager.setURLModifier((url) => {
    if (url.startsWith('blob:') || url.startsWith('data:')) return url;
    const name = decodeURIComponent(url.split(/[\\/]/).at(-1)).toLowerCase();
    const resource = sidecars.get(name);
    if (!resource) throw new Error(`Select the model resource ${name} beside its model file.`);
    if (!urls.has(name)) urls.set(name, URL.createObjectURL(resource));
    return urls.get(name);
  });
  let root;
  try {
    switch (format) {
      case 'glb':
      case 'gltf': {
        const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
        const { MeshoptDecoder } = await import('three/addons/libs/meshopt_decoder.module.js');
        root = (await new GLTFLoader(manager).setMeshoptDecoder(MeshoptDecoder)
          .parseAsync(format === 'glb' ? await file.arrayBuffer() : await file.text(), '')).scene;
        break;
      }
      case 'ply': {
        const { PLYLoader } = await import('three/addons/loaders/PLYLoader.js');
        const data = await file.arrayBuffer();
        if (!/^element face [1-9][0-9]*\s*$/m.test(new TextDecoder().decode(data.slice(0, 32768)))) {
          throw new Error('This PLY is a point cloud. Export a mesh with faces from the source application.');
        }
        root = new THREE.Mesh(new PLYLoader(manager).parse(data)); break;
      }
      case '3mf': {
        const { ThreeMFLoader } = await import('three/addons/loaders/3MFLoader.js');
        const buffer = await file.arrayBuffer();
        inspectArchive(buffer);
        root = new ThreeMFLoader(manager).parse(buffer); break;
      }
      case 'fbx': {
        const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js');
        root = new FBXLoader(manager).parse(await file.arrayBuffer(), ''); break;
      }
      case 'dae': {
        const { ColladaLoader } = await import('three/addons/loaders/ColladaLoader.js');
        root = new ColladaLoader(manager).parse(await file.text(), '').scene; break;
      }
      case 'amf': {
        const { AMFLoader } = await import('three/addons/loaders/AMFLoader.js');
        const buffer = await file.arrayBuffer();
        inspectArchive(buffer);
        root = new AMFLoader(manager).parse(buffer); break;
      }
      case '3ds': {
        const { TDSLoader } = await import('three/addons/loaders/TDSLoader.js');
        root = new TDSLoader(manager).parse(await file.arrayBuffer(), ''); break;
      }
      case 'vtk': {
        const { VTKLoader } = await import('three/addons/loaders/VTKLoader.js');
        const geometry = new VTKLoader(manager).parse(await file.arrayBuffer());
        if (!geometry.index?.count) { geometry.dispose(); throw new Error('This VTK file contains no indexed mesh faces.'); }
        root = new THREE.Mesh(geometry); break;
      }
    }
    if (!root) throw new Error('The model file did not contain a usable scene.');
    return solidFromScene(file.name, root);
  } finally { for (const url of urls.values()) URL.revokeObjectURL(url); }
}
