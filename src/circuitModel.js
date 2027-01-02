import { CATALOG, createComponent } from './componentCatalog.js';
import { UNO_ALIASES, UNO_IO_PINS, UNO_PINS } from './arduinoUno.js';
import { MIN_SOLVER_STEP_SECONDS } from './timePhysics.js';
import { segmentPins } from './hardwareDefinitions.js';
import { interactiveBranches, updateInteractiveState } from './interactiveParts.js';
import { advanceRf } from './rfNetwork.js';
import { packagePinAliases, usbPowerPins } from './componentPackages.js';

const OPEN_RESISTANCE = 1e10;
const GMIN = 1e-10;
const pinKey = (componentId, pin) => `${componentId}:${pin}`;
const USB_VOLTAGE = 5;
const USB_SOURCE_RESISTANCE = .25;
const USB_CURRENT_LIMIT = .5;
const clamp = (value, minimum, maximum) => Math.max(minimum, Math.min(maximum, value));

function finite(value, fallback, minimum = -Infinity, maximum = Infinity) {
  const number = Number(value);
  return Number.isFinite(number) ? clamp(number, minimum, maximum) : fallback;
}

function paramsOf(component) {
  return { ...CATALOG[component.type].defaults, ...(component.params || {}) };
}

const electricalModelOf = (component) =>
  CATALOG[component.type]?.electricalModel ?? component.type;

function espPinModes(component, params, firmware) {
  const outputs = firmware?.[component.id];
  return CATALOG[component.type].pins.filter(({ id }) => id.startsWith('io'))
    .map(({ id, inputOnly }) => [id, inputOnly ? 0 : outputs ? outputs[id] ?? 0 : Number(params[id])]);
}

class UnionFind {
  constructor(keys) {
    this.parent = new Map(keys.map((key) => [key, key]));
  }
  find(key) {
    if (!this.parent.has(key)) return null;
    const parent = this.parent.get(key);
    if (parent === key) return key;
    const root = this.find(parent);
    this.parent.set(key, root);
    return root;
  }
  union(a, b) {
    const rootA = this.find(a);
    const rootB = this.find(b);
    if (rootA && rootB && rootA !== rootB) this.parent.set(rootB, rootA);
  }
}

function topology(document, wireResistance) {
  const warnings = [];
  const ids = new Set();
  const components = [];
  for (const component of document?.components || []) {
    if (!component || !CATALOG[component.type] || typeof component.id !== 'string' || ids.has(component.id)) {
      warnings.push('An unknown or duplicate component was ignored.');
      continue;
    }
    ids.add(component.id);
    components.push(component);
  }
  const pins = components.flatMap((component) => CATALOG[component.type].pins.map((pin) => pinKey(component.id, pin.id)));
  const union = new UnionFind(pins);
  const usbSupplies = new Map();
  for (const component of components) {
    for (const [pin, alias] of packagePinAliases(component.type)) union.union(pinKey(component.id, pin), pinKey(component.id, alias));
    const usb = component.params?.usbPower === true && usbPowerPins(CATALOG[component.type]);
    if (usb) usbSupplies.set(component.id, usb);
    if (component.type === 'arduino_uno') {
      for (const [pin, alias] of UNO_ALIASES) union.union(pinKey(component.id, pin), pinKey(component.id, alias));
    }
    if (component.type === 'arduino_nano') union.union(pinKey(component.id, 'gnd2'), pinKey(component.id, 'gnd'));
  }
  const wires = [];
  const resistiveWires = [];
  const idealWires = [];
  for (const wire of document?.wires || []) {
    const from = pinKey(wire?.from?.componentId, wire?.from?.pin);
    const to = pinKey(wire?.to?.componentId, wire?.to?.pin);
    if (!union.find(from) || !union.find(to) || from === to) {
      warnings.push('An invalid wire was ignored.');
      continue;
    }
    const resistance = wireResistance?.get(wire.id);
    if (Number.isFinite(resistance) && resistance > 0) {
      resistiveWires.push({ id: wire.id, from, to, resistance });
    } else {
      union.union(from, to);
      idealWires.push(wire);
    }
    wires.push(wire);
  }

  const groundPins = components.filter((component) => component.type === 'ground').map((component) => pinKey(component.id, 'g'));
  for (let index = 1; index < groundPins.length; index += 1) union.union(groundPins[0], groundPins[index]);
  const usbBoard = components.find((component) => ['arduino_uno', 'arduino_nano', 'esp_board'].includes(electricalModelOf(component)) && component.params?.usbPower);
  if (!groundPins.length && !usbBoard && !usbSupplies.size && pins.length) warnings.push('No ground reference: one node is set to 0 V for solving.');
  if (groundPins.length && !wires.some((wire) => groundPins.some((pin) =>
    pin === pinKey(wire.from.componentId, wire.from.pin) || pin === pinKey(wire.to.componentId, wire.to.pin)))) {
    warnings.push('Ground is not connected to the circuit.');
  }

  const roots = new Map();
  const pinNodes = {};
  const pinsByNode = {};
  for (const pin of pins) {
    const root = union.find(pin);
    if (!roots.has(root)) roots.set(root, `n${roots.size}`);
    const node = roots.get(root);
    pinNodes[pin] = node;
    (pinsByNode[node] ||= []).push(pin);
  }
  const nodes = [...roots.values()];
  const firstUsb = usbSupplies.entries().next().value;
  const groundNode = groundPins.length ? pinNodes[groundPins[0]]
    : usbBoard ? pinNodes[pinKey(usbBoard.id, 'gnd')]
    : firstUsb ? pinNodes[pinKey(firstUsb[0], firstUsb[1].ground[0])] : (nodes[0] ?? null);
  return { components, idealWires, resistiveWires, pinNodes, pinsByNode, nodes, groundNode, usbSupplies, warnings };
}

function usbSupplyBranches(topo, component) {
  const supply = topo.usbSupplies.get(component.id);
  if (!supply) return [];
  const { positive, ground } = supply;
  const branches = [[positive[0], ground[0], USB_SOURCE_RESISTANCE, USB_VOLTAGE]];
  const present = new Set([positive[0], ground[0]].map((pin) => topo.pinNodes[pinKey(component.id, pin)]));
  for (const family of [positive, ground]) for (const pin of family.slice(1)) {
    const node = topo.pinNodes[pinKey(component.id, pin)];
    if (!present.has(node)) branches.push([pin, family[0], .015, 0]);
    present.add(node);
  }
  return branches;
}

function linearSystem(topology) {
  const unknownNodes = topology.nodes.filter((node) => node !== topology.groundNode);
  const index = new Map(unknownNodes.map((node, position) => [node, position]));
  const size = unknownNodes.length;
  const matrix = Array.from({ length: size }, () => new Float64Array(size));
  const rhs = new Float64Array(size);
  const at = (node) => index.get(node) ?? -1;
  for (let i = 0; i < size; i += 1) matrix[i][i] += GMIN;

  function conductance(a, b, value) {
    const g = finite(value, 0, 0, 1e12);
    const ia = at(a);
    const ib = at(b);
    if (ia >= 0) matrix[ia][ia] += g;
    if (ib >= 0) matrix[ib][ib] += g;
    if (ia >= 0 && ib >= 0) {
      matrix[ia][ib] -= g;
      matrix[ib][ia] -= g;
    }
  }

  function current(a, b, value) {
    const ampere = finite(value, 0, -1e12, 1e12);
    const ia = at(a);
    const ib = at(b);
    if (ia >= 0) rhs[ia] -= ampere;
    if (ib >= 0) rhs[ib] += ampere;
  }

  // A controlled current flows a→b and equals gm * (Vc - Vd) + offset.
  function controlledCurrent(a, b, c, d, gm, offset = 0) {
    const gain = finite(gm, 0, -1e10, 1e10);
    const ia = at(a);
    const ib = at(b);
    const ic = at(c);
    const id = at(d);
    if (ia >= 0 && ic >= 0) matrix[ia][ic] += gain;
    if (ia >= 0 && id >= 0) matrix[ia][id] -= gain;
    if (ib >= 0 && ic >= 0) matrix[ib][ic] -= gain;
    if (ib >= 0 && id >= 0) matrix[ib][id] += gain;
    current(a, b, offset);
  }

  return { matrix, rhs, unknownNodes, conductance, current, controlledCurrent };
}

function solveLinear(matrix, rhs) {
  const size = rhs.length;
  const result = new Float64Array(size);
  if (!size) return result;
  const a = matrix.map((row) => Float64Array.from(row));
  const b = Float64Array.from(rhs);
  for (let column = 0; column < size; column += 1) {
    let pivot = column;
    for (let row = column + 1; row < size; row += 1) {
      if (Math.abs(a[row][column]) > Math.abs(a[pivot][column])) pivot = row;
    }
    if (Math.abs(a[pivot][column]) < 1e-20) return null;
    if (pivot !== column) {
      [a[pivot], a[column]] = [a[column], a[pivot]];
      [b[pivot], b[column]] = [b[column], b[pivot]];
    }
    const diagonal = a[column][column];
    for (let row = column + 1; row < size; row += 1) {
      const ratio = a[row][column] / diagonal;
      if (!ratio) continue;
      a[row][column] = 0;
      for (let other = column + 1; other < size; other += 1) a[row][other] -= ratio * a[column][other];
      b[row] -= ratio * b[column];
    }
  }
  for (let row = size - 1; row >= 0; row -= 1) {
    let sum = b[row];
    for (let column = row + 1; column < size; column += 1) sum -= a[row][column] * result[column];
    result[row] = sum / a[row][row];
    if (!Number.isFinite(result[row])) return null;
  }
  return result;
}

