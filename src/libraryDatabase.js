import { COMPONENT_LIST, getComponentDefinition } from './componentCatalog.js';
import { MAX_CUSTOM_PART_TEMPLATES, normalizeCustomPartTemplate,
  normalizeCustomPartTemplates } from './customParts.js';

export const LIBRARY_DATABASE_SCHEMA = 'citadela.component-library';
export const LIBRARY_DATABASE_VERSION = 1;

const TABLE_NAMES = Object.freeze([
  'ComponentTypes', 'Pins', 'DefaultParameters', 'CustomParts',
  'CustomParameters', 'BehaviorModules',
]);

const HANDLERS = Object.freeze([
  ['electrical', 'src/circuitModel.js'],
  ['schematic', 'src/schematicView.js'],
  ['physical3d', 'src/physicalComponents.js'],
  ['carrierFlow', 'src/componentFlow.js'],
  ['thermal', 'src/thermalModel.js'],
  ['pcb', 'src/pcbLayout.js'],
]);

function typedValue(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return { valueType: 'number', numberValue: value,
      textValue: null, booleanValue: null };
  }
  if (typeof value === 'string') {
    return { valueType: 'text', numberValue: null,
      textValue: value, booleanValue: null };
  }
  if (typeof value === 'boolean') {
    return { valueType: 'boolean', numberValue: null,
      textValue: null, booleanValue: value ? 1 : 0 };
  }
  throw new Error('Library parameters must be finite numbers, text, or booleans.');
}

function builtInRows() {
  const tables = {
    ComponentTypes: [], Pins: [], DefaultParameters: [],
    CustomParts: [], CustomParameters: [], BehaviorModules: [],
  };
  for (const definition of COMPONENT_LIST) {
    const electricalModel = definition.electricalModel ?? definition.type;
    const visualModel = definition.visualModel ?? definition.type;
    tables.ComponentTypes.push({
      type: definition.type, label: definition.label,
      category: definition.category, symbol: definition.symbol,
      electricalModel, visualModel,
    });
    definition.pins.forEach((pin, pinOrder) => tables.Pins.push({
      componentType: definition.type, pinId: pin.id,
      pinOrder, pinLabel: pin.label, x: pin.x, y: pin.y,
    }));
    for (const [parameterKey, value] of Object.entries(definition.defaults)) {
      tables.DefaultParameters.push({ componentType: definition.type,
        parameterKey, ...typedValue(value) });
    }
    for (const [moduleKind, sourceFile] of HANDLERS) {
      const handlerId = moduleKind === 'electrical' ? electricalModel
        : moduleKind === 'physical3d' || moduleKind === 'carrierFlow'
          ? visualModel : moduleKind === 'thermal' ? 'lumped-thermal'
            : moduleKind === 'pcb' ? 'provisional-footprint' : definition.type;
      tables.BehaviorModules.push({ componentType: definition.type,
        moduleKind, handlerId, sourceFile, parameterKey: '', controlType: '' });
    }
    for (const [parameterKey, value] of Object.entries(definition.defaults)) {
      tables.BehaviorModules.push({ componentType: definition.type,
        moduleKind: 'interaction', handlerId: 'properties',
        sourceFile: 'src/main.js', parameterKey,
        controlType: typeof value === 'boolean' ? 'checkbox'
          : parameterKey === 'color' ? 'color' : 'number' });
    }
  }
  return tables;
}

function checkedTemplates(input) {
  if (!Array.isArray(input) || input.length > MAX_CUSTOM_PART_TEMPLATES) {
    throw new Error(`Use an array of at most ${MAX_CUSTOM_PART_TEMPLATES} custom parts.`);
  }
  const templates = normalizeCustomPartTemplates(input);
  if (templates.length !== input.length) {
    throw new Error('The custom library contains malformed or duplicate parts.');
  }
  return templates;
}

