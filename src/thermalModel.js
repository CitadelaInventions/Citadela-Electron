/** Lumped thermal approximation. Temperature is physical state, independent of the display layer. */
import { getComponentDefinition } from './componentCatalog.js';

const DEFAULT_AMBIENT_C = 22;
const WIRE_RESISTANCE_OHM = 0.01;
const SOURCE_TYPES = new Set([
  'vsource', 'acsource', 'isource', 'battery', 'logic_input', 'clock',
  'and', 'or', 'not', 'nand', 'nor', 'xor', 'xnor', 'comparator', 'opamp',
]);

const thermalDefaults = {
  resistor: [12, 0.3], potentiometer: [10, 0.65],
  capacitor: [18, 1.2], inductor: [8, 0.8],
  diode: [22, 0.2], schottky: [22, 0.2], zener: [22, 0.2],
  photodiode: [25, 0.2], led: [42, 0.15], rgb_led: [38, 0.2],
  npn: [15, 0.35], pnp: [15, 0.35], nmos: [12, 0.35], pmos: [12, 0.35],
  lamp: [7, 1.0], buzzer: [14, 0.8],
  dc_motor: [6, 2.5], servo: [6, 3],
  arduino_uno: [9, 5], arduino_nano: [12, 2.5],
  battery: [5, 8], vsource: [6, 4], acsource: [6, 4], isource: [6, 4],
};

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const numeric = (value, fallback) => Number.isFinite(Number(value)) ? Number(value) : fallback;

export function createThermalState(ambientC = DEFAULT_AMBIENT_C) {
  return { ambientC: clamp(numeric(ambientC, DEFAULT_AMBIENT_C), -40, 150),
    components: {}, wires: {} };
}

function dissipatedPower(component, readout) {
  // Terminal power can be positive or negative for a source; only its internal
  // resistance is an assumed heat source in this lumped model.
  const modelType = getComponentDefinition(component.type)?.electricalModel ?? component.type;
  if (SOURCE_TYPES.has(modelType) || modelType === 'thermocouple' || modelType === 'solar_cell') {
    const resistance = numeric(component.params?.internalResistance,
      numeric(component.params?.outputResistance, 0.01));
    const current = numeric(readout?.current, 0);
    return Math.max(0, current * current * Math.max(0, resistance));
  }
  return Math.max(0, numeric(readout?.power, 0));
}

/** Advance temperatures using P = C·dT/dt + (T − Tambient)/Rthermal. */
export function advanceThermal(previous, document, analysis, dt) {
  const before = previous || createThermalState();
  const ambientC = clamp(numeric(before.ambientC, DEFAULT_AMBIENT_C), -40, 150);
  const step = clamp(numeric(dt, 0), 0, 60);
  const components = {};
  const wires = {};
  for (const component of document?.components || []) {
    const modelType = getComponentDefinition(component.type)?.electricalModel ?? component.type;
    const [defaultResistance, defaultCapacity] = thermalDefaults[modelType] || [14, 0.7];
    const resistance = clamp(numeric(component.params?.thermalResistance,
      defaultResistance), 0.05, 1000);
    const capacity = clamp(numeric(component.params?.thermalCapacity,
      defaultCapacity), 0.01, 1e4);
    const powerW = clamp(dissipatedPower(component,
      analysis?.componentReadouts?.[component.id]), 0, 1e5);
    const oldC = numeric(before.components?.[component.id]?.temperatureC, ambientC);
    const equilibriumC = ambientC + powerW * resistance;
    const retention = Math.exp(-step / (resistance * capacity));
    const temperatureC = clamp(equilibriumC + (oldC - equilibriumC) * retention,
      -40, 1000);
    components[component.id] = { temperatureC, powerW,
      thermalResistance: resistance, thermalCapacity: capacity };
  }
  for (const wire of document?.wires || []) {
    const current = numeric(analysis?.wireCurrents?.[wire.id], 0);
    const powerW = Math.min(1e5, current * current * WIRE_RESISTANCE_OHM);
    const resistance = 6;
    const capacity = 0.15;
    const oldC = numeric(before.wires?.[wire.id]?.temperatureC, ambientC);
    const equilibriumC = ambientC + powerW * resistance;
    const retention = Math.exp(-step / (resistance * capacity));
    wires[wire.id] = { temperatureC: clamp(equilibriumC +
      (oldC - equilibriumC) * retention, -40, 1000), powerW };
  }
  return { ambientC, components, wires };
}

const stops = [
  [0, 0x346ba3], [22, 0x4e9fc8], [40, 0x62cdb8],
  [70, 0xf0d36f], [110, 0xf39a53], [160, 0xe64d46],
];

/** Shared false-color scale for the 3D overlay and numeric temperature legend. */
export function thermalColorHex(temperatureC) {
  const temperature = numeric(temperatureC, DEFAULT_AMBIENT_C);
  if (temperature <= stops[0][0]) return stops[0][1];
  for (let index = 1; index < stops.length; index += 1) {
    const [upperTemperature, upperColor] = stops[index];
    if (temperature > upperTemperature) continue;
    const [lowerTemperature, lowerColor] = stops[index - 1];
    const fraction = (temperature - lowerTemperature) /
      (upperTemperature - lowerTemperature);
    const channel = (shift) => Math.round(((lowerColor >> shift) & 255) *
      (1 - fraction) + ((upperColor >> shift) & 255) * fraction);
    return (channel(16) << 16) | (channel(8) << 8) | channel(0);
  }
  return stops.at(-1)[1];
}
