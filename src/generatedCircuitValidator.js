import { CATALOG } from './componentCatalog.js';
import { analyzeCircuit } from './circuitModel.js';
import { polishGeneratedSchemeLayout, routeSchemeWire,
  schemePinPosition } from './aiSchemeLayout.js';

// Generated circuits must remain cheap enough for an interactive nonlinear
// solve. The board now grows to fit a spaced layout.
const MAX_COMPONENTS = 40;
const MAX_WIRES = 120;
const MAX_WAYPOINTS = 8;
const CENTER_BOUNDS = { x: 96, y: 55 };
const ROUTE_BOUNDS = { x: 98, y: 58 };
const ID_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;

const SOURCE_TYPES = new Set([
  'vsource', 'acsource', 'isource', 'battery', 'logic_input', 'clock',
]);
const TWO_TERMINAL_SOURCES = new Set(['vsource', 'acsource', 'battery', 'isource']);
const modelType = (type) => CATALOG[type]?.electricalModel || type;
const sourceType = (type) => SOURCE_TYPES.has(modelType(type));
const twoTerminalSource = (type) => TWO_TERMINAL_SOURCES.has(modelType(type));
const POSITIVE = new Set([
  'resistance', 'onResistance', 'offResistance', 'leakageResistance',
  'baseResistance', 'saturationResistance', 'inputResistance',
  'shuntResistance', 'coilResistance', 'contactResistance',
  'outputResistance', 'capacitance', 'inductance', 'rating', 'beta',
  'gain', 'currentLimit', 'thermalResistance', 'thermalCapacity',
  'capacityAh', 'resistanceAt25', 'darkResistance', 'lightResistance',
  'windingResistance', 'windingInductance', 'backEmfConstant',
  'torqueConstant', 'inertia', 'viscousFriction', 'responseTime',
]);
const NONNEGATIVE = new Set([
  'amplitude', 'frequency', 'pwmFrequency', 'forwardVoltage',
  'breakdownVoltage', 'highVoltage', 'thresholdVoltage',
  'pullInCurrent', 'lightCurrent', 'gateLeakage', 'loadTorque',
  'idleCurrent', 'stallCurrent', 'minimumSupplyVoltage',
  'redForwardVoltage', 'greenForwardVoltage', 'blueForwardVoltage',
]);
const FRACTIONS = new Set([
  'position', 'dutyCycle', 'pwmDutyCycle', 'lightLevel', 'stateOfCharge',
]);
const PARAMETER_BOUNDS = {
  amplitude: [0, 1e4], highVoltage: [0, 1e4],
  forwardVoltage: [0.05, 20], breakdownVoltage: [0.1, 1e4],
  resistance: [0.001, 1e12], internalResistance: [0.0001, 1e6],
  onResistance: [0.001, 1e6], offResistance: [1e3, 1e15],
  leakageResistance: [1e3, 1e15], baseResistance: [1, 1e9],
  saturationResistance: [0.001, 1e6], inputResistance: [1e3, 1e15],
  shuntResistance: [0.0001, 1e6], coilResistance: [0.1, 1e9],
  contactResistance: [0.0001, 1e6], outputResistance: [0.01, 1e9],
  capacitance: [1e-12, 1e4], inductance: [1e-9, 1e6],
  windingInductance: [1e-9, 1e6], windingResistance: [0.001, 1e9],
  capacityAh: [0.001, 1e6], currentLimit: [0, 1e6],
  lightCurrent: [0, 1e3], idleCurrent: [0, 10], stallCurrent: [0, 100],
  pullInCurrent: [0, 1e5], rating: [0.001, 1e6],
  resistanceAt25: [0.01, 1e12], darkResistance: [0.001, 1e12],
  lightResistance: [0.001, 1e12], responseTime: [0.001, 100],
  inertia: [1e-7, 1e5], loadTorque: [0, 1e5],
  backEmfConstant: [0, 1e4], torqueConstant: [0, 1e4],
  viscousFriction: [0, 1e4],
};
const LED_COLORS = Object.freeze({
  red: '#f56f57', orange: '#ff9239', amber: '#ffae3a',
  yellow: '#ffd24e', green: '#38c77b', lime: '#8bd440',
  cyan: '#45dfed', blue: '#478bff', purple: '#a77aff',
  pink: '#ff74bb', white: '#ffffff',
});

