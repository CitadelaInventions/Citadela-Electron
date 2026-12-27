import assert from 'node:assert/strict';
import path from 'node:path';
import { _electron as electron } from 'playwright-core';
import { firstWorkspaceWindow, showCircuitTools } from './workspace-window.mjs';
import electronPath from 'electron';

const root = path.resolve(import.meta.dirname, '..');
const prompt = 'Build a 5 V indicator panel with exactly ten LEDs in two independent banks. Five red LEDs are controlled by one toggle switch; five blue LEDs are controlled by a second toggle switch. Each LED has its own 330 Ω current-limit resistor. Turning on either bank must not light the other bank.';
const app = await electron.launch({ executablePath: electronPath, args: ['.'],
  cwd: root, env: process.env });
try {
  const page = await firstWorkspaceWindow(app);
  await showCircuitTools(page);
  await page.locator('#openSchemeAssistant').waitFor();
  const started = Date.now();
  const response = await page.evaluate((request) => window.localAI.planGroups(request), prompt);
  assert.equal(response.available, true, response.reason);
  assert.equal(response.plan.supported, true, response.plan.reason);
  assert.equal(response.plan.source.voltage, 5);
  const groups = response.plan.groups.filter((group) => group.type === 'led');
  assert.equal(groups.reduce((sum, group) => sum + group.count, 0), 10);
  assert.deepEqual(groups.map(({ color, count }) => ({ color, count }))
    .sort((a, b) => a.color.localeCompare(b.color)),
  [{ color: 'blue', count: 5 }, { color: 'red', count: 5 }]);
  assert.ok(groups.every((group) => group.resistorOhms === 330 &&
    group.controlType === 'switch' && group.controlScope === 'group'));
  assert.equal(new Set(groups.map((group) => group.controlKey)).size, 2);
  console.log(JSON.stringify({ seconds: Math.round((Date.now() - started) / 100) / 10,
    model: response.model, source: response.plan.source, groups }));
} finally {
  await app.close();
}
