import { createDraftSimulation } from './aiCircuitChecks.js';
import { getComponentDefinition } from './componentCatalog.js';
import { engineeringExtrusion } from './projectBuilderEnclosure.js';

export function fanCircuit(voltage) {
  const component = (id, type, name, params = {}) => ({ id, type, name, params });
  return {
    components: [
      component('Uno', 'arduino_uno', 'USB-powered speed controller', { usbPower: true }),
      component('FanSupply', 'vsource', 'External DC fan power', { voltage, currentLimit: .8 }),
      component('GND', 'ground', 'Shared signal and motor ground'),
      component('Fan1', 'cooling_fan', 'Two-wire brushed DC fan model', {
        windingResistance: 12, windingInductance: .008, backEmfConstant: .015, torqueConstant: .015,
        inertia: .00001, viscousFriction: .00002, loadTorque: .00035,
      }),
      component('SpeedPot', 'potentiometer', 'Speed control', { resistance: 10000, position: .5 }),
      component('Q1', 'nmos', 'Logic-level low-side switch', { thresholdVoltage: 1.5, onResistance: .08 }),
      component('Flyback', 'schottky', 'Motor flyback diode', { forwardVoltage: .3 }),
      component('GateR', 'resistor', 'Gate resistor', { resistance: 100 }),
      component('GateReturn', 'resistor', 'Gate pull-down', { resistance: 100000 }),
    ],
    nets: [
      ['FanSupply.p', 'Fan1.a', 'Flyback.b'],
      ['Fan1.b', 'Q1.d', 'Flyback.a'],
      ['FanSupply.n', 'GND.g', 'Uno.gnd', 'Q1.s', 'GateReturn.b', 'SpeedPot.a'],
      ['Uno.vcc', 'SpeedPot.b'], ['SpeedPot.w', 'Uno.a0'],
      ['Uno.d3', 'GateR.a'], ['GateR.b', 'Q1.g', 'GateReturn.a'],
    ],
  };
}

// Keep switching slow enough for the circuit solver to resolve the actual
// gate states instead of approximating the PWM pin as a constant voltage.
export const fanSketch = `const byte speedInput = A0;
const byte gatePin = 3;
const unsigned long periodUs = 32000;
unsigned long periodStart;
unsigned long onTime;

void setup() {
  digitalWrite(gatePin, LOW);
  pinMode(gatePin, OUTPUT);
  periodStart = micros();
}

void loop() {
  unsigned long elapsed = micros() - periodStart;
  if (elapsed >= periodUs) {
    periodStart += elapsed / periodUs * periodUs;
    const unsigned int knob = analogRead(speedInput);
    onTime = knob < 12 ? 0 : (unsigned long)knob * periodUs / 1023;
    elapsed = micros() - periodStart;
  }
  digitalWrite(gatePin, elapsed < onTime ? HIGH : LOW);
}
`;

export async function checkFanSpeed(document, control, load, signal) {
  if (!document.components.some(({ id, type }) => id === control && type === 'potentiometer') ||
      !document.components.some(({ id, type }) => id === load && (getComponentDefinition(type)?.electricalModel ?? type) === 'dc_motor')) {
    throw new Error('Use a potentiometer ID and a cooling_fan or DC motor ID from the schematic.');
  }
  const readings = [];
  for (const position of [0, .35, .65, 1]) {
    const sim = createDraftSimulation({ ...document, components: document.components.map((part) => part.id !== control ? part : {
      ...part, params: { ...part.params, position },
    }) });
    let rpm = 0, peakAmps = 0;
    for (let frame = 0; frame < 224; frame++) {
      signal.throwIfAborted();
      const state = sim.step(.004);
      const reading = state.componentReadouts[load]?.rpm;
      if (!Number.isFinite(reading) || !state.converged && frame >= 192) {
        throw new Error('The motor simulation did not settle. Inspect the power return, flyback diode and gate connection.');
      }
      if (frame >= 192) rpm += Math.abs(reading) / 32;
      peakAmps = Math.max(peakAmps, Math.abs(state.componentCurrents[load]));
      if (frame % 24 === 23) await new Promise((resolve) => setTimeout(resolve, 0));
    }
    readings.push({ position, rpm: Number(rpm.toFixed(1)), peakAmps: Number(peakAmps.toFixed(3)) });
  }
  const ordered = readings[0].rpm < readings.at(-1).rpm ? readings : [...readings].reverse();
  if (ordered[0].rpm > 1 || ordered.at(-1).rpm < 40 ||
      ordered.some((value, i) => i > 0 && value.rpm < ordered[i - 1].rpm + 5)) {
    throw new Error('The fan must stop at one end and run faster at the other three knob positions. Measured RPM: ' +
      readings.map(({ rpm }) => rpm).join(', ') + '. Review the potentiometer, control output and motor driver.');
  }
  return { control, load, fanSpeed: readings };
}

