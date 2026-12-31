import { Box3, Vector3 } from 'three';
import { normalizeUnoFirmware } from './arduinoUno.js';
import { collectAssemblyAssets, disposeAssemblyAssets } from './assemblyAssets.js';
import { assemblyDemoAssets, assemblyDemoCircuit, assemblyDemoGears, assemblyDemoSketch } from './assemblyDemo.js';
import { addAssemblyJoint, assemblyJointTypes, assemblyNumber, assemblyPartKey, assemblyPartLimit, assemblySources,
  assemblyStorage, normalizeAssembly, sketchSignature } from './assemblyModel.js';
import { moveAssemblyGroup, snapAssemblyShaft } from './assemblyMount.js';
import { assemblyStep, createAssemblySimulation, partQuaternion } from './assemblyPhysics.js';
import { createAssemblyScene } from './assemblyScene.js';
import { installAssemblyWheel } from './assemblyWheel.js';
import './assemblyStudio.css';

const button = (action, label, cls = '') => `<button type="button" class="pcb-tool ${cls}" data-assembly="${action}">${label}</button>`;
const makeId = () => crypto.randomUUID();
const avr = { arduino_uno: 'arduino:avr:uno', arduino_nano: 'arduino:avr:nano' };
const inputType = {
  switch: ['closed', 'Closed', 'check'], toggle_switch: ['closed', 'Closed', 'check'],
  pushbutton: ['pressed', 'Pressed', 'check'], photoresistor: ['lightLevel', 'Light level', 'range'],
  potentiometer: ['position', 'Wiper position', 'range'], ultrasonic_hcsr04: ['distanceCm', 'Distance (cm)', 'range', 400],
  touch_sensor: ['touched', 'Touched', 'check'], reed_switch: ['closed', 'Magnet present', 'check'],
};

function instantiate(asset, position = asset.position) {
  return { id: assemblyPartKey(asset.source, asset.ref), ref: asset.ref, source: asset.source, name: asset.name,
    position: [...position], rotation: [...asset.rotation], mass: asset.mass ?? .1, friction: .45, brake: 0,
    anchored: Boolean(asset.anchored), transparent: false, collider: asset.collider ?? 'box' };
}

