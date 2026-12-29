import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { surfaceMaterial } from './surfaceMaterials.js';

export const gearSurfaces = { Steel: 'turned-3', Aluminium: 'brushed-1', Nylon: 'plastic-2' };

export function gearGeometry(gear, outline) {
  const points = outline(gear).map(({ x, y }) => new THREE.Vector2(x, -y));
  const shape = new THREE.Shape(points);
  shape.closePath();
  if (gear.bore > 0) {
    const hole = new THREE.Path();
    hole.absarc(0, 0, gear.bore / 2, 0, Math.PI * 2, false);
    shape.holes.push(hole);
  }
  const bevel = Math.min(gear.module * .075, gear.width / 12);
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: gear.width - bevel * 2, bevelEnabled: true,
    bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2, curveSegments: 36, steps: 1 });
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(0, bevel, 0);
  const uv = geometry.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / 30, uv.getY(i) / 30);
  return geometry;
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
      const turn = center.applyAxisAngle(new THREE.Vector3(0, 1, 0), -gear.angle);
      return { shape: 'Imported mesh', name: `Gear ${index + 1} · ${gear.teeth} teeth`, mesh, size: size.toArray(),
        position: [gear.x - x + turn.x, turn.y, gear.y - y + turn.z],
        angles: [0, THREE.MathUtils.radToDeg(-gear.angle), 0], texture: gearSurfaces[gear.material] };
    } finally { geometry.dispose(); }
  });
}

export function createGearScene(host, outline, contactLines, actions, thermalColor) {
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
  const objects = new Map(), stress = new THREE.Group();
  scene.add(stress);
  let frame, goal, targetId, gesture, lastWheel = 0;
  const render = () => { if (!host.hidden && host.clientWidth > 1) renderer.render(scene, camera); };
  function resize() {
    if (host.hidden || host.clientWidth < 2 || host.clientHeight < 2) return;
    camera.aspect = host.clientWidth / host.clientHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(host.clientWidth, host.clientHeight, false);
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
  const gearAt = () => ray.intersectObjects([...objects.values()].map(({ mesh }) => mesh), false)[0]?.object.userData.gear;
  const planePoint = (height) => ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -height), new THREE.Vector3());
  canvas.addEventListener('contextmenu', (event) => event.preventDefault());
  canvas.addEventListener('pointerdown', (event) => {
    if (![0, 2].includes(event.button) || event.altKey || gesture) return;
    against(event);
    const gear = gearAt(), point = gear && planePoint(gear.width);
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
    const { gear, point, mode } = gesture, next = planePoint(gear.width);
    if (!next) return;
    if (mode === 'move') actions.move(gear, next.x - point.x, next.z - point.z);
    else {
      const theta = Math.atan2(next.z - gear.y, next.x - gear.x) - Math.atan2(point.z - gear.y, point.x - gear.x);
      actions.rotate(gear, Math.atan2(Math.sin(theta), Math.cos(theta)));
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
    solid.material.emissive.set('#1a7d6a');
    const line = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(outline(gear).map(({ x, y }) =>
      new THREE.Vector3(x, gear.width + .12, y))), new THREE.LineBasicMaterial({ color: '#117665', transparent: true }));
    solid.add(line);
    scene.add(solid);
    return solid;
  }

  function update(gears, selected, contacts, stressOnly = false) {
    const ids = new Set(gears.map(({ id }) => id));
    for (const [id, entry] of objects) if (!ids.has(id)) { clearEntry(entry.mesh); objects.delete(id); }
    for (const gear of gears) {
      const key = [gear.teeth, gear.module, gear.width, gear.bore, gear.material].join('/');
      let entry = objects.get(gear.id);
      if (entry?.key !== key) {
        if (entry) clearEntry(entry.mesh);
        entry = { key, mesh: build(gear) };
        objects.set(gear.id, entry);
      }
      entry.mesh.position.set(gear.x, 0, gear.y);
      entry.mesh.userData.gear = gear;
      entry.mesh.rotation.y = -gear.angle;
      entry.mesh.material.emissiveIntensity = gear.id === selected ? .25 : 0;
      const ghost = stressOnly && gear.id === selected;
      if (entry.mesh.material.transparent !== ghost) entry.mesh.material.needsUpdate = true;
      entry.mesh.material.transparent = ghost;
      entry.mesh.material.opacity = ghost ? .13 : 1;
      entry.mesh.material.depthWrite = !ghost;
      entry.mesh.children[0].visible = gear.id === selected && !ghost;
    }
    for (const line of stress.children) { line.geometry.dispose(); line.material.dispose(); }
    stress.clear();
    for (const pair of contacts) {
      const { segments } = contactLines(pair);
      for (const { gear, edges, spread } of segments) {
        const coords = [], colors = [], linePoints = [], lineColors = [];
        const color = new THREE.Color(), top = gear.width + .15;
        const surface = (point, distance, height) => {
          const dx = gear.x - point.x, dy = gear.y - point.y, length = Math.hypot(dx, dy) || 1;
          return [point.x + dx * distance / length, height, point.y + dy * distance / length];
        };
        const heat = (stress, fade, opacity) => {
          color.set(thermalColor(stress * fade));
          return [color.r, color.g, color.b, opacity];
        };
        for (const { point, next, stress: load } of edges) {
          const stops = [[0, 1, .95], [.32, .62, .83], [.67, .27, .54], [1, .01, 0]];
          for (let index = 1; index < stops.length; index++) {
            const [distanceA, fadeA, alphaA] = stops[index - 1], [distanceB, fadeB, alphaB] = stops[index];
            const pa = surface(point, spread * distanceA, top), pb = surface(next, spread * distanceA, top);
            const pc = surface(point, spread * distanceB, top), pd = surface(next, spread * distanceB, top);
            const a = heat(load, fadeA, alphaA), b = heat(load, fadeB, alphaB);
            coords.push(...pa, ...pb, ...pc, ...pc, ...pb, ...pd);
            colors.push(...a, ...a, ...b, ...b, ...a, ...b);
          }
          linePoints.push(...surface(point, 0, top + .04), ...surface(next, 0, top + .04));
          const strength = heat(load, 1, 1).slice(0, 3);
          lineColors.push(...strength, ...strength);
        }
        const patch = new THREE.Mesh(new THREE.BufferGeometry()
          .setAttribute('position', new THREE.Float32BufferAttribute(coords, 3))
          .setAttribute('color', new THREE.Float32BufferAttribute(colors, 4)),
        new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
        const line = new THREE.LineSegments(new THREE.BufferGeometry()
          .setAttribute('position', new THREE.Float32BufferAttribute(linePoints, 3))
          .setAttribute('color', new THREE.Float32BufferAttribute(lineColors, 3)),
        new THREE.LineBasicMaterial({ vertexColors: true, depthWrite: false }));
        patch.renderOrder = 5; line.renderOrder = 6;
        stress.add(patch, line);
      }
    }
    const center = gears.find(({ id }) => id === selected) ?? gears[0];
    if (center && !gesture) {
      const position = new THREE.Vector3(center.x, center.width * .42, center.y);
      if (targetId === undefined) {
        const span = Math.max(50, ...gears.map((gear) => Math.hypot(gear.x - center.x, gear.y - center.y) + gear.teeth * gear.module / 2));
        camera.position.copy(position).add(new THREE.Vector3(.92, 1.2, 1.6).multiplyScalar(span));
      } else camera.position.add(position.clone().sub(orbit.target));
      targetId = center.id;
      orbit.target.copy(position);
    }
    orbit.update();
    resize();
  }
  return { update, focus: () => renderer.domElement.focus() };
}
