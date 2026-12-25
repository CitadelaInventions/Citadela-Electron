import { COMPONENT_LIST, createComponent, getComponentDefinition } from './componentCatalog.js';
import { tutorialCircuit } from './tutorialCircuit.js';

const ref = (componentId, pin) => ({ componentId, pin });
const wire = (id, from, to, waypoints = []) => ({ id, from, to, waypoints });

const groups = Map.groupBy(COMPONENT_LIST, ({ category }) => category);
export const catalogLabOptions = [];
for (const [category, definitions] of groups) {
  for (let start = 0; start < definitions.length; start += 4) {
    const types = definitions.slice(start, start + 4).map(({ type }) => type);
    const suffix = definitions.length > 4 ? ` ${start / 4 + 1}` : '';
    catalogLabOptions.push({ key: `catalog-lab-${catalogLabOptions.length}`, title: `${category}${suffix}`, types });
  }
}

function createCatalogLab(lab) {
  const title = `Catalog lab · ${lab.title}`;
  const document = { version: 1, title, components: [], wires: [] };
  for (const [index, type] of lab.types.entries()) {
    const { doc } = tutorialCircuit(type);
    const dx = (index % 2 - .5) * 13, dy = (.5 - Math.floor(index / 2)) * 8.6;
    const match = (id) => `lab-${index}-${id}`;
    for (const item of doc.components) document.components.push({ ...item, id: match(item.id), x: item.x + dx, y: item.y + dy });
    for (const item of doc.wires) {
      const move = ({ componentId, pin }) => ref(match(componentId), pin);
      document.wires.push(wire(match(item.id), move(item.from), move(item.to),
        (item.points ?? item.waypoints ?? []).map(({ x, y }) => ({ x: x + dx, y: y + dy }))));
    }
  }
  return { title, focusId: 'lab-0-lesson-part', document };
}

function createArduinoExample() {
  const source = createComponent('vsource', -6, 0, 'V1');
  source.params.voltage = 5;
  const uno = createComponent('arduino_uno', -1.5, 1, 'U1');
  uno.params.d2High = true;
  uno.params.d3Pwm = true;
  uno.params.pwmFrequency = 0.5;
  const resistor = createComponent('resistor', 2, 2.5, 'R1');
  resistor.params.resistance = 220;
  const led = createComponent('led', 5, 2.5, 'LED1');
  const servo = createComponent('servo', 2, -2, 'S1');
  const ground = createComponent('ground', 6, -3.5, 'GND1');
  const title = 'Arduino board, LED and servo';
  return { title, focusId: uno.id, document: {
    version: 1, title,
    components: [source, uno, resistor, led, servo, ground],
    wires: [
      wire('W1', ref('V1', 'p'), ref('U1', 'vcc'), [{ x: -5.2, y: -1.15 }, { x: -1.45, y: -1.15 }]),
      wire('W2', ref('V1', 'p'), ref('S1', 'vcc'), [
        { x: -5.2, y: -1.5 },
      ]),
      wire('W3', ref('V1', 'n'), ref('GND1', 'g'), [
        { x: -6, y: -4.4 }, { x: 6, y: -4.4 },
      ]),
      wire('W4', ref('U1', 'gnd'), ref('GND1', 'g'), [
        { x: -1.25, y: -3.2 }, { x: 6, y: -3.2 },
      ]),
      wire('W5', ref('U1', 'd2'), ref('R1', 'a'), [{ x: -0.11, y: 3.63 }, { x: 1.35, y: 3.63 }]),
      wire('W6', ref('R1', 'b'), ref('LED1', 'a')),
      wire('W7', ref('LED1', 'b'), ref('GND1', 'g'), [{ x: 6, y: 2.5 }]),
      wire('W8', ref('U1', 'd3'), ref('S1', 'signal'), [
        { x: -.31, y: 3.31 }, { x: 1.68, y: 3.31 }, { x: 3.25, y: 3.31 }, { x: 3.25, y: -2 },
      ]),
      wire('W9', ref('S1', 'gnd'), ref('GND1', 'g'), [
        { x: 1.35, y: -3.7 }, { x: 6, y: -3.7 },
      ]),
    ],
  } };
}

