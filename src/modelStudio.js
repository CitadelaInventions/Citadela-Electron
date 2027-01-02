import { workflowGuest, authorizeWorkflowAI } from './workflowWeb.js';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';
import { OBJExporter } from 'three/addons/exporters/OBJExporter.js';
import { PLYExporter } from 'three/addons/exporters/PLYExporter.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { Evaluator } from 'three-bvh-csg';
import { solidCatalog, solidGeometry, solidThumbnail, supportsSolidDetail } from './solidCatalog.js';
import { applyVertexEdits, vertexGroups, writeVertex } from './solidVertices.js';
import { meshGeometry, modelExtensions, readSolidFiles } from './solidImport.js';
import { archiveSolidBodies, MAX_MESH_COORDINATES, restoreMesh, writeSolidWorkspace } from './solidArchive.js';
import { installModelSculpt } from './modelSculpt.js';
import { createModelWheel } from './modelWheel.js';
import { grabCanvas } from './workspaceMedia.js';
import { createFaceResizer } from './solidFaceResize.js';
import { createSurfacePicker, ensureSurfaceUV, surfaceCatalog, surfaceMaterial } from './surfaceMaterials.js';
import { forkProgram } from './shapeProgram.js';
import { evaluateSolid as generate, solidOperations as operations } from './solidEvaluation.js';
import { createWindTracers, MAX_WIND_PARTICLES } from './windTracers.js';
import { estimateFanFlow, sampleFanDuct } from './fanTunnel.js';

const clamp = (value, min, max, fallback) => Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
const triple = (array, min, max, fallback) => [0, 1, 2].map((i) => clamp(array?.[i], min, max, fallback));
const hash = () => crypto.randomUUID();
const modelNodes = (body) => 1 + (body.parts ?? []).reduce((sum, item) => sum + modelNodes(item), 0);

function normalizeBody(body, depth = 0, budget = { left: 80 }) {
  if (!body || depth >= 9 || --budget.left < 0) return null;
  const vertices = Array.isArray(body.vertices) ? body.vertices.slice(0, 4096).filter((entry) => Array.isArray(entry) && entry.length === 4 &&
    Number.isInteger(entry[0]) && entry[0] >= 0 && entry[0] < MAX_MESH_COORDINATES / 3 && entry.slice(1).every((n) => Number.isFinite(n) && Math.abs(n) <= 5000)) : [];
  const common = { id: String(body.id || hash()).slice(0, 80), position: triple(body.position, -2000, 2000, 0),
    angles: triple(body.angles, -360, 360, 0), ...(vertices.length && { vertices }),
    ...(typeof body.recipe === 'string' && body.recipe.length <= 60000 && { recipe: body.recipe }),
    ...(/^#[0-9a-f]{6}$/i.test(body.color ?? '') && { color: body.color }),
    ...(surfaceCatalog.has(body.texture) && { texture: body.texture }) };
  if (body.shape === 'Imported mesh') {
    const mesh = restoreMesh(body.mesh);
    if (!mesh) return null;
    return { ...common, shape: body.shape, name: String(body.name || 'Mesh').slice(0, 80), mesh, size: triple(body.size, .1, 500, 20) };
  }
  if (solidCatalog.has(body.shape)) return { ...common, shape: body.shape, size: triple(body.size, .1, 500, 20),
    ...(Number.isInteger(body.detail) && supportsSolidDetail(body.shape) && { detail: clamp(body.detail, 4, 96, 32) }) };
  if (!Object.hasOwn(operations, body.shape) || !Array.isArray(body.parts) || body.parts.length !== 2) return null;
  const parts = body.parts.map((part) => normalizeBody(part, depth + 1, budget));
  return parts.every(Boolean) ? { ...common, shape: body.shape, size: triple(body.size, .05, 50, 1), parts,
    ...(body.batchBranch === true && { batchBranch: true }) } : null;
}

function combineBodies(operation, items, batchBranch = false) {
  if (items.length === 1) return items[0];
  const middle = Math.floor(items.length / 2);
  const parts = operation === 'Subtract' ? [items[0], combineBodies('Union', items.slice(1), true)] :
    [combineBodies(operation, items.slice(0, middle), true), combineBodies(operation, items.slice(middle), true)];
  return { id: hash(), shape: operation, parts, size: [1, 1, 1], batchBranch };
}

function splitBody(body) {
  const children = (part) => part.batchBranch && part.parts ? part.parts.flatMap(children) : [part];
  const parts = body.parts.flatMap(children);
  if (new Set(body.size).size > 1 && parts.some((part) => part.angles.some(Boolean))) {
    throw new Error('Set the combined body to uniform scale before separating rotated parts.');
  }
  const matrix = (part) => new THREE.Matrix4().compose(new THREE.Vector3(...part.position),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(...part.angles.map(THREE.MathUtils.degToRad))), new THREE.Vector3(...part.size));
  return parts.map((part) => {
    const position = new THREE.Vector3(), rotation = new THREE.Quaternion(), size = new THREE.Vector3();
    matrix(body).multiply(matrix(part)).decompose(position, rotation, size);
    return { ...part, position: position.toArray(), size: size.toArray(),
      angles: new THREE.Euler().setFromQuaternion(rotation).toArray().slice(0, 3).map(THREE.MathUtils.radToDeg) };
  });
}

function copyBody(body) {
  const copy = structuredClone(body);
  function rekey(part) { part.id = hash(); part.parts?.forEach(rekey); }
  rekey(copy);
  return copy;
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
  let drawnWidth = 0, drawnHeight = 0;
  const visible = () => parent.isConnected && parent.clientWidth && parent.clientHeight &&
    !parent.closest('[hidden], dialog:not([open])');
  const render = () => { if (visible()) renderer.render(scene, camera); };
  orbit.addEventListener('change', render);
  const observer = new ResizeObserver(() => {
    if (!visible()) return;
    const { clientWidth: width, clientHeight: height } = renderer.domElement;
    if (!width || !height || (drawnWidth === width && drawnHeight === height)) return;
    drawnWidth = width; drawnHeight = height;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
    render();
  });
  observer.observe(parent);
  return { scene, renderer, camera, orbit, render,
    capture() {
      if (drawnWidth && drawnHeight) {
        renderer.render(scene, camera);
        return grabCanvas(renderer.domElement);
      }
      const bounds = new THREE.Box3().setFromObject(target);
      if (bounds.isEmpty()) return null;
      const frame = camera.clone(), center = bounds.getCenter(new THREE.Vector3()), extent = bounds.getSize(new THREE.Vector3()).length();
      frame.position.copy(center).add(new THREE.Vector3(1, .8, 1.2).multiplyScalar(Math.max(6, extent)));
      frame.aspect = 800 / 490; frame.lookAt(center); frame.updateProjectionMatrix();
      renderer.setSize(800, 490, false); renderer.render(scene, frame);
      return grabCanvas(renderer.domElement);
    }, dispose() {
    observer.disconnect(); orbit.dispose(); renderer.dispose(); renderer.forceContextLoss(); renderer.domElement.remove();
    for (const entry of scene.children) if (entry.type === 'GridHelper') entry.dispose();
  } };
}

export function moistAir({ temperature, humidity, pressure }) {
  const saturated = 610.94 * Math.exp(17.625 * temperature / (243.04 + temperature));
  const vapor = Math.min(pressure * .95, saturated * humidity / 100);
  return ((pressure - vapor) / 287.058 + vapor / 461.495) / (temperature + 273.15);
}

