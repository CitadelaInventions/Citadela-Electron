import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';
import { OBJExporter } from 'three/addons/exporters/OBJExporter.js';
import { PLYExporter } from 'three/addons/exporters/PLYExporter.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { Brush, Evaluator, ADDITION, SUBTRACTION, INTERSECTION } from 'three-bvh-csg';

const storage = 'citadela-solid-studio-v1';
const primitives = {
  Box: () => new THREE.BoxGeometry(1, 1, 1),
  Sphere: () => new THREE.SphereGeometry(.5, 32, 20),
  Cylinder: () => new THREE.CylinderGeometry(.5, .5, 1, 32),
  Cone: () => new THREE.ConeGeometry(.5, 1, 32),
  Pyramid: () => new THREE.ConeGeometry(.71, 1, 4),
  Wedge: () => {
    const shape = new THREE.Shape();
    shape.moveTo(-.5, -.5); shape.lineTo(.5, -.5); shape.lineTo(-.5, .5); shape.closePath();
    return new THREE.ExtrudeGeometry(shape, { depth: 1, bevelEnabled: false }).translate(0, 0, -.5);
  },
  Torus: () => new THREE.TorusGeometry(.35, .15, 16, 36),
  Capsule: () => new THREE.CapsuleGeometry(.25, .5, 8, 24),
};
const operations = { Union: ADDITION, Subtract: SUBTRACTION, Intersect: INTERSECTION };
const clamp = (value, min, max, fallback) => Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
const triple = (array, min, max, fallback) => [0, 1, 2].map((i) => clamp(array?.[i], min, max, fallback));
const hash = () => crypto.randomUUID();

function normalizeBody(body, depth = 0, budget = { left: 80 }) {
  if (!body || depth >= 9 || --budget.left < 0) return null;
  const common = { id: String(body.id || hash()).slice(0, 80), position: triple(body.position, -2000, 2000, 0),
    angles: triple(body.angles, -360, 360, 0) };
  if (Object.hasOwn(primitives, body.shape)) return { ...common, shape: body.shape, size: triple(body.size, .1, 500, 20) };
  if (!Object.hasOwn(operations, body.shape) || !Array.isArray(body.parts) || body.parts.length !== 2) return null;
  const parts = body.parts.map((part) => normalizeBody(part, depth + 1, budget));
  return parts.every(Boolean) ? { ...common, shape: body.shape, size: triple(body.size, .05, 50, 1), parts } : null;
}

function generate(body, evaluator) {
  let geometry;
  if (body.parts) {
    const [left, right] = body.parts.map((part) => new Brush(generate(part, evaluator)));
    left.updateMatrixWorld(); right.updateMatrixWorld();
    geometry = evaluator.evaluate(left, right, operations[body.shape]).geometry;
    left.geometry.dispose(); right.geometry.dispose();
  } else geometry = primitives[body.shape]();
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(...body.angles.map(THREE.MathUtils.degToRad)));
  geometry.clearGroups();
  geometry.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(...body.position), q, new THREE.Vector3(...body.size)));
  return geometry;
}

function viewport(parent, target, tone) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(tone);
  const camera = new THREE.PerspectiveCamera(42, 1, .1, 5000);
  camera.position.set(105, 85, 125);
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
  renderer.domElement.className = 'studio-canvas';
  parent.prepend(renderer.domElement);
  const orbit = new OrbitControls(camera, renderer.domElement);
  orbit.target.set(0, 8, 0);
  orbit.update();
  const sun = new THREE.DirectionalLight('#fff8e9', 2.2);
  sun.position.set(25, 100, 65);
  scene.add(target, sun, new THREE.HemisphereLight('#ffffff', '#356365', 2), new THREE.GridHelper(500, 50, '#7dafaa', '#bbd7d4'));
  const render = () => { if (!parent.hidden) renderer.render(scene, camera); };
  orbit.addEventListener('change', render);
  new ResizeObserver(() => {
    if (!renderer.domElement.clientWidth || !renderer.domElement.clientHeight) return;
    const { clientWidth: width, clientHeight: height } = renderer.domElement;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
    render();
  }).observe(parent);
  return { scene, renderer, camera, orbit, render };
}

export function moistAir({ temperature, humidity, pressure }) {
  const saturated = 610.94 * Math.exp(17.625 * temperature / (243.04 + temperature));
  const vapor = Math.min(pressure * .95, saturated * humidity / 100);
  return ((pressure - vapor) / 287.058 + vapor / 461.495) / (temperature + 273.15);
}

