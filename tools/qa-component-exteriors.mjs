import { _electron as electron } from 'playwright-core';
import { firstWorkspaceWindow, showCircuitTools } from './workspace-window.mjs';
import electronPath from 'electron';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { COMPONENT_LIST, createComponent } from '../src/componentCatalog.js';

const root = path.resolve(import.meta.dirname, '..');
const app = await electron.launch({ executablePath: electronPath, args: ['.'], cwd: root });
const page = await firstWorkspaceWindow(app);
const errors = [];
let visualSettingsBefore;
page.on('pageerror', (error) => errors.push(error.message));
try {
  visualSettingsBefore = await page.evaluate(() =>
    localStorage.getItem('electron-field-visual-settings'));
  await page.waitForFunction(() => document.querySelector('#densityStatus')?.textContent.includes('DENSITY MODEL'),
    null, { timeout: 15000 });
  await page.locator('#schematicTab').click();
  const bodyPoint = await page.locator('[data-hit-kind="component"][data-component-id="R1"]')
    .evaluate((element) => {
      const bounds = element.getBoundingClientRect();
      for (let row = 1; row < 9; row += 1) {
        for (let column = 1; column < 9; column += 1) {
          const x = bounds.x + bounds.width * column / 9;
          const y = bounds.y + bounds.height * row / 9;
          const target = document.elementFromPoint(x, y);
          if (target?.dataset.hitKind === 'component' && target.dataset.componentId === 'R1') {
            return { x, y };
          }
        }
      }
      return null;
    });
  if (!bodyPoint) throw new Error('Resistor body has no selectable point');
  await page.mouse.click(bodyPoint.x, bodyPoint.y);
  const resistance = page.getByLabel('Resistance (Ω)');
  const qaDir = path.join(root, 'qa');
  await mkdir(qaDir, { recursive: true });
  for (const [value, exterior] of [['12', true], ['47', true], ['47', false]]) {
    await resistance.fill(value);
    await resistance.dispatchEvent('change');
    await page.getByRole('button', { name: 'Inspect inside' }).click();
    if (exterior) await page.locator('#componentExteriors').check();
    else await page.locator('#componentExteriors').uncheck();
    await page.waitForTimeout(150);
    await page.locator('#viewport').screenshot({ path: path.join(qaDir,
      `resistor-${value}-${exterior ? 'exterior' : 'cutaway'}.png`) });
    await page.locator('#schematicTab').click();
  }
  const gallery = {
    format: 'electron-field-circuit', version: 2, title: 'Component gallery',
    components: COMPONENT_LIST.map((definition, index) => createComponent(definition.type,
      -7 + (index % 8) * 2, 4.5 - Math.floor(index / 8) * 1.8, `G${index}`)),
    wires: [],
  };
  const galleryPath = path.join(qaDir, 'component-gallery.json');
  await writeFile(galleryPath, JSON.stringify(gallery));
  await app.evaluate(({ app }, filePath) => {
    process.mainModule.require(app.getAppPath() + '/electron/fileManager.cjs').showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] });
  }, galleryPath);
  const fileMenu = await app.evaluate(({ Menu }) =>
    Menu.getApplicationMenu()?.items.find((item) => item.label === 'File')?.label);
  if (fileMenu) {
    await app.evaluate(({ Menu }) => {
      Menu.getApplicationMenu().items.find((item) => item.label === 'File')
        .submenu.items.find((item) => item.label.startsWith('Open Circuit')).click();
    });
  } else {
    await showCircuitTools(page);
    await page.locator('#loadCircuit').click();
  }
  await page.waitForFunction((count) => document.querySelector('#componentCount')?.textContent === String(count),
    COMPONENT_LIST.length);
  await page.locator('#previewTab').click();
  await page.locator('#resetView').click();
  await page.locator('#componentExteriors').check();
  await page.waitForTimeout(250);
  await page.locator('#viewport').screenshot({ path: path.join(qaDir, 'component-gallery-exteriors.png') });
  if (errors.length) throw new Error(errors.join('\n'));
  console.log(`Exterior screenshots and all ${COMPONENT_LIST.length} component models rendered without page errors.`);
} finally {
  if (visualSettingsBefore !== undefined) {
    await page.evaluate((value) => {
      if (value === null) localStorage.removeItem('electron-field-visual-settings');
      else localStorage.setItem('electron-field-visual-settings', value);
    }, visualSettingsBefore).catch(() => {});
  }
  await app.close();
}
