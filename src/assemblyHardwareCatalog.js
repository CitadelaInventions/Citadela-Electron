import * as THREE from 'three';
import { fastenerAsset, fastenerLengths, fastenerSizes, fastenerStyles } from './assemblyFasteners.js';
import { disposeAssemblyAssets } from './assemblyAssets.js';
import { motionEnabled } from './interfaceMotion.js';

export function installAssemblyHardwareCatalog(panel, insert) {
  const dialog = document.createElement('dialog');
  dialog.className = 'assembly-hardware';
  dialog.setAttribute('aria-label', 'Fastener catalog');
  dialog.innerHTML = `<header><h2>Fastener catalog</h2><button type="button" class="pcb-tool" data-close>Close</button></header>
    <div class="assembly-hardware-layout">
      <nav aria-label="Fastener styles">${Object.entries(fastenerStyles).map(([id, title]) =>
        `<button type="button" class="pcb-tool" data-style="${id}" aria-pressed="false">${title}</button>`).join('')}</nav>
      <div class="assembly-hardware-preview" aria-hidden="true"></div>
      <div class="assembly-fastener-settings">
        <strong></strong>
        <label>Thread diameter <select name="diameter">${fastenerSizes.map((n) => `<option value="${n}">M${n}</option>`).join('')}</select></label>
        <label>Shank length <select name="length">${fastenerLengths.map((n) => `<option value="${n}">${n} mm</option>`).join('')}</select></label>
        <button type="button" class="pcb-tool pcb-route-tool" data-insert>Add fastener</button>
      </div>
    </div>`;
  panel.append(dialog);
  const diameter = dialog.querySelector('[name=diameter]'), length = dialog.querySelector('[name=length]');
  const host = dialog.querySelector('.assembly-hardware-preview');
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#ebf4f1');
  const camera = new THREE.PerspectiveCamera(33, 1, .1, 1500);
  const light = new THREE.DirectionalLight('#fff8e4', 2.5);
  light.position.set(6, 8, 4);
  scene.add(new THREE.HemisphereLight('#f5fffb', '#687d82', 2.4), light);
  let style = 'socket', renderer, preview, frame;
  diameter.value = '3'; length.value = '12';
  const reference = () => `${style}:${diameter.value}:${length.value}`;
  function draw() {
    if (!renderer || !dialog.open) return;
    renderer.render(scene, camera);
  }
  function animate() {
    frame = undefined;
    if (!motionEnabled() || !dialog.open || !preview) return;
    preview.object.rotation.y += .011;
    draw(); frame = requestAnimationFrame(animate);
  }
  function refresh() {
    for (const button of dialog.querySelectorAll('[data-style]')) button.setAttribute('aria-pressed', String(button.dataset.style === style));
    length.disabled = ['washer', 'nut'].includes(style);
    if (preview) { scene.remove(preview.object); disposeAssemblyAssets([preview]); }
    preview = fastenerAsset(reference());
    dialog.querySelector('strong').textContent = preview.name;
    scene.add(preview.object);
    const bounds = new THREE.Box3().setFromObject(preview.object), middle = bounds.getCenter(new THREE.Vector3());
    const scale = Math.max(3, bounds.getBoundingSphere(new THREE.Sphere()).radius);
    const w = Math.max(1, host.clientWidth), h = Math.max(1, host.clientHeight);
    if (renderer) renderer.setSize(w, h);
    camera.aspect = w / h; camera.updateProjectionMatrix();
    camera.position.copy(middle).add(new THREE.Vector3(1, .7, 1.65).normalize().multiplyScalar(scale * 4.6));
    camera.lookAt(middle);
    draw();
    if (!frame) animate();
  }
  dialog.addEventListener('change', refresh);
  dialog.addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.hasAttribute('data-close')) dialog.close();
    if (button.dataset.style) { style = button.dataset.style; refresh(); }
    if (button.hasAttribute('data-insert')) { dialog.close(); insert(reference()); }
  });
  dialog.addEventListener('close', () => { if (frame) cancelAnimationFrame(frame); frame = undefined; });
  return {
    open() {
      dialog.showModal();
      if (!renderer) try {
        renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'low-power' });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
        host.append(renderer.domElement);
      } catch { host.hidden = true; }
      refresh();
    },
    close() { if (dialog.open) dialog.close(); },
  };
}