const mountPitches = { 60: 50, 80: 71.5, 92: 82.5, 120: 105 };

export function fanHousing({ size = 80, thickness = 25, pitch = mountPitches[size], knobDiameter = 8 } = {}) {
  if (![size, thickness, pitch, knobDiameter].every(Number.isFinite) || size < 60 || size > 160 || thickness < 10 ||
      thickness > 45 || pitch < size * .72 || pitch > size - 5 || knobDiameter < 4 || knobDiameter > 14) {
    throw new Error('Use a 60–160 mm fan, thickness 10–45 mm, a square mounting pitch for its actual frame, and a 4–14 mm knob opening.');
  }
  const shell = 'fan-shroud', guard = 'fan-rear-guard';
  const outside = size + 8, airflow = size - 7, frame = size + .8, mount = 4.5, baseWidth = Math.max(outside, 76);
  const rear = thickness + 3.2, baseDepth = Math.max(61, rear + 3);
  const below = -outside / 2 - 12.5;
  const rectangle = (width, height, x, y, offset) => ({ shape: 'rectangle', width, height, x, y, offset });
  const circle = (width, x, y, offset) => ({ shape: 'circle', width, x, y, offset });
  const features = [];
  const add = (...args) => features.push(...engineeringExtrusion(...args));
  add(shell, 'Fan housing and control pedestal', rectangle(outside, outside, 0, 0, 0), rear);
  add('fan-neck', 'Pedestal connection', rectangle(outside, 2, 0, -outside / 2, 0), rear - .2, 'join', shell);
  add('fan-pedestal', 'Control compartment', rectangle(baseWidth, 24, 0, below, 0), baseDepth, 'join', shell);
  add('fan-frame-seat', 'Recess for fan frame', rectangle(frame, frame, 0, 0, 2.4), rear - 2, 'cut', shell);
  add('fan-intake', 'Front airflow opening', circle(airflow, 0, 0, -.2), 3, 'cut', shell);
  add('fan-controller-pocket', 'Rear-access controller pocket', rectangle(baseWidth - 6, 18.5, 0, below, 2.4), baseDepth, 'cut', shell);
  add('fan-knob', 'Front speed knob opening', circle(knobDiameter, 0, below, -.2), 3, 'cut', shell);
  add('fan-wire-slot', 'Motor lead pass-through', { shape: 'rectangle', plane: 'XZ', width: 10, height: 6, x: 0, y: 17, offset: 1 - frame / 2 },
    10, 'cut', shell);

  add(guard, 'Removable rear guard', rectangle(outside, outside, 0, 0, rear), 2.4);
  add('fan-exhaust', 'Rear airflow opening', circle(airflow, 0, 0, rear - .2), 2.8, 'cut', guard);
  for (const [index, [dx, dy]] of [[-1, -1], [1, -1], [-1, 1], [1, 1]].entries()) {
    add('fan-front-mount-' + index, 'Front fan mounting hole', circle(mount, dx * pitch / 2, dy * pitch / 2, -.2), 3, 'cut', shell);
    add('fan-rear-mount-' + index, 'Rear fan mounting hole', circle(mount, dx * pitch / 2, dy * pitch / 2, rear - .2), 2.8, 'cut', guard);
  }
  for (let i = -4; i <= 4; i++) {
    const radius = airflow / 2, y = i * radius / 5;
    const span = 2 * Math.sqrt(radius ** 2 - Math.max(0, Math.abs(y) - 1.3) ** 2) + 2;
    add('fan-front-grill-' + (i + 4), 'Front airflow guard rib', rectangle(span, 2.6, 0, y, 0), 2.4, 'join', shell);
    add('fan-rear-grill-' + (i + 4), 'Rear airflow guard rib', rectangle(span, 2.6, 0, y, rear), 2.4, 'join', guard);
  }
  return { features, fit: { frame: [size, size, thickness], mountingPitch: pitch, guardOpening: airflow,
    framePocket: [frame, frame, rear - 2.4], knobDiameter }, parts: [shell, guard] };
}