function plainText(value, maximum, fallback = '') {
  if (typeof value !== 'string') return fallback;
  return value.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, maximum);
}

function validId(value, label) {
  if (typeof value !== 'string' || !ID_PATTERN.test(value)) {
    throw new Error(`${label} needs an ID of 1–64 letters, numbers, underscores, or hyphens, starting with a letter.`);
  }
  return value;
}

function checkNumber(type, key, value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`${type}.${key} must be a finite number.`);
  }
  if (POSITIVE.has(key) && value <= 0) {
    throw new Error(`${type}.${key} must be greater than zero.`);
  }
  if (NONNEGATIVE.has(key) && value < 0) {
    throw new Error(`${type}.${key} cannot be negative.`);
  }
  if (FRACTIONS.has(key) && (value < 0 || value > 1)) {
    throw new Error(`${type}.${key} must be between 0 and 1.`);
  }
  const bounds = {
    ...PARAMETER_BOUNDS,
    voltage: [-1e4, 1e4], offset: [-1e4, 1e4], current: [-1e4, 1e4],
    sensedTemperature: [-200, 500], frequency: [0, 1e6],
    pwmFrequency: [0, 1e5], minimumSupplyVoltage: [0, 30],
    beta: [0, type === 'thermistor' ? 1e5 : 1000],
    gain: [0, 1e7], gateLeakage: [0, 1e-3],
  }[key];
  if (bounds && (value < bounds[0] || value > bounds[1])) {
    throw new Error(`${type}.${key} is outside the simulator's supported range (${bounds[0]}–${bounds[1]}).`);
  }
  if (type === 'battery' && key === 'voltage' && value < 0) {
    throw new Error('battery.voltage cannot be negative.');
  }
  // The solver clamps larger magnitudes internally. Reject them here so the
  // displayed parameter and simulated value cannot silently disagree.
  if (!bounds && !FRACTIONS.has(key) && Math.abs(value) > 1e12) {
    throw new Error(`${type}.${key} is outside the simulator's supported range.`);
  }
}

function normalizeParams(raw, definition) {
  if (raw !== undefined && (raw === null || typeof raw !== 'object' || Array.isArray(raw))) {
    throw new Error(`${definition.type}.params must be an object.`);
  }
  const input = raw ?? {};
  for (const key of Object.keys(input)) {
    if (!Object.hasOwn(definition.defaults, key)) {
      throw new Error(`${definition.type} has no parameter named ${key}.`);
    }
  }
  const params = { ...definition.defaults };
  for (const [key, fallback] of Object.entries(definition.defaults)) {
    if (!Object.hasOwn(input, key)) continue;
    let value = input[key];
    if (key === 'color' && typeof value === 'string') {
      value = LED_COLORS[value.toLowerCase().trim()] ?? value;
    }
    if (typeof fallback === 'number') checkNumber(definition.type, key, value);
    else if (typeof fallback === 'boolean' && typeof value !== 'boolean') {
      throw new Error(`${definition.type}.${key} must be true or false.`);
    } else if (typeof fallback === 'string' &&
        (typeof value !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(value))) {
      throw new Error(`${definition.type}.${key} must be a six-digit hex color.`);
    }
    params[key] = value;
  }
  return params;
}

