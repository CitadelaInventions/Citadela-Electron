import assert from 'node:assert/strict';
import * as THREE from 'three';
import { COMPONENT_LIST, createComponent } from '../src/componentCatalog.js';
import { componentBehavior, componentBehaviorReadings } from '../src/componentBehavior.js';
import { createComponentEffect } from '../src/componentEffect.js';
import { createCapacitorChargePresentation } from '../src/capacitorCharge.js';
import { createCarrierNetwork } from '../src/carrierNetwork.js';
import { createComponentFlowOverlay, RESISTOR_FOCUS_MARKERS,
  RESISTOR_FOCUS_POINT_SIZE, INTERIOR_POINT_SCALE } from '../src/componentFlow.js';
import { analyzeCircuit, createDefaultCircuit } from '../src/circuitModel.js';
import { electronDriftMetersPerSecond } from '../src/electronPhysics.js';
import { DEFAULT_METERS_PER_UNIT } from '../src/timePhysics.js';

function overlayFor(component, branch, readout = {}) {
  const scene = new THREE.Scene();
  const overlay = createComponentFlowOverlay(scene);
  overlay.setDocument({ components: [component], wires: [] });
  overlay.setAnalysis({
    componentPaths: { [component.id]: branch ? [branch] : [] },
    componentReadouts: { [component.id]: readout },
    pinCurrents: {},
    nodeVoltages: {},
    pinNodes: {},
    state: { pinVoltages: {}, capacitorVoltages: {} },
  });
  overlay.flush();
  return overlay;
}

// Use the real solver branch current. Positive resistor current is a→b,
// so the overlay's physical electron drift is in the opposite direction.
const document = createDefaultCircuit();
const analysis = analyzeCircuit(document);
assert.equal(analysis.componentPaths.R1[0].fromPin, 'a');
assert.equal(analysis.componentPaths.R1[0].toPin, 'b');
const network = createCarrierNetwork();
const currentForTestDrift = -DEFAULT_METERS_PER_UNIT / electronDriftMetersPerSecond(-1, { areaMm2: 1 });
const route = (id, from, to, startX, inside = false) => ({
  id, from, to, inside, currentA: currentForTestDrift, length: 1,
  sample: (distance, emit) => emit(startX + distance, 0, 0, [0.4, 0.8, 1],
    inside ? Math.min(1, distance * 4, (1 - distance) * 4) : 0, 0, 1, false),
});
const routes = [
  route('input-wire', 'source', 'terminal-a', 0),
  route('inside', 'terminal-a', 'terminal-b', 1, true),
  route('output-wire', 'terminal-b', 'return', 2),
];
const carrierSettings = { areaMm2: 1 };
const findLeadingCarrier = (id) => {
  let marker;
  network.draw((x, y, z, _tint, _brightness, scale, carrierId) => {
    if (carrierId === id) marker = { x, y, z, scale };
  });
  return marker;
};
network.update(routes, 0, carrierSettings);
const cloud = [];
network.draw((x, y, z) => { if (x > 0.3 && x < 0.7) cloud.push({ y, z }); });
assert.ok(cloud.length > 400, 'The wire must retain its dense population');
assert.ok(Math.max(...cloud.map(({ y }) => y)) - Math.min(...cloud.map(({ y }) => y)) > 0.05);
assert.ok(Math.max(...cloud.map(({ z }) => z)) - Math.min(...cloud.map(({ z }) => z)) > 0.05);
const starting = findLeadingCarrier(600);
assert.equal(starting.scale, 1);
const beforeTerminal = 0.999 - starting.x;
network.update(routes, beforeTerminal, carrierSettings);
const arriving = findLeadingCarrier(600);
network.update(routes, beforeTerminal + 0.002, carrierSettings);
const entering = findLeadingCarrier(600);
assert.ok(Math.hypot(entering.x - arriving.x, entering.y - arriving.y, entering.z - arriving.z) < 0.005,
  'The group should preserve its cross-section position while passing from wire to part');
