export const DEFAULT_PARTICLE_SIZE_SCALE = 1;
export const MIN_PARTICLE_SIZE_SCALE = 0.5;
export const MAX_PARTICLE_SIZE_SCALE = 6;

export function validParticleSizeScale(value) {
  const scale = Number(value);
  return Number.isFinite(scale) &&
    scale >= MIN_PARTICLE_SIZE_SCALE && scale <= MAX_PARTICLE_SIZE_SCALE;
}

export function formatParticleSizeScale(value) {
  return `${Number(value).toFixed(2).replace(/\.?0+$/, '')}×`;
}

// Growing additive points cover more pixels. Reduce their opacity enough to
// keep dense wires readable while still making enlarged markers brighter.
export function opacityForParticleSize(baseOpacity, scale) {
  return Math.min(1, baseOpacity / scale ** 1.5);
}
