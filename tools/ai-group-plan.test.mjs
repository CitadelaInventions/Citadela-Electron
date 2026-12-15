import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { groupPlanSchema, groupPlanMessages, normalizeGroupPlan,
  groupingNotRepresentable } = require('../electron/aiGroupPlan.cjs');

const tenPrompt = 'Build a 5 V indicator panel with exactly ten LEDs in two independent banks. Five red LEDs are controlled by one toggle switch; five blue LEDs are controlled by a second toggle switch. Each LED has its own 330 Ω current-limit resistor. Turning on either bank must not light the other bank.';
const tenPlan = {
  supported: true, reason: '', title: 'Two-bank status panel', summary: 'Each color bank has its own control.',
  source: { type: 'vsource', voltage: 5 },
  groups: [
    { type: 'led', color: 'red', count: 5, resistorOhms: 330,
      controlType: 'switch', controlScope: 'group', controlKey: 'red_bank' },
    { type: 'led', color: 'blue', count: 5, resistorOhms: 330,
      controlType: 'switch', controlScope: 'group', controlKey: 'blue_bank' },
  ],
};

assert.equal(groupPlanSchema().properties.groups.items.properties.controlKey.type, 'string');
assert.equal(groupPlanMessages(tenPrompt).at(-1).content, tenPrompt);
assert.match(groupPlanMessages(tenPrompt, 'Wrong switch grouping').at(-1).content,
  /Wrong switch grouping/);
assert.deepEqual(normalizeGroupPlan(tenPlan, tenPrompt),
  { supported: true, title: tenPlan.title, summary: tenPlan.summary,
    source: tenPlan.source, groups: tenPlan.groups });

const sharedSwitch = structuredClone(tenPlan);
sharedSwitch.groups[1].controlKey = 'red_bank';
assert.throws(() => normalizeGroupPlan(sharedSwitch, tenPrompt),
  /Independent load banks need different controlKey/);
const missingBlue = structuredClone(tenPlan);
missingBlue.groups[1].count = 4;
assert.throws(() => normalizeGroupPlan(missingBlue, tenPrompt),
  /exactly 5 blue LEDs/);
const missingResistor = structuredClone(tenPlan);
missingResistor.groups[0].resistorOhms = 470;
assert.throws(() => normalizeGroupPlan(missingResistor, tenPrompt),
  /requested 330 Ω/);
const wrongSupply = structuredClone(tenPlan);
wrongSupply.source.voltage = 9;
assert.throws(() => normalizeGroupPlan(wrongSupply, tenPrompt),
  /requested supply is 5 V/);

const mixedPrompt = 'Create a 12 V battery alert panel with a lamp and exactly two LEDs. A single toggle switch turns on the lamp and red LED together. The blue LED stays on even when the switch is open. Put a 330 Ω resistor with the red LED and a 680 Ω resistor with the blue LED.';
const mixed = {
  supported: true, reason: '', title: 'Custom alert', summary: '',
  source: { type: 'battery', voltage: 12 },
  groups: [
    { type: 'lamp', color: 'none', count: 1, resistorOhms: 0,
      controlType: 'switch', controlScope: 'group', controlKey: 'alert' },
    { type: 'led', color: 'red', count: 1, resistorOhms: 330,
      controlType: 'switch', controlScope: 'group', controlKey: 'alert' },
    { type: 'led', color: 'blue', count: 1, resistorOhms: 680,
      controlType: 'none', controlScope: 'none', controlKey: '' },
  ],
};
assert.equal(normalizeGroupPlan(mixed, mixedPrompt).groups.length, 3);

assert.match(groupingNotRepresentable('Make an LED chaser with a clock'),
  /cannot represent/);
assert.throws(() => normalizeGroupPlan(tenPlan, 'Build an LED chaser with a clock'),
  /cannot represent/);

console.log('AI group plan passed structured schema, ten-bank counts and controls, mixed shared control, and unsupported behavior checks.');
