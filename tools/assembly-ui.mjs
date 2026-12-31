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
  assert.equal(await page.locator('#documentationTab + #assemblyTab').count(), 1);
  const workspace = page.locator('#assemblyViewport');
  const parts = workspace.getByRole('list', { name: 'Assembly parts' });
  const checks = workspace.locator('.assembly-source-list input');
  const status = workspace.locator('.assembly-status');
  const snapshot = () => page.evaluate(() => JSON.parse(localStorage.getItem('citadela-assembly-core-v1')));
  const tool = (id) => workspace.locator(`[data-assembly="${id}"]`).first();
  const menu = (section, id) => workspace.getByRole('menu', { name: section, exact: true }).locator(`[data-face-tool="${id}"]`);
  const waitForText = (locator, text, timeout = 30000) => locator.filter({ hasText: text }).waitFor({ timeout });
  const waitForMotor = async () => {
    try {
      await page.waitForFunction(() => Number.parseFloat(document.querySelector('#assemblyViewport [data-readings]').textContent) > 40,
        null, { timeout: 60000 });
    } catch (error) {
      throw new Error(`${await status.textContent()} · ${await workspace.locator('[data-readings]').textContent()}`, { cause: error });
    }
  };
  await workspace.locator('canvas').waitFor();
  await page.getByRole('separator', { name: 'Resize Assembly browser' }).waitFor();
  for (const check of await checks.all()) await check.check();
  await tool('import').click();
  await waitForText(status, /parts imported/);
  let saved = await snapshot();
  for (const source of ['preview', 'pcb', 'engineering', 'mechanical', 'model']) {
    assert.ok(saved.parts.some((part) => part.source === source), source + ' supplied a 3D assembly part');
  }
  assert.ok(saved.parts.every((part) => part.collider === 'mesh'));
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
  await waitForMotor();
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
  await tool('clear-demo').click();
  const examples = workspace.getByRole('combobox', { name: 'Assembly example' });
  await examples.selectOption('jam');
  await tool('demo').click();
  await waitForText(status, /Gear jam bench loaded/);
  await tool('run').click();
  await waitForText(workspace.locator('[data-mode]'), /^Jammed$/, 160000);
  assert.match(await status.textContent(), /Adjustable stop/);
  assert.match(await workspace.locator('[data-readings]').textContent(), /0\.0 RPM.*Jammed/);
  await workspace.locator('.assembly-contact-reading').filter({ hasText: /estimated/ }).waitFor();
  const jamTime = Number.parseFloat(await workspace.locator('[data-clock]').textContent());
  await parts.getByRole('button', { name: /Adjustable stop/ }).click();
  for (let index = 0; index < 6; index++) await workspace.locator('.assembly-view canvas').press('Shift+PageUp');
  await waitForText(workspace.locator('[data-mode]'), /^Running$/);
  assert.ok(Number.parseFloat(await workspace.locator('[data-clock]').textContent()) >= jamTime);
  await parts.getByRole('button', { name: /Motor · DC motor/ }).click();
  await waitForMotor();
  await tool('reset').click();
  await tool('clear-demo').click();
  await examples.selectOption('pcb');
  await tool('demo').click();
  await waitForText(status, /PCB motor and fasteners loaded/);
  saved = await snapshot();
  assert.equal(saved.parts.filter(({ source }) => source === 'hardware').length, 4);
  assert.equal(saved.joints.filter(({ kind }) => kind === 'fasten').length, 8);
  assert.ok(await workspace.getByRole('checkbox', { name: /Run switch/ }).isChecked());
  const motor = parts.getByRole('button', { name: /PCB motor/ });
  await motor.click({ button: 'right' });
  await menu('Actuator tools', 'shaft').waitFor();
  assert.match(await workspace.locator('[data-selected-source]').textContent(), /Board-mounted/);
  await page.keyboard.press('Escape');
  await tool('run').click();
  await waitForMotor();
  await tool('reset').click();
  await tool('clear-demo').click();
  await tool('hardware').click();
  const catalog = page.getByRole('dialog', { name: 'Fastener catalog' });
  await catalog.getByRole('button', { name: 'Hex bolt', exact: true }).click();
  await catalog.getByLabel('Thread diameter').selectOption('4');
  await catalog.getByRole('button', { name: 'Add fastener' }).click();
  assert.match((await snapshot()).parts[0].name, /M4.*Hex bolt/);
  assert.deepEqual(errors, []);
  console.log('Assembly imports, bore mating, motor jam, PCB shaft tools, hardware mounting and catalog passed.');
} finally {
  await app?.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
}
