import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { _electron as electron } from 'playwright-core';
import { createExampleCircuit } from '../src/examples.js';
import { firstWorkspaceWindow } from './workspace-window.mjs';

const root = path.resolve(import.meta.dirname, '..'), executable = process.argv[2];
const profile = await mkdtemp(path.join(os.tmpdir(), 'ct-project-builder-'));
const alias = 'citadela-project-builder:18b';
const { components, wires } = createExampleCircuit('led').document;
const sequence = [
  { action: 'catalog', queries: ['resistor', 'voltage source', 'led'] },
  { action: 'planning', tasks: [{ id: 'check-led', title: 'Verify the LED board', tab: 'schematic' }] },
  { action: 'schematic', components: [{ ...components[0], type: 'not_a_component' }, ...components.slice(1)], wires },
  { action: 'schematic', components, wires },
  { action: 'circuit_check' },
  { action: 'firmware', code: 'void setup() { pinMode(13, OUTPUT); }\nvoid loop() { digitalWrite(13, HIGH); }' },
  { action: 'pcb', compact: false },
  { action: 'model', solids: [{ op: 'primitive', shape: 'Box', size: [40, 4, 25], pos: [0, 3, 0] }] },
  { action: 'engineering', features: [
    { id: 'panel-profile', kind: 'sketch', input: { shape: 'rectangle', width: '40', height: '25' } },
    { id: 'panel', kind: 'extrude', input: { sketch: 'panel-profile', depth: '4' } },
  ] },
  { action: 'assembly', parts: [{ source: 'engineering', ref: 'panel', anchored: true }, { source: 'pcb', ref: 'board', position: [0, 30, 0] }] },
  { action: 'assembly_check' },
  { action: 'chat', room: 'planning', text: 'Circuit and casing are ready for review.' },
  { action: 'finish', summary: 'Draft ready for review.' },
  { action: 'documentation', sections: [{ title: 'Revision from local memory', text: 'The existing circuit and casing are preserved.' }] },
  { action: 'finish', summary: 'Revision ready for review.' },
];
let next = 0, sawMemory = false, repairFeedback = false;
const fixture = createServer(async (request, response) => {
  if (request.url === '/api/tags') return response.end(JSON.stringify({ models: [{ name: alias, size: 12_000_000_000 }] }));
  if (request.url !== '/api/chat') { response.statusCode = 404; return response.end(); }
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const incoming = JSON.parse(Buffer.concat(chunks).toString());
  if (incoming.model !== alias || !incoming.stream) { response.statusCode = 400; return response.end(JSON.stringify({ error: 'Unexpected model or mode.' })); }
  const { memory, previousResult } = JSON.parse(incoming.messages.at(-1).content);
  sawMemory ||= memory.some(({ goal }) => goal === 'Build an LED project and casing.');
  repairFeedback ||= previousResult.includes('Unknown component type');
  const command = sequence[next++] ?? { action: 'finish', summary: 'Unexpected call after completed workflow.' };
  const content = JSON.stringify(command);
  response.setHeader('content-type', 'application/x-ndjson');
  response.write(JSON.stringify({ message: { content: content.slice(0, 10) }, done: false }) + '\n');
  response.end(JSON.stringify({ message: { content: content.slice(10) }, done: true }) + '\n');
});
await new Promise((resolve) => fixture.listen(0, '127.0.0.1', resolve));
let app;
try {
  app = await electron.launch({
    executablePath: executable ?? path.join(root, 'node_modules/electron/dist/electron.exe'),
    args: [...(executable ? [] : ['.']), '--user-data-dir=' + profile], cwd: root,
    env: { ...process.env, CITADELA_LOCAL_AI_PORT: String(fixture.address().port) },
  });
  const page = await firstWorkspaceWindow(app);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.waitForFunction(() => document.body.dataset.startup === 'ready');
  const builderButton = page.getByRole('button', { name: 'AI Project Builder', exact: true });
  await builderButton.click();
  const builder = page.getByRole('dialog', { name: 'AI Project Builder' });
  await builder.getByRole('status').filter({ hasText: 'Local Project Builder model is ready.' }).waitFor();
  const alignedGlow = await builder.evaluate((dialog) => {
    const surface = dialog.querySelector('.builder-shell'), rim = dialog.querySelector('.scheme-ai-rim');
    const aura = dialog.querySelector('.scheme-ai-aura'), pane = surface.getBoundingClientRect();
    return [rim, aura].every((layer) => {
      const style = getComputedStyle(layer);
      return parseFloat(style.borderTopLeftRadius) === parseFloat(getComputedStyle(surface).borderTopLeftRadius) - parseFloat(style.top)
        && Math.abs(layer.getBoundingClientRect().width - pane.width + parseFloat(style.left) + parseFloat(style.right)) < 1;
    });
  });
  assert.ok(alignedGlow, 'Both animated glow layers follow the dialog surface and corner radius.');
  await builder.getByRole('button', { name: 'Command guide', exact: true }).click();
  const guide = builder.getByRole('region', { name: 'Workbench command guide' });
  assert.ok((await guide.textContent()).includes('circuit_module'));
  await guide.getByRole('combobox', { name: 'Workspace' }).selectOption('engineering');
  await guide.getByRole('cell', { name: 'enclosure', exact: true }).waitFor();
  await guide.getByRole('combobox', { name: 'Feature' }).selectOption('forceback');
  await guide.getByRole('cell', { name: 'forceback', exact: true }).waitFor();
  await builder.getByRole('button', { name: 'Command guide', exact: true }).click();
  await builder.getByRole('checkbox', { name: 'Review and refine' }).uncheck();
  await builder.getByRole('textbox', { name: 'Project goal or revision' }).fill('Build an LED project and casing.');
  await builder.getByRole('button', { name: 'Start building' }).click();
  await builder.getByRole('status').filter({ hasText: 'Draft ready for review.' }).waitFor({ timeout: 90000 });
  const progress = builder.getByRole('region', { name: 'Project Builder progress' });
  assert.ok(repairFeedback, 'A failed command returns its diagnostic to the model.');
  for (const reading of [/Validated .* parts/, /Circuit solver converged/, /Arduino sketch compiled/, /PCB .* traces/, /previewed 3D solids/, /exact Engineering solids/, /Assembled 2 parts/, /Simulated 0.50 s/]) {
    assert.ok((await progress.textContent()).match(reading), await progress.textContent());
  }
  const select = builder.getByRole('combobox', { name: 'Preview workspace', exact: true });
  await select.selectOption('schematic');
  await builder.locator('.builder-preview .schematic-svg').waitFor();
  await select.selectOption('pcb');
  await builder.getByRole('img', { name: 'Draft pcb' }).waitFor();
  await page.waitForFunction(() => document.querySelector('.builder-preview img')?.naturalWidth > 0);
  await select.selectOption('model');
  await builder.getByLabel('Interactive draft solid preview').waitFor();
  await select.selectOption('assembly');
  await builder.getByRole('img', { name: 'Assembly placement and joint map' }).waitFor();
  await select.selectOption('chat');
  await builder.getByRole('button', { name: 'Post to room' }).waitFor();
  await builder.getByRole('button', { name: 'Back to workbench' }).click();
  await page.locator('#projectTab').click();
  assert.equal(await page.getByRole('button', { name: 'planning/ai-project-history.json', exact: true }).count(), 0);
  await builderButton.click();
  await builder.getByRole('button', { name: 'Apply draft' }).click();
  await builder.getByRole('status').filter({ hasText: /Applied \d+ project files/ }).waitFor();
  await builder.getByRole('textbox', { name: 'Project goal or revision' }).fill('Write a short handoff for the existing prototype.');
  await builder.getByRole('button', { name: 'Start building' }).click();
  await builder.getByRole('status').filter({ hasText: 'Revision ready for review.' }).waitFor();
  assert.ok(sawMemory);
  await builder.getByRole('button', { name: 'Apply draft' }).click();
  await builder.getByRole('status').filter({ hasText: /Applied 1 project file/ }).waitFor();
  await builder.getByRole('button', { name: 'Undo applied draft' }).click();
  await builder.getByRole('status').filter({ hasText: 'Undid the applied draft.' }).waitFor();
  assert.ok(await builder.getByRole('button', { name: 'Undo applied draft' }).isDisabled());
  await builder.getByRole('button', { name: 'Back to workbench' }).click();
  await page.getByRole('button', { name: 'planning/ai-project-history.json', exact: true }).waitFor();
  await page.locator('#engineeringTab').click();
  const engineering = page.locator('#engineeringViewport'), canvas = engineering.locator('.engineering-solid canvas');
  const status = engineering.locator('.engineering-status');
  await engineering.getByRole('button', { name: 'Import PCB' }).click();
  await engineering.getByRole('button', { name: 'Move PCB' }).click();
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('citadela-engineering-v1')).references?.[0]?.kind === 'pcb');
  await engineering.getByRole('button', { name: 'Rotate PCB' }).click();
  assert.equal(await engineering.getByRole('button', { name: 'Rotate PCB' }).getAttribute('aria-pressed'), 'true');
  await engineering.locator('[data-eng=blank]').click();
  await engineering.locator('[data-eng=start-rail]').click();
  await status.filter({ hasText: /exact solid bodies/ }).waitFor();
  await engineering.locator('[data-eng=physics]').click();
  await engineering.getByRole('button', { name: 'Pick rail edge' }).click();
  async function pointsOnCanvas(attribute, minimum) {
    return canvas.evaluate((surface, { attribute, minimum }) => {
      const { x, y, width, height } = surface.getBoundingClientRect();
      const hits = [];
      for (let dy = .26; dy <= .74; dy += .018) for (let dx = .22; dx <= .78; dx += .026) {
        const clientX = x + width * dx, clientY = y + height * dy;
        if (document.elementFromPoint(clientX, clientY) !== surface) continue;
        surface.dispatchEvent(new PointerEvent('pointermove', { clientX, clientY }));
        const value = surface.getAttribute(attribute);
        if (minimum ? Number(value) >= minimum : value === 'ready') hits.push([clientX, clientY]);
      }
      return hits;
    }, { attribute, minimum });
  }
  const railHits = await pointsOnCanvas('data-rail-pick', 75);
  assert.ok(railHits.length > 2, 'The viewport offers a long rail edge under the pointer.');
  const [railX, railY] = railHits[Math.floor(railHits.length / 2)], area = await canvas.boundingBox();
  await canvas.click({ position: { x: railX - area.x, y: railY - area.y }, timeout: 5000 });
  await status.filter({ hasText: 'along the highlighted rail' }).waitFor({ timeout: 5000 }).catch(async (error) => {
    throw new Error('Rail click status: ' + await status.textContent(), { cause: error });
  });
  const grip = await pointsOnCanvas('data-physics-grip', 0);
  assert.ok(grip.length, 'The fitted part shows a drag cursor.');
  const start = grip[Math.floor(grip.length / 2)];
  const extent = railHits.filter(([x]) => x < start[0]).sort(([x1], [x2]) => x1 - x2)[0] ?? railHits[0];
  await page.mouse.move(...start); await page.mouse.down();
  await canvas.locator('xpath=self::*[@data-physics-grip="dragging"]').waitFor();
  await page.mouse.move(start[0] + (extent[0] - start[0]) * 2.8, start[1] + (extent[1] - start[1]) * 2.8, { steps: 10 });
  await page.mouse.up();
  await status.filter({ hasText: /Stopped at (rail end|Track)/ }).waitFor();
  await engineering.getByRole('button', { name: 'Apply pose' }).click();
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('citadela-engineering-v1')).features.at(-1).kind === 'pose');
  assert.deepEqual(errors, []);
  console.log('Project Builder passed local model selection, diagnostic recovery, compiled firmware, simulation, previews, approval and memory. Rail edge picking and constrained mouse dragging passed.');
} finally {
  await app?.close();
  await new Promise((resolve) => fixture.close(resolve));
  await rm(profile, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
}
