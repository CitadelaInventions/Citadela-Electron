import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { _electron as electron } from 'playwright-core';
import { firstWorkspaceWindow, showCircuitTools } from './workspace-window.mjs';
import { checkCncDesigner, checkEditablePcbAndTutorials, checkExternalPcbImport } from './cnc-design-ui.mjs';
import { checkAiArduino, checkCncSender, checkPcbTransfer, checkSchemeAiActivity, checkCncLayout, createCncAiFixture } from './cnc-sender-ui.mjs';
import { checkHardwareUi } from './hardware-ui.mjs';
import { checkCitadelaIde } from './citadela-ide-ui.mjs';
import { checkOpticalMillUi } from './optical-mill-ui.mjs';

const executable = process.env.ELECTRON_EXECUTABLE || process.argv[2];
if (!executable) throw new Error('Pass the packaged Electron executable path');
const root = path.resolve(import.meta.dirname, '..');
const version = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version;
const profile = await mkdtemp(path.join(os.tmpdir(), 'ct-smoke-'));
const ai = await createCncAiFixture();
let app;

try {
  app = await electron.launch({
    executablePath: path.resolve(root, executable),
    args: [`--user-data-dir=${profile}`, '--use-fake-device-for-media-stream'],
    cwd: root,
    env: { ...process.env, CITADELA_LOCAL_AI_PORT: ai.port },
  });
  const page = await firstWorkspaceWindow(app);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });

  assert.equal(await app.evaluate(({ app: electronApp }) => electronApp.getVersion()), version);
  if (process.platform === 'win32') {
    const problems = await app.evaluate(({ app: electronApp }) => {
      const integrity = process.mainModule.require(`${electronApp.getAppPath()}/electron/buildIntegrity.cjs`);
      return integrity.checkIntegrity(electronApp.getAppPath(), process.resourcesPath, electronApp.getVersion());
    });
    assert.deepEqual(problems, [], 'The packaged app and bundled dependencies must pass their integrity check.');
  }
  await page.waitForFunction(() => document.body?.dataset.startup === 'ready');
  assert.ok(await page.evaluate(() => performance.getEntriesByName('citadela-splash-finished')[0].startTime -
    performance.getEntriesByName('citadela-workspace-ready')[0].startTime >= 1950), 'The ready splash should stay visible for two extra seconds.');
  assert.equal(await app.evaluate(({ app: electronApp, BrowserWindow, nativeImage }) => {
    const root = electronApp.getAppPath() + '/assets/';
    const sizes = ['launch-background.png', 'launch-logo.png'].map((name) =>
      nativeImage.createFromPath(root + name).getSize());
    const [main] = BrowserWindow.getAllWindows();
    return sizes.every(({ width, height }) => width > 0 && height > 0) &&
      main.isVisible() && main.contentView.children.every((view) =>
        !view.webContents?.getURL()?.endsWith('launch.html'));
  }), true, 'Startup should load both packaged artwork files and release the launch view');
  assert.equal(await page.title(), 'Citadela Electron · Circuit Workspace');
  await page.waitForFunction(() => {
    const wires = document.querySelector('#electronFlowReadout')?.dataset;
    const parts = document.querySelector('#componentFlowReadout')?.dataset;
    return Number(wires?.glyphCount) > 1000 && Number(parts?.glyphCount) > 100 &&
      Number(parts?.activePaths) > 0;
  }, null, { timeout: 15000 });
  const interior = page.locator('#componentFlowReadout');
  const initial = Number(await interior.getAttribute('data-absolute-physical-travel-meters'));
  await page.waitForFunction((before) =>
    Number(document.querySelector('#componentFlowReadout')?.dataset.absolutePhysicalTravelMeters) > before,
  initial, { timeout: 8000 });
  await page.locator('#timeScale').evaluate((input) => {
    input.value = input.max;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  assert.equal(await page.locator('#timeScaleValue').textContent(), '100×');
  await page.locator('#realTimeSpeed').click();
  assert.equal(await page.locator('#timeScaleValue').textContent(), '1×');
  await page.locator('#schematicTab').click();
  assert.equal(await page.locator('#workspaceScale').isVisible(), true);
  const grid = page.locator('.schematic-svg pattern[id$="-fine"]');
  assert.equal(await grid.getAttribute('width'), '1');
  assert.equal(await grid.getAttribute('height'), '1');
  const activePulses = page.locator('.schematic-signal-pulse.is-active');
  await page.waitForFunction(() => document.querySelectorAll('.schematic-signal-pulse.is-active').length === 3);
  const firstOffset = await activePulses.first().getAttribute('stroke-dashoffset');
  await page.waitForFunction((before) =>
    document.querySelector('.schematic-signal-pulse.is-active')?.getAttribute('stroke-dashoffset') !== before, firstOffset);
  const resistorPoint = await page.locator('.schematic-hit-body[data-component-id="R1"]')
    .evaluate((body) => {
      const bounds = body.getBBox();
      const ctm = body.getScreenCTM();
      for (const y of [0.35, 0.65, 0.20, 0.80]) {
        for (const x of [0.50, 0.25, 0.75]) {
          const point = new DOMPoint(bounds.x + bounds.width * x, bounds.y + bounds.height * y)
            .matrixTransform(ctm);
          if (document.elementFromPoint(point.x, point.y)?.closest('[data-hit-kind]') === body) {
            return { x: point.x, y: point.y };
          }
        }
      }
      return null;
    });
  assert.ok(resistorPoint, 'The resistor body must be selectable between its terminals');
  await page.mouse.dblclick(resistorPoint.x, resistorPoint.y);
  await page.locator('#componentBehaviorPanel').waitFor();
  assert.equal(await page.locator('#componentBehaviorPanel').getAttribute('data-effect'), 'heat');
  assert.match(await page.locator('#componentBehaviorDescription').textContent(), /resistive film/);
  assert.match(await page.locator('#componentBehaviorReadings').textContent(), /Drop.*Current.*Power/);
  assert.ok(Number(await interior.getAttribute('data-marker-size')) >
    2 * Number(await page.locator('#electronFlowReadout').getAttribute('data-marker-size')));
  const inspectElectrons = page.locator('#inspectElectrons');
  assert.equal(await inspectElectrons.isVisible(), true);
  await inspectElectrons.click();
  assert.equal(await page.locator('.stage').getAttribute('data-view'), 'preview');
  await page.locator('#electronMicroscopePanel').waitFor();
  assert.match(await page.locator('#electronScatteringDetail').textContent(), /[1-9]\d* trails · ~\d+ fs/);
  assert.match(await page.locator('#electronFlowLensDetail').textContent(), /Mean drift/);
  const lensValue = await page.locator('#electronFlowReadout').getAttribute('data-lens-absolute-travel-meters');
  await page.waitForFunction((before) => Number(document.querySelector('#electronFlowReadout')?.dataset.lensAbsoluteTravelMeters) > Number(before),
    lensValue);
  await page.locator('#closeElectronMicroscope').click();
  await page.locator('#flowView').selectOption('carrier');
  await page.waitForFunction(() => {
    const flow = document.querySelector('#componentFlowReadout')?.dataset;
    return Number(flow?.connectedMarkerCount) > 10000 && Number(flow?.terminalHandoffs) > 0;
  });
  await page.waitForFunction(() => Number(document.querySelector('#electronFlowReadout')?.dataset.glyphCount) > 1000);
  await page.locator('#flowView').selectOption('signal');
  await page.locator('#toggleSimulation').click();
  const sample = async () => ({
    time: await page.locator('#simulationTime').textContent(),
    wireDrift: await page.locator('#electronFlowReadout').getAttribute('data-absolute-physical-travel-meters'),
    interiorDrift: await interior.getAttribute('data-absolute-physical-travel-meters'),
  });
  const paused = await sample();
  await page.waitForTimeout(180);
  assert.deepEqual(await sample(), paused);
  await page.locator('#popoutPreview').press('Enter');
  let previewWindow;
  const previewDeadline = Date.now() + 45000;
  while (!(previewWindow = app.windows().find((view) => view.url().endsWith('?preview=1'))) && Date.now() < previewDeadline) {
    await page.waitForTimeout(100);
  }
  assert.ok(previewWindow, await page.locator('#statusText').textContent());
  await previewWindow.waitForFunction(({ time, wireDrift, interiorDrift }) =>
    document.querySelector('#simulationTime')?.textContent === time &&
    document.querySelector('#electronFlowReadout')?.dataset.absolutePhysicalTravelMeters === wireDrift &&
    document.querySelector('#componentFlowReadout')?.dataset.absolutePhysicalTravelMeters === interiorDrift,
  paused);
  await previewWindow.close();
  await page.locator('#toggleSimulation').click();
  await page.locator('#electronFlowLayer').uncheck();
  await page.waitForFunction(() =>
    Number(document.querySelector('#componentFlowReadout')?.dataset.glyphCount) === 0);
  await page.locator('#electronFlowLayer').check();
  await page.waitForFunction(() =>
    Number(document.querySelector('#componentFlowReadout')?.dataset.glyphCount) > 100);
  await showCircuitTools(page);
  await page.locator('#exampleCircuit').selectOption('capacitor');
  await page.waitForFunction(() =>
    Number(document.querySelector('#componentFlowReadout')?.dataset.capacitorPlatePaths) === 2);
  assert.equal(await page.locator('#componentBehaviorPanel').getAttribute('data-effect'), 'electric');
  assert.match(await page.locator('#componentBehaviorReadings').textContent(), /Plate voltage.*Plate charge.*Stored/);
  await page.waitForFunction(() => {
    const charge = document.querySelector('#componentFlowReadout')?.dataset;
    return charge?.capacitorNegativePlate === 'b' && Number(charge.capacitorSurfaceMarkers) > 0;
  });
  await page.waitForFunction(() => {
    const charge = document.querySelector('#componentFlowReadout')?.dataset;
    return charge?.capacitorNegativePlate === 'a' && Number(charge.capacitorSurfaceMarkers) > 0;
  });

  await page.locator('#schematicTab').click();
  const picker = page.locator('#mosfetPicker');
  const pickNmos = page.locator('.palette-item[data-type="nmos"]');
  const pickPmos = page.locator('.palette-item[data-type="pmos"]');
  const search = page.locator('#mosfetSearch');
  const canvas = page.locator('#schematicViewport');
  async function placeOnEmptySchematic(picker, preferred) {
    await picker.waitFor({ state: 'hidden' });
    const point = await canvas.evaluate((surface, preferred) => {
      const bounds = surface.getBoundingClientRect();
      const points = [preferred, ...[.55, .7, .8, .45, .2].flatMap((x) => [.4, .55, .65].map((y) =>
        ({ x: bounds.width * x, y: bounds.height * y })))].filter(Boolean);
      return points.find(({ x, y }) => {
        const hit = document.elementFromPoint(bounds.left + x, bounds.top + y);
        return surface.contains(hit) && !hit.closest('[data-hit-kind]');
      });
    }, preferred);
    assert.ok(point, 'The schematic must have space for a new catalog component.');
    await canvas.click({ position: point });
  }

  const itemCount = await page.locator('#componentCount').textContent();
  await pickNmos.click();
  assert.equal(await picker.locator('.mosfet-option').count(), 75);
  await search.fill('IRF9540');
  assert.equal(await picker.locator('.mosfet-option').count(), 0);
  await search.press('Escape');
  await picker.waitFor({ state: 'hidden' });
  assert.equal(await page.locator('#componentCount').textContent(), itemCount);

  await pickNmos.click();
  await search.fill('C7429904');
  assert.equal(await picker.locator('.mosfet-option').count(), 1);
  await picker.locator('[data-model="IRFZ44N"]').click();
  await placeOnEmptySchematic(picker, { x: 85, y: 120 });
  assert.match(await page.locator('#inspector').textContent(), /IRFZ44N.*17\.5 mΩ at VGS = 10 V/s);

  const box = await canvas.boundingBox();
  await canvas.evaluate((surface, point) => {
    const dataTransfer = new DataTransfer();
    dataTransfer.setData('text/x-electron-field-type', 'pmos');
    surface.dispatchEvent(new DragEvent('drop', {
      bubbles: true, clientX: point.x, clientY: point.y, dataTransfer,
    }));
  }, { x: box.x + 180, y: box.y + 120 });
  assert.equal(await picker.locator('.mosfet-option').count(), 32);
  assert.equal(await page.locator('#componentCount').textContent(), String(Number(itemCount) + 1));
  await search.fill('IRF9540');
  await picker.locator('[data-model="IRF9540"]').click();
  assert.match(await page.locator('#inspector').textContent(), /IRF9540.*200 mΩ at VGS = -10 V/s);

  const savePath = path.join(profile, 'mosfet-test.json');
  await app.evaluate(({ app }, filePath) => {
    process.mainModule.require(app.getAppPath() + '/electron/fileManager.cjs').showSaveDialog = async () => ({ canceled: false, filePath });
    process.mainModule.require(app.getAppPath() + '/electron/fileManager.cjs').showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] });
  }, savePath);
  await showCircuitTools(page);
  await page.locator('#saveCircuit').click();
  await page.waitForFunction(() => document.querySelector('#statusText')?.textContent.includes('mosfet-test.json'));
  const saved = JSON.parse(readFileSync(savePath, 'utf8'));
  const mosfets = saved.components.filter((part) => part.mosfetModel);
  assert.deepEqual(mosfets.map((part) => [part.type, part.partNumber, part.mosfetModel,
    part.params.thresholdVoltage, part.params.onResistance]), [
    ['nmos', 'IRFZ44N', 'IRFZ44N', 3, 0.0175], ['pmos', 'IRF9540', 'IRF9540', 3, 0.2],
  ]);
  await showCircuitTools(page);
  await page.locator('#exampleCircuit').selectOption('motor');
  await showCircuitTools(page);
  await page.locator('#loadCircuit').click();
  await page.waitForFunction(async () => (await window.previewSync.latest()).components
    .some((part) => part.mosfetModel === 'IRF9540'));

  await page.locator('#schematicTab').click();
  await pickPmos.click();
  await picker.locator('#useGenericMosfet').click();
  const beforeGeneric = await page.evaluate(async () => (await window.previewSync.latest()).components.length);
  await placeOnEmptySchematic(picker, { x: 275, y: 120 });
  await page.waitForFunction(async (count) => (await window.previewSync.latest()).components.length === count + 1, beforeGeneric);
  const generic = await page.evaluate(async () => (await window.previewSync.latest()).components.at(-1));
  assert.equal(generic.type, 'pmos');
  assert.equal(generic.mosfetModel, undefined);
  assert.equal(generic.params.onResistance, 0.25);

  const bjt = page.locator('#bjtPicker');
  const bjtSearch = bjt.locator('#bjtSearch');
  await page.locator('.palette-item[data-type="npn"]').click();
  assert.equal(await bjt.locator('.mosfet-option').count(), 208);
  await bjtSearch.fill('2N3904');
  await bjt.locator('[data-model="2N3904"]').click();
  await placeOnEmptySchematic(bjt, { x: 85, y: 235 });
  assert.match(await page.locator('#inspector').textContent(), /2N3904.*100 to 300 at IC = 10 mA/s);
  const bjtBox = await canvas.boundingBox();
  await canvas.evaluate((surface, point) => {
    const dataTransfer = new DataTransfer();
    dataTransfer.setData('text/x-electron-field-type', 'pnp');
    surface.dispatchEvent(new DragEvent('drop', {
      bubbles: true, clientX: point.x, clientY: point.y, dataTransfer,
    }));
  }, { x: bjtBox.x + 185, y: bjtBox.y + 235 });
  assert.equal(await bjt.locator('.mosfet-option').count(), 192);
  await bjtSearch.fill('2N3906');
  await bjt.locator('[data-model="2N3906"]').click();
  assert.match(await page.locator('#inspector').textContent(), /2N3906.*-40 V.*100 to 300 at IC = -10 mA/s);
  await showCircuitTools(page);
  await page.locator('#saveCircuit').click();
  await page.waitForFunction(() => document.querySelector('#statusText')?.textContent.startsWith('Saved'));
  const savedBjts = JSON.parse(readFileSync(savePath, 'utf8')).components.filter((part) => part.bjtModel);
  assert.deepEqual(savedBjts.map((part) => [part.type, part.partNumber, part.bjtModel, part.params.beta]), [
    ['npn', '2N3904', '2N3904', 200], ['pnp', '2N3906', '2N3906', 200],
  ]);
  await showCircuitTools(page);
  await page.locator('#exampleCircuit').selectOption('motor');
  await showCircuitTools(page);
  await page.locator('#loadCircuit').click();
  await page.waitForFunction(async () => (await window.previewSync.latest()).components
    .some((part) => part.bjtModel === '2N3906' && part.params.beta === 200));

  const electrical = page.locator('#electricalPartsPicker');
  const electricalSearch = electrical.locator('#electricalPartsSearch');
  await page.locator('#schematicTab').click();
  await page.locator('.palette-item[data-type="schottky"]').click();
  assert.equal(await electrical.locator('.mosfet-option').count(), 100);
  await electricalSearch.fill('SS14');
  await electrical.locator('[data-model="SS14"]').click();
  await placeOnEmptySchematic(electrical);
  assert.equal(await page.locator('#inspector a').getAttribute('href'),
    'https://www.lcsc.com/product-detail/C2480.html');
  assert.match(await page.locator('#inspector').textContent(), /SS14.*Forward voltage.*0.55 V/s);
  const newPartChecks = [
    ['diode', '1N4148', { forwardVoltage: 1 }],
    ['rectifier_diode', 'UF4007', {}],
    ['zener', '1N4733A', { breakdownVoltage: 5.1 }],
    ['tvs_diode', 'SMAJ12CA', { breakdownVoltage: 14.7, bidirectional: true }],
    ['bridge_rectifier', 'MB6S', { forwardVoltage: 1.1 }],
    ['photodiode', 'BPW34', {}],
    ['relay', 'SRD-05VDC-SL-C', { coilResistance: 70, pullInCurrent: 3.75 / 70, contactResistance: 0.1 }],
    ['servo', 'MG996R', { minimumSupplyVoltage: 4.8, idleCurrent: 0.01, stallCurrent: 1.4 }],
    ['inductor', 'SRN4018-4R7M', { inductance: 4.7 / 1e6, resistance: 0.084 }],
  ];
  for (const [type, model] of newPartChecks) {
    await canvas.evaluate((surface, kind) => {
      const box = surface.getBoundingClientRect();
      const dataTransfer = new DataTransfer();
      dataTransfer.setData('text/x-electron-field-type', kind);
      surface.dispatchEvent(new DragEvent('drop', {
        bubbles: true, clientX: box.left + 300, clientY: box.top + 180, dataTransfer,
      }));
    }, type);
    assert.equal(await electrical.locator('.mosfet-option').count(), type === 'rectifier_diode' ? 200 : 100);
    await electricalSearch.fill(model);
    await electrical.locator(`[data-model="${model}"]`).click();
  }
  await showCircuitTools(page);
  await page.locator('#saveCircuit').click();
  await page.waitForFunction(() => document.querySelector('#statusText')?.textContent.startsWith('Saved'));
  const catalogParts = JSON.parse(readFileSync(savePath, 'utf8')).components.filter((part) => part.catalogPartId);
  assert.equal(catalogParts.length, 10);
  for (const [type, model, parameters] of newPartChecks) {
    const part = catalogParts.find((item) => item.type === type);
    assert.equal(part.partNumber, model);
    assert.deepEqual(Object.fromEntries(Object.keys(parameters).map((key) => [key, part.params[key]])), parameters);
  }
  await showCircuitTools(page);
  await page.locator('#exampleCircuit').selectOption('capacitor');
  await showCircuitTools(page);
  await page.locator('#loadCircuit').click();
  await page.waitForFunction(async () => (await window.previewSync.latest()).components
    .some((part) => part.partNumber === 'MG996R' && part.catalogPartId && part.params.minimumSupplyVoltage === 4.8));

  await page.locator('#pcbTab').click();
  assert.ok(Number(await page.locator('#pcbComponentCount').textContent()) >= 2);
  assert.equal(await page.locator('#pcbToolbar').isVisible(), true);
  await page.locator('#pcbWorkspaceGrid').selectOption('2.5');
  assert.equal(await page.locator('.pcb-svg pattern').first().getAttribute('width'), '2.5');
  await page.getByRole('tab', { name: 'CNC Manufacturing' }).click();
  const cnc = page.getByRole('tabpanel', { name: 'CNC Manufacturing' });
  assert.equal(await cnc.getByRole('button', { name: 'Export SVG' }).isVisible(), true);
  assert.equal(await cnc.getByRole('button', { name: 'Show isolation' }).isVisible(), true);
  await cnc.getByRole('button', { name: 'Bare FR-4' }).click();
  await page.locator('#pcbView3d').click();
  const pcbCanvas = page.locator('.pcb-3d-canvas');
  assert.equal(await pcbCanvas.getAttribute('data-grid-mm'), '2.5');
  assert.equal(await pcbCanvas.getAttribute('data-bare'), 'true');
  await page.locator('#pcbView2d').click();
  await cnc.getByText('Advanced Values', { exact: true }).click();
  await cnc.getByLabel('Bit name').fill('Test V bit');
  await cnc.getByRole('button', { name: 'Preview toolpath' }).click();
  await page.waitForFunction(() => document.querySelector('.stage')?.dataset.view === 'cnc');
  assert.match(await page.locator('#cncFileName').textContent(), /Citadela-Isolation-front\.nc/);
  await page.locator('#cncViewport canvas').waitFor();
  const gcodePath = path.join(profile, 'preview-isolation.nc');
  await app.evaluate(({ app }, filePath) => {
    process.mainModule.require(app.getAppPath() + '/electron/fileManager.cjs').showSaveDialog = async () => ({ canceled: false, filePath });
  }, gcodePath);
  await page.locator('#cncExportJob').click();
  await page.waitForFunction(() => document.querySelector('#statusText')?.textContent.includes('preview-isolation.nc'));
  assert.match(readFileSync(gcodePath, 'utf8'), /Test V bit[\s\S]+G0 Z2[\s\S]+G1 Z-0\.08/);
  await page.locator('#cncStartZ').fill('8');
  await page.locator('#cncLoadFile').setInputFiles({
    name: 'external-program.nc', mimeType: 'text/plain',
    buffer: Buffer.from('G21 G90 G17\nG0 Z3\nG0 X4 Y5\nG1 Z-0.1 F45\nG1 X10 F80\nG0 Z3\nM30'),
  });
  await page.waitForFunction(() => document.querySelector('#cncFileName')?.textContent === 'external-program.nc');
  assert.match(await page.locator('#cncPosition').textContent(), /Z 8\.000/);
  await page.locator('#cncPlaybackSpeed').selectOption('60');
  await page.locator('#cncSimulate').click();
  await page.waitForFunction(() => document.querySelector('#cncProgressLabel')?.textContent.startsWith('100%'));
  assert.match(await page.locator('#cncPosition').textContent(), /X 10\.000\s+Y 5\.000\s+Z 3\.000/);
  await page.getByRole('tab', { name: 'Machine' }).click();
  const machine = page.getByRole('tabpanel', { name: 'Machine' });
  assert.deepEqual(await machine.getByLabel('Firmware').locator('option').allTextContents(), ['Grbl 1.1', 'grblHAL']);
  const ports = await page.evaluate(() => window.cncMachine.command('list'));
  assert.ok(Array.isArray(ports));
  assert.equal(await machine.getByRole('button', { name: 'Home machine' }).isEnabled(), false);
  await page.locator('#cncViewport canvas').click({ button: 'right' });
  const jogMenu = page.getByRole('menu', { name: 'CNC work position' });
  await jogMenu.waitFor();
  assert.equal(await jogMenu.getByRole('menuitem', { name: 'Copy coordinates' }).isVisible(), true);
  assert.equal(await jogMenu.getByRole('menuitem', { name: 'Jog to this XY…' }).isEnabled(), false);
  await page.keyboard.press('Escape');
  await app.evaluate(({ app }, filePath) => {
    process.mainModule.require(app.getAppPath() + '/electron/fileManager.cjs').showSaveDialog = async () => ({ canceled: false, filePath });
  }, savePath);

  if (process.platform === 'win32') {
    await showCircuitTools(page);
    await page.locator('#exampleCircuit').selectOption('arduino');
    await page.locator('#schematicTab').click();
    await page.locator('.uno-inspector-button').click();
    const sketch = [
      'void setup() { pinMode(2, OUTPUT); Serial.begin(9600); }',
      'void loop() { digitalWrite(2, HIGH); Serial.println("UNO ready"); delay(450);',
      'digitalWrite(2, LOW); delay(450); }',
    ].join('\n');
    const editor = page.getByRole('textbox', { name: 'Arduino sketch' });
    await editor.press('Control+a');
    await page.keyboard.insertText(sketch);
    await page.locator('#unoUpload').click();
    await page.waitForFunction(() => /Uploaded|failed/.test(document.querySelector('#unoCodeStatus').textContent),
      null, { timeout: 125000 });
    assert.match(await page.locator('#unoCodeStatus').textContent(), /Uploaded/,
      await page.locator('#unoDiagnostics').textContent());
    await page.waitForFunction(() => document.querySelector('#unoSerialLog').textContent.includes('UNO ready'),
      null, { timeout: 15000 });
    await page.waitForFunction(() => document.querySelector('.schematic-led-on'), null, { timeout: 12000 });
    await page.waitForFunction(() => !document.querySelector('.schematic-led-on'), null, { timeout: 12000 });
    await page.locator('#closeUnoEditor').click();
    await showCircuitTools(page);
    await page.locator('#saveCircuit').click();
    await page.waitForFunction(() => document.querySelector('#statusText')?.textContent.includes('mosfet-test.json'));
    const program = JSON.parse(readFileSync(savePath, 'utf8')).components.find((part) => part.type === 'arduino_uno').firmware;
    assert.equal(program.source, sketch);
    assert.match(program.hex, /^:/);
    await showCircuitTools(page);
    await page.locator('#exampleCircuit').selectOption('capacitor');
    await showCircuitTools(page);
    await page.locator('#loadCircuit').click();
    await page.waitForFunction(async () => (await window.previewSync.latest()).components
      .some((part) => part.type === 'arduino_uno' && part.firmware?.hex));
  }
  await checkCncDesigner(app, page, profile);
  await checkCncSender(page, app, profile);
  await checkPcbTransfer(page);
  await checkExternalPcbImport(page);
  await checkEditablePcbAndTutorials(app, page, profile);
  await showCircuitTools(page);
  await page.locator('#exampleCircuit').selectOption('led');
  await page.locator('#pcbTab').click();
  assert.ok(Number(await page.locator('#pcbAirwireCount').textContent()) > 0);
  await page.getByRole('button', { name: 'Auto Route All', exact: true }).click();
  await page.waitForFunction(() => document.getElementById('pcbRouteHint').textContent.includes('0 still unrouted'));
  assert.equal(await page.locator('#pcbAirwireCount').textContent(), '0');
  const traceCount = await page.locator('#pcbViewport .pcb-trace-group').count();
  await page.getByRole('button', { name: 'Fit Board to Parts' }).click();
  await page.waitForFunction(() => document.getElementById('pcbRouteHint').textContent.includes('Board fitted to'));
  assert.equal(await page.locator('#pcbViewport .pcb-trace-group').count(), traceCount);
  assert.equal(await page.locator('#pcbAirwireCount').textContent(), '0');
  await checkSchemeAiActivity(page);
  await checkCncLayout(page);
  if (process.platform === 'win32') await checkAiArduino(page);
  await checkHardwareUi(page);
  if (process.platform === 'win32') await checkOpticalMillUi(page);
  if (process.platform === 'win32') await checkCitadelaIde(page, { compile: false, app, ai });
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ version, packaged: true, pcb: true, cncMachine: true, mosfetPicker: true, bjtPicker: true,
    electricalPartsPicker: true,
    compiledUno: process.platform === 'win32',
    interiorMarkers: Number(await interior.getAttribute('data-glyph-count')),
    capacitorPlatePaths: Number(await interior.getAttribute('data-capacitor-plate-paths')),
    moving: true, flowToggle: true }));
} finally {
  try {
    await app?.close();
  } finally {
    await ai.close();
    await rm(profile, { recursive: true, force: true, maxRetries: 5 });
  }
}
