import * as THREE from 'three';
import { COPPER_ATOMS_PER_M3 } from './electronPhysics.js';
import { attachElectronScattering, COPPER_SCATTERING_SECONDS } from './electronScattering.js';
import { DEFAULT_METERS_PER_UNIT } from './timePhysics.js';
import { opacityForParticleSize, validParticleSizeScale } from './particleSize.js';

// A finite physical sample can show one glyph per estimated conduction electron.
// The full wire cannot: it holds roughly 10^20 mobile electrons per centimetre.
export const MICROSCOPE_SIDE_NM = 2;
export const MICROSCOPE_DISPLAY_SIDE_UNITS = 1.3;
const MICROSCOPE_POINT_SIZE = 0.028;

const halton = (index, base) => {
  let fraction = 1;
  let result = 0;
  for (let value = index; value > 0; value = Math.floor(value / base)) {
    fraction /= base;
    result += fraction * (value % base);
  }
  return result;
};

function dotTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 32;
  const context = canvas.getContext('2d');
  const gradient = context.createRadialGradient(16, 16, 0, 16, 16, 15);
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(0.56, 'rgba(255,255,255,0.96)');
  gradient.addColorStop(0.86, 'rgba(255,255,255,0.4)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  context.fillStyle = gradient;
  context.fillRect(0, 0, 32, 32);
  return new THREE.CanvasTexture(canvas);
}

/**
 * A 2 nm copper cube at an enlarged display scale with sampled free flights.
 */
