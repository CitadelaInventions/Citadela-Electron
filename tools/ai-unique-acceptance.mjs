// End-to-end, on-device acceptance checks for requests that cannot be answered
// by substituting the stock single-LED schematic. Run manually after a build:
//   node tools/ai-unique-acceptance.mjs
//   node tools/ai-unique-acceptance.mjs --case=status-panel
//   node tools/ai-unique-acceptance.mjs --case=mixed-alert --ui
// Each check calls the same renderer pipeline and Electron local-model IPC as
// Ask AI, then independently tests the solved circuit's requested behavior.
import assert from 'node:assert/strict';
import path from 'node:path';
import { _electron as electron } from 'playwright-core';
import { firstWorkspaceWindow, showCircuitTools } from './workspace-window.mjs';
import electronPath from 'electron';
import { analyzeCircuit } from '../src/circuitModel.js';

const root = path.resolve(import.meta.dirname, '..');
const colors = {
  red: '#f56f57', green: '#38c77b', blue: '#478bff',
};
const cases = [
  {
    id: 'three-independent-leds',
    prompt: 'Build a 9 V battery circuit with exactly three LEDs: red, green, and blue. Give the red LED its own 330 Ω current-limit resistor, the green LED its own 470 Ω resistor, and the blue LED its own 680 Ω resistor. Each LED needs a separate toggle switch, so I can turn on any one color without lighting the others.',
    check(document) {
      assertSupply(document, 9);
      const leds = exactly(document, 'led', 3);
      const resistors = document.components.filter((part) =>
        part.type === 'resistor' && [330, 470, 680].includes(part.params.resistance));
      assert.equal(resistors.length, 3,
        'Each requested current-limit value must occur once.');
      const switches = controls(document);
      assert.equal(switches.length, 3, 'Each LED needs its own manual control.');
      assert.deepEqual(leds.map((part) => part.params.color).sort(),
        Object.values(colors).sort(), 'The three LEDs must have distinct requested colors.');
      assert.deepEqual(resistors.map((part) => part.params.resistance).sort((a, b) => a - b),
        [330, 470, 680], 'Each requested current limit must exist.');
      const off = solve(document, new Set());
      assertDark(leds, off, 'All LEDs must be off when all switches are open.');
      const matched = new Map();
      for (const control of switches) {
        const state = solve(document, new Set([control.id]));
        const activeLeds = leds.filter((part) => current(state, part) > 0.0005);
        const activeResistors = resistors.filter((part) => current(state, part) > 0.0005);
        assert.equal(activeLeds.length, 1,
          `Operating ${control.id} alone must light exactly one LED.`);
        assert.equal(activeResistors.length, 1,
          `Operating ${control.id} alone must feed exactly one current-limit resistor.`);
        const color = Object.entries(colors)
          .find(([, hex]) => activeLeds[0].params.color === hex)?.[0];
        matched.set(color, activeResistors[0].params.resistance);
      }
      assert.deepEqual(Object.fromEntries(matched),
        { red: 330, green: 470, blue: 680 },
        'Each colored LED must use its own requested resistor value.');
      const on = solve(document, new Set(switches.map((part) => part.id)));
      assert.equal(leds.filter((part) => current(on, part) > 0.0005).length, 3,
        'All three branches must work simultaneously.');
    },
  },
  {
    id: 'status-panel',
    prompt: 'Make a 5 V status panel with exactly two LEDs. The red LED lights only while a pushbutton is held. The green LED stays lit whether the button is pressed or released. Give each LED its own 470 Ω current-limit resistor.',
    check(document) {
      assertSupply(document, 5);
      const leds = exactly(document, 'led', 2);
      const resistors = document.components.filter((part) =>
        part.type === 'resistor' && part.params.resistance === 470);
      assert.ok(resistors.length >= 2, 'Both LED branches need 470 Ω current limits.');
      const button = exactly(document, 'pushbutton', 1)[0];
      const red = leds.find((part) => part.params.color === colors.red);
      const green = leds.find((part) => part.params.color === colors.green);
      assert.ok(red && green, 'The indicator colors must match the request.');
      const released = solve(document, new Set());
      const pressed = solve(document, new Set([button.id]));
      assert.ok(current(released, red) < 0.0001 && current(pressed, red) > 0.0005,
        'The red LED must respond to the pushbutton.');
      assert.ok(current(released, green) > 0.0005 && current(pressed, green) > 0.0005,
        'The green LED must stay lit in both button states.');
    },
  },
  {
    id: 'mixed-alert',
    prompt: 'Create a 12 V battery alert panel with a lamp and exactly two LEDs. A single toggle switch turns on the lamp and red LED together. The blue LED stays on even when the switch is open. Put a 330 Ω resistor with the red LED and a 680 Ω resistor with the blue LED.',
    check(document) {
      assertSupply(document, 12);
      const lamp = exactly(document, 'lamp', 1)[0];
      const leds = exactly(document, 'led', 2);
      const resistors = document.components.filter((part) => part.type === 'resistor');
      assert.ok([330, 680].every((value) =>
        resistors.some((part) => part.params.resistance === value)),
      'The two requested resistor values must be present.');
      const switchPart = exactly(document, 'switch', 1)[0];
      const red = leds.find((part) => part.params.color === colors.red);
      const blue = leds.find((part) => part.params.color === colors.blue);
      assert.ok(red && blue, 'The LEDs must have the requested colors.');
      const off = solve(document, new Set());
      const on = solve(document, new Set([switchPart.id]));
      assert.ok(current(off, lamp) < 0.001 && current(on, lamp) > 0.001,
        'The switch must control the lamp.');
      assert.ok(current(off, red) < 0.0001 && current(on, red) > 0.0005,
        'The switch must also control the red LED.');
      assert.ok(current(off, blue) > 0.0005 && current(on, blue) > 0.0005,
        'The blue LED must stay on independently of the switch.');
    },
  },
  {
    id: 'ten-led-banks',
    prompt: 'Build a 5 V indicator panel with exactly ten LEDs in two independent banks. Five red LEDs are controlled by one toggle switch; five blue LEDs are controlled by a second toggle switch. Each LED has its own 330 Ω current-limit resistor. Turning on either bank must not light the other bank.',
    check(document) {
      assertSuppliesAtVoltage(document, 5);
      const leds = exactly(document, 'led', 10);
      const resistors = document.components.filter((part) =>
        part.type === 'resistor' && part.params.resistance === 330);
      const switches = exactly(document, 'switch', 2);
      assert.ok(resistors.length >= 10,
        'Each LED must have its own 330 Ω current limit.');
      assert.equal(leds.filter((part) => part.params.color === colors.red).length, 5);
      assert.equal(leds.filter((part) => part.params.color === colors.blue).length, 5);
      assertDark(leds, solve(document, new Set()),
        'Both LED banks must be off when both switches are open.');
      const litGroups = [];
      for (const control of switches) {
        const state = solve(document, new Set([control.id]));
        const lit = leds.filter((part) => current(state, part) > 0.0005);
        assert.equal(lit.length, 5,
          `Switch ${control.id} alone must light exactly five LEDs.`);
        assert.equal(new Set(lit.map((part) => part.params.color)).size, 1,
          'Each bank must contain only one LED color.');
        litGroups.push(lit[0].params.color);
      }
      assert.deepEqual(litGroups.sort(), [colors.red, colors.blue].sort(),
        'The two switches must control different color banks.');
      const on = solve(document, new Set(switches.map((part) => part.id)));
      assert.equal(leds.filter((part) => current(on, part) > 0.0005).length, 10,
        'All ten LEDs must work when both banks are on.');
    },
  },
];

