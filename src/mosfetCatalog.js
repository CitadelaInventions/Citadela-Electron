import catalog from './data/mosfets.json' with { type: 'json' };

export const mosfetModels = catalog.models;
const modelsByName = new Map(mosfetModels.map((part) => [part.model, part]));

export const isMosfetType = (type) => type === 'nmos' || type === 'pmos';
export const mosfetBaseType = (part) => part.channel === 'P' ? 'pmos' : 'nmos';
export const getMosfetModel = (model) => modelsByName.get(model);

export function applyMosfetPreset(component, part) {
  component.name = part.model;
  component.partNumber = part.model;
  component.mosfetModel = part.model;
  const bounds = [part.thresholdMin, part.thresholdMax].filter(Number.isFinite);
  if (bounds.length) {
    const midpoint = bounds.reduce((sum, value) => sum + Math.abs(value), 0) / bounds.length;
    component.params.thresholdVoltage = Math.round(midpoint * 1e4) / 1e4;
  }
  if (part.onResistanceMilliohms > 0) {
    component.params.onResistance = part.onResistanceMilliohms / 1000;
  }
}

function valueWithUnit(value, unit) {
  return value == null ? '—' : `${value} ${unit}`;
}

export function mosfetRatings(part) {
  const bounds = [part.thresholdMin, part.thresholdMax].filter(Number.isFinite);
  const threshold = bounds.length === 2 && bounds[0] !== bounds[1]
    ? `${Math.min(...bounds)} to ${Math.max(...bounds)} V`
    : valueWithUnit(bounds[0], 'V');
  const testGate = part.testGateVoltage === null ? '' : ` at VGS = ${part.testGateVoltage} V`;
  return [
    ['VDSS', valueWithUnit(part.drainVoltage, 'V')],
    ['ID at 25 °C', valueWithUnit(part.drainCurrent, 'A')],
    ['RDS(on) max', `${valueWithUnit(part.onResistanceMilliohms, 'mΩ')}${testGate}`],
    ['VGS(th)', threshold + (bounds.length === 1 ? ' (one bound)' : '')],
    ['Gate charge', valueWithUnit(part.gateCharge, 'nC')],
    ['Max power', valueWithUnit(part.powerDissipation, 'W')],
    ['Max junction temp.', valueWithUnit(part.junctionTemperature, '°C')],
  ];
}
