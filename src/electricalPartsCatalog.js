import catalog from './data/electrical-parts.json' with { type: 'json' };
import hardware from './data/hardware-parts.json' with { type: 'json' };
import { getComponentDefinition } from './componentCatalog.js';

export const electricalModels = [...catalog.models, ...hardware.models];
const partsById = new Map(electricalModels.map((part) => [part.id, part]));
export const electricalCatalogGroup = (type) => getComponentDefinition(type)?.catalogGroup ?? type;
const supportedTypes = new Set(electricalModels.flatMap((part) => [part.type, electricalCatalogGroup(part.type)]));

export const hasElectricalCatalog = (type) => supportedTypes.has(type);
export const getElectricalModel = (id) => partsById.get(id);

const specs = {
  forwardVoltage: ['Forward voltage', 'V'],
  forwardTestCurrent: ['Forward test current', 'A'],
  reverseVoltage: ['Reverse voltage', 'V'],
  ratedCurrent: ['Rated current', 'A'],
  recoveryTime: ['Reverse recovery', 'ns'],
  breakdownVoltage: ['Breakdown voltage', 'V'],
  standoffVoltage: ['Stand-off voltage', 'V'],
  clampingVoltage: ['Clamping voltage', 'V'],
  peakPulsePower: ['Peak pulse power', 'W'],
  ratedPower: ['Rated power', 'W'],
  zenerImpedance: ['Zener test impedance', 'Ω'],
  wavelength: ['Peak wavelength', 'nm'],
  darkCurrent: ['Dark current', 'nA'],
  coilVoltage: ['DC coil voltage', 'V'],
  coilResistance: ['Coil resistance', 'Ω'],
  operateVoltage: ['Must-operate voltage', 'V'],
  contactCurrent: ['Contact current', 'A'],
  contactResistance: ['Contact resistance', 'Ω'],
  contactForm: ['Contact form', ''],
  minSupply: ['Minimum supply', 'V'],
  maxSupply: ['Maximum supply', 'V'],
  testVoltage: ['Speed and torque test voltage', 'V'],
  speed: ['No-load speed', 's/60°'],
  torque: ['Stall torque', 'kgf·cm'],
  idleCurrent: ['Idle current', 'A'],
  stallCurrent: ['Stall current', 'A'],
  inductance: ['Inductance', 'µH'],
  dcr: ['DC resistance', 'Ω'],
  saturationCurrent: ['Saturation current', 'A'],
  tolerance: ['Tolerance', '%'],
  usbStandard: ['USB version', ''],
  dataRate: ['Rated data rate', ''],
  ingressRating: ['Ingress protection', ''],
  maxVoltage: ['Maximum voltage', 'V'],
  maxHeatPumped: ['Maximum heat pumping', 'W'],
  maxDeltaTemperature: ['Maximum temperature difference', '°C'],
  dcResistance: ['DC resistance', 'Ω'],
  frequencyBand: ['Frequency band', ''],
  digitHeight: ['Digit height', 'mm'],
  emissionColor: ['Emission color', ''],
  common: ['Common terminal', ''],
  displayDiagonal: ['Display diagonal', 'in'],
  resolution: ['Resolution', ''],
  contacts: ['Contacts', ''],
};

export function electricalRatings({ ratings, dimensionsMm }) {
  const rows = Object.entries(ratings).filter(([, value]) => value != null && value !== '').map(([field, value]) => {
    const [label, unit] = specs[field] ?? [field, ''];
    return [label, unit ? `${value} ${unit}` : value];
  });
  if (dimensionsMm) rows.push(['Dimensions', `${dimensionsMm.join(' × ')} mm`]);
  return rows;
}

