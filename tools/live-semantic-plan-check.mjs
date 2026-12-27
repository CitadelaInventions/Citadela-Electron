// Live local-model check for a request that no checked template can complete.
// Run manually; model load and inference time depend on the machine.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { firstWorkspaceWindow, showCircuitTools } from './workspace-window.mjs';
import electronPath from 'electron';

const root = fileURLToPath(new URL('..', import.meta.url));
const prompt = 'A 5 V battery powers a red LED and a buzzer. One pushbutton should activate the LED and buzzer together.';
const executable = process.env.ELECTRON_EXECUTABLE;
const app = await electron.launch({
  executablePath: executable ? path.resolve(root, executable) : electronPath,
  args: executable ? [] : ['.'], cwd: root, env: process.env,
});

let result;
try {
  const page = await firstWorkspaceWindow(app);
  await showCircuitTools(page);
  await page.locator('#openSchemeAssistant').waitFor({ timeout: 30000 });
  const started = Date.now();
  result = await page.evaluate((request) => window.localAI.planCompact(request), prompt);
  const seconds = Math.round((Date.now() - started) / 100) / 10;
  const record = { prompt, seconds, result };
  await fs.mkdir(path.join(root, 'qa'), { recursive: true });
  await fs.writeFile(path.join(root, 'qa/ai-semantic-plan-live.json'),
    `${JSON.stringify(record, null, 2)}\n`);
  console.log(JSON.stringify(record));
  assert.equal(result.available, true, result.reason || 'Local model unavailable');
  const plan = result.plan;
  assert.equal(plan.kind, 'simple-load');
  assert.equal(plan.source, 'battery');
  assert.equal(plan.topology, 'parallel',
    'The model should infer two loads working together independently');
  assert.deepEqual(plan.loads.map(({ type, count }) => [type, count]).sort(),
    [['buzzer', 1], ['led', 1]]);
  assert.equal(plan.switchType, 'button');
  assert.equal(plan.switchCount, 1);
} finally {
  await app.close();
}