network.update(routes, 1.35 - starting.x, carrierSettings);
const inside = findLeadingCarrier(600);
assert.ok(Math.abs(inside.x - 1.35) < 1e-8 && inside.scale > 1);
network.update(routes, 2.35 - starting.x, carrierSettings);
const leaving = findLeadingCarrier(600);
assert.ok(Math.abs(leaving.x - 2.35) < 1e-8 && leaving.scale === 1);
assert.ok(network.terminalHandoffs >= 2);
const openGap = [routes[0], routes[2]];
network.reset();
network.update(openGap, 0, carrierSettings);
network.update(openGap, 0.75, carrierSettings);
assert.equal(findLeadingCarrier(600), undefined, 'A terminated route must not jump to the opposite contact');

const scene = new THREE.Scene();
const live = createComponentFlowOverlay(scene);
live.setDocument(document);
live.setAnalysis(analysis);
const initial = live.summary();
assert.ok(initial.visibleMarkers > 0);
assert.ok(initial.activeMarkers > 0);
assert.equal(initial.components.find((component) => component.componentId === 'R1')
  .paths[0].currentA, analysis.componentPaths.R1[0].currentA);
assert.equal(live.points.material.depthTest, false);
assert.equal(live.setFocusResistor('R1'), true);
live.flush();
assert.equal(live.summary().focusedResistor.markerCount, RESISTOR_FOCUS_MARKERS);
assert.equal(live.summary().components.find((component) =>
  component.componentId === 'R1').paths[0].kind, 'resistive-spiral');
assert.equal(live.focusPoints.material.size, RESISTOR_FOCUS_POINT_SIZE);
assert.ok(live.focusPoints.material.size > live.points.material.size * 3);
const fullSizes = live.points.geometry.attributes.pointSizeScale.array;
assert.ok(Math.min(...fullSizes) < 1.05, 'Lead particles should match the base wire diameter');
assert.ok(Math.max(...fullSizes) >= Math.fround(INTERIOR_POINT_SCALE));
const normalInteriorSize = live.points.material.size;
const originalCurrent = live.summary().components.find((component) =>
  component.componentId === 'R1').paths[0].currentA;
assert.equal(live.setParticleSizeScale(4), true);
assert.equal(live.points.material.size, normalInteriorSize * 4);
assert.equal(live.focusPoints.material.size, RESISTOR_FOCUS_POINT_SIZE * 4);
assert.equal(live.summary().focusedResistor.markerSize, RESISTOR_FOCUS_POINT_SIZE * 4);
assert.equal(live.summary().components.find((component) =>
  component.componentId === 'R1').paths[0].currentA, originalCurrent);
assert.equal(live.setParticleSizeScale(7), false);
assert.equal(live.points.material.size, normalInteriorSize * 4);
assert.equal(live.setParticleSizeScale(1), true);
assert.equal(live.focusPoints.visible, true);
assert.equal(live.focusGuide.visible, true);
const focusXs = [], focusYs = [], focusZs = [];
for (let index = 0; index < RESISTOR_FOCUS_MARKERS; index += 1) {
  focusXs.push(live.focusPoints.geometry.attributes.position.getX(index));
  focusYs.push(live.focusPoints.geometry.attributes.position.getY(index));
  focusZs.push(live.focusPoints.geometry.attributes.position.getZ(index));
}
assert.ok(Math.max(...focusYs) - Math.min(...focusYs) > 0.16);
assert.ok(Math.max(...focusZs) - Math.min(...focusZs) > 0.16);
assert.ok(Math.max(...focusXs) - Math.min(...focusXs) > 0.7);
const focusedBefore = live.focusPoints.geometry.attributes.position.array.slice();
const resistorBefore = live.points.geometry.attributes.position.array.slice();
live.advance(1);
live.flush();
assert.ok(live.summary().absoluteCarrierTravelMeters > 0);
assert.ok(live.points.geometry.attributes.position.array.some((value, index) =>
  Math.abs(value - resistorBefore[index]) > 1e-5),
'Powered component markers should change 3D positions');
assert.ok(live.focusPoints.geometry.attributes.position.array.some((value, index) =>
  Math.abs(value - focusedBefore[index]) > 1e-5),
  'Magnified resistor markers should move with solved current');
live.setEnabled(false);
assert.equal(live.focusPoints.visible, false);
live.setEnabled(true);
assert.equal(live.focusPoints.visible, true);
live.dispose();
assert.equal(scene.children.length, 0);

