import { createServer } from 'node:http';
import { appendFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { _electron as electron } from 'playwright-core';
import { readProject } from '../src/projectStudio.js';
import { firstWorkspaceWindow } from './workspace-window.mjs';

const [destination, executable, selectedPrompt] = process.argv.slice(2);
if (!destination || !executable) throw new Error('Provide a results directory and the unpacked Citadela Electron executable.');
const root = path.resolve(destination);
await mkdir(root, { recursive: true });
let profile = await mkdtemp(path.join(root, 'electron-'));
const events = path.join(root, 'events.ndjson');
const save = (name, value) => writeFile(path.join(root, name), JSON.stringify(value, null, 2));
const log = (event, data = {}) => appendFile(events, JSON.stringify({ time: new Date().toISOString(), event, ...data }) + '\n');

const prompts = [
  { id: 'motorized-curtain-rail', goal: [
    'Build a working low-voltage motorized curtain rail. Use a geared 6 V DC motor that can open and close a small curtain, an Arduino Uno that reads normally open end switches and stops when the appropriate switch closes, and a manual open/close control.',
    'Create an editable schematic with a reversible motor driver, correct power and ground, and input protection. Look up unfamiliar pin IDs and run the electrical checks. Write and compile the Arduino sketch. Route the PCB and check copper clearance and unrouted connections.',
    'Build an editable mounting casing with motor and PCB supports, a rail and a fitted moving slider, and the gear train. Put the parts in Assembly Core, link the actual compiled Uno sketch, run assembly_check and fix electrical or mechanical faults. Test both directions and travel limits if you can. Call out any interactions you could not verify.',
  ].join(' '), files: ['circuits/schematic.json', 'ide/Sketch.ino', 'pcb/board.json', 'engineering/model.cieng', 'modeling/solids.json', 'mechanical/gear-train.json', 'assembly/machine.json'] },
  { id: 'curtain-rail-revision', goal: 'Review the motorized curtain rail already in this project. Fix validation errors and test the open/close direction, limit switches, gear motion and collisions. Keep existing working files and record what worked and what still needs testing.', files: [] },
  { id: 'compact-led-test', goal: 'Build a 5 V LED indicator with a 330 ohm series resistor. Check the current in the circuit solver and prepare a compact PCB. Solve the circuit yourself from catalog parts.', files: ['circuits/schematic.json', 'pcb/board.json'] },
  { id: 'heart-led-panel', goal: 'Make a pcb with leds in the shape of a heart in a casing with a button on the side that turns them on and off.',
    files: ['circuits/schematic.json', 'pcb/board.json', 'engineering/model.cieng', 'assembly/machine.json'] },
  { id: 'dimmable-led', goal: 'Make a dimmable LED with a potentiometer and make a casing for it.',
    files: ['circuits/schematic.json', 'pcb/board.json', 'engineering/model.cieng'] },
  { id: 'desktop-fan', goal: 'build a desktop fan that can be controlled with a potentiometer to control the fan speed. Make a casing.',
    files: ['circuits/schematic.json', 'ide/Sketch.ino', 'engineering/model.cieng'] },
];
const fanExtension = { id: 'fan-extension',
  goal: 'Assemble the desktop fan from this project in 3D Assembly Core. Let me turn the potentiometer while it is running and see the blades change speed, then test airflow through the casing in Aerodynamics.',
  files: ['circuits/schematic.json', 'ide/Sketch.ino', 'engineering/model.cieng', 'modeling/solids.json',
    'assembly/machine.json', 'aerodynamics/wind-tunnel.json'] };
if (selectedPrompt === fanExtension.id) prompts.push(fanExtension);
const projectNames = { 'heart-led-panel': 'Heart LED Panel', 'dimmable-led': 'Dimmable LED', 'desktop-fan': 'Potentiometer Desktop Fan' };

const proxy = createServer(async (req, res) => {
  const abort = new AbortController();
  res.once('close', () => abort.abort());
  try {
    if (!['/api/tags', '/api/chat'].includes(req.url)) { res.writeHead(404).end(); return; }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = req.method === 'POST' ? Buffer.concat(chunks) : undefined;
    if (body && req.url === '/api/chat') {
      const request = JSON.parse(body);
      const context = JSON.parse(request.messages.at(-1).content);
      await log('request', { previousResult: context.previousResult, changedFiles: context.changedFiles });
    }
    const reply = await fetch('http://127.0.0.1:11434' + req.url, {
      method: req.method, headers: { 'Content-Type': 'application/json' }, body, signal: abort.signal,
    });
    res.writeHead(reply.status, { 'Content-Type': reply.headers.get('content-type') || 'application/json' });
    const decoder = new TextDecoder();
    let tail = '', command = '';
    for await (const chunk of reply.body) {
      res.write(chunk);
      if (req.url !== '/api/chat') continue;
      const lines = (tail + decoder.decode(chunk, { stream: true })).split('\n');
      tail = lines.pop();
      for (const line of lines) if (line.trim()) {
        const data = JSON.parse(line);
        command += data.message?.content || '';
        if (data.error) await log('ollama-error', { message: data.error });
      }
    }
    if (req.url === '/api/chat') await log(reply.ok ? 'command' : 'ollama-error', { response: command || tail });
    res.end();
  } catch (error) {
    await log(abort.signal.aborted ? 'request-ended' : 'proxy-error', { message: error.message });
    if (!res.headersSent) res.writeHead(502);
    res.end();
  }
});
await new Promise((resolve) => proxy.listen(0, '127.0.0.1', resolve));

let app;
const results = [];
async function showHome() {
  app = await electron.launch({
    executablePath: path.resolve(executable),
    args: [...(path.basename(executable).toLowerCase() === 'electron.exe' ? ['.'] : []), '--user-data-dir=' + profile],
    cwd: path.resolve(import.meta.dirname, '..'),
    env: { ...process.env, CITADELA_LOCAL_AI_PORT: String(proxy.address().port) },
  });
  const page = await firstWorkspaceWindow(app, { showHome: true });
  page.on('pageerror', (error) => { void log('renderer-error', { message: error.message, stack: error.stack }); });
  await page.waitForFunction(() => document.body.dataset.startup === 'ready');
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((item) => item.webContents.getURL().endsWith('/index.html'));
    win?.webContents.setBackgroundThrottling(false);
    win?.setSkipTaskbar(true);
    if (win?.isFocused()) win.blur();
  });
  return page;
}
try {
  await save('state.json', { phase: 'Starting isolated Electron profile', profile });
  let page = await showHome();
  async function startProject(name) {
    const home = page.getByRole('main', { name: 'Citadela project home' });
    await home.getByRole('button', { name: 'New project', exact: true }).click();
    const input = home.getByRole('textbox', { name: 'Project name' });
    await input.fill(name);
    await input.press('Enter');
    await home.waitFor({ state: 'hidden' });
  }
  if (selectedPrompt === fanExtension.id) {
    const source = process.env.CITADELA_FAN_FIXTURE;
    if (!source) throw new Error('Provide the checked desktop fan project as CITADELA_FAN_FIXTURE.');
    const home = page.getByRole('main', { name: 'Citadela project home' });
    await home.getByRole('button', { name: 'Open project', exact: true }).click();
    const picker = page.locator('.citadela-file-manager');
    await picker.getByLabel('Folder path').fill(path.dirname(source));
    await picker.getByRole('button', { name: 'Go', exact: true }).click();
    await picker.getByRole('button', { name: path.basename(source), exact: true }).dblclick();
    await home.waitFor({ state: 'hidden' });
  } else await startProject(projectNames[selectedPrompt] ?? 'Curtain Rail Test');
  for (const { id, goal, files } of prompts.filter(({ id }) => !selectedPrompt || selectedPrompt === id)) {
    const trigger = page.getByRole('button', { name: 'AI Project Builder', exact: true });
    const dialog = page.getByRole('dialog', { name: 'AI Project Builder' });
    await log('start', { id, goal });
    await save('state.json', { phase: 'Starting prompt', id, results });
    await trigger.click();
    await dialog.getByRole('button', { name: 'Start building', exact: true }).waitFor();
    await page.waitForFunction(() => !document.querySelector('#projectBuilderDialog button[type=submit]').disabled);
    await dialog.getByRole('textbox', { name: 'Project goal or revision' }).fill(goal);
    await dialog.locator('[name=priority]').selectOption('compact');
    await dialog.getByRole('button', { name: 'Start building', exact: true }).click();
    const run = dialog.getByRole('button', { name: 'Stop', exact: true });
    const progress = dialog.getByRole('region', { name: 'Project Builder progress' });
    const status = dialog.getByRole('status');
    let message, steps, phase = 'Running';
    const deadline = Date.now() + 40 * 60 * 1000;
    while (await run.isEnabled()) {
      const current = await status.textContent();
      const visibleSteps = await progress.locator('li').allTextContents();
      if (current !== message || visibleSteps.length !== steps?.length) {
        message = current; steps = visibleSteps;
        await save('state.json', { phase, id, message, steps, results });
      }
      if (Date.now() > deadline) {
        await run.click(); phase = 'Test time budget expired';
        await page.waitForFunction(() => document.querySelector('[data-builder=stop]').disabled);
        break;
      }
      await delay(2500);
    }
    const history = await progress.locator('li').allTextContents();
    const outcome = await status.textContent();
    const apply = dialog.getByRole('button', { name: 'Apply draft', exact: true });
    const applied = await apply.isEnabled();
    if (applied) await apply.click();
    await dialog.getByRole('button', { name: 'Back to workbench' }).click();
    let interactive;
    if (id === fanExtension.id && applied) {
      await page.locator('#assemblyTab').click();
      const workspace = page.locator('#assemblyViewport');
      const knob = workspace.getByRole('slider', { name: 'Fan potentiometer', exact: true });
      await knob.waitFor();
      await knob.focus();
      await knob.press('Home');
      await workspace.getByRole('button', { name: 'Run', exact: true }).click();
      await page.waitForFunction(() => document.querySelector('#assemblyViewport [data-mode]').textContent === 'Running', null, { timeout: 90000 });
      const rpm = () => workspace.locator('[data-fan-rpm]').textContent().then(Number.parseFloat);
      const stopped = await rpm();
      await log('fan-running', { stopped, status: await workspace.locator('.assembly-status').textContent() });
      await knob.evaluate((slider) => { slider.value = '.4'; slider.dispatchEvent(new Event('input', { bubbles: true })); });
      await page.waitForFunction(() => Number.parseFloat(document.querySelector('#assemblyViewport [data-fan-rpm]').textContent) > 400, null, { timeout: 90000 });
      const medium = await rpm();
      await log('fan-speed-changed', { medium });
      await knob.press('End');
      await page.waitForFunction(() => Number.parseFloat(document.querySelector('#assemblyViewport [data-fan-rpm]').textContent) > 1200, null, { timeout: 90000 });
      const high = await rpm();
      await workspace.getByRole('button', { name: 'Test casing airflow', exact: true }).click();
      const aero = page.locator('#aeroViewport');
      await aero.locator('.studio-readout').filter({ hasText: /estimated through the casing/ }).waitFor({ timeout: 90000 });
      const flow = await aero.locator('.studio-readout').textContent();
      interactive = { stopped, medium, high, flow };
      await log('interactive-fan', interactive);
    }
    await page.locator('#projectTab').click();
    await page.getByRole('button', { name: 'Save CI2E', exact: true }).click();
    const picker = page.locator('.citadela-file-manager'), accept = picker.locator('[data-accept]:enabled');
    await accept.waitFor();
    await picker.getByLabel('Folder path').fill(root);
    await picker.getByRole('button', { name: 'Go', exact: true }).click();
    await accept.waitFor();
    const filename = id + '.CI2E';
    await picker.getByLabel('File name').fill(filename);
    await picker.getByRole('button', { name: 'Save', exact: true }).click();
    await picker.waitFor({ state: 'hidden' });
    const project = readProject(new Uint8Array(await readFile(path.join(root, filename))));
    const missing = files.filter((name) => {
      const value = new TextDecoder().decode(project.files[name]);
      return !value.trim() || value === 'null' || value === '[]' || name === 'circuits/schematic.json' && !JSON.parse(value).components?.length
        || name === 'assembly/machine.json' && !JSON.parse(value).parts?.length;
    });
    const check = id === fanExtension.id ? /Fan airflow sampled/ : id === 'desktop-fan' ? /Fan speed test passed/ : id === 'dimmable-led' ? /LED dimmer passed at three knob positions/ :
      id === 'heart-led-panel' ? /Side switch passed/ : id === 'compact-led-test' ?
      /LED current measured [\d.]+ mA/ : /Opening and closing limit switches passed/;
    const passed = !missing.length && history.some((line) => check.test(line)) &&
      (id !== 'desktop-fan' || history.some((line) => /fan casing in Engineering/.test(line)) &&
        !history.some((line) => /LED dimmer passed|unrouted connections\.$/.test(line))) &&
      (id !== fanExtension.id || interactive?.stopped === 0 && interactive.medium > 400 && interactive.high > 1200);
    const result = { id, phase: phase === 'Running' ? 'Finished' : phase, passed, applied, outcome, missing, history, interactive };
    results.push(result);
    await log('result', result);
    await save('state.json', { phase: 'Prompt completed', id, results });
    if (id === 'curtain-rail-revision' && !selectedPrompt) {
      const bytes = await readFile(path.join(root, 'motorized-curtain-rail.CI2E'));
      await save('curtain-archive.json', { bytes: bytes.length, files: Object.keys(readProject(new Uint8Array(bytes)).files) });
      await app.close();
      profile = await mkdtemp(path.join(root, 'electron-'));
      page = await showHome();
      await startProject('Compact LED Test');
    }
    if (id === 'compact-led-test' && !selectedPrompt) {
      await app.close();
      profile = await mkdtemp(path.join(root, 'electron-'));
      page = await showHome();
      await startProject('Heart LED Panel');
    }
    if (id === 'heart-led-panel' && !selectedPrompt) {
      await app.close();
      profile = await mkdtemp(path.join(root, 'electron-'));
      page = await showHome();
      await startProject(projectNames['dimmable-led']);
    }
    if (id === 'dimmable-led' && !selectedPrompt) {
      await app.close();
      profile = await mkdtemp(path.join(root, 'electron-'));
      page = await showHome();
      await startProject(projectNames['desktop-fan']);
    }
  }
  await save('state.json', { phase: 'Complete', results });
  if (!results.length || results.some(({ passed }) => !passed)) process.exitCode = 1;
} catch (error) {
  const views = app?.windows() ?? [];
  const ui = await views.find((window) => window.url().endsWith('/index.html'))?.evaluate(() => ({
    assembly: document.querySelector('#assemblyViewport .assembly-status')?.textContent,
    clock: document.querySelector('#assemblyViewport [data-clock]')?.textContent,
    rpm: document.querySelector('#assemblyViewport [data-fan-rpm]')?.textContent,
    aero: document.querySelector('#aeroViewport .studio-readout')?.textContent,
  })).catch(() => undefined);
  await log('runner-error', { message: error.message, stack: error.stack, ui });
  await save('state.json', { phase: 'Test interrupted', message: error.message, results });
  process.exitCode = 1;
} finally {
  await app?.close();
  await new Promise((resolve) => proxy.close(resolve));
}
