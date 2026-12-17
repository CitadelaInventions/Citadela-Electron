// Manual end-to-end evaluation of the *model*, bypassing checked prompt builders.
// Examples:
//   node tools/ai-eval.mjs --list
//   node tools/ai-eval.mjs --case high_pass --case buzzer --json qa/ai-eval.json
//   CITADELA_LOCAL_AI_MODEL=qwen3.5:4b-q4_K_M node tools/ai-eval.mjs --limit 4
//   ELECTRON_EXECUTABLE='/Applications/Citadela Electron.app/Contents/MacOS/Citadela Electron' node tools/ai-eval.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { firstWorkspaceWindow } from './workspace-window.mjs';
import electronPath from 'electron';
import { COMPONENT_LIST } from '../src/componentCatalog.js';
import { analyzeCircuit } from '../src/circuitModel.js';
import { validateGeneratedCircuit } from '../src/generatedCircuitValidator.js';
import { missingRequestedComponents } from '../src/aiPromptCoverage.js';
import { missingRequestedBehavior } from '../src/aiBehaviorValidator.js';
import { missingRequestedValues } from '../src/aiValueCoverage.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const catalog = COMPONENT_LIST.map((item) => ({
  type: item.type, label: item.label,
  pins: item.pins.map((pin) => pin.id), defaults: item.defaults,
}));

function parseArgs(argv) {
  const options = { ids: [], limit: Infinity, timeoutMs: 240000,
    repairs: 3, json: null, list: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--list') options.list = true;
    else if (arg === '--case') options.ids.push(argv[++index]);
    else if (arg === '--limit') options.limit = Number(argv[++index]);
    else if (arg === '--timeout-ms') options.timeoutMs = Number(argv[++index]);
    else if (arg === '--repairs') options.repairs = Number(argv[++index]);
    else if (arg === '--json') options.json = argv[++index];
    else throw new Error(`Unknown option: ${arg}`);
  }
  if (!Number.isInteger(options.limit) && options.limit !== Infinity || options.limit < 1 ||
      !Number.isInteger(options.timeoutMs) || options.timeoutMs < 1000 ||
      options.timeoutMs > 600000 || !Number.isInteger(options.repairs) ||
      options.repairs < 0 || options.repairs > 3 || options.ids.some((id) => !id)) {
    throw new Error('Use --limit N (N ≥ 1), --timeout-ms N (1000–600000), and --repairs N (0–3).');
  }
  return options;
}

function netMap(document) {
  const parent = new Map();
  const key = (end) => `${end.componentId}:${end.pin}`;
  const find = (name) => {
    if (!parent.has(name)) parent.set(name, name);
    const next = parent.get(name);
    if (next === name) return name;
    const rootName = find(next);
    parent.set(name, rootName);
    return rootName;
  };
  for (const wire of document.wires) parent.set(find(key(wire.to)), find(key(wire.from)));
  return (component, pin) => find(`${component.id}:${pin}`);
}

function byType(document, type) {
  return document.components.filter((component) => component.type === type);
}

const near = (value, target, tolerance = 0.1) =>
  Number.isFinite(value) && Math.abs(value - target) <= target * tolerance;

function solve(document, modify = () => {}, steps = 18, dt = 1 / 60) {
  const circuit = structuredClone(document);
  modify(circuit);
  let state = null;
  let result;
  for (let step = 0; step < steps; step += 1) {
    result = analyzeCircuit(circuit, dt, state);
    state = result.state;
    if (!result.converged || result.warnings.length) {
      throw new Error(`Solver warning: ${result.warnings.join('; ') || 'nonconverged'}`);
    }
  }
  return result;
}