function normalizeComponents(input) {
  if (!Array.isArray(input) || input.length < 2 || input.length > MAX_COMPONENTS) {
    throw new Error(`A generated circuit needs 2–${MAX_COMPONENTS} components.`);
  }
  const ids = new Set();
  let hasCoordinates = true;
  const components = input.map((raw, index) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new Error(`Component ${index + 1} must be an object.`);
    }
    const id = validId(raw.id, `Component ${index + 1}`);
    if (ids.has(id)) throw new Error(`Duplicate component ID: ${id}.`);
    ids.add(id);
    const definition = Object.hasOwn(CATALOG, raw.type) ? CATALOG[raw.type] : null;
    if (!definition) throw new Error(`Unknown component type: ${String(raw.type)}.`);
    const xPresent = raw.x !== undefined;
    const yPresent = raw.y !== undefined;
    if (xPresent !== yPresent) throw new Error(`${id} needs both x and y coordinates.`);
    if (xPresent && (!Number.isFinite(raw.x) || !Number.isFinite(raw.y) ||
        Math.abs(raw.x) > CENTER_BOUNDS.x || Math.abs(raw.y) > CENTER_BOUNDS.y)) {
      throw new Error(`${id} is outside the circuit board or has non-finite coordinates.`);
    }
    if (!xPresent) hasCoordinates = false;
    if (raw.rotation !== undefined && ![0, 90, 180, 270].includes(raw.rotation)) {
      throw new Error(`${id} rotation must be 0, 90, 180, or 270 degrees.`);
    }
    return {
      id, type: raw.type, x: raw.x ?? 0, y: raw.y ?? 0,
      rotation: raw.rotation ?? 0,
      name: plainText(raw.name, 60),
      params: normalizeParams(raw.params, definition),
    };
  });
  return { components, hasCoordinates };
}

function pinRef(raw, label, byId) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`${label} needs a component ID and pin.`);
  }
  const component = byId.get(raw.componentId);
  if (!component) throw new Error(`${label} references a missing component: ${String(raw.componentId)}.`);
  if (!CATALOG[component.type].pins.some((pin) => pin.id === raw.pin)) {
    throw new Error(`${label} references an unknown ${component.type} pin: ${String(raw.pin)}.`);
  }
  return { componentId: component.id, pin: raw.pin };
}

function normalizeWires(input, components) {
  if (!Array.isArray(input) || input.length < 1 || input.length > MAX_WIRES) {
    throw new Error(`A generated circuit needs 1–${MAX_WIRES} wires.`);
  }
  const byId = new Map(components.map((component) => [component.id, component]));
  const ids = new Set();
  const edges = new Set();
  const connectedPins = new Set();
  const wires = input.map((raw, index) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new Error(`Wire ${index + 1} must be an object.`);
    }
    const id = validId(raw.id ?? `W${index + 1}`, `Wire ${index + 1}`);
    if (ids.has(id)) throw new Error(`Duplicate wire ID: ${id}.`);
    ids.add(id);
    const from = pinRef(raw.from, `Wire ${id} start`, byId);
    const to = pinRef(raw.to, `Wire ${id} end`, byId);
    const a = `${from.componentId}:${from.pin}`;
    const b = `${to.componentId}:${to.pin}`;
    if (a === b) throw new Error(`Wire ${id} connects a pin to itself.`);
    const edge = [a, b].sort().join('|');
    if (edges.has(edge)) throw new Error(`Wire ${id} duplicates an existing connection.`);
    edges.add(edge);
    connectedPins.add(a);
    connectedPins.add(b);
    const requested = raw.waypoints ?? raw.points ?? [];
    if (!Array.isArray(requested) || requested.length > MAX_WAYPOINTS ||
        requested.some((point) => !point || !Number.isFinite(point.x) ||
          !Number.isFinite(point.y) || Math.abs(point.x) > ROUTE_BOUNDS.x ||
          Math.abs(point.y) > ROUTE_BOUNDS.y)) {
      throw new Error(`Wire ${id} has invalid or excessive waypoints.`);
    }
    return { id, from, to, waypoints: requested.map(({ x, y }) => ({ x, y })) };
  });
  return { wires, connectedPins };
}