/** Relational, Access-friendly rows; built-in behavior is documented, not executable data. */
export function createLibraryDatabase(customTemplates = []) {
  const tables = builtInRows();
  for (const template of checkedTemplates(customTemplates)) {
    tables.CustomParts.push({ id: template.id, name: template.name,
      partNumber: template.partNumber, baseType: template.baseType });
    for (const [parameterKey, value] of Object.entries(template.params)) {
      tables.CustomParameters.push({ customPartId: template.id,
        parameterKey, ...typedValue(value) });
    }
  }
  return { schema: LIBRARY_DATABASE_SCHEMA,
    schemaVersion: LIBRARY_DATABASE_VERSION, tables };
}

function blank(value) { return value === null || value === undefined || value === ''; }

function readTypedValue(row) {
  if (row?.valueType === 'number') {
    const raw = row.numberValue;
    const value = Number(raw);
    if (blank(raw) || !Number.isFinite(value) ||
        !blank(row.textValue) || !blank(row.booleanValue)) {
      throw new Error('A number parameter needs one finite number value.');
    }
    return value;
  }
  if (row?.valueType === 'text') {
    if (typeof row.textValue !== 'string' ||
        !blank(row.numberValue) || !blank(row.booleanValue)) {
      throw new Error('A text parameter needs one text value.');
    }
    return row.textValue;
  }
  if (row?.valueType === 'boolean') {
    const raw = row.booleanValue;
    if (!blank(row.numberValue) || !blank(row.textValue)) {
      throw new Error('A boolean parameter cannot include other values.');
    }
    if (raw === true || raw === 1 || raw === -1 || raw === '1' ||
        raw === '-1' || raw === 'true') return true;
    if (raw === false || raw === 0 || raw === '0' || raw === 'false') return false;
    throw new Error('A boolean parameter needs 1 or 0.');
  }
  throw new Error('A library parameter has an unknown value type.');
}

function rowKey(table, row) {
  switch (table) {
    case 'ComponentTypes': return row.type;
    case 'Pins': return `${row.componentType}\u0000${row.pinId}`;
    case 'DefaultParameters': return `${row.componentType}\u0000${row.parameterKey}`;
    case 'BehaviorModules': return `${row.componentType}\u0000${row.moduleKind}\u0000${row.parameterKey}`;
    default: throw new Error(`Unknown built-in table ${table}.`);
  }
}

function sameField(actual, expected, field) {
  if (expected === null) return blank(actual);
  if (typeof expected === 'number') {
    if (blank(actual)) return false;
    if (field === 'booleanValue' && expected === 1 &&
        (actual === -1 || actual === '-1' || actual === true)) return true;
    if (field === 'booleanValue' && expected === 0 && actual === false) return true;
    return Number(actual) === expected;
  }
  return actual === expected;
}

function verifyBuiltInTable(name, rows, expectedRows) {
  if (!Array.isArray(rows) || rows.length !== expectedRows.length) {
    throw new Error(`${name} must contain the complete built-in catalog.`);
  }
  const byKey = new Map(expectedRows.map((row) => [rowKey(name, row), row]));
  const seen = new Set();
  for (const row of rows) {
    const key = rowKey(name, row);
    const expected = byKey.get(key);
    if (!expected || seen.has(key) || Object.entries(expected).some(([field, value]) =>
      !sameField(row?.[field], value, field))) {
      throw new Error(`${name} contains a changed or duplicate built-in row. Built-in models are read-only.`);
    }
    seen.add(key);
  }
}

