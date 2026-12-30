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
const launch = () => electron.launch({
  executablePath: executable ?? path.join(root, 'node_modules/electron/dist/electron.exe'),
  args: [...(executable ? [] : ['.']), `--user-data-dir=${profile}`], cwd: root,
});
try {
  app = await launch();
  let page = await firstWorkspaceWindow(app);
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
      if (initial !== 'true') await control.click();
      assert.ok(await panel.evaluate((node) => {
        const style = getComputedStyle(node);
        const bounds = node.getBoundingClientRect();
        const titles = [...node.querySelectorAll('h1, h2, #ideOutputPane > summary')];
        const title = titles.find((heading) => {
          const font = getComputedStyle(heading);
          return heading.getBoundingClientRect().height > 0 && parseFloat(font.fontSize) >= 19 && Number(font.fontWeight) >= 750;
        });
        const outer = node.parentElement.classList.contains('workspace');
        return bounds.width > 0 && bounds.height > 0 && parseFloat(style.borderRadius) >= 20
          && parseFloat(style.borderTopWidth) > 0 && title && (outer || parseFloat(style.marginInlineStart) >= 8);
      }), `${view}: ${label} should have a detached card and a prominent title`);
      await control.click();
      assert.equal(await control.getAttribute('aria-pressed'), 'false', `${view}: ${label}`);
      assert.equal(await panel.evaluate((node) => node.inert), true, `${view}: ${label}`);
      if (initial === 'true') await control.click();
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
  await page.locator('#schematicTab').click();
  const propertyWidth = () => page.locator('#workspaceProperties').evaluate((node) => node.offsetWidth);
  const waitForWidth = (width) => page.waitForFunction((expected) => document.querySelector('#workspaceProperties').offsetWidth === expected, width);
  const splitter = page.getByRole('separator', { name: 'Resize Properties', exact: true });
  const baseWidth = await propertyWidth();
  const handle = await splitter.boundingBox();
  const edge = handle.x + handle.width / 2, mid = handle.y + handle.height / 2;
  await page.mouse.move(edge, mid);
  await page.mouse.down();
  await page.mouse.move(edge - 48, mid);
  assert.ok(await propertyWidth() >= baseWidth + 40, 'The viewport resizes during the drag');
  await page.mouse.move(edge - 106, mid);
  await page.mouse.up();
  const customWidth = await propertyWidth();
  assert.ok(customWidth >= baseWidth + 95);
  await page.locator('#previewTab').click();
  await waitForWidth(baseWidth);
  await page.locator('#schematicTab').click();
  await waitForWidth(customWidth);
  const toggle = controls.getByRole('button', { name: 'Properties', exact: true });
  await toggle.click();
  await splitter.waitFor({ state: 'hidden' });
  await toggle.click();
  await waitForWidth(customWidth);
  await splitter.press('ArrowLeft');
  await waitForWidth(customWidth + 10);
  await app.close();
  app = await launch();
  page = await firstWorkspaceWindow(app);
  await page.locator('#schematicTab').click();
  await waitForWidth(customWidth + 10);
  await page.locator('#openTutorials').click();
  const tutorials = page.getByRole('dialog', { name: 'Tutorials', exact: true });
  const topics = tutorials.getByRole('tablist', { name: 'Tutorial workspaces' });
  assert.equal(await topics.getAttribute('aria-orientation'), 'vertical');
  const planning = topics.getByRole('tab', { name: 'Planning', exact: true });
  await planning.click();
  const first = await planning.boundingBox();
  const docs = topics.getByRole('tab', { name: 'Documentation', exact: true });
  const second = await docs.boundingBox();
  assert.equal(first.x, second.x);
  assert.ok(second.y >= first.y + first.height);
  await planning.press('ArrowDown');
  assert.equal(await docs.getAttribute('aria-selected'), 'true');
  const content = tutorials.getByRole('tabpanel', { name: 'Documentation', exact: true });
  await content.getByRole('button', { name: 'Workspace demo' }).waitFor();
  assert.ok((await content.boundingBox()).x > (await topics.boundingBox()).x + (await topics.boundingBox()).width);
  await content.getByRole('button', { name: 'Navigation & shortcuts' }).click();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  assert.ok(await topics.getByRole('tab', { name: 'CNC', exact: true }).evaluate((tab) => {
    tab.click();
    return document.querySelector('#workspaceLesson').getAnimations().some((animation) => animation.animationName === 'tutorial-topic-enter');
  }), 'Switching workspace topics restarts the entrance animation');
  await topics.getByRole('tab', { name: 'Circuit parts', exact: true }).click();
  await tutorials.getByRole('searchbox', { name: 'Find a component' }).waitFor();
  console.log('Options, detached workbench sidebars, Planning Workflow position and vertical Tutorials navigation passed.');
} finally {
  await app?.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
}
