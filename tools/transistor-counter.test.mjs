import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { CATALOG } from '../src/componentCatalog.js';
import { analyzeCircuit } from '../src/circuitModel.js';
import { generateTransistorCounter } from '../src/transistorCounterPlanner.js';

const plan = generateTransistorCounter();
assert.equal(plan.kind, 'transistor-counter');
assert.equal(plan.focusId, 'Q0_METER');
assert.equal(plan.document.version, 1);
assert.equal(plan.document.components.length, 68);
assert.equal(plan.document.components.filter((part) => part.type === 'nmos').length, 42);
assert.equal(plan.document.components.some((part) =>
  ['and', 'or', 'not', 'nand', 'nor', 'xor', 'xnor'].includes(part.type)), false,
  'Counter storage and gating must use discrete transistors.');

const parts = new Map(plan.document.components.map((part) => [part.id, part]));
assert.equal(parts.size, plan.document.components.length);
for (const part of parts.values()) assert.ok(CATALOG[part.type]);
for (const wire of plan.document.wires) {
  for (const end of [wire.from, wire.to]) {
    const part = parts.get(end.componentId);
    assert.ok(part, `Missing ${end.componentId}`);
    assert.ok(CATALOG[part.type].pins.some((pin) => pin.id === end.pin));
  }
  const position = (end) => {
    const part = parts.get(end.componentId);
    const pin = CATALOG[part.type].pins.find((candidate) => candidate.id === end.pin);
    return { x: part.x + pin.x, y: part.y + pin.y };
  };
  const points = [position(wire.from), ...wire.waypoints, position(wire.to)];
  for (let index = 1; index < points.length; index += 1) {
    const previous = points[index - 1];
    const current = points[index];
    assert.ok(Math.abs(current.x - previous.x) < 1e-9 ||
      Math.abs(current.y - previous.y) < 1e-9,
    `Wire ${wire.id} has a diagonal segment.`);
  }
  assert.ok(wire.waypoints.length <= 2);
}

function run(document, frames, dt, sampleFrames) {
  const samples = [];
  let state = null;
  let badSteps = 0;
  const start = performance.now();
  for (let frame = 0; frame < frames; frame += 1) {
    const result = analyzeCircuit(document, dt, state);
    state = result.state;
    if (!result.converged || result.warnings.length) badSteps += 1;
    if (sampleFrames.has(frame)) {
      const q0 = result.componentReadouts.Q0_METER.voltage;
      const q1 = result.componentReadouts.Q1_METER.voltage;
      assert.ok(Math.min(Math.abs(q0), Math.abs(q0 - 5)) < 0.1);
      assert.ok(Math.min(Math.abs(q1), Math.abs(q1 - 5)) < 0.1);
      samples.push(`${Number(q1 > 2.5)}${Number(q0 > 2.5)}`);
    }
  }
  return { samples, badSteps, elapsedMs: performance.now() - start };
}

const normal = run(plan.document, 320, 1 / 60,
  new Set([14, 74, 134, 194, 254, 314]));
assert.deepEqual(normal.samples, ['00', '01', '10', '11', '00', '01']);
assert.equal(normal.badSteps, 0, 'Every sampled transient step must converge cleanly.');

// The generated file remains editable: changing the clock period changes when
// the same transistor flip-flops count, without rebuilding hidden model state.
const edited = structuredClone(plan.document);
edited.components.find((part) => part.id === 'CLK').params.frequency = 0.5;
const slower = run(edited, 320, 1 / 60,
  new Set([14, 74, 134, 194, 254, 314]));
assert.deepEqual(slower.samples, ['00', '00', '01', '01', '10', '10']);
assert.equal(slower.badSteps, 0);

const withIndicators = generateTransistorCounter('Two-bit counter with LED outputs');
assert.equal(withIndicators.document.components.filter((part) => part.type === 'led').length, 2);
const indicated = run(withIndicators.document, 320, 1 / 60,
  new Set([14, 74, 134, 194, 254, 314]));
assert.deepEqual(indicated.samples, normal.samples);
assert.equal(indicated.badSteps, 0);

console.log(`Transistor counter passed: 00 → 01 → 10 → 11 → 00; ` +
  `${plan.document.components.length} components, ${plan.document.wires.length} wires; ` +
  `${(normal.elapsedMs / 320).toFixed(2)} ms/step.`);
