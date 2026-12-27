import * as THREE from 'three';

export function faceResize(start, axis, sign, distance, { symmetric, uniform, min, max }) {
  const size = [...start.size];
  const extent = Math.max(.001, start.bounds.max.getComponent(axis) - start.bounds.min.getComponent(axis));
  const sizeDelta = distance * sign / extent * (symmetric || uniform ? 2 : 1);
  if (uniform) {
    const low = Math.max(...size.map((value) => min / value)), high = Math.min(...size.map((value) => max / value));
    const ratio = THREE.MathUtils.clamp((size[axis] + sizeDelta) / size[axis], low, high);
    for (let i = 0; i < 3; i++) size[i] *= ratio;
  } else size[axis] = THREE.MathUtils.clamp(size[axis] + sizeDelta, min, max);
  const pivot = start.bounds.getCenter(new THREE.Vector3());
  if (!symmetric && !uniform) pivot.setComponent(axis, (sign > 0 ? start.bounds.min : start.bounds.max).getComponent(axis));
  const change = new THREE.Vector3(...size.map((value, i) => (start.size[i] - value) * pivot.getComponent(i)));
  const position = change.applyQuaternion(start.orientation).add(start.position);
  return { size, position };
}

export function createFaceResizer(view, onTransform, onCommit, limits) {
  const group = new THREE.Group();
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  const colors = ['#d38054', '#389e78', '#4b82b7'];
  for (let axis = 0; axis < 3; axis++) for (const sign of [-1, 1]) {
    const material = new THREE.MeshBasicMaterial({ color: new THREE.Color(colors[axis]).lerp(new THREE.Color('#fff'), sign < 0 ? .26 : 0), depthTest: false });
    const handle = new THREE.Mesh(geometry, material);
    handle.userData = { axis, sign };
    handle.renderOrder = 20;
    group.add(handle);
  }
  group.visible = false;
  view.scene.add(group);
  const canvas = view.renderer.domElement, camera = view.camera;
  const ray = new THREE.Raycaster();
  let selected, drag;

  function layout() {
    if (!selected) return;
    selected.updateMatrixWorld(true);
    const bounds = selected.geometry.boundingBox;
    for (const handle of group.children) {
      const { axis, sign } = handle.userData;
      const center = bounds.getCenter(new THREE.Vector3());
      center.setComponent(axis, (sign > 0 ? bounds.max : bounds.min).getComponent(axis));
      selected.localToWorld(center);
      const outward = new THREE.Vector3().setComponent(axis, sign).applyQuaternion(selected.quaternion);
      const scale = 17 * center.distanceTo(camera.position) * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) / Math.max(100, canvas.clientHeight);
      handle.position.copy(center).addScaledVector(outward, scale * .53);
      handle.quaternion.copy(selected.quaternion);
      handle.scale.setScalar(scale);
    }
    group.updateMatrixWorld(true);
  }

  const projection = (point, rect) => {
    const { x, y } = point.clone().project(camera);
    return new THREE.Vector2((x + 1) * rect.width / 2, (1 - y) * rect.height / 2);
  };
  canvas.addEventListener('pointerdown', (event) => {
    if (!selected || event.button !== 0 || drag) return;
    layout();
    const rect = canvas.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2((event.clientX - rect.x) * 2 / rect.width - 1,
      1 - (event.clientY - rect.y) * 2 / rect.height), camera);
    const handle = ray.intersectObjects(group.children)[0]?.object;
    if (!handle) return;
    const { axis, sign } = handle.userData;
    const direction = new THREE.Vector3().setComponent(axis, 1).applyQuaternion(selected.quaternion);
    const length = Math.max(1, selected.geometry.boundingBox.getSize(new THREE.Vector3()).getComponent(axis) * selected.scale.getComponent(axis));
    const start = projection(handle.position, rect);
    const delta = projection(handle.position.clone().addScaledVector(direction, length), rect).sub(start).multiplyScalar(1 / length);
    if (delta.length() < .125) delta.set(0, -Math.max(.125, handle.scale.x > 0 ? 8 / handle.scale.x : 1) * sign);
    drag = { part: selected, axis, sign, delta, pointer: new THREE.Vector2(event.clientX, event.clientY),
      size: selected.scale.toArray(), position: selected.position.clone(), bounds: selected.geometry.boundingBox.clone(),
      orientation: selected.quaternion.clone(), id: event.pointerId };
    view.orbit.enabled = false;
    canvas.setPointerCapture(event.pointerId);
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
  canvas.addEventListener('pointermove', (event) => {
    if (!drag || drag.id !== event.pointerId) return;
    const pixels = new THREE.Vector2(event.clientX, event.clientY).sub(drag.pointer);
    const distance = pixels.dot(drag.delta) / drag.delta.lengthSq();
    const result = faceResize(drag, drag.axis, drag.sign, distance,
      { ...limits(), symmetric: event.altKey, uniform: event.shiftKey });
    drag.part.scale.fromArray(result.size);
    drag.part.position.copy(result.position);
    onTransform();
    layout();
    view.render();
    event.stopImmediatePropagation();
  }, true);
  canvas.addEventListener('pointerup', (event) => {
    if (!drag || drag.id !== event.pointerId) return;
    event.stopImmediatePropagation();
    canvas.releasePointerCapture(event.pointerId);
  }, true);
  canvas.addEventListener('lostpointercapture', (event) => {
    if (!drag || drag.id !== event.pointerId) return;
    drag = null;
    view.orbit.enabled = true;
    onCommit();
  });
  view.orbit.addEventListener('change', () => { if (selected) { layout(); view.render(); } });
  new ResizeObserver(() => { if (selected) { layout(); view.render(); } }).observe(canvas);
  return (part) => {
    selected = part;
    group.visible = Boolean(part);
    if (part) { part.geometry.computeBoundingBox(); layout(); }
  };
}
