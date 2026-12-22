import { CATALOG, createComponent } from './componentCatalog.js';
import { analyzeCircuit } from './circuitModel.js';
import { MAX_BOARD_SIZE, minimumBoardSizeForDocument,
  normalizeBoardSize } from './editorBoardBounds.js';

const POWER_SOURCES = new Set(['battery', 'vsource', 'acsource']);
const PARALLEL_LOADS = new Set(['led', 'lamp', 'buzzer', 'dc_motor', 'resistor']);
const TWO_PIN_LOADS = new Set([...PARALLEL_LOADS, 'capacitor', 'inductor',
  'diode', 'schottky', 'zener', 'photodiode']);
const MAX_ADDED_LOADS = 18;
const PREFIX = { G: 1e9, M: 1e6, k: 1e3, m: 1e-3,
  u: 1e-6, 'µ': 1e-6, 'μ': 1e-6, n: 1e-9, p: 1e-12 };
const COLORS = { red: '#f56f57', orange: '#ff9239', amber: '#ffae3a',
  yellow: '#ffd24e', green: '#38c77b', lime: '#8bd440',
  cyan: '#45dfed', blue: '#478bff', purple: '#a77aff',
  pink: '#ff74bb', white: '#ffffff' };
const FRACTIONS = new Set(['position', 'dutyCycle', 'pwmDutyCycle',
  'lightLevel', 'stateOfCharge']);
const isPowerSource = (part) =>
  POWER_SOURCES.has(CATALOG[part?.type]?.electricalModel || part?.type);

const ref = (part, pin) => ({ componentId: part.id, pin });
const key = (end) => `${end.componentId}:${end.pin}`;

function circuitNets(document) {
  const parent = new Map();
  const find = (value) => {
    if (!parent.has(value)) parent.set(value, value);
    const next = parent.get(value);
    if (next === value) return value;
    const root = find(next);
    parent.set(value, root);
    return root;
  };
  for (const wire of document.wires) parent.set(find(key(wire.to)), find(key(wire.from)));
  for (const ground of document.components.filter((part) => part.type === 'ground')) {
    const first = document.components.find((part) => part.type === 'ground');
    if (first) parent.set(find(key(ref(ground, 'g'))), find(key(ref(first, 'g'))));
  }
  return (end) => find(key(end));
}

function validDocument(document) {
  if (!document || !Array.isArray(document.components) || !Array.isArray(document.wires) ||
      !document.components.length) return false;
  const ids = new Set();
  for (const part of document.components) {
    if (!part || !CATALOG[part.type] || typeof part.id !== 'string' ||
        ids.has(part.id) || !Number.isFinite(part.x) || !Number.isFinite(part.y)) return false;
    ids.add(part.id);
  }
  const wireIds = new Set();
  for (const wire of document.wires) {
    if (!wire || typeof wire.id !== 'string' || wireIds.has(wire.id)) return false;
    wireIds.add(wire.id);
    for (const end of [wire.from, wire.to]) {
      const part = document.components.find((item) => item.id === end?.componentId);
      if (!part || !CATALOG[part.type].pins.some((pin) => pin.id === end.pin)) return false;
    }
  }
  return true;
}

function nextId(prefix, taken) {
  for (let number = 1; number < 1000; number += 1) {
    const id = `AI_${prefix}${number}`;
    if (!taken.has(id)) { taken.add(id); return id; }
  }
  return null;
}

