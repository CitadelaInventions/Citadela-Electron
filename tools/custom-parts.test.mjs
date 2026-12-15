import assert from 'node:assert/strict';
import { getComponentDefinition } from '../src/componentCatalog.js';
import { MAX_CUSTOM_PART_TEMPLATES, normalizeCustomPartTemplate,
  normalizeCustomPartTemplates, createTemplateFromComponent,
  createComponentFromTemplate } from '../src/customParts.js';

const raw = {
  id: ' Resistor <A> ', name: '  Precision\n<resistor>  ',
  partNumber: '  RC-24  ', baseType: 'resistor',
  params: { resistance: 240 },
};
const template = normalizeCustomPartTemplate(raw);
assert.deepEqual({ id: template.id, name: template.name,
  partNumber: template.partNumber, baseType: template.baseType }, {
  id: 'custom-resistor-a', name: 'Precision resistor',
  partNumber: 'RC-24', baseType: 'resistor',
});
assert.equal(template.params.resistance, 240);
assert.equal(template.params.thermalResistance,
  getComponentDefinition('resistor').defaults.thermalResistance);
assert.deepEqual(raw.params, { resistance: 240 }, 'Normalization must not mutate input.');

const instance = createComponentFromTemplate(template, 2, -3, 'R-custom');
assert.deepEqual({ id: instance.id, type: instance.type,
  x: instance.x, y: instance.y, name: instance.name,
  partNumber: instance.partNumber, resistance: instance.params.resistance }, {
  id: 'R-custom', type: 'resistor', x: 2, y: -3,
  name: 'Precision resistor', partNumber: 'RC-24', resistance: 240,
});
instance.params.resistance = 20;
assert.equal(template.params.resistance, 240, 'Instances must not share params.');

assert.equal(normalizeCustomPartTemplate({ ...raw, baseType: 'unknown' }), null);
assert.equal(normalizeCustomPartTemplate({ ...raw, name: '' }), null);
assert.equal(normalizeCustomPartTemplate({ ...raw,
  params: { resistance: Infinity } }), null);
assert.equal(normalizeCustomPartTemplate({ ...raw,
  params: { resistance: '240' } }), null);
assert.equal(normalizeCustomPartTemplate({ ...raw,
  params: { inventedParameter: 1 } }), null);
assert.equal(normalizeCustomPartTemplate({ ...raw, baseType: 'led',
  params: { color: 'javascript:alert(1)' } }), null);
assert.throws(() => createComponentFromTemplate(template, Number.NaN, 0), /invalid/);

const fromPart = createTemplateFromComponent({
  id: 'R-9', type: 'resistor', name: 'Existing shunt',
  partNumber: 'SH-002', params: { resistance: 0.02 },
});
assert.equal(fromPart.id, 'custom-r-9');
assert.equal(fromPart.params.resistance, 0.02);
assert.equal(fromPart.partNumber, 'SH-002');
assert.throws(() => createTemplateFromComponent({ type: 'imaginary' }), /supported/);

const cleaned = normalizeCustomPartTemplates(JSON.stringify([
  raw, { ...raw, name: 'Duplicate ID' },
  { ...raw, id: 'other', name: 'Other part' },
  { ...raw, baseType: 'imaginary' },
]));
assert.equal(cleaned.length, 2);
assert.deepEqual(cleaned.map((item) => item.id),
  ['custom-resistor-a', 'custom-other']);
assert.equal(normalizeCustomPartTemplates('broken JSON').length, 0);
assert.equal(normalizeCustomPartTemplates([raw, { ...raw, id: 'other' }],
  { limit: 1 }).length, 1);
assert.equal(MAX_CUSTOM_PART_TEMPLATES, 5_000);

console.log(JSON.stringify({ customPartTemplates: true, baseType: template.baseType,
  parsed: cleaned.length, maximum: MAX_CUSTOM_PART_TEMPLATES }));
