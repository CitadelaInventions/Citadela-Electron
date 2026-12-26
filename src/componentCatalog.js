import { UNO_PINS } from './arduinoUno.js';
import { hardwareDefinitions } from './hardwareDefinitions.js';
import { interactiveParts } from './interactiveParts.js';
import { espDefinitions } from './microcontrollerBoards.js';

// Pin coordinates are local scene units. Rotation is applied by the editor.
const pair = (left = 'a', right = 'b') => [
  { id: left, label: left.toUpperCase(), x: -0.65, y: 0 },
  { id: right, label: right.toUpperCase(), x: 0.65, y: 0 },
];
const transistorPins = (control, upper, lower) => [
  { id: control, label: control.toUpperCase(), x: -0.65, y: 0 },
  { id: upper, label: upper.toUpperCase(), x: 0.38, y: 0.65 },
  { id: lower, label: lower.toUpperCase(), x: 0.38, y: -0.65 },
];
const gatePins = (invert = false) => invert ? [
  { id: 'in', label: 'IN', x: -0.65, y: 0 },
  { id: 'out', label: 'OUT', x: 0.65, y: 0 },
] : [
  { id: 'in1', label: 'A', x: -0.65, y: 0.35 },
  { id: 'in2', label: 'B', x: -0.65, y: -0.35 },
  { id: 'out', label: 'OUT', x: 0.65, y: 0 },
];