function contextFor(document, expectedNewParts = 1) {
  const partIds = new Set(document.components.map((part) => part.id));
  const wireIds = new Set(document.wires.map((wire) => wire.id));
  const source = document.components.find(isPowerSource);
  const ground = document.components.find((part) => part.type === 'ground');
  if (!source || !ground) return null;
  const occupiedPoints = [
    ...document.components.map(({ x, y }) => ({ x, y })),
    ...document.wires.flatMap((wire) => wire.points || wire.waypoints || []),
  ].filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y));
  const minX = Math.min(...occupiedPoints.map((point) => point.x));
  const maxX = Math.max(...occupiedPoints.map((point) => point.x));
  const minY = Math.min(...occupiedPoints.map((point) => point.y));
  const maxY = Math.max(...occupiedPoints.map((point) => point.y));
  const columns = expectedNewParts > 24 ? 6 : expectedNewParts > 4 ? 4
    : Math.min(2, Math.max(1, expectedNewParts));
  const rows = Math.ceil(expectedNewParts / columns);
  const spacingX = 2.8;
  const spacingY = 2.5;
  const sectionSide = maxX + 3 + (columns - 1) * spacingX <= MAX_BOARD_SIZE.width / 2 - 1.5
    ? 1 : -1;
  const firstX = sectionSide === 1 ? maxX + 3 : minX - 3;
  const topY = (minY + maxY) / 2 + (rows - 1) * spacingY / 2;
  const supplyRailY = Math.max(maxY, topY) + 1.8;
  const returnRailY = Math.min(minY, topY - (rows - 1) * spacingY) - 1.8;
  let nextCell = 0;
  const clear = ({ x, y }) => document.components.every((part) =>
    Math.hypot(part.x - x, part.y - y) >= 2.35);
  const sectionCell = (index) => ({
    x: Math.round((firstX + sectionSide * (index % columns) * spacingX) * 2) / 2,
    y: Math.round((topY - Math.floor(index / columns) * spacingY) * 2) / 2,
  });
  const place = (type, name = '', near = null) => {
    const id = nextId(type.toUpperCase(), partIds);
    if (!id) return null;
    let position = null;
    if (near) {
      const offsets = isPowerSource(near)
        ? [[-2.8, 0], [0, 2.8], [0, -2.8], [2.8, 0]]
        : [[0, 2.8], [2.8, 0], [0, -2.8], [-2.8, 0]];
      position = offsets.map(([dx, dy]) => ({ x: near.x + dx, y: near.y + dy }))
        .find(clear) || null;
    }
    for (let attempts = 0; !position && attempts < 120; attempts += 1) {
      const candidate = sectionCell(nextCell++);
      if (clear(candidate)) position = candidate;
    }
    if (!position) return null;
    const { x, y } = position;
    const part = createComponent(type, x, y, id);
    if (!near && sectionSide === -1) part.rotation = 180;
    if (name) part.name = name;
    document.components.push(part);
    return part;
  };
  const pinPosition = (end) => {
    const part = document.components.find((item) => item.id === end.componentId);
    const pin = CATALOG[part?.type]?.pins.find((item) => item.id === end.pin);
    if (!part || !pin) return null;
    const radians = (part.rotation || 0) * Math.PI / 180;
    return { x: part.x + pin.x * Math.cos(radians) - pin.y * Math.sin(radians),
      y: part.y + pin.x * Math.sin(radians) + pin.y * Math.cos(radians) };
  };
  const connect = (from, to, lane = null) => {
    const id = nextId('W', wireIds);
    if (!id) return false;
    const start = pinPosition(from);
    const end = pinPosition(to);
    const branch = document.components.find((item) => item.id ===
      (lane === 'supply' ? to.componentId : from.componentId));
    const busX = branch?.x + sectionSide * (lane === 'return' ? 1.05 : -1.05);
    const points = lane === 'supply' && start && end && Number.isFinite(busX)
      ? [{ x: start.x, y: supplyRailY }, { x: busX, y: supplyRailY },
        { x: busX, y: end.y }]
      : lane === 'return' && start && end && Number.isFinite(busX)
        ? [{ x: busX, y: start.y }, { x: busX, y: returnRailY },
          { x: end.x, y: returnRailY }]
        : [];
    document.wires.push({ id, from, to, points });
    return true;
  };
  return { document, source, ground, place, connect,
    positive: ref(source, 'p'), negative: ref(source, 'n') };
}