function exactly(document, type, count) {
  const found = document.components.filter((part) => part.type === type);
  assert.equal(found.length, count, `Expected exactly ${count} ${type} component(s).`);
  return found;
}

function controls(document) {
  return document.components.filter((part) =>
    part.type === 'switch' || part.type === 'pushbutton');
}

function assertSupply(document, voltage) {
  const supplies = document.components.filter((part) =>
    part.type === 'battery' || part.type === 'vsource');
  assert.equal(supplies.length, 1, 'Expected one DC supply.');
  assertSuppliesAtVoltage(document, voltage);
}

function assertSuppliesAtVoltage(document, voltage) {
  const supplies = document.components.filter((part) =>
    part.type === 'battery' || part.type === 'vsource');
  assert.ok(supplies.length >= 1, 'Expected a DC supply.');
  assert.ok(supplies.every((part) =>
    Math.abs(part.params.voltage - voltage) < 0.01),
  `Every supply must be ${voltage} V.`);
}

function solve(document, activeIds) {
  const circuit = structuredClone(document);
  for (const part of circuit.components) {
    if (part.type === 'switch') part.params.closed = activeIds.has(part.id);
    if (part.type === 'pushbutton') part.params.pressed = activeIds.has(part.id);
  }
  let state = null;
  let result;
  for (let frame = 0; frame < 20; frame += 1) {
    result = analyzeCircuit(circuit, 1 / 60, state);
    state = result.state;
  }
  assert.ok(result.converged && result.warnings.length === 0,
    `The circuit must solve: ${result.warnings.join('; ')}`);
  return result.componentReadouts;
}

