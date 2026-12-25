import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { mkdtemp, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { firstWorkspaceWindow } from './workspace-window.mjs';
import { createComponent } from '../src/componentCatalog.js';

const endpoint = (componentId, pin) => ({ componentId, pin });

export async function checkHardwareUi(page) {
  await page.evaluate(() => {
    window.loadedHardwareShells = new Set();
    window.addEventListener('citadela:hardware-shell', ({ detail }) => window.loadedHardwareShells.add(detail));
  });
  const [supply, ground, pot, button, led, touch, touchLed, mic, sonar] = [
    ['vsource', -6, 2, 'SOURCE'], ['ground', -6, -2, 'GROUND'],
    ['potentiometer', -3, 0, 'KNOB'], ['pushbutton', 0, 0, 'BUTTON'],
    ['led', 1.8, 1, 'BUTTON_LED'], ['touch_sensor', 4, 0, 'TOUCH'],
    ['led', 6, 1, 'TOUCH_LED'], ['microphone', 0, -2.5, 'MIC'], ['ultrasonic_hcsr04', 4, -2, 'SONAR'],
  ].map(([type, x, y, id]) => createComponent(type, x, y, id));
  supply.params.voltage = 5;
  for (const light of [led, touchLed]) light.params.onResistance = 330;
  const wires = [
    ['SOURCE', 'n', 'GROUND', 'g'], ['SOURCE', 'p', 'KNOB', 'a'], ['KNOB', 'b', 'GROUND', 'g'],
    ['SOURCE', 'p', 'BUTTON', 'a'], ['BUTTON', 'b', 'BUTTON_LED', 'a'], ['BUTTON_LED', 'b', 'GROUND', 'g'],
    ['SOURCE', 'p', 'TOUCH', 'vcc'], ['TOUCH', 'gnd', 'GROUND', 'g'],
    ['TOUCH', 'out', 'TOUCH_LED', 'a'], ['TOUCH_LED', 'b', 'GROUND', 'g'],
  ].map(([first, a, second, b], index) => ({ id: `W${index}`, from: endpoint(first, a), to: endpoint(second, b) }));
  const loadCase = async () => {
    await page.locator('#loadFile').setInputFiles({
      name: 'hardware-ui.json', mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ title: 'Hardware checks', components: [supply, ground, pot, button, led, touch, touchLed, mic, sonar], wires })),
    });
    await page.waitForFunction(() => document.querySelector('#statusText')?.textContent.includes('Hardware checks'));
  };
  await loadCase();
  const picker = page.locator('#electricalPartsPicker');
  await page.locator('[data-type="usb_c"]').click();
  await picker.waitFor({ state: 'visible' });
  assert.ok(await picker.locator('.mosfet-option').count() >= 20);
  await picker.locator('input[type="search"]').fill('USB4105-GF-A');
  assert.equal(await picker.locator('.mosfet-option').count(), 1);
  await picker.locator('.mosfet-option img').evaluate((photo) => photo.decode());
  await picker.locator('.mosfet-option').click();
  await page.getByRole('tab', { name: 'Schematic', exact: true }).click();
  const surface = page.locator('#schematicViewport svg');
  await surface.hover({ position: { x: 45, y: 45 } });
  await surface.locator('.schematic-placement-preview[visibility="visible"] rect').first().waitFor();
  await surface.click({ position: { x: 45, y: 45 } });
  assert.equal(await surface.locator('circle.schematic-pin').count(), 0);
  const placed = await page.evaluate(() => window.previewSync.latest());
  assert.equal(placed.components.find(({ partNumber }) => partNumber === 'USB4105-GF-A')?.type, 'usb_c_16');
  await page.getByRole('link', { name: 'Open datasheet', exact: true }).waitFor();
  await page.getByRole('tab', { name: '3D Physics Preview' }).click();
  await page.waitForFunction(() => window.loadedHardwareShells.has('usbC16'));
  await loadCase();

  const control = page.locator('#simulationControl');
  const selectPart = async (id) => {
    await page.getByRole('tab', { name: 'Schematic', exact: true }).click();
    const body = page.locator(`#schematicViewport [data-hit-kind="component"][data-component-id="${id}"]`);
    await body.focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction((id) =>
      document.querySelector(`#schematicViewport [data-component-id="${id}"]`)?.closest('.schematic-component')?.classList.contains('is-selected'), id);
    await page.getByRole('tab', { name: '3D Physics Preview' }).click();
    try { await control.waitFor({ timeout: 5000 }); }
    catch (error) {
      const state = await page.evaluate(() => ({
        view: document.querySelector('.stage')?.dataset.view,
        title: document.querySelector('#inspector .inspector-heading strong')?.textContent,
        control: document.querySelector('#simulationControl')?.outerHTML,
      }));
      throw new Error(`The control for ${id} did not open: ${JSON.stringify(state)}.`, { cause: error });
    }
  };
  await selectPart('KNOB');
  const knob = control.getByRole('slider', { name: /Knob angle/ });
  await knob.focus();
  await page.keyboard.press('End');
  await page.waitForFunction(async () => (await window.previewSync.latest()).components.find(({ id }) => id === 'KNOB')?.params.position === 1);
  assert.match(await control.locator('output').textContent(), /270°/);

  for (const [part, label, light] of [['BUTTON', 'Hold to press', 'BUTTON_LED'], ['TOUCH', 'Hold to touch', 'TOUCH_LED']]) {
    await selectPart(part);
    const hold = control.getByRole('button', { name: label });
    const check = (on) => page.waitForFunction(({ light, on }) => {
      const led = document.querySelector(`#schematicViewport [data-hit-kind="component"][data-component-id="${light}"]`);
      return led?.closest('.schematic-component').classList.contains('schematic-led-on') === on;
    }, { light, on });
    await check(false);
    await hold.focus();
    await page.keyboard.down('Space');
    await check(true);
    await page.keyboard.up('Space');
    await check(false);
  }
  await selectPart('SONAR');
  await control.getByRole('slider', { name: /Target distance/ }).focus();
  await page.keyboard.press('End');
  await page.waitForFunction(async () => (await window.previewSync.latest()).components.find(({ id }) => id === 'SONAR')?.params.distanceCm === 400);
  await selectPart('MIC');
  const liveMic = control.getByRole('button', { name: 'Use laptop microphone' });
  await liveMic.click();
  await control.getByRole('button', { name: 'Stop microphone' }).waitFor({ timeout: 10000 });
  await control.getByRole('button', { name: 'Stop microphone' }).click();
  await liveMic.waitFor();
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const root = path.resolve(import.meta.dirname, '..');
  const profile = await mkdtemp(path.join(os.tmpdir(), 'citadela-hardware-ui-'));
  let app;
  try {
    app = await electron.launch({
      executablePath: path.join(root, 'node_modules/electron/dist/electron.exe'),
      args: ['.', `--user-data-dir=${profile}`, '--use-fake-device-for-media-stream'], cwd: root,
    });
    const page = await firstWorkspaceWindow(app);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.text().startsWith('Component shell ')) errors.push(message.text());
    });
    try { await checkHardwareUi(page); }
    catch (error) {
      if (errors.length) console.error(errors.join('\n'));
      throw error;
    }
    assert.deepEqual(errors, []);
    console.log('Parts picker, datasheets, live knob, momentary controls and bundled CAD models passed.');
  } finally {
    try { await app?.close(); }
    finally { await rm(profile, { recursive: true, force: true, maxRetries: 5 }); }
  }
}
