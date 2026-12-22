import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { COMPONENT_LIST } from '../src/componentCatalog.js';
import { isEditRequest } from '../src/aiEditRouter.js';

const require = createRequire(import.meta.url);
const { editCircuitPlanSchema, summarizeEditContext,
  editCircuitPlanMessages, normalizeEditPlan } = require('../electron/editCircuitPlan.cjs');
const catalog = COMPONENT_LIST.map((part) => ({
  type: part.type, label: part.label,
  pins: part.pins.map((pin) => pin.id), defaults: part.defaults,
}));
const board = {
  title: 'Existing counter',
  components: [
    { id: 'V1', type: 'vsource', name: 'Supply', params: { voltage: 5 } },
    { id: 'GND', type: 'ground', params: {} },
    ...Array.from({ length: 68 }, (_, index) => ({
      id: `R${index + 1}`, type: 'resistor',
      name: index === 67 ? 'Clock pull-up' : '',
      params: { resistance: 1000, thermalCapacity: 0.3 },
    })),
  ],
  wires: Array.from({ length: 153 }, (_, index) => ({
    from: { componentId: `R${index % 68 + 1}`, pin: 'a' },
    to: { componentId: `R${(index + 1) % 68 + 1}`, pin: 'b' },
  })),
};

const context = { document: board, selectedId: 'R68' };
const summary = summarizeEditContext(context, 'Add ten LEDs to this counter', catalog);
assert.equal(summary.totalComponents, 70);
assert.equal(summary.totalWires, 153);
assert.equal(summary.selectedId, 'R68');
assert.ok(summary.components.some((part) => part.id === 'R68'));
assert.equal(summary.counts.resistor, 68);
assert.ok(JSON.stringify(summary).length <= 11000);
assert.ok(!JSON.stringify(summary).includes('thermalCapacity'));
const largerBoard = { ...board,
  components: Array.from({ length: 200 }, (_, index) => ({
    id: `R${index + 1}`, type: 'resistor', params: { resistance: 1000 },
  })) };
const largerSummary = summarizeEditContext({ document: largerBoard,
  selectedId: 'R200' }, 'Change the selected resistor', catalog);
assert.equal(largerSummary.totalComponents, 200);
assert.equal(largerSummary.counts.resistor, 200);
assert.ok(largerSummary.components.length <= 120);
assert.ok(largerSummary.components.some((part) => part.id === 'R200'));

const schema = editCircuitPlanSchema(catalog);
assert.ok(schema.properties.components.items.properties.type.enum.includes('led'));
assert.ok(editCircuitPlanMessages('Add ten LEDs', summary, catalog)[0]
  .content.includes('Existing circuit summary'));

const draft = {
  intent: 'add', objective: 'power_addition',
  components: [{ type: 'led', count: 1 }], targetIds: [],
  connection: 'parallel',
  control: { type: 'none', count: 0, logic: 'none' },
  changes: [], reason: 'Add current-limited light branches.',
};
const plan = normalizeEditPlan(draft, 'Add ten LEDs to this counter', context, catalog);
assert.deepEqual(plan.components, [{ type: 'led', count: 10 }]);
assert.equal(plan.intent, 'add');
assert.throws(() => normalizeEditPlan({ ...draft, components: [] },
  'Add ten LEDs to this counter', context, catalog), /must add 10 led/);
assert.deepEqual(normalizeEditPlan({ ...draft,
  components: [{ type: 'voltmeter', count: 1 }] },
  'Add a voltmeter across the motor', context, catalog).components,
[{ type: 'voltmeter', count: 1 }],
'An existing target noun must not become a new component');
const heaterPrompt = 'Add an LED indicator that lights only while the heater switch is closed, with its own resistor. Keep the existing heater wiring.';
const heaterContext = { document: { ...board, components: [...board.components,
  { id: 'SW1', type: 'switch', params: { closed: true } }] } };
const heaterPlan = normalizeEditPlan({ ...draft,
  objective: 'indicate_switch_on',
  components: [{ type: 'led', count: 1 }], targetIds: ['SW1'],
}, heaterPrompt, heaterContext, catalog);
assert.deepEqual(heaterPlan.components, [{ type: 'led', count: 1 }],
  'The existing heater switch is a target, not a requested new part');
assert.deepEqual(heaterPlan.targetIds, ['SW1']);
assert.equal(normalizeEditPlan({ ...draft, intent: 'new' },
  'Add ten LEDs to this counter', context, catalog).intent, 'add',
  'An explicit addition remains an edit even if the model labels it new');
assert.throws(() => normalizeEditPlan({ ...draft, intent: 'new' },
  'Draw ten LEDs', context, catalog), /replace the current circuit/);
assert.throws(() => normalizeEditPlan({ ...draft, targetIds: ['invented'] },
  'Add an LED', context, catalog), /not on the current board/);
assert.throws(() => normalizeEditPlan({ ...draft, intent: 'remove' },
  'Remove an LED', context, catalog), /Removal requires explicit targets/);
assert.equal(normalizeEditPlan({ ...draft, intent: 'remove', objective: 'remove_parts', components: [], changes: [], targetIds: [context.document.components[0].id] },
  'Remove this part', context, catalog).intent, 'remove');
assert.throws(() => normalizeEditPlan({ ...draft, objective: 'other' },
  'Add an LED', context, catalog), /implemented edit objective/);

const valueDraft = { ...draft, intent: 'change', objective: 'set_value',
  components: [], targetIds: ['R68'],
  changes: [{ id: 'R68', parameter: 'resistance', value: '470 ohm' }] };
assert.equal(normalizeEditPlan(valueDraft,
  'Change this resistor to 470 ohm', context, catalog).changes[0].value, '470 ohm');
assert.equal(normalizeEditPlan({ ...valueDraft, intent: 'new' },
  'Change this circuit\'s resistor R68 to 470 ohms', context, catalog).intent, 'change',
  'A model intent label cannot override an explicit existing-part value edit');

assert.equal(isEditRequest('Add ten LEDs', board), true);
assert.equal(isEditRequest('Make this LED blink', board), true);
assert.equal(isEditRequest('Replace the resistor', board), true);
assert.equal(isEditRequest('Build a new amplifier circuit', board), false);
assert.equal(isEditRequest('Start over with a motor', board), false);
assert.equal(isEditRequest('I want three small bulbs lit side by side from a 9 V battery', board), false);
assert.equal(isEditRequest('Add an LED', { components: [] }), false);
console.log('AI edit plan passed large-board summary, quantities, targets, value changes, and routing.');