function current(readouts, part) {
  return Math.abs(readouts[part.id]?.current || 0);
}

function assertDark(parts, readouts, message) {
  assert.ok(parts.every((part) => current(readouts, part) < 0.0001), message);
}

function modelDraftSummary(draft, error = '') {
  if (!draft) return null;
  const summary = { attempt: draft.attempt, capturedCharacters: draft.raw.length };
  try {
    const parsed = JSON.parse(draft.raw);
    const parts = Array.isArray(parsed.components) ? parsed.components : [];
    const netPins = new Map();
    for (const part of parts) for (const [pin, net] of Object.entries(part.nets || {})) {
      if (!netPins.has(net)) netPins.set(net, []);
      netPins.get(net).push(`${part.id}.${pin}`);
    }
    summary.components = parts.length;
    summary.types = Object.fromEntries([...new Set(parts.map((part) => part.type))]
      .map((type) => [type, parts.filter((part) => part.type === type).length]));
    summary.singletonNets = [...netPins].filter(([, pins]) => pins.length === 1)
      .slice(0, 12).map(([net, pins]) => `${net}: ${pins[0]}`);
  } catch {
    summary.truncatedOrMalformed = true;
    const failedNet = error.match(/Net ([A-Za-z0-9_]+) has only/);
    if (failedNet) {
      const position = draft.raw.indexOf(failedNet[1]);
      if (position >= 0) {
        summary.failedNetContext = draft.raw.slice(Math.max(0, position - 90),
          Math.min(draft.raw.length, position + 120));
      }
    }
  }
  return summary;
}

function modelDebugSummary(trace, error, from = 0) {
  if (!trace) return undefined;
  return {
    stderrCaptured: trace.stderrCaptured,
    lastDraft: modelDraftSummary(trace.drafts.at(-1), error),
    timings: trace.timings.slice(from).slice(-4),
    modelFailure: trace.failures.at(-1),
  };
}

const selected = process.argv.find((arg) => arg.startsWith('--case='))?.slice(7);
const requests = selected ? cases.filter(({ id }) => id === selected) : cases;
const throughUi = process.argv.includes('--ui');
if (!requests.length) throw new Error(`Unknown acceptance case: ${selected}`);
const executable = process.env.ELECTRON_EXECUTABLE
  ? path.resolve(root, process.env.ELECTRON_EXECUTABLE) : electronPath;
const app = await electron.launch({
  executablePath: executable,
  args: process.env.ELECTRON_EXECUTABLE ? [] : ['.'],
  cwd: root, env: process.env,
});
const modelTrace = process.env.CITADELA_AI_DEBUG === '1'
  ? { drafts: [], timings: [], failures: [], stderrCaptured: Boolean(app.process().stderr) }
  : null;
if (modelTrace?.stderrCaptured) {
  let pending = '';
  let collectingDraft = false;
  const recordLine = (line) => {
    const draft = line.match(/Local circuit draft (\d+):\s*(.*)$/);
    if (draft) {
      modelTrace.drafts.push({ attempt: Number(draft[1]), raw: draft[2] });
      modelTrace.drafts = modelTrace.drafts.slice(-8);
      collectingDraft = true;
      return;
    }
    const timing = line.match(/Local model timing:\s*(\{.*\})/);
    if (timing) {
      try { modelTrace.timings.push(JSON.parse(timing[1])); } catch { /* diagnostic only */ }
      modelTrace.timings = modelTrace.timings.slice(-16);
      collectingDraft = false;
      return;
    }
    const failure = line.match(/Local circuit generation exhausted:\s*(.*)$/);
    if (failure) {
      modelTrace.failures.push(failure[1].slice(0, 240));
      modelTrace.failures = modelTrace.failures.slice(-8);
      collectingDraft = false;
      return;
    }
    const currentDraft = modelTrace.drafts.at(-1);
    if (collectingDraft && currentDraft && currentDraft.raw.length < 8000) {
      currentDraft.raw += `\n${line}`;
    }
  };
  app.process().stderr.on('data', (chunk) => {
    pending = (pending + chunk.toString('utf8')).slice(-16000);
    let newline;
    while ((newline = pending.indexOf('\n')) >= 0) {
      recordLine(pending.slice(0, newline));
      pending = pending.slice(newline + 1);
    }
  });
}
app.process().on('exit', (code, signal) => {
  console.error(JSON.stringify({ event: 'electron-exit', code, signal }));
});
app.on('close', () => {
  console.error(JSON.stringify({ event: 'electron-close' }));
});