function diodeModel(voltage, params, kind) {
  const vf = finite(params.forwardVoltage, kind === 'led' ? 2 : 0.7, 0.05, 20);
  const resistance = finite(params.onResistance, 2, 0.001, 1e6);
  const g = 1 / resistance;
  if (voltage > vf && !(kind === 'zener' && params.bidirectional)) {
    return { conductance: g, offset: -g * vf, mode: 'forward' };
  }
  if (kind === 'zener') {
    const breakdown = finite(params.breakdownVoltage, 5.1, 0.1, 1e4);
    if (voltage < -breakdown) return { conductance: g, offset: g * breakdown, mode: 'breakdown' };
    if (params.bidirectional && voltage > breakdown) {
      return { conductance: g, offset: -g * breakdown, mode: 'breakdown' };
    }
  }
  return { conductance: 1 / OPEN_RESISTANCE, offset: 0, mode: 'off' };
}

function logicTarget(type, inputA, inputB, params) {
  const threshold = finite(params.thresholdVoltage, 2.5, 0, 1e4);
  const a = inputA >= threshold;
  const b = inputB >= threshold;
  let high = false;
  switch (type) {
    case 'and': high = a && b; break;
    case 'or': high = a || b; break;
    case 'not': high = !a; break;
    case 'nand': high = !(a && b); break;
    case 'nor': high = !(a || b); break;
    case 'xor': high = a !== b; break;
    case 'xnor': high = a === b; break;
    case 'comparator': high = inputA > inputB; break;
    default: break;
  }
  return { high, voltage: high ? finite(params.highVoltage, 5, 0, 1e4) : 0 };
}

function sourceSetpoint(type, params, time, state = null, componentId = null) {
  if (type === 'thermocouple') {
    const hot = finite(params.hotTemperature, 100, -200, 1500);
    const cold = finite(params.coldTemperature, 25, -200, 1500);
    return finite(params.seebeckCoefficient, 40e-6, -0.01, 0.01) * (hot - cold);
  }
  if (type === 'acsource') {
    const frequency = finite(params.frequency, 1, 0, 1e6);
    const { samples, rate } = params.liveAudio ?? {};
    const sample = samples?.length && rate > 0
      ? samples[Math.floor(time * rate) % samples.length] : Math.sin(2 * Math.PI * frequency * time);
    return finite(params.offset, 0, -1e4, 1e4)
      + finite(params.amplitude, 5, 0, 1e4) * clamp(sample || 0, -1, 1);
  }
  if (type === 'battery') {
    const capacity = finite(params.capacityAh, 2, 0.001, 1e6);
    const initial = finite(params.stateOfCharge, 1, 0, 1);
    const remaining = Number.isFinite(state?.batteryChargeAh?.[componentId])
      ? state.batteryChargeAh[componentId] : capacity * initial;
    const fraction = clamp(remaining / capacity, 0, 1);
    return fraction > 0 ? finite(params.voltage, 9, 0, 1e4) *
      (0.8 + 0.2 * fraction) : 0;
  }
  return finite(params.voltage, 12, -1e4, 1e4);
}

function thermistorResistance(params) {
  const resistance25 = finite(params.resistanceAt25, 10000, 0.01, 1e12);
  const beta = finite(params.beta, 3950, 0, 1e5);
  const kelvin = finite(params.sensedTemperature, 25, -200, 500) + 273.15;
  return clamp(resistance25 * Math.exp(beta * (1 / kelvin - 1 / 298.15)), 0.001, 1e12);
}

function photoresistorResistance(params) {
  const dark = finite(params.darkResistance, 1e6, 0.001, 1e12);
  const light = finite(params.lightResistance, 1000, 0.001, 1e12);
  const level = finite(params.lightLevel, 0.5, 0, 1);
  return Math.exp(Math.log(dark) * (1 - level) + Math.log(light) * level);
}

function sensorResistance(type, params) {
  if (type === 'ptc_thermistor') {
    const reference = finite(params.resistanceAt25, 1000, 0.001, 1e12);
    const alpha = finite(params.temperatureCoefficient, 0.02, 0, 10);
    const temperature = finite(params.sensedTemperature, 25, -200, 500);
    return clamp(reference * (1 + alpha * (temperature - 25)), 0.001, 1e12);
  }
  if (type === 'rtd_sensor') {
    const reference = finite(params.resistanceAt0, 100, 0.001, 1e12);
    const alpha = finite(params.temperatureCoefficient, 0.00385, 0, 10);
    const temperature = finite(params.sensedTemperature, 25, -200, 500);
    return clamp(reference * (1 + alpha * temperature), 0.001, 1e12);
  }
  const reference = finite(params.resistance, 120, 0.001, 1e12);
  const factor = finite(params.gaugeFactor, 2, -100, 100);
  const strain = finite(params.strain, 0, -0.5, 0.5);
  return clamp(reference * (1 + factor * strain), 0.001, 1e12);
}

function varistorModel(voltage, params) {
  const threshold = finite(params.clampVoltage, 14, 0.01, 1e5);
  const on = 1 / finite(params.onResistance, 1, 0.001, 1e9);
  const off = 1 / finite(params.offResistance, 1e9, 1e3, 1e15);
  if (Math.abs(voltage) <= threshold) return { conductance: off, offset: 0, mode: 'off' };
  return { conductance: on + off, offset: -Math.sign(voltage) * threshold * on,
    mode: 'clamping' };
}

function arduinoPinHigh(pin, params, time) {
  if (pin === 'd2') return Boolean(params.d2High);
  if (!params.d3Pwm) return Boolean(params.d3High);
  const frequency = finite(params.pwmFrequency, 1, 0, 1e5);
  const duty = finite(params.pwmDutyCycle, 0.5, 0, 1);
  return frequency > 0 && ((time * frequency) % 1) < duty;
}

function servoTarget(supply, signal, pulse) {
  if (pulse >= 0.0005 && pulse <= 0.0026) return clamp((pulse - 0.000544) / 0.001856, 0, 1) * 180;
  return clamp(signal / Math.max(0.1, supply), 0, 1) * 180;
}

function unoBranches(outputs, params, powered) {
  const conductances = [];
  for (const pin of UNO_IO_PINS) {
    const output = powered ? outputs?.[pin] : null;
    if (output?.pullup) conductances.push([pin, 1, 1 / 30_000]);
    else if (output) conductances.push([pin, output.duty, 1 / finite(params.outputResistance, 25, 0.01, 1e9)]);
    else conductances.push([pin, 0, 1 / finite(params.inputResistance, 1e9, 1e3, 1e15)]);
  }
  return conductances;
}

function digitalSourceTarget(type, params, time) {
  const high = finite(params.highVoltage, 5, 0, 1e4);
  if (type === 'logic_input') return params.value ? high : 0;
  const frequency = finite(params.frequency, 1, 0, 1e6);
  const duty = finite(params.dutyCycle, 0.5, 0, 1);
  return frequency > 0 && ((time * frequency) % 1) < duty ? high : 0;
}

// Backward Euler starts each transient. Variable-step BDF2 uses the two most
// recent accepted samples. Restart at large step changes and circuit edits.
function derivative(state, dt, integrate) {
  const ratio = dt / state.integration?.dt;
  const useHistory = integrate && ratio >= 0.5 && ratio <= 2;
  const previous = useHistory ? (1 + ratio) / dt : 1 / dt;
  const older = useHistory ? ratio ** 2 / ((1 + ratio) * dt) : 0;
  return {
    coefficient: previous - older,
    history(field, id) {
      const value = state[field]?.[id] ?? 0;
      return previous * value - older * (state.integration?.[field]?.[id] ?? 0);
    },
  };
}

