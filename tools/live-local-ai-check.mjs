// Manual end-to-end check for a locally installed Ollama model. Model output is
// nondeterministic, so this is deliberately not part of the deterministic suite.
import { _electron as electron } from 'playwright-core';
import { firstWorkspaceWindow } from './workspace-window.mjs';
import electronPath from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { COMPONENT_LIST } from '../src/componentCatalog.js';
import { validateGeneratedCircuit } from '../src/generatedCircuitValidator.js';

const prompt = process.argv.slice(2).join(' ') ||
  'Build a 9 V NPN transistor inverter with a 2.2 kOhm collector resistor, a 6.8 kOhm base resistor, a logic input, and an output voltmeter';
const catalog = COMPONENT_LIST.map((item) => ({
  type: item.type, label: item.label,
  pins: item.pins.map((pin) => pin.id), defaults: item.defaults,
}));
const root = fileURLToPath(new URL('..', import.meta.url));
const packaged = process.env.ELECTRON_EXECUTABLE;
const app = await electron.launch({
  executablePath: packaged ? path.resolve(root, packaged) : electronPath,
  args: packaged ? [] : ['.'], cwd: root,
  env: process.env,
});
if (process.env.CITADELA_AI_DEBUG === '1') {
  app.process().stderr?.on('data', (chunk) => process.stderr.write(chunk));
}
try {
  const page = await firstWorkspaceWindow(app);
  const started = Date.now();
  const result = await page.evaluate((input) =>
    window.localAI.generate(input.prompt, input.catalog), { prompt, catalog });
  const report = {
    seconds: Math.round((Date.now() - started) / 100) / 10,
    available: result.available, supported: result.supported,
    reason: result.reason, model: result.model,
    components: result.proposal?.components.map((part) => `${part.id}:${part.type}`),
    wires: result.proposal?.wires.length,
  };
  if (result.proposal) {
    try {
      const accepted = validateGeneratedCircuit(result, prompt);
      report.validation = 'accepted';
      report.resistances = accepted.document.components
        .filter((part) => part.type === 'resistor').map((part) => part.params.resistance);
    } catch (error) { report.validation = error.message; }
  }
  console.log(JSON.stringify(report));
} finally { await app.close(); }