function readCustomRows(tables) {
  if (!Array.isArray(tables.CustomParts) || !Array.isArray(tables.CustomParameters) ||
      tables.CustomParts.length > MAX_CUSTOM_PART_TEMPLATES ||
      tables.CustomParameters.length > MAX_CUSTOM_PART_TEMPLATES * 40) {
    throw new Error('The custom part tables are missing or exceed the library limit.');
  }
  const parts = new Map();
  for (const row of tables.CustomParts) {
    if (!row || typeof row.id !== 'string' || !row.id ||
        parts.has(row.id) || typeof row.name !== 'string' ||
        typeof row.partNumber !== 'string' ||
        !getComponentDefinition(row.baseType)) {
      throw new Error('CustomParts contains an invalid or duplicate part.');
    }
    parts.set(row.id, { row, values: new Map() });
  }
  for (const row of tables.CustomParameters) {
    const part = parts.get(row?.customPartId);
    const definition = getComponentDefinition(part?.row.baseType);
    if (!part || typeof row.parameterKey !== 'string' ||
        !Object.hasOwn(definition.defaults, row.parameterKey) ||
        part.values.has(row.parameterKey)) {
      throw new Error('CustomParameters contains an unknown or duplicate parameter.');
    }
    const value = readTypedValue(row);
    if (typeof value !== typeof definition.defaults[row.parameterKey]) {
      throw new Error(`Custom parameter ${row.parameterKey} has the wrong type.`);
    }
    part.values.set(row.parameterKey, value);
  }
  const templates = [];
  for (const { row, values } of parts.values()) {
    const definition = getComponentDefinition(row.baseType);
    if (values.size !== Object.keys(definition.defaults).length) {
      throw new Error(`Custom part ${row.id} is missing parameter rows.`);
    }
    const template = normalizeCustomPartTemplate({ id: row.id,
      name: row.name, partNumber: row.partNumber, baseType: row.baseType,
      params: Object.fromEntries(values) });
    if (!template || template.id !== row.id ||
        template.name !== row.name || template.partNumber !== row.partNumber ||
        Object.entries(template.params).some(([key, value]) =>
          !Object.is(value, values.get(key)))) {
      throw new Error(`Custom part ${row.id} has invalid identity or values.`);
    }
    templates.push(template);
  }
  return templates;
}

/** Import only editable custom variants; never replace the application's solver or built-ins. */
export function importLibraryDatabase(raw, currentTemplates = [], { mode = 'merge' } = {}) {
  let database = raw;
  if (typeof raw === 'string') {
    if (raw.length > 30_000_000) throw new Error('The library database is too large.');
    try { database = JSON.parse(raw); }
    catch { throw new Error('The library database is not valid JSON.'); }
  }
  if (!database || typeof database !== 'object' || Array.isArray(database) ||
      database.schema !== LIBRARY_DATABASE_SCHEMA ||
      database.schemaVersion !== LIBRARY_DATABASE_VERSION ||
      !database.tables || typeof database.tables !== 'object' ||
      TABLE_NAMES.some((name) => !Array.isArray(database.tables[name]))) {
    throw new Error('This is not a supported Citadela component library database.');
  }
  if (!['merge', 'replace'].includes(mode)) throw new Error('Choose merge or replace for library import.');
  const canonical = builtInRows();
  for (const name of ['ComponentTypes', 'Pins', 'DefaultParameters', 'BehaviorModules']) {
    verifyBuiltInTable(name, database.tables[name], canonical[name]);
  }
  const importedTemplates = readCustomRows(database.tables);
  const current = checkedTemplates(currentTemplates);
  const currentById = new Map(current.map((template) => [template.id, template]));
  const added = importedTemplates.filter((template) => !currentById.has(template.id)).length;
  const updated = importedTemplates.filter((template) => currentById.has(template.id) &&
    JSON.stringify(currentById.get(template.id)) !== JSON.stringify(template)).length;
  const result = mode === 'replace' ? importedTemplates : [...current];
  if (mode === 'merge') {
    const indexes = new Map(result.map((template, index) => [template.id, index]));
    for (const template of importedTemplates) {
      if (indexes.has(template.id)) result[indexes.get(template.id)] = template;
      else { indexes.set(template.id, result.length); result.push(template); }
    }
  }
  if (result.length > MAX_CUSTOM_PART_TEMPLATES) {
    throw new Error(`The imported library would exceed ${MAX_CUSTOM_PART_TEMPLATES} custom parts.`);
  }
  return { templates: result, imported: importedTemplates.length, added, updated,
    removed: mode === 'replace' ? current.filter((template) =>
      !importedTemplates.some((entry) => entry.id === template.id)).length : 0 };
}
