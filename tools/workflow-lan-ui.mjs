import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { access, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { _electron as electron, chromium } from 'playwright-core';
import { firstWorkspaceWindow } from './workspace-window.mjs';
import { mergeWorkflowFile, reviewWorkflowFile } from '../src/workflowMerge.js';
import { engineeringExample } from '../src/engineeringModel.js';

const root = path.resolve(import.meta.dirname, '..'), executable = process.argv[2];
const profile = await mkdtemp(path.join(os.tmpdir(), 'ct-workflow-ui-'));
const edge = path.join(process.env['ProgramFiles(x86)'] ?? 'C:/Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe');
const chrome = path.join(process.env.ProgramFiles ?? 'C:/Program Files', 'Google/Chrome/Application/chrome.exe');
const browserExe = process.env.CITADELA_TEST_BROWSER || await access(edge).then(() => edge, () => chrome);
let app, browser;
const ollama = createServer((request, response) => {
  response.setHeader('Content-Type', 'application/json');
  if (request.url === '/api/tags') return response.end(JSON.stringify({ models: [{ name: 'qwen3.5:9b-q3_K_M', size: 4700000000 }] }));
  if (request.url === '/api/chat') return response.end(JSON.stringify({ message: { content: JSON.stringify({
    sections: [{ heading: 'Workflow test', text: 'Approved on the host.' }],
  }) } }));
  response.writeHead(404).end('{}');
});
await new Promise((resolve) => ollama.listen(0, '127.0.0.1', resolve));

const sample = (a, b) => JSON.stringify({ tasks: [{ id: 'a', title: a }, { id: 'b', title: b }] });
assert.deepEqual(JSON.parse(mergeWorkflowFile(sample('one', 'two'), sample('local', 'two'), sample('one', 'remote')).value),
  { tasks: [{ id: 'a', title: 'local' }, { id: 'b', title: 'remote' }] });
assert.ok(mergeWorkflowFile(sample('one', 'two'), sample('local', 'two'), sample('remote', 'two')).conflict);
const compared = reviewWorkflowFile(sample('one', 'two'), sample('local', 'two'), sample('remote', 'changed elsewhere'), ['mine']);
assert.deepEqual(compared.disagreements.map(({ trail }) => trail), [['tasks', 'a']]);
assert.deepEqual(JSON.parse(compared.value), JSON.parse(sample('local', 'changed elsewhere')));

try {
  app = await electron.launch({
    executablePath: executable ?? path.join(root, 'node_modules/electron/dist/electron.exe'),
    args: [...(executable ? [] : ['.']), `--user-data-dir=${profile}`], cwd: root,
    env: { ...process.env, CITADELA_LOCAL_AI_PORT: String(ollama.address().port) },
  });
  const host = await firstWorkspaceWindow(app);
  await host.emulateMedia({ reducedMotion: 'reduce' });
  await host.waitForFunction(() => document.body?.dataset.startup === 'ready');
  await host.locator('#planningTab').click();
  await host.locator('#planningViewport').getByRole('button', { name: 'Try an example', exact: true }).click();
  await host.locator('#projectTab').click();
  assert.ok(await host.locator('#projectViewport #phoneAccessButton').isVisible());
  await host.getByRole('button', { name: 'Citadela Workflow', exact: true }).click();
  const controls = host.getByRole('dialog', { name: 'Citadela Workflow' });
  const address = process.env.CITADELA_TEST_LAN_ADDRESS || '127.0.0.1';
  await controls.getByLabel('LAN address').selectOption(address);
  await controls.getByRole('button', { name: 'Start Workflow', exact: true }).click();
  const invite = controls.getByLabel('Workflow invitation');
  await invite.waitFor();
  const url = await invite.inputValue(), origin = new URL(url).origin;
  const code = await controls.getByLabel('Workflow PIN').inputValue();
  assert.match(code, /^\d{6}$/);
  assert.equal(new URL(url).hash, '');
  assert.equal((await fetch(origin + '/workbench/', { redirect: 'manual' })).status, 303);
  const lobby = await fetch(origin + '/api/lobby').then((response) => response.json());
  assert.equal(lobby.hosting, true);
  assert.ok(lobby.hosts.some(({ address }) => address === origin));
  assert.ok(lobby.hosts.every((host) => !('pin' in host) && !('users' in host)));
  assert.equal((await fetch(origin + '/api/join', { method: 'POST', headers: { Origin: 'https://other.invalid',
    'Content-Type': 'application/json' }, body: '{}' })).status, 403);
  browser = await chromium.launch({ executablePath: browserExe, headless: true, args: ['--enable-unsafe-swiftshader'] });
  async function guest(name) {
    const client = await browser.newPage({ viewport: { width: 1300, height: 825 }, reducedMotion: 'reduce' });
    await client.goto(url);
    await client.getByLabel('Display name').fill(name);
    await client.getByLabel('6-digit PIN').fill(code);
    await client.getByRole('button', { name: 'Ask to join' }).click();
    await client.getByText('Waiting for the host to admit you…').waitFor();
    await controls.getByRole('button', { name: 'Admit ' + name }).click();
    await client.waitForURL('**/workbench/');
    await client.getByRole('button', { name: 'Enter fullscreen', exact: true }).click();
    await client.waitForFunction(() => Boolean(document.fullscreenElement));
    await client.locator('#planningViewport').getByRole('button', { name: 'Input hardware', exact: true }).waitFor();
    assert.equal(await client.evaluate(() => typeof window.citadelaWindow), 'undefined');
    if (address !== '127.0.0.1') assert.equal(await client.evaluate(() => isSecureContext), false);
    return client;
  }
  const maya = await guest('Maya');
  const alex = await guest('Alex');
  const errors = [];
  for (const guest of [maya, alex]) guest.on('pageerror', (error) => errors.push(error.message));
  const frontTab = (name) => `#${name}Tab`;
  const area = await maya.locator('#planningViewport .planning-canvas').boundingBox();
  await maya.mouse.move(area.x + area.width * .42, area.y + area.height * .42);
  await alex.locator('.workflow-peer-cursor').filter({ hasText: 'Maya' }).waitFor();
  await Promise.all([maya.locator('#ideTab').click(), alex.locator('#ideTab').click()]);
  await maya.getByLabel('Citadela sketch', { exact: true }).click();
  await maya.keyboard.press('Control+Home');
  await alex.locator('.workflow-peer-cursor[data-code]').filter({ hasText: 'Maya' }).waitFor();
  await maya.locator('#ideTab').click({ button: 'right' });
  await maya.getByRole('menuitem', { name: 'Solo Work Mode', exact: true }).click();
  await alex.getByRole('button', { name: 'Allow solo', exact: true }).click();
  await alex.getByText('Maya is working solo · read-only', { exact: true }).waitFor();
  await maya.getByRole('button', { name: 'End solo', exact: true }).click();
  await alex.getByText('Maya is working solo · read-only', { exact: true }).waitFor({ state: 'hidden' });
  await maya.locator('#ideTab').click({ button: 'right' });
  await maya.getByRole('menuitem', { name: 'Room chat', exact: true }).click();
  await alex.locator('#ideTab').click({ button: 'right' });
  await alex.getByRole('menuitem', { name: 'Room chat', exact: true }).click();
  const chatBox = await maya.locator('#chatViewport main').boundingBox();
  await maya.mouse.move(chatBox.x + chatBox.width * .59, chatBox.y + 105);
  await alex.locator('.workflow-peer-cursor').filter({ hasText: 'Maya' }).waitFor();
  const alexRooms = alex.getByRole('navigation', { name: 'Project Chat rooms' });
  await alexRooms.getByRole('button', { name: /Documentation/ }).click();
  await alex.locator('.workflow-peer-cursor').filter({ hasText: 'Maya' }).waitFor({ state: 'hidden' });
  await alexRooms.getByRole('button', { name: /Citadela IDE/ }).click();
  await alex.locator('.workflow-peer-cursor').filter({ hasText: 'Maya' }).waitFor();
  await maya.getByRole('button', { name: 'Solo Work Mode', exact: true }).click();
  await alex.getByRole('button', { name: 'Allow solo', exact: true }).click();
  await alex.getByRole('textbox', { name: 'Message', exact: true }).waitFor();
  assert.equal(await alex.getByRole('textbox', { name: 'Message', exact: true }).evaluate((field) => field.readOnly), true);
  await maya.getByRole('button', { name: 'End solo', exact: true }).click();
  await alex.waitForFunction(() => !document.querySelector('#chatViewport textarea').readOnly);
  await controls.getByRole('button', { name: 'Close', exact: true }).click();
  await host.locator('#ideTab').click();
  await maya.getByRole('textbox', { name: 'Message', exact: true }).fill('Arduino wiring update from Maya');
  await maya.locator('#chatViewport input[type=file]').setInputFiles({ name: 'wiring.txt', mimeType: 'text/plain', buffer: Buffer.from('TX and RX notes') });
  await maya.locator('#chatViewport').getByRole('button', { name: 'Send', exact: true }).click();
  const roomToast = host.locator('.workflow-toast').filter({ hasText: 'Arduino wiring update from Maya' });
  await roomToast.getByRole('button', { name: /Arduino wiring update from Maya/ }).click();
  await alex.getByText('Arduino wiring update from Maya', { exact: true }).waitFor();
  assert.equal(await alex.locator('.workflow-toast').count(), 0);
  await host.getByRole('navigation', { name: 'Project Chat rooms' }).getByRole('button', { name: /All rooms/ }).click();
  await host.getByText('Arduino wiring update from Maya', { exact: true }).waitFor();
  await host.getByRole('button', { name: 'wiring.txt', exact: true }).waitFor();
  await host.locator('#projectTab').click();
  await host.getByRole('button', { name: 'Citadela Workflow', exact: true }).click();
  await controls.getByRole('button', { name: 'Permissions Maya', exact: true }).click();
  const permissions = host.getByRole('dialog', { name: 'Collaborator permissions' });
  await permissions.getByLabel('Require fullscreen', { exact: true }).uncheck();
  await permissions.getByLabel('CNC Designer', { exact: true }).uncheck();
  await permissions.getByLabel('Trusted user', { exact: true }).check();
  await permissions.getByRole('button', { name: 'Save permissions', exact: true }).click();
  await maya.locator('#cncDesignerTab[aria-disabled=true]').waitFor();
  await maya.evaluate(() => document.exitFullscreen());
  await maya.getByRole('button', { name: 'Enter fullscreen', exact: true }).waitFor({ state: 'hidden' });
  await alex.locator('#planningTab').click();
  await maya.locator(frontTab('documentation')).click();
  const roam = controls.locator('.workflow-person').filter({ hasText: 'Maya' });
  await roam.getByText(/Documentation/).waitFor();
  assert.equal(await alex.locator('#planningTab').getAttribute('aria-selected'), 'true');
  assert.equal(await host.locator('#projectTab').getAttribute('aria-selected'), 'true');
  const note = maya.locator('#documentationViewport').getByLabel('Document name');
  const alexPlanning = alex.locator('#planningViewport');
  await alexPlanning.getByRole('button', { name: 'Input hardware', exact: true }).click();
  await Promise.all([note.fill('Shared lab report'), alexPlanning.getByLabel('Title', { exact: true }).fill('Connector audit')]);
  await note.blur(); await alexPlanning.getByLabel('Title', { exact: true }).blur();
  await controls.getByRole('button', { name: 'Close', exact: true }).click();
  await host.locator('#planningTab').click();
  await host.locator('#planningViewport').getByRole('button', { name: 'Connector audit', exact: true }).waitFor();
  await host.locator('#documentationTab').click();
  await host.waitForFunction(() => document.querySelector('#documentationViewport [aria-label="Document name"]').value === 'Shared lab report');
  await alex.locator('#documentationTab').click();
  const alexNote = alex.locator('#documentationViewport').getByLabel('Document name');
  await alex.waitForFunction(() => document.querySelector('#documentationViewport [aria-label="Document name"]')?.value === 'Shared lab report')
    .catch(async (error) => {
      const state = await alex.evaluate(() => ({
        view: document.querySelector('.stage').dataset.view,
        title: document.querySelector('#documentationViewport [aria-label="Document name"]')?.value,
        workflow: document.querySelector('.workflow-indicator')?.textContent,
      }));
      throw new Error(`The guest did not receive the document title: ${JSON.stringify(state)}`, { cause: error });
    });
  let releaseEdit;
  const holdEdit = new Promise((resolve) => { releaseEdit = resolve; });
  await alex.route('**/api/sync', async (route) => {
    const data = route.request().postDataJSON();
    if (data.changes.some((edit) => edit.name === 'documentation/document.json' && edit.value.includes('Alex review'))) await holdEdit;
    await route.continue();
  });
  await alexNote.fill('Alex review'); await alexNote.blur();
  await note.fill('Maya review'); await note.blur();
  await host.waitForFunction(() => document.querySelector('#documentationViewport [aria-label="Document name"]').value === 'Maya review');
  releaseEdit();
  await host.getByRole('button', { name: '1 workflow conflict' }).click();
  await controls.getByRole('button', { name: 'Compare changes' }).click();
  const comparison = host.getByRole('dialog', { name: 'Compare project changes' });
  await comparison.getByText('Alex review', { exact: true }).waitFor();
  await comparison.getByText('Maya review', { exact: true }).waitFor();
  await comparison.getByRole('radio', { name: 'Keep Alex', exact: true }).check();
  await comparison.getByRole('button', { name: 'Apply selected changes' }).click();
  await comparison.waitFor({ state: 'hidden' });
  await controls.getByRole('button', { name: 'Close', exact: true }).click();
  await host.waitForFunction(() => document.querySelector('#documentationViewport [aria-label="Document name"]').value === 'Alex review');
  await maya.waitForFunction(() => document.querySelector('#documentationViewport [aria-label="Document name"]').value === 'Alex review');
  await alex.unroute('**/api/sync');
  await host.locator('#projectTab').click();
  await host.getByRole('button', { name: 'Citadela Workflow', exact: true }).click();
  await controls.getByRole('button', { name: 'Pause Maya', exact: true }).click();
  await maya.getByRole('button', { name: 'Workflow paused' }).waitFor();
  assert.equal(await maya.evaluate(async () => (await fetch('/api/service', { method: 'POST',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ method: 'models', args: [] }) })).status), 423);
  await controls.getByRole('button', { name: 'Resume Maya', exact: true }).click();
  await maya.getByRole('button', { name: 'Workflow connected' }).waitFor();
  assert.equal(await maya.evaluate(async () => (await fetch('/api/service', { method: 'POST',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ method: 'documentation', args: [] }) })).status), 403);
  await app.evaluate(({ dialog }) => {
    globalThis.workflowApproval = [];
    dialog.showMessageBox = async (_window, settings) => {
      globalThis.workflowApproval.push(settings.message);
      return { response: settings.detail.includes('Accept') ? 1 : 0 };
    };
  });
  const request = (prompt) => maya.evaluate(async (text) => {
    const response = await fetch('/api/approve', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'documentation', prompt: text }) });
    return { status: response.status, grant: (await response.json()).grant };
  }, prompt);
  assert.equal((await request('Decline this test')).status, 403);
  assert.deepEqual(await app.evaluate(() => globalThis.workflowApproval), ['Maya requests Documentation AI']);
  const approved = await alex.evaluate(async () => {
    const response = await fetch('/api/approve', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'documentation', prompt: 'Accept this test' }) });
    return { status: response.status, grant: (await response.json()).grant };
  });
  assert.equal(approved.status, 200);
  assert.ok(approved.grant);
  const draft = await alex.evaluate(async (grant) => {
    const response = await fetch('/api/service', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ method: 'documentation', grant, args: [{ prompt: 'Draft a handoff', source: 'planning/board.json' }] }) });
    if (!response.ok) throw new Error((await response.json()).error);
    return response.json();
  }, approved.grant);
  assert.equal(draft[0].heading, 'Workflow test');
  await alex.locator('#liquidityTab').click();
  await alex.locator('#liquidityViewport').getByText(/34,760 surface dots/).waitFor();
  const engineering = engineeringExample();
  engineering.features.length = 2;
  assert.ok(await alex.evaluate(async (model) => (await window.engineeringCAD.run(model, 'build')).parts[0].volume, engineering));
  await controls.getByRole('button', { name: 'Disconnect Alex', exact: true }).click();
  await alex.getByText('Your connection ended. Select a host to join again.').waitFor();
  assert.equal(await alex.locator('.app-shell').evaluate((node) => node.inert && node.hidden), true);
  assert.equal(await alex.locator('.app-shell').isVisible(), false);
  assert.equal(await alex.getByLabel('Display name').inputValue(), 'Alex');
  await alex.getByRole('button', { name: /Available/ }).first().waitFor();
  await alex.getByLabel('6-digit PIN').fill(String((Number(code) + 1) % 1000000).padStart(6, '0'));
  await alex.getByRole('button', { name: 'Ask to join' }).click();
  await alex.locator('.workflow-lobby [role=status]').filter({ hasText: 'Enter the current 6-digit PIN.' }).waitFor();
  const join = (name) => fetch(origin + '/api/join', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, code }) });
  for (let index = 0; index < 49; index++) assert.equal((await join('Waiting collaborator ' + index)).status, 200);
  assert.equal((await join('Over the limit')).status, 429);
  assert.deepEqual(errors, []);
  await controls.getByRole('button', { name: 'Stop Workflow' }).click();
  await maya.getByText('Your connection ended. Select a host to join again.').waitFor();
  assert.equal((await fetch(origin + '/api/lobby').then((response) => response.json())).hosting, false);
  await controls.getByRole('button', { name: 'Start Workflow', exact: true }).click();
  await invite.waitFor();
  await maya.goto(await invite.inputValue());
  await maya.getByLabel('Display name').fill('Maya');
  await maya.getByLabel('6-digit PIN').fill(await controls.getByLabel('Workflow PIN').inputValue());
  await maya.getByRole('button', { name: 'Ask to join' }).click();
  await maya.waitForURL('**/workbench/');
  await maya.getByRole('button', { name: 'Workflow connected' }).waitFor();
  await maya.locator('#cncDesignerTab[aria-disabled=true]').waitFor();
  await maya.locator('#chatTab').click();
  await maya.getByRole('navigation', { name: 'Project Chat rooms' }).getByRole('button', { name: /Citadela IDE/ }).click();
  await maya.getByText('Arduino wiring update from Maya', { exact: true }).waitFor();
  const downloaded = maya.waitForEvent('download');
  await maya.getByRole('button', { name: 'wiring.txt', exact: true }).click();
  assert.equal((await downloaded).suggestedFilename(), 'wiring.txt');
  await maya.context().setOffline(true);
  await maya.getByText('Your connection ended. Select a host to join again.').waitFor();
  await maya.context().setOffline(false);
  await controls.getByRole('button', { name: 'Stop Workflow' }).click();
  console.log('Workflow host discovery, disconnect lobby, passcode checks, trusted rejoin, and shared workbench passed.');
} finally {
  await browser?.close();
  await app?.close();
  await new Promise((resolve) => ollama.close(resolve));
  await rm(profile, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
}
