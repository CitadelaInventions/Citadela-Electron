import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron } from 'playwright-core';
import { firstWorkspaceWindow } from './workspace-window.mjs';
import electronPath from 'electron';

const root = path.resolve(import.meta.dirname, '..');
const executable = process.env.ELECTRON_EXECUTABLE;
const app = await electron.launch({
  executablePath: executable ? path.resolve(root, executable) : electronPath,
  args: executable ? [] : ['.'], cwd: root,
});
const temporary = await mkdtemp(path.join(os.tmpdir(), 'citadela-pcb-features-'));

try {
  const page = await firstWorkspaceWindow(app);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.setViewportSize({ width: 3000, height: 1836 });
  await page.locator('#pcbTab').click();
  const world = async (x, y) => page.locator('#pcbViewport svg').evaluate((svg, point) => {
    const result = svg.createSVGPoint();
    result.x = point.x;
    result.y = point.y;
    const screen = result.matrixTransform(svg.getScreenCTM());
    return { x: screen.x, y: screen.y };
  }, { x, y });
  const place = async (kind, x, y) => {
    await page.locator('#pcbPlaceTool').selectOption(kind);
    const at = await world(x, y);
    await page.mouse.click(at.x, at.y);
  };

  await place('via', 50, 20);
  assert.equal(await page.locator('#pcbViewport .pcb-via').count(), 1);
  assert.match(await page.locator('#inspector').textContent(), /Via V1/);
  await page.locator('#inspector').getByLabel('Electrical net').selectOption('R1:a');
  await place('hole', 25, 55);
  await place('plated-hole', 70, 55);
  assert.equal(await page.locator('#pcbViewport .pcb-hole').count(), 2);
  await place('text', 50, 55);
  await page.locator('#inspector').getByLabel('Text').fill('CITADELA PCB');
  await page.locator('#inspector').getByLabel('Text').press('Tab');
  assert.equal(await page.locator('#pcbViewport .pcb-silkscreen-text').textContent(), 'CITADELA PCB');

  await page.locator('#pcbPlaceTool').selectOption('polygon');
  for (const [x, y] of [[2, 2], [98, 2], [98, 68]]) {
    const at = await world(x, y);
    await page.mouse.click(at.x, at.y);
  }
  const last = await world(2, 68);
  await page.mouse.dblclick(last.x, last.y);
  assert.match(await page.locator('#pcbRouteHint').textContent(), /Polygon board outline placed/);
  await page.locator('#pcbPlaceTool').selectOption('');

  await page.locator('#pcbRouteTrace').click();
  const source = page.locator('#pcbViewport .pcb-footprint[data-component-id="V1"] .pcb-pad[data-pin-id="p"]');
  const target = page.locator('#pcbViewport .pcb-footprint[data-component-id="R1"] .pcb-pad[data-pin-id="a"]');
  await source.click();
  await page.locator('#pcbViewport .pcb-via').click();
  assert.equal(await page.locator('#pcbViewport .pcb-trace-group').count(), 1);
  await page.locator('#pcbOptionsTab').click();
  await page.locator('#pcbCopperLayer').selectOption('B.Cu');
  await page.locator('#pcbPropertiesTab').click();
  await page.locator('#pcbViewport .pcb-via').click();
  await target.click();
  assert.equal(await page.locator('#pcbViewport .pcb-trace-group').count(), 2);
  assert.equal(await page.locator('#pcbAirwireCount').textContent(), '1');
  await page.locator('#pcbCheckBoard').click();
  assert.match(await page.locator('#pcbDrcReport').textContent(), /No trace clearance issues found/);
  assert.match(await page.locator('#pcbDrcReport').textContent(), /1 unrouted connection/);
  await page.screenshot({ path: path.join(root, 'qa', 'pcb-place-2d.png') });

  await page.locator('#pcbView3d').click();
  assert.equal(await page.locator('#pcb3dViewport canvas').isVisible(), true);
  await page.screenshot({ path: path.join(root, 'qa', 'pcb-place-3d.png') });
  const savedPath = path.join(temporary, 'features.json');
  await app.evaluate(({ app }, filePath) => {
    process.mainModule.require(app.getAppPath() + '/electron/fileManager.cjs').showSaveDialog = async () => ({ canceled: false, filePath });
  }, savedPath);
  await page.locator('#saveCircuit').click();
  await page.waitForFunction(() => document.querySelector('#statusText')?.textContent?.startsWith('Saved '));
  const saved = JSON.parse(await readFile(savedPath, 'utf8'));
  assert.equal(saved.pcb.board.shape, 'polygon');
  assert.deepEqual([saved.pcb.vias.length, saved.pcb.holes.length,
    saved.pcb.texts.length, saved.pcb.traces.length], [1, 2, 1, 2]);
  assert.equal(saved.pcb.vias[0].netId, 'R1:a');
  assert.deepEqual(new Set(saved.pcb.traces.map((trace) => trace.layer)),
    new Set(['F.Cu', 'B.Cu']));

  await page.locator('#newCircuit').click();
  await page.locator('#loadFile').setInputFiles({ name: 'features.json',
    mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(saved)) });
  await page.locator('#pcbTab').click();
  assert.equal(await page.locator('#pcbViewport .pcb-via').count(), 1);
  assert.equal(await page.locator('#pcbViewport .pcb-hole').count(), 2);
  assert.equal(await page.locator('#pcbViewport .pcb-trace-group').count(), 2);
  await page.setViewportSize({ width: 1512, height: 982 });
  assert.equal(await page.locator('#pcbPlaceTool').isVisible(), true);
  assert.equal(await page.locator('#pcbCheckBoard').isVisible(), true);
  await page.screenshot({ path: path.join(root, 'qa', 'pcb-place-laptop.png') });
  assert.deepEqual(errors, [], 'PCB placement must not cause renderer errors.');
  console.log('PCB Place UI passed: vias, holes, text, polygon, layer bridge, 3D, and JSON.');
} finally {
  await app.close();
  await rm(temporary, { recursive: true, force: true });
}