const definitions = [
  { type: 'vsource', label: 'Voltage source', category: 'Sources', symbol: 'V', pins: [{ id: 'p', label: '+', x: 0, y: 0.65 }, { id: 'n', label: '−', x: 0, y: -0.65 }], defaults: { voltage: 12, internalResistance: 0.01, currentLimit: 5 } },
  { type: 'acsource', label: 'AC voltage source', category: 'Sources', symbol: '~', pins: [{ id: 'p', label: '+', x: 0, y: 0.65 }, { id: 'n', label: '−', x: 0, y: -0.65 }], defaults: { amplitude: 5, frequency: 1, offset: 0, internalResistance: 0.01, currentLimit: 5 } },
  { type: 'isource', label: 'Current source', category: 'Sources', symbol: 'I', pins: pair(), defaults: { current: 0.01 } },
  { type: 'logic_input', label: 'Logic input', category: 'Sources', symbol: '0/1', pins: [{ id: 'out', label: 'OUT', x: 0.65, y: 0 }], defaults: { value: true, highVoltage: 5, outputResistance: 25 } },
  { type: 'clock', label: 'Clock source', category: 'Sources', symbol: 'CLK', pins: [{ id: 'out', label: 'OUT', x: 0.65, y: 0 }], defaults: { frequency: 1, dutyCycle: 0.5, highVoltage: 5, outputResistance: 25 } },
  { type: 'ground', label: 'Ground', category: 'Sources', symbol: '⏚', pins: [{ id: 'g', label: 'GND', x: 0, y: 0.65 }], defaults: {} },
  { type: 'resistor', label: 'Resistor', category: 'Passive', symbol: 'R', pins: pair(), defaults: { resistance: 24 } },
  { type: 'capacitor', label: 'Capacitor', category: 'Passive', symbol: 'C', pins: pair(), defaults: { capacitance: 0.001, leakageResistance: 1e9 } },
  { type: 'inductor', label: 'Inductor', category: 'Passive', symbol: 'L', pins: pair(), defaults: { inductance: 0.1, resistance: 0.1 } },
  { type: 'potentiometer', label: 'Potentiometer', category: 'Passive', symbol: 'POT', pins: [{ id: 'a', label: 'A', x: -0.65, y: 0 }, { id: 'w', label: 'W', x: 0, y: 0.65 }, { id: 'b', label: 'B', x: 0.65, y: 0 }], defaults: { resistance: 1000, position: 0.5 } },
  { type: 'diode', label: 'Silicon diode', category: 'Diodes & LEDs', symbol: 'D', pins: pair(), defaults: { forwardVoltage: 0.7, onResistance: 2 } },
  { type: 'schottky', label: 'Schottky diode', category: 'Diodes & LEDs', symbol: 'SD', pins: pair(), defaults: { forwardVoltage: 0.3, onResistance: 1 } },
  { type: 'zener', label: 'Zener diode', category: 'Diodes & LEDs', symbol: 'ZD', pins: pair(), defaults: { forwardVoltage: 0.7, breakdownVoltage: 5.1, onResistance: 2 } },
  { type: 'led', label: 'LED', category: 'Diodes & LEDs', symbol: 'LED', pins: pair(), defaults: { forwardVoltage: 2, onResistance: 10, color: '#f56f57' } },
  { type: 'photodiode', label: 'Photodiode', category: 'Diodes & LEDs', symbol: 'PD', pins: pair(), defaults: { forwardVoltage: 0.7, onResistance: 2, lightCurrent: 0.0001 } },
  { type: 'npn', label: 'NPN transistor', category: 'Transistors', symbol: 'NPN', pins: transistorPins('b', 'c', 'e'), defaults: { beta: 100, baseResistance: 1000, saturationResistance: 2 } },
  { type: 'pnp', label: 'PNP transistor', category: 'Transistors', symbol: 'PNP', pins: transistorPins('b', 'e', 'c'), defaults: { beta: 100, baseResistance: 1000, saturationResistance: 2 } },
  { type: 'nmos', label: 'N-channel MOSFET', category: 'Transistors', symbol: 'NMOS', pins: transistorPins('g', 'd', 's'), defaults: { thresholdVoltage: 2, onResistance: 0.25, offResistance: 1e9, gateLeakage: 1e-10 } },
  { type: 'pmos', label: 'P-channel MOSFET', category: 'Transistors', symbol: 'PMOS', pins: transistorPins('g', 's', 'd'), defaults: { thresholdVoltage: 2, onResistance: 0.25, offResistance: 1e9, gateLeakage: 1e-10 } },
  { type: 'and', label: 'AND gate', category: 'Logic gates', symbol: 'AND', pins: gatePins(), defaults: { highVoltage: 5, thresholdVoltage: 2.5, outputResistance: 25 } },
  { type: 'or', label: 'OR gate', category: 'Logic gates', symbol: 'OR', pins: gatePins(), defaults: { highVoltage: 5, thresholdVoltage: 2.5, outputResistance: 25 } },
  { type: 'not', label: 'NOT gate', category: 'Logic gates', symbol: 'NOT', pins: gatePins(true), defaults: { highVoltage: 5, thresholdVoltage: 2.5, outputResistance: 25 } },
  { type: 'nand', label: 'NAND gate', category: 'Logic gates', symbol: 'NAND', pins: gatePins(), defaults: { highVoltage: 5, thresholdVoltage: 2.5, outputResistance: 25 } },
  { type: 'nor', label: 'NOR gate', category: 'Logic gates', symbol: 'NOR', pins: gatePins(), defaults: { highVoltage: 5, thresholdVoltage: 2.5, outputResistance: 25 } },
  { type: 'xor', label: 'XOR gate', category: 'Logic gates', symbol: 'XOR', pins: gatePins(), defaults: { highVoltage: 5, thresholdVoltage: 2.5, outputResistance: 25 } },
  { type: 'xnor', label: 'XNOR gate', category: 'Logic gates', symbol: 'XNOR', pins: gatePins(), defaults: { highVoltage: 5, thresholdVoltage: 2.5, outputResistance: 25 } },
  { type: 'switch', label: 'Switch', category: 'Controls', symbol: 'SW', pins: pair(), defaults: { closed: false, onResistance: 0.02 } },
  { type: 'fuse', label: 'Fuse', category: 'Controls', symbol: 'F', pins: pair(), defaults: { rating: 1, onResistance: 0.02 } },
  { type: 'relay', label: 'Relay', category: 'Controls', symbol: 'K', pins: [{ id: 'coilA', label: 'C+', x: -0.65, y: 0.35 }, { id: 'coilB', label: 'C−', x: -0.65, y: -0.35 }, { id: 'contactA', label: 'A', x: 0.65, y: 0.35 }, { id: 'contactB', label: 'B', x: 0.65, y: -0.35 }], defaults: { coilResistance: 100, pullInCurrent: 0.02, contactResistance: 0.05 } },
  { type: 'lamp', label: 'Lamp', category: 'Loads', symbol: 'LAMP', pins: pair(), defaults: { resistance: 120 } },
  { type: 'buzzer', label: 'Buzzer', category: 'Loads', symbol: 'BZ', pins: pair(), defaults: { resistance: 120 } },
  { type: 'voltmeter', label: 'Voltmeter', category: 'Instruments', symbol: 'VM', pins: pair(), defaults: { inputResistance: 1e9 } },
  { type: 'ammeter', label: 'Ammeter', category: 'Instruments', symbol: 'AM', pins: pair(), defaults: { shuntResistance: 0.01 } },
  { type: 'comparator', label: 'Comparator', category: 'Logic gates', symbol: 'CMP', pins: [{ id: 'plus', label: '+', x: -0.65, y: 0.35 }, { id: 'minus', label: '−', x: -0.65, y: -0.35 }, { id: 'out', label: 'OUT', x: 0.65, y: 0 }], defaults: { highVoltage: 5, outputResistance: 25 } },
  { type: 'opamp', label: 'Op-amp', category: 'Logic gates', symbol: 'OP', pins: [{ id: 'plus', label: '+', x: -0.65, y: 0.35 }, { id: 'minus', label: '−', x: -0.65, y: -0.35 }, { id: 'out', label: 'OUT', x: 0.65, y: 0 }], defaults: { gain: 10000, highVoltage: 12, outputResistance: 25 } },
  { type: 'battery', label: 'Battery', category: 'Sources', symbol: 'BAT', pins: [{ id: 'p', label: '+', x: 0, y: 0.65 }, { id: 'n', label: '−', x: 0, y: -0.65 }], defaults: { voltage: 9, internalResistance: 0.2, currentLimit: 2, capacityAh: 2, stateOfCharge: 1 } },
  { type: 'pushbutton', label: 'Push button', category: 'Controls', symbol: 'BTN', pins: pair(), defaults: { pressed: false, onResistance: 0.02 } },
  { type: 'thermistor', label: 'NTC thermistor', category: 'Sensors', symbol: 'NTC', pins: pair(), defaults: { resistanceAt25: 10000, beta: 3950, sensedTemperature: 25 } },
  { type: 'photoresistor', label: 'Photoresistor', category: 'Sensors', symbol: 'LDR', pins: pair(), defaults: { lightLevel: 0.5, darkResistance: 1e6, lightResistance: 1000 } },
  { type: 'dc_motor', label: 'DC motor', category: 'Loads', symbol: 'M', pins: pair(), defaults: { windingResistance: 8, windingInductance: 0.02, backEmfConstant: 0.03, torqueConstant: 0.03, inertia: 0.005, viscousFriction: 0.002, loadTorque: 0.01 } },
  { type: 'arduino_uno', label: 'Arduino Uno R3', category: 'Microcontrollers', symbol: 'UNO', pins: UNO_PINS,
    defaults: { usbPower: false, d2High: false, d3High: false, d3Pwm: false, pwmFrequency: 1, pwmDutyCycle: 0.5, idleCurrent: 0.02, outputResistance: 25, inputResistance: 1e9, minimumSupplyVoltage: 3 } },
  { type: 'arduino_nano', label: 'Arduino Nano (ATmega328P)', category: 'Microcontrollers', symbol: 'NANO', pins: [
    { id: 'vcc', label: '5V', x: -0.65, y: 0.6 },
    { id: 'gnd', label: 'GND', x: -0.65, y: -0.6 },
    { id: 'a0', label: 'A0', x: -0.65, y: 0 },
    { id: 'd2', label: 'D2', x: 0.65, y: 0.35 },
    { id: 'd3', label: 'D3', x: 0.65, y: -0.35 },
    ...UNO_PINS.filter(({ id }) => !['nc', 'ioref', 'sda', 'scl', 'gnd3', 'vcc', 'gnd', 'a0', 'd2', 'd3'].includes(id))
      .map((pin, index) => ({ ...pin, x: index < 11 ? -1.02 : 1.02, y: (5 - index % 11) * .22 })),
  ], defaults: { usbPower: false, d2High: false, d3High: false, d3Pwm: false, pwmFrequency: 1, pwmDutyCycle: 0.5, idleCurrent: 0.015, outputResistance: 25, inputResistance: 1e9, minimumSupplyVoltage: 3 } },
  { type: 'servo', label: 'Servo motor', category: 'Loads', symbol: 'SRV', pins: [
    { id: 'vcc', label: '5V', x: -0.65, y: 0.5 },
    { id: 'gnd', label: 'GND', x: -0.65, y: -0.5 },
    { id: 'signal', label: 'SIG', x: 0.65, y: 0 },
  ], defaults: { idleCurrent: 0.02, stallCurrent: 0.5, responseTime: 0.3, inputResistance: 1e9, minimumSupplyVoltage: 3 } },
  { type: 'rgb_led', label: 'RGB LED, common cathode', category: 'Diodes & LEDs', symbol: 'RGB', pins: [
    { id: 'r', label: 'R', x: -0.65, y: 0.5 },
    { id: 'g', label: 'G', x: -0.65, y: 0 },
    { id: 'b', label: 'B', x: -0.65, y: -0.5 },
    { id: 'k', label: 'K', x: 0.65, y: 0 },
  ], defaults: { redForwardVoltage: 2, greenForwardVoltage: 3, blueForwardVoltage: 3, onResistance: 20 } },
];

