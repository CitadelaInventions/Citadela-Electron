import { analyzeCircuit } from './circuitModel.js';
import { getComponentDefinition } from './componentCatalog.js';
import { createUnoFleet } from './unoRuntime.js';
import { normalizeUnoFirmware, UNO_IO_PINS } from './arduinoUno.js';

const waitForPaint = () => new Promise((resolve) => setTimeout(resolve, 0));
const metrics = new Set(['voltage', 'voltageSwing', 'current', 'currentSwing', 'targetAngle', 'powered', 'serial']);
const inputs = { switch: 'closed', pushbutton: 'pressed', logic_input: 'value', potentiometer: 'position' };
const fatal = /invalid wire|unknown or duplicate|ground is not connected|no ground reference|matrix could not be solved/i;

export const requestsUno = (prompt) => /\b(?:arduino(?:\s+uno)?|uno\s+(?:r3|board))\b/i.test(prompt) &&
  !/\barduino\s+(?:nano|mega|due|leonardo|micro|esp32)\b/i.test(prompt);

export function needsCircuitDesign(prompt) {
  return requestsUno(prompt) || prompt.length >= 165 ||
    /\b(?:independent|sequen\w*|threshold|truth table|both|either|feedback|cascade|counter|several|multiple|clock|filter|amplifier)\b/i.test(prompt);
}

export function createDraftSimulation(document) {
  const fleet = createUnoFleet();
  fleet.sync(document.components);
  let state;
  let last;
  let outputs = {};
  return {
    step(dt) {
      if (fleet.hasBoards()) outputs = fleet.advance(dt, last?.componentReadouts);
      last = analyzeCircuit(document, dt, state, outputs, { integrate: true });
      state = last.state;
      return last;
    },
    outputs: () => outputs,
    serial: (id) => fleet.get(id)?.serial() ?? '',
  };
}

function valueFor(result, simulation, check) {
  if (check.metric.startsWith('voltage')) return result.nodeVoltages[result.pinNodes[`${check.part}:${check.pin}`]];
  if (check.metric.startsWith('current')) return Math.abs(result.componentCurrents[check.part]);
  if (check.metric === 'powered') return Number(Boolean(result.componentReadouts[check.part]?.powered));
  if (check.metric === 'serial') return simulation.serial(check.part).length;
  return result.componentReadouts[check.part]?.targetAngle;
}

function normalizeCheck(check, document) {
  const part = document.components.find(({ id }) => id === check?.part);
  if (!part || !metrics.has(check.metric) || !Number.isFinite(check.minimum) || !Number.isFinite(check.maximum) ||
      check.minimum > check.maximum || Math.max(Math.abs(check.minimum), Math.abs(check.maximum)) > 1e4 ||
      !Number.isInteger(check.durationMs) || check.durationMs < 40 || check.durationMs > 3500 ||
      !Array.isArray(check.inputs) || check.inputs.length > 8) throw new Error('A proposed simulation check has an invalid part, time, or range.');
  if (check.metric.startsWith('voltage') && !getComponentDefinition(part.type)?.pins.some(({ id }) => id === check.pin)) {
    throw new Error(`The proposed test refers to unknown pin ${check.part}.${check.pin}.`);
  }
  for (const change of check.inputs) {
    const control = document.components.find(({ id }) => id === change?.part);
    const type = getComponentDefinition(control?.type)?.electricalModel ?? control?.type;
    const setting = inputs[type];
    if (!control || setting !== change.setting || !Number.isFinite(change.value) ||
        (change.setting === 'position' ? change.value < 0 || change.value > 1 : ![0, 1].includes(change.value))) {
      throw new Error(setting
        ? `${control.id} uses ${setting} with ${setting === 'position' ? 'a number from 0 to 1' : 'the number 0 or 1'}. The proposed test sent ${change.setting}=${JSON.stringify(change.value)}.`
        : `The proposed test uses ${change?.part ?? 'an unknown component'} as a control, but it has no testable input setting.`);
    }
  }
  return { ...check, label: typeof check.label === 'string' && check.label.trim() ? check.label.trim().slice(0, 130) : `${check.part} ${check.metric}` };
}

async function sample(document, ms, read, isCurrent) {
  const simulation = createDraftSimulation(document);
  const frames = Math.ceil(ms / 16);
  let result;
  for (let frame = 0; frame < frames; frame += 1) {
    if (!isCurrent()) return null;
    result = simulation.step(.016);
    const warning = result.warnings.find((item) => fatal.test(item));
    if (warning) throw new Error(warning);
    if (Object.values(result.nodeVoltages).some((n) => !Number.isFinite(n))) throw new Error('The circuit simulation produced an invalid voltage.');
    read(result, simulation, frame);
    if (frame % 8 === 7) await waitForPaint();
  }
  if (!result?.converged) throw new Error('The circuit did not settle during simulation. Check the power and feedback connections.');
  return result;
}