function createMotorExample() {
  const source = createComponent('vsource', -6.5, 0, 'V1');
  source.params.voltage = 12;
  source.params.currentLimit = 3;
  const motor = createComponent('dc_motor', -2.8, 2.8, 'M1');
  motor.params.loadTorque = 0.003;
  motor.params.viscousFriction = 0.0001;
  motor.params.inertia = 0.0002;
  const inductor = createComponent('inductor', 0.5, 2.8, 'L1');
  inductor.params.inductance = 10;
  inductor.params.resistance = 4;
  const relay = createComponent('relay', 4, 2.8, 'K1');
  relay.params.coilResistance = 40;
  const ground = createComponent('ground', 6, -3.5, 'GND1');
  const title = 'Motor and magnetic field';
  return { title, focusId: motor.id, document: {
    version: 1, title,
    components: [source, motor, inductor, relay, ground],
    wires: [
      wire('W1', ref('V1', 'p'), ref('M1', 'a'), [{ x: -6.5, y: 2.8 }]),
      wire('W2', ref('M1', 'b'), ref('L1', 'a')),
      wire('W3', ref('L1', 'b'), ref('K1', 'coilA'), [{ x: 3.35, y: 2.8 }]),
      wire('W4', ref('K1', 'coilB'), ref('GND1', 'g'), [{ x: 6, y: 2.45 }]),
      wire('W5', ref('GND1', 'g'), ref('V1', 'n'), [
        { x: 6, y: -4.5 }, { x: -6.5, y: -4.5 },
      ]),
    ],
  } };
}

function interactiveExample(kind) {
  const examples = {
    'distance-motion': { title: 'Ultrasonic ranging and motion alert', parts: [
      ['ultrasonic_hcsr04', 'Distance sensor', -1.5, 3], ['ultrasonic_ping', 'Single-pin range sensor', -1.5, 0],
      ['pir_motion', 'Motion detector', -1.5, -3, { motion: true }],
      ['clock', 'Trigger pulses', -5, 2, { frequency: 10, dutyCycle: .002 }],
      ['clock', 'Single-pin trigger', -5, -.8, { frequency: 10, dutyCycle: .002, outputResistance: 1500 }],
    ], extra: [[3, 'out', 0, 'trig'], [4, 'out', 1, 'sig']], outputs: [[0, 'echo'], [1, 'sig'], [2, 'out']] },
    'environment-station': { title: 'Temperature, soil and gas monitor', parts: [
      ['tmp36', 'Air temperature', -1.5, 3], ['soil_moisture', 'Soil moisture', -1.5, 0.6],
      ['gas_mq2', 'Gas sensing bridge', -1.5, -1.8, { gasLevel: .35 }], ['hall_switch', 'Magnetic interlock', -1.5, -4],
      ['resistor', 'Hall pull-up', 1.1, -3.4, { resistance: 4700 }],
    ], inputs: [[2, 'a'], [2, 'h1'], [4, 'a']], returns: [[2, 'h2']],
    extra: [[4, 'b', 3, 'out']], outputs: [[0, 'out'], [1, 'out'], [2, 'b'], [3, 'out']] },
    'interactive-controls': { title: 'Force, bend, tilt and keypad controls', parts: [
      ['flex_sensor', 'Bend strip', -1.5, 3, { angleDegrees: 55 }], ['force_sensor', 'Force pad', -1.5, .6, { forceN: 2 }],
      ['tilt_sensor', 'Tilt interlock', -1.5, -1.8], ['keypad4x4', 'Matrix keypad', -1.5, -4, { keyIndex: 1 }],
      ['dip_dpst', 'Enable switch', -4.4, 3.9, { closed: true }],
    ], inputs: [[4, 'a'], [4, 'a2'], [2, 'a'], [3, 'r1']], extra: [[4, 'b', 0, 'a'], [4, 'b2', 1, 'a']],
    outputs: [[0, 'b'], [1, 'b'], [2, 'b'], [3, 'c1']] },
    'signals-lab': { title: 'Remote signals, microphone and touch', parts: [
      ['ir_receiver', 'IR remote receiver', -1.5, 2.6, { transmit: true }],
      ['microphone', 'Microphone input', -1.5, .2, { amplitude: .04, frequency: 5 }],
      ['touch_sensor', 'Touch control', -1.5, -2.2],
    ], returns: [[1, 'n']], outputs: [[0, 'out'], [1, 'p'], [2, 'out']] },
  };
  const example = examples[kind];
  if (!example) return null;
  const { title } = example;
  const powered = createComponent('vsource', -7.3, -.5, 'supply');
  powered.params.voltage = 5;
  const ground = createComponent('ground', 6.7, -5.3, 'ground');
  const board = example.parts.map(([type, name, x, y, params], index) => {
    const part = createComponent(type, x, y, `device-${index}`);
    part.name = name;
    Object.assign(part.params, params);
    return part;
  });
  const components = [powered, ground, ...board];
  const wires = [];
  const connect = (a, pinA, b, pinB, points) => wires.push(wire(`W${wires.length + 1}`, ref(a.id, pinA), ref(b.id, pinB), points));
  connect(powered, 'n', ground, 'g', [{ x: -7.3, y: -4.65 }, { x: 6.7, y: -4.65 }]);
  function power(part, pin) { connect(powered, 'p', part, pin, [{ x: -6.35, y: .15 }, { x: -6.35, y: part.y }]); }
  function returnToGround(part, pin) { connect(part, pin, ground, 'g', [{ x: 6.7, y: part.y }]); }
  for (const part of board) {
    const pins = getComponentDefinition(part.type).pins;
    if (pins.some(({ id }) => id === 'vcc')) power(part, 'vcc');
    if (pins.some(({ id }) => id === 'gnd')) returnToGround(part, 'gnd');
  }
  for (const [index, pin] of example.inputs ?? []) power(board[index], pin);
  for (const [index, pin] of example.returns ?? []) returnToGround(board[index], pin);
  for (const [a, pinA, b, pinB] of example.extra ?? []) connect(board[a], pinA, board[b], pinB);
  for (const [index, pin] of example.outputs) {
    const part = board[index];
    const meter = createComponent('voltmeter', 3.4, part.y, `meter-${index}`);
    meter.name = `${part.name} readout`;
    const load = createComponent('resistor', 3.4, part.y - .95, `load-${index}`);
    load.params.resistance = 100000;
    components.push(meter, load);
    connect(part, pin, meter, 'a');
    connect(meter, 'a', load, 'a');
    returnToGround(meter, 'b');
    returnToGround(load, 'b');
  }
  return { title, focusId: board[0].id, document: { version: 1, title, components, wires } };
}

