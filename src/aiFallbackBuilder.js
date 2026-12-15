import { CATALOG } from './componentCatalog.js';
import { validateGeneratedCircuit } from './generatedCircuitValidator.js';
import { missingRequestedComponents, unmodeledRequestReason } from './aiPromptCoverage.js';
import { missingRequestedBehavior } from './aiBehaviorValidator.js';
import { missingRequestedValues } from './aiValueCoverage.js';

const PREFIX = { G: 1e9, M: 1e6, k: 1e3, m: 1e-3,
  u: 1e-6, 'µ': 1e-6, 'μ': 1e-6, n: 1e-9, p: 1e-12 };
const UNITS = /(^|[^\dA-Za-z])(\d+(?:\.\d+)?)\s*(G|M|k|m|u|µ|μ|n|p)?\s*(volts?|V|v|hertz|Hz|hz|ohms?|Ohms?|OHMS?|Ω|farads?|F)(?![A-Za-z])/g;
const LOADS = [
  ['led', /\b(?:leds?|light[ -]?emitting diodes?)\b/i, 'leds?'],
  ['lamp', /\b(?:lamps?|bulbs?|incandescent\s+lights?)\b/i,
    '(?:lamps?|bulbs?|incandescent\\s+lights?)'],
  ['buzzer', /\b(?:buzzers?|doorbells?|chimes?)\b/i,
    '(?:buzzers?|doorbells?|chimes?)'],
  ['dc_motor', /\b(?:dc motors?|motors?|fans?)\b/i, '(?:motors?|fans?)'],
  ['inductor', /\b(?:inductors?|coils?|solenoids?)\b/i, '(?:inductors?|coils?|solenoids?)'],
  ['capacitor', /\bcapacitors?\b/i, 'capacitors?'],
  ['diode', /\b(?:diodes?)\b/i, 'diodes?'],
  ['resistor', /\b(?:resistors?)\b/i, 'resistors?'],
];
const HINT_TYPES = new Set(LOADS.map(([type]) => type));
const COLORS = { red: '#f56f57', orange: '#ff9239', yellow: '#ffd24e',
  green: '#38c77b', blue: '#478bff', white: '#ffffff' };
const QUANTITY = { one: 1, two: 2, three: 3, four: 4,
  five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14,
  fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18 };
// Every LED has its own current-limit resistor. The generated-circuit validator
// accepts at most 40 components, leaving room for a supply and ground.
const MAX_SIMPLE_LOADS = 18;

function requestedValue(text, kind) {
  for (const match of text.matchAll(UNITS)) {
    const unit = match[4].toLowerCase();
    const actualKind = /^(?:v|volt)/.test(unit) ? 'voltage'
      : /^(?:hz|hertz)/.test(unit) ? 'frequency'
        : /^(?:ohm|ω)/.test(unit) ? 'resistance' : 'capacitance';
    if (actualKind === kind) return Number(match[2]) * (PREFIX[match[3]] || 1);
  }
  if (kind === 'resistance') {
    // Electronics prompts commonly use "10k" and "220R" without an ohm sign.
    const shorthand = /(^|[^\dA-Za-z])(\d+(?:\.\d+)?)\s*(G|M|k|R)(?![A-Za-z])/g
      .exec(text);
    if (shorthand) return Number(shorthand[2]) *
      (shorthand[3] === 'R' ? 1 : PREFIX[shorthand[3]]);
  }
  return null;
}

function countFor(text, nounPattern, fallback = 1) {
  const found = new RegExp(
    `\\b(?:(${Object.keys(QUANTITY).join('|')}|\\d{1,2})\\s+|(?:(?:a|one)\\s+)?(pair|couple)\\s+of\\s+)(?:(?:red|green|blue|white|small|large|dc|electric|manual|indicator|parallel|series|identical|separate)\\s+)*${nounPattern}\\b`,
    'i').exec(text);
  return found ? found[2] ? 2 : QUANTITY[found[1].toLowerCase()] || Number(found[1]) : fallback;
}

function namedLoads(text) {
  const found = LOADS.filter(([, pattern]) => pattern.test(text))
    .map(([type, , noun]) => ({ type, count: countFor(text, noun) }));
  if (/\b(?:heater|heating element|heat element)\b/i.test(text) &&
      !found.some((load) => load.type === 'resistor')) {
    found.push({ type: 'resistor', count: 1, heater: true });
  } else if (/\b(?:heater|heating element|heat element)\b/i.test(text)) {
    found.find((load) => load.type === 'resistor').heater = true;
  }
  return found;
}

