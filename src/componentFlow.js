import * as THREE from 'three';
import { getComponentDefinition } from './componentCatalog.js';
import { electronDriftMetersPerSecond } from './electronPhysics.js';
import { DEFAULT_METERS_PER_UNIT } from './timePhysics.js';
import { attachElectronScattering } from './electronScattering.js';
import { usePointSizeAttribute } from './pointSize.js';
import { advancePulseOffset, forEachPulse, pulsePitch, SIGNAL_VISIBLE_CURRENT_A } from './signalFlow.js';
import { UNO_ALIASES } from './arduinoUno.js';
import { DEFAULT_PARTICLE_SIZE_SCALE, opacityForParticleSize,
  validParticleSizeScale } from './particleSize.js';

// These are grouped carrier markers along the solver's component branches.
// Interior materials and cross sections are unknown. Use a nominal copper
// conductor to estimate drift along the represented paths.
export const MAX_COMPONENT_FLOW_MARKERS = 25_000;
export const COMPONENT_FLOW_MARKERS_PER_UNIT = 280;
export const RESISTOR_FOCUS_MARKERS = 30;
export const RESISTOR_FOCUS_POINT_SIZE = 0.095;
const COMPONENT_POINT_SIZE = 0.026;
export const INTERIOR_POINT_SCALE = 2.8;
const MIN_MARKERS_PER_PATH = 8;
const PIN_Z = 0.55;
const EPSILON = 1e-9;
const NEUTRAL = [0.42, 0.96, 1];
const POSITIVE = [1, 0.64, 0.20];
const NEGATIVE = [0.82, 0.46, 1];
const DISCHARGING = [0.30, 0.72, 1];
const HOLES = [1, 0.48, 0.2];

const SOURCE_TERMINALS = new Set([
  'vsource', 'acsource', 'battery', 'isource', 'logic_input', 'clock', 'ground',
  'thermocouple', 'solar_cell',
]);
const LOGIC_TERMINALS = new Set([
  'and', 'or', 'not', 'nand', 'nor', 'xor', 'xnor', 'comparator', 'opamp',
]);
const JUNCTIONS = new Set([
  'diode', 'schottky', 'zener', 'led', 'photodiode', 'rgb_led',
]);
const CONTACTS = new Set(['switch', 'pushbutton', 'fuse']);

const point = (x, y, z = 0.64) => ({ x, y, z });
const wrap = (value, length) => ((value % length) + length) % length;

function pinPosition(component, pinId) {
  const pin = getComponentDefinition(component.type)?.pins.find((item) => item.id === pinId);
  return pin ? point(pin.x, pin.y, PIN_Z) : null;
}

function terminalStub(component, pinId, reach = 0.34) {
  const pin = pinPosition(component, pinId);
  if (!pin) return null;
  return [pin, point(pin.x * reach, pin.y * reach, 0.64)];
}

function simplePath(component, fromPin, toPin) {
  const from = pinPosition(component, fromPin);
  const to = pinPosition(component, toPin);
  if (!from || !to) return null;
  const mx = (from.x + to.x) / 2;
  const my = (from.y + to.y) / 2;
  return [from, point(from.x * 0.55 + mx * 0.45,
    from.y * 0.55 + my * 0.45), point(mx, my),
  point(to.x * 0.55 + mx * 0.45, to.y * 0.55 + my * 0.45), to];
}

function reverseIfNeeded(points, fromPin, nominalFrom) {
  return fromPin === nominalFrom ? points : [...points].reverse();
}

function coilPath(component) {
  const vertices = [pinPosition(component, 'a'), point(-0.48, 0, 0.51)];
  for (let index = 0; index <= 100; index += 1) {
    const t = index / 100;
    const angle = t * Math.PI * 8;
    vertices.push(point(-0.48 + t * 0.96,
      Math.cos(angle) * 0.18, 0.51 + Math.sin(angle) * 0.18));
  }
  vertices.push(point(0.48, 0, 0.51), pinPosition(component, 'b'));
  return vertices;
}

/** A cutaway of a spiral resistive film, not a microscopic electron orbit. */
export function resistorSpiralPoints(component) {
  const vertices = [pinPosition(component, 'a'), point(-0.47, 0, 0.55)];
  const steps = 128;
  for (let index = 0; index <= steps; index += 1) {
    const t = index / steps;
    const angle = t * Math.PI * 8;
    vertices.push(point(-0.43 + t * 0.86,
      Math.sin(angle) * 0.15, 0.42 + Math.cos(angle) * 0.15));
  }
  vertices.push(point(0.47, 0, 0.55), pinPosition(component, 'b'));
  return vertices;
}

function motorPath(component) {
  const vertices = [pinPosition(component, 'a'), point(-0.34, 0, 0.51)];
  // A continuous cutaway trace follows the visible armature winding turns.
  for (let index = 0; index <= 96; index += 1) {
    const t = index / 96;
    const angle = t * Math.PI * 6;
    vertices.push(point(-0.25 + t * 0.5,
      Math.sin(angle) * 0.29, 0.51 + Math.cos(angle) * 0.29));
  }
  vertices.push(point(0.34, 0, 0.51), pinPosition(component, 'b'));
  return vertices;
}

function relayCoilPath(component) {
  const vertices = [pinPosition(component, 'coilA'), point(-0.25, 0.35, 0.53)];
  for (let index = 0; index <= 72; index += 1) {
    const t = index / 72;
    const angle = t * Math.PI * 6;
    vertices.push(point(-0.25 + Math.sin(angle) * 0.14,
      0.30 - t * 0.60, 0.53 + Math.cos(angle) * 0.14));
  }
  vertices.push(point(-0.25, -0.35, 0.53), pinPosition(component, 'coilB'));
  return vertices;
}

