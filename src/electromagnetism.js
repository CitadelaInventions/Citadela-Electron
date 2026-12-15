import * as THREE from 'three';
import { getComponentDefinition } from './componentCatalog.js';

// The circuit editor has no physical dimensions. This explicit scale makes the
// displayed field estimate dimensional while keeping its geometry assumptions visible.
export const SCENE_METERS_PER_UNIT = 0.01;
export const MU0 = 1.25663706127e-6; // N/A², CODATA 2022.
export const FIELD_SAMPLE_Z = 1.05; // Scene units, above the component bodies.
const WIRE_Z = 0.16;
const BODY_Z = 0.52;
const MIN_RADIUS_METERS = 0.0005;
const MIN_CURRENT_AMPERES = 1e-7;
const MAX_SOURCES = 384;
const UPDATE_INTERVAL_MS = 100;

function finite(value) { return Number.isFinite(value) ? value : 0; }

function rotateLocal(part, x, y, z = BODY_Z) {
  const angle = finite(Number(part.rotation)) * Math.PI / 180;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return { x: finite(Number(part.x)) + x * c - y * s,
    y: finite(Number(part.y)) + x * s + y * c, z };
}

function addSegment(sources, a, b, current, sourceId, kind, componentId = null) {
  if (!a || !b || !Number.isFinite(current) || Math.abs(current) < MIN_CURRENT_AMPERES) return;
  if (![a.x, a.y, a.z, b.x, b.y, b.z].every(Number.isFinite)) return;
  const length = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
  if (length < 1e-4) return;
  sources.push({ a, b, current, sourceId, kind, componentId,
    priority: Math.abs(current) * (kind === 'coil' ? 4 : 1) });
}

function addPolyline(sources, points, current, sourceId, kind, componentId = null) {
  for (let index = 0; index < points.length - 1; index += 1) {
    addSegment(sources, points[index], points[index + 1], current,
      sourceId, kind, componentId);
  }
}

function addHelix(sources, part, current) {
  // Four visible turns along the inductor's x axis; the actual turn count and
  // core permeability are unspecified in the circuit model.
  const points = [];
  for (let index = 0; index <= 64; index += 1) {
    const t = index / 64;
    const angle = t * Math.PI * 8;
    points.push(rotateLocal(part, -0.48 + 0.96 * t,
      0.18 * Math.cos(angle), 0.51 + 0.18 * Math.sin(angle)));
  }
  addPolyline(sources, points, current, part.id, 'coil', part.id);
}

function addWinding(sources, part, current, type) {
  // The winding is a three-loop air-core approximation of the visible coil.
  // It does not imply a known iron-core permeability or motor pole layout.
  const xPositions = type === 'relay' ? [-0.37, -0.25, -0.13] : [-0.19, 0, 0.19];
  const cy = type === 'relay' ? -0.09 : 0;
  const radius = type === 'relay' ? 0.15 : 0.29;
  const z = type === 'relay' ? 0.53 : 0.51;
  for (const x of xPositions) {
    const points = [];
    for (let index = 0; index <= 24; index += 1) {
      const angle = index * Math.PI * 2 / 24;
      points.push(rotateLocal(part, x, cy + radius * Math.cos(angle),
        z + radius * Math.sin(angle)));
    }
    addPolyline(sources, points, current, part.id, 'coil', part.id);
  }
}

