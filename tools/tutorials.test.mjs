import assert from 'node:assert/strict';
import { COMPONENT_LIST } from '../src/componentCatalog.js';
import { analyzeCircuit } from '../src/circuitModel.js';
import { componentBehaviorReadings } from '../src/componentBehavior.js';
import { terminalName } from '../src/terminalNames.js';
import { tutorialCircuit } from '../src/tutorialCircuit.js';

for (const part of COMPONENT_LIST) {
  const { doc, target, controls, guide } = tutorialCircuit(part.type);
  assert.ok(guide && controls.length && doc.wires.length, part.type);
  for (const { id } of part.pins) assert.ok(terminalName(part.type, id), `${part.type} ${id}`);
  const report = analyzeCircuit(doc, .03);
  assert.ok(report.converged, part.type);
  assert.ok(componentBehaviorReadings(target, report.componentReadouts[target.id]).length, part.type);
}
assert.equal(terminalName('nmos', 'g'), 'Gate (G)');
assert.equal(terminalName('pmos', 's'), 'Source (S)');
assert.equal(terminalName('darlington_npn', 'e'), 'Emitter (E)');
const { doc, target, controls } = tutorialCircuit('nmos');
const off = analyzeCircuit(doc, .02);
controls[0].part.params.voltage = 5;
const on = analyzeCircuit(doc, .02, off.state);
assert.ok(Math.abs(on.componentReadouts[target.id].current) > 10 * Math.abs(off.componentReadouts[target.id].current));
console.log('Every catalog tutorial solves a circuit and labels its pins. The MOSFET demonstrator responds to its gate control.');