export async function runCircuitChecks(document, checks, { isCurrent = () => true, report = () => {} } = {}) {
  if (!Array.isArray(checks) || checks.length > 8) throw new Error('Use up to eight simulation checks.');
  const specified = checks.map((check) => normalizeCheck(check, document));
  for (const check of specified) {
    const circuit = structuredClone(document);
    for (const change of check.inputs) {
      circuit.components.find(({ id }) => id === change.part).params[change.setting] = change.setting === 'position' ? change.value : Boolean(change.value);
    }
    let min = Infinity, max = -Infinity, last;
    if (!await sample(circuit, check.durationMs, (result, simulation, frame) => {
      const value = valueFor(result, simulation, check);
      if (Number.isFinite(value) && frame > 0) { min = Math.min(min, value); max = Math.max(max, value); }
      last = value;
    }, isCurrent)) return false;
    const measured = check.metric.endsWith('Swing') ? max - min : last;
    const reading = Number.isFinite(measured) ? Number(measured.toPrecision(4)) : 'unavailable';
    if (!Number.isFinite(measured) || measured < check.minimum || measured > check.maximum) {
      throw new Error(`${check.label} measured ${reading}; expected ${check.minimum} to ${check.maximum}.`);
    }
    report(`Passed ${check.label} · measured ${reading}.`);
  }
  return true;
}

function sketchContext(document, board, feedback) {
  const connects = (from, to) => `${from.componentId}.${from.pin} ↔ ${to.componentId}.${to.pin}`;
  return {
    board: board.id,
    connections: document.wires.filter(({ from, to }) => from.componentId === board.id || to.componentId === board.id)
      .map(({ from, to }) => connects(from, to)),
    circuit: document.components.map(({ id, type, params, partNumber }) => {
      const definition = getComponentDefinition(type);
      return { id, type, params, partNumber, pins: definition?.pins.map(({ id: pin }) => pin) ?? [],
        control: inputs[definition?.electricalModel ?? type] };
    }),
    wiring: document.wires.map(({ from, to }) => connects(from, to)),
    previousSketch: board.firmware?.source?.slice(0, 8000), feedback,
  };
}

async function checkFirmware(document, boards, prompt, isCurrent, report) {
  const pins = new Map(boards.map(({ id }) => [id, new Set(document.wires.flatMap(({ from, to }) => [from, to])
    .filter(({ componentId, pin }) => componentId === id && UNO_IO_PINS.includes(pin)).map(({ pin }) => pin))]));
  const active = new Set();
  const lights = document.components.filter(({ type }) => ['led', 'rgb_led', 'lamp'].includes(type));
  const extrema = new Map(lights.map(({ id }) => [id, { low: Infinity, high: 0 }]));
  const blinks = /\b(?:blink\w*|flash\w*|chase|chasing)\b/i.test(prompt);
  const expectedDelay = [...prompt.matchAll(/\b(\d+(?:\.\d+)?)\s*(milliseconds?|ms|seconds?|secs?)\b/gi)]
    .map(([, amount, unit]) => Number(amount) * (/^m/i.test(unit) ? 1 : 1000));
  const limit = blinks ? Math.min(3500, Math.max(1300, ...expectedDelay.map((ms) => 2 * ms + 100))) : 320;
  const buttons = document.components.filter(({ type }) => type === 'pushbutton');
  const checksButton = blinks && lights.length === 1 && buttons.length === 1 &&
    /\boff\b[^.!?]{0,60}\breleas\w*\b/i.test(prompt);
  let t = 0;
  const observe = (analysis, simulation, index) => {
    t = index;
    for (const board of boards) {
      const outputs = simulation.outputs()[board.id] ?? {};
      const connected = pins.get(board.id);
      if (simulation.serial(board.id).length || Object.entries(outputs).some(([pin, signal]) =>
        (connected.has(pin) || (pin === 'd13' && !connected.size)) && !signal.pullup)) active.add(board.id);
    }
    if (index > 2) for (const [id, range] of extrema) {
      const current = Math.abs(analysis.componentCurrents[id] ?? 0);
      range.low = Math.min(range.low, current);
      range.high = Math.max(range.high, current);
    }
  };
  const result = await sample(document, limit, observe, isCurrent);
  if (!result) return false;
  for (const board of boards) {
    if (!result.componentReadouts[board.id]?.powered) throw new Error(`${board.id} has no usable power. Check the 5 V and ground connections.`);
    if (!active.has(board.id)) throw new Error(`${board.id} ran but drove no wired output and produced no serial data. Check the pin assignments and sketch setup.`);
  }
  const switched = () => [...extrema.values()].some(({ low, high }) => high >= .001 && low < high * .25);
  if (blinks && lights.length && !checksButton && !switched()) {
    const actuated = structuredClone(document);
    const controls = actuated.components.filter(({ type }) => ['switch', 'pushbutton', 'logic_input'].includes(type));
    if (controls.length && /\b(?:when|while|button|switch)\b/i.test(prompt)) {
      for (const control of controls) control.params[inputs[control.type]] = !control.params[inputs[control.type]];
      // Start a fresh trace so switching is measured within one input state.
      for (const range of extrema.values()) Object.assign(range, { low: Infinity, high: 0 });
      if (!await sample(actuated, limit, observe, isCurrent)) return false;
    }
    if (!switched()) throw new Error(`The requested light did not switch on and off during the ${(limit / 1000).toFixed(2)} s firmware simulation.`);
  }
  if (checksButton) {
    const [light] = lights;
    // The AVR establishes INPUT_PULLUP after the first electrical sample.
    // Measure the stable response after its first pass through the sketch.
    const settleMs = Math.min(limit / 2, Math.max(200, ...expectedDelay.map((ms) => ms + 48)));
    for (const pressed of [false, true]) {
      const circuit = structuredClone(document);
      circuit.components.find(({ id }) => id === buttons[0].id).params.pressed = pressed;
      let low = Infinity;
      let high = 0;
      if (!await sample(circuit, limit, (analysis, _, frame) => {
        if (frame * 16 < settleMs) return;
        const current = Math.abs(analysis.componentCurrents[light.id] ?? 0);
        low = Math.min(low, current);
        high = Math.max(high, current);
      }, isCurrent)) return false;
      if (pressed && !(high >= .001 && low < high * .25)) {
        throw new Error(`${light.id} did not blink with the button held.`);
      }
      if (!pressed && high >= .0001) {
        throw new Error(`${light.id} still drew ${(high * 1000).toPrecision(3)} mA with the button released.`);
      }
      report(`Passed ${light.id} ${pressed ? 'blinking with the button held' : 'off with the button released'}.`);
    }
  }
  report(`Ran compiled firmware on ${boards.map(({ id }) => id).join(', ')} in the circuit simulator for ${(t * .016).toFixed(2)} s and verified output activity.`);
  return true;
}