export function createElectronMicroscopeSample(scatteringClock = { value: 0 }) {
  const sideNm = MICROSCOPE_SIDE_NM;
  const sideMeters = sideNm * 1e-9;
  const expectedMobileElectrons = COPPER_ATOMS_PER_M3 * sideMeters ** 3;
  const renderedElectrons = Math.round(expectedMobileElectrons);
  const magnification = MICROSCOPE_DISPLAY_SIDE_UNITS * DEFAULT_METERS_PER_UNIT / sideMeters;
  const group = new THREE.Group();
  group.name = `Magnified ${sideNm} nm copper electron sample`;

  const cubeGeometry = new THREE.BoxGeometry(
    MICROSCOPE_DISPLAY_SIDE_UNITS,
    MICROSCOPE_DISPLAY_SIDE_UNITS,
    MICROSCOPE_DISPLAY_SIDE_UNITS,
  );
  const shell = new THREE.Mesh(cubeGeometry, new THREE.MeshBasicMaterial({
    color: 0x15394a, transparent: true, opacity: 0.28, depthWrite: false,
    side: THREE.BackSide,
  }));
  shell.renderOrder = 17;
  group.add(shell);

  const edge = new THREE.LineSegments(new THREE.EdgesGeometry(cubeGeometry),
    new THREE.LineBasicMaterial({ color: 0x9cecf1, transparent: true, opacity: 0.92,
      depthTest: false }));
  edge.renderOrder = 19;
  group.add(edge);

  const positions = new Float32Array(renderedElectrons * 3);
  const colors = new Float32Array(renderedElectrons * 3);
  const displaySide = MICROSCOPE_DISPLAY_SIDE_UNITS * 0.88;
  for (let index = 0; index < renderedElectrons; index += 1) {
    // Low-discrepancy positions avoid an invented regular atomic lattice.
    const seed = index + 1;
    positions[index * 3] = (halton(seed, 2) - 0.5) * displaySide;
    positions[index * 3 + 1] = (halton(seed, 3) - 0.5) * displaySide;
    positions[index * 3 + 2] = (halton(seed, 5) - 0.5) * displaySide;
    const brightness = 0.66 + 0.34 * halton(seed, 7);
    colors[index * 3] = 0.34 * brightness;
    colors[index * 3 + 1] = 0.93 * brightness;
    colors[index * 3 + 2] = brightness;
  }
  const dotGeometry = new THREE.BufferGeometry();
  dotGeometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  dotGeometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const texture = dotTexture();
  const dots = new THREE.Points(dotGeometry, new THREE.PointsMaterial({
    size: MICROSCOPE_POINT_SIZE, map: texture, vertexColors: true,
    transparent: true, opacity: 0.95, depthWrite: false,
    sizeAttenuation: true, blending: THREE.AdditiveBlending,
  }));
  const halfSide = MICROSCOPE_DISPLAY_SIDE_UNITS / 2;
  const bounds = [halfSide, halfSide, halfSide];
  const amplitude = [0.16, 0.16, 0.16];
  attachElectronScattering(dots.material, scatteringClock, amplitude, { bounds });
  dots.renderOrder = 18;
  dots.frustumCulled = false;
  dots.name = `${renderedElectrons} displayed electrons in ${sideNm} nm cube`;
  group.add(dots);

  // Show recent collision corners for a subset of the moving sample so the
  // trails remain legible. They use the same GPU seeds as the corresponding dots.
  const trailPositions = [];
  const trailColors = [];
  const carrierIds = [];
  const carrierHistory = [];
  for (let index = 0; index < renderedElectrons; index += 19) {
    for (let segment = 0; segment < 4; segment += 1) {
      for (let age = segment; age <= segment + 1; age += 1) {
        trailPositions.push(...positions.subarray(index * 3, index * 3 + 3));
        carrierIds.push(index);
        carrierHistory.push(age);
        const brightness = 1 - age * 0.19;
        trailColors.push(0.39 * brightness, 0.89 * brightness, brightness);
      }
    }
  }
  const trailGeometry = new THREE.BufferGeometry();
  trailGeometry.setAttribute('position', new THREE.Float32BufferAttribute(trailPositions, 3));
  trailGeometry.setAttribute('color', new THREE.Float32BufferAttribute(trailColors, 3));
  trailGeometry.setAttribute('carrierId', new THREE.Float32BufferAttribute(carrierIds, 1));
  trailGeometry.setAttribute('carrierHistory', new THREE.Float32BufferAttribute(carrierHistory, 1));
  const trailMaterial = new THREE.LineBasicMaterial({
    vertexColors: true, transparent: true, opacity: 0.65, depthTest: false, depthWrite: false,
  });
  attachElectronScattering(trailMaterial, scatteringClock, amplitude, { bounds, trails: true });
  const trails = new THREE.LineSegments(trailGeometry, trailMaterial);
  trails.name = 'Recent modeled collision paths';
  trails.renderOrder = 18;
  trails.frustumCulled = false;
  group.add(trails);

  let tintKey = '';
  function setParticleSizeScale(value) {
    if (!validParticleSizeScale(value)) return false;
    const scale = Number(value);
    dots.material.size = MICROSCOPE_POINT_SIZE * scale;
    dots.material.opacity = opacityForParticleSize(0.95, scale);
    return true;
  }
  function setTint(colorHex) {
    const key = /^#[0-9a-f]{6}$/i.test(colorHex || '') ? colorHex.toLowerCase() : '#57edff';
    if (key === tintKey) return;
    tintKey = key;
    const tint = [1, 3, 5].map((at) => Number.parseInt(key.slice(at, at + 2), 16) / 255);
    for (let index = 0; index < renderedElectrons; index += 1) {
      const brightness = 0.66 + 0.34 * halton(index + 1, 7);
      colors[index * 3] = tint[0] * brightness;
      colors[index * 3 + 1] = tint[1] * brightness;
      colors[index * 3 + 2] = tint[2] * brightness;
    }
    dotGeometry.attributes.color.needsUpdate = true;
  }

  const guideGeometry = new THREE.BufferGeometry();
  guideGeometry.setAttribute('position', new THREE.Float32BufferAttribute(
    [0, -0.65, -1.30, 0, -0.65, -0.65], 3));
  const guide = new THREE.Line(guideGeometry,
    new THREE.LineDashedMaterial({ color: 0x75d5df, dashSize: 0.08, gapSize: 0.05,
      transparent: true, opacity: 0.75 }));
  guide.computeLineDistances();
  group.add(guide);

  const summary = Object.freeze({
    sideNm,
    sampleVolumeNm3: sideNm ** 3,
    expectedMobileElectrons,
    renderedElectrons,
    magnification,
    displayedTrajectories: carrierIds.length / 8,
    meanScatteringSeconds: COPPER_SCATTERING_SECONDS,
  });

  function dispose() {
    dotGeometry.dispose();
    cubeGeometry.dispose();
    edge.geometry.dispose();
    shell.material.dispose();
    edge.material.dispose();
    dots.material.dispose();
    trailGeometry.dispose();
    trailMaterial.dispose();
    texture.dispose();
    guideGeometry.dispose();
    guide.material.dispose();
  }

  return { group, summary, setTint, setParticleSizeScale, dispose };
}
