import assert from 'node:assert/strict';
import path from 'node:path';
import { _electron as electron } from 'playwright-core';
import { firstWorkspaceWindow } from './workspace-window.mjs';
import electronPath from 'electron';
import { createDefaultCircuit } from '../src/circuitModel.js';

const root = path.resolve(import.meta.dirname, '..');
const executable = process.env.ELECTRON_EXECUTABLE;
const app = await electron.launch({
  executablePath: executable ? path.resolve(root, executable) : electronPath,
  args: executable ? [] : ['.'], cwd: root,
});

try {
  const page = await firstWorkspaceWindow(app);
  await page.waitForSelector('#boardWidth');
  const width = page.locator('#boardWidth');
  const height = page.locator('#boardHeight');
  const board = page.locator('#schematicViewport .schematic-board');
  const boardDimensions = async () => ({
    width: Number(await board.getAttribute('width')),
    height: Number(await board.getAttribute('height')),
  });
  const changeRange = async (input, value) => input.evaluate((node, next) => {
    node.value = String(next);
    node.dispatchEvent(new Event('input', { bubbles: true }));
    node.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);

  assert.equal(await width.inputValue(), '18');
  assert.equal(await height.inputValue(), '11.5');
  assert.deepEqual(await boardDimensions(), { width: 17.7, height: 11.2 });
  const before = await page.locator('#currentValue').textContent();

  await changeRange(width, 30);
  await changeRange(height, 18);
  assert.equal(await page.locator('#boardWidthValue').textContent(), '30 cm');
  assert.equal(await page.locator('#boardHeightValue').textContent(), '18 cm');
  assert.deepEqual(await boardDimensions(), { width: 29.7, height: 17.7 });
  assert.equal(await page.locator('#componentCount').textContent(), '3');
  assert.equal(await page.locator('#wireCount').textContent(), '3');
  assert.equal(await page.locator('#currentValue').textContent(), before,
    'Resizing the board must not change circuit current.');

  await page.locator('#undoButton').click();
  assert.equal(await height.inputValue(), '11.5');
  assert.equal(await width.inputValue(), '30');
  await page.locator('#redoButton').click();
  assert.equal(await height.inputValue(), '18');

  await page.locator('#fitBoardToCircuit').click();
  assert.equal(await width.inputValue(), '13');
  assert.equal(await height.inputValue(), '9');
  assert.deepEqual(await boardDimensions(), { width: 12.7, height: 8.7 });

  const circuit = createDefaultCircuit();
  circuit.boardSize = { width: 40, height: 20 };
  await page.locator('#loadFile').setInputFiles({
    name: 'resized-circuit.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(circuit)),
  });
  await page.waitForFunction(() => document.querySelector('#boardWidth')?.value === '40');
  assert.equal(await width.inputValue(), '40');
  assert.equal(await height.inputValue(), '20');
  assert.deepEqual(await boardDimensions(), { width: 39.7, height: 19.7 });

  await page.locator('#newCircuit').click();
  assert.equal(await width.inputValue(), '18');
  assert.equal(await height.inputValue(), '11.5');
  assert.equal(await page.locator('#componentCount').textContent(), '0');
  await page.locator('#fitBoardToCircuit').click();
  assert.equal(await width.inputValue(), '12');
  assert.equal(await height.inputValue(), '8');

  await changeRange(width, 30);
  await page.locator('#schematicTab').click();
  await page.locator('.palette-item[data-type="resistor"]').click();
  const outsideOldBoard = await page.locator('#schematicViewport svg').evaluate((svg) => {
    const point = new DOMPoint(12, 0).matrixTransform(svg.getScreenCTM());
    return { x: point.x, y: point.y };
  });
  await page.mouse.click(outsideOldBoard.x, outsideOldBoard.y);
  assert.equal(await page.locator('#componentCount').textContent(), '1');
  assert.equal(await page.locator('#schematicViewport .schematic-component').getAttribute('transform'),
    'translate(12 0)', 'The wider board must allow placement beyond the original edge.');

  console.log('Board resize UI, fit, undo/redo, file load, and expanded placement passed.');
} finally {
  await app.close();
}
