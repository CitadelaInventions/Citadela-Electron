import * as THREE from 'three';
import { COPPER_ATOMS_PER_M3, electronDriftMetersPerSecond } from './electronPhysics.js';
import { DEFAULT_METERS_PER_UNIT } from './timePhysics.js';
import { attachElectronScattering } from './electronScattering.js';
import { workspaceRgb } from './appearance.js';
import { advancePulseOffset, forEachPulse, pulsePitch, SIGNAL_VISIBLE_CURRENT_A } from './signalFlow.js';
import { DEFAULT_PARTICLE_SIZE_SCALE, opacityForParticleSize,
  validParticleSizeScale } from './particleSize.js';

// Each point is a group of estimated mobile electrons, not an electron path.
// A single dynamic point cloud keeps the full-wire view to one draw call.
export const MAX_FLOW_MARKERS = 50_000;
export const FLOW_MARKERS_PER_SCENE_UNIT = 1_200;
export const FLOW_LENS_MARKERS = 2_000;
export const FLOW_LENS_LENGTH_METERS = 50e-6;
export const FLOW_LENS_FILAMENT_AREA_M2 = 1e-18;
export const FLOW_LENS_DISPLAY_LENGTH_UNITS = 1.9;

// Color describes conductor potential and a connected capacitor's charging
// phase, never a changed charge on the electrons themselves.
const NEUTRAL_RGB = [0.42, 0.96, 1.0];
const POSITIVE_RGB = [1.0, 0.64, 0.20];
const NEGATIVE_RGB = [0.82, 0.46, 1.0];
const DISCHARGING_RGB = [0.30, 0.72, 1.0];
const POTENTIAL_REFERENCE_VOLTS = 3;
const CHARGE_TREND_VOLTS_PER_SECOND = 0.02;

const MIN_MARKERS_PER_WIRE = 16;
const ROUTE_EPSILON = 1e-9;
const PIN_Z = 0.55;
const WIRE_Z = 0.16;
const WIRE_POINT_SIZE = 0.026;
const LENS_POINT_SIZE = 0.036;

function colorForWire(wire, chargeColorEnabled) {
  const voltage = Number(wire.voltageV) || 0;
  const magnitude = Math.abs(voltage);
  const capacitorActive = wire.capacitorAdjacent && wire.chargingState !== 'steady';
  const intensity = chargeColorEnabled ? Math.max(
    Math.sqrt(magnitude / (magnitude + POTENTIAL_REFERENCE_VOLTS)),
    capacitorActive ? 0.65 : 0,
  ) : 0;
  const target = wire.capacitorAdjacent && wire.chargingState === 'discharging'
    ? workspaceRgb('sim-discharge', DISCHARGING_RGB)
    : voltage < 0 ? workspaceRgb('sim-negative', NEGATIVE_RGB) : workspaceRgb('sim-positive', POSITIVE_RGB);
  const rgb = workspaceRgb('sim-neutral', NEUTRAL_RGB).map((neutral, index) =>
    neutral + (target[index] - neutral) * intensity);
  const colorHex = `#${rgb.map((channel) => Math.round(channel * 255)
    .toString(16).padStart(2, '0')).join('')}`;
  return { rgb, intensity, colorHex };
}

function halton(index, base) {
  let fraction = 1;
  let result = 0;
  for (let value = index; value > 0; value = Math.floor(value / base)) {
    fraction /= base;
    result += fraction * (value % base);
  }
  return result;
}

function wrap(value, length) {
  return ((value % length) + length) % length;
}

function dotTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 32;
  const context = canvas.getContext('2d');
  const gradient = context.createRadialGradient(16, 16, 0, 16, 16, 15);
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(0.57, 'rgba(255,255,255,0.95)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  context.fillStyle = gradient;
  context.fillRect(0, 0, 32, 32);
  return new THREE.CanvasTexture(canvas);
}

