import assert from 'node:assert/strict';
import { buildPromptScheme } from '../src/aiSchemePipeline.js';
import { COMPONENT_LIST } from '../src/componentCatalog.js';
import { analyzeCircuit } from '../src/circuitModel.js';
import { validateGeneratedCircuit } from '../src/generatedCircuitValidator.js';

// A generic "two LEDs with a button" compiler result has all named parts,
// but puts both branches after the button and colors both LEDs red. The model
// fixture represents the different circuit actually requested by this prompt.
const prompt = 'Make a 5 V status panel with exactly two LEDs. The red LED lights only while a pushbutton is held. The green LED stays lit whether the button is pressed or released. Give each LED its own 470 Ω current-limit resistor.';
const proposal = {
  title: 'Two-color status panel',
  summary: 'The button controls red while green has a separate always-on branch.',
  components: [
    { id: 'V1', type: 'vsource', params: { voltage: 5 } },
    { id: 'PB1', type: 'pushbutton', params: { pressed: true } },
    { id: 'R_RED', type: 'resistor', params: { resistance: 470 } },
    { id: 'LED_RED', type: 'led', params: { color: '#f56f57' } },
    { id: 'R_GREEN', type: 'resistor', params: { resistance: 470 } },
    { id: 'LED_GREEN', type: 'led', params: { color: '#38c77b' } },
    { id: 'GND', type: 'ground', params: {} },
  ],
  wires: [
    { from: { componentId: 'V1', pin: 'p' }, to: { componentId: 'PB1', pin: 'a' } },
    { from: { componentId: 'PB1', pin: 'b' }, to: { componentId: 'R_RED', pin: 'a' } },
    { from: { componentId: 'R_RED', pin: 'b' }, to: { componentId: 'LED_RED', pin: 'a' } },
    { from: { componentId: 'LED_RED', pin: 'b' }, to: { componentId: 'GND', pin: 'g' } },
    { from: { componentId: 'V1', pin: 'p' }, to: { componentId: 'R_GREEN', pin: 'a' } },
    { from: { componentId: 'R_GREEN', pin: 'b' }, to: { componentId: 'LED_GREEN', pin: 'a' } },
    { from: { componentId: 'LED_GREEN', pin: 'b' }, to: { componentId: 'GND', pin: 'g' } },
    { from: { componentId: 'V1', pin: 'n' }, to: { componentId: 'GND', pin: 'g' } },
  ],
};
validateGeneratedCircuit({ proposal }, prompt);

let modelCalls = 0;
const result = await buildPromptScheme(prompt, {
  catalog: COMPONENT_LIST,
  planCompact: async () => ({ available: false,
    reason: 'Compact intent unavailable for this regression.' }),
  generate: async () => {
    modelCalls += 1;
    return { available: true, supported: true, repairId: 'status-panel', proposal };
  },
});

assert.notEqual(result.source, 'checked', 'A stock LED template cannot answer this request.');
const circuit = result.document;
const leds = circuit.components.filter((part) => part.type === 'led');
const buttons = circuit.components.filter((part) => part.type === 'pushbutton');
assert.equal(leds.length, 2);
assert.equal(buttons.length, 1);
const red = leds.find((part) => part.params.color === '#f56f57');
const green = leds.find((part) => part.params.color === '#38c77b');
assert.ok(red && green, 'Both requested LED colors must be present.');
const resistorValues = circuit.components.filter((part) => part.type === 'resistor')
  .map((part) => part.params.resistance);
assert.deepEqual(resistorValues.sort((a, b) => a - b), [470, 470]);

function read(pressed) {
  const document = structuredClone(circuit);
  document.components.find((part) => part.id === buttons[0].id).params.pressed = pressed;
  let state = null;
  let analysis;
  for (let frame = 0; frame < 20; frame += 1) {
    analysis = analyzeCircuit(document, 1 / 60, state);
    state = analysis.state;
  }
  assert.ok(analysis.converged && analysis.warnings.length === 0,
    `The status panel must solve: ${analysis.warnings.join('; ')}`);
  return analysis.componentReadouts;
}
const off = read(false);
const on = read(true);
const current = (readouts, part) => Math.abs(readouts[part.id]?.current || 0);
assert.ok(current(off, red) < 0.0001 && current(on, red) > 0.0005,
  'The button must switch the red LED.');
assert.ok(current(off, green) > 0.0005 && current(on, green) > 0.0005,
  'The green LED must stay lit in both states.');
console.log(`Unique status-panel request passed (${result.source}; model calls ${modelCalls}).`);
