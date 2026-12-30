import * as THREE from 'three';
import { createBrushCatalog } from './sculptCatalog.js';
import { bakeSculpt, brushes, globalBrush, sculptMesh, sculptPositions, volumeBrush, volumeStamp } from './solidSculpt.js';

const maxStamps = 64;

export function installModelSculpt({ model, view, get, mesh, pick, select, replace, report }) {
  const canvas = view.renderer.domElement;
  const find = (selector) => model.querySelector(selector);
  const control = (key) => find(`[data-model="sculpt-${key}"]`);
  const slider = (key) => find(`[name="sculpt-${key}"]`);
  const catalog = createBrushCatalog(find('.sculpt-catalog'), choose);
  const guide = find('[data-sculpt-guide]');
  const history = [];
  const cursor = new THREE.Mesh(new THREE.RingGeometry(.94, 1, 44),
    new THREE.MeshBasicMaterial({ color: '#40bb9e', side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
  const stamps = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 16, 10),
    new THREE.MeshBasicMaterial({ transparent: true, opacity: .43, depthWrite: false }), maxStamps);
  const pose = new THREE.Object3D();
  cursor.visible = stamps.visible = false;
  stamps.frustumCulled = false;
  stamps.renderOrder = 8;
  view.scene.add(cursor, stamps);
  let active = false, tool = 'raise', axis = 1, preview, frame, stroke, job, morphData;

  function notice(message) { guide.textContent = message; }
  function refreshControls() {
    const whole = globalBrush(tool);
    slider('radius').closest('label').hidden = whole;
    find('#modelSculptAxis').hidden = !whole;
    control('apply').hidden = !whole;
    control('apply').disabled = Boolean(job) || !preview;
    control('undo').disabled = Boolean(job) || !history.length;
    model.toggleAttribute('data-brushing', active);
  }
  function clearPreview() {
    if (!preview) return;
    preview.part.visible = true;
    preview.object.removeFromParent();
    preview.object.geometry.dispose();
    preview.object.material.dispose();
    preview = undefined;
  }
  function stopPointer() {
    if (!stroke) return;
    const { pointerId, orbitEnabled } = stroke;
    stroke = undefined;
    view.orbit.enabled = orbitEnabled;
    if (canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId);
  }
  function reset() {
    stopPointer();
    cancelAnimationFrame(frame);
    frame = undefined;
    job?.cancel();
    job = undefined;
    morphData = undefined;
    clearPreview();
    cursor.visible = stamps.visible = false;
    refreshControls();
    notice(globalBrush(tool) ? 'Drag the body to set the amount. Release to apply.' : 'Hold and drag on a body. Release to apply the stroke.');
  }
  function choose(id) {
    if (job) return;
    tool = id;
    const strength = slider('strength').valueAsNumber;
    slider('strength').min = volumeBrush(tool) ? 0 : -100;
    changeStrength(volumeBrush(tool) ? Math.abs(strength) : strength);
    reset();
    catalog(id);
    if (globalBrush(tool)) queue();
    else view.render();
  }
  function settings(body) {
    return { scale: body.size.slice(), radius: slider('radius').valueAsNumber / 100,
      strength: slider('strength').valueAsNumber / 100, axis };
  }
  function previewGeometry(coordinates, part) {
    if (preview?.part !== part) clearPreview();
    const reused = preview?.object.geometry.attributes.position.array === coordinates;
    if (!preview) {
      const material = part.material.clone();
      material.emissive.set('#1b6557');
      material.emissiveIntensity = .2;
      const object = new THREE.Mesh(new THREE.BufferGeometry(), material);
      object.frustumCulled = false;
      object.position.copy(part.position); object.quaternion.copy(part.quaternion); object.scale.copy(part.scale);
      view.scene.add(object);
      part.visible = false;
      preview = { part, object };
    }
    const geometry = preview.object.geometry;
    if (!reused) geometry.setAttribute('position', new THREE.BufferAttribute(coordinates, 3));
    else geometry.attributes.position.needsUpdate = true;
    geometry.computeVertexNormals();
  }
  function pointFrom(hit, part, scale) {
    if (!hit?.face) return null;
    return { center: part.worldToLocal(hit.point.clone()).toArray(),
      normal: hit.face.normal.clone().divide(new THREE.Vector3(...scale)).normalize().toArray() };
  }
  function paintMorph() {
    const body = get(), part = mesh();
    if (!body || !part) return;
    if (morphData?.part !== part) {
      morphData = { part, original: sculptMesh(part.geometry, tool) };
      morphData.result = new Float32Array(morphData.original.length);
    }
    const options = settings(body);
    sculptPositions(morphData.original, tool, options, morphData.result);
    previewGeometry(morphData.result, part);
  }
  function paintStamps(current) {
    const { samples, part } = current;
    part.updateWorldMatrix(true, false);
    for (let i = 0; i < samples.length; i++) {
      const { center, radius } = samples[i];
      pose.position.fromArray(center).applyQuaternion(part.quaternion).add(part.position);
      pose.scale.setScalar(radius);
      pose.updateMatrix();
      stamps.setMatrixAt(i, pose.matrix);
    }
    stamps.count = samples.length;
    stamps.instanceMatrix.needsUpdate = true;
    stamps.visible = samples.length > 0;
  }
  function paint() {
    frame = undefined;
    if (!active || model.hidden || job) return;
    try {
      if (globalBrush(tool)) paintMorph();
      else if (stroke && volumeBrush(tool)) paintStamps(stroke);
      else if (stroke) {
        const { values, samples, options, part } = stroke;
        for (const point of samples.splice(0)) sculptPositions(values, tool, { ...options, ...point }, values);
        previewGeometry(values, part);
      }
      refreshControls();
      view.render();
    } catch (error) { reset(); report(error.message); view.render(); }
  }
  function queue() { if (frame === undefined) frame = requestAnimationFrame(paint); }
  function runPaint() { cancelAnimationFrame(frame); paint(); }
  function hover(event) {
    const hit = pick(event), part = hit?.object, body = part === mesh() ? get() : null;
    cursor.visible = Boolean(body && hit.face);
    if (cursor.visible) {
      const options = settings(body), normal = new THREE.Vector3(...pointFrom(hit, part, options.scale).normal).applyQuaternion(part.quaternion);
      const radius = options.radius * Math.max(...options.scale);
      cursor.position.copy(hit.point).addScaledVector(normal, Math.max(.02, radius * .006));
      cursor.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal);
      cursor.scale.setScalar(radius);
      cursor.material.color.set(tool === 'carve' || tool === 'dent' || tool === 'crease' ? '#ba6b58' : '#40bb9e');
    }
    view.render();
  }
  function addSample(event, hit = pick(event, stroke.part)) {
    const { part, options, last, samples } = stroke;
    const point = pointFrom(hit, part, options.scale);
    if (!point) { stroke.last = null; return; }
    const volume = volumeBrush(tool);
    const radius = options.radius * Math.max(...options.scale);
    const add = (point) => {
      if (!volume || samples.length < maxStamps) samples.push(volume ? volumeStamp(point, tool, options) : point);
      stroke.last = point;
    };
    if (!last) { add(point); return; }
    const distance = Math.hypot(...point.center.map((value, i) => (value - last.center[i]) * options.scale[i]));
    if (distance > radius * 4) { add(point); return; }
    const steps = Math.min(7, Math.floor(distance / (radius * (volume ? .66 : .31))));
    for (let i = 1; i <= steps; i++) {
      const fraction = i / steps;
      const center = point.center.map((value, j) => THREE.MathUtils.lerp(last.center[j], value, fraction));
      const normal = new THREE.Vector3(...last.normal).lerp(new THREE.Vector3(...point.normal), fraction).normalize().toArray();
      add({ center, normal });
    }
  }
  function commit(coordinates, body, part) {
    try {
      const value = bakeSculpt(coordinates, part, body);
      history.push(body);
      if (history.length > 8) history.shift();
      reset();
      replace(value);
      notice(`${brushes[tool]} applied. Undo sculpt restores the previous shape.`);
    } catch (error) { reset(); report(error.message); }
    view.render();
  }
  function applyVolume({ body, part, options, samples }) {
    if (!samples.length || options.strength === 0) { reset(); view.render(); return; }
    const coordinates = sculptMesh(part.geometry, tool);
    const worker = new Worker(new URL('./sculptVolume.worker.js', import.meta.url), { type: 'module' });
    const cancel = () => { clearTimeout(timeout); worker.terminate(); };
    const fail = (message) => { reset(); report(message); view.render(); };
    const timeout = setTimeout(() => fail('The volume stroke took too long. Use fewer passes or lower the body detail.'), 16000);
    job = { cancel, worker };
    refreshControls();
    notice('Applying the volume stroke…');
    worker.onmessage = ({ data }) => {
      if (job?.worker !== worker) return;
      if (data.error) { fail(data.error); return; }
      if (mesh() !== part || get() !== body) { reset(); view.render(); return; }
      commit(data.result, body, part);
    };
    worker.onerror = () => fail('The volume stroke could not be calculated.');
    worker.postMessage({ coordinates, scale: options.scale, tool, stamps: samples }, [coordinates.buffer]);
  }
  function changeStrength(amount) {
    slider('strength').value = Math.max(-100, Math.min(100, amount));
  }
  canvas.addEventListener('pointermove', (event) => {
    if (!active || job) return;
    if (stroke?.pointerId === event.pointerId) {
      if (globalBrush(tool)) changeStrength(stroke.strength + (event.clientX - stroke.x) * .52);
      else addSample(event);
      queue();
    } else if (event.buttons === 0 && !globalBrush(tool)) hover(event);
  });
  canvas.addEventListener('pointerdown', (event) => {
    if (!active || event.button !== 0 || job || stroke) return;
    const hit = pick(event);
    if (!hit) return;
    if (hit.object !== mesh()) select(hit.object.userData.body);
    const body = get(), part = mesh();
    if (!body || !part) return;
    const options = settings(body);
    const volume = volumeBrush(tool), whole = globalBrush(tool);
    try {
      stroke = { body, part, options, pointerId: event.pointerId, samples: [], last: null,
        x: event.clientX, strength: slider('strength').valueAsNumber, orbitEnabled: view.orbit.enabled };
      if (!volume && !whole) stroke.values = sculptMesh(part.geometry, tool);
      if (!whole) addSample(event, hit);
      if (volume) {
        stamps.material.color.set(tool === 'add' ? '#2aa986' : '#d66c59');
        stamps.material.depthTest = tool === 'add';
      }
      cursor.visible = false;
      view.orbit.enabled = false;
      canvas.setPointerCapture(event.pointerId);
      queue();
      event.preventDefault();
      event.stopImmediatePropagation();
    } catch (error) { reset(); report(error.message); view.render(); }
  }, true);
  canvas.addEventListener('pointerup', (event) => {
    if (stroke?.pointerId !== event.pointerId) return;
    const current = stroke, whole = globalBrush(tool);
    if (!whole) addSample(event);
    runPaint();
    if (stroke !== current) return;
    stopPointer();
    const volume = volumeBrush(tool), strength = whole ? slider('strength').valueAsNumber : current.options.strength;
    if (!strength) { reset(); view.render(); return; }
    try {
      if (volume) applyVolume(current);
      else commit(whole ? morphData.result : current.values, current.body, current.part);
    } catch (error) { reset(); report(error.message); view.render(); }
    event.stopImmediatePropagation();
  }, true);
  canvas.addEventListener('lostpointercapture', (event) => {
    if (stroke?.pointerId === event.pointerId) { reset(); view.render(); }
  });
  window.addEventListener('blur', () => { if (stroke) { reset(); view.render(); } });
  canvas.addEventListener('pointerleave', () => {
    if (cursor.visible) { cursor.visible = false; view.render(); }
  });
  slider('strength').addEventListener('input', () => { if (globalBrush(tool)) queue(); });
  find('#modelSculptAxis').addEventListener('click', (event) => {
    if (!event.target.matches('[data-sculpt-axis]')) return;
    axis = Number(event.target.dataset.sculptAxis);
    for (const button of event.currentTarget.querySelectorAll('button')) button.setAttribute('aria-pressed', String(Number(button.dataset.sculptAxis) === axis));
    queue();
  });
  control('apply').addEventListener('click', () => {
    if (!globalBrush(tool) || !get() || !mesh()) return;
    runPaint();
    if (preview && slider('strength').valueAsNumber) commit(morphData.result, get(), mesh());
  });
  control('cancel').addEventListener('click', () => { reset(); view.render(); });
  control('undo').addEventListener('click', () => {
    const previous = history.pop();
    reset();
    if (previous) replace(previous);
    refreshControls();
    view.render();
  });
  catalog(tool);
  refreshControls();
  return {
    choose,
    setActive(value) {
      if (active === value) return;
      active = value;
      reset();
      if (active && globalBrush(tool)) queue();
    },
    reset,
    suspend() { if (job) stamps.visible = false; else reset(); },
    clearHistory() { history.length = 0; reset(); },
  };
}
