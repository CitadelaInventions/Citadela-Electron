import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { _electron as electron } from 'playwright-core';
import { firstWorkspaceWindow } from './workspace-window.mjs';
import electronPath from 'electron';
import { COMPONENT_LIST } from '../src/componentCatalog.js';

const root = path.resolve(import.meta.dirname, '..');
const app = await electron.launch({ executablePath: electronPath, args: ['.'], cwd: root });
const page = await firstWorkspaceWindow(app);
const storageKey = 'citadela-custom-parts-v1';
let previousLibrary = null;

try {
  previousLibrary = await page.evaluate((key) => localStorage.getItem(key), storageKey);
  await page.evaluate((key) => localStorage.removeItem(key), storageKey);
  await page.reload();
  await page.waitForSelector('#viewport canvas');
  assert.equal(await page.locator('.palette-item:not(.custom-palette-item)').count(),
    COMPONENT_LIST.length);
  assert.equal(await page.locator('#exportLibraryDatabase').isVisible(), true);
  assert.equal(await page.locator('#importLibraryDatabase').isVisible(), true);

  await page.locator('#openCustomPartDialog').click();
  await page.screenshot({ path: path.join(root, 'qa', 'custom-part-dialog.png') });
  await page.locator('#customPartName').fill('Precision 10 kΩ resistor');
  await page.locator('#customPartNumber').fill('R-10K-01');
  await page.locator('#customPartBaseType').selectOption('resistor');
  await page.locator('#customPartForm button[type="submit"]').click();
  assert.equal(await page.locator('.custom-palette-item').count(), 1);
  assert.match(await page.locator('#componentLibraryCount').textContent(), /1 yours/);
  await page.locator('#paletteSearch').fill('R-10K-01');
  assert.equal(await page.locator('.custom-palette-item').count(), 1,
    'Part numbers must be searchable.');
  await page.locator('#paletteSearch').fill('');

  await page.locator('#newCircuit').click();
  await page.waitForFunction(() => document.querySelector('#componentCount')?.textContent === '0');
  await page.locator('.custom-palette-item').click();
  const bounds = await page.locator('#viewport canvas').boundingBox();
  await page.mouse.click(bounds.x + bounds.width * .58,
    bounds.y + bounds.height * .55);
  await page.waitForFunction(() => document.querySelector('#componentCount')?.textContent === '1');
  assert.equal(await page.locator('#inspector .inspector-heading strong').textContent(),
    'Precision 10 kΩ resistor');
  assert.equal(await page.locator('#inspector .property-field')
    .filter({ hasText: 'Part number' }).locator('input').inputValue(), 'R-10K-01');

  const resistance = page.locator('#inspector input[type="number"]').first();
  await resistance.fill('10000');
  await resistance.press('Tab');
  await page.getByRole('button', { name: 'Save to library' }).click();
  assert.equal(await page.locator('.custom-palette-item').count(), 2,
    'Configured parts must be reusable library entries.');

  const savePath = path.join(root, 'qa', 'custom-part-circuit.json');
  await app.evaluate(({ app }, filePath) => {
    process.mainModule.require(app.getAppPath() + '/electron/fileManager.cjs').showSaveDialog = async () => ({ canceled: false, filePath });
  }, savePath);
  await page.locator('#saveCircuit').click();
  await page.waitForFunction(() =>
    document.querySelector('#statusText')?.textContent.startsWith('Saved'));
  const saved = JSON.parse(await readFile(savePath, 'utf8'));
  assert.equal(saved.components.length, 1);
  assert.equal(saved.components[0].name, 'Precision 10 kΩ resistor');
  assert.equal(saved.components[0].partNumber, 'R-10K-01');
  assert.equal(saved.components[0].params.resistance, 10000);

  await page.reload();
  await page.waitForSelector('.custom-palette-item');
  assert.equal(await page.locator('.custom-palette-item').count(), 2,
    'The custom library must survive a restart.');
  await page.locator('.custom-part-edit').first().click();
  assert.equal(await page.locator('#customPartTitle').textContent(), 'Edit your part');
  await page.locator('#customPartBaseType').selectOption('capacitor');
  assert.equal(await page.locator('#customPartParam-capacitance').count(), 1);
  assert.equal(await page.locator('#customPartParam-resistance').count(), 0);
  await page.locator('#customPartBaseType').selectOption('resistor');
  await page.locator('#customPartName').fill('Precision 12 kΩ resistor');
  await page.locator('#customPartNumber').fill('R-12K-01');
  await page.locator('#customPartParam-resistance').fill('12000');
  await page.locator('#saveCustomPart').click();
  assert.equal(await page.locator('.custom-palette-item').first()
    .locator('.palette-item-name').textContent(), 'Precision 12 kΩ resistor');
  const updatedLibrary = JSON.parse(await page.evaluate((key) =>
    localStorage.getItem(key), storageKey));
  assert.equal(updatedLibrary[0].partNumber, 'R-12K-01');
  assert.equal(updatedLibrary[0].params.resistance, 12000);
  console.log(JSON.stringify({ customLibrary: true, builtIn: COMPONENT_LIST.length,
    templates: 2, searchable: true, placed: true, saved: true, editable: true }));
} finally {
  try {
    await page.evaluate(({ key, value }) => {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    }, { key: storageKey, value: previousLibrary });
  } catch { /* The window may already be closed after a test failure. */ }
  await app.close();
}
