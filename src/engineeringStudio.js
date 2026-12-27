import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';
import { saveCitadelaBlob } from './fileManager.js';
import { buildEngineering, engineeringExample, engineeringInterferences, engineeringMaterials, engineeringStorage,
  featureDefaults, normalizeEngineering, sketchDxf } from './engineeringModel.js';

const fmt = (n) => Number(n.toFixed(3));
const names = { sketch: 'Sketch', extrude: 'Extrude', revolve: 'Revolve', pattern: 'Pattern', mate: 'Mate' };
const escape = (text) => String(text ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const svgTag = (tag, attributes) => {
  const shape = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attributes)) shape.setAttribute(key, value);
  return shape;
};

export function createEngineeringStudio(panel, initial, sendProfile) {
  panel.innerHTML = `<section class="engineering-frame">
    <aside class="engineering-history"><header><h2>Features</h2><button class="pcb-tool" data-eng="blank" title="Start a new engineering model">New</button></header>
      <input name="engineering-title" aria-label="Model name" maxlength="90"><ol class="engineering-tree" aria-label="Feature history"></ol>
      <div class="studio-actions"><button class="pcb-tool" data-eng="earlier" title="Move feature earlier">↑</button>
      <button class="pcb-tool" data-eng="later" title="Move feature later">↓</button>
      <button class="pcb-tool" data-eng="remove">Delete</button></div></aside>
    <main class="engineering-main">
      <div class="engineering-toolbar" role="toolbar" aria-label="Engineering tools">
      ${Object.entries(names).map(([id, name]) => `<button class="pcb-tool" data-eng="${id}">${name}</button>`).join('')}
      <button class="pcb-tool" data-eng="undo">Undo</button><button class="pcb-tool" data-eng="redo">Redo</button></div>
      <div class="engineering-stage">
        <div class="engineering-solid" aria-label="Engineering solid preview"></div>
        <svg class="engineering-plan" role="img" aria-label="Dimensioned profile" hidden></svg>
        <div class="engineering-viewport-tools"><button class="pcb-tool" data-eng="view" aria-pressed="false">Sketch view</button>
          <button class="pcb-tool" data-eng="fit">Fit</button></div>
        <div class="engineering-sketch-tools studio-actions" hidden>
          <button class="pcb-tool" data-eng="draw-rectangle" aria-pressed="false">Draw rectangle</button>
          <button class="pcb-tool" data-eng="draw-circle" aria-pressed="false">Draw circle</button></div>
      </div>
      <output class="engineering-status" role="status"></output>
    </main>
    <aside class="engineering-inspector"><header><h2>Dimensions</h2></header>
      <section class="engineering-fields"></section>
      <details class="engineering-parameters" open><summary>Parameters and configurations</summary>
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
        <button class="pcb-tool" data-eng="save">Save model</button><button class="pcb-tool" data-eng="stl">Export STL</button>
        <button class="pcb-tool" data-eng="dxf">Export sketch DXF</button><button class="pcb-tool" data-eng="cnc">Send profile to CNC Designer</button></div>
        <input type="file" name="engineering-file" accept=".cieng,.json" hidden>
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
  scene.add(lamp, fill, grid, group);

  let documentModel, selected, built, sketchMode = !renderer, drawTool, drawing, planScale = 1;
  let planBox = { x: -55, y: -38, w: 110, h: 76 };
  const undo = [], redo = [];
  const feature = () => documentModel.features.find(({ id }) => id === selected);
  const button = (action) => find(`[data-eng="${action}"]`);
  const heading = find('[name=engineering-title]');
  const configSelect = find('[name=engineering-config]');
  const config = () => documentModel.configurations.find(({ name }) => name === documentModel.active);
  const render = () => { if (!panel.hidden && !solid.hidden && solid.clientWidth > 1) renderer?.render(scene, camera); };
  orbit?.addEventListener('change', render);
  const observer = new ResizeObserver(() => {
    if (!renderer || solid.clientWidth < 2 || solid.clientHeight < 2) return;
    camera.aspect = solid.clientWidth / solid.clientHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(solid.clientWidth, solid.clientHeight, false);
    render();
  });
  observer.observe(solid);

  const snapshot = () => structuredClone(documentModel);
  function persist() { try { localStorage.setItem(engineeringStorage, JSON.stringify(documentModel)); } catch {} }
  function restore(value, fit = true) {
    documentModel = normalizeEngineering(value);
    selected = documentModel.features.find(({ id }) => id === selected)?.id ?? documentModel.features.find(({ kind }) => kind === 'sketch')?.id;
    refresh();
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
    if (!options) return `<label class="engineering-field"><span>${label}</span><input data-eng-input="${key}" value="${escape(value)}" inputmode="text">${unit ? `<small>${unit}</small>` : ''}</label>`;
    return `<label class="engineering-field"><span>${label}</span><select data-eng-input="${key}">${options.map((entry) => {
      const [id, name] = Array.isArray(entry) ? entry : [entry, entry];
      return `<option value="${escape(id)}"${id === value ? ' selected' : ''}>${escape(name)}</option>`;
    }).join('')}</select></label>`;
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
      const picks = (kind) => [['', 'Choose earlier feature'], ...previous.filter((other) =>
        kind === 'sketch' ? other.kind === 'sketch' : ['extrude', 'revolve'].includes(other.kind) && other.input.operation === 'new')
        .map(({ id, name }) => [id, name])];
      let inputs = field('feature-name', 'Feature name', item.name);
      if (item.kind === 'sketch') {
        inputs += field('shape', 'Profile', input.shape, ['rectangle', 'circle', 'slot', 'polygon']);
        inputs += field('plane', 'Plane', input.plane, ['XY', 'XZ', 'YZ']);
        inputs += field('width', ['circle', 'polygon'].includes(input.shape) ? 'Diameter' : 'Width', input.width, null, 'mm');
        if (['rectangle', 'slot'].includes(input.shape)) inputs += field('height', 'Height', input.height, null, 'mm');
        if (input.shape === 'polygon') inputs += field('sides', 'Sides', input.sides);
        for (const [key, label] of [['x', 'Centre U'], ['y', 'Centre V'], ['offset', 'Plane offset']]) inputs += field(key, label, input[key], null, 'mm');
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
    const mass = built.parts.reduce((sum, body) => sum + body.mass, 0);
    const volume = built.parts.reduce((sum, body) => sum + body.volume, 0);
    const center = [0, 1, 2].map((axis) => mass ? built.parts.reduce((sum, body) => sum + body.center[axis] * body.mass, 0) / mass : 0);
    const rows = built.parts.map(({ name, material, mass }) => `<li>${escape(name)} · ${escape(material)} · ${fmt(mass)} g</li>`).join('');
    find('.engineering-mass').innerHTML = `<div>${built.parts.length} bodies · ${fmt(volume)} mm³ · ${fmt(mass)} g</div>
      <div>Centre of mass ${center.map(fmt).join(', ')} mm</div><ul>${rows}</ul>`;
    button('stl').disabled = !built.parts.length;
    button('dxf').disabled = !selectedSketch();
    button('cnc').disabled = !selectedSketch() || !sendProfile;
    button('interference').disabled = built.parts.length < 2 || built.parts.length > 24;
  }
  function selectedSketch() {
    const item = feature();
    return built?.sketches.get(item?.kind === 'sketch' ? item.id : item?.input.sketch);
  }
  function drawPlan() {
    const profile = selectedSketch();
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
    if (!profile) return;
    const points = profile.points, coords = points.map(({ x, y }) => `${x},${-y}`).join(' ');
    plan.append(svgTag('polygon', { points: coords, class: 'engineering-profile', 'stroke-width': planScale * 2 }));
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
  }
  function fitView() {
    const bounds = new THREE.Box3().setFromObject(group);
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
    solid.hidden = sketchMode; plan.toggleAttribute('hidden', !sketchMode);
    button('view').textContent = sketchMode ? '3D assembly' : 'Sketch view';
    button('view').setAttribute('aria-pressed', String(sketchMode));
    find('.engineering-sketch-tools').hidden = !sketchMode;
  }
  function refresh() {
    for (const mesh of group.children) mesh.material.dispose();
    group.clear();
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
  }
  function addFeature(kind, input = {}) {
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
    change(() => {
      documentModel.features.push({ id, kind, name: names[kind] + ' ' + (documentModel.features.filter((item) => item.kind === kind).length + 1), input: values });
      selected = id;
    });
  }
  find('[name=engineering-file]').addEventListener('change', async (event) => {
    const file = event.target.files[0]; event.target.value = '';
    if (!file) return;
    try {
      if (file.size > 2_000_000) throw new Error('Choose an engineering model smaller than 2 MB.');
      const contents = normalizeEngineering(JSON.parse(await file.text()));
      const before = snapshot();
      restore(contents);
      undo.push(before); redo.length = 0; history();
    } catch (error) { status.textContent = error.message; }
  });
  panel.addEventListener('change', (event) => {
    const input = event.target, current = feature();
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
  panel.addEventListener('click', async (event) => {
    const target = event.target.closest('[data-feature], [data-eng]');
    if (!target) return;
    if (target.dataset.feature) {
      selected = target.dataset.feature; history(); inspector();
      if (sketchMode) fitView();
      return;
    }
    const action = target.dataset.eng, item = feature(), index = documentModel.features.indexOf(item);
    try {
      if (Object.hasOwn(names, action)) {
        if (action === 'sketch') sketchMode = true;
        if (['extrude', 'revolve'].includes(action) && renderer) sketchMode = false;
        addFeature(action); fitView(); return;
      }
      if (action === 'view') { sketchMode = !sketchMode; syncSketchMode(); fitView(); return; }
      if (action === 'fit') { fitView(); return; }
      if (action === 'earlier' || action === 'later') change(() => {
        const next = index + (action === 'earlier' ? -1 : 1);
        if (!item || next < 0 || next >= documentModel.features.length) return;
        const steps = documentModel.features; [steps[index], steps[next]] = [steps[next], steps[index]];
      });
      if (action === 'remove' && item) change(() => {
        documentModel.features.splice(index, 1); selected = documentModel.features[Math.max(0, index - 1)]?.id;
      });
      if (action === 'blank') change(() => {
        documentModel = { version: 1, title: 'Untitled model', variables: {}, configurations: [{ name: 'Standard', overrides: {} }],
          active: 'Standard', features: [] }; selected = undefined;
      });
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
      if (action === 'draw-rectangle' || action === 'draw-circle') {
        const kind = action.slice(5);
        drawTool = drawTool === kind ? null : kind;
        for (const key of ['rectangle', 'circle']) button('draw-' + key).setAttribute('aria-pressed', String(drawTool === key));
        plan.classList.toggle('is-drawing', Boolean(drawTool));
        if (drawTool) status.textContent = 'Drag on the plane to draw the profile.';
      }
      if (action === 'interference') {
        const contacts = engineeringInterferences(built.parts);
        status.textContent = contacts.length ? contacts.map(({ a, b, volume }) => `${a} / ${b} overlap by ${fmt(volume)} mm³`).join(' · ')
          : 'No solid interference detected.';
      }
      if (action === 'import') find('[name=engineering-file]').click();
      if (action === 'save') await saveCitadelaBlob('Engineering model.cieng', new Blob([JSON.stringify(documentModel, null, 2)]));
      if (action === 'cnc' && selectedSketch()) sendProfile?.(selectedSketch(), feature()?.name || 'Engineering profile');
      if (action === 'dxf' && selectedSketch()) await saveCitadelaBlob('Engineering profile.dxf', new Blob([sketchDxf(selectedSketch())]));
      if (action === 'stl' && built.parts.length) {
        group.updateMatrixWorld(true);
        const binary = new STLExporter().parse(group, { binary: true });
        await saveCitadelaBlob('Engineering assembly.stl', new Blob([binary]));
      }
    } catch (error) { status.textContent = error.message; }
  });
  function planPoint(event) {
    const transform = plan.getScreenCTM();
    const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(transform.inverse());
    return { x: Math.round(p.x * 2) / 2, y: Math.round(p.y * 2) / 2 };
  }
  plan.addEventListener('pointerdown', (event) => {
    if (!drawTool || event.button !== 0) return;
    const ghost = svgTag(drawTool === 'circle' ? 'circle' : 'rect', { class: 'engineering-profile', 'stroke-width': planScale * 2 });
    drawing = { start: planPoint(event), ghost };
    plan.append(ghost); plan.setPointerCapture(event.pointerId);
  });
  plan.addEventListener('pointermove', (event) => {
    if (!drawing) return;
    const current = planPoint(event), { start, ghost } = drawing;
    const width = Math.abs(current.x - start.x), height = Math.abs(current.y - start.y);
    const data = drawTool === 'circle' ? { cx: start.x, cy: start.y, r: Math.hypot(width, height) }
      : { x: Math.min(start.x, current.x), y: Math.min(start.y, current.y), width, height };
    for (const [key, value] of Object.entries(data)) ghost.setAttribute(key, value);
  });
  plan.addEventListener('pointerup', (event) => {
    if (!drawing) return;
    const current = planPoint(event), { start, ghost } = drawing, kind = drawTool;
    drawing = null; ghost.remove();
    const width = Math.abs(current.x - start.x), height = Math.abs(current.y - start.y);
    if (kind === 'rectangle' && (width < .1 || height < .1) || kind === 'circle' && Math.hypot(width, height) < .1) return;
    const base = feature()?.kind === 'sketch' ? feature().input : {};
    addFeature('sketch', { shape: kind, plane: base.plane ?? 'XY', offset: base.offset ?? '0',
      x: String(kind === 'circle' ? start.x : (start.x + current.x) / 2),
      y: String(-(kind === 'circle' ? start.y : (start.y + current.y) / 2)),
      width: String(kind === 'circle' ? fmt(Math.hypot(width, height) * 2) : width), height: String(height) });
  });
  plan.addEventListener('lostpointercapture', () => { drawing?.ghost.remove(); drawing = null; });
  try { restore(initial ?? JSON.parse(localStorage.getItem(engineeringStorage)) ?? engineeringExample()); }
  catch { restore(engineeringExample()); }
  return { snapshot, show: () => { syncSketchMode(); render(); }, load: (data) => {
    undo.length = redo.length = 0;
    restore(data ?? engineeringExample());
  }, dispose: () => { observer.disconnect(); orbit?.dispose(); built?.dispose(); renderer?.dispose(); } };
}