function hintsFrom(plan) {
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) return { loads: [] };
  const loads = Array.isArray(plan.loads) ? plan.loads.slice(0, 12).flatMap((raw) => {
    const type = typeof raw === 'string' ? raw : raw?.type;
    const count = typeof raw === 'string' ? 1 : Number(raw?.count ?? 1);
    return HINT_TYPES.has(type) && Number.isInteger(count) && count >= 1 && count <= MAX_SIMPLE_LOADS
      ? [{ type, count }] : [];
  }) : [];
  return {
    kind: ['simple-load', 'rc-high-pass', 'rc-low-pass', 'rectifier',
      'pot-divider', 'light-sensor-led', 'thermistor-fan'].includes(plan.kind)
      ? plan.kind : null,
    source: ['battery', 'vsource', 'acsource'].includes(plan.source) ? plan.source : null,
    topology: ['series', 'parallel'].includes(plan.topology) ? plan.topology : null,
    loads,
    switch: plan.switch === true,
    switchCount: Number.isInteger(plan.switchCount) &&
      plan.switchCount >= 0 && plan.switchCount <= 4 ? plan.switchCount : null,
    switchLogic: ['all', 'any'].includes(plan.switchLogic) ? plan.switchLogic : null,
    switchType: ['button', 'switch'].includes(plan.switchType) ? plan.switchType : null,
    fuse: plan.fuse === true,
    meter: ['voltmeter', 'ammeter'].includes(plan.meter) ? plan.meter : null,
    voltage: Number.isFinite(plan.voltage) && plan.voltage >= 1 && plan.voltage <= 24
      ? plan.voltage : null,
  };
}

function sourceFor(text, hints, defaultVoltage = 9) {
  const explicitBattery = /\b(?:batter(?:y|ies)|cells?)\b/i.test(text);
  const explicitAc = /\b(?:ac (?:source|signal|input|supply|voltage)|alternating(?: current)? (?:source|signal|input)|sine[ -]?wave (?:source|signal|input))\b/i.test(text);
  const type = explicitBattery ? 'battery' : explicitAc ? 'acsource'
    : hints.source || 'vsource';
  const voltage = requestedValue(text, 'voltage') ?? hints.voltage ?? defaultVoltage;
  if (!Number.isFinite(voltage) || voltage < 1 || voltage > 48) return null;
  const frequency = requestedValue(text, 'frequency') ?? 1;
  if (!Number.isFinite(frequency) || frequency < 0 || frequency > 10000) return null;
  return { type, voltage, frequency, id: type === 'battery' ? 'B1' : 'V1',
    params: type === 'acsource'
      ? { amplitude: voltage, frequency } : { voltage } };
}

function assemble(prompt, title, summary, parts, kind = 'local-fallback') {
  const byNet = new Map();
  const components = [];
  for (const part of parts) {
    if (!CATALOG[part.type]) return null;
    components.push({ id: part.id, type: part.type, params: part.params || {},
      ...(part.name ? { name: part.name } : {}) });
    const pins = new Set(CATALOG[part.type].pins.map((pin) => pin.id));
    for (const [pin, net] of Object.entries(part.nets)) {
      if (!pins.has(pin) || typeof net !== 'string') return null;
      if (!byNet.has(net)) byNet.set(net, []);
      byNet.get(net).push({ componentId: part.id, pin });
    }
  }
  const wires = [];
  for (const ends of byNet.values()) {
    if (ends.length < 2) return null;
    for (let index = 1; index < ends.length; index += 1) {
      wires.push({ from: ends[0], to: ends[index] });
    }
  }
  try {
    const result = validateGeneratedCircuit({ proposal: {
      title, summary, components, wires,
    } }, prompt);
    const issues = [...missingRequestedComponents(prompt, result.document),
      ...missingRequestedBehavior(prompt, result.document),
      ...missingRequestedValues(prompt, result.document)];
    if (issues.length) return null;
    return { kind, title: result.document.title, ...result };
  } catch {
    return null;
  }
}