function stampComponents(system, topo, guess, state, dt, rate, bootstrap = false) {
  const node = (component, pin) => topo.pinNodes[pinKey(component.id, pin)];
  const voltage = (component, a, b) => (guess[node(component, a)] || 0) - (guess[node(component, b)] || 0);
  const { conductance, current, controlledCurrent } = system;
  const ground = topo.groundNode;
  for (const { from, to, resistance } of topo.resistiveWires) {
    conductance(topo.pinNodes[from], topo.pinNodes[to], 1 / resistance);
  }

  for (const component of topo.components) {
    const p = paramsOf(component);
    const modelType = electricalModelOf(component);
    const a = node(component, 'a');
    const b = node(component, 'b');
    switch (modelType) {
      case 'ground': break;
      case 'interactive_part': {
        const branches = interactiveBranches(component.type, p, (a, b) => voltage(component, a, b),
          (state.time || 0) + dt, state.interactive?.[component.id]);
        for (const [from, to, resistance, target = 0] of branches) {
          conductance(node(component, from), node(component, to), 1 / resistance);
          if (target) current(node(component, from), node(component, to), -target / resistance);
        }
        break;
      }
      case 'connector':
        for (const [from, to, resistance, target] of usbSupplyBranches(topo, component)) {
          const output = (target - voltage(component, from, to)) / resistance;
          if (!bootstrap && target && output > USB_CURRENT_LIMIT) {
            current(node(component, from), node(component, to), -USB_CURRENT_LIMIT);
          } else {
            conductance(node(component, from), node(component, to), 1 / resistance);
            if (target) current(node(component, from), node(component, to), -target / resistance);
          }
        }
        break;
      case 'rf_antenna': break;
      case 'rf_transmitter':
      case 'rf_receiver': {
        conductance(node(component, 'vcc'), node(component, 'gnd'), 1 / 500);
        const receiver = state.rf?.receivers?.[component.id];
        if (receiver?.powered) {
          conductance(node(component, 'out'), node(component, receiver.high ? 'vcc' : 'gnd'), 1 / 80);
        }
        break;
      }
      case 'aux_switched':
        if (!p.plugged) for (const pin of ['tip', 'ring']) {
          conductance(node(component, pin), node(component, `${pin}_nc`), 50);
        }
        break;
      case 'touch_sensor':
      case 'i2c_screen': {
        const supply = node(component, 'vcc');
        const reference = node(component, 'gnd');
        conductance(supply, reference, finite(p.idleCurrent, .01, 0, 10) / 5);
        if (modelType === 'touch_sensor' && voltage(component, 'vcc', 'gnd') >= p.minimumSupplyVoltage) {
          const target = p.touched ? supply : reference;
          conductance(node(component, 'out'), target, 1 / finite(p.outputResistance, 70, .01, 1e9));
        }
        break;
      }
      case 'segment_display': {
        for (const pin of segmentPins) {
          const [anode, cathode] = p.commonAnode ? ['com', pin] : [pin, 'com'];
          const diode = diodeModel(voltage(component, anode, cathode), p, 'led');
          conductance(node(component, anode), node(component, cathode), diode.conductance);
          current(node(component, anode), node(component, cathode), diode.offset);
        }
        break;
      }
      case 'vsource':
      case 'acsource':
      case 'thermocouple':
      case 'battery': {
        const positive = node(component, 'p');
        const negative = node(component, 'n');
        const resistance = finite(p.internalResistance, 0.01, 0.0001, 1e6);
        const g = 1 / resistance;
        const setpoint = sourceSetpoint(modelType, p, (state.time || 0) + dt,
          state, component.id);
        const trial = ((guess[positive] || 0) - (guess[negative] || 0) - setpoint) * g;
        const limit = finite(p.currentLimit, 5, 0, 1e6);
        if (!bootstrap && Math.abs(trial) > limit) {
          current(positive, negative, clamp(trial, -limit, limit));
        } else {
          conductance(positive, negative, g);
          current(positive, negative, -setpoint * g);
        }
        break;
      }
      case 'isource': current(a, b, finite(p.current, 0.01, -1e4, 1e4)); break;
      case 'logic_input':
      case 'clock': {
        const out = node(component, 'out');
        const gout = 1 / finite(p.outputResistance, 25, 0.01, 1e9);
        conductance(out, ground, gout);
        current(ground, out, gout * digitalSourceTarget(modelType, p, state.time || 0));
        break;
      }
      case 'resistor':
      case 'lamp':
      case 'peltier':
      case 'buzzer': conductance(a, b, 1 / finite(p.resistance, 100, 0.001, 1e12)); break;
      case 'thermistor': conductance(a, b, 1 / thermistorResistance(p)); break;
      case 'photoresistor': conductance(a, b, 1 / photoresistorResistance(p)); break;
      case 'ptc_thermistor':
      case 'rtd_sensor':
      case 'strain_gauge':
        conductance(a, b, 1 / sensorResistance(modelType, p));
        break;
      case 'varistor': {
        const model = varistorModel(voltage(component, 'a', 'b'), p);
        conductance(a, b, model.conductance);
        current(a, b, model.offset);
        break;
      }
      case 'solar_cell': {
        const positive = node(component, 'p');
        const negative = node(component, 'n');
        const model = diodeModel(voltage(component, 'p', 'n'), p, 'diode');
        conductance(positive, negative, model.conductance +
          1 / finite(p.shuntResistance, 1e5, 1, 1e15));
        current(positive, negative, model.offset);
        current(negative, positive, finite(p.lightCurrent, 0.2, 0, 1e4) *
          finite(p.lightLevel, 1, 0, 1));
        break;
      }
      case 'phototransistor': {
        const collector = node(component, 'c');
        const emitter = node(component, 'e');
        const target = finite(p.lightCurrent, 1e-5, 0, 1e3) *
          finite(p.lightLevel, 0.5, 0, 1) * finite(p.gain, 100, 0, 1e5);
        const output = Math.abs(voltage(component, 'c', 'e'));
        const g = 1 / finite(p.offResistance, 1e9, 1e3, 1e15)
          + Math.min(1 / finite(p.onResistance, 2, 0.001, 1e9),
            target / Math.max(output, 0.2));
        conductance(collector, emitter, g);
        break;
      }
      case 'dc_motor': {
        const resistance = finite(p.windingResistance, 8, 0.001, 1e9);
        const inductance = finite(p.windingInductance, 0.02, 1e-9, 1e6);
        const memory = inductance * rate.coefficient;
        const speed = finite(state.motorSpeeds?.[component.id], 0, -1e5, 1e5);
        const backEmf = finite(p.backEmfConstant, 0.03, 0, 1e4) * speed;
        const conductanceMotor = 1 / (resistance + memory);
        conductance(a, b, conductanceMotor);
        current(a, b, (inductance * rate.history('motorCurrents', component.id) - backEmf) * conductanceMotor);
        break;
      }
      case 'voltmeter': conductance(a, b, 1 / finite(p.inputResistance, 1e9, 1e3, 1e15)); break;
      case 'ammeter': conductance(a, b, 1 / finite(p.shuntResistance, 0.01, 0.0001, 1e6)); break;
      case 'switch': conductance(a, b, 1 / (p.closed ? finite(p.onResistance, 0.02, 0.0001, 1e6) : OPEN_RESISTANCE)); break;
      case 'spdt_switch': {
        const common = node(component, 'com');
        const selected = node(component, p.toB ? 'b' : 'a');
        const idle = node(component, p.toB ? 'a' : 'b');
        conductance(common, selected, 1 / finite(p.onResistance, 0.02, 0.0001, 1e6));
        conductance(common, idle, 1 / OPEN_RESISTANCE);
        break;
      }
      case 'pushbutton': conductance(a, b, 1 / (p.pressed ? finite(p.onResistance, 0.02, 0.0001, 1e6) : OPEN_RESISTANCE)); break;
      case 'fuse': conductance(a, b, 1 / (state.fuseBlown?.[component.id] ? OPEN_RESISTANCE : finite(p.onResistance, 0.02, 0.0001, 1e6))); break;
      case 'capacitor': {
        const capacitance = finite(p.capacitance, 0.001, 1e-12, 1e4);
        const dynamicG = capacitance * rate.coefficient;
        const leakage = finite(p.leakageResistance, 1e9, 1e3, 1e15);
        conductance(a, b, dynamicG + 1 / leakage);
        current(a, b, -capacitance * rate.history('capacitorVoltages', component.id));
        break;
      }
      case 'inductor': {
        const inductance = finite(p.inductance, 0.1, 1e-9, 1e6);
        const resistance = finite(p.resistance, 0.1, 0, 1e9);
        const memory = inductance * rate.coefficient;
        const g = 1 / (memory + resistance);
        conductance(a, b, g);
        current(a, b, g * inductance * rate.history('inductorCurrents', component.id));
        break;
      }
      case 'potentiometer': {
        const w = node(component, 'w');
        const r = finite(p.resistance, 1000, 0.01, 1e12);
        const position = finite(p.position, 0.5, 0.001, 0.999);
        conductance(a, w, 1 / Math.max(0.001, r * position));
        conductance(w, b, 1 / Math.max(0.001, r * (1 - position)));
        break;
      }
      case 'diode':
      case 'schottky':
      case 'zener':
      case 'led':
      case 'photodiode': {
        const model = diodeModel(voltage(component, 'a', 'b'), p, modelType);
        conductance(a, b, model.conductance);
        current(a, b, model.offset);
        if (modelType === 'photodiode') current(a, b, -finite(p.lightCurrent, 0.0001, 0, 1e3));
        break;
      }
      case 'rgb_led': {
        const common = node(component, 'k');
        for (const [pin, name] of [['r', 'red'], ['g', 'green'], ['b', 'blue']]) {
          const channel = node(component, pin);
          const channelVoltage = (guess[channel] || 0) - (guess[common] || 0);
          const model = diodeModel(channelVoltage, {
            forwardVoltage: p[`${name}ForwardVoltage`], onResistance: p.onResistance,
          }, 'led');
          conductance(channel, common, model.conductance);
          current(channel, common, model.offset);
        }
        break;
      }
      case 'bridge_rectifier': {
        for (const [from, to] of [['ac1', 'p'], ['ac2', 'p'], ['n', 'ac1'], ['n', 'ac2']]) {
          const first = node(component, from);
          const second = node(component, to);
          const model = diodeModel(voltage(component, from, to), p, 'diode');
          conductance(first, second, model.conductance);
          current(first, second, model.offset);
        }
        break;
      }
      case 'npn':
      case 'pnp': {
        const positive = modelType === 'npn' ? node(component, 'b') : node(component, 'e');
        const negative = modelType === 'npn' ? node(component, 'e') : node(component, 'b');
        const outputA = modelType === 'npn' ? node(component, 'c') : node(component, 'e');
        const outputB = modelType === 'npn' ? node(component, 'e') : node(component, 'c');
        const driveVoltage = (guess[positive] || 0) - (guess[negative] || 0);
        const outputVoltage = (guess[outputA] || 0) - (guess[outputB] || 0);
        const gBase = driveVoltage > 0.67 ? 1 / finite(p.baseResistance, 1000, 1, 1e9) : 1 / OPEN_RESISTANCE;
        conductance(positive, negative, gBase);
        if (driveVoltage > 0.67) current(positive, negative, -gBase * 0.67);
        const beta = finite(p.beta, 100, 1, component.bjtModel ? 30_000 : 1000);
        const baseCurrent = Math.max(0, driveVoltage - 0.67) / finite(p.baseResistance, 1000, 1, 1e9);
        // A passive collector conductance avoids overshooting the supply when
        // a switching BJT enters saturation during nonlinear iteration.
        const desiredCurrent = beta * baseCurrent;
        const collectorG = Math.min(
          1 / finite(p.saturationResistance, 2, 0.001, 1e6),
          desiredCurrent / Math.max(Math.abs(outputVoltage), 0.2),
        );
        conductance(outputA, outputB, collectorG + 1 / OPEN_RESISTANCE);
        break;
      }
      case 'nmos':
      case 'pmos': {
        const control = node(component, 'g');
        const source = node(component, 's');
        const drain = node(component, 'd');
        const isN = modelType === 'nmos';
        const vControl = isN ? (guess[control] || 0) - (guess[source] || 0)
          : (guess[source] || 0) - (guess[control] || 0);
        const threshold = finite(p.thresholdVoltage, 2, 0, 100);
        const blend = clamp((vControl - threshold) / 2, 0, 1);
        const smooth = blend * blend * (3 - 2 * blend);
        const offG = 1 / finite(p.offResistance, 1e9, 1e3, 1e15);
        const onG = 1 / finite(p.onResistance, 0.25, 0.001, 1e6);
        conductance(drain, source, offG + (onG - offG) * smooth);
        conductance(control, source, finite(p.gateLeakage, 1e-10, 0, 1e-3));
        const diodeA = isN ? source : drain;
        const diodeB = isN ? drain : source;
        const diodeVoltage = (guess[diodeA] || 0) - (guess[diodeB] || 0);
        const body = diodeModel(diodeVoltage, { forwardVoltage: 0.7, onResistance: 1 }, 'diode');
        conductance(diodeA, diodeB, body.conductance);
        current(diodeA, diodeB, body.offset);
        break;
      }
      case 'and':
      case 'or':
      case 'not':
      case 'nand':
      case 'nor':
      case 'xor':
      case 'xnor':
      case 'comparator':
      case 'opamp': {
        const isInvert = modelType === 'not';
        const inputA = node(component, isInvert ? 'in' : modelType === 'comparator' || modelType === 'opamp' ? 'plus' : 'in1');
        const inputB = isInvert ? null : node(component, modelType === 'comparator' || modelType === 'opamp' ? 'minus' : 'in2');
        const out = node(component, 'out');
        conductance(inputA, ground, 1 / OPEN_RESISTANCE);
        if (inputB) conductance(inputB, ground, 1 / OPEN_RESISTANCE);
        const gout = 1 / finite(p.outputResistance, 25, 0.01, 1e9);
        conductance(out, ground, gout);
        const first = guess[inputA] || 0;
        const second = inputB ? guess[inputB] || 0 : 0;
        if (modelType === 'opamp') {
          const gain = finite(p.gain, 10000, 1, 1e7);
          const high = finite(p.highVoltage, 12, 0, 1e4);
          const target = gain * (first - second);
          if (bootstrap || (target > 0 && target < high)) controlledCurrent(out, ground, inputA, inputB, -gout * gain);
          else if (target >= high) current(ground, out, gout * high);
        } else {
          const target = logicTarget(modelType, first, second, p);
          current(ground, out, gout * target.voltage);
        }
        break;
      }
      case 'relay': {
        const coilA = node(component, 'coilA');
        const coilB = node(component, 'coilB');
        const contactA = node(component, 'contactA');
        const contactB = node(component, 'contactB');
        const coilResistance = finite(p.coilResistance, 100, 0.1, 1e9);
        conductance(coilA, coilB, 1 / coilResistance);
        const coilCurrent = Math.abs(((guess[coilA] || 0) - (guess[coilB] || 0)) / coilResistance);
        const closed = coilCurrent >= finite(p.pullInCurrent, 0.02, 0, 1e5);
        conductance(contactA, contactB, 1 / (closed ? finite(p.contactResistance, 0.05, 0.0001, 1e6) : OPEN_RESISTANCE));
        break;
      }
      case 'esp_board': {
        const supply = node(component, 'vcc'), ground = node(component, 'gnd');
        conductance(supply, ground, p.usbPower ? 2 : .008);
        if (p.usbPower) current(supply, ground, -6.6);
        if (p.usbPower || voltage(component, 'vcc', 'gnd') >= 2.5) {
          for (const [pin, mode] of espPinModes(component, p, state.unoOutputs)) {
            const out = node(component, pin);
            if (typeof mode === 'object') {
              const duty = clamp(mode.duty, 0, 1), g = 1 / 35;
              conductance(out, ground, g);
              controlledCurrent(out, ground, supply, ground, -g * duty, 0);
              conductance(supply, ground, g * duty * duty);
              controlledCurrent(supply, ground, out, ground, -g * duty, 0);
            } else if (mode) conductance(out, mode === 1 ? ground : supply, mode === 3 ? 1 / 45000 : 1 / 35);
          }
        }
        break;
      }
      case 'sht31': {
        const supply = node(component, 'vcc'), returnPin = node(component, 'gnd');
        conductance(supply, returnPin, 1 / 10000);
        for (const pin of ['scl', 'sda']) conductance(node(component, pin), supply, 1 / 10000);
        break;
      }
      case 'arduino_uno':
      case 'arduino_nano': {
        const vcc = node(component, 'vcc');
        const gnd = node(component, 'gnd');
        const a0 = node(component, 'a0');
        const supply = (guess[vcc] || 0) - (guess[gnd] || 0);
        const powered = supply >= finite(p.minimumSupplyVoltage, 3, 0, 30);
        const idle = finite(p.idleCurrent, 0.02, 0, 10);
        conductance(vcc, gnd, idle / 5);
        if (modelType === 'arduino_uno' || modelType === 'arduino_nano') {
          const vin = node(component, 'vin');
          const inputSupply = (guess[vin] || 0) - (guess[gnd] || 0);
          if (p.usbPower || inputSupply >= 6.5) {
            conductance(vcc, gnd, 2);
            current(vcc, gnd, -10);
            if (!p.usbPower) current(vin, gnd, idle);
          }
          const auxiliary = node(component, 'v3v3');
          conductance(node(component, 'reset'), vcc, 1 / 10_000);
          conductance(auxiliary, gnd, 0.5);
          if (powered) current(auxiliary, gnd, -1.65);
          if (component.firmware) {
            for (const [pin, duty, g] of unoBranches(state.unoOutputs?.[component.id], p, powered)) {
              const out = node(component, pin);
              if (duty === 0 || duty === 1) conductance(out, duty ? vcc : gnd, g);
              else {
                // Average the driver over the solver step with a duty-scaled rail.
                // Two parallel rail resistors would draw current even at an open pin.
                conductance(out, gnd, g);
                controlledCurrent(out, gnd, vcc, gnd, -g * duty, 0);
                conductance(vcc, gnd, g * duty * duty);
                controlledCurrent(vcc, gnd, out, gnd, -g * duty, 0);
              }
            }
            break;
          }
        }
        conductance(a0, gnd, 1 / finite(p.inputResistance, 1e9, 1e3, 1e15));
        for (const pin of ['d2', 'd3']) {
          const out = node(component, pin);
          const high = powered && arduinoPinHigh(pin, p, (state.time || 0) + dt);
          conductance(out, powered && high ? vcc : gnd,
            powered ? 1 / finite(p.outputResistance, 25, 0.01, 1e9)
              : 1 / OPEN_RESISTANCE);
        }
        break;
      }
      case 'servo': {
        const vcc = node(component, 'vcc');
        const gnd = node(component, 'gnd');
        const signal = node(component, 'signal');
        const supply = (guess[vcc] || 0) - (guess[gnd] || 0);
        const input = (guess[signal] || 0) - (guess[gnd] || 0);
        const target = servoTarget(supply, input, state.servoPulses?.[signal]);
        const angle = finite(state.servoAngles?.[component.id], 0, 0, 180);
        const activity = Math.abs(target - angle) / 180;
        const draw = finite(p.idleCurrent, 0.02, 0, 10)
          + finite(p.stallCurrent, 0.5, 0, 100) * activity;
        conductance(vcc, gnd, draw / 5);
        conductance(signal, gnd, 1 / finite(p.inputResistance, 1e9, 1e3, 1e15));
        break;
      }
      default: break;
    }
  }
}

