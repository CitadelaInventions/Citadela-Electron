import * as THREE from 'three';
import { COPPER_ATOMS_PER_M3 } from './electronPhysics.js';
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
 * A 2 nm copper cube at an enlarged display scale. Dots indicate the expected
 * conduction-electron occupancy of this finite sample, not measured quantum
 * positions or trajectories. Their physical size and spacing are not to scale.
 */
export function createElectronMicroscopeSample() {
  const sideNm = MICROSCOPE_SIDE_NM;
  const sideMeters = sideNm * 1e-9;
  const expectedMobileElectrons = COPPER_ATOMS_PER_M3 * sideMeters ** 3;
  const renderedElectrons = Math.round(expectedMobileElectrons);
  const magnification = MICROSCOPE_DISPLAY_SIDE_UNITS * 0.01 / sideMeters;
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
  dots.renderOrder = 18;
  dots.name = `${renderedElectrons} displayed electrons in ${sideNm} nm cube`;
  group.add(dots);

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
  });

  function dispose() {
    dotGeometry.dispose();
    cubeGeometry.dispose();
    edge.geometry.dispose();
    shell.material.dispose();
    edge.material.dispose();
    dots.material.dispose();
    texture.dispose();
    guideGeometry.dispose();
    guide.material.dispose();
  }

  return { group, summary, setTint, setParticleSizeScale, dispose };
}
