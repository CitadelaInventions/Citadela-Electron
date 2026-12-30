import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { mkdtemp, rm } from 'node:fs/promises';
import { _electron as electron } from 'playwright-core';
import { firstWorkspaceWindow } from './workspace-window.mjs';

const root = path.resolve(import.meta.dirname, '..'), executable = process.argv[2];
const profile = await mkdtemp(path.join(os.tmpdir(), 'ct-workbench-layout-'));
const views = {
  planning: ['Plan details'], documentation: ['Properties'], schematic: ['Components', 'Properties'], preview: ['Components', 'Properties'],
  pcb: ['Properties'], ide: ['Board & libraries', 'Output'], engineering: ['Features', 'Properties'], mechanical: ['Gear controls'],
  model: ['Model tools'], aero: ['Wind tunnel'], liquidity: ['Fluid controls'], heat: ['Thermal controls'],
  cncDesigner: ['Objects & tools'], cnc: ['Controls'], optical: ['Inspection controls'], plotter: ['Plotter tools'],
  project: ['Files', 'Collaboration'], chat: ['Rooms'], browser: ['Browser tabs'],
};
let app;
try {
  app = await electron.launch({
    executablePath: executable ?? path.join(root, 'node_modules/electron/dist/electron.exe'),
    args: [...(executable ? [] : ['.']), `--user-data-dir=${profile}`], cwd: root,
  });
  const page = await firstWorkspaceWindow(app);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForFunction(() => document.body?.dataset.startup === 'ready');
  await page.locator('#openWorkspaceOptions').click();
  const options = page.getByRole('dialog', { name: 'Options', exact: true });
  await options.getByRole('switch', { name: 'Interface animations' }).waitFor();
  await options.getByRole('tab', { name: 'IDE Colors', exact: true }).click();
  await options.getByLabel('Editor background', { exact: true }).waitFor();
  await options.getByRole('tab', { name: 'IDE Colors', exact: true }).press('ArrowDown');
  await options.getByRole('button', { name: 'Check for Updates', exact: true }).waitFor();
  assert.ok(await options.evaluate((dialog) => {
    const box = dialog.getBoundingClientRect();
    return box.x >= 0 && box.y >= 0 && box.right <= innerWidth && box.bottom <= innerHeight;
  }));
  await options.getByRole('button', { name: 'Close options', exact: true }).click();

  const controls = page.locator('#workspacePanelControls');
  for (const [view, labels] of Object.entries(views)) {
    await page.locator('#' + view + 'Tab').click();
    for (const label of labels) {
      const control = controls.getByRole('button', { name: label, exact: true });
      await control.waitFor();
      const id = await control.getAttribute('aria-controls');
      const panel = page.locator('#' + id);
      const initial = await control.getAttribute('aria-pressed');
      await control.click();
      assert.equal(await control.getAttribute('aria-pressed'), initial === 'true' ? 'false' : 'true', `${view}: ${label}`);
      assert.equal(await panel.evaluate((node) => node.inert), initial === 'true', `${view}: ${label}`);
      await control.click();
    }
    if (view === 'planning') {
      const connect = page.locator('.planning-toolbar [data-plan=connect]');
      assert.equal(await connect.evaluate((node) => node.nextElementSibling.id), 'planningWorkflowButton');
      await page.locator('#planningWorkflowButton').click();
      const workflow = page.getByRole('dialog', { name: 'Citadela Workflow' });
      await workflow.getByRole('heading', { name: 'Session access' }).waitFor();
      await workflow.getByRole('button', { name: 'Close', exact: true }).click();
    }
    if (view === 'aero') {
      const control = controls.getByRole('button', { name: 'Wind tunnel', exact: true });
      const viewport = page.locator('#aeroViewport canvas.studio-canvas');
      const width = (await viewport.boundingBox()).width;
      await control.click();
      await page.waitForFunction((initial) => document.querySelector('#aeroViewport canvas.studio-canvas').clientWidth > initial + 120, width);
      await control.click();
    }
  }
  console.log('Options navigation and fit, Planning Workflow position, and usable sidebar controls for every workbench tab passed.');
} finally {
  await app?.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
}
