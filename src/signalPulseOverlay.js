import * as THREE from 'three';
import { usePointSizeAttribute } from './pointSize.js';

const CAPACITY = 16_384;

export function createSignalPulseOverlay(scene) {
  const positions = new Float32Array(CAPACITY * 3);
  const colors = new Float32Array(CAPACITY * 3);
  const sizes = new Float32Array(CAPACITY);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute('pointSizeScale', new THREE.BufferAttribute(sizes, 1).setUsage(THREE.DynamicDrawUsage));
  const size = 32;
  const sprite = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const r = Math.hypot((x + 0.5) * 2 / size - 1, (y + 0.5) * 2 / size - 1);
      sprite.set([255, 255, 255, Math.round(255 * Math.max(0, Math.min(1, (1 - r) / 0.25)))],
        (y * size + x) * 4);
    }
  }
  const texture = new THREE.DataTexture(sprite, size, size);
  texture.needsUpdate = true;
  const material = new THREE.PointsMaterial({ size: 0.14, map: texture,
    transparent: true, depthTest: false, depthWrite: false, vertexColors: true });
  usePointSizeAttribute(material);
  const points = new THREE.Points(geometry, material);
  points.name = 'Signal flow pulses';
  points.renderOrder = 8;
  points.frustumCulled = false;
  scene.add(points);
  let count = 0;

  function add(x, y, z, tint, brightness, sizeScale = 1) {
    if (count === CAPACITY) return;
    sizes[count] = sizeScale;
    const cell = count++ * 3;
    positions[cell] = x;
    positions[cell + 1] = y;
    positions[cell + 2] = z;
    // Keep the pulse distinct against the pale board and the copper below.
    colors[cell] = tint[0] * brightness * 0.62;
    colors[cell + 1] = tint[1] * brightness * 0.91;
    colors[cell + 2] = tint[2] * brightness;
  }

  return {
    render(visible, wires, components) {
      if (!visible) {
        points.visible = false;
        return;
      }
      count = 0;
      wires(add);
      components(add);
      geometry.setDrawRange(0, count);
      points.visible = count > 0;
      geometry.attributes.position.needsUpdate = true;
      geometry.attributes.color.needsUpdate = true;
      geometry.attributes.pointSizeScale.needsUpdate = true;
    },
    setSizeScale(scale) { material.size = 0.14 * Math.sqrt(scale); },
    dispose() {
      scene.remove(points);
      material.dispose();
      texture.dispose();
      geometry.dispose();
    },
  };
}