function rcFilter(text, hints, highPass) {
  const source = sourceFor(text, { ...hints, source: hints.source || 'acsource' }, 5);
  if (!source) return null;
  const resistance = requestedValue(text, 'resistance') ?? 10000;
  const capacitance = requestedValue(text, 'capacitance') ?? 0.000001;
  if (resistance <= 0 || capacitance <= 0) return null;
  const first = highPass
    ? { id: 'C1', type: 'capacitor', params: { capacitance } }
    : { id: 'R1', type: 'resistor', params: { resistance } };
  const shunt = highPass
    ? { id: 'R1', type: 'resistor', params: { resistance } }
    : { id: 'C1', type: 'capacitor', params: { capacitance } };
  const title = highPass ? 'RC high-pass filter' : 'RC low-pass filter';
  return assemble(text, title,
    `Series ${first.type}, grounded ${shunt.type}, and output measured at their junction.`, [
      { id: source.id, type: source.type, params: source.params, nets: { p: 'IN', n: 'GND' } },
      { ...first, nets: { a: 'IN', b: 'OUT' } },
      { ...shunt, nets: { a: 'OUT', b: 'GND' } },
      { id: 'VM1', type: 'voltmeter', nets: { a: 'OUT', b: 'GND' } },
      { id: 'GND', type: 'ground', nets: { g: 'GND' } },
    ], highPass ? 'rc-high-pass' : 'rc-low-pass');
}

function rectifier(text, hints) {
  if (/\b(?:bridge|full[ -]?wave|three[ -]?phase)\b/i.test(text)) return null;
  const source = sourceFor(text, { ...hints, source: 'acsource' }, 5);
  if (!source || source.type !== 'acsource') return null;
  const resistance = requestedValue(text, 'resistance') ?? 1000;
  if (resistance <= 0) return null;
  return assemble(text, 'Half-wave rectifier',
    'A diode passes one AC half-cycle into the measured resistor load.', [
      { id: 'AC1', type: 'acsource', params: source.params, nets: { p: 'AC', n: 'GND' } },
      { id: 'D1', type: 'diode', nets: { a: 'AC', b: 'OUT' } },
      { id: 'R1', type: 'resistor', params: { resistance }, nets: { a: 'OUT', b: 'GND' } },
      { id: 'VM1', type: 'voltmeter', nets: { a: 'OUT', b: 'GND' } },
      { id: 'GND', type: 'ground', nets: { g: 'GND' } },
    ], 'rectifier');
}

function potDivider(text, hints) {
  const source = sourceFor(text, hints, 5);
  if (!source || source.type === 'acsource') return null;
  const resistance = requestedValue(text, 'resistance') ?? 10000;
  if (resistance <= 0) return null;
  return assemble(text, 'Potentiometer voltage divider',
    'The potentiometer spans the supply; the meter reads its movable wiper.', [
      { id: source.id, type: source.type, params: source.params, nets: { p: 'LIVE', n: 'GND' } },
      { id: 'P1', type: 'potentiometer', params: { resistance },
        nets: { a: 'LIVE', w: 'OUT', b: 'GND' } },
      { id: 'VM1', type: 'voltmeter', nets: { a: 'OUT', b: 'GND' } },
      { id: 'GND', type: 'ground', nets: { g: 'GND' } },
    ], 'pot-divider');
}

function lightSensorLed(text, hints) {
  if (!/\b(?:led|light[ -]?emitting diode)\b/i.test(text) ||
      /\b(?:npn|pnp|comparator|arduino|relay)\b/i.test(text)) return null;
  const source = sourceFor(text, hints, 5);
  if (!source || source.type === 'acsource') return null;
  const darknessOn = /\b(?:dark|darkness|night|low light|dusk|twilight)\b/i.test(text);
  const currentLimit = Math.max(150, Math.round((source.voltage - 2) / 0.015 / 10) * 10);
  const color = Object.entries(COLORS).find(([name]) =>
    new RegExp(`\\b${name}\\s+led`, 'i').test(text))?.[1];
  return assemble(text, darknessOn ? 'Darkness-activated LED' : 'Light-activated LED',
    `A photoresistor senses light and an N-channel MOSFET switches the LED ${darknessOn ? 'in darkness' : 'in light'}.`, [
      { id: source.id, type: source.type, params: source.params,
        nets: { p: 'LIVE', n: 'GND' } },
      { id: 'LDR1', type: 'photoresistor',
        nets: { a: darknessOn ? 'GATE' : 'LIVE', b: darknessOn ? 'GND' : 'GATE' } },
      { id: 'RB1', type: 'resistor', params: { resistance: 10000 },
        nets: { a: darknessOn ? 'LIVE' : 'GATE', b: darknessOn ? 'GATE' : 'GND' } },
      { id: 'RL1', type: 'resistor', params: { resistance: currentLimit },
        nets: { a: 'LIVE', b: 'LED_IN' } },
      { id: 'LED1', type: 'led', params: color ? { color } : {},
        nets: { a: 'LED_IN', b: 'DRAIN' } },
      { id: 'Q1', type: 'nmos', nets: { g: 'GATE', d: 'DRAIN', s: 'GND' } },
      { id: 'GND', type: 'ground', nets: { g: 'GND' } },
    ], 'light-sensor-led');
}

