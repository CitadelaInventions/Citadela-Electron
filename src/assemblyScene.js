import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { motionEnabled } from './interfaceMotion.js';
import { grabCanvas } from './workspaceMedia.js';
import { partQuaternion } from './assemblyPhysics.js';
import { createAssemblyContactOverlay } from './assemblyContactOverlay.js';

const rendererOptions = { antialias: true, alpha: false, powerPreference: 'high-performance' };
const idleWire = new THREE.Color('#446e66'), poweredWire = new THREE.Color('#16ad92');

export function createAssemblyScene(host, actions) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#e3efec');
  scene.fog = new THREE.Fog('#e3efec', 1200, 6200);
  const camera = new THREE.PerspectiveCamera(42, 1, .2, 30000);
  camera.position.set(260, 230, 290);
  const renderer = new THREE.WebGLRenderer(rendererOptions);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.2;
  const canvas = renderer.domElement;
  canvas.tabIndex = 0;
  canvas.setAttribute('aria-label', '3D machine assembly. Right-click for tools.');
  host.prepend(canvas);
  const orbit = new OrbitControls(camera, canvas);
  orbit.target.set(0, 20, 0);
  orbit.enableDamping = true; orbit.dampingFactor = .19; orbit.minDistance = 9; orbit.maxDistance = 14000;
  const transform = new TransformControls(camera, canvas);
  transform.setSize(.75); transform.setSpace('world'); transform.setTranslationSnap(1); transform.setRotationSnap(Math.PI / 36);
  scene.add(transform.getHelper());
  const objects = new THREE.Group(), wires = new THREE.Group();
  scene.add(objects, wires);
  const floor = new THREE.GridHelper(1800, 180, '#759c93', '#bed3cd');
  floor.position.y = -.12; scene.add(floor);
  const ambient = new THREE.HemisphereLight('#f6fffb', '#8ca6a2', 2.25);
  const sun = new THREE.DirectionalLight('#fff8e9', 2.25), fill = new THREE.DirectionalLight('#c2e9ff', 1.1);
  sun.position.set(180, 400, 180); fill.position.set(-220, 150, -260); scene.add(ambient, sun, fill);
  const selectionBox = new THREE.BoxHelper(undefined, '#0f8879');
  selectionBox.material.depthTest = false; selectionBox.renderOrder = 8; selectionBox.visible = false;
  scene.add(selectionBox);
  const obstruction = new THREE.BoxHelper(undefined, '#e37742');
  obstruction.visible = false; obstruction.material.depthTest = false; obstruction.renderOrder = 9;
  const markers = new THREE.Group(), openings = new THREE.Group();
  scene.add(obstruction, markers, openings);
  const contactOverlay = createAssemblyContactOverlay(host, scene, camera);
  const objectsById = new Map(), ray = new THREE.Raycaster(), cursor = new THREE.Vector2();
  let visibility = false, pointer, selected, editing = 'translate', simulated = false, editableDuringRun = false, frame, cameraGoal, jointVector;
  let connections = [];
  const locations = new Map();
  function invalidate() {
    if (visibility && !frame) frame = requestAnimationFrame(paint);
  }
  function paint(now) {
    frame = null;
    if (!visibility) return;
    const running = actions.frame(now);
    if (cameraGoal) {
      orbit.target.lerp(cameraGoal.target, .23); camera.position.lerp(cameraGoal.eye, .23);
      if (camera.position.distanceToSquared(cameraGoal.eye) < .02) cameraGoal = null;
    }
    const moving = orbit.update();
    if (selectionBox.visible) selectionBox.update();
    contactOverlay.render();
    renderer.render(scene, camera);
    if (running || moving || cameraGoal) invalidate();
  }
  function resize() {
    const width = host.clientWidth, height = host.clientHeight;
    if (!visibility || width < 2 || height < 2) return;
    camera.aspect = width / height; camera.updateProjectionMatrix(); renderer.setSize(width, height, false);
    invalidate();
  }
  new ResizeObserver(resize).observe(host);
  orbit.addEventListener('change', invalidate);
  orbit.addEventListener('start', () => { cameraGoal = null; });
  transform.addEventListener('dragging-changed', ({ value }) => {
    orbit.enabled = !value;
    if (value) actions.dragStart(transform.object?.userData.assemblyId);
    else actions.dragEnd();
  });
  transform.addEventListener('objectChange', () => {
    const object = transform.object;
    if (object) actions.drag(object.userData.assemblyId, object.position, object.quaternion);
    updateWires(); invalidate();
  });
  function hit(event) {
    const rect = canvas.getBoundingClientRect();
    cursor.set((event.clientX - rect.left) / rect.width * 2 - 1, 1 - (event.clientY - rect.top) / rect.height * 2);
    ray.setFromCamera(cursor, camera);
    const first = ray.intersectObjects([...objects.children, ...openings.children], true).find(({ object }) => object.isMesh);
    if (first?.object.userData.boreId) return { id: first.object.userData.assemblyId, point: first.point, boreId: first.object.userData.boreId };
    for (let node = first?.object; node; node = node.parent) if (node.userData.assemblyId) return { id: node.userData.assemblyId, point: first.point };
  }
  canvas.addEventListener('pointerdown', (event) => {
    pointer = { x: event.clientX, y: event.clientY, gizmo: Boolean(transform.axis) };
    if (event.button === 0) canvas.focus({ preventScroll: true });
  });
  canvas.addEventListener('pointerup', (event) => {
    if (!pointer || pointer.gizmo || transform.dragging || Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) > 5) return;
    const selected = hit(event);
    if (event.button === 0) actions.pick(selected?.id, event.shiftKey, selected?.point, selected?.boreId);
  });
  canvas.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    if (pointer && Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) > 6) return;
    const selected = hit(event);
    actions.wheel(event, selected?.id, selected?.point);
  });

  function setPose(object, part) {
    object.position.fromArray(part.position);
    object.quaternion.copy(partQuaternion(part));
  }
  function meshClone(template) {
    const root = template.clone(true);
    root.traverse((node) => {
      if (node.material) node.material = Array.isArray(node.material) ? node.material.map((material) => material.clone()) : node.material.clone();
    });
    return root;
  }
  function clearObjects() {
    transform.detach();
    for (const root of objects.children) root.traverse((node) => {
      for (const material of node.material ? [].concat(node.material) : []) material.dispose();
    });
    objects.clear(); objectsById.clear(); selectionBox.visible = false; obstruction.visible = false;
    contactOverlay.update([]);
    clearMarkers(markers); clearMarkers(openings);
  }
  function rebuild(parts, entries, circuit, showFloor) {
    clearObjects();
    floor.visible = showFloor;
    locations.clear();
    for (const part of parts) {
      const definition = entries.get(part.id)?.asset;
      if (!definition) continue;
      const root = new THREE.Group();
      root.userData.assemblyId = part.id;
      root.name = part.name;
      setPose(root, part);
      const object = meshClone(definition.object), moving = {}, packages = [];
      object.traverse((node) => {
        const role = node.userData.assemblyMotion;
        if (role) {
          let container = node;
          while (container && !container.userData.assemblyPackage) container = container.parent;
          if (container && !part.duplicate) packages.push({ node, role, id: container.userData.assemblyPackage });
          else moving[role] = node;
        }
        if (part.transparent) for (const material of node.material ? [].concat(node.material) : []) {
          material.transparent = true; material.opacity = Math.min(material.opacity, .30); material.depthWrite = false;
        }
      });
      root.add(object); objects.add(root);
      objectsById.set(part.id, { root, moving, packages, circuitId: !part.duplicate && definition.circuitId });
      if (!part.duplicate && definition.circuitId) locations.set(definition.circuitId, { root, pins: definition.pinLocals });
    }
    for (const line of wires.children) { line.geometry.dispose(); line.material.dispose(); }
    wires.clear();
    connections = [];
    for (const wire of circuit?.wires ?? []) {
      const a = locations.get(wire.from.componentId), b = locations.get(wire.to.componentId);
      const from = a?.pins?.[wire.from.pin], to = b?.pins?.[wire.to.pin];
      if (!from || !to) continue;
      const geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(24), 3));
      const line = new THREE.Line(geometry, new THREE.LineBasicMaterial({ color: idleWire, transparent: true, opacity: .58 }));
      line.frustumCulled = false;
      connections.push({ id: wire.id, a, b, from, to, line });
      wires.add(line);
    }
    updateWires();
    choose(selected, editing, simulated);
    invalidate();
  }
  function updateWires(runtime) {
    const a = new THREE.Vector3(), b = new THREE.Vector3(), point = new THREE.Vector3();
    for (const wire of connections) {
      wire.a.root.localToWorld(a.fromArray(wire.from)); wire.b.root.localToWorld(b.fromArray(wire.to));
      const position = wire.line.geometry.attributes.position;
      for (let i = 0; i < position.count; i++) {
        const t = i / (position.count - 1);
        point.lerpVectors(a, b, t);
        point.y += Math.sin(Math.PI * t) * Math.min(10, a.distanceTo(b) * .17);
        position.setXYZ(i, point.x, point.y, point.z);
      }
      position.needsUpdate = true;
      const load = Math.min(1, Math.abs(runtime?.wire(wire.id) ?? 0) * 55);
      wire.line.material.color.copy(idleWire).lerp(poweredWire, load);
      wire.line.material.opacity = .54 + .38 * load;
    }
  }
  function choose(id, mode = editing, running = simulated, liveEditable = editableDuringRun) {
    selected = id; editing = mode; simulated = running; editableDuringRun = liveEditable;
    const root = objectsById.get(id)?.root;
    selectionBox.visible = Boolean(root);
    if (root) selectionBox.setFromObject(root);
    if (root && (!running || liveEditable) && mode !== 'select') {
      transform.setMode(mode);
      transform.attach(root);
    } else transform.detach();
    invalidate();
  }
  function clearMarkers(group) {
    for (const mark of group.children) { mark.geometry.dispose(); mark.material.dispose(); }
    group.clear();
  }
  function showShaft(shaft) {
    clearMarkers(markers);
    if (!shaft) { invalidate(); return; }
    const line = new THREE.Mesh(new THREE.CylinderGeometry(shaft.radius * 1.23, shaft.radius * 1.23, shaft.reach + 1, 24),
      new THREE.MeshBasicMaterial({ color: '#18bda4', opacity: .63, transparent: true, depthTest: false }));
    line.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), shaft.axis);
    line.position.copy(shaft.tip).addScaledVector(shaft.axis, -shaft.reach / 2);
    line.renderOrder = 10; markers.add(line); invalidate();
  }
  function showBores(targets = []) {
    clearMarkers(openings);
    for (const [id, bores] of targets) {
      const root = objectsById.get(id)?.root;
      if (!root) continue;
      for (const { id: boreId, mouth, axis, radius } of bores) {
      const direction = new THREE.Vector3(...axis).applyQuaternion(root.quaternion);
        const material = new THREE.MeshBasicMaterial({ color: '#099985', side: THREE.DoubleSide,
          transparent: true, opacity: .46, depthWrite: false });
        const surface = new THREE.Mesh(new THREE.CircleGeometry(radius * 1.06, 28), material);
        surface.userData = { assemblyId: id, boreId };
        surface.position.copy(root.localToWorld(new THREE.Vector3(...mouth))).addScaledVector(direction, .085);
        surface.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), direction);
        surface.renderOrder = 10; openings.add(surface);
      }
    }
    invalidate();
  }
  return {
    canvas, rebuild, choose, invalidate, showShaft, showBores,
    turnControl(id, position) {
      const knob = objectsById.get(id)?.moving.knob;
      if (knob) { knob.rotation.z = (.5 - position) * Math.PI * 1.5; invalidate(); }
    },
    center: () => orbit.target.clone(),
    show() { visibility = true; resize(); },
    hide() { visibility = false; if (frame) cancelAnimationFrame(frame); frame = null; },
    setPose(id, part) { const root = objectsById.get(id)?.root; if (root) setPose(root, part); },
    update(runtime, showContacts = true) {
      function updateSignal(node, role, signals, inputs) {
        if (role === 'knob') node.rotation.z = (.5 - (inputs?.position ?? .5)) * Math.PI * 1.5;
        if (role === 'button') node.position.z = node.userData.assemblyRest - (inputs?.pressed ? .065 : 0);
        if (role === 'lamp' && node.material?.emissive) node.material.emissiveIntensity = (signals?.brightness ?? 0) * 2.1;
        if (role === 'rgb' && node.material?.emissive) {
          node.material.emissive.setRGB(signals?.redBrightness ?? 0, signals?.greenBrightness ?? 0, signals?.blueBrightness ?? 0);
          node.material.emissiveIntensity = 2.1;
        }
        if (role === 'powered' && node.material?.emissive) node.material.emissiveIntensity = signals?.powered ? .8 : 0;
        if (role.startsWith('segment:') && node.material?.emissive) {
          node.material.emissiveIntensity = (signals?.segments?.[role.slice(8)] ?? 0) * 2.1;
        }
      }
      for (const [id, { root, moving, packages, circuitId }] of objectsById) {
        const pose = runtime.pose(id);
        if (pose && !(transform.dragging && root === transform.object)) { root.position.copy(pose.position); root.quaternion.copy(pose.rotation); }
        const signals = circuitId && runtime.readout(circuitId);
        const shaftAngle = runtime.shaftAngle(id);
        if (moving.rotor) moving.rotor.rotation.x = shaftAngle ?? signals?.angleRadians ?? 0;
        if (moving.horn) moving.horn.rotation.z = -(shaftAngle ?? ((signals?.angleDegrees ?? 90) - 90) * Math.PI / 180);
        const inputs = circuitId && runtime.part(circuitId)?.params;
        for (const [role, node] of Object.entries(moving)) updateSignal(node, role, signals, inputs);
        for (const { id, role, node } of packages) updateSignal(node, role, runtime.readout(id), runtime.part(id)?.params);
      }
      const blocked = runtime.obstruction && objectsById.get(runtime.obstruction.obstacle)?.root;
      obstruction.visible = Boolean(blocked);
      if (blocked) obstruction.setFromObject(blocked);
      contactOverlay.update(showContacts ? runtime.contactDetails : []);
      updateWires(runtime); invalidate();
    },
    joint(from, to) {
      if (jointVector) { scene.remove(jointVector); jointVector.geometry.dispose(); jointVector.material.dispose(); jointVector = null; }
      const a = objectsById.get(from)?.root, b = objectsById.get(to)?.root;
      if (a && b) {
        jointVector = new THREE.Line(new THREE.BufferGeometry().setFromPoints([a.position, b.position]),
          new THREE.LineDashedMaterial({ color: '#09a687', dashSize: 2, gapSize: 1, depthTest: false }));
        jointVector.computeLineDistances(); scene.add(jointVector);
      }
      invalidate();
    },
    fit(id) {
      const root = objectsById.get(id)?.root ?? objects;
      const bounds = new THREE.Box3().setFromObject(root);
      const target = bounds.isEmpty() ? new THREE.Vector3(0, 18, 0) : bounds.getCenter(new THREE.Vector3());
      const span = bounds.isEmpty() ? 200 : Math.max(20, bounds.getBoundingSphere(new THREE.Sphere()).radius);
      const eye = camera.position.clone().sub(orbit.target).normalize().multiplyScalar(span / Math.sin(camera.fov * Math.PI / 360) * 1.16).add(target);
      if (motionEnabled()) cameraGoal = { target, eye };
      else { camera.position.copy(eye); orbit.target.copy(target); orbit.update(); }
      invalidate();
    },
    capture() {
      if (!objects.children.length) return null;
      if (visibility) { renderer.render(scene, camera); return grabCanvas(canvas); }
      const bounds = new THREE.Box3().setFromObject(objects), target = bounds.getCenter(new THREE.Vector3());
      const span = Math.max(20, bounds.getBoundingSphere(new THREE.Sphere()).radius);
      const cameraFrame = camera.clone(), size = renderer.getSize(new THREE.Vector2());
      cameraFrame.aspect = 800 / 520; cameraFrame.updateProjectionMatrix();
      cameraFrame.position.copy(target).add(new THREE.Vector3(.9, .8, 1).normalize().multiplyScalar(span * 3.1));
      cameraFrame.lookAt(target);
      try {
        renderer.setSize(800, 520, false); renderer.render(scene, cameraFrame);
        return grabCanvas(canvas);
      } finally { renderer.setSize(size.x, size.y, false); }
    },
  };
}