function checkBatteryResistor(document) {
  const battery = byType(document, 'battery').find((part) =>
    near(part.params.voltage, 9));
  const resistor = byType(document, 'resistor').find((part) =>
    near(part.params.resistance, 1000));
  const meter = byType(document, 'voltmeter')[0];
  if (!battery || !resistor || !meter) {
    return 'Needs a 9 V battery, 1 kΩ resistor, and voltmeter.';
  }
  const net = netMap(document);
  const resistorNets = [net(resistor, 'a'), net(resistor, 'b')];
  const meterNets = [net(meter, 'a'), net(meter, 'b')];
  if (!resistorNets.every((item) => meterNets.includes(item))) {
    return 'Voltmeter must measure across the resistor.';
  }
  const result = solve(document);
  return Math.abs(result.componentReadouts[resistor.id]?.current || 0) > 0.005
    ? null : 'The resistor is not powered.';
}

function checkHighPass(document) {
  const source = byType(document, 'acsource')[0];
  const ground = byType(document, 'ground')[0];
  const capacitors = byType(document, 'capacitor');
  const resistors = byType(document, 'resistor');
  const meters = byType(document, 'voltmeter');
  if (!source || !ground || !capacitors.length || !resistors.length || !meters.length) {
    return 'Needs AC source, series capacitor, load resistor, ground, and output voltmeter.';
  }
  if (!near(source.params.frequency, 1) ||
      !capacitors.some((part) => near(part.params.capacitance, 1e-6)) ||
      !resistors.some((part) => near(part.params.resistance, 10000))) {
    return 'Requested 1 Hz, 1 µF, and 10 kΩ values were not preserved.';
  }
  const net = netMap(document);
  const supply = net(source, 'p');
  const zero = net(ground, 'g');
  if (net(source, 'n') !== zero) return 'AC source return is not grounded.';
  for (const capacitor of capacitors) for (const resistor of resistors) {
    const capNets = [net(capacitor, 'a'), net(capacitor, 'b')];
    const resNets = [net(resistor, 'a'), net(resistor, 'b')];
    const junction = capNets.find((candidate) => resNets.includes(candidate) &&
      capNets.some((candidateNet) => candidateNet === supply) &&
      resNets.some((candidateNet) => candidateNet === zero));
    if (!junction || junction === supply || junction === zero) continue;
    if (meters.some((meter) => {
      const meterNets = [net(meter, 'a'), net(meter, 'b')];
      return meterNets.includes(junction) && meterNets.includes(zero);
    })) return null;
  }
  return 'Capacitor must precede the grounded resistor, with output measured across the resistor.';
}

function checkSwitchedBuzzer(document) {
  const buzzers = byType(document, 'buzzer');
  const switches = document.components.filter((part) =>
    part.type === 'switch' || part.type === 'pushbutton');
  if (!byType(document, 'battery').some((part) => near(part.params.voltage, 9)) ||
      !buzzers.length || !switches.length) {
    return 'Needs a battery, buzzer, and manual switch.';
  }
  const setSwitches = (circuit, on) => {
    for (const part of circuit.components) {
      if (part.type === 'switch') part.params.closed = on;
      if (part.type === 'pushbutton') part.params.pressed = on;
    }
  };
  const off = solve(document, (circuit) => setSwitches(circuit, false));
  const on = solve(document, (circuit) => setSwitches(circuit, true));
  return buzzers.some((buzzer) => {
    const offCurrent = Math.abs(off.componentReadouts[buzzer.id]?.current || 0);
    const onCurrent = Math.abs(on.componentReadouts[buzzer.id]?.current || 0);
    return onCurrent > 0.01 && onCurrent > offCurrent * 20 + 0.005;
  }) ? null : 'Closing the switch does not turn the buzzer on.';
}

function checkParallelLamps(document) {
  const lamps = byType(document, 'lamp');
  if (!byType(document, 'battery').some((part) => near(part.params.voltage, 9)) ||
      lamps.length !== 2) {
    return 'Needs one battery and exactly two lamps.';
  }
  const net = netMap(document);
  const first = [net(lamps[0], 'a'), net(lamps[0], 'b')].sort();
  const second = [net(lamps[1], 'a'), net(lamps[1], 'b')].sort();
  if (first[0] !== second[0] || first[1] !== second[1] || first[0] === first[1]) {
    return 'Both lamps must connect across the same two nodes in parallel.';
  }
  const live = solve(document);
  return lamps.every((lamp) => Math.abs(live.componentReadouts[lamp.id]?.current || 0) > 0.01)
    ? null : 'One or both lamps are unpowered.';
}