function projectedArea(meshes, flow) {
  const normal = new THREE.Vector3(0, 1, 0);
  if (Math.abs(flow.dot(normal)) > .95) normal.set(0, 0, 1);
  const right = normal.cross(flow).normalize(), up = flow.clone().cross(right);
  const raster = document.createElement('canvas');
  raster.width = raster.height = 192;
  const context = raster.getContext('2d', { willReadFrequently: true });
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const projected = [];
  for (const mesh of meshes) {
    const { index, attributes } = mesh.geometry;
    const point = new THREE.Vector3();
    const coords = Array.from({ length: attributes.position.count }, (_, i) => {
      point.fromBufferAttribute(attributes.position, i);
      const x = point.dot(right), y = point.dot(up);
      minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
      return [x, y];
    });
    projected.push({ coords, index, length: index?.count ?? coords.length });
  }
  const width = maxX - minX, height = maxY - minY;
  if (!(width > 0) || !(height > 0)) return 0;
  context.setTransform(190 / width, 0, 0, 190 / height, 1 - minX * 190 / width, 1 - minY * 190 / height);
  for (const { coords, index, length } of projected) {
    for (let at = 0; at + 2 < length; at += 3) {
      const [a, b, c] = [at, at + 1, at + 2].map((i) => coords[index ? index.getX(i) : i]);
      context.beginPath(); context.moveTo(...a); context.lineTo(...b); context.lineTo(...c); context.fill();
    }
  }
  const { data } = context.getImageData(0, 0, 192, 192);
  let count = 0;
  for (let i = 3; i < data.length; i += 4) count += data[i] / 255;
  return count * width * height / 190 ** 2 / 1e6;
}

