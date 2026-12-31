import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { surfaceMaterial } from './surfaceMaterials.js';
import { carrierExtent, circleOutline, contactAt, gearContactPitch, gearFloor, gearHeight, pitchRadius, shaftVector, stagesOf } from './gearTrain.js';
import { floorHeight } from './gearFloors.js';

export const gearSurfaces = { Steel: 'turned-3', Aluminium: 'brushed-1', Nylon: 'plastic-2' };
const stressContacts = 6;

function gearStressMaterial() {
  const warm = ['#302db1', '#277bea', '#28d9d4', '#e3ec50', '#ff9629', '#f33e30', '#fff0bd']
    .map((color) => new THREE.Color(color));
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    uniforms: { spots: { value: Array.from({ length: stressContacts }, () => new THREE.Vector4()) },
      tones: { value: warm }, width: { value: 1 } },
    vertexShader: `
      varying vec3 worldPoint;
      varying float localY;
      void main() {
        worldPoint = (modelMatrix * vec4(position, 1.0)).xyz;
        localY = position.y;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform vec4 spots[${stressContacts}];
      uniform vec3 tones[7];
      uniform float width;
      varying vec3 worldPoint;
      varying float localY;
      vec3 heat(float v) {
        if (v < 110.0) return mix(tones[0], tones[1], v / 110.0);
        if (v < 225.0) return mix(tones[1], tones[2], (v - 110.0) / 115.0);
        if (v < 380.0) return mix(tones[2], tones[3], (v - 225.0) / 155.0);
        if (v < 540.0) return mix(tones[3], tones[4], (v - 380.0) / 160.0);
        if (v < 720.0) return mix(tones[4], tones[5], (v - 540.0) / 180.0);
        return mix(tones[5], tones[6], clamp((v - 720.0) / 200.0, 0.0, 1.0));
      }
      void main() {
        float load = 0.0;
        float weight = 0.0;
        for (int i = 0; i < ${stressContacts}; i++) {
          vec4 contact = spots[i];
          if (contact.w <= 0.0) continue;
          float d = length(worldPoint.xz - contact.xy) / contact.w;
          float spread = exp(-2.6 * d * d) * (1.0 - smoothstep(0.82, 1.42, d));
          load = max(load, contact.z * spread);
          weight = max(weight, spread);
        }
        float axial = 1.0 - 0.16 * abs(localY * 2.0 / max(0.01, width) - 1.0);
        float alpha = min(0.97, sqrt(weight) * 1.10) * clamp(load / 12.0, 0.0, 1.0);
        if (alpha < 0.028) discard;
        gl_FragColor = vec4(heat(load * axial), alpha);
        #include <colorspace_fragment>
      }`,
  });
}