// Package and application variants share a tested electrical archetype while
// keeping their own names, values, symbols, and editable parameters.
const variants = [
  ['bench_supply', 'Bench DC supply', 'Sources', 'DC', 'vsource', { voltage: 5, currentLimit: 3 }],
  ['function_generator', 'Function generator', 'Sources', 'FG', 'acsource', { amplitude: 5, frequency: 1000 }],
  ['microphone', 'Microphone signal', 'Sources', 'MIC', 'acsource', { amplitude: 0.01, frequency: 440, internalResistance: 200, currentLimit: 0.01 }],
  ['pwm_source', 'PWM source', 'Sources', 'PWM', 'clock', { frequency: 1000, dutyCycle: 0.5 }],
  ['shunt_resistor', 'Current shunt', 'Passive', 'SH', 'resistor', { resistance: 0.01 }],
  ['heating_element', 'Heating element', 'Loads', 'HEAT', 'resistor', { resistance: 24 }],
  ['supercapacitor', 'Supercapacitor', 'Passive', 'SC', 'capacitor', { capacitance: 10, leakageResistance: 1e7 }],
  ['variable_capacitor', 'Variable capacitor', 'Passive', 'VC', 'capacitor', { capacitance: 1e-6 }],
  ['ferrite_bead', 'Ferrite bead', 'Passive', 'FB', 'inductor', { inductance: 1e-6, resistance: 0.1 }],
  ['rectifier_diode', 'Rectifier diode', 'Diodes & LEDs', 'RD', 'diode', { forwardVoltage: 0.8, onResistance: 1 }],
  ['tvs_diode', 'TVS diode', 'Diodes & LEDs', 'TVS', 'zener', { breakdownVoltage: 12, onResistance: 0.5, bidirectional: false }],
  ['laser_diode', 'Laser diode', 'Diodes & LEDs', 'LD', 'led', { forwardVoltage: 2.2, color: '#e9505e' }],
  ['infrared_led', 'Infrared LED', 'Diodes & LEDs', 'IR', 'led', { forwardVoltage: 1.3, color: '#a184ed' }],
  ['reed_switch', 'Reed switch', 'Controls', 'RS', 'switch', { closed: false }],
  ['loudspeaker', 'Loudspeaker', 'Loads', 'SPK', 'resistor', { resistance: 8 }],
  ['piezo_transducer', 'Piezo transducer', 'Loads', 'PZ', 'capacitor', { capacitance: 10e-9, leakageResistance: 1e9 }],
  ['electromagnet', 'Electromagnet', 'Loads', 'EM', 'inductor', { inductance: 0.5, resistance: 20 }],
  ['cooling_fan', 'Cooling fan', 'Loads', 'FAN', 'dc_motor', { windingResistance: 12, loadTorque: 0.005 }],
  ['darlington_npn', 'Darlington NPN', 'Transistors', 'DNPN', 'npn', { beta: 1000, saturationResistance: 1 }],
];