function routeFromPolyline(points) {
  if (!Array.isArray(points) || points.length < 2) return null;
  const first = points[0];
  const last = points.at(-1);
  const vertices = [
    { x: first.x, y: first.y, z: PIN_Z },
    { x: first.x, y: first.y, z: WIRE_Z },
    ...points.slice(1, -1).map((point) => ({ x: point.x, y: point.y, z: WIRE_Z })),
    { x: last.x, y: last.y, z: WIRE_Z },
    { x: last.x, y: last.y, z: PIN_Z },
  ];
  const segments = [];
  let length = 0;
  for (let index = 1; index < vertices.length; index += 1) {
    const from = vertices[index - 1];
    const to = vertices[index];
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dz = to.z - from.z;
    const segmentLength = Math.hypot(dx, dy, dz);
    if (segmentLength < ROUTE_EPSILON) continue;
    const tx = dx / segmentLength;
    const ty = dy / segmentLength;
    const tz = dz / segmentLength;
    segments.push({ from, length: segmentLength, start: length, end: length + segmentLength,
      tx, ty, tz, nx: Math.abs(tz) > 0.9 ? 1 : -ty,
      ny: Math.abs(tz) > 0.9 ? 0 : tx });
    length += segmentLength;
  }
  return length > 0 && segments.length ? { segments, length } : null;
}

function segmentAt(route, distance) {
  const segments = route.segments;
  let low = 0;
  let high = segments.length - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (distance < segments[middle].end) high = middle;
    else low = middle + 1;
  }
  return segments[low];
}

function markerAllocation(wires) {
  if (!wires.length) return [];
  const totalLength = wires.reduce((sum, wire) => sum + wire.route.length, 0);
  const minimum = Math.min(MAX_FLOW_MARKERS, MIN_MARKERS_PER_WIRE * wires.length);
  const target = Math.min(MAX_FLOW_MARKERS,
    Math.max(minimum, Math.round(totalLength * FLOW_MARKERS_PER_SCENE_UNIT)));
  if (target <= minimum) return wires.map(() => Math.floor(target / wires.length));
  const remainder = target - MIN_MARKERS_PER_WIRE * wires.length;
  const distributed = wires.map((wire, index) => {
    const exact = remainder * wire.route.length / totalLength;
    return { index, count: MIN_MARKERS_PER_WIRE + Math.floor(exact), fraction: exact % 1 };
  });
  let left = target - distributed.reduce((sum, item) => sum + item.count, 0);
  distributed.sort((a, b) => b.fraction - a.fraction);
  for (let index = 0; index < left; index += 1) distributed[index].count += 1;
  distributed.sort((a, b) => a.index - b.index);
  return distributed.map((item) => item.count);
}

