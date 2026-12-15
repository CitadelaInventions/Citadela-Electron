import { DEFAULT_METERS_PER_UNIT } from './timePhysics.js';

// Material-dependent estimates for solid copper, not a count of rendered dots.
// Density: https://physics.nist.gov/cgi-bin/Star/compos.pl?matno=029&mode=text
// Atomic weight/number: https://physics.nist.gov/PhysRefData/Handbook/Tables/coppertable1.htm
// Exact SI constants: https://physics.nist.gov/cuu/Constants/Value/e.html
// Copper conduction commonly assumes one mobile electron per atom:
// https://openstax.org/books/university-physics-volume-2/pages/9-2-model-of-conduction-in-metals
export const ELEMENTARY_CHARGE_COULOMBS = 1.602_176_634e-19;
export const AVOGADRO_CONSTANT_PER_MOL = 6.022_140_76e23;
export const COPPER_DENSITY_KG_PER_M3 = 8_960;
export const COPPER_MOLAR_MASS_KG_PER_MOL = 0.063_546;
export const COPPER_ATOMIC_NUMBER = 29;
export const COPPER_ATOMS_PER_M3 =
  COPPER_DENSITY_KG_PER_M3 / COPPER_MOLAR_MASS_KG_PER_MOL * AVOGADRO_CONSTANT_PER_MOL;
export const DEFAULT_WIRE_AREA_MM2 = 1;
export const COPPER_RESISTIVITY_OHM_METERS = 1.724e-8; // Annealed copper at 20 °C.

export function copperResistanceOhms(sceneUnits, areaMm2 = DEFAULT_WIRE_AREA_MM2) {
  if (!Number.isFinite(sceneUnits) || sceneUnits <= 0 ||
      !Number.isFinite(areaMm2) || areaMm2 <= 0) return null;
  return COPPER_RESISTIVITY_OHM_METERS * sceneUnits * DEFAULT_METERS_PER_UNIT /
    (areaMm2 * 1e-6);
}

function validMaterial({ areaMm2, mobileElectronsPerAtom, metersPerUnit } = {}) {
  return Number.isFinite(areaMm2) && areaMm2 > 0 &&
    Number.isFinite(mobileElectronsPerAtom) && mobileElectronsPerAtom > 0 &&
    mobileElectronsPerAtom <= COPPER_ATOMIC_NUMBER &&
    Number.isFinite(metersPerUnit) && metersPerUnit > 0;
}

/** Copper electron inventory from volume. All values are estimates, not exact integers. */
export function electronInventory(sceneUnits, {
  areaMm2 = DEFAULT_WIRE_AREA_MM2,
  mobileElectronsPerAtom = 1,
  metersPerUnit = DEFAULT_METERS_PER_UNIT,
} = {}) {
  if (!Number.isFinite(sceneUnits) || sceneUnits < 0 ||
    !validMaterial({ areaMm2, mobileElectronsPerAtom, metersPerUnit })) return null;
  const lengthMeters = sceneUnits * metersPerUnit;
  const crossSectionM2 = areaMm2 * 1e-6;
  const conductorVolumeM3 = lengthMeters * crossSectionM2;
  const copperAtoms = COPPER_ATOMS_PER_M3 * conductorVolumeM3;
  return {
    lengthMeters,
    crossSectionM2,
    conductorVolumeM3,
    copperAtoms,
    totalElectrons: copperAtoms * COPPER_ATOMIC_NUMBER,
    mobileElectrons: copperAtoms * mobileElectronsPerAtom,
  };
}

/** Signed mean drift of copper's mobile electrons, opposite conventional current. */
export function electronDriftMetersPerSecond(currentA, {
  areaMm2 = DEFAULT_WIRE_AREA_MM2,
  mobileElectronsPerAtom = 1,
} = {}) {
  if (!Number.isFinite(currentA) || !validMaterial({
    areaMm2, mobileElectronsPerAtom, metersPerUnit: DEFAULT_METERS_PER_UNIT,
  })) return null;
  const mobileDensity = COPPER_ATOMS_PER_M3 * mobileElectronsPerAtom;
  return -currentA / (mobileDensity * ELEMENTARY_CHARGE_COULOMBS * areaMm2 * 1e-6);
}

/** Signed mean displacement over modeled seconds. */
export function electronDriftDistanceMeters(currentA, seconds, options = {}) {
  const speed = electronDriftMetersPerSecond(currentA, options);
  return speed === null || !Number.isFinite(seconds) || seconds < 0
    ? null : speed * seconds;
}

/** Number of electrons crossing a wire section each second, from I = dQ/dt. */
export function electronThroughputPerSecond(currentA) {
  return Number.isFinite(currentA) ? Math.abs(currentA) / ELEMENTARY_CHARGE_COULOMBS : null;
}

const SUPERSCRIPT = { '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴',
  '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹', '-': '⁻' };

/** Human-readable approximate count, deliberately limited to three significant digits. */
export function formatElectronCount(count) {
  if (!Number.isFinite(count) || count < 0) return '—';
  if (count === 0) return '0';
  const [mantissa, exponent] = count.toExponential(2).split('e');
  const power = Number(exponent);
  if (power >= -2 && power <= 3) return Number(count.toPrecision(3)).toLocaleString('en-US');
  return `${mantissa} × 10${String(power).split('').map((digit) => SUPERSCRIPT[digit]).join('')}`;
}

function formatLength(value, perSecond) {
  if (!Number.isFinite(value)) return '—';
  if (value === 0) return `0 ${perSecond ? 'm/s' : 'm'}`;
  const sign = value < 0 ? '−' : '';
  const magnitude = Math.abs(value);
  const scales = [
    [1, 'm'], [1e-3, 'mm'], [1e-6, 'µm'], [1e-9, 'nm'], [1e-12, 'pm'],
  ];
  for (const [scale, unit] of scales) {
    if (magnitude >= scale) {
      return `${sign}${Number((magnitude / scale).toPrecision(3))} ${unit}${perSecond ? '/s' : ''}`;
    }
  }
  return `${sign}${magnitude.toExponential(2)} ${perSecond ? 'm/s' : 'm'}`;
}

export const formatDriftSpeed = (metersPerSecond) => formatLength(metersPerSecond, true);
export const formatDriftDistance = (meters) => formatLength(meters, false);
