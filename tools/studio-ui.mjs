import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { mkdtemp, rm } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { _electron as electron } from 'playwright-core';
import { firstWorkspaceWindow } from './workspace-window.mjs';
import { readProject, writeProject } from '../src/projectStudio.js';

const root = path.resolve(import.meta.dirname, '..');
const profile = await mkdtemp(path.join(os.tmpdir(), 'ct-studio-'));
const executable = process.argv[2];
let app;
let contra;
async function fixture(python) {
  contra = spawn(python, [path.join(root, 'tools', 'contra_test.py'), '--fixture', path.join(profile, 'contra-test.sqlite3')],
    { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  return new Promise((resolve, reject) => {
    contra.once('error', reject);
    contra.once('exit', (code) => reject(new Error(`The Contra fixture exited with code ${code}`)));
    contra.stdout.once('data', (data) => resolve(`http://127.0.0.1:${Number(data.toString().trim())}`));
  });
}
try {
  app = await electron.launch({
    executablePath: executable ?? path.join(root, 'node_modules/electron/dist/electron.exe'),
    args: [...(executable ? [] : ['.']), `--user-data-dir=${profile}`], cwd: root,
  });
  const page = await firstWorkspaceWindow(app);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  assert.equal(await page.locator('.view-tabs-group').evaluate((node) => getComputedStyle(node).flexWrap), 'nowrap');
  await page.locator('#moreViews').click();
  await page.getByRole('menuitem', { name: 'Mechanical', exact: true }).click();
  await page.getByRole('button', { name: 'Mesh with selected' }).click();
  assert.equal(await page.locator('#mechanicalViewport [data-gear]').count(), 3);
  const gear = page.locator('#mechanicalViewport [data-gear]').first();
  const before = await gear.getAttribute('transform');
  const bounds = await gear.boundingBox();
  await page.mouse.move(bounds.x + bounds.width * .64, bounds.y + bounds.height * .44);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width * .58, bounds.y + bounds.height * .72, { steps: 4 });
  await page.mouse.up();
  assert.notEqual(await gear.getAttribute('transform'), before);
  await page.locator('#modelTab').click();
  const model = page.locator('#modelViewport');
  await model.getByRole('button', { name: 'Add shape' }).click();
  await model.getByRole('button', { name: 'Add shape' }).click();
  await model.getByLabel('Second body').selectOption({ index: 1 });
  await model.getByRole('button', { name: 'Union', exact: true }).click();
  const bodies = model.locator('select[name="body"]');
  assert.match(await bodies.evaluate((select) => select.selectedOptions[0]?.textContent || ''), /Union/,
    await model.locator('output').textContent());
  await model.getByRole('button', { name: 'Separate', exact: true }).click();
  assert.equal(await bodies.locator('option').count(), 3);
  await page.locator('#aeroTab').click();
  const aero = page.locator('#aeroViewport');
  await aero.getByLabel('Humidity (%)', { exact: true }).fill('80');
  await page.waitForFunction(() => document.querySelector('#aeroViewport output').textContent.includes('80% RH') &&
    document.querySelector('#aeroViewport output').textContent.includes('Estimated drag'));
  await page.locator('#ideTab').click();
  await page.getByLabel('Sketch language').selectOption('python');
  assert.match(await page.locator('#ideSource .cm-content').textContent(), /from time import sleep/);
  await page.locator('#ideOpenFile').setInputFiles({ name: 'debug.py', mimeType: 'text/plain', buffer: Buffer.from('print("Project test")') });
  await page.waitForFunction(() => document.querySelector('#ideSource .cm-content').textContent.includes('Project test'));
  await page.locator('#projectTab').click();
  await page.locator('#projectAttachments').setInputFiles({ name: 'Front.gbr', mimeType: 'text/plain', buffer: Buffer.from('Gerber test') });
  await page.getByRole('button', { name: 'attachments/Front.gbr', exact: true }).waitFor();
  await page.getByRole('button', { name: 'ide/main.py', exact: true }).waitFor();
  if (process.env.CITADELA_TEST_PYTHON) {
    const server = await fixture(process.env.CITADELA_TEST_PYTHON);
    const project = page.locator('#projectViewport');
    await project.getByLabel('Server address').fill(server);
    const createAccount = async (account) => {
      await project.getByLabel('Account', { exact: true }).fill(account);
      await project.getByLabel('Password', { exact: true }).fill('test-password-only');
      await project.getByRole('button', { name: 'Create account' }).click();
      await page.waitForFunction((name) => document.querySelector('#projectViewport output').textContent.includes(`Signed in as ${name}`), account);
    };
    await createAccount('alice');
    await project.getByRole('button', { name: 'Share new project' }).click();
    await page.waitForFunction(() => document.querySelector('#projectViewport output').textContent.includes('revision 1'));
    await createAccount('bob');
    await page.evaluate(() => { window.confirm = () => true; });
    await project.getByRole('button', { name: 'Join project' }).click();
    await page.waitForFunction(() => document.querySelector('#projectViewport output').textContent.includes('revision 1'));
    await project.getByRole('button', { name: 'Push revision' }).click();
    await page.waitForFunction(() => document.querySelector('#projectViewport output').textContent.includes('revision 2'));
  }
  assert.deepEqual(errors, []);
  const packed = readProject(writeProject('Studio test', { 'ide/main.py': 'print(1)' }));
  assert.equal(packed.title, 'Studio test');
  console.log('View overflow, gear drag, solid union and separation, wind tunnel sliders, Python editor and project file browser passed.');
} finally {
  await app?.close();
  if (contra) {
    const exit = new Promise((resolve) => contra.once('exit', resolve));
    if (contra.exitCode === null && contra.kill()) await exit;
  }
  await rm(profile, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
}