function makeLens(texture, scatteringClock) {
  const group = new THREE.Group();
  group.name = 'Spatially stretched 50 micrometre copper flow filament';
  group.visible = false;
  const shape = new THREE.BoxGeometry(FLOW_LENS_DISPLAY_LENGTH_UNITS, 0.27, 0.27);
  const shell = new THREE.Mesh(shape, new THREE.MeshBasicMaterial({
    color: 0x0e4256, transparent: true, opacity: 0.32, depthWrite: false,
    side: THREE.BackSide,
  }));
  shell.renderOrder = 17;
  group.add(shell);
  const edges = new THREE.LineSegments(new THREE.EdgesGeometry(shape),
    new THREE.LineBasicMaterial({ color: 0x9deef2, transparent: true,
      opacity: 0.9, depthTest: false }));
  edges.renderOrder = 19;
  group.add(edges);
  const position = new Float32Array(FLOW_LENS_MARKERS * 3);
  const color = new Float32Array(FLOW_LENS_MARKERS * 3);
  for (let index = 0; index < FLOW_LENS_MARKERS; index += 1) {
    const tagged = index % 128 < 24;
    const brightness = tagged ? 1 : 0.35;
    color[index * 3] = 0.50 * brightness;
    color[index * 3 + 1] = 0.97 * brightness;
    color[index * 3 + 2] = brightness;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3)
    .setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute('color', new THREE.BufferAttribute(color, 3));
  const points = new THREE.Points(geometry, new THREE.PointsMaterial({
    size: LENS_POINT_SIZE, map: texture, vertexColors: true,
    transparent: true, opacity: 0.85, depthWrite: false, depthTest: false,
    sizeAttenuation: true, blending: THREE.AdditiveBlending,
  }));
  attachElectronScattering(points.material, scatteringClock, [0.062, 0.024, 0.024], {
    bounds: [FLOW_LENS_DISPLAY_LENGTH_UNITS / 2, 0.135, 0.135],
  });
  points.renderOrder = 18;
  group.add(points);
  const guideGeometry = new THREE.BufferGeometry();
  guideGeometry.setAttribute('position', new THREE.Float32BufferAttribute([
    -1.6, -0.65, -1.30, -0.95, 0, -0.14,
  ], 3));
  const guide = new THREE.Line(guideGeometry, new THREE.LineDashedMaterial({
    color: 0x8de5ed, dashSize: 0.08, gapSize: 0.05,
    transparent: true, opacity: 0.72,
  }));
  guide.computeLineDistances();
  group.add(guide);

  function updatePositions(phase) {
    for (let index = 0; index < FLOW_LENS_MARKERS; index += 1) {
      const longitudinal = wrap((index + 0.5) / FLOW_LENS_MARKERS + phase, 1);
      position[index * 3] = (longitudinal - 0.5) * FLOW_LENS_DISPLAY_LENGTH_UNITS * 0.96;
    }
    geometry.attributes.position.needsUpdate = true;
  }
  for (let index = 0; index < FLOW_LENS_MARKERS; index += 1) {
    position[index * 3 + 1] = (halton(index + 1, 2) - 0.5) * 0.21;
    position[index * 3 + 2] = (halton(index + 1, 3) - 0.5) * 0.21;
  }
  updatePositions(0);

  let tintKey = '';
  function setTint(rgb) {
    const nextKey = rgb.map((channel) => Math.round(channel * 255)).join(',');
    if (nextKey === tintKey) return;
    tintKey = nextKey;
    for (let index = 0; index < FLOW_LENS_MARKERS; index += 1) {
      const tagged = index % 128 < 24;
      const brightness = tagged ? 1 : 0.35;
      color[index * 3] = rgb[0] * brightness;
      color[index * 3 + 1] = rgb[1] * brightness;
      color[index * 3 + 2] = rgb[2] * brightness;
    }
    geometry.attributes.color.needsUpdate = true;
  }

  function dispose() {
    shape.dispose();
    shell.material.dispose();
    edges.geometry.dispose();
    edges.material.dispose();
    geometry.dispose();
    points.material.dispose();
    guideGeometry.dispose();
    guide.material.dispose();
  }
  function setParticleSizeScale(scale) {
    points.material.size = LENS_POINT_SIZE * scale;
    points.material.opacity = opacityForParticleSize(0.85, scale);
  }
  return { group, updatePositions, setTint, setParticleSizeScale, dispose };
}