function thermistorLoad(text, hints) {
  if (/\b(?:cold|cool|below|under|reverse|reversing|arduino|relay)\b/i.test(text) ||
      /\b\d+(?:\.\d+)?\s*°?\s*c(?:elsius)?\b/i.test(text)) return null;
  const requestedLoads = namedLoads(text).filter((load) =>
    ['dc_motor', 'buzzer', 'lamp', 'led'].includes(load.type));
  if (requestedLoads.length > 1 || requestedLoads.some((load) => load.count !== 1)) return null;
  const type = requestedLoads[0]?.type ||
    hints.loads.find((load) => ['dc_motor', 'buzzer', 'lamp', 'led'].includes(load.type))?.type ||
    (hints.kind === 'thermistor-fan' ? 'dc_motor' : null);
  if (!type) return null;
  const source = sourceFor(text, hints, type === 'dc_motor' ? 12 : 5);
  if (!source || source.type === 'acsource') return null;
  const threshold = source.voltage < 7 ? 1 : 2;
  const loadId = { dc_motor: 'M1', buzzer: 'BZ1', lamp: 'LAMP1', led: 'LED1' }[type];
  const currentLimit = Math.max(150, Math.round((source.voltage - 2) / 0.015 / 10) * 10);
  const output = type === 'led' ? [
    { id: 'RL1', type: 'resistor', params: { resistance: currentLimit },
      nets: { a: 'LIVE', b: 'LED_IN' } },
    { id: loadId, type, nets: { a: 'LED_IN', b: 'DRAIN' } },
  ] : [
    { id: loadId, type, nets: { a: 'LIVE', b: 'DRAIN' } },
  ];
  const label = { dc_motor: 'fan', buzzer: 'buzzer', lamp: 'lamp', led: 'LED' }[type];
  return assemble(text, `Hot-activated ${label}`,
    `An NTC thermistor raises the MOSFET gate voltage as it gets hot; the ${label} then turns on.`, [
      { id: source.id, type: source.type, params: source.params,
        nets: { p: 'LIVE', n: 'GND' } },
      { id: 'NTC1', type: 'thermistor', params: { sensedTemperature: 45 },
        nets: { a: 'LIVE', b: 'GATE' } },
      { id: 'RPD', type: 'resistor', params: { resistance: 2000 },
        nets: { a: 'GATE', b: 'GND' } },
      ...output,
      { id: 'Q1', type: 'nmos', params: { thresholdVoltage: threshold },
        nets: { g: 'GATE', d: 'DRAIN', s: 'GND' } },
      ...(type === 'dc_motor' ? [
        { id: 'D1', type: 'diode', nets: { a: 'DRAIN', b: 'LIVE' } },
      ] : []),
      { id: 'GND', type: 'ground', nets: { g: 'GND' } },
    ], type === 'dc_motor' ? 'thermistor-fan' : 'thermistor-switch');
}

