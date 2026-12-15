const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { randomUUID } = require('node:crypto');

const run = promisify(execFile);
const ACCESS_TABLES = Object.freeze({
  ComponentTypes: [
    ['type', 'TEXT', 1], ['label', 'TEXT'], ['category', 'TEXT'],
    ['symbol', 'TEXT'], ['electricalModel', 'TEXT'], ['visualModel', 'TEXT'],
  ],
  Pins: [
    ['componentType', 'TEXT', 1], ['pinId', 'TEXT', 1],
    ['pinOrder', 'LONG'], ['pinLabel', 'TEXT'], ['x', 'DOUBLE'], ['y', 'DOUBLE'],
  ],
  DefaultParameters: [
    ['componentType', 'TEXT', 1], ['parameterKey', 'TEXT', 1],
    ['valueType', 'TEXT'], ['numberValue', 'DOUBLE'],
    ['textValue', 'MEMO'], ['booleanValue', 'LONG'],
  ],
  CustomParts: [
    ['id', 'TEXT', 1], ['name', 'TEXT'], ['partNumber', 'TEXT'], ['baseType', 'TEXT'],
  ],
  CustomParameters: [
    ['customPartId', 'TEXT', 1], ['parameterKey', 'TEXT', 1],
    ['valueType', 'TEXT'], ['numberValue', 'DOUBLE'],
    ['textValue', 'MEMO'], ['booleanValue', 'LONG'],
  ],
  BehaviorModules: [
    ['componentType', 'TEXT', 1], ['moduleKind', 'TEXT', 1],
    ['handlerId', 'TEXT'], ['sourceFile', 'TEXT'],
    ['parameterKey', 'TEXT', 1], ['controlType', 'TEXT'],
  ],
});
const ACCESS_RELATIONSHIPS = Object.freeze([
  ['ComponentTypes', 'Pins', 'type', 'componentType'],
  ['ComponentTypes', 'DefaultParameters', 'type', 'componentType'],
  ['ComponentTypes', 'CustomParts', 'type', 'baseType'],
  ['ComponentTypes', 'BehaviorModules', 'type', 'componentType'],
  ['CustomParts', 'CustomParameters', 'id', 'customPartId'],
]);
const MAX_FILE_BYTES = 50_000_000;
const MAX_ROWS = Object.freeze({
  ComponentTypes: 256, Pins: 2000, DefaultParameters: 5000,
  CustomParts: 5000, CustomParameters: 100000, BehaviorModules: 5000,
});

function valueToText(value, type, required) {
  if (value === undefined || value === null) {
    if (required) throw new Error('A database key is empty.');
    return null;
  }
  if (type === 'TEXT' || type === 'MEMO') {
    if (typeof value !== 'string' || value.length > (type === 'TEXT' ? 250 : 100000)) {
      throw new Error('A database text field is invalid or too long.');
    }
    return value;
  }
  if (type === 'DOUBLE' || type === 'LONG') {
    if (typeof value !== 'number' || !Number.isFinite(value) ||
        type === 'LONG' && (!Number.isSafeInteger(value) || Math.abs(value) > 2_000_000_000)) {
      throw new Error('A database number is invalid.');
    }
    return String(value);
  }
  throw new Error('The database column type is not supported.');
}

function encodeCell(value, type, required) {
  const text = valueToText(value, type, required);
  return text === null ? '-' : Buffer.from(text, 'utf8').toString('base64');
}

function validateLibrary(library) {
  if (!library || library.schema !== 'citadela.component-library' ||
      library.schemaVersion !== 1 || !library.tables ||
      typeof library.tables !== 'object') {
    throw new Error('The component library database has an unsupported format.');
  }
  const rows = {};
  for (const [table, columns] of Object.entries(ACCESS_TABLES)) {
    const records = library.tables[table];
    if (!Array.isArray(records) || records.length > MAX_ROWS[table]) {
      throw new Error(`${table} has too many or invalid records.`);
    }
    rows[table] = records.map((record) => {
      if (!record || typeof record !== 'object' || Array.isArray(record)) {
        throw new Error(`${table} contains an invalid record.`);
      }
      return columns.map(([name, type, primary]) =>
        encodeCell(record[name], type, Boolean(primary))).join('\t');
    });
  }
  return rows;
}

function bridgeRoot(isPackaged, resourcesPath) {
  return isPackaged ? path.join(resourcesPath, 'access-db') :
    path.join(__dirname, '..', 'build', 'access-db');
}

async function bridge(command, source, destination, isPackaged, resourcesPath) {
  const root = bridgeRoot(isPackaged, resourcesPath);
  const java = path.join(root, 'runtime', 'bin', process.platform === 'win32' ? 'java.exe' : 'java');
  const classPath = [path.join(root, 'bridge'), path.join(root, 'jackcess-5.2.0.jar')]
    .join(path.delimiter);
  try {
    await fs.access(java);
    await fs.access(path.join(root, 'bridge', 'AccessLibraryBridge.class'));
  } catch {
    throw new Error('The Access database engine is missing from this app build.');
  }
  try {
    await run(java, ['-cp', classPath, 'AccessLibraryBridge',
      command, source, destination], { timeout: 120000, maxBuffer: 2_000_000 });
  } catch (error) {
    const detail = String(error.stderr || error.message || 'Unknown error')
      .replace(/[\x00-\x1f\x7f]+/g, ' ').slice(0, 250);
    throw new Error(`Access database ${command} failed: ${detail}`);
  }
}

