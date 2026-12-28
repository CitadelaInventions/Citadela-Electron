import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { _electron as electron } from 'playwright-core';
import { readProject } from '../src/projectStudio.js';
import { firstWorkspaceWindow } from './workspace-window.mjs';

const root = path.resolve(import.meta.dirname, '..');
const profile = await mkdtemp(path.join(os.tmpdir(), 'ct-project-home-'));
const executable = process.argv[2];
const launch = () => electron.launch({
  executablePath: executable ?? path.join(root, 'node_modules/electron/dist/electron.exe'),
  args: [...(executable ? [] : ['.']), `--user-data-dir=${profile}`], cwd: root,
});
let app;
const name = 'Workbench test';
async function homePage() {
  const page = await firstWorkspaceWindow(app, { showHome: true });
  await page.waitForFunction(() => document.body?.dataset.startup === 'ready', null, { polling: 120 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  return page;
}
try {
  app = await launch();
  let page = await homePage();
  let home = page.getByRole('main', { name: 'Citadela project home' });
  assert.ok(await page.locator('.app-shell').evaluate((shell) => shell.inert));
  await home.getByRole('button', { name: 'Open project', exact: true }).click();
  const picker = page.locator('.citadela-file-manager');
  await picker.waitFor();
  await picker.getByRole('button', { name: 'Cancel', exact: true }).click();
  await picker.waitFor({ state: 'hidden' });
  await home.getByRole('button', { name: 'New project', exact: true }).click();
  const input = home.getByRole('textbox', { name: 'Project name' });
  assert.ok(await input.evaluate((field) => field === document.activeElement));
  await input.fill(name);
  await input.press('Enter');
  await home.waitFor({ state: 'hidden' });
  await page.locator('#planningViewport').waitFor();
  await page.locator('#projectTab').click();
  await page.getByRole('button', { name: 'circuits/schematic.json', exact: true }).waitFor();
  await page.locator('#projectViewport').getByRole('button', { name: 'Save CI2E', exact: true }).click();
  await picker.getByLabel('Folder path').fill(profile);
  await picker.getByRole('button', { name: 'Go', exact: true }).click();
  await picker.getByLabel('File name').fill(name);
  await picker.getByRole('button', { name: 'Save', exact: true }).click();
  await picker.waitFor({ state: 'hidden' });
  const archive = readProject(await readFile(path.join(profile, name + '.ci2e')));
  assert.equal(archive.title, name);
  assert.ok(archive.files['planning/board.json']);
  await app.close();
  app = await launch();
  page = await homePage();
  home = page.getByRole('main', { name: 'Citadela project home' });
  await home.getByText('Recent projects', { exact: true }).click();
  await home.getByRole('button', { name: /Workbench test\.ci2e/i }).click();
  await home.waitFor({ state: 'hidden' });
  await page.locator('#planningViewport').waitFor();
  assert.ok(await page.locator('.app-shell').evaluate((shell) => !shell.inert));
  console.log('Animated project home, named blank project, File Manager, CI2E save and recent re-open after restart passed.');
} finally {
  await app?.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
}