function requestedParts(plan) {
  if (!Array.isArray(plan.components) || plan.components.length > 18) return null;
  const parts = [];
  for (const item of plan.components) {
    if (!item || !CATALOG[item.type] || !Number.isInteger(item.count) ||
        item.count < 1 || item.count > MAX_ADDED_LOADS) return null;
    for (let index = 0; index < item.count; index += 1) parts.push(item.type);
  }
  return parts.length <= MAX_ADDED_LOADS ? parts : null;
}

function selectedTarget(document, plan, types = TWO_PIN_LOADS) {
  const ids = Array.isArray(plan.targetIds) ? plan.targetIds : [];
  const requested = ids.map((id) => document.components.find((part) => part.id === id))
    .find((part) => part && types.has(part.type));
  if (requested) return requested;
  const available = document.components.filter((part) => types.has(part.type));
  return available.length === 1 ? available[0] : null;
}

function loadRails(context, plan, preferSwitch = false) {
  const { document, source } = context;
  const nets = circuitNets(document);
  const switchIds = new Set(Array.isArray(plan.targetIds) ? plan.targetIds : []);
  const switches = document.components.filter((part) =>
    part.type === 'switch' || part.type === 'pushbutton');
  const chosenSwitch = switches.find((part) => switchIds.has(part.id)) ||
    (switches.length === 1 ? switches[0] : null);
  if (preferSwitch && chosenSwitch) {
    const a = ref(chosenSwitch, 'a');
    const b = ref(chosenSwitch, 'b');
    const sourceNet = nets(context.positive);
    const switched = nets(a) === sourceNet ? b : nets(b) === sourceNet ? a : b;
    return { positive: switched, negative: context.negative };
  }
  const target = selectedTarget(document, plan);
  if (target) {
    const a = ref(target, 'a');
    const b = ref(target, 'b');
    const groundNet = nets(context.negative);
    return nets(a) === groundNet
      ? { positive: b, negative: a }
      : { positive: a, negative: b };
  }
  return { positive: context.positive, negative: context.negative };
}

function sourceVoltage(source) {
  const value = Number(source.params?.voltage ?? source.params?.amplitude ?? 5);
  return Number.isFinite(value) && value > 0 ? value : 5;
}

function addControls(context, positive, control) {
  const count = Number(control?.count || 0);
  if (!count) return positive;
  if (!Number.isInteger(count) || count > 4 ||
      !['button', 'switch'].includes(control.type) ||
      count > 1 && !['all', 'any'].includes(control.logic)) return null;
  const type = control.type === 'button' ? 'pushbutton' : 'switch';
  const parts = Array.from({ length: count }, () => context.place(type));
  if (parts.some((part) => !part)) return null;
  if (control.logic === 'any') {
    const output = ref(parts[0], 'b');
    for (const part of parts) {
      context.connect(positive, ref(part, 'a'), 'supply');
      if (part !== parts[0]) context.connect(ref(part, 'b'), output);
    }
    return output;
  }
  let bus = positive;
  for (const part of parts) {
    context.connect(bus, ref(part, 'a'), 'supply');
    bus = ref(part, 'b');
  }
  return bus;
}

function requestedLedStyle(prompt) {
  const colorName = Object.keys(COLORS).find((name) =>
    new RegExp(`\\b${name}\\s+LEDs?\\b`, 'i').test(prompt));
  const resistorText = /\b(\d+(?:\.\d+)?)\s*([GMkmunpµμ]?)\s*(Ω|ohms?)(?![A-Za-z])/i.exec(prompt);
  const resistance = resistorText ? parsedParameter({ type: 'resistor' },
    'resistance', `${resistorText[1]} ${resistorText[2]}${resistorText[3]}`) : null;
  return { color: colorName ? COLORS[colorName] : null, resistance };
}

const LED_COUNT_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5,
  six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };

function requestedLedBranches(prompt, ledCount) {
  const colorNames = Object.keys(COLORS).join('|');
  const groups = [...String(prompt).matchAll(new RegExp(
    `\\b(?:(\\d+|${Object.keys(LED_COUNT_WORDS).join('|')})\\s+|(?:an?|the)\\s+)?(${colorNames})\\s+LEDs?\\b`, 'gi'))];
  if (!groups.length) return null;
  const branches = [];
  for (let index = 0; index < groups.length; index += 1) {
    const match = groups[index];
    const count = match[1] ? LED_COUNT_WORDS[match[1].toLowerCase()] || Number(match[1]) : 1;
    const following = String(prompt).slice(match.index + match[0].length,
      groups[index + 1]?.index ?? undefined);
    const resistor = following.match(/\b(\d+(?:\.\d+)?)\s*([GMkmunpµμ]?)\s*(Ω|ohms?)(?![A-Za-z])/i);
    const resistance = resistor ? parsedParameter({ type: 'resistor' },
      'resistance', `${resistor[1]} ${resistor[2]}${resistor[3]}`) : null;
    for (let item = 0; item < count; item += 1) {
      branches.push({ color: COLORS[match[2].toLowerCase()], resistance });
    }
  }
  if (branches.length !== ledCount) {
    throw new Error('The requested LED color groups do not match the number of LEDs to add.');
  }
  return branches;
}

function individualLedControlsRequested(prompt) {
  return /\b(?:each|every)\s+LED\b.{0,55}\b(?:own|separate|individual)\s+(?:toggle\s+)?(?:switch|button)/i.test(prompt) ||
    /\b(?:own|separate|individual)\s+(?:toggle\s+)?(?:switch|button)\s+(?:for\s+)?(?:each|every)\s+LED\b/i.test(prompt);
}

function addParallelLoads(context, plan, types, objective, prompt) {
  if (!types.length || types.some((type) => !PARALLEL_LOADS.has(type)) ||
      plan.connection === 'series') return null;
  const preferSwitch = objective === 'indicate_switch_on' ||
    objective === 'indicate_load_active' &&
      (plan.targetIds || []).some((id) => context.document.components.some((part) =>
        part.id === id && ['switch', 'pushbutton'].includes(part.type)));
  const rails = loadRails(context, plan, preferSwitch);
  const independentLeds = objective === 'power_addition' &&
    types.every((type) => type === 'led') && individualLedControlsRequested(prompt);
  const control = preferSwitch || independentLeds ? null : plan.control;
  const positive = addControls(context, rails.positive, control);
  if (!positive) return null;
  const added = [];
  const ledStyle = requestedLedStyle(prompt);
  const ledBranches = requestedLedBranches(prompt,
    types.filter((type) => type === 'led').length);
  let ledIndex = 0;
  for (const type of types) {
    if (type === 'led') {
      let branchSupply = positive;
      if (independentLeds) {
        const switchType = /\b(?:push[ -]?button|button)\b/i.test(prompt)
          ? 'pushbutton' : 'switch';
        const branchControl = context.place(switchType, 'LED branch control');
        if (!branchControl) return null;
        context.connect(positive, ref(branchControl, 'a'), 'supply');
        branchSupply = ref(branchControl, 'b');
      }
      const limit = context.place('resistor', 'LED current limit');
      const led = context.place('led', objective.startsWith('indicate_')
        ? 'Circuit indicator' : 'Added LED');
      if (!limit || !led) return null;
      const volts = sourceVoltage(context.source);
      const branchStyle = ledBranches?.[ledIndex++] || ledStyle;
      limit.params.resistance = branchStyle.resistance ?? ledStyle.resistance ??
        Math.max(150, Math.round((volts - 2) / 0.015 / 10) * 10);
      if (branchStyle.color) led.params.color = branchStyle.color;
      context.connect(branchSupply, ref(limit, 'a'), 'supply');
      context.connect(ref(limit, 'b'), ref(led, 'a'));
      context.connect(ref(led, 'b'), rails.negative, 'return');
      added.push(led);
    } else {
      const part = context.place(type, `Added ${CATALOG[type].label}`);
      if (!part) return null;
      context.connect(positive, ref(part, 'a'), 'supply');
      context.connect(ref(part, 'b'), rails.negative, 'return');
      added.push(part);
    }
  }
  return added;
}