function motorSpeedIndicator(text, hints) {
  if (!/\b(?:dc\s+)?motors?\b/i.test(text) ||
      !/\b(?:lamps?|bulbs?)\b/i.test(text) ||
      !/\bspeed\b/i.test(text) ||
      !/\b(?:direction|revers(?:e|es|ing|ible)?|forward|backward|bidirectional)\b/i.test(text)) {
    return null;
  }
  const source = sourceFor(text, hints, 12);
  if (!source || source.type === 'acsource' || source.voltage < 5 ||
      source.voltage > 24) return null;
  const resistance = requestedValue(text, 'resistance') ?? Math.max(0.5,
    Math.round(source.voltage / 12 * 10) / 10);
  if (!Number.isFinite(resistance) || resistance <= 0) return null;
  const variableResistance = Math.max(3, source.voltage / 2);
  const parts = [
    { id: source.id, type: source.type, params: source.params,
      nets: { p: 'SUPPLY', n: 'GND' } },
    { id: 'R_SPEED', type: 'resistor', params: { resistance },
      name: 'Motor speed resistor', nets: { a: 'SUPPLY', b: 'SPEED_IN' } },
    { id: 'P_SPEED', type: 'potentiometer',
      params: { resistance: variableResistance, position: 0.15 },
      name: 'Adjust motor speed',
      nets: { a: 'SPEED_IN', w: 'MOTOR_SUPPLY', b: 'MOTOR_SUPPLY' } },
    { id: 'DIR', type: 'logic_input',
      params: { value: true, highVoltage: source.voltage },
      name: 'Direction · forward / reverse', nets: { out: 'DIR' } },
    { id: 'DIR_INV', type: 'not',
      params: { highVoltage: source.voltage, thresholdVoltage: source.voltage / 2 },
      name: 'Opposite bridge diagonal', nets: { in: 'DIR', out: 'DIR_BAR' } },
    { id: 'QH_LEFT', type: 'pmos',
      name: 'Forward high-side switch',
      nets: { s: 'MOTOR_SUPPLY', d: 'MOTOR_A', g: 'DIR_BAR' } },
    { id: 'QH_RIGHT', type: 'pmos',
      name: 'Reverse high-side switch',
      nets: { s: 'MOTOR_SUPPLY', d: 'MOTOR_B', g: 'DIR' } },
    { id: 'QL_LEFT', type: 'nmos',
      name: 'Reverse low-side switch',
      nets: { d: 'MOTOR_A', s: 'GND', g: 'DIR_BAR' } },
    { id: 'QL_RIGHT', type: 'nmos',
      name: 'Forward low-side switch',
      nets: { d: 'MOTOR_B', s: 'GND', g: 'DIR' } },
    { id: 'M1', type: 'dc_motor',
      name: 'Reversible DC motor', nets: { a: 'MOTOR_A', b: 'MOTOR_B' } },
    { id: 'LAMP1', type: 'lamp',
      name: 'Motor drive indicator · voltage proxy',
      nets: { a: 'MOTOR_A', b: 'MOTOR_B' } },
    { id: 'GND', type: 'ground', nets: { g: 'GND' } },
  ];
  const result = assemble(text, 'Reversible motor with speed control',
    'Adjust the variable resistor to change motor drive and flip Direction to reverse the H-bridge. The lamp brightens with motor terminal voltage, which is an approximate speed cue; it does not measure shaft RPM.',
    parts, 'motor-speed-indicator');
  return result ? { ...result, focusId: 'M1' } : null;
}