function sourceRank(component) {
  if (sourceType(component.type)) return 0;
  const type = modelType(component.type);
  if (['resistor', 'capacitor', 'inductor', 'potentiometer', 'switch',
    'pushbutton', 'fuse'].includes(type)) return 1;
  if (['npn', 'pnp', 'nmos', 'pmos', 'and', 'or', 'not', 'nand', 'nor',
    'xor', 'xnor', 'comparator', 'opamp'].includes(type)) return 2;
  return 3;
}

/** Lay out repeated parallel loads as aligned branch pairs and shared rails. */
function layoutParallelBranches(components, wires) {
  const sources = components.filter((component) =>
    twoTerminalSource(component.type) && modelType(component.type) !== 'isource');
  const grounds = components.filter((component) => component.type === 'ground');
  if (sources.length !== 1 || grounds.length !== 1) return false;
  const source = sources[0];
  const ground = grounds[0];
  const byId = new Map(components.map((component) => [component.id, component]));
  const otherEnd = (wire, id) => wire.from.componentId === id ? wire.to
    : wire.to.componentId === id ? wire.from : null;
  const touches = (wire, id, pin) => wire.from.componentId === id && wire.from.pin === pin ||
    wire.to.componentId === id && wire.to.pin === pin;
  const supply = wires.filter((wire) => touches(wire, source.id, 'p'));
  const sourceReturn = wires.filter((wire) => touches(wire, source.id, 'n') &&
    Boolean(otherEnd(wire, source.id)?.componentId === ground.id));
  if (supply.length < 3 || sourceReturn.length !== 1) return false;

  const branches = [];
  const usedParts = new Set([source.id, ground.id]);
  const usedWires = new Set([sourceReturn[0]]);
  for (const supplyWire of supply) {
    const firstRef = otherEnd(supplyWire, source.id);
    const first = byId.get(firstRef?.componentId);
    if (!first || usedParts.has(first.id) || CATALOG[first.type].pins.length !== 2) return false;
    const firstEdges = wires.filter((wire) => wire !== supplyWire &&
      Boolean(otherEnd(wire, first.id)));
    if (firstEdges.length !== 1) return false;
    const nextRef = otherEnd(firstEdges[0], first.id);
    let last = first;
    let seriesWire = null;
    let returnWire = firstEdges[0];
    if (!(nextRef.componentId === source.id && nextRef.pin === 'n')) {
      if (modelType(first.type) !== 'resistor') return false;
      last = byId.get(nextRef.componentId);
      if (!last || usedParts.has(last.id) || CATALOG[last.type].pins.length !== 2) return false;
      const lastEdges = wires.filter((wire) => wire !== firstEdges[0] &&
        Boolean(otherEnd(wire, last.id)));
      if (lastEdges.length !== 1 ||
          otherEnd(lastEdges[0], last.id)?.componentId !== source.id ||
          otherEnd(lastEdges[0], last.id)?.pin !== 'n') return false;
      seriesWire = firstEdges[0];
      returnWire = lastEdges[0];
    }
    usedParts.add(first.id);
    usedParts.add(last.id);
    usedWires.add(supplyWire);
    usedWires.add(returnWire);
    if (seriesWire) usedWires.add(seriesWire);
    branches.push({ first, last, supplyWire, seriesWire, returnWire });
  }
  if (usedParts.size !== components.length || usedWires.size !== wires.length) return false;
  const paired = branches.every((branch) => branch.first !== branch.last);
  if (!paired && !branches.every((branch) => branch.first === branch.last)) return false;

  const bankCount = branches.length >= 10 ? 2 : 1;
  const rows = Math.ceil(branches.length / bankCount);
  const rowGap = 3.2;
  const sourceX = bankCount === 2 ? -11.2 : -7.4;
  source.x = sourceX;
  source.y = 0;
  ground.x = sourceX;
  ground.y = -(rows - 1) * rowGap / 2 - 3.7;
  const topBusY = (rows - 1) * rowGap / 2 + 2.1;
  const bottomBusY = -(rows - 1) * rowGap / 2 - 1.8;
  const supplyPin = schemePinPosition(source, 'p');
  const assignRoute = (wire, startId, points) => {
    wire.waypoints = wire.from.componentId === startId ? points : [...points].reverse();
  };
  for (const [index, branch] of branches.entries()) {
    const bank = Math.floor(index / rows);
    const row = index % rows;
    const y = (rows - 1) * rowGap / 2 - row * rowGap;
    const firstX = bankCount === 2 ? bank ? 4.1 : -5.1 : paired ? -1.8 : 0;
    branch.first.x = firstX;
    branch.first.y = y;
    if (paired) {
      branch.last.x = firstX + 3.5;
      branch.last.y = y;
      branch.seriesWire.waypoints = [];
    }
    const supplyRailX = firstX - 2.1;
    const returnRailX = (paired ? branch.last.x : firstX) + 2.1;
    const firstPin = schemePinPosition(branch.first,
      otherEnd(branch.supplyWire, source.id).pin);
    const lastPin = schemePinPosition(branch.last,
      otherEnd(branch.returnWire, source.id).pin);
    const supplyPoints = bank === 0
      ? [{ x: supplyRailX, y: supplyPin.y }, { x: supplyRailX, y: firstPin.y }]
      : [{ x: sourceX + 1.5, y: supplyPin.y },
        { x: sourceX + 1.5, y: topBusY },
        { x: supplyRailX, y: topBusY }, { x: supplyRailX, y: firstPin.y }];
    assignRoute(branch.supplyWire, source.id, supplyPoints);
    const returnPoints = [{ x: returnRailX, y: lastPin.y },
      { x: returnRailX, y: bottomBusY }, { x: sourceX, y: bottomBusY }];
    assignRoute(branch.returnWire, branch.last.id, returnPoints);
  }
  sourceReturn[0].waypoints = [];
  return true;
}

