import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { buildPromptScheme, missingSchemeRequirements } from '../src/aiSchemePipeline.js';
import { COMPONENT_LIST } from '../src/componentCatalog.js';
const require = createRequire(import.meta.url);
const { normalizeCompactCircuitPlan } = require('../electron/compactCircuitPlan.cjs');

let modelCalls = 0;
const failIfCalled = async () => { modelCalls += 1; throw new Error('model unavailable'); };
const immediate = await buildPromptScheme(
  'Power an LED from a 9 V battery through a 470 Ω resistor and pushbutton.',
  { planCompact: failIfCalled });
assert.equal(immediate.source, 'compiled');
assert.equal(modelCalls, 0, 'Offline callers can still use a checked circuit.');
assert.deepEqual(missingSchemeRequirements(
  'Power an LED from a 9 V battery through a 470 Ω resistor and pushbutton.',
  immediate.document), []);

let fullModelCalls = 0;
let compactModelCalls = 0;
await assert.rejects(() => buildPromptScheme(
  'Power an LED from a 9 V battery through a 470 Ω resistor and pushbutton.', {
    catalog: COMPONENT_LIST,
    generate: async () => {
      fullModelCalls += 1;
      return { available: false, reason: 'Full local author unavailable.' };
    },
    planCompact: async () => { compactModelCalls += 1; return { available: false }; },
  }), /Full local author unavailable/);
assert.equal(fullModelCalls, 1, 'The full author must run even for a template-shaped prompt.');
assert.equal(compactModelCalls, 0, 'A failed full author must not quietly substitute a template.');

const uniqueBankPrompt = 'Build a 5 V indicator panel with exactly ten LEDs in two independent banks. Five red LEDs are controlled by one toggle switch; five blue LEDs are controlled by a second toggle switch. Each LED has its own 330 Ω current-limit resistor. Turning on either bank must not light the other bank.';
let groupCalls = 0;
let largeNetlistCalls = 0;
const uniqueBanks = await buildPromptScheme(uniqueBankPrompt, {
  catalog: COMPONENT_LIST,
  generate: async () => {
    largeNetlistCalls += 1;
    return { available: false, reason: 'The full netlist left disconnected pins.' };
  },
  planGroups: async (_request, feedback) => {
    groupCalls += 1;
    assert.equal(feedback, '', 'The group planner should parse the request without irrelevant netlist errors.');
    return { available: true, model: 'local-group-model', plan: {
      supported: true, title: 'Two independent LED banks',
      summary: 'Five red and five blue branches have separate controls.',
      source: { type: 'vsource', voltage: 5 },
      groups: [
        { type: 'led', color: 'red', count: 5, resistorOhms: 330,
          controlType: 'switch', controlScope: 'group', controlKey: 'red_bank' },
        { type: 'led', color: 'blue', count: 5, resistorOhms: 330,
          controlType: 'switch', controlScope: 'group', controlKey: 'blue_bank' },
      ],
    } };
  },
});
assert.equal(uniqueBanks.source, 'model-synthesized');
assert.equal(uniqueBanks.document.components.filter((part) => part.type === 'led').length, 10);
assert.equal(groupCalls, 1);
assert.equal(largeNetlistCalls, 0, 'A verified group design should not generate a huge netlist.');
assert.deepEqual(missingSchemeRequirements(uniqueBankPrompt, uniqueBanks.document), []);

const tenLeds = await buildPromptScheme('add 10 LEDs');
assert.equal(tenLeds.document.components.filter((part) => part.type === 'led').length, 10);
assert.equal(tenLeds.source, 'compiled');
assert.equal(modelCalls, 0, 'Offline callers can still use count construction.');

const fromPlan = await buildPromptScheme('Make a desk light from a cell that turns on when pressed.', {
  planCompact: async () => {
    modelCalls += 1;
    return { available: true, plan: { kind: 'simple-load', source: 'battery',
      loads: ['lamp'], switch: true, topology: 'series' } };
  },
});
assert.equal(fromPlan.source, 'model-compiled');
assert.ok(fromPlan.document.components.some((part) => part.type === 'lamp'));
assert.equal(modelCalls, 1);

const mixedPrompt = 'Pressing one button should both light a red LED and sound a buzzer from a 5 V battery.';
let compactCalls = 0;
const mixed = await buildPromptScheme(mixedPrompt, {
  planCompact: async (request) => {
    compactCalls += 1;
    return { available: true, plan: normalizeCompactCircuitPlan({
      kind: 'simple-load', source: 'battery',
      loads: [{ type: 'led', count: 1 }, { type: 'buzzer', count: 1 }],
      topology: 'parallel',
      control: { type: 'button', count: 1, logic: 'none' },
      fuse: false, meter: 'none',
    }, request) };
  },
});
assert.equal(mixed.source, 'model-compiled');
assert.equal(compactCalls, 1);
assert.equal(modelCalls, 1, 'The offline semantic plan should construct the mixed circuit.');
for (const type of ['led', 'buzzer', 'pushbutton']) {
  assert.ok(mixed.document.components.some((part) => part.type === type));
}
assert.deepEqual(missingSchemeRequirements(mixedPrompt, mixed.document), []);