export async function prepareUnoFirmware(document, prompt, { writeSketch, compile, isCurrent, report, only }) {
  const boards = document.components.filter(({ type, id }) => type === 'arduino_uno' && (!only || only.has(id)));
  if (!boards.length) return false;
  if (!compile || !writeSketch) throw new Error('The local Arduino compiler and model are required for an Uno design.');
  if (!only) {
    const wired = new Set(document.wires.flatMap(({ from, to }) => [from, to])
      .filter(({ componentId }) => boards.some(({ id }) => id === componentId)).map(({ pin }) => pin));
    const requested = [...prompt.matchAll(/\b(?:on|at|from|to|using|pin|gpio)\s+(?:pin\s+)?([da]\d{1,2})\b/gi)]
      .map(([, pin]) => pin.toLowerCase());
    const missing = [...new Set(requested)].filter((pin) => UNO_IO_PINS.includes(pin) && !wired.has(pin));
    if (missing.length) throw new Error(`The Uno wiring must connect the requested ${missing.map((pin) => pin.toUpperCase()).join(', ')}.`);
  }
  let feedback = '';
  const sources = new Map();
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const checks = [];
    try {
      for (const board of boards) {
        if (!isCurrent()) return false;
        report(`${attempt ? 'Revising' : 'Writing'} the sketch for ${board.id} using its exact schematic connections.`);
        const answer = await writeSketch({ ...sketchContext(document, board, feedback), previousSketch: sources.get(board.id) ?? board.firmware?.source });
        if (!isCurrent()) return false;
        if (!answer?.available) throw new Error(answer?.reason || 'The model returned no sketch.');
        sources.set(board.id, answer.source);
        report(`Compiling ${board.id} for the virtual Arduino Uno.`);
        const result = await compile(answer.source);
        const firmware = normalizeUnoFirmware({ source: answer.source, hex: result.hex });
        if (!firmware) throw new Error(`The compiler returned invalid firmware for ${board.id}.`);
        board.firmware = firmware;
        checks.push(...answer.checks);
      }
      if (!await checkFirmware(document, boards, prompt, isCurrent, report)) return false;
      if (!await runCircuitChecks(document, checks.slice(0, 8), { isCurrent, report })) return false;
      return true;
    } catch (error) {
      feedback = String(error.message).slice(-2000);
      report(`Firmware check · ${feedback}`);
      if (attempt === 1 || /has no usable power/.test(feedback)) throw new Error(feedback);
    }
  }
  return false;
}