function layoutComponents(components, wires) {
  if (layoutParallelBranches(components, wires)) return;
  const byId = new Map(components.map((component) => [component.id, component]));
  const adjacency = new Map(components.map((component) => [component.id, new Set()]));
  for (const wire of wires) {
    if (byId.get(wire.from.componentId).type === 'ground' ||
        byId.get(wire.to.componentId).type === 'ground') continue;
    adjacency.get(wire.from.componentId).add(wire.to.componentId);
    adjacency.get(wire.to.componentId).add(wire.from.componentId);
  }
  const distances = new Map();
  const queue = [];
  for (const component of components) {
    if (sourceType(component.type)) {
      distances.set(component.id, 0);
      queue.push(component.id);
    }
  }
  for (let index = 0; index < queue.length; index += 1) {
    const id = queue[index];
    for (const next of adjacency.get(id)) {
      if (distances.has(next)) continue;
      distances.set(next, distances.get(id) + 1);
      queue.push(next);
    }
  }
  const originalOrder = new Map(components.map((component, index) => [component.id, index]));
  const ordinary = components.filter((component) => component.type !== 'ground');
  ordinary.sort((a, b) =>
    (distances.get(a.id) ?? 1e4) - (distances.get(b.id) ?? 1e4) ||
    sourceRank(a) - sourceRank(b) ||
    originalOrder.get(a.id) - originalOrder.get(b.id));
  const columns = Math.min(8, Math.max(2, Math.ceil(Math.sqrt(ordinary.length * 1.35))));
  const rows = Math.ceil(ordinary.length / columns);
  const occupiedColumns = Math.ceil(ordinary.length / rows);
  const xSpan = Math.max(0, occupiedColumns - 1) * 3.4;
  const ySpan = Math.max(0, rows - 1) * 3;
  ordinary.forEach((component, index) => {
    const column = Math.floor(index / rows);
    const row = index % rows;
    component.x = occupiedColumns === 1 ? 0 : -xSpan / 2 + column * xSpan / (occupiedColumns - 1);
    component.y = rows === 1 ? 0 : ySpan / 2 - row * ySpan / (rows - 1);
  });
  const grounds = components.filter((component) => component.type === 'ground');
  grounds.forEach((component, index) => {
    const neighbors = wires.flatMap((wire) => [wire.from, wire.to]
      .filter((ref) => ref.componentId === component.id).map(() =>
        wire.from.componentId === component.id ? wire.to.componentId : wire.from.componentId));
    const connected = neighbors.map((id) => byId.get(id)).filter(Boolean);
    const average = connected.length
      ? connected.reduce((sum, neighbor) => sum + neighbor.x, 0) / connected.length : 0;
    component.x = average + (index - (grounds.length - 1) / 2) * 2.8;
    component.y = -(rows > 1 ? ySpan / 2 : 0) - 3.1;
  });
}