function addMeter(context, plan, meterType) {
  const target = selectedTarget(context.document, plan);
  if (!target) return null;
  const meter = context.place(meterType, `Measure ${target.name || target.id}`, target);
  if (!meter) return null;
  if (meterType === 'voltmeter') {
    context.connect(ref(meter, 'a'), ref(target, 'a'));
    context.connect(ref(meter, 'b'), ref(target, 'b'));
    return meter;
  }
  const touching = context.document.wires.filter((wire) =>
    key(wire.from) === key(ref(target, 'a')) || key(wire.to) === key(ref(target, 'a')));
  if (!touching.length) return null;
  for (const wire of touching) {
    if (key(wire.from) === key(ref(target, 'a'))) wire.from = ref(meter, 'a');
    if (key(wire.to) === key(ref(target, 'a'))) wire.to = ref(meter, 'a');
    wire.points = [];
  }
  context.connect(ref(meter, 'b'), ref(target, 'a'));
  return meter;
}

function addSupplyFuse(context) {
  if (context.document.components.some((part) => part.type === 'fuse')) return null;
  const touching = context.document.wires.filter((wire) =>
    key(wire.from) === key(context.positive) || key(wire.to) === key(context.positive));
  if (!touching.length) return null;
  const fuse = context.place('fuse', 'Supply fuse', context.source);
  if (!fuse) return null;
  for (const wire of touching) {
    if (key(wire.from) === key(context.positive)) wire.from = ref(fuse, 'b');
    if (key(wire.to) === key(context.positive)) wire.to = ref(fuse, 'b');
    wire.points = [];
  }
  context.connect(context.positive, ref(fuse, 'a'));
  return fuse;
}

function electricallyValid(document) {
  if (!validDocument(document) || !document.components.some((part) => part.type === 'ground')) {
    return false;
  }
  let state = null;
  for (let step = 0; step < 4; step += 1) {
    const result = analyzeCircuit(document, 1 / 60, state);
    state = result.state;
    if (!result.converged || result.warnings.some((warning) =>
      /invalid wire|unknown or duplicate|matrix could not be solved/i.test(warning))) return false;
    if (Object.values(result.componentCurrents).some((value) =>
      !Number.isFinite(value) || Math.abs(value) > 1e5)) return false;
  }
  return true;
}

function indicatorFollowsSwitch(document, indicatorId, targetIds) {
  const switches = document.components.filter((part) =>
    part.type === 'switch' || part.type === 'pushbutton');
  const selected = switches.find((part) => targetIds.includes(part.id)) ||
    (switches.length === 1 ? switches[0] : null);
  if (!selected) return false;
  const current = (enabled) => {
    const trial = structuredClone(document);
    for (const part of trial.components.filter((item) =>
      item.type === 'switch' || item.type === 'pushbutton')) {
      const state = part.id === selected.id ? enabled : true;
      if (part.type === 'switch') part.params.closed = state;
      else part.params.pressed = state;
    }
    let state = null;
    let result;
    for (let step = 0; step < 8; step += 1) {
      result = analyzeCircuit(trial, 1 / 60, state);
      state = result.state;
      if (!result.converged || result.warnings.length) return null;
    }
    return Math.abs(result.componentReadouts[indicatorId]?.current || 0);
  };
  const on = current(true);
  const off = current(false);
  return Number.isFinite(on) && Number.isFinite(off) &&
    on > 0.001 && off < on * 0.1;
}

