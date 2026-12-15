import catalog from './data/bjts.json' with { type: 'json' };

export const bjtModels = catalog.models;
const modelsByName = new Map(bjtModels.map((part) => [part.model, part]));

export const isBjtType = (type) => type === 'npn' || type === 'pnp';
export const bjtBaseType = (part) => part.channel.toLowerCase();
export const getBjtModel = (model) => modelsByName.get(model);
export const bjtBadge = (part) => part.status === 'Revisar' ? 'Check datasheet' : '';

export function applyBjtPreset(component, part) {
  component.name = part.model;
  component.partNumber = part.model;
  component.bjtModel = part.model;
  if (Number.isFinite(part.gainMin)) {
    component.params.beta = (part.gainMin + (part.gainMax ?? part.gainMin)) / 2;
  }
}

const unit = (value, units) => value == null ? '—' : `${value} ${units}`;

export function bjtRatings(part) {
  const gain = part.gainMax == null || part.gainMin === part.gainMax
    ? `${part.gainMin ?? '—'}` : `${part.gainMin} to ${part.gainMax}`;
  const gainTest = part.gainTestCurrent == null ? '' : ` at IC = ${part.gainTestCurrent} mA`;
  return [
    ['VCEO', unit(part.collectorEmitterVoltage, 'V')],
    ['IC continuous', unit(part.collectorCurrent, 'A')],
    ['hFE', gain + gainTest],
    ['VCE(sat) max', unit(part.saturationVoltage, 'V')],
    ['VCBO', unit(part.collectorBaseVoltage, 'V')],
    ['VEBO', unit(part.emitterBaseVoltage, 'V')],
    ['Transition frequency', unit(part.transitionFrequency, 'MHz')],
    ['Max power', unit(part.powerDissipation, 'W')],
    ['Max junction temp.', unit(part.junctionTemperature, '°C')],
    ['Complementary part', part.complement === '-' ? '—' : part.complement],
  ];
}