// Charging capacitor plates never acquire markers in the dielectric gap.
const capacitor = createComponent('capacitor', 0, 0, 'C');
const cap = overlayFor(capacitor, { fromPin: 'a', toPin: 'b', currentA: 1 });
assert.equal(cap.summary().capacitorPlatePaths, 2);
const capAnalysis = (voltage) => ({
  componentPaths: { C: [{ fromPin: 'a', toPin: 'b', currentA: 1 }] },
  componentReadouts: { C: {} }, pinCurrents: {}, nodeVoltages: {}, pinNodes: {},
  state: { pinVoltages: {}, capacitorVoltages: { C: voltage } },
});
cap.setAnalysis(capAnalysis(1));
cap.advance(1);
cap.setAnalysis(capAnalysis(2));
cap.advance(1);
cap.flush();
const chargingTint = cap.points.geometry.attributes.color.array.slice(0, 3);
cap.setAnalysis(capAnalysis(0.5));
cap.advance(1);
cap.flush();
const dischargingTint = cap.points.geometry.attributes.color.array.slice(0, 3);
assert.ok(dischargingTint.some((value, index) => Math.abs(value - chargingTint[index]) > 0.01),
  'Capacitor interior markers should change color between charging and discharging');
cap.setChargeColorEnabled(false);
cap.flush();
assert.ok(cap.points.geometry.attributes.color.array.some((value, index) =>
  index < 3 && Math.abs(value - dischargingTint[index]) > 0.01),
  'Turning off charge colors should restore teal component markers');
for (let i = 0; i < cap.points.geometry.attributes.position.count; i += 1) {
  const x = cap.points.geometry.attributes.position.getX(i);
  assert.ok(Math.abs(x) > 0.20, `carrier at x=${x} entered capacitor dielectric`);
}
const beforeMove = cap.points.geometry.attributes.position.array.slice(0, 3);
assert.equal(cap.updateComponent('C', { ...capacitor, x: 2, rotation: 90 }), true);
cap.flush();
const afterMove = cap.points.geometry.attributes.position.array.slice(0, 3);
assert.ok(Math.hypot(...afterMove.map((value, index) => value - beforeMove[index])) > 1);
cap.dispose();

// Surface markers represent stored charge even while DC current is zero.
const plateCharge = createCapacitorChargePresentation();
const [electrons, positiveSurface] = plateCharge.group.children;
plateCharge.update(0, false);
assert.equal(electrons.geometry.drawRange.count, 0);
plateCharge.update(0.7, true);
assert.equal(plateCharge.negativePlate, 'b');
const initialPopulation = plateCharge.settledCount;
const carrierX = (index) => electrons.geometry.attributes.position.getX(index);
const travelingDuringCharge = carrierX(initialPopulation);
plateCharge.update(0.71, true);
assert.ok(carrierX(initialPopulation) < travelingDuringCharge, 'The incoming excess electron approaches the inner face');
plateCharge.update(0.7, true);
assert.equal(carrierX(initialPopulation), travelingDuringCharge, 'Discharge reverses the path into the lead');
plateCharge.update(7, false);
assert.ok(plateCharge.settledCount > initialPopulation);
assert.equal(electrons.geometry.drawRange.count, plateCharge.settledCount);
assert.ok(carrierX(0) > 0.135 && carrierX(0) < 0.225, 'Settled electrons stay within the plate');
assert.ok(positiveSurface.geometry.attributes.position.getX(0) < -0.135);
plateCharge.update(-7, false);
assert.equal(plateCharge.negativePlate, 'a');
assert.ok(carrierX(0) < -0.135);
assert.ok(positiveSurface.geometry.attributes.position.getX(0) > 0.135);
plateCharge.update(0, true);
assert.equal(positiveSurface.geometry.drawRange.count, 0);
assert.equal(electrons.geometry.drawRange.count, 0);
plateCharge.setSize(2);
assert.equal(electrons.material.size, positiveSurface.material.size);
for (const points of plateCharge.group.children) {
  points.geometry.dispose();
  points.material.map.dispose();
  points.material.dispose();
}