const instructions = {
  diode: 'Forward conduction flows from anode (A) to cathode (K). The simulator uses a fixed forward-voltage knee.',
  rectifier_diode: 'Place the anode (A) toward the input for forward conduction. Reverse recovery is a reference rating.',
  schottky: 'Forward conduction flows from anode (A) to cathode (K). The listed forward drop applies at its test current.',
  zener: 'Connect the cathode (K) toward the positive rail for reverse voltage regulation. Keep the current within the part ratings.',
  tvs_diode: 'Connect across the protected rail. The simulator uses a breakdown knee and series resistance. Pulse and clamping ratings are for reference.',
  bridge_rectifier: 'Connect the input to the two AC pins and take the rectified output from + and −. The forward knee applies to each simulated junction.',
  photodiode: 'Reverse-bias the cathode (K) for photoconductive operation. Set Light current to represent your illumination.',
  relay: 'Energize the DC coil to close the simulated normally open contact. Pull-in uses the listed must-operate voltage or the rated coil voltage when unavailable.',
  servo: 'Connect the rated DC supply, ground, and the control signal. The position model uses a generic travel range. Speed and torque are no-load travel speed and stall torque.',
  inductor: 'The model uses nominal inductance and series DC resistance. Saturation and rated current remain reference ratings.',
  peltier: 'Wire the DC leads with the polarity in the datasheet. The thermal reading estimates heat pumped at zero temperature difference. Actual hot- and cold-face temperatures depend on the heat sink and load.',
  rf_antenna: 'Use the datasheet for the feed, matching network, and clearance. The RF feed and return are reference terminals for circuit and layout planning.',
  segment_display: 'Use one current-limit resistor per segment. Tie COM to the positive rail for a common anode or the return for a common cathode. DP is the decimal point.',
  i2c_screen: 'Wire the supply, return, SDA and SCL. The simulator models supply draw and power state. The display controller and its I²C protocol are reference information.',
  touch_sensor: 'Apply the specified supply voltage and select the sensor in 3D view to touch the pad. OUT actively drives high while the pad is touched.',
  touch_toggle: 'Apply the specified supply voltage. Change the touch latch in 3D view to switch the output between low and high.',
  aux_trs_switched: 'The tip and ring normal contacts open when you insert a plug in the 3D controls. Use the manufacturer pin diagram for the physical terminal numbers.',
};

export function electricalInstructions(part) {
  if (instructions[part.type]) return instructions[part.type];
  return 'The symbol exposes this connector’s contacts for wiring. Consult the manufacturer drawing for pad geometry, mounting and terminal numbering. Protocol ratings describe the physical connector.';
}

export function applyElectricalPreset(component, part) {
  const { ratings } = part;
  const { params } = component;
  component.name = part.model;
  component.partNumber = part.model;
  component.catalogPartId = part.id;

  if ('forwardVoltage' in params && ratings.forwardVoltage) params.forwardVoltage = ratings.forwardVoltage;
  if ('breakdownVoltage' in params && ratings.breakdownVoltage) params.breakdownVoltage = ratings.breakdownVoltage;
  if (part.type === 'tvs_diode') params.bidirectional = part.subtype === 'Bidirectional';
  if (part.type === 'relay') {
    if (ratings.coilResistance) {
      params.coilResistance = ratings.coilResistance;
      params.pullInCurrent = (ratings.operateVoltage ?? ratings.coilVoltage) / ratings.coilResistance;
    }
    if (ratings.contactResistance) params.contactResistance = ratings.contactResistance;
  }
  if (part.type === 'servo') {
    if (ratings.minSupply) params.minimumSupplyVoltage = ratings.minSupply;
    if (ratings.idleCurrent != null) params.idleCurrent = ratings.idleCurrent;
    if (ratings.stallCurrent != null) params.stallCurrent = ratings.stallCurrent;
  }
  if (part.type === 'inductor') {
    params.inductance = ratings.inductance / 1e6;
    if (ratings.dcr != null) params.resistance = ratings.dcr;
  }
  if (part.type === 'peltier') {
    params.resistance = ratings.dcResistance;
    params.ratedCurrent = ratings.ratedCurrent;
    params.maxHeatPumped = ratings.maxHeatPumped;
    params.maxDeltaTemperature = ratings.maxDeltaTemperature;
  }
  if (part.type === 'segment_display') {
    params.commonAnode = ratings.common === 'Anode';
    params.color = { Red: '#f56f57', Green: '#38c77b', Yellow: '#f2bb42' }[ratings.emissionColor] ?? params.color;
  }
  if (['i2c_screen', 'touch_sensor', 'touch_toggle'].includes(part.type)) {
    if (ratings.minSupply != null) params.minimumSupplyVoltage = ratings.minSupply;
    if (ratings.idleCurrent != null) params.idleCurrent = ratings.idleCurrent;
    if (ratings.displayDiagonal != null) params.displayDiagonal = ratings.displayDiagonal;
  }
}
