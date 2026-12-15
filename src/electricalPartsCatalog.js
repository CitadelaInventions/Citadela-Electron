import catalog from './data/electrical-parts.json' with { type: 'json' };

export const electricalModels = catalog.models;
const partsById = new Map(electricalModels.map((part) => [part.id, part]));
const supportedTypes = new Set(electricalModels.map((part) => part.type));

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
};

export function electricalRatings({ ratings }) {
  return Object.entries(ratings).map(([field, value]) => {
    const [label, unit] = specs[field];
    return [label, unit ? `${value} ${unit}` : value];
  });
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
};

export function electricalInstructions(part) {
  return instructions[part.type] + ' Any parameter without a mapped rating keeps its generic starting value.';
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
}