export function createModelStudio(model, aero, download) {
  model.innerHTML = `<aside class="studio-tools"><h2>Solid modeling</h2><div class="studio-fields">
    <label>Primitive <select name="shape">${Object.keys(primitives).map((name) => `<option>${name}</option>`).join('')}</select></label></div>
    <div class="studio-actions"><button class="pcb-tool" data-model="add">Add shape</button>
    <button class="pcb-tool" data-model="copy">Duplicate</button><button class="pcb-tool" data-model="delete">Delete</button></div>
    <div class="studio-fields"><label>Selected <select name="body"></select></label><label>Second body <select name="operand"></select></label>
    ${['position', 'size', 'angles'].flatMap((key) => ['X', 'Y', 'Z'].map((axis, i) =>
      `<label>${{ position: 'Position', size: 'Size', angles: 'Rotation' }[key]} ${axis} <input data-vector="${key}" data-index="${i}" type="number" step=".1"></label>`)).join('')}</div>
    <div class="studio-actions">${Object.keys(operations).map((name) => `<button class="pcb-tool" data-model="${name}">${name}</button>`).join('')}
    <button class="pcb-tool" data-model="separate">Separate</button></div>
    <div class="studio-fields"><label>File format <select name="format"><option>STL</option><option>OBJ</option><option>PLY</option><option>GLB</option></select></label></div>
    <div class="studio-actions"><button class="pcb-tool" data-model="export">Export mesh</button></div><output class="studio-readout" hidden></output></aside>`;
  const aeroFields = [['speed', 'Airspeed (m/s)', 0, 100, .1, 20], ['temperature', 'Temperature (°C)', -20, 50, 1, 20],
    ['humidity', 'Humidity (%)', 0, 100, 1, 50], ['pressure', 'Pressure (kPa)', 60, 110, .1, 101.3],
    ['yaw', 'Yaw (°)', -180, 180, 1, 0], ['pitch', 'Pitch (°)', -90, 90, 1, 0], ['cd', 'Drag coefficient', .01, 3, .01, 1.05]];
  aero.innerHTML = `<aside class="studio-tools"><h2>Wind tunnel</h2><div class="studio-fields">${aeroFields.map(([key, label, min, max, step, value]) =>
    `<label>${label} <input type="range" name="${key}" min="${min}" max="${max}" step="${step}" value="${value}" aria-label="${label}"></label>`).join('')}</div>
    <output class="studio-readout" aria-live="polite"></output><p>Drag estimate from the projected mesh area and your drag coefficient. Surface color shows relative exposure to the incoming flow.</p></aside>`;
  const models = new THREE.Group(), tunnel = new THREE.Group(), arrows = new THREE.Group(), evaluator = new Evaluator();
  evaluator.useGroups = false;
  const view = viewport(model, models, '#dcefeb'), flowView = viewport(aero, tunnel, '#d8e9ee');
  flowView.scene.add(arrows);
  const field = (name) => model.querySelector(`[name="${name}"]`);
  const slider = (name) => aero.querySelector(`[name="${name}"]`);
  const error = model.querySelector('output');
  let bodies = [], selected;
  const get = () => bodies.find(({ id }) => id === selected);
  const snapshot = () => ({ bodies, air: Object.fromEntries(aeroFields.map(([key]) => [key, slider(key).valueAsNumber])) });
  const persist = () => { try { localStorage.setItem(storage, JSON.stringify(snapshot())); } catch { /* use the project file */ } };
  function report(message = '') { error.textContent = message; error.hidden = !message; }
  function clear(group, shareGeometry = false) {
    for (const object of group.children) object.traverse((part) => {
      if (!shareGeometry) part.geometry?.dispose();
      part.material?.dispose();
    });
    group.clear();
  }
  function inspect() {
    const options = bodies.map((body, index) => [`${index + 1} · ${body.shape}`, body.id]);
    field('body').replaceChildren(new Option('Select a body', ''), ...options.map(([name, id]) => new Option(name, id)));
    field('body').value = selected ?? '';
    const last = field('operand').value;
    field('operand').replaceChildren(new Option('Select a second body', ''), ...options.filter(([, id]) => id !== selected)
      .map(([name, id]) => new Option(name, id)));
    if (options.some(([, id]) => id === last && id !== selected)) field('operand').value = last;
    for (const input of model.querySelectorAll('[data-vector]')) {
      input.disabled = !get(); input.value = get()?.[input.dataset.vector][Number(input.dataset.index)] ?? '';
    }
  }
  function wind() {
    if (aero.hidden) return;
    const { air } = snapshot(), { speed, temperature, humidity, pressure, yaw, pitch, cd } = air;
    const theta = THREE.MathUtils.degToRad(yaw), tilt = THREE.MathUtils.degToRad(pitch);
    const direction = new THREE.Vector3(Math.cos(tilt) * Math.cos(theta), Math.sin(tilt), Math.cos(tilt) * Math.sin(theta));
    const density = moistAir({ temperature, humidity, pressure: pressure * 1000 });
    const area = projectedArea(models.children, direction), q = density * speed ** 2 / 2;
    aero.querySelector('output').textContent = models.children.length
      ? `${speed.toFixed(1)} m/s · ${temperature} °C · ${humidity}% RH · ${pressure.toFixed(1)} kPa\nYaw ${yaw}° · pitch ${pitch}° · Cd ${cd.toFixed(2)}\nAir density ${density.toFixed(3)} kg/m³\nProjected area ${(area * 1e6).toFixed(1)} mm²\nDynamic pressure ${q.toFixed(1)} Pa\nEstimated drag ${(q * area * cd).toFixed(4)} N`
      : 'Add a solid in 3D Modeling to measure its projected area and estimated drag.';
    clear(tunnel); clear(arrows);
    for (const original of models.children) {
      const geometry = original.geometry.clone(), normals = geometry.getAttribute('normal'), colors = [];
      const low = new THREE.Color('#287eae'), high = new THREE.Color('#f57b4a'), color = new THREE.Color();
      for (let i = 0; i < normals.count; i += 1) {
        const facing = Math.max(0, -(normals.getX(i) * direction.x + normals.getY(i) * direction.y + normals.getZ(i) * direction.z));
        color.copy(low).lerp(high, facing ** 2);
        colors.push(color.r, color.g, color.b);
      }
      geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
      tunnel.add(new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .7 })));
    }
    if (speed > 0 && models.children.length) {
      const center = new THREE.Box3().setFromObject(models).getCenter(new THREE.Vector3());
      const offset = new THREE.Vector3(0, 1, 0).cross(direction).normalize();
      for (const band of [-2, -1, 0, 1, 2]) {
        const origin = center.clone().addScaledVector(direction, -72).addScaledVector(offset, band * 12);
        arrows.add(new THREE.ArrowHelper(direction, origin, 12 + speed * .12, '#197e83', 5, 2.3));
      }
    }
    flowView.render();
  }
  function rebuild() {
    clear(models);
    for (const body of bodies) {
      const mesh = new THREE.Mesh(generate(body, evaluator),
        new THREE.MeshStandardMaterial({ color: body.id === selected ? '#0c9385' : '#6daea5', roughness: .65 }));
      mesh.name = body.shape; mesh.userData.body = body.id; models.add(mesh);
    }
    inspect(); view.render(); wind();
  }
  function load(data) {
    const budget = { left: 80 };
    bodies = Array.isArray(data?.bodies) ? data.bodies.slice(0, 32).map((body) => normalizeBody(body, 0, budget)).filter(Boolean) : [];
    selected = bodies[0]?.id;
    for (const [key, , min, max, , value] of aeroFields) slider(key).value = clamp(data?.air?.[key], min, max, value);
    rebuild(); persist();
  }
  function exportFile() {
    if (!models.children.length) throw new Error('Add a solid to export.');
    const format = field('format').value;
    const file = (data) => download(`citadela-model.${format.toLowerCase()}`, data);
    if (format === 'STL') file(new STLExporter().parse(models, { binary: true }).buffer);
    if (format === 'OBJ') file(new OBJExporter().parse(models));
    if (format === 'PLY') file(new PLYExporter().parse(models, undefined, { binary: true }));
    if (format === 'GLB') new GLTFExporter().parse(models, file, (failure) => report(failure.message), { binary: true });
  }
  model.addEventListener('change', (event) => {
    const input = event.target, body = get();
    if (input.name === 'body') selected = input.value;
    if (body && input.dataset.vector && Number.isFinite(input.valueAsNumber)) {
      const vector = input.dataset.vector, range = vector === 'size' ? [body.parts ? .05 : .1, body.parts ? 50 : 500] : vector === 'angles' ? [-360, 360] : [-2000, 2000];
      body[vector][Number(input.dataset.index)] = clamp(input.valueAsNumber, ...range, 0);
    }
    if (input.name === 'body' || input.dataset.vector) { rebuild(); persist(); }
  });
  model.addEventListener('click', (event) => {
    const action = event.target.dataset.model;
    if (!action) return;
    const body = get(), other = bodies.find(({ id }) => id === field('operand').value);
    try {
      report();
      if (action === 'export') return exportFile();
      if (action === 'add' && bodies.length < 32) {
        const shape = field('shape').value;
        const added = normalizeBody({ id: hash(), shape, position: [bodies.length * 5, 10, 0] });
        bodies.push(added); selected = added.id;
      } else if (action === 'copy' && body && bodies.length < 32) {
        const duplicate = structuredClone(body); duplicate.id = hash(); duplicate.position[0] += 8;
        bodies.push(duplicate); selected = duplicate.id;
      } else if (action === 'delete' && body) { bodies = bodies.filter((candidate) => candidate !== body); selected = bodies[0]?.id; }
      else if (Object.hasOwn(operations, action) && body && other) {
        const result = normalizeBody({ id: hash(), shape: action, parts: [body, other], size: [1, 1, 1] });
        if (!result) throw new Error('The combined body has reached the solid history limit.');
        const test = generate(result, evaluator), faces = test.index?.count ?? test.attributes.position.count;
        test.dispose();
        if (!faces) throw new Error('These bodies produce an empty solid.');
        bodies = [...bodies.filter((candidate) => candidate !== body && candidate !== other), result]; selected = result.id;
      } else if (action === 'separate' && body?.parts) {
        const parent = new THREE.Matrix4().compose(new THREE.Vector3(...body.position),
          new THREE.Quaternion().setFromEuler(new THREE.Euler(...body.angles.map(THREE.MathUtils.degToRad))), new THREE.Vector3(...body.size));
        if (new Set(body.size).size > 1 && body.parts.some((part) => part.angles.some(Boolean))) {
          throw new Error('Set the combined body to uniform scale before separating rotated parts.');
        }
        for (const part of body.parts) {
          const matrix = new THREE.Matrix4().compose(new THREE.Vector3(...part.position),
            new THREE.Quaternion().setFromEuler(new THREE.Euler(...part.angles.map(THREE.MathUtils.degToRad))), new THREE.Vector3(...part.size));
          const pos = new THREE.Vector3(), rot = new THREE.Quaternion(), scale = new THREE.Vector3();
          parent.clone().multiply(matrix).decompose(pos, rot, scale);
          part.position = pos.toArray(); part.size = scale.toArray();
          part.angles = new THREE.Euler().setFromQuaternion(rot).toArray().slice(0, 3).map(THREE.MathUtils.radToDeg);
        }
        bodies = [...bodies.filter((candidate) => candidate !== body), ...body.parts]; selected = body.parts[0].id;
      }
      rebuild(); persist();
    } catch (failure) { report(failure.message); }
  });
  let selectionPoint;
  view.renderer.domElement.addEventListener('pointerdown', (event) => { selectionPoint = [event.clientX, event.clientY]; });
  view.renderer.domElement.addEventListener('pointerup', (event) => {
    if (!selectionPoint || Math.hypot(event.clientX - selectionPoint[0], event.clientY - selectionPoint[1]) > 4) return;
    const rect = view.renderer.domElement.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((event.clientX - rect.x) * 2 / rect.width - 1, 1 - (event.clientY - rect.y) * 2 / rect.height), view.camera);
    const hit = ray.intersectObjects(models.children)[0];
    if (hit) { selected = hit.object.userData.body; rebuild(); }
  });
  let windFrame;
  aero.addEventListener('input', () => { cancelAnimationFrame(windFrame); windFrame = requestAnimationFrame(() => { wind(); persist(); }); });
  try { load(JSON.parse(localStorage.getItem(storage))); } catch { load(); }
  return { snapshot, load, show() { view.render(); wind(); } };
}