function simpleLoad(text, hints) {
  const explicit = namedLoads(text);
  const chosenLoads = explicit.length ? explicit : hints.loads || [];
  const loadSpecs = chosenLoads.filter((load) =>
    !(load.type === 'diode' && /\bflyback\b/i.test(text) &&
      chosenLoads.some((item) => item.type === 'dc_motor')));
  if (!loadSpecs.length || loadSpecs.some(({ count }) => count > MAX_SIMPLE_LOADS) ||
      loadSpecs.reduce((sum, load) => sum + load.count, 0) > MAX_SIMPLE_LOADS) return null;
  if (loadSpecs.some((load) => load.type === 'capacitor') &&
      loadSpecs.some((load) => load.type === 'resistor') &&
      /\b(?:ac|frequenc(?:y|ies)|filter|signal|smooth|noise|bass|treble|pass|output)\b/i.test(text) &&
      !/\b(?:charg(?:e|ing)|discharg(?:e|ing))\b/i.test(text)) return null;
  if (loadSpecs.some((load) => load.type === 'diode') &&
      !loadSpecs.some((load) => load.type === 'dc_motor') &&
      !/\bdiode\b/i.test(text)) return null;
  const hasLed = loadSpecs.some((load) => load.type === 'led');
  const heater = loadSpecs.some((load) => load.heater);
  // An explicitly named resistor is the current limit for an LED. Treat other
  // resistor requests as an ordinary load, including the heater equivalent.
  const loads = hasLed && !heater
    ? loadSpecs.filter((load) => load.type !== 'resistor') : loadSpecs;
  if (!loads.length) return null;
  const explicitTopology = /\bparallel\b/i.test(text) ? 'parallel'
    : /\bseries\b/i.test(text) ? 'series' : null;
  if (/\bparallel\b/i.test(text) && /\bseries\b/i.test(text)) return null;
  const repeatedLoads = loads.length === 1 && loads[0].count > 1 &&
    ['lamp', 'led', 'buzzer'].includes(loads[0].type);
  const passiveTypes = new Set(['resistor', 'capacitor', 'inductor', 'diode']);
  const seriesPair = loads.reduce((sum, load) => sum + load.count, 0) === 2 &&
    loads.some((load) => passiveTypes.has(load.type));
  const topology = explicitTopology || hints.topology ||
    (loads.reduce((sum, load) => sum + load.count, 0) === 1
      ? 'series' : repeatedLoads ? 'parallel' : seriesPair ? 'series' : null);
  if (!topology) return null;
  const source = sourceFor(text, hints, heater || loads.some((load) => load.type === 'dc_motor')
    ? 12 : hasLed ? 5 : 9);
  if (!source || source.type === 'acsource' &&
      loads.some((load) => ['led', 'dc_motor'].includes(load.type))) return null;
  const resistance = requestedValue(text, 'resistance');
  if (resistance !== null && resistance <= 0) return null;
  const color = Object.entries(COLORS).find(([name]) =>
    new RegExp(`\\b${name}\\s+led`, 'i').test(text))?.[1];
  const manualText = text.replace(/\bto switch\b/gi, 'to control')
    .replace(/\bswitch(?:es|ed|ing)?\s+(?:on|off)\b/gi, 'turns on');
  const forbidsSwitch = /\b(?:no|without)\s+(?:a\s+)?switch\b/i.test(text);
  const manual = !forbidsSwitch &&
    (/\b(?:switch(?:es|ed)?|toggle|on[ /-]?off)\b/i.test(manualText) ||
      hints.switch && hints.switchType !== 'button');
  const button = /\b(?:push[ -]?buttons?|momentary|buttons?|press(?:ed|ing)?)\b/i.test(text) ||
    hints.switch && hints.switchType === 'button';
  const switchCount = manual && !button
    ? countFor(text, 'switch(?:es)?', hints.switchCount || 1) : 0;
  const buttonCount = button
    ? countFor(text, '(?:push[ -]?)?buttons?', hints.switchCount || 1) : 0;
  const conjunctiveControls = /\b(?:both|all)\b.{0,60}\b(?:switch(?:es)?|buttons?)\b/i.test(text) ||
    /\b(?:switch(?:es)?|buttons?)\b.{0,60}\b(?:both|all)\b/i.test(text);
  const disjunctiveControls = /\b(?:either|any|one of)\b.{0,60}\b(?:switch(?:es)?|buttons?)\b/i.test(text) ||
    /\b(?:switch(?:es)?|buttons?)\b.{0,60}\b(?:either|any)\b/i.test(text) ||
    /\bOR\b/.test(text);
  const controlLogic = conjunctiveControls ? 'all' :
    disjunctiveControls ? 'any' : hints.switchLogic;
  if ((switchCount > 1 || buttonCount > 1) &&
      !/\bseries\b/i.test(text) && !controlLogic) return null;
  const fuse = /\bfuses?\b/i.test(text) ||
    hints.fuse && !/\b(?:no|without)\s+(?:a\s+)?fuse\b/i.test(text);
  const ammeter = /\bammeters?\b|\b(?:measure|read|show|monitor)\s+(?:the\s+)?current\b/i.test(text) ||
    hints.meter === 'ammeter';
  const voltmeter = /\bvoltmeters?\b|\b(?:measure|read|show|monitor)\s+(?:the\s+)?voltage\b/i.test(text) ||
    hints.meter === 'voltmeter';
  const flyback = /\bflyback\b/i.test(text) && loads.some((load) => load.type === 'dc_motor');
  const parts = [
    { id: source.id, type: source.type, params: source.params,
      nets: { p: 'POS', n: 'GND' } },
  ];
  let bus = 'POS';
  const upstream = [];
  if (button) {
    for (let index = 1; index <= buttonCount; index += 1) {
      upstream.push({ type: 'pushbutton', id: `PB${index}`,
        params: { pressed: true } });
    }
  } else if (manual) {
    for (let index = 1; index <= switchCount; index += 1) {
      upstream.push({ type: 'switch', id: `SW${index}`,
        params: { closed: true } });
    }
  }
  if (fuse) upstream.push({ type: 'fuse', id: 'F1', params: {} });
  if (ammeter) upstream.push({ type: 'ammeter', id: 'AM1', params: {} });
  if (controlLogic === 'any' && upstream.length > 1) {
    const controlCount = buttonCount || switchCount;
    const shared = 'CONTROL_ANY';
    for (let index = 0; index < controlCount; index += 1) {
      parts.push({ ...upstream[index], nets: { a: bus, b: shared } });
    }
    bus = shared;
    for (let index = controlCount; index < upstream.length; index += 1) {
      const next = `CONTROL${index + 1}`;
      parts.push({ ...upstream[index], nets: { a: bus, b: next } });
      bus = next;
    }
  } else {
    for (const [index, control] of upstream.entries()) {
      const next = `CONTROL${index + 1}`;
      parts.push({ ...control, nets: { a: bus, b: next } });
      bus = next;
    }
  }
  const expanded = loads.flatMap((load) => Array.from({ length: load.count }, () => load));
  if (topology === 'series' && expanded.length === 2 &&
      expanded.some((load) => load.type === 'resistor')) {
    expanded.sort((a, b) => Number(b.type === 'resistor') - Number(a.type === 'resistor'));
  }
  let focus = null;
  let meterNets = null;
  let sequence = 0;
  let seriesNet = bus;
  for (const [index, load] of expanded.entries()) {
    sequence += 1;
    const id = { led: 'LED', lamp: 'LAMP', buzzer: 'BUZZ', dc_motor: 'M',
      resistor: 'R', capacitor: 'C', inductor: 'L', diode: 'D' }[load.type] + sequence;
    let start = topology === 'parallel' ? bus : seriesNet;
    if (load.type === 'led') {
      const resistorId = `RL${sequence}`;
      const next = `LEDIN${sequence}`;
      const requested = resistance ?? Math.max(150,
        Math.round((source.voltage - 2) / 0.015 / 10) * 10);
      parts.push({ id: resistorId, type: 'resistor', params: { resistance: requested },
        nets: { a: start, b: next }, name: 'LED current limit' });
      if (/\bacross\s+(?:the\s+)?resistor\b/i.test(text)) meterNets = [start, next];
      start = next;
    }
    const end = topology === 'parallel' || index === expanded.length - 1
      ? 'GND' : `SERIES${index + 1}`;
    const params = load.type === 'resistor'
      ? { resistance: resistance ?? (load.heater
        ? Math.max(1, Math.round(source.voltage / 0.8 * 10) / 10) : 1000) }
      : load.type === 'capacitor'
        ? { capacitance: requestedValue(text, 'capacitance') ?? 0.0001 }
      : load.type === 'led' && color ? { color } : {};
    parts.push({ id, type: load.type, params, nets: { a: start, b: end },
      ...(load.heater ? { name: 'Heater element · resistive equivalent' } : {}) });
    if (!focus) focus = id;
    if (!meterNets) meterNets = [start, end];
    if (flyback && load.type === 'dc_motor') {
      parts.push({ id: `FD${sequence}`, type: 'diode',
        nets: { a: end, b: start } });
    }
    if (topology === 'series') seriesNet = end;
  }
  if (voltmeter && meterNets) parts.push({ id: 'VM1', type: 'voltmeter',
    nets: { a: meterNets[0], b: meterNets[1] } });
  parts.push({ id: 'GND', type: 'ground', nets: { g: 'GND' } });
  const loadLabels = { led: 'LED', dc_motor: 'DC motor' };
  const distinct = [...new Set(expanded.map((load) =>
    loadLabels[load.type] || load.type.replace('_', ' ')))];
  const title = distinct.length === 1
    ? expanded.length === 1
      ? `${distinct[0]}${buttonCount ? ` with ${buttonCount} push buttons` : ''}`
      : `${expanded.length} ${topology} ${distinct[0]}s`
    : `${topology === 'parallel' ? 'Parallel' : 'Series'} ${distinct.join(' and ')}`;
  const result = assemble(text, title,
    `${source.voltage} V ${source.type === 'battery' ? 'battery' : 'source'} with ${expanded.length} ${topology} load${expanded.length === 1 ? '' : 's'}${upstream.length ? ' and controls' : ''}.`,
    parts, 'simple-load');
  return result ? { ...result, focusId: focus } : null;
}

