import assert from 'node:assert/strict';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { firstWorkspaceWindow } from './workspace-window.mjs';
import { checkAiArduino, checkCncSender, checkPcbTransfer, checkSchemeAiActivity, checkCncLayout, createCncAiFixture } from './cnc-sender-ui.mjs';
import { kicadFixture } from './pcb-native-edit.test.mjs';

export async function checkCncDesigner(app, page, profile) {
  await page.getByRole('button', { name: 'Options', exact: true }).click();
  const options = page.getByRole('dialog', { name: 'Options' });
  for (const [tab, field] of [['PCB Designer', 'Copper and pads'], ['Simulation Colors', 'Wire copper'],
    ['Schematic Colors', 'Wires']]) {
    await options.getByRole('tab', { name: tab }).click();
    const palette = options.getByRole('tabpanel', { name: tab });
    await palette.getByLabel(field, { exact: true }).fill('#964221');
    assert.equal(await palette.getByLabel(field, { exact: true }).inputValue(), '#964221');
  }
  await options.getByRole('button', { name: 'Close options' }).click();
  await page.locator('#schematicTab').click();
  assert.equal(await page.locator('.schematic-wire').first().evaluate((trace) =>
    getComputedStyle(trace).getPropertyValue('--view-schematic-wire')), '#964221');
  await page.getByRole('tab', { name: 'CNC Designer' }).click();
  const design = page.getByRole('region', { name: 'CNC design board' });
  const inspector = page.getByRole('region', { name: 'CNC design properties' });
  const plan = design.locator('svg');
  const clickAt = async (x, y) => {
    const point = await plan.evaluate((surface, { x, y }) => {
      const { x: clientX, y: clientY } = new DOMPoint(x, -y).matrixTransform(surface.getScreenCTM());
      return { x: clientX, y: clientY };
    }, { x, y });
    await page.mouse.click(point.x, point.y);
  };
  await page.getByLabel('Place shape').selectOption('rectangle');
  await clickAt(30, 30);
  await inspector.locator('select[name="operation"]').selectOption('outside');
  await inspector.getByRole('spinbutton', { name: /Cut depth/ }).fill('3');
  await inspector.getByLabel('Holding tabs').check();
  await inspector.getByRole('spinbutton', { name: /Tab count/ }).fill('3');
  await inspector.getByRole('spinbutton', { name: /Tab width/ }).fill('2');
  assert.equal(await design.locator('[data-cnc-object]').count(), 1);
  await page.getByRole('button', { name: '3D', exact: true }).click();
  await page.getByLabel('Place shape').selectOption('point');
  await design.getByLabel('3D CNC design').click();
  assert.equal(await inspector.locator('select[name="operation"]').inputValue(), 'drill');
  await page.getByRole('button', { name: '2D', exact: true }).click();
  await page.getByRole('button', { name: '＋ Text' }).click();
  await clickAt(73, 52);
  await inspector.getByLabel('Font').fill('Georgia');
  await inspector.getByLabel('Alignment').selectOption('right');
  await inspector.getByLabel('Text', { exact: true }).fill('CNC\n32');
  assert.equal(await design.locator('[data-cnc-object]').count(), 3);

  await page.getByRole('button', { name: '＋ Image' }).click();
  const converter = page.getByRole('dialog', { name: 'Convert image to SVG' });
  await converter.getByLabel('Image', { exact: true }).setInputFiles({
    name: 'art.svg', mimeType: 'image/svg+xml',
    buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect x="2" y="2" width="28" height="28" fill="#777"/><circle cx="16" cy="16" r="8" fill="#000"/></svg>'),
  });
  await converter.getByRole('spinbutton', { name: /Depth layers/ }).fill('2');
  await converter.locator('path[data-depth-fraction="0.5"]').waitFor();
  assert.equal(await converter.locator('path').count(), 2);
  const svgPath = path.join(profile, 'art-result.svg');
  await app.evaluate(({ app }, filePath) => {
    process.getBuiltinModule('node:module').createRequire(app.getAppPath() + '/package.json')('./electron/fileManager.cjs').showSaveDialog = async () => ({ canceled: false, filePath });
  }, svgPath);
  await converter.getByRole('button', { name: 'Save SVG' }).click();
  for (let retry = 0; retry < 20; retry += 1) {
    try { assert.match(readFileSync(svgPath, 'utf8'), /data-depth-fraction="0\.5"/); break; }
    catch (error) {
      if (retry === 19 || error.code !== 'ENOENT') throw error;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
  await converter.getByRole('button', { name: 'Place on board' }).click();
  await clickAt(79, 24);
  assert.equal(await design.locator('[data-cnc-object]').count(), 4);
  await inspector.locator('select[name="operation"]').selectOption('path');
  await inspector.getByRole('button', { name: 'Preview toolpath' }).click();
  await page.waitForFunction(() => document.getElementById('cncFileName').textContent === 'Citadela-CNC-Design.nc', null, { timeout: 8000 });
  const gcodePath = path.join(profile, 'design-job.nc');
  await app.evaluate(({ app }, filePath) => {
    process.getBuiltinModule('node:module').createRequire(app.getAppPath() + '/package.json')('./electron/fileManager.cjs').showSaveDialog = async () => ({ canceled: false, filePath });
  }, gcodePath);
  await page.locator('#cncExportJob').click();
  await page.waitForFunction(() => document.getElementById('statusText').textContent.includes('design-job.nc'));
  const contents = readFileSync(gcodePath, 'utf8');
  assert.match(contents, /Drill point[\s\S]+G1 Z-3/);
  assert.match(contents, /Rectangle[\s\S]+G1 Z-2\.7 F80/);

  await page.getByRole('tab', { name: 'CNC Designer' }).click();
  await inspector.getByLabel('Multi-operation job', { exact: true }).check();
  await inspector.getByRole('button', { name: 'Preview toolpath' }).click();
  await page.waitForFunction(() => document.getElementById('cncFileName').textContent.endsWith('.citadela-cnc'));
  const stages = page.getByLabel('Preview operation');
  assert.ok(await stages.locator('option').count() >= 3);
  const bundlePath = path.join(profile, 'design-job.citadela-cnc');
  await app.evaluate(({ app }, filePath) => {
    process.getBuiltinModule('node:module').createRequire(app.getAppPath() + '/package.json')('./electron/fileManager.cjs').showSaveDialog = async () => ({ canceled: false, filePath });
  }, bundlePath);
  await page.getByRole('button', { name: 'Export CNC job' }).click();
  await page.waitForFunction(() => document.getElementById('statusText').textContent.includes('design-job.citadela-cnc'));
  assert.equal(JSON.parse(readFileSync(bundlePath, 'utf8')).format, 'citadela-cnc-sequence');
  await page.getByRole('tab', { name: 'CNC Designer' }).click();
  await inspector.getByLabel('Multi-operation job', { exact: true }).uncheck();
  await page.getByRole('tab', { name: 'CNC', exact: true }).click();

  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].webContents.send('cnc:event', {
      type: 'state', connected: true, busy: false, state: 'Idle', path: 'COM4', workSystem: 'G54', settings: [],
      work: { x: 8, y: 7, z: 3 }, machine: { x: -40, y: -50, z: -5 }, feed: 420, spindle: 8500, homeId: 1, homed: true,
      workArea: { x: { min: -40, max: 160 }, y: { min: -50, max: 70 }, z: { min: -55, max: 5 } },
    });
  });
  await page.waitForFunction(() => document.getElementById('cncDroSpindle').textContent === '8500 rpm');
  assert.equal(await page.locator('#cncDro-x').textContent(), '8.000');
  assert.match(await page.locator('#cncDroMachine').textContent(), /Y -50\.000/);
  assert.match(await page.locator('#cncDroWork').textContent(), /Z 3\.000/);
  assert.equal(await page.locator('#cncDroFeed').textContent(), '420.0 mm/min');
  assert.equal(await page.locator('#cncTravelLegend').isVisible(), true);
}

