import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { _electron as electron } from 'playwright-core';
import { firstWorkspaceWindow } from './workspace-window.mjs';

const profile = await mkdtemp(path.join(os.tmpdir(), 'ct-browser-ui-'));
const root = path.resolve(import.meta.dirname, '..'), executable = process.argv[2];
const image = '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect x="4" y="4" width="56" height="56" fill="black"/></svg>';
const server = createServer((request, response) => {
  if (['/favicon.ico', '/sample.svg'].includes(request.url)) {
    response.setHeader('Content-Type', 'image/svg+xml');
    return response.end(image);
  }
  const returning = request.headers.cookie?.includes('browser_test=stored');
  response.setHeader('Content-Type', 'text/html');
  response.setHeader('Set-Cookie', 'browser_test=stored; Path=/; Max-Age=3600; SameSite=Lax');
  response.end(`<!doctype html><title>Browser QA ${returning ? 'returning' : 'first'}</title>
    <link rel="icon" href="/sample.svg" type="image/svg+xml">
    <main><img id="sample" src="/sample.svg" width="96" height="96" alt="Sample"><pre id="snippet">int browserFixture = 42;</pre>
    <p id="blank">Ordinary page area</p><p><a id="link" href="/linked">Link fixture</a></p>
    <input id="field" aria-label="Browser text field"></main>`);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const url = `http://127.0.0.1:${server.address().port}/fixture`;
let app;
async function openBrowser(newTab = true) {
  app = await electron.launch({
    executablePath: executable ?? path.join(root, 'node_modules/electron/dist/electron.exe'),
    args: [...(executable ? [] : ['.']), `--user-data-dir=${profile}`], cwd: root,
  });
  const page = await firstWorkspaceWindow(app);
  await page.waitForFunction(() => document.body?.dataset.startup === 'ready', null, { polling: 120 });
  if (newTab) await page.locator('#browserTab').click();
  return page;
}
async function visit(page, target) {
  const address = page.getByLabel('Website address or search');
  await address.fill(target); await address.press('Enter');
}
async function openWheel(target, select = false) {
  for (let attempt = 0; attempt < 75; attempt++) {
    const visible = await app.evaluate(({ BrowserWindow }, url) => BrowserWindow.getAllWindows()[0].contentView.children
      .some((child) => child.webContents?.getURL() === url && child.getVisible()), url);
    if (visible) break;
    if (attempt === 74) throw new Error('The active website did not become visible.');
    await delay(50);
  }
  await app.evaluate(async ({ webContents }, { url, target, select }) => {
    const remote = webContents.getAllWebContents().find((contents) => contents.getURL() === url);
    const { x, y } = await remote.executeJavaScript(`(() => {
      const item = document.getElementById(${JSON.stringify(target)});
      const selection = getSelection();
      selection.removeAllRanges();
      if (${select}) { const range = document.createRange(); range.selectNodeContents(item); selection.addRange(range); }
      const box = ${select} ? selection.getRangeAt(0).getBoundingClientRect() : item.getBoundingClientRect();
      return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
    })()`);
    remote.focus();
    remote.sendInputEvent({ type: 'mouseMove', x, y });
    remote.sendInputEvent({ type: 'mouseDown', button: 'right', x, y, clickCount: 1 });
    remote.sendInputEvent({ type: 'mouseUp', button: 'right', x, y, clickCount: 1 });
  }, { url, target, select });
  for (let attempt = 0; attempt < 75; attempt++) {
    const menu = await app.evaluate(async ({ BrowserWindow }) => {
      const view = BrowserWindow.getAllWindows()[0].contentView.children.find((child) =>
        child.webContents?.getURL().endsWith('/browserWheel.html'));
      if (!view?.getVisible()) return null;
      return view.webContents.executeJavaScript(`({
        open: document.querySelector('.veil').classList.contains('open'),
        actions: [...document.querySelectorAll('button[data-action]')].map(button => button.textContent),
        duration: getComputedStyle(document.querySelector('.track')).transitionDuration
      })`);
    });
    if (menu?.open) return menu;
    await delay(80);
  }
  throw new Error('The native browser context wheel did not open.');
}
async function choose(action) {
  await app.evaluate(({ webContents }, action) => {
    const menu = webContents.getAllWebContents().find((contents) => contents.getURL().endsWith('/browserWheel.html'));
    return menu.executeJavaScript(`document.querySelector('[data-action=' + ${JSON.stringify(action)} + ']').click()`);
  }, action);
}
try {
  let page = await openBrowser();
  assert.equal(await page.locator('.view-tabs-group').evaluate((node) => node.lastElementChild.id), 'browserTab');
  const home = page.locator('.browser-home');
  for (const site of ['GitHub', 'Pastebin', 'Tinkercad', 'Spotify', 'ChatGPT', 'Claude']) {
    await home.getByRole('button', { name: site, exact: true }).locator('img').waitFor();
  }
  await home.getByRole('button', { name: 'Edit shortcuts' }).click();
  await home.getByLabel('Name').fill('Browser fixture');
  await home.getByLabel('Website').fill(url);
  await home.getByRole('button', { name: 'Add site', exact: true }).click();
  await home.getByRole('button', { name: 'Done', exact: true }).click();
  await home.getByRole('button', { name: 'Browser fixture', exact: true }).click();
  const fixture = page.locator('#browserWorkbenchTabs').getByRole('tab', { name: 'Browser QA first', exact: true });
  await fixture.waitFor();
  await fixture.locator('img').waitFor();
  assert.equal(await fixture.textContent(), '');
  const isolation = await app.evaluate(async ({ webContents }, address) => {
    const remote = webContents.getAllWebContents().find((contents) => contents.getURL() === address);
    return remote?.executeJavaScript('({ node: typeof require, appBridge: typeof window.workspaceBrowser })');
  }, url);
  assert.deepEqual(isolation, { node: 'undefined', appBridge: 'undefined' });
  await page.getByRole('button', { name: 'New browser tab' }).click();
  await page.getByRole('tab', { name: 'New tab', exact: true }).waitFor();
  await visit(page, 'mailto:local@example.invalid');
  await page.getByText('Use an HTTP or HTTPS website address.').waitFor();
  await page.locator('#browserWorkbenchTabs').getByRole('tab', { name: 'New tab', exact: true }).hover();
  await page.getByRole('button', { name: 'Close New tab', exact: true }).click();
  await fixture.waitFor();
  const pageMenu = await openWheel('blank');
  assert.ok(pageMenu.actions.includes('Duplicate tab') && pageMenu.actions.includes('Copy page link'));
  await choose('copy-page');
  assert.equal(await app.evaluate(({ clipboard }) => clipboard.readText()), url);
  const inputMenu = await openWheel('field');
  assert.ok(inputMenu.actions.includes('Paste') && inputMenu.actions.includes('Undo'));
  await choose('paste');
  assert.equal(await app.evaluate(({ webContents }, address) => webContents.getAllWebContents()
    .find((contents) => contents.getURL() === address).executeJavaScript('document.querySelector("#field").value'), url), url);
  const linkMenu = await openWheel('link');
  assert.ok(linkMenu.actions.includes('Open in new tab') && linkMenu.actions.includes('Copy link'));
  await choose('copy-link');
  assert.equal(await app.evaluate(({ clipboard }) => clipboard.readText()), new URL('/linked', url).href);
  const imageMenu = await openWheel('sample');
  assert.deepEqual(imageMenu.actions, ['Copy image', 'Planning', 'CNC Designer', 'Plotter', 'Project files', 'Documentation']);
  assert.ok(parseFloat(imageMenu.duration) > 0);
  await choose('designer');
  await page.getByRole('button', { name: 'Place on board', exact: true }).waitFor();
  await page.waitForFunction(() => !document.getElementById('cncImagePlace').disabled);
  await page.locator('#cncImageDialog').press('Escape');
  await fixture.click();
  await openWheel('sample');
  await choose('plotter');
  await page.locator('#plotterViewport [data-stroke]').first().waitFor();
  await fixture.click();
  await openWheel('sample');
  await choose('planning');
  await page.getByRole('img', { name: 'sample', exact: true }).waitFor();
  await fixture.click();
  const textMenu = await openWheel('snippet', true);
  assert.deepEqual(textMenu.actions, ['Copy text', 'Citadela IDE', 'Planning', 'Plotter', 'CNC Designer', 'PCB silkscreen', 'Project files', 'Documentation']);
  await choose('ide');
  await page.locator('#ideSource .cm-content').getByText(/browserFixture = 42/).waitFor();
  await fixture.click();
  await openWheel('snippet', true);
  await choose('pcb');
  await page.waitForFunction(() => document.getElementById('pcbPlaceTool').value === 'text');
  await fixture.click();
  await openWheel('snippet', true);
  await choose('plotter');
  await page.waitForFunction(() => document.querySelector('#plotterViewport [name=lettering]').value === 'int browserFixture = 42;');
  await fixture.click();
  await openWheel('snippet', true);
  await choose('planning');
  await page.getByLabel('Planning canvas').getByText('int browserFixture = 42;', { exact: true }).waitFor();
  await page.locator('#schematicTab').click();
  await page.waitForFunction(() => document.querySelector('#browserViewport').hidden);
  assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].contentView.children
    .filter((child) => child.webContents?.getURL().includes('/fixture')).some((child) => child.getVisible())), false);
  await app.close();
  page = await openBrowser(false);
  const restored = page.locator('#browserWorkbenchTabs').getByRole('tab', { name: 'Browser QA first', exact: true });
  await restored.locator('img').waitFor();
  assert.equal(await app.evaluate(({ webContents }, url) => webContents.getAllWebContents()
    .some((contents) => contents.getURL() === url), url), false);
  await restored.click();
  await page.getByRole('tab', { name: 'Browser QA returning', exact: true }).waitFor();
  await page.locator('#browserTab').click();
  await page.getByRole('button', { name: 'More shortcuts' }).click();
  await page.getByRole('button', { name: 'Browser fixture', exact: true }).waitFor();
  console.log('Restored favicon tabs, lazy page loading, saved shortcuts, native isolation, animated transfers, and cookies after restart passed.');
} finally {
  await app?.close();
  await new Promise((resolve) => server.close(resolve));
  await rm(profile, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
}