/** Construct the visible conductors used in the quasi-static field estimate. */
export function buildMagneticSources(document, analysis, {
  routeWire, getPinPosition, maxSources = MAX_SOURCES,
} = {}) {
  const sources = [];
  if (!document || !analysis || !routeWire || !getPinPosition) return sources;
  const components = document.components || [];
  for (const wire of document.wires || []) {
    const current = finite(Number(analysis.wireCurrents?.[wire.id]));
    if (Math.abs(current) < MIN_CURRENT_AMPERES) continue;
    const route = routeWire(wire, components);
    if (!Array.isArray(route)) continue;
    addPolyline(sources, route.map((p) => ({ x: p.x, y: p.y, z: WIRE_Z })),
      current, wire.id, 'wire');
  }
  for (const part of components) {
    const readout = analysis.componentReadouts?.[part.id];
    if (!readout) continue;
    const modelType = getComponentDefinition(part.type)?.electricalModel ?? part.type;
    const current = finite(Number(readout.current));
    const pair = (from, to, amperes = current, kind = 'component') => {
      const a = getPinPosition(part, from);
      const b = getPinPosition(part, to);
      if (a && b) addSegment(sources, { ...a, z: BODY_Z }, { ...b, z: BODY_Z },
        amperes, part.id, kind, part.id);
    };
    switch (modelType) {
      case 'ground':
        break;
      case 'capacitor':
        // Equivalent displacement current estimates the external field during
        // charging. This is not an electron path across the dielectric.
        pair('a', 'b', current, 'displacement');
        break;
      case 'inductor': addHelix(sources, part, current); break;
      case 'dc_motor': addWinding(sources, part, current, 'dc_motor'); break;
      case 'servo': addWinding(sources, part,
        finite(Number(readout.supplyCurrent)), 'servo'); break;
      case 'relay':
        addWinding(sources, part, finite(Number(readout.coilCurrent)), 'relay');
        pair('contactA', 'contactB', current);
        break;
      case 'rgb_led':
        for (const [pin, name] of [['r', 'red'], ['g', 'green'], ['b', 'blue']]) {
          pair(pin, 'k', finite(Number(readout[`${name}Current`])));
        }
        break;
      case 'potentiometer':
        pair('a', 'w', current);
        // The simulator does not expose the second branch current directly.
        break;
      case 'vsource':
      case 'acsource':
      case 'solar_cell':
      case 'thermocouple':
      case 'battery': pair('p', 'n'); break;
      case 'spdt_switch':
      case 'bridge_rectifier':
        for (const branch of analysis.componentPaths?.[part.id] || []) {
          pair(branch.fromPin, branch.toPin, finite(Number(branch.currentA)));
        }
        break;
      case 'phototransistor': pair('c', 'e'); break;
      case 'arduino_uno':
      case 'arduino_nano': pair('vcc', 'gnd', finite(Number(readout.supplyCurrent))); break;
      case 'logic_input':
      case 'clock': break; // No modeled internal return path.
      case 'npn': pair('c', 'e'); break;
      case 'pnp': pair('e', 'c'); break;
      case 'nmos': pair('d', 's'); break;
      case 'pmos': pair('s', 'd'); break;
      default: pair('a', 'b'); break;
    }
  }
  sources.sort((a, b) => b.priority - a.priority ||
    String(a.sourceId).localeCompare(String(b.sourceId)));
  const bounded = sources.slice(0, Math.max(0, maxSources));
  bounded.truncatedSources = sources.length - bounded.length;
  return bounded;
}

function activeComponentResponse(document, analysis) {
  const activeComponentIds = [];
  const coilComponentIds = [];
  for (const part of document?.components || []) {
    const readout = analysis?.componentReadouts?.[part.id];
    const modelType = getComponentDefinition(part.type)?.electricalModel ?? part.type;
    if (!readout || ['ground', 'logic_input', 'clock'].includes(modelType)) continue;
    const current = finite(Number(readout.current));
    const coilCurrent = modelType === 'relay'
      ? finite(Number(readout.coilCurrent))
      : modelType === 'servo' ? finite(Number(readout.supplyCurrent)) : current;
    const channelCurrent = modelType === 'rgb_led'
      ? Math.max(...['red', 'green', 'blue'].map((name) =>
        Math.abs(finite(Number(readout[`${name}Current`]))))) : 0;
    if (Math.max(Math.abs(current), Math.abs(coilCurrent), channelCurrent)
      < MIN_CURRENT_AMPERES) continue;
    activeComponentIds.push(part.id);
    if (['inductor', 'dc_motor', 'relay', 'servo'].includes(modelType) &&
      Math.abs(coilCurrent) >= MIN_CURRENT_AMPERES) coilComponentIds.push(part.id);
  }
  return { activeComponentIds, coilComponentIds };
}

/** Finite straight-segment Biot–Savart field, returned in tesla. */
export function magneticFieldAt(point, sources, metersPerUnit = SCENE_METERS_PER_UNIT) {
  let bx = 0, by = 0, bz = 0;
  const scale = Number.isFinite(metersPerUnit) && metersPerUnit > 0
    ? metersPerUnit : SCENE_METERS_PER_UNIT;
  const px = point.x * scale, py = point.y * scale, pz = point.z * scale;
  for (const source of sources) {
    const ax = source.a.x * scale, ay = source.a.y * scale, az = source.a.z * scale;
    const dx = (source.b.x - source.a.x) * scale;
    const dy = (source.b.y - source.a.y) * scale;
    const dz = (source.b.z - source.a.z) * scale;
    const length = Math.hypot(dx, dy, dz);
    if (length < 1e-9) continue;
    const ux = dx / length, uy = dy / length, uz = dz / length;
    const rx = px - ax, ry = py - ay, rz = pz - az;
    const along = rx * ux + ry * uy + rz * uz;
    const qx = rx - along * ux, qy = ry - along * uy, qz = rz - along * uz;
    const rho = Math.hypot(qx, qy, qz);
    if (rho < 1e-12) continue;
    const regularizedRho = Math.max(rho, MIN_RADIUS_METERS);
    const endAlong = length - along;
    const integral = along / Math.hypot(regularizedRho, along)
      + endAlong / Math.hypot(regularizedRho, endAlong);
    const magnitude = MU0 * source.current * integral /
      (4 * Math.PI * regularizedRho * rho);
    bx += magnitude * (uy * qz - uz * qy);
    by += magnitude * (uz * qx - ux * qz);
    bz += magnitude * (ux * qy - uy * qx);
  }
  return { x: bx, y: by, z: bz };
}

