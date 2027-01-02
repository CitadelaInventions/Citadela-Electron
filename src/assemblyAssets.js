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
import { connectPackageLeads, sizeSimulationPackage } from './simulationPackages.js';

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

function markSignals(model) {
  const signals = { rotor: model.userData.rotor?.uuid, horn: model.userData.servoHorn?.uuid, knob: model.userData.actuator?.object?.uuid,
    lamp: model.userData.ledDomeMaterial?.uuid, powered: model.userData.powerIndicator?.uuid };
  model.traverse((node) => {
    if (node.uuid === signals.rotor) node.userData.assemblyMotion = 'rotor';
    if (node.uuid === signals.horn) node.userData.assemblyMotion = 'horn';
    if (node.uuid === signals.knob) {
      node.userData.assemblyMotion = model.userData.actuator.mode;
      node.userData.assemblyRest = model.userData.actuator.restZ;
    }
    const lampRole = model.name.startsWith('rgb_led ') ? 'rgb' : 'lamp';
    if (signals.lamp && node.material?.uuid === signals.lamp) node.userData.assemblyMotion = lampRole;
    if (signals.powered && node.material?.uuid === signals.powered) node.userData.assemblyMotion = 'powered';
    const segment = model.userData.segmentMaterials?.find(({ material }) => material === node.material);
    if (segment) node.userData.assemblyMotion = `segment:${segment.pin}`;
  });
}

function actuatorShape(type, scale, lift = 0) {
  if (type === 'dc_motor') return { axis: [1, 0, 0], socket: [2.19 * scale, .78 * scale + lift, 0],
    radius: .10 * scale, reach: .64 * scale, type: 'motor' };
  if (type === 'servo') return { axis: [0, 1, 0], socket: [.23 * scale, .95 * scale + lift, 0],
    radius: .16 * scale, reach: Math.max(1, .14 * scale), type: 'servo' };
}

export function electricalAssemblyAssets(document, source = 'preview') {
  return document.components.map((part) => {
    if (part.type === 'cooling_fan') {
      const housing = new THREE.Mesh(new THREE.CylinderGeometry(8, 8, 9, 28).rotateX(Math.PI / 2).translate(0, 0, 8.5), finish('#4a666b'));
      return asset(source, part.id, `${part.id} · Fan motor`, housing, [part.x * 10, 0, -part.y * 10], {
        circuitId: part.id, control: 'dc_motor', anchored: true, mass: .022,
        actuator: { axis: [0, 0, -1], socket: [0, 0, 0], radius: 1.5, reach: 4, type: 'motor' },
      });
    }
    const shell = physicalComponentModel(part, false);
    const position = [part.x * 10, 0, -part.y * 10], rotation = [0, Number(part.rotation) || 0, 0];
    const definition = getComponentDefinition(part.type), type = definition?.visualModel ?? part.type;
    const model = new THREE.Group();
    model.add(shell);
    const size = sizeSimulationPackage(shell, part, definition);
    if (size) {
      const leads = connectPackageLeads(shell, definition);
      leads.traverse((node) => { node.userData.assemblyDecoration = true; });
      model.add(leads);
    }
    model.scale.setScalar(10); model.rotation.x = sceneUp;
    const pinLocals = Object.fromEntries((definition?.pins ?? []).map(({ id, x, y }) => [id, [x * 10, 5.5, -y * 10]]));
    const actuator = actuatorShape(type, 10, shell.position.z * 10);
    markSignals(shell);
    return asset(source, part.id, `${part.id} · ${definition?.label ?? part.type}`,
      model, position, { rotation, anchored: true, circuitId: part.id, control: type, pinLocals, actuator, mass: type === 'dc_motor' ? .022 : .015 });
  });
}