function routeWireCurrents(topo, pinCurrents) {
  const result = Object.fromEntries(topo.idealWires.map((wire) => [wire.id, 0]));
  const edgesByNode = {};
  for (const wire of topo.idealWires) {
    const from = pinKey(wire.from.componentId, wire.from.pin);
    const to = pinKey(wire.to.componentId, wire.to.pin);
    const node = topo.pinNodes[from];
    (edgesByNode[node] ||= []).push({ wire, from, to });
  }
  for (const [node, pins] of Object.entries(topo.pinsByNode)) {
    const adjacency = new Map(pins.map((pin) => [pin, []]));
    for (const edge of edgesByNode[node] || []) {
      adjacency.get(edge.from)?.push({ edge, next: edge.to });
      adjacency.get(edge.to)?.push({ edge, next: edge.from });
    }
    const visited = new Set();
    const roots = [...pins].sort((a, b) => Number(b.endsWith(':g')) - Number(a.endsWith(':g')));
    for (const root of roots) {
      if (visited.has(root)) continue;
      const order = [];
      const parent = new Map([[root, null]]);
      visited.add(root);
      const queue = [root];
      for (let head = 0; head < queue.length; head += 1) {
        const pin = queue[head];
        order.push(pin);
        for (const connection of adjacency.get(pin) || []) {
          if (visited.has(connection.next)) continue;
          visited.add(connection.next);
          parent.set(connection.next, { pin, edge: connection.edge });
          queue.push(connection.next);
        }
      }
      const accumulated = Object.fromEntries(order.map((pin) => [pin, pinCurrents[pin] || 0]));
      for (let i = order.length - 1; i > 0; i -= 1) {
        const child = order[i];
        const link = parent.get(child);
        if (!link) continue;
        const flowChildToParent = accumulated[child];
        const { wire, from } = link.edge;
        result[wire.id] = from === child ? flowChildToParent : -flowChildToParent;
        accumulated[link.pin] += flowChildToParent;
      }
    }
  }
  return result;
}