function parsedParameter(part, parameter, raw) {
  const definition = CATALOG[part.type];
  if (!Object.hasOwn(definition.defaults, parameter)) return null;
  const expected = definition.defaults[parameter];
  if (typeof expected === 'boolean') {
    if (/^(?:true|yes|on|closed|pressed|1)$/i.test(String(raw).trim())) return true;
    if (/^(?:false|no|off|open|released|0)$/i.test(String(raw).trim())) return false;
    return null;
  }
  if (typeof expected === 'string') {
    const color = COLORS[String(raw).trim().toLowerCase()] || String(raw).trim();
    return /^#[0-9a-f]{6}$/i.test(color) ? color : null;
  }
  const match = /^\s*([-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)\s*([GMkmunpµμ]?)(?:\s*(Ω|ohms?|V|volts?|A|amps?|F|farads?|H|henrys?|Hz|hertz|%|°C|celsius))?\s*$/i.exec(String(raw));
  if (!match) return null;
  const unit = (match[3] || '').toLowerCase();
  const compatible = !unit ||
    /resistance/i.test(parameter) && /^(?:ω|ohms?)$/.test(unit) ||
    /voltage|amplitude|offset/i.test(parameter) && /^(?:v|volts?)$/.test(unit) ||
    /capacitance/i.test(parameter) && /^(?:f|farads?)$/.test(unit) ||
    /inductance/i.test(parameter) && /^(?:h|henrys?)$/.test(unit) ||
    /frequency/i.test(parameter) && /^(?:hz|hertz)$/.test(unit) ||
    /current/i.test(parameter) && /^(?:a|amps?)$/.test(unit) ||
    FRACTIONS.has(parameter) && unit === '%' ||
    parameter === 'sensedTemperature' && /^(?:°c|celsius)$/.test(unit);
  if (!compatible || unit === '%' && !FRACTIONS.has(parameter)) return null;
  const value = Number(match[1]) * (PREFIX[match[2]] || 1) * (unit === '%' ? 0.01 : 1);
  if (!Number.isFinite(value) || Math.abs(value) > 1e12 ||
      FRACTIONS.has(parameter) && (value < 0 || value > 1) ||
      /resistance|capacitance|inductance|thermalCapacity|inertia|rating/i.test(parameter) &&
        value <= 0 ||
      /frequency|amplitude|currentLimit|highVoltage|thresholdVoltage/i.test(parameter) &&
        value < 0) return null;
  return value;
}

function changeValues(document, plan, onStep) {
  if (!Array.isArray(plan.changes) || !plan.changes.length || plan.changes.length > 4) {
    return null;
  }
  let first = null;
  for (const change of plan.changes) {
    const part = document.components.find((item) => item.id === change?.id);
    if (!part || typeof change.parameter !== 'string') return null;
    const value = parsedParameter(part, change.parameter, change.value);
    if (value === null) return null;
    const previous = part.params?.[change.parameter] ?? CATALOG[part.type].defaults[change.parameter];
    part.params = { ...part.params, [change.parameter]: value };
    onStep(`Changed ${part.name || part.id} · ${change.parameter} from ${previous} to ${value}.`, document, part.id);
    if (!first) first = part;
  }
  return first;
}

/** Apply a checked semantic edit to a copy of the current circuit. */
export function applyCircuitEdit(document, plan, prompt = '', onStep = () => {}) {
  if (!validDocument(document)) throw new Error('The current circuit has invalid parts or wires.');
  if (!plan || typeof plan !== 'object' ||
      !['add', 'measure', 'control', 'change', 'remove'].includes(plan.intent)) {
    throw new Error('This edit is not supported on the current circuit yet.');
  }
  const working = structuredClone(document);
  if (plan.intent === 'remove' && plan.objective === 'remove_parts') {
    const ids = new Set(plan.targetIds);
    const removed = working.components.filter(({ id }) => ids.has(id));
    if (!ids.size || removed.length !== ids.size || !/\b(?:remove|delete|take out)\b/i.test(prompt)) throw new Error('Choose the exact components to remove.');
    working.components = working.components.filter(({ id }) => !ids.has(id));
    working.wires = working.wires.filter(({ from, to }) => !ids.has(from.componentId) && !ids.has(to.componentId));
    onStep(`Removed ${removed.map(({ name, id }) => name || id).join(', ')} and their attached wires from the draft.`, working);
    if (!electricallyValid(working)) throw new Error('The remaining circuit could not be simulated after the proposed removal.');
    return { document: working, removed: true, summary: `Removed ${removed.length} component${removed.length === 1 ? '' : 's'} and ${document.wires.length - working.wires.length} attached wires.` };
  }
  const parts = requestedParts(plan);
  if (!parts) throw new Error('This edit requests too many or unsupported components.');
  let objective = plan.objective || 'power_addition';
  const switchIndicatorRequested = /\b(?:led|lamp|light)\s+indicator\b|\bindicator\b/i.test(prompt) &&
    /\bswitch\b/i.test(prompt) &&
    /\b(?:only\s+while|only\s+when|when|while)\b.{0,80}\bswitch\b.{0,40}\b(?:closed|on)\b/i.test(prompt);
  if (switchIndicatorRequested) objective = 'indicate_switch_on';
  if (objective === 'set_value' && plan.intent === 'change') {
    const changed = changeValues(working, plan, onStep);
    if (!changed) throw new Error('I could not match the requested value to a component setting.');
    if (!electricallyValid(working)) {
      throw new Error('That value made the circuit unstable. The current circuit was kept.');
    }
    return { document: working, focusId: changed.id,
      summary: `Updated ${changed.name || changed.id} in the current circuit.` };
  }
  const expectedLoads = objective.startsWith('indicate_')
    ? parts.filter((type) => type === 'led' || type === 'lamp') : parts;
  const plannedLoads = expectedLoads.length ? expectedLoads :
    objective.startsWith('indicate_') ? ['led'] : [];
  const expectedNewParts = Math.min(40, Math.max(1, plannedLoads.length +
    plannedLoads.filter((type) => type === 'led').length +
    (individualLedControlsRequested(prompt) ? plannedLoads.filter((type) => type === 'led').length
      : Math.min(4, Math.max(0, Number(plan.control?.count) || 0)))));
  const context = contextFor(working, expectedNewParts);
  if (!context) throw new Error('Add a power source and ground before editing this circuit with AI.');
  let added = null;
  if (objective === 'protect_supply' || parts.length === 1 && parts[0] === 'fuse') {
    added = addSupplyFuse(context);
  } else if (objective === 'measure_load_voltage' ||
      parts.length === 1 && parts[0] === 'voltmeter') {
    added = addMeter(context, plan, 'voltmeter');
  } else if (objective === 'measure_load_current' ||
      parts.length === 1 && parts[0] === 'ammeter') {
    added = addMeter(context, plan, 'ammeter');
  } else if (['power_addition', 'indicate_switch_on', 'indicate_load_active'].includes(objective)) {
    const loadTypes = objective.startsWith('indicate_')
      ? parts.filter((type) => type === 'led' || type === 'lamp')
      : parts;
    added = addParallelLoads(context, plan,
      loadTypes.length ? loadTypes : objective.startsWith('indicate_') ? ['led'] : [],
      objective, prompt);
  }
  if (!added) throw new Error('I could not connect this edit safely to the current circuit.');
  const originalParts = new Set(document.components.map(({ id }) => id));
  const additions = working.components.filter(({ id }) => !originalParts.has(id));
  const focus = Array.isArray(added) ? added[0] : added;
  onStep(`Wired ${additions.map(({ name, id }) => name || id).join(', ')} into the draft. The draft has ${working.wires.length} connections.`, working, focus.id);
  if (!electricallyValid(working)) {
    throw new Error('The edited circuit did not simulate reliably. The current circuit was kept.');
  }
  if (objective === 'indicate_switch_on' &&
      !indicatorFollowsSwitch(working, focus.id, plan.targetIds || [])) {
    throw new Error('The new indicator did not follow the existing switch. The current circuit was kept.');
  }
  const existingBoard = normalizeBoardSize(working.boardSize);
  const requiredBoard = minimumBoardSizeForDocument(working);
  working.boardSize = {
    width: Math.min(MAX_BOARD_SIZE.width, Math.max(existingBoard.width, requiredBoard.width)),
    height: Math.min(MAX_BOARD_SIZE.height, Math.max(existingBoard.height, requiredBoard.height)),
  };
  const count = Array.isArray(added) ? added.length : 1;
  return {
    document: working, focusId: focus.id,
    summary: `Added ${count} connected component${count === 1 ? '' : 's'} to the current circuit.`,
  };
}