/** Small complete circuits that make the device interiors useful on first launch. */
export function createExampleCircuit(kind) {
  const lab = catalogLabOptions.find(({ key }) => key === kind);
  if (lab) return createCatalogLab(lab);
  const interactive = interactiveExample(kind);
  if (interactive) return interactive;
  if (kind === 'arduino') return createArduinoExample();
  if (kind === 'motor') return createMotorExample();
  const deviceType = kind === 'capacitor' ? 'capacitor'
    : kind === 'inductor' ? 'inductor' : kind === 'led' ? 'led' : null;
  if (!deviceType) throw new Error(`Unknown example: ${kind}`);
  const source = createComponent(kind === 'led' ? 'vsource' : 'acsource', -5, 0, 'V1');
  const resistor = createComponent('resistor', -1.5, 3, 'R1');
  const device = createComponent(deviceType, 3, 3, 'X1');
  const ground = createComponent('ground', 5, -3, 'GND1');
  if (kind === 'capacitor') {
    Object.assign(source.params, { amplitude: 12, frequency: 0.25, offset: 0 });
    resistor.params.resistance = 24;
    device.params.capacitance = 0.05;
  } else if (kind === 'inductor') {
    Object.assign(source.params, { amplitude: 12, frequency: 0.25, offset: 0 });
    resistor.params.resistance = 8;
    device.params.inductance = 8;
    device.params.resistance = 0.2;
  } else {
    source.params.voltage = 12;
    resistor.params.resistance = 220;
  }
  const title = kind === 'capacitor' ? 'Capacitor charge and release'
    : kind === 'inductor' ? 'Inductor magnetic field' : 'LED junction';
  return {
    title, focusId: device.id,
    document: {
      version: 1, title,
      components: [source, resistor, device, ground],
      wires: [
        wire('W1', ref('V1', 'p'), ref('R1', 'a'), [{ x: -5, y: 3 }]),
        wire('W2', ref('R1', 'b'), ref('X1', 'a')),
        wire('W3', ref('X1', 'b'), ref('GND1', 'g'), [{ x: 5, y: 3 }]),
        wire('W4', ref('GND1', 'g'), ref('V1', 'n'), [
          { x: 5, y: -3.6 }, { x: -5, y: -3.6 },
        ]),
      ],
    },
  };
}
