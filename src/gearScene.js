import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { surfaceMaterial } from './surfaceMaterials.js';
import { carrierExtent, circleOutline, contactAt, floorPitch, gearContactPitch, gearFloor, gearHeight, pitchRadius, stagesOf } from './gearTrain.js';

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
      const scale = tapered ? 1 - t * (gear.kind === 'crown' ? .12 : .43) : 1;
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

export function gearGeometry(gear, outline) {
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
  const stages = stagesOf(gear);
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
  const hub = wheelGeometry({ ...gear, width: gear.module, bore: gear.bore }, () =>
    circleOutline(Math.max(gear.bore * .66, gear.module * 2.6), 36)).translate(0, gear.width, 0);
  const result = mergeGeometries([...sections, hub]);
  sections.forEach((section) => section.dispose()); hub.dispose();
  return result;
}

function wheelPose(gear, object) {
  object.position.set(gear.x + (gear.travel ?? 0), gearHeight(gear) - (gear.kind === 'carrier' ? gear.width : 0), gear.y);
  object.quaternion.setFromAxisAngle(new THREE.Vector3(0, 0, 1), gear.tilt ?? 0);
  object.rotateY(gear.kind === 'rack' ? 0 : -gear.angle);
}

export function gearModelAssets(gears, outline) {
  if (!gears.length) return [];
  const x = (Math.min(...gears.map((gear) => gear.x)) + Math.max(...gears.map((gear) => gear.x))) / 2;
  const y = (Math.min(...gears.map((gear) => gear.y)) + Math.max(...gears.map((gear) => gear.y))) / 2;
  return gears.map((gear, index) => {
    const geometry = gearGeometry(gear, outline);
    try {
      geometry.computeBoundingBox();
      const bounds = geometry.boundingBox;
      const size = bounds.getSize(new THREE.Vector3()), center = bounds.getCenter(new THREE.Vector3());
      if (size.toArray().some((value) => value > 500)) throw new Error('A gear exceeds the 500 mm modeling workspace size limit.');
      const mesh = Array.from(geometry.attributes.position.array, (value, axis) =>
        Number(((value - center.getComponent(axis % 3)) / size.getComponent(axis % 3)).toFixed(6)));
      const pose = new THREE.Object3D();
      wheelPose(gear, pose);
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
  const grid = new THREE.GridHelper(540, 54, '#83a6a2', '#b5d3ce');
  grid.position.set(105, -.7, 68);
  scene.add(grid);
  const objects = new Map();
  let frame, goal, targetId, gesture, contextStart, lastWheel = 0, renderWidth, renderHeight, activeFloor = 0;
  let activeContacts = [];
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
    .filter(({ userData }) => gearFloor(userData.gear) === activeFloor), false)[0]?.object.userData.gear;
  const planePoint = (height) => ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -height), new THREE.Vector3());
  canvas.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    if (!contextStart || contextStart.moved || Math.hypot(event.clientX - contextStart.x, event.clientY - contextStart.y) > 5) return;
    actions.menu(event, contextStart.gear?.id);
  });
  canvas.addEventListener('pointerdown', (event) => {
    if (![0, 2].includes(event.button) || event.altKey || gesture) return;
    against(event);
    const gear = gearAt(), point = gear && planePoint(gear.width + gearHeight(gear));
    if (event.button === 2) contextStart = { x: event.clientX, y: event.clientY, gear };
    if (!point) return;
    event.preventDefault(); event.stopImmediatePropagation();
    canvas.focus({ preventScroll: true });
    canvas.setPointerCapture(event.pointerId);
    orbit.enabled = false;
    gesture = { id: event.pointerId, gear, point, mode: event.button === 2 ? 'move' : 'rotate' };
    actions.select(gear.id);
  }, true);
  canvas.addEventListener('pointermove', (event) => {
    against(event);
    if (gesture?.id !== event.pointerId) {
      canvas.style.cursor = gearAt() ? 'grab' : '';
      return;
    }
    const { gear, point, mode } = gesture, next = planePoint(gear.width + gearHeight(gear));
    if (!next) return;
    if (mode === 'move') {
      if (!contextStart.moved && Math.hypot(event.clientX - contextStart.x, event.clientY - contextStart.y) <= 5) return;
      contextStart.moved = true;
      actions.move(gear, next.x - point.x, next.z - point.z);
    }
    else {
      const theta = Math.atan2(next.z - gear.y, next.x - gear.x) - Math.atan2(point.z - gear.y, point.x - gear.x);
      actions.rotate(gear, gear.kind === 'rack' ? next.x - point.x : Math.atan2(Math.sin(theta), Math.cos(theta)));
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

  function build(gear) {
    const geometry = gearGeometry(gear, outline);
    const solid = new THREE.Mesh(geometry, surfaceMaterial(gearSurfaces[gear.material]));
    if (gear.kind === 'carrier') solid.material.color.set('#4f9184');
    solid.material.emissive.set('#1a7d6a');
    const line = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(outline(gear).map(({ x, y }) =>
      new THREE.Vector3(x, gear.width + .12, y))), new THREE.LineBasicMaterial({ color: '#117665', transparent: true }));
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
        const spots = contactSpots.get(gear.id) ?? [];
        const spread = gear.module * (1.6 + Math.min(1.6, pair.contact / 550));
        if (spots.length < stressContacts) spots.push([pitch.x, pitch.y, pair.contact, spread * 1.25]);
        contactSpots.set(gear.id, spots);
      }
    }
    for (const gear of gears) {
      const heat = objects.get(gear.id)?.mesh.children[1];
      if (!heat) continue;
      const spots = heat.material.uniforms.spots.value, active = contactSpots.get(gear.id) ?? [];
      heat.visible = gearFloor(gear) === activeFloor && active.some((spot) => spot[2] > 0);
      heat.material.uniforms.width.value = gear.width;
      for (let index = 0; index < stressContacts; index++) spots[index].set(...(active[index] ?? [0, 0, 0, 0]));
    }
  }
  function updateShafts(links) {
    const present = new Set();
    for (const { first, second } of links) {
      const id = [first.id, second.id].sort().join('/');
      present.add(id);
      if (!shafts.has(id)) { const mesh = new THREE.Mesh(shaftShape, shaftMaterial); shafts.set(id, mesh); scene.add(mesh); }
      const mesh = shafts.get(id);
      const a = gearHeight(first) + first.width * .5, b = gearHeight(second) + second.width * .5;
      const size = Math.max(.6, Math.min(first.bore || first.module * 1.5, second.bore || second.module * 1.5) * .46);
      mesh.position.set(first.x, (a + b) / 2, first.y);
      mesh.scale.set(size, Math.max(.1, Math.abs(a - b)), size);
    }
    for (const [id, mesh] of shafts) if (!present.has(id)) { scene.remove(mesh); shafts.delete(id); }
  }
  function update(gears, selected, contacts, { stressOnly = false, floor = 0, links = [] } = {}) {
    const ids = new Set(gears.map(({ id }) => id));
    activeFloor = floor;
    const carrierDepth = gears.reduce((depth, gear) => gear.kind === 'carrier' && gearFloor(gear) === floor
      ? Math.max(depth, gear.width) : depth, 0);
    grid.position.y = floor * floorPitch - carrierDepth - .7;
    activeContacts = contacts;
    for (const [id, entry] of objects) if (!ids.has(id)) { clearEntry(entry.mesh); objects.delete(id); }
    for (const gear of gears) {
      const key = [gear.kind, gear.teeth, gear.secondary, gear.starts, gear.hand, gear.module, gear.width, gear.bore, gear.material, gear.orbitRadius, gear.pinHeight].join('/');
      let entry = objects.get(gear.id);
      if (entry?.key !== key) {
        if (entry) clearEntry(entry.mesh);
        entry = { key, mesh: build(gear) };
        objects.set(gear.id, entry);
      }
      wheelPose(gear, entry.mesh);
      entry.mesh.userData.gear = gear;
      entry.mesh.material.emissiveIntensity = gear.id === selected ? .25 : 0;
      const otherFloor = gearFloor(gear) !== floor;
      const ghost = otherFloor || stressOnly && gear.id === selected;
      if (entry.mesh.material.transparent !== ghost) entry.mesh.material.needsUpdate = true;
      entry.mesh.material.transparent = ghost;
      entry.mesh.material.opacity = otherFloor ? .26 : ghost ? .13 : 1;
      entry.mesh.material.depthWrite = !ghost;
      entry.mesh.children[0].visible = gear.id === selected && !ghost;
    }
    setHeat(gears);
    updateShafts(links);
    const center = gears.find(({ id }) => id === selected) ?? gears.find((gear) => gearFloor(gear) === floor);
    if (!gesture) {
      const position = center ? new THREE.Vector3(center.x, gearHeight(center) + center.width * .42, center.y) :
        new THREE.Vector3(orbit.target.x || 105, floor * floorPitch, orbit.target.z || 68);
      if (targetId === undefined) {
        const span = Math.max(50, ...gears.map((gear) => Math.hypot(gear.x - position.x, gear.y - position.z) +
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
      for (const gear of gears) {
        const mesh = objects.get(gear.id)?.mesh;
        if (mesh) wheelPose(gear, mesh);
      }
      setHeat(gears);
      render();
    },
    fit() { targetId = undefined; },
    focus: () => renderer.domElement.focus(),
  };
}
