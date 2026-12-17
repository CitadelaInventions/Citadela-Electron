// Live local-model check for semantic object inference, without named parts.
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { firstWorkspaceWindow } from './workspace-window.mjs';
import electronPath from 'electron';
import { buildPromptScheme, missingSchemeRequirements } from '../src/aiSchemePipeline.js';
import { COMPONENT_LIST } from '../src/componentCatalog.js';
import { analyzeCircuit } from '../src/circuitModel.js';

const prompt = 'Make a light and a sound when I press a button';
const root = fileURLToPath(new URL('..', import.meta.url));
const executable = process.env.ELECTRON_EXECUTABLE;
const app = await electron.launch({
  executablePath: executable ? path.resolve(root, executable) : electronPath,
  args: executable ? [] : ['.'], cwd: root, env: process.env,
});

try {
  const page = await firstWorkspaceWindow(app);
  const started = Date.now();
  const intent = await page.evaluate((request) =>
    window.localAI.planCompact(request), prompt);
  assert.equal(intent.available, true, intent.reason || 'The local model is unavailable.');
  const result = await buildPromptScheme(prompt, {
    planCompact: async () => intent,
    generate: async () => { throw new Error('Semantic plan did not compile.'); },
    catalog: COMPONENT_LIST.map((part) => ({
      type: part.type, label: part.label,
      pins: part.pins.map((pin) => pin.id), defaults: part.defaults,
    })),
  });
  assert.equal(result.source, 'model-compiled',
    'The model should infer and compile this indirect objective.');
  const light = result.document.components.find((part) =>
    part.type === 'led' || part.type === 'lamp');
  const sound = result.document.components.find((part) => part.type === 'buzzer');
  assert.ok(light, 'The plan must infer a visible light component.');
  assert.ok(sound, 'The plan must infer a sound component.');
  assert.ok(result.document.components.some((part) => part.type === 'pushbutton'),
    'The plan must infer a momentary button.');
  assert.deepEqual(missingSchemeRequirements(prompt, result.document), []);

  const current = (pressed, id) => {
    const circuit = structuredClone(result.document);
    for (const part of circuit.components) {
      if (part.type === 'pushbutton') part.params.pressed = pressed;
    }
    let state = null;
    let reading;
    for (let step = 0; step < 24; step += 1) {
      reading = analyzeCircuit(circuit, 1 / 60, state);
      state = reading.state;
    }
    assert.equal(reading.converged, true);
    assert.deepEqual(reading.warnings, []);
    return Math.abs(reading.componentReadouts[id]?.current || 0);
  };
  for (const part of [light, sound]) {
    const off = current(false, part.id);
    const on = current(true, part.id);
    assert.ok(on > 0.0001 && on > off * 8 + 0.00005,
      `${part.type} does not respond to the button.`);
  }
  console.log(JSON.stringify({ passed: true,
    seconds: Math.round((Date.now() - started) / 100) / 10,
    model: intent.model, plan: intent.plan,
    source: result.source,
    components: result.document.components.map((part) => part.type),
    wires: result.document.wires.length }));
} finally {
  await app.close();
}
