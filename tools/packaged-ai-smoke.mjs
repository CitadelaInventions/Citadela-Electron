import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron } from 'playwright-core';
import { firstWorkspaceWindow, showCircuitTools } from './workspace-window.mjs';
import { analyzeCircuit } from '../src/circuitModel.js';
import { runCircuitChecks } from '../src/aiCircuitChecks.js';

const executable = process.env.ELECTRON_EXECUTABLE || process.argv[2];
if (!executable) throw new Error('Pass the packaged Electron executable path');
const development = process.env.CITADELA_TEST_UNPACKAGED === '1';
const root = path.resolve(import.meta.dirname, '..');
const profile = await mkdtemp(path.join(os.tmpdir(), 'citadela-packaged-ai-'));
let app;

function solve(document, pressed) {
  const circuit = structuredClone(document);
  for (const part of circuit.components) {
    if (part.type === 'pushbutton') part.params.pressed = pressed;
  }
  let state = null;
  let result;
  for (let frame = 0; frame < 20; frame += 1) {
    result = analyzeCircuit(circuit, 1 / 60, state);
    state = result.state;
  }
  assert.ok(result.converged && result.warnings.length === 0,
    'Packaged circuit must solve without warnings.');
  return result.componentReadouts;
}

try {
  app = await electron.launch({
    executablePath: path.resolve(root, executable),
    args: [...(development ? ['.'] : []), `--user-data-dir=${profile}`],
    cwd: root,
  });
  const page = await firstWorkspaceWindow(app);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const dialog = page.locator('#schemeAssistantDialog');
  const picker = page.locator('#schemeModel');
  const openAssistant = async () => {
    await showCircuitTools(page);
    await page.locator('#openSchemeAssistant').click();
    await page.waitForFunction(() => !document.querySelector('#schemeModel')?.disabled ||
      document.querySelector('#schemeAssistantStatus')?.classList.contains('is-error'),
    null, { timeout: 45000 });
    assert.equal(await picker.isEnabled(), true,
      await page.locator('#schemeAssistantStatus').textContent());
  };
  await openAssistant();
  const model = await picker.inputValue();
  if (process.env.CITADELA_TEST_MODEL) {
    assert.equal(model, process.env.CITADELA_TEST_MODEL);
  }
  const alternate = process.env.CITADELA_TEST_ALTERNATE_MODEL;
  if (alternate) {
    assert.notEqual(alternate, model);
    await picker.selectOption(alternate);
    await page.reload();
    await openAssistant();
    assert.equal(await picker.inputValue(), alternate);
    await picker.selectOption(model);
  }
  const initialCount = await page.locator('#componentCount').textContent();
  const prompt = 'Make a 5 V status panel with exactly two LEDs. The red LED lights only while a pushbutton is held. The green LED stays lit whether the button is pressed or released. Give each LED its own 470 Ω current-limit resistor.';
  await page.locator('#schemePrompt').fill(prompt);
  await page.locator('#generateScheme').click();
  await page.waitForFunction(() => !document.querySelector('#schemeAssistantDialog')?.open ||
    document.querySelector('#schemeAssistantStatus')?.classList.contains('is-error'),
  null, { timeout: 960000 });
  assert.equal(await dialog.evaluate((element) => element.open), false,
    await page.locator('#schemeAssistantStatus').textContent());
  const document = await page.evaluate(() => window.previewSync.latest());
  const leds = document.components.filter((part) => part.type === 'led');
  const resistors = document.components.filter((part) => part.type === 'resistor');
  const buttons = document.components.filter((part) => part.type === 'pushbutton');
  assert.equal(leds.length, 2);
  assert.equal(resistors.length, 2);
  assert.equal(buttons.length, 1);
  assert.ok(resistors.every((part) => part.params.resistance === 470));
  const red = leds.find((part) => part.params.color === '#f56f57');
  const green = leds.find((part) => part.params.color === '#38c77b');
  assert.ok(red && green, 'The packaged model must honor both LED colors.');
  const released = solve(document, false);
  const held = solve(document, true);
  const current = (readouts, part) => Math.abs(readouts[part.id]?.current || 0);
  assert.ok(current(released, red) < 0.0001 && current(held, red) > 0.0005,
    'The button must control only the red LED.');
  assert.ok(current(released, green) > 0.0005 && current(held, green) > 0.0005,
    'The green LED must stay lit in both states.');
  await page.locator('#undoButton').click();
  assert.equal(await page.locator('#componentCount').textContent(), initialCount);

  if (process.env.CITADELA_TEST_AI_UNO === '1') {
    await openAssistant();
    await page.locator('#schemePrompt').fill('Build a new circuit with an Arduino Uno and a 5 V DC source. Through a 220 Ω resistor, drive one red LED from D9. Put a pushbutton from D4 to ground using INPUT_PULLUP. Write the Arduino sketch so the LED blinks with a 150 ms on and 150 ms off interval while the button is held and stays off when it is released.');
    await page.locator('#generateScheme').click();
    await page.waitForFunction(() => !document.querySelector('#schemeAssistantDialog')?.open ||
      document.querySelector('#schemeAssistantStatus')?.classList.contains('is-error'), null, { timeout: 960000 });
    assert.equal(await dialog.evaluate((element) => element.open), false, await page.locator('#schemeAssistantStatus').textContent());
    const programmed = await page.evaluate(() => window.previewSync.latest());
    const uno = programmed.components.find(({ type }) => type === 'arduino_uno');
    const pushbutton = programmed.components.find(({ type }) => type === 'pushbutton');
    const led = programmed.components.find(({ type }) => type === 'led');
    assert.match(uno?.firmware?.hex ?? '', /^:/);
    const pins = programmed.wires.flatMap(({ from, to }) => [from, to])
      .filter(({ componentId }) => componentId === uno.id).map(({ pin }) => pin);
    assert.ok(pins.includes('d4') && pins.includes('d9'), 'Wire the exact input and output pins requested.');
    const checks = [
      { label: 'LED off while released', part: led?.id, metric: 'current', pin: '', minimum: 0, maximum: .0001, durationMs: 480,
        inputs: [{ part: pushbutton?.id, setting: 'pressed', value: 0 }] },
      { label: 'LED blinks while held', part: led?.id, metric: 'currentSwing', pin: '', minimum: .002, maximum: .03, durationMs: 620,
        inputs: [{ part: pushbutton?.id, setting: 'pressed', value: 1 }] },
    ];
    assert.equal(await runCircuitChecks(programmed, checks, { report: console.log }), true);
    await page.locator('#undoButton').click();
    console.log(JSON.stringify({ model, generatedUnoSketch: true, firmwareBehaviorVerified: true }));
  }

  await openAssistant();
  await page.locator('#schemePrompt').fill('Build a WiFi radio transceiver with a USB interface');
  await page.locator('#generateScheme').click();
  await page.waitForFunction(() => !document.querySelector('#generateScheme')?.disabled,
    null, { timeout: 45000 });
  assert.equal(await page.locator('#componentCount').textContent(), initialCount);
  assert.equal(await dialog.evaluate((element) => element.open), true);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ model, modelSelectionPersisted: Boolean(alternate),
    packagedModelGeneratedUniqueCircuit: true,
    redButtonAndGreenAlwaysOnVerified: true, undoVerified: true,
    unsupportedRequestRejected: true }));
} finally {
  try {
    await app?.close();
  } finally {
    await rm(profile, { recursive: true, force: true, maxRetries: 5 });
  }
}