function wheelGeometry(gear, outline) {
  const toothed = outline(gear);
  const path = gear.kind === 'internal' ? circleOutline(pitchRadius(gear) + 3.6 * gear.module) : toothed;
  const points = path.map(({ x, y }) => new THREE.Vector2(x, -y));
  const shape = new THREE.Shape(points);
  shape.closePath();
  if (gear.kind === 'internal') {
    const hole = new THREE.Path(toothed.map(({ x, y }) => new THREE.Vector2(x, -y)));
    hole.closePath(); shape.holes.push(hole);
  } else if (gear.bore > 0 && gear.kind !== 'rack') {
    const hole = new THREE.Path();
    hole.absarc(0, 0, gear.bore / 2, 0, Math.PI * 2, false);
    shape.holes.push(hole);
  }
  const bevel = Math.min(gear.module * .075, gear.width / 12);
  const curved = ['helical', 'herringbone', 'double', 'spiral', 'zerol', 'spiral-miter', 'crossed', 'worm'].includes(gear.kind);
  const tapered = ['bevel', 'spiral', 'zerol', 'miter', 'spiral-miter', 'crown'].includes(gear.kind);
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: gear.width - bevel * 2, bevelEnabled: true,
    bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2, curveSegments: 36, steps: curved ? (gear.kind === 'worm' ? 42 : 10) : 1 });
  if (curved || tapered) {
    const points = geometry.attributes.position;
    const direction = gear.hand ?? 1;
    const helix = direction * (gear.kind === 'worm' ? gear.width * 2 / (gear.module * (gear.starts || 1)) :
      (gear.kind === 'crossed' ? .92 : .48) * gear.width / Math.max(gear.module, pitchRadius(gear)));
    for (let i = 0; i < points.count; i++) {
      const z = points.getZ(i), t = THREE.MathUtils.clamp((z + bevel) / gear.width, 0, 1);
      const profile = gear.kind === 'herringbone' ? .5 - Math.abs(t - .5) : gear.kind === 'zerol' ? t * (1 - t) : t;
      const turn = curved ? helix * profile : 0;
      const taper = gear.kind === 'crown' ? .12 : Math.min(.86, gear.width / (gear.coneHeight || pitchRadius(gear)));
      const scale = tapered ? 1 - t * taper : 1;
      const x = points.getX(i) * scale, y = points.getY(i) * scale;
      points.setXYZ(i, x * Math.cos(turn) - y * Math.sin(turn), x * Math.sin(turn) + y * Math.cos(turn), z);
    }
    geometry.computeVertexNormals();
  }
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(0, bevel, 0);
  const uv = geometry.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / 30, uv.getY(i) / 30);
  return geometry;
}

export function gearGeometry(gear, outline, heights) {
  if (gear.kind === 'carrier') {
    const plate = wheelGeometry(gear, outline);
    const bridge = wheelGeometry({ ...gear, width: Math.max(1, gear.module * .8) }, () =>
      circleOutline(1, 180).map(({ x, y }) => {
        const face = Math.atan2(y, x);
        const arm = Math.max(0, (Math.cos(face * 3) - .947) / .053) ** .42;
        const radius = gear.module * 3.8 + (gear.orbitRadius + gear.module * 1.15 - gear.module * 3.8) * arm;
        return { x: x * radius, y: y * radius };
      })).translate(0, gear.width + gear.pinHeight - gear.module * .2, 0);
    const parts = [plate, bridge];
    for (let i = 0; i < 3; i++) {
      const bearing = i * Math.PI * 2 / 3;
      const shaft = new THREE.CylinderGeometry(gear.module * .8, gear.module * .85, gear.pinHeight, 24);
      const pin = shaft.toNonIndexed();
      shaft.dispose();
      pin.translate(gear.orbitRadius * Math.cos(bearing), gear.width + gear.pinHeight * .5, gear.orbitRadius * Math.sin(bearing));
      parts.push(pin);
    }
    const geometry = mergeGeometries(parts);
    parts.forEach((part) => part.dispose());
    return geometry;
  }
  const stages = stagesOf(gear, heights);
  if (gear.kind !== 'double' && stages.length === 1) return wheelGeometry(gear, outline);
  if (gear.kind === 'double') {
    const gap = Math.min(gear.module, gear.width / 6), width = (gear.width - gap) / 2;
    const top = wheelGeometry({ ...gear, kind: 'helical', width }, outline).translate(0, width + gap, 0);
    const bottom = wheelGeometry({ ...gear, kind: 'helical', width, hand: -gear.hand }, outline);
    const hub = wheelGeometry({ ...gear, kind: 'spur', teeth: 12, module: gear.module * .46, bore: Math.min(gear.bore, gear.module * 3.4), width: gap },
      (wheel) => circleOutline(Math.max(gear.bore * .62, gear.module * 2.7), 36)).translate(0, width, 0);
    const result = mergeGeometries([top, bottom, hub]);
    top.dispose(); bottom.dispose(); hub.dispose();
    return result;
  }
  const sections = stages.map((stage) => wheelGeometry(stage, outline).translate(0, stage.elevation - stages[0].elevation, 0));
  const shaftBase = stages[0].width, shaftLength = Math.max(.15, stages[1].elevation - stages[0].elevation - shaftBase);
  const hub = wheelGeometry({ ...gear, width: shaftLength, bore: gear.bore }, () =>
    circleOutline(Math.max(gear.bore * .66, gear.module * 2.6), 36)).translate(0, shaftBase, 0);
  const result = mergeGeometries([...sections, hub]);
  sections.forEach((section) => section.dispose()); hub.dispose();
  return result;
}

