import * as THREE from 'three';
import { getComponentDefinition } from './componentCatalog.js';
import { physicalComponentModel } from './physicalComponents.js';
import { buildEngineering, engineeringMaterials } from './engineeringModel.js';
import { gearGeometry, gearSurfaces } from './gearScene.js';
import { gearOutline } from './mechanicalStudio.js';
import { gearConnections, gearHeight, gearTypes, pitchRadius, shaftVector } from './gearTrain.js';
import { restoreFloorHeights } from './gearFloors.js';
import { createAssemblyPcb } from './pcb3DView.js';
import { surfaceMaterial } from './surfaceMaterials.js';
import { assemblyPartKey } from './assemblyModel.js';

const yAxis = new THREE.Vector3(0, 1, 0);
const sceneUp = -Math.PI / 2;
const degrees = THREE.MathUtils.radToDeg;
const finish = (color) => new THREE.MeshStandardMaterial({ color: color ?? '#6b9b93', roughness: .48, metalness: .12 });
function asset(source, ref, name, object, position, extra = {}) {
  return { key: assemblyPartKey(source, ref), source, ref, name, object, position, rotation: [0, 0, 0], ...extra };
}
function centeredAsset(source, ref, name, object, extra) {
  const box = new THREE.Box3().setFromObject(object);
  const center = box.getCenter(new THREE.Vector3());
  object.position.sub(center);
  return asset(source, ref, name, object, center.toArray(), extra);
}

export function electricalAssemblyAssets(document, source = 'preview') {
  return document.components.map((part) => {
    const model = physicalComponentModel(part);
    model.scale.setScalar(10);
    model.rotation.x = sceneUp;
    const position = [part.x * 10, 0, -part.y * 10];
    const rotation = [0, Number(part.rotation) || 0, 0];
    const definition = getComponentDefinition(part.type), type = definition?.visualModel ?? part.type;
    const pinLocals = Object.fromEntries((definition?.pins ?? []).map(({ id, x, y }) => [id, [x * 10, 5.5, -y * 10]]));
    const actuator = type === 'dc_motor' ? { axis: [1, 0, 0], socket: [20.8, 7.8, 0], type: 'motor' }
      : type === 'servo' ? { axis: [0, 1, 0], socket: [2.3, 10, 0], type: 'servo' } : undefined;
    const animation = { type, rotor: model.userData.rotor?.uuid, horn: model.userData.servoHorn?.uuid,
      lamp: model.userData.ledDomeMaterial?.uuid };
    // Keep a stable marker when a model is cloned for the workspace.
    model.traverse((node) => {
      if (node.uuid === animation.rotor) node.userData.assemblyMotion = 'rotor';
      if (node.uuid === animation.horn) node.userData.assemblyMotion = 'horn';
      if (animation.lamp && node.material?.uuid === animation.lamp) node.userData.assemblyMotion = 'lamp';
    });
    return asset(source, part.id, `${part.id} · ${definition?.label ?? part.type}`,
      model, position, { rotation, anchored: true, circuitId: part.id, control: type, pinLocals, actuator, mass: type === 'dc_motor' ? .022 : .015 });
  });
}

export function mechanicalAssemblyAssets(snapshot, source = 'mechanical') {
  const heights = restoreFloorHeights(snapshot?.floorHeights), gears = snapshot?.gears ?? [];
  const links = gearConnections(gears, snapshot?.attachments ?? [], heights);
  return gears.map((gear, index) => {
    const bevel = links.find(({ first, second, mode }) => mode === 'bevel' && (first.id === gear.id || second.id === gear.id));
    const shape = bevel ? { ...gear, coneHeight: pitchRadius(bevel.a.id === gear.id ? bevel.b : bevel.a) } : gear;
    const mesh = new THREE.Mesh(gearGeometry(shape, gearOutline, heights),
      surfaceMaterial(gearSurfaces[gear.material] ?? 'turned-3'));
    mesh.rotation.y = -gear.angle;
    if (gear.kind === 'carrier') mesh.position.y = -gear.width;
    const pose = new THREE.Quaternion().setFromUnitVectors(yAxis, new THREE.Vector3(...shaftVector(gear)));
    const rotation = new THREE.Euler().setFromQuaternion(pose).toArray().slice(0, 3).map(degrees);
    const radius = pitchRadius(gear);
    const mass = Math.max(.002, Math.PI * radius ** 2 * gear.width * (gear.material === 'Nylon' ? .0000012 : .00000785) * .78);
    return asset(source, gear.id, gear.name ?? `${gearTypes[gear.kind] ?? 'Carrier'} ${index + 1} · ${gear.teeth}T`, mesh,
      [gear.x + (gear.travel ?? 0), gearHeight(gear, heights), gear.y],
      { rotation, collider: gear.kind === 'rack' ? 'box' : 'cylinder', mass, gear });
  });
}

async function engineeringAssets(doc, exact) {
  if (!doc) return [];
  if (exact) {
    const result = await exact(doc);
    return result.parts.map((part) => {
      const geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(part.vertices, 3))
        .setAttribute('normal', new THREE.BufferAttribute(part.normals, 3)).setIndex(new THREE.BufferAttribute(part.triangles, 1));
      geometry.rotateX(sceneUp);
      const material = engineeringMaterials[part.material];
      return centeredAsset('engineering', part.id, part.name, new THREE.Mesh(geometry, finish(material?.color)),
        { mass: Math.max(.001, part.volume * (material?.density ?? 2.7) / 1e6) });
    });
  }
  const built = buildEngineering(doc);
  try {
    return built.parts.map((part) => {
      const geometry = part.geometry.clone().rotateX(sceneUp);
      return centeredAsset('engineering', part.id, part.name, new THREE.Mesh(geometry, finish(engineeringMaterials[part.material]?.color)),
        { mass: Math.max(.001, part.mass / 1000) });
    });
  } finally { built.dispose(); }
}

export async function collectAssemblyAssets(source, providers) {
  if (source === 'preview') return electricalAssemblyAssets(providers.circuit());
  if (source === 'pcb') {
    const circuit = providers.circuit();
    return [centeredAsset('pcb', 'board', circuit.pcb?.native?.name ?? 'PCB assembly',
      createAssemblyPcb(circuit), { anchored: true, mass: .045 })];
  }
  if (source === 'mechanical') return mechanicalAssemblyAssets(providers.mechanical());
  if (source === 'engineering') return engineeringAssets(providers.engineering(), providers.exact);
  if (source === 'model') {
    const studio = await providers.model();
    return studio.simulationModels().bodies.flatMap((part) => {
      const geometry = studio.simulationMesh(part.id);
      if (!geometry) return [];
      return [asset(source, part.id, part.name, new THREE.Mesh(geometry, part.texture ? surfaceMaterial(part.texture) : finish(part.color)),
        part.position, { rotation: part.angles, collider: /^sphere$/i.test(part.shape) ? 'sphere' : 'box' })];
    });
  }
  return [];
}

export function disposeAssemblyAssets(assets) {
  const geometry = new Set(), materials = new Set();
  for (const { object } of assets) object.traverse((node) => {
    if (node.geometry) geometry.add(node.geometry);
    for (const material of Array.isArray(node.material) ? node.material : node.material ? [node.material] : []) {
      materials.add(material);
    }
  });
  for (const item of [...geometry, ...materials]) item.dispose();
}
