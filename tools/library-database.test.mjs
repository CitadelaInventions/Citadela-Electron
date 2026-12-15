import assert from 'node:assert/strict';
import { COMPONENT_LIST, getComponentDefinition } from '../src/componentCatalog.js';
import { normalizeCustomPartTemplate } from '../src/customParts.js';
import { createLibraryDatabase, importLibraryDatabase,
  LIBRARY_DATABASE_SCHEMA, LIBRARY_DATABASE_VERSION } from '../src/libraryDatabase.js';

const switchPart = normalizeCustomPartTemplate({
  id: 'custom-classroom-switch', name: 'Classroom switch',
  partNumber: 'SW-CLASS-01', baseType: 'switch',
  params: { ...getComponentDefinition('switch').defaults, closed: true },
});
const ledPart = normalizeCustomPartTemplate({
  id: 'custom-blue-led', name: 'Blue indicator LED',
  partNumber: 'LED-470-B', baseType: 'led',
  params: { ...getComponentDefinition('led').defaults,
    color: '#315fbd', forwardVoltage: 3.1 },
});
const database = createLibraryDatabase([switchPart, ledPart]);
assert.equal(database.schema, LIBRARY_DATABASE_SCHEMA);
assert.equal(database.schemaVersion, LIBRARY_DATABASE_VERSION);
assert.equal(database.tables.ComponentTypes.length, COMPONENT_LIST.length);
assert.equal(database.tables.CustomParts.length, 2);
assert.equal(database.tables.Pins.length,
  COMPONENT_LIST.reduce((total, part) => total + part.pins.length, 0));
assert.equal(database.tables.DefaultParameters.length,
  COMPONENT_LIST.reduce((total, part) =>
    total + Object.keys(part.defaults).length, 0));
assert.equal(database.tables.CustomParameters.length,
  Object.keys(switchPart.params).length + Object.keys(ledPart.params).length);
assert.ok(database.tables.BehaviorModules.some((row) => row.componentType === 'led' &&
  row.moduleKind === 'physical3d' && row.sourceFile === 'src/physicalComponents.js'));
assert.ok(database.tables.BehaviorModules.some((row) => row.componentType === 'switch' &&
  row.moduleKind === 'interaction' && row.parameterKey === 'closed' &&
  row.controlType === 'checkbox'));
assert.ok(database.tables.BehaviorModules.filter((row) =>
  row.moduleKind !== 'interaction').every((row) => row.parameterKey === ''));
assert.deepEqual(importLibraryDatabase(JSON.stringify(database)).templates,
  [switchPart, ledPart], 'Typed Access rows must round-trip without losing values.');

const edited = structuredClone(database);
edited.tables.CustomParts.find((row) => row.id === ledPart.id).name = 'Teacher blue LED';
edited.tables.CustomParameters.find((row) =>
  row.customPartId === ledPart.id && row.parameterKey === 'forwardVoltage').numberValue = 3.25;
edited.tables.CustomParameters.find((row) =>
  row.customPartId === switchPart.id && row.parameterKey === 'closed').booleanValue = -1;
const unrelated = normalizeCustomPartTemplate({
  id: 'custom-10k-resistor', name: '10 kΩ resistor',
  baseType: 'resistor', params: { resistance: 10000 },
});
const merged = importLibraryDatabase(edited, [switchPart, ledPart, unrelated]);
assert.equal(merged.imported, 2);
assert.equal(merged.added, 0);
assert.equal(merged.updated, 1);
assert.equal(merged.removed, 0);
assert.equal(merged.templates.length, 3);
assert.equal(merged.templates[1].name, 'Teacher blue LED');
assert.equal(merged.templates[1].params.forwardVoltage, 3.25);
assert.equal(merged.templates[0].params.closed, true);
assert.deepEqual(merged.templates[2], unrelated);
const replaced = importLibraryDatabase(edited, [switchPart, ledPart, unrelated],
  { mode: 'replace' });
assert.equal(replaced.templates.length, 2);
assert.equal(replaced.removed, 1);

const invalid = (mutate, pattern) => {
  const copy = structuredClone(database);
  mutate(copy);
  assert.throws(() => importLibraryDatabase(copy), pattern);
};
invalid((copy) => { copy.tables.ComponentTypes[0].label = 'Changed built-in'; },
  /read-only/);
invalid((copy) => { copy.tables.Pins.pop(); }, /complete built-in catalog/);
invalid((copy) => { copy.tables.BehaviorModules[0].handlerId = 'unsafe-code'; },
  /read-only/);
invalid((copy) => { copy.tables.CustomParts[0].baseType = 'made-up-model'; },
  /invalid or duplicate part/);
invalid((copy) => { copy.tables.CustomParameters.push({
  ...copy.tables.CustomParameters[0],
}); }, /unknown or duplicate parameter/);
invalid((copy) => { copy.tables.CustomParameters[0].numberValue = Number.POSITIVE_INFINITY; },
  /finite number/);
invalid((copy) => { copy.tables.CustomParameters[0].parameterKey = 'javascript'; },
  /unknown or duplicate parameter/);
invalid((copy) => { copy.tables.CustomParameters.find((row) =>
  row.customPartId === ledPart.id && row.parameterKey === 'color').textValue = '＃３１５ｆｂｄ'; },
  /invalid identity or values/);
invalid((copy) => { copy.tables.CustomParameters.pop(); },
  /missing parameter rows/);
invalid((copy) => { copy.schemaVersion = 2; }, /not a supported/);
assert.throws(() => importLibraryDatabase('{broken'), /not valid JSON/);
assert.throws(() => createLibraryDatabase([switchPart, switchPart]), /duplicate/);
assert.throws(() => importLibraryDatabase(database, [], { mode: 'discard' }),
  /merge or replace/);

console.log('Library database passed: built-in relations, typed custom parts, modules, round-trip, merge, replace, and invalid-data rejection.');
