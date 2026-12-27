import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { _electron as electron } from 'playwright-core';
import { firstWorkspaceWindow } from './workspace-window.mjs';
import electronPath from 'electron';

const run = promisify(execFile);
const root = path.resolve(import.meta.dirname, '..');
const executable = process.env.ELECTRON_EXECUTABLE || electronPath;
const temporary = await mkdtemp(path.join(os.tmpdir(), 'citadela-library-ui-'));
const database = path.join(temporary, 'Classroom-Library.accdb');
const storageKey = 'citadela-custom-parts-v1';
let app;
let page;
let previousLibrary;

async function addResistor(name, partNumber, resistance) {
  await page.locator('#openCustomPartDialog').click();
  await page.locator('#customPartName').fill(name);
  await page.locator('#customPartNumber').fill(partNumber);
  await page.locator('#customPartBaseType').selectOption('resistor');
  await page.locator('#customPartParam-resistance').fill(String(resistance));
  await page.locator('#saveCustomPart').click();
}

async function editDatabaseInAccessFormat(originalId) {
  const source = path.join(temporary, 'EditLibrary.java');
  await writeFile(source, `import io.github.spannm.jackcess.*;
import java.io.File;
import java.util.ArrayList;
import java.util.List;
public class EditLibrary {
  public static void main(String[] args) throws Exception {
    try (Database database = DatabaseBuilder.open(new File(args[0]))) {
      Table parts = database.getTable("CustomParts");
      for (Row part : parts) {
        if (args[1].equals(part.get("id"))) {
          part.put("name", "Teacher edited resistor");
          part.put("partNumber", "R-TEACH-12K");
          parts.updateRow(part);
        }
      }
      parts.addRow("custom-teacher-resistor", "Teacher added resistor", "R-TEACH-22K", "resistor");
      Table parameters = database.getTable("CustomParameters");
      List<Object[]> copies = new ArrayList<>();
      for (Row parameter : parameters) {
        if (args[1].equals(parameter.get("customPartId"))) {
          String key = (String) parameter.get("parameterKey");
          if ("resistance".equals(key)) {
            parameter.put("numberValue", 12000.0);
            parameters.updateRow(parameter);
          }
          copies.add(new Object[]{"custom-teacher-resistor", key,
              parameter.get("valueType"), "resistance".equals(key) ? 22000.0 : parameter.get("numberValue"),
              parameter.get("textValue"), parameter.get("booleanValue")});
        }
      }
      for (Object[] copy : copies) parameters.addRow(copy);
    }
  }
}`);
  const jar = path.join(root, 'build', 'access-db', 'jackcess-5.2.0.jar');
  const java = path.join(root, 'build', 'access-db', 'runtime', 'bin', 'java');
  await run('javac', ['-cp', jar, '-d', temporary, source], { timeout: 30_000 });
  await run(java, ['-cp', `${temporary}${path.delimiter}${jar}`, 'EditLibrary', database, originalId],
    { timeout: 30_000 });
}

try {
  app = await electron.launch({ executablePath: executable,
    args: executable === electronPath ? ['.'] : [], cwd: root });
  page = await firstWorkspaceWindow(app);
  previousLibrary = await page.evaluate((key) => localStorage.getItem(key), storageKey);
  await page.evaluate((key) => localStorage.removeItem(key), storageKey);
  await page.reload();
  await page.waitForSelector('#viewport canvas');

  await addResistor('Classroom resistor', 'R-CLASS-10K', 10000);
  const originalId = JSON.parse(await page.evaluate((key) => localStorage.getItem(key), storageKey))[0].id;
  await app.evaluate(({ app }, filePath) => {
    process.mainModule.require(app.getAppPath() + '/electron/fileManager.cjs').showSaveDialog = async () => ({ canceled: false, filePath });
  }, database);
  await page.locator('#exportLibraryDatabase').click();
  await page.waitForFunction(() =>
    document.querySelector('#statusText')?.textContent.startsWith('Component library exported'));
  assert.ok((await stat(database)).size > 100_000, 'The library button must create a real Access file.');
  const contents = await readFile(database);
  assert.match(contents.toString('ascii', 0, 64), /Standard ACE DB|Standard Jet DB/);

  await addResistor('Local resistor', 'R-LOCAL-33K', 33000);
  await editDatabaseInAccessFormat(originalId);
  await app.evaluate(({ app }, filePath) => {
    process.mainModule.require(app.getAppPath() + '/electron/fileManager.cjs').showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] });
  }, database);
  await page.locator('#importLibraryDatabase').click();
  await page.waitForFunction(() =>
    document.querySelector('#statusText')?.textContent.startsWith('Library imported:'));
  assert.match(await page.locator('#statusText').textContent(), /1 added, 1 updated/);
  assert.equal(await page.locator('.custom-palette-item').count(), 3);
  const imported = JSON.parse(await page.evaluate((key) => localStorage.getItem(key), storageKey));
  assert.equal(imported.find((part) => part.id === originalId)?.name, 'Teacher edited resistor');
  assert.equal(imported.find((part) => part.id === originalId)?.params.resistance, 12000);
  assert.equal(imported.find((part) => part.id === 'custom-teacher-resistor')?.params.resistance,
    22000);
  assert.ok(imported.some((part) => part.partNumber === 'R-LOCAL-33K'),
    'Import must retain local parts that were not in the file.');

  await page.reload();
  await page.waitForSelector('#viewport canvas');
  assert.equal(await page.locator('.custom-palette-item').count(), 3,
    'Imported parts must survive an app reload.');
  await page.locator('#paletteSearch').fill('R-TEACH-22K');
  assert.equal(await page.locator('.custom-palette-item').count(), 1);
  console.log('Library database UI passed: button export, Access edit, merge import, and persistence.');
} finally {
  if (page && previousLibrary !== undefined) {
    try {
      await page.evaluate(({ key, value }) => {
        if (value === null) localStorage.removeItem(key);
        else localStorage.setItem(key, value);
      }, { key: storageKey, value: previousLibrary });
    } catch { /* The window may already be closed after a test failure. */ }
  }
  if (app) await app.close();
  await rm(temporary, { recursive: true, force: true });
}
