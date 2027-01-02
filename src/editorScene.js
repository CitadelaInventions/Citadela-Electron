import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { getComponentDefinition } from './componentCatalog.js';
import { boardExtentForDocument, editableBoundsForExtent,
  DEFAULT_BOARD_EXTENT, WORKSPACE_GRID_STEP } from './editorBoardBounds.js';
import { thermalColorHex } from './thermalModel.js';
import { createMagneticFieldOverlay } from './electromagnetism.js';
import { physicalComponentModel } from './physicalComponents.js';
import { BAND_HEX, resistorBands } from './resistorBands.js';
import { createElectronMicroscopeSample } from './electronMicroscope.js';
import { createElectronFlowOverlay } from './electronFlow.js';
import { createComponentFlowOverlay } from './componentFlow.js';
import { createComponentEffect } from './componentEffect.js';
import { createCapacitorChargePresentation } from './capacitorCharge.js';
import { DEFAULT_PARTICLE_SIZE_SCALE } from './particleSize.js';
import { createSignalPulseOverlay } from './signalPulseOverlay.js';
import { createCarrierNetwork } from './carrierNetwork.js';
import { createCarrierCloud } from './carrierCloud.js';
import { scatteringTime } from './electronScattering.js';
import { signalPreviewSpeed } from './signalFlow.js';
import { UNO_BOARD } from './arduinoUno.js';
import { workspaceColor } from './appearance.js';
import { connectPackageLeads, sizeSimulationPackage } from './simulationPackages.js';
import { createRfVisuals } from './rfVisuals.js';
import { snapEditorCoordinate } from './editorBoardBounds.js';

const PIN_Z = 0.55;
const WIRE_Z = 0.16;

const COLORS = {
  board: 0xe7f2f1,
  boardRim: 0x9fc8cd,
  grid: 0x548c96,
  copper: 0xd99758,
  copperGlow: 0x884820,
  cyan: 0x258da1,
  blue: 0x3974bd,
  orange: 0xf4a36e,
  dark: 0x152536,
  ceramic: 0xe5d1b5,
};

function definitionFor(type) {
  return getComponentDefinition(type) ?? {
    type,
    label: type,
    pins: [
      { id: 'a', label: 'A', x: -0.65, y: 0 },
      { id: 'b', label: 'B', x: 0.65, y: 0 },
    ],
  };
}

/** Pin positions are in world XY coordinates, after a degree-based rotation. */
export function getPinWorldPosition(component, pinId) {
  if (!component) return null;
  const pin = definitionFor(component.type).pins.find((item) => item.id === pinId);
  if (!pin) return null;
  const radians = (Number(component.rotation) || 0) * Math.PI / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return {
    x: Number(component.x || 0) + pin.x * cos - pin.y * sin,
    y: Number(component.y || 0) + pin.x * sin + pin.y * cos,
  };
}

const ROUTE_EPSILON = 1e-6;

function sameCoordinate(a, b) {
  return Math.abs(a - b) < ROUTE_EPSILON;
}

function simplifyOrthogonalRoute(points) {
  const route = [];
  for (const point of points) {
    if (route.length && sameCoordinate(point.x, route.at(-1).x) &&
      sameCoordinate(point.y, route.at(-1).y)) continue;
    while (route.length > 1) {
      const before = route.at(-2);
      const previous = route.at(-1);
      if (!((sameCoordinate(before.x, previous.x) && sameCoordinate(previous.x, point.x)) ||
        (sameCoordinate(before.y, previous.y) && sameCoordinate(previous.y, point.y)))) break;
      route.pop();
    }
    route.push(point);
  }
  return route;
}

function appendOrthogonal(route, target) {
  const previous = route.at(-1);
  if (!sameCoordinate(previous.x, target.x) && !sameCoordinate(previous.y, target.y)) {
    route.push({ x: target.x, y: previous.y });
  }
  route.push(target);
}

/** A two-bend XY route with only horizontal and vertical segments. */
export function getOrthogonalPreviewPolyline(start, end) {
  if (!start || !end || !Number.isFinite(start.x) || !Number.isFinite(start.y) ||
    !Number.isFinite(end.x) || !Number.isFinite(end.y)) return [];
  const route = [{ x: start.x, y: start.y }];
  if (!sameCoordinate(start.x, end.x) && !sameCoordinate(start.y, end.y)) {
    const middleX = snapEditorCoordinate((start.x + end.x) / 2);
    route.push({ x: middleX, y: start.y }, { x: middleX, y: end.y });
  }
  route.push({ x: end.x, y: end.y });
  return simplifyOrthogonalRoute(route);
}

/** Includes both terminal positions and any saved XY waypoints. */
export function getWireWorldPolyline(wire, components) {
  const lookup = components instanceof Map ? components : new Map(
    (Array.isArray(components) ? components : components?.components ?? [])
      .map((component) => [component.id, component]),
  );
  const start = getPinWorldPosition(lookup.get(wire.from?.componentId), wire.from?.pin);
  const end = getPinWorldPosition(lookup.get(wire.to?.componentId), wire.to?.pin);
  if (!start || !end) return [];
  const saved = (wire.points ?? wire.waypoints ?? []).filter((point) =>
    Number.isFinite(point?.x) && Number.isFinite(point?.y),
  ).map((point) => ({ x: point.x, y: point.y }));
  if (!saved.length) return getOrthogonalPreviewPolyline(start, end);
  const route = [start];
  for (const point of [...saved, end]) appendOrthogonal(route, point);
  return simplifyOrthogonalRoute(route);
}

/** Length of the rendered conductor centerline, including its two pin risers. */
export function getWireConductorLengthSceneUnits(wire, components) {
  const points = getWireWorldPolyline(wire, components);
  if (points.length < 2) return 0;
  let length = 2 * Math.abs(PIN_Z - WIRE_Z);
  for (let index = 1; index < points.length; index += 1) {
    length += Math.hypot(points[index].x - points[index - 1].x,
      points[index].y - points[index - 1].y);
  }
  return length;
}

function makeMaterial(color, options = {}) {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: options.roughness ?? 0.36,
    metalness: options.metalness ?? 0.45,
    emissive: options.emissive ?? 0x000000,
    emissiveIntensity: options.emissiveIntensity ?? 0,
    transparent: options.opacity !== undefined,
    opacity: options.opacity ?? 1,
    depthWrite: options.opacity === undefined,
    side: options.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
  });
}

function box(parent, width, height, depth, x, y, z, material, radius = 0.04) {
  const mesh = new THREE.Mesh(
    radius > 0 ? new RoundedBoxGeometry(width, height, depth, 3, radius) :
      new THREE.BoxGeometry(width, height, depth),
    material,
  );
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

function cylinder(parent, radius, length, x, y, z, material, axis = 'x') {
  const mesh = new THREE.Mesh(
    new THREE.CylinderGeometry(radius, radius, length, 22),
    material,
  );
  mesh.rotation.z = axis === 'x' ? Math.PI / 2 : 0;
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

function glassCase(parent, width, height, depth, z = 0.51, color = 0x83cfe3) {
  box(parent, width, height, depth, 0, 0, z,
    makeMaterial(color, { metalness: 0.08, roughness: 0.14, opacity: 0.13,
      emissive: color, emissiveIntensity: 0.10, doubleSided: true }), 0.10);
  const outline = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(width, height, depth)),
    new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.46 }),
  );
  outline.position.z = z;
  parent.add(outline);
  return outline;
}

function tube(parent, coordinates, radius, material) {
  const points = coordinates.map(([x, y, z]) => new THREE.Vector3(x, y, z));
  const path = new THREE.CatmullRomCurve3(points, false, 'centripetal');
  const mesh = new THREE.Mesh(new THREE.TubeGeometry(path,
    Math.max(24, points.length * 5), radius, 8, false), material);
  parent.add(mesh);
  return mesh;
}

function bead(parent, x, y, z, radius, material) {
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 10, 8), material);
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

/** A soft visible halo and a nearby light, both controlled by solved brightness. */
function emission(parent, color, size = 1.35) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const context = canvas.getContext('2d');
  const gradient = context.createRadialGradient(32, 32, 2, 32, 32, 32);
  gradient.addColorStop(0, 'rgba(255,255,255,0.95)');
  gradient.addColorStop(0.24, 'rgba(255,255,255,0.62)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  context.fillStyle = gradient;
  context.fillRect(0, 0, 64, 64);
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({
    map: new THREE.CanvasTexture(canvas), color, transparent: true, opacity: 0,
    blending: THREE.AdditiveBlending, depthWrite: false, depthTest: true,
    toneMapped: false,
  }));
  halo.position.set(0, 0, 0.86);
  halo.scale.set(size, size, 1);
  halo.renderOrder = 14;
  halo.visible = false;
  parent.add(halo);
  const light = new THREE.PointLight(color, 0, 2.8, 2);
  light.position.set(0, 0, 0.88);
  light.visible = false;
  parent.add(light);
  return { halo, light, brightness: 0, intensity: 14 };
}

