import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron } from 'playwright-core';
import { firstWorkspaceWindow } from './workspace-window.mjs';
import electronPath from 'electron';

const root = path.resolve(import.meta.dirname, '..');
const executable = process.env.ELECTRON_EXECUTABLE;
const temporary = await mkdtemp(path.join(os.tmpdir(), 'citadela-pcb-routing-'));
let app;

try {
  app = await electron.launch({
    executablePath: executable ? path.resolve(root, executable) : electronPath,
    args: [...(executable ? [] : ['.']), `--user-data-dir=${path.join(temporary, 'profile')}`],
    cwd: root,
  });
  const page = await firstWorkspaceWindow(app);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.locator('#pcbTab').click();
  assert.equal(await page.locator('#pcbAirwireCount').textContent(), '2');
  const grid = page.locator('#pcbWorkspaceGrid');
  await grid.selectOption('2.5');
  assert.equal(await page.locator('.pcb-svg').getAttribute('data-grid-mm'), '2.5');
  assert.equal(await page.locator('.pcb-svg pattern').first().getAttribute('width'), '2.5');

  await page.locator('#pcbOptionsTab').click();
  assert.equal(await page.locator('#pcbGridSize').inputValue(), '2.5');
  assert.equal(await page.locator('#pcbOptionsPanel').isVisible(), true);
  assert.equal(await page.locator('.inspector-section').isVisible(), false);
  await page.locator('#pcbTraceWidth').fill('0.8');
  await page.locator('#pcbTraceWidth').press('Tab');
  await page.locator('#pcbBendAngle').selectOption('90');
  await page.locator('#pcbCopperLayer').selectOption('B.Cu');
  await page.locator('#pcbTraceColor').fill('#cc8855');
  await page.locator('#pcbBoardThickness').fill('2');
  await page.locator('#pcbBoardThickness').press('Tab');
  await page.locator('#pcbMaskColor').fill('#247c82');
  await page.locator('#pcbPropertiesTab').click();
  assert.equal(await page.locator('.inspector-section').isVisible(), true);

  await page.locator('#pcbRouteTrace').click();
  const from = page.locator('#pcbViewport .pcb-footprint[data-component-id="V1"] .pcb-pad[data-pin-id="p"]');
  const to = page.locator('#pcbViewport .pcb-footprint[data-component-id="R1"] .pcb-pad[data-pin-id="a"]');
  await from.click();
  await to.click();
  const trace = page.locator('#pcbViewport .pcb-trace-group');
  assert.equal(await trace.count(), 1);
  assert.equal(await page.locator('#pcbAirwireCount').textContent(), '1');
  assert.equal(await trace.locator('.pcb-trace').getAttribute('stroke'), '#cc8855');
  assert.equal(await trace.locator('.pcb-trace').getAttribute('stroke-width'), '0.8');
  assert.equal(await trace.locator('.pcb-trace-back').count(), 1);
  assert.match(await page.locator('#inspector').textContent(), /Trace T1/);
  await page.locator('#inspector').getByRole('spinbutton', { name: /Width \(mm\)/ }).fill('1.1');
  await page.locator('#inspector').getByRole('spinbutton', { name: /Width \(mm\)/ }).press('Tab');
  await page.locator('#inspector').getByLabel('Display color').fill('#336699');
  assert.equal(await trace.locator('.pcb-trace').getAttribute('stroke-width'), '1.1');
  assert.equal(await trace.locator('.pcb-trace').getAttribute('stroke'), '#336699');
  const cnc = page.getByRole('tabpanel', { name: 'CNC Manufacturing' });
  await page.getByRole('tab', { name: 'CNC Manufacturing' }).click();
  assert.equal(await cnc.isVisible(), true);
  assert.equal(await page.locator('#pcbOptionsPanel').isVisible(), false);
  assert.equal(await cnc.getByLabel('Copper layer').inputValue(), 'B.Cu');
  await cnc.getByRole('spinbutton', { name: /Trace T1 isolation/ }).fill('0.45');
  await cnc.getByRole('spinbutton', { name: /Trace T1 isolation/ }).press('Tab');
  await cnc.getByRole('button', { name: 'Show isolation' }).click();
  assert.ok((await page.locator('.pcb-isolation').getAttribute('d')).endsWith('Z'));
  await page.locator('#pcbBareBoard').click();
  assert.equal(await page.locator('.pcb-svg').getAttribute('data-bare'), 'true');

  const resistor = page.locator('#pcbViewport .pcb-footprint[data-component-id="R1"]');
  const before3DMove = await resistor.getAttribute('transform');
  await page.setViewportSize({ width: 3000, height: 1836 });
  await page.locator('#pcbView3d').click();
  assert.equal(await page.locator('.stage').getAttribute('data-pcb-view'), '3d');
  const canvas = page.locator('#pcb3dViewport canvas');
  assert.equal(await canvas.isVisible(), true);
  assert.ok(await canvas.evaluate((element) => element.width > 0 && element.height > 0));
  assert.equal(await canvas.getAttribute('data-grid-mm'), '2.5');
  assert.equal(await canvas.getAttribute('data-bare'), 'true');
  await grid.selectOption('1');
  assert.equal(await canvas.getAttribute('data-grid-mm'), '1');
  await page.locator('#pcbBareBoard').click();
  await page.locator('#pcbPropertiesTab').click();
  const canvasBox = await canvas.boundingBox();
  let modelPoint = null;
  const fractions = [0.69, 0.67, 0.71, 0.65, 0.73, 0.63, 0.75, 0.61, 0.77,
    0.58, 0.8, 0.55, 0.85, 0.5, 0.45, 0.4, 0.35, 0.3];
  for (const y of [0.46, 0.44, 0.48, 0.42, 0.5, 0.4, 0.55, 0.6, 0.35, 0.65]) {
    for (const x of fractions) {
      const px = canvasBox.x + canvasBox.width * x;
      const py = canvasBox.y + canvasBox.height * y;
      await page.mouse.click(px, py);
      const inspectorText = await page.locator('#inspector').textContent();
      if (/R1/.test(inspectorText) && !/Trace T[0-9]/.test(inspectorText)) {
        modelPoint = { x: px, y: py };
        break;
      }
    }
    if (modelPoint) break;
  }
  assert.ok(modelPoint, 'The resistor model should be selectable in the 3D PCB view');
  const modelX = modelPoint.x;
  const modelY = modelPoint.y;
  await page.mouse.move(modelX, modelY);
  await page.mouse.down();
  await page.mouse.move(modelX + 120, modelY + 12, { steps: 10 });
  await page.mouse.up();
  assert.notEqual(await resistor.getAttribute('transform'), before3DMove,
    'Dragging a 3D component model should move its PCB placement');
  await page.locator('#pcbView2d').click();
  assert.equal(await trace.count(), 1);
  assert.equal(await page.locator('.pcb-svg pattern').first().getAttribute('width'), '1');

  const svgPath = path.join(temporary, 'board.svg');
  await app.evaluate(({ app }, filePath) => {
    process.mainModule.require(app.getAppPath() + '/electron/fileManager.cjs').showSaveDialog = async () => ({ canceled: false, filePath });
  }, svgPath);
  await page.getByRole('tab', { name: 'CNC Manufacturing' }).click();
  await cnc.getByRole('button', { name: 'Export SVG' }).click();
  await page.waitForFunction(() => document.querySelector('#statusText')?.textContent?.startsWith('PCB SVG saved'));
  assert.match(await readFile(svgPath, 'utf8'), /id="isolation"[^>]+><path d="M[^"]+Z"/);

  const savedPath = path.join(temporary, 'routed-board.json');
  await app.evaluate(({ app }, filePath) => {
    process.mainModule.require(app.getAppPath() + '/electron/fileManager.cjs').showSaveDialog = async () => ({ canceled: false, filePath });
  }, savedPath);
  await page.locator('#saveCircuit').click();
  await page.waitForFunction(() => document.querySelector('#statusText')?.textContent?.startsWith('Saved '));
  const saved = JSON.parse(await readFile(savedPath, 'utf8'));
  assert.equal(saved.pcb.traces.length, 1);
  assert.equal(saved.pcb.traces[0].width, 1.1);
  assert.equal(saved.pcb.traces[0].isolation, .45);
  assert.equal(saved.pcb.options.gridSize, 1);
  assert.equal(saved.pcb.traces[0].color, '#336699');
  assert.equal(saved.pcb.traces[0].layer, 'B.Cu');
  assert.equal(saved.pcb.options.boardThickness, 2);
  assert.equal(saved.pcb.options.solderMaskColor, '#247c82');

  await page.locator('#newCircuit').click();
  assert.equal(await trace.count(), 0);
  await page.locator('#loadFile').setInputFiles({
    name: 'routed-board.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(saved)),
  });
  await page.waitForFunction(() => document.querySelectorAll('#pcbViewport .pcb-trace-group').length === 1);
  assert.equal(await page.locator('#pcbAirwireCount').textContent(), '1');
  assert.equal(await trace.locator('.pcb-trace').getAttribute('stroke'), '#336699');
  await page.locator('#pcbTab').click();
  await page.getByRole('button', { name: 'Auto Route All', exact: true }).click();
  await page.waitForFunction(() => document.getElementById('pcbRouteHint').textContent.includes('0 still unrouted'));
  assert.equal(await trace.count(), 2);
  assert.equal(await page.locator('#pcbAirwireCount').textContent(), '0');
  await page.locator('#undoButton').click();
  assert.equal(await trace.count(), 1);
  assert.equal(await page.locator('#pcbAirwireCount').textContent(), '1');
  assert.deepEqual(errors, [], 'PCB routing should not cause renderer errors.');
  console.log('PCB UI routing passed: options, pad routing, trace properties, 3D canvas, save/reopen.');
} finally {
  try { await app?.close(); }
  finally { await rm(temporary, { recursive: true, force: true, maxRetries: 5 }); }
}
