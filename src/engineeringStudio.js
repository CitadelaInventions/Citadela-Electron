import { snapSketch } from './sketchConstraints.js';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';
import { saveCitadelaBlob } from './fileManager.js';
import { createEngineeringGestures } from './engineeringGestures.js';
import { createEngineeringBodyTools } from './engineeringBodyTools.js';
import { grabCanvas } from './workspaceMedia.js';
import { meshGeometry } from './solidImport.js';
import { createPcbEngineeringReference } from './engineeringPcbReference.js';
import { buildEngineering, engineeringExample, engineeringInterferences, engineeringMaterials, engineeringStorage,
  evaluateDimension, featureDefaults, normalizeEngineering, resolveDimensions, sketchDxf } from './engineeringModel.js';

const fmt = (n) => Number(n.toFixed(3));
const names = { sketch: 'Sketch', extrude: 'Extrude', revolve: 'Revolve', pattern: 'Pattern', mate: 'Mate',
  step: 'STEP assembly', fillet: 'Fillet', chamfer: 'Chamfer', face: 'Push/Pull', surface: 'Face profile', pose: 'Body transform',
  mirror: 'Mirror', forceback: 'Forceback Colission' };
const dimensionRanges = { width: [.1, 2000], height: [.1, 2000], x: [-2000, 2000], y: [-2000, 2000],
  z: [-2000, 2000], offset: [-3000, 3000], count: [1, 16, 1], sides: [3, 32, 1] };
const escape = (text) => String(text ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const svgTag = (tag, attributes) => {
  const shape = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attributes)) shape.setAttribute(key, value);
  return shape;
};