for (const [type, label, category, symbol, baseType, overrides] of variants) {
  const base = definitions.find((definition) => definition.type === baseType);
  definitions.push({ type, label, category, symbol, pins: base.pins.map((pin) => ({ ...pin })),
    defaults: { ...base.defaults, ...overrides }, electricalModel: baseType,
    visualModel: baseType });
}

definitions.push(
  { type: 'ptc_thermistor', label: 'PTC thermistor', category: 'Sensors', symbol: 'PTC',
    pins: pair(), defaults: { resistanceAt25: 1000, temperatureCoefficient: 0.02, sensedTemperature: 25 } },
  { type: 'rtd_sensor', label: 'RTD temperature sensor', category: 'Sensors', symbol: 'RTD',
    pins: pair(), defaults: { resistanceAt0: 100, temperatureCoefficient: 0.00385, sensedTemperature: 25 } },
  { type: 'strain_gauge', label: 'Strain gauge', category: 'Sensors', symbol: 'SG',
    pins: pair(), defaults: { resistance: 120, gaugeFactor: 2, strain: 0 } },
  { type: 'varistor', label: 'Varistor', category: 'Passive', symbol: 'MOV',
    pins: pair(), defaults: { clampVoltage: 14, onResistance: 1, offResistance: 1e9 } },
  { type: 'solar_cell', label: 'Solar cell', category: 'Sources', symbol: 'SOL',
    pins: pair('p', 'n'), defaults: { lightCurrent: 0.2, lightLevel: 1,
      forwardVoltage: 0.6, onResistance: 1, shuntResistance: 1e5 } },
  { type: 'thermocouple', label: 'Thermocouple', category: 'Sensors', symbol: 'TC',
    pins: pair('p', 'n'), defaults: { hotTemperature: 100, coldTemperature: 25,
      seebeckCoefficient: 40e-6, internalResistance: 10, currentLimit: 0.1 } },
  { type: 'spdt_switch', label: 'SPDT switch', category: 'Controls', symbol: 'SPDT',
    pins: [{ id: 'com', label: 'COM', x: -0.65, y: 0 },
      { id: 'a', label: 'A', x: 0.65, y: 0.35 },
      { id: 'b', label: 'B', x: 0.65, y: -0.35 }],
    defaults: { toB: false, onResistance: 0.02 } },
  { type: 'bridge_rectifier', label: 'Bridge rectifier', category: 'Diodes & LEDs', symbol: 'BR',
    pins: [{ id: 'ac1', label: '~1', x: -0.65, y: 0.35 },
      { id: 'ac2', label: '~2', x: -0.65, y: -0.35 },
      { id: 'p', label: '+', x: 0.65, y: 0.35 },
      { id: 'n', label: '−', x: 0.65, y: -0.35 }],
    defaults: { forwardVoltage: 0.7, onResistance: 2 } },
  { type: 'phototransistor', label: 'Phototransistor', category: 'Sensors', symbol: 'PTR',
    pins: pair('c', 'e'), defaults: { lightCurrent: 0.00001, lightLevel: 0.5,
      gain: 100, onResistance: 2, offResistance: 1e9 } },
);