function checkPotDivider(document) {
  const pot = byType(document, 'potentiometer')[0];
  const meter = byType(document, 'voltmeter')[0];
  const source = byType(document, 'vsource')[0] || byType(document, 'battery')[0];
  const ground = byType(document, 'ground')[0];
  if (!pot || !meter || !source || !ground) {
    return 'Needs a source, three-terminal potentiometer, ground, and wiper voltmeter.';
  }
  if (!near(source.params.voltage, 5)) return 'Requested 5 V supply was not preserved.';
  const net = netMap(document);
  const ends = [net(pot, 'a'), net(pot, 'b')];
  const supply = net(source, 'p');
  const zero = net(ground, 'g');
  const meterNets = [net(meter, 'a'), net(meter, 'b')];
  if (!ends.includes(supply) || !ends.includes(zero) ||
      !meterNets.includes(net(pot, 'w')) || !meterNets.includes(zero)) {
    return 'Potentiometer ends must span supply and ground; meter must measure wiper to ground.';
  }
  const at = (position) => solve(document, (circuit) => {
    circuit.components.find((part) => part.id === pot.id).params.position = position;
  }).componentReadouts[meter.id]?.voltage;
  const low = at(0.2);
  const high = at(0.8);
  return Number.isFinite(low) && Number.isFinite(high) && Math.abs(high - low) > 1
    ? null : 'Moving the potentiometer wiper does not change the measured output.';
}

function checkRectifier(document) {
  const source = byType(document, 'acsource')[0];
  const diode = byType(document, 'diode')[0] || byType(document, 'schottky')[0];
  const resistors = byType(document, 'resistor');
  const meter = byType(document, 'voltmeter')[0];
  if (!source || !diode || !resistors.length || !meter) {
    return 'Needs an AC source, diode, resistor load, and output voltmeter.';
  }
  if (!near(source.params.amplitude, 5) || !near(source.params.frequency, 1)) {
    return 'Requested 5 V, 1 Hz, and 1 kΩ values were not preserved.';
  }
  const net = netMap(document);
  const meterNets = [net(meter, 'a'), net(meter, 'b')];
  const load = resistors.find((resistor) => {
    const resNets = [net(resistor, 'a'), net(resistor, 'b')];
    return resNets.every((item) => meterNets.includes(item));
  });
  if (!load) {
    return 'Output voltmeter must measure across the load resistor.';
  }
  if (!near(load.params.resistance, 1000)) return 'Requested 1 kΩ load was not preserved.';
  const circuit = structuredClone(document);
  circuit.components.find((part) => part.id === source.id).params.frequency = 1;
  let state = null;
  const output = [];
  for (let frame = 0; frame < 60; frame += 1) {
    const result = analyzeCircuit(circuit, 1 / 60, state);
    state = result.state;
    if (!result.converged || result.warnings.length) return 'Rectifier simulation did not converge.';
    if (frame === 14 || frame === 44) output.push(result.componentReadouts[meter.id]?.voltage);
  }
  const magnitudes = output.map((value) => Math.abs(value || 0)).sort((a, b) => a - b);
  return magnitudes[1] > 0.5 && magnitudes[0] < magnitudes[1] * 0.2
    ? null : 'Output is not suppressed on one AC half-cycle.';
}

