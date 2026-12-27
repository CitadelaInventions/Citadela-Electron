import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { _electron as electron } from 'playwright-core';
import { firstWorkspaceWindow } from './workspace-window.mjs';
import { readProject, writeProject } from '../src/projectStudio.js';

const root = path.resolve(import.meta.dirname, '..');
const profile = await mkdtemp(path.join(os.tmpdir(), 'ct-studio-'));
const executable = process.argv[2];
let app;
let contra;
let shapeServer, shapeRequests = 0;
const testShapeModel = 'qwen3.5:9b-q3_K_M';
async function localShapeFixture() {
  shapeServer = createServer((request, response) => {
    response.setHeader('content-type', 'application/json');
    if (request.url === '/api/tags') return response.end(JSON.stringify({ models: [{ name: testShapeModel, size: 4700000000 }] }));
    if (request.url !== '/api/chat') { response.statusCode = 404; return response.end('{}'); }
    request.resume();
    request.on('end', () => {
      const shape = ++shapeRequests === 1 ? 'missing primitive' : 'Rounded box';
      response.end(JSON.stringify({ message: { content: JSON.stringify({
        solids: [{ op: 'primitive', shape, size: [20, 10, 4], pos: [25, 5, 0] }],
      }) } }));
    });
  });
  await new Promise((resolve) => shapeServer.listen(0, '127.0.0.1', resolve));
  return String(shapeServer.address().port);
}
async function fixture(python) {
  contra = spawn(python, [path.join(root, 'tools', 'contra_test.py'), '--fixture', path.join(profile, 'contra-test.sqlite3')],
    { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  return new Promise((resolve, reject) => {
    contra.once('error', reject);
    contra.once('exit', (code) => reject(new Error(`The Contra fixture exited with code ${code}`)));
    contra.stdout.once('data', (data) => resolve(String(Number(data.toString().trim()))));
  });
}
try {
  const port = process.env.CITADELA_TEST_PYTHON ? await fixture(process.env.CITADELA_TEST_PYTHON) : '';
  const shapePort = process.env.CITADELA_TEST_SHAPE_AI ? '' : await localShapeFixture();
  app = await electron.launch({
    executablePath: executable ?? path.join(root, 'node_modules/electron/dist/electron.exe'),
    args: [...(executable ? [] : ['.']), `--user-data-dir=${profile}`], cwd: root,
    env: { ...process.env, ...(port && { CITADELA_CONTRA_PORT: port }), ...(shapePort && { CITADELA_LOCAL_AI_PORT: shapePort }) },
  });
  if (!app.windows().length) await app.waitForEvent('window', { timeout: 1500 }).catch(() => {});
  const loading = await app.evaluate(({ BrowserWindow, screen }) => {
    const first = BrowserWindow.getAllWindows()[0];
    if (!first) return null;
    return { bounds: first.getBounds(), target: screen.getDisplayMatching(first.getBounds()).workArea };
  });
  assert.ok(loading && loading.bounds.width <= 690 && loading.bounds.height <= 415, 'Startup should begin with a small splash window.');
  assert.ok(Math.abs((loading.bounds.x - loading.target.x) * 2 + loading.bounds.width - loading.target.width) <= 2);
  const page = await firstWorkspaceWindow(app);
  await page.waitForFunction(() => document.body?.dataset.startup === 'ready');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  assert.equal(await page.locator('.view-tabs-group').evaluate((node) => getComputedStyle(node).flexWrap), 'nowrap');
  assert.equal(await page.locator('.view-tabs-group .workspace-icon').count(), 13);
  assert.equal(await page.locator('#moreViews').count(), 0);
  assert.equal(await page.locator('#modelTab .view-tab-label').evaluate((label) => getComputedStyle(label).maxInlineSize), '0px');
  await page.locator('#modelTab').hover();
  await page.waitForFunction(() => parseFloat(getComputedStyle(document.querySelector('#modelTab .view-tab-label')).maxInlineSize) > 25);
  await page.locator('#openTutorials').hover();
  assert.ok(await page.locator('#modelTab .view-tab-label').evaluate((label) => getComputedStyle(label).transitionDelay.includes('0.1s')));
  await page.waitForFunction(() => getComputedStyle(document.querySelector('#modelTab .view-tab-label')).maxInlineSize === '0px');
  assert.equal(await page.locator('#modelTab .view-tab-label').evaluate((label) => getComputedStyle(label).transitionDelay.split(', ').every((delay) => delay === '0.1s')), true);
  await page.locator('#schematicTab').click();
  const panelButtons = page.locator('#workspacePanelControls button');
  const workspace = page.locator('.workspace');
  const beforeCollapse = await page.locator('.editor-panel').boundingBox();
  await panelButtons.first().click();
  await panelButtons.last().click();
  assert.ok(await page.locator('#workspaceProperties').evaluate((panel) => panel.inert));
  await page.waitForFunction(() => /^0px .* 0px$/.test(getComputedStyle(document.querySelector('.workspace')).gridTemplateColumns));
  assert.ok((await page.locator('.editor-panel').boundingBox()).width > beforeCollapse.width + 350);
  await panelButtons.first().click();
  await panelButtons.last().click();
  await workspace.locator('#workspaceProperties').waitFor();
  await page.locator('#saveCircuit').click();
  const picker = page.locator('.citadela-file-manager');
  await picker.getByLabel('Folder path').fill(profile);
  await picker.getByRole('button', { name: 'Go', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('.citadela-file-manager [data-accept]').disabled);
  await picker.getByLabel('File name').fill('qa-circuit');
  await picker.getByRole('button', { name: 'Save', exact: true }).click();
  await picker.waitFor({ state: 'hidden' });
  assert.ok(JSON.parse(await readFile(path.join(profile, 'qa-circuit.json'), 'utf8')).components.length > 0);
  await page.locator('#loadCircuit').click();
  await picker.getByRole('button', { name: 'qa-circuit.json', exact: true }).dblclick();
  await picker.waitFor({ state: 'hidden' });
  await page.locator('#pcbTab').click();
  await page.locator('#pcbCompactAutomagic').click();
  await page.waitForFunction(() => document.getElementById('pcbRouteHint').textContent.includes('Board fitted'));
  assert.equal(await page.locator('#pcbAirwireCount').textContent(), '0');
  await page.locator('#cncTab').click();
  const machine = page.locator('#cncMachineModel');
  assert.equal(await machine.getAttribute('aria-pressed'), 'true');
  const anchor = page.locator('#cncAnchorY');
  assert.equal(await anchor.getAttribute('aria-pressed'), 'true');
  await anchor.click();
  assert.equal(await anchor.getAttribute('aria-pressed'), 'false');
  await machine.click();
  assert.equal(await machine.getAttribute('aria-pressed'), 'false');
  assert.ok(await anchor.isDisabled());
  await page.getByRole('tab', { name: 'Mechanical', exact: true }).click();
  const top = page.locator('#contextToolbar');
  assert.equal(await page.locator('#openSchemeAssistant').isVisible(), false);
  assert.ok(await page.locator('.gear-contact-stress').count() >= 2);
  await page.getByRole('button', { name: '3D preview', exact: true }).click();
  const gearCanvas = page.locator('#mechanicalViewport .gear-3d-host canvas');
  const fixedCamera = await gearCanvas.screenshot();
  await gearCanvas.press('ArrowRight');
  await page.waitForTimeout(300);
  assert.ok(!fixedCamera.equals(await gearCanvas.screenshot()), 'Arrow keys orbit the rendered gear.');
  await page.getByRole('button', { name: '2D layout' }).click();
  await top.getByRole('button', { name: /Mesh with selected/ }).click();
  assert.equal(await page.locator('#mechanicalViewport [data-gear]').count(), 3);
  const gear = page.locator('#mechanicalViewport [data-gear]').first();
  const before = await gear.getAttribute('transform');
  const bounds = await gear.boundingBox();
  await page.mouse.move(bounds.x + bounds.width * .64, bounds.y + bounds.height * .44);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width * .58, bounds.y + bounds.height * .72, { steps: 4 });
  await page.mouse.up();
  assert.notEqual(await gear.getAttribute('transform'), before);
  const rotated = await gear.getAttribute('transform');
  await page.mouse.move(bounds.x + bounds.width * .64, bounds.y + bounds.height * .44);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(bounds.x + bounds.width * .72, bounds.y + bounds.height * .52, { steps: 4 });
  await page.mouse.up({ button: 'right' });
  const moved = await gear.getAttribute('transform');
  assert.notEqual(moved, rotated);
  assert.equal(moved.split('rotate')[1], rotated.split('rotate')[1]);
  const teeth = page.locator('#mechanicalViewport [name="teeth"]');
  const former = Number(await teeth.inputValue());
  await gear.locator('polygon').dispatchEvent('wheel', { deltaY: -120, bubbles: true, cancelable: true });
  assert.equal(Number(await teeth.inputValue()), former + 1);
  await top.getByRole('button', { name: /Send gears to CNC/ }).click();
  assert.equal(await page.locator('.stage').getAttribute('data-view'), 'designer');
  assert.match(await page.locator('#cncDesignStatus').textContent(), /gear profiles added at 1:1/);
  assert.ok(await top.getByRole('button', { name: /Preview toolpath/ }).isVisible());
  await page.locator('#plotterTab').click();
  const plotter = page.locator('#plotterViewport');
  await plotter.getByRole('button', { name: 'Use current schematic' }).click();
  assert.ok(await plotter.locator('.plotter-ink').count() > 5);
  await plotter.getByRole('button', { name: 'Preview in CNC' }).click();
  assert.equal(await page.locator('.stage').getAttribute('data-view'), 'cnc');
  await page.locator('#engineeringTab').click();
  const engineering = page.locator('#engineeringViewport');
  await engineering.locator('.engineering-solid canvas').waitFor();
  await page.waitForFunction(() => document.querySelector('.engineering-status').textContent.includes('exact solid bodies'));
  assert.equal(await engineering.locator('.engineering-feature[data-error]').count(), 0);
  const originalMass = await engineering.locator('.engineering-mass').textContent();
  await engineering.locator('.engineering-parameters summary').click();
  await engineering.getByLabel('Configuration', { exact: true }).selectOption('Wide');
  await page.waitForFunction((previous) => document.querySelector('.engineering-mass').textContent !== previous, originalMass);
  await engineering.getByRole('button', { name: 'Draw outline', exact: true }).click();
  const plan = await engineering.locator('.engineering-plan').boundingBox();
  await page.mouse.move(plan.x + plan.width * .42, plan.y + plan.height * .42);
  await page.mouse.down();
  await page.mouse.move(plan.x + plan.width * .58, plan.y + plan.height * .57, { steps: 4 });
  await page.mouse.up();
  assert.equal(await engineering.locator('.engineering-feature').count(), 9);
  await engineering.getByRole('button', { name: 'Make solid', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.engineering-status').textContent.includes('exact solid bodies'));
  assert.equal(await engineering.locator('.engineering-feature[data-error]').count(), 0);
  assert.equal(await engineering.locator('.engineering-feature').count(), 10);
  const engineeringCanvas = engineering.locator('.engineering-solid canvas');
  const cad = await engineeringCanvas.boundingBox();
  let face;
  for (const [x, y] of [[.5,.5],[.47,.52],[.54,.56],[.48,.46]]) {
    const point = [cad.x + cad.width * x, cad.y + cad.height * y];
    await page.mouse.move(...point);
    if (await engineeringCanvas.evaluate((canvas) => canvas.style.cursor === 'grab')) { face = point; break; }
  }
  assert.ok(face, 'A visible planar face should highlight in normal editing mode.');
  await page.mouse.down(); await page.mouse.move(face[0], face[1] - 25, { steps: 4 });
  assert.match(await engineering.locator('.engineering-status').textContent(), /Face offset/);
  await page.mouse.up();
  await page.waitForFunction(() => document.querySelector('.engineering-status').textContent.includes('exact solid bodies'));
  assert.equal(await engineering.locator('.engineering-feature').count(), 11);
  await page.locator('#modelTab').click();
  const model = page.locator('#modelViewport');
  async function placeBox(x) {
    await model.getByRole('button', { name: /Shape catalog/ }).click();
    assert.ok(await model.locator('.solid-catalog-card canvas').count() >= 24);
    await model.getByRole('button', { name: 'Box', exact: true }).click();
    const stage = model.locator('.studio-canvas');
    const bounds = await stage.boundingBox();
    await page.mouse.move(bounds.x + bounds.width * x, bounds.y + bounds.height * .62);
    await page.mouse.click(bounds.x + bounds.width * x, bounds.y + bounds.height * .62);
  }
  await placeBox(.46);
  await placeBox(.50);
  await model.getByLabel('Second body').selectOption({ index: 1 });
  await model.getByRole('button', { name: 'Union', exact: true }).click();
  const bodies = model.locator('select[name="body"]');
  assert.match(await bodies.evaluate((select) => select.selectedOptions[0]?.textContent || ''), /Union/,
    await model.locator('output.studio-readout').textContent());
  await model.getByRole('button', { name: 'Separate', exact: true }).click();
  assert.equal(await bodies.locator('option').count(), 3);
  await model.getByRole('button', { name: 'Surface textures' }).click();
  assert.equal(await page.locator('.surface-catalog button[data-texture]').count(), 101);
  await page.locator('.surface-catalog [data-texture="wood-1"]').click();
  assert.match(await model.locator('[data-model=textures]').textContent(), /Oak/);
  const triangles = model.locator('[data-mesh-triangles]');
  assert.equal((await triangles.textContent()).replace(/\D/g, ''), '12');
  const detail = model.getByLabel('Shape detail', { exact: true });
  const detailSlider = detail.locator('..').getByRole('slider');
  await detailSlider.fill('56');
  assert.equal(await detail.inputValue(), '56');
  await detail.fill('48'); await detail.press('Tab');
  assert.equal(await detailSlider.inputValue(), '48');
  await page.waitForFunction(() => Number(document.querySelector('[data-mesh-triangles]').textContent.replace(/\D/g, '')) > 12);
  await model.getByRole('tab', { name: 'Vertices', exact: true }).click();
  await model.locator('select[name="vertex"]').selectOption({ index: 1 });
  const corner = model.locator('[data-vertex="0"]');
  await corner.fill('.73'); await corner.press('Tab');
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('citadela-solid-studio-v1')).bodies
    .some((body) => body.vertices?.some((point) => point[1] === .73)));
  await model.getByRole('tab', { name: 'Objects', exact: true }).click();
  await placeBox(.65);
  const modelingCanvas = model.locator('.studio-canvas').first(), frame = await modelingCanvas.boundingBox();
  const at = (x, y) => [frame.x + frame.width * x, frame.y + frame.height * y];
  const selectedCount = model.locator('.model-selection-count');
  await page.mouse.move(...at(.24, .26));
  await page.keyboard.down('Tab'); await page.mouse.down();
  await page.mouse.move(...at(.74, .82), { steps: 6 });
  assert.ok(await model.locator('.model-selection-box').isVisible());
  await page.mouse.up(); await page.keyboard.up('Tab');
  assert.equal(await selectedCount.textContent(), '3 selected');
  await page.keyboard.down('Control'); await page.mouse.click(...at(.65, .60)); await page.keyboard.up('Control');
  assert.equal(await selectedCount.textContent(), '2 selected');
  await page.keyboard.down('Control'); await page.mouse.click(...at(.65, .60)); await page.keyboard.up('Control');
  assert.equal(await selectedCount.textContent(), '3 selected');
  await model.getByRole('button', { name: 'Union', exact: true }).click();
  assert.equal(await bodies.locator('option').count(), 2);
  await model.getByRole('button', { name: 'Separate', exact: true }).click();
  assert.equal(await bodies.locator('option').count(), 4);
  await page.locator('#aeroTab').click();
  const aero = page.locator('#aeroViewport');
  await aero.getByLabel('Humidity (%)', { exact: true }).fill('80');
  await page.waitForFunction(() => document.querySelector('#aeroViewport .studio-readout').textContent.includes('80% RH') &&
    document.querySelector('#aeroViewport .studio-readout').textContent.includes('Estimated drag'));
  await top.getByRole('slider', { name: /Particles/ }).fill('6000');
  await page.waitForFunction(() => document.querySelector('[data-particle-count]').textContent.replace(/\D/g, '') === '6000');
  const tunnel = aero.locator('canvas');
  const firstFrame = await tunnel.screenshot();
  assert.ok(!firstFrame.equals(await tunnel.screenshot()), 'Air tracers should move across the rendered viewport.');
  await aero.getByLabel('Airspeed (m/s)', { exact: true }).fill('0');
  await page.waitForFunction(() => document.querySelector('#aeroViewport .studio-readout').textContent.startsWith('0.0 m/s'));
  const still = await tunnel.screenshot();
  const air = await tunnel.boundingBox();
  await page.mouse.click(air.x + air.width * .50, air.y + air.height * .48);
  assert.match(await aero.locator('[data-wind-shot]').textContent(), /Particle ray fired · yaw -?\d+° · pitch -?\d+°/);
  await page.waitForTimeout(140);
  assert.ok(!still.equals(await tunnel.screenshot()), 'Firing should draw a burst even with zero background airflow.');
  const particleRay = aero.getByRole('switch', { name: 'Particle Ray' });
  await particleRay.uncheck();
  await page.mouse.click(air.x + air.width * .50, air.y + air.height * .48);
  assert.equal(await aero.locator('[data-wind-shot]').textContent(), 'Particle Ray is off.');
  await particleRay.check();
  await aero.getByRole('button', { name: 'Pause particles', exact: true }).click();
  assert.equal(await aero.getByRole('button', { name: 'Resume particles', exact: true }).getAttribute('aria-pressed'), 'true');
  await aero.getByRole('button', { name: 'Resume particles', exact: true }).click();
  await page.locator('#modelTab').click();
  await model.getByRole('button', { name: 'AI Shape Builder' }).click();
  const shapeBuilder = page.locator('.model-ai-dialog');
  await shapeBuilder.locator('[name=shape-ai-model]').selectOption({ label: process.env.CITADELA_TEST_SHAPE_AI || testShapeModel });
  await shapeBuilder.locator('[name=shape-prompt]').fill('Make a 35 by 24 mm flat plate, 4 mm high, with two circular through holes 5 mm in diameter, one at each end.');
  const generate = shapeBuilder.getByRole('button', { name: 'Generate program' });
  await generate.click();
  await page.waitForFunction(() => !document.querySelector('[data-shape-action=generate]').disabled, null, { timeout: 245000 });
  assert.ok(await shapeBuilder.getByRole('button', { name: 'Add to workspace' }).isEnabled(),
    await shapeBuilder.locator('output').textContent());
  if (shapeServer) assert.equal(shapeRequests, 2, 'The broken draft should be corrected automatically.');
  await shapeBuilder.getByRole('button', { name: 'Add to workspace' }).click();
  await shapeBuilder.waitFor({ state: 'hidden' });
  if (process.env.CITADELA_TEST_SHAPE_AI) console.log('The local model generated a validated shape program and added it to the workspace.');
  await page.locator('#aeroTab').press('Enter');
  await page.locator('#openTutorials').click();
  const tutorials = page.getByRole('dialog', { name: 'Tutorials' });
  assert.equal(await tutorials.getByRole('tab', { name: 'Aerodynamics', exact: true }).getAttribute('aria-selected'), 'true');
  for (const workspace of ['Schematic', 'PCB', 'IDE', 'CNC Designer', 'CNC', 'Optical Inspection', 'Plotter Scribble', 'Mechanical', 'Engineering', '3D Modeling', 'Aerodynamics', 'Project', '3D View']) {
    await tutorials.getByRole('tab', { name: workspace, exact: true }).click();
    assert.ok(await tutorials.locator('.lesson-demo-target').isVisible());
    assert.ok(await tutorials.locator('.lesson-steps button').count() >= 4);
    const previousDemo = await tutorials.locator('.lesson-picture').innerHTML();
    await tutorials.getByRole('button', { name: 'Next step' }).click();
    assert.notEqual(await tutorials.locator('.lesson-picture').innerHTML(), previousDemo);
  }
  await tutorials.getByRole('tab', { name: 'Circuit parts' }).click();
  const library = tutorials.locator('.tutorial-library');
  const offscreen = library.locator('button').nth(35);
  await offscreen.scrollIntoViewIfNeeded();
  const oldScroll = await library.evaluate((element) => element.scrollTop);
  await offscreen.click();
  assert.equal(await library.evaluate((element) => element.scrollTop), oldScroll);
  await tutorials.getByRole('button', { name: 'Close tutorials' }).click();
  await page.locator('#ideTab').click();
  assert.ok(await top.getByRole('combobox', { name: 'IDE toolbar · Board', exact: true }).isVisible());
  await page.getByLabel('Sketch language').selectOption('python');
  assert.match(await page.locator('#ideSource .cm-content').textContent(), /from time import sleep/);
  await writeFile(path.join(profile, 'debug.py'), 'print("Project test")');
  await page.locator('#ideOpen').click();
  await picker.getByRole('button', { name: 'debug.py', exact: true }).dblclick();
  await picker.waitFor({ state: 'hidden' });
  await page.waitForFunction(() => document.querySelector('#ideSource .cm-content').textContent.includes('Project test'));
  await page.locator('#projectTab').click();
  await page.locator('#projectAttachments').setInputFiles({ name: 'Front.gbr', mimeType: 'text/plain', buffer: Buffer.from('Gerber test') });
  await page.getByRole('button', { name: 'attachments/Front.gbr', exact: true }).waitFor();
  await page.getByRole('button', { name: 'ide/main.py', exact: true }).waitFor();
  await page.getByRole('button', { name: 'engineering/model.cieng', exact: true }).waitFor();
  await page.getByRole('button', { name: 'plotter/paper.json', exact: true }).waitFor();
  if (port) {
    const project = page.locator('#projectViewport');
    const accounts = page.getByRole('dialog', { name: 'Accounts' });
    assert.equal(await project.getByLabel('Server address').count(), 0);
    const createAccount = async (account) => {
      await page.locator('#accountsButton').click();
      await accounts.getByText('Local host connected').waitFor();
      if (await accounts.getByRole('button', { name: 'Sign out' }).isVisible()) {
        await accounts.getByRole('button', { name: 'Sign out' }).click();
        await accounts.getByText('Signed out.').waitFor();
      }
      await accounts.getByLabel('Account', { exact: true }).fill(account);
      await accounts.getByLabel('Password', { exact: true }).fill('test-password-only');
      await accounts.getByRole('button', { name: 'Create account' }).click();
      await accounts.getByText(account, { exact: true }).waitFor();
      await accounts.getByRole('button', { name: 'Close', exact: true }).click();
      await project.getByText(`Signed in as ${account}`, { exact: true }).waitFor();
    };
    await createAccount('alice');
    await project.getByRole('button', { name: 'Share new project' }).click();
    await page.waitForFunction(() => document.querySelector('#projectViewport output').textContent.includes('revision 1'));
    await createAccount('bob');
    await page.evaluate(() => { window.confirm = () => true; });
    await project.getByRole('button', { name: 'Join project' }).click();
    await page.waitForFunction(() => document.querySelector('#projectViewport output').textContent.includes('revision 1'));
    await project.getByRole('button', { name: 'Push revision' }).click();
    await page.waitForFunction(() => document.querySelector('#projectViewport output').textContent.includes('revision 2'));
  }
  assert.deepEqual(errors, []);
  const packed = readProject(writeProject('Studio test', { 'ide/main.py': 'print(1)' }));
  assert.equal(packed.title, 'Studio test');
  console.log('Centered splash, icon tabs, both gear mouse controls, previewed solids, vertices, wind tracers, Python and Contra Accounts passed.');
} finally {
  await app?.close();
  if (shapeServer) await new Promise((resolve) => shapeServer.close(resolve));
  if (contra) {
    const exit = new Promise((resolve) => contra.once('exit', resolve));
    if (contra.exitCode === null && contra.kill()) await exit;
  }
  await rm(profile, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
}