try {
  const page = await firstWorkspaceWindow(app);
  page.on('crash', () => console.error(JSON.stringify({ event: 'renderer-crash' })));
  page.on('close', () => console.error(JSON.stringify({ event: 'renderer-close' })));
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await showCircuitTools(page);
  await page.locator('#openSchemeAssistant').waitFor();
  const results = [];
  for (const test of requests) {
    const started = Date.now();
    const debugTimingStart = modelTrace?.timings.length || 0;
    const answer = throughUi ? await (async () => {
      await showCircuitTools(page);
      await page.locator('#openSchemeAssistant').click();
      await page.locator('#schemePrompt').fill(test.prompt);
      await page.locator('#generateScheme').click();
      await page.waitForFunction(() => {
        const dialog = document.querySelector('#schemeAssistantDialog');
        const button = document.querySelector('#generateScheme');
        const status = document.querySelector('#schemeAssistantStatus');
        return !dialog?.open || !button?.disabled && status?.classList.contains('is-error');
      }, null, { timeout: 720000 });
      const error = await page.locator('#schemeAssistantDialog').evaluate((dialog) =>
        dialog.open ? document.querySelector('#schemeAssistantStatus')?.textContent : null);
      if (error) return { error };
      return { source: 'Ask AI UI',
        document: await page.evaluate(() => window.previewSync.latest()) };
    })() : await page.evaluate(async (prompt) => {
      const [{ buildPromptScheme }, { COMPONENT_LIST }] = await Promise.all([
        import('../src/aiSchemePipeline.js'),
        import('../src/componentCatalog.js'),
      ]);
      const catalog = COMPONENT_LIST.map((part) => ({
        type: part.type, label: part.label,
        pins: part.pins.map((pin) => pin.id), defaults: part.defaults,
      }));
      try {
        const result = await buildPromptScheme(prompt, {
          planCompact: (request) => window.localAI.planCompact(request),
          planGroups: (request, feedback) => window.localAI.planGroups(request, feedback),
          generate: (request, items, repair) =>
            window.localAI.generate(request, items, repair),
          catalog,
        });
        return { source: result.source, model: result.model,
          attempts: result.attempts, document: result.document };
      } catch (error) {
        return { error: error?.message || String(error) };
      }
    }, test.prompt);
    const outcome = { id: test.id, prompt: test.prompt,
      seconds: Math.round((Date.now() - started) / 100) / 10,
      source: answer.source, model: answer.model, attempts: answer.attempts,
      components: answer.document?.components.map((part) => ({
        id: part.id, type: part.type,
        ...(['battery', 'vsource'].includes(part.type)
          ? { voltage: part.params.voltage } : {}),
        ...(part.type === 'led' ? { color: part.params.color } : {}),
        ...(part.type === 'resistor' ? { resistance: part.params.resistance } : {}),
      })) };
    try {
      if (answer.error) throw new Error(answer.error);
      assert.deepEqual(pageErrors, [], 'The renderer must not raise an uncaught error.');
      assert.notEqual(answer.source, 'checked',
        'A stock checked schematic cannot satisfy this unique request.');
      test.check(answer.document);
      outcome.pass = true;
    } catch (error) {
      outcome.pass = false;
      outcome.error = error?.message || String(error);
      if (modelTrace) outcome.modelDebug = modelDebugSummary(modelTrace,
        outcome.error, debugTimingStart);
      if (answer.document) {
        outcome.wires = answer.document.wires.map((wire) =>
          `${wire.from.componentId}.${wire.from.pin}—${wire.to.componentId}.${wire.to.pin}`);
        try {
          const off = solve(answer.document, new Set());
          outcome.openControlCurrents = answer.document.components
            .filter((part) => ['led', 'lamp', 'resistor'].includes(part.type))
            .map((part) => ({ id: part.id, current: current(off, part) }));
        } catch (diagnosticError) {
          outcome.solveError = diagnosticError.message;
        }
      }
      process.exitCode = 1;
    }
    results.push(outcome);
    console.log(JSON.stringify(outcome));
  }
  console.log(JSON.stringify({ passed: results.filter((item) => item.pass).length,
    total: results.length }));
} catch (error) {
  if (modelTrace) console.error(JSON.stringify({ event: 'acceptance-error',
    error: error?.message || String(error),
    modelDebug: modelDebugSummary(modelTrace, error?.message || '') }));
  throw error;
} finally {
  await app.close();
}