export function resizePosition(position, previous, next, bounds, orientation, anchor) {
  if (anchor === 'center') return [...position];
  const point = anchor === 'positive' ? bounds.max : bounds.min;
  const offset = new THREE.Vector3(...previous.map((size, index) => (size - next[index]) * point.getComponent(index)));
  return offset.applyQuaternion(orientation).add(new THREE.Vector3(...position)).toArray();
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
      point.fromBufferAttribute(attributes.position, i).applyMatrix4(mesh.matrixWorld);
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

export function createModelStudio(model, aero, download, registerGlow, initial, loadFanTunnel) {
  model.innerHTML = `<aside class="studio-tools model-tools"><h2>3D Modeling</h2>
    <button class="pcb-tool model-catalog-trigger" data-model="catalog">＋ Shape catalog</button><button class="pcb-tool model-ai-trigger" data-model="ai" type="button">AI Shape Builder</button>
    <div class="model-editor-tabs" role="tablist" aria-label="Model editing">
      <button class="pcb-tool" type="button" role="tab" id="modelObjectsTab" aria-selected="true" aria-controls="modelObjects" data-model="objects">Objects</button>
      <button class="pcb-tool" type="button" role="tab" id="modelVerticesTab" aria-selected="false" aria-controls="modelVertices" data-model="vertices">Vertices</button>
      <button class="pcb-tool" type="button" role="tab" id="modelSculptTab" aria-selected="false" aria-controls="modelSculpt" data-model="sculpt">Sculpt</button>
    </div>
    <div class="studio-fields"><label>Active body <select name="body"></select></label><output class="model-selection-count" aria-live="polite"></output></div>
    <button class="pcb-tool" type="button" data-model="morph-wheel" aria-haspopup="menu" title="Right-click a body or press M in the viewport">Morph wheel</button>
    <div id="modelObjects" role="tabpanel" aria-labelledby="modelObjectsTab">
    <div class="studio-actions" aria-label="Transform tool">
      <button class="pcb-tool" data-model="translate" aria-pressed="true">Move</button><button class="pcb-tool" data-model="scale" aria-pressed="false">Resize</button>
      <button class="pcb-tool" data-model="rotate" aria-pressed="false">Rotate</button>
    </div><p>Ctrl-click to add or remove a body. Hold Tab and drag a box to select several. Drag a body to move it, or drag empty space to orbit.</p>
    <div class="studio-actions"><button class="pcb-tool" data-model="copy">Duplicate</button><button class="pcb-tool" data-model="delete">Delete</button></div>
    <div class="studio-actions"><button class="pcb-tool" data-model="textures">Surface textures</button></div>
    <div class="studio-fields"><label>Body color <input type="color" name="body-color"></label><label>Resize anchor <select name="resize-anchor"><option value="negative">Hold opposite face</option>
    <option value="center">About center</option><option value="positive">Hold positive face</option></select></label>
    <label>Shape detail <input type="number" name="detail" min="4" max="96" step="1" aria-label="Shape detail"></label>
    <label>Triangles <output data-mesh-triangles>—</output></label>
    <label>Second body <select name="operand"></select></label>
    ${['position', 'size', 'angles'].flatMap((key) => ['X', 'Y', 'Z'].map((axis, i) =>
      `<label>${{ position: 'Position', size: 'Size', angles: 'Rotation' }[key]} ${axis} <input data-vector="${key}" data-index="${i}" type="number" step=".1"></label>`)).join('')}</div>
    <div class="studio-actions">${Object.keys(operations).map((name) => `<button class="pcb-tool" data-model="${name}">${name}</button>`).join('')}
    <button class="pcb-tool" data-model="separate">Separate</button></div></div>
    <div id="modelVertices" role="tabpanel" aria-labelledby="modelVerticesTab" hidden>
      <p>Click a vertex and drag its arrows. Shared corners move together.</p><div class="studio-fields">
      <label>Vertex <select name="vertex" aria-label="Vertex"><option value="">Click a vertex</option></select></label>
      ${['X', 'Y', 'Z'].map((axis, i) => `<label>Local ${axis} <input data-vertex="${i}" type="number" min="-5000" max="5000" step=".01"></label>`).join('')}</div>
      <div class="studio-actions"><button class="pcb-tool" data-model="reset-vertices">Reset vertex edits</button></div>
    </div>
    <div id="modelSculpt" role="tabpanel" aria-labelledby="modelSculptTab" hidden>
      <div class="sculpt-catalog"></div>
      <div id="modelSculptAxis" aria-label="Morph axis" role="group" hidden><span>Axis</span>
      ${['X', 'Y', 'Z'].map((label, axis) => `<button class="pcb-tool" type="button" data-sculpt-axis="${axis}" aria-pressed="${axis === 1}">${label}</button>`).join('')}</div>
      <div class="studio-fields" id="modelSculptFields">
      <label>Radius (%) <input name="sculpt-radius" aria-label="Brush radius" type="range" min="5" max="110" value="36"></label>
      <label>Strength (%) <input name="sculpt-strength" aria-label="Sculpt strength" type="range" min="-100" max="100" value="40"></label></div>
      <p data-sculpt-guide role="status">Hold and drag on a body. Release to apply the stroke.</p>
      <div class="studio-actions"><button class="pcb-tool pcb-route-tool" data-model="sculpt-apply" disabled>Apply sculpt</button>
      <button class="pcb-tool" data-model="sculpt-cancel">Clear preview</button>
      <button class="pcb-tool" data-model="sculpt-undo" disabled>Undo sculpt</button></div>
    </div>
    <div class="studio-fields"><label>File format <select name="format"><option>STL</option><option>OBJ</option><option>PLY</option><option>GLB</option></select></label></div>
    <div class="studio-actions"><button class="pcb-tool" data-model="export">Export mesh</button></div><output class="studio-readout" hidden></output></aside>
    <dialog class="workspace-modal solid-catalog" aria-labelledby="solidCatalogTitle"><header><h2 id="solidCatalogTitle">Shape catalog</h2>
    <div class="studio-actions"><button class="pcb-tool" data-model="import">Import 3D model</button>
    <button class="pcb-tool" data-model="close-catalog">Close</button><input type="file" name="mesh-file" multiple
      accept="${modelExtensions.map((ext) => `.${ext}`).join(',')},.bin,.png,.jpg,.jpeg,.webp,.tga,.bmp,.mtl" hidden></div></header>
    <label class="catalog-search">Find a shape <input type="search" name="shape-search" placeholder="Box, arch, star…"></label>
    <div class="solid-catalog-results"></div></dialog>`;
  const shapeDialog = document.createElement('dialog');
  shapeDialog.className = 'scheme-assistant-dialog model-ai-dialog';
  shapeDialog.setAttribute('aria-label', 'AI Shape Builder');
  shapeDialog.innerHTML = `<div class="scheme-ai-aura" aria-hidden="true"></div><div class="scheme-ai-rim" aria-hidden="true"></div>
    <div class="scheme-assistant-surface model-ai-surface">
    <header><h2>AI Shape Builder</h2><form method="dialog"><button class="pcb-tool">Close</button></form></header>
    <div class="model-ai-layout"><section>
      <label>Local model <select name="shape-ai-model"></select></label>
      <label>Describe the model <textarea name="shape-prompt" maxlength="2000" rows="3" placeholder="A 60 × 40 mm mounting plate with four 5 mm through-holes"></textarea></label>
      <div class="studio-actions"><button class="pcb-tool pcb-route-tool" data-shape-action="generate" disabled>Generate program</button>
      <button class="pcb-tool" data-shape-action="check">Validate preview</button></div>
      <label>Shape program <textarea name="shape-program" spellcheck="false" rows="8"></textarea></label>
    </section><div class="model-ai-preview" aria-label="Generated model preview"><span data-draft-phase>3D preview</span></div></div>
    <footer><output role="status"></output><button class="pcb-tool pcb-route-tool" data-shape-action="apply" disabled>Add to workspace</button></footer></div>`;
  model.append(shapeDialog);
  registerGlow?.(shapeDialog, () => shapeDialog.open);
  const aeroFields = [['speed', 'Airspeed (m/s)', 0, 100, .1, 20], ['temperature', 'Temperature (°C)', -20, 50, 1, 20],
    ['humidity', 'Humidity (%)', 0, 100, 1, 50], ['pressure', 'Pressure (kPa)', 60, 110, .1, 101.3],
    ['yaw', 'Yaw (°)', -180, 180, 1, 0], ['pitch', 'Pitch (°)', -90, 90, 1, 0], ['cd', 'Drag coefficient', .01, 3, .01, 1.05]];
  aero.innerHTML = `<aside class="studio-tools"><h2>Wind tunnel</h2>
    <div class="studio-fields" data-air-source hidden><label>Airflow source <select name="air-source"><option value="wind">3D Modeling</option><option value="fan">Assembled fan</option></select></label>
      <label data-fan-rpm-field>Fan speed <output data-tunnel-rpm></output><input type="range" min="0" max="6000" step="1" name="fan-rpm" aria-label="Fan RPM"></label></div>
    <div class="studio-fields" data-tunnel-settings>${aeroFields.map(([key, label, min, max, step, value]) =>
    `<label>${label} <input type="range" name="${key}" min="${min}" max="${max}" step="${step}" value="${value}" aria-label="${label}"></label>`).join('')}</div>
    <div class="studio-fields"><label>Particle count <output data-particle-count>900</output>
    <input type="range" name="tracers" aria-label="Particle count" min="80" max="${MAX_WIND_PARTICLES}" step="20" value="900"></label></div>
    <div class="studio-actions"><label class="particle-switch"><input type="checkbox" role="switch" name="particle-ray" checked><span>Particle Ray</span></label>
      <button class="pcb-tool" data-wind="pause" aria-pressed="false" title="Pause or resume with Space">Pause particles</button></div>
    <div class="studio-fields"><label>Path sample <output data-sample-duration>3 s</output>
      <input type="range" name="sample-duration" aria-label="Path sample duration" min="1" max="30" step="1" value="3"></label></div>
    <div class="studio-actions"><button class="pcb-tool" data-wind-sample>Sample paths</button><button class="pcb-tool" data-wind-clear>Clear paths</button></div>
    <output class="studio-readout" aria-live="polite"></output><p>Hold left-click on the model to fire. Right-drag to orbit. Press Space to pause or resume.</p><output data-wind-shot role="status"></output></aside>`;
  const models = new THREE.Group(), tunnel = new THREE.Group(), evaluator = new Evaluator();
  evaluator.useGroups = false;
  evaluator.attributes = ['position', 'normal'];
  const view = viewport(model, models, '#dcefeb'), flowView = viewport(aero, tunnel, '#d8e9ee');
  view.orbit.mouseButtons.RIGHT = THREE.MOUSE.ROTATE;
  view.renderer.domElement.addEventListener('contextmenu', (event) => event.preventDefault());
  flowView.renderer.domElement.setAttribute('aria-label', 'Wind tunnel viewport');
  const tracers = createWindTracers(flowView.scene, flowView.render);
  const gizmo = new TransformControls(view.camera, view.renderer.domElement);
  gizmo.setSize(.75);
  gizmo.setTranslationSnap(1);
  view.scene.add(gizmo.getHelper());
  const vertexHandle = new THREE.Object3D();
  view.scene.add(vertexHandle);
  const markers = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial({ size: 6, color: '#125563',
    depthTest: false, sizeAttenuation: false }));
  view.scene.add(markers);
  markers.visible = false;
  const field = (name) => model.querySelector(`[name="${name}"]`);
  const slider = (name) => aero.querySelector(`[name="${name}"]`);
  const raySwitch = slider('particle-ray');
  const error = model.querySelector('output.studio-readout');
  const catalog = model.querySelector('dialog'), thumbnails = new Map();
  const modelStage = view.renderer.domElement;
  modelStage.tabIndex = 0;
  modelStage.setAttribute('aria-label', '3D Modeling workspace');
  const selectionBox = document.createElement('div');
  selectionBox.className = 'model-selection-box'; selectionBox.hidden = true;
  model.append(selectionBox);
  let bodies = [], selected, mode = 'objects', tool = 'translate', vertex = null, ghost, placement, movedGizmo = false, sculpt;
  let selection = new Set();
  let windPaused = false, modelRevision = 0, windKey, areaKey, area;
  let fanFlow, fanTunnel, fanDuct, fanLoading, fanVersion = 0;
  const get = () => bodies.find(({ id }) => id === selected);
  const mesh = () => models.children.find((part) => part.userData.body === selected);
  function choose(ids, primary) {
    const previous = selected;
    selection = new Set(ids.filter(Boolean));
    selected = selection.has(primary) ? primary : [...selection].at(-1);
    if (previous !== selected) sculpt?.reset();
    vertex = null;
  }
  const snapshot = () => ({ bodies, air: { ...Object.fromEntries([...aeroFields.map(([key]) => key), 'tracers']
    .map((key) => [key, slider(key).valueAsNumber])), particleRay: raySwitch.checked, ...(fanFlow && { fanFlow }) } });
  const portable = () => ({ ...snapshot(), bodies: archiveSolidBodies(bodies) });
  const persist = () => { void writeSolidWorkspace(portable()).catch(() => report('Save the CI2E project to keep its large meshes.')); };
  const showTextures = createSurfacePicker((texture, id) => {
    const body = bodies.find((item) => item.id === id);
    if (!body) return;
    if (texture) { body.texture = texture; delete body.color; }
    else { delete body.texture; if (body.color === '#ffffff') delete body.color; }
    rebuild(); persist();
  });
  const faceResizer = createFaceResizer(view, currentTransform, persist,
    () => get()?.parts ? { min: .05, max: 50 } : { min: .1, max: 500 });
  const maker = shapeDialog.querySelector('[name=shape-ai-model]'), programField = shapeDialog.querySelector('[name=shape-program]');
  const makerStatus = shapeDialog.querySelector('output'), addGenerated = shapeDialog.querySelector('[data-shape-action=apply]');
  const generateShape = shapeDialog.querySelector('[data-shape-action=generate]');
  const draftGroup = new THREE.Group();
  let draftView, ShapePreviewWorker, approvedProgram, draftBodies, activePreview, lastDraftError = '', generation = 0, generating = false;
  let shapeRequest = 0, streamingRequest;
  const draftPhase = shapeDialog.querySelector('[data-draft-phase]');
  function displayBounds() {
      const bounds = new THREE.Box3().setFromObject(draftGroup);
      const center = bounds.getCenter(new THREE.Vector3()), radius = Math.max(12, bounds.getSize(new THREE.Vector3()).length() / 2);
      draftView.orbit.target.copy(center);
      draftView.camera.position.copy(center).add(new THREE.Vector3(1, .77, 1.15).multiplyScalar(radius * 1.65));
      draftView.orbit.update(); draftView.render();
  }
  function validateDraft(code = programField.value, { provisional = false, fallback = false } = {}) {
    activePreview?.cancel();
    addGenerated.disabled = true;
    const worker = new ShapePreviewWorker();
    const built = [];
    draftPhase.textContent = provisional ? 'Working preview' : 'Validating preview';
    return new Promise((resolve) => {
      function stop(ok, message) {
        clearTimeout(deadline);
        worker.terminate();
        if (activePreview?.worker === worker) activePreview = null;
        if (message && !provisional) {
          lastDraftError = message;
          makerStatus.textContent = message;
          draftPhase.textContent = 'Preview needs attention';
        }
        resolve(ok);
      }
      const deadline = setTimeout(() => stop(false, 'Geometry took too long to build. Use fewer operations or lower the detail.'), 14000);
      activePreview = { worker, cancel: () => stop(false) };
      worker.onerror = () => stop(false, 'The geometry preview worker stopped. Simplify the program and try again.');
      worker.onmessage = ({ data }) => {
        if (activePreview?.worker !== worker) return;
        if (data.type === 'error') { stop(false, data.message); return; }
        if (data.type === 'body') {
          if (!built.length) clear(draftGroup);
          const geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
          geometry.computeVertexNormals();
          draftGroup.add(new THREE.Mesh(geometry, surfaceMaterial(null, data.body.color)));
          built.push(data.body);
          draftPhase.textContent = `${provisional ? 'Draft' : 'Validating'} · ${built.length}/${data.total} bodies`;
          displayBounds();
        }
        if (data.type === 'done') {
          if (!provisional) {
            draftBodies = built; approvedProgram = code;
            addGenerated.disabled = programField.value !== code;
            draftPhase.textContent = 'Validated preview';
            const count = built.length + (built.length === 1 ? ' validated body.' : ' validated bodies.');
            makerStatus.textContent = fallback ? 'Built a dining fork from the local utensil profile. ' + count : count + ' Orbit the preview before adding it.';
            lastDraftError = '';
          }
          stop(true);
        }
      };
      worker.postMessage({ code });
    });
  }
  async function openShapeAI() {
    shapeDialog.showModal();
    ShapePreviewWorker ??= (await import('./shapePreviewClient.js')).default;
    if (!shapeDialog.open) return;
    draftView ??= viewport(shapeDialog.querySelector('.model-ai-preview'), draftGroup, '#dcefeb');
    programField.value ||= get()?.recipe || '';
    if (programField.value) void validateDraft();
    generateShape.disabled = true;
    if (!window.localAI?.models) { makerStatus.textContent = 'Use the dining fork template or validate a shape program here.'; generateShape.disabled = false; return; }
    try {
      const info = await window.localAI.models();
      const saved = localStorage.getItem('citadela-shape-ai-model');
      const names = (info.models ?? []).map((entry) => entry.name ?? entry);
      maker.replaceChildren(...names.map((name) => new Option(name, name)));
      maker.value = [saved, 'qwen3.5:9b-q3_K_M', 'qwen3.5:4b-q4_K_M', info.defaultModel].find((name) => names.includes(name)) ?? '';
      if (!maker.value && maker.options.length) maker.selectedIndex = 0;
      if (!maker.options.length) makerStatus.textContent = info.reason ?? 'No local AI model is available.';
      generateShape.disabled = false;
    } catch (error) { makerStatus.textContent = error.message; generateShape.disabled = false; }
  }
  maker.addEventListener('change', () => { try { localStorage.setItem('citadela-shape-ai-model', maker.value); } catch {} });
  programField.addEventListener('input', () => { activePreview?.cancel(); addGenerated.disabled = true; });
  window.localAI?.onShapeProgress?.(({ requestId, code, message }) => {
    if (requestId !== streamingRequest || !generating || !shapeDialog.open) return;
    makerStatus.textContent = message;
    if (code) void validateDraft(code, { provisional: true });
  });
  shapeDialog.addEventListener('close', () => {
    if (shapeDialog.open) return;
    if (streamingRequest) void window.localAI?.cancelShape?.(streamingRequest).catch(() => {});
    streamingRequest = undefined;
    generation++;
    generating = false;
    activePreview?.cancel();
    shapeDialog.removeAttribute('aria-busy');
    maker.disabled = programField.disabled = false;
    releaseDraftViewport();
  });
  function releaseDraftViewport() {
    clear(draftGroup);
    draftView?.dispose();
    draftView = null;
  }
  shapeDialog.addEventListener('click', async (event) => {
    const action = event.target.closest('[data-shape-action]')?.dataset.shapeAction;
    if (action === 'check' && !generating && ShapePreviewWorker) await validateDraft();
    if (action === 'generate') {
      const prompt = shapeDialog.querySelector('[name=shape-prompt]').value.trim();
      if (!prompt) { makerStatus.textContent = 'Describe the shape you want to make.'; return; }
      const fallback = forkProgram(prompt);
      if (!maker.value || !window.localAI?.shapeProgram) {
        if (!fallback) { makerStatus.textContent = 'Select an installed Ollama model to generate this shape.'; return; }
        programField.value = fallback;
        await validateDraft(fallback, { fallback: true });
        return;
      }
      const current = ++generation;
      generating = true;
      generateShape.disabled = true; addGenerated.disabled = true; maker.disabled = programField.disabled = true;
      shapeDialog.setAttribute('aria-busy', 'true');
      lastDraftError = '';
      if (fallback) void validateDraft(fallback, { provisional: true });
      makerStatus.textContent = 'The local model is writing the geometry program…';
      try {
        if (workflowGuest) { makerStatus.textContent = 'Waiting for host approval…'; await authorizeWorkflowAI('shape', prompt); }
        for (let attempt = 0; attempt < 2; attempt++) {
          const request = ++shapeRequest;
          streamingRequest = request;
          const result = await window.localAI.shapeProgram(prompt, maker.value, lastDraftError, request);
          if (streamingRequest === request) streamingRequest = undefined;
          if (current !== generation || !shapeDialog.open) return;
          if (!result.available) { lastDraftError = result.reason; makerStatus.textContent = result.reason; break; }
          programField.value = result.code;
          if (await validateDraft()) return;
          if (current !== generation || !shapeDialog.open || attempt) break;
          makerStatus.textContent = 'The first draft needs a geometry correction. Retrying…';
        }
        if (fallback && current === generation && shapeDialog.open) {
          programField.value = fallback;
          await validateDraft(fallback, { fallback: true });
        }
      } catch (error) { if (current === generation) makerStatus.textContent = error.message; }
      finally {
        if (current === generation) {
          streamingRequest = undefined;
          generating = false;
          shapeDialog.removeAttribute('aria-busy');
          generateShape.disabled = false; maker.disabled = programField.disabled = false;
        }
      }
    }
    if (action === 'apply' && draftBodies?.length && approvedProgram === programField.value) {
      try {
        const approved = prepareAssets(draftBodies.map((part) => ({ ...part, recipe: approvedProgram })));
        releaseDraftViewport(); shapeDialog.close(); placeAssets(approved);
      } catch (error) { makerStatus.textContent = error.message; }
    }
  });
  function prepareAssets(items) {
    if (bodies.length + items.length > 32) throw new Error('The workspace can hold up to 32 solid bodies.');
    const budget = { left: 80 - bodies.reduce((sum, body) => sum + modelNodes(body), 0) };
    const next = items.map((part) => normalizeBody(part, 0, budget));
    if (next.some((body) => !body)) throw new Error('The imported shapes exceed the workspace geometry or feature limit.');
    return next;
  }
  function placeAssets(next) {
    if (!next.length) return;
    cancelPlacement();
    if (mode === 'vertices') setMode('objects');
    bodies.push(...next); choose(next.map(({ id }) => id), next[0].id);
    rebuild(); persist();
  }
  function report(message = '') { error.textContent = message; error.hidden = !message; }
  function showCatalog() {
    const filter = field('shape-search').value.trim().toLowerCase();
    const results = catalog.querySelector('.solid-catalog-results');
    const filtered = [...solidCatalog.values()].filter(({ name, family }) => `${name} ${family}`.toLowerCase().includes(filter));
    const families = new Map();
    results.replaceChildren();
    for (const shape of filtered) {
      if (!families.has(shape.family)) {
        const category = document.createElement('section'), heading = document.createElement('h3'), tiles = document.createElement('div');
        tiles.className = 'solid-catalog-grid'; heading.textContent = shape.family;
        category.append(heading, tiles); results.append(category); families.set(shape.family, tiles);
      }
      const card = document.createElement('button'), thumb = document.createElement('canvas'), name = document.createElement('span');
      card.type = 'button'; card.dataset.shape = shape.name; card.className = 'solid-catalog-card'; name.textContent = shape.name;
      thumb.width = thumb.height = 68;
      if (thumbnails.has(shape.name)) thumb.getContext('2d').drawImage(thumbnails.get(shape.name), 0, 0);
      else { solidThumbnail(shape, thumb); thumbnails.set(shape.name, thumb); }
      card.append(thumb, name); families.get(shape.family).append(card);
    }
    if (!filtered.length) results.textContent = 'No matching shapes.';
  }
  function cancelPlacement() {
    if (ghost) { view.scene.remove(ghost); ghost.geometry.dispose(); ghost.material.dispose(); }
    ghost = null; placement = null;
    modelStage.classList.remove('is-placing');
  }
  function startPlacement(asset) {
    if (bodies.length >= 32) throw new Error('This workspace has 32 bodies.');
    cancelPlacement();
    setMode('objects');
    gizmo.detach();
    placement = asset;
    ghost = new THREE.Mesh(asset.mesh ? meshGeometry(asset.mesh) : solidGeometry(asset.shape), new THREE.MeshBasicMaterial({ color: '#1ca697', transparent: true,
      opacity: .48, depthWrite: false }));
    ghost.scale.fromArray(placement.size);
    ghost.visible = false;
    view.scene.add(ghost);
    modelStage.classList.add('is-placing');
    report(`Click the workplane to place ${asset.name}. Press Escape to cancel.`);
  }
  function clear(group, shareGeometry = false) {
    for (const object of group.children) object.traverse((part) => {
      if (!shareGeometry) part.geometry?.dispose();
      part.material?.dispose();
    });
    group.clear();
  }
  function objectFields() {
    for (const input of model.querySelectorAll('[data-vector]')) {
      const key = input.dataset.vector;
      const limits = key === 'size' ? get()?.parts ? [.05, 50] : [.1, 500] : key === 'angles' ? [-360, 360] : [-2000, 2000];
      input.min = limits[0]; input.max = limits[1];
      input.disabled = !get(); input.value = get()?.[input.dataset.vector][Number(input.dataset.index)] ?? '';
    }
    const body = get(), geometry = mesh()?.geometry;
    const colorInput = field('body-color');
    colorInput.disabled = !body;
    colorInput.value = body?.color ?? (body?.texture ? '#ffffff' : '#6daea5');
    const textureButton = model.querySelector('[data-model="textures"]');
    textureButton.disabled = !body;
    const texture = surfaceCatalog.get(body?.texture);
    textureButton.textContent = texture ? 'Texture · ' + texture.name : 'Surface textures';
    const detail = field('detail');
    detail.disabled = !body || !supportsSolidDetail(body.shape) || Boolean(body.vertices?.length);
    detail.value = body && supportsSolidDetail(body.shape) ? body.detail ?? '' : '';
    detail.placeholder = body?.vertices?.length ? 'Vertex edits' : 'Built-in';
    model.querySelector('[data-mesh-triangles]').textContent = geometry
      ? ((geometry.index?.count ?? geometry.attributes.position.count) / 3).toLocaleString() : '—';
  }
  function inspect() {
    const options = bodies.map((body, index) => [`${index + 1} · ${body.name ?? body.shape}`, body.id]);
    field('body').replaceChildren(new Option('Select a body', ''), ...options.map(([name, id]) => new Option(name, id)));
    field('body').value = selected ?? '';
    model.querySelector('.model-selection-count').textContent = selection.size ? `${selection.size} selected` : '';
    const last = field('operand').value;
    field('operand').replaceChildren(new Option('Select a second body', ''), ...options.filter(([, id]) => id !== selected)
      .map(([name, id]) => new Option(name, id)));
    if (options.some(([, id]) => id === last && id !== selected)) field('operand').value = last;
    field('operand').disabled = selection.size > 1;
    objectFields();
  }
  function wind(capture = false) {
    if (aero.hidden && !capture) { tracers.suspend(); return; }
    if (fanFlow && fanFlow.enabled !== false) {
      if (!fanTunnel) {
        aero.querySelector('output.studio-readout').textContent = 'Loading the assembled fan casing…';
        void prepareFan().catch((error) => { aero.querySelector('output.studio-readout').textContent = error.message; });
        return;
      }
      const { rpm } = fanFlow, estimate = estimateFanFlow(fanTunnel, fanDuct, rpm);
      const amount = slider('tracers').valueAsNumber, nextKey = ['fan', fanVersion, rpm, amount].join('/');
      aero.querySelector('[data-particle-count]').textContent = amount.toLocaleString();
      aero.querySelector('[data-tunnel-rpm]').textContent = Math.round(rpm) + ' RPM';
      aero.querySelector('output.studio-readout').textContent =
        `${estimate.speed.toFixed(2)} m/s estimated axial speed\n${estimate.flow.toFixed(1)} m³/h estimated through the casing\n` +
        `${fanDuct.lanes.length} of ${fanDuct.sampled} axial paths clear the casing and guards\nAxial flow estimate from rotor RPM and open area.`;
      if (windKey !== nextKey) {
        windKey = nextKey;
        const newScene = tunnel.userData.fanVersion !== fanVersion;
        if (newScene) {
          clear(tunnel);
          const material = new THREE.MeshStandardMaterial({ color: '#4f8990', side: THREE.DoubleSide, roughness: .66 });
          for (const solid of fanTunnel.solids) tunnel.add(new THREE.Mesh(solid.clone(), material.clone()));
          material.dispose();
          tunnel.userData.fanVersion = fanVersion;
          flowView.orbit.target.copy(fanTunnel.center);
          flowView.camera.position.copy(fanTunnel.center).add(new THREE.Vector3(125, 86, 145));
          flowView.orbit.update();
        }
        tracers.configure(tunnel.children, fanTunnel.direction, estimate.speed, amount, fanDuct.lanes);
      }
      tracers.play(!windPaused && !aero.hidden);
      flowView.render();
      return;
    }
    const { air } = snapshot(), { speed, temperature, humidity, pressure, yaw, pitch, cd } = air;
    const theta = THREE.MathUtils.degToRad(yaw), tilt = THREE.MathUtils.degToRad(pitch);
    const direction = new THREE.Vector3(Math.cos(tilt) * Math.cos(theta), Math.sin(tilt), Math.cos(tilt) * Math.sin(theta));
    const density = moistAir({ temperature, humidity, pressure: pressure * 1000 });
    models.updateMatrixWorld(true);
    const nextAreaKey = [modelRevision, yaw, pitch].join('/');
    if (nextAreaKey !== areaKey) { areaKey = nextAreaKey; area = projectedArea(models.children, direction); }
    const q = density * speed ** 2 / 2;
    aero.querySelector('output.studio-readout').textContent = models.children.length
      ? `${speed.toFixed(1)} m/s · ${temperature} °C · ${humidity}% RH · ${pressure.toFixed(1)} kPa\nYaw ${yaw}° · pitch ${pitch}° · Cd ${cd.toFixed(2)}\nAir density ${density.toFixed(3)} kg/m³\nProjected area ${(area * 1e6).toFixed(1)} mm²\nDynamic pressure ${q.toFixed(1)} Pa\nEstimated drag ${(q * area * cd).toFixed(4)} N`
      : 'Add a solid in 3D Modeling to measure its projected area and estimated drag.';
    const amount = slider('tracers').valueAsNumber, nextKey = [modelRevision, speed, yaw, pitch, amount].join('/');
    if (windKey === nextKey) { tracers.play(!windPaused && !aero.hidden); flowView.render(); return; }
    windKey = nextKey;
    clear(tunnel);
    tunnel.userData.fanVersion = null;
    for (const original of models.children) {
      const geometry = original.geometry.clone().applyMatrix4(original.matrixWorld), normals = geometry.getAttribute('normal'), colors = [];
      const low = new THREE.Color('#287eae'), high = new THREE.Color('#f57b4a'), color = new THREE.Color();
      for (let i = 0; i < normals.count; i += 1) {
        const facing = Math.max(0, -(normals.getX(i) * direction.x + normals.getY(i) * direction.y + normals.getZ(i) * direction.z));
        color.copy(low).lerp(high, facing ** 2);
        colors.push(color.r, color.g, color.b);
      }
      geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
      tunnel.add(new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .7, side: THREE.DoubleSide })));
    }
    aero.querySelector('[data-particle-count]').textContent = amount.toLocaleString();
    tracers.configure(tunnel.children, direction, speed, amount);
    tracers.play(!windPaused && !aero.hidden);
    flowView.render();
  }
  function prepareFan() {
    if (fanTunnel) return Promise.resolve();
    if (!loadFanTunnel) return Promise.reject(new Error('The Assembly fan is unavailable.'));
    const version = fanVersion;
    fanLoading ??= loadFanTunnel().then((prepared) => {
      if (version !== fanVersion) { prepared.solids.forEach((geometry) => geometry.dispose()); return; }
      fanTunnel = prepared;
      fanDuct = sampleFanDuct(prepared);
      wind();
    }).finally(() => { if (version === fanVersion) fanLoading = null; });
    return fanLoading;
  }
  function fanFlowFields() {
    const enabled = fanFlow && fanFlow.enabled !== false;
    aero.querySelector('[data-air-source]').hidden = !fanFlow;
    aero.querySelector('[data-tunnel-settings]').hidden = Boolean(enabled);
    aero.querySelector('[data-fan-rpm-field]').hidden = !enabled;
    slider('air-source').value = enabled ? 'fan' : 'wind';
    slider('fan-rpm').value = fanFlow?.rpm ?? 0;
  }
  function resetFanTunnel() {
    fanVersion++;
    fanTunnel?.solids.forEach((geometry) => geometry.dispose());
    fanTunnel = fanDuct = fanLoading = null;
  }
  function rebuild() {
    gizmo.detach();
    const available = new Map(models.children.map((part) => [part.userData.body, part]));
    let changed = false;
    function retire(part) {
      models.remove(part); part.geometry.dispose(); part.material.dispose(); changed = true;
    }
    for (const body of bodies) {
      const signature = [body.shape, body.detail, body.mesh, body.parts, body.vertices];
      let mesh = available.get(body.id);
      available.delete(body.id);
      if (mesh && signature.some((value, index) => value !== mesh.userData.geometryKey[index])) { retire(mesh); mesh = null; }
      if (!mesh) {
        const geometry = generate(body, evaluator, true);
        ensureSurfaceUV(geometry);
        mesh = new THREE.Mesh(geometry);
        mesh.userData.body = body.id; mesh.userData.geometryKey = signature;
        models.add(mesh); changed = true;
      }
      const materialKey = [body.texture, body.color].join('/');
      if (mesh.userData.materialKey !== materialKey) {
        mesh.material.dispose(); mesh.material = surfaceMaterial(body.texture, body.color); mesh.userData.materialKey = materialKey;
      }
      mesh.material.emissive.set('#2a9b91');
      mesh.material.emissiveIntensity = selection.has(body.id) ? body.id === selected ? .29 : .20 : 0;
      const angles = body.angles.map(THREE.MathUtils.degToRad);
      if (body.position.some((value, axis) => value !== mesh.position.getComponent(axis)) ||
        body.size.some((value, axis) => value !== mesh.scale.getComponent(axis)) ||
        angles.some((value, axis) => value !== mesh.rotation.toArray()[axis])) changed = true;
      mesh.position.fromArray(body.position);
      mesh.rotation.set(...angles);
      mesh.scale.fromArray(body.size);
      mesh.name = body.shape;
    }
    for (const part of available.values()) retire(part);
    if (changed) modelRevision++;
    models.updateMatrixWorld(true);
    inspect(); refreshTools(); view.render(); wind();
  }
  function load(data) {
    cancelPlacement();
    sculpt.clearHistory();
    const budget = { left: 80 };
    bodies = Array.isArray(data?.bodies) ? data.bodies.slice(0, 32).map((body) => normalizeBody(body, 0, budget)).filter(Boolean) : [];
    choose([bodies[0]?.id]);
    for (const [key, , min, max, , value] of aeroFields) slider(key).value = clamp(data?.air?.[key], min, max, value);
    slider('tracers').value = clamp(data?.air?.tracers, 80, MAX_WIND_PARTICLES, 900);
    raySwitch.checked = data?.air?.particleRay !== false;
    fanFlow = Number.isFinite(data?.air?.fanFlow?.rpm) ? { rpm: clamp(data.air.fanFlow.rpm, 0, 6000, 0),
      ...(data.air.fanFlow.enabled === false && { enabled: false }) } : null;
    resetFanTunnel();
    fanFlowFields();
    aero.toggleAttribute('data-particle-ray', raySwitch.checked);
    rebuild(); persist();
  }
  function exportFile() {
    if (!models.children.length) throw new Error('Add a solid to export.');
    models.updateMatrixWorld(true);
    const format = field('format').value;
    const file = (data) => download(`citadela-model.${format.toLowerCase()}`, data);
    if (format === 'STL') file(new STLExporter().parse(models, { binary: true }).buffer);
    if (format === 'OBJ') file(new OBJExporter().parse(models));
    if (format === 'PLY') file(new PLYExporter().parse(models, undefined, { binary: true }));
    if (format === 'GLB') new GLTFExporter().parse(models, file, (failure) => report(failure.message), { binary: true });
  }
  function localPoint(part, index) {
    const position = part.geometry.getAttribute('position');
    return new THREE.Vector3().fromBufferAttribute(position, part.geometry.userData.vertexGroups[index][0]);
  }
  function refreshMarkers(part) {
    const points = [];
    for (const [index] of part.geometry.userData.vertexGroups.entries()) {
      points.push(...part.localToWorld(localPoint(part, index)).toArray());
    }
    markers.geometry.dispose();
    markers.geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
    markers.geometry.computeBoundingSphere();
  }
  function vertexFields() {
    const part = mesh(), point = part && vertex !== null ? localPoint(part, vertex).toArray() : [];
    for (const input of model.querySelectorAll('[data-vertex]')) {
      input.disabled = !point.length;
      input.value = point.length ? Number(point[Number(input.dataset.vertex)].toFixed(4)) : '';
    }
  }
  function pickVertex(index) {
    const part = mesh();
    vertex = part?.geometry.userData.vertexGroups?.[index] ? index : null;
    const selector = field('vertex');
    if (vertex !== null && !Array.from(selector.options).some(({ value }) => Number(value) === vertex && value !== '')) {
      selector.add(new Option(`Vertex ${vertex + 1}`, String(vertex)));
    }
    selector.value = vertex ?? '';
    gizmo.detach();
    if (vertex !== null) {
      part.localToWorld(vertexHandle.position.copy(localPoint(part, vertex)));
      vertexHandle.updateMatrixWorld(true);
      gizmo.attach(vertexHandle);
    }
    vertexFields();
    view.render();
  }
  function refreshTools() {
    const part = mesh();
    gizmo.detach();
    faceResizer(mode === 'objects' && tool === 'scale' && !placement && selection.size === 1 ? part : undefined);
    markers.visible = mode === 'vertices' && Boolean(part);
    if (markers.visible) {
      const groups = part.geometry.userData.vertexGroups ??= vertexGroups(part.geometry.attributes.position);
      const options = groups.slice(0, 1000).map((_, index) => new Option(`Vertex ${index + 1}`, String(index)));
      field('vertex').replaceChildren(new Option('Click a vertex', ''), ...options);
      gizmo.setMode('translate');
      gizmo.setSpace('world');
      gizmo.setTranslationSnap(null);
      refreshMarkers(part);
      pickVertex(vertex);
    } else if (mode === 'objects' && part && !placement && tool !== 'scale' && selection.size === 1) {
      gizmo.setMode(tool);
      gizmo.setSpace('world');
      gizmo.setTranslationSnap(1);
      gizmo.attach(part);
    }
  }
  function setMode(next) {
    if (['vertices', 'sculpt'].includes(next) && selection.size > 1) { choose([selected]); rebuild(); }
    mode = next;
    for (const [name, id] of [['objects', 'Objects'], ['vertices', 'Vertices'], ['sculpt', 'Sculpt']]) {
      model.querySelector(`#model${id}Tab`).setAttribute('aria-selected', String(name === mode));
      model.querySelector(`#model${id}`).hidden = name !== mode;
    }
    refreshTools(); view.render();
    sculpt.setActive(next === 'sculpt');
  }
  function moveVertex(point) {
    const part = mesh(), body = get();
    if (!part || !body || vertex === null) return;
    const clamped = triple(point, -5000, 5000, 0);
    const groups = part.geometry.userData.vertexGroups;
    const saved = new Map((body.vertices ?? []).map(([index, ...coords]) => [index, coords]));
    if (!saved.has(vertex) && saved.size >= 4096) return report('This solid has reached the vertex edit limit.');
    saved.set(vertex, clamped);
    body.vertices = [...saved].map(([index, coords]) => [index, ...coords]);
    modelRevision++;
    writeVertex(part.geometry.attributes.position, groups[vertex], clamped);
    part.geometry.computeVertexNormals();
    part.geometry.computeBoundingSphere();
    part.geometry.computeBoundingBox();
    vertexFields();
    const world = part.localToWorld(new THREE.Vector3(...clamped));
    markers.geometry.attributes.position.setXYZ(vertex, world.x, world.y, world.z);
    markers.geometry.attributes.position.needsUpdate = true;
  }
  function currentTransform() {
    const part = mesh(), body = get();
    if (!part || !body) return;
    body.size = triple(part.scale.toArray(), body.parts ? .05 : .1, body.parts ? 50 : 500, 1);
    body.position = triple(part.position.toArray(), -2000, 2000, 0);
    body.angles = part.rotation.toArray().slice(0, 3).map(THREE.MathUtils.radToDeg);
    modelRevision++;
    part.position.fromArray(body.position);
    part.scale.fromArray(body.size);
    objectFields();
  }
  gizmo.addEventListener('change', view.render);
  gizmo.addEventListener('dragging-changed', ({ value }) => {
    view.orbit.enabled = !value;
    if (value) movedGizmo = true;
  });
  gizmo.addEventListener('objectChange', () => {
    if (mode === 'vertices' && vertex !== null) moveVertex(mesh().worldToLocal(vertexHandle.position.clone()).toArray());
    else currentTransform();
  });
  gizmo.addEventListener('mouseUp', () => { persist(); view.render(); });
  model.addEventListener('change', (event) => {
    const input = event.target, body = get();
    if (input.name === 'body-color' && body) body.color = input.value;
    if (input.name === 'body') choose([input.value]);
    if (input.name === 'vertex') pickVertex(input.value === '' ? null : Number(input.value));
    if (input.dataset.vertex !== undefined && Number.isFinite(input.valueAsNumber) && vertex !== null) {
      const xyz = localPoint(mesh(), vertex).toArray();
      xyz[Number(input.dataset.vertex)] = input.valueAsNumber;
      moveVertex(xyz); pickVertex(vertex); persist();
    }
    if (body && input.dataset.vector && Number.isFinite(input.valueAsNumber)) {
      const vector = input.dataset.vector, range = vector === 'size' ? [body.parts ? .05 : .1, body.parts ? 50 : 500] : vector === 'angles' ? [-360, 360] : [-2000, 2000];
      const previous = [...body.size];
      body[vector][Number(input.dataset.index)] = clamp(input.valueAsNumber, ...range, 0);
      if (vector === 'size') {
        const part = mesh();
        part.geometry.computeBoundingBox();
        body.position = triple(resizePosition(body.position, previous, body.size, part.geometry.boundingBox,
          part.quaternion, field('resize-anchor').value), -2000, 2000, 0);
      }
    }
    if (input.name === 'detail' && body && supportsSolidDetail(body.shape) && !body.vertices?.length) {
      if (Number.isFinite(input.valueAsNumber)) body.detail = Math.round(clamp(input.valueAsNumber, 4, 96, 32));
      else delete body.detail;
    }
    if (input.name === 'body' || input.name === 'detail' || input.name === 'body-color' || input.dataset.vector) { rebuild(); persist(); }
  });
  model.addEventListener('click', (event) => {
    const shape = event.target.closest('[data-shape]')?.dataset.shape;
    const action = event.target.closest('[data-model]')?.dataset.model;
    if (shape) {
      const { name, size } = solidCatalog.get(shape);
      catalog.close();
      try { startPlacement({ shape, name, size }); } catch (error) { report(error.message); }
      return;
    }
    if (!action || action.startsWith('sculpt-')) return;
    const body = get(), other = bodies.find(({ id }) => id === field('operand').value);
    try {
      report();
      if (action === 'ai') { void openShapeAI().catch((error) => { makerStatus.textContent = error.message; }); return; }
      if (action === 'catalog') {
        field('shape-search').value = ''; showCatalog(); catalog.showModal(); field('shape-search').focus(); return;
      }
      if (action === 'close-catalog') { catalog.close(); return; }
      if (action === 'textures' && get()) { showTextures(get().id, get().texture); return; }
      if (action === 'import') { field('mesh-file').click(); return; }
      if (action === 'morph-wheel') { showModelWheel(); return; }
      if (['objects', 'vertices', 'sculpt'].includes(action)) { cancelPlacement(); setMode(action); return; }
      if (['translate', 'scale', 'rotate'].includes(action)) {
        tool = action;
        for (const name of ['translate', 'scale', 'rotate']) model.querySelector(`[data-model="${name}"]`).setAttribute('aria-pressed', String(name === tool));
        cancelPlacement(); setMode('objects'); return;
      }
      if (action === 'reset-vertices' && body) { delete body.vertices; vertex = null; }
      if (action === 'export') return exportFile();
      const selectedBodies = bodies.filter(({ id }) => selection.has(id));
      if (action === 'copy' && body) {
        if (bodies.length + selectedBodies.length > 32) throw new Error('The workspace can hold up to 32 solid bodies.');
        const duplicates = selectedBodies.map((item) => { const copy = copyBody(item); copy.position[0] += 8; return copy; });
        bodies.push(...duplicates); choose(duplicates.map(({ id }) => id));
      } else if (action === 'delete' && body) { bodies = bodies.filter(({ id }) => !selection.has(id)); choose([bodies[0]?.id]); }
      else if (Object.hasOwn(operations, action) && body) {
        const operands = selection.size > 1 ? [body, ...selectedBodies.filter((item) => item !== body)] : other ? [body, other] : [];
        if (!operands.length) throw new Error('Select at least two bodies.');
        const result = normalizeBody(combineBodies(action, operands));
        if (!result) throw new Error('The combined body has reached the solid history limit.');
        const test = generate(result, evaluator), faces = test.index?.count ?? test.attributes.position.count;
        test.dispose();
        if (!faces) throw new Error('These bodies produce an empty solid.');
        const merged = new Set(operands.map(({ id }) => id));
        bodies = [...bodies.filter(({ id }) => !merged.has(id)), result]; choose([result.id]);
      } else if (action === 'separate' && body) {
        const combined = selectedBodies.filter(({ parts }) => parts);
        if (!combined.length) throw new Error('Select a combined body to separate.');
        const parts = combined.flatMap(splitBody), replaced = new Set(combined.map(({ id }) => id));
        if (bodies.length - combined.length + parts.length > 32) throw new Error('Separating these bodies would exceed the 32-body workspace limit.');
        bodies = [...bodies.filter(({ id }) => !replaced.has(id)), ...parts];
        choose([...selectedBodies.filter(({ parts }) => !parts), ...parts].map(({ id }) => id), parts[0].id);
      }
      vertex = action === 'reset-vertices' ? null : vertex;
      rebuild(); persist();
    } catch (failure) { report(failure.message); }
  });
  field('mesh-file').addEventListener('change', async (event) => {
    const files = [...event.target.files];
    event.target.value = '';
    if (!files.length) return;
    try {
      const asset = await readSolidFiles(files);
      catalog.close();
      startPlacement(asset);
    } catch (error) {
      if (!catalog.open) report(error.message);
      else catalog.querySelector('.solid-catalog-results').prepend(Object.assign(document.createElement('p'), { textContent: error.message }));
    }
  });
  field('shape-search').addEventListener('input', showCatalog);
  const ray = new THREE.Raycaster(), plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  let selectionPoint, bodyDrag, marquee, marqueeHeld = false;
  function selectVisible(ids, primary) {
    choose(ids, primary);
    for (const part of models.children) {
      part.material.emissive.set('#2a9b91');
      part.material.emissiveIntensity = part.userData.body === selected ? .29 : selection.has(part.userData.body) ? .20 : 0;
    }
    inspect(); refreshTools(); view.render();
  }
  function drawMarquee(x, y) {
    const root = model.getBoundingClientRect();
    const left = Math.min(marquee.x, x), top = Math.min(marquee.y, y);
    Object.assign(selectionBox.style, { left: left - root.left + 'px', top: top - root.top + 'px',
      width: Math.abs(x - marquee.x) + 'px', height: Math.abs(y - marquee.y) + 'px' });
  }
  function stopMarquee() {
    if (!marquee) return;
    marquee = null; selectionBox.hidden = true; view.orbit.enabled = true;
  }
  function marqueeBodies(rect, left, top, right, bottom) {
    const corner = new THREE.Vector3();
    models.updateMatrixWorld(true);
    return models.children.filter((part) => {
      part.geometry.computeBoundingBox();
      const { min, max } = part.geometry.boundingBox;
      let xMin = Infinity, xMax = -Infinity, yMin = Infinity, yMax = -Infinity;
      for (const x of [min.x, max.x]) for (const y of [min.y, max.y]) for (const z of [min.z, max.z]) {
        corner.set(x, y, z).applyMatrix4(part.matrixWorld).project(view.camera);
        if (corner.z < -1 || corner.z > 1) continue;
        const px = rect.left + (corner.x + 1) * rect.width / 2, py = rect.top + (1 - corner.y) * rect.height / 2;
        xMin = Math.min(xMin, px); xMax = Math.max(xMax, px);
        yMin = Math.min(yMin, py); yMax = Math.max(yMax, py);
      }
      return xMin <= right && xMax >= left && yMin <= bottom && yMax >= top;
    }).map((part) => part.userData.body);
  }
  function setRay(event) {
    const rect = modelStage.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2((event.clientX - rect.x) * 2 / rect.width - 1,
      1 - (event.clientY - rect.y) * 2 / rect.height), view.camera);
    return rect;
  }
  function pickBody(event, part) {
    setRay(event);
    return part ? ray.intersectObject(part, false)[0] : ray.intersectObjects(models.children)[0];
  }
  sculpt = installModelSculpt({
    model, view, get, mesh, pick: pickBody, select: (id) => selectVisible([id]), report,
    replace(value) {
      if (!bodies.some(({ id }) => id === value.id)) return;
      bodies = bodies.map((existing) => existing.id === value.id ? value : existing);
      if (selected !== value.id) choose([value.id]);
      rebuild(); persist();
    },
  });
  const wheel = createModelWheel(model, modelStage, (brush) => {
    cancelPlacement();
    setMode('sculpt');
    sculpt.choose(brush);
  });
  function showModelWheel(event) {
    const hit = event && pickBody(event);
    if (hit && hit.object !== mesh()) selectVisible([hit.object.userData.body]);
    if (!get()) { report('Place or select a body to open the morph wheel.'); return; }
    const rect = modelStage.getBoundingClientRect();
    wheel.open(event?.clientX ?? rect.left + rect.width / 2, event?.clientY ?? rect.top + rect.height / 2);
  }
  let contextStart;
  modelStage.addEventListener('pointerdown', (event) => {
    if (event.button === 2) contextStart = [event.clientX, event.clientY];
  }, true);
  modelStage.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    if (placement || contextStart && Math.hypot(event.clientX - contextStart[0], event.clientY - contextStart[1]) > 7) return;
    showModelWheel(event);
  });
  model.addEventListener('pointerdown', (event) => {
    if (wheel.opened && !event.target.closest('.engineering-wheel')) wheel.close();
  }, true);
  modelStage.addEventListener('keydown', (event) => {
    if (event.key.toLowerCase() === 'm' && !event.altKey && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      showModelWheel();
    }
  });
  function previewPlacement(event) {
    setRay(event);
    const point = ray.ray.intersectPlane(plane, new THREE.Vector3());
    if (!point) { ghost.visible = false; return false; }
    ghost.visible = true;
    ghost.position.set(Math.round(point.x), placement.size[1] / 2, Math.round(point.z));
    return true;
  }
  model.addEventListener('pointerdown', (event) => {
    if (event.target !== modelStage || event.button !== 0 || placement || mode !== 'objects') return;
    setRay(event);
    const hit = ray.intersectObjects(models.children)[0];
    if (marqueeHeld || event.ctrlKey || event.metaKey) {
      selectionPoint = null;
      if (marqueeHeld) {
        marquee = { x: event.clientX, y: event.clientY, extend: event.ctrlKey || event.metaKey };
        view.orbit.enabled = false;
        modelStage.setPointerCapture(event.pointerId);
        drawMarquee(event.clientX, event.clientY); selectionBox.hidden = false;
      } else if (hit) {
        const id = hit.object.userData.body, ids = [...selection];
        selectVisible(selection.has(id) ? ids.filter((entry) => entry !== id) : [...ids, id], id);
      }
      event.preventDefault(); event.stopImmediatePropagation(); return;
    }
    if (!hit || tool !== 'translate' || gizmo.axis || event.shiftKey) return;
    const id = hit.object.userData.body;
    selectVisible(selection.has(id) ? [...selection] : [id], id);
    const part = mesh(), surface = new THREE.Plane(new THREE.Vector3(0, 1, 0), -part.position.y);
    const point = ray.ray.intersectPlane(surface, new THREE.Vector3());
    if (!point) return;
    bodyDrag = { surface, point, group: models.children.filter((item) => selection.has(item.userData.body))
      .map((item) => ({ mesh: item, position: item.position.clone(), body: bodies.find(({ id }) => id === item.userData.body) })) };
    modelStage.setPointerCapture(event.pointerId);
    view.orbit.enabled = false;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
  modelStage.addEventListener('pointermove', (event) => { if (ghost) { previewPlacement(event); view.render(); } });
  modelStage.addEventListener('pointermove', (event) => {
    if (marquee) { drawMarquee(event.clientX, event.clientY); return; }
    if (!bodyDrag) return;
    setRay(event);
    const point = ray.ray.intersectPlane(bodyDrag.surface, new THREE.Vector3());
    if (!point) return;
    point.sub(bodyDrag.point);
    for (const { mesh: part, body, position } of bodyDrag.group) {
      part.position.x = clamp(position.x + Math.round(point.x), -2000, 2000, 0);
      part.position.z = clamp(position.z + Math.round(point.z), -2000, 2000, 0);
      body.position = part.position.toArray();
    }
    objectFields();
    view.render();
  });
  modelStage.addEventListener('lostpointercapture', () => {
    stopMarquee();
    if (!bodyDrag) return;
    bodyDrag = null;
    view.orbit.enabled = true;
    persist();
  });
  modelStage.addEventListener('pointerleave', () => { if (ghost) { ghost.visible = false; view.render(); } });
  modelStage.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    movedGizmo = gizmo.dragging;
    selectionPoint = [event.clientX, event.clientY];
  });
  modelStage.addEventListener('pointerup', (event) => {
    if (mode === 'sculpt') { selectionPoint = null; return; }
    if (event.button === 0 && marquee) {
      const { x, y, extend } = marquee, rect = modelStage.getBoundingClientRect();
      stopMarquee();
      if (Math.hypot(event.clientX - x, event.clientY - y) < 4) return;
      const ids = marqueeBodies(rect, Math.min(x, event.clientX), Math.min(y, event.clientY),
        Math.max(x, event.clientX), Math.max(y, event.clientY));
      selectVisible(extend ? [...selection, ...ids] : ids, selected); return;
    }
    if (bodyDrag || event.button !== 0 || !selectionPoint || movedGizmo ||
        Math.hypot(event.clientX - selectionPoint[0], event.clientY - selectionPoint[1]) > 4) return;
    selectionPoint = null;
    if (placement) {
      if (!previewPlacement(event)) return;
      const added = normalizeBody({ ...placement, id: hash(), position: ghost.position.toArray() });
      if (!added || bodies.length >= 32) { report('The workspace can hold up to 32 solid bodies.'); return; }
      bodies.push(added); choose([added.id]); cancelPlacement(); report();
      rebuild(); persist(); return;
    }
    const rect = setRay(event);
    if (mode === 'vertices' && markers.visible && mesh()) {
      const points = markers.geometry.attributes.position, point = new THREE.Vector3();
      let winner = null, distance = 144;
      for (let i = 0; i < points.count; i += 1) {
        point.fromBufferAttribute(points, i).project(view.camera);
        if (point.z > 1 || point.z < -1) continue;
        const x = rect.x + (point.x + 1) * rect.width / 2, y = rect.y + (1 - point.y) * rect.height / 2;
        const score = (x - event.clientX) ** 2 + (y - event.clientY) ** 2 + (point.z + 1) * 4;
        if (score < distance) { winner = i; distance = score; }
      }
      if (winner !== null) { pickVertex(winner); return; }
    }
    const hit = ray.intersectObjects(models.children)[0];
    if (hit || mode === 'objects') selectVisible(hit ? [hit.object.userData.body] : []);
  });
  document.addEventListener('keydown', (event) => {
    if (model.hidden || document.querySelector('dialog[open]')) return;
    if (event.key === 'Tab' && !event.target.matches?.('input, textarea, select, [contenteditable=true]') &&
        (modelStage.matches(':hover') || event.target === modelStage)) {
      marqueeHeld = true; event.preventDefault(); modelStage.focus({ preventScroll: true });
    }
    if (event.key === 'Escape') {
      if (wheel.opened) { event.stopPropagation(); wheel.close(true); return; }
      stopMarquee();
      if (mode === 'sculpt') { sculpt.reset(); view.render(); }
      if (placement) { cancelPlacement(); report(); refreshTools(); view.render(); }
    }
  }, true);
  document.addEventListener('keyup', (event) => { if (event.key === 'Tab') marqueeHeld = false; }, true);
  window.addEventListener('blur', () => { marqueeHeld = false; stopMarquee(); });

  const airCanvas = flowView.renderer.domElement, airRay = new THREE.Raycaster();
  airCanvas.tabIndex = 0;
  flowView.orbit.mouseButtons.RIGHT = THREE.MOUSE.ROTATE;
  airCanvas.addEventListener('contextmenu', (event) => event.preventDefault());
  const display = aero.querySelector('[data-wind-shot]');
  let airAim, firing;
  function stopFiring() {
    clearInterval(firing);
    firing = airAim = null;
  }
  function fire(event) {
    const rect = airCanvas.getBoundingClientRect();
    const aim = new THREE.Vector2((event.clientX - rect.x) * 2 / rect.width - 1, 1 - (event.clientY - rect.y) * 2 / rect.height);
    airRay.setFromCamera(aim, flowView.camera);
    const hit = airRay.intersectObjects(tunnel.children)[0];
    if (!hit?.face) { display.textContent = 'Aim at a surface on the model.'; return; }
    const direction = airRay.ray.direction.clone();
    const inward = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
    if (inward.dot(direction) < 0) inward.negate();
    direction.copy(inward);
    const yaw = Math.round(THREE.MathUtils.radToDeg(Math.atan2(direction.z, direction.x)));
    const pitch = Math.round(THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(direction.y, -1, 1))));
    if (tracers.launch(hit.point, direction)) {
      display.textContent = `Particle ray fired · yaw ${yaw}° · pitch ${pitch}° · surface`;
      airCanvas.dataset.rayPulses = String(Number(airCanvas.dataset.rayPulses ?? 0) + 1);
    }
    else display.textContent = 'Aim toward the middle of a surface.';
  }
  airCanvas.addEventListener('pointerdown', (event) => {
    if (!raySwitch.checked || event.button !== 0) return;
    event.preventDefault(); event.stopImmediatePropagation();
    airCanvas.focus({ preventScroll: true });
    if (windPaused) { display.textContent = 'Resume particles to fire the ray.'; return; }
    airCanvas.setPointerCapture(event.pointerId);
    airAim = event;
    fire(airAim);
    firing = setInterval(() => {
      if (aero.hidden || windPaused || !airAim) { stopFiring(); return; }
      fire(airAim);
    }, 75);
  }, true);
  airCanvas.addEventListener('pointermove', (event) => { if (airAim?.pointerId === event.pointerId) airAim = event; });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) airCanvas.addEventListener(type, (event) => {
    if (airAim?.pointerId === event.pointerId) stopFiring();
  });
  window.addEventListener('blur', stopFiring);
  const pauseWind = aero.querySelector('[data-wind="pause"]');
  function setWindPaused(value) {
    windPaused = value;
    stopFiring();
    pauseWind.setAttribute('aria-pressed', String(windPaused));
    pauseWind.textContent = windPaused ? 'Resume particles' : 'Pause particles';
    tracers.play(!windPaused && !aero.hidden);
  }
  function toggleWind() {
    if (!pauseWind.disabled) setWindPaused(!windPaused);
  }
  pauseWind.addEventListener('click', toggleWind);
  document.addEventListener('keydown', (event) => {
    if (event.code !== 'Space' || aero.hidden || event.repeat || document.querySelector('dialog[open]') ||
      event.target.closest?.('input, textarea, select, [contenteditable=true]')) return;
    event.preventDefault();
    toggleWind();
  });
  const sampleButton = aero.querySelector('[data-wind-sample]');
  sampleButton.addEventListener('click', () => {
    const duration = slider('sample-duration').valueAsNumber;
    const started = tracers.samplePaths(duration, (count) => {
      sampleButton.disabled = false;
      pauseWind.disabled = false;
      aero.dataset.sampleState = count ? 'traces-only' : 'idle';
      display.textContent = count ? `Recorded paths over ${duration} s.` : 'Path sample cleared.';
    });
    if (started) {
      setWindPaused(true);
      pauseWind.disabled = true;
      aero.dataset.sampleState = 'recording';
    }
    display.textContent = started ? `Sampling ${duration} s of particle movement…` : 'Run airflow over a model to sample paths.';
    sampleButton.disabled = started;
  });
  aero.querySelector('[data-wind-clear]').addEventListener('click', () => {
    tracers.clearSample(); aero.dataset.sampleState = 'idle'; display.textContent = 'Path sample cleared.';
  });
  let windFrame;
  aero.addEventListener('input', (event) => {
    if (event.target.name === 'air-source') {
      if (!fanFlow) return;
      fanFlow.enabled = event.target.value === 'fan';
      fanFlowFields(); wind(); persist(); return;
    }
    if (event.target.name === 'fan-rpm' && fanFlow) fanFlow.rpm = event.target.valueAsNumber;
    if (event.target === raySwitch) {
      aero.toggleAttribute('data-particle-ray', raySwitch.checked); stopFiring();
      aero.querySelector('[data-wind-shot]').textContent = raySwitch.checked ? '' : 'Particle Ray is off.';
      persist(); return;
    }
    if (event.target.name === 'sample-duration') {
      aero.querySelector('[data-sample-duration]').textContent = event.target.value + ' s'; return;
    }
    if (event.target.type !== 'range') return;
    cancelAnimationFrame(windFrame); windFrame = requestAnimationFrame(() => { wind(); persist(); });
  });
  try { load(initial); } catch (failure) { load(); report(failure.message); }
  return { snapshot, portable, load, addAssets(items) { placeAssets(prepareAssets(items)); },
    simulationModels() { return { selected, revision: modelRevision, bodies: bodies.map(({ id, name, shape, position, angles, texture, color }) =>
      ({ id, name: name ?? shape, shape, position: [...position], angles: [...angles], texture, color })) }; },
    simulationMesh(id) {
      const body = bodies.find((item) => item.id === id);
      if (!body) return null;
      const geometry = generate(body, evaluator, true, false, MAX_MESH_COORDINATES / 3);
      geometry.scale(...body.size);
      return geometry;
    },
    importAsset(asset) { startPlacement(asset); },
    async setFanFlow(rpm) {
      fanFlow = { rpm: clamp(rpm, 0, 6000, 0) };
      resetFanTunnel();
      fanFlowFields();
      await prepareFan();
      wind(); persist();
    },
    capture(viewName) {
      if (!models.children.length && !(viewName === 'aero' && fanFlow)) return null;
      if (viewName === 'aero') { wind(true); return flowView.capture(); }
      return view.capture();
    },
    show() { view.render(); wind(); }, hide() { wheel.close(); sculpt.suspend(); stopFiring(); tracers.suspend(); } };
}