const yAxis = new THREE.Vector3(0, 1, 0), direction = new THREE.Vector3();
function wheelPose(gear, object, elevation) {
  object.position.set(gear.x + (gear.travel ?? 0), elevation - (gear.kind === 'carrier' ? gear.width : 0), gear.y);
  object.quaternion.setFromUnitVectors(yAxis, direction.fromArray(shaftVector(gear)));
  object.rotateY(gear.kind === 'rack' ? 0 : -gear.angle);
}

export function gearModelAssets(gears, outline, heights, links = []) {
  if (!gears.length) return [];
  const x = (Math.min(...gears.map((gear) => gear.x)) + Math.max(...gears.map((gear) => gear.x))) / 2;
  const y = (Math.min(...gears.map((gear) => gear.y)) + Math.max(...gears.map((gear) => gear.y))) / 2;
  return gears.map((gear, index) => {
    const bevel = links.find(({ first, second, mode }) => mode === 'bevel' && (first.id === gear.id || second.id === gear.id));
    const shape = bevel ? { ...gear, coneHeight: pitchRadius(bevel.a.id === gear.id ? bevel.b : bevel.a) } : gear;
    const geometry = gearGeometry(shape, outline, heights);
    try {
      geometry.computeBoundingBox();
      const bounds = geometry.boundingBox;
      const size = bounds.getSize(new THREE.Vector3()), center = bounds.getCenter(new THREE.Vector3());
      if (size.toArray().some((value) => value > 500)) throw new Error('A gear exceeds the 500 mm modeling workspace size limit.');
      const mesh = Array.from(geometry.attributes.position.array, (value, axis) =>
        Number(((value - center.getComponent(axis % 3)) / size.getComponent(axis % 3)).toFixed(6)));
      const pose = new THREE.Object3D();
      wheelPose(gear, pose, gearHeight(gear, heights));
      const turn = center.applyQuaternion(pose.quaternion).add(pose.position);
      const angles = new THREE.Euler().setFromQuaternion(pose.quaternion).toArray().slice(0, 3).map(THREE.MathUtils.radToDeg);
      return { shape: 'Imported mesh', name: gear.kind === 'carrier' ? 'Planet carrier' : `Gear ${index + 1} · ${gear.teeth} teeth`, mesh, size: size.toArray(),
        position: [turn.x - x, turn.y, turn.z - y],
        angles, texture: gearSurfaces[gear.material] };
    } finally { geometry.dispose(); }
  });
}

