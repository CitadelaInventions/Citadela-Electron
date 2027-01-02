import assert from 'node:assert/strict';
import { Box3, Vector3 } from 'three';
import { COMPONENT_LIST, createComponent } from '../src/componentCatalog.js';
import { getPcbFootprints, normalizePcbLayout, rotatePcbComponent } from '../src/pcbLayout.js';
import { createPcbComponentModel } from '../src/pcbComponentModel.js';
import { getComponentDefinition } from '../src/componentCatalog.js';
import { physicalComponentModel } from '../src/physicalComponents.js';
import { sizeSimulationPackage } from '../src/simulationPackages.js';
import { createPcbEngineeringReference } from '../src/engineeringPcbReference.js';
import { normalizeEngineering } from '../src/engineeringModel.js';

// Canvas artwork is exercised separately by the Electron renderer checks.
globalThis.document = { createElement: () => ({ getContext: () => ({
  measureText: (label) => ({ width: label.length * 28 }), fillText() {},
}) }) };
for (const { type } of COMPONENT_LIST.filter(({ type }) => type !== 'ground')) {
  const component = createComponent(type, 0, 0, 'U1');
  const circuit = { components: [component], wires: [] };
  const rotated = rotatePcbComponent(circuit, normalizePcbLayout(circuit), 'U1', 90);
  const [footprint] = getPcbFootprints(circuit, rotated);
  const model = createPcbComponentModel(component, footprint, 1.6);
  const [body] = model.children;
  assert.equal(body.scale.x, Math.abs(body.scale.y), type);
  assert.equal(body.scale.x, body.scale.z, type);
  assert.ok(new Box3().setFromObject(body).min.z > 0, type);
  const leads = model.children.filter(({ userData }) => userData.pcbPadContact);
  const electricalPads = footprint.pads.filter((pad) => !pad.mechanical);
  assert.equal(leads.length, electricalPads.length, type);
  for (const [index, lead] of leads.entries()) {
    const pad = electricalPads[index];
    const { x, y, z } = lead.userData.pcbPadContact;
    const world = model.localToWorld(new Vector3(x, y, z));
    assert.ok(world.distanceTo(new Vector3(pad.x, pad.y, 0)) < 1e-6, `${type} lead misses pad ${pad.number}`);
    const extent = new Box3().setFromObject(lead);
    if (pad.drill === 0) assert.ok(extent.min.z >= 0 && extent.max.z > .1, `${type} surface terminal must stay above the board`);
    else assert.ok(extent.min.z < -1.6 && extent.max.z > .1, `${type} lead must pass through the board`);
  }
}
for (const [type, width, height] of [['dc_motor', 2.01, 1.51], ['inductor', .45, .45], ['resistor', .24, .24]]) {
  const part = createComponent(type, 0, 0, 'QA1'), shell = physicalComponentModel(part, false);
  for (const child of [...shell.children]) if (child.userData.previewLead || child.userData.modelLabel) child.removeFromParent();
  sizeSimulationPackage(shell, part, getComponentDefinition(type));
  assert.equal(shell.scale.x, shell.scale.y);
  assert.equal(shell.scale.y, shell.scale.z);
  const actual = new Box3().setFromObject(shell).getSize(new Vector3());
  assert.ok(Math.abs(actual.y - width) < .035 && Math.abs(actual.z - height) < .035, `${type} cross section is distorted`);
}
const switchPart = createComponent('pushbutton', 0, 0, 'SW1');
const socket = createComponent('usb_c', 4, 0, 'J1');
const circuit = { components: [switchPart, socket], wires: [] };
circuit.pcb = normalizePcbLayout(circuit);
const [button, usb] = getPcbFootprints(circuit);
assert.deepEqual(button.pads.map(({ pinId, number }) => [pinId, number]), [['a', '1'], ['a', '1'], ['b', '2'], ['b', '2']]);
assert.equal(usb.pads.filter(({ drill }) => drill === 0).length, 24);
assert.equal(usb.pads.filter(({ mechanical }) => mechanical).length, 2);
assert.equal(usb.pads.filter(({ drillGeometry }) => drillGeometry?.path).length, 5);
assert.ok(usb.pads.filter(({ drill }) => !drill).every(({ layers }) => layers.join() === 'F.Cu'));
const reference = createPcbEngineeringReference(circuit);
reference.rotation[1] = Math.PI / 3;
assert.deepEqual(normalizeEngineering({ version: 1, features: [], references: [reference] }).references[0], reference);
console.log('All PCB packages use uniform physical scaling and have aligned through-hole or surface terminals.');