export function pcbAssemblyAssets(document, source = 'pcb') {
  const { group, moving, mounting, thickness } = createAssemblyPcb(document);
  for (const child of group.children) if (child.userData.assemblyPackage) markSignals(child.children[0]);
  const board = centeredAsset(source, 'board', document.pcb?.native?.name ?? 'PCB assembly', group,
    { anchored: true, mass: .045 });
  board.bores = mounting.flatMap(({ id, x, y, radius }) => [0, -thickness].map((face, index) => ({
    id: 'pcb-hole-' + id + '-' + index, mouth: [x - board.position[0], face - board.position[1], -y - board.position[2]],
    axis: [0, index ? -1 : 1, 0], radius, depth: thickness,
  })));
  return [board, ...moving.map(({ part, footprint, model, type }) => {
    const shell = model.children[0];
    markSignals(shell);
    model.position.set(0, 0, 0); model.rotation.set(sceneUp, 0, 0);
    const actuator = actuatorShape(type, model.userData.packageScale, model.userData.packageLift);
    return asset(source, part.id, `${part.id} · ${type === 'servo' ? 'PCB servo' : 'PCB motor'}`,
      model, [footprint.x, 0, -footprint.y], {
        rotation: [0, footprint.rotation, 0], actuator, circuitId: part.id, control: type,
        pinLocals: Object.fromEntries(footprint.pads.filter((pad) => !pad.mechanical)
          .flatMap((pad) => [pad.pinId, ...(pad.aliases ?? [])].map((id) => [id, [pad.localX, 0, -pad.localY]]))),
        mountTo: board.key, mass: type === 'servo' ? .016 : .022, bores: [],
      });
  })];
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
    const depth = gear.kind === 'compound' ? gearHeight({ floor: gear.upperFloor ?? (gear.floor ?? 0) + 1 }, heights) -
      gearHeight(gear, heights) + gear.width : gear.width;
    const bores = gear.bore > 0 && gear.kind !== 'rack' && gear.kind !== 'internal' ? [
      { id: 'gear-front', mouth: [0, 0, 0], axis: [0, -1, 0], radius: gear.bore / 2, depth },
      { id: 'gear-back', mouth: [0, depth, 0], axis: [0, 1, 0], radius: gear.bore / 2, depth },
    ] : [];
    return asset(source, gear.id, gear.name ?? `${gearTypes[gear.kind] ?? 'Carrier'} ${index + 1} · ${gear.teeth}T`, mesh,
      [gear.x + (gear.travel ?? 0), gearHeight(gear, heights), gear.y],
      { rotation, collider: 'mesh', mass, gear, bores });
  });
}

async function engineeringAssets(doc, exact) {
  if (!doc) return [];
  if (exact) {
    const result = await exact(doc);
    return result.parts.map((part) => {
      const geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(part.vertices.slice(), 3))
        .setAttribute('normal', new THREE.BufferAttribute(part.normals.slice(), 3)).setIndex(new THREE.BufferAttribute(part.triangles, 1));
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
  if (source === 'pcb') return pcbAssemblyAssets(providers.circuit());
  if (source === 'mechanical') return mechanicalAssemblyAssets(providers.mechanical());
  if (source === 'engineering') return engineeringAssets(providers.engineering(), providers.exact);
  if (source === 'model') {
    const studio = await providers.model();
    return studio.simulationModels().bodies.flatMap((part) => {
      const geometry = studio.simulationMesh(part.id);
      if (!geometry) return [];
      return [asset(source, part.id, part.name, new THREE.Mesh(geometry, part.texture ? surfaceMaterial(part.texture) : finish(part.color)),
        part.position, { rotation: part.angles })];
    });
  }
  return [];
}

export function disposeAssemblyAssets(assets) {
  const geometry = new Set(), materials = new Set();
  for (const { object, collision } of assets) {
    if (collision) geometry.add(collision.geometry);
    object.traverse((node) => {
      if (node.geometry) geometry.add(node.geometry);
      for (const material of Array.isArray(node.material) ? node.material : node.material ? [node.material] : []) materials.add(material);
    });
  }
  for (const item of [...geometry, ...materials]) item.dispose();
}