async function exportAccessDatabase(library, destination, isPackaged, resourcesPath) {
  const rows = validateLibrary(library);
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'citadela-library-'));
  try {
    const schema = Object.entries(ACCESS_TABLES).flatMap(([table, columns]) =>
      columns.map(([name, type, primary]) =>
        [table, name, type, primary ? '1' : '0'].join('\t'))).join('\n');
    await fs.writeFile(path.join(temporary, 'schema.tsv'), `${schema}\n`, 'utf8');
    await fs.writeFile(path.join(temporary, 'relationships.tsv'),
      `${ACCESS_RELATIONSHIPS.map((entry) => entry.join('\t')).join('\n')}\n`, 'utf8');
    for (const [table, lines] of Object.entries(rows)) {
      await fs.writeFile(path.join(temporary, `${table}.rows`),
        lines.length ? `${lines.join('\n')}\n` : '', 'utf8');
    }
    const output = path.join(temporary, 'library.accdb');
    await bridge('export', temporary, output, isPackaged, resourcesPath);
    const stat = await fs.stat(output);
    if (!stat.isFile() || stat.size < 1024 || stat.size > MAX_FILE_BYTES) {
      throw new Error('The Access database could not be verified.');
    }
    const staged = path.join(path.dirname(destination),
      `.${path.basename(destination)}.${randomUUID()}.tmp`);
    try {
      await fs.copyFile(output, staged);
      await fs.rename(staged, destination);
    } finally { await fs.rm(staged, { force: true }); }
    return { path: destination, tables: Object.fromEntries(Object.entries(rows)
      .map(([name, lines]) => [name, lines.length])) };
  } finally { await fs.rm(temporary, { recursive: true, force: true }); }
}

function decodeCell(encoded, type, required) {
  if (encoded === '-') {
    if (required) throw new Error('An imported database key is empty.');
    return null;
  }
  if (typeof encoded !== 'string' || encoded.length > 200000 ||
      !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded) || encoded.length % 4 !== 0) {
    throw new Error('The Access database contains an invalid field.');
  }
  const value = Buffer.from(encoded, 'base64').toString('utf8');
  if (type === 'TEXT' || type === 'MEMO') {
    if (value.length > (type === 'TEXT' ? 250 : 100000)) {
      throw new Error('An imported database text field is invalid.');
    }
    return value;
  }
  const number = Number(value);
  if (!value || !Number.isFinite(number) ||
      type === 'LONG' && (!Number.isSafeInteger(number) || Math.abs(number) > 2_000_000_000)) {
    throw new Error('An imported database number is invalid.');
  }
  return number;
}

async function importAccessDatabase(source, isPackaged, resourcesPath) {
  const stat = await fs.stat(source);
  if (!stat.isFile() || stat.size < 1024 || stat.size > MAX_FILE_BYTES) {
    throw new Error('Choose an Access database under 50 MB.');
  }
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'citadela-library-'));
  try {
    await bridge('import', source, temporary, isPackaged, resourcesPath);
    const schemaPath = path.join(temporary, 'schema.tsv');
    if ((await fs.stat(schemaPath)).size > 1_000_000) {
      throw new Error('The Access database schema is too large.');
    }
    const schemaText = await fs.readFile(schemaPath, 'utf8');
    const importedColumns = new Map();
    for (const line of schemaText.trim().split('\n')) {
      const [table, name] = line.split('\t');
      if (!ACCESS_TABLES[table]) continue;
      if (!importedColumns.has(table)) importedColumns.set(table, []);
      importedColumns.get(table).push(name);
    }
    const tables = {};
    for (const [table, columns] of Object.entries(ACCESS_TABLES)) {
      const sourceColumns = importedColumns.get(table);
      if (!sourceColumns || columns.some(([name]) => !sourceColumns.includes(name))) {
        throw new Error(`${table} is missing required columns.`);
      }
      const sourceIndex = new Map(sourceColumns.map((name, index) => [name, index]));
      const rowsPath = path.join(temporary, `${table}.rows`);
      if ((await fs.stat(rowsPath)).size > 32_000_000) {
        throw new Error(`${table} is too large to import.`);
      }
      const raw = await fs.readFile(rowsPath, 'utf8');
      const lines = raw ? raw.trimEnd().split('\n') : [];
      if (lines.length > MAX_ROWS[table]) throw new Error(`${table} has too many records.`);
      tables[table] = lines.map((line) => {
        const values = line.split('\t');
        if (values.length !== sourceColumns.length) {
          throw new Error(`${table} contains an invalid row.`);
        }
        return Object.fromEntries(columns.map(([name, type, primary]) =>
          [name, decodeCell(values[sourceIndex.get(name)], type, Boolean(primary))]));
      });
    }
    return { schema: 'citadela.component-library', schemaVersion: 1, tables };
  } finally { await fs.rm(temporary, { recursive: true, force: true }); }
}

module.exports = { ACCESS_TABLES, exportAccessDatabase, importAccessDatabase };
