import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { _electron as electron } from 'playwright-core';
import { firstWorkspaceWindow } from './workspace-window.mjs';
import electronPath from 'electron';

const root = path.resolve(import.meta.dirname, '..');
const executable = process.env.ELECTRON_EXECUTABLE;
const app = await electron.launch({
  executablePath: executable ? path.resolve(root, executable) : electronPath,
  args: executable ? [] : ['.'], cwd: root,
});
const temporary = await mkdtemp(path.join(os.tmpdir(), 'citadela-pcb-ui-'));

try {
  const page = await firstWorkspaceWindow(app);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.waitForSelector('#pcbTab');
  assert.equal(await page.locator('#pcbToolbar').isVisible(), false);

  await page.locator('#pcbTab').click();
  assert.equal(await page.locator('.stage').getAttribute('data-view'), 'pcb');
  assert.equal(await page.locator('#pcbToolbar').isVisible(), true);
  assert.equal(await page.locator('#pcbViewport .pcb-footprint').count(), 2,
    'The starter circuit transfers its source and resistor; ground is a reference.');
  assert.ok(Number(await page.locator('#pcbAirwireCount').textContent()) > 0);

  const width = page.locator('#pcbBoardWidth');
  const height = page.locator('#pcbBoardHeight');
  await width.fill('120');
  await width.press('Tab');
  await height.fill('90');
  await height.press('Tab');
  assert.equal(await width.inputValue(), '120');
  assert.equal(await height.inputValue(), '90');
  assert.match(await page.locator('#pcbBoardSizeText').textContent(), /120 × 90 mm/);
  await width.fill('');
  await width.press('Tab');
  assert.equal(await width.inputValue(), '120', 'Blank dimensions should restore the saved value.');
  await width.fill('9999');
  await width.press('Tab');
  assert.equal(await width.inputValue(), '500', 'Oversized dimensions should be bounded.');
  await width.fill('120');
  await width.press('Tab');

  const screenPoint = (x, y) => page.locator('#pcbViewport svg').evaluate((svg, point) => {
    const transformed = new DOMPoint(point.x, point.y).matrixTransform(svg.getScreenCTM());
    return { x: transformed.x, y: transformed.y };
  }, { x, y });

  await page.locator('#pcbDrawBoard').click();
  assert.equal(await page.locator('#pcbDrawBoard').getAttribute('aria-pressed'), 'true');
  const drawFrom = await screenPoint(5, 5);
  const drawTo = await screenPoint(85, 60);
  await page.mouse.move(drawFrom.x, drawFrom.y);
  await page.mouse.down();
  await page.mouse.move(drawTo.x, drawTo.y, { steps: 8 });
  await page.mouse.up();
  assert.equal(await width.inputValue(), '80');
  assert.equal(await height.inputValue(), '55');
  assert.equal(await page.locator('#pcbDrawBoard').getAttribute('aria-pressed'), 'false');

  const resistor = page.locator('#pcbViewport .pcb-footprint[data-component-id="R1"]');
  const placement = async () => {
    const transform = await resistor.getAttribute('transform');
    const match = transform.match(/translate\(([-\d.]+) ([-\d.]+)\) rotate\(([-\d.]+)\)/);
    assert.ok(match, `Expected a footprint transform: ${transform}`);
    return { x: Number(match[1]), y: Number(match[2]), rotation: Number(match[3]) };
  };
  const beforeMove = await placement();
  const from = await screenPoint(beforeMove.x, beforeMove.y);
  const to = await screenPoint(beforeMove.x + 9, beforeMove.y + 6);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 7 });
  await page.mouse.up();
  const afterMove = await placement();
  assert.notDeepEqual([afterMove.x, afterMove.y], [beforeMove.x, beforeMove.y],
    'Dragging should move the selected footprint in board millimetres.');

  await page.locator('#pcbRotateFootprint').click();
  assert.equal((await placement()).rotation, (afterMove.rotation + 90) % 360);

  const beforeArrange = await placement();
  await page.locator('#pcbAutoArrange').click();
  const afterArrange = await placement();
  assert.notDeepEqual([afterArrange.x, afterArrange.y], [beforeArrange.x, beforeArrange.y],
    'Arrange should move a manually placed footprint.');
  await page.locator('#undoButton').click();
  assert.deepEqual(await placement(), beforeArrange);
  await page.locator('#redoButton').click();
  assert.deepEqual(await placement(), afterArrange);

  const savedPath = path.join(temporary, 'pcb-circuit.json');
  await app.evaluate(({ app }, filePath) => {
    process.mainModule.require(app.getAppPath() + '/electron/fileManager.cjs').showSaveDialog = async () => ({ canceled: false, filePath });
  }, savedPath);
  await page.locator('#saveCircuit').click();
  await page.waitForFunction(() => document.querySelector('#statusText')?.textContent?.startsWith('Saved '));
  const saved = JSON.parse(await readFile(savedPath, 'utf8'));
  assert.deepEqual(saved.pcb.board.width, 80);
  assert.deepEqual(saved.pcb.board.height, 55);
  assert.equal(saved.pcb.placements.length, 2);

  const zipPath = path.join(temporary, 'pcb-project.zip');
  await app.evaluate(({ app }, filePath) => {
    process.mainModule.require(app.getAppPath() + '/electron/fileManager.cjs').showSaveDialog = async () => ({ canceled: false, filePath });
  }, zipPath);
  await page.locator('#exportCad').click();
  await page.waitForFunction(() => document.querySelector('#statusText')?.textContent?.startsWith('CAD project saved'));
  const zip = await readFile(zipPath);
  assert.equal(zip.readUInt32LE(0), 0x04034b50, 'CAD export must be a ZIP archive.');
  const filenames = [];
  for (let offset = 0; offset + 46 < zip.length;) {
    if (zip.readUInt32LE(offset) !== 0x02014b50) { offset += 1; continue; }
    const nameLength = zip.readUInt16LE(offset + 28);
    const extraLength = zip.readUInt16LE(offset + 30);
    const commentLength = zip.readUInt16LE(offset + 32);
    filenames.push(zip.subarray(offset + 46, offset + 46 + nameLength).toString('utf8'));
    offset += 46 + nameLength + extraLength + commentLength;
  }
  assert.ok(filenames.some((name) => name.endsWith('.kicad_sch')), `Missing KiCad schematic: ${filenames}`);
  assert.ok(filenames.some((name) => name.endsWith('.kicad_pcb')), `Missing KiCad board: ${filenames}`);

  await page.locator('#newCircuit').click();
  assert.equal(await page.locator('#pcbViewport .pcb-footprint').count(), 0);
  await page.locator('#loadFile').setInputFiles({
    name: 'pcb-circuit.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(saved)),
  });
  await page.waitForFunction(() => document.querySelector('#pcbComponentCount')?.textContent === '2');
  assert.equal(await width.inputValue(), '80');
  assert.equal(await height.inputValue(), '55');
  assert.deepEqual(await placement(), afterArrange);
  const previousSize = [Number(await width.inputValue()), Number(await height.inputValue())];
  await page.getByRole('button', { name: 'Fit Board to Parts' }).click();
  assert.match(await page.locator('#pcbRouteHint').textContent(), /Board fitted to/);
  assert.ok(Number(await width.inputValue()) <= previousSize[0]);
  assert.ok(Number(await height.inputValue()) < previousSize[1]);
  assert.equal(await page.locator('#pcbViewport .pcb-footprint').count(), 2);
  await page.locator('#undoButton').click();
  assert.deepEqual([Number(await width.inputValue()), Number(await height.inputValue())], previousSize);
  assert.deepEqual(errors, [], 'The PCB editor should not raise renderer errors.');
  console.log('PCB placement, board editing, undo/redo, CAD ZIP export, and JSON persistence passed.');
} finally {
  await app.close();
  await rm(temporary, { recursive: true, force: true });
}