function label(parent, text, x, y, z, width = 1.25, height = 0.3, color = '#dceaf5', font = 58) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, 512, 128);
  ctx.fillStyle = color;
  ctx.font = `700 ${font}px Segoe UI, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(text), 256, 66, 480);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
    map: texture,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  }));
  sprite.position.set(x, y, z);
  sprite.scale.set(width, height, 1);
  sprite.renderOrder = 12;
  parent.add(sprite);
  return sprite;
}

function componentCaption(component) {
  const params = component.params ?? {};
  switch (definitionFor(component.type).electricalModel ?? component.type) {
    case 'vsource': return `${Number(params.voltage ?? 12).toPrecision(3)} V`;
    case 'isource': return `${Number(params.current ?? 0.01).toPrecision(3)} A`;
    case 'resistor': return `${Number(params.resistance ?? 24).toPrecision(3)} Ω`;
    case 'capacitor': return `${Number(params.capacitance ?? 0.001).toPrecision(3)} F`;
    case 'inductor': return `${Number(params.inductance ?? 0.1).toPrecision(3)} H`;
    case 'ptc_thermistor': return `${Number(params.resistanceAt25 ?? 1000).toPrecision(3)} Ω`;
    case 'rtd_sensor': return `${Number(params.resistanceAt0 ?? 100).toPrecision(3)} Ω`;
    case 'strain_gauge': return `${Number(params.resistance ?? 120).toPrecision(3)} Ω`;
    case 'varistor': return `${Number(params.clampVoltage ?? 14).toPrecision(3)} V`;
    case 'thermocouple': return `${Number(params.hotTemperature ?? 100).toPrecision(3)} °C`;
    default: return definitionFor(component.type).symbol ?? component.type.toUpperCase();
  }
}

function modelFor(component) {
  const group = new THREE.Group();
  group.position.set(Number(component.x) || 0, Number(component.y) || 0, 0);
  group.rotation.z = (Number(component.rotation) || 0) * Math.PI / 180;
  group.userData.componentId = component.id;
  const actualType = String(component.type || '').toLowerCase();
  const type = definitionFor(actualType).visualModel ?? actualType;
  group.userData.type = actualType;
  const bodyMaterial = makeMaterial(COLORS.dark, {
    metalness: 0.28, roughness: 0.42, emissive: 0x0a2535, emissiveIntensity: 0.32,
  });
  const metal = makeMaterial(0xa4b8c5, { metalness: 0.8, roughness: 0.25 });
  const copper = makeMaterial(COLORS.copper, {
    metalness: 0.8, roughness: 0.25, emissive: COLORS.copperGlow, emissiveIntensity: 0.18,
  });
  const cyan = makeMaterial(COLORS.cyan, {
    metalness: 0.28, roughness: 0.28, emissive: COLORS.cyan, emissiveIntensity: 0.4,
  });
  let heatMaterial = null;
  let ledMaterial = null;
  let lightEmission = null;
  let motorRotor = null;
  let motorWindingMaterial = null;
  let motorCurrentMaterial = null;
  let fieldMaterial = null;
  let fieldRings = null;
  let activityMaterial = null;
  let barrierMaterial = null;
  let rgbMaterials = null;
  let logicMaterials = null;
  let servoHorn = null;
  let relayArm = null;
  let fuseLink = null;
  let capacitorCharge = null;

  const definition = definitionFor(actualType);
  const hardwareInterior = definition.hardware ? physicalComponentModel(component, false) : null;
  if (hardwareInterior) {
    group.add(hardwareInterior);
  } else if (type === 'vsource' || type === 'isource' || type === 'acsource') {
    glassCase(group, 0.88, 1.08, 0.70, 0.47, 0x8dc5e8);
    cylinder(group, 0.38, 0.85, 0, 0, 0.43,
      makeMaterial(0x214361, { metalness: 0.3, roughness: 0.25,
        opacity: 0.28, emissive: 0x17405d, emissiveIntensity: 0.2 }), 'y');
    cylinder(group, 0.43, 0.08, 0, 0.34, 0.43, type === 'vsource' ? copper : cyan, 'y');
    cylinder(group, 0.43, 0.08, 0, -0.34, 0.43, metal, 'y');
    for (const y of [-0.22, 0, 0.22]) {
      box(group, 0.54, 0.035, 0.24, 0, y, 0.47,
        y === 0 ? copper : metal, 0.015);
    }
    label(group, type === 'vsource' ? 'V' : type === 'isource' ? 'I' : '∿',
      0, 0, 0.74, 0.55, 0.36, '#ecf8ff', 84);
    if (type === 'vsource') {
      label(group, '+', 0.42, 0.39, 0.75, 0.25, 0.24, '#ffbd87', 92);
      label(group, '−', 0.42, -0.39, 0.75, 0.25, 0.24, '#8fd9fb', 92);
    }
  } else if (type === 'ground') {
    cylinder(group, 0.045, 0.47, 0, 0.24, 0.37, cyan, 'y');
    [0.42, 0.28, 0.14].forEach((width, index) => {
      box(group, width * 2, 0.06, 0.12, 0, -0.06 - index * 0.16, 0.37, cyan, 0.025);
    });
  } else if (type === 'resistor' || type === 'potentiometer') {
    heatMaterial = makeMaterial(COLORS.ceramic, {
      metalness: 0.08, roughness: 0.54, emissive: 0xff692b,
      emissiveIntensity: 0.08, opacity: 0.28, doubleSided: true,
    });
    glassCase(group, 1.14, 0.61, 0.66, 0.48, 0xe6be99);
    cylinder(group, 0.23, 0.94, 0, 0, 0.42, heatMaterial);
    const lattice = makeMaterial(0xe1ba8f, { metalness: 0.1, roughness: 0.55,
      emissive: 0x7b381d, emissiveIntensity: 0.1 });
    for (const x of [-0.35, -0.18, 0, 0.18, 0.35]) {
      for (const y of [-0.12, 0, 0.12]) bead(group, x, y, 0.68, 0.038, lattice);
    }
    if (type === 'resistor') {
      const bandCode = resistorBands(component.params?.resistance ?? 24);
      const positions = bandCode?.bands.length === 5
        ? [-0.29, -0.18, -0.07, 0.10, 0.29]
        : [-0.27, -0.13, 0.09, 0.28];
      bandCode?.bands.forEach((band, index) => {
        cylinder(group, 0.237, 0.052, positions[index], 0, 0.42,
          makeMaterial(BAND_HEX[band], { metalness: band === 'gold' || band === 'silver' ? 0.5 : 0.1,
            roughness: 0.43 }));
      });
    }
    if (type === 'potentiometer') {
      const wiperX = 0.8 * ((component.params?.position ?? 0.5) - 0.5);
      box(group, 0.24, 0.27, 0.18, wiperX, 0.27, 0.57, cyan);
      cylinder(group, 0.09, 0.16, wiperX, 0.47, 0.57, metal, 'y');
    }
  } else if (type === 'capacitor') {
    glassCase(group, 1.18, 0.95, 0.70, 0.46, 0x8ecfe9);
    box(group, 0.09, 0.72, 0.46, -0.18, 0, 0.47, metal);
    box(group, 0.09, 0.72, 0.46, 0.18, 0, 0.47, metal);
    box(group, 0.19, 0.68, 0.37, 0, 0, 0.47,
      makeMaterial(0x91b7d2, { opacity: 0.12, metalness: 0,
        roughness: 0.2, doubleSided: true }), 0.025);
    box(group, 0.13, 0.39, 0.29, -0.46, 0, 0.39, copper);
    box(group, 0.13, 0.39, 0.29, 0.46, 0, 0.39, copper);
    fieldMaterial = makeMaterial(0x58c5fa, { opacity: 0.1, metalness: 0,
      roughness: 0.25, emissive: 0x49bdf4, emissiveIntensity: 0.1 });
    for (const y of [-0.23, -0.12, 0, 0.12, 0.23]) {
      cylinder(group, 0.012, 0.27, 0, y, 0.72, fieldMaterial);
    }
    capacitorCharge = createCapacitorChargePresentation();
    group.add(capacitorCharge.group);
  } else if (type === 'inductor') {
    glassCase(group, 1.19, 0.70, 0.72, 0.49, 0x8bbfdc);
    box(group, 1.08, 0.17, 0.19, 0, 0, 0.37, bodyMaterial);
    const spiral = [];
    for (let i = 0; i <= 100; i += 1) {
      const t = i / 100;
      const angle = t * Math.PI * 8;
      spiral.push([-0.48 + t * 0.96, Math.cos(angle) * 0.18,
        0.51 + Math.sin(angle) * 0.18]);
    }
    tube(group, spiral, 0.052, copper);
    tube(group, [[-0.65, 0, 0.51], [-0.48, 0, 0.51]], 0.05, copper);
    tube(group, [[0.48, 0, 0.51], [0.65, 0, 0.51]], 0.05, copper);
    const magnetic = new THREE.MeshBasicMaterial({ color: 0x69b9ff,
      transparent: true, opacity: 0.04, depthWrite: false, side: THREE.DoubleSide });
    fieldRings = [];
    for (const x of [-0.28, 0, 0.28]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.35, 0.009, 6, 40), magnetic);
      ring.rotation.y = Math.PI / 2;
      ring.position.set(x, 0, 0.51);
      group.add(ring);
      fieldRings.push(ring);
    }
  } else if (['diode', 'schottky', 'zener', 'photodiode', 'led'].includes(type)) {
    const ledColor = /^#[0-9a-f]{6}$/i.test(component.params?.color || '')
      ? new THREE.Color(component.params.color) : new THREE.Color('#f56f57');
    glassCase(group, 1.05, 0.62, 0.66, 0.48,
      type === 'led' ? ledColor.getHex() : 0x8cc8e3);
    const diodeMaterial = type === 'led' ? makeMaterial(ledColor.getHex(), {
      metalness: 0.1, roughness: 0.15, emissive: ledColor.getHex(), emissiveIntensity: 0.015,
      opacity: 0.22,
    }) : makeMaterial(0x293e50, {
      metalness: 0.15, roughness: 0.32, emissive: 0x0e4351,
      emissiveIntensity: 0.2, opacity: 0.23,
    });
    if (type === 'led') ledMaterial = diodeMaterial;
    cylinder(group, 0.22, 0.68, 0, 0, 0.42, diodeMaterial);
    box(group, 0.31, 0.39, 0.22, -0.19, 0, 0.45,
      makeMaterial(0x6c9ed8, { opacity: 0.56, emissive: 0x204b87,
        emissiveIntensity: 0.2 }), 0.02);
    box(group, 0.31, 0.39, 0.22, 0.19, 0, 0.45,
      makeMaterial(0xe59b85, { opacity: 0.56, emissive: 0x9c4329,
        emissiveIntensity: 0.2 }), 0.02);
    barrierMaterial = makeMaterial(0xc1e9ff, { opacity: 0.28, metalness: 0,
      roughness: 0.2, emissive: 0x7dd7ff, emissiveIntensity: 0.25 });
    box(group, 0.09, 0.46, 0.26, 0, 0, 0.48, barrierMaterial, 0.01);
    cylinder(group, 0.23, 0.09, 0.28, 0, 0.42, metal);
    if (type === 'led') {
      label(group, '↗', 0.06, 0.07, 0.73, 0.45, 0.35, '#ffffff', 85);
      lightEmission = emission(group, ledColor, 1.30);
    } else if (type !== 'diode') {
      label(group, definitionFor(type).symbol, -0.03, 0, 0.73, 0.45, 0.3, '#b8eaf5', 70);
    }
  } else if (type === 'switch') {
    glassCase(group, 1.10, 0.58, 0.55, 0.45, 0x96d7dc);
    const closed = Boolean(component.params?.closed);
    cylinder(group, 0.12, 0.13, -0.36, 0, 0.42, copper);
    cylinder(group, 0.12, 0.13, 0.36, 0, 0.42, copper);
    const lever = box(group, 0.72, 0.08, 0.10, -0.02, closed ? 0 : 0.16, 0.51, cyan);
    lever.rotation.z = closed ? 0 : -0.38;
  } else if (type === 'spdt_switch') {
    glassCase(group, 1.16, 1.00, 0.56, 0.46, 0x9bd5db);
    for (const [x, y] of [[-0.42, 0], [0.42, 0.35], [0.42, -0.35]]) {
      bead(group, x, y, 0.55, 0.10, copper);
    }
    tube(group, [[-0.42, 0, 0.58], [0.04, 0, 0.59],
      [0.42, component.params?.toB ? -0.35 : 0.35, 0.58]], 0.045, cyan);
  } else if (type === 'solar_cell') {
    glassCase(group, 1.16, 0.78, 0.36, 0.43, 0x86cdda);
    box(group, 1.04, 0.66, 0.11, 0, 0, 0.49,
      makeMaterial(0x2e7797, { metalness: 0.22, roughness: 0.23 }), 0.04);
    for (const x of [-0.36, -0.18, 0, 0.18, 0.36]) {
      box(group, 0.015, 0.63, 0.015, x, 0, 0.56, copper, 0);
    }
    for (const y of [-0.20, 0, 0.20]) box(group, 1.00, 0.012, 0.015, 0, y, 0.56, copper, 0);
  } else if (type === 'thermocouple') {
    glassCase(group, 1.10, 0.65, 0.55, 0.45, 0xb9d8de);
    tube(group, [[-0.65, 0, 0.55], [-0.22, 0.12, 0.62], [0, 0, 0.70]],
      0.035, copper);
    tube(group, [[0.65, 0, 0.55], [0.22, -0.12, 0.62], [0, 0, 0.70]],
      0.035, metal);
    bead(group, 0, 0, 0.71, 0.10, copper);
  } else if (type === 'bridge_rectifier') {
    glassCase(group, 1.18, 1.04, 0.59, 0.47, 0x9fcee0);
    box(group, 0.87, 0.76, 0.26, 0, 0, 0.45, bodyMaterial, 0.10);
    for (const [x, y] of [[-0.24, 0.20], [0.24, 0.20],
      [-0.24, -0.20], [0.24, -0.20]]) {
      cylinder(group, 0.08, 0.31, x, y, 0.66, copper);
    }
    label(group, 'AC → DC', 0, 0, 0.78, 0.82, 0.21, '#d7f3f5', 54);
  } else if (type === 'phototransistor') {
    glassCase(group, 1.05, 0.74, 0.63, 0.48, 0x99d5e0);
    box(group, 0.75, 0.56, 0.27, 0, 0, 0.49, bodyMaterial, 0.09);
    box(group, 0.16, 0.34, 0.10, 0, 0, 0.67, cyan, 0.03);
    for (const x of [-0.17, 0.11]) {
      tube(group, [[x, 0.43, 0.72], [x + 0.10, 0.18, 0.72]], 0.015, cyan);
    }
  } else if (type === 'lamp') {
    const glass = makeMaterial(0xffd37b, {
      metalness: 0.05, roughness: 0.15, emissive: 0xffb331,
      emissiveIntensity: 0.2, opacity: 0.8,
    });
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.35, 24, 16), glass);
    bulb.position.z = 0.5;
    group.add(bulb);
    tube(group, [[-0.2, 0, 0.70], [-0.1, 0.12, 0.72], [0, -0.12, 0.72],
      [0.1, 0.12, 0.72], [0.2, 0, 0.70]], 0.025, copper);
    box(group, 0.55, 0.13, 0.2, 0, -0.33, 0.31, metal);
    ledMaterial = glass;
    lightEmission = emission(group, 0xffbd67, 1.65);
    lightEmission.intensity = 18;
  } else if (['npn', 'pnp', 'nmos', 'pmos'].includes(type)) {
    glassCase(group, 1.17, 1.13, 0.69, 0.48,
      type.endsWith('mos') ? 0x8ad8e6 : 0xe2bd96);
    box(group, 0.87, 0.92, 0.34, 0.13, 0, 0.44,
      makeMaterial(COLORS.dark, { opacity: 0.18, metalness: 0.12,
        roughness: 0.36 }), 0.13);
    box(group, 0.14, 0.65, 0.38, 0.58, 0, 0.44,
      type.endsWith('mos') ? cyan : copper, 0.04);
    activityMaterial = makeMaterial(type.endsWith('mos') ? 0x4bc6e9 : 0xf2a867,
      { opacity: 0.24, metalness: 0.1, emissive:
        type.endsWith('mos') ? 0x3dbce4 : 0xe98749, emissiveIntensity: 0.12 });
    box(group, 0.28, 0.70, 0.16, 0.29, 0, 0.69, activityMaterial, 0.05);
    if (type.endsWith('mos')) {
      box(group, 0.13, 0.62, 0.20, -0.31, 0, 0.62,
        makeMaterial(0x9bdbf2, { opacity: 0.62, emissive: 0x4aa9dd,
          emissiveIntensity: 0.16 }), 0.03);
      box(group, 0.08, 0.60, 0.10, -0.20, 0, 0.64,
        makeMaterial(0xaab8c9, { opacity: 0.22 }), 0.01);
    } else {
      for (const y of [-0.23, 0.05, 0.29]) {
        box(group, 0.56, 0.12, 0.13, 0.15, y, 0.60,
          makeMaterial(y === 0.05 ? 0xe7a77b : 0x83abc9,
            { opacity: 0.48 }), 0.015);
      }
    }
    label(group, type.toUpperCase(), 0.12, 0, 0.72, 0.85, 0.27,
      type.endsWith('mos') ? '#a9edfa' : '#ffd3a1', 62);
  } else if (['and', 'or', 'not', 'nand', 'nor', 'xor', 'xnor'].includes(type)) {
    glassCase(group, 1.18, 0.88, 0.64, 0.47, 0x83d9ea);
    box(group, 1.15, 0.84, 0.34, 0, 0, 0.43,
      makeMaterial(COLORS.dark, { opacity: 0.23, metalness: 0.2 }), 0.14);
    box(group, 0.08, 0.63, 0.36, 0.51, 0, 0.44, cyan, 0.025);
    activityMaterial = makeMaterial(0x74dcf7, { opacity: 0.3,
      emissive: 0x45c7f2, emissiveIntensity: 0.1 });
    for (const y of [-0.22, 0.22]) {
      box(group, 0.19, 0.17, 0.14, -0.21, y, 0.64, activityMaterial, 0.03);
      tube(group, [[-0.12, y, 0.67], [0.14, 0, 0.67], [0.48, 0, 0.67]],
        0.022, copper);
    }
    label(group, type.toUpperCase(), -0.01, 0, 0.72, 1.03, 0.31, '#b6edfa', 65);
  } else if (type === 'logic_input' || type === 'clock') {
    glassCase(group, 1.08, 0.82, 0.63, 0.47, 0x8bd8f2);
    activityMaterial = makeMaterial(0x87dff5, { opacity: 0.42,
      emissive: 0x4ac3ed, emissiveIntensity: 0.2 });
    box(group, 0.75, 0.52, 0.21, -0.05, 0, 0.47, activityMaterial, 0.08);
    if (type === 'clock') {
      tube(group, [[-0.35, -0.08, 0.63], [-0.16, -0.08, 0.63],
        [-0.16, 0.12, 0.63], [0.05, 0.12, 0.63], [0.05, -0.08, 0.63],
        [0.34, -0.08, 0.63]], 0.022, copper);
    } else label(group, component.params?.value ? '1' : '0', -0.05, 0,
      0.73, 0.42, 0.34, '#d9f8ff', 92);
  } else if (type === 'fuse') {
    glassCase(group, 1.12, 0.59, 0.62, 0.47, 0xa9d2e1);
    cylinder(group, 0.19, 0.88, 0, 0, 0.44,
      makeMaterial(0xb8d6e4, { opacity: 0.16, metalness: 0.1 }), 'x');
    activityMaterial = makeMaterial(0xf9b47a, { emissive: 0xec7b42,
      emissiveIntensity: 0.16, metalness: 0.72 });
    tube(group, [[-0.42, 0, 0.67], [-0.14, 0.04, 0.67]], 0.027, activityMaterial);
    tube(group, [[0.14, -0.04, 0.67], [0.42, 0, 0.67]], 0.027, activityMaterial);
    fuseLink = tube(group, [[-0.14, 0.04, 0.67], [0.14, -0.04, 0.67]], 0.027, activityMaterial);
  } else if (type === 'relay') {
    glassCase(group, 1.20, 1.10, 0.68, 0.48, 0xa7d2eb);
    for (const y of [-0.26, -0.09, 0.08]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.035, 8, 24), copper);
      ring.rotation.y = Math.PI / 2;
      ring.position.set(-0.25, y, 0.53);
      group.add(ring);
    }
    activityMaterial = makeMaterial(0x75dcef, { emissive: 0x4ac9e8,
      emissiveIntensity: 0.12, opacity: 0.54 });
    relayArm = new THREE.Group();
    relayArm.position.set(0.35, 0.23, 0.67);
    group.add(relayArm);
    box(relayArm, 0.07, 0.46, 0.11, 0, -0.23, 0, activityMaterial);
    bead(group, 0.35, -0.23, 0.66, 0.08, metal);
  } else if (type === 'buzzer') {
    glassCase(group, 0.94, 0.94, 0.72, 0.48, 0xc8aedf);
    cylinder(group, 0.34, 0.17, 0, 0, 0.56,
      makeMaterial(0x9c7bb5, { opacity: 0.55, metalness: 0.3 }), 'y');
    const diaphragm = new THREE.Mesh(new THREE.CircleGeometry(0.27, 32),
      makeMaterial(0xd1b8e9, { opacity: 0.65, metalness: 0.65 }));
    diaphragm.position.z = 0.69;
    group.add(diaphragm);
  } else if (type === 'voltmeter' || type === 'ammeter') {
    glassCase(group, 1.02, 0.96, 0.67, 0.48, 0xa9dced);
    cylinder(group, 0.32, 0.14, 0, 0, 0.51,
      makeMaterial(0x254358, { opacity: 0.35, metalness: 0.25 }), 'y');
    label(group, type === 'voltmeter' ? 'V' : 'A', 0, 0.03,
      0.74, 0.38, 0.32, '#d7f6ff', 96);
    tube(group, [[-0.25, -0.25, 0.67], [0.05, -0.10, 0.67],
      [0.21, 0.13, 0.67]], 0.019, copper);
  } else if (type === 'comparator' || type === 'opamp') {
    glassCase(group, 1.18, 0.94, 0.66, 0.49, 0xa4d6eb);
    box(group, 1.02, 0.68, 0.26, 0, 0, 0.45,
      makeMaterial(COLORS.dark, { opacity: 0.2, metalness: 0.18 }), 0.1);
    activityMaterial = makeMaterial(0x7dddf7, { opacity: 0.38,
      emissive: 0x51c8ed, emissiveIntensity: 0.15 });
    box(group, 0.40, 0.38, 0.16, 0.09, 0, 0.66, activityMaterial, 0.04);
    tube(group, [[-0.55, -0.22, 0.67], [-0.11, -0.10, 0.67],
      [0.30, 0, 0.67], [0.57, 0, 0.67]], 0.025, copper);
    tube(group, [[-0.55, 0.22, 0.67], [-0.11, 0.10, 0.67],
      [0.30, 0, 0.67]], 0.025, copper);
  } else if (type === 'battery') {
    glassCase(group, 1.02, 1.42, 0.72, 0.48, 0x8bc6e4);
    cylinder(group, 0.30, 1.04, 0, 0, 0.46,
      makeMaterial(0x467691, { opacity: 0.31, metalness: 0.2,
        emissive: 0x1a516c, emissiveIntensity: 0.15 }), 'y');
    for (const y of [-0.27, 0, 0.27]) {
      box(group, 0.50, 0.06, 0.30, 0, y, 0.57,
        y === 0 ? copper : metal, 0.015);
    }
    box(group, 0.62, 0.075, 0.34, 0, 0.52, 0.46, copper);
    box(group, 0.62, 0.075, 0.34, 0, -0.52, 0.46, metal);
    label(group, 'BAT', 0, 0, 0.81, 0.65, 0.31, '#ecf8ff', 70);
  } else if (type === 'pushbutton') {
    glassCase(group, 1.03, 0.83, 0.64, 0.48, 0x9dd8e3);
    for (const x of [-0.35, 0.35]) {
      cylinder(group, 0.13, 0.13, x, 0, 0.51, copper);
    }
    const pressed = Boolean(component.params?.pressed);
    box(group, 0.55, 0.13, 0.17, 0, pressed ? 0 : 0.10,
      0.65, cyan);
    cylinder(group, 0.19, 0.18, 0, 0, pressed ? 0.74 : 0.82,
      makeMaterial(0x79d2e7, { emissive: 0x3b9ec1,
        emissiveIntensity: 0.25 }), 'y');
    label(group, 'PUSH', 0, -0.25, 0.82, 0.68, 0.18, '#c3ebf4', 52);
  } else if (['thermistor', 'photoresistor', 'ptc_thermistor',
    'rtd_sensor', 'strain_gauge', 'varistor'].includes(type)) {
    glassCase(group, 1.13, 0.71, 0.67, 0.48,
      type === 'thermistor' ? 0xe9b98f : 0x91d8e5);
    const sensing = makeMaterial(type === 'thermistor' ? 0xd46c49 : 0x78d7ca,
      { opacity: 0.49, metalness: 0.08, roughness: 0.26,
        emissive: type === 'thermistor' ? 0xa65036 : 0x39bcae,
        emissiveIntensity: 0.18 });
    bead(group, 0, 0, 0.53, 0.25, sensing);
    tube(group, [[-0.55, 0, 0.57], [-0.26, 0, 0.57], [-0.15, 0.13, 0.70],
      [0, -0.12, 0.72], [0.15, 0.13, 0.70], [0.26, 0, 0.57],
      [0.55, 0, 0.57]], 0.027, copper);
    if (type === 'photoresistor') {
      for (const x of [-0.19, 0, 0.19]) {
        tube(group, [[x - 0.11, 0.26, 0.76], [x, 0.09, 0.76]],
          0.012, cyan);
      }
    }
    if (!['thermistor', 'photoresistor'].includes(type)) {
      label(group, definitionFor(actualType).symbol, 0, 0, 0.82,
        0.60, 0.19, '#295d69', 56);
    }
  } else if (type === 'dc_motor' || type === 'servo') {
    glassCase(group, 1.20, 1.03, 0.76, 0.48,
      type === 'servo' ? 0xa4caec : 0xb2d0e0);
    const winding = makeMaterial(0xdc9654, { metalness: 0.72,
      roughness: 0.24, emissive: 0xa45725, emissiveIntensity: 0.03 });
    motorWindingMaterial = type === 'dc_motor' ? winding : null;
    motorRotor = type === 'dc_motor' ? new THREE.Group() : null;
    if (motorRotor) {
      motorRotor.position.z = 0.51;
      group.add(motorRotor);
    }
    const rotating = motorRotor || group;
    const rotorZ = motorRotor ? 0 : 0.51;
    cylinder(rotating, 0.28, 0.55, 0, 0, rotorZ,
      makeMaterial(0x405f74, { opacity: 0.30, metalness: 0.5 }), 'x');
    for (const x of [-0.19, 0, 0.19]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.29, 0.034, 7, 26), winding);
      ring.rotation.y = Math.PI / 2;
      ring.position.set(x, 0, rotorZ);
      rotating.add(ring);
    }
    cylinder(rotating, 0.08, 0.37, 0.45, 0, rotorZ + 0.01, metal);
    box(group, 0.19, 0.45, 0.18, -0.42, 0, 0.52, copper);
    activityMaterial = makeMaterial(0x79d5e9, { opacity: 0.40,
      emissive: 0x45bfe3, emissiveIntensity: 0.15 });
    if (motorRotor) {
      // Distinct armature bars and fan blades make rotation visible around the shaft.
      for (const y of [-0.23, 0.23]) {
        box(motorRotor, 0.51, 0.06, 0.065, 0, y, 0, winding, 0.015);
      }
      for (const angle of [0, Math.PI * 2 / 3, Math.PI * 4 / 3]) {
        const spoke = new THREE.Group();
        spoke.position.x = 0.68;
        spoke.rotation.x = angle;
        motorRotor.add(spoke);
        box(spoke, 0.08, 0.30, 0.07, 0, 0.19, 0, activityMaterial, 0.025);
      }
      cylinder(motorRotor, 0.11, 0.09, 0.68, 0, 0, metal);
      // Teal highlights encode calculated winding current, not thermal emission.
      motorCurrentMaterial = new THREE.MeshBasicMaterial({ color: 0x75e1ed,
        transparent: true, opacity: 0, depthWrite: false,
        blending: THREE.AdditiveBlending });
      for (const x of [-0.19, 0, 0.19]) {
        const trace = new THREE.Mesh(new THREE.TorusGeometry(0.345, 0.012, 5, 26),
          motorCurrentMaterial);
        trace.rotation.y = Math.PI / 2;
        trace.position.x = x;
        motorRotor.add(trace);
      }
    } else {
      box(group, 0.35, 0.32, 0.18, 0.35, 0.27, 0.68,
        activityMaterial, 0.035);
      tube(group, [[-0.6, 0.5, 0.60], [-0.23, 0.33, 0.70],
        [0.32, 0.27, 0.70]], 0.022, copper);
      servoHorn = box(group, 0.08, 0.46, 0.08, 0.66, 0, 0.52,
        metal, 0.025);
    }
  } else if (type === 'arduino_uno') {
    const uno = physicalComponentModel(component);
    group.add(uno);
    logicMaterials = uno.userData.unoIndicators;
  } else if (type === 'arduino_nano') {
    glassCase(group, 1.19, 1.11, 0.62, 0.45, 0x7fdce6);
    box(group, 1.10, 1.00, 0.19, 0, 0, 0.36,
      makeMaterial(0x2b7294, { opacity: 0.47, metalness: 0.22,
        roughness: 0.45, doubleSided: true }), 0.11);
    const chip = makeMaterial(0x253949, { opacity: 0.30, metalness: 0.2,
      emissive: 0x16415c, emissiveIntensity: 0.16 });
    box(group, 0.55, 0.58, 0.20, 0.02, 0, 0.58, chip, 0.05);
    activityMaterial = makeMaterial(0x78dce9, { opacity: 0.33,
      emissive: 0x4acbe8, emissiveIntensity: 0.12 });
    box(group, 0.31, 0.34, 0.09, 0.02, 0, 0.72,
      activityMaterial, 0.025);
    const traceY = [0.58, -0.58, 0, 0.35, -0.35];
    for (let index = 0; index < traceY.length; index += 1) {
      const y = traceY[index];
      const left = index < 3;
      tube(group, [[left ? -0.63 : 0.63, y, 0.62],
        [left ? -0.38 : 0.38, y * 0.79, 0.66],
        [left ? -0.24 : 0.24, y * 0.42, 0.69],
        [left ? -0.17 : 0.17, y * 0.24, 0.69]],
      0.018, index === 2 ? cyan : copper);
    }
    for (const [x, y] of [[-0.41, 0.42], [0.41, -0.44]]) {
      bead(group, x, y, 0.62, 0.07, cyan);
    }
    logicMaterials = [];
    for (const [y, key] of [[0.35, 'd2High'], [-0.35, 'd3High']]) {
      const material = makeMaterial(0x61d6e9, { emissive: 0x52d4f1,
        emissiveIntensity: 0.06 });
      bead(group, 0.48, y, 0.72, 0.055, material);
      logicMaterials.push({ key, material });
    }
    label(group, 'NANO', 0, 0, 0.83, 0.52, 0.22, '#bbf2fa', 72);
  } else if (type === 'rgb_led') {
    glassCase(group, 1.14, 1.03, 0.75, 0.48, 0xc5e8ef);
    const glass = makeMaterial(0xb9dce5, { opacity: 0.18,
      roughness: 0.1, metalness: 0, doubleSided: true });
    bead(group, 0.04, 0, 0.48, 0.39, glass);
    rgbMaterials = [];
    for (const [y, color, key] of [[0.23, 0xf96665, 'redBrightness'],
      [0, 0x76e8a8, 'greenBrightness'], [-0.23, 0x6aa8ff, 'blueBrightness']]) {
      const die = makeMaterial(color, { emissive: color,
        emissiveIntensity: 0.05, opacity: 0.75 });
      box(group, 0.22, 0.16, 0.16, 0.08, y, 0.69, die, 0.02);
      tube(group, [[-0.65, y * 2.1, 0.57], [-0.29, y, 0.67],
        [0.01, y, 0.71]], 0.021, copper);
      rgbMaterials.push({ key, material: die });
    }
    tube(group, [[0.18, 0, 0.68], [0.43, 0, 0.64],
      [0.65, 0, 0.55]], 0.028, metal);
    ledMaterial = glass;
    lightEmission = emission(group, 0xffffff, 1.48);
  } else {
    glassCase(group, 1.12, 0.84, 0.62, 0.47, 0x9ccfe3);
    box(group, 1.05, 0.78, 0.35, 0, 0, 0.43,
      makeMaterial(COLORS.dark, { opacity: 0.2, metalness: 0.18 }), 0.13);
    label(group, definitionFor(type).symbol ?? type.toUpperCase(),
      0, 0, 0.72, 0.95, 0.3, '#b6edfa', 64);
  }

  // The conceptual and exterior groups share pins, labels, selection, and
  // solved light emission, so either view can be used while editing.
  const conceptualModel = new THREE.Group();
  conceptualModel.name = `${type} cutaway`;
  for (const child of [...group.children]) {
    if (child === lightEmission?.halo || child === lightEmission?.light) continue;
    conceptualModel.add(child);
  }
  const realisticModel = physicalComponentModel(component);
  const packageSize = sizeSimulationPackage(realisticModel, component, definition);
  const packageLeads = packageSize ? connectPackageLeads(realisticModel, definition) : null;
  if (packageLeads) { packageLeads.visible = false; group.add(packageLeads); }
  if (packageSize) {
    const skirt = new THREE.CircleGeometry(1, 38);
    const positions = skirt.attributes.position;
    const alpha = new Float32Array(positions.count * 4);
    alpha.set([.17, .24, .26, .48]);
    for (let vertex = 1; vertex < positions.count; vertex += 1) alpha.set([.17, .24, .26, 0], vertex * 4);
    skirt.setAttribute('color', new THREE.BufferAttribute(alpha, 4));
    const shadow = new THREE.Mesh(skirt, new THREE.MeshBasicMaterial({
      vertexColors: true, transparent: true, depthWrite: false, opacity: .46,
    }));
    shadow.scale.set(packageSize[0] * .068, packageSize[1] * .068, 1);
    shadow.position.set(.13, -.09, .035);
    shadow.renderOrder = -1;
    group.add(shadow);
    group.userData.packageShadow = shadow;
  }
  if (type === 'arduino_uno') logicMaterials.push(...realisticModel.userData.unoIndicators);
  realisticModel.visible = false;
  group.add(conceptualModel, realisticModel);

  const uno = type === 'arduino_uno';
  const dense = definition.hardware && definition.pins.length >= 8;
  const pinSpan = dense ? Math.max(...definition.pins.map((pin) => Math.abs(pin.y))) : 0;
  for (const [index, pin] of definition.pins.entries()) {
    const padWidth = uno || dense ? .12 : .205;
    const marker = new THREE.Mesh(
      new RoundedBoxGeometry(padWidth, padWidth * .76, .045, 2, .014),
      makeMaterial(0xb9a584, {
        metalness: .48, roughness: .44,
        emissive: 0x81694a, emissiveIntensity: .16,
      }),
    );
    marker.position.set(pin.x, pin.y, PIN_Z);
    marker.userData = { kind: 'pin', componentId: component.id, pin: pin.id };
    marker.material.depthTest = false;
    marker.material.depthWrite = false;
    marker.renderOrder = 9;
    group.add(marker);
    if (uno) {
      const direction = Math.sign(pin.y);
      label(group, pin.label, pin.x, pin.y + direction * (index % 2 ? .29 : .17),
        .56, .25, .13, '#245e6a', 55);
    } else if (dense) {
      label(group, pin.id.replace(/^p(?=\d)/, '').toUpperCase(), pin.x + Math.sign(pin.x) * .27,
        pin.y, .70, .29, .095, '#377783', 55);
    } else if (definition.pins.length >= 3) {
      const labelX = pin.x + (Math.abs(pin.x) >= 0.6 ? Math.sign(pin.x) * 0.22 : 0);
      const labelY = pin.y + (Math.abs(pin.y) >= 0.6 ? Math.sign(pin.y) * 0.20 : 0);
      label(group, pin.label, labelX, labelY, 0.85, 0.36, 0.16, '#377783', 55);
    }
  }

  const caption = componentCaption(component);
  if (type === 'ground') {
    label(group, caption, 0.76, -0.18, 0.84, 0.95, 0.3, '#3a7380', 88);
  } else {
    label(group, caption, 0, uno ? -2.44 : Math.min(-.91, -pinSpan - .27), 0.84, 1.48, 0.3, '#416b78', 88);
  }

  const selectionRing = new THREE.Mesh(
    new THREE.TorusGeometry(uno ? 3.38 : Math.max(.78, pinSpan + .16), 0.012, 6, 56),
    new THREE.MeshBasicMaterial({ color: 0x168e99, transparent: true,
      opacity: 0.68, depthWrite: false }),
  );
  selectionRing.position.z = 0.1;
  selectionRing.visible = false;
  group.add(selectionRing);
  group.userData.selectionRing = selectionRing;
  group.userData.heatMaterial = heatMaterial;
  group.userData.ledMaterial = ledMaterial;
  group.userData.lightEmission = lightEmission;
  group.userData.motorRotor = motorRotor;
  group.userData.motorWindingMaterial = motorWindingMaterial;
  group.userData.motorCurrentMaterial = motorCurrentMaterial;
  group.userData.fieldMaterial = fieldMaterial;
  group.userData.fieldRings = fieldRings;
  group.userData.activityMaterial = activityMaterial;
  group.userData.barrierMaterial = barrierMaterial;
  group.userData.rgbMaterials = rgbMaterials;
  group.userData.logicMaterials = logicMaterials;
  group.userData.servoHorn = servoHorn;
  group.userData.relayArm = relayArm;
  group.userData.fuseLink = fuseLink;
  group.userData.capacitorCharge = capacitorCharge;
  group.userData.component = component;
  group.userData.conceptualModel = conceptualModel;
  group.userData.realisticModel = realisticModel;
  group.userData.packageLeads = packageLeads;
  group.userData.hardwareInterior = hardwareInterior;
  function modelPickables(model) {
    const pickables = [];
    model.traverse((object) => {
      if (!object.isMesh) return;
      object.userData.kind = 'component';
      object.userData.componentId = component.id;
      pickables.push(object);
    });
    return pickables;
  }
  group.userData.conceptualPickables = modelPickables(conceptualModel);
  group.userData.realisticPickables = modelPickables(realisticModel);
  const thermalWidth = uno ? UNO_BOARD.width : type === 'arduino_nano' ? 1.48 :
    ['npn', 'pnp', 'nmos', 'pmos', 'relay'].includes(type) ? 1.31 : 1.22;
  const thermalHeight = uno ? UNO_BOARD.height : type === 'arduino_nano' ? 1.34 :
    ['npn', 'pnp', 'nmos', 'pmos', 'relay'].includes(type) ? 1.23 : 0.92;
  const thermalOverlay = new THREE.Mesh(
    new RoundedBoxGeometry(thermalWidth, thermalHeight, 0.88, 3, 0.13),
    new THREE.MeshBasicMaterial({ color: 0x4e9fc8, transparent: true,
      opacity: 0.13, depthWrite: false, depthTest: true,
      side: THREE.DoubleSide, blending: THREE.AdditiveBlending }),
  );
  thermalOverlay.position.z = 0.48;
  thermalOverlay.visible = false;
  thermalOverlay.renderOrder = 10;
  group.add(thermalOverlay);
  group.userData.thermalOverlay = thermalOverlay;
  const thermalHalo = new THREE.Mesh(new THREE.CircleGeometry(
    uno ? 2.90 : type === 'arduino_nano' ? 0.90 : 0.72, 36),
  new THREE.MeshBasicMaterial({ color: 0xf39a53, transparent: true,
    opacity: 0.18, depthWrite: false, depthTest: true,
    blending: THREE.AdditiveBlending }));
  thermalHalo.position.z = 0.085;
  thermalHalo.visible = false;
  thermalHalo.renderOrder = 5;
  group.add(thermalHalo);
  group.userData.thermalHalo = thermalHalo;
  return group;
}

function wireGeometry(points, radius = 0.055) {
  if (points.length < 2) return new THREE.BufferGeometry();
  const start = points[0];
  const end = points.at(-1);
  const route = [
    new THREE.Vector3(start.x, start.y, PIN_Z),
    new THREE.Vector3(start.x, start.y, WIRE_Z),
    ...points.slice(1, -1).map((point) => new THREE.Vector3(point.x, point.y, WIRE_Z)),
    new THREE.Vector3(end.x, end.y, WIRE_Z),
    new THREE.Vector3(end.x, end.y, PIN_Z),
  ].filter((point, index, all) => index === 0 || point.distanceToSquared(all[index - 1]) > 1e-12);
  const geometries = [];
  const up = new THREE.Vector3(0, 1, 0);
  for (let index = 0; index < route.length - 1; index += 1) {
    const from = route[index];
    const to = route[index + 1];
    const direction = new THREE.Vector3().subVectors(to, from);
    const length = direction.length();
    if (length < ROUTE_EPSILON) continue;
    const segment = new THREE.CylinderGeometry(radius, radius, length, 8);
    segment.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, direction.normalize()));
    const center = new THREE.Vector3().addVectors(from, to).multiplyScalar(0.5);
    segment.translate(center.x, center.y, center.z);
    geometries.push(segment);
  }
  for (const bend of route.slice(1, -1)) {
    geometries.push(new THREE.SphereGeometry(radius, 8, 6)
      .translate(bend.x, bend.y, bend.z));
  }
  const merged = geometries.length ? mergeGeometries(geometries) : null;
  for (const geometry of geometries) geometry.dispose();
  return merged ?? new THREE.BufferGeometry();
}

function disposeContents(group) {
  const geometries = new Set();
  const materials = new Set();
  const textures = new Set();
  group.traverse((object) => {
    if (object.geometry) geometries.add(object.geometry);
    for (const material of object.material ?
      (Array.isArray(object.material) ? object.material : [object.material]) : []) {
      materials.add(material);
      if (material.map) textures.add(material.map);
    }
  });
  geometries.forEach((geometry) => geometry.dispose());
  textures.forEach((texture) => texture.dispose());
  materials.forEach((material) => material.dispose());
  group.clear();
}

/** Build an orbitable 3D board; input handling stays in the application controller. */
export function createEditorScene(container) {
  if (!container) throw new Error('The circuit viewport is missing.');
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-label', 'Editable 3D circuit board');
  container.appendChild(canvas);
  const context = canvas.getContext('webgl2', {
    antialias: true, alpha: false, depth: true,
    powerPreference: 'high-performance',
  });
  if (!context) {
    canvas.remove();
    throw new Error('WebGL 2 is unavailable. Enable hardware acceleration or update the GPU driver.');
  }
  const renderer = new THREE.WebGLRenderer({ canvas, context, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.setClearColor(0xeaf4f5, 1);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xeaf4f5);
  const camera = new THREE.PerspectiveCamera(44, 1, 0.1, 100);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.075;
  controls.minDistance = 2.2;
  controls.maxDistance = 40;
  controls.maxPolarAngle = Math.PI * 0.84;
  controls.target.set(0, 0, 0);

  scene.add(new THREE.HemisphereLight(0xe4f6ff, 0x6a6270, 2));
  const key = new THREE.DirectionalLight(0xffefd7, 3.1);
  key.position.set(-4, 7, 9);
  scene.add(key);
  const fill = new THREE.PointLight(0x93d7f0, 11, 19);
  fill.position.set(6, 3, 7);
  scene.add(fill);
  const rfVisuals = createRfVisuals(scene);

  const board = new THREE.Group();
  scene.add(board);
  const placementLayer = new THREE.Group();
  scene.add(placementLayer);
  let placementSource;
  function setPlacementPreview(part, point) {
    if (!part || !point) {
      placementLayer.visible = false;
      delete canvas.dataset.placementPreview;
      if (!part && placementSource) { disposeContents(placementLayer); placementSource = null; }
      return;
    }
    if (part !== placementSource) {
      disposeContents(placementLayer);
      placementSource = part;
      const ghost = physicalComponentModel(part, false);
      sizeSimulationPackage(ghost, part, definitionFor(part.type));
      ghost.traverse((object) => {
        if (!object.material) return;
        for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
          material.transparent = true;
          material.opacity *= .52;
          material.depthWrite = false;
        }
      });
      placementLayer.add(ghost);
    }
    placementLayer.rotation.z = (part.rotation || 0) * Math.PI / 180;
    placementLayer.position.set(point.x, point.y, 0);
    placementLayer.visible = true;
    canvas.dataset.placementPreview = part.type;
  }
  let boardExtent = { ...DEFAULT_BOARD_EXTENT };
  const boardBounds = editableBoundsForExtent(boardExtent);

  function rebuildBoard() {
    disposeContents(board);
    const width = boardExtent.maxX - boardExtent.minX;
    const height = boardExtent.maxY - boardExtent.minY;
    const centerX = (boardExtent.minX + boardExtent.maxX) / 2;
    const centerY = (boardExtent.minY + boardExtent.maxY) / 2;
    box(board, width + 0.2, height + 0.2, 0.24,
      centerX, centerY, -0.69,
      makeMaterial(workspaceColor('sim-rim', COLORS.boardRim), { metalness: 0.7, roughness: 0.33 }), 0.28);
    box(board, width, height, 0.18,
      centerX, centerY, -0.54,
      makeMaterial(workspaceColor('sim-board', COLORS.board), { metalness: 0.12, roughness: 0.83 }), 0.25);
    const lines = [];
    const step = WORKSPACE_GRID_STEP;
    const firstX = Math.ceil((boardExtent.minX + 0.5) / step) * step;
    const firstY = Math.ceil((boardExtent.minY + 0.5) / step) * step;
    for (let x = firstX; x <= boardExtent.maxX - 0.5; x += step) {
      lines.push(x, boardExtent.minY + 0.5, -0.444,
        x, boardExtent.maxY - 0.5, -0.444);
    }
    for (let y = firstY; y <= boardExtent.maxY - 0.5; y += step) {
      lines.push(boardExtent.minX + 0.5, y, -0.444,
        boardExtent.maxX - 0.5, y, -0.444);
    }
    const gridGeometry = new THREE.BufferGeometry();
    gridGeometry.setAttribute('position', new THREE.Float32BufferAttribute(lines, 3));
    board.add(new THREE.LineSegments(gridGeometry,
      new THREE.LineBasicMaterial({ color: workspaceColor('sim-grid', COLORS.grid), transparent: true, opacity: 0.3 })));
  }
  rebuildBoard();

  const dynamic = new THREE.Group();
  scene.add(dynamic);
  const scatteringClock = { value: 0 };
  const electronFlow = createElectronFlowOverlay(scene, scatteringClock);
  const componentFlow = createComponentFlowOverlay(scene, scatteringClock);
  const signalPulses = createSignalPulseOverlay(scene);
  const carrierNetwork = createCarrierNetwork();
  const carrierCloud = createCarrierCloud(scene, scatteringClock);
  electronFlow.setBoardDriftVisible(false);
  componentFlow.setBoardDriftVisible(false);
  let flowEnabled = true;
  let flowView = 'signal';
  let flowSpeed = signalPreviewSpeed();
  const electronMicroscope = createElectronMicroscopeSample(scatteringClock);
  electronMicroscope.group.visible = false;
  scene.add(electronMicroscope.group);
  const wirePreview = new THREE.Group();
  scene.add(wirePreview);
  const magneticField = createMagneticFieldOverlay(scene, {
    routeWire: getWireWorldPolyline,
    getPinPosition: getPinWorldPosition,
    camera,
    target: controls.target,
  });
  const raycaster = new THREE.Raycaster();
  const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -0.2);
  const pointer = new THREE.Vector2();
  const intersection = new THREE.Vector3();
  const componentObjects = new Map();
  const wireObjects = new Map();
  const pinPickables = [];
  const bodyPickables = [];
  const wirePickables = [];
  let realisticComponentsEnabled = false;
  let electronDensityEnabled = true;
  let electronFlowTarget = null;
  let electronMicroscopeEnabled = false;
  let electronMicroscopeTarget = null;
  let wireCrossSectionMm2 = 1;
  const physicalWireRadius = () => Math.sqrt(wireCrossSectionMm2 / Math.PI) / 10;
  let circuitDocument = { components: [], wires: [] };
  let selection = null;
  let resistorFocusId = null;
  let inspectedGroup = null;
  let componentEffect = null;
  let particleSizeScale = DEFAULT_PARTICLE_SIZE_SCALE;
  let hover = null;
  let analysis = null;
  let thermalState = null;
  let thermalEnabled = false;
  let viewportWidth = 0;
  let viewportHeight = 0;
  let fitDistance = 22;

  function updateCameraFit() {
    const vfov = camera.fov * Math.PI / 180 / 2;
    const hfov = Math.atan(Math.tan(vfov) * camera.aspect);
    const halfHeight = (boardExtent.maxY - boardExtent.minY) / 2;
    const halfWidth = (boardExtent.maxX - boardExtent.minX) / 2;
    fitDistance = Math.max(14, (halfHeight + 0.75) / Math.tan(vfov),
      (halfWidth + 0.8) / Math.tan(hfov)) + 1.5;
    controls.maxDistance = Math.max(40, fitDistance * 2.5);
    camera.far = Math.max(100, fitDistance * 4);
    camera.updateProjectionMatrix();
  }

  function resize() {
    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    if (width === viewportWidth && height === viewportHeight) return;
    viewportWidth = width;
    viewportHeight = height;
    camera.aspect = width / height;
    updateCameraFit();
    resetView();
    renderer.setSize(width, height, false);
  }
  resize();
  const observer = new ResizeObserver(resize);
  observer.observe(container);

  function cast(clientX, clientY) {
    scene.updateMatrixWorld(true);
    const rect = canvas.getBoundingClientRect();
    pointer.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    raycaster.setFromCamera(pointer, camera);
  }

  function getWorldPoint(clientX, clientY) {
    cast(clientX, clientY);
    if (!raycaster.ray.intersectPlane(plane, intersection)) return null;
    return { x: intersection.x, y: intersection.y };
  }

  function hitTest(clientX, clientY) {
    cast(clientX, clientY);
    for (const collection of [pinPickables, bodyPickables, wirePickables]) {
      const hits = raycaster.intersectObjects(collection, false);
      if (hits.length) return { ...hits[0].object.userData };
    }
    return null;
  }

  function applySelection() {
    const nextGroup = selection?.kind === 'component'
      ? componentObjects.get(selection.componentId) ?? null : null;
    const inspectionChanged = nextGroup !== inspectedGroup;
    if (inspectionChanged) {
      componentEffect?.dispose();
      inspectedGroup = nextGroup;
      componentEffect = nextGroup ? createComponentEffect(nextGroup.userData.component) : null;
      if (componentEffect) nextGroup.add(componentEffect.group);
      componentFlow.setFocusComponent(nextGroup?.userData.component.id ?? null);
    }
    const nextResistorFocus = selection?.kind === 'component' &&
      componentObjects.get(selection.componentId)?.userData.type === 'resistor'
      ? selection.componentId : null;
    if (nextResistorFocus !== resistorFocusId) {
      resistorFocusId = nextResistorFocus;
      componentFlow.setFocusResistor(resistorFocusId);
    }
    if (inspectionChanged) syncComponentModels();
    componentObjects.forEach((group, id) => {
      group.userData.selectionRing.visible = selection?.kind === 'component' &&
        selection.componentId === id || selection?.kind === 'pin' &&
        selection.componentId === id;
      for (const child of group.children) {
        if (child.userData.kind !== 'pin') continue;
        const active = selection?.kind === 'pin' && selection.componentId === id &&
          selection.pin === child.userData.pin;
        const hovered = hover?.kind === 'pin' && hover.componentId === id &&
          hover.pin === child.userData.pin;
        child.scale.setScalar(active ? 1.24 : hovered ? 1.14 : 1);
        child.material.color.setHex(active ? 0xf3db9c : hovered ? 0xe7d2aa : 0xb9a584);
        child.material.emissiveIntensity = active ? .55 : hovered ? .35 : .16;
      }
    });
    wireObjects.forEach((wire, id) => {
      const selected = selection?.kind === 'wire' && selection.wireId === id;
      const current = Math.abs(Number(analysis?.wireCurrents?.[id]) || 0);
      wire.visible.material.color.set(selected ? 0x147f98 : workspaceColor('sim-wire', COLORS.copper));
      wire.visible.material.emissive.setHex(selected ? 0x4ec0df : COLORS.copperGlow);
      wire.visible.material.emissiveIntensity = selected ? 0.72 :
        0.12 + 0.75 * Math.min(1, Math.sqrt(current / 0.25));
    });
    applyThermalView();
  }

  function applyThermalView() {
    const ambientC = Number(thermalState?.ambientC) || 22;
    componentObjects.forEach((group, id) => {
      const overlay = group.userData.thermalOverlay;
      const halo = group.userData.thermalHalo;
      if (!overlay) return;
      overlay.visible = thermalEnabled;
      if (halo) halo.visible = false;
      if (!thermalEnabled) return;
      const temperatureC = Number(thermalState?.components?.[id]?.temperatureC ?? ambientC);
      const color = thermalColorHex(temperatureC);
      overlay.material.color.setHex(color);
      overlay.material.opacity = 0.12 + 0.15 *
        Math.min(1, Math.max(0, (temperatureC - ambientC) / 100));
      if (halo && temperatureC > ambientC + 3) {
        halo.visible = true;
        halo.material.color.setHex(color);
        halo.material.opacity = 0.12 + 0.24 *
          Math.min(1, (temperatureC - ambientC) / 90);
      }
    });
    wireObjects.forEach((wire, id) => {
      if (!thermalEnabled) {
        wire.density.material.color.setHex(0x168e99);
        return;
      }
      const selected = selection?.kind === 'wire' && selection.wireId === id;
      const temperatureC = Number(thermalState?.wires?.[id]?.temperatureC ?? ambientC);
      const color = selected ? 0x147f98 : thermalColorHex(temperatureC);
      wire.visible.material.color.setHex(color);
      wire.visible.material.emissive.setHex(color);
      wire.visible.material.emissiveIntensity = selected ? 0.72 : 0.24;
      wire.density.material.color.setHex(selected ? 0x147f98 : color);
    });
  }

  function setThermal(next, enabled = thermalEnabled) {
    thermalState = next;
    thermalEnabled = Boolean(enabled);
    if (thermalEnabled) applyThermalView();
    else {
      componentObjects.forEach((group) => {
        if (group.userData.thermalOverlay) group.userData.thermalOverlay.visible = false;
        if (group.userData.thermalHalo) group.userData.thermalHalo.visible = false;
      });
      applySelection();
    }
  }

  function setSelection(next) {
    selection = next ?? null;
    applySelection();
  }

  function setHover(next) {
    hover = next ?? null;
    applySelection();
  }

  function syncComponentModels() {
    bodyPickables.length = 0;
    for (const [id, group] of componentObjects) {
      const cutaway = !realisticComponentsEnabled ||
        (group === inspectedGroup && !getComponentDefinition(group.userData.type)?.hardware);
      group.userData.conceptualModel.visible = cutaway;
      group.userData.realisticModel.visible = !cutaway;
      if (group.userData.packageLeads) group.userData.packageLeads.visible = !cutaway;
      if (group.userData.packageShadow) group.userData.packageShadow.visible = !cutaway;
      bodyPickables.push(...(cutaway ?
        group.userData.conceptualPickables : group.userData.realisticPickables));
    }
  }

  function setRealisticComponentsEnabled(enabled) {
    realisticComponentsEnabled = Boolean(enabled);
    syncComponentModels();
  }

  function syncElectronDensity() {
    for (const wire of wireObjects.values()) {
      wire.density.visible = electronDensityEnabled;
      // The metal shell is translucent only while its continuous interior is
      // displayed. A conductor contains an enormous population of conduction
      // electrons even at zero current; this geometry represents their density,
      // never individual particles or a moving signal front.
      if (wire.visible.material.transparent !== electronDensityEnabled) {
        wire.visible.material.transparent = electronDensityEnabled;
        wire.visible.material.needsUpdate = true;
      }
      wire.visible.material.opacity = electronDensityEnabled ? 0.22 : 1;
      wire.visible.material.depthWrite = !electronDensityEnabled;
    }
  }

  function setElectronDensityEnabled(enabled) {
    const next = Boolean(enabled);
    if (next === electronDensityEnabled) return;
    electronDensityEnabled = next;
    syncElectronDensity();
  }

  function setElectronFlowEnabled(enabled) {
    flowEnabled = Boolean(enabled);
    electronFlow.setEnabled(enabled);
    componentFlow.setEnabled(enabled);
    for (const group of componentObjects.values()) {
      const charge = group.userData.capacitorCharge;
      if (charge) charge.group.visible = flowEnabled;
    }
  }

  function setFlowView(mode, effectivePermittivity) {
    if (mode !== flowView) carrierNetwork.reset();
    flowView = mode;
    flowSpeed = signalPreviewSpeed(effectivePermittivity);
  }

  function setElectronChargeColorEnabled(enabled) {
    electronFlow.setChargeColorEnabled(enabled);
    componentFlow.setChargeColorEnabled(enabled);
  }

  function setParticleSizeScale(value) {
    const wireResult = electronFlow.setParticleSizeScale(value);
    if (!wireResult) return false;
    componentFlow.setParticleSizeScale(value);
    signalPulses.setSizeScale(value);
    carrierCloud.setSizeScale(value);
    electronMicroscope.setParticleSizeScale(value);
    particleSizeScale = value;
    for (const group of componentObjects.values()) group.userData.capacitorCharge?.setSize(value);
    return true;
  }

  function getElectronFlowSummary() {
    const plateCharge = flowEnabled ? inspectedGroup?.userData.capacitorCharge : null;
    return { ...electronFlow.summary(), componentFlow: componentFlow.summary(),
      capacitorSurfaceMarkers: plateCharge?.settledCount ?? 0,
      capacitorNegativePlate: plateCharge?.negativePlate ?? '',
      connectedMarkerCount: flowEnabled ? carrierNetwork.markerCount : 0,
      terminalHandoffs: carrierNetwork.terminalHandoffs };
  }

  function advanceElectronFlow(modelSeconds, stepAnalysis = analysis) {
    if (stepAnalysis) {
      electronFlow.setAnalysis(stepAnalysis);
      componentFlow.setAnalysis(stepAnalysis);
    }
    const signalTravel = modelSeconds * flowSpeed;
    electronFlow.advance(modelSeconds, signalTravel);
    componentFlow.advance(modelSeconds, signalTravel);
  }

  function resetElectronFlow() {
    electronFlow.resetMotion();
    componentFlow.resetMotion();
    carrierNetwork.reset();
  }

  /** Put the enlarged finite sample above a straight stretch of its conductor. */
  function microscopeAnchor(wireId) {
    const wire = (circuitDocument.wires ?? []).find((item) => item.id === wireId);
    if (!wire) return null;
    const points = getWireWorldPolyline(wire, circuitDocument);
    let longest = 0;
    let anchor = null;
    for (let index = 1; index < points.length; index += 1) {
      const start = points[index - 1];
      const end = points[index];
      const length = Math.hypot(end.x - start.x, end.y - start.y);
      if (length <= longest) continue;
      longest = length;
      anchor = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
    }
    return anchor;
  }

  function syncElectronMicroscope() {
    const anchor = electronMicroscopeTarget && microscopeAnchor(electronMicroscopeTarget);
    electronMicroscope.group.visible = Boolean(electronMicroscopeEnabled && anchor);
    if (anchor) electronMicroscope.group.position.set(anchor.x, anchor.y + 0.65, 1.46);
    return electronMicroscope.group.visible;
  }

  function syncElectronFlowTarget() {
    const anchor = electronFlowTarget && microscopeAnchor(electronFlowTarget);
    return electronFlow.setTargetWire(anchor ? electronFlowTarget : null, anchor);
  }

  function setElectronFlowTarget(wireId) {
    electronFlowTarget = typeof wireId === 'string' &&
      (circuitDocument.wires ?? []).some((wire) => wire.id === wireId) ? wireId : null;
    return syncElectronFlowTarget();
  }

  function setElectronMicroscopeEnabled(enabled) {
    electronMicroscopeEnabled = Boolean(enabled);
    return syncElectronMicroscope();
  }

  function setElectronMicroscopeTarget(wireId) {
    electronMicroscopeTarget = typeof wireId === 'string' &&
      (circuitDocument.wires ?? []).some((wire) => wire.id === wireId) ? wireId : null;
    return syncElectronMicroscope();
  }

  function getElectronMicroscopeSummary() {
    if (!electronMicroscope.group.visible) return null;
    return { wireId: electronMicroscopeTarget, ...electronMicroscope.summary };
  }

  function setWireCrossSectionMm2(value) {
    const next = Number(value);
    if (!Number.isFinite(next) || next <= 0 || next > 100) return false;
    if (next === wireCrossSectionMm2) return true;
    wireCrossSectionMm2 = next;
    electronFlow.setAreaMm2(next);
    for (const wire of wireObjects.values()) {
      wire.visible.geometry.dispose();
      wire.density.geometry.dispose();
      const radius = physicalWireRadius();
      wire.visible.geometry = wireGeometry(wire.points, radius);
      wire.density.geometry = wireGeometry(wire.points, radius * 0.87);
    }
    return true;
  }

  function setDocument(next) {
    circuitDocument = next ?? { components: [], wires: [] };
    const nextExtent = boardExtentForDocument(circuitDocument);
    if (Object.keys(nextExtent).some((key) => nextExtent[key] !== boardExtent[key])) {
      boardExtent = nextExtent;
      Object.assign(boardBounds, editableBoundsForExtent(boardExtent));
      rebuildBoard();
      updateCameraFit();
      resetView();
    }
    magneticField.setDocument(circuitDocument);
    componentEffect?.dispose();
    componentEffect = null;
    inspectedGroup = null;
    componentFlow.setFocusComponent(null);
    disposeContents(dynamic);
    disposeContents(placementLayer);
    componentObjects.clear();
    wireObjects.clear();
    pinPickables.length = 0;
    bodyPickables.length = 0;
    wirePickables.length = 0;
    const componentLookup = new Map((circuitDocument.components ?? []).map((item) => [item.id, item]));

    for (const wire of circuitDocument.wires ?? []) {
      const points = getWireWorldPolyline(wire, componentLookup);
      if (points.length < 2) continue;
      const radius = physicalWireRadius();
      const geometry = wireGeometry(points, radius);
      const material = makeMaterial(workspaceColor('sim-wire', COLORS.copper), {
        metalness: 0.8, roughness: 0.24,
        emissive: COLORS.copperGlow, emissiveIntensity: 0.28,
      });
      const visible = new THREE.Mesh(geometry, material);
      visible.renderOrder = 4;
      dynamic.add(visible);
      const density = new THREE.Mesh(wireGeometry(points, radius * 0.87),
        new THREE.MeshBasicMaterial({ color: 0x168e99, transparent: true,
          opacity: 0.92, depthWrite: false, toneMapped: false }));
      density.name = 'Continuous conduction-electron density';
      density.renderOrder = 3;
      dynamic.add(density);
      const pick = new THREE.Mesh(wireGeometry(points, 0.19),
        new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }));
      pick.userData = { kind: 'wire', wireId: wire.id };
      dynamic.add(pick);
      wirePickables.push(pick);
      wireObjects.set(wire.id, { visible, density, pick, points, source: wire });
    }
    electronFlow.setDocument([...wireObjects].map(([id, wire]) => ({
      id,
      points: wire.points,
      from: wire.source.from,
      to: wire.source.to,
      capacitors: [...new Map([wire.source.from, wire.source.to]
        .map((pin) => componentLookup.get(pin.componentId))
        .filter((component) => component?.type === 'capacitor')
        .map((component) => [component.id, {
          id: component.id,
          capacitanceF: Number(component.params?.capacitance) ||
            definitionFor('capacitor').defaults.capacitance,
        }])).values()],
    })));
    componentFlow.setDocument(circuitDocument);

    for (const component of circuitDocument.components ?? []) {
      const group = modelFor(component);
      const charge = group.userData.capacitorCharge;
      if (charge) {
        charge.setSize(particleSizeScale);
        charge.group.visible = flowEnabled;
      }
      dynamic.add(group);
      componentObjects.set(component.id, group);
      for (const child of group.children) {
        if (child.userData.kind === 'pin') pinPickables.push(child);
      }
    }
    syncComponentModels();
    syncElectronDensity();
    syncElectronMicroscope();
    syncElectronFlowTarget();
    applySelection();
    if (analysis) setAnalysis(analysis);
  }

  /** Rebuild one conductor while its route is being dragged. */
  function updateWire(wireId, nextDocument = null) {
    if (nextDocument) circuitDocument = nextDocument;
    const wireObject = wireObjects.get(wireId);
    const wire = (circuitDocument.wires ?? []).find((item) => item.id === wireId);
    if (!wireObject || !wire) return false;
    const points = getWireWorldPolyline(wire, circuitDocument);
    if (points.length < 2) return false;
    wireObject.visible.geometry.dispose();
    wireObject.density.geometry.dispose();
    wireObject.pick.geometry.dispose();
    const radius = physicalWireRadius();
    wireObject.visible.geometry = wireGeometry(points, radius);
    wireObject.density.geometry = wireGeometry(points, radius * 0.87);
    wireObject.pick.geometry = wireGeometry(points, 0.19);
    wireObject.points = points;
    wireObject.source = wire;
    electronFlow.updateWire(wireId, points);
    magneticField.setDocument(circuitDocument);
    if (wireId === electronMicroscopeTarget) syncElectronMicroscope();
    if (wireId === electronFlowTarget) syncElectronFlowTarget();
    return true;
  }

  /** Move one mesh and only regenerate conductors attached to its pins. */
  function moveComponent(componentId, x, y, nextDocument = null) {
    if (nextDocument) circuitDocument = nextDocument;
    const group = componentObjects.get(componentId);
    if (!group) return false;
    group.position.set(Number(x) || 0, Number(y) || 0, 0);
    const component = (circuitDocument.components ?? []).find((item) => item.id === componentId);
    if (component) {
      component.x = Number(x) || 0;
      component.y = Number(y) || 0;
      componentFlow.updateComponent(componentId, component);
    }
    for (const wire of circuitDocument.wires ?? []) {
      if (wire.from?.componentId !== componentId && wire.to?.componentId !== componentId) continue;
      updateWire(wire.id);
    }
    magneticField.setDocument(circuitDocument);
    return true;
  }

  function setAnalysis(next) {
    analysis = next;
    electronFlow.setAnalysis(next);
    componentFlow.setAnalysis(next);
    magneticField.setAnalysis(next);
    if (!analysis) return;
    const emitters = [];
    for (const [id, wire] of wireObjects) {
      const current = Math.abs(Number(analysis.wireCurrents?.[id]) || 0);
      wire.visible.material.emissiveIntensity =
        selection?.kind === 'wire' && selection.wireId === id ? 0.72 :
          0.12 + 0.75 * Math.min(1, Math.sqrt(current / 0.25));
    }
    for (const [id, group] of componentObjects) {
      const readout = analysis.componentReadouts?.[id];
      for (const model of [group.userData.hardwareInterior, group.userData.realisticModel]) {
        if (!model) continue;
        const { actuator, segmentMaterials, powerIndicator } = model.userData;
        if (actuator?.mode === 'knob') actuator.object.rotation.z = (.5 - (readout?.position ?? .5)) * 1.5 * Math.PI;
        if (actuator?.mode === 'button') actuator.object.position.z = actuator.restZ - (readout?.closed ? .11 : 0);
        for (const { pin, material } of segmentMaterials ?? []) material.emissiveIntensity = 2.4 * (readout?.segments?.[pin] ?? 0);
        if (powerIndicator) powerIndicator.emissiveIntensity =
          readout?.outputHigh ? .75 : readout?.heatPumpedAtZeroDelta > .01 ? .4 : readout?.powered && readout?.touched === undefined ? .17 : 0;
      }
      if (group.userData.relayArm) group.userData.relayArm.rotation.z = readout?.closed ? 0 : 0.64;
      if (group.userData.fuseLink) group.userData.fuseLink.visible = readout?.closed !== false;
      const power = Math.abs(Number(readout?.power) || 0);
      const warmth = Math.min(1, Math.sqrt(power / 5));
      if (group.userData.heatMaterial) {
        group.userData.heatMaterial.emissiveIntensity = 0.05 + warmth * 0.8;
      }
      if (group.userData.ledMaterial) {
        const brightness = Math.max(0, Math.min(1, Number(readout?.brightness) || 0));
        group.userData.ledMaterial.emissiveIntensity =
          group.userData.type === 'rgb_led' ? 0 : 0.015 + 2.3 * Math.sqrt(brightness);
        if (group.userData.realisticModel.userData.ledDomeMaterial) {
          group.userData.realisticModel.userData.ledDomeMaterial.emissiveIntensity =
            0.015 + 1.8 * Math.sqrt(brightness);
        }
      }
      const lightEmission = group.userData.lightEmission;
      if (lightEmission) {
        let brightness = Math.max(0, Math.min(1, Number(readout?.brightness) || 0));
        if (group.userData.type === 'rgb_led') {
          const red = Math.max(0, Math.min(1, Number(readout?.redBrightness) || 0));
          const green = Math.max(0, Math.min(1, Number(readout?.greenBrightness) || 0));
          const blue = Math.max(0, Math.min(1, Number(readout?.blueBrightness) || 0));
          brightness = Math.max(red, green, blue);
          const exteriorDome = group.userData.realisticModel.userData.ledDomeMaterial;
          if (exteriorDome) {
            exteriorDome.emissive.setRGB(red, green, blue);
            exteriorDome.emissiveIntensity = 0.015 + 1.8 * Math.sqrt(brightness);
          }
          if (brightness > 0) {
            lightEmission.halo.material.color.setRGB(red / brightness,
              green / brightness, blue / brightness);
            lightEmission.light.color.copy(lightEmission.halo.material.color);
          }
        }
        lightEmission.brightness = brightness;
        lightEmission.halo.visible = brightness > 0.001;
        lightEmission.halo.material.opacity = 0.68 * Math.sqrt(brightness);
        lightEmission.light.visible = false;
        if (brightness > 0.01) emitters.push(lightEmission);
      }
      if (group.userData.motorWindingMaterial) {
        const current = Math.abs(Number(readout?.current) || 0);
        const strength = 1 - Math.exp(-current / 0.18);
        group.userData.motorWindingMaterial.emissiveIntensity = 0.03 + 0.92 * strength;
        group.userData.motorCurrentMaterial.opacity = 0.55 * strength;
        const angle = Number(readout?.angleRadians) || 0;
        if (group.userData.motorRotor) group.userData.motorRotor.rotation.x = angle;
        const exteriorRotor = group.userData.realisticModel.userData.rotor;
        if (exteriorRotor) exteriorRotor.rotation.x = angle;
      }
      if (group.userData.fieldMaterial) {
        const voltage = analysis.state?.capacitorVoltages?.[id] ?? 0;
        const voltageRate = (readout?.capacitiveCurrent ?? 0) / (readout?.capacitance ?? 1);
        group.userData.capacitorCharge.update(voltage, Math.abs(voltageRate) > 0.005);
        const charge = Math.min(1, Math.abs(voltage) / 12);
        group.userData.fieldMaterial.opacity = 0.04 + charge * 0.48;
        group.userData.fieldMaterial.emissiveIntensity = 0.1 + charge * 0.8;
      }
      if (group.userData.fieldRings) {
        const current = Math.abs(Number(readout?.current) || 0);
        const strength = Math.min(1, Math.sqrt(current / 0.25));
        for (const ring of group.userData.fieldRings) {
          ring.material.opacity = 0.025 + strength * 0.34;
        }
      }
      if (group.userData.activityMaterial) {
        const current = Math.abs(Number(readout?.current) || 0);
        const logic = Number(readout?.logic) || 0;
        const strength = Math.max(Math.min(1, Math.sqrt(current / 0.08)), logic * 0.75);
        group.userData.activityMaterial.emissiveIntensity = 0.08 + strength * 1.25;
        if (group.userData.activityMaterial.transparent) {
          group.userData.activityMaterial.opacity = 0.2 + strength * 0.5;
        }
      }
      if (group.userData.barrierMaterial) {
        const forward = Math.max(0, Number(readout?.current) || 0);
        group.userData.barrierMaterial.opacity = 0.34 -
          Math.min(0.23, Math.sqrt(forward / 0.02) * 0.23);
      }
      for (const die of group.userData.rgbMaterials || []) {
        const brightness = Math.min(1, Math.max(0,
          Number(readout?.[die.key]) || 0));
        die.material.emissiveIntensity = 0.05 + brightness * 2.5;
      }
      for (const indicator of group.userData.logicMaterials || []) {
        indicator.material.emissiveIntensity = readout?.powered &&
          readout?.[indicator.key] ? 2.0 : 0.06;
      }
      if (group.userData.servoHorn) {
        const degrees = Number(readout?.angleDegrees);
        group.userData.servoHorn.rotation.x = Number.isFinite(degrees) ?
          (degrees - 90) * Math.PI / 180 : 0;
        if (group.userData.realisticModel.userData.servoHorn) {
          group.userData.realisticModel.userData.servoHorn.rotation.z =
            Number.isFinite(degrees) ? (degrees - 90) * Math.PI / 180 : 0;
        }
      }
    }
    emitters.sort((a, b) => b.brightness - a.brightness);
    for (const source of emitters.slice(0, 8)) {
      source.light.visible = true;
      source.light.intensity = source.intensity * source.brightness;
    }
    applyThermalView();
  }

  function setWirePreview(from, to) {
    disposeContents(wirePreview);
    if (!from || !to) return;
    const points = getOrthogonalPreviewPolyline(from, to);
    const preview = new THREE.Mesh(wireGeometry(points, 0.04),
      new THREE.MeshBasicMaterial({ color: 0x85eaf8, transparent: true,
        opacity: 0.78, depthWrite: false }));
    preview.renderOrder = 15;
    wirePreview.add(preview);
  }

  function resetView() {
    const centerX = (boardExtent.minX + boardExtent.maxX) / 2;
    const centerY = (boardExtent.minY + boardExtent.maxY) / 2;
    controls.target.set(centerX, centerY, 0);
    camera.position.set(centerX + 2.4, centerY - 1.6, fitDistance);
    camera.up.set(0, 1, 0);
    camera.lookAt(controls.target);
    controls.update();
  }

  function focusComponent(componentId) {
    const component = (circuitDocument.components ?? []).find((part) => part.id === componentId);
    if (!component) return false;
    controls.target.set(Number(component.x) || 0, Number(component.y) || 0, 0.48);
    const uno = component.type === 'arduino_uno';
    camera.position.set(controls.target.x + 0.58, controls.target.y - 0.42,
      uno ? Math.max(12, 12 / camera.aspect) : Math.max(3.5, 3.5 / camera.aspect));
    camera.lookAt(controls.target);
    controls.update();
    return true;
  }

  function focusWire(wireId) {
    const anchor = microscopeAnchor(wireId);
    if (!anchor) return false;
    setElectronMicroscopeTarget(wireId);
    const microscopeVisible = electronMicroscope.group.visible;
    const flowVisible = electronFlow.lens.visible && electronFlowTarget === wireId;
    if (microscopeVisible && flowVisible) {
      controls.target.set(anchor.x + 0.95, anchor.y + 0.48, 1.1);
      camera.position.set(controls.target.x + 0.7, controls.target.y - 1.35,
        controls.target.z + 5.4);
      camera.lookAt(controls.target);
      controls.update();
      return true;
    }
    controls.target.set(anchor.x, anchor.y + (microscopeVisible ? 0.5 : 0),
      microscopeVisible ? 1.1 : WIRE_Z);
    camera.position.set(controls.target.x + (microscopeVisible ? 1.5 : 0.9),
      controls.target.y - (microscopeVisible ? 2.1 : 1.25),
      controls.target.z + (microscopeVisible ? 4.4 : 3.4));
    camera.lookAt(controls.target);
    controls.update();
    return true;
  }

  function render(modelSeconds = 0) {
    scatteringClock.value = scatteringTime(modelSeconds);
    if (componentEffect) {
      const id = inspectedGroup.userData.component.id;
      componentEffect.update(analysis?.componentReadouts?.[id], analysis, modelSeconds);
    }
    electronFlow.flush();
    componentFlow.flush();
    const showCloud = flowEnabled && flowView === 'carrier';
    if (showCloud) {
      const wireRoutes = electronFlow.carrierRoutes();
      carrierNetwork.update([...wireRoutes, ...componentFlow.carrierRoutes(wireRoutes)],
        modelSeconds, { areaMm2: wireCrossSectionMm2 });
    }
    carrierCloud.render(showCloud, carrierNetwork.draw);
    signalPulses.render(flowEnabled && flowView === 'signal', electronFlow.drawPulses, componentFlow.drawPulses);
    const chargeColors = electronFlow.summary().chargeColor;
    for (const wireColor of chargeColors.wires) {
      const wire = wireObjects.get(wireColor.wireId);
      if (!wire) continue;
      const key = chargeColors.enabled ? wireColor.colorHex : 'off';
      if (wire.density.userData.chargeColorKey === key) continue;
      wire.density.userData.chargeColorKey = key;
      wire.density.material.color.setHex(0x168e99);
      if (chargeColors.enabled) wire.density.material.color.lerp(new THREE.Color(wireColor.colorHex), 0.78);
    }
    if (electronMicroscope.group.visible) {
      const tint = chargeColors.wires.find((wire) =>
        wire.wireId === electronMicroscopeTarget)?.colorHex;
      electronMicroscope.setTint(tint);
    }
    controls.update();
    const now = performance.now();
    magneticField.update(now);
    rfVisuals.update(analysis?.rf, componentObjects, now);
    renderer.render(scene, camera);
  }

  function dispose() {
    observer.disconnect();
    controls.dispose();
    disposeContents(wirePreview);
    magneticField.dispose();
    rfVisuals.dispose();
    electronFlow.dispose();
    componentFlow.dispose();
    signalPulses.dispose();
    carrierCloud.dispose();
    electronMicroscope.dispose();
    componentEffect?.dispose();
    scene.remove(electronMicroscope.group);
    disposeContents(dynamic);
    disposeContents(board);
    renderer.dispose();
    canvas.remove();
  }

  return {
    scene, camera, renderer, controls, canvas, render, resize, resetView,
    refreshColors() {
      scene.background.set(workspaceColor('sim-background', 0xeaf4f5));
      rebuildBoard();
      applySelection();
    },
    focusComponent, focusWire,
    setDocument, moveComponent, updateWire, setAnalysis, setThermal,
    setRealisticComponentsEnabled,
    setElectronDensityEnabled,
    setElectronFlowEnabled, setElectronChargeColorEnabled, setFlowView,
    getSignalWires: () => flowEnabled && flowView === 'signal' ? electronFlow.signalWires() : [],
    setParticleSizeScale,
    setElectronFlowTarget,
    getElectronFlowSummary, advanceElectronFlow, resetElectronFlow,
    getWireDisplacementMeters: electronFlow.displacementFor,
    getMotionSnapshot: () => ({ wires: electronFlow.motionSnapshot(), parts: componentFlow.motionSnapshot() }),
    applyMotionSnapshot(snapshot) {
      electronFlow.applyMotionSnapshot(snapshot.wires);
      componentFlow.applyMotionSnapshot(snapshot.parts);
    },
    setElectronMicroscopeEnabled, setElectronMicroscopeTarget,
    getElectronMicroscopeSummary,
    setWireCrossSectionMm2,
    setMagneticFieldEnabled: magneticField.setEnabled,
    getMagneticFieldSummary: magneticField.summary,
    setSelection, setHover, setWirePreview, setPlacementPreview,
    getWorldPoint, hitTest, dispose,
    boardBounds,
  };
}
