import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { strFromU8, unzipSync } from 'fflate';
import { _electron as electron } from 'playwright-core';
import { firstWorkspaceWindow } from './workspace-window.mjs';
import { readProject } from '../src/projectStudio.js';

const profile = await mkdtemp(path.join(os.tmpdir(), 'ct-documentation-'));
const root = path.resolve(import.meta.dirname, '..'), executable = process.argv[2];
const model = 'qwen3.5:9b-q3_K_M';
let sawEvidence = false;
const fixture = createServer((request, response) => {
  if (request.url === '/fixture') {
    response.setHeader('content-type', 'text/html');
    return response.end('<!doctype html><title>Documentation fixture</title><a href="/reference.stl" download>Model</a>');
  }
  if (request.url === '/reference.stl') {
    response.setHeader('content-type', 'model/stl');
    return response.end('solid reference\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 12 0 0\nvertex 0 12 4\nendloop\nendfacet\nendsolid reference\n');
  }
  response.setHeader('content-type', 'application/json');
  if (request.url === '/api/tags') return response.end(JSON.stringify({ models: [{ name: model, size: 4700000000 }] }));
  if (request.url === '/api/chat') {
    let data = '';
    request.on('data', (chunk) => { data += chunk; });
    request.on('end', () => {
      sawEvidence ||= data.includes('circuits/schematic.json') && data.includes('ide/Sketch.ino');
      response.end(JSON.stringify({ message: { content: JSON.stringify({
        summary: 'Project files were reviewed.',
        sections: [{ heading: 'Validated draft', text: 'Based on the circuit and sketch evidence.' }],
      }) } }));
    });
    return;
  }
  response.statusCode = 404; response.end('{}');
});
await new Promise((resolve) => fixture.listen(0, '127.0.0.1', resolve));
const port = fixture.address().port;
let app;
try {
  app = await electron.launch({
    executablePath: executable ?? path.join(root, 'node_modules/electron/dist/electron.exe'),
    args: [...(executable ? [] : ['.']), `--user-data-dir=${profile}`], cwd: root,
    env: { ...process.env, CITADELA_LOCAL_AI_PORT: String(port) },
  });
  const page = await firstWorkspaceWindow(app);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.waitForFunction(() => document.body?.dataset.startup === 'ready');
  assert.equal(await page.locator('#planningTab + #documentationTab').count(), 1);
  await page.locator('#planningTab').click();
  await page.locator('#planningViewport').getByRole('button', { name: 'Try an example', exact: true }).click();
  await page.locator('#documentationTab').click();
  const doc = page.locator('#documentationViewport'), canvas = doc.getByLabel('Documentation canvas');
  await doc.getByLabel('Document name').fill('Studio documentation');
  async function importSource(label) {
    await doc.locator('.doc-wheel-layer').waitFor({ state: 'hidden' });
    await canvas.click({ button: 'right', position: { x: 30, y: 30 } });
    await doc.getByRole('menuitem', { name: 'Import', exact: true }).click();
    assert.ok(await doc.locator('.doc-wheel-expanded').count());
    await doc.getByRole('menuitem', { name: label, exact: true }).click();
  }
  await importSource('Schematic SVG');
  const schematic = canvas.getByRole('img', { name: 'Circuit schematic', exact: true });
  await schematic.waitFor();
  assert.match(await schematic.getAttribute('src'), /^data:image\/svg\+xml;base64,/);
  await page.waitForFunction(() => document.querySelector('#documentationViewport img').naturalWidth > 0);
  await importSource('Bare FR-4');
  await canvas.getByRole('img', { name: /bare FR-4/ }).waitFor();
  await importSource('Planning notes');
  await canvas.getByText('Input hardware', { exact: true }).waitFor();
  await importSource('Code blocks');
  await canvas.getByText('Arduino sketch', { exact: true }).waitFor();
  await doc.getByRole('button', { name: 'Draft with AI', exact: true }).click();
  const ai = doc.getByRole('dialog');
  await ai.getByRole('textbox').fill('Explain the circuit and sketch in a project handoff.');
  await ai.getByRole('button', { name: 'Generate draft', exact: true }).click();
  await ai.getByText('Validated draft').waitFor();
  assert.ok(sawEvidence);
  await ai.getByRole('button', { name: 'Add draft to document' }).click();
  await canvas.getByText('Validated draft').waitFor();
  async function saveTo(leaf, savedStatus, changeName = true) {
    const picker = page.locator('.citadela-file-manager');
    const folder = picker.getByLabel('Folder path');
    const accept = picker.locator('[data-accept]');
    await accept.and(picker.locator('button:enabled')).waitFor();
    await folder.fill(profile);
    await picker.getByRole('button', { name: 'Go', exact: true }).click();
    await accept.and(picker.locator('button:enabled')).waitFor();
    assert.equal(path.resolve(await folder.inputValue()).toLowerCase(), path.resolve(profile).toLowerCase());
    if (changeName) await picker.getByLabel('File name').fill(leaf);
    await picker.getByRole('button', { name: 'Save', exact: true }).click();
    await picker.waitFor({ state: 'hidden' });
    await savedStatus.waitFor();
    return readFile(path.join(profile, leaf));
  }
  for (const [format, leaf] of [['docx', 'Report.docx'], ['pptx', 'Report.pptx'], ['pdf', 'Report.pdf'], ['html', 'Report.html'],
    ['rtf', 'Report.rtf'], ['md', 'Report.md'], ['txt', 'Report.txt'], ['json', 'Report.json']]) {
    await doc.getByLabel('Export documentation format').selectOption(format);
    await doc.getByRole('button', { name: 'Export', exact: true }).click();
    const saved = await saveTo(leaf, doc.getByText('Export ready.', { exact: true }));
    if (format === 'docx') assert.match(strFromU8(unzipSync(saved)['word/document.xml']), /Validated draft/);
    if (format === 'pptx') assert.ok(Object.keys(unzipSync(saved)).some((entry) => entry.startsWith('ppt/media/')));
    if (format === 'pdf') assert.equal(saved.toString('ascii', 0, 4), '%PDF');
    if (format === 'html') assert.match(saved.toString('utf8'), /data:image\/svg\+xml;base64/);
    if (format === 'rtf') assert.match(saved.toString('utf8'), /\\pngblip/);
    if (format === 'md') assert.match(saved.toString('utf8'), /## Validated draft/);
    if (format === 'txt') assert.match(saved.toString('utf8'), /Validated draft/);
    if (format === 'json') assert.ok(JSON.parse(saved).items.some((item) => item.title === 'Validated draft'));
  }
  await page.locator('#projectTab').click();
  const project = page.locator('#projectViewport'), preview = project.getByLabel('Project preview stack');
  assert.equal(await preview.locator('[data-preview]').count(), 19);
  assert.equal(await preview.locator('[data-preview=assembly]').count(), 1);
  await preview.locator('[data-preview=preview]').scrollIntoViewIfNeeded();
  await page.waitForFunction(() => document.querySelector('[data-preview=preview] img')?.naturalWidth >= 500);
  await project.getByRole('button', { name: 'ide/Sketch.ino', exact: true }).click({ button: 'right' });
  await preview.locator('[data-preview=ide] .code-keyword').first().waitFor();
  await page.waitForFunction(() => document.querySelector('.project-preview-scroll').scrollTop > 80);
  await project.getByRole('button', { name: 'Save CI2E', exact: true }).click();
  const saved = readProject(new Uint8Array(await saveTo(
    'Starter circuit.CI2E', project.getByText('Saved Starter circuit.CI2E.', { exact: true }), false)));
  assert.match(strFromU8(saved.files['documentation/document.json']), /Validated draft/);
  await page.locator('#browserTab').click();
  const address = page.getByLabel('Website address or search');
  const url = `http://127.0.0.1:${port}/fixture`;
  await address.fill(url); await address.press('Enter');
  await page.getByRole('tab', { name: 'Documentation fixture', exact: true }).waitFor();
  await app.evaluate(({ webContents }, { url, path }) => {
    const remote = webContents.getAllWebContents().find((contents) => contents.getURL() === url);
    remote.session.once('will-download', (_event, item) => item.setSavePath(path));
    return remote.executeJavaScript('document.querySelector("a").click()');
  }, { url, path: path.join(profile, 'reference.stl') });
  await page.getByRole('dialog', { name: 'Downloaded 3D model' }).getByRole('button', { name: '3D Modeling', exact: true }).click();
  const viewport = page.locator('#modelViewport .studio-canvas');
  await viewport.waitFor();
  await page.waitForFunction(() => document.querySelector('#modelViewport .is-placing'));
  const frame = await viewport.boundingBox();
  await page.mouse.click(frame.x + frame.width * .49, frame.y + frame.height * .62);
  await page.locator('#modelViewport select[name=body] option').filter({ hasText: /reference/i }).waitFor({ state: 'attached' });
  await page.locator('#documentationTab').click();
  await importSource('3D Modeling');
  await page.getByRole('button', { name: 'Capture view' }).click();
  await canvas.getByRole('img', { name: '3D model', exact: true }).waitFor();
  await importSource('Airflow image');
  await page.getByRole('button', { name: 'Capture view' }).click();
  await canvas.getByRole('img', { name: 'Airflow', exact: true }).waitFor();
  await page.getByRole('tab', { name: 'Documentation fixture', exact: true }).click();
  await app.evaluate(({ webContents }, { url, path }) => {
    const remote = webContents.getAllWebContents().find((contents) => contents.getURL() === url);
    remote.session.once('will-download', (_event, item) => item.setSavePath(path));
    return remote.executeJavaScript('document.querySelector("a").click()');
  }, { url, path: path.join(profile, 'engineering-reference.stl') });
  await page.getByRole('dialog', { name: 'Downloaded 3D model' }).getByRole('button', { name: 'Engineering', exact: true }).click();
  await page.locator('#engineeringViewport').waitFor();
  await page.locator('#documentationTab').click();
  await importSource('Engineering');
  await page.getByRole('button', { name: 'Capture view' }).click();
  await canvas.getByRole('img', { name: 'Engineering view', exact: true }).waitFor();
  assert.deepEqual(errors, []);
  console.log('Documentation wheel, workspace captures, project preview jumps and archives, native exports, local draft, and browser model import passed.');
} finally {
  await app?.close();
  await new Promise((resolve) => fixture.close(resolve));
  await rm(profile, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
}
