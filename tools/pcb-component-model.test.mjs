import assert from 'node:assert/strict';
import { Box3, Vector3 } from 'three';
import { COMPONENT_LIST, createComponent } from '../src/componentCatalog.js';
import { getPcbFootprints, normalizePcbLayout, rotatePcbComponent } from '../src/pcbLayout.js';
import { createPcbComponentModel } from '../src/pcbComponentModel.js';
import { getComponentDefinition } from '../src/componentCatalog.js';
import { physicalComponentModel } from '../src/physicalComponents.js';
import { sizeSimulationPackage } from '../src/simulationPackages.js';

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
  assert.equal(body.scale.x, body.scale.y, type);
  assert.equal(body.scale.y, body.scale.z, type);
  assert.ok(new Box3().setFromObject(body).min.z > 0, type);
  const leads = model.children.filter(({ userData }) => userData.pcbPadContact);
  assert.equal(leads.length, footprint.pads.length, type);
  for (const [index, lead] of leads.entries()) {
    const pad = footprint.pads[index];
    const { x, y, z } = lead.userData.pcbPadContact;
    const world = model.localToWorld(new Vector3(x, y, z));
    assert.ok(world.distanceTo(new Vector3(pad.x, pad.y, 0)) < 1e-6, `${type} lead misses pad ${pad.number}`);
    const extent = new Box3().setFromObject(lead);
    assert.ok(extent.min.z < -1.6 && extent.max.z > .1, `${type} lead must pass through the board`);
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
console.log('All PCB packages use uniform scaling and have through-board leads aligned to their rotated pads.');
