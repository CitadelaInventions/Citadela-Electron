import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { _electron as electron } from 'playwright-core';
import { firstWorkspaceWindow } from './workspace-window.mjs';
import electronPath from 'electron';
import { buildPromptScheme } from '../src/aiSchemePipeline.js';
import { applyCircuitEdit } from '../src/aiCircuitEditor.js';
import { createDefaultCircuit } from '../src/circuitModel.js';

const root = path.resolve(import.meta.dirname, '..');
const qa = path.join(root, 'qa');
await mkdir(qa, { recursive: true });
const app = await electron.launch({ executablePath: electronPath, args: ['.'], cwd: root });
const page = await firstWorkspaceWindow(app);
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));

const examples = [
  ['audio-amplifier', 'Build a 12 V audio amplifier with volume control and gain of 10'],
  ['14-led-bank', 'Add 14 LEDs with individual current-limiting resistors'],
  ['keyboard-matrix', 'Make a keyboard using rows and columns and resistors'],
  ['transistor-counter', 'Make counting transistor logic'],
];

try {
  await page.waitForSelector('#schematicTab');
  for (const [slug, prompt] of examples) {
    const built = await buildPromptScheme(prompt);
    const filename = path.join(qa, `ai-layout-${slug}.json`);
    await writeFile(filename, JSON.stringify(built.document));
    await app.evaluate(({ app }, filePath) => {
      process.mainModule.require(app.getAppPath() + '/electron/fileManager.cjs').showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] });
    }, filename);
    const fileMenu = await app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu()?.items.find((item) => item.label === 'File')?.label);
    if (fileMenu) {
      await app.evaluate(({ Menu }) => {
        Menu.getApplicationMenu().items.find((item) => item.label === 'File')
          .submenu.items.find((item) => item.label.startsWith('Open Circuit')).click();
      });
    } else await page.locator('#loadCircuit').click();
    await page.waitForFunction((count) =>
      document.querySelector('#componentCount')?.textContent === String(count),
    built.document.components.length);
    await page.locator('#schematicTab').click();
    await page.locator('#resetView').click();
    const labels = await page.evaluate(() => {
      const entries = [...document.querySelectorAll(
        '#schematicViewport .schematic-component-name')].map((element) => {
        const rect = element.getBoundingClientRect();
        return { text: element.textContent, left: rect.left, top: rect.top,
          right: rect.right, bottom: rect.bottom };
      });
      const overlaps = [];
      for (let i = 0; i < entries.length; i += 1) {
        for (let j = i + 1; j < entries.length; j += 1) {
          const a = entries[i];
          const b = entries[j];
          const width = Math.min(a.right, b.right) - Math.max(a.left, b.left);
          const height = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          if (width > 1 && height > 1 && width * height > 8) {
            overlaps.push(`${a.text} / ${b.text}`);
          }
        }
      }
      return { count: entries.length, overlaps };
    });
    assert.equal(labels.count, built.document.components.length,
      `${slug}: expected one value label per component`);
    assert.deepEqual(labels.overlaps, [], `${slug}: schematic labels overlap`);
    await page.locator('#schematicViewport').screenshot({
      path: path.join(qa, `ai-layout-${slug}-schematic.png`),
    });
    if (slug === 'audio-amplifier') {
      await page.locator('#previewTab').click();
      await page.locator('#resetView').click();
      await page.locator('#viewport').screenshot({
        path: path.join(qa, `ai-layout-${slug}-3d.png`),
      });
    }
  }
  const edited = applyCircuitEdit(createDefaultCircuit(), {
    intent: 'add', objective: 'power_addition',
    components: [{ type: 'led', count: 10 }],
    targetIds: [], connection: 'parallel',
    control: { type: 'none', count: 0, logic: 'none' },
  }, 'Add 10 LEDs').document;
  const editFile = path.join(qa, 'ai-layout-edited-10-leds.json');
  await writeFile(editFile, JSON.stringify(edited));
  await app.evaluate(({ app }, filePath) => {
    process.mainModule.require(app.getAppPath() + '/electron/fileManager.cjs').showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] });
  }, editFile);
  const fileMenu = await app.evaluate(({ Menu }) =>
    Menu.getApplicationMenu()?.items.find((item) => item.label === 'File')?.label);
  if (fileMenu) {
    await app.evaluate(({ Menu }) => {
      Menu.getApplicationMenu().items.find((item) => item.label === 'File')
        .submenu.items.find((item) => item.label.startsWith('Open Circuit')).click();
    });
  } else await page.locator('#loadCircuit').click();
  await page.waitForFunction((count) =>
    document.querySelector('#componentCount')?.textContent === String(count),
  edited.components.length);
  await page.locator('#schematicTab').click();
  await page.locator('#resetView').click();
  await page.locator('#schematicViewport').screenshot({
    path: path.join(qa, 'ai-layout-edited-10-leds-schematic.png'),
  });
  assert.deepEqual(errors, [], 'Generated circuits should render without page errors');
  console.log('AI layout UI passed: audio amplifier, 14-LED bank, keyboard matrix, and transistor counter labels do not overlap; edited 10-LED bank rendered.');
} finally {
  await app.close();
}