function measureComponents(topo, nodeVoltages, oldState, dt, rate) {
  const state = {
    time: (oldState.time || 0) + dt,
    capacitorVoltages: { ...(oldState.capacitorVoltages || {}) },
    inductorCurrents: { ...(oldState.inductorCurrents || {}) },
    fuseBlown: { ...(oldState.fuseBlown || {}) },
    relayClosed: { ...(oldState.relayClosed || {}) },
    logicOutputs: { ...(oldState.logicOutputs || {}) },
    batteryChargeAh: { ...(oldState.batteryChargeAh || {}) },
    motorCurrents: { ...(oldState.motorCurrents || {}) },
    motorSpeeds: { ...(oldState.motorSpeeds || {}) },
    motorAngles: { ...(oldState.motorAngles || {}) },
    servoAngles: { ...(oldState.servoAngles || {}) },
    interactive: {},
    pinVoltages: {},
  };
  const pinCurrents = {};
  // Signed conventional current for each conductive branch, in the order its
  // pins are named. A component's aggregate readout cannot distinguish parallel
  // paths such as RGB LED channels, transistor junctions, or relay contacts.
  const componentPaths = {};
  const branchCurrents = {};
  const componentCurrents = {};
  const componentReadouts = {};
  const node = (component, pin) => topo.pinNodes[pinKey(component.id, pin)];
  const v = (component, pin) => nodeVoltages[node(component, pin)] || 0;
  const pair = (component, first, second, current) => {
    (componentPaths[component.id] ||= []).push({
      fromPin: first, toPin: second, currentA: Number.isFinite(current) ? current : 0,
    });
    pinCurrents[pinKey(component.id, first)] = (pinCurrents[pinKey(component.id, first)] || 0) - current;
    pinCurrents[pinKey(component.id, second)] = (pinCurrents[pinKey(component.id, second)] || 0) + current;
  };
  const record = (component, voltage, current, power = voltage * current, extra = {}) => {
    branchCurrents[component.id] = current;
    componentCurrents[component.id] = current;
    componentReadouts[component.id] = { voltage, current, power, ...extra };
  };

  for (const component of topo.components) {
    const p = paramsOf(component);
    const modelType = electricalModelOf(component);
    const vab = v(component, 'a') - v(component, 'b');
    let current = 0;
    switch (modelType) {
      case 'ground': record(component, 0, 0, 0); break;
      case 'interactive_part': {
        const differential = (a, b) => v(component, a) - v(component, b);
        const previous = oldState.interactive?.[component.id];
        const branches = interactiveBranches(component.type, p, differential, state.time, previous);
        let power = 0;
        let current = 0;
        let voltage = 0;
        const signal = branches.find(([from]) => ['out', 'echo', 'sig'].includes(from));
        for (const [from, to, resistance, target = 0] of branches) {
          const across = differential(from, to);
          const flow = (across - target) / resistance;
          pair(component, from, to, flow);
          power += flow ** 2 * resistance;
          if (signal ? from === signal[0] : from === branches[0]?.[0]) { voltage = across; current = flow; }
        }
        state.interactive[component.id] = updateInteractiveState(component.type, p, differential, state.time, previous);
        record(component, voltage, current, power, {
          ...(Number.isFinite(p.distanceCm) && { distanceCm: p.distanceCm, echoHigh: Boolean(signal?.[3]) }),
          ...(Number.isFinite(p.temperatureC) && { temperatureC: p.temperatureC }),
        });
        break;
      }
      case 'connector': {
        let voltage = 0, current = 0;
        for (const [from, to, resistance, target] of usbSupplyBranches(topo, component)) {
          const across = v(component, from) - v(component, to);
          const flow = target ? Math.max(-USB_CURRENT_LIMIT, (across - target) / resistance) : across / resistance;
          pair(component, from, to, flow);
          if (target) { voltage = across; current = flow; }
        }
        record(component, voltage, current, voltage * current, { powered: voltage >= 4 });
        break;
      }
      case 'rf_antenna': record(component, v(component, 'feed') - v(component, 'gnd'), 0, 0,
        { transmitting: Boolean(oldState.rf?.transmitters?.[component.id]?.high) }); break;
      case 'rf_transmitter':
      case 'rf_receiver': {
        const supply = v(component, 'vcc') - v(component, 'gnd');
        const link = oldState.rf?.receivers?.[component.id];
        const out = v(component, 'out') - v(component, 'gnd');
        const outputCurrent = link?.powered ? (out - (link.high ? supply : 0)) / 80 : 0;
        const supplyCurrent = supply / 500 - (link?.high ? outputCurrent : 0);
        pair(component, 'vcc', 'gnd', supply / 500);
        if (link?.powered) pair(component, 'out', link.high ? 'vcc' : 'gnd', outputCurrent);
        record(component, link ? out : supply, supplyCurrent, supply * supplyCurrent,
          link ?? { transmitting: Boolean(oldState.rf?.transmitters?.[component.id]?.high) });
        break;
      }
      case 'aux_switched': {
        let total = 0;
        let power = 0;
        if (!p.plugged) for (const pin of ['tip', 'ring']) {
          const difference = v(component, pin) - v(component, `${pin}_nc`);
          const branch = difference * 50;
          pair(component, pin, `${pin}_nc`, branch);
          total += Math.abs(branch);
          power += difference * branch;
        }
        record(component, 0, total, power, { plugged: p.plugged, closed: !p.plugged });
        break;
      }
      case 'touch_sensor':
      case 'i2c_screen': {
        const supply = v(component, 'vcc') - v(component, 'gnd');
        const powered = supply >= p.minimumSupplyVoltage;
        const idle = supply * finite(p.idleCurrent, .01, 0, 10) / 5;
        pair(component, 'vcc', 'gnd', idle);
        let output = 0;
        let loss = 0;
        if (modelType === 'touch_sensor' && powered) {
          const target = p.touched ? 'vcc' : 'gnd';
          const difference = v(component, 'out') - v(component, target);
          output = difference / finite(p.outputResistance, 70, .01, 1e9);
          pair(component, 'out', target, output);
          loss = difference * output;
        }
        record(component, supply, idle + (p.touched ? -output : 0), supply * idle + loss, {
          powered,
          ...(modelType === 'touch_sensor' && { touched: p.touched, outputHigh: powered && p.touched }),
        });
        break;
      }
      case 'segment_display': {
        let total = 0;
        let power = 0;
        let voltage = 0;
        const segments = {};
        for (const pin of segmentPins) {
          const [anode, cathode] = p.commonAnode ? ['com', pin] : [pin, 'com'];
          const difference = v(component, anode) - v(component, cathode);
          const diode = diodeModel(difference, p, 'led');
          const branch = difference * diode.conductance + diode.offset;
          pair(component, anode, cathode, branch);
          total += Math.max(0, branch);
          power += difference * branch;
          voltage = Math.max(voltage, difference);
          segments[pin] = clamp(branch / .012, 0, 1);
        }
        record(component, voltage, total, power, { segments, segmentsLit: Object.values(segments).filter((value) => value > .02).length });
        break;
      }
      case 'peltier': {
        const current = vab / finite(p.resistance, 2, .001, 1e12);
        pair(component, 'a', 'b', current);
        const relative = clamp(Math.abs(current) / finite(p.ratedCurrent, 6, .001, 1e5), 0, 1);
        record(component, vab, current, vab * current, {
          heatPumpedAtZeroDelta: relative * finite(p.maxHeatPumped, 50, 0, 1e6),
          coldSide: relative < .001 ? 'Idle' : current > 0 ? 'Marked face' : 'Reverse face',
          aboveRatedCurrent: Math.abs(current) > p.ratedCurrent,
        });
        break;
      }
      case 'vsource':
      case 'acsource':
      case 'thermocouple':
      case 'battery': {
        const voltage = v(component, 'p') - v(component, 'n');
        const setpoint = sourceSetpoint(modelType, p, (oldState.time || 0) + dt,
          oldState, component.id);
        const raw = (voltage - setpoint) /
          finite(p.internalResistance, 0.01, 0.0001, 1e6);
        const limit = finite(p.currentLimit, 5, 0, 1e6);
        current = clamp(raw, -limit, limit);
        pair(component, 'p', 'n', current);
        const extra = { setpoint, currentLimited: Math.abs(raw) > limit + 1e-6 };
        if (modelType === 'battery') {
          const capacity = finite(p.capacityAh, 2, 0.001, 1e6);
          const initial = capacity * finite(p.stateOfCharge, 1, 0, 1);
          const previous = Number.isFinite(oldState.batteryChargeAh?.[component.id])
            ? oldState.batteryChargeAh[component.id] : initial;
          const remaining = clamp(previous + current * dt / 3600, 0, capacity);
          state.batteryChargeAh[component.id] = remaining;
          extra.remainingAh = remaining;
          extra.stateOfCharge = remaining / capacity;
        }
        record(component, voltage, current, voltage * current, extra);
        break;
      }
      case 'isource':
        current = finite(p.current, 0.01, -1e4, 1e4);
        pair(component, 'a', 'b', current);
        record(component, vab, current);
        break;
      case 'logic_input':
      case 'clock': {
        const target = digitalSourceTarget(modelType, p, oldState.time || 0);
        const outputVoltage = v(component, 'out');
        const outputCurrent = (target - outputVoltage) / finite(p.outputResistance, 25, 0.01, 1e9);
        pinCurrents[pinKey(component.id, 'out')] = outputCurrent;
        record(component, outputVoltage, outputCurrent, 0, { logic: target > 0 ? 1 : 0, targetVoltage: target });
        break;
      }
      case 'resistor':
      case 'lamp':
      case 'buzzer':
        current = vab / finite(p.resistance, 100, 0.001, 1e12);
        pair(component, 'a', 'b', current);
        record(component, vab, current, vab * current, {
          ...(modelType === 'lamp' ? { brightness: clamp(vab * current / 1, 0, 1) } : {}),
        });
        break;
      case 'thermistor':
      case 'photoresistor': {
        const resistance = modelType === 'thermistor'
          ? thermistorResistance(p) : photoresistorResistance(p);
        current = vab / resistance;
        pair(component, 'a', 'b', current);
        record(component, vab, current, vab * current, {
          resistance, ...(modelType === 'thermistor'
            ? { sensedTemperature: finite(p.sensedTemperature, 25, -200, 500) }
            : { lightLevel: finite(p.lightLevel, 0.5, 0, 1) }),
        });
        break;
      }
      case 'ptc_thermistor':
      case 'rtd_sensor':
      case 'strain_gauge': {
        const resistance = sensorResistance(modelType, p);
        current = vab / resistance;
        pair(component, 'a', 'b', current);
        record(component, vab, current, vab * current, { resistance });
        break;
      }
      case 'varistor': {
        const model = varistorModel(vab, p);
        current = model.conductance * vab + model.offset;
        pair(component, 'a', 'b', current);
        record(component, vab, current, vab * current, { mode: model.mode });
        break;
      }
      case 'solar_cell': {
        const voltage = v(component, 'p') - v(component, 'n');
        const model = diodeModel(voltage, p, 'diode');
        const photocurrent = finite(p.lightCurrent, 0.2, 0, 1e4) *
          finite(p.lightLevel, 1, 0, 1);
        current = model.conductance * voltage + model.offset + voltage /
          finite(p.shuntResistance, 1e5, 1, 1e15) - photocurrent;
        pair(component, 'p', 'n', current);
        record(component, voltage, current, voltage * current,
          { photocurrent, lightLevel: finite(p.lightLevel, 1, 0, 1) });
        break;
      }
      case 'phototransistor': {
        const voltage = v(component, 'c') - v(component, 'e');
        const target = finite(p.lightCurrent, 1e-5, 0, 1e3) *
          finite(p.lightLevel, 0.5, 0, 1) * finite(p.gain, 100, 0, 1e5);
        const g = 1 / finite(p.offResistance, 1e9, 1e3, 1e15)
          + Math.min(1 / finite(p.onResistance, 2, 0.001, 1e9),
            target / Math.max(Math.abs(voltage), 0.2));
        current = voltage * g;
        pair(component, 'c', 'e', current);
        record(component, voltage, current, voltage * current,
          { lightLevel: finite(p.lightLevel, 0.5, 0, 1), mode: target > 1e-9 ? 'on' : 'off' });
        break;
      }
      case 'dc_motor': {
        const resistance = finite(p.windingResistance, 8, 0.001, 1e9);
        const inductance = finite(p.windingInductance, 0.02, 1e-9, 1e6);
        const memory = inductance * rate.coefficient;
        const previousSpeed = finite(oldState.motorSpeeds?.[component.id], 0, -1e5, 1e5);
        const electricalHistory = inductance * rate.history('motorCurrents', component.id);
        const emf = finite(p.backEmfConstant, 0.03, 0, 1e4) * previousSpeed;
        current = (vab - emf + electricalHistory) / (resistance + memory);
        state.motorCurrents[component.id] = current;
        pair(component, 'a', 'b', current);
        const torque = finite(p.torqueConstant, 0.03, 0, 1e4) * current;
        const friction = finite(p.viscousFriction, 0.002, 0, 1e4);
        const drag = friction * previousSpeed;
        const loadMagnitude = finite(p.loadTorque, 0.01, 0, 1e5);
        const netTorque = torque - drag;
        let speed = 0;
        if (Math.abs(previousSpeed) > 1e-8 || Math.abs(netTorque) > loadMagnitude) {
          const load = loadMagnitude * Math.sign(previousSpeed || netTorque);
          const inertia = finite(p.inertia, 0.005, 1e-7, 1e5);
          speed = clamp((previousSpeed * inertia + (torque - load) * dt) /
            (inertia + friction * dt), -1e5, 1e5);
          if (previousSpeed && Math.sign(previousSpeed) !== Math.sign(speed) &&
            Math.abs(torque) <= loadMagnitude) speed = 0;
        }
        state.motorSpeeds[component.id] = speed;
        const angle = ((oldState.motorAngles?.[component.id] || 0) +
          (previousSpeed + speed) * dt / 2) % (2 * Math.PI);
        state.motorAngles[component.id] = angle;
        record(component, vab, current,
          current * current * resistance + Math.max(0, drag * previousSpeed),
          { rpm: speed * 60 / (2 * Math.PI), angleRadians: angle, torque, backEmf: emf,
            storedEnergy: 0.5 * inductance * current * current,
            coilVoltage: memory * current - electricalHistory });
        break;
      }
      case 'voltmeter':
        current = vab / finite(p.inputResistance, 1e9, 1e3, 1e15);
        pair(component, 'a', 'b', current);
        record(component, vab, current, vab * current);
        break;
      case 'ammeter':
        current = vab / finite(p.shuntResistance, 0.01, 0.0001, 1e6);
        pair(component, 'a', 'b', current);
        record(component, vab, current, vab * current);
        break;
      case 'switch':
      case 'fuse':
      case 'pushbutton': {
        const closed = modelType === 'switch' ? Boolean(p.closed)
          : modelType === 'pushbutton' ? Boolean(p.pressed)
            : !state.fuseBlown[component.id];
        current = vab / (closed ? finite(p.onResistance, 0.02, 0.0001, 1e6) : OPEN_RESISTANCE);
        pair(component, 'a', 'b', current);
        if (modelType === 'fuse' && Math.abs(current) > finite(p.rating, 1, 0.001, 1e6)) state.fuseBlown[component.id] = true;
        record(component, vab, current, vab * current, { closed: modelType === 'fuse' ? !state.fuseBlown[component.id] : closed });
        break;
      }
      case 'spdt_switch': {
        const selected = p.toB ? 'b' : 'a';
        const idle = p.toB ? 'a' : 'b';
        const onResistance = finite(p.onResistance, 0.02, 0.0001, 1e6);
        current = (v(component, 'com') - v(component, selected)) / onResistance;
        const idleCurrent = (v(component, 'com') - v(component, idle)) / OPEN_RESISTANCE;
        pair(component, 'com', selected, current);
        pair(component, 'com', idle, idleCurrent);
        record(component, v(component, 'com') - v(component, selected), current,
          current * current * onResistance, { toB: Boolean(p.toB), closed: true });
        break;
      }
      case 'capacitor': {
        const capacitance = finite(p.capacitance, 0.001, 1e-12, 1e4);
        const leakage = finite(p.leakageResistance, 1e9, 1e3, 1e15);
        const capacitiveCurrent = capacitance * (rate.coefficient * vab -
          rate.history('capacitorVoltages', component.id));
        current = capacitiveCurrent + vab / leakage;
        state.capacitorVoltages[component.id] = vab;
        pair(component, 'a', 'b', current);
        record(component, vab, current, vab * vab / leakage,
          { capacitance, capacitiveCurrent, storedEnergy: 0.5 * capacitance * vab * vab });
        break;
      }
      case 'inductor': {
        const inductance = finite(p.inductance, 0.1, 1e-9, 1e6);
        const memory = inductance * rate.coefficient;
        const resistance = finite(p.resistance, 0.1, 0, 1e9);
        current = (vab + inductance * rate.history('inductorCurrents', component.id)) / (memory + resistance);
        state.inductorCurrents[component.id] = current;
        pair(component, 'a', 'b', current);
        record(component, vab, current, current * current * resistance, { storedEnergy: 0.5 * finite(p.inductance, 0.1, 1e-9, 1e6) * current * current });
        break;
      }
      case 'potentiometer': {
        const resistance = finite(p.resistance, 1000, 0.01, 1e12);
        const position = finite(p.position, 0.5, 0.001, 0.999);
        const iaw = (v(component, 'a') - v(component, 'w')) / Math.max(0.001, resistance * position);
        const iwb = (v(component, 'w') - v(component, 'b')) / Math.max(0.001, resistance * (1 - position));
        pair(component, 'a', 'w', iaw);
        pair(component, 'w', 'b', iwb);
        record(component, v(component, 'a') - v(component, 'b'), iaw,
          iaw * iaw * resistance * position + iwb * iwb * resistance * (1 - position), { wiperVoltage: v(component, 'w'), position });
        break;
      }
      case 'diode':
      case 'schottky':
      case 'zener':
      case 'led':
      case 'photodiode': {
        const model = diodeModel(vab, p, modelType);
        current = model.conductance * vab + model.offset;
        if (modelType === 'photodiode') current -= finite(p.lightCurrent, 0.0001, 0, 1e3);
        pair(component, 'a', 'b', current);
        record(component, vab, current, vab * current, {
          mode: model.mode,
          ...(modelType === 'led' ? { brightness: clamp(Math.max(current, 0) / 0.02, 0, 1) } : {}),
        });
        break;
      }
      case 'rgb_led': {
        let totalCurrent = 0;
        let power = 0;
        const channels = {};
        for (const [pin, name] of [['r', 'red'], ['g', 'green'], ['b', 'blue']]) {
          const channelVoltage = v(component, pin) - v(component, 'k');
          const model = diodeModel(channelVoltage, {
            forwardVoltage: p[`${name}ForwardVoltage`], onResistance: p.onResistance,
          }, 'led');
          const branch = model.conductance * channelVoltage + model.offset;
          pair(component, pin, 'k', branch);
          channels[`${name}Current`] = branch;
          channels[`${name}Brightness`] = clamp(Math.max(0, branch) / 0.02, 0, 1);
          totalCurrent += branch;
          power += Math.max(0, channelVoltage * branch);
        }
        record(component, Math.max(v(component, 'r'), v(component, 'g'),
          v(component, 'b')) - v(component, 'k'), totalCurrent, power, channels);
        break;
      }
      case 'bridge_rectifier': {
        let outputCurrent = 0;
        let power = 0;
        for (const [from, to] of [['ac1', 'p'], ['ac2', 'p'], ['n', 'ac1'], ['n', 'ac2']]) {
          const voltage = v(component, from) - v(component, to);
          const model = diodeModel(voltage, p, 'diode');
          const branch = model.conductance * voltage + model.offset;
          pair(component, from, to, branch);
          if (to === 'p') outputCurrent += branch;
          power += Math.max(0, voltage * branch);
        }
        record(component, v(component, 'p') - v(component, 'n'), outputCurrent,
          power, { rectifiedCurrent: outputCurrent });
        break;
      }
      case 'npn':
      case 'pnp': {
        const isN = modelType === 'npn';
        const drive = isN ? v(component, 'b') - v(component, 'e') : v(component, 'e') - v(component, 'b');
        const output = isN ? v(component, 'c') - v(component, 'e') : v(component, 'e') - v(component, 'c');
        const baseCurrent = Math.max(0, drive - 0.67) / finite(p.baseResistance, 1000, 1, 1e9);
        const collectorG = Math.min(
          1 / finite(p.saturationResistance, 2, 0.001, 1e6),
          finite(p.beta, 100, 1, component.bjtModel ? 30_000 : 1000) * baseCurrent / Math.max(Math.abs(output), 0.2),
        );
        const collectorCurrent = (collectorG + 1 / OPEN_RESISTANCE) * output;
        if (isN) {
          pair(component, 'b', 'e', baseCurrent);
          pair(component, 'c', 'e', collectorCurrent);
        } else {
          pair(component, 'e', 'b', baseCurrent);
          pair(component, 'e', 'c', collectorCurrent);
        }
        record(component, output, collectorCurrent, Math.max(0, output * collectorCurrent), { baseCurrent, mode: baseCurrent > 0 ? 'on' : 'off' });
        break;
      }
      case 'nmos':
      case 'pmos': {
        const isN = modelType === 'nmos';
        const gateDrive = isN ? v(component, 'g') - v(component, 's') : v(component, 's') - v(component, 'g');
        const channelVoltage = isN ? v(component, 'd') - v(component, 's') : v(component, 's') - v(component, 'd');
        const threshold = finite(p.thresholdVoltage, 2, 0, 100);
        const fraction = clamp((gateDrive - threshold) / 2, 0, 1);
        const smooth = fraction * fraction * (3 - 2 * fraction);
        const channelG = 1 / finite(p.offResistance, 1e9, 1e3, 1e15)
          + (1 / finite(p.onResistance, 0.25, 0.001, 1e6) - 1 / finite(p.offResistance, 1e9, 1e3, 1e15)) * smooth;
        const channelCurrent = channelG * channelVoltage;
        const leak = finite(p.gateLeakage, 1e-10, 0, 1e-3) * (v(component, 'g') - v(component, 's'));
        pair(component, 'g', 's', leak);
        if (isN) pair(component, 'd', 's', channelCurrent);
        else pair(component, 's', 'd', channelCurrent);
        const bodyVoltage = isN ? v(component, 's') - v(component, 'd') : v(component, 'd') - v(component, 's');
        const body = diodeModel(bodyVoltage, { forwardVoltage: 0.7, onResistance: 1 }, 'diode');
        const bodyCurrent = body.conductance * bodyVoltage + body.offset;
        if (isN) pair(component, 's', 'd', bodyCurrent);
        else pair(component, 'd', 's', bodyCurrent);
        current = channelCurrent - bodyCurrent;
        record(component, channelVoltage, current, Math.max(0, channelVoltage * current), { gateDrive, mode: gateDrive > threshold ? 'on' : 'off' });
        break;
      }
      case 'and':
      case 'or':
      case 'not':
      case 'nand':
      case 'nor':
      case 'xor':
      case 'xnor':
      case 'comparator':
      case 'opamp': {
        const inputA = modelType === 'not' ? 'in' : modelType === 'comparator' || modelType === 'opamp' ? 'plus' : 'in1';
        const inputB = modelType === 'not' ? null : modelType === 'comparator' || modelType === 'opamp' ? 'minus' : 'in2';
        const first = v(component, inputA);
        const second = inputB ? v(component, inputB) : 0;
        const target = modelType === 'opamp'
          ? { high: first > second, voltage: clamp(finite(p.gain, 10000, 1, 1e7) * (first - second), 0, finite(p.highVoltage, 12, 0, 1e4)) }
          : logicTarget(modelType, first, second, p);
        const outputVoltage = v(component, 'out');
        const outputCurrent = (target.voltage - outputVoltage) / finite(p.outputResistance, 25, 0.01, 1e9);
        pinCurrents[pinKey(component.id, inputA)] = -first / OPEN_RESISTANCE;
        if (inputB) pinCurrents[pinKey(component.id, inputB)] = -second / OPEN_RESISTANCE;
        pinCurrents[pinKey(component.id, 'out')] = outputCurrent;
        state.logicOutputs[component.id] = target.high;
        record(component, outputVoltage, outputCurrent, 0, { logic: target.high ? 1 : 0, targetVoltage: target.voltage });
        break;
      }
      case 'relay': {
        const coilVoltage = v(component, 'coilA') - v(component, 'coilB');
        const coilCurrent = coilVoltage / finite(p.coilResistance, 100, 0.1, 1e9);
        const closed = Math.abs(coilCurrent) >= finite(p.pullInCurrent, 0.02, 0, 1e5);
        const contactVoltage = v(component, 'contactA') - v(component, 'contactB');
        const contactCurrent = contactVoltage / (closed ? finite(p.contactResistance, 0.05, 0.0001, 1e6) : OPEN_RESISTANCE);
        pair(component, 'coilA', 'coilB', coilCurrent);
        pair(component, 'contactA', 'contactB', contactCurrent);
        state.relayClosed[component.id] = closed;
        record(component, contactVoltage, contactCurrent, coilVoltage * coilCurrent + contactVoltage * contactCurrent, { closed, coilCurrent });
        break;
      }
      case 'esp_board': {
        const voltage = v(component, 'vcc') - v(component, 'gnd');
        const powered = voltage >= 2.5;
        const pinVoltages = {};
        for (const [pin, mode] of espPinModes(component, p, oldState.unoOutputs)) {
          pinVoltages[pin] = v(component, pin) - v(component, 'gnd');
          if (powered && typeof mode === 'object') {
            const branchCurrent = (pinVoltages[pin] - voltage * mode.duty) / 35;
            pair(component, pin, 'gnd', (1 - mode.duty) * branchCurrent);
            pair(component, pin, 'vcc', mode.duty * branchCurrent);
          } else if (powered && mode) {
            const rail = mode === 1 ? 'gnd' : 'vcc';
            pair(component, pin, rail, (v(component, pin) - v(component, rail)) / (mode === 3 ? 45000 : 35));
          }
        }
        pair(component, 'vcc', 'gnd', p.usbPower ? (voltage - 3.3) * 2 : voltage * .008);
        record(component, voltage, voltage * .008, voltage ** 2 * .008, { powered, supply: voltage, pinVoltages });
        break;
      }
      case 'sht31': {
        const supply = v(component, 'vcc') - v(component, 'gnd');
        pair(component, 'vcc', 'gnd', supply / 10000);
        for (const pin of ['scl', 'sda']) pair(component, pin, 'vcc', (v(component, pin) - v(component, 'vcc')) / 10000);
        record(component, supply, supply / 10000, supply ** 2 / 10000,
          { powered: supply >= 2.4 && supply <= 5.5, temperatureC: p.temperatureC, humidityPct: p.humidityPct });
        break;
      }
      case 'arduino_uno':
      case 'arduino_nano': {
        const supply = v(component, 'vcc') - v(component, 'gnd');
        const powered = supply >= finite(p.minimumSupplyVoltage, 3, 0, 30);
        const idle = finite(p.idleCurrent, 0.02, 0, 10);
        const supplyCurrent = supply * idle / 5;
        pair(component, 'vcc', 'gnd', supplyCurrent);
        if (modelType === 'arduino_uno' || modelType === 'arduino_nano') {
          const inputSupply = v(component, 'vin') - v(component, 'gnd');
          if (p.usbPower || inputSupply >= 6.5) pair(component, 'vcc', 'gnd', (supply - 5) * 2);
          if (!p.usbPower && inputSupply >= 6.5) pair(component, 'vin', 'gnd', idle);
          pair(component, 'vcc', 'reset', (v(component, 'vcc') - v(component, 'reset')) / 10_000);
          pair(component, 'v3v3', 'gnd', ((v(component, 'v3v3') - v(component, 'gnd')) - (powered ? 3.3 : 0)) * 0.5);
          if (component.firmware) {
            const firmwareOutputs = oldState.unoOutputs?.[component.id] || {};
            const relative = (pin) => v(component, pin) - v(component, 'gnd');
            const pinVoltages = Object.fromEntries(UNO_PINS.map(({ id }) => [id, relative(id)]));
            const outputs = {};
            let highOutputCurrent = 0;
            let outputLoss = 0;
            for (const [pin, duty, conductance] of unoBranches(firmwareOutputs, p, powered)) {
              const difference = relative(pin) - duty * supply;
              const branch = difference * conductance;
              if (duty > 0) pair(component, pin, 'vcc', branch * duty);
              if (duty < 1) pair(component, pin, 'gnd', branch * (1 - duty));
              outputs[`${pin}Current`] = -branch;
              highOutputCurrent += Math.max(0, -branch * duty);
              outputLoss += difference * branch;
            }
            for (const pin of UNO_IO_PINS) outputs[`${pin}High`] = Boolean(powered && firmwareOutputs[pin]?.duty > 0);
            const analog = pinVoltages.a0;
            const totalSupplyCurrent = supplyCurrent + highOutputCurrent;
            record(component, supply, totalSupplyCurrent, Math.max(0, supply * supplyCurrent) + outputLoss,
              { powered, supply, pinVoltages, resetLow: powered && pinVoltages.reset < supply * 0.3,
                firmware: true, supplyCurrent: totalSupplyCurrent, idleSupplyCurrent: supplyCurrent,
                ...outputs, a0Voltage: analog,
                a0Adc: Math.round(clamp(analog / Math.max(0.1, supply), 0, 1) * 1023) });
            break;
          }
        }
        const inputCurrent = (v(component, 'a0') - v(component, 'gnd')) /
          finite(p.inputResistance, 1e9, 1e3, 1e15);
        pair(component, 'a0', 'gnd', inputCurrent);
        let outputLoss = 0;
        let highOutputCurrent = 0;
        const outputs = {};
        for (const pin of ['d2', 'd3']) {
          const high = powered && arduinoPinHigh(pin, p, (oldState.time || 0) + dt);
          const destination = high ? 'vcc' : 'gnd';
          const resistance = powered ? finite(p.outputResistance, 25, 0.01, 1e9)
            : OPEN_RESISTANCE;
          const branch = (v(component, pin) - v(component, destination)) / resistance;
          pair(component, pin, destination, branch);
          outputs[`${pin}High`] = high;
          outputs[`${pin}Current`] = -branch;
          if (high) highOutputCurrent += Math.max(0, -branch);
          outputLoss += branch * branch * resistance;
        }
        const analog = v(component, 'a0') - v(component, 'gnd');
        const totalSupplyCurrent = supplyCurrent + highOutputCurrent;
        record(component, supply, totalSupplyCurrent,
          Math.max(0, supply * supplyCurrent) + outputLoss,
          { powered, supplyCurrent: totalSupplyCurrent, idleSupplyCurrent: supplyCurrent,
            ...outputs, a0Voltage: analog,
            a0Adc: Math.round(clamp(analog / Math.max(0.1, supply), 0, 1) * 1023) });
        break;
      }
      case 'servo': {
        const supply = v(component, 'vcc') - v(component, 'gnd');
        const signal = v(component, 'signal') - v(component, 'gnd');
        const targetAngle = servoTarget(supply, signal, oldState.servoPulses?.[node(component, 'signal')]);
        const oldAngle = finite(oldState.servoAngles?.[component.id], 0, 0, 180);
        const activity = Math.abs(targetAngle - oldAngle) / 180;
        const draw = finite(p.idleCurrent, 0.02, 0, 10)
          + finite(p.stallCurrent, 0.5, 0, 100) * activity;
        current = supply * draw / 5;
        pair(component, 'vcc', 'gnd', current);
        const inputCurrent = signal / finite(p.inputResistance, 1e9, 1e3, 1e15);
        pair(component, 'signal', 'gnd', inputCurrent);
        const response = finite(p.responseTime, 0.3, 0.001, 100);
        const angle = supply >= finite(p.minimumSupplyVoltage, 3, 0, 30) ? oldAngle + (targetAngle - oldAngle) *
          (1 - Math.exp(-dt / response)) : oldAngle;
        state.servoAngles[component.id] = angle;
        record(component, supply, current, Math.max(0, supply * current),
          { angleDegrees: angle, targetAngle, signalVoltage: signal,
            supplyCurrent: current, signalCurrent: inputCurrent });
        break;
      }
      default: break;
    }
  }

  for (const [pin, nodeId] of Object.entries(topo.pinNodes)) state.pinVoltages[pin] = nodeVoltages[nodeId] || 0;
  const activeIds = new Set(topo.components.map((component) => component.id));
  for (const memory of [state.capacitorVoltages, state.inductorCurrents, state.fuseBlown,
    state.relayClosed, state.logicOutputs, state.batteryChargeAh,
        state.motorCurrents, state.motorSpeeds, state.motorAngles, state.servoAngles]) {
    for (const id of Object.keys(memory)) if (!activeIds.has(id)) delete memory[id];
  }
  const wireReadouts = {};
  const resistiveCurrents = {};
  const idealInjections = { ...pinCurrents };
  for (const { id, from, to, resistance } of topo.resistiveWires) {
    const voltage = nodeVoltages[topo.pinNodes[from]] - nodeVoltages[topo.pinNodes[to]];
    const current = voltage / resistance;
    resistiveCurrents[id] = current;
    wireReadouts[id] = { voltage, resistance, power: voltage * current };
    idealInjections[from] = (idealInjections[from] || 0) - current;
    idealInjections[to] = (idealInjections[to] || 0) + current;
  }
  // Ground is a reference connection rather than a component branch. Its pin
  // takes the balancing current needed to route flows through grounded wires.
  for (const [nodeId, pins] of Object.entries(topo.pinsByNode)) {
    const groundPins = pins.filter((pin) => pin.endsWith(':g'));
    if (!groundPins.length) continue;
    const imbalance = pins.reduce((sum, pin) => sum + (idealInjections[pin] || 0), 0);
    const ground = groundPins[0];
    idealInjections[ground] = (idealInjections[ground] || 0) - imbalance;
    pinCurrents[ground] = (pinCurrents[ground] || 0) - imbalance;
  }
  const wireCurrents = { ...routeWireCurrents(topo, idealInjections), ...resistiveCurrents };
  return { state, pinCurrents, wireCurrents, wireReadouts, componentPaths,
    branchCurrents, componentCurrents, componentReadouts };
}