class UnionFind {
  constructor(keys) { this.parents = new Map(keys.map((key) => [key, key])); }
  find(key) {
    const parent = this.parents.get(key);
    if (parent === key) return key;
    const root = this.find(parent);
    this.parents.set(key, root);
    return root;
  }
  join(a, b) {
    const rootA = this.find(a);
    const rootB = this.find(b);
    if (rootA !== rootB) this.parents.set(rootB, rootA);
  }
}

function checkTopology(components, wires, connectedPins) {
  const byId = new Map(components.map((component) => [component.id, component]));
  const grounds = components.filter((component) => component.type === 'ground');
  const sources = components.filter((component) => sourceType(component.type));
  if (!grounds.length) throw new Error('The circuit needs a ground reference.');
  if (!sources.length) throw new Error('The circuit needs a voltage, current, battery, or logic source.');
  const keys = components.flatMap((component) => CATALOG[component.type].pins
    .map((pin) => `${component.id}:${pin.id}`));
  const union = new UnionFind(keys);
  const adjacency = new Map(components.map((component) => [component.id, new Set()]));
  for (const wire of wires) {
    const a = `${wire.from.componentId}:${wire.from.pin}`;
    const b = `${wire.to.componentId}:${wire.to.pin}`;
    union.join(a, b);
    adjacency.get(wire.from.componentId).add(wire.to.componentId);
    adjacency.get(wire.to.componentId).add(wire.from.componentId);
  }
  for (let index = 1; index < grounds.length; index += 1) {
    adjacency.get(grounds[0].id).add(grounds[index].id);
    adjacency.get(grounds[index].id).add(grounds[0].id);
  }
  const connected = (component, pin) => connectedPins.has(`${component.id}:${pin}`);
  for (const component of components) {
    const pins = CATALOG[component.type].pins.map((pin) => pin.id);
    const required = component.type === 'potentiometer' ? ['w']
      : component.type === 'relay' ? ['coilA', 'coilB']
        : component.type === 'rgb_led' ? ['k']
          : component.type.startsWith('arduino_') ? ['vcc', 'gnd']
            : pins;
    for (const pin of required) {
      if (!connected(component, pin)) throw new Error(`${component.id}:${pin} is not wired.`);
    }
    if (component.type === 'potentiometer' && !connected(component, 'a') &&
        !connected(component, 'b')) {
      throw new Error(`${component.id} needs at least one end connected to its wiper.`);
    }
    if (component.type === 'rgb_led' && !['r', 'g', 'b'].some((pin) => connected(component, pin))) {
      throw new Error(`${component.id} needs at least one connected color channel.`);
    }
    if (component.type === 'relay' &&
        (connected(component, 'contactA') !== connected(component, 'contactB'))) {
      throw new Error(`${component.id} needs both relay contact pins or neither.`);
    }
    if (twoTerminalSource(component.type)) {
      const [a, b] = component.type === 'isource' ? ['a', 'b'] : ['p', 'n'];
      if (union.find(`${component.id}:${a}`) === union.find(`${component.id}:${b}`)) {
        throw new Error(`${component.id} has both source terminals on the same wire node.`);
      }
    }
  }
  const seen = new Set(grounds.map((ground) => ground.id));
  const queue = [...seen];
  for (let index = 0; index < queue.length; index += 1) {
    for (const neighbor of adjacency.get(queue[index])) {
      if (seen.has(neighbor)) continue;
      seen.add(neighbor);
      queue.push(neighbor);
    }
  }
  const isolated = components.find((component) => !seen.has(component.id));
  if (isolated) throw new Error(`${isolated.id} is not connected to the grounded circuit.`);
  // Check that every ground symbol actually belongs to a wired circuit.
  for (const ground of grounds) {
    if (!connected(ground, 'g')) throw new Error(`${ground.id}:g is not wired.`);
  }
  return byId;
}

