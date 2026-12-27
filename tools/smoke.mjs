import { _electron as electron } from 'playwright-core';
import { firstWorkspaceWindow, showCircuitTools } from './workspace-window.mjs';
import electronPath from 'electron';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { COMPONENT_LIST } from '../src/componentCatalog.js';
import { hardwareDefinitions } from '../src/hardwareDefinitions.js';
import { interactiveParts } from '../src/interactiveParts.js';
import { COPPER_ATOMS_PER_M3 } from '../src/electronPhysics.js';

assert.equal(COMPONENT_LIST.length, 72 + hardwareDefinitions.length + interactiveParts.length);

const root = path.resolve(import.meta.dirname, '..');
const packaged = process.env.ELECTRON_EXECUTABLE || process.argv[2];
const app = await electron.launch({
  executablePath: packaged ? path.resolve(root, packaged) : electronPath,
  args: packaged ? [] : ['.'],
  cwd: root,
});
const page = await firstWorkspaceWindow(app);
const errors = [];
let visualSettingsBefore;
page.on('pageerror', (error) => errors.push(error.message));
page.on('console', (message) => {
  if (message.type() === 'error') errors.push(message.text());
});

try {
  visualSettingsBefore = await page.evaluate(() =>
    localStorage.getItem('electron-field-visual-settings'));
  await page.waitForFunction(() => !document.querySelector('#densityStatus')?.textContent.includes('STARTING'),
    null, { timeout: 15000 });
  const densityStatus = await page.locator('#densityStatus').textContent();
  if (!densityStatus.includes('DENSITY MODEL')) throw new Error(densityStatus);
  const rendererName = await page.locator('#viewport canvas').evaluate((canvas) => {
    const gl = canvas.getContext('webgl2');
    const extension = gl.getExtension('WEBGL_debug_renderer_info');
    return extension ? gl.getParameter(extension.UNMASKED_RENDERER_WEBGL) : 'WebGL 2';
  });
  if (await page.locator('.palette-item:not(.custom-palette-item)').count() !== COMPONENT_LIST.length) {
    throw new Error('Component palette incomplete');
  }
  if (await page.title() !== 'Citadela Electron · Circuit Workspace') {
    throw new Error('Citadela Electron title is missing');
  }
  if (!await page.locator('.brand-logo').evaluate((image) => image.complete && image.naturalWidth > 0)) {
    throw new Error('Citadela logo did not load');
  }
  if (await page.locator('#selectTool, #wireTool, #deleteTool').count()) {
    throw new Error('Manual editing modes are still visible');
  }
  if (await page.locator('#componentCount').textContent() !== '3') throw new Error('Default circuit missing');
  if (!(await page.locator('#currentValue').textContent()).startsWith('0.50')) {
    throw new Error(`Wrong default current: ${await page.locator('#currentValue').textContent()}`);
  }
  if (await page.locator('#carrierCount, #carrierSize').count()) {
    throw new Error('Illustrative carrier sphere controls are still visible');
  }
  await page.locator('#wireArea').evaluate((input) => {
    input.value = '1'; input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await page.locator('#ambientTemp').evaluate((input) => {
    input.value = '22'; input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await page.locator('#timeScale').evaluate((input) => {
    input.value = '0'; input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await page.locator('#temperatureLayer').uncheck();
  await page.locator('#electronDensityLayer').check();
  const mobileElectrons = await page.locator('#mobileElectronCount').textContent();
  const allElectrons = await page.locator('#allElectronCount').textContent();
  if (!mobileElectrons.includes('× 10') || !allElectrons.includes('× 10') ||
    mobileElectrons === allElectrons) throw new Error('Copper electron inventory is missing');
  if (!/µm|mm/.test(await page.locator('#electronDriftValue').textContent())) {
    throw new Error('Physical one-second electron drift readout is missing');
  }
  if (!/ps|ns/.test(await page.locator('#signalDelayValue').textContent())) {
    throw new Error('Estimated wire signal delay is missing');
  }
  const flowReadout = page.locator('#electronFlowReadout');
  await page.locator('#electronFlowLayer').check();
  await page.waitForFunction(() =>
    Number(document.querySelector('#electronFlowReadout')?.dataset.glyphCount) > 0);
  const flowMarkers = Number(await flowReadout.getAttribute('data-glyph-count'));
  const electronsPerMarker = Number(await flowReadout.getAttribute('data-electrons-per-glyph'));
  if (!(flowMarkers >= 1000 && electronsPerMarker >= 200)) {
    throw new Error(`Grouped wire flow is too sparse or unweighted: ${flowMarkers} markers, ${electronsPerMarker} electrons each`);
  }
  const interiorReadout = page.locator('#componentFlowReadout');
  await page.waitForFunction(() => {
    const data = document.querySelector('#componentFlowReadout')?.dataset;
    return Number(data?.glyphCount) > 100 && Number(data?.activePaths) > 0 &&
      Number(data?.activeGlyphCount) > 0;
  });
  const interiorMarkers = Number(await interiorReadout.getAttribute('data-glyph-count'));
  const particleSize = page.locator('#particleSizeScale');
  const setParticleSize = async (value) => particleSize.evaluate((input, next) => {
    input.value = String(next);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
  await setParticleSize(1);
  await page.waitForFunction(() =>
    document.querySelector('#particleSizeScaleValue')?.textContent === '1×');
  const wireSize = Number(await flowReadout.getAttribute('data-marker-size'));
  const interiorSize = Number(await interiorReadout.getAttribute('data-marker-size'));
  const physicalDriftBeforeSize = await page.locator('#electronDriftValue').textContent();
  const currentBeforeSize = await page.locator('#currentValue').textContent();
  await setParticleSize(3.5);
  await page.waitForFunction(() =>
    document.querySelector('#particleSizeScaleValue')?.textContent === '3.5×');
  assert.ok(Math.abs(Number(await flowReadout.getAttribute('data-marker-size')) -
    wireSize * 3.5) < 1e-8, 'Particle size slider did not resize wire markers');
  assert.ok(Math.abs(Number(await interiorReadout.getAttribute('data-marker-size')) -
    interiorSize * 3.5) < 1e-8, 'Particle size slider did not resize component markers');
  assert.equal(await page.locator('#electronDriftValue').textContent(), physicalDriftBeforeSize);
  assert.equal(await page.locator('#currentValue').textContent(), currentBeforeSize);
  await page.locator('#electronFlowLayer').uncheck();
  await page.waitForFunction(() =>
    Number(document.querySelector('#electronFlowReadout')?.dataset.glyphCount) === 0 &&
    Number(document.querySelector('#componentFlowReadout')?.dataset.glyphCount) === 0);
  if (!(await flowReadout.textContent()).includes('off')) {
    throw new Error('Grouped flow toggle did not update its explanation');
  }
  await page.locator('#electronFlowLayer').check();
  await page.waitForFunction(() =>
    Number(document.querySelector('#electronFlowReadout')?.dataset.glyphCount) > 0 &&
    Number(document.querySelector('#componentFlowReadout')?.dataset.glyphCount) > 0);
  if (Number(await interiorReadout.getAttribute('data-glyph-count')) !== interiorMarkers) {
    throw new Error('Component interior flow toggle changed its marker allocation');
  }
  assert.ok(Math.abs(Number(await flowReadout.getAttribute('data-marker-size')) -
    wireSize * 3.5) < 1e-8, 'Particle size did not persist across layer toggles');
  await setParticleSize(1);
  const flowTravel = () => flowReadout.evaluate((element) =>
    Number(element.dataset.absolutePhysicalTravelMeters));
  await page.locator('#realTimeSpeed').click();
  assert.equal(await page.locator('#timeScaleValue').textContent(), '1×');
  const trueScaleStart = await flowTravel();
  await page.waitForFunction((start) =>
    Number(document.querySelector('#electronFlowReadout')?.dataset.absolutePhysicalTravelMeters) > start,
  trueScaleStart);
  await page.locator('#toggleSimulation').click();
  await page.waitForTimeout(100);
  const pausedFullWireTravel = await flowTravel();
  const pausedInteriorTravel = Number(await interiorReadout.getAttribute('data-absolute-physical-travel-meters'));
  await page.waitForTimeout(250);
  const stillPausedTravel = await flowTravel();
  if (Math.abs(stillPausedTravel - pausedFullWireTravel) > 1e-12) {
    throw new Error('Full-wire markers kept moving while simulation was paused');
  }
  if (Math.abs(Number(await interiorReadout.getAttribute('data-absolute-physical-travel-meters')) -
    pausedInteriorTravel) > 1e-12) {
    throw new Error('Component interior markers kept moving while simulation was paused');
  }
  await page.locator('#toggleSimulation').click();
  if (!await page.evaluate(() => typeof window.circuitFiles?.save === 'function')) {
    throw new Error('Native save/open bridge missing');
  }
  await page.locator('#magneticField').check();
  await page.waitForFunction(() => {
    const sources = Number.parseInt(document.querySelector('#magneticSourcesValue')?.textContent, 10);
    const peak = Number.parseFloat(document.querySelector('#magneticStrengthValue')?.textContent);
    return sources > 0 && peak > 0;
  });

  const canvas = page.locator('#viewport canvas');
  const canvasClip = await canvas.boundingBox();
  if (!canvasClip) throw new Error('3D viewport is not visible');
  const qaDir = path.join(root, 'qa');
  await mkdir(qaDir, { recursive: true });
  await page.locator('.detail-scroll').evaluate((element) => { element.scrollTop = 0; });
  await page.screenshot({ path: path.join(qaDir, 'editor-default.png') });

  const clockSeconds = async (target = page) => {
    const value = await target.locator('#simulationTime').textContent();
    if (value.includes('µs')) return Number.parseFloat(value) / 1e6;
    if (value.includes('ms')) return Number.parseFloat(value) / 1e3;
    if (value.includes(':')) {
      const [minutes, seconds] = value.split(':');
      return Number(minutes) * 60 + Number.parseFloat(seconds);
    }
    return Number.parseFloat(value);
  };
  const driftMeters = async () => {
    const value = await page.locator('#electronDriftTotal').textContent();
    const amount = Number.parseFloat(value);
    if (value.includes('µm')) return amount * 1e-6;
    if (value.includes('nm')) return amount * 1e-9;
    if (value.includes('mm')) return amount * 1e-3;
    return amount;
  };
  const setTimeSlider = async (value) => page.locator('#timeScale').evaluate((input, next) => {
    input.value = String(next);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
  await setTimeSlider(-200);
  if (await page.locator('#timeScaleValue').textContent() !== '0.01×') {
    throw new Error('Slow time setting failed');
  }
  const slowStart = await clockSeconds();
  const slowDriftStart = await driftMeters();
  await page.waitForTimeout(500);
  const slowAdvance = await clockSeconds() - slowStart;
  const slowDriftAdvance = await driftMeters() - slowDriftStart;
  if (!(slowAdvance >= 0 && slowAdvance < 0.05)) {
    throw new Error(`Model clock did not slow down: ${slowAdvance} s`);
  }
  if (!(slowDriftAdvance >= 0 && slowDriftAdvance < 2e-6)) {
    throw new Error(`Physical drift did not slow down: ${slowDriftAdvance} m`);
  }
  await setTimeSlider(100);
  if (await page.locator('#timeScaleValue').textContent() !== '16×') {
    throw new Error('Fast time setting failed');
  }
  const fastStart = await clockSeconds();
  const fastDriftStart = await driftMeters();
  await page.waitForTimeout(500);
  const fastAdvance = await clockSeconds() - fastStart;
  const fastDriftAdvance = await driftMeters() - fastDriftStart;
  if (!(fastAdvance > 2)) throw new Error(`Model clock did not speed up: ${fastAdvance} s`);
  if (!(fastDriftAdvance > 50e-6)) {
    throw new Error(`Physical drift did not speed up with model time: ${fastDriftAdvance} m`);
  }
  await setTimeSlider(0);

  const permittivityBefore = await page.locator('#wirePermittivity').inputValue();
  const setPermittivity = async (value) => page.locator('#wirePermittivity').evaluate((input, next) => {
    input.value = String(next);
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
  await setPermittivity(1);
  const airDelay = await page.locator('#signalDelayValue').textContent();
  await setPermittivity(20);
  const slowLineDelay = await page.locator('#signalDelayValue').textContent();
  if (airDelay === slowLineDelay) throw new Error('Permittivity did not change signal delay estimate');
  await setPermittivity(permittivityBefore);

  await page.locator('#toggleSimulation').click();
  await page.locator('#magneticField').uncheck();
  await page.locator('#componentExteriors').uncheck();
  await page.locator('#componentExteriors').check();
  await page.waitForTimeout(180);
  await page.screenshot({ path: path.join(qaDir, 'component-exteriors.png') });
  await page.locator('#componentExteriors').uncheck();
  await page.locator('#magneticField').check();
  await page.locator('#toggleSimulation').click();

  await page.locator('#schematicTab').click();
  if (await page.locator('.stage').getAttribute('data-view') !== 'schematic') {
    throw new Error('Schematic tab did not open');
  }
  if (await page.locator('#schematicViewport svg').count() !== 1) {
    throw new Error('Schematic SVG is missing');
  }
  await page.screenshot({ path: path.join(qaDir, 'schematic-default.png') });
  const resistorPoint = await page.locator('#schematicViewport .schematic-hit-body[data-component-id="R1"]')
    .evaluate((body) => {
      const matrix = body.getScreenCTM();
      const bounds = body.getBBox();
      if (!matrix) return null;
      for (let row = 1; row < 10; row += 1) {
        for (let column = 1; column < 10; column += 1) {
          const local = body.ownerSVGElement.createSVGPoint();
          local.x = bounds.x + bounds.width * column / 10;
          local.y = bounds.y + bounds.height * row / 10;
          const screen = local.matrixTransform(matrix);
          const target = document.elementFromPoint(screen.x, screen.y)?.closest?.('[data-hit-kind]');
          if (target?.dataset.hitKind === 'component' && target.dataset.componentId === 'R1') {
            return { x: screen.x, y: screen.y };
          }
        }
      }
      return null;
    });
  if (!resistorPoint) throw new Error('Resistor interior is not selectable');
  await page.mouse.click(resistorPoint.x, resistorPoint.y);
  await page.waitForFunction(() => {
    const data = document.querySelector('#componentFlowReadout')?.dataset;
    return data?.selectedComponentId === 'R1' &&
      Number(data.selectedComponentActiveMarkers) > 0 &&
      Number(data.selectedComponentActivePaths) === 1;
  });
  await page.getByRole('button', { name: 'Inspect inside' }).click();
  await page.waitForFunction(() => {
    const data = document.querySelector('#componentFlowReadout')?.dataset;
    return data?.focusedResistorId === 'R1' &&
      Number(data.focusedMarkerCount) >= 24 &&
      Number(data.focusedMarkerSize) > 0.026;
  });
  await page.locator('#magneticField').uncheck();
  await page.waitForTimeout(180);
  await page.screenshot({ path: path.join(qaDir, 'resistor-interior-flow.png') });
  await page.locator('#magneticField').check();
  await page.locator('#schematicTab').click();
  const microscopeWirePoint = await page.locator('#schematicViewport .schematic-wire-hit')
    .evaluateAll((wires) => {
      for (const wire of wires) {
        const matrix = wire.getScreenCTM();
        if (!matrix) continue;
        const length = wire.getTotalLength();
        for (let step = 1; step < 40; step += 1) {
          const point = wire.getPointAtLength(length * step / 40).matrixTransform(matrix);
          const target = document.elementFromPoint(point.x, point.y)?.closest?.('[data-hit-kind]');
          if (target?.dataset.hitKind === 'wire' && target.dataset.wireId === wire.dataset.wireId) {
            return { x: point.x, y: point.y };
          }
        }
      }
      return null;
    });
  if (!microscopeWirePoint) throw new Error('No selectable schematic wire for electron microscope');
  await page.mouse.click(microscopeWirePoint.x, microscopeWirePoint.y);
  await page.locator('#inspectElectrons').click();
  if (await page.locator('.stage').getAttribute('data-view') !== 'preview') {
    throw new Error('Electron microscope did not open the 3D view');
  }
  const microscopePanel = page.locator('#electronMicroscopePanel');
  await microscopePanel.waitFor({ state: 'visible' });
  const sampleLabel = await page.locator('#electronMicroscopeCount').textContent();
  const sample = sampleLabel.match(/^(\d+(?:\.\d+)?) nm copper cube · ([\d,]+) visible of about ([\d,]+) expected mobile electrons$/);
  if (!sample) throw new Error(`Electron microscope sample count is missing: ${sampleLabel}`);
  const expectedSampleCount = Math.round(COPPER_ATOMS_PER_M3 * (Number(sample[1]) * 1e-9) ** 3);
  if (Number(sample[2].replaceAll(',', '')) !== expectedSampleCount ||
    Number(sample[3].replaceAll(',', '')) !== expectedSampleCount) {
    throw new Error(`Electron microscope count disagrees with copper density: ${sampleLabel}`);
  }
  await page.waitForFunction(() =>
    Number(document.querySelector('#electronFlowReadout')?.dataset.lensGlyphs) > 0);
  const lensGlyphs = Number(await flowReadout.getAttribute('data-lens-glyphs'));
  const lensElectronsPerGlyph =
    Number(await flowReadout.getAttribute('data-lens-electrons-per-glyph'));
  const expectedFilamentElectrons = COPPER_ATOMS_PER_M3 * 50e-6 * 1e-18;
  if (!(lensGlyphs >= 1000 && lensElectronsPerGlyph >= 200) ||
    Math.abs(lensGlyphs * lensElectronsPerGlyph / expectedFilamentElectrons - 1) > 0.01) {
    throw new Error(`Magnified flow filament does not account for its electrons: ${lensGlyphs} groups × ${lensElectronsPerGlyph}`);
  }
  if (!(Math.abs(Number(await flowReadout.getAttribute('data-lens-drift-meters-per-model-second'))) > 0)) {
    throw new Error('Powered wire has no modeled mean electron drift');
  }
  const lensTravel = async () => Number(await flowReadout.getAttribute('data-lens-absolute-travel-meters'));
  const flowStart = await lensTravel();
  await page.waitForFunction((before) =>
    Number(document.querySelector('#electronFlowReadout')?.dataset.lensAbsoluteTravelMeters) > before,
  flowStart);
  await page.locator('#toggleSimulation').click();
  await page.waitForTimeout(100);
  const pausedTravel = await lensTravel();
  await page.waitForTimeout(300);
  if (Math.abs(await lensTravel() - pausedTravel) > 1e-12) {
    throw new Error('Grouped electrons kept moving while the simulation was paused');
  }
  await page.locator('#toggleSimulation').click();
  await setTimeSlider(-200);
  const slowFlowStart = await lensTravel();
  await page.waitForTimeout(500);
  const slowFlowAdvance = await lensTravel() - slowFlowStart;
  await setTimeSlider(100);
  const fastFlowStart = await lensTravel();
  await page.waitForTimeout(500);
  const fastFlowAdvance = await lensTravel() - fastFlowStart;
  await setTimeSlider(0);
  if (!(slowFlowAdvance > 0 && fastFlowAdvance > slowFlowAdvance * 20)) {
    throw new Error(`Grouped flow did not follow model time: slow ${slowFlowAdvance} m, fast ${fastFlowAdvance} m`);
  }
  await page.screenshot({ path: path.join(qaDir, 'electron-microscope.png') });
  await page.getByRole('button', { name: 'Close electron microscope' }).click();
  await microscopePanel.waitFor({ state: 'hidden' });
  await page.locator('#schematicTab').click();
  if (await page.locator('.stage').getAttribute('data-view') !== 'schematic') {
    throw new Error('Schematic view did not return after electron inspection');
  }
  await page.locator('#previewTab').click();
  const previewWindowPromise = app.waitForEvent('window');
  await page.locator('#popoutPreview').click();
  const previewWindow = await previewWindowPromise;
  await previewWindow.locator('body.popout-preview').waitFor();
  await previewWindow.waitForFunction(() => document.querySelector('#componentCount').textContent === '3');
  await page.locator('#magneticField').uncheck();
  await previewWindow.waitForFunction(() => !document.querySelector('#magneticField').checked);
  if (await page.locator('#magneticStrengthValue').textContent() !== 'OFF') {
    throw new Error('Magnetic field toggle did not turn off its readout');
  }
  await page.locator('#magneticField').check();
  await previewWindow.waitForFunction(() => document.querySelector('#magneticField').checked);
  await previewWindow.waitForTimeout(400);
  const previewTimeBeforeExterior = await clockSeconds(previewWindow);
  await page.locator('#componentExteriors').check();
  await previewWindow.waitForFunction(() => document.querySelector('#componentExteriors').checked);
  await page.locator('#componentExteriors').uncheck();
  await previewWindow.waitForFunction(() => !document.querySelector('#componentExteriors').checked);
  if (await clockSeconds(previewWindow) < previewTimeBeforeExterior) {
    throw new Error('Changing an exterior setting reset the separate preview clock');
  }

  await page.locator('.palette-item[data-type="resistor"]').click();
  const bounds = await canvas.boundingBox();
  await page.mouse.click(bounds.x + bounds.width * 0.5, bounds.y + bounds.height * 0.54);
  await page.waitForFunction(() => document.querySelector('#componentCount').textContent === '4');
  if (await page.locator('.palette-item[data-type="resistor"]').getAttribute('aria-pressed') !== 'false') {
    throw new Error('Placement did not return to direct editing');
  }
  await previewWindow.waitForFunction(() => document.querySelector('#componentCount').textContent === '4');
  if (await page.locator('#inspector input[type="number"]').count() === 0) {
    throw new Error('New component properties missing');
  }
  await page.locator('#rotateButton').click();
  await page.locator('#undoButton').click();
  await page.locator('#undoButton').click();
  await page.waitForFunction(() => document.querySelector('#componentCount').textContent === '3');
  await page.locator('#redoButton').click();
  await page.waitForFunction(() => document.querySelector('#componentCount').textContent === '4');
  if (process.platform === 'darwin') {
    const menuLabels = await app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu()?.items.map((item) => item.label) || []);
    for (const label of ['File', 'Edit', 'Window']) {
      if (!menuLabels.includes(label)) throw new Error(`macOS ${label} menu is missing`);
    }
    await page.keyboard.press('Meta+Z');
    await page.waitForFunction(() => document.querySelector('#componentCount').textContent === '3');
    await page.keyboard.press('Meta+Shift+Z');
    await page.waitForFunction(() => document.querySelector('#componentCount').textContent === '4');
    await app.evaluate(({ Menu }) => {
      const editMenu = Menu.getApplicationMenu().items.find((item) => item.label === 'Edit');
      editMenu.submenu.items.find((item) => item.label === 'Undo').click();
    });
    await page.waitForFunction(() => document.querySelector('#componentCount').textContent === '3');
    await app.evaluate(({ Menu }) => {
      const editMenu = Menu.getApplicationMenu().items.find((item) => item.label === 'Edit');
      editMenu.submenu.items.find((item) => item.label === 'Redo').click();
    });
    await page.waitForFunction(() => document.querySelector('#componentCount').textContent === '4');
  }
  await page.locator('#toggleSimulation').click();
  if (await page.locator('.run-label').textContent() !== 'Resume') throw new Error('Pause failed');
  await page.locator('#toggleSimulation').click();
  await page.screenshot({ path: path.join(qaDir, 'editor-added.png') });
  const savedPath = path.join(qaDir, 'smoke-circuit.json');
  await app.evaluate(({ app }, filePath) => {
    process.mainModule.require(app.getAppPath() + '/electron/fileManager.cjs').showSaveDialog = async () => ({ canceled: false, filePath });
  }, savedPath);
  if (process.platform === 'darwin') {
    await app.evaluate(({ Menu }) => {
      const fileMenu = Menu.getApplicationMenu().items.find((item) => item.label === 'File');
      fileMenu.submenu.items.find((item) => item.label.startsWith('Save Circuit')).click();
    });
  } else {
    await showCircuitTools(page);
    await page.locator('#saveCircuit').click();
  }
  await page.waitForFunction(() => document.querySelector('#statusText').textContent.startsWith('Saved'));
  const saved = JSON.parse(await readFile(savedPath, 'utf8'));
  if (saved.components.length !== 4) throw new Error('Saved circuit is incomplete');
  if (process.platform === 'darwin') {
    await app.evaluate(({ Menu }) => {
      const fileMenu = Menu.getApplicationMenu().items.find((item) => item.label === 'File');
      fileMenu.submenu.items.find((item) => item.label.startsWith('New Circuit')).click();
    });
  } else {
    await showCircuitTools(page);
    await page.locator('#newCircuit').click();
  }
  if (await page.locator('#componentCount').textContent() !== '0') throw new Error('New circuit failed');
  await app.evaluate(({ app }, filePath) => {
    process.mainModule.require(app.getAppPath() + '/electron/fileManager.cjs').showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] });
  }, savedPath);
  if (process.platform === 'darwin') {
    await app.evaluate(({ Menu }) => {
      const fileMenu = Menu.getApplicationMenu().items.find((item) => item.label === 'File');
      fileMenu.submenu.items.find((item) => item.label.startsWith('Open Circuit')).click();
    });
  } else {
    await showCircuitTools(page);
    await page.locator('#loadCircuit').click();
  }
  await page.waitForFunction(() => document.querySelector('#componentCount').textContent === '4');
  if (await page.locator('.run-label').textContent() === 'Pause') {
    await page.locator('#toggleSimulation').click();
  }
  await showCircuitTools(page);
  await page.locator('#exampleCircuit').selectOption('capacitor');
  await page.waitForFunction(() => document.querySelector('.project-heading strong').textContent.includes('Capacitor'));
  if (await page.locator('#wireCount').textContent() !== '4') throw new Error('Capacitor example wiring missing');
  await page.waitForFunction(() =>
    Number(document.querySelector('#componentFlowReadout')?.dataset.capacitorPlatePaths) === 2);
  await page.locator('#schematicTab').click();
  const chargeWirePoint = await page.locator('#schematicViewport .schematic-wire-hit[data-wire-id="W2"]')
    .evaluate((wire) => {
      const matrix = wire.getScreenCTM();
      if (!matrix) return null;
      const length = wire.getTotalLength();
      for (let step = 1; step < 40; step += 1) {
        const point = wire.getPointAtLength(length * step / 40).matrixTransform(matrix);
        const target = document.elementFromPoint(point.x, point.y)?.closest?.('[data-hit-kind]');
        if (target?.dataset.hitKind === 'wire' && target.dataset.wireId === 'W2') {
          return { x: point.x, y: point.y };
        }
      }
      return null;
    });
  if (!chargeWirePoint) throw new Error('Capacitor charge wire W2 is not selectable');
  await page.mouse.click(chargeWirePoint.x, chargeWirePoint.y);
  await page.locator('#previewTab').click();
  const chargeReadout = page.locator('#electronChargeReadout');
  await page.locator('#electronChargeColorLayer').check();
  const chargeMarkerCount = Number(await flowReadout.getAttribute('data-glyph-count'));
  await page.locator('#toggleSimulation').click();
  await page.waitForFunction(() => {
    const data = document.querySelector('#electronChargeReadout')?.dataset;
    return data?.selectedWireChargingState === 'charging' &&
      Number(data.selectedWireVoltageV) > 0.5 && Number(data.coloredMarkers) > 0;
  }, null, { timeout: 8000 });
  const chargingColor = await chargeReadout.getAttribute('data-selected-wire-color');
  await page.screenshot({ path: path.join(qaDir, 'capacitor-charging-markers.png') });
  await page.waitForFunction(() => {
    const data = document.querySelector('#electronChargeReadout')?.dataset;
    return data?.selectedWireChargingState === 'discharging' &&
      Number(data.selectedWireVoltageV) > 0.5 && Number(data.coloredMarkers) > 0;
  }, null, { timeout: 8000 });
  const dischargingColor = await chargeReadout.getAttribute('data-selected-wire-color');
  if (!chargingColor || !dischargingColor || chargingColor === dischargingColor) {
    throw new Error(`Capacitor charge/discharge did not change marker color: ${chargingColor}, ${dischargingColor}`);
  }
  await page.screenshot({ path: path.join(qaDir, 'capacitor-discharging-markers.png') });
  await page.locator('#toggleSimulation').click();
  const pausedColor = await chargeReadout.getAttribute('data-selected-wire-color');
  const driftBeforeColorToggle = await page.locator('#electronDriftValue').textContent();
  await page.locator('#electronChargeColorLayer').uncheck();
  await page.waitForFunction(() =>
    Number(document.querySelector('#electronChargeReadout')?.dataset.coloredMarkers) === 0);
  const neutralColor = await chargeReadout.getAttribute('data-selected-wire-color');
  if (!neutralColor || neutralColor === dischargingColor) {
    throw new Error('Turning off charge colors did not restore the neutral marker color');
  }
  await page.locator('#electronChargeColorLayer').check();
  await page.waitForFunction((expected) =>
    document.querySelector('#electronChargeReadout')?.dataset.selectedWireColor === expected,
  pausedColor);
  if (Number(await flowReadout.getAttribute('data-glyph-count')) !== chargeMarkerCount ||
    await page.locator('#electronDriftValue').textContent() !== driftBeforeColorToggle) {
    throw new Error('Charge color toggle changed marker count or physical drift');
  }
  await page.locator('#toggleSimulation').click();
  await page.waitForTimeout(450);
  await page.screenshot({ path: path.join(qaDir, 'capacitor-closeup.png') });
  await page.locator('#schematicTab').click();
  await page.screenshot({ path: path.join(qaDir, 'capacitor-schematic.png') });
  await page.locator('.palette-item[data-type="resistor"]').click();
  const schematicBounds = await page.locator('#schematicViewport svg').boundingBox();
  await page.mouse.click(schematicBounds.x + schematicBounds.width * 0.40,
    schematicBounds.y + schematicBounds.height * 0.70);
  await page.waitForFunction(() => document.querySelector('#componentCount').textContent === '5');
  if (await page.locator('.palette-item[data-type="resistor"]').getAttribute('aria-pressed') !== 'false') {
    throw new Error('Schematic placement did not reset');
  }
  const placedSymbol = page.locator('#schematicViewport .schematic-component').last();
  const beforeMove = await placedSymbol.getAttribute('transform');
  const placedBody = page.locator('#schematicViewport .schematic-component .schematic-hit-body').last();
  const placedBounds = await placedBody.boundingBox();
  const dragPoint = await placedBody.evaluate((element) => {
    const bounds = element.getBoundingClientRect();
    for (let row = 1; row < 9; row += 1) {
      for (let column = 1; column < 9; column += 1) {
        const x = bounds.x + bounds.width * column / 9;
        const y = bounds.y + bounds.height * row / 9;
        const target = document.elementFromPoint(x, y);
        if (target?.dataset?.hitKind === 'component' &&
          target.dataset.componentId === element.dataset.componentId) return { x, y };
      }
    }
    return null;
  });
  if (!dragPoint) throw new Error('Schematic component has no selectable body');
  await page.locator('.palette-item[data-type="resistor"]').click();
  await page.mouse.click(dragPoint.x, dragPoint.y);
  if (await page.locator('#componentCount').textContent() !== '5' ||
    await page.locator('.palette-item[data-type="resistor"]').getAttribute('aria-pressed') !== 'false') {
    throw new Error('Clicking a component did not cancel pending placement');
  }
  await page.mouse.move(dragPoint.x, dragPoint.y);
  await page.mouse.down();
  await page.mouse.move(dragPoint.x + 45, dragPoint.y + 30, { steps: 5 });
  await page.mouse.up();
  if (await placedSymbol.getAttribute('transform') === beforeMove) {
    throw new Error('Schematic component did not move');
  }
  const addedComponentId = await placedBody.getAttribute('data-component-id');
  const addedPin = await placedSymbol.locator('.schematic-pin-hit').first().getAttribute('data-pin');
  await placedSymbol.locator('.schematic-pin-hit').first().click();
  await page.locator('#schematicViewport .schematic-pin-hit[data-component-id="X1"][data-pin="a"]').click();
  await page.waitForFunction(() => document.querySelector('#wireCount').textContent === '5');
  const addedWire = page.locator('#schematicViewport .schematic-wire-hit').last();
  const addedWireId = await addedWire.getAttribute('data-wire-id');
  const wirePath = page.locator('#schematicViewport .schematic-wire').last();
  const originalRoute = await wirePath.getAttribute('d');
  const wireDragPoint = await addedWire.evaluate((element) => {
    const matrix = element.getScreenCTM();
    const length = element.getTotalLength();
    for (let step = 1; step < 20; step += 1) {
      const point = element.getPointAtLength(length * step / 20).matrixTransform(matrix);
      const target = document.elementFromPoint(point.x, point.y)?.closest?.('[data-hit-kind]');
      if (target?.dataset.hitKind === 'wire' && target.dataset.wireId === element.dataset.wireId) {
        return { x: point.x, y: point.y };
      }
    }
    return null;
  });
  if (!wireDragPoint) throw new Error('New schematic wire has no draggable segment');
  await page.mouse.move(wireDragPoint.x, wireDragPoint.y);
  await page.mouse.down();
  await page.mouse.move(wireDragPoint.x + 55, wireDragPoint.y + 34, { steps: 5 });
  await page.mouse.up();
  const reroutedPath = await wirePath.getAttribute('d');
  if (reroutedPath === originalRoute) throw new Error('Dragging the schematic wire did not reroute it');
  const routeVertices = [...reroutedPath.matchAll(/[ML](-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?)/g)]
    .map((match) => ({ x: Number(match[1]), y: Number(match[2]) }));
  if (routeVertices.length < 3 || routeVertices.some((point, index) => index &&
    point.x !== routeVertices[index - 1].x && point.y !== routeVertices[index - 1].y)) {
    throw new Error('Rerouted wire contains a diagonal segment');
  }
  await page.locator('#undoButton').click();
  if (await wirePath.getAttribute('d') !== originalRoute) throw new Error('Wire route undo failed');
  await page.locator('#redoButton').click();
  if (await wirePath.getAttribute('d') !== reroutedPath) throw new Error('Wire route redo failed');
  const wireSavedPath = path.join(qaDir, 'smoke-rerouted-wire.json');
  await app.evaluate(({ app }, filePath) => {
    process.mainModule.require(app.getAppPath() + '/electron/fileManager.cjs').showSaveDialog = async () => ({ canceled: false, filePath });
  }, wireSavedPath);
  await showCircuitTools(page);
  await page.locator('#saveCircuit').click();
  await page.waitForFunction((filename) => document.querySelector('#statusText')
    .textContent.includes(filename), 'smoke-rerouted-wire.json');
  const reroutedDocument = JSON.parse(await readFile(wireSavedPath, 'utf8'));
  const savedWire = reroutedDocument.wires.find((wire) => wire.id === addedWireId);
  if (!savedWire || !savedWire.points?.length ||
    savedWire.from.componentId !== addedComponentId || savedWire.from.pin !== addedPin ||
    savedWire.to.componentId !== 'X1' || savedWire.to.pin !== 'a') {
    throw new Error('Rerouted wire or its terminal connections were not saved');
  }
  const movedBounds = await placedBody.boundingBox();
  await page.mouse.click(dragPoint.x + movedBounds.x - placedBounds.x,
    dragPoint.y + movedBounds.y - placedBounds.y);
  await page.keyboard.press('Delete');
  await page.waitForFunction(() => document.querySelector('#componentCount').textContent === '4');
  if (await page.locator('#wireCount').textContent() !== '4') {
    throw new Error('Deleting schematic part left a dangling wire');
  }
  await showCircuitTools(page);
  await page.locator('#exampleCircuit').selectOption('inductor');
  await page.waitForFunction(() =>
    Number(document.querySelector('#componentFlowReadout')?.dataset.selectedComponentActiveMarkers) > 0);
  await page.waitForTimeout(450);
  await page.screenshot({ path: path.join(qaDir, 'inductor-closeup.png') });
  await showCircuitTools(page);
  await page.locator('#exampleCircuit').selectOption('led');
  await page.waitForTimeout(450);
  const ledBrightness = await page.locator('#selectedLiveState .live-state-row')
    .filter({ hasText: 'Brightness' }).first().locator('strong').textContent();
  if (!(Number.parseFloat(ledBrightness) > 0)) throw new Error('Powered LED has no live brightness');
  await page.screenshot({ path: path.join(qaDir, 'led-closeup.png') });
  await showCircuitTools(page);
  await page.locator('#exampleCircuit').selectOption('motor');
  await page.waitForFunction(() => document.querySelector('.project-heading strong')
    .textContent.includes('Motor and magnetic field'));
  if (await page.locator('#componentCount').textContent() !== '5') {
    throw new Error('Motor and magnetic field example is incomplete');
  }
  await page.waitForFunction(() =>
    Number(document.querySelector('#componentFlowReadout')?.dataset.selectedComponentActiveMarkers) > 0);
  await page.waitForFunction(() => {
    const rpm = [...document.querySelectorAll('#selectedLiveState .live-state-row')]
      .find((row) => row.querySelector('span')?.textContent === 'Rpm');
    return Number.parseFloat(rpm?.querySelector('strong')?.textContent) > 0;
  });
  await page.screenshot({ path: path.join(qaDir, 'motor-field.png') });
  await showCircuitTools(page);
  await page.locator('#exampleCircuit').selectOption('arduino');
  await page.waitForFunction(() => document.querySelector('.project-heading strong')
    .textContent.toLowerCase().includes('arduino'));
  if (await page.locator('#componentCount').textContent() !== '6') {
    throw new Error('Arduino example parts missing');
  }
  await page.waitForTimeout(550);
  await page.screenshot({ path: path.join(qaDir, 'arduino-closeup.png') });
  await page.locator('#schematicTab').click();
  await page.screenshot({ path: path.join(qaDir, 'arduino-schematic.png') });
  await page.locator('#previewTab').click();
  const oneMmCount = await page.locator('#mobileElectronCount').textContent();
  const oneMmDrift = await page.locator('#electronDriftValue').textContent();
  await page.locator('#wireArea').evaluate((input) => {
    input.value = '2'; input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  if (await page.locator('#mobileElectronCount').textContent() === oneMmCount ||
    await page.locator('#electronDriftValue').textContent() === oneMmDrift) {
    throw new Error('Wire cross section did not update electron count and drift');
  }
  await previewWindow.waitForFunction(() => document.querySelector('#wireArea').value === '2');
  await page.locator('#electronDensityLayer').uncheck();
  await previewWindow.waitForFunction(() => !document.querySelector('#electronDensityLayer').checked);
  await page.locator('#electronDensityLayer').check();
  await previewWindow.waitForFunction(() => document.querySelector('#electronDensityLayer').checked);
  await page.locator('#wireArea').evaluate((input) => {
    input.value = '1'; input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await page.locator('#temperatureLayer').check();
  await page.waitForTimeout(1200);
  const hottest = Number((await page.locator('#hottestValue').textContent()).replace('°C', ''));
  if (!(hottest > 22)) throw new Error('Thermal simulation did not warm');
  await page.screenshot({ path: path.join(qaDir, 'temperature-layer.png') });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await showCircuitTools(page);
  await page.locator('#openSchemeAssistant').click();
  if (await page.locator('.scheme-prompt-examples, .scheme-prompt-example').count()) {
    throw new Error('Preset project buttons are still in Ask AI');
  }
  if (!await page.locator('#schemePrompt').evaluate((input) => document.activeElement === input)) {
    throw new Error('Ask AI did not focus the prompt field');
  }
  const aura = page.locator('#schemeAssistantDialog .scheme-ai-aura');
  const rim = page.locator('#schemeAssistantDialog .scheme-ai-rim');
  const surface = page.locator('#schemeAssistantDialog .scheme-assistant-surface');
  if (await aura.count() !== 1 || await surface.count() !== 1 ||
      await aura.getAttribute('aria-hidden') !== 'true') {
    throw new Error('Ask AI glow layer or white card is missing');
  }
  const glowStyle = await aura.evaluate((element) => ({
    pointerEvents: getComputedStyle(element).pointerEvents,
    running: element.hasAttribute('data-glow-clock'),
  }));
  if (glowStyle.pointerEvents !== 'none' || !glowStyle.running) {
    throw new Error(`Ask AI glow is not a non-interactive animation: ${JSON.stringify(glowStyle)}`);
  }
  await page.screenshot({ path: path.join(qaDir, 'ai-prompt-dialog.png') });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const angle = await rim.evaluate((element) => Number.parseFloat(getComputedStyle(element).getPropertyValue('--ai-base-angle')));
  await page.waitForFunction((initial) => Math.abs(Number.parseFloat(getComputedStyle(
    document.querySelector('#schemeAssistantDialog .scheme-ai-rim')).getPropertyValue('--ai-base-angle')) - initial) > 5, angle);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.locator('#closeSchemeAssistant').click();
  await previewWindow.close();
  if (errors.length) throw new Error(errors.join(' | '));
  console.log(JSON.stringify({ densityStatus, rendererName, palette: COMPONENT_LIST.length,
    electronInventory: true, physicalDrift: true, electronMicroscope: expectedSampleCount,
    groupedFlowMarkers: flowMarkers, componentInteriorMarkers: interiorMarkers,
    flowLensGroups: lensGlyphs,
    visibleWireMotion: true, motionMagnificationRange: '1×–2000×',
    schematicTab: true, popoutSync: true,
    placement: true, schematicEdit: true, wireRerouting: true, undoRedo: true, pause: true,
    nativeFiles: true, saveLoad: true, examples: true,
    magneticField: true, poweredLed: true, motorResponse: true,
    arduino: true, temperatureC: hottest, wireAreaControl: true,
    componentExteriors: true, modelTimeSpeed: true, signalDelayEstimate: true,
    aiPromptGlow: true, aiPromptReducedMotion: true,
    presetProjectsRemoved: true,
    screenshot: 'qa/editor-default.png' }));
} finally {
  if (visualSettingsBefore !== undefined) {
    await page.evaluate((value) => {
      if (value === null) localStorage.removeItem('electron-field-visual-settings');
      else localStorage.setItem('electron-field-visual-settings', value);
    }, visualSettingsBefore).catch(() => {});
  }
  await app.close();
}