function branchPieces(component, branch, readout) {
  const { fromPin, toPin } = branch;
  const from = pinPosition(component, fromPin);
  const to = pinPosition(component, toPin);
  if (!from || !to) return [];
  const type = getComponentDefinition(component.type)?.visualModel ?? component.type;
  const add = (points, suffix, kind, voltageFrom = fromPin, voltageTo = toPin) =>
    ({ points, suffix, kind, voltageFrom, voltageTo });

  if (type === 'spdt_switch' && toPin !== (readout?.toB ? 'b' : 'a')) {
    return [
      add([from, point(from.x * 0.45, from.y * 0.45, 0.56)],
        'open-from', 'open-contact', fromPin, fromPin),
      add([point(to.x * 0.45, to.y * 0.45, 0.56), to],
        'open-to', 'open-contact', toPin, toPin),
    ];
  }
  if (type === 'spdt_switch') {
    return [add([from, point(-0.15, 0, 0.61),
      point(0.20, to.y * 0.64, 0.61), to], 'contact', 'closed-contact')];
  }

  if (type === 'capacitor') {
    // The solver branch current includes displacement current. No mobile
    // electron is drawn across the dielectric, even during charging.
    const left = point(from.x < to.x ? -0.225 : 0.225, 0, 0.48);
    const right = point(to.x > from.x ? 0.225 : -0.225, 0, 0.48);
    return [
      add([from, point(from.x * 0.72, from.y * 0.72, 0.48), left],
        'plate-from', 'capacitor-plate', fromPin, fromPin),
      add([right, point(to.x * 0.72, to.y * 0.72, 0.48), to],
        'plate-to', 'capacitor-plate', toPin, toPin),
    ];
  }

  if (CONTACTS.has(type) && !readout?.closed) {
    // Open contacts have only terminal metal. The finite open-state leakage
    // in the nodal model is not depicted as a crossing carrier path.
    return [
      add([from, point(from.x * 0.38, from.y * 0.38, 0.56)],
        'open-from', 'open-contact', fromPin, fromPin),
      add([point(to.x * 0.38, to.y * 0.38, 0.56), to],
        'open-to', 'open-contact', toPin, toPin),
    ];
  }

  if (type === 'relay' && fromPin.startsWith('contact') && !readout?.closed) {
    return [
      add([from, point(0.38, from.y * 0.50, 0.60)],
        'open-from', 'open-contact', fromPin, fromPin),
      add([point(0.38, to.y * 0.50, 0.60), to],
        'open-to', 'open-contact', toPin, toPin),
    ];
  }

  if (type === 'nmos' || type === 'pmos') {
    if (fromPin === 'g' || toPin === 'g') {
      // The insulated MOS gate has no conductor to the channel. The solver's
      // tiny leakage branch stays as two independent terminal traces.
      return [
        add([from, point(from.x * 0.56, from.y * 0.56, 0.63)],
          'gate-from', 'insulated-gate', fromPin, fromPin),
        add([point(to.x * 0.56, to.y * 0.56, 0.63), to],
          'gate-to', 'insulated-gate', toPin, toPin),
      ];
    }
    const bodyDiode = fromPin !== (type === 'nmos' ? 'd' : 's');
    if (bodyDiode) return [
      add([from, point(0.52, from.y * 0.53, 0.76), point(0.52, Math.sign(from.y) * 0.10, 0.76)],
        'body-from', 'body-diode', fromPin, fromPin),
      add([point(0.52, Math.sign(to.y) * 0.10, 0.76), point(0.52, to.y * 0.53, 0.76), to],
        'body-to', 'body-diode', toPin, toPin),
      add([point(0.52, Math.sign(from.y) * 0.10, 0.76), point(0.52, Math.sign(to.y) * 0.10, 0.76)],
        'body-junction', 'semiconductor-junction'),
    ];
    const channel = [from, point(0.29, from.y * 0.45, 0.77),
      point(0.29, to.y * 0.45, 0.77), to];
    return type === 'pmos' ? [
      add(channel.slice(0, 2), 'metal-from', 'junction-side', fromPin, fromPin),
      add(channel.slice(1, 3), 'hole-channel', 'hole-channel'),
      add(channel.slice(2), 'metal-to', 'junction-side', toPin, toPin),
    ] : [add(channel, 'channel', 'transistor-channel')];
  }

  if (type === 'npn' || type === 'pnp') {
    const base = fromPin === 'b' || toPin === 'b';
    if (base) {
      // Junction carriers recombine or are injected here; the markers do not
      // imply the same metal electron traverses a base-emitter junction.
      return [
        add([from, point(from.x * 0.55, from.y * 0.55, 0.64)],
          'junction-from', 'junction-side', fromPin, fromPin),
        add([point(to.x * 0.55, to.y * 0.55, 0.64), to],
          'junction-to', 'junction-side', toPin, toPin),
      ];
    }
    if (type === 'pnp') {
      // Hole transport dominates a PNP's active region. Show electron drift
      // in its metal leads without claiming a through-body electron route.
      return [
        add([from, point(0.29, from.y * 0.48, 0.72)], 'lead-from', 'junction-side', fromPin, fromPin),
        add([point(0.29, from.y * 0.48, 0.72), point(0.29, to.y * 0.48, 0.72)],
          'hole-channel', 'hole-channel'),
        add([point(0.29, to.y * 0.48, 0.72), to], 'lead-to', 'junction-side', toPin, toPin),
      ];
    }
    return [add([from, point(0.38, from.y * 0.55, 0.64),
      point(0.38, 0, 0.64), point(0.38, to.y * 0.55, 0.64), to],
    'channel', 'transistor-channel')];
  }

  if (JUNCTIONS.has(type)) {
    const channelY = type === 'rgb_led' ? from.y * 0.58 : 0;
    const junctionX = type === 'rgb_led' ? 0.03 : 0;
    const before = point(junctionX - 0.17, channelY, 0.62);
    const after = point(junctionX + 0.17, channelY, 0.62);
    const firstPoints = from.x < to.x
      ? [from, point(-0.38, channelY, 0.62), before]
      : [from, point(0.38, channelY, 0.62), after];
    const secondPoints = from.x < to.x
      ? [after, point(0.38, channelY, 0.62), to]
      : [before, point(-0.38, channelY, 0.62), to];
    return [
      add(firstPoints, 'junction-from', 'junction-side', fromPin, fromPin),
      add(secondPoints, 'junction-to', 'junction-side', toPin, toPin),
      add([firstPoints.at(-1), secondPoints[0]], 'junction', 'semiconductor-junction'),
    ];
  }

  if (type === 'bridge_rectifier') {
    const row = (fromPin.startsWith('ac') ? from.y : to.y) > 0 ? 0.20 : -0.20;
    const x = toPin === 'p' ? 0.24 : -0.24;
    const offset = Math.sign(to.x - from.x) * 0.08;
    return [
      add([from, point(x - offset, row, 0.79)], 'bridge-in', 'junction-side', fromPin, fromPin),
      add([point(x + offset, row, 0.79), to], 'bridge-out', 'junction-side', toPin, toPin),
      add([point(x - offset, row, 0.79), point(x + offset, row, 0.79)],
        'bridge-junction', 'semiconductor-junction'),
    ];
  }

  if (type === 'inductor') return [add(reverseIfNeeded(coilPath(component), fromPin, 'a'),
    'winding', 'winding')];
  if (type === 'dc_motor') return [add(reverseIfNeeded(motorPath(component), fromPin, 'a'),
    'winding', 'motor-winding')];
  if (type === 'relay' && fromPin.startsWith('coil')) {
    return [add(reverseIfNeeded(relayCoilPath(component), fromPin, 'coilA'),
      'winding', 'winding')];
  }
  if (type === 'relay') return [add([from, point(0.35, from.y * 0.65, 0.63),
    point(0.35, to.y * 0.65, 0.63), to], 'contact', 'closed-contact')];
  if (type === 'potentiometer') {
    const wiperX = 0.8 * (Math.max(0, Math.min(1, Number(component.params?.position) || 0)) - 0.5);
    const fromBody = fromPin === 'w' ? point(wiperX, 0, 0.67) :
      point(from.x * 0.65, 0, 0.67);
    const toBody = toPin === 'w' ? point(wiperX, 0, 0.67) :
      point(to.x * 0.65, 0, 0.67);
    return [add([from, fromBody, point((fromBody.x + toBody.x) / 2, 0, 0.67),
      toBody, to], 'strip', 'resistive-strip')];
  }
  if (type === 'lamp') {
    const filament = [pinPosition(component, 'a'), point(-0.20, 0, 0.70), point(-0.10, 0.12, 0.72),
      point(0, -0.12, 0.72), point(0.10, 0.12, 0.72),
      point(0.20, 0, 0.70), pinPosition(component, 'b')];
    return [add(reverseIfNeeded(filament, fromPin, 'a'), 'filament', 'filament')];
  }
  if (type === 'fuse') {
    const filament = [pinPosition(component, 'a'), point(-0.42, 0, 0.67),
      point(-0.14, 0.04, 0.67), point(0.14, -0.04, 0.67),
      point(0.42, 0, 0.67), pinPosition(component, 'b')];
    return [add(reverseIfNeeded(filament, fromPin, 'a'), 'filament', 'filament')];
  }
  if ((type === 'arduino_uno' || type === 'arduino_nano') &&
      [fromPin, toPin].some((pin) => /^a\d$/.test(pin)) ||
      type === 'servo' && fromPin === 'signal') {
    // Analog/signal input impedance is a lumped model, not a known PCB trace.
    return [
      add([from, point(from.x * 0.55, from.y * 0.55, 0.64)],
        'input-from', 'terminal-stub', fromPin, fromPin),
      add([point(to.x * 0.55, to.y * 0.55, 0.64), to],
        'input-to', 'terminal-stub', toPin, toPin),
    ];
  }
  if (type === 'servo') return [add([from, point(-0.43, 0.25, 0.62),
    point(-0.22, 0.16, 0.66), point(0.02, -0.02, 0.69),
    point(-0.22, -0.16, 0.66), point(-0.43, -0.25, 0.62), to],
  'driver', 'motor-winding')];
  if (type === 'voltmeter') return [
    add([from, point(-0.24, 0, 0.68)], 'sense-a', 'terminal-stub', fromPin, fromPin),
    add([point(0.24, 0, 0.68), to], 'sense-b', 'terminal-stub', toPin, toPin),
  ];
  if (type === 'ammeter') return [add([from, point(-0.30, -0.19, 0.72),
    point(0.30, -0.19, 0.72), to], 'shunt', 'resistive-strip')];
  if (CONTACTS.has(type)) return [add([from, point(from.x * 0.55, 0, 0.56),
    point(to.x * 0.55, 0, 0.56), to], 'contact', 'closed-contact')];
  if (type === 'resistor') {
    return [add(reverseIfNeeded(resistorSpiralPoints(component), fromPin, 'a'),
      'film-spiral', 'resistive-spiral')];
  }
  if (['thermistor', 'photoresistor', 'ptc_thermistor', 'rtd_sensor',
    'strain_gauge', 'varistor'].includes(type)) {
    return [add([from, point(from.x * 0.60, 0, 0.64), point(0, 0, 0.64),
      point(to.x * 0.60, 0, 0.64), to], 'body', 'resistive-body')];
  }
  const generic = simplePath(component, fromPin, toPin);
  return generic ? [add(generic, 'branch', 'modeled-branch')] : [];
}