const inferredMixed = await buildPromptScheme(mixedPrompt, {
  planCompact: async (request) => ({ available: true,
    plan: normalizeCompactCircuitPlan({
      kind: 'simple-load', source: 'battery',
      loads: [{ type: 'led', count: 1 }, { type: 'buzzer', count: 1 }],
      topology: 'auto',
      control: { type: 'button', count: 1, logic: 'none' },
      fuse: false, meter: 'none',
    }, request) }),
});
assert.equal(inferredMixed.source, 'model-compiled');
assert.deepEqual(missingSchemeRequirements(mixedPrompt, inferredMixed.document), []);
assert.equal(modelCalls, 1, 'Independent active loads should infer parallel topology.');

const eitherPrompt = 'A pair of lamps should illuminate whenever either of two buttons is pressed, and go dark when neither is pressed. Use a 9 V battery.';
const eitherButtonLamps = await buildPromptScheme(eitherPrompt, {
  planCompact: async (request) => ({ available: true,
    plan: normalizeCompactCircuitPlan({
      kind: 'simple-load', source: 'battery',
      loads: [{ type: 'lamp', count: 2 }], topology: 'auto',
      control: { type: 'button', count: 2, logic: 'any' },
      fuse: false, meter: 'none',
    }, request) }),
});
assert.equal(eitherButtonLamps.source, 'compiled');
assert.equal(eitherButtonLamps.document.components.filter((part) => part.type === 'lamp').length, 2);
assert.equal(eitherButtonLamps.document.components.filter((part) => part.type === 'pushbutton').length, 2);
assert.deepEqual(missingSchemeRequirements(eitherPrompt, eitherButtonLamps.document), []);
assert.equal(modelCalls, 1, 'The offline either-button circuit should use its checked builder.');

const clockedLed = {
  title: 'Clocked LED', summary: 'A clock drives a current-limited LED.',
  components: [
    { id: 'CLK', type: 'clock', params: { frequency: 2, highVoltage: 5 } },
    { id: 'R1', type: 'resistor', params: { resistance: 220 } },
    { id: 'LED1', type: 'led', params: {} },
    { id: 'GND', type: 'ground', params: {} },
  ],
  wires: [
    { from: { componentId: 'CLK', pin: 'out' }, to: { componentId: 'R1', pin: 'a' } },
    { from: { componentId: 'R1', pin: 'b' }, to: { componentId: 'LED1', pin: 'a' } },
    { from: { componentId: 'LED1', pin: 'b' }, to: { componentId: 'GND', pin: 'g' } },
  ],
};
let authoredCalls = 0;
const authored = await buildPromptScheme('Make an LED flash using a clock output at 2 Hz.', {
  catalog: COMPONENT_LIST,
  generate: async (_prompt, _catalog, repair) => {
    authoredCalls += 1;
    if (authoredCalls === 1) {
      assert.equal(repair, undefined);
      return { available: true, supported: true, repairId: 'bad-clock',
        proposal: { ...clockedLed, components: clockedLed.components.map((part) =>
          part.id === 'CLK' ? { ...part, params: { frequency: 1 } } : part) } };
    }
    assert.match(repair.error, /2 Hz|frequency|value/i);
    return { available: true, supported: true, repairId: 'fixed-clock',
      proposal: clockedLed };
  },
  planCompact: failIfCalled,
});
assert.equal(authored.source, 'model-generated');
assert.equal(authored.attempts, 2);
assert.equal(authoredCalls, 2);
assert.equal(authored.document.components.find((part) => part.id === 'CLK').params.frequency, 2);
assert.equal(modelCalls, 1, 'The full netlist author should run before the compact planner.');

await assert.rejects(() => buildPromptScheme(
  'Make an LED flash using a clock output at 2 Hz.', {
    catalog: COMPONENT_LIST,
    generate: async () => ({ available: false,
      reason: 'The local model could not close LED1.b after three draft tries.' }),
    planCompact: async () => ({ available: false,
      reason: 'The local intent model could not interpret this request.' }),
  }), /local model could not close LED1\.b/,
  'A concrete model failure must not be hidden by an earlier incomplete builder.');

const timeoutProgress = [];
await assert.rejects(() => buildPromptScheme(
  'Make an LED flash using a clock output at 2 Hz.', {
    catalog: COMPONENT_LIST,
    generate: async () => ({ available: false,
      reason: 'The full draft failed a pin check.' }),
    planCompact: async () => ({ available: false,
      reason: 'The local intent model took too long.' }),
    onProgress: (message) => timeoutProgress.push(message),
}), /full draft failed a pin check/i);
assert.ok(timeoutProgress.some((message) => /Designing a circuit/i.test(message)));

const semanticFilter = await buildPromptScheme(
  'Let higher frequencies from a 3 Hz AC signal pass using a 100 nF capacitor and 47 kΩ resistor. Measure the output.', {
    planCompact: async () => ({ available: true, plan: { kind: 'rc-high-pass',
      source: 'acsource', loads: ['capacitor', 'resistor'], meter: 'voltmeter' } }),
  });
assert.equal(semanticFilter.source, 'model-compiled');
assert.ok(semanticFilter.document.components.some((part) => part.type === 'voltmeter'));

let current = true;
const cancelled = await buildPromptScheme('Make a desk light from a cell.', {
  planCompact: async () => { current = false; return { available: false }; },
  isCurrent: () => current,
});
assert.equal(cancelled, null);
await assert.rejects(() => buildPromptScheme('Make a Wi-Fi transmitter with an antenna.', {
  planCompact: failIfCalled,
}), /Radio, wireless, and USB hardware/);
assert.equal(modelCalls, 1, 'Known unsupported hardware should skip inference.');

console.log('AI scheme pipeline passed model-first generation, semantic group synthesis, offline construction, cancellation, and unsupported hardware.');
