import * as THREE from 'three';
import { surfaceBasis } from './engineeringModel.js';
import { createEngineeringPhysics } from './engineeringPhysics.js';

const axes = { ArrowLeft: [-1, 0, 0], ArrowRight: [1, 0, 0], ArrowUp: [0, 1, 0],
  ArrowDown: [0, -1, 0], PageUp: [0, 0, 1], PageDown: [0, 0, -1] };
const fmt = (value) => Number(value.toFixed(3));
const step = 1 / 120;

export function createEngineeringBodyTools({ canvas, stage, scene, group, camera, orbit, gestures, render, available, commit,
  selected: selectionChanged, report, physicsChanged }) {
  const outline = new THREE.BoxHelper(undefined, '#0f8b77');
  const line = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: '#0a927e', depthTest: false }));
  const railLine = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: '#0bb5a1', depthTest: false }));
  outline.visible = line.visible = false;
  railLine.visible = false; railLine.renderOrder = 9; railLine.frustumCulled = false;
  line.renderOrder = 8; scene.add(outline, line, railLine);
  const badge = document.createElement('output');
  badge.className = 'engineering-drag-measure engineering-side-measure';
  badge.hidden = true; badge.setAttribute('aria-label', 'Side measurement'); stage.append(badge);
  let selected, tabHeld = false, pointer, lastFace, forceback = false, drag, preview, timer;
  let physics, setting, pickingRail = false, railSettings, physicsRevision = 0, frame, lastTime, remainder = 0, physicsReport = '';
  const objects = (id) => group.children.filter(({ userData }) => userData.part?.id === id);
  const body = (id) => objects(id).find((object) => object.isMesh);
  const currentBody = () => body(selected);
  const visible = () => canvas.getClientRects().length > 0;
  const enabled = () => visible() && available();
  function paint() {
    const mesh = currentBody();
    outline.visible = Boolean(mesh);
    if (mesh) outline.setFromObject(mesh);
    render();
  }
  function select(id, notify = true) {
    if (!body(id)) return;
    if (selected !== id) {
      if (physics) { const settings = setting; stop(); if (settings) void start(settings, id); }
      selected = id;
    }
    if (notify) selectionChanged(id);
    paint();
  }
  function put(id, shift = new THREE.Vector3(), rotation = new THREE.Quaternion(), pivot = new THREE.Vector3()) {
    for (const object of objects(id)) {
      object.quaternion.copy(rotation);
      object.position.copy(pivot).sub(pivot.clone().applyQuaternion(rotation)).add(shift);
      object.updateMatrixWorld(true);
    }
    paint();
  }
  function clearBadge() { badge.hidden = true; line.visible = false; }
  function measure(event) {
    clearBadge();
    if (!event || !enabled() || physics) { render(); return; }
    const edge = gestures.pickAt(event, true), planar = gestures.pickAt(event);
    const edgeLength = edge?.match.pick?.length;
    if (!edgeLength && !planar?.match.pick) { render(); return; }
    let value;
    if (edgeLength) {
      const { part, match, hit } = edge;
      const geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(
        part.lines.slice(match.start * 3, (match.start + match.count) * 3), 3));
      line.geometry.dispose(); line.geometry = geometry;
      line.matrixAutoUpdate = false; line.matrix.copy(hit.object.matrixWorld); line.matrixWorldNeedsUpdate = true; line.visible = true;
      value = fmt(edgeLength) + ' mm edge';
    } else {
      const { part, match } = planar, { normal, center } = match.pick;
      const { x: u, y: v } = surfaceBasis(normal);
      const origin = new THREE.Vector3(...center), low = [Infinity, Infinity], high = [-Infinity, -Infinity];
      for (let i = match.start; i < match.start + match.count; i++) {
        const point = new THREE.Vector3().fromArray(part.vertices, part.triangles[i] * 3).sub(origin);
        const pair = [point.dot(u), point.dot(v)];
        pair.forEach((value, dimension) => { low[dimension] = Math.min(low[dimension], value); high[dimension] = Math.max(high[dimension], value); });
      }
      value = high.map((value, index) => fmt(value - low[index])).join(' × ') + ' mm face';
    }
    const rect = stage.getBoundingClientRect();
    badge.style.left = `${Math.min(rect.width - 128, Math.max(6, event.clientX - rect.x + 12))}px`;
    badge.style.top = `${Math.min(rect.height - 25, Math.max(6, event.clientY - rect.y + 14))}px`;
    badge.textContent = value; badge.hidden = false; render();
  }
  function sendPose(id, displacement, rotation, label) {
    const [x, y, z] = displacement.toArray().map((n) => String(fmt(n)));
    const quaternion = rotation.clone().normalize(), length = Math.hypot(quaternion.x, quaternion.y, quaternion.z);
    const angle = THREE.MathUtils.radToDeg(2 * Math.atan2(length, quaternion.w));
    const axis = length > 1e-8 ? [quaternion.x / length, quaternion.y / length, quaternion.z / length] : [0, 0, 1];
    return commit('pose', { target: id, x, y, z, angle: String(fmt(angle)), axis: JSON.stringify(axis) }, label);
  }
  function flush() {
    clearTimeout(timer);
    if (!preview) return;
    const { id, shift } = preview; preview = null;
    if (shift.lengthSq() < 1e-8) return;
    void sendPose(id, shift, new THREE.Quaternion(), 'Move body').then((ok) => { if (!ok) put(id); });
  }
  function startRetreat() {
    if (!enabled()) return;
    gestures.cancel();
    const hit = lastFace;
    if (hit?.match.pick && body(hit.part.id)?.userData.part === hit.part) { retreat(hit); return; }
    forceback = true;
    report('Select the flat face to retract. Forceback opens a 0.10 mm gap.');
  }
  function retreat(hit) {
    if (!hit?.match.pick) { report('Select a flat face for Forceback Colission.'); return; }
    forceback = false;
    selected = hit.part.id; paint();
    void commit('forceback', { target: selected, selector: JSON.stringify(hit.match.pick) }, 'Forceback Colission');
  }
  async function start(options, id = selected) {
    if (!body(id) && group.children.filter((object) => object.isMesh).length === 1) id = group.children.find((object) => object.isMesh)?.userData.part?.id;
    if (!body(id)) { report('Hold Tab and click the solid that should move.'); return; }
    if (preview) { flush(); report('Wait for the body move to finish, then start Force Physics.'); return; }
    stop();
    const ticket = ++physicsRevision;
    selected = id; selectionChanged(id);
    setting = options; gestures.cancel(); forceback = false; clearBadge();
    physicsChanged(true, true);
    try {
      const result = await createEngineeringPhysics(group.children.filter((object) => object.isMesh && object.userData.part)
        .map(({ geometry, userData: { part } }) => ({ id: part.id, name: part.name, mass: part.mass, geometry })), id, options);
      if (ticket !== physicsRevision) { result.destroy(); return; }
      physics = result; lastTime = undefined; remainder = 0; physicsReport = '';
      physicsChanged(true, false);
      showRail(options.rail);
      report(options.rail ? 'Drag the selected solid along the highlighted rail. Its travel is limited to the edge.'
        : options.axis === 'free' ? 'Physics running. Drag the selected body or let it settle under gravity.'
        : `Slide the selected body along ${options.axis}. Drag it or use the arrow keys.`);
      frame = requestAnimationFrame(advance);
    } catch (error) {
      if (ticket !== physicsRevision) return;
      stop(); report(error.message);
    }
  }
  function advance(now) {
    frame = undefined;
    if (!physics || !enabled()) { lastTime = undefined; return; }
    try {
      if (lastTime !== undefined) remainder = Math.min(.04, remainder + (now - lastTime) / 1000);
      lastTime = now;
      while (remainder >= step) { physics.step(step); remainder -= step; }
      const pose = physics.current();
      put(selected, pose.displacement, pose.rotation, physics.center);
      const message = physics.stoppedBy ? 'Stopped at ' + physics.stoppedBy : '';
      if (message !== physicsReport) { report(message || 'The selected solid can move.'); physicsReport = message; }
      frame = requestAnimationFrame(advance);
    } catch (error) { stop(); report(error.message); }
  }
  function stop() {
    physicsRevision++;
    if (frame) cancelAnimationFrame(frame);
    frame = undefined;
    if (drag) { orbit.enabled = true; drag = undefined; }
    if (physics) { physics.destroy(); physics = undefined; put(selected); }
    setting = undefined; pickingRail = false; delete canvas.dataset.physicsGrip; showRail(); physicsChanged(false, false);
  }
  function showRail(rail) {
    railLine.visible = Boolean(rail);
    if (pickingRail && rail) canvas.dataset.railPick = String(fmt(Math.hypot(...rail.end.map((value, i) => value - rail.start[i]))));
    else delete canvas.dataset.railPick;
    if (rail) railLine.geometry.setFromPoints([new THREE.Vector3(...rail.start), new THREE.Vector3(...rail.end)]);
    render();
  }
  function edgeRail(pick) {
    if (!pick || pick.part.id === selected) return null;
    const points = [];
    for (let index = pick.match.start; index < pick.match.start + pick.match.count; index++) {
      points.push(new THREE.Vector3().fromArray(pick.part.lines, index * 3).applyMatrix4(pick.hit.object.matrixWorld));
    }
    if (points.length < 2) return null;
    const origin = points[0], axis = new THREE.Vector3();
    for (const point of points) {
      if (point.distanceToSquared(origin) > axis.lengthSq()) axis.copy(point).sub(origin);
    }
    if (axis.lengthSq() < 1e-6) return null;
    axis.normalize();
    let first = 0, last = 0;
    for (const point of points) {
      const offset = point.clone().sub(origin), distance = offset.dot(axis);
      if (offset.addScaledVector(axis, -distance).lengthSq() > .0004) return null;
      first = Math.min(first, distance); last = Math.max(last, distance);
    }
    return { start: origin.clone().addScaledVector(axis, first).toArray(), end: origin.clone().addScaledVector(axis, last).toArray() };
  }
  function pickRail(options) {
    if (!currentBody()) { report('Hold Tab and click the solid that should move.'); return; }
    if (preview) { flush(); report('Wait for the move to finish, then choose a rail.'); return; }
    stop(); gestures.cancel(); clearBadge(); forceback = false;
    pickingRail = true; railSettings = options; physicsChanged(true, true);
    report('Click a straight edge on the rail. The moving part stays selected.');
  }
  function apply() {
    if (!physics) return;
    const pose = physics.current(), id = selected;
    stop();
    if (pose.displacement.lengthSq() > .000001 || Math.abs(pose.rotation.w) < .99999) {
      void sendPose(id, pose.displacement, pose.rotation, 'Apply physics pose');
    }
  }
  const ray = new THREE.Raycaster();
  function pointerRay(event) {
    const area = canvas.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2((event.clientX - area.left) / area.width * 2 - 1, 1 - (event.clientY - area.top) / area.height * 2), camera);
    return ray.ray;
  }
  function railDistance(event, point, axis) {
    const pointer = pointerRay(event);
    const offset = pointer.origin.clone().sub(point), angle = axis.dot(pointer.direction);
    const denominator = 1 - angle * angle;
    return denominator > .0001 ? (offset.dot(axis) - angle * offset.dot(pointer.direction)) / denominator : null;
  }
  canvas.addEventListener('pointerdown', (event) => {
    if (!enabled() || event.button !== 0 || !(tabHeld || forceback || physics || pickingRail)) return;
    if (pickingRail) {
      event.preventDefault(); event.stopImmediatePropagation();
      const rail = edgeRail(gestures.pickAt(event, true));
      if (rail) { canvas.focus({ preventScroll: true }); void start({ ...railSettings, rail }); }
      else report('Click a straight edge on a solid other than the selected slider.');
      return;
    }
    const hit = gestures.pickAt(event);
    if (!hit) return;
    event.preventDefault(); event.stopImmediatePropagation();
    canvas.focus({ preventScroll: true });
    if (forceback) { retreat(hit); return; }
    if (tabHeld) { if (!physics) select(hit.part.id); return; }
    if (hit.part.id !== selected) return;
    const displacement = physics.current().displacement;
    const normal = camera.getWorldDirection(new THREE.Vector3());
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, hit.hit.point);
    const point = pointerRay(event).intersectPlane(plane, new THREE.Vector3());
    let railStart;
    if (physics.axis) {
      railStart = railDistance(event, hit.hit.point, physics.axis);
      if (railStart === null) { report('Orbit the camera to see the rail from the side.'); return; }
    }
    drag = { start: displacement, plane, point, railStart, origin: hit.hit.point };
    canvas.dataset.physicsGrip = 'dragging';
    physics.begin(); orbit.enabled = false; canvas.setPointerCapture(event.pointerId);
  }, true);
  canvas.addEventListener('pointermove', (event) => {
    pointer = event;
    if (pickingRail) { showRail(edgeRail(gestures.pickAt(event, true))); return; }
    const hit = enabled() && !event.buttons ? gestures.pickAt(event) : null;
    if (hit?.match.pick) lastFace = hit;
    if (physics && !drag) {
      if (hit?.part.id === selected) canvas.dataset.physicsGrip = 'ready';
      else delete canvas.dataset.physicsGrip;
    }
    if (event.altKey && !drag) measure(event);
    if (!drag || !physics) return;
    if (physics.axis) {
      const distance = railDistance(event, drag.origin, physics.axis);
      if (distance !== null) physics.move(drag.start.clone().addScaledVector(physics.axis, distance - drag.railStart));
    } else {
      const place = pointerRay(event).intersectPlane(drag.plane, new THREE.Vector3());
      if (place && drag.point) physics.move(drag.start.clone().add(place.sub(drag.point)));
    }
  });
  canvas.addEventListener('lostpointercapture', () => {
    if (drag) { drag = undefined; orbit.enabled = true; physics?.end(); delete canvas.dataset.physicsGrip; }
  });
  canvas.addEventListener('pointerleave', () => { pointer = undefined; clearBadge(); if (pickingRail) showRail(); else render(); });
  window.addEventListener('keydown', (event) => {
    if (!enabled()) return;
    if (event.key === 'Tab' && !event.shiftKey && (event.target === canvas ||
      pointer && !event.target.matches?.('input, textarea, select, button, [contenteditable=true]'))) {
      tabHeld = true; event.preventDefault(); return;
    }
    if (event.key === 'Alt' && pointer) { event.preventDefault(); measure(pointer); }
    if (event.key === 'Escape' && pickingRail) { stop(); event.preventDefault(); return; }
    if (event.key === 'Escape' && forceback) { forceback = false; event.preventDefault(); }
    if (!axes[event.key] || event.target !== canvas || !currentBody()) return;
    event.preventDefault(); event.stopImmediatePropagation();
    const shift = new THREE.Vector3(...axes[event.key]).multiplyScalar(event.shiftKey ? 10 : 1);
    if (physics) {
      if (physics.axis && Math.abs(shift.dot(physics.axis)) < .01) {
        const intent = ['ArrowLeft', 'ArrowDown', 'PageDown'].includes(event.key) ? -1 : 1;
        shift.copy(physics.axis).multiplyScalar(intent * (event.shiftKey ? 10 : 1));
      }
      physics.begin(); physics.move(physics.current().displacement.add(shift)); physics.end();
    } else {
      if (!preview || preview.id !== selected) preview = { id: selected, shift: new THREE.Vector3() };
      preview.shift.add(shift); put(selected, preview.shift);
      clearTimeout(timer); timer = setTimeout(flush, 190);
    }
  }, true);
  window.addEventListener('keyup', (event) => {
    if (event.key === 'Tab') tabHeld = false;
    if (event.key === 'Alt' && !badge.hidden) { clearBadge(); render(); }
  }, true);
  window.addEventListener('blur', () => { tabHeld = false; clearBadge(); });
  return {
    get selected() { return selected; },
    get blocksFace() { return tabHeld || forceback || pickingRail || Boolean(setting); },
    get running() { return pickingRail || Boolean(setting); },
    get rail() { return setting?.rail; },
    select, startRetreat, start, pickRail, stop, apply,
    refresh() {
      if (!body(selected)) selected = undefined;
      lastFace = undefined; clearBadge(); paint();
    },
    hide() { flush(); stop(); tabHeld = false; forceback = false; clearBadge(); },
  };
}