/** An intentionally sparse vector overlay; arrow length is visual, not a ruler. */
export function createMagneticFieldOverlay(scene, { routeWire, getPinPosition, camera, target }) {
  const group = new THREE.Group();
  group.name = 'Magnetic field estimate';
  group.visible = false;
  scene.add(group);
  const samples = [];
  for (let y = -4.8; y <= 4.8; y += 1.6) {
    for (let x = -8; x <= 8; x += 1.6) {
      const sample = { x, y, z: FIELD_SAMPLE_Z };
      const arrow = new THREE.ArrowHelper(new THREE.Vector3(0, 0, 1),
        new THREE.Vector3(x, y, FIELD_SAMPLE_Z), 0.25, 0x6bd6df, 0.08, 0.045);
      arrow.visible = false;
      arrow.line.material.transparent = true;
      arrow.line.material.opacity = 0.65;
      arrow.line.material.depthWrite = false;
      arrow.cone.material.transparent = true;
      arrow.cone.material.opacity = 0.82;
      arrow.cone.material.depthWrite = false;
      group.add(arrow);
      samples.push({ sample, arrow });
    }
  }
  let document = null;
  let analysis = null;
  let enabled = false;
  let dirty = false;
  let lastUpdate = -Infinity;
  let lastVisualScale = 1;
  let summary = { peakTesla: 0, activeSources: 0,
    sampledPoints: samples.length, sceneMetersPerUnit: SCENE_METERS_PER_UNIT,
    sampleHeightMeters: (FIELD_SAMPLE_Z - WIRE_Z) * SCENE_METERS_PER_UNIT,
    truncatedSources: 0, activeComponentIds: [], coilComponentIds: [] };

  function refreshResponseIds() {
    summary = { ...summary, ...activeComponentResponse(document, analysis) };
  }
  function setDocument(next) { document = next; dirty = true; refreshResponseIds(); }
  function setAnalysis(next) {
    analysis = next;
    dirty = true;
    refreshResponseIds();
    update(); // Keep the numeric readout current in the schematic view too.
  }
  function setEnabled(next) {
    enabled = Boolean(next);
    group.visible = enabled;
    dirty = true;
  }
  function update(now = performance.now()) {
    const distance = camera && target ? camera.position.distanceTo(target) : 20;
    const visualScale = Math.max(0.18, Math.min(1.25, distance / 20));
    if (Math.abs(visualScale - lastVisualScale) > 0.04) dirty = true;
    if (!enabled || !dirty || now - lastUpdate < UPDATE_INTERVAL_MS) return;
    lastUpdate = now;
    lastVisualScale = visualScale;
    dirty = false;
    const sources = buildMagneticSources(document, analysis,
      { routeWire, getPinPosition });
    let peak = 0;
    for (const { sample, arrow } of samples) {
      const field = magneticFieldAt(sample, sources);
      const strength = Math.hypot(field.x, field.y, field.z);
      peak = Math.max(peak, strength);
      if (strength < 3e-7) { arrow.visible = false; continue; }
      arrow.visible = true;
      arrow.setDirection(new THREE.Vector3(field.x, field.y, field.z).normalize());
      const emphasis = Math.min(1, Math.sqrt(strength / 2e-5));
      const length = (0.20 + emphasis * 0.72) * visualScale;
      arrow.setLength(length, Math.min(0.17 * visualScale, length * 0.31),
        0.12 * visualScale);
      arrow.setColor(new THREE.Color(field.z >= 0 ? 0x79edf4 : 0xffc788));
    }
    summary = { ...summary, peakTesla: peak, activeSources: sources.length,
      truncatedSources: sources.truncatedSources || 0 };
  }
  function getSummary() { return { ...summary,
    activeComponentIds: [...summary.activeComponentIds],
    coilComponentIds: [...summary.coilComponentIds] }; }
  function dispose() {
    for (const { arrow } of samples) {
      arrow.line.geometry.dispose();
      arrow.line.material.dispose();
      arrow.cone.geometry.dispose();
      arrow.cone.material.dispose();
    }
    scene.remove(group);
  }
  return { setDocument, setAnalysis, setEnabled, update, summary: getSummary, dispose };
}