export async function checkExternalPcbImport(page) {
  await page.getByRole('tab', { name: 'CNC Designer' }).click();
  await page.getByRole('button', { name: 'Import PCB' }).click();
  const modal = page.getByRole('dialog', { name: 'Import PCB for milling' });
  assert.equal(await modal.evaluate((dialog) => getComputedStyle(dialog).transitionProperty.includes('opacity')), true);
  await modal.getByLabel('PCB files').setInputFiles([
    { name: 'test-Edge_Cuts.gbr', mimeType: 'text/plain', buffer: Buffer.from(
      '%FSLAX24Y24*%%MOMM*%%ADD10C,0.05*%D10*X0Y0D02*X200000Y0D01*X200000Y170000D01*X0Y170000D01*X0Y0D01*M02*') },
    { name: 'test-F_Cu.gbr', mimeType: 'text/plain', buffer: Buffer.from(
      '%FSLAX24Y24*%%MOMM*%%ADD10C,2*%D10*X100000Y100000D03*M02*') },
  ]);
  await modal.locator('.cam-preview-copper').waitFor();
  assert.match(await modal.locator('#cncBoardImportStatus').textContent(), /20 × 17 mm/);
  await modal.getByLabel('Mirror horizontally for milling the back').check();
  page.once('dialog', (confirmation) => confirmation.accept());
  await modal.getByRole('button', { name: 'Add to CNC Designer' }).click();
  await modal.waitFor({ state: 'hidden' });
  assert.match(await page.locator('#cncDesignStatus').textContent(), /PCB imported/);
  await page.locator('#cncDesignPcbPreview').click();
  await page.waitForFunction(() => document.querySelector('.stage').dataset.view === 'cnc');
  assert.match(await page.locator('#cncJobNotice').textContent(), /PCB isolation · 0\.\d{3} mm cutting width/);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.getByRole('tab', { name: 'PCB', exact: true }).click();
  assert.equal(await page.locator('#pcbViewport').evaluate((view) => getComputedStyle(view).animationName), 'citadela-panel-in');
  await page.emulateMedia({ reducedMotion: null });
}