function checkSimulation(document) {
  let state = null;
  let consecutive = 0;
  let lastWarning = '';
  for (let step = 0; step < 12; step += 1) {
    const result = analyzeCircuit(document, 1 / 60, state);
    state = result.state;
    const fatal = result.warnings.find((warning) =>
      /invalid wire|unknown or duplicate|ground is not connected|no ground reference|matrix could not be solved/i.test(warning));
    if (fatal) throw new Error(`The circuit cannot be simulated: ${fatal}`);
    for (const value of [
      ...Object.values(result.nodeVoltages),
      ...Object.values(result.componentCurrents),
      ...Object.values(result.wireCurrents),
    ]) {
      if (!Number.isFinite(value) || Math.abs(value) > 1e5) {
        throw new Error('The circuit produced an unstable voltage or current.');
      }
    }
    if (result.converged) consecutive += 1;
    else {
      consecutive = 0;
      lastWarning = result.warnings.join(' ');
    }
    if (consecutive >= 2) return;
  }
  throw new Error(`The circuit did not converge in the simulator. ${lastWarning}`.trim());
}

const LOGIC_KINDS = ['xnor', 'xor', 'nand', 'nor', 'and', 'or', 'not'];

function requestedLogicKind(text) {
  if (typeof text !== 'string') return null;
  const lower = text.toLowerCase();
  if (/\binverter\b/.test(lower)) return 'not';
  const match = lower.match(/\b(xnor|xor|nand|nor|and|or|not)\s+(?:logic\s+)?(?:gate|circuit)\b/);
  return match?.[1] ?? null;
}

function expectedLogic(kind, inputs) {
  const [a, b] = inputs;
  switch (kind) {
    case 'not': return !a;
    case 'and': return a && b;
    case 'or': return a || b;
    case 'nand': return !(a && b);
    case 'nor': return !(a || b);
    case 'xor': return a !== b;
    case 'xnor': return a === b;
    default: return null;
  }
}

function logicOutputReference(proposal, document) {
  const byId = new Map(document.components.map((component) => [component.id, component]));
  if (proposal.output !== undefined) {
    return pinRef(proposal.output, 'Logic output', byId);
  }
  const meters = document.components.filter((component) => component.type === 'voltmeter');
  const namedMeter = meters.find((component) =>
    /^(?:out|output|vout)$/i.test(component.id) || /\boutput\b/i.test(component.name));
  const meter = namedMeter ?? (meters.length === 1 ? meters[0] : null);
  if (meter) return { componentId: meter.id, pin: 'a' };
  const gates = document.components.filter((component) => LOGIC_KINDS.includes(component.type));
  const namedGate = gates.find((component) =>
    /^(?:out|output|vout)$/i.test(component.id) || /\boutput\b/i.test(component.name));
  const gate = namedGate ?? (gates.length === 1 ? gates[0] : null);
  return gate ? { componentId: gate.id, pin: 'out' } : null;
}

