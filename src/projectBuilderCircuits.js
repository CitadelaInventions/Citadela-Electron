import { COMPONENT_LIST, getComponentDefinition } from './componentCatalog.js';
import { circuitParameterBounds } from './generatedCircuitValidator.js';
import { createDraftSimulation } from './aiCircuitChecks.js';

const canonical = (value) => String(value ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const typeNames = {
  arduino: 'arduino_uno', arduinouno: 'arduino_uno', arduinounor3: 'arduino_uno',
  arduinoavruno: 'arduino_uno', uno: 'arduino_uno', arduinonano: 'arduino_nano',
  source: 'vsource', supply: 'vsource', dcsupply: 'vsource', dcvsource: 'vsource',
  dcvoltagesource: 'vsource', dcvoltage: 'vsource', powersupply: 'vsource', gnd: 'ground',
  motor: 'dc_motor', gearmotor: 'dc_motor', limitswitch: 'switch', endstopswitch: 'switch', diodeled: 'led',
  pot: 'potentiometer', variableresistor: 'potentiometer', rheostat: 'potentiometer',
  fan: 'cooling_fan', dcfan: 'cooling_fan',
};
const definitions = new Map(COMPONENT_LIST.map((part) => [part.type, part]));
const labels = new Map(COMPONENT_LIST.map((part) => [canonical(part.label), part.type]));
export const builderCircuitType = (type) => definitions.has(type) ? type : typeNames[canonical(type)] ?? labels.get(canonical(type)) ?? type;

function pinFor(type, pin) {
  const definition = getComponentDefinition(type);
  if (!definition || typeof pin !== 'string') return pin;
  const key = canonical(pin);
  if (definition.pins.some((item) => item.id === pin)) return pin;
  const direct = definition.pins.find(({ id, label }) => canonical(id) === key || key && canonical(label) === key);
  if (direct) return direct.id;
  if (type === 'ground' && ['pin', 'ground', 'gnd', 'negative', 'return'].includes(key)) return 'g';
  const simplePair = definition.pins.map(({ id }) => id).join(',') === 'a,b';
  if (simplePair) {
    if (['pina', 'pin1', '1', 'positive', 'anode', 'pos', 'terminal1'].includes(key) || pin === '+') return 'a';
    if (['pinb', 'pin2', '2', 'negative', 'cathode', 'neg', 'terminal2'].includes(key) || pin === '-') return 'b';
  }
  if (definition.pins.some(({ id }) => id === 'p') && definition.pins.some(({ id }) => id === 'n')) {
    if (['positive', 'pos', 'plus', 'vcc'].includes(key) || pin === '+') return 'p';
    if (['negative', 'neg', 'minus', 'gnd', 'ground', 'return'].includes(key) || pin === '-') return 'n';
  }
  return pin;
}

function terminal(raw) {
  if (typeof raw !== 'string') return raw;
  const at = raw.lastIndexOf('.');
  return { componentId: raw.slice(0, at), pin: raw.slice(at + 1) };
}

export function groundBuilderCircuit(components, wires) {
  const resolved = components.map((part) => {
    const type = builderCircuitType(part?.type ?? part?.kind);
    if (!type) throw new Error('Component ' + (part?.id ?? 'without an ID') + ' needs a type. Look up its exact type and pins with catalog.');
    return { ...part, type };
  });
  const types = new Map(resolved.map(({ id, type }) => [id, type]));
  const normalizeEnd = (raw) => {
    const ref = terminal(raw);
    return ref && { ...ref, pin: pinFor(types.get(ref.componentId), ref.pin) };
  };
  return { components: resolved, wires: wires.map((wire) => ({ ...wire,
    from: normalizeEnd(wire.from), to: normalizeEnd(wire.to) })) };
}

export function builderPartHints(types) {
  return types.flatMap((type) => {
    const part = definitions.get(builderCircuitType(type));
    if (!part) return [];
    return [{ id: part.type, pins: part.pins.map(({ id }) => id).join(','), defaults: part.defaults }];
  });
}

export function builderPartRanges(type, defaults) {
  return Object.fromEntries(Object.keys(defaults).flatMap((key) => {
    const bounds = circuitParameterBounds(type, key);
    return bounds ? [[key, bounds]] : [];
  }));
}

export function checkBuilderDimmer(document, control, load) {
  if (!document.components.some(({ id, type }) => id === control && type === 'potentiometer') ||
      !document.components.some(({ id, type }) => id === load && type === 'led')) {
    throw new Error('Dimming checks need the schematic IDs of a potentiometer and an LED.');
  }
  const readings = [0, .5, 1].map((position) => {
    const sample = { ...document, components: document.components.map((part) => part.id !== control ? part : {
      ...part, params: { ...part.params, position },
    }) };
    const sim = createDraftSimulation(sample);
    let state;
    for (let frame = 0; frame < 60; frame++) state = sim.step(1 / 120);
    if (!state.converged) throw new Error('The dimmer solver did not converge.');
    return Math.abs(state.componentCurrents[load]) * 1000;
  });
  const [low, middle, high] = readings[0] < readings[2] ? readings : [...readings].reverse();
  if (!(low >= 0 && low < middle && middle < high && high <= 20)) {
    throw new Error('LED current must change consistently over three potentiometer positions and stay at or below 20 mA.');
  }
  return { dimmerMilliamps: readings, control, load };
}

const wire = (from, to) => ({ from, to });
const part = (id, type, params, name) => ({ id, type, params, name });
export const ledIndicator = (voltage, resistance) => ({
  components: [
    part('Supply', 'vsource', { voltage, currentLimit: .2 }, `${voltage} V supply`),
    part('R1', 'resistor', { resistance }, `${resistance} Ω current limit`),
    part('LED1', 'led', { forwardVoltage: 2, onResistance: 10 }, 'Red LED'),
    part('GND', 'ground', {}, 'Common ground'),
  ],
  wires: [
    wire('Supply.p', 'R1.a'), wire('R1.b', 'LED1.a'),
    wire('LED1.b', 'GND.g'), wire('Supply.n', 'GND.g'),
  ],
});

export const curtainSwitches = { open: 'OpenButton', close: 'CloseButton', high: 'OpenLimit', low: 'CloseLimit' };

export function curtainCircuit() {
  const components = [
    part('Uno', 'arduino_uno', { usbPower: true }, 'Arduino Uno · USB logic supply'),
    part('MotorSupply', 'vsource', { voltage: 6, currentLimit: 2 }, '6 V motor supply'),
    part('MotorFuse', 'fuse', { rating: 1.5 }, 'Motor supply fuse'),
    part('GND', 'ground', {}, 'Common ground'),
    part('M1', 'dc_motor', { windingResistance: 6, windingInductance: .008, torqueConstant: .052, backEmfConstant: .052,
      inertia: .00012, viscousFriction: .0046, loadTorque: .0015 }, '6 V geared DC motor'),
  ];
  const wires = [wire('Uno.gnd', 'GND.g'), wire('MotorSupply.n', 'GND.g'), wire('MotorSupply.p', 'MotorFuse.a')];
  const bridgeSupply = 'MotorFuse.b';
  for (const [index, [id, label]] of [
    [curtainSwitches.open, 'Hold to open'], [curtainSwitches.close, 'Hold to close'],
    [curtainSwitches.high, 'Normally open switch · opening limit'], [curtainSwitches.low, 'Normally open switch · closing limit'],
  ].entries()) {
    const resistor = 'InputPull' + (index + 2);
    components.push(part(id, 'switch', { closed: false }, label),
      part(resistor, 'resistor', { resistance: 10000 }, '10 kΩ input pull-up'));
    wires.push(wire('Uno.d' + (index + 2), id + '.a'), wire(id + '.b', 'GND.g'),
      wire(resistor + '.a', 'Uno.vcc'), wire(resistor + '.b', id + '.a'));
  }
  for (const [side, motor, high, low] of [['L', 'a', 'd6', 'd8'], ['R', 'b', 'd7', 'd9']]) {
    components.push(part('P' + side, 'pmos', { thresholdVoltage: 1.4, onResistance: .08 }, 'High-side P MOSFET ' + side),
      part('N' + side, 'nmos', { thresholdVoltage: 1.6, onResistance: .08 }, 'Low-side N MOSFET ' + side),
      part('Q' + side, 'nmos', { thresholdVoltage: 1.6, onResistance: 1 }, 'High-side gate level shift ' + side),
      part('Pull' + side, 'resistor', { resistance: 4700 }, 'High-side gate pull-up'),
      part('HighOff' + side, 'resistor', { resistance: 10000 }, 'High-side control pull-down'),
      part('LowOff' + side, 'resistor', { resistance: 10000 }, 'Low-side control pull-down'),
      part('Hi' + side, 'schottky', { forwardVoltage: .3, onResistance: .25 }, 'Upper recirculation diode ' + side),
      part('Lo' + side, 'schottky', { forwardVoltage: .3, onResistance: .25 }, 'Lower recirculation diode ' + side));
    wires.push(wire('P' + side + '.s', bridgeSupply), wire('P' + side + '.d', 'M1.' + motor),
      wire('N' + side + '.d', 'M1.' + motor), wire('N' + side + '.s', 'GND.g'),
      wire('Q' + side + '.s', 'GND.g'), wire('Q' + side + '.d', 'P' + side + '.g'),
      wire('Pull' + side + '.a', bridgeSupply), wire('Pull' + side + '.b', 'P' + side + '.g'),
      wire('Uno.' + high, 'Q' + side + '.g'), wire('Uno.' + low, 'N' + side + '.g'),
      wire('Uno.' + high, 'HighOff' + side + '.a'), wire('HighOff' + side + '.b', 'GND.g'),
      wire('Uno.' + low, 'LowOff' + side + '.a'), wire('LowOff' + side + '.b', 'GND.g'),
      wire('Hi' + side + '.a', 'M1.' + motor), wire('Hi' + side + '.b', bridgeSupply),
      wire('Lo' + side + '.a', 'GND.g'), wire('Lo' + side + '.b', 'M1.' + motor));
  }
  return { components, wires };
}

export const curtainSketch = `const byte openButton = 2, closeButton = 3, openLimit = 4, closeLimit = 5;
const byte highLeft = 6, highRight = 7, lowLeft = 8, lowRight = 9;
int appliedDirection = 2;

void setup() {
  for (byte pin = openButton; pin <= closeLimit; ++pin) pinMode(pin, INPUT_PULLUP);
  for (byte pin = highLeft; pin <= lowRight; ++pin) {
    digitalWrite(pin, LOW);
    pinMode(pin, OUTPUT);
  }
}

int requestedDirection() {
  const bool wantOpen = digitalRead(openButton) == LOW;
  const bool wantClose = digitalRead(closeButton) == LOW;
  if (wantOpen && !wantClose && digitalRead(openLimit) == HIGH) return 1;
  if (wantClose && !wantOpen && digitalRead(closeLimit) == HIGH) return -1;
  return 0;
}

void loop() {
  int direction = requestedDirection();
  if (direction == appliedDirection) return;
  for (byte pin = highLeft; pin <= lowRight; ++pin) digitalWrite(pin, LOW);
  delay(16);
  direction = requestedDirection();
  if (direction > 0) {
    digitalWrite(lowRight, HIGH);
    digitalWrite(highLeft, HIGH);
  } else if (direction < 0) {
    digitalWrite(lowLeft, HIGH);
    digitalWrite(highRight, HIGH);
  } else {
    digitalWrite(lowLeft, HIGH);
    digitalWrite(lowRight, HIGH);
  }
  appliedDirection = direction;
}
`;