function checkNpnAmplifier(document) {
  const transistor = byType(document, 'npn')[0];
  const source = byType(document, 'acsource')[0];
  const meter = byType(document, 'voltmeter')[0];
  if (!transistor || !source || !meter || byType(document, 'resistor').length < 2 ||
      !byType(document, 'capacitor').length ||
      !byType(document, 'vsource').some((part) => near(part.params.voltage, 5))) {
    return 'Needs NPN, DC supply, AC input, coupling capacitor, bias and collector resistors, and output meter.';
  }
  const net = netMap(document);
  if (![net(meter, 'a'), net(meter, 'b')].includes(net(transistor, 'c'))) {
    return 'Output meter does not measure the collector node.';
  }
  const circuit = structuredClone(document);
  circuit.components.find((part) => part.id === source.id).params.frequency = 2;
  let state = null;
  const samples = [];
  for (let frame = 0; frame < 120; frame += 1) {
    const result = analyzeCircuit(circuit, 1 / 60, state);
    state = result.state;
    if (!result.converged || result.warnings.length) return 'Amplifier simulation did not converge.';
    if (frame >= 60) samples.push(result.componentReadouts[meter.id]?.voltage);
  }
  const valid = samples.filter(Number.isFinite);
  return valid.length === samples.length && Math.max(...valid) - Math.min(...valid) > 0.1
    ? null : 'Collector output does not respond to the AC input.';
}

function checkMotorSwitch(document) {
  const transistor = byType(document, 'nmos')[0];
  const motor = byType(document, 'dc_motor')[0];
  const input = byType(document, 'logic_input')[0];
  const diode = byType(document, 'diode')[0] || byType(document, 'schottky')[0];
  if (!transistor || !motor || !input || !diode) {
    return 'Needs NMOS, motor, logic input, and flyback diode.';
  }
  if (!byType(document, 'vsource').some((part) => near(part.params.voltage, 12)) &&
      !byType(document, 'battery').some((part) => near(part.params.voltage, 12))) {
    return 'Requested 12 V motor supply was not preserved.';
  }
  const current = (value) => solve(document, (circuit) => {
    circuit.components.find((part) => part.id === input.id).params.value = value;
  }, 30).componentReadouts[motor.id]?.current;
  const off = Math.abs(current(false) || 0);
  const on = Math.abs(current(true) || 0);
  return on > 0.01 && on > off * 5 + 0.005
    ? null : 'Logic input does not switch motor current.';
}

const CASES = [
  { id: 'battery_resistor', prompt: 'Build a 9 V battery powering a 1 kΩ resistor, with a voltmeter across the resistor.', check: checkBatteryResistor },
  { id: 'high_pass', prompt: 'Build a 1 Hz RC high-pass filter using a 1 µF series capacitor, a 10 kΩ resistor to ground, an AC source, and a voltmeter across the resistor.', check: checkHighPass },
  { id: 'buzzer', prompt: 'Make a 9 V battery-powered buzzer controlled by a manual switch.', check: checkSwitchedBuzzer },
  { id: 'parallel_lamps', prompt: 'Build a 9 V battery powering two lamps in parallel.', check: checkParallelLamps },
  { id: 'pot_divider', prompt: 'Build a 5 V potentiometer voltage divider with a voltmeter measuring the wiper output.', check: checkPotDivider },
  { id: 'rectifier', prompt: 'Build a half-wave rectifier using a 5 V 1 Hz AC source, one diode, a 1 kΩ load resistor, ground, and a voltmeter across the load.', check: checkRectifier },
  { id: 'npn_amplifier', prompt: 'Build a common-emitter NPN transistor amplifier with a 5 V DC supply, collector resistor, base bias resistor, capacitor-coupled AC input, and voltmeter at the collector.', check: checkNpnAmplifier },
  { id: 'motor_switch', prompt: 'Drive a DC motor from a 12 V supply with an N-channel MOSFET, logic input, and flyback diode.', check: checkMotorSwitch },
];

const options = parseArgs(process.argv.slice(2));
if (options.list) {
  for (const item of CASES) console.log(`${item.id}\t${item.prompt}`);
  process.exit(0);
}
const knownIds = new Set(CASES.map((item) => item.id));
for (const id of options.ids) assert.ok(knownIds.has(id), `Unknown case: ${id}`);
const selected = (options.ids.length ? CASES.filter((item) => options.ids.includes(item.id)) : CASES)
  .slice(0, options.limit);
assert.ok(selected.length, 'Select at least one case.');

