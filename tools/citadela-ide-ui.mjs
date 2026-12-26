import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { mkdtemp, rm } from 'node:fs/promises';
import { _electron as electron } from 'playwright-core';
import { firstWorkspaceWindow } from './workspace-window.mjs';
import { createCncAiFixture } from './cnc-sender-ui.mjs';

export async function checkCitadelaIde(page, { compile = true, app, ai } = {}) {
  if (app && process.platform === 'win32') {
    const state = await app.evaluate(({ BrowserWindow, screen }) => {
      const window = BrowserWindow.getAllWindows()[0];
      return { bounds: window.getBounds(), target: screen.getDisplayMatching(window.getBounds()).workArea,
        fullscreen: window.isFullScreen(), resizable: window.isResizable() };
    });
    assert.deepEqual(state.bounds, state.target);
    assert.equal(state.fullscreen, false);
    assert.equal(state.resizable, false);
    assert.ok(await page.getByRole('button', { name: 'Minimize window', exact: true }).isVisible());
  }
  await page.getByRole('button', { name: 'Options', exact: true }).click();
  await page.getByRole('tab', { name: 'Updates', exact: true }).click();
  const updates = page.getByRole('tabpanel', { name: 'Updates' });
  assert.ok(await updates.getByRole('button', { name: 'Check for Updates' }).isVisible());
  await page.waitForFunction(() => /^\d+\.\d+\.\d+$/.test(document.querySelector('[data-update-version]').textContent));
  if (app) {
    await app.evaluate(() => {
      const original = globalThis.fetch;
      globalThis.restoreUpdateFeed = () => { globalThis.fetch = original; };
      globalThis.fetch = (url, options) => String(url).includes('api.github.com/repos/CitadelaInventions/Citadela-Electron/releases/latest')
        ? Promise.resolve(Response.json({ tag_name: 'v9.9.9', draft: false, prerelease: false, body: 'Test release notes', assets: [] }))
        : original(url, options);
    });
    try {
      await updates.getByRole('button', { name: 'Check for Updates' }).click();
      await updates.getByText('Test release notes').waitFor();
      assert.equal(await updates.locator('[data-update-latest]').textContent(), '9.9.9');
    } finally { await app.evaluate(() => globalThis.restoreUpdateFeed()); }
  }
  await page.getByRole('tab', { name: 'IDE Colors', exact: true }).click();
  const colors = page.getByRole('tabpanel', { name: 'IDE Colors' });
  await colors.getByLabel('Editor background', { exact: true }).fill('#e9fcf7');
  await page.waitForFunction(() => document.documentElement.style.getPropertyValue('--view-ide-editor') === '#e9fcf7');
  await page.getByRole('button', { name: 'Close options' }).click();
  await page.getByRole('tab', { name: 'Citadela IDE' }).click();
  const ide = page.locator('#ideViewport');
  await ide.getByRole('textbox', { name: 'Citadela sketch' }).waitFor();
  const divider = ide.getByRole('separator', { name: 'Resize output and serial monitor' });
  const before = Number(await divider.getAttribute('aria-valuenow'));
  await divider.press('ArrowUp');
  assert.ok(Number(await divider.getAttribute('aria-valuenow')) > before);
  await page.waitForFunction(() => document.getElementById('ideStatus').textContent === 'Arduino tooling ready.',
    null, { timeout: 50000 }).catch(async () => { throw new Error(await page.locator('#ideStatus').textContent()); });
  const library = ide.getByRole('article').filter({ hasText: 'Servo' });
  await library.getByRole('button', { name: 'Include in sketch' }).click();
  assert.match(await ide.locator('.cm-content').textContent(), /#include <Servo\.h>/);
  if (compile) {
    await ide.getByRole('button', { name: 'Verify', exact: true }).click();
    await page.waitForFunction(() => document.getElementById('ideStatus').textContent === 'Sketch compiled successfully.',
      null, { timeout: 65000 }).catch(async () => { throw new Error(await page.locator('#ideOutput').textContent()); });
    await ide.getByLabel('Board', { exact: true }).selectOption('arduino:avr:nano:cpu=atmega328');
    await ide.getByRole('button', { name: 'Verify', exact: true }).click();
    await page.waitForFunction(() => document.getElementById('ideStatus').textContent === 'Sketch compiled successfully.',
      null, { timeout: 65000 }).catch(async () => { throw new Error(await page.locator('#ideOutput').textContent()); });
  }
  await ide.getByLabel('Board', { exact: true }).selectOption('esp32:esp32:esp32c3');
  await ide.getByRole('tab', { name: 'Simulation' }).click();
  assert.equal(await page.locator('.stage').getAttribute('data-ide-view'), 'simulation');
  const workspace = page.locator('#viewport canvas');
  assert.ok(await workspace.isVisible());
  await page.locator('#resetView').click();
  await ide.getByRole('button', { name: 'Add board to circuit' }).click();
  const bounds = await workspace.boundingBox();
  const candidates = [[.55, .50], [.7, .55], [.65, .72], [.45, .70], [.80, .62]];
  let placed = false;
  for (const [x, y] of candidates) {
    const point = [bounds.x + bounds.width * x, bounds.y + bounds.height * y];
    if (!await workspace.evaluate((canvas, [px, py]) => document.elementFromPoint(px, py) === canvas, point)) continue;
    await page.mouse.move(...point);
    if (!await workspace.evaluate((canvas) => canvas.parentElement.classList.contains('is-placing'))) continue;
    await page.mouse.click(...point);
    placed = true;
    break;
  }
  assert.ok(placed, 'Board placement needs an open point on the visible simulation grid.');
  await page.waitForFunction(() => document.getElementById('ideBenchBoard').value.startsWith('esp32_c3'));
  await ide.getByLabel('ESP simulation engine').selectOption('gpio');
  await ide.getByLabel('GPIO', { exact: true }).selectOption('io4');
  await ide.getByLabel('Mode', { exact: true }).selectOption('2');
  await page.waitForFunction(() => document.getElementById('idePinVoltage').textContent === '3.30 V');
  await page.locator('#ideOpenFile').setInputFiles({
    name: 'esp-test.ino', mimeType: 'text/plain',
    buffer: Buffer.from('void setup() { pinMode(4, OUTPUT); digitalWrite(4, LOW); } void loop() { delay(10); }'),
  });
  await page.waitForFunction(() => document.getElementById('ideFileName').textContent === 'esp-test.ino');
  await ide.getByRole('button', { name: 'Run sketch', exact: true }).click();
  await page.waitForFunction(() => document.getElementById('ideStatus').textContent === 'Sketch running in the circuit.' &&
    document.getElementById('idePinVoltage').textContent === '0.00 V');
  assert.equal(await page.locator('#ideUpload').isDisabled(), true);
  if (ai) {
    ai.enableIde();
    await ide.getByRole('tab', { name: 'Sketch' }).click();
    await ide.getByText('Ask AI · Qwen 9B', { exact: true }).click();
    await ide.getByLabel('What should the sketch do?').fill('Set GPIO 4 high on the board already in the circuit.');
    await ide.getByRole('button', { name: 'Draft sketch' }).click();
    await page.waitForFunction(() => document.querySelector('#ideAskAi[aria-busy="true"]'));
    await ide.getByText('Set GPIO 4 high on the ESP32-C3.').waitFor();
    assert.match(await ide.locator('.cm-content').textContent(), /digitalWrite\(4, LOW\)/);
    await ide.getByRole('button', { name: 'Apply to editor' }).click();
    assert.match(await ide.locator('.cm-content').textContent(), /digitalWrite\(4, HIGH\)/);
  }
  await page.getByRole('tab', { name: 'Schematic', exact: true }).click();
}

if (fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const root = path.resolve(import.meta.dirname, '..');
  const profile = await mkdtemp(path.join(os.tmpdir(), 'ct-ide-'));
  const ai = await createCncAiFixture();
  let app;
  try {
    app = await electron.launch({ executablePath: path.join(root, 'node_modules/electron/dist/electron.exe'),
      cwd: root, args: ['.', `--user-data-dir=${profile}`], env: { ...process.env, CITADELA_LOCAL_AI_PORT: ai.port } });
    await checkCitadelaIde(await firstWorkspaceWindow(app), { app, ai });
    console.log('Options, syntax editor, bundled library inclusion, Arduino CLI Verify and ESP GPIO UI passed.');
  } finally {
    await app?.close();
    await ai.close();
    await rm(profile, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
  }
}
