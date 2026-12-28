import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { _electron as electron } from 'playwright-core';
import { firstWorkspaceWindow } from './workspace-window.mjs';

const profile = await mkdtemp(path.join(os.tmpdir(), 'ct-browser-ui-'));
const root = path.resolve(import.meta.dirname, '..'), executable = process.argv[2];
const server = createServer((request, response) => {
  const returning = request.headers.cookie?.includes('browser_test=stored');
  response.setHeader('Content-Type', 'text/html');
  response.setHeader('Set-Cookie', 'browser_test=stored; Path=/; Max-Age=3600; SameSite=Lax');
  response.end(`<!doctype html><title>Browser QA ${returning ? 'returning' : 'first'}</title><main>Local browser fixture</main>`);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const url = `http://127.0.0.1:${server.address().port}/fixture`;
let app;
async function openBrowser() {
  app = await electron.launch({
    executablePath: executable ?? path.join(root, 'node_modules/electron/dist/electron.exe'),
    args: [...(executable ? [] : ['.']), `--user-data-dir=${profile}`], cwd: root,
  });
  const page = await firstWorkspaceWindow(app);
  await page.waitForFunction(() => document.body?.dataset.startup === 'ready', null, { polling: 120 });
  await page.locator('#browserTab').click();
  return page;
}
async function visit(page, target) {
  const address = page.getByLabel('Website address or search');
  await address.fill(target); await address.press('Enter');
}
try {
  let page = await openBrowser();
  assert.equal(await page.locator('.view-tabs-group [role=tab]').last().getAttribute('id'), 'browserTab');
  await visit(page, url);
  await page.getByRole('tab', { name: 'Browser QA first', exact: true }).waitFor();
  const isolation = await app.evaluate(async ({ webContents }, address) => {
    const remote = webContents.getAllWebContents().find((contents) => contents.getURL() === address);
    return remote?.executeJavaScript('({ node: typeof require, appBridge: typeof window.workspaceBrowser })');
  }, url);
  assert.deepEqual(isolation, { node: 'undefined', appBridge: 'undefined' });
  await page.getByRole('button', { name: 'New browser tab' }).click();
  await page.getByRole('tab', { name: 'New tab', exact: true }).waitFor();
  await visit(page, 'mailto:local@example.invalid');
  await page.getByText('Use an HTTP or HTTPS website address.').waitFor();
  await page.getByRole('button', { name: 'Close New tab', exact: true }).click();
  await page.getByRole('tab', { name: 'Browser QA first', exact: true }).waitFor();
  await page.locator('#schematicTab').click();
  await page.waitForFunction(() => document.querySelector('#browserViewport').hidden);
  assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].contentView.children
    .filter((child) => child.webContents?.getURL().includes('/fixture')).some((child) => child.getVisible())), false);
  await app.close();
  page = await openBrowser();
  await visit(page, url);
  await page.getByRole('tab', { name: 'Browser QA returning', exact: true }).waitFor();
  console.log('Browser tabs, native page isolation, web URL handling, workspace visibility and cookies after restart passed.');
} finally {
  await app?.close();
  await new Promise((resolve) => server.close(resolve));
  await rm(profile, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
}
