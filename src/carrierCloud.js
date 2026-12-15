import * as THREE from 'three';
import { attachElectronScattering } from './electronScattering.js';
import { usePointSizeAttribute } from './pointSize.js';
import { MAX_CLOUD_MARKERS } from './carrierNetwork.js';

export function createCarrierCloud(scene, scatteringClock) {
  const positions = new Float32Array(MAX_CLOUD_MARKERS * 3);
  const colors = new Float32Array(MAX_CLOUD_MARKERS * 4);
  const sizes = new Float32Array(MAX_CLOUD_MARKERS);
  const ids = new Float32Array(MAX_CLOUD_MARKERS);
  const geometry = new THREE.BufferGeometry();
  for (const [name, data, width] of [
    ['position', positions, 3], ['color', colors, 4], ['pointSizeScale', sizes, 1], ['carrierId', ids, 1],
  ]) geometry.setAttribute(name, new THREE.BufferAttribute(data, width).setUsage(THREE.DynamicDrawUsage));
  const width = 32;
  const pixels = new Uint8Array(width * width * 4);
  for (let y = 0; y < width; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const radius = Math.hypot(x - 15.5, y - 15.5) / 15.5;
      const alpha = Math.max(0, Math.min(1, (1 - radius) * 2.6));
      pixels.set([255, 255, 255, Math.round(255 * alpha)], (y * width + x) * 4);
    }
  }
  const texture = new THREE.DataTexture(pixels, width, width);
  texture.needsUpdate = true;
  const material = new THREE.PointsMaterial({ size: 0.026, map: texture,
    transparent: true, depthTest: false, depthWrite: false, vertexColors: true,
    blending: THREE.AdditiveBlending });
  attachElectronScattering(material, scatteringClock, [0.006, 0.006, 0.006], { stableIds: true });
  usePointSizeAttribute(material);
  const points = new THREE.Points(geometry, material);
  points.name = 'Scattered electron cloud across connected conductors';
  points.renderOrder = 19;
  points.frustumCulled = false;
  points.visible = false;
  scene.add(points);
  let count = 0;

  function add(x, y, z, tint, brightness, size, id, interior) {
    if (count === MAX_CLOUD_MARKERS) return;
    positions[count * 3] = x;
    positions[count * 3 + 1] = y;
    positions[count * 3 + 2] = z;
    colors[count * 4] = tint[0] * brightness;
    colors[count * 4 + 1] = tint[1] * brightness;
    colors[count * 4 + 2] = tint[2] * brightness;
    colors[count * 4 + 3] = 0.48 + interior * 0.30;
    sizes[count] = size;
    ids[count] = id % 16777216;
    count += 1;
  }

  return {
    render(visible, draw) {
      points.visible = visible;
      if (!visible) return;
      count = 0;
      draw(add);
      geometry.setDrawRange(0, count);
      for (const attribute of Object.values(geometry.attributes)) {
        attribute.clearUpdateRanges();
        attribute.addUpdateRange(0, count * attribute.itemSize);
        attribute.needsUpdate = true;
      }
    },
    setSizeScale(scale) { material.size = 0.026 * scale; },
    dispose() {
      scene.remove(points);
      material.dispose();
      texture.dispose();
      geometry.dispose();
    },
  };
}