export function createGearScene(host, outline, actions) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.8));
  renderer.domElement.tabIndex = 0;
  renderer.domElement.setAttribute('aria-label', '3D gears. Arrow keys orbit the selected gear.');
  host.append(renderer.domElement);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#dcebe8');
  const camera = new THREE.PerspectiveCamera(38, 1, .2, 12000);
  const orbit = new OrbitControls(camera, renderer.domElement);
  orbit.enablePan = false;
  orbit.minPolarAngle = .12;
  orbit.maxPolarAngle = Math.PI * .83;
  orbit.minDistance = 13;
  orbit.maxDistance = 5500;
  const sun = new THREE.DirectionalLight('#fff5df', 3.2);
  sun.position.set(45, 115, 70);
  const fill = new THREE.DirectionalLight('#c4e6f0', 2);
  fill.position.set(-80, 95, -60);
  scene.add(sun, fill, new THREE.HemisphereLight('#edf9f7', '#587579', 2.4));
  const objects = new Map();
  const floorGrids = new Map(), floorHandles = new Map();
  const handleRail = document.createElement('div');
  handleRail.className = 'mechanical-floor-handles';
  handleRail.setAttribute('aria-label', 'Drag floor heights');
  host.append(handleRail);
  let frame, goal, targetId, gesture, contextStart, lastWheel = 0, renderWidth, renderHeight, activeFloor = 0;
  let activeContacts = [];
  let state = {}, floorDrag;
  const shafts = new Map(), shaftShape = new THREE.CylinderGeometry(1, 1, 1, 20);
  const shaftMaterial = new THREE.MeshStandardMaterial({ color: '#71978e', roughness: .36, metalness: .4 });
  const render = () => { if (!host.hidden && host.clientWidth > 1) renderer.render(scene, camera); };
  function resize() {
    if (host.hidden || host.clientWidth < 2 || host.clientHeight < 2) return;
    camera.aspect = host.clientWidth / host.clientHeight;
    camera.updateProjectionMatrix();
    if (renderWidth !== host.clientWidth || renderHeight !== host.clientHeight) {
      renderWidth = host.clientWidth; renderHeight = host.clientHeight;
      renderer.setSize(renderWidth, renderHeight, false);
    }
    render();
  }
  new ResizeObserver(resize).observe(host);
  orbit.addEventListener('change', render);
  orbit.addEventListener('start', () => { cancelAnimationFrame(frame); frame = undefined; goal = null; });
  function animate() {
    frame = undefined;
    if (host.hidden || !goal) return;
    const spherical = new THREE.Spherical().setFromVector3(camera.position.clone().sub(orbit.target));
    spherical.theta = THREE.MathUtils.lerp(spherical.theta, goal.theta, .22);
    spherical.phi = THREE.MathUtils.lerp(spherical.phi, goal.phi, .22);
    const done = Math.abs(spherical.theta - goal.theta) + Math.abs(spherical.phi - goal.phi) < .001;
    if (done) { spherical.theta = goal.theta; spherical.phi = goal.phi; }
    camera.position.setFromSpherical(spherical).add(orbit.target);
    orbit.update();
    if (done) goal = null;
    else frame = requestAnimationFrame(animate);
  }
  renderer.domElement.addEventListener('keydown', (event) => {
    if (event.key.toLowerCase() === 'm' || event.key === 'F10' && event.shiftKey) {
      event.preventDefault(); actions.menu(); return;
    }
    if (['PageUp', 'PageDown'].includes(event.key)) {
      event.preventDefault(); actions.floor(event.key === 'PageUp' ? 1 : -1); return;
    }
    const shift = { ArrowLeft: [-.19, 0], ArrowRight: [.19, 0], ArrowUp: [0, -.16], ArrowDown: [0, .16] }[event.key];
    if (!shift) return;
    event.preventDefault();
    event.stopPropagation();
    goal ??= new THREE.Spherical().setFromVector3(camera.position.clone().sub(orbit.target));
    goal.theta += shift[0];
    goal.phi = THREE.MathUtils.clamp(goal.phi + shift[1], orbit.minPolarAngle, orbit.maxPolarAngle);
    // Keep theta close to the camera's wrapped angle when crossing the rear.
    const now = new THREE.Spherical().setFromVector3(camera.position.clone().sub(orbit.target));
    goal.theta = now.theta + Math.atan2(Math.sin(goal.theta - now.theta), Math.cos(goal.theta - now.theta));
    if (!frame) frame = requestAnimationFrame(animate);
  });
  const canvas = renderer.domElement, ray = new THREE.Raycaster();
  orbit.mouseButtons.RIGHT = THREE.MOUSE.ROTATE;
  const against = (event) => {
    const box = canvas.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2((event.clientX - box.x) / box.width * 2 - 1, 1 - (event.clientY - box.y) / box.height * 2), camera);
    return ray.ray;
  };
  const gearAt = () => ray.intersectObjects([...objects.values()].map(({ mesh }) => mesh)
    .filter(({ visible }) => visible), false)[0]?.object.userData.gear;
  const planePoint = (height) => ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -height), new THREE.Vector3());
  function startHeightDrag(event, floor, target) {
    if (floorDrag || event.button !== 0) return;
    actions.selectFloor(floor);
    const height = floorHeight(state.heights, floor);
    const mark = new THREE.Vector3(orbit.target.x, height, orbit.target.z);
    const screenY = mark.clone().project(camera).y;
    const higher = mark.add(yAxis).project(camera).y;
    const pixels = Math.max(.03, Math.abs(higher - screenY) * canvas.clientHeight / 2);
    floorDrag = { floor, height, pixels, y: event.clientY, id: event.pointerId, moved: false };
    orbit.enabled = false;
    target.setPointerCapture(event.pointerId);
  }
  function moveHeight(event) {
    if (floorDrag?.id !== event.pointerId || event.clientY === floorDrag.y && !floorDrag.moved) return;
    floorDrag.moved = true;
    actions.height(floorDrag.floor, floorDrag.height + (floorDrag.y - event.clientY) / floorDrag.pixels);
  }
  function finishHeight(event) {
    if (floorDrag?.id !== event.pointerId) return;
    if (floorDrag.moved) actions.saveHeight();
    floorDrag = null;
    orbit.enabled = true;
  }
  for (const target of [canvas, handleRail]) {
    target.addEventListener('pointermove', moveHeight);
    target.addEventListener('lostpointercapture', finishHeight);
  }
  canvas.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    if (!contextStart || contextStart.moved || Math.hypot(event.clientX - contextStart.x, event.clientY - contextStart.y) > 5) return;
    actions.menu(event, contextStart.gear?.id);
  });
  canvas.addEventListener('pointerdown', (event) => {
    if (![0, 2].includes(event.button) || gesture) return;
    against(event);
    if (event.altKey && event.button === 0) {
      const found = [...floorGrids.entries()].map(([floor, grid]) => ({ floor, grid, point: planePoint(grid.position.y) }))
        .filter(({ grid, point }) => point && Math.abs(point.x - grid.position.x) <= 270 && Math.abs(point.z - grid.position.z) <= 270)
        .sort((a, b) => a.point.distanceToSquared(camera.position) - b.point.distanceToSquared(camera.position))[0];
      if (found) {
        startHeightDrag(event, found.floor, canvas);
        event.preventDefault(); event.stopImmediatePropagation();
      }
      return;
    }
    const gear = gearAt(), mode = event.button === 2 ? 'move' : 'rotate';
    const center = gear && new THREE.Vector3(gear.x, gear.elevation, gear.y);
    const normal = gear && direction.fromArray(shaftVector(gear)).clone();
    const face = center && center.clone().addScaledVector(normal, gear.width / 2);
    const plane = gear && new THREE.Plane().setFromNormalAndCoplanarPoint(
      mode === 'move' || gear.kind === 'rack' ? yAxis : normal, face);
    const point = plane && ray.ray.intersectPlane(plane, new THREE.Vector3());
    if (event.button === 2) contextStart = { x: event.clientX, y: event.clientY, gear };
    if (!point) return;
    event.preventDefault(); event.stopImmediatePropagation();
    canvas.focus({ preventScroll: true });
    canvas.setPointerCapture(event.pointerId);
    orbit.enabled = false;
    gesture = { id: event.pointerId, gear, point, mode, plane, center, normal };
    actions.select(gear.id, gearFloor(gear));
  }, true);
  canvas.addEventListener('pointermove', (event) => {
    against(event);
    if (gesture?.id !== event.pointerId) {
      canvas.style.cursor = gearAt() ? 'grab' : '';
      return;
    }
    const { gear, point, mode, plane, center, normal } = gesture;
    const next = ray.ray.intersectPlane(plane, new THREE.Vector3());
    if (!next) return;
    if (mode === 'move') {
      if (!contextStart.moved && Math.hypot(event.clientX - contextStart.x, event.clientY - contextStart.y) <= 5) return;
      contextStart.moved = true;
      actions.move(gear, next.x - point.x, next.z - point.z);
    }
    else {
      const from = point.clone().sub(center).projectOnPlane(normal), to = next.clone().sub(center).projectOnPlane(normal);
      const theta = Math.atan2(to.clone().cross(from).dot(normal), from.dot(to));
      actions.rotate(gear, gear.kind === 'rack' ? next.x - point.x : theta);
    }
    gesture.point = next;
  });
  const finish = (event) => {
    if (gesture?.id !== event.pointerId) return;
    gesture = null; orbit.enabled = true;
    actions.finish();
  };
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(event, finish);
  canvas.addEventListener('wheel', (event) => {
    if (event.ctrlKey || !event.deltaY) return;
    against(event);
    const hit = gearAt();
    if (!hit) return;
    event.preventDefault(); event.stopImmediatePropagation();
    if (event.timeStamp - lastWheel < 45 && lastWheel) return;
    lastWheel = event.timeStamp;
    actions.teeth(hit, -Math.sign(event.deltaY));
  }, { capture: true, passive: false });

  function clearEntry(mesh) {
    scene.remove(mesh);
    mesh.geometry.dispose();
    mesh.material.dispose();
    for (const child of mesh.children) { child.geometry.dispose(); child.material.dispose(); }
  }

  const stageId = ({ id, stage }) => id + '/' + stage;
  function build(gear) {
    const geometry = gear.kind === 'compound' ? wheelGeometry({ ...gear, kind: 'spur' }, outline) : gearGeometry(gear, outline);
    const solid = new THREE.Mesh(geometry, surfaceMaterial(gearSurfaces[gear.material]));
    if (gear.kind === 'carrier') solid.material.color.set('#4f9184');
    solid.material.emissive.set('#1a7d6a');
    const rim = ['bevel', 'spiral', 'zerol', 'miter', 'spiral-miter', 'crown'].includes(gear.kind) ? -.12 : gear.width + .12;
    const line = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(outline(gear).map(({ x, y }) =>
      new THREE.Vector3(x, rim, y))), new THREE.LineBasicMaterial({ color: '#117665', transparent: true }));
    const heat = new THREE.Mesh(geometry.clone(), gearStressMaterial());
    heat.name = '3D contact stress';
    heat.renderOrder = 8; heat.raycast = () => {}; heat.visible = false;
    solid.add(line, heat);
    scene.add(solid);
    return solid;
  }

  function setHeat(gears) {
    const positions = new Map(gears.map((gear) => [gear.id, gear]));
    const contactSpots = new Map();
    for (const pair of activeContacts) {
      const pitch = gearContactPitch(contactAt(pair, positions));
      for (const gear of [pair.a, pair.b]) {
        const key = stageId(gear), spots = contactSpots.get(key) ?? [];
        const spread = gear.module * (1.6 + Math.min(1.6, pair.contact / 550));
        if (spots.length < stressContacts) spots.push([pitch.x, pitch.y, pair.contact, spread * 1.25]);
        contactSpots.set(key, spots);
      }
    }
    for (const [key, { mesh }] of objects) {
      const { gear } = mesh.userData, heat = mesh.children[1];
      const spots = heat.material.uniforms.spots.value, active = contactSpots.get(key) ?? [];
      heat.visible = mesh.visible && gearFloor(gear) === activeFloor && active.some((spot) => spot[2] > 0);
      heat.material.uniforms.width.value = gear.width;
      for (let index = 0; index < stressContacts; index++) spots[index].set(...(active[index] ?? [0, 0, 0, 0]));
    }
  }
  function updateShafts(links, parts) {
    const present = new Set();
    const internal = parts.filter(({ kind }) => kind === 'compound').map((part) => {
      const [a, b] = stagesOf(part, state.heights);
      return { a, b };
    });
    for (const { a, b } of [...links.filter(({ mode }) => mode === 'shaft'), ...internal]) {
      if (!state.isVisible(gearFloor(a)) || !state.isVisible(gearFloor(b))) continue;
      const id = [stageId(a), stageId(b)].sort().join('/');
      present.add(id);
      if (!shafts.has(id)) { const mesh = new THREE.Mesh(shaftShape, shaftMaterial); shafts.set(id, mesh); scene.add(mesh); }
      const mesh = shafts.get(id);
      const low = a.elevation + a.width * .5, high = b.elevation + b.width * .5;
      const size = Math.max(.6, Math.min(a.bore || a.module * 1.5, b.bore || b.module * 1.5) * .46);
      mesh.position.set(a.x, (low + high) / 2, a.y);
      mesh.scale.set(size, Math.max(.1, Math.abs(low - high)), size);
    }
    for (const [id, mesh] of shafts) if (!present.has(id)) { scene.remove(mesh); shafts.delete(id); }
  }
  function updateFloors(stages) {
    const floors = new Set(state.floors.filter(state.isVisible));
    for (const [floor, grid] of floorGrids) if (!floors.has(floor)) {
      scene.remove(grid); grid.geometry.dispose(); grid.material.dispose(); floorGrids.delete(floor);
    }
    for (const [floor, handle] of floorHandles) if (!floors.has(floor)) { handle.remove(); floorHandles.delete(floor); }
    for (const floor of [...floors].sort((a, b) => b - a)) {
      if (!floorGrids.has(floor)) {
        const grid = new THREE.GridHelper(540, 54, '#83a6a2', '#b5d3ce');
        grid.material.transparent = true;
        grid.material.depthWrite = false;
        grid.position.set(105, 0, 68);
        scene.add(grid); floorGrids.set(floor, grid);
      }
      const grid = floorGrids.get(floor), height = floorHeight(state.heights, floor);
      const carrierDepth = stages.reduce((depth, gear) => gear.kind === 'carrier' && gearFloor(gear) === floor
        ? Math.max(depth, gear.width) : depth, 0);
      grid.position.y = height - carrierDepth - .7;
      grid.material.opacity = floor === activeFloor ? .92 : .24;
      if (!floorHandles.has(floor)) {
        const handle = document.createElement('button');
        handle.className = 'mechanical-floor-handle'; handle.type = 'button';
        handle.dataset.floorHandle = String(floor + 1);
        handle.setAttribute('role', 'slider');
        handle.setAttribute('aria-label', 'Height of floor ' + (floor + 1));
        handle.setAttribute('aria-valuemin', '-1800'); handle.setAttribute('aria-valuemax', '9000');
        handle.title = 'Drag up or down to move this floor';
        handle.addEventListener('pointerdown', (event) => {
          handle.focus({ preventScroll: true });
          startHeightDrag(event, floor, handle);
        });
        handle.addEventListener('contextmenu', (event) => {
          event.preventDefault(); actions.selectFloor(floor); actions.menu(event);
        });
        handle.addEventListener('keydown', (event) => {
          if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return;
          event.preventDefault();
          actions.selectFloor(floor);
          actions.height(floor, floorHeight(state.heights, floor) + (event.key === 'ArrowUp' ? 1 : -1) * (event.shiftKey ? 5 : 1));
          actions.saveHeight();
        });
        floorHandles.set(floor, handle); handleRail.append(handle);
      }
      const handle = floorHandles.get(floor);
      handle.style.order = String(-floor);
      handle.setAttribute('aria-current', floor === activeFloor ? 'true' : 'false');
      handle.setAttribute('aria-valuenow', height);
      handle.setAttribute('aria-valuetext', height.toFixed(1) + ' mm');
      handle.textContent = `↕  Floor ${floor + 1} · ${height.toFixed(1)} mm`;
    }
  }
  function update(gears, selected, contacts, layout) {
    state = layout;
    const { stressOnly, floor, links, heights, isVisible } = state;
    const stages = gears.flatMap((gear) => stagesOf(gear, heights));
    const ids = new Set(stages.map(stageId));
    activeFloor = floor;
    updateFloors(stages);
    activeContacts = contacts;
    const cones = new Map(links.filter(({ mode }) => mode === 'bevel').flatMap(({ a, b }) =>
      [[stageId(a), pitchRadius(b)], [stageId(b), pitchRadius(a)]]));
    for (const [id, entry] of objects) if (!ids.has(id)) { clearEntry(entry.mesh); objects.delete(id); }
    for (const gear of stages) {
      const id = stageId(gear), coneHeight = cones.get(id);
      const key = [gear.kind, gear.teeth, gear.starts, gear.hand, gear.module, gear.width, gear.bore, gear.material, gear.orbitRadius, gear.pinHeight, coneHeight].join('/');
      let entry = objects.get(id);
      if (entry?.key !== key) {
        if (entry) clearEntry(entry.mesh);
        entry = { key, mesh: build({ ...gear, coneHeight }) };
        objects.set(id, entry);
      }
      wheelPose(gear, entry.mesh, gear.elevation);
      entry.mesh.userData.gear = gear;
      entry.mesh.visible = isVisible(gearFloor(gear));
      const otherFloor = gearFloor(gear) !== floor;
      entry.mesh.material.emissiveIntensity = gear.id === selected && !otherFloor ? .25 : 0;
      const ghost = stressOnly && gear.id === selected && !otherFloor;
      if (entry.mesh.material.transparent !== ghost) entry.mesh.material.needsUpdate = true;
      entry.mesh.material.transparent = ghost;
      entry.mesh.material.opacity = ghost ? .13 : 1;
      entry.mesh.material.depthWrite = !ghost;
      entry.mesh.children[0].visible = gear.id === selected && !otherFloor && !ghost;
    }
    setHeat(gears);
    updateShafts(links, gears);
    const center = stages.find((gear) => gear.id === selected && gearFloor(gear) === floor) ?? stages.find((gear) => gearFloor(gear) === floor);
    if (!gesture && !floorDrag) {
      const position = center ? new THREE.Vector3(center.x, center.elevation, center.y)
        .addScaledVector(direction.fromArray(shaftVector(center)), center.width * (center.kind === 'carrier' ? -.42 : .42)) :
        new THREE.Vector3(orbit.target.x || 105, floorHeight(heights, floor), orbit.target.z || 68);
      if (targetId === undefined) {
        const span = Math.max(50, ...stages.filter((gear) => isVisible(gearFloor(gear))).map((gear) =>
          Math.hypot(gear.x - position.x, gear.y - position.z, (gear.elevation - position.y) * .65) +
          (gear.kind === 'carrier' ? carrierExtent(gear) : pitchRadius(gear))));
        camera.position.copy(position).add(new THREE.Vector3(.92, 1.2, 1.6).multiplyScalar(span));
      } else camera.position.add(position.clone().sub(orbit.target));
      targetId = center?.id ?? 'floor';
      orbit.target.copy(position);
    }
    orbit.update();
    resize();
  }
  return {
    update,
    move(gears) {
      for (const gear of gears.flatMap((gear) => stagesOf(gear, state.heights))) {
        const mesh = objects.get(stageId(gear))?.mesh;
        if (mesh?.visible) wheelPose(gear, mesh, gear.elevation);
      }
      setHeat(gears);
      render();
    },
    fit() { targetId = undefined; },
    focus: () => renderer.domElement.focus(),
  };
}