function transformPoints(component, localPoints) {
  const angle = (Number(component.rotation) || 0) * Math.PI / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const x = Number(component.x) || 0;
  const y = Number(component.y) || 0;
  return localPoints.map((p) => point(x + p.x * cos - p.y * sin,
    y + p.x * sin + p.y * cos, p.z));
}

function routeFromPoints(vertices) {
  const segments = [];
  let length = 0;
  for (let index = 1; index < vertices.length; index += 1) {
    const a = vertices[index - 1];
    const b = vertices[index];
    const segmentLength = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    if (segmentLength < EPSILON) continue;
    const tangent = [(b.x - a.x) / segmentLength, (b.y - a.y) / segmentLength,
      (b.z - a.z) / segmentLength];
    segments.push({ a, start: length, end: length + segmentLength,
      tangent, normal: Math.abs(tangent[2]) > 0.9 ? [1, 0] : [-tangent[1], tangent[0]] });
    length += segmentLength;
  }
  return segments.length ? { segments, length, vertices } : null;
}

function segmentAt(route, distance) {
  const segments = route.segments;
  let low = 0;
  let high = segments.length - 1;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (distance < segments[mid].end) high = mid;
    else low = mid + 1;
  }
  return segments[low];
}

function interiorFraction(path, arc, length = path.route.length) {
  const lead = Math.min(path.leadIn ? arc : Infinity,
    path.leadOut ? length - arc : Infinity);
  const t = Math.min(1, Math.max(0, lead / 0.24));
  return t * t * (3 - 2 * t);
}