/** Build a checked editable circuit immediately when the request fits known parts. */
export function generateFallbackCircuit(prompt, plan = null) {
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 1000 ||
      unmodeledRequestReason(prompt)) return null;
  const text = prompt.trim();
  const hints = hintsFrom(plan);
  const reversibleMotor = motorSpeedIndicator(text, hints);
  if (reversibleMotor) return reversibleMotor;
  if (/\b(?:wifi|wireless|radio|usb|mains|wall outlet|firmware)\b/i.test(text) ||
      /\b(?:counter|keyboard|keypad|amplif(?:ier|y)|op[ -]?amp|bridge|full[ -]?wave|arduino|servo)\b/i.test(text) ||
      /\b(?:blink(?:ing)?|flash(?:ing)?|revers(?:e|ing))\b/i.test(text)) return null;
  // The order and grounded shunt identify an RC filter even when the user
  // describes its effect instead of naming a high-pass or low-pass circuit.
  const describedLowPass = /\bresistor\b.{0,80}\b(?:followed by|then|into)\b.{0,80}\bcapacitor\b.{0,60}\b(?:to ground|grounded)\b/i.test(text) ||
    /\bresistor\b.{0,80}\b(?:at|on)\s+(?:the\s+)?input\b.{0,100}\bcapacitor\b.{0,80}\b(?:between|from)\s+(?:the\s+)?output\s+(?:and|to)\s+ground\b/i.test(text);
  const describedHighPass = /\b(?:series\s+)?capacitor\b.{0,80}\b(?:followed by|then|into)\b.{0,80}\bresistor\b.{0,60}\b(?:to ground|grounded)\b/i.test(text) ||
    /\bcapacitor\b.{0,80}\b(?:at|on)\s+(?:the\s+)?input\b.{0,100}\bresistor\b.{0,80}\b(?:between|from)\s+(?:the\s+)?output\s+(?:and|to)\s+ground\b/i.test(text);
  if (/\b(?:high[ -]?pass|low[ -]?pass|rc filter)\b/i.test(text) ||
      describedLowPass || describedHighPass ||
      hints.kind === 'rc-high-pass' || hints.kind === 'rc-low-pass') {
    const high = describedHighPass || /\bhigh[ -]?pass\b/i.test(text) ||
      !/\blow[ -]?pass\b/i.test(text) && hints.kind === 'rc-high-pass';
    return rcFilter(text, hints, high);
  }
  if (/\b(?:half[ -]?wave|rectif(?:ier|y))\b/i.test(text) || hints.kind === 'rectifier') {
    return rectifier(text, hints);
  }
  if (/\b(?:potentiometer|\bpot\b)\b/i.test(text) &&
      /\b(?:divider|wiper)\b/i.test(text) || hints.kind === 'pot-divider') {
    return potDivider(text, hints);
  }
  if (/\b(?:light sensor|photoresistor|photocell|ldr|light[ -]?dependent resistor)\b/i.test(text) &&
      /\b(?:led|light[ -]?emitting diode)\b/i.test(text) || hints.kind === 'light-sensor-led') {
    return lightSensorLed(text, hints);
  }
  if (/\b(?:thermistor|ntc(?:\s+(?:sensor|thermistor))?|temperature sensor)\b/i.test(text) &&
      /\b(?:fan|motor|buzzer|alarm|lamp|led)\b/i.test(text) &&
      /\b(?:hot|heat|warm|temperature)\b/i.test(text) ||
      hints.kind === 'thermistor-fan') return thermistorLoad(text, hints);
  if (/\b(?:npn|pnp|mosfet|transistor|cmos|thermostat\w*|thermistor|relay|temperature[ -]?control\w*)\b/i.test(text)) {
    return null;
  }
  return simpleLoad(text, hints);
}
