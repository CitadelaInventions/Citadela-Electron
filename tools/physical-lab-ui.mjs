import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { mkdtemp, rm } from 'node:fs/promises';
import { _electron as electron } from 'playwright-core';
import { firstWorkspaceWindow } from './workspace-window.mjs';

const profile = await mkdtemp(path.join(os.tmpdir(), 'ct-physical-lab-'));
const root = path.resolve(import.meta.dirname, '..'), executable = process.argv[2];
let app;
try {
  app = await electron.launch({
    executablePath: executable ?? path.join(root, 'node_modules/electron/dist/electron.exe'),
    args: [...(executable ? [] : ['.']), `--user-data-dir=${profile}`], cwd: root,
  });
  const page = await firstWorkspaceWindow(app);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (/THREE.WebGLProgram: Shader Error/.test(message.text())) errors.push(message.text()); });
  await page.waitForFunction(() => document.body?.dataset.startup === 'ready');
  await page.locator('#modelTab').click();
  const model = page.locator('#modelViewport');
  await model.getByRole('button', { name: /Shape catalog/ }).click();
  await model.getByRole('button', { name: 'Box', exact: true }).click();
  const viewport = await model.locator('.studio-canvas').boundingBox();
  await page.mouse.click(viewport.x + viewport.width * .49, viewport.y + viewport.height * .62);
  await page.locator('#liquidityTab').click();
  const fluid = page.locator('#liquidityViewport');
  const modelSelect = fluid.getByLabel('Simulation model');
  await modelSelect.locator('option:checked').filter({ hasText: /Box/i }).waitFor({ state: 'attached' });
  await fluid.getByText(/34,760 surface dots/).waitFor();
  await page.waitForFunction(() => /rise (?!0\.00)\d/.test(document.querySelector('#liquidityViewport .lab-reading output').textContent));
  await fluid.getByRole('button', { name: 'Make a ripple', exact: true }).click();
  await fluid.getByLabel('Liquidity mode').selectOption('flow');
  await fluid.getByText(/Re ≈/).waitFor();
  await fluid.getByLabel('Inlet particles', { exact: true }).fill('300000');
  await fluid.getByText(/300,000 particles.*Re/).waitFor();
  await fluid.getByLabel('Inlet speed', { exact: true }).fill('2.5');
  await fluid.getByLabel('Inlet particles', { exact: true }).fill('500000');
  await fluid.getByText(/2.50 m\/s · 500,000 particles/).waitFor();
  const stream = fluid.locator('.lab-canvas');
  assert.notDeepEqual(await stream.screenshot(), await stream.screenshot(), 'Particles move at maximum density and inlet speed');
  await fluid.getByLabel('Yaw', { exact: true }).fill('90');
  await fluid.getByText('90 °', { exact: true }).waitFor();
  await page.waitForFunction(() => / · [\d.]+ s/.test(document.querySelector('#liquidityViewport .lab-reading output').textContent));
  await page.locator('#heatTab').click();
  const heat = page.locator('#heatViewport');
  await heat.getByLabel('Simulation model').locator('option:checked').filter({ hasText: /Box/i }).waitFor({ state: 'attached' }).catch(async (error) => {
    const state = await page.evaluate(() => ({
      view: document.querySelector('.stage').dataset.view,
      heat: document.querySelector('#heatViewport').innerText,
      status: document.querySelector('#statusText')?.textContent,
    }));
    throw new Error(JSON.stringify({ state, errors }), { cause: error });
  });
  assert.equal(await heat.getByLabel('Ambient temperature', { exact: true }).inputValue(), '22');
  assert.equal(await heat.getByLabel('Atmospheric pressure', { exact: true }).inputValue(), '101.325');
  await heat.getByLabel('Thermal material').selectOption('copper');
  const canvas = await heat.locator('.lab-canvas').boundingBox();
  await page.mouse.move(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
  await page.mouse.down();
  try {
    await page.waitForFunction(() => Number(document.querySelector('#heatViewport .lab-reading output').textContent.match(/Peak ([\d.]+)/)?.[1]) > 23);
  } finally { await page.mouse.up(); }
  await heat.getByRole('button', { name: 'Pause', exact: true }).click();
  await heat.getByRole('button', { name: 'Resume', exact: true }).waitFor();
  assert.deepEqual(errors, []);
  console.log('Both Liquidity modes, model rotation, thermal defaults and hold-to-heat on live geometry passed.');
} finally {
  await app?.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
}