const packaged = process.env.ELECTRON_EXECUTABLE;
const app = await electron.launch({
  executablePath: packaged ? path.resolve(root, packaged) : electronPath,
  args: packaged ? [] : ['.'], cwd: root, env: process.env,
});
if (process.env.CITADELA_AI_DEBUG === '1') {
  app.process().stderr?.on('data', (chunk) => process.stderr.write(chunk));
}
const results = [];
try {
  const page = await firstWorkspaceWindow(app);
  for (const item of selected) {
    const started = Date.now();
    const attempts = [];
    let response;
    let repair = null;
    let timedOut = false;
    try {
      for (let attempt = 0; attempt <= options.repairs; attempt += 1) {
        const remaining = options.timeoutMs - (Date.now() - started);
        if (remaining <= 0) {
          timedOut = true;
          throw new Error(`Evaluation exceeded ${options.timeoutMs} ms`);
        }
        let timer;
        const attemptStarted = Date.now();
        try {
          response = await Promise.race([
            page.evaluate((input) => window.localAI.generate(
              input.prompt, input.catalog, input.repair || undefined),
            { prompt: item.prompt, catalog, repair }),
            new Promise((_, reject) => { timer = setTimeout(() => {
              timedOut = true;
              reject(new Error(`Evaluation exceeded ${options.timeoutMs} ms`));
            }, remaining); }),
          ]);
        } finally {
          clearTimeout(timer);
        }
        const result = {
          number: attempt + 1,
          seconds: Math.round((Date.now() - attemptStarted) / 100) / 10,
          model: response?.model || null,
          available: response?.available === true,
          supported: response?.supported === true,
          components: response?.proposal?.components?.length || 0,
          wires: response?.proposal?.wires?.length || 0,
          valid: false, behavior: false, issue: response?.reason || null,
        };
        if (response?.available && response?.supported && response?.proposal) {
          try {
            const accepted = validateGeneratedCircuit(response, item.prompt);
            result.valid = true;
            result.types = accepted.document.components.map((part) => part.type);
            const missing = missingRequestedComponents(item.prompt, accepted.document);
            const behaviorIssues = missingRequestedBehavior(item.prompt, accepted.document);
            const valueIssues = missingRequestedValues(item.prompt, accepted.document);
            const issue = missing.length ? `Missing requested ${missing.join(', ')}`
              : behaviorIssues[0] || valueIssues[0] || item.check(accepted.document);
            result.behavior = !issue;
            result.issue = issue || null;
          } catch (error) {
            result.issue = error.message;
          }
        }
        attempts.push(result);
        if (result.behavior || !response?.available || !response?.supported ||
            !response?.repairId || attempt === options.repairs) break;
        repair = { repairId: response.repairId, error: result.issue };
      }
      const last = attempts.at(-1);
      const result = { ...last, id: item.id, prompt: item.prompt,
        seconds: Math.round((Date.now() - started) / 100) / 10, attempts };
      results.push(result);
      console.log(JSON.stringify(result));
    } catch (error) {
      const result = { id: item.id, prompt: item.prompt,
        seconds: Math.round((Date.now() - started) / 100) / 10,
        model: null, available: false, supported: false, components: 0, wires: 0,
        valid: false, behavior: false, issue: error.message, attempts };
      results.push(result);
      console.log(JSON.stringify(result));
      if (timedOut) break; // The outstanding model call cannot be cancelled safely.
    }
  }
} finally {
  await app.close();
}
const summary = { total: results.length,
  available: results.filter((item) => item.available).length,
  valid: results.filter((item) => item.valid).length,
  behavior: results.filter((item) => item.behavior).length,
  repaired: results.filter((item) => item.behavior && item.attempts.length > 1).length,
  model: [...new Set(results.map((item) => item.model).filter(Boolean))],
};
console.log(JSON.stringify({ summary }));
if (options.json) {
  const filename = path.resolve(root, options.json);
  await fs.mkdir(path.dirname(filename), { recursive: true });
  await fs.writeFile(filename, `${JSON.stringify({ summary, results }, null, 2)}\n`);
}
