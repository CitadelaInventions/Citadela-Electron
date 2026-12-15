import * as THREE from 'three';
import { COPPER_ATOMS_PER_M3, COPPER_RESISTIVITY_OHM_METERS,
  ELEMENTARY_CHARGE_COULOMBS } from './electronPhysics.js';

const ELECTRON_MASS_KG = 9.109_383_7139e-31;
// Drude estimate for annealed copper at 20 °C, with one carrier per atom.
export const COPPER_SCATTERING_SECONDS = ELECTRON_MASS_KG /
  (COPPER_ATOMS_PER_M3 * ELEMENTARY_CHARGE_COULOMBS ** 2 * COPPER_RESISTIVITY_OHM_METERS);
export const SCATTERING_TIME_EXPANSION = 4e12;
const FLIGHTS = 32;
const PROFILES = 32;
const PERIOD = FLIGHTS * 1024;

export function scatteringTime(modelSeconds) {
  return Number.isFinite(modelSeconds) && modelSeconds >= 0
    ? (modelSeconds / (COPPER_SCATTERING_SECONDS * SCATTERING_TIME_EXPANSION)) % PERIOD : 0;
}

function flightSchedules() {
  // Sample exponential flight times once. Normalizing each schedule gives it
  // one mean free-flight unit per event and a common period for GPU playback.
  const data = new Float32Array((FLIGHTS + 1) * PROFILES);
  let state = 0x726f7574;
  for (let profile = 0; profile < PROFILES; profile += 1) {
    const start = profile * (FLIGHTS + 1);
    let elapsed = 0;
    for (let step = 1; step <= FLIGHTS; step += 1) {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      elapsed += -Math.log1p(-((state >>> 0) + 0.5) / 4294967296);
      data[start + step] = elapsed;
    }
    for (let step = 1; step < FLIGHTS; step += 1) data[start + step] *= FLIGHTS / elapsed;
    data[start + FLIGHTS] = FLIGHTS;
  }
  const texture = new THREE.DataTexture(data, FLIGHTS + 1, PROFILES, THREE.RedFormat, THREE.FloatType);
  texture.needsUpdate = true;
  return texture;
}

const scheduleTexture = flightSchedules();
const scatteringGLSL = `
  uniform float carrierTime;
  uniform vec3 carrierAmplitude;
  uniform vec3 carrierBounds;
  uniform sampler2D carrierSchedules;

  uint carrierHash(uint value) {
    value ^= value >> 16;
    value *= 0x7feb352du;
    value ^= value >> 15;
    value *= 0x846ca68bu;
    return value ^ (value >> 16);
  }

  float carrierRandom(uint seed) {
    return float(carrierHash(seed) >> 8) * (1.0 / 16777216.0);
  }

  vec3 carrierWaypoint(uint seed, int index) {
    uint eventSeed = uint((index + ${PERIOD}) % ${PERIOD}) * 0x9e3779b9u;
    uint key = carrierHash(seed) ^ eventSeed;
    return 2.0 * vec3(carrierRandom(key), carrierRandom(key ^ 0x6abed112u),
      carrierRandom(key ^ 0x3f9120bau)) - 1.0;
  }

  vec3 carrierFlight(uint seed, int history) {
    float clock = mod(carrierTime + ${FLIGHTS}.0 * carrierRandom(seed ^ 0x13371983u), ${PERIOD}.0);
    int block = int(clock / ${FLIGHTS}.0);
    float withinBlock = clock - float(block * ${FLIGHTS});
    int profile = int(seed % ${PROFILES}u);
    int low = 0;
    int high = ${FLIGHTS - 1};
    for (int step = 0; step < 5; step++) {
      int mid = (low + high + 1) / 2;
      if (texelFetch(carrierSchedules, ivec2(mid, profile), 0).r <= withinBlock) low = mid;
      else high = mid - 1;
    }
    int current = block * ${FLIGHTS} + low;
    if (history > 0) return carrierWaypoint(seed, current - history + 1);
    float a = texelFetch(carrierSchedules, ivec2(low, profile), 0).r;
    float b = texelFetch(carrierSchedules, ivec2(low + 1, profile), 0).r;
    return mix(carrierWaypoint(seed, current), carrierWaypoint(seed, current + 1),
      (withinBlock - a) / (b - a));
  }

  vec3 carrierPosition(vec3 center, uint seed, int history) {
    vec3 displaced = center + carrierAmplitude * carrierFlight(seed, history);
    if (carrierBounds.x <= 0.0) return displaced;
    // Keep sample-window markers inside the visible box without snapping.
    return carrierBounds - abs(mod(displaced + carrierBounds, 4.0 * carrierBounds) -
      2.0 * carrierBounds);
  }
`;

/** Place rendered carriers along GPU-evaluated free flights around their solved drift. */
export function attachElectronScattering(material, clock, amplitude,
  { bounds, trails = false, stableIds = false } = {}) {
  const travel = new THREE.Vector3(...amplitude);
  const limits = new THREE.Vector3(...(bounds ?? [0, 0, 0]));
  material.onBeforeCompile = (shader) => {
    shader.uniforms.carrierTime = clock;
    shader.uniforms.carrierAmplitude = { value: travel };
    shader.uniforms.carrierBounds = { value: limits };
    shader.uniforms.carrierSchedules = { value: scheduleTexture };
    const attrs = [trails || stableIds ? 'attribute float carrierId;' : '',
      trails ? 'attribute float carrierHistory;' : ''].join(' ');
    const seed = trails || stableIds ? 'uint(carrierId)' : 'uint(gl_VertexID)';
    const sample = `${seed}, ${trails ? 'int(carrierHistory)' : '0'}`;
    shader.vertexShader = `${attrs}\n${scatteringGLSL}\n${shader.vertexShader}`.replace(
      '#include <begin_vertex>', `vec3 transformed = carrierPosition(position, ${sample});`,
    );
  };
  material.customProgramCacheKey = () => trails ? 'carrier-flight-history'
    : stableIds ? 'carrier-flight-stable-ids' : 'carrier-flight';
  return travel;
}