export function createEngineeringStudio(panel, initial, sendProfile, getPcbCircuit) {
  panel.innerHTML = `<section class="engineering-frame">
    <aside class="engineering-history"><header><h2>Features</h2><button class="pcb-tool" data-eng="blank" title="Start a new engineering model">New</button></header>
      <input name="engineering-title" aria-label="Model name" maxlength="90"><ol class="engineering-tree" aria-label="Feature history"></ol>
      <div class="studio-actions"><button class="pcb-tool" data-eng="earlier" title="Move feature earlier">↑</button>
      <button class="pcb-tool" data-eng="later" title="Move feature later">↓</button>
      <button class="pcb-tool" data-eng="remove">Delete</button></div></aside>
    <main class="engineering-main">
      <div class="engineering-toolbar" role="toolbar" aria-label="Engineering tools">
      <button class="pcb-tool" data-eng="draw">Draw outline</button><button class="pcb-tool pcb-route-tool" data-eng="extrude">Make solid</button>
      <button class="pcb-tool" data-eng="face" aria-pressed="true">Push/Pull</button>
      <button class="pcb-tool" data-eng="wheel" title="Open tools for a visible face">Face tools</button>
      <button class="pcb-tool" data-eng="orbit" aria-pressed="false">Orbit</button>
      <button class="pcb-tool" data-eng="forceback">Forceback Colission</button>
      <button class="pcb-tool" data-eng="mirror" aria-expanded="false">Mirror</button>
      <button class="pcb-tool" data-eng="physics" aria-pressed="false">Force Physics</button>
      <button class="pcb-tool" data-eng="pcb-reference" title="Import the current PCB as a reference">Import PCB</button>
      <button class="pcb-tool" data-eng="undo">Undo</button><button class="pcb-tool" data-eng="redo">Redo</button>
      <button class="pcb-tool" data-eng="more" aria-controls="engineeringAdvanced" aria-expanded="false">Advanced</button>
      <div id="engineeringAdvanced" class="studio-actions" hidden>${['sketch', 'revolve', 'pattern', 'mate', 'fillet', 'chamfer'].map((id) =>
        `<button class="pcb-tool" data-eng="${id}">${names[id]}</button>`).join('')}</div>
      <div class="engineering-tool-settings" data-mirror-settings hidden>
        <label>Mirror plane <select name="mirror-axis"><option value="X">YZ plane</option><option value="Y">XZ plane</option><option value="Z">XY plane</option></select></label>
        <label>Plane offset <input name="mirror-offset" aria-label="Mirror plane offset" type="range" min="-250" max="250" step=".5" value="0"></label>
        <label><input name="mirror-new" type="checkbox"> Mirror new solids</label>
        <button class="pcb-tool" data-eng="mirror-selected">Mirror selected solid</button>
      </div>
      <div class="engineering-tool-settings" data-physics-settings hidden>
        <label>Movement <select name="physics-axis"><option value="X">Slide X</option><option value="Y">Slide Y</option>
          <option value="Z">Slide Z</option><option value="edge">Rail edge</option><option value="free">Free body</option></select></label>
        <button class="pcb-tool" data-eng="rail-edge" type="button">Pick rail edge</button>
        <label><input name="physics-gravity" type="checkbox" checked> Gravity</label>
        <button class="pcb-tool pcb-route-tool" data-eng="physics-apply">Apply pose</button>
        <button class="pcb-tool" data-eng="physics-reset">Reset movement</button>
      </div></div>
      <div class="engineering-stage">
        <div class="engineering-solid" aria-label="Engineering solid preview"></div>
        <svg class="engineering-plan" role="img" aria-label="Dimensioned profile" hidden></svg>
        <svg class="engineering-extrusion-preview" viewBox="0 0 170 111" role="img" aria-label="Solid height preview" hidden></svg>
        <div class="engineering-viewport-tools"><button class="pcb-tool" data-eng="view" aria-pressed="false">Sketch view</button>
          <button class="pcb-tool" data-eng="fit">Fit</button>
          <span data-pcb-reference-tools hidden>
            <button class="pcb-tool" data-eng="pcb-move" aria-pressed="false">Move PCB</button>
            <button class="pcb-tool" data-eng="pcb-rotate" aria-pressed="false">Rotate PCB</button>
          </span></div>
        <div class="engineering-mouse-guide"><strong></strong><p></p></div>
        <div class="engineering-operation studio-actions" hidden>
          <button class="pcb-tool" data-eng="profile-rectangle" aria-pressed="true">Rectangle</button>
          <button class="pcb-tool" data-eng="profile-circle" aria-pressed="false">Circle</button>
          <button class="pcb-tool" data-eng="cancel-tool">Cancel tool</button>
        </div>
        <div class="engineering-starters" hidden>
          <section aria-label="Start a model"><header><h2>Start a model</h2><button class="pcb-tool" data-eng="close-starters">Close</button></header>
            <p>Draw a 2D outline, turn it into a solid, and shape its faces.</p>
            <button type="button" class="engineering-starter" data-eng="start-outline"><strong>Blank outline</strong><span>Start on the sketch grid.</span></button>
            <button type="button" class="engineering-starter" data-eng="start-example"><strong>Mounting plate</strong><span>Practice on a solid with four drilled holes.</span></button>
            <button type="button" class="engineering-starter" data-eng="start-ring"><strong>Spacer ring</strong><span>Shape a round part with a center bore.</span></button>
            <button type="button" class="engineering-starter" data-eng="start-rail"><strong>Sliding rail</strong><span>Test a fitted slider with Force Physics.</span></button>
          </section>
        </div>
        <div class="engineering-sketch-tools studio-actions" hidden>
          <button class="pcb-tool" data-eng="draw-rectangle" aria-pressed="false">Draw rectangle</button>
          <button class="pcb-tool" data-eng="draw-circle" aria-pressed="false">Draw circle</button>
          <button class="pcb-tool" data-eng="draw-freeform" aria-pressed="false">Freeform</button>
          <button class="pcb-tool" data-eng="close-loop" hidden>Close loop</button>
          <div class="engineering-height" hidden><label for="engineeringHeight">Solid height</label><output>8 mm</output>
            <input id="engineeringHeight" type="range" min="0.5" max="60" step="0.5" value="8">
            <button class="pcb-tool pcb-route-tool" data-eng="height-extrude">Make solid at this height</button>
          </div>
        </div>
      </div>
      <output class="engineering-status" role="status"></output>
    </main>
    <aside class="engineering-inspector"><header><h2>Model</h2></header>
      <div class="engineering-selection"></div>
      <details class="engineering-dimensions"><summary>Precise dimensions</summary><section class="engineering-fields"></section></details>
      <details class="engineering-parameters"><summary>Parameters and configurations</summary>
        <label>Configuration <select name="engineering-config" aria-label="Configuration"></select></label>
        <div class="studio-actions"><button class="pcb-tool" data-eng="config">Add configuration</button></div>
        <p>Use expressions such as plate_width / 2. Changes to a configuration override the shared values.</p>
        <div class="engineering-variables"></div><button class="pcb-tool" data-eng="parameter">Add parameter</button>
      </details>
      <details class="engineering-measures"><summary>Assembly and mass</summary>
        <div class="engineering-mass"></div><button class="pcb-tool" data-eng="interference">Check interference</button>
      </details>
      <details class="engineering-files"><summary>Model files</summary>
        <div class="studio-actions"><button class="pcb-tool" data-eng="import">Open model</button>
        <button class="pcb-tool" data-eng="save">Save model</button><button class="pcb-tool" data-eng="stl">Export STL</button><button class="pcb-tool" data-eng="step-export">Export STEP</button>
        <button class="pcb-tool" data-eng="dxf">Export sketch DXF</button><button class="pcb-tool" data-eng="cnc">Send profile to CNC Designer</button></div>
        <input type="file" name="engineering-file" accept=".cieng,.json,.step,.stp" hidden>
      </details>
    </aside></section>`;

  const find = (selector) => panel.querySelector(selector);
  const solid = find('.engineering-solid'), plan = find('.engineering-plan'), fields = find('.engineering-fields');
  const status = find('.engineering-status'), list = find('.engineering-tree');
  const scene = new THREE.Scene(), group = new THREE.Group();
  scene.background = new THREE.Color('#e6f0ee');
  const camera = new THREE.PerspectiveCamera(42, 1, .1, 15000);
  camera.up.set(0, 0, 1);
  camera.position.set(105, -110, 115);
  let renderer, orbit;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.8));
    renderer.domElement.setAttribute('aria-label', 'Engineering model orbit');
    solid.append(renderer.domElement);
    orbit = new OrbitControls(camera, renderer.domElement);
  } catch { find('[data-eng=view]').disabled = true; }
  const lamp = new THREE.DirectionalLight('#fff8e6', 3.2);
  lamp.position.set(90, -90, 150);
  const fill = new THREE.HemisphereLight('#f0fffb', '#5d7f86', 2);
  const grid = new THREE.GridHelper(600, 60, '#87ada6', '#bad5ce');
  grid.rotation.x = Math.PI / 2;
  grid.position.z = -.1;
  const references = new THREE.Group();
  scene.add(lamp, fill, grid, group, references);
  const referenceGizmo = renderer && new TransformControls(camera, renderer.domElement);
  if (referenceGizmo) {
    referenceGizmo.setSize(.75);
    scene.add(referenceGizmo.getHelper());
  }
  let referenceTool = null;
  const mirrorPlane = new THREE.Group();
  const planeSurface = new THREE.Mesh(new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ color: '#318ab5', side: THREE.DoubleSide, transparent: true, opacity: .14, depthWrite: false }));
  const planeGuide = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(-.5, 0, .001), new THREE.Vector3(.5, 0, .001),
    new THREE.Vector3(0, -.5, .001), new THREE.Vector3(0, .5, .001),
  ]), new THREE.LineDashedMaterial({ color: '#12658c', dashSize: .065, gapSize: .034, depthTest: false }));
  planeGuide.computeLineDistances(); planeGuide.renderOrder = 7; mirrorPlane.add(planeSurface, planeGuide);
  mirrorPlane.visible = false; scene.add(mirrorPlane);

  let exactParts = [], exactVersion = 0, pendingCad = false, edgeMode = 'face', activeTool, freeVertices = [], freeHover, vertexDrag, profileDrag;
  let documentModel, selected, built, sketchMode = !renderer, drawTool, drawing, planScale = 1;
  let planBox = { x: -55, y: -38, w: 110, h: 76 };
  const undo = [], redo = [];
  const feature = () => documentModel.features.find(({ id }) => id === selected);
  const button = (action) => find(`[data-eng="${action}"]`);
  const heading = find('[name=engineering-title]');
  const configSelect = find('[name=engineering-config]');
  const starters = find('.engineering-starters');
  const heightSlider = find('.engineering-height input');
  const config = () => documentModel.configurations.find(({ name }) => name === documentModel.active);
  const render = () => { if (!panel.hidden && !solid.hidden && solid.clientWidth > 1) renderer?.render(scene, camera); };
  orbit?.addEventListener('change', render);
  let gestures, bodyTools;
  if (renderer) {
    orbit.mouseButtons.RIGHT = THREE.MOUSE.ROTATE;
    gestures = createEngineeringGestures({
      canvas: renderer.domElement, stage: find('.engineering-stage'), scene, group, camera, orbit, render,
      available: () => !panel.hidden && !sketchMode && !pendingCad && exactParts.length > 0,
      blocked: () => Boolean(referenceTool || bodyTools?.blocksFace),
      commit: commitGesture,
      preview: previewGesture,
      report: (message) => { status.textContent = message; },
      guide: (tool) => {
        activeTool = tool;
        updateGuide();
      },
    });
    bodyTools = createEngineeringBodyTools({
      canvas: renderer.domElement, stage: find('.engineering-stage'), scene, group, camera, orbit, gestures, render,
      available: () => !panel.hidden && !sketchMode && !pendingCad && exactParts.length > 0,
      commit: commitGesture,
      selected(id) {
        selected = documentModel.features.find((item) => item.id === id || id.startsWith(item.id + ':'))?.id ?? selected;
        history(); inspector();
      },
      report: (message) => { status.textContent = message; },
      physicsChanged(active, loading) {
        button('physics').setAttribute('aria-pressed', String(active));
        find('[data-physics-settings]').hidden = !active;
        button('physics-apply').disabled = loading;
      },
    });
  }
  const observer = new ResizeObserver(() => {
    if (!renderer || solid.clientWidth < 2 || solid.clientHeight < 2) return;
    camera.aspect = solid.clientWidth / solid.clientHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(solid.clientWidth, solid.clientHeight, false);
    render();
  });
  observer.observe(solid);

  const snapshot = () => structuredClone(documentModel);
  const mirrorSettings = () => ({ axis: find('[name=mirror-axis]').value, offset: find('[name=mirror-offset]').value });
  const physicsSettings = () => ({ axis: find('[name=physics-axis]').value, gravity: find('[name=physics-gravity]').checked });
  function runPhysics(chooseEdge = false) {
    const options = physicsSettings();
    if (options.axis !== 'edge') return bodyTools?.start(options);
    if (bodyTools?.rail && !chooseEdge) return bodyTools.start({ ...options, rail: bodyTools.rail });
    bodyTools?.pickRail(options);
  }
  function showMirrorPlane() {
    const active = feature(), settings = find('[data-mirror-settings]');
    mirrorPlane.visible = !sketchMode && (!settings.hidden || active?.kind === 'mirror' || find('[name=mirror-new]').checked);
    if (!mirrorPlane.visible) return;
    const { axis, offset } = settings.hidden && active?.kind === 'mirror' ? active.input : mirrorSettings();
    const index = 'XYZ'.indexOf(axis);
    if (index < 0) { mirrorPlane.visible = false; return; }
    const bounds = new THREE.Box3().setFromObject(group), center = bounds.getCenter(new THREE.Vector3());
    const span = Math.max(50, bounds.getSize(new THREE.Vector3()).length() * 1.18);
    let distance = Number(offset) || 0;
    if (!settings.hidden || active?.kind === 'mirror') {
      try { distance = resolveDimensions(documentModel).number(offset); } catch { /* The dimension inspector reports invalid expressions. */ }
    }
    mirrorPlane.position.copy(center.setComponent(index, distance));
    mirrorPlane.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3().setComponent(index, 1));
    mirrorPlane.scale.set(span, span, 1);
  }
  function persist() { try { localStorage.setItem(engineeringStorage, JSON.stringify(documentModel)); } catch {} }
  function restore(value, fit = true) {
    bodyTools?.hide();
    documentModel = normalizeEngineering(value);
    selected = documentModel.features.find(({ id }) => id === selected)?.id ?? documentModel.features.find(({ kind }) => kind === 'sketch')?.id;
    drawReferences(); refresh();
    if (fit) fitView();
    persist();
  }
  function change(action) {
    const before = snapshot();
    action();
    if (JSON.stringify(before) === JSON.stringify(documentModel)) return;
    undo.push(before);
    if (undo.length > 40) undo.shift();
    redo.length = 0;
    refresh();
    persist();
  }
  function field(key, label, value, options, unit = '') {
    if (!options) {
      let slider = '';
      const bounds = dimensionRanges[key];
      if (bounds) {
        const [min, max, step = .05] = bounds;
        let current;
        try { current = evaluateDimension(value, (name) => built.values.get(name)); } catch {}
        slider = ` data-slider-min="${min}" data-slider-max="${max}" data-slider-step="${step}"` +
          (Number.isFinite(current) ? ` data-slider-value="${current}"` : '');
      }
      return `<label class="engineering-field"><span>${label}</span><input data-eng-input="${key}"${slider} value="${escape(value)}" inputmode="text">${unit ? `<small>${unit}</small>` : ''}</label>`;
    }
    return `<label class="engineering-field"><span>${label}</span><select data-eng-input="${key}">${options.map((entry) => {
      const [id, name] = Array.isArray(entry) ? entry : [entry, entry];
      return `<option value="${escape(id)}"${id === value ? ' selected' : ''}>${escape(name)}</option>`;
    }).join('')}</select></label>`;
  }
  function updateCadTools() {
    for (const name of ['face','fillet','chamfer']) {
      const control = button(name);
      control.setAttribute('aria-pressed', String(edgeMode === name));
      control.disabled = !window.engineeringCAD || pendingCad || !exactParts.length;
    }
    button('step-export').disabled = !window.engineeringCAD || pendingCad || !exactParts.length;
    button('wheel').disabled = !renderer || pendingCad || !exactParts.length;
    button('forceback').disabled = !renderer || !window.engineeringCAD || pendingCad || !exactParts.length;
    button('physics').disabled = !renderer || pendingCad || !exactParts.length;
    button('orbit').setAttribute('aria-pressed', String(!edgeMode && !sketchMode));
    button('extrude').disabled = !built?.sketches.size;
    button('height-extrude').disabled = pendingCad || !selectedSketch();
  }

  function history() {
    list.replaceChildren(...documentModel.features.map((item) => {
      const row = document.createElement('li'), entry = document.createElement('button');
      entry.type = 'button';
      entry.dataset.feature = item.id;
      entry.setAttribute('aria-current', item.id === selected ? 'step' : 'false');
      entry.className = 'engineering-feature';
      for (const value of [names[item.kind], item.name, item.suppressed ? 'Suppressed' : built.errors.has(item.id) ? 'Needs attention' : '']) {
        const label = document.createElement('span'); label.textContent = value; entry.append(label);
      }
      entry.title = built.errors.get(item.id) || item.name;
      entry.toggleAttribute('data-error', built.errors.has(item.id));
      row.append(entry);
      return row;
    }));
    const item = feature();
    const index = documentModel.features.indexOf(item);
    button('earlier').disabled = index <= 0;
    button('later').disabled = index < 0 || index === documentModel.features.length - 1;
    button('remove').disabled = index < 0;
    button('undo').disabled = !undo.length;
    button('redo').disabled = !redo.length;
  }
  function inspector() {
    const item = feature();
    heading.value = documentModel.title;
    configSelect.replaceChildren(...documentModel.configurations.map(({ name }) => new Option(name, name)));
    configSelect.value = documentModel.active;
    if (!item) fields.innerHTML = '<p>Select a feature to edit its dimensions.</p>';
    else {
      const input = item.input;
      const previous = documentModel.features.slice(0, documentModel.features.indexOf(item));
      const picks = (kind) => [['', 'Choose earlier feature'], ...previous.flatMap((other) => {
        if (kind === 'sketch') return other.kind === 'sketch' ? [[other.id, other.name]] : [];
        if (other.kind === 'step') return exactParts.filter((part) => part.id === other.id || part.id.startsWith(other.id + ':'))
          .map(({ id, name }) => [id, name]);
        return other.kind === 'mirror' || ['extrude', 'revolve'].includes(other.kind) && other.input.operation === 'new' ? [[other.id, other.name]] : [];
      })];
      let inputs = field('feature-name', 'Feature name', item.name);
      if (item.kind === 'sketch') {
        inputs += field('shape', 'Profile', input.shape, ['rectangle', 'circle', 'slot', 'polygon', 'freeform']);
        inputs += field('plane', 'Plane', input.plane, ['XY', 'XZ', 'YZ']);
        if (input.shape === 'freeform') {
          const vertices = JSON.parse(input.vertices), rules = JSON.parse(input.constraints);
          inputs += field('offset', 'Plane offset', input.offset, null, 'mm') + `<div class="engineering-constraint">
            <label>Constraint<select name="constraint-type"><option value="horizontal">Horizontal edge</option><option value="vertical">Vertical edge</option>
            <option value="length">Edge length</option><option value="parallel">Parallel edges</option><option value="perpendicular">Perpendicular edges</option>
            </select></label>
            <label>First edge or point<select name="constraint-a">${vertices.map((_, i) => `<option value="${i}">${i + 1}</option>`).join('')}</select></label>
            <label>Reference edge or point<select name="constraint-b">${vertices.map((_, i) => `<option value="${i}" ${i === 1 ? 'selected' : ''}>${i + 1}</option>`).join('')}</select></label>
            <label>Length or expression<input name="constraint-length" value="10"></label>
            <button type="button" class="pcb-tool" data-eng="add-constraint">Apply constraint</button>${rules.length
              ? '<button type="button" class="pcb-tool" data-eng="remove-constraint">Remove last constraint</button>' : ''}
            <small>${rules.length} constraints · points numbered in Sketch view</small></div>`;
        } else {
          inputs += field('width', ['circle', 'polygon'].includes(input.shape) ? 'Diameter' : 'Width', input.width, null, 'mm');
          if (['rectangle', 'slot'].includes(input.shape)) inputs += field('height', 'Height', input.height, null, 'mm');
          if (input.shape === 'polygon') inputs += field('sides', 'Sides', input.sides);
          for (const [key, label] of [['x', 'Centre U'], ['y', 'Centre V'], ['offset', 'Plane offset']]) inputs += field(key, label, input[key], null, 'mm');
        }
      } else if (['extrude', 'revolve'].includes(item.kind)) {
        inputs += field('sketch', 'Profile', input.sketch, picks('sketch'));
        if (item.kind === 'extrude') inputs += field('depth', 'Depth', input.depth, null, 'mm');
        inputs += field('operation', 'Operation', input.operation, [['new', 'New body'], ['join', 'Join'], ['cut', 'Cut'], ['intersect', 'Intersect']]);
        inputs += input.operation === 'new' ? field('material', 'Material', input.material, Object.keys(engineeringMaterials))
          : field('target', 'Target body', input.target, picks('body'));
        if (item.kind === 'revolve') inputs += '<p>Rotate a section to the right of U = 0 through a full turn.</p>';
      } else if (item.kind === 'pattern') {
        inputs += field('source', 'Tool body', input.source, picks('body')) + field('target', 'Target body', input.target, picks('body'));
        inputs += field('operation', 'Operation', input.operation, ['cut', 'join']) + field('axis', 'Axis', input.axis, ['X', 'Y', 'Z']);
        inputs += field('count', 'Instances', input.count) + field('spacing', 'Spacing', input.spacing, null, 'mm');
      } else if (item.kind === 'step') {
        inputs += field('material', 'Material', input.material, Object.keys(engineeringMaterials));
      } else if (['fillet', 'chamfer', 'face'].includes(item.kind)) {
        inputs += field('amount', item.kind === 'fillet' ? 'Radius' : item.kind === 'chamfer' ? 'Chamfer width' : 'Face offset', input.amount, null, 'mm');
        inputs += '<p>References remain editable in the feature history. Delete and repick the feature if its supporting geometry changes.</p>';
      } else if (item.kind === 'surface') {
        inputs += field('shape', 'Profile', input.shape, ['rectangle', 'circle']);
        for (const [key, label] of [['width', input.shape === 'circle' ? 'Diameter' : 'Width'],
          ...(input.shape === 'circle' ? [] : [['height', 'Height']]), ['depth', 'Depth'], ['u', 'Centre U'], ['v', 'Centre V']]) {
          inputs += field(key, label, input[key], null, 'mm');
        }
      } else if (item.kind === 'pose') {
        for (const axis of ['x', 'y', 'z']) inputs += field(axis, axis.toUpperCase() + ' offset', input[axis], null, 'mm');
        inputs += field('angle', 'Angle', input.angle, null, '°');
      } else if (item.kind === 'mirror') {
        inputs += field('target', 'Source solid', input.target, picks('body')) + field('axis', 'Plane normal', input.axis, ['X', 'Y', 'Z']);
        inputs += field('offset', 'Plane offset', input.offset, null, 'mm');
      } else if (item.kind === 'forceback') {
        inputs += field('clearance', 'Clearance', input.clearance, null, 'mm') + field('maximum', 'Maximum travel', input.maximum, null, 'mm');
      } else {
        inputs += field('type', 'Joint', input.type, [['fixed', 'Fixed offset'], ['hinge', 'Z hinge']]);
        inputs += field('body', 'Body', input.body, picks('body')) + field('reference', 'Reference', input.reference, picks('body'));
        for (const axis of ['x', 'y', 'z']) inputs += field(axis, axis.toUpperCase() + ' offset', input[axis], null, 'mm');
        if (input.type === 'hinge') inputs += field('angle', 'Angle', input.angle, null, '°');
      }
      fields.innerHTML = inputs + `<label class="engineering-suppress"><input type="checkbox" data-eng-input="suppressed"
        ${item.suppressed ? 'checked' : ''}> Suppress feature</label>` +
        (built.errors.has(item.id) ? `<p class="engineering-error">${escape(built.errors.get(item.id))}</p>` : '');
    }
    const selectedConfig = config(), vars = find('.engineering-variables');
    vars.innerHTML = Object.entries(documentModel.variables).map(([name, value]) => `<label>
      <span>${escape(name)}</span><input aria-label="${escape(name)}" data-eng-var="${escape(name)}" value="${escape(
        selectedConfig.name === documentModel.configurations[0].name ? value : selectedConfig.overrides[name] ?? '')}"
      placeholder="${escape(value)}"><small>${built.variableErrors.has(name) ? escape(built.variableErrors.get(name)) : fmt(built.values.get(name)) + ' mm'}</small></label>`).join('');
    const visibleParts = exactParts.length ? exactParts : built.parts;
    const mass = visibleParts.reduce((sum, body) => sum + body.mass, 0);
    const volume = visibleParts.reduce((sum, body) => sum + body.volume, 0);
    const center = [0, 1, 2].map((axis) => mass ? visibleParts.reduce((sum, body) => sum + body.center[axis] * body.mass, 0) / mass : 0);
    const rows = visibleParts.map(({ name, material, mass }) => `<li>${escape(name)} · ${escape(material)} · ${fmt(mass)} g</li>`).join('');
    find('.engineering-selection').innerHTML = `<strong>${escape(item?.name ?? documentModel.title)}</strong>
      <span>${visibleParts.length === 1 ? '1 solid body' : visibleParts.length + ' solid bodies'} · ${documentModel.features.length} features</span>`;
    find('.engineering-mass').innerHTML = `<div>${visibleParts.length} bodies · ${fmt(volume)} mm³ · ${fmt(mass)} g</div>
      <div>Centre of mass ${center.map(fmt).join(', ')} mm</div><ul>${rows}</ul>`;
    button('stl').disabled = !visibleParts.length;
    button('dxf').disabled = !selectedSketch();
    button('cnc').disabled = !selectedSketch() || !sendProfile;
    button('interference').disabled = visibleParts.length < 2 || visibleParts.length > 24;
    updateCadTools();
  }
  function selectedSketch() {
    const item = feature();
    return built?.sketches.get(item?.kind === 'sketch' ? item.id : item?.input.sketch);
  }
  function drawPlan() {
    const profile = selectedSketch();
    drawHeightPreview(profile);
    const { x, y, w, h } = planBox;
    planScale = Math.max(.18, w / 700);
    plan.setAttribute('viewBox', `${x} ${y} ${w} ${h}`);
    const step = w > 240 ? 20 : w > 90 ? 10 : 5;
    const pattern = svgTag('pattern', { id: 'engineering-grid', width: step, height: step, patternUnits: 'userSpaceOnUse' });
    pattern.append(svgTag('path', { d: `M${step} 0H0V${step}`, fill: 'none', stroke: '#c4dbd6',
      'stroke-width': planScale * .65 }));
    const defs = svgTag('defs', {}); defs.append(pattern);
    plan.replaceChildren(defs, svgTag('rect', { x, y, width: w, height: h, fill: 'url(#engineering-grid)' }),
      svgTag('path', { d: `M${x} 0h${w}M0 ${y}v${h}`, stroke: '#90b6ae', 'stroke-width': planScale }));
    if (freeVertices.length) {
      const draft = [...freeVertices, ...(freeHover ? [freeHover] : [])];
      plan.append(svgTag('polyline', { points: draft.map(([u, v]) => u + ',' + -v).join(' '), fill: 'none',
        stroke: '#e58d3f', 'stroke-width': planScale * 2 }));
      for (const [x, y] of freeVertices) plan.append(svgTag('circle', { cx: x, cy: -y, r: planScale * 4, fill: '#e58d3f' }));
    }
    if (!profile) return;
    const points = profile.points, coords = points.map(({ x, y }) => `${x},${-y}`).join(' ');
    plan.append(svgTag('polygon', { points: coords, class: 'engineering-profile', 'stroke-width': planScale * 2,
      'data-sketch-outline': '' }));
    if (feature()?.input.shape === 'freeform') for (const [i, point] of points.entries()) {
      const circle = svgTag('circle', { cx: point.x, cy: -point.y, r: planScale * 5, 'data-sketch-vertex': i, class: 'engineering-vertex' });
      const label = svgTag('text', { x: point.x + planScale * 7, y: -point.y - planScale * 4, 'font-size': planScale * 11, 'pointer-events': 'none' });
      label.textContent = i + 1; plan.append(circle, label);
    }
    const left = Math.min(...points.map(({ x }) => x)), right = Math.max(...points.map(({ x }) => x));
    const top = Math.min(...points.map(({ y }) => -y)), bottom = Math.max(...points.map(({ y }) => -y));
    const delta = Math.max(3, planScale * 18);
    plan.append(svgTag('path', { d: `M${left} ${top}v${-delta}H${right}V${top} M${right} ${top}h${delta}V${bottom}H${right}`,
      stroke: '#476f69', 'stroke-width': planScale, fill: 'none' }));
    for (const [x, y, value] of [[(left + right) / 2, top - delta * 1.15, profile.width],
      [right + delta * 2, (top + bottom) / 2, profile.height]]) {
      const label = svgTag('text', { x, y, 'text-anchor': 'middle', 'font-size': planScale * 13, fill: '#315b55' });
      label.textContent = fmt(value) + ' mm'; plan.append(label);
    }
    if (!drawTool && feature()?.kind === 'sketch' && ['rectangle', 'circle'].includes(profile.shape)) {
      const handles = profile.shape === 'circle' ? [[right, -profile.y, 'radius']]
        : [[left, top, 'nw'], [right, top, 'ne'], [left, bottom, 'sw'], [right, bottom, 'se']];
      handles.push([profile.x, -profile.y, 'move']);
      for (const [x, y, handle] of handles) {
        const node = svgTag('circle', { cx: x, cy: y, r: planScale * 6, 'data-profile-handle': handle, class: 'engineering-vertex' });
        const title = svgTag('title', {});
        title.textContent = handle === 'move' ? 'Drag to move the outline' : 'Drag to resize the outline';
        node.append(title); plan.append(node);
      }
    }
  }
  function drawHeightPreview(profile = selectedSketch()) {
    const pane = find('.engineering-extrusion-preview');
    pane.hidden = !sketchMode || !profile || Boolean(drawTool);
    if (pane.hidden) return;
    const center = profile.points.reduce((mean, point) => mean.add(point), new THREE.Vector2()).divideScalar(profile.points.length);
    const factor = Math.min(115 / Math.max(12, profile.width + profile.height * .45), 52 / Math.max(12, profile.height * .48 + 28));
    const lower = profile.points.map((point) => [87 + (point.x - center.x + (point.y - center.y) * .46) * factor,
      82 + (point.y - center.y) * .43 * factor]);
    const height = Math.min(63, Number(heightSlider.value) * factor);
    const upper = lower.map(([x, y]) => [x, y - height]);
    const polygon = (points, fill) => svgTag('polygon', { points: points.map((point) => point.join(',')).join(' '),
      fill, stroke: '#397a70', 'stroke-width': '.8' });
    const sections = lower.map((point, index) => {
      const next = (index + 1) % lower.length;
      return { y: point[1] + lower[next][1], node: polygon([point, lower[next], upper[next], upper[index]], '#8bbdb5') };
    }).sort((a, b) => a.y - b.y);
    const label = svgTag('text', { x: 10, y: 13, fill: '#235b53', 'font-size': 9 });
    label.textContent = 'Solid preview · ' + heightSlider.value + ' mm';
    pane.replaceChildren(...sections.map(({ node }) => node), polygon(upper, '#d7eee9'), label);
  }
  function fitView() {
    const bounds = new THREE.Box3().setFromObject(group);
    bounds.union(new THREE.Box3().setFromObject(references));
    if (orbit) {
      const center = bounds.isEmpty() ? new THREE.Vector3() : bounds.getCenter(new THREE.Vector3());
      const size = bounds.isEmpty() ? 55 : bounds.getSize(new THREE.Vector3()).length() / 2;
      orbit.target.copy(center);
      camera.position.copy(center).add(new THREE.Vector3(1, -1.3, 1.12).multiplyScalar(Math.max(8, size) * 1.8));
      orbit.update();
    }
    if (sketchMode) {
      const points = selectedSketch()?.points;
      if (points?.length) {
        const xs = points.map(({ x }) => x), ys = points.map(({ y }) => -y);
        const left = Math.min(...xs), right = Math.max(...xs), top = Math.min(...ys), bottom = Math.max(...ys);
        const margin = Math.max(14, (right - left) * .2, (bottom - top) * .2);
        planBox = { x: left - margin, y: top - margin, w: right - left + margin * 2, h: bottom - top + margin * 2 };
      }
      drawPlan();
    }
    render();
  }
  function syncSketchMode() {
    if (sketchMode && bodyTools?.running) bodyTools.stop();
    solid.hidden = sketchMode; plan.toggleAttribute('hidden', !sketchMode);
    button('view').textContent = sketchMode ? '3D assembly' : 'Sketch view';
    button('view').setAttribute('aria-pressed', String(sketchMode));
    find('.engineering-sketch-tools').hidden = !sketchMode;
    updateGuide();
    showMirrorPlane();
    button('draw').setAttribute('aria-pressed', String(sketchMode));
    syncReferenceGizmo();
    updateCadTools();
  }
  function updateGuide() {
    const guide = find('.engineering-mouse-guide'), profile = selectedSketch();
    const title = activeTool?.name ?? (sketchMode ? drawTool ? 'Draw an outline' : 'Shape your sketch' : exactParts.length ? 'Shape your solid' : 'Build a solid');
    let instruction = 'Right-click a face for tools. Drag a flat face to shape it, or right-drag to orbit.';
    if (edgeMode === null) instruction = 'Drag to orbit, scroll to zoom, or right-click a face for modeling tools.';
    if (['fillet', 'chamfer'].includes(edgeMode)) instruction = 'Point at an edge, then drag up to set its size. Select Push/Pull to return to face editing.';
    if (!exactParts.length) instruction = 'Choose Draw outline, drag on the grid, then make the outline into a solid.';
    if (sketchMode) instruction = drawTool === 'freeform' ? 'Click each corner, then click the first point to close the outline.'
      : drawTool ? 'Drag on the grid to size the outline.' : profile ? 'Drag the sketch handles to edit it. Set the solid height below.'
        : 'Pick a drawing tool below to start a closed outline.';
    guide.querySelector('strong').textContent = title;
    guide.querySelector('p').textContent = activeTool?.instruction ?? instruction;
    find('.engineering-operation').hidden = !activeTool;
    for (const shape of ['rectangle', 'circle']) {
      const control = button('profile-' + shape);
      control.hidden = !activeTool?.profile;
      control.setAttribute('aria-pressed', String(activeTool?.shape === shape));
    }
    find('.engineering-height').hidden = !sketchMode || !profile || Boolean(drawTool);
    drawHeightPreview(profile);
  }
  function clearPreview() {
    gestures?.cancel();
    for (const mesh of group.children) {
      mesh.material.dispose();
      if (mesh.userData.part) mesh.geometry.dispose();
    }
    group.clear();
  }

  function applyExact(result) {
    const wasEmpty = !group.children.length;
    clearPreview();
    built.errors = new Map(Object.entries(result.errors));
    exactParts = result.parts.map((part) => ({ ...part, mass: part.volume * (engineeringMaterials[part.material]?.density ?? 2.7) / 1000 }));
    for (const part of exactParts) {
      const geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(part.vertices, 3))
        .setAttribute('normal', new THREE.BufferAttribute(part.normals, 3));
      geometry.setIndex(new THREE.BufferAttribute(part.triangles, 1));
      const material = new THREE.MeshStandardMaterial({ color: engineeringMaterials[part.material]?.color ?? '#87aba5', roughness: .48, metalness: .18 });
      const visible = new THREE.Mesh(geometry, material);
      visible.userData.part = part; visible.name = part.name; group.add(visible);
      const edges = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(part.lines, 3));
      const outline = new THREE.LineSegments(edges, new THREE.LineBasicMaterial({ color: '#264c4a', transparent: true, opacity: .48 }));
      outline.userData.part = part; group.add(outline);
    }
    history(); inspector(); updateGuide();
    bodyTools?.refresh();
    if (!bodyTools?.selected) {
      const current = feature();
      bodyTools?.select(current?.kind === 'mirror' ? selected : current?.input.target || selected, false);
    }
    showMirrorPlane();
    if (wasEmpty && exactParts.length) fitView();
    else render();
    status.textContent = built.errors.size ? built.errors.size + ' features need attention. Select a marked step.'
      : exactParts.length + ' exact solid bodies · ' + documentModel.features.length + ' features';
  }
  async function rebuildExact() {
    const version = ++exactVersion;
    if (!window.engineeringCAD) return;
    pendingCad = true; updateCadTools();
    try {
      const result = await window.engineeringCAD.run(snapshot(), 'build');
      if (version !== exactVersion) return;
      applyExact(result);
    } catch (error) {
      if (version === exactVersion) status.textContent = error.message.replace(/^Error invoking remote method .*?: Error: /, '');
    } finally { if (version === exactVersion) { pendingCad = false; updateCadTools(); } }
  }

  function refresh(exact) {
    if (bodyTools?.running) bodyTools.stop();
    if (exact) {
      built?.dispose();
      built = buildEngineering(documentModel);
      applyExact(exact);
      drawPlan();
      return;
    }
    clearPreview();
    exactParts = [];
    built?.dispose();
    built = buildEngineering(documentModel);
    const selectedBody = feature()?.input.target || feature()?.input.body || selected;
    for (const body of built.parts) {
      const material = new THREE.MeshStandardMaterial({ color: engineeringMaterials[body.material]?.color ?? '#87aba5',
        roughness: .48, metalness: .22, emissive: body.id === selectedBody ? '#15342e' : '#000' });
      const mesh = new THREE.Mesh(body.geometry, material); mesh.name = body.name;
      group.add(mesh);
    }
    history(); inspector(); syncSketchMode(); drawPlan(); render();
    status.textContent = built.errors.size ? `${built.errors.size} features need attention. Select a marked step to review it.`
      : built.variableErrors.size ? 'Review the parameters with invalid expressions.' : 'Model rebuilt from ' + documentModel.features.length + ' features.';
    void rebuildExact();
  }
  async function commitGesture(kind, input, label) {
    if (pendingCad || !window.engineeringCAD) return false;
    if (documentModel.features.length >= 100) {
      status.textContent = 'The model has reached 100 features.';
      return false;
    }
    const before = snapshot(), candidate = snapshot();
    const id = crypto.randomUUID();
    candidate.features.push({ id, kind, name: label, input: { ...featureDefaults[kind], ...input } });
    const version = ++exactVersion;
    pendingCad = true;
    updateCadTools();
    status.textContent = 'Applying ' + label + '…';
    try {
      const result = await window.engineeringCAD.run(candidate, 'build');
      if (version !== exactVersion) return false;
      if (result.errors[id]) throw new Error(result.errors[id]);
      documentModel = candidate;
      selected = id;
      undo.push(before);
      if (undo.length > 40) undo.shift();
      redo.length = 0;
      refresh(result);
      persist();
      if (result.edits?.[id]) {
        const { distance, clearance } = result.edits[id];
        status.textContent = `Face retracted ${fmt(distance)} mm · ${fmt(clearance)} mm clearance`;
      }
      return true;
    } catch (error) {
      if (version === exactVersion) status.textContent = label + ' could not be applied. ' + error.message;
      return false;
    } finally {
      if (version === exactVersion) { pendingCad = false; updateCadTools(); }
    }
  }
  async function previewGesture(kind, input) {
    if (!window.engineeringCAD || pendingCad || documentModel.features.length >= 100) return null;
    const candidate = snapshot();
    const id = crypto.randomUUID();
    candidate.features.push({ id, kind, name: names[kind], input: { ...featureDefaults[kind], ...input } });
    try {
      const result = await window.engineeringCAD.run(candidate, 'build');
      return result.errors[id] ? null : result.parts.find(({ id }) => id === input.target) ?? null;
    } catch { return null; }
  }
  function addFeature(kind, input = {}, source) {
    if (documentModel.features.length >= 100) throw new Error('The model has reached 100 features.');
    const current = feature();
    const sketches = [...built.sketches.keys()];
    const bodyIds = [...built.bodies.keys()];
    const id = crypto.randomUUID();
    const values = { ...featureDefaults[kind] };
    if (['extrude', 'revolve'].includes(kind)) values.sketch = current?.kind === 'sketch' ? current.id : sketches.at(-1) ?? '';
    if (kind === 'pattern') { values.source = bodyIds.at(-1) ?? ''; values.target = bodyIds.find((candidate) => candidate !== values.source) ?? ''; }
    if (kind === 'mate') { values.body = bodyIds.at(-1) ?? ''; values.reference = bodyIds.find((candidate) => candidate !== values.body) ?? ''; }
    Object.assign(values, input);
    const makeMirror = ['extrude', 'revolve'].includes(kind) && values.operation === 'new' && find('[name=mirror-new]').checked;
    if (makeMirror && documentModel.features.length >= 99) throw new Error('Mirroring a new solid requires two feature slots.');
    change(() => {
      documentModel.features.push({ id, kind, name: names[kind] + ' ' + (documentModel.features.filter((item) => item.kind === kind).length + 1), input: values });
      selected = id;
      if (makeMirror) {
        selected = crypto.randomUUID();
        documentModel.features.push({ id: selected, kind: 'mirror', name: 'Mirrored solid', input: { ...mirrorSettings(), target: id } });
      }
      if (source) (documentModel.stepFiles ??= {})[id] = source;
    });
  }
  async function importStep(file) {
    if (file.size > 8_000_000) throw new Error('Choose a STEP assembly smaller than 8 MB.');
    const text = await file.text();
    if (!text.trimStart().startsWith('ISO-10303-21;')) throw new Error('Choose a valid STEP assembly.');
    if (Object.values(documentModel.stepFiles ?? {}).reduce((total, step) => total + step.length, text.length) > 8_000_000) {
      throw new Error('The saved STEP sources exceed 8 MB.');
    }
    addFeature('step', {}, text);
  }
  find('[name=engineering-file]').addEventListener('change', async (event) => {
    const file = event.target.files[0]; event.target.value = '';
    if (!file) return;
    try {
      if (file.size > 8_000_000) throw new Error('Choose an engineering model smaller than 8 MB.');
      if (/\.(step|stp)$/i.test(file.name)) {
        await importStep(file);
        return;
      }
      const text = await file.text();
      const contents = normalizeEngineering(JSON.parse(text));
      const before = snapshot();
      restore(contents);
      undo.push(before); redo.length = 0; history();
    } catch (error) { status.textContent = error.message; }
  });
  panel.addEventListener('change', (event) => {
    const input = event.target, current = feature();
    if (['physics-axis', 'physics-gravity'].includes(input.name) && bodyTools?.running) {
      void runPhysics(input.name === 'physics-axis'); return;
    }
    if (['mirror-axis', 'mirror-new'].includes(input.name)) { showMirrorPlane(); render(); return; }
    if (input === heading) change(() => { documentModel.title = heading.value.trim() || 'Untitled model'; });
    else if (input === configSelect) change(() => { documentModel.active = input.value; });
    else if (input.dataset.engVar) change(() => {
      const key = input.dataset.engVar;
      if (config() === documentModel.configurations[0]) documentModel.variables[key] = input.value.trim() || '0';
      else if (input.value.trim()) config().overrides[key] = input.value;
      else delete config().overrides[key];
    });
    else if (current && input.dataset.engInput) change(() => {
      const key = input.dataset.engInput;
      if (key === 'feature-name') current.name = input.value.trim().slice(0, 72) || names[current.kind];
      else if (key === 'suppressed') current.suppressed = input.checked;
      else current.input[key] = input.value.slice(0, 200);
    });
  });
  find('[name=mirror-offset]').addEventListener('input', () => { showMirrorPlane(); render(); });
  panel.addEventListener('click', async (event) => {
    const target = event.target.closest('[data-feature], [data-eng]');
    if (!target) return;
    if (target.dataset.feature) {
      selected = target.dataset.feature; history(); inspector();
      const current = feature(), body = current?.kind === 'mirror' ? selected : current?.input.target || current?.input.body || selected;
      if (!bodyTools?.running) bodyTools?.select(body, false);
      showMirrorPlane(); render();
      if (sketchMode) setDrawTool(null);
      updateGuide();
      if (sketchMode) fitView();
      return;
    }
    const action = target.dataset.eng, item = feature(), index = documentModel.features.indexOf(item);
    try {
      if (action === 'pcb-reference') {
        if (!getPcbCircuit || !referenceGizmo) throw new Error('The PCB reference needs the Engineering 3D viewport.');
        const asset = createPcbEngineeringReference(getPcbCircuit());
        const prior = documentModel.references?.find(({ kind }) => kind === 'pcb');
        if (!prior && (documentModel.references?.length ?? 0) >= 8) throw new Error('Engineering can store up to eight mesh references.');
        change(() => {
          documentModel.references = [...(documentModel.references ?? []).filter(({ kind }) => kind !== 'pcb'),
            prior ? { ...asset, position: prior.position, rotation: prior.rotation } : asset];
        });
        sketchMode = false;
        drawReferences(); setDrawTool(null); syncSketchMode(); fitView();
        status.textContent = 'PCB reference imported. Use Move PCB or Rotate PCB to position it.';
        return;
      }
      if (action === 'pcb-move' || action === 'pcb-rotate') {
        const next = action === 'pcb-move' ? 'translate' : 'rotate';
        referenceTool = referenceTool === next ? null : next;
        if (referenceTool) { sketchMode = false; setDrawTool(null); syncSketchMode(); }
        syncReferenceGizmo();
        render();
        return;
      }
      if (action === 'forceback') {
        bodyTools?.stop(); sketchMode = false; syncSketchMode();
        bodyTools?.startRetreat(); return;
      }
      if (action === 'mirror') {
        const settings = find('[data-mirror-settings]');
        if (settings.hidden) {
          if (item?.kind === 'mirror') {
            find('[name=mirror-axis]').value = item.input.axis;
            find('[name=mirror-offset]').value = Number(item.input.offset) || 0;
          }
          sketchMode = false; syncSketchMode();
        }
        settings.hidden = !settings.hidden;
        button('mirror').setAttribute('aria-expanded', String(!settings.hidden));
        showMirrorPlane(); render(); return;
      }
      if (action === 'mirror-selected') {
        bodyTools?.stop();
        const id = bodyTools?.selected ?? (item?.kind === 'mirror' ? selected : item?.input.target || item?.input.body || selected);
        const target = exactParts.find((part) => part.id === id) ?? (exactParts.length === 1 ? exactParts[0] : null);
        if (!target) throw new Error('Hold Tab and click the solid you want to mirror.');
        await commitGesture('mirror', { ...mirrorSettings(), target: target.id }, 'Mirror');
        return;
      }
      if (action === 'physics' || action === 'physics-reset') {
        if (action === 'physics' && bodyTools?.running) { bodyTools.stop(); status.textContent = 'Force Physics stopped.'; return; }
        sketchMode = false; syncSketchMode();
        await runPhysics();
        return;
      }
      if (action === 'rail-edge') {
        find('[name=physics-axis]').value = 'edge';
        await runPhysics(true);
        return;
      }
      if (action === 'physics-apply') { bodyTools?.apply(); return; }
      if (action === 'cancel-tool') { gestures?.cancel(); return; }
      if (action === 'profile-rectangle' || action === 'profile-circle') {
        gestures?.setShape(action.slice('profile-'.length)); return;
      }
      if (action === 'more') {
        const advanced = find('#engineeringAdvanced');
        advanced.hidden = !advanced.hidden;
        button('more').setAttribute('aria-expanded', String(!advanced.hidden)); return;
      }
      if (action === 'wheel') {
        if (sketchMode) { sketchMode = false; syncSketchMode(); fitView(); }
        if (!gestures?.openFocused()) status.textContent = 'Bring a solid face into view, then choose Face tools.';
        return;
      }
      if (action === 'orbit' || action === 'draw') {
        sketchMode = action === 'draw';
        gestures?.cancel();
        if (sketchMode) setDrawTool('rectangle');
        else { edgeMode = null; gestures?.setMode(null); }
        syncSketchMode(); fitView(); return;
      }
      if (['face','fillet','chamfer'].includes(action)) {
        edgeMode = action === 'face' ? 'face' : edgeMode === action ? 'face' : action;
        gestures?.setMode(edgeMode);
        sketchMode = false; syncSketchMode(); updateCadTools();
        status.textContent = edgeMode === 'face' ? 'Select a flat face and drag to push or pull.' :
          'Hover an edge and drag up to set the size.';
        render();
        return;
      }
      if (Object.hasOwn(names, action) || action === 'height-extrude') {
        if (action === 'sketch') sketchMode = true;
        if (['extrude', 'height-extrude', 'revolve'].includes(action) && renderer) {
          sketchMode = false; edgeMode = 'face'; gestures?.setMode('face');
        }
        if (action === 'height-extrude') addFeature('extrude', { depth: heightSlider.value });
        else addFeature(action);
        fitView(); return;
      }
      if (action === 'view') {
        gestures?.cancel();
        sketchMode = !sketchMode;
        if (sketchMode) {
          selected = (item?.kind === 'sketch' ? item.id : item?.input.sketch) || [...built.sketches.keys()].at(-1);
          setDrawTool(null); history(); inspector();
        }
        syncSketchMode(); fitView(); return;
      }
      if (action === 'fit') { fitView(); return; }
      if (action === 'earlier' || action === 'later') change(() => {
        const next = index + (action === 'earlier' ? -1 : 1);
        if (!item || next < 0 || next >= documentModel.features.length) return;
        const steps = documentModel.features; [steps[index], steps[next]] = [steps[next], steps[index]];
      });
      if (action === 'remove' && item) change(() => {
        if (item.kind === 'step' && documentModel.stepFiles) delete documentModel.stepFiles[item.id];
        documentModel.features.splice(index, 1); selected = documentModel.features[Math.max(0, index - 1)]?.id;
      });
      if (action === 'blank') {
        gestures?.cancel();
        starters.hidden = false;
        button('start-outline').focus();
        return;
      }
      if (action === 'close-starters') { starters.hidden = true; button('blank').focus(); return; }
      if (['start-outline', 'start-example', 'start-ring', 'start-rail'].includes(action)) {
        starters.hidden = true;
        const blank = action === 'start-outline';
        sketchMode = blank || !renderer;
        edgeMode = 'face';
        gestures?.setMode('face');
        planBox = { x: -55, y: -38, w: 110, h: 76 };
        change(() => {
          documentModel = { version: 1, title: 'Untitled model', variables: {}, configurations: [{ name: 'Standard', overrides: {} }],
            active: 'Standard', features: [] }; selected = undefined;
          if (action === 'start-example') documentModel = engineeringExample();
          if (action === 'start-ring') {
            documentModel.title = 'Spacer ring';
            const feature = (id, kind, name, input) => ({ id, kind, name, input: { ...featureDefaults[kind], ...input } });
            documentModel.features = [
              feature('outer', 'sketch', 'Outer circle', { shape: 'circle', width: '36' }),
              feature('body', 'extrude', 'Ring blank', { sketch: 'outer', depth: '8' }),
              feature('bore', 'sketch', 'Bore circle', { shape: 'circle', width: '16', offset: '8' }),
              feature('hole', 'extrude', 'Through bore', { sketch: 'bore', depth: '-8', target: 'body', operation: 'cut' }),
            ];
          }
          if (action === 'start-rail') {
            documentModel.title = 'Sliding rail';
            const step = (id, kind, name, input) => ({ id, kind, name, input: { ...featureDefaults[kind], ...input } });
            documentModel.features = [
              step('track-base', 'sketch', 'Track base profile', { width: '80', height: '18' }),
              step('track', 'extrude', 'Track', { sketch: 'track-base', depth: '2' }),
              step('track-left', 'sketch', 'Left side', { width: '80', height: '3', y: '6.5', offset: '2' }),
              step('left-rail', 'extrude', 'Left guide wall', { sketch: 'track-left', operation: 'join', target: 'track', depth: '9' }),
              step('track-right', 'sketch', 'Right side', { width: '80', height: '3', y: '-6.5', offset: '2' }),
              step('right-rail', 'extrude', 'Right guide wall', { sketch: 'track-right', operation: 'join', target: 'track', depth: '9' }),
              step('stop-sketch', 'sketch', 'End wall profile', { width: '3', height: '10', x: '35', offset: '2' }),
              step('stop', 'extrude', 'End wall', { sketch: 'stop-sketch', operation: 'join', target: 'track', depth: '9' }),
              step('slider-sketch', 'sketch', 'Slider profile', { width: '20', height: '9.8', x: '-16', offset: '2.2' }),
              step('slider', 'extrude', 'Curtain slider', { sketch: 'slider-sketch', depth: '7', material: 'ABS' }),
            ];
          }
          selected = action === 'start-rail' ? 'slider' : documentModel.features[0]?.id;
        });
        setDrawTool(blank ? 'rectangle' : null);
        syncSketchMode(); fitView();
        return;
      }
      if (action === 'undo' && undo.length) { redo.push(snapshot()); restore(undo.pop(), false); }
      if (action === 'redo' && redo.length) { undo.push(snapshot()); restore(redo.pop(), false); }
      if (action === 'config' || action === 'parameter') {
        const key = action === 'config' ? 'configuration' : 'parameter';
        const dialog = find('.engineering-name') ?? document.createElement('dialog');
        if (!dialog.isConnected) {
          dialog.className = 'workspace-modal engineering-name';
          dialog.innerHTML = '<form method="dialog"><header><h2></h2></header><label>Name <input name="name" required maxlength="32"></label><p role="status"></p><div class="studio-actions"><button value="cancel" class="pcb-tool" formnovalidate>Cancel</button><button value="add" class="pcb-tool pcb-route-tool">Add</button></div></form>';
          panel.append(dialog);
          dialog.querySelector('form').addEventListener('submit', (event) => {
            if (event.submitter.value === 'cancel') return;
            const name = dialog.querySelector('input').value.trim(), kind = dialog.dataset.kind;
            const valid = kind === 'parameter'
              ? /^[A-Za-z_][A-Za-z0-9_]{0,31}$/.test(name) && !['pi', '__proto__', 'constructor', 'prototype'].includes(name) && !Object.hasOwn(documentModel.variables, name)
              : name && !documentModel.configurations.some((entry) => entry.name === name);
            if (!valid) { event.preventDefault(); dialog.querySelector('p').textContent = 'Enter a unique valid name.'; return; }
            change(() => {
              if (kind === 'parameter') documentModel.variables[name] = '10';
              else {
                documentModel.configurations.push({ name, overrides: { ...config().overrides } });
                documentModel.active = name;
              }
            });
          });
        }
        if (key === 'configuration' && documentModel.configurations.length >= 24 || key === 'parameter' && Object.keys(documentModel.variables).length >= 80) {
          throw new Error('The document has reached the maximum number of configuration values.');
        }
        dialog.dataset.kind = key;
        dialog.querySelector('h2').textContent = 'Add ' + key; dialog.querySelector('input').value = ''; dialog.querySelector('p').textContent = '';
        dialog.showModal();
      }
      if (action === 'add-constraint' && item?.input.shape === 'freeform') {
        const rules = JSON.parse(item.input.constraints);
        if (rules.length >= 80) throw new Error('The sketch has reached its constraint limit.');
        const value = (name) => find(`[name=${name}]`).value;
        rules.push({ type: value('constraint-type'), a: Number(value('constraint-a')), b: Number(value('constraint-b')), value: value('constraint-length') });
        change(() => { item.input.constraints = JSON.stringify(rules); });
        return;
      }
      if (action === 'remove-constraint' && item?.input.shape === 'freeform') {
        const rules = JSON.parse(item.input.constraints);
        if (rules.length) change(() => { rules.pop(); item.input.constraints = JSON.stringify(rules); });
        return;
      }
      if (action === 'close-loop') { closeLoop(); return; }
      if (action === 'draw-rectangle' || action === 'draw-circle' || action === 'draw-freeform') {
        const kind = action.slice(5);
        setDrawTool(drawTool === kind ? null : kind);
        if (drawTool) status.textContent = drawTool === 'freeform' ? 'Click vertices. Click the first vertex again to close and fill the profile.' : 'Drag on the plane to draw the profile.';
      }
      if (action === 'interference') {
        const contacts = window.engineeringCAD && exactParts.length ? (await window.engineeringCAD.run(snapshot(), 'interference')).collisions : engineeringInterferences(built.parts);
        status.textContent = contacts.length ? contacts.map(({ a, b, volume }) => `${a} / ${b} overlap by ${fmt(volume)} mm³`).join(' · ')
          : 'No solid interference detected.';
      }
      if (action === 'import') find('[name=engineering-file]').click();
      if (action === 'save') await saveCitadelaBlob('Engineering model.cieng', new Blob([JSON.stringify(documentModel, null, 2)]));
      if (action === 'cnc' && selectedSketch()) sendProfile?.(selectedSketch(), feature()?.name || 'Engineering profile');
      if (action === 'dxf' && selectedSketch()) await saveCitadelaBlob('Engineering profile.dxf', new Blob([sketchDxf(selectedSketch())]));
      if (action === 'step-export') {
        const { file } = await window.engineeringCAD.run(snapshot(), 'export');
        await saveCitadelaBlob('Engineering assembly.step', new Blob([file]));
      }
      if (action === 'stl' && group.children.some(({ isMesh }) => isMesh)) {
        group.updateMatrixWorld(true);
        const binary = new STLExporter().parse(group, { binary: true });
        await saveCitadelaBlob('Engineering assembly.stl', new Blob([binary]));
      }
    } catch (error) { status.textContent = error.message; }
  });
  function setDrawTool(next) {
    drawTool = next; freeVertices = []; freeHover = null;
    button('close-loop').hidden = drawTool !== 'freeform';
    for (const key of ['rectangle', 'circle', 'freeform']) button('draw-' + key).setAttribute('aria-pressed', String(drawTool === key));
    plan.classList.toggle('is-drawing', Boolean(drawTool));
    drawPlan();
    updateGuide();
  }
  heightSlider.addEventListener('input', () => {
    find('.engineering-height output').textContent = heightSlider.value + ' mm';
    drawHeightPreview();
  });
  function planPoint(event) {
    const transform = plan.getScreenCTM();
    const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(transform.inverse());
    return { x: Math.round(p.x * 2) / 2, y: Math.round(p.y * 2) / 2 };
  }
  function snapped(event) {
    const p = planPoint(event);
    const candidates = [...freeVertices, ...[...built.sketches.values()].filter((profile) => profile.plane === (feature()?.input.plane ?? 'XY'))
      .flatMap((profile) => profile.points.map(({ x, y }) => [x, y]))];
    return snapSketch([p.x, -p.y], candidates, Math.max(.6, planScale * 10)).point;
  }
  function closeLoop() {
    if (freeVertices.length < 3) { status.textContent = 'Place at least three vertices first.'; return; }
    const base = feature()?.kind === 'sketch' ? feature().input : {};
    addFeature('sketch', { shape: 'freeform', plane: base.plane ?? 'XY', offset: base.offset ?? '0', vertices: JSON.stringify(freeVertices) });
    setDrawTool(null);
    fitView();
  }
  plan.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    if (drawTool === 'freeform') {
      const point = snapped(event), first = freeVertices[0];
      if (first && freeVertices.length >= 3 && Math.hypot(point[0] - first[0], point[1] - first[1]) < Math.max(.6, planScale * 10)) { closeLoop(); return; }
      if (freeVertices.length >= 120) { closeLoop(); return; }
      if (!freeVertices.at(-1)?.every((n, i) => Math.abs(n - point[i]) < .02)) freeVertices.push(point);
      drawPlan(); return;
    }
    const vertex = event.target.closest('[data-sketch-vertex]');
    const handle = event.target.closest('[data-profile-handle]');
    if (!drawTool && handle && feature()?.kind === 'sketch') {
      profileDrag = { handle: handle.dataset.profileHandle, start: planPoint(event), profile: selectedSketch() };
      plan.setPointerCapture(event.pointerId);
      return;
    }
    if (!drawTool && vertex && feature()?.input.shape === 'freeform') {
      vertexDrag = { index: Number(vertex.dataset.sketchVertex), point: null };
      plan.setPointerCapture(event.pointerId);
      return;
    }
    if (!drawTool) return;
    const ghost = svgTag(drawTool === 'circle' ? 'circle' : 'rect', { class: 'engineering-profile', 'stroke-width': planScale * 2 });
    drawing = { start: planPoint(event), ghost };
    plan.append(ghost); plan.setPointerCapture(event.pointerId);
  });
  plan.addEventListener('pointermove', (event) => {
    if (drawTool === 'freeform') { freeHover = snapped(event); drawPlan(); return; }
    if (vertexDrag) {
      const point = planPoint(event);
      vertexDrag.point = [point.x, -point.y];
      const handle = plan.querySelector(`[data-sketch-vertex="${vertexDrag.index}"]`);
      handle?.setAttribute('cx', point.x); handle?.setAttribute('cy', point.y);
      const points = selectedSketch()?.points.map(({ x, y }, index) => index === vertexDrag.index ? [point.x, point.y] : [x, -y]);
      if (points) plan.querySelector('[data-sketch-outline]')?.setAttribute('points', points.map((item) => item.join(',')).join(' '));
      return;
    }
    if (profileDrag) {
      const { handle, start, profile } = profileDrag, point = planPoint(event);
      const { x, y, width, height } = profile;
      let next = { x, y, width, height };
      if (handle === 'move') next = { ...next, x: x + point.x - start.x, y: y - point.y + start.y };
      else if (handle === 'radius') next.width = next.height = Math.max(.5, 2 * Math.hypot(point.x - x, -point.y - y));
      else {
        const horizontal = handle.endsWith('w') ? -1 : 1, vertical = handle.startsWith('n') ? 1 : -1;
        const anchorX = x - horizontal * width / 2, anchorY = y - vertical * height / 2;
        next.width = Math.max(.5, (point.x - anchorX) * horizontal);
        next.height = Math.max(.5, (-point.y - anchorY) * vertical);
        next.x = anchorX + horizontal * next.width / 2;
        next.y = anchorY + vertical * next.height / 2;
      }
      profileDrag.next = next;
      const preview = profile.points.map((point) => [next.x + (point.x - x) * next.width / width,
        -(next.y + (point.y - y) * next.height / height)].join(',')).join(' ');
      plan.querySelector('[data-sketch-outline]').setAttribute('points', preview);
      status.textContent = fmt(next.width) + ' × ' + fmt(next.height) + ' mm';
      return;
    }
    if (!drawing) return;
    const current = planPoint(event), { start, ghost } = drawing;
    const width = Math.abs(current.x - start.x), height = Math.abs(current.y - start.y);
    const data = drawTool === 'circle' ? { cx: start.x, cy: start.y, r: Math.hypot(width, height) }
      : { x: Math.min(start.x, current.x), y: Math.min(start.y, current.y), width, height };
    for (const [key, value] of Object.entries(data)) ghost.setAttribute(key, value);
  });
  plan.addEventListener('pointerup', (event) => {
    if (profileDrag) {
      const { next, profile } = profileDrag, current = feature();
      profileDrag = null;
      if (next && current?.kind === 'sketch') change(() => {
        for (const [key, value] of Object.entries(next)) {
          if (key === 'height' && profile.shape === 'circle' || Math.abs(value - profile[key]) < .001) continue;
          current.input[key] = String(fmt(value));
        }
      });
      return;
    }
    if (vertexDrag) {
      const { index, point } = vertexDrag, current = feature();
      vertexDrag = null;
      if (point && current?.input.shape === 'freeform') change(() => {
        const path = JSON.parse(current.input.vertices); path[index] = point;
        current.input.vertices = JSON.stringify(path);
      });
      return;
    }
    if (!drawing) return;
    const current = planPoint(event), { start, ghost } = drawing, kind = drawTool;
    drawing = null; ghost.remove();
    const width = Math.abs(current.x - start.x), height = Math.abs(current.y - start.y);
    if (kind === 'rectangle' && (width < .1 || height < .1) || kind === 'circle' && Math.hypot(width, height) < .1) return;
    const base = feature()?.kind === 'sketch' ? feature().input : {};
    setDrawTool(null);
    addFeature('sketch', { shape: kind, plane: base.plane ?? 'XY', offset: base.offset ?? '0',
      x: String(kind === 'circle' ? start.x : (start.x + current.x) / 2),
      y: String(-(kind === 'circle' ? start.y : (start.y + current.y) / 2)),
      width: String(kind === 'circle' ? fmt(Math.hypot(width, height) * 2) : width), height: String(height) });
    fitView();
  });
  plan.addEventListener('lostpointercapture', () => {
    drawing?.ghost.remove(); drawing = null;
    if (vertexDrag || profileDrag) { vertexDrag = profileDrag = null; drawPlan(); }
  });
  function syncReferenceGizmo() {
    const pcb = references.children.find((mesh) => mesh.userData.pcbReference);
    if (!pcb) referenceTool = null;
    find('[data-pcb-reference-tools]').hidden = !pcb;
    referenceGizmo?.detach();
    if (pcb && referenceTool && !sketchMode) {
      referenceGizmo.setMode(referenceTool);
      referenceGizmo.attach(pcb);
    }
    button('pcb-move').setAttribute('aria-pressed', String(referenceTool === 'translate'));
    button('pcb-rotate').setAttribute('aria-pressed', String(referenceTool === 'rotate'));
  }
  referenceGizmo?.addEventListener('dragging-changed', ({ value }) => {
    orbit.enabled = !value;
    if (value) gestures?.cancel();
  });
  referenceGizmo?.addEventListener('objectChange', render);
  referenceGizmo?.addEventListener('mouseUp', () => {
    const mesh = referenceGizmo.object;
    const asset = documentModel.references?.find(({ kind }) => kind === 'pcb');
    if (!mesh || !asset) return;
    change(() => {
      asset.position = mesh.position.toArray();
      asset.rotation = [mesh.rotation.x - Math.PI / 2, mesh.rotation.y, mesh.rotation.z];
    });
  });
  function drawReferences() {
    referenceGizmo?.detach();
    for (const mesh of [...references.children]) { references.remove(mesh); mesh.geometry.dispose(); mesh.material.dispose(); }
    for (const asset of documentModel.references ?? []) {
      const pcb = asset.kind === 'pcb';
      const mesh = new THREE.Mesh(meshGeometry(asset.mesh), new THREE.MeshStandardMaterial({ color: '#70b3a5', roughness: .8, side: THREE.DoubleSide,
        ...(pcb && { transparent: true, opacity: .36, depthWrite: false }) }));
      mesh.scale.fromArray(asset.size); mesh.rotation.x = Math.PI / 2;
      mesh.position.z = asset.size[1] / 2;
      if (pcb) {
        mesh.userData.pcbReference = true;
        mesh.position.fromArray(asset.position);
        mesh.rotation.set(asset.rotation[0] + Math.PI / 2, asset.rotation[1], asset.rotation[2]);
      }
      references.add(mesh);
    }
    syncReferenceGizmo();
  }
  try { restore(initial ?? JSON.parse(localStorage.getItem(engineeringStorage)) ?? engineeringExample()); }
  catch { restore(engineeringExample()); }
  return { snapshot, show: () => { syncSketchMode(); render(); }, hide: () => { gestures?.cancel(); bodyTools?.hide(); },
    openCaptureView() { if (renderer && sketchMode) { sketchMode = false; syncSketchMode(); fitView(); } },
    capture() {
      if (!renderer) return null;
      const frame = camera.clone();
      if (panel.hidden || solid.hidden) {
        const bounds = new THREE.Box3().setFromObject(group).union(new THREE.Box3().setFromObject(references));
        if (bounds.isEmpty()) return null;
        const center = bounds.getCenter(new THREE.Vector3()), extent = bounds.getSize(new THREE.Vector3()).length();
        frame.position.copy(center).add(new THREE.Vector3(1, -1.3, 1.12).multiplyScalar(Math.max(8, extent)));
        frame.lookAt(center); frame.aspect = 800 / 490; frame.updateProjectionMatrix(); renderer.setSize(800, 490, false);
      }
      renderer.render(scene, frame);
      return grabCanvas(renderer.domElement);
    },
    importStep,
    addReference(asset) {
      if ((documentModel.references?.length ?? 0) >= 8) throw new Error('Engineering can store up to eight mesh references.');
      if (asset.mesh.length > 216000) throw new Error('Engineering references support up to 24,000 triangles. Open this mesh in 3D Modeling.');
      change(() => { (documentModel.references ??= []).push({ name: asset.name, size: asset.size, mesh: Array.from(asset.mesh) }); });
      drawReferences(); sketchMode = false; syncSketchMode(); fitView();
      status.textContent = asset.name + ' added as a mesh reference.';
    },
    load: (data) => {
    undo.length = redo.length = 0;
    restore(data ?? engineeringExample());
  }, dispose: () => {
    observer.disconnect(); clearPreview(); gestures?.dispose(); orbit?.dispose(); built?.dispose();
    for (const mesh of references.children) { mesh.geometry.dispose(); mesh.material.dispose(); }
    referenceGizmo?.dispose(); renderer?.dispose();
  } };
}
