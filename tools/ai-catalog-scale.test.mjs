import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { COMPONENT_LIST } from '../src/componentCatalog.js';
import { aiComponentLibrary, applyAiPartReferences } from '../src/aiComponentLibrary.js';
import { createComponent } from '../src/componentCatalog.js';

const require = createRequire(import.meta.url);
const { MAX_AI_CATALOG_TYPES, MAX_AI_CATALOG_LENGTH,
  MAX_MODEL_CATALOG_TYPES, normalizeAiCatalog,
  promptCatalog, circuitLibraryContext } = require('../electron/aiCatalog.cjs');
const { requiredNamedParts } = require('../electron/circuitNetProposal.cjs');
const { summarizeEditContext, editCircuitPlanMessages,
  editCircuitPlanSchema } = require('../electron/editCircuitPlan.cjs');

const input = COMPONENT_LIST.map((part) => ({
  type: part.type, label: part.label,
  pins: part.pins.map((pin) => pin.id), defaults: part.defaults,
}));
assert.ok(input.length > 64, 'The regression catalog must exceed the old 64-type cap.');
const catalog = normalizeAiCatalog(input);
assert.equal(catalog.length, input.length);
assert.ok(JSON.stringify(catalog).length < MAX_AI_CATALOG_LENGTH);

const selected = promptCatalog(catalog,
  'Build a solar cell powering a laser diode and a loudspeaker.');
const types = new Set(selected.map((part) => part.type));
for (const type of ['vsource', 'ground', 'resistor', 'solar_cell',
  'laser_diode', 'loudspeaker']) assert.ok(types.has(type), `${type} was omitted`);
assert.ok(selected.length <= MAX_MODEL_CATALOG_TYPES);

const manyTypes = [
  'solar_cell', 'bridge_rectifier', 'spdt_switch', 'ptc_thermistor',
  'rtd_sensor', 'thermocouple', 'strain_gauge', 'phototransistor',
  'loudspeaker', 'microphone', 'function_generator', 'pwm_source',
  'cooling_fan', 'heating_element', 'supercapacitor', 'variable_capacitor',
  'ferrite_bead', 'tvs_diode', 'laser_diode', 'infrared_led',
];
const manyNames = manyTypes.map((type) => catalog.find((part) => part.type === type).label);
const largeRequest = promptCatalog(catalog, `Build a circuit with ${manyNames.join(', ')}`);
for (const type of manyTypes) {
  assert.ok(largeRequest.some((part) => part.type === type),
    `A complex request lost its named ${type} part.`);
}
assert.ok(largeRequest.length <= MAX_MODEL_CATALOG_TYPES);

const document = { title: 'Sensor board', components: [
  { id: 'RTD1', type: 'rtd_sensor', x: 0, y: 0, params: { resistanceAt0: 100 } },
], wires: [] };
const prompt = 'Change RTD1 resistance at zero to 120 ohms';
const summary = summarizeEditContext({ document, selectedId: 'RTD1' }, prompt, catalog);
const editCatalog = promptCatalog(catalog, prompt, {
  preferredTypes: summary.focus.map((part) => part.type),
});
assert.ok(editCatalog.some((part) => part.type === 'rtd_sensor'));
assert.ok(editCatalog.length <= MAX_MODEL_CATALOG_TYPES);
const messages = editCircuitPlanMessages(prompt, summary, editCatalog);
assert.ok(JSON.stringify(messages).length < 12_000,
  'An expanded library must not fill the local model context.');
assert.ok(editCircuitPlanSchema(editCatalog).properties.components.items
  .properties.type.enum.includes('rtd_sensor'));

const dummy = { label: 'Dummy part', pins: ['a', 'b'], defaults: {} };
const tooMany = Array.from({ length: MAX_AI_CATALOG_TYPES + 1 }, (_, index) =>
  ({ ...dummy, type: `dummy_${index}` }));
assert.throws(() => normalizeAiCatalog(tooMany), /catalog is unavailable/);
assert.throws(() => normalizeAiCatalog([...input, input[0]]), /catalog is invalid/);

const referencePrompt = 'Build a 12 V low-side switch with an IRFZ44N and a 1N5819.';
const library = aiComponentLibrary(referencePrompt);
assert.equal(library.counts.types, COMPONENT_LIST.length);
assert.ok(library.counts.variants > 1750, 'The extended hardware catalog must be indexed.');
const enriched = normalizeAiCatalog(library.catalog);
const context = circuitLibraryContext(enriched, promptCatalog(enriched, referencePrompt));
assert.match(context, /IRFZ44N.*Infineon/);
assert.match(context, /phototransistor=/);
assert.match(context, /d:Drain/);
assert.match(context, /17\.5 mΩ/);
assert.ok(requiredNamedParts(referencePrompt, enriched).some(({ type }) => type === 'nmos'));
const documented = { components: library.explicit.map(({ type }) => createComponent(type)) };
applyAiPartReferences(documented, library.explicit);
assert.equal(documented.components.find(({ type }) => type === 'nmos').params.onResistance, .0175);

console.log(JSON.stringify({ completeCatalog: catalog.length,
  promptCatalog: selected.length, editCatalog: editCatalog.length,
  acceptedLimit: MAX_AI_CATALOG_TYPES }));
