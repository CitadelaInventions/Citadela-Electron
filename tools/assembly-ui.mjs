import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { mkdtemp, rm } from 'node:fs/promises';
import { _electron as electron } from 'playwright-core';
import { firstWorkspaceWindow } from './workspace-window.mjs';

const root = path.resolve(import.meta.dirname, '..'), executable = process.argv[2];
const profile = await mkdtemp(path.join(os.tmpdir(), 'ct-assembly-'));
const launch = () => electron.launch({
  executablePath: executable ?? path.join(root, 'node_modules/electron/dist/electron.exe'),
  args: [...(executable ? [] : ['.']), `--user-data-dir=${profile}`], cwd: root,
});
let app;
try {
  app = await launch();
  const page = await firstWorkspaceWindow(app);
  await page.waitForFunction(() => document.body?.dataset.startup === 'ready');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const model = page.locator('#modelViewport');
  await page.locator('#modelTab').click();
  await model.getByRole('button', { name: /Shape catalog/ }).click();
  await model.getByRole('button', { name: 'Box', exact: true }).click();
  const modelCanvas = model.locator('.studio-canvas');
  await modelCanvas.click({ position: { x: 360, y: 240 } });

  await page.getByRole('tab', { name: '3D Assembly Core', exact: true }).click();
  const workspace = page.locator('#assemblyViewport');
  const parts = workspace.getByRole('list', { name: 'Assembly parts' });
  const checks = workspace.locator('.assembly-source-list input');
  const status = workspace.locator('.assembly-status');
  const snapshot = () => page.evaluate(() => JSON.parse(localStorage.getItem('citadela-assembly-core-v1')));
  const tool = (id) => workspace.locator(`[data-assembly="${id}"]`).first();
  const menu = (section, id) => workspace.getByRole('menu', { name: section, exact: true }).locator(`[data-face-tool="${id}"]`);
  const waitForText = (locator, text, timeout = 30000) => locator.filter({ hasText: text }).waitFor({ timeout });
  await workspace.locator('canvas').waitFor();
  await page.getByRole('separator', { name: 'Resize Assembly browser' }).waitFor();
  for (const check of await checks.all()) await check.check();
  await tool('import').click();
  await waitForText(status, /parts imported/);
  let saved = await snapshot();
  for (const source of ['preview', 'pcb', 'engineering', 'mechanical', 'model']) {
    assert.ok(saved.parts.some((part) => part.source === source), source + ' supplied a 3D assembly part');
  }
  assert.ok(saved.sources.includes('ide'));
  const first = parts.getByRole('button').first(), second = parts.getByRole('button').nth(1);
  await first.click();
  await tool('wheel').click();
  await menu('Assembly tools', 'connect').click();
  await menu('Join parts', 'weld').click();
  await second.click();
  assert.equal((await snapshot()).joints[0].kind, 'weld');
  await first.click();
  await tool('wheel').click();
  await menu('Assembly tools', 'edit').click();
  await menu('Edit parts', 'copy').click();
  await tool('wheel').click();
  await menu('Assembly tools', 'edit').click();
  await menu('Edit parts', 'paste').click();
  assert.ok((await snapshot()).parts.at(-1).duplicate);
  await workspace.getByRole('button', { name: 'Transparent', exact: true }).click();
  assert.ok((await snapshot()).parts.at(-1).transparent);
  for (const check of await checks.all()) await check.uncheck();
  await tool('import').click();
  await waitForText(status, /0 parts imported/);
  await tool('demo').click();
  await waitForText(status, /Arduino drive example loaded/);
  assert.equal((await snapshot()).joints.filter(({ kind }) => kind === 'shaft').length, 2);
  await tool('run').click();
  await waitForText(workspace.locator('[data-mode]'), /^Running$/, 160000);
  await page.waitForFunction(() => Number.parseFloat(document.querySelector('#assemblyViewport [data-readings]').textContent) > 40,
    null, { timeout: 35000 });
  const output = parts.getByRole('button', { name: /Output gear/ });
  await output.click();
  assert.match(await workspace.locator('[data-readings]').textContent(), /-\d+\.\d RPM/);
  await workspace.getByRole('checkbox', { name: /Run switch/ }).uncheck();
  await page.waitForFunction(() => Math.abs(Number.parseFloat(document.querySelector('#assemblyViewport [data-readings]').textContent)) < 2,
    null, { timeout: 30000 });
  await tool('run').click();
  await waitForText(workspace.locator('[data-mode]'), /^Paused$/);
  saved = await snapshot();
  assert.equal(saved.firmware.target, 'Uno');
  assert.match(saved.firmware.hex, /^:/);
  await tool('reset').click();
  assert.equal(await workspace.locator('[data-clock]').textContent(), '0.00 s');
  assert.deepEqual(errors, []);
  console.log('Six project sources, wheel, weld, clipboard, Arduino compilation, motor, gears, switch and reset passed.');
} finally {
  await app?.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
}