export function createAssemblyStudio(panel, providers) {
  panel.classList.add('assembly-core');
  panel.innerHTML = `
    <aside class="assembly-browser">
      <h2>Assembly</h2>
      <details class="assembly-imports" open>
        <summary>Project sources</summary>
        <form class="assembly-source-list">
          ${Object.entries(assemblySources).map(([id, name]) => `<label><input type="checkbox" name="${id}"><span>${name}</span></label>`).join('')}
        </form>
        ${button('import', 'Import or refresh', 'pcb-route-tool')}
      </details>
      <label class="assembly-find">Parts <input type="search" aria-label="Find assembly parts" placeholder="Find a part"></label>
      <div class="assembly-parts" role="list" aria-label="Assembly parts"></div>
      <div class="assembly-browser-footer">${button('demo', 'Load Arduino drive example')}${button('clear-demo', 'Clear example')}</div>
    </aside>
    <div class="assembly-view">
      <div class="assembly-tools">
        ${button('run', 'Run', 'pcb-route-tool')}${button('step', 'Step')}${button('reset', 'Reset')}
        <i></i>${button('select', 'Select')}${button('translate', 'Move')}${button('rotate', 'Rotate')}
        ${button('fit', 'Fit')}${button('wheel', 'Tool wheel')}
      </div>
      <div class="assembly-empty"><strong>Build your machine</strong><span>Select sources to import parts, or load the Arduino drive example.</span></div>
      <div class="assembly-hud"><span data-clock>0.00 s</span><span data-contact>0 contacts</span><span data-mode>Editing</span></div>
      <output class="assembly-status" role="status">Ready to assemble</output>
    </div>
    <aside class="assembly-properties">
      <h2>Properties</h2>
      <div class="assembly-detail">
        <p data-part-hint>Select a part to inspect its joints, motion, and signals.</p>
        <div class="assembly-selection" hidden>
          <strong data-selected-name></strong><small data-selected-source></small>
          <output data-readings></output>
          <div class="assembly-part-actions">${button('anchor', 'Anchor')}${button('transparent', 'Transparent')}</div>
          <fieldset><legend>Physical properties</legend>
            <label>Collider<select name="collider"><option value="box">Box</option><option value="sphere">Sphere</option>
              <option value="cylinder">Cylinder</option><option value="none">Disabled</option></select></label>
            <label>Mass (kg)<input type="number" name="mass" min=".001" max="500" step=".001"></label>
            <label>Friction<input type="range" name="friction" min="0" max="1" step=".01"></label>
            <label>Brake (N·m)<input type="range" name="brake" min="0" max="1" step=".001"></label>
          </fieldset>
          <fieldset><legend>Joints</legend>
            <div class="assembly-part-actions">${button('shaft', 'Couple shaft')}${button('glue', 'Glue')}${button('weld', 'Weld')}${button('hinge', 'Hinge')}</div>
            <label>Hinge axis<select name="joint-axis"><option>Y</option><option>X</option><option>Z</option></select></label>
            <div class="assembly-joints"></div>
          </fieldset>
        </div>
        <fieldset><legend>Simulation</legend>
          <label data-board-target hidden>Arduino target<select name="controller"></select></label>
          <label>Gravity (m/s²)<input type="range" name="gravity" min="0" max="30" step=".01"></label>
          <label>Speed<input type="range" name="speed" min=".25" max="2" step=".25"></label>
          <label>Ground plane<input type="checkbox" name="floor"></label>
        </fieldset>
        <fieldset class="assembly-inputs" hidden><legend>Live inputs</legend><div></div></fieldset>
        <details class="assembly-serial" hidden><summary>Arduino serial</summary><pre></pre></details>
      </div>
    </aside>`;
  const find = (selector) => panel.querySelector(selector);
  const field = (name) => find(`[name="${name}"]`);
  const sourceForm = find('.assembly-source-list'), view = find('.assembly-view');
  const status = (message) => { find('.assembly-status').textContent = message; };
  let state = normalizeAssembly(null), selected, pending, target, tool = 'translate', clipboard, scene, wheel, runtime, running = false;
  let assets = new Map(), entries = new Map(), mechanism = new Map(), visible = false, firstFit = true;
  let revision = 0, busy = false, previousFrame, accumulator = 0, readFrame = 0, drag;
  let loading = Promise.resolve();
  const inputs = new Map(), undo = [], redo = [];
  const active = () => state.parts.find(({ id }) => id === selected);
  const byId = (id) => state.parts.find((part) => part.id === id);
  const action = (id) => find(`[data-assembly="${id}"]`);
  const circuit = () => state.demo ? assemblyDemoCircuit() : providers.circuit();
  const save = () => { try { localStorage.setItem(assemblyStorage, JSON.stringify(state)); } catch {} };
  const checkpoint = () => {
    undo.push(structuredClone(state));
    if (undo.length > 32) undo.shift();
    redo.length = 0;
  };
  const chooseInputs = () => circuit().components.filter(({ type }) => inputType[type]);
  function compatibleBoards(document, sketch) {
    return document.components.filter(({ type }) => avr[type] && sketch?.board?.startsWith(avr[type]));
  }

  function showInputs() {
    const holder = find('.assembly-inputs');
    const options = state.parts.length ? chooseInputs() : [];
    holder.hidden = !options.length;
    holder.querySelector('div').replaceChildren(...options.map((part) => {
      const [key, title, presentation, max = 1] = inputType[part.type];
      const label = document.createElement('label'), name = document.createElement('span'), input = document.createElement('input');
      label.title = `${part.id} · ${title}`;
      name.textContent = `${part.id} · ${title}`;
      input.type = presentation === 'check' ? 'checkbox' : 'range';
      input.min = 0; input.max = max; input.step = max === 1 ? .01 : 1;
      const current = inputs.get(part.id)?.value ?? part.params[key];
      if (presentation === 'check') input.checked = Boolean(current);
      else input.value = Number.isFinite(current) ? current : max / 2;
      input.addEventListener('input', () => {
        const value = input.type === 'checkbox' ? input.checked : input.valueAsNumber;
        inputs.set(part.id, { key, value });
        runtime?.inputs(part.id, key, value);
      });
      label.append(name, input);
      return label;
    }));
  }
  function refreshReadings() {
    const definition = entries.get(selected)?.asset, part = active();
    const readout = runtime?.readout(part?.duplicate ? null : definition?.circuitId);
    const items = [];
    if (runtime && runtime.isDriven(selected)) items.push(`${runtime.rpm(selected).toFixed(1)} RPM`);
    if (Number.isFinite(readout?.voltage)) items.push(`${readout.voltage.toFixed(2)} V`);
    if (Number.isFinite(readout?.current)) items.push(`${(1000 * readout.current).toFixed(1)} mA`);
    if (Number.isFinite(readout?.torque)) items.push(`${readout.torque.toFixed(3)} N·m`);
    if (Number.isFinite(readout?.angleDegrees)) items.push(`${readout.angleDegrees.toFixed(1)}°`);
    if (readout?.firmware) items.push(readout.powered ? 'Firmware running' : 'Board unpowered');
    find('[data-readings]').textContent = items.join(' · ') || (part?.anchored ? 'Anchored' : 'Free body');
    find('[data-clock]').textContent = `${(runtime?.time ?? 0).toFixed(2)} s`;
    const contacts = runtime?.contacts ?? 0;
    find('[data-contact]').textContent = `${contacts} contact${contacts === 1 ? '' : 's'}`;
    find('[data-mode]').textContent = running ? 'Running' : runtime ? 'Paused' : 'Editing';
    const serial = find('.assembly-serial'), board = state.firmware?.target;
    serial.hidden = !runtime || !board;
    if (!serial.hidden && serial.open) serial.querySelector('pre').textContent = runtime.serial(board) || 'Waiting for serial output';
  }
  function paintList() {
    const query = find('.assembly-find input').value.trim().toLowerCase();
    find('.assembly-parts').replaceChildren(...state.parts.filter((part) => !query ||
      `${part.name} ${assemblySources[part.source] ?? 'Example'}`.toLowerCase().includes(query)).map((part) => {
      const row = document.createElement('button'), title = document.createElement('span'), detail = document.createElement('small');
      row.type = 'button'; row.className = 'assembly-row';
      row.dataset.part = part.id; row.setAttribute('aria-current', part.id === selected ? 'true' : 'false');
      title.textContent = part.name;
      detail.textContent = entries.has(part.id) ? assemblySources[part.source] ?? 'Example' : 'Source unavailable';
      row.append(title, detail);
      row.addEventListener('click', (event) => pick(part.id, event.shiftKey));
      row.addEventListener('dblclick', () => scene.fit(part.id));
      return row;
    }));
  }
  function paintInspector() {
    const part = active();
    find('[data-part-hint]').hidden = Boolean(part);
    find('.assembly-selection').hidden = !part;
    if (part) {
      find('[data-selected-name]').textContent = part.name;
      find('[data-selected-source]').textContent = assemblySources[part.source] ?? 'Arduino drive example';
      action('anchor').textContent = part.anchored ? 'Release anchor' : 'Anchor';
      action('transparent').setAttribute('aria-pressed', String(part.transparent));
      for (const key of ['mass', 'collider', 'friction', 'brake']) field(key).value = part[key];
      find('.assembly-joints').replaceChildren(...state.joints.filter(({ a, b }) => a === selected || b === selected).map((joint) => {
        const row = document.createElement('div'), label = document.createElement('span'), remove = document.createElement('button');
        const other = byId(joint.a === selected ? joint.b : joint.a);
        label.textContent = `${assemblyJointTypes[joint.kind]} · ${other?.name}`;
        row.tabIndex = 0;
        row.addEventListener('focusin', () => scene.joint(joint.a, joint.b));
        row.addEventListener('focusout', () => scene.joint());
        row.addEventListener('pointerenter', () => scene.joint(joint.a, joint.b));
        row.addEventListener('pointerleave', () => scene.joint());
        remove.textContent = '×'; remove.className = 'pcb-tool'; remove.type = 'button';
        remove.setAttribute('aria-label', `Remove ${assemblyJointTypes[joint.kind].toLowerCase()} joint with ${other?.name}`);
        remove.addEventListener('click', () => update(() => { state.joints = state.joints.filter(({ id }) => id !== joint.id); }));
        row.append(label, remove); return row;
      }));
    }
    for (const key of ['gravity', 'speed']) field(key).value = state[key];
    field('floor').checked = state.floor;
    action('demo').disabled = Boolean(state.parts.length) || busy;
    action('demo').hidden = state.demo && Boolean(state.parts.length);
    action('clear-demo').hidden = !state.demo || !state.parts.length;
    for (const mode of ['select', 'translate', 'rotate']) action(mode).setAttribute('aria-pressed', String(mode === tool));
    action('run').textContent = running ? 'Pause' : runtime ? 'Resume' : 'Run';
    action('run').disabled = busy || !entries.size;
    action('step').disabled = busy || running || !entries.size;
    find('.assembly-empty').hidden = Boolean(entries.size) || busy;
    const usesIde = state.demo || state.sources.includes('ide');
    const select = field('controller');
    find('[data-board-target]').hidden = !usesIde;
    if (usesIde) {
      const boards = compatibleBoards(circuit(), state.demo ? { board: avr.arduino_uno } : providers.sketch());
      const chosen = boards.find(({ id }) => id === state.controller) ?? boards[0];
      select.replaceChildren(...(boards.length ? boards.map(({ id }) => new Option(id, id)) : [new Option('No matching Arduino', '')]));
      select.value = chosen?.id ?? '';
      select.disabled = busy || running || !boards.length;
    }
    refreshReadings();
  }
  function paintSourceChecks() {
    for (const id of Object.keys(assemblySources)) sourceForm.elements[id].checked = state.sources.includes(id);
  }
  function rebuild() {
    entries = new Map(state.parts.flatMap((part) => {
      const asset = assets.get(assemblyPartKey(part.source, part.ref));
      return asset ? [[part.id, { asset, bounds: asset.bounds }]] : [];
    }));
    scene.rebuild(state.parts, entries, circuit(), state.floor);
    scene.choose(selected, tool, Boolean(runtime));
    paintList(); paintInspector(); showInputs();
  }
  function rememberAssets(list) {
    for (const asset of list) {
      const bounds = new Box3().setFromObject(asset.object);
      asset.bounds = { size: bounds.getSize(new Vector3()).toArray(), center: bounds.getCenter(new Vector3()).toArray() };
    }
    return list;
  }
  function placement(parts, list) {
    const all = new Box3();
    for (const asset of list) {
      const center = new Vector3(...asset.bounds.center).add(new Vector3(...asset.position));
      all.union(new Box3().setFromCenterAndSize(center, new Vector3(...asset.bounds.size)));
    }
    if (all.isEmpty()) return [];
    const right = parts.reduce((edge, part) => {
      const geometry = assets.get(assemblyPartKey(part.source, part.ref));
      return Math.max(edge, part.position[0] + (geometry?.bounds.size[0] ?? 10) / 2);
    }, -Infinity);
    const x = Number.isFinite(right) ? right + 26 - all.min.x : -all.getCenter(new Vector3()).x;
    const lift = Math.max(0, -all.min.y + .05);
    return list.map((asset) => instantiate(asset, [asset.position[0] + x, asset.position[1] + lift, asset.position[2]]));
  }
  async function populate(sources, addMissing = false) {
    const job = ++revision;
    const list = state.demo ? ['demo'] : [...new Set([...sources, ...state.parts.map(({ source }) => source)])].filter((id) => id !== 'ide');
    const gathered = await Promise.allSettled(list.map((source) => source === 'demo'
      ? Promise.resolve(assemblyDemoAssets()) : collectAssemblyAssets(source, providers)));
    const nextAssets = new Map(), errors = [];
    const groups = list.map((source, index) => {
      const result = gathered[index];
      if (result.status === 'rejected') { errors.push(`${assemblySources[source]}: ${result.reason.message}`); return []; }
      const group = rememberAssets(result.value);
      for (const asset of group) nextAssets.set(asset.key, asset);
      return group;
    });
    if (job !== revision) { disposeAssemblyAssets(nextAssets.values()); return; }
    if (addMissing) {
      checkpoint();
      state.parts = state.parts.filter((part) => sources.includes(part.source));
      for (let index = 0; index < list.length; index++) if (sources.includes(list[index])) {
        const existing = new Set(state.parts.filter(({ duplicate }) => !duplicate).map(({ id }) => id));
        const fresh = groups[index].filter(({ key }) => !existing.has(key));
        state.parts.push(...placement(state.parts, fresh).slice(0, assemblyPartLimit - state.parts.length));
      }
      state = normalizeAssembly({ ...state, sources });
    }
    mechanism = new Map();
    if (state.demo) mechanism.set('demo', assemblyDemoGears);
    else if (list.includes('mechanical')) mechanism.set('mechanical', structuredClone(providers.mechanical()));
    const old = assets;
    assets = nextAssets;
    if (!byId(selected)) selected = state.parts[0]?.id;
    busy = false;
    rebuild();
    disposeAssemblyAssets(old.values());
    if (firstFit || addMissing) { scene.fit(); firstFit = false; }
    if (errors.length) status(errors.join(' · '));
    else if (addMissing) status(`${entries.size} parts imported${state.parts.length === assemblyPartLimit ? ' · Assembly part limit reached' : ''}`);
    save();
  }
  function stopRuntime() {
    running = false; runtime = null; previousFrame = undefined; accumulator = 0;
    scene.choose(selected, tool, false);
  }
  function update(change) {
    if (busy) return;
    checkpoint();
    stopRuntime();
    change();
    state = normalizeAssembly(state);
    if (!byId(selected)) selected = undefined;
    rebuild(); save();
  }

  function pick(id, extend = false) {
    if (pending && id && id !== pending.a) { connect(id); return; }
    if (extend && selected && id && selected !== id) {
      target = id;
      const first = byId(selected), other = byId(id);
      scene.joint(selected, id);
      status(`${first.name} → ${other.name}. Choose a joint from the wheel or Properties.`);
      return;
    }
    pending = null; target = undefined; selected = id;
    scene.joint(); scene.choose(selected, tool, Boolean(runtime));
    paintList(); paintInspector();
  }
  function connect(b) {
    const { a, kind } = pending, axis = field('joint-axis').value;
    const joint = { id: makeId(), a, b, kind, axis };
    try {
      const next = addAssemblyJoint(state, joint);
      if (kind === 'shaft') snapAssemblyShaft(next, next.parts.find(({ id }) => id === a),
        next.parts.find(({ id }) => id === b), entries, axis);
      update(() => { state = next; });
      scene.joint(a, b);
      status(`${assemblyJointTypes[kind]} added between ${byId(a).name} and ${byId(b).name}`);
    } catch (error) { status(error.message); }
    finally { pending = null; target = undefined; }
  }
  function copyPart(offset) {
    const original = offset ? clipboard : active();
    if (!original || state.parts.length >= assemblyPartLimit) return;
    update(() => {
      const id = makeId(), position = [...original.position];
      position[0] += 12; position[2] += 12;
      state.parts.push({ ...original, id, position, duplicate: true, name: original.name + ' copy' });
      selected = id;
    });
  }
  function mountedSet(id) {
    const answered = new Set([id]), start = byId(id);
    if (start && !start.duplicate && entries.get(id)?.asset.gear) for (const part of state.parts) {
      if (part.source === start.source && !part.duplicate && entries.get(part.id)?.asset.gear) answered.add(part.id);
    }
    for (const item of answered) for (const joint of state.joints) {
      if (joint.kind === 'hinge') continue;
      if (joint.a === item) answered.add(joint.b);
      if (joint.kind !== 'shaft' && joint.b === item) answered.add(joint.a);
      if (joint.kind === 'shaft' && joint.a === item && entries.get(joint.b)?.asset.gear) {
        const output = byId(joint.b);
        if (output && !output.duplicate) for (const part of state.parts) {
          if (part.source === output.source && !part.duplicate && entries.get(part.id)?.asset.gear) answered.add(part.id);
        }
      }
    }
    return answered;
  }
  function beginDrag(id) {
    if (runtime || busy || !id) return;
    const part = byId(id);
    if (!part) return;
    checkpoint();
    drag = { id, origin: new Vector3(...part.position), inverse: partQuaternion(part).invert(), group: mountedSet(id),
      originals: new Map(state.parts.map((item) => [item.id, structuredClone(item)])) };
  }
  function applyDrag(id, position, rotation) {
    if (drag?.id !== id) return;
    moveAssemblyGroup(state, drag.group, drag.origin, position.clone().sub(drag.origin),
      rotation.clone().multiply(drag.inverse), drag.originals);
    for (const member of drag.group) if (member !== id) scene.setPose(member, byId(member));
  }
  function finishDrag() { if (drag) { state = normalizeAssembly(state); save(); drag = undefined; } }

  async function createRuntime(ticket) {
    const local = structuredClone(circuit());
    const sketch = state.demo ? { source: assemblyDemoSketch, board: avr.arduino_uno, language: 'cpp' } : providers.sketch();
    if (state.demo || state.sources.includes('ide')) {
      if (sketch?.language === 'python') throw new Error('Choose an Arduino C++ sketch in Citadela IDE to run firmware here.');
      const boards = compatibleBoards(local, sketch);
      const board = boards.find(({ id }) => id === state.controller) ?? boards[0];
      if (!board) throw new Error('Place the matching Arduino Uno R3 or ATmega328P Nano in the project circuit first.');
      if (!sketch?.source?.trim()) throw new Error('Add a C++ sketch in Citadela IDE first.');
      const signature = sketchSignature(sketch.source), cached = state.firmware;
      let hex = cached?.signature === signature && cached.board === sketch.board ? cached.hex
        : board.firmware?.source === sketch.source ? board.firmware?.hex : undefined;
      if (!hex) {
        if (!providers.compile) throw new Error('Compile this sketch in the desktop app and save the CI2E project to carry its firmware.');
        status(`Compiling ${board.id} firmware…`);
        hex = (await providers.compile(sketch.board, sketch.source)).hex;
      }
      const firmware = normalizeUnoFirmware({ hex });
      if (!firmware) throw new Error('The Arduino compiler did not return valid ATmega328P firmware.');
      if (ticket !== revision) return null;
      state.firmware = { hex: firmware.hex, board: sketch.board, signature, target: board.id };
      board.firmware = firmware;
      save();
    }
    for (const [id, override] of inputs) {
      const part = local.components.find((item) => item.id === id);
      if (part) part.params[override.key] = override.value;
    }
    return createAssemblySimulation(state, entries, local, mechanism);
  }
  function frame(now) {
    if (!runtime || !running || !visible) { previousFrame = undefined; return false; }
    if (previousFrame !== undefined) accumulator = Math.min(.09, accumulator + (now - previousFrame) / 1000 * state.speed);
    previousFrame = now;
    const started = performance.now();
    let steps = 0;
    try {
      while (accumulator >= assemblyStep && steps < 5 && performance.now() - started < 12) {
        runtime.step(); accumulator -= assemblyStep; steps++;
      }
      if (steps) scene.update(runtime);
    } catch (error) {
      pause(); status('Simulation paused: ' + error.message);
      return false;
    }
    if (now > readFrame + 110) { refreshReadings(); readFrame = now; }
    return true;
  }
  function pause() { running = false; previousFrame = undefined; accumulator = 0; paintInspector(); }
  async function run(single = false) {
    if (running) { pause(); status('Paused'); return; }
    if (!entries.size || busy) return;
    try {
      if (!runtime) {
        const ticket = revision;
        busy = true; paintInspector();
        const prepared = await createRuntime(ticket);
        if (ticket !== revision) return;
        runtime = prepared;
      }
      if (single) { runtime.step(); scene.update(runtime); }
      else running = visible;
      scene.choose(selected, tool, true);
      const warnings = [...runtime.diagnostics, ...runtime.warnings].slice(0, 3);
      status(warnings.length ? warnings.join(' · ') : single ? 'Advanced one simulation step' : 'Simulation running');
      scene.invalidate();
    } catch (error) {
      status(error.message.replace(/^Error invoking remote method .*?: Error: /, ''));
    } finally { busy = false; paintInspector(); }
  }
  function load(data) {
    pending = null; selected = undefined; target = undefined; inputs.clear(); clipboard = null;
    stopRuntime();
    state = normalizeAssembly(data);
    undo.length = redo.length = 0;
    firstFit = true; busy = true;
    paintSourceChecks(); paintInspector();
    loading = populate(state.sources).catch((error) => { busy = false; paintInspector(); status(error.message); });
  }
  async function demo() {
    if (state.parts.length || busy) return;
    checkpoint();
    state = normalizeAssembly({ demo: true });
    for (const asset of rememberAssets(assemblyDemoAssets())) assets.set(asset.key, asset);
    state.parts = [...assets.values()].filter(({ source }) => source === 'demo').map((asset) => instantiate(asset));
    mechanism.set('demo', assemblyDemoGears);
    rebuild();
    for (const [from, to] of [['Motor', 'input'], ['output', 'impeller']]) {
      const a = byId(assemblyPartKey('demo', from)), b = byId(assemblyPartKey('demo', to));
      snapAssemblyShaft(state, a, b, entries, 'Y');
      state.joints.push({ id: makeId(), a: a.id, b: b.id, kind: 'shaft', axis: 'Y', reverse: false });
    }
    selected = assemblyPartKey('demo', 'Motor');
    rebuild(); scene.fit(); save(); paintSourceChecks();
    status('Arduino drive example loaded. Run it and use Run switch under Live inputs.');
  }
  function timeline(command) {
    const from = command === 'undo' ? undo : redo, to = command === 'undo' ? redo : undo;
    if (!from.length) return;
    to.push(structuredClone(state));
    stopRuntime(); state = from.pop(); pending = null;
    if (!byId(selected)) selected = undefined;
    paintSourceChecks(); rebuild(); save();
    if (state.parts.some((part) => !assets.has(assemblyPartKey(part.source, part.ref)))) void populate(state.sources);
  }
  async function perform(id) {
    if (!id) return;
    if (id === 'wheel') { wheel.open(); return; }
    if (id === 'fit') { scene.fit(); return; }
    if (id === 'run' || id === 'step') { await run(id === 'step'); return; }
    if (busy) return;
    if (['translate', 'rotate', 'select'].includes(id)) {
      if (runtime) { stopRuntime(); rebuild(); }
      tool = id; scene.choose(selected, tool, false); paintInspector(); return;
    }
    if (id === 'reset') { stopRuntime(); rebuild(); status('Reset to the assembled pose'); return; }
    if (id === 'import') {
      if (state.demo && state.parts.length) { status('Use Clear example before importing project sources.'); return; }
      stopRuntime(); state.demo = false; busy = true; paintInspector();
      const choices = Object.keys(assemblySources).filter((key) => sourceForm.elements[key].checked);
      status('Collecting parts from the project…');
      try { await populate(choices, true); } catch (error) { busy = false; paintInspector(); status(error.message); }
      return;
    }
    if (id === 'demo') { await demo(); return; }
    if (id === 'clear-demo') {
      update(() => { state = normalizeAssembly(null); selected = undefined; });
      paintSourceChecks(); status('Example cleared. Use Undo to restore it.'); return;
    }
    if (id === 'undo' || id === 'redo') { timeline(id); return; }
    if (id === 'paste') { copyPart(true); return; }
    const part = active();
    if (!part) return;
    if (Object.hasOwn(assemblyJointTypes, id)) {
      if (!entries.has(selected)) return;
      pending = { a: selected, kind: id };
      if (target) connect(target);
      else status(`${assemblyJointTypes[id]}: select the second part in the scene or parts list.`);
      return;
    }
    if (id === 'copy') { clipboard = structuredClone(part); status(`${part.name} copied`); return; }
    if (id === 'duplicate') { copyPart(false); return; }
    if (id === 'anchor' || id === 'transparent') {
      const key = id === 'anchor' ? 'anchored' : 'transparent';
      update(() => { part[key] = !part[key]; }); return;
    }
    if (id === 'delete' || id === 'detach') update(() => {
      state.joints = state.joints.filter(({ a, b }) => a !== part.id && b !== part.id);
      if (id === 'delete') state.parts = state.parts.filter(({ id }) => id !== part.id);
      scene.joint();
    });
  }

  scene = createAssemblyScene(view, { frame, pick,
    wheel(event, id) { if (id && id !== selected && id !== target && !pending) pick(id); wheel.open(event); },
    dragStart: beginDrag, drag: applyDrag, dragEnd: finishDrag,
  });
  const invoke = (id) => { void perform(id).catch((error) => status(error.message)); };
  wheel = installAssemblyWheel(panel, scene.canvas, invoke, (id) => {
    if (id === 'paste') return Boolean(clipboard);
    if (id === 'undo' || id === 'redo') return Boolean((id === 'undo' ? undo : redo).length);
    if (['run', 'fit', 'edit', 'back'].includes(id)) return true;
    return Boolean(active());
  });
  panel.addEventListener('click', (event) => invoke(event.target.closest('[data-assembly]')?.dataset.assembly));
  panel.addEventListener('change', (event) => {
    const { name, value, valueAsNumber, checked } = event.target;
    if (name === 'speed') { state.speed = assemblyNumber(valueAsNumber, .25, 2, 1); save(); return; }
    if (name === 'brake' || name === 'gravity') { save(); return; }
    if (name === 'controller') update(() => { state.controller = value; });
    else if (name === 'floor') update(() => { state.floor = checked; });
    else if (active() && ['collider', 'mass', 'friction'].includes(name)) update(() => {
      active()[name] = name === 'collider' ? value : valueAsNumber;
    });
  });
  panel.addEventListener('input', ({ target: { name, valueAsNumber } }) => {
    if (name === 'brake' && active()) {
      const amount = assemblyNumber(valueAsNumber, 0, 1, 0);
      active().brake = amount; runtime?.brake(selected, amount);
    }
    if (name === 'gravity') {
      state.gravity = assemblyNumber(valueAsNumber, 0, 30, 9.81);
      runtime?.gravity(state.gravity);
    }
  });
  find('.assembly-find input').addEventListener('input', paintList);
  scene.canvas.addEventListener('keydown', (event) => {
    const key = event.key.toLowerCase(), control = event.ctrlKey || event.metaKey;
    if (key === 'escape') {
      pending = null; target = undefined; wheel.close(); scene.joint(); status('Selection tool ready'); return;
    }
    const selectedAction = control ? ({ c: 'copy', v: 'paste', d: 'duplicate', z: event.shiftKey ? 'redo' : 'undo', y: 'redo' })[key]
      : ({ m: 'wheel', t: 'translate', r: 'rotate', f: 'fit', delete: 'delete', ' ': 'run' })[key];
    if (selectedAction) { event.preventDefault(); event.stopPropagation(); invoke(selectedAction); }
  });
  return {
    snapshot: () => structuredClone(state), load,
    async capture() { await loading; return scene.capture(); },
    show() { visible = true; scene.show(); refreshReadings(); },
    hide() { visible = false; pause(); scene.hide(); wheel.close(); },
  };
}
