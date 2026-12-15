import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { compactCircuitPlanSchema, compactCircuitPlanMessages,
  normalizeCompactCircuitPlan } = require('../electron/compactCircuitPlan.cjs');

const schema = compactCircuitPlanSchema();
assert.equal(schema.additionalProperties, false);
assert.equal(schema.properties.loads.maxItems, 12);
assert.deepEqual(schema.properties.loads.items.required, ['type', 'count']);
assert.deepEqual(schema.properties.control.required, ['type', 'count', 'logic']);
assert.equal(compactCircuitPlanMessages('A doorbell')[1].content, 'A doorbell');
assert.throws(() => compactCircuitPlanMessages(''), /1–1000/);

const plan = (overrides = {}) => ({
  kind: 'simple-load', source: 'auto', loads: [], topology: 'auto',
  control: { type: 'none', count: 0, logic: 'none' },
  fuse: false, meter: 'none', ...overrides,
});

assert.deepEqual(normalizeCompactCircuitPlan(plan({
  loads: [{ type: 'buzzer', count: 1 }],
  control: { type: 'button', count: 1, logic: 'none' },
}), 'Make a doorbell that rings when I press a button.'),
{ kind: 'simple-load', loads: [{ type: 'buzzer', count: 1 }],
  switch: true, switchCount: 1, switchType: 'button', switchLogic: 'none',
  fuse: false });

assert.deepEqual(normalizeCompactCircuitPlan(plan({ kind: 'unsupported' }),
  'Make a WiFi radio.'), { kind: 'unsupported' });
assert.throws(() => normalizeCompactCircuitPlan(plan({
  loads: [{ type: 'unknown', count: 1 }],
}), 'Make a buzzer.'), /usable compact circuit plan/);

const tenLeds = normalizeCompactCircuitPlan(plan({
  loads: [{ type: 'led', count: 1 }], topology: 'parallel',
}), 'Add ten red LEDs to a 5 V source.');
assert.deepEqual(tenLeds.loads, [{ type: 'led', count: 10 }],
  'Explicit quantity must override a model count of one');
assert.equal(tenLeds.topology, 'parallel');

const mixed = normalizeCompactCircuitPlan(plan({
  source: 'battery', loads: [{ type: 'led', count: 1 }], topology: 'parallel',
  control: { type: 'button', count: 1, logic: 'none' },
}), 'A 5 V battery powers a red LED and a buzzer. One pushbutton should activate the LED and buzzer together.');
assert.deepEqual(mixed.loads,
  [{ type: 'led', count: 1 }, { type: 'buzzer', count: 1 }],
  'The prompt must restore a named buzzer that the model omitted');
assert.equal(mixed.source, 'battery');
assert.equal(mixed.topology, 'parallel');
assert.equal(mixed.switchType, 'button');
assert.equal(mixed.switchCount, 1);

const either = normalizeCompactCircuitPlan(plan({
  source: 'battery', loads: [{ type: 'lamp', count: 1 }], topology: 'parallel',
  control: { type: 'button', count: 2, logic: 'any' },
}), 'A pair of lamps should illuminate whenever either of two buttons is pressed. Use a 9 V battery.');
assert.deepEqual(either.loads, [{ type: 'lamp', count: 2 }]);
assert.equal(either.switchCount, 2);
assert.equal(either.switchLogic, 'any');

const inferred = normalizeCompactCircuitPlan(plan({
  loads: [{ type: 'led', count: 1 }, { type: 'buzzer', count: 1 }],
  topology: 'parallel',
  control: { type: 'button', count: 1, logic: 'none' },
}), 'Make a light and a sound when I press a button.');
assert.ok(inferred.loads.some((load) => load.type === 'led' && load.count === 1),
  'The model-inferred LED must survive normalization');
assert.ok(inferred.loads.some((load) => load.type === 'buzzer' && load.count === 1),
  'The model-inferred buzzer must survive normalization');
assert.equal(inferred.topology, 'parallel');
assert.equal(inferred.switchType, 'button');

console.log('Compact circuit plan passed schema, quantity, named-part, and control-goal checks.');
