import * as THREE from 'three';
import { surfaceBasis } from './engineeringModel.js';
import { createEngineeringWheel } from './engineeringWheel.js';

const edgeTools = ['fillet', 'chamfer'];
const profileTools = ['pad', 'pocket'];
const captions = { face: 'Push/Pull', fillet: 'Round edge', chamfer: 'Bevel edge', pad: 'Add pad',
  pocket: 'Cut pocket', move: 'Move body', rotate: 'Rotate body' };
const measure = (value) => String(Math.round(value * 1000) / 1000);
const clamp = THREE.MathUtils.clamp;

export function createEngineeringGestures({ canvas, stage, scene, group, camera, orbit, render, available, blocked = () => false,
  commit, preview, report, guide }) {
  const ray = new THREE.Raycaster();
  const highlight = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({
    color: '#18ab94', transparent: true, opacity: .31, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2,
  }));
  const edge = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: '#008476', depthTest: false }));
  const draft = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({
    color: '#008c77', transparent: true, opacity: .42, depthWrite: false, depthTest: false,
  }));
  const border = new THREE.LineLoop(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: '#008476', depthTest: false }));
  const exact = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({ color: '#70b5aa', roughness: .48 }));
  const exactEdges = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: '#22685d' }));
  exact.visible = exactEdges.visible = false;
  scene.add(exact, exactEdges);
  for (const [index, object] of [highlight, draft, border, edge].entries()) {
    object.visible = false;
    object.renderOrder = 8 + index;
    scene.add(object);
  }
  const abort = new AbortController();
  const listen = { signal: abort.signal };
  const metric = document.createElement('output');
  metric.className = 'engineering-drag-measure';
  metric.hidden = true;
  metric.setAttribute('aria-hidden', 'true');
  stage.append(metric);
  let mode = 'face', arm, drag, context, press, hovered, shape = 'rectangle';
  let draggedAt = -Infinity;
  let previewTimer, previewBusy = false, previewQueue, hiddenObjects = [];
  const wheel = createEngineeringWheel(stage, choose, dismiss);
  canvas.tabIndex = 0;
  canvas.setAttribute('aria-label', 'Engineering model. Right-click a face or press Shift+F10 over it for tools.');

  function setGeometry(object, geometry) {
    object.geometry.dispose();
    object.geometry = geometry;
  }
  function clearExact() {
    exact.visible = exactEdges.visible = false;
    for (const object of hiddenObjects) object.visible = true;
    hiddenObjects = [];
    delete canvas.dataset.geometryPreview;
  }
  function queuePreview(state) {
    if (state.profileStart || state.tool === 'move' || state.tool === 'rotate') return;
    if (Math.abs(state.amount) < .02) {
      previewQueue = null; state.previewKey = null; clearExact(); delete metric.dataset.preview;
      return;
    }
    const [kind, input] = operation(state);
    const key = kind + JSON.stringify(input);
    if (state.previewKey === key) return;
    state.previewKey = key;
    previewQueue = { state, kind, input };
    if (!previewTimer && !previewBusy) previewTimer = setTimeout(drawExact, 70);
  }
  async function drawExact() {
    previewTimer = null;
    const work = previewQueue;
    previewQueue = null;
    if (!work || drag !== work.state) return;
    previewBusy = true;
    try {
      const part = await preview(work.kind, work.input);
      if (drag !== work.state || Math.abs(drag.amount) < .02) return;
      if (!part) {
        clearExact();
        metric.dataset.preview = 'invalid';
        render();
        return;
      }
      delete metric.dataset.preview;
      hiddenObjects = group.children.filter(({ userData }) => userData.part === work.state.target.part);
      for (const object of hiddenObjects) object.visible = false;
      const body = new THREE.BufferGeometry()
        .setAttribute('position', new THREE.BufferAttribute(part.vertices, 3))
        .setAttribute('normal', new THREE.BufferAttribute(part.normals, 3))
        .setIndex(new THREE.BufferAttribute(part.triangles, 1));
      setGeometry(exact, body);
      setGeometry(exactEdges, new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(part.lines, 3)));
      exact.visible = exactEdges.visible = true;
      draft.visible = highlight.visible = edge.visible = false;
      canvas.dataset.geometryPreview = work.kind;
      render();
    } finally {
      previewBusy = false;
      if (previewQueue) previewTimer = setTimeout(drawExact, 45);
    }
  }
  function show(pick, isEdge = false) {
    if (hovered?.part === pick?.part && hovered?.match === pick?.match && (edge.visible === isEdge || !pick)) return;
    hovered = pick;
    highlight.visible = edge.visible = false;
    if (!pick) return;
    const { part, match } = pick, positions = new Float32Array(match.count * 3);
    if (isEdge) positions.set(part.lines.subarray(match.start * 3, (match.start + match.count) * 3));
    else for (let i = 0; i < match.count; i++) {
      const source = part.triangles[match.start + i] * 3;
      positions.set(part.vertices.subarray(source, source + 3), i * 3);
    }
    const object = isEdge ? edge : highlight;
    setGeometry(object, new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(positions, 3)));
    object.position.set(0, 0, 0);
    object.visible = true;
  }
  function aim(event) {
    const rect = canvas.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2((event.clientX - rect.x) * 2 / rect.width - 1, 1 - (event.clientY - rect.y) * 2 / rect.height), camera);
    return rect;
  }
  function pick(event, isEdge = false) {
    const rect = aim(event);
    const visible = ray.intersectObjects(group.children.filter((object) => object.isMesh && object.userData.part))[0];
    if (!isEdge && !visible) return null;
    const tolerance = 5 * (2 * camera.position.distanceTo(orbit.target) * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)) / rect.height;
    ray.params.Line.threshold = tolerance;
    const hit = isEdge ? ray.intersectObjects(group.children.filter((object) => object.isLineSegments &&
      object.userData.part && (!arm?.pick || arm.pick.part === object.userData.part)))
      .filter((entry) => !visible || entry.distance <= visible.distance + tolerance * 2)
      .sort((a, b) => ray.ray.distanceSqToPoint(a.point) - ray.ray.distanceSqToPoint(b.point))[0] : visible;
    if (!hit) return null;
    const part = hit.object.userData.part;
    const index = isEdge ? hit.index : hit.faceIndex * 3;
    const match = (isEdge ? part.edges : part.faces).find(({ start, count }) => index >= start && index < start + count);
    return match ? { part, match, hit, rect } : null;
  }
  function resetVisuals() {
    clearTimeout(previewTimer);
    previewQueue = previewTimer = null;
    clearExact();
    delete metric.dataset.preview;
    if (drag?.objects) for (const object of drag.objects) {
      object.position.set(0, 0, 0);
      object.quaternion.identity();
    }
    drag = undefined;
    orbit.enabled = true;
    show(null);
    highlight.position.set(0, 0, 0);
    highlight.material.depthTest = true;
    draft.visible = border.visible = false;
    metric.hidden = true;
    canvas.style.cursor = '';
  }
  function dismiss() {
    wheel.close();
    if (!context) return;
    context = undefined;
    show(null);
    canvas.focus({ preventScroll: true });
    render();
  }
  function sync() {
    const tool = arm?.tool;
    guide(tool ? {
      name: captions[tool],
      instruction: arm.profile ? 'Drag up for more depth. Release to apply.' :
        profileTools.includes(tool) ? 'Drag a profile on the highlighted face.' :
          edgeTools.includes(tool) ? 'Point at an edge, then drag up to set its size.' :
            tool === 'move' ? 'Drag the body to reposition it along this face.' :
              tool === 'rotate' ? 'Drag left or right to turn the body around the face normal.' :
                'Drag the selected face to add or remove material.',
      profile: profileTools.includes(tool) && !arm.profile, shape,
    } : undefined);
  }
  function cancel() {
    dismiss();
    resetVisuals();
    arm = undefined;
    sync();
    render();
  }
  function choose(tool) {
    const selected = context;
    dismiss();
    if (!selected || !available()) return;
    if (tool === 'align') {
      const basis = surfaceBasis(selected.match.pick.normal);
      const distance = camera.position.distanceTo(orbit.target);
      orbit.target.set(...selected.match.pick.center);
      camera.position.copy(orbit.target).addScaledVector(basis.z, distance);
      orbit.update();
      render();
      return;
    }
    arm = { tool, pick: selected };
    if (selected.match.pick) {
      arm.basis = surfaceBasis(selected.match.pick.normal);
      arm.origin = new THREE.Vector3(...selected.match.pick.center);
    }
    show(selected);
    sync();
    render();
  }
  function open(event, selected) {
    if (!selected) return;
    cancel();
    if (wheel.open(event.clientX, event.clientY, selected.match.pick)) {
      context = selected;
      show(selected);
      render();
    }
  }
  function planePoint(event, normal, origin) {
    aim(event);
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, origin);
    return ray.ray.intersectPlane(plane, new THREE.Vector3());
  }
  function profilePoint(event) {
    const point = planePoint(event, arm.basis.z, arm.origin)?.sub(arm.origin);
    if (!point) return null;
    const round = (value) => event.shiftKey ? Math.round(value * 2) / 2 : value;
    return [round(point.dot(arm.basis.x)), round(point.dot(arm.basis.y))];
  }
  function profilePreview(profile, depth = 0) {
    const { x, y, z } = arm.basis;
    const origin = arm.origin.clone().addScaledVector(x, profile.u).addScaledVector(y, profile.v);
    const side = arm.tool === 'pocket' ? -1 : 1;
    const geom = shape === 'circle' ? new THREE.CylinderGeometry(profile.width / 2, profile.width / 2, Math.max(.02, depth), 64).rotateX(Math.PI / 2)
      : new THREE.BoxGeometry(profile.width, profile.height, Math.max(.02, depth));
    setGeometry(draft, geom);
    draft.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
    draft.position.copy(origin).addScaledVector(z, side * depth / 2 + .01);
    draft.material.color.set(side < 0 ? '#d27833' : '#008c77');
    draft.visible = true;
    const corners = shape === 'circle' ? Array.from({ length: 64 }, (_, i) => [Math.cos(i * Math.PI / 32), Math.sin(i * Math.PI / 32)])
      : [[-1,-1], [1,-1], [1,1], [-1,1]];
    const outline = corners.map(([u, v]) => origin.clone().addScaledVector(x, u * profile.width / 2)
      .addScaledVector(y, v * profile.height / 2).addScaledVector(z, .02));
    setGeometry(border, new THREE.BufferGeometry().setFromPoints(outline));
    border.visible = true;
  }
  function begin(event) {
    if (event.button !== 0 || !available() || blocked()) return;
    if (context) { dismiss(); return; }
    if (event.shiftKey && !arm) return;
    const tool = arm?.tool || mode;
    if (!tool) return;
    const isEdge = edgeTools.includes(tool);
    const target = isEdge || !arm ? pick(event, isEdge) : arm.pick;
    if (!target || (!target.match.pick && (tool === 'face' || isEdge))) return;
    const { hit, rect, match, part } = target;
    const start = new THREE.Vector2(event.clientX, event.clientY);
    const normal = match.pick?.normal ? new THREE.Vector3(...match.pick.normal) :
      hit.face?.normal?.clone() ?? new THREE.Vector3(0, 0, 1);
    const units = 2 * camera.position.distanceTo(hit.point) * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) / rect.height;
    const projected = hit.point.clone().project(camera), outside = hit.point.clone().add(normal).project(camera);
    const axis = new THREE.Vector2((outside.x - projected.x) * rect.width / 2, -(outside.y - projected.y) * rect.height / 2);
    if (axis.lengthSq() < 1 / (units * units * 5)) axis.set(0, -1 / units);
    const state = { tool, target, start, normal, units, axis, amount: 0 };
    if (profileTools.includes(tool) && !arm.profile) {
      const startFace = pick(event);
      if (startFace?.part !== part || startFace.match !== match) return;
      state.profileStart = profilePoint(event);
      if (!state.profileStart) return;
    }
    if (tool === 'move' || tool === 'rotate') {
      const mesh = group.children.find((object) => object.isMesh && object.userData.part === part);
      state.pivot = new THREE.Box3().setFromObject(mesh).getCenter(new THREE.Vector3());
      state.objects = group.children.filter((object) => object.userData.part === part);
      if (tool === 'move') {
        state.anchor = planePoint(event, normal, hit.point);
        if (!state.anchor) return;
      }
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    drag = state;
    if (tool === 'face' || isEdge) {
      show(target, isEdge);
      if (tool === 'face') highlight.material.depthTest = false;
    }
    canvas.style.cursor = tool === 'rotate' ? 'ew-resize' : 'grabbing';
    orbit.enabled = false;
    canvas.setPointerCapture(event.pointerId);
  }
  function update(event) {
    if (press) {
      press.moved ||= Math.hypot(event.clientX - press.x, event.clientY - press.y) > 5;
      if (context && press.moved) dismiss();
    }
    if (context) return;
    if (!drag) {
      if (blocked() || event.altKey) { show(null); render(); return; }
      if (arm && !edgeTools.includes(arm.tool)) return;
      const former = hovered;
      const isEdge = edgeTools.includes(arm?.tool || mode);
      const selected = available() && !event.buttons && (mode || arm) ? pick(event, isEdge) : null;
      show(selected?.match.pick ? selected : null, isEdge);
      canvas.style.cursor = hovered ? 'grab' : '';
      if (former !== hovered) render();
      return;
    }
    const { tool, start, units, target, axis, normal, profileStart, pivot, objects } = drag;
    const delta = new THREE.Vector2(event.clientX, event.clientY).sub(start);
    const round = (number) => event.shiftKey ? Math.round(number * 2) / 2 : number;
    let value;
    if (profileStart) {
      const point = profilePoint(event);
      if (!point) return;
      const [a, b] = profileStart, [u, v] = point;
      const radius = Math.hypot(u - a, v - b);
      drag.profile = shape === 'circle' ? { u: a, v: b, width: radius * 2, height: radius * 2 }
        : { u: (a + u) / 2, v: (b + v) / 2, width: Math.abs(u - a), height: Math.abs(v - b) };
      profilePreview(drag.profile);
      value = measure(drag.profile.width) + ' × ' + measure(drag.profile.height) + ' mm';
    } else if (tool === 'move') {
      const point = planePoint(event, normal, target.hit.point);
      if (!point) return;
      drag.shift = point.sub(drag.anchor).clampLength(0, 2000);
      if (event.shiftKey) {
        const basis = surfaceBasis(normal);
        const u = round(drag.shift.dot(basis.x)), v = round(drag.shift.dot(basis.y));
        drag.shift.copy(basis.x).multiplyScalar(u).addScaledVector(basis.y, v);
      }
      show(null);
      for (const object of objects) object.position.copy(drag.shift);
      value = 'Move ' + measure(drag.shift.length()) + ' mm';
    } else if (tool === 'rotate') {
      drag.amount = event.shiftKey ? Math.round(delta.x / 25) * 15 : delta.x * .6;
      show(null);
      const angle = THREE.MathUtils.degToRad(drag.amount);
      for (const object of objects) {
        object.quaternion.setFromAxisAngle(normal, angle);
        object.position.copy(pivot).sub(pivot.clone().applyQuaternion(object.quaternion));
      }
      value = 'Rotate ' + measure(drag.amount) + '°';
    } else if (tool === 'face') {
      drag.amount = clamp(round(delta.dot(axis) / axis.lengthSq()), -1000, 1000);
      highlight.position.copy(normal).multiplyScalar(drag.amount);
      value = 'Face offset ' + measure(drag.amount) + ' mm';
    } else {
      drag.amount = clamp(round(-delta.y * units), 0, edgeTools.includes(tool) ? 200 : 1000);
      if (arm?.profile) profilePreview(arm.profile, drag.amount);
      value = (tool === 'fillet' ? 'Radius ' : tool === 'chamfer' ? 'Bevel width ' : 'Depth ') + measure(drag.amount) + ' mm';
    }
    queuePreview(drag);
    if (exact.visible) draft.visible = highlight.visible = edge.visible = false;
    const rect = target.rect;
    metric.style.left = clamp(event.clientX - rect.x + 15, 8, Math.max(8, rect.width - 156)) + 'px';
    metric.style.top = clamp(event.clientY - rect.y + 16, 8, Math.max(8, rect.height - 34)) + 'px';
    metric.textContent = value;
    metric.hidden = false;
    report(value);
    render();
  }
  function operation(state) {
    const { tool, target, amount, shift, normal } = state;
    const input = { target: target.part.id };
    if (target.match.pick) input.selector = JSON.stringify(target.match.pick);
    if (profileTools.includes(tool)) Object.assign(input,
      Object.fromEntries(Object.entries(arm.profile).map(([key, value]) => [key, measure(value)])),
      { shape, operation: tool === 'pad' ? 'join' : 'cut', depth: measure(amount) });
    else if (tool === 'move') Object.assign(input, { x: measure(shift.x), y: measure(shift.y), z: measure(shift.z) });
    else if (tool === 'rotate') Object.assign(input, { angle: measure(amount), axis: JSON.stringify(normal.toArray()) });
    else input.amount = measure(amount);
    return [profileTools.includes(tool) ? 'surface' : tool === 'move' || tool === 'rotate' ? 'pose' : tool, input];
  }
  function finish() {
    if (!drag) return;
    const { tool, profileStart, profile, amount, shift } = drag;
    if (profileStart) {
      resetVisuals();
      if (profile?.width >= .05 && profile.height >= .05) {
        arm.profile = profile;
        profilePreview(profile);
        sync();
      } else show(arm.pick);
      render();
      return;
    }
    if (tool === 'move' ? !shift || shift.length() < .02 : Math.abs(amount) < .02) {
      resetVisuals();
      if (arm?.profile) profilePreview(arm.profile);
      else if (arm?.pick) show(arm.pick);
      render();
      return;
    }
    const [kind, inputs] = operation(drag);
    cancel();
    commit(kind, inputs, captions[tool]);
  }

  stage.addEventListener('contextmenu', (event) => event.preventDefault(), listen);
  canvas.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    if (drag || context || press?.moved || performance.now() - draggedAt < 160 || !available() || blocked()) return;
    const selected = pick(event);
    if (selected) open(event, selected);
  }, { ...listen, capture: true });
  canvas.addEventListener('pointerdown', (event) => {
    if (event.button === 2 && !blocked()) press = { x: event.clientX, y: event.clientY, moved: false };
    else begin(event);
  }, { ...listen, capture: true });
  canvas.addEventListener('pointermove', update, listen);
  canvas.addEventListener('pointerup', (event) => {
    if (event.button === 0) finish();
    if (event.button !== 2) return;
    const still = press && !press.moved && Math.hypot(event.clientX - press.x, event.clientY - press.y) <= 5;
    if (press && !still) draggedAt = performance.now();
    press = undefined;
    if (still && !drag && !context && available()) {
      const selected = pick(event);
      if (selected) open(event, selected);
      else dismiss();
    }
  }, listen);
  canvas.addEventListener('lostpointercapture', () => { if (drag) cancel(); }, listen);
  canvas.addEventListener('pointercancel', () => { press = undefined; cancel(); }, listen);
  canvas.addEventListener('pointerleave', () => { if (!drag && !arm && !context) { show(null); render(); } }, listen);
  document.addEventListener('pointerdown', (event) => {
    if (context && !wheel.element.contains(event.target) && event.target !== canvas) dismiss();
  }, { ...listen, capture: true });
  document.addEventListener('keydown', (event) => {
    if (!canvas.getClientRects().length) return;
    if (event.key === 'Escape' && (arm || context || drag)) { event.preventDefault(); cancel(); }
    if (event.shiftKey && event.key === 'F10' && event.target === canvas && available()) {
      event.preventDefault();
      openFocused();
    }
  }, listen);
  function openFocused() {
    if (!available() || blocked()) return false;
    const area = canvas.getBoundingClientRect();
    const candidates = [[.5,.5], [.45,.5], [.55,.5], [.5,.43], [.5,.57], [.4,.47], [.6,.47],
      [.35,.55], [.65,.55], [.55,.65]];
    let selected = hovered;
    for (const [x, y] of candidates) {
      if (selected) break;
      selected = pick({ clientX: area.x + x * area.width, clientY: area.y + y * area.height });
    }
    if (!selected) return false;
    const point = selected.hit.point.clone().project(camera);
    open({ clientX: area.x + (point.x + 1) * area.width / 2, clientY: area.y + (1 - point.y) * area.height / 2 }, selected);
    return true;
  }
  return {
    cancel,
    pickAt: pick,
    openFocused,
    setMode(tool) { cancel(); mode = tool; },
    setShape(value) { shape = value; sync(); },
    dispose() {
      abort.abort();
      resetVisuals();
      for (const object of [highlight, edge, draft, border, exact, exactEdges]) {
        object.geometry.dispose(); object.material.dispose(); scene.remove(object);
      }
      wheel.element.remove();
      metric.remove();
    },
  };
}