function thermalDefaults(definition) {
  // Match the thermal layer's default lumped values so adding editable
  // properties preserves the same initial temperature response.
  const values = {
    resistor: [12, 0.3], potentiometer: [10, 0.65],
    capacitor: [18, 1.2], inductor: [8, 0.8],
    diode: [22, 0.2], schottky: [22, 0.2], zener: [22, 0.2],
    photodiode: [25, 0.2], led: [42, 0.15], rgb_led: [38, 0.2],
    npn: [15, 0.35], pnp: [15, 0.35], nmos: [12, 0.35], pmos: [12, 0.35],
    lamp: [7, 1], buzzer: [14, 0.8], dc_motor: [6, 2.5], servo: [6, 3],
    arduino_uno: [9, 5], arduino_nano: [12, 2.5],
    battery: [5, 8], vsource: [6, 4], acsource: [6, 4], isource: [6, 4],
  }[definition.electricalModel ?? definition.type] || [14, 0.7];
  return { thermalResistance: values[0], thermalCapacity: values[1] };
}

definitions.push(...hardwareDefinitions, ...interactiveParts, ...espDefinitions);

export const CATALOG = Object.freeze(Object.fromEntries(definitions.map((definition) => [
  definition.type,
  Object.freeze({ ...definition, pins: Object.freeze(definition.pins.map(Object.freeze)),
    defaults: Object.freeze({ ...thermalDefaults(definition), ...definition.defaults }) }),
])));

export const COMPONENT_LIST = Object.freeze(definitions.map((definition) => CATALOG[definition.type]));

export function getComponentDefinition(type) {
  return CATALOG[type] ?? null;
}

export function createComponent(type, x = 0, y = 0, id = `${type}-${crypto.randomUUID()}`) {
  const definition = getComponentDefinition(type);
  if (!definition) throw new Error(`Unknown component type: ${type}`);
  return { id, type, x, y, rotation: 0, params: { ...definition.defaults } };
}
