// End-to-end check for the bundled/on-device model's bounded intent parser.
// Run manually because model output and first-load time vary by machine.
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { firstWorkspaceWindow } from './workspace-window.mjs';
import electronPath from 'electron';

const root = fileURLToPath(new URL('..', import.meta.url));
const packaged = process.env.ELECTRON_EXECUTABLE;
const app = await electron.launch({
  executablePath: packaged ? path.resolve(root, packaged) : electronPath,
  args: packaged ? [] : ['.'], cwd: root, env: process.env,
});

try {
  const page = await firstWorkspaceWindow(app);
  const cases = [
    ['Build an electric heater with a switch', 'heater-switch'],
    ['Make a keyboard using rows and columns and resistors', 'keyboard-matrix'],
    ['Make counting transistor logic', 'transistor-counter'],
  ];
  const results = [];
  for (const [prompt, expected] of cases) {
    const started = Date.now();
    const result = await page.evaluate((input) => window.localAI.plan(input), prompt);
    const seconds = Math.round((Date.now() - started) / 100) / 10;
    assert.equal(result.available, true, `${prompt}: ${result.reason || 'model unavailable'}`);
    assert.equal(result.kind, expected, `${prompt}: wrong circuit kind`);
    results.push({ prompt, kind: result.kind, model: result.model, seconds });
  }
  console.log(JSON.stringify(results));
} finally {
  await app.close();
}
