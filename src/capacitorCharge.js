import * as THREE from 'three';

const MARKERS_PER_PLATE = 32;
const PLATE_FACE_X = 0.147;
const PLATE_CONNECTION_X = 0.225;
const INSET_HEIGHT = 0.47;
const POINT_SIZE = 0.052;

function symbolTexture(positive) {
  const width = 32;
  const pixels = new Uint8Array(width * width * 4);
  for (let y = 0; y < width; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const dx = Math.abs(x - 15.5);
      const dy = Math.abs(y - 15.5);
      const alpha = positive
        ? Math.max(0, Math.min(1, 3.5 - Math.min(dx, dy), 12.5 - Math.max(dx, dy)))
        : Math.max(0, Math.min(1, 13.5 - Math.hypot(dx, dy)));
      pixels.set([255, 255, 255, Math.round(255 * alpha)], (y * width + x) * 4);
    }
  }
  const texture = new THREE.DataTexture(pixels, width, width);
  texture.needsUpdate = true;
  return texture;
}

function chargePoints(count, color, positive) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3)
    .setUsage(THREE.DynamicDrawUsage));
  geometry.setDrawRange(0, 0);
  const material = new THREE.PointsMaterial({ size: POINT_SIZE, color, map: symbolTexture(positive),
    transparent: true, alphaTest: 0.25, depthTest: false, depthWrite: false });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  points.renderOrder = 23;
  return points;
}

function positionMarker(attribute, vertex, side, index, progress) {
  // Spread the samples across the plate face as the representative population grows.
  const slot = index * 13 % MARKERS_PER_PLATE;
  const y = ((slot % 8) - 3.5) * 0.078;
  const z = (Math.floor(slot / 8) - 1.5) * 0.106;
  if (progress < 0.62) {
    const alongLead = progress / 0.62;
    attribute.setXYZ(vertex, side * THREE.MathUtils.lerp(0.65, PLATE_CONNECTION_X, alongLead),
      0, THREE.MathUtils.lerp(0.55, INSET_HEIGHT, alongLead));
  } else {
    const acrossPlate = (progress - 0.62) / 0.38;
    attribute.setXYZ(vertex, side * THREE.MathUtils.lerp(PLATE_CONNECTION_X, PLATE_FACE_X, acrossPlate),
      y * acrossPlate, INSET_HEIGHT + z * acrossPlate);
  }
}

export function createCapacitorChargePresentation() {
  const electrons = chargePoints(MARKERS_PER_PLATE + 1, 0x49d5ff, false);
  const positiveCharge = chargePoints(MARKERS_PER_PLATE, 0xffc15c, true);
  electrons.name = 'Capacitor excess electrons and departing electrons';
  positiveCharge.name = 'Capacitor positive surface charge';
  const group = new THREE.Group();
  group.add(electrons, positiveCharge);
  let previousVoltage;
  let previousTransfer;
  let settledCount = 0;
  let negativePlate = '';

  function update(voltage, transferring) {
    const value = Number.isFinite(voltage) ? voltage : 0;
    if (value === previousVoltage && transferring === previousTransfer) return;
    previousVoltage = value;
    previousTransfer = transferring;
    const magnitude = Math.abs(value);
    // Scale marker density to this component's charge at 2 V. The behavior
    // card reports the solved plate charge in coulombs.
    const fill = magnitude > 1e-6 ? MARKERS_PER_PLATE * (magnitude / (magnitude + 2)) : 0;
    const side = Math.sign(value);
    const whole = Math.floor(fill);
    const part = fill - whole;
    settledCount = whole + Number(!transferring && part > 0);
    negativePlate = fill === 0 ? '' : side > 0 ? 'b' : 'a';
    const dots = electrons.geometry.attributes.position;
    const pluses = positiveCharge.geometry.attributes.position;
    for (let index = 0; index < settledCount; index += 1) {
      positionMarker(dots, index, side, index, 1);
      positionMarker(pluses, index, -side, index, 1);
    }
    let dotCount = settledCount;
    let plusCount = settledCount;
    if (transferring && part > 0) {
      positionMarker(dots, dotCount++, side, whole, part);
      positionMarker(dots, dotCount++, -side, whole, 1 - part);
      if (part > 0.35) positionMarker(pluses, plusCount++, -side, whole, 1);
    }
    electrons.geometry.setDrawRange(0, dotCount);
    positiveCharge.geometry.setDrawRange(0, plusCount);
    dots.needsUpdate = true;
    pluses.needsUpdate = true;
  }

  function setSize(scale) {
    electrons.material.size = positiveCharge.material.size = POINT_SIZE * scale;
  }

  return { group, update, setSize, get settledCount() { return settledCount; },
    get negativePlate() { return negativePlate; } };
}