function allocations(paths) {
  if (!paths.length) return [];
  const totalLength = paths.reduce((sum, path) => sum + path.route.length, 0);
  const target = Math.min(MAX_COMPONENT_FLOW_MARKERS, Math.max(
    Math.min(MAX_COMPONENT_FLOW_MARKERS, MIN_MARKERS_PER_PATH * paths.length),
    Math.round(totalLength * COMPONENT_FLOW_MARKERS_PER_UNIT)));
  const base = target >= MIN_MARKERS_PER_PATH * paths.length ? MIN_MARKERS_PER_PATH : 0;
  const remaining = target - base * paths.length;
  const result = paths.map((path, index) => {
    const exact = remaining * path.route.length / totalLength;
    return { index, count: base + Math.floor(exact), fraction: exact % 1 };
  });
  let left = target - result.reduce((sum, item) => sum + item.count, 0);
  result.sort((a, b) => b.fraction - a.fraction);
  for (let i = 0; i < left; i += 1) result[i].count += 1;
  result.sort((a, b) => a.index - b.index);
  return result.map((item) => item.count);
}

function textureForPoints() {
  // A data texture also lets model tests run without a browser canvas.
  const size = 32;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const radius = Math.hypot(x - 15.5, y - 15.5) / 15.5;
      const alpha = Math.max(0, Math.min(1, (1 - radius) * 2.6));
      const offset = (y * size + x) * 4;
      data[offset] = data[offset + 1] = data[offset + 2] = 255;
      data[offset + 3] = Math.round(alpha * 255);
    }
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.needsUpdate = true;
  return texture;
}

function tintForVoltage(voltage, chargingState, enabled) {
  if (!enabled) return NEUTRAL;
  const magnitude = Math.abs(voltage);
  const intensity = Math.max(Math.sqrt(magnitude / (magnitude + 3)),
    chargingState === 'steady' ? 0 : 0.65);
  const target = chargingState === 'discharging' ? DISCHARGING
    : voltage < 0 ? NEGATIVE : POSITIVE;
  return NEUTRAL.map((channel, index) =>
    channel + (target[index] - channel) * intensity);
}