// Open contacts have two disconnected terminal stubs; closing creates one
// conducting route that actually reaches the center of the component.
const switchComponent = createComponent('switch', 0, 0, 'S');
const switchFlow = overlayFor(switchComponent,
  { fromPin: 'a', toPin: 'b', currentA: 0 }, { closed: false });
assert.equal(switchFlow.summary().openContactPaths, 2);
for (let i = 0; i < switchFlow.points.geometry.attributes.position.count; i += 1) {
  assert.ok(Math.abs(switchFlow.points.geometry.attributes.position.getX(i)) > 0.20);
}
switchFlow.setAnalysis({
  componentPaths: { S: [{ fromPin: 'a', toPin: 'b', currentA: 0.3 }] },
  componentReadouts: { S: { closed: true } }, pinCurrents: {},
  nodeVoltages: {}, pinNodes: {}, state: { pinVoltages: {} },
});
switchFlow.flush();
assert.equal(switchFlow.summary().openContactPaths, 0);
assert.ok(Array.from({ length: switchFlow.points.geometry.attributes.position.count },
  (_, i) => switchFlow.points.geometry.attributes.position.getX(i))
  .some((x) => Math.abs(x) < 0.03));
switchFlow.dispose();

// Source internals and insulated MOS gates do not form a fabricated metal
// path between their terminals.
const battery = createComponent('battery', 0, 0, 'B');
const batteryFlow = overlayFor(battery, { fromPin: 'p', toPin: 'n', currentA: -1 });
assert.deepEqual(batteryFlow.summary().components[0].paths.map((path) => path.kind),
  ['terminal-stub', 'terminal-stub']);
for (let i = 0; i < batteryFlow.points.geometry.attributes.position.count; i += 1) {
  assert.ok(Math.abs(batteryFlow.points.geometry.attributes.position.getY(i)) > 0.20);
}
batteryFlow.dispose();
const mos = overlayFor(createComponent('nmos', 0, 0, 'M'),
  { fromPin: 'g', toPin: 's', currentA: 1e-8 });
assert.deepEqual(mos.summary().components[0].paths.map((path) => path.kind),
  ['insulated-gate', 'insulated-gate']);
mos.dispose();

// Reversed branch orientation must begin at its actual from pin.
for (const type of ['lamp', 'fuse']) {
  const flow = overlayFor(createComponent(type, 0, 0, type),
    { fromPin: 'b', toPin: 'a', currentA: 0.2 }, { closed: true });
  assert.ok(flow.points.geometry.attributes.position.getX(0) > 0.5,
    `${type} path started at the wrong terminal`);
  flow.dispose();
}

// Exercise the presentation registry against the actual catalog and solver.
for (const definition of COMPONENT_LIST) {
  const component = createComponent(definition.type, 0, 0, 'part');
  const solved = analyzeCircuit({ components: [component], wires: [] });
  const readout = solved.componentReadouts.part;
  assert.ok(readout, definition.type);
  assert.ok(componentBehavior(definition.type).explanation.length > 20);
  assert.ok(componentBehaviorReadings(component, readout).some(Boolean));
  const effect = createComponentEffect(component);
  effect.update(readout, solved, 1);
  assert.ok(effect.group.children.length > 0, definition.type);
  effect.dispose();
}

for (const [type, fromPin, toPin] of [['pmos', 's', 'd'], ['pnp', 'e', 'c']]) {
  const flow = overlayFor(createComponent(type, 0, 0, type), { fromPin, toPin, currentA: 0.02 });
  assert.deepEqual(flow.summary().components[0].paths.map(({ kind }) => kind),
    ['junction-side', 'hole-channel', 'junction-side']);
  flow.dispose();
}
const bodyDiode = overlayFor(createComponent('nmos', 0, 0, 'body'),
  { fromPin: 's', toPin: 'd', currentA: 0.1 }, { mode: 'off' });
assert.deepEqual(bodyDiode.summary().components[0].paths.map(({ kind }) => kind),
  ['body-diode', 'body-diode', 'semiconductor-junction']);
bodyDiode.dispose();

console.log('Component interior flow checks passed: resistor spiral magnification, signed motion, charging colors, plate gap, contacts, sources, gate, reverse paths, and drag.');
