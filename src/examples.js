import { createComponent } from './componentCatalog.js';

const ref = (componentId, pin) => ({ componentId, pin });
const wire = (id, from, to, waypoints = []) => ({ id, from, to, waypoints });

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

/** Small complete circuits that make the device interiors useful on first launch. */
export function createExampleCircuit(kind) {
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