/**
 * Analyze one transient step of an editable circuit. This is a deliberately
 * compact component-level model: linear nodal equations plus local nonlinear
 * iteration. It is suitable for interactive visualization, not SPICE signoff.
 */
export function analyzeCircuit(document, dt = 1 / 60, previousState = null, unoOutputs = {},
  { wireResistance, integrate = false, sampleOnly = false } = {}) {
  const topo = topology(document, wireResistance);
  const timeStep = finite(dt, 1 / 60, MIN_SOLVER_STEP_SECONDS, 0.25);
  const elapsed = sampleOnly ? 0 : timeStep;
  const servoPulses = {};
  for (const [id, pins] of Object.entries(unoOutputs)) {
    for (const [pin, output] of Object.entries(pins)) {
      const node = topo.pinNodes[pinKey(id, pin)];
      if (node != null && output.pulseSeconds != null) servoPulses[node] = output.pulseSeconds;
    }
  }
  const oldState = { ...previousState, unoOutputs, servoPulses };
  oldState.rf = advanceRf(topo.components, paramsOf, oldState);
  const rate = derivative(oldState, timeStep, integrate && !sampleOnly);
  if (!topo.nodes.length) return {
    nodeVoltages: {}, pinNodes: {}, pinCurrents: {}, wireCurrents: {},
    componentPaths: {}, branchCurrents: {},
    componentCurrents: {}, componentReadouts: {}, wireReadouts: {},
    state: { time: (oldState.time || 0) + (sampleOnly ? 0 : timeStep) },
    warnings: topo.warnings, converged: true,
  };
  let guess = Object.fromEntries(topo.nodes.map((node) => [node, 0]));
  for (const [pin, node] of Object.entries(topo.pinNodes)) {
    if (Number.isFinite(oldState.pinVoltages?.[pin])) guess[node] = oldState.pinVoltages[pin];
  }
  guess[topo.groundNode] = 0;

  // Feedback op-amps need a linear starting point. A saturated zero guess can
  // otherwise alternate between both rails even when a valid follower exists.
  if (topo.usbSupplies.size || topo.components.some((component) => ['opamp', 'vsource', 'acsource', 'battery',
    'thermocouple', 'solar_cell'].includes(electricalModelOf(component)))) {
    const bootstrap = linearSystem(topo);
    stampComponents(bootstrap, topo, guess, oldState, elapsed, rate, true);
    const first = solveLinear(bootstrap.matrix, bootstrap.rhs);
    if (first) {
      bootstrap.unknownNodes.forEach((node, index) => { guess[node] = clamp(first[index], -1e4, 1e4); });
      guess[topo.groundNode] = 0;
    }
  }

  const nonlinear = topo.usbSupplies.size > 0 || topo.components.some((component) => [
    'vsource', 'acsource', 'battery', 'diode', 'schottky', 'zener', 'led',
    'photodiode', 'rgb_led', 'npn', 'pnp', 'nmos', 'pmos', 'thermocouple',
    'solar_cell', 'varistor', 'phototransistor', 'bridge_rectifier',
    'and', 'or', 'not', 'nand', 'nor', 'xor', 'xnor', 'comparator', 'opamp', 'relay',
    'arduino_uno', 'arduino_nano', 'esp_board', 'servo', 'touch_sensor', 'segment_display', 'interactive_part', 'rf_receiver',
  ].includes(electricalModelOf(component)));
  let converged = !nonlinear;
  let solved = null;
  const maxIterations = nonlinear ? 40 : 1;
  for (let iteration = 0; iteration < maxIterations; iteration += 1) {
    const system = linearSystem(topo);
    stampComponents(system, topo, guess, oldState, elapsed, rate);
    const result = solveLinear(system.matrix, system.rhs);
    if (!result) {
      converged = false;
      topo.warnings.push('Circuit matrix could not be solved. Check for extreme values or conflicting connections.');
      break;
    }
    solved = Object.fromEntries([[topo.groundNode, 0], ...system.unknownNodes.map((node, index) => [node, result[index]])]);
    const damping = nonlinear ? 0.68 : 1;
    let delta = 0;
    for (const node of topo.nodes) {
      const next = damping * (solved[node] || 0) + (1 - damping) * (guess[node] || 0);
      delta = Math.max(delta, Math.abs(next - (guess[node] || 0)));
      guess[node] = clamp(next, -1e6, 1e6);
    }
    guess[topo.groundNode] = 0;
    if (nonlinear && delta < 1e-6) {
      converged = true;
      break;
    }
  }
  if (!solved) solved = guess;
  if (!converged) topo.warnings.push('Nonlinear circuit did not fully settle; readings are approximate.');
  const displayed = converged ? solved : guess;
  const nodeVoltages = Object.fromEntries(topo.nodes.map((node) => [node, finite(displayed[node], 0, -1e6, 1e6)]));
  nodeVoltages[topo.groundNode] = 0;
  const measured = measureComponents(topo, nodeVoltages, oldState, elapsed, rate);
  if (sampleOnly) {
    measured.state = { time: 0, ...previousState, pinVoltages: measured.state.pinVoltages };
  } else if (integrate && converged) {
    measured.state.integration = {
      dt: timeStep,
      capacitorVoltages: oldState.capacitorVoltages,
      inductorCurrents: oldState.inductorCurrents,
      motorCurrents: oldState.motorCurrents,
    };
  }
  measured.state.rf = oldState.rf;
  return { nodeVoltages, pinNodes: topo.pinNodes, ...measured, rf: oldState.rf, warnings: [...new Set(topo.warnings)], converged };
}

export function createDefaultCircuit() {
  return {
    version: 1,
    components: [
      createComponent('vsource', -5, 0, 'V1'),
      createComponent('resistor', 0, 3, 'R1'),
      createComponent('ground', 5, -3, 'GND1'),
    ],
    wires: [
      { id: 'W1', from: { componentId: 'V1', pin: 'p' }, to: { componentId: 'R1', pin: 'a' }, waypoints: [{ x: -5, y: 3 }] },
      { id: 'W2', from: { componentId: 'R1', pin: 'b' }, to: { componentId: 'GND1', pin: 'g' }, waypoints: [{ x: 5, y: 3 }] },
      { id: 'W3', from: { componentId: 'GND1', pin: 'g' }, to: { componentId: 'V1', pin: 'n' }, waypoints: [{ x: 5, y: -3.6 }, { x: -5, y: -3.6 }] },
    ],
  };
}
