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
    contra.stdout.once('data', (data) => resolve(String(Number(data.toString().trim()))));
  });
}
try {
  const port = process.env.CITADELA_TEST_PYTHON ? await fixture(process.env.CITADELA_TEST_PYTHON) : '';
  app = await electron.launch({
    executablePath: executable ?? path.join(root, 'node_modules/electron/dist/electron.exe'),
    args: [...(executable ? [] : ['.']), `--user-data-dir=${profile}`], cwd: root,
    env: { ...process.env, ...(port && { CITADELA_CONTRA_PORT: port }) },
  });
  if (!app.windows().length) await app.waitForEvent('window', { timeout: 1500 }).catch(() => {});
  const loading = await app.evaluate(({ BrowserWindow, screen }) => {
    const first = BrowserWindow.getAllWindows()[0];
    if (!first) return null;
    return { bounds: first.getBounds(), target: screen.getDisplayMatching(first.getBounds()).workArea };
  });
  assert.ok(loading && loading.bounds.width <= 690 && loading.bounds.height <= 415, 'Startup should begin with a small splash window.');
  assert.ok(Math.abs((loading.bounds.x - loading.target.x) * 2 + loading.bounds.width - loading.target.width) <= 2);
  const page = await firstWorkspaceWindow(app);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  assert.equal(await page.locator('.view-tabs-group').evaluate((node) => getComputedStyle(node).flexWrap), 'nowrap');
  assert.equal(await page.locator('.view-tabs-group .workspace-icon').count(), 11);
  assert.equal(await page.locator('#moreViews').count(), 0);
  assert.equal(await page.locator('#modelTab .view-tab-label').evaluate((label) => getComputedStyle(label).maxInlineSize), '0px');
  await page.locator('#modelTab').hover();
  await page.waitForFunction(() => parseFloat(getComputedStyle(document.querySelector('#modelTab .view-tab-label')).maxInlineSize) > 25);
  await page.getByRole('tab', { name: 'Mechanical', exact: true }).click();
  const top = page.locator('#contextToolbar');
  assert.equal(await page.locator('#openSchemeAssistant').isVisible(), false);
  await top.getByRole('button', { name: /Mesh with selected/ }).click();
  assert.equal(await page.locator('#mechanicalViewport [data-gear]').count(), 3);
  const gear = page.locator('#mechanicalViewport [data-gear]').first();
  const before = await gear.getAttribute('transform');
  const bounds = await gear.boundingBox();
  await page.mouse.move(bounds.x + bounds.width * .64, bounds.y + bounds.height * .44);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width * .58, bounds.y + bounds.height * .72, { steps: 4 });
  await page.mouse.up();
  assert.notEqual(await gear.getAttribute('transform'), before);
  const rotated = await gear.getAttribute('transform');
  await page.mouse.move(bounds.x + bounds.width * .64, bounds.y + bounds.height * .44);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(bounds.x + bounds.width * .72, bounds.y + bounds.height * .52, { steps: 4 });
  await page.mouse.up({ button: 'right' });
  const moved = await gear.getAttribute('transform');
  assert.notEqual(moved, rotated);
  assert.equal(moved.split('rotate')[1], rotated.split('rotate')[1]);
  const teeth = page.locator('#mechanicalViewport [name="teeth"]');
  const former = Number(await teeth.inputValue());
  await gear.locator('polygon').dispatchEvent('wheel', { deltaY: -120, bubbles: true, cancelable: true });
  assert.equal(Number(await teeth.inputValue()), former + 1);
  await top.getByRole('button', { name: /Send gears to CNC/ }).click();
  assert.equal(await page.locator('.stage').getAttribute('data-view'), 'designer');
  assert.match(await page.locator('#cncDesignStatus').textContent(), /gear profiles added at 1:1/);
  assert.ok(await top.getByRole('button', { name: /Preview toolpath/ }).isVisible());
  await page.locator('#modelTab').click();
  const model = page.locator('#modelViewport');
  async function placeBox(x) {
    await model.getByRole('button', { name: /Shape catalog/ }).click();
    assert.ok(await model.locator('.solid-catalog-card canvas').count() >= 24);
    await model.getByRole('button', { name: 'Box', exact: true }).click();
    const stage = model.locator('.studio-canvas');
    const bounds = await stage.boundingBox();
    await page.mouse.move(bounds.x + bounds.width * x, bounds.y + bounds.height * .62);
    await page.mouse.click(bounds.x + bounds.width * x, bounds.y + bounds.height * .62);
  }
  await placeBox(.46);
  await placeBox(.50);
  await model.getByLabel('Second body').selectOption({ index: 1 });
  await model.getByRole('button', { name: 'Union', exact: true }).click();
  const bodies = model.locator('select[name="body"]');
  assert.match(await bodies.evaluate((select) => select.selectedOptions[0]?.textContent || ''), /Union/,
    await model.locator('output.studio-readout').textContent());
  await model.getByRole('button', { name: 'Separate', exact: true }).click();
  assert.equal(await bodies.locator('option').count(), 3);
  const triangles = model.locator('[data-mesh-triangles]');
  assert.equal((await triangles.textContent()).replace(/\D/g, ''), '12');
  const detail = model.getByLabel('Shape detail');
  await detail.fill('48'); await detail.press('Tab');
  await page.waitForFunction(() => Number(document.querySelector('[data-mesh-triangles]').textContent.replace(/\D/g, '')) > 12);
  await model.getByRole('tab', { name: 'Vertices', exact: true }).click();
  await model.locator('select[name="vertex"]').selectOption({ index: 1 });
  const corner = model.locator('[data-vertex="0"]');
  await corner.fill('.73'); await corner.press('Tab');
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('citadela-solid-studio-v1')).bodies
    .some((body) => body.vertices?.some((point) => point[1] === .73)));
  await page.locator('#aeroTab').click();
  const aero = page.locator('#aeroViewport');
  await aero.getByLabel('Humidity (%)', { exact: true }).fill('80');
  await page.waitForFunction(() => document.querySelector('#aeroViewport .studio-readout').textContent.includes('80% RH') &&
    document.querySelector('#aeroViewport .studio-readout').textContent.includes('Estimated drag'));
  await top.getByRole('slider', { name: /Particles/ }).fill('1600');
  await page.waitForFunction(() => document.querySelector('[data-particle-count]').textContent.replace(/\D/g, '') === '1600');
  const tunnel = aero.locator('canvas');
  const firstFrame = await tunnel.screenshot();
  assert.ok(!firstFrame.equals(await tunnel.screenshot()), 'Air tracers should move across the rendered viewport.');
  await aero.getByRole('button', { name: 'Pause particles', exact: true }).click();
  assert.equal(await aero.getByRole('button', { name: 'Resume particles', exact: true }).getAttribute('aria-pressed'), 'true');
  await aero.getByRole('button', { name: 'Resume particles', exact: true }).click();
  await page.locator('#openTutorials').click();
  const tutorials = page.getByRole('dialog', { name: 'Tutorials' });
  assert.equal(await tutorials.getByRole('tab', { name: 'Aerodynamics', exact: true }).getAttribute('aria-selected'), 'true');
  for (const workspace of ['PCB', 'IDE', 'CNC Designer', 'CNC', 'Optical Inspection', 'Mechanical', '3D Modeling', 'Aerodynamics', 'Project', '3D View']) {
    await tutorials.getByRole('tab', { name: workspace, exact: true }).click();
    assert.ok(await tutorials.locator('.lesson-demo-target').isVisible());
    assert.ok(await tutorials.locator('.lesson-steps button').count() >= 4);
    await tutorials.getByRole('button', { name: 'Next step' }).click();
  }
  await tutorials.getByRole('button', { name: 'Close tutorials' }).click();
  await page.locator('#ideTab').click();
  assert.ok(await top.getByRole('combobox', { name: 'IDE toolbar · Board', exact: true }).isVisible());
  await page.getByLabel('Sketch language').selectOption('python');
  assert.match(await page.locator('#ideSource .cm-content').textContent(), /from time import sleep/);
  await page.locator('#ideOpenFile').setInputFiles({ name: 'debug.py', mimeType: 'text/plain', buffer: Buffer.from('print("Project test")') });
  await page.waitForFunction(() => document.querySelector('#ideSource .cm-content').textContent.includes('Project test'));
  await page.locator('#projectTab').click();
  await page.locator('#projectAttachments').setInputFiles({ name: 'Front.gbr', mimeType: 'text/plain', buffer: Buffer.from('Gerber test') });
  await page.getByRole('button', { name: 'attachments/Front.gbr', exact: true }).waitFor();
  await page.getByRole('button', { name: 'ide/main.py', exact: true }).waitFor();
  if (port) {
    const project = page.locator('#projectViewport');
    const accounts = page.getByRole('dialog', { name: 'Accounts' });
    assert.equal(await project.getByLabel('Server address').count(), 0);
    const createAccount = async (account) => {
      await page.locator('#accountsButton').click();
      await accounts.getByText('Local host connected').waitFor();
      if (await accounts.getByRole('button', { name: 'Sign out' }).isVisible()) {
        await accounts.getByRole('button', { name: 'Sign out' }).click();
        await accounts.getByText('Signed out.').waitFor();
      }
      await accounts.getByLabel('Account', { exact: true }).fill(account);
      await accounts.getByLabel('Password', { exact: true }).fill('test-password-only');
      await accounts.getByRole('button', { name: 'Create account' }).click();
      await accounts.getByText(account, { exact: true }).waitFor();
      await accounts.getByRole('button', { name: 'Close', exact: true }).click();
      await project.getByText(`Signed in as ${account}`, { exact: true }).waitFor();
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
  console.log('Centered splash, icon tabs, both gear mouse controls, previewed solids, vertices, wind tracers, Python and Contra Accounts passed.');
} finally {
  await app?.close();
  if (contra) {
    const exit = new Promise((resolve) => contra.once('exit', resolve));
    if (contra.exitCode === null && contra.kill()) await exit;
  }
  await rm(profile, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
}