/** Optimized grouped carrier view. Physical drift uses solved model seconds. */
export function createElectronFlowOverlay(scene, scatteringClock = { value: 0 }) {
  const texture = dotTexture();
  const geometry = new THREE.BufferGeometry();
  const points = new THREE.Points(geometry, new THREE.PointsMaterial({
    size: WIRE_POINT_SIZE, map: texture, vertexColors: true,
    transparent: true, opacity: 0.48, depthWrite: false, depthTest: true,
    sizeAttenuation: true, blending: THREE.AdditiveBlending,
  }));
  const scatterRadius = attachElectronScattering(points.material, scatteringClock, [0.006, 0.006, 0.006]);
  points.name = 'Grouped mobile-electron flow markers';
  points.renderOrder = 6;
  scene.add(points);
  const lens = makeLens(texture, scatteringClock);
  scene.add(lens.group);
  let enabled = true;
  let boardDriftVisible = true;
  let chargeColorEnabled = true;
  let colorsDirty = true;
  let areaMm2 = 1;
  let particleSizeScale = DEFAULT_PARTICLE_SIZE_SCALE;
  let wires = [];
  let wireById = new Map();
  let positions = new Float32Array(0);
  let colors = new Float32Array(0);
  let radialOffsets = new Float32Array(0);
  let currentByWire = {};
  let capacitorVoltages = {};
  let targetWireId = null;
  let lensPhase = 0;
  let lensAbsoluteTravelMeters = 0;
  let absoluteCarrierTravelMeters = 0;
  let wholeWirePositionsDirty = false;
  let lensPositionsDirty = false;

  function fillWireColors(wire) {
    const flowing = Math.abs(wire.currentA) > 1e-12;
    const tint = colorForWire(wire, chargeColorEnabled);
    const brightGroupWidth = Math.max(3, Math.round(18 / particleSizeScale));
    const colorKey = `${flowing}:${tint.colorHex}:${brightGroupWidth}`;
    if (wire.colorKey === colorKey) return false;
    wire.colorKey = colorKey;
    wire.flowing = flowing;
    for (let index = 0; index < wire.count; index += 1) {
      // Sparse bright groups provide a moving reference amid the full dense
      // cloud. Every marker is still rendered and carries the same group weight.
      const tagged = index % 512 < brightGroupWidth;
      const brightness = flowing ? tagged ? 1 : 0.08
        : tagged && tint.intensity > 0.1 ? 0.75 : 0.08;
      const offset = (wire.start + index) * 3;
      colors[offset] = tint.rgb[0] * brightness;
      colors[offset + 1] = tint.rgb[1] * brightness;
      colors[offset + 2] = tint.rgb[2] * brightness;
    }
    if (wire.id === targetWireId) lens.setTint(tint.rgb);
    return true;
  }

  function updateColors() {
    let changed = false;
    for (const wire of wires) if (fillWireColors(wire)) changed = true;
    if (changed && geometry.attributes.color) geometry.attributes.color.needsUpdate = true;
    colorsDirty = false;
  }

  function updateWirePositions(wire) {
    const radius = Math.sqrt(areaMm2 / Math.PI) / 10 * 0.76;
    for (let index = 0; index < wire.count; index += 1) {
      const arc = wrap((index + 0.5) / wire.count * wire.route.length +
        wire.displacementMeters / DEFAULT_METERS_PER_UNIT, wire.route.length);
      const segment = segmentAt(wire.route, arc);
      const along = arc - segment.start;
      const radialIndex = (wire.start + index) * 2;
      const first = radius * radialOffsets[radialIndex];
      const second = radius * radialOffsets[radialIndex + 1];
      const offset = (wire.start + index) * 3;
      positions[offset] = segment.from.x + segment.tx * along + segment.nx * first;
      positions[offset + 1] = segment.from.y + segment.ty * along + segment.ny * first +
        (Math.abs(segment.tz) > 0.9 ? second : 0);
      positions[offset + 2] = segment.from.z + segment.tz * along +
        (Math.abs(segment.tz) > 0.9 ? 0 : second);
    }
    wire.lastUploadedDisplacementMeters = wire.displacementMeters;
  }

  function updatePositions() {
    for (const wire of wires) updateWirePositions(wire);
    if (wires.length) geometry.attributes.position.needsUpdate = true;
    wholeWirePositionsDirty = false;
  }

  function rebuildGeometry() {
    geometry.dispose();
    const allocations = markerAllocation(wires);
    let total = 0;
    for (let index = 0; index < wires.length; index += 1) {
      wires[index].start = total;
      wires[index].count = allocations[index];
      wires[index].flowing = null;
      wires[index].colorKey = null;
      total += allocations[index];
    }
    positions = new Float32Array(total * 3);
    colors = new Float32Array(total * 3);
    radialOffsets = new Float32Array(total * 2);
    for (let index = 0; index < total; index += 1) {
      const radius = Math.sqrt(halton(index + 1, 2));
      const angle = 2 * Math.PI * halton(index + 1, 3);
      radialOffsets[index * 2] = radius * Math.cos(angle);
      radialOffsets[index * 2 + 1] = radius * Math.sin(angle);
    }
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3)
      .setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geometry.setDrawRange(0, total);
    updateColors();
    updatePositions();
    points.visible = enabled && boardDriftVisible && total > 0;
  }

  function setDocument(wirePaths) {
    const previous = wireById;
    wires = [];
    for (const item of wirePaths ?? []) {
      const route = routeFromPolyline(item.points);
      if (!route) continue;
      const prior = previous.get(item.id);
      const capacitorConnections = Array.isArray(item.capacitors) ? item.capacitors : [];
      wires.push({ id: item.id, route, start: 0, count: 0,
        fromKey: item.from ? `${item.from.componentId}:${item.from.pin}` : null,
        toKey: item.to ? `${item.to.componentId}:${item.to.pin}` : null,
        capacitorConnections,
        capacitorAdjacent: capacitorConnections.length > 0,
        voltageV: prior?.voltageV ?? 0,
        previousCapacitorVoltages: Object.fromEntries(capacitorConnections.map((capacitor) =>
          [capacitor.id, prior?.previousCapacitorVoltages?.[capacitor.id]])),
        chargeRateCoulombsPerSecond: 0,
        chargingState: prior?.chargingState ?? 'steady',
        displacementMeters: prior?.displacementMeters ?? 0,
        pulseOffset: prior?.pulseOffset ?? 0,
        lastUploadedDisplacementMeters: prior?.lastUploadedDisplacementMeters ?? 0,
        anchor: prior?.anchor ?? null,
        currentA: Number(currentByWire[item.id]) || 0,
        flowing: null });
    }
    wireById = new Map(wires.map((wire) => [wire.id, wire]));
    rebuildGeometry();
    syncLens();
  }

  function updateWire(wireId, polyline) {
    const wire = wireById.get(wireId);
    const route = routeFromPolyline(polyline);
    if (!wire || !route) return false;
    wire.route = route;
    updateWirePositions(wire);
    geometry.attributes.position.needsUpdate = true;
    return true;
  }

  function setAreaMm2(value) {
    const next = Number(value);
    if (!Number.isFinite(next) || next <= 0) return false;
    areaMm2 = next;
    scatterRadius.setScalar(Math.sqrt(areaMm2 / Math.PI) / 10 * 0.11);
    updatePositions();
    return true;
  }

  function setParticleSizeScale(value) {
    if (!validParticleSizeScale(value)) return false;
    particleSizeScale = Number(value);
    points.material.size = WIRE_POINT_SIZE * particleSizeScale;
    points.material.opacity = opacityForParticleSize(0.48, particleSizeScale);
    colorsDirty = true;
    lens.setParticleSizeScale(particleSizeScale);
    return true;
  }

  function setEnabled(value) {
    enabled = Boolean(value);
    points.visible = enabled && boardDriftVisible && positions.length > 0;
    if (points.visible) updatePositions();
    syncLens();
  }

  function setBoardDriftVisible(value) {
    boardDriftVisible = Boolean(value);
    setEnabled(enabled);
  }

  function setChargeColorEnabled(value) {
    chargeColorEnabled = Boolean(value);
    colorsDirty = true;
    syncLens();
  }

  function setAnalysis(next) {
    currentByWire = next?.wireCurrents ?? {};
    capacitorVoltages = next?.state?.capacitorVoltages ?? {};
    for (const wire of wires) {
      wire.currentA = Number(currentByWire[wire.id]) || 0;
      const node = wire.fromKey ? next?.pinNodes?.[wire.fromKey] : undefined;
      const voltage = node !== undefined ? next?.nodeVoltages?.[node] : null;
      wire.voltageV = Number.isFinite(voltage) ? voltage : 0;
    }
    colorsDirty = true;
  }

  function syncLens() {
    const wire = targetWireId && wireById.get(targetWireId);
    lens.group.visible = Boolean(wire?.anchor);
    if (!wire) return false;
    const anchor = wire.anchor;
    if (anchor) lens.group.position.set(anchor.x + 1.6, anchor.y + 0.65, 1.46);
    lens.setTint(colorForWire(wire, chargeColorEnabled).rgb);
    lens.updatePositions(lensPhase);
    lensPositionsDirty = false;
    return lens.group.visible;
  }

  function setTargetWire(wireId, anchor) {
    const next = typeof wireId === 'string' && wireById.has(wireId) ? wireId : null;
    if (next !== targetWireId) {
      lensPhase = 0;
      lensAbsoluteTravelMeters = 0;
    }
    targetWireId = next;
    const wire = targetWireId && wireById.get(targetWireId);
    if (wire) wire.anchor = anchor ?? wire.anchor ?? null;
    return syncLens();
  }

  function advance(modelSeconds, signalTravel = 0) {
    if (!Number.isFinite(modelSeconds) || modelSeconds <= 0) return;
    let targetStep = 0;
    for (const wire of wires) {
      let nextState = 'steady';
      let strongestChargeRate = 0;
      for (const capacitor of wire.capacitorConnections) {
        const voltage = Number(capacitorVoltages[capacitor.id]);
        if (!Number.isFinite(voltage)) continue;
        const previous = wire.previousCapacitorVoltages[capacitor.id];
        if (Number.isFinite(previous)) {
          const absoluteVoltageRate = (Math.abs(voltage) - Math.abs(previous)) /
            modelSeconds;
          const chargeRate = Math.abs(voltage - previous) / modelSeconds *
            (Number(capacitor.capacitanceF) || 0);
          if (chargeRate > strongestChargeRate &&
            Math.abs(absoluteVoltageRate) > CHARGE_TREND_VOLTS_PER_SECOND) {
            strongestChargeRate = chargeRate;
            nextState = absoluteVoltageRate > 0 ? 'charging' : 'discharging';
          }
        }
        wire.previousCapacitorVoltages[capacitor.id] = voltage;
      }
      wire.chargeRateCoulombsPerSecond = strongestChargeRate;
      if (nextState !== wire.chargingState) {
        wire.chargingState = nextState;
        colorsDirty = true;
      }
      const drift = electronDriftMetersPerSecond(wire.currentA, { areaMm2 }) || 0;
      wire.pulseOffset = advancePulseOffset(wire.pulseOffset, pulsePitch(wire.route.length),
        wire.currentA, signalTravel);
      const step = drift * modelSeconds;
      if (!step) continue;
      wire.displacementMeters += step;
      if (wire.id === targetWireId) targetStep = step;
      absoluteCarrierTravelMeters += Math.abs(step);
      // Upload geometry at render time. Accumulate even subpixel displacement.
      if (Math.abs(wire.displacementMeters - wire.lastUploadedDisplacementMeters) >= 1e-8) {
        wholeWirePositionsDirty = true;
      }
    }
    if (targetStep) {
      lensPhase = wrap(lensPhase + targetStep / FLOW_LENS_LENGTH_METERS, 1);
      lensAbsoluteTravelMeters += Math.abs(targetStep);
      lensPositionsDirty = true;
    }
  }

  function resetMotion() {
    absoluteCarrierTravelMeters = 0;
    lensPhase = 0;
    lensAbsoluteTravelMeters = 0;
    for (const wire of wires) {
      wire.displacementMeters = 0;
      wire.pulseOffset = 0;
      wire.previousCapacitorVoltages = {};
      wire.chargingState = 'steady';
      wire.chargeRateCoulombsPerSecond = 0;
    }
    wholeWirePositionsDirty = true;
    lensPositionsDirty = true;
    colorsDirty = true;
  }

  function motionSnapshot() {
    return {
      travel: absoluteCarrierTravelMeters,
      wires: wires.map(({ id, displacementMeters, chargingState, chargeRateCoulombsPerSecond, pulseOffset }) =>
        [id, displacementMeters, chargingState, chargeRateCoulombsPerSecond, pulseOffset]),
    };
  }

  function applyMotionSnapshot(snapshot) {
    absoluteCarrierTravelMeters = snapshot.travel;
    for (const [id, displacementMeters, chargingState, chargeRate, pulseOffset] of snapshot.wires) {
      const wire = wireById.get(id);
      if (!wire) continue;
      wire.displacementMeters = displacementMeters;
      wire.chargingState = chargingState;
      wire.chargeRateCoulombsPerSecond = chargeRate;
      wire.pulseOffset = pulseOffset;
    }
    wholeWirePositionsDirty = true;
    colorsDirty = true;
  }

  /** Upload accumulated substeps once just before the visible 3D render. */
  function flush() {
    if (colorsDirty && (points.visible || lens.group.visible)) updateColors();
    if (wholeWirePositionsDirty && points.visible) updatePositions();
    if (lensPositionsDirty && lens.group.visible) {
      lens.updatePositions(lensPhase);
      lensPositionsDirty = false;
    }
  }

  function signalWires() {
    return wires.filter(({ currentA }) => Math.abs(currentA) > SIGNAL_VISIBLE_CURRENT_A)
      .map((wire) => ({
        id: wire.id, offset: wire.pulseOffset, length: wire.route.length,
        pitch: pulsePitch(wire.route.length), color: colorForWire(wire, chargeColorEnabled).colorHex,
      }));
  }

  function carrierRoutes() {
    return wires.map((wire) => {
      const route = wire.route;
      const tint = colorForWire(wire, chargeColorEnabled).rgb;
      return { id: `wire:${wire.id}`, from: wire.fromKey ?? `${wire.id}:start`,
        to: wire.toKey ?? `${wire.id}:end`, length: route.length, currentA: wire.currentA,
        inside: false, sample(arc, emit) {
          const segment = segmentAt(route, arc);
          const along = arc - segment.start;
          emit(segment.from.x + segment.tx * along, segment.from.y + segment.ty * along,
            segment.from.z + segment.tz * along, tint, 0, segment.nx, segment.ny, Math.abs(segment.tz) > 0.9);
        } };
    });
  }

  function drawPulses(emit) {
    for (const wire of wires) {
      if (Math.abs(wire.currentA) <= SIGNAL_VISIBLE_CURRENT_A) continue;
      const tint = colorForWire(wire, chargeColorEnabled).rgb;
      forEachPulse(wire.route.length, wire.pulseOffset, wire.currentA, (arc, brightness) => {
        const segment = segmentAt(wire.route, arc);
        const along = arc - segment.start;
        emit(segment.from.x + segment.tx * along, segment.from.y + segment.ty * along,
          segment.from.z + segment.tz * along + 0.045, tint, brightness);
      });
    }
  }

  function summary() {
    const visibleMarkers = wires.reduce((sum, wire) => sum + wire.count, 0);
    const totalRepresentedMobileElectrons = wires.reduce((sum, wire) => sum +
      COPPER_ATOMS_PER_M3 * areaMm2 * 1e-6 *
      wire.route.length * DEFAULT_METERS_PER_UNIT, 0);
    const target = targetWireId && wireById.get(targetWireId);
    const expectedMobileElectrons = COPPER_ATOMS_PER_M3 *
      FLOW_LENS_FILAMENT_AREA_M2 * FLOW_LENS_LENGTH_METERS;
    const driftMetersPerModelSecond = target ?
      electronDriftMetersPerSecond(target.currentA, { areaMm2 }) || 0 : 0;
    const chargeWires = wires.map((wire) => {
      const tint = colorForWire(wire, chargeColorEnabled);
      return {
        wireId: wire.id,
        voltageV: wire.voltageV,
        trend: wire.chargingState === 'charging' ? 'rising'
          : wire.chargingState === 'discharging' ? 'falling' : 'steady',
        capacitorAdjacent: wire.capacitorAdjacent,
        chargingState: wire.capacitorAdjacent ? wire.chargingState : 'steady',
        colorHex: tint.colorHex,
        markerCount: wire.count,
      };
    });
    const chargingWireCount = chargeWires.filter((wire) =>
      wire.chargingState === 'charging').length;
    const dischargingWireCount = chargeWires.filter((wire) =>
      wire.chargingState === 'discharging').length;
    return {
      enabled,
      visibleMarkers: enabled ? visibleMarkers : 0,
      totalRepresentedMobileElectrons,
      representedElectronsPerMarker: visibleMarkers ?
        totalRepresentedMobileElectrons / visibleMarkers : 0,
      absoluteCarrierTravelMeters,
      particleSizeScale,
      markerSize: points.material.size,
      chargeColor: {
        enabled: chargeColorEnabled,
        coloredMarkers: enabled && chargeColorEnabled ? chargeWires.reduce((sum, wire) =>
          sum + (Math.abs(wire.voltageV) > 0.05 ? wire.markerCount : 0), 0) : 0,
        chargingWireCount,
        dischargingWireCount,
        positiveWireCount: chargeWires.filter((wire) => wire.voltageV > 0.05).length,
        negativeWireCount: chargeWires.filter((wire) => wire.voltageV < -0.05).length,
        activeState: chargingWireCount && dischargingWireCount ? 'mixed'
          : chargingWireCount ? 'charging'
            : dischargingWireCount ? 'discharging' : 'steady',
        wires: chargeWires,
      },
      wireMotion: wires.map((wire) => ({
        wireId: wire.id,
        currentA: wire.currentA,
        displacementMeters: wire.displacementMeters,
      })),
      lens: target && lens.group.visible ? {
        wireId: target.id,
        lengthMicrometers: FLOW_LENS_LENGTH_METERS * 1e6,
        filamentAreaNm2: FLOW_LENS_FILAMENT_AREA_M2 * 1e18,
        expectedMobileElectrons,
        visibleGlyphs: FLOW_LENS_MARKERS,
        representedElectronsPerGlyph: expectedMobileElectrons / FLOW_LENS_MARKERS,
        driftMetersPerModelSecond,
        phase: lensPhase,
        absoluteTravelMeters: lensAbsoluteTravelMeters,
        traversalModelSeconds: driftMetersPerModelSecond ?
          FLOW_LENS_LENGTH_METERS / Math.abs(driftMetersPerModelSecond) : null,
      } : null,
    };
  }

  function dispose() {
    scene.remove(points, lens.group);
    geometry.dispose();
    points.material.dispose();
    lens.dispose();
    texture.dispose();
  }

  return { setDocument, updateWire, setAreaMm2, resetMotion, motionSnapshot, applyMotionSnapshot,
    setBoardDriftVisible, signalWires, carrierRoutes, drawPulses,
    displacementFor: (wireId) => wireById.get(wireId)?.displacementMeters ?? 0,
    setParticleSizeScale,
    setEnabled, setChargeColorEnabled, setAnalysis, setTargetWire, advance, flush, summary, dispose,
    points, lens: lens.group };
}
