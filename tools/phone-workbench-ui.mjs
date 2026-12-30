import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { mkdtemp, rm } from 'node:fs/promises';
import { _electron as electron } from 'playwright-core';
import { firstWorkspaceWindow } from './workspace-window.mjs';

const profile = await mkdtemp(path.join(os.tmpdir(), 'ct-phone-'));
const root = path.resolve(import.meta.dirname, '..'), executable = process.argv[2];
let app;
try {
  app = await electron.launch({
    executablePath: executable ?? path.join(root, 'node_modules/electron/dist/electron.exe'),
    args: [...(executable ? [] : ['.']), `--user-data-dir=${profile}`], cwd: root,
  });
  const page = await firstWorkspaceWindow(app);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (/THREE.WebGLProgram: Shader Error/.test(message.text())) errors.push(message.text()); });
  await page.waitForFunction(() => document.body?.dataset.startup === 'ready');
  await app.evaluate(({ Notification }) => {
    globalThis.testToasts = [];
    Notification.prototype.show = function () { globalThis.testToasts.push(this.body); };
  });
  await page.locator('#planningTab').click();
  const planning = page.locator('#planningViewport');
  await planning.getByRole('button', { name: 'Try an example', exact: true }).click();
  await planning.getByRole('button', { name: 'Input hardware', exact: true }).click();
  await planning.getByLabel('Windows notification').check();
  await planning.getByLabel('Notification message').fill('Review the connector layout');
  await planning.getByLabel('Notification message').blur();
  const earlier = new Date(Date.now() - 60000);
  const local = new Date(earlier - earlier.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  await planning.getByLabel('Remind me at').fill(local);
  await planning.getByLabel('Remind me at').blur();
  for (let count = 0; count < 50; count++) {
    if (await app.evaluate(() => globalThis.testToasts.includes('Review the connector layout'))) break;
    if (count === 49) throw new Error('The saved Planning reminder did not produce its Windows notification.');
    await new Promise((resolve) => setTimeout(resolve, 55));
  }
  await page.locator('#projectTab').click();
  await page.locator('#projectViewport #phoneAccessButton').click();
  const dialog = page.getByRole('dialog', { name: 'Phone Access' });
  await dialog.getByLabel('Network name').fill('Citadela test network');
  await dialog.getByLabel('Password').fill('local-test-password');
  await dialog.getByRole('button', { name: 'Make Wi-Fi QR' }).click();
  await dialog.getByRole('img', { name: 'Wi-Fi join QR' }).waitFor();
  await dialog.getByLabel('PC network address').selectOption('127.0.0.1');
  await dialog.getByRole('button', { name: 'Start Phone Access' }).click();
  await dialog.getByRole('img', { name: 'Citadela phone pairing QR' }).waitFor();
  const url = await dialog.getByLabel('Phone pairing link').inputValue(), origin = new URL(url).origin;
  assert.equal((await fetch(origin + '/state')).status, 401);
  assert.equal((await fetch(origin + '/pair', { method: 'POST', headers: { Origin: 'https://other.invalid',
    'Content-Type': 'application/json' }, body: JSON.stringify({ key: new URLSearchParams(new URL(url).hash.slice(1)).get('pair') }) })).status, 403);
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  const opened = app.waitForEvent('window');
  await app.evaluate(({ BrowserWindow }, url) => {
    globalThis.phoneTestWindow = new BrowserWindow({ width: 410, height: 820, show: true, webPreferences: { sandbox: true } });
    void globalThis.phoneTestWindow.loadURL(url);
  }, url);
  const phone = await opened;
  await phone.getByRole('heading', { name: 'Project', exact: true }).waitFor();
  await phone.getByLabel('Workspace', { exact: true }).selectOption('planning');
  await phone.getByRole('heading', { name: 'Planning', exact: true }).waitFor();
  const landscapeLayout = await phone.locator('#phone-shell').evaluate((shell) => ({
    rotated: getComputedStyle(shell).transform !== 'none', width: shell.clientWidth, height: shell.clientHeight,
  }));
  assert.ok(landscapeLayout.rotated && landscapeLayout.width > landscapeLayout.height);
  await phone.getByRole('button', { name: 'Fullscreen', exact: true }).waitFor();
  await phone.getByLabel('New task').fill('Pairing checklist');
  await phone.getByRole('button', { name: 'Add task', exact: true }).click();
  await planning.getByRole('button', { name: 'Pairing checklist', exact: true }).waitFor();
  await phone.getByLabel('Workspace', { exact: true }).selectOption('plotter');
  await phone.getByRole('heading', { name: 'Plotter Scribble', exact: true }).waitFor();
  const frame = phone.locator('#screen img');
  await phone.waitForFunction(() => document.querySelector('#screen img').naturalWidth > 100);
  const img = await frame.boundingBox();
  await phone.mouse.move(img.x + img.width * .42, img.y + img.height * .44);
  await phone.mouse.down();
  await phone.mouse.move(img.x + img.width * .57, img.y + img.height * .53, { steps: 8 });
  await phone.mouse.up();
  await page.locator('#plotterViewport [data-stroke]').first().waitFor();
  await phone.getByLabel('Workspace', { exact: true }).selectOption('documentation');
  await phone.getByText('Take photo for Documentation', { exact: true }).waitFor();
  assert.equal(await phone.locator('#phone-camera').getAttribute('capture'), 'environment');
  const photo = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAIAAAUAAen63NgAAAAASUVORK5CYII=', 'base64');
  await phone.locator('#phone-gallery').setInputFiles({ name: 'fixture.png', mimeType: 'image/png', buffer: photo });
  await page.locator('#documentationViewport').getByRole('img', { name: 'Phone photo', exact: true }).waitFor();
  await page.locator('#cncTab').click();
  await phone.getByRole('heading', { name: 'CNC Machine', exact: true }).waitFor();
  assert.equal(await phone.getByRole('button', { name: 'Home machine', exact: true }).isEnabled(), false);
  const cookies = await phone.context().cookies(origin);
  const session = cookies.find(({ name }) => name === 'ctPhone');
  assert.ok(session?.httpOnly);
  const blocked = await fetch(origin + '/action', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json',
    Cookie: `ctPhone=${session.value}` }, body: JSON.stringify({ view: 'cnc', action: 'cnc-motion', data: { action: 'home', confirm: true } }) });
  assert.equal(blocked.status, 400);
  await page.locator('#projectTab').click();
  await page.locator('#projectViewport #phoneAccessButton').click();
  await dialog.getByRole('button', { name: 'Stop', exact: true }).click();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await app.evaluate(() => globalThis.phoneTestWindow.close());
  await page.locator('#mechanicalTab').click();
  await page.locator('#mechanicalViewport .gear-stress-spread').first().waitFor();
  await page.locator('#mechanicalViewport').getByLabel('Transparent selected gear').check();
  assert.equal(await page.locator('#mechanicalViewport g[data-gear]').first().getAttribute('opacity'), '.13');
  const gears = page.locator('#mechanicalViewport');
  await gears.getByRole('button', { name: '3D preview', exact: true }).click();
  const gearCanvas = gears.locator('.gear-3d-host canvas');
  const stressed = await gearCanvas.screenshot();
  await gears.getByLabel('Stress overlay', { exact: true }).uncheck();
  assert.notDeepEqual(await gearCanvas.screenshot(), stressed, 'Turning off stress changes the rendered 3D surfaces');
  await page.locator('#modelTab').click();
  const model = page.locator('#modelViewport');
  await model.getByRole('button', { name: /Shape catalog/ }).click();
  await model.getByRole('button', { name: 'Box', exact: true }).click();
  const viewport = await model.locator('.studio-canvas').boundingBox();
  await page.mouse.click(viewport.x + viewport.width * .49, viewport.y + viewport.height * .62);
  await model.getByRole('tab', { name: 'Sculpt', exact: true }).click();
  await model.getByRole('button', { name: 'Crease', exact: true }).hover();
  await model.locator('[data-preview-brush=crease]').waitFor();
  const activeBody = model.getByLabel('Active body').locator('option:checked');
  const undo = model.getByRole('button', { name: 'Undo sculpt' });
  const x = viewport.x + viewport.width * .49, y = viewport.y + viewport.height * .57;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 10, y + 1, { steps: 4 });
  assert.doesNotMatch(await activeBody.textContent(), /sculpted/, 'The preview does not edit the project while the button is held');
  await page.mouse.up();
  await activeBody.filter({ hasText: /sculpted/ }).waitFor({ state: 'attached' });
  await undo.click();
  assert.doesNotMatch(await activeBody.textContent(), /sculpted/);
  for (const [label, operation] of [['Add volume', 'add'], ['Carve volume', 'carve']]) {
    await model.getByRole('button', { name: 'Volume', exact: true }).click();
    await model.getByRole('button', { name: label, exact: true }).click();
    await model.locator(`[data-preview-brush=${operation}]`).waitFor();
    await page.mouse.click(x, y);
    await activeBody.filter({ hasText: /sculpted/ }).waitFor({ state: 'attached' });
    await undo.click();
    assert.doesNotMatch(await activeBody.textContent(), /sculpted/);
  }
  await page.mouse.click(x, y, { button: 'right' });
  const wheel = model.getByRole('menu', { name: 'Sculpt wheel' });
  await wheel.getByRole('menuitem', { name: 'More morphs' }).click();
  const morph = model.getByRole('menu', { name: 'Morph functions' });
  await morph.getByRole('menuitem', { name: 'Stretch' }).click();
  await model.getByRole('button', { name: 'X', exact: true }).click();
  const apply = model.getByRole('button', { name: 'Apply sculpt', exact: true });
  await apply.waitFor();
  assert.doesNotMatch(await activeBody.textContent(), /sculpted/);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 26, y, { steps: 5 });
  await page.mouse.up();
  await activeBody.filter({ hasText: /sculpted/ }).waitFor({ state: 'attached' });
  await undo.click();
  assert.doesNotMatch(await activeBody.textContent(), /sculpted/);
  assert.deepEqual(errors, []);
  console.log('Phone workbench, stress overlay, sculpt previews, mouse-release commit, volume brushes, morph wheel and undo passed.');
} finally {
  await app?.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
}
