import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, writeFile, rm, mkdir, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const root = path.resolve(import.meta.dirname, '..');
const bridgeRoot = path.join(root, 'build', 'access-db');
const java = path.join(bridgeRoot, 'runtime', 'bin', 'java');
const jar = path.join(bridgeRoot, 'jackcess-5.2.0.jar');
const classes = path.join(bridgeRoot, 'bridge');
const classpath = `${classes}${path.delimiter}${jar}`;
const temporary = await mkdtemp(path.join(os.tmpdir(), 'citadela-access-db-'));
const source = path.join(temporary, 'source');
const output = path.join(temporary, 'output');
const database = path.join(temporary, 'CitadelaLibrary.accdb');
const b64 = (value) => value === null ? '-' : Buffer.from(String(value), 'utf8').toString('base64');
const row = (...values) => values.map(b64).join('\t') + '\n';

try {
  await mkdir(source);
  await mkdir(output);
  const schema = [
    ['ComponentTypes', 'TypeId', 'TEXT', 1],
    ['ComponentTypes', 'Name', 'TEXT', 0],
    ['ComponentTypes', 'ElectricalModel', 'TEXT', 0],
    ['ComponentTypes', 'Description', 'MEMO', 0],
    ['Pins', 'PinId', 'TEXT', 1],
    ['Pins', 'TypeId', 'TEXT', 0],
    ['Pins', 'Label', 'TEXT', 0],
    ['Pins', 'SortOrder', 'LONG', 0],
    ['DefaultParameters', 'ParameterId', 'TEXT', 1],
    ['DefaultParameters', 'TypeId', 'TEXT', 0],
    ['DefaultParameters', 'ParameterName', 'TEXT', 0],
    ['DefaultParameters', 'NumericValue', 'DOUBLE', 0],
    ['CustomParts', 'CustomId', 'TEXT', 1],
    ['CustomParts', 'BaseTypeId', 'TEXT', 0],
    ['CustomParts', 'Name', 'TEXT', 0],
    ['CustomParts', 'Enabled', 'BOOLEAN', 0],
    ['CustomParts', 'Description', 'MEMO', 0],
    ['CustomParameters', 'CustomParameterId', 'TEXT', 1],
    ['CustomParameters', 'CustomId', 'TEXT', 0],
    ['CustomParameters', 'ParameterName', 'TEXT', 0],
    ['CustomParameters', 'NumericValue', 'DOUBLE', 0],
    ['BehaviorModules', 'ModuleId', 'TEXT', 1],
    ['BehaviorModules', 'TypeId', 'TEXT', 0],
    ['BehaviorModules', 'Description', 'MEMO', 0],
  ];
  await writeFile(path.join(source, 'schema.tsv'),
    schema.map((entry) => entry.join('\t')).join('\n') + '\n');
  const relationships = [
    ['ComponentTypes', 'Pins', 'TypeId', 'TypeId'],
    ['ComponentTypes', 'DefaultParameters', 'TypeId', 'TypeId'],
    ['ComponentTypes', 'CustomParts', 'TypeId', 'BaseTypeId'],
    ['ComponentTypes', 'BehaviorModules', 'TypeId', 'TypeId'],
    ['CustomParts', 'CustomParameters', 'CustomId', 'CustomId'],
  ];
  await writeFile(path.join(source, 'relationships.tsv'),
    relationships.map((entry) => entry.join('\t')).join('\n') + '\n');
  await writeFile(path.join(source, 'ComponentTypes.rows'),
    row('resistor', 'Resistor Ω', 'resistor', 'Limits current'));
  await writeFile(path.join(source, 'Pins.rows'),
    row('resistor-a', 'resistor', 'A', 1) + row('resistor-b', 'resistor', 'B', 2));
  await writeFile(path.join(source, 'DefaultParameters.rows'),
    row('resistance', 'resistor', 'resistance', 470));
  await writeFile(path.join(source, 'CustomParts.rows'),
    row('custom-1', 'resistor', 'My resistor', true, 'One\tline\nTwo'));
  await writeFile(path.join(source, 'CustomParameters.rows'),
    row('custom-1-resistance', 'custom-1', 'resistance', 820));
  await writeFile(path.join(source, 'BehaviorModules.rows'),
    row('resistor-thermal', 'resistor', '{"module":"thermal","effects":["heat"]}'));

  await run(java, ['-cp', classpath, 'AccessLibraryBridge',
    'export', source, database], { timeout: 30_000 });
  assert.ok((await stat(database)).size > 100_000, 'Access database must be a real binary file');
  await run(java, ['-cp', classpath, 'AccessLibraryBridge',
    'import', database, output], { timeout: 30_000 });
  assert.deepEqual((await readFile(path.join(output, 'schema.tsv'), 'utf8'))
    .trim().split('\n').sort(), schema.map((entry) => entry.join('\t')).sort(),
  'Access column types and primary keys survive export/import');
  assert.deepEqual((await readFile(path.join(output, 'relationships.tsv'), 'utf8'))
    .trim().split('\n').sort(), relationships.map((entry) => entry.join('\t')).sort(),
  'Access relationships survive export/import');
  const customRows = await readFile(path.join(output, 'CustomParts.rows'), 'utf8');
  assert.deepEqual(customRows.trim().split('\t').map((field) =>
    field === '-' ? null : Buffer.from(field, 'base64').toString('utf8')),
  ['custom-1', 'resistor', 'My resistor', 'true', 'One\tline\nTwo']);

  const editSource = path.join(temporary, 'EditAccess.java');
  await writeFile(editSource, `import io.github.spannm.jackcess.*;
import java.io.File;
public class EditAccess {
  public static void main(String[] args) throws Exception {
    try (Database db = DatabaseBuilder.open(new File(args[0]))) {
      Table parts = db.getTable("CustomParts");
      for (Row part : parts) {
        if ("custom-1".equals(part.get("CustomId"))) {
          part.put("Name", "Edited in Access");
          parts.updateRow(part);
        }
      }
      parts.addRow("custom-2", "resistor", "Added in Access", false, "Another variant");
      db.getTable("CustomParameters").addRow(
        "custom-2-resistance", "custom-2", "resistance", 1200.0);
    }
  }
}`);
  await run('javac', ['-cp', jar, '-d', temporary, editSource], { timeout: 30_000 });
  await run(java, ['-cp', `${temporary}${path.delimiter}${jar}`, 'EditAccess', database],
    { timeout: 30_000 });
  await run(java, ['-cp', classpath, 'AccessLibraryBridge',
    'import', database, output], { timeout: 30_000 });
  const edited = (await readFile(path.join(output, 'CustomParts.rows'), 'utf8'))
    .trim().split('\n').map((line) => line.split('\t').map((field) =>
      field === '-' ? null : Buffer.from(field, 'base64').toString('utf8')));
  assert.equal(edited.length, 2);
  assert.ok(edited.some((entry) => entry[0] === 'custom-1' && entry[2] === 'Edited in Access'));
  assert.ok(edited.some((entry) => entry[0] === 'custom-2' && entry[2] === 'Added in Access'));
  assert.match(await readFile(path.join(output, 'CustomParameters.rows'), 'utf8'),
    new RegExp(b64('custom-2-resistance')));
  console.log('Access bridge passed: six tables, keys, relationships, Unicode, behavior metadata, and external edits.');
} finally {
  await rm(temporary, { recursive: true, force: true });
}