export async function checkEditablePcbAndTutorials(app, page, profile) {
  await page.getByRole('tab', { name: 'Schematic', exact: true }).click();
  const pin = page.locator('.schematic-pin-hit[data-component-id="R1"][data-pin="a"]');
  if (await pin.count()) {
    await pin.hover({ force: true });
    await page.getByRole('tooltip', { name: 'Terminal A (A)' }).waitFor();
  }
  await page.getByRole('button', { name: 'Tutorials', exact: true }).click();
  const tutorials = page.getByRole('dialog', { name: 'Tutorials' });
  await tutorials.getByRole('tab', { name: 'Circuit parts', exact: true }).click();
  await tutorials.getByLabel('Find a component').fill('N-channel');
  await tutorials.getByRole('button', { name: 'N-channel MOSFET' }).click();
  const graph = tutorials.locator('#tutorialGraphPath');
  await graph.waitFor({ state: 'attached' });
  assert.match(await graph.getAttribute('d'), /^M/);
  await tutorials.getByRole('slider', { name: 'Gate drive' }).fill('5');
  await page.waitForFunction(() => document.getElementById('tutorialReadings').textContent.includes('Channel enabled'));
  await tutorials.locator('.schematic-signal-pulse.is-active').first().waitFor();
  await tutorials.getByLabel('Signal pulses').uncheck();
  assert.equal(await tutorials.locator('.schematic-signal-pulse.is-active').count(), 0);
  await tutorials.getByText('Pin names').click();
  await tutorials.getByText('Gate (G)', { exact: true }).waitFor();
  await tutorials.getByRole('button', { name: 'Close tutorials' }).click();
  await tutorials.waitFor({ state: 'hidden' });

  await page.locator('#pcbTab').click();
  await page.locator('#pcbImport').click();
  const dialog = page.getByRole('dialog', { name: 'Open editable PCB' });
  await dialog.getByLabel('PCB files').setInputFiles({
    name: 'test.kicad_pcb', mimeType: 'text/plain', buffer: Buffer.from(kicadFixture),
  });
  await dialog.locator('.cam-preview-copper').waitFor();
  await dialog.getByRole('button', { name: 'Open in PCB editor' }).click();
  await dialog.waitFor({ state: 'hidden' });
  const pcb = page.locator('#pcbViewport');
  assert.equal(await pcb.locator('.pcb-footprint').count(), 2);
  assert.equal(await pcb.locator('.pcb-trace-group').count(), 3);
  await page.getByRole('tab', { name: 'Properties', exact: true }).click();
  await pcb.locator('.pcb-footprint[data-component-id="PCB-1"] .pcb-pad').click();
  const inspector = page.locator('#inspector');
  assert.match(await inspector.textContent(), /U1 · 1 pads/);
  await inspector.getByLabel('X (mm)', { exact: true }).fill('8');
  await inspector.getByLabel('X (mm)', { exact: true }).press('Tab');
  await page.waitForFunction(() => document.querySelector('#pcbViewport [data-trace-id="T1"] .pcb-trace').getAttribute('points').startsWith('8,6'));
  await page.locator('#pcbViewport [data-trace-id="T1"] .pcb-trace-hit').click({ force: true });
  await inspector.getByLabel('Width (mm)', { exact: true }).fill('.31');
  await inspector.getByLabel('Width (mm)', { exact: true }).press('Tab');
  await page.waitForFunction(() => document.querySelector('#pcbViewport [data-trace-id="T1"] .pcb-trace').getAttribute('stroke-width') === '0.31');
  const file = path.join(profile, 'imported-board.json');
  await app.evaluate(({ app }, filePath) => { process.getBuiltinModule('node:module').createRequire(app.getAppPath() + '/package.json')('./electron/fileManager.cjs').showSaveDialog = async () => ({ canceled: false, filePath }); }, file);
  await page.locator('#saveCircuit').click();
  await page.waitForFunction(() => document.getElementById('statusText').textContent.includes('imported-board.json'));
  const saved = readFileSync(file);
  await page.locator('#loadFile').setInputFiles({ name: 'imported-board.json', mimeType: 'application/json', buffer: saved });
  assert.equal(await pcb.locator('.pcb-footprint').count(), 2);
  await page.getByRole('tab', { name: 'CNC Manufacturing' }).click();
  page.once('dialog', (confirmation) => confirmation.accept());
  await page.getByRole('button', { name: 'Open in CNC Designer' }).click();
  await page.waitForFunction(() => document.querySelector('.stage').dataset.view === 'designer');
  await page.getByText('Object browser', { exact: true }).click();
  await page.getByText('PCB parts by net', { exact: true }).click();
  await page.getByText(/^SIGNAL ·/).click();
  await page.getByLabel(/^Group Trace T1/).check();
  await page.getByLabel(/^Group Via V1/).check();
  await page.getByLabel('Group name', { exact: true }).fill('Trace and via');
  await page.getByRole('button', { name: 'Group checked objects' }).click();
  await page.getByLabel('Show selection only').check();
  assert.equal(await page.locator('#cncDesignPlan [data-cnc-object]').count(), 2);
  assert.equal(await page.locator('#cncDesignPlan [data-cnc-object="pcb:via:V1"]').count(), 1);
  await page.getByLabel('Show selection only').uncheck();
  await page.getByRole('button', { name: 'Preview PCB isolation', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.stage').dataset.view === 'cnc');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const executable = process.argv[2];
  const profile = await mkdtemp(path.join(os.tmpdir(), 'citadela-designer-check-'));
  const ai = await createCncAiFixture();
  let app;
  try {
    app = await electron.launch({
      executablePath: path.resolve(executable || 'node_modules/electron/dist/electron.exe'),
      args: [...(executable ? [] : ['.']), `--user-data-dir=${profile}`],
      env: { ...process.env, CITADELA_LOCAL_AI_PORT: ai.port },
    });
    const page = await firstWorkspaceWindow(app);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await checkCncDesigner(app, page, profile);
    await checkCncSender(page, app, profile);
    await checkPcbTransfer(page);
    await checkExternalPcbImport(page);
    await checkEditablePcbAndTutorials(app, page, profile);
    await checkSchemeAiActivity(page);
    await checkCncLayout(page);
    await checkAiArduino(page);
    assert.deepEqual(errors, []);
    console.log('CNC design, artwork export, visualizer colors and digital readout passed.');
  } finally {
    try { await app?.close(); }
    finally { await ai.close(); await rm(profile, { recursive: true, force: true, maxRetries: 5 }); }
  }
}