/** One batched point cloud for all modeled component interiors. */
export function createComponentFlowOverlay(scene, scatteringClock = { value: 0 }) {
  const texture = textureForPoints();
  const geometry = new THREE.BufferGeometry();
  const material = new THREE.PointsMaterial({
    size: COMPONENT_POINT_SIZE, map: texture, vertexColors: true, transparent: true,
    opacity: 0.78, depthTest: false, depthWrite: false,
    sizeAttenuation: true, blending: THREE.AdditiveBlending,
  });
  attachElectronScattering(material, scatteringClock, [0.008, 0.008, 0.008]);
  usePointSizeAttribute(material);
  const points = new THREE.Points(geometry, material);
  points.name = 'Grouped component interior carrier markers';
  points.renderOrder = 19;
  points.frustumCulled = false;
  scene.add(points);

  // The selected resistor gets a readable cutaway path while the full circuit
  // keeps its single batched cloud of smaller markers.
  const focusGeometry = new THREE.BufferGeometry();
  const focusPositions = new Float32Array(RESISTOR_FOCUS_MARKERS * 3);
  const focusColors = new Float32Array(RESISTOR_FOCUS_MARKERS * 3);
  focusGeometry.setAttribute('position', new THREE.BufferAttribute(focusPositions, 3)
    .setUsage(THREE.DynamicDrawUsage));
  focusGeometry.setAttribute('color', new THREE.BufferAttribute(focusColors, 3)
    .setUsage(THREE.DynamicDrawUsage));
  const focusMaterial = new THREE.PointsMaterial({
    size: RESISTOR_FOCUS_POINT_SIZE, map: texture, vertexColors: true,
    transparent: true, opacity: 0.98, depthTest: false, depthWrite: false,
    sizeAttenuation: true, blending: THREE.AdditiveBlending,
  });
  attachElectronScattering(focusMaterial, scatteringClock, [0.017, 0.017, 0.017]);
  const focusPoints = new THREE.Points(focusGeometry, focusMaterial);
  focusPoints.name = 'Magnified resistor spiral electron groups';
  focusPoints.renderOrder = 21;
  focusPoints.frustumCulled = false;
  focusPoints.visible = false;
  scene.add(focusPoints);
  const focusGuide = new THREE.Mesh(new THREE.BufferGeometry(),
    new THREE.MeshBasicMaterial({ color: 0x75d8d9, transparent: true,
      opacity: 0.26, depthTest: false, depthWrite: false,
      blending: THREE.AdditiveBlending }));
  focusGuide.name = 'Resistor spiral film cutaway';
  focusGuide.renderOrder = 20;
  focusGuide.visible = false;
  scene.add(focusGuide);

  let componentById = new Map();
  let analysis = null;
  let structureKey = '';
  let paths = [];
  let pathsByComponent = new Map();
  let positions = new Float32Array(0);
  let colors = new Float32Array(0);
  let sizes = new Float32Array(0);
  let radialOffsets = new Float32Array(0);
  let enabled = true;
  let boardDriftVisible = true;
  let chargeColorEnabled = true;
  let areaMm2 = 1;
  let particleSizeScale = DEFAULT_PARTICLE_SIZE_SCALE;
  let positionsDirty = false;
  let colorsDirty = false;
  let absoluteCarrierTravelMeters = 0;
  let focusResistorId = null;
  let focusComponentId = null;
  let focusDirty = false;
  const capacitorState = new Map();

  function voltageAt(componentId, pinId) {
    const key = `${componentId}:${pinId}`;
    const direct = analysis?.state?.pinVoltages?.[key];
    if (Number.isFinite(direct)) return direct;
    const node = analysis?.pinNodes?.[key];
    return Number(analysis?.nodeVoltages?.[node]) || 0;
  }

  const focusedPath = () => pathsByComponent.get(focusResistorId)?.find((path) =>
    path.kind === 'resistive-spiral') || null;

  function refreshFocusGeometry() {
    const path = focusedPath();
    focusPoints.visible = Boolean(enabled && boardDriftVisible && path);
    focusGuide.visible = Boolean(enabled && path);
    if (!path) return;
    const vertices = path.route.vertices.map((vertex) =>
      new THREE.Vector3(vertex.x, vertex.y, vertex.z));
    const curve = new THREE.CatmullRomCurve3(vertices, false, 'centripetal');
    focusGuide.geometry.dispose();
    focusGuide.geometry = new THREE.TubeGeometry(curve, 256, 0.013, 6, false);
    focusDirty = true;
  }

  function uploadFocus() {
    const path = focusedPath();
    if (!path) return;
    for (let index = 0; index < RESISTOR_FOCUS_MARKERS; index += 1) {
      const arc = wrap((index + 0.5) / RESISTOR_FOCUS_MARKERS * path.route.length +
        path.offsetMeters / DEFAULT_METERS_PER_UNIT, path.route.length);
      const segment = segmentAt(path.route, arc);
      const along = arc - segment.start;
      const swirl = index * 2.399963229728653;
      const radial = 0.008;
      const offset = index * 3;
      focusPositions[offset] = segment.a.x + segment.tangent[0] * along +
        segment.normal[0] * Math.cos(swirl) * radial;
      focusPositions[offset + 1] = segment.a.y + segment.tangent[1] * along +
        segment.normal[1] * Math.cos(swirl) * radial;
      focusPositions[offset + 2] = segment.a.z + segment.tangent[2] * along +
        Math.sin(swirl) * radial;
      const fraction = arc / path.route.length;
      const voltage = path.voltageFromV +
        (path.voltageToV - path.voltageFromV) * fraction;
      const tint = tintForVoltage(voltage, path.chargingState, chargeColorEnabled);
      const brightness = Math.abs(path.currentA) > 1e-12
        ? index % 5 === 0 ? 1 : 0.72 : 0.38;
      focusColors[offset] = tint[0] * brightness;
      focusColors[offset + 1] = tint[1] * brightness;
      focusColors[offset + 2] = tint[2] * brightness;
    }
    focusGeometry.attributes.position.needsUpdate = true;
    focusGeometry.attributes.color.needsUpdate = true;
    focusDirty = false;
  }

  function descriptorKey() {
    if (!analysis) return 'none';
    return [...componentById.values()].map((component) => {
      const branches = analysis.componentPaths?.[component.id] || [];
      const pairs = branches.map(({ fromPin, toPin }) => `${fromPin}>${toPin}`).join(',');
      const modelType = getComponentDefinition(component.type)?.visualModel ?? component.type;
      const readout = analysis?.componentReadouts?.[component.id];
      const contact = CONTACTS.has(modelType) || modelType === 'relay'
        ? String(Boolean(readout?.closed)) : modelType === 'spdt_switch'
          ? String(Boolean(readout?.toB)) : '';
      return `${component.id}:${component.type}:${pairs}:${contact}`;
    }).join('|');
  }

  function buildDescriptors() {
    const old = new Map(paths.map((path) => [path.id, path]));
    const next = [];
    for (const component of componentById.values()) {
      const definition = getComponentDefinition(component.type);
      if (!definition) continue;
      const modelType = definition.visualModel ?? component.type;
      if (SOURCE_TERMINALS.has(modelType) || LOGIC_TERMINALS.has(modelType)) {
        for (const pin of definition.pins) {
          const localPoints = terminalStub(component, pin.id);
          if (!localPoints) continue;
          const id = `${component.id}:terminal:${pin.id}`;
          const route = routeFromPoints(transformPoints(component, localPoints));
          if (!route) continue;
          const prior = old.get(id);
          next.push({ id, componentId: component.id, componentType: component.type,
            kind: 'terminal-stub', localPoints, route, pinId: pin.id,
            leadIn: true, leadOut: false,
            voltageFrom: pin.id, voltageTo: pin.id,
            currentA: 0, start: 0, count: 0,
            offsetMeters: prior?.offsetMeters ?? 0, pulseOffset: prior?.pulseOffset ?? 0 });
        }
        continue;
      }
      const branches = analysis?.componentPaths?.[component.id] || [];
      branches.forEach((branch, branchIndex) => {
        const pieces = branchPieces(component, branch,
          analysis?.componentReadouts?.[component.id]);
        pieces.forEach((piece) => {
          const id = `${component.id}:${branchIndex}:${branch.fromPin}>${branch.toPin}:${piece.suffix}`;
          const route = routeFromPoints(transformPoints(component, piece.points));
          if (!route) return;
          const prior = old.get(id);
          next.push({ id, componentId: component.id, componentType: component.type,
            kind: piece.kind, localPoints: piece.points, route, branchIndex,
            fromPin: branch.fromPin, toPin: branch.toPin,
            leadIn: piece.points[0].z === PIN_Z,
            leadOut: piece.points.at(-1).z === PIN_Z,
            voltageFrom: piece.voltageFrom, voltageTo: piece.voltageTo,
            currentA: 0, start: 0, count: 0,
            offsetMeters: prior?.offsetMeters ?? 0, pulseOffset: prior?.pulseOffset ?? 0 });
        });
      });
    }
    paths = next;
    pathsByComponent = new Map();
    for (const path of paths) {
      if (!pathsByComponent.has(path.componentId)) pathsByComponent.set(path.componentId, []);
      pathsByComponent.get(path.componentId).push(path);
    }
    rebuildGeometry();
    refreshFocusGeometry();
  }

  function rebuildGeometry() {
    geometry.dispose();
    const counts = allocations(paths);
    let count = 0;
    paths.forEach((path, index) => {
      path.start = count;
      path.count = counts[index];
      count += counts[index];
    });
    positions = new Float32Array(count * 3);
    colors = new Float32Array(count * 3);
    sizes = new Float32Array(count);
    radialOffsets = new Float32Array(count * 2);
    for (let i = 0; i < count; i += 1) {
      const angle = i * 2.399963229728653;
      const radius = Math.sqrt((i * 0.61803398875) % 1) * 0.018;
      radialOffsets[i * 2] = Math.cos(angle) * radius;
      radialOffsets[i * 2 + 1] = Math.sin(angle) * radius;
    }
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3)
      .setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3)
      .setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('pointSizeScale', new THREE.BufferAttribute(sizes, 1)
      .setUsage(THREE.DynamicDrawUsage));
    geometry.setDrawRange(0, count);
    points.visible = enabled && boardDriftVisible && count > 0;
    positionsDirty = true;
    colorsDirty = true;
    syncDynamicValues();
    flush();
  }

  function syncDynamicValues() {
    for (const path of paths) {
      path.currentA = path.pinId !== undefined
        ? -(Number(analysis?.pinCurrents?.[`${path.componentId}:${path.pinId}`]) || 0)
        : Number(analysis?.componentPaths?.[path.componentId]?.[path.branchIndex]?.currentA) || 0;
      path.voltageFromV = voltageAt(path.componentId, path.voltageFrom);
      path.voltageToV = voltageAt(path.componentId, path.voltageTo);
      if ((getComponentDefinition(path.componentType)?.visualModel ?? path.componentType) === 'capacitor') {
        path.chargingState = capacitorState.get(path.componentId)?.trend || 'steady';
      } else path.chargingState = 'steady';
    }
    colorsDirty = true;
    focusDirty = true;
  }

  function markerArc(path, index) {
    return wrap((index + 0.5) / path.count * path.route.length +
      path.offsetMeters / DEFAULT_METERS_PER_UNIT, path.route.length);
  }

  function uploadPositions() {
    for (const path of paths) {
      for (let i = 0; i < path.count; i += 1) {
        const arc = markerArc(path, i);
        const segment = segmentAt(path.route, arc);
        const along = arc - segment.start;
        const marker = path.start + i;
        const xy = radialOffsets[marker * 2];
        const z = radialOffsets[marker * 2 + 1];
        positions[marker * 3] = segment.a.x + segment.tangent[0] * along +
          segment.normal[0] * xy;
        positions[marker * 3 + 1] = segment.a.y + segment.tangent[1] * along +
          segment.normal[1] * xy;
        positions[marker * 3 + 2] = segment.a.z + segment.tangent[2] * along + z;
        const emphasized = path.componentId === focusComponentId ? 1.25 : 1;
        const interiorSize = i % 11 === 0 ? INTERIOR_POINT_SCALE * emphasized : 1.55;
        sizes[marker] = 1 + (interiorSize - 1) * interiorFraction(path, arc);
      }
    }
    if (positions.length) geometry.attributes.position.needsUpdate = true;
    if (sizes.length) geometry.attributes.pointSizeScale.needsUpdate = true;
    positionsDirty = false;
  }

  function uploadColors() {
    for (const path of paths) {
      const flowing = Math.abs(path.currentA) > 1e-12;
      for (let i = 0; i < path.count; i += 1) {
        const t = markerArc(path, i) / path.route.length;
        const voltage = path.voltageFromV +
          (path.voltageToV - path.voltageFromV) * t;
        const tint = path.kind === 'hole-channel' ? HOLES :
          tintForVoltage(voltage, path.chargingState, chargeColorEnabled);
        const tagged = i % 11 === 0;
        const brightness = (flowing ? tagged ? 1 : 0.24 : tagged ? 0.28 : 0.09) *
          (path.componentId === focusResistorId ? 0.16 : 1);
        const offset = (path.start + i) * 3;
        colors[offset] = tint[0] * brightness;
        colors[offset + 1] = tint[1] * brightness;
        colors[offset + 2] = tint[2] * brightness;
      }
    }
    if (colors.length) geometry.attributes.color.needsUpdate = true;
    colorsDirty = false;
  }

  function setDocument(document) {
    componentById = new Map((document?.components || [])
      .filter((component) => component?.id && getComponentDefinition(component.type))
      .map((component) => [component.id, component]));
    for (const id of capacitorState.keys()) if (!componentById.has(id)) capacitorState.delete(id);
    structureKey = descriptorKey();
    buildDescriptors();
  }

  function updateComponent(componentId, nextComponent) {
    if (!componentById.has(componentId) || !nextComponent ||
      nextComponent.id !== componentId || !getComponentDefinition(nextComponent.type)) return false;
    const previous = componentById.get(componentId);
    componentById.set(componentId, nextComponent);
    if (previous.type !== nextComponent.type) {
      structureKey = descriptorKey();
      buildDescriptors();
      return true;
    }
    for (const path of pathsByComponent.get(componentId) || []) {
      const route = routeFromPoints(transformPoints(nextComponent, path.localPoints));
      if (route) path.route = route;
    }
    positionsDirty = true;
    if (componentId === focusResistorId) refreshFocusGeometry();
    return true;
  }

  function setFocusResistor(componentId) {
    const component = componentById.get(componentId);
    const next = (getComponentDefinition(component?.type)?.visualModel ?? component?.type) === 'resistor'
      ? componentId : null;
    if (next === focusResistorId) return Boolean(next);
    focusResistorId = next;
    colorsDirty = true;
    refreshFocusGeometry();
    return Boolean(next);
  }

  function setFocusComponent(componentId) {
    if (componentId === focusComponentId) return;
    focusComponentId = componentId;
    positionsDirty = true;
  }

  function setAnalysis(nextAnalysis) {
    analysis = nextAnalysis;
    const nextKey = descriptorKey();
    if (nextKey !== structureKey) {
      structureKey = nextKey;
      buildDescriptors();
    } else syncDynamicValues();
  }

  function setAreaMm2(value) {
    const next = Number(value);
    if (!Number.isFinite(next) || next <= 0) return false;
    areaMm2 = next;
    return true;
  }

  function setParticleSizeScale(value) {
    if (!validParticleSizeScale(value)) return false;
    particleSizeScale = Number(value);
    material.size = COMPONENT_POINT_SIZE * particleSizeScale;
    material.opacity = opacityForParticleSize(0.78, particleSizeScale);
    focusMaterial.size = RESISTOR_FOCUS_POINT_SIZE * particleSizeScale;
    focusMaterial.opacity = opacityForParticleSize(0.98, particleSizeScale);
    return true;
  }

  function setEnabled(value) {
    enabled = Boolean(value);
    points.visible = enabled && boardDriftVisible && positions.length > 0;
    if (points.visible) positionsDirty = true;
    const focus = Boolean(enabled && focusedPath());
    focusPoints.visible = focus && boardDriftVisible;
    focusGuide.visible = focus;
    focusDirty = true;
  }

  function setBoardDriftVisible(value) {
    boardDriftVisible = Boolean(value);
    setEnabled(enabled);
  }

  function setChargeColorEnabled(value) {
    chargeColorEnabled = Boolean(value);
    colorsDirty = true;
    focusDirty = true;
  }

  function advance(modelSeconds, signalTravel = 0) {
    if (!Number.isFinite(modelSeconds) || modelSeconds <= 0) return;
    for (const [id, voltage] of Object.entries(analysis?.state?.capacitorVoltages || {})) {
      const prior = capacitorState.get(id);
      const delta = Number.isFinite(prior?.voltage) ?
        Math.abs(voltage) - Math.abs(prior.voltage) : 0;
      const trend = Math.abs(delta) / modelSeconds > 0.02
        ? delta > 0 ? 'charging' : 'discharging' : 'steady';
      capacitorState.set(id, { voltage, trend });
    }
    for (const path of paths) {
      if ((getComponentDefinition(path.componentType)?.visualModel ?? path.componentType) === 'capacitor') {
        const trend = capacitorState.get(path.componentId)?.trend || 'steady';
        if (path.chargingState !== trend) {
          path.chargingState = trend;
          colorsDirty = true;
        }
      }
      // Open-contact, insulated-gate, and other terminal stubs do not depict
      // a transport bridge. Their tiny modeled leakage still has a local drift.
      const drift = electronDriftMetersPerSecond(path.currentA, { areaMm2 }) || 0;
      path.pulseOffset = advancePulseOffset(path.pulseOffset, pulsePitch(path.route.length),
        path.currentA, signalTravel);
      const traveled = drift * modelSeconds * (path.kind === 'hole-channel' ? -1 : 1);
      if (!traveled) continue;
      const lengthMeters = path.route.length * DEFAULT_METERS_PER_UNIT;
      path.offsetMeters = wrap(path.offsetMeters + traveled, lengthMeters);
      absoluteCarrierTravelMeters += Math.abs(traveled);
      positionsDirty = true;
      if (path.componentId === focusResistorId) focusDirty = true;
    }
  }

  function resetMotion() {
    absoluteCarrierTravelMeters = 0;
    capacitorState.clear();
    for (const path of paths) {
      path.offsetMeters = 0;
      path.pulseOffset = 0;
      path.chargingState = 'steady';
    }
    positionsDirty = true;
    colorsDirty = true;
    focusDirty = true;
  }

  function motionSnapshot() {
    return {
      travel: absoluteCarrierTravelMeters,
      paths: paths.map(({ id, offsetMeters, chargingState, pulseOffset }) =>
        [id, offsetMeters, chargingState, pulseOffset]),
    };
  }

  function applyMotionSnapshot(snapshot) {
    absoluteCarrierTravelMeters = snapshot.travel;
    const motion = new Map(snapshot.paths.map(([id, offset, charging, pulse]) => [id, { offset, charging, pulse }]));
    for (const path of paths) {
      const next = motion.get(path.id);
      if (!next) continue;
      path.offsetMeters = next.offset;
      path.chargingState = next.charging;
      path.pulseOffset = next.pulse;
    }
    positionsDirty = true;
    colorsDirty = true;
    focusDirty = true;
  }

  function flush() {
    if (points.visible && positionsDirty) uploadPositions();
    if (points.visible && colorsDirty) uploadColors();
    if (focusPoints.visible && focusDirty) uploadFocus();
  }

  function carrierRoutes(wireRoutes = []) {
    const routes = [];
    for (const path of paths) {
      const idle = path.kind === 'open-contact' || path.kind === 'insulated-gate';
      if (path.kind === 'semiconductor-junction' && Math.abs(path.currentA) <= SIGNAL_VISIBLE_CURRENT_A) continue;
      const endpoint = (local, pin) => local.z === PIN_Z ? `${path.componentId}:${pin}`
        : `${path.componentId}:interior:${local.x},${local.y},${local.z}`;
      let { route } = path;
      let local = path.localPoints;
      const capacitorPlate = path.kind === 'capacitor-plate';
      if (capacitorPlate) {
        const plateIndex = path.leadIn ? local.length - 1 : 0;
        local = [...local];
        local[plateIndex] = { ...local[plateIndex], x: Math.sign(local[plateIndex].x) * 0.147 };
        route = routeFromPoints(transformPoints(componentById.get(path.componentId), local));
      }
      const holes = path.kind === 'hole-channel';
      const from = endpoint(local[0], path.fromPin ?? path.pinId);
      const to = endpoint(local.at(-1), path.toPin ?? path.pinId);
      routes.push({ id: `part:${path.id}`, from, to, length: route.length,
        currentA: idle ? 0 : path.currentA, holes, inside: true,
        plateEnd: capacitorPlate ? path.leadIn : undefined, sample(arc, emit) {
          const segment = segmentAt(route, arc);
          const along = arc - segment.start;
          const progress = arc / route.length;
          const voltage = path.voltageFromV + (path.voltageToV - path.voltageFromV) * progress;
          const tint = holes ? HOLES : tintForVoltage(voltage, path.chargingState, chargeColorEnabled);
          emit(segment.a.x + segment.tangent[0] * along, segment.a.y + segment.tangent[1] * along,
            segment.a.z + segment.tangent[2] * along, tint, interiorFraction(path, arc, route.length),
            ...segment.normal, Math.abs(segment.tangent[2]) > 0.9);
        } });
    }
    const unoBoards = [...componentById.values()].filter((component) => component.type === 'arduino_uno');
    if (!unoBoards.length) return routes;
    const incoming = new Map();
    for (const wire of wireRoutes) {
      incoming.set(wire.from, (incoming.get(wire.from) ?? 0) - wire.currentA);
      incoming.set(wire.to, (incoming.get(wire.to) ?? 0) + wire.currentA);
    }
    for (const board of unoBoards) {
      for (const [alias, pin] of UNO_ALIASES) {
        const from = `${board.id}:${alias}`;
        const to = `${board.id}:${pin}`;
        if (!incoming.has(from)) continue;
        const route = routeFromPoints(transformPoints(board, simplePath(board, alias, pin)));
        const tint = tintForVoltage(voltageAt(board.id, pin), 'steady', chargeColorEnabled);
        routes.push({ id: `part:${from}>${pin}`, from, to, currentA: incoming.get(from),
          inside: true, length: route.length, sample(arc, emit) {
            const segment = segmentAt(route, arc);
            const along = arc - segment.start;
            emit(segment.a.x + segment.tangent[0] * along, segment.a.y + segment.tangent[1] * along,
              segment.a.z + segment.tangent[2] * along, tint,
              Math.min(1, arc / 0.24, (route.length - arc) / 0.24),
              ...segment.normal, Math.abs(segment.tangent[2]) > 0.9);
          } });
      }
    }
    return routes;
  }

  function drawPulses(emit) {
    for (const path of paths) {
      if (Math.abs(path.currentA) <= SIGNAL_VISIBLE_CURRENT_A || path.kind === 'open-contact' ||
          path.kind === 'insulated-gate' || path.kind === 'semiconductor-junction') continue;
      const tint = tintForVoltage(path.voltageFromV, path.chargingState, chargeColorEnabled);
      forEachPulse(path.route.length, path.pulseOffset, path.currentA, (arc, brightness) => {
        const segment = segmentAt(path.route, arc);
        const along = arc - segment.start;
        emit(segment.a.x + segment.tangent[0] * along, segment.a.y + segment.tangent[1] * along,
          segment.a.z + segment.tangent[2] * along, tint, brightness, 1 + 0.65 * interiorFraction(path, arc));
      });
    }
  }

  function summary() {
    const componentMap = new Map();
    for (const path of paths) {
      if (!componentMap.has(path.componentId)) componentMap.set(path.componentId, {
        componentId: path.componentId, type: path.componentType,
        markerCount: 0, activeMarkerCount: 0, activePaths: 0, paths: [],
      });
      const component = componentMap.get(path.componentId);
      const active = Math.abs(path.currentA) > 1e-12;
      component.markerCount += path.count;
      if (active) {
        component.activeMarkerCount += path.count;
        component.activePaths += 1;
      }
      component.paths.push({ id: path.id, kind: path.kind,
        fromPin: path.fromPin ?? path.pinId, toPin: path.toPin ?? path.pinId,
        currentA: path.currentA, markerCount: path.count,
        physicalOffsetMeters: path.offsetMeters,
        chargingState: path.chargingState,
      });
    }
    const components = [...componentMap.values()];
    return {
      enabled, chargeColorEnabled, areaMm2,
      particleSizeScale, markerSize: material.size * INTERIOR_POINT_SCALE,
      visibleMarkers: enabled ? positions.length / 3 : 0,
      activeMarkers: enabled ? components.reduce((sum, c) => sum + c.activeMarkerCount, 0) : 0,
      pathCount: paths.length,
      activePaths: paths.filter((path) => Math.abs(path.currentA) > 1e-12).length,
      capacitorPlatePaths: paths.filter((path) => path.kind === 'capacitor-plate').length,
      openContactPaths: paths.filter((path) => path.kind === 'open-contact').length,
      focusedResistor: focusedPath() ? {
        componentId: focusResistorId,
        markerCount: enabled ? RESISTOR_FOCUS_MARKERS : 0,
        markerSize: focusMaterial.size,
        pathLengthSceneUnits: focusedPath().route.length,
        currentA: focusedPath().currentA,
      } : null,
      absoluteCarrierTravelMeters,
      components,
    };
  }

  function dispose() {
    scene.remove(points);
    scene.remove(focusPoints);
    scene.remove(focusGuide);
    geometry.dispose();
    material.dispose();
    focusGeometry.dispose();
    focusMaterial.dispose();
    focusGuide.geometry.dispose();
    focusGuide.material.dispose();
    texture.dispose();
    paths = [];
    pathsByComponent.clear();
    componentById.clear();
  }

  return { points, focusPoints, focusGuide, setDocument, updateComponent,
    setFocusResistor, setFocusComponent, setAnalysis, setAreaMm2, resetMotion, motionSnapshot, applyMotionSnapshot,
    setBoardDriftVisible, carrierRoutes, drawPulses,
    setParticleSizeScale,
    setEnabled, setChargeColorEnabled, advance, flush, summary, dispose };
}