function checkLogicBehavior(proposal, document, prompt) {
  // Only claim a truth-table check when the request clearly names a logic
  // function. Other circuits may deliberately contain gates as subcircuits.
  const kind = requestedLogicKind(prompt) ?? requestedLogicKind(document.title);
  if (!kind) return;
  const inputs = document.components.filter((component) => component.type === 'logic_input');
  const expectedInputs = kind === 'not' ? 1 : 2;
  if (inputs.length !== expectedInputs) {
    throw new Error(`${kind.toUpperCase()} validation needs ${expectedInputs} logic input${expectedInputs === 1 ? '' : 's'}.`);
  }
  const output = logicOutputReference(proposal, document);
  if (!output) {
    throw new Error(`${kind.toUpperCase()} validation needs an OUT voltmeter or a designated gate output.`);
  }
  const outputComponent = document.components.find((component) => component.id === output.componentId);
  const measurements = [];
  for (let mask = 0; mask < (1 << expectedInputs); mask += 1) {
    const values = inputs.map((_, index) => Boolean(mask & (1 << index)));
    const testDocument = { ...document, components: document.components.map((component) =>
      component.type === 'logic_input'
        ? { ...component, params: { ...component.params,
          value: values[inputs.findIndex((input) => input.id === component.id)] } }
        : component) };
    let state = null;
    let result;
    for (let step = 0; step < 12; step += 1) {
      result = analyzeCircuit(testDocument, 1 / 60, state);
      state = result.state;
    }
    if (!result.converged) {
      throw new Error(`${kind.toUpperCase()} truth-table simulation did not converge.`);
    }
    const node = result.pinNodes[`${output.componentId}:${output.pin}`];
    let voltage = result.nodeVoltages[node];
    if (outputComponent.type === 'voltmeter' && output.pin === 'a') {
      const referenceNode = result.pinNodes[`${output.componentId}:b`];
      voltage -= result.nodeVoltages[referenceNode];
    }
    if (!Number.isFinite(voltage)) throw new Error(`${kind.toUpperCase()} output was not measurable.`);
    measurements.push({ values, voltage, expected: expectedLogic(kind, values) });
  }
  const low = Math.min(...measurements.map((item) => item.voltage));
  const high = Math.max(...measurements.map((item) => item.voltage));
  if (high < 0.7 || high - low < 0.7 || low > high * 0.35) {
    throw new Error(`${kind.toUpperCase()} output does not produce distinct low and high voltages.`);
  }
  const threshold = (low + high) / 2;
  for (const measurement of measurements) {
    if ((measurement.voltage >= threshold) !== measurement.expected) {
      const bits = measurement.values.map((value) => Number(value)).join(', ');
      throw new Error(`${kind.toUpperCase()} truth table is wrong for input ${bits}.`);
    }
  }
}

/**
 * Turn a local model's plain JSON proposal into a safe editor document.
 * This function never executes prompt text or generated content as code.
 */
export function validateGeneratedCircuit(raw, prompt = '') {
  const proposal = raw?.proposal ?? raw?.document ?? raw;
  if (!proposal || typeof proposal !== 'object' || Array.isArray(proposal)) {
    throw new Error('The local model did not return a circuit proposal.');
  }
  const { components, hasCoordinates } = normalizeComponents(proposal.components);
  const { wires, connectedPins } = normalizeWires(proposal.wires, components);
  const byId = checkTopology(components, wires, connectedPins);
  if (!hasCoordinates) layoutComponents(components, wires);
  for (const wire of wires) {
    wire.waypoints = routeSchemeWire(wire, byId);
    if (wire.waypoints.length > 20) throw new Error(`Wire ${wire.id} route is too complex.`);
  }
  const title = plainText(proposal.title, 80,
    plainText(prompt, 80, 'Generated circuit')) || 'Generated circuit';
  const summary = plainText(proposal.summary ?? raw?.summary, 300,
    'Generated locally. Check the component values before building hardware.');
  const document = polishGeneratedSchemeLayout({ version: 1, title, components, wires });
  checkSimulation(document);
  checkLogicBehavior(proposal, document, prompt);
  const focusId = typeof proposal.focusId === 'string' && byId.has(proposal.focusId)
    ? proposal.focusId
    : components.find((component) => ['npn', 'pnp', 'nmos', 'pmos', 'opamp',
      'dc_motor', 'led', 'rgb_led'].includes(component.type))?.id
      ?? components.find((component) => !sourceType(component.type) &&
        component.type !== 'ground')?.id ?? components[0].id;
  return { document, summary, focusId };
}
