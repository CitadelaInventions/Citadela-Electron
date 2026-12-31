import QRCode from 'qrcode';
import './workbenchPhone.css';
import { planningStatuses, reminderStamp } from './planningModel.js';

const views = [['planning', 'Planning'], ['documentation', 'Documentation'], ['assembly', '3D Assembly Core'], ['schematic', 'Schematic'], ['preview', '3D Physics'],
  ['pcb', 'PCB'], ['ide', 'Citadela IDE'], ['engineering', 'Engineering'], ['mechanical', 'Mechanical'], ['model', '3D Modeling'],
  ['aero', 'Aerodynamics'], ['liquidity', 'Liquidity'], ['heat', 'Heat dissipation'], ['designer', 'CNC Designer'], ['cnc', 'CNC Machine'], ['optical', 'Optical Inspection'],
  ['plotter', 'Plotter Scribble'], ['project', 'Project'], ['browser', 'Browser']];
const surfaces = {
  planning: ['#planningViewport .planning-canvas', true], schematic: ['#schematicViewport svg', true], preview: ['#viewport canvas', true],
  pcb: ['#pcb3dViewport:not([hidden]) canvas, #pcbViewport svg', true], engineering: ['#engineeringViewport .engineering-stage', true],
  mechanical: ['#mechanicalViewport .gear-3d-host:not([hidden]) canvas, #mechanicalViewport svg.studio-canvas', true],
  model: ['#modelViewport canvas.studio-canvas', true], aero: ['#aeroViewport canvas.studio-canvas', true],
  assembly: ['#assemblyViewport .assembly-view canvas', true],
  liquidity: ['#liquidityViewport canvas.lab-canvas', true], heat: ['#heatViewport canvas.lab-canvas', true],
  designer: ['#cncDesignPerspective:not([hidden]) canvas, #cncDesignPlan:not([hidden])', true],
  cnc: ['#cncViewport', false], optical: ['#opticalPlan', false], plotter: ['#plotterViewport .plotter-paper', true],
  documentation: ['#documentationViewport', true], project: ['#projectViewport .project-preview-scroll', false],
  browser: ['#browserViewport .browser-page', false], ide: ['#ideViewport', false],
};
const controls = {
  planning: [['#planningViewport [data-plan="fit"]', 'Fit plan'], ['#planningViewport [data-plan="connect"]', 'Connect blocks'],
    ['#planningViewport [data-plan="undo"]', 'Undo'], ['#planningViewport [data-plan="redo"]', 'Redo']],
  documentation: [['#documentationViewport [data-doc="add"]', 'Add block'], ['#documentationViewport [aria-label="Document name"]', 'Document name'],
    ['#documentationViewport .doc-properties input[name=title]', 'Block title'], ['#documentationViewport .doc-properties textarea[name=text]', 'Block text'],
    ['#documentationViewport .doc-properties input[name=url]', 'Website address'], ['#documentationViewport .doc-properties input[name=width]', 'Picture width']],
  schematic: [['#undoButton', 'Undo'], ['#redoButton', 'Redo'], ['#rotateButton', 'Rotate'], ['#resetView', 'Fit circuit'],
    ['#paletteSearch', 'Find part']],
  preview: [['#toggleSimulation', 'Pause or resume'], ['#timeScale', 'Time scale'], ['#resetView', 'Fit circuit'], ['#inspectElectrons', 'Inspect electrons']],
  pcb: [['#pcbView2d', '2D board'], ['#pcbView3d', '3D board'], ['#pcbFitToParts', 'Fit to parts'],
    ['#pcbFitView', 'Fit view'], ['#pcbAutoRouteAll', 'Auto route all'], ['#pcbPlaceTool', 'Place item'], ['#pcbWorkspaceGrid', 'Grid']],
  ide: [['#ideSketchTab', 'Sketch'], ['#ideSimulationTab', 'Simulation'], ['#ideLanguage', 'Language'], ['#ideCompile', 'Verify sketch'],
    ['#ideRunPause', 'Pause or resume simulation']],
  engineering: [['#engineeringViewport [data-eng=view]', 'Toggle 2D or 3D'], ['#engineeringViewport [data-eng=draw]', 'Draw sketch'],
    ['#engineeringViewport [data-eng=extrude]', 'Extrude'], ['#engineeringViewport [data-eng=undo]', 'Undo']],
  mechanical: [['#mechanicalViewport [data-action=view]', 'Toggle 2D or 3D'], ['#mechanicalViewport [data-action=add]', 'Add gear'],
    ['#mechanicalViewport [name=teeth]', 'Teeth'], ['#mechanicalViewport [name=module]', 'Module'],
    ['#mechanicalViewport [name=overlay]', 'Stress overlay'], ['#mechanicalViewport [name=stress-only]', 'Transparent gear']],
  model: [['#modelViewport [data-model=catalog]', 'Shape catalog'], ['#modelViewport [data-model=translate]', 'Move'],
    ['#modelViewport [data-model=scale]', 'Resize'], ['#modelViewport [data-model=rotate]', 'Rotate'],
    ['#modelViewport [data-model=sculpt]', 'Sculpt'], ['#modelViewport [name=sculpt-tool]', 'Sculpt tool'],
    ['#modelViewport [name=sculpt-radius]', 'Brush radius'], ['#modelViewport [name=sculpt-strength]', 'Strength'],
    ['#modelViewport [data-model=sculpt-apply]', 'Apply sculpt'], ['#modelViewport [data-model=sculpt-cancel]', 'Clear sculpt preview']],
  aero: [['#aeroViewport [data-wind]', 'Pause or resume'], ['#aeroViewport [name=speed]', 'Air speed'],
    ['#aeroViewport [name=humidity]', 'Humidity'], ['#aeroViewport [name=tracers]', 'Particles'], ['#aeroViewport [data-wind-sample]', 'Record paths']],
  assembly: [['#assemblyViewport [data-assembly=run]', 'Run or pause'], ['#assemblyViewport [data-assembly=step]', 'Step'],
    ['#assemblyViewport [data-assembly=reset]', 'Reset machine'], ['#assemblyViewport [data-assembly=fit]', 'Fit assembly'],
    ['#assemblyViewport [name=gravity]', 'Gravity'], ['#assemblyViewport [name=brake]', 'Brake']],
  liquidity: [['#liquidityViewport [name=mode]', 'Mode'], ['#liquidityViewport [name=model]', 'Model'], ['#liquidityViewport [name=level]', 'Water level'],
    ['#liquidityViewport [name=inlet]', 'Inlet speed'], ['#liquidityViewport [name=particles]', 'Inlet particles'],
    ['#liquidityViewport [name=yaw]', 'Yaw'], ['#liquidityViewport [name=pitch]', 'Pitch'],
    ['#liquidityViewport [data-lab=pause]', 'Pause or resume'], ['#liquidityViewport [data-lab=disturb]', 'Make a ripple']],
  heat: [['#heatViewport [name=model]', 'Model'], ['#heatViewport [name=material]', 'Material'], ['#heatViewport [name=ambient]', 'Ambient temperature'],
    ['#heatViewport [name=pressure]', 'Pressure (kPa)'], ['#heatViewport [name=power]', 'Power (W)'], ['#heatViewport [data-lab=pause]', 'Pause or resume']],
  designer: [['#cncDesign2D', '2D design'], ['#cncDesign3D', '3D design'], ['#cncDesignShape', 'Place shape'], ['#cncDesignText', 'Place text'],
    ['#cncDesignPreview', 'Preview toolpath']],
  cnc: [['#cncSimulationTab', 'Simulation'], ['#cncMachineTab', 'Machine'], ['#cncSimulate', 'Preview simulation']],
  optical: [['#opticalCameraToggle', 'Camera'], ['#opticalDetectEdges', 'Detect board'], ['#opticalAcceptEdges', 'Use outline']],
  plotter: [['#plotterViewport [data-plot=pen]', 'Pen'], ['#plotterViewport [data-plot=line]', 'Line'], ['#plotterViewport [data-plot=erase]', 'Erase'],
    ['#plotterViewport [data-plot=undo]', 'Undo'], ['#plotterViewport [data-plot=fit]', 'Fit artwork'], ['#plotterViewport [data-plot=preview]', 'Preview in CNC'],
    ['#plotterViewport [name=lettering]', 'Lettering'], ['#plotterViewport [data-plot=letter]', 'Place lettering']],
  project: [],
  browser: [['#browserViewport [data-browser=back]', 'Back'], ['#browserViewport [data-browser=forward]', 'Forward'],
    ['#browserViewport [data-browser=reload]', 'Reload'], ['#browserTab', 'New browser tab']],
};
const visible = (el) => el && el.getClientRects().length && !el.closest('[hidden],[inert]') && getComputedStyle(el).visibility === 'visible';
const escapeWifi = (text) => text.replace(/[\\;,:"]/g, '\\$&');
const clamp = (n, low, high) => Math.min(high, Math.max(low, n));

export function installWorkbenchPhone({ activeView, switchView, getPlanning, getSketch, setSketch, placeShape, addPhoto }) {
  const api = window.workbenchPhone;
  const toggle = document.getElementById('phoneAccessButton'), motion = document.getElementById('phoneMotionButton');
  if (!api || !toggle) return;
  const dialog = document.createElement('dialog');
  dialog.className = 'workspace-modal workbench-phone';
  dialog.setAttribute('aria-label', 'Phone Access');
  dialog.innerHTML = `<header><h2>Phone Access</h2><button class="pcb-tool" type="button" data-phone="close">Close</button></header>
    <p>Pair over a private Wi-Fi network. The desktop and phone stay on the same project.</p>
    <section class="workbench-phone-cards"><article><h3>1 · Join Wi-Fi</h3><form id="phoneWifiForm">
    <label>Network name <input name="ssid" autocomplete="off" maxlength="32" required></label>
    <label>Network security <select name="security"><option value="WPA">WPA / WPA2</option><option value="nopass">Open network</option></select></label>
    <label>Password <input name="password" type="password" autocomplete="new-password" maxlength="63"></label>
    <button class="pcb-tool">Make Wi-Fi QR</button></form>
    <img id="phoneWifiQr" alt="Wi-Fi join QR" hidden></article>
    <article><h3>2 · Open Citadela on your phone</h3>
    <label>PC network address <select id="phoneAdapter"></select></label>
    <div class="studio-actions"><button class="pcb-tool pcb-route-tool" data-phone="start">Start Phone Access</button>
    <button class="pcb-tool" data-phone="stop" hidden>Stop</button><button class="pcb-tool" data-phone="rotate" hidden>New pairing QR</button></div>
    <img id="phonePairQr" alt="Citadela phone pairing QR" hidden><label id="phoneUrlRow" hidden>Pairing link<input readonly aria-label="Phone pairing link"></label>
    <small>Access ends when you stop sharing or close Citadela. Use the desktop CNC tab to enable motion separately.</small></article></section>
    <output role="status"></output>`;
  document.body.append(dialog);
  const find = (selector) => dialog.querySelector(selector);
  const report = (message) => { find('output').textContent = message; };
  let running = false, details, surface, commands = new Map(), interval, latest = '', pairUrl, polling = false, lastView;
  const qr = (text) => QRCode.toDataURL(text, { width: 180, margin: 2, color: { dark: '#15493f', light: '#ffffff' } });
  function modalBlocked() { return Boolean(document.querySelector('dialog[open]') || document.body.classList.contains('on-launch')); }
  function renderDetails(data) {
    details = data; running = Boolean(data.url);
    const adapter = find('#phoneAdapter');
    const before = adapter.value;
    adapter.replaceChildren(...data.interfaces.map(({ name, address }) => new Option(`${name} · ${address}`, address)));
    if (data.interfaces.some(({ address }) => address === before)) adapter.value = before;
    adapter.disabled = running;
    find('[data-phone=start]').hidden = running;
    for (const name of ['stop', 'rotate']) find(`[data-phone=${name}]`).hidden = !running;
    find('#phoneUrlRow').hidden = !running;
    find('#phoneUrlRow input').value = data.url || '';
    toggle.setAttribute('aria-pressed', String(running));
    toggle.textContent = data.paired ? 'Phone connected' : 'Phone Access';
    motion.hidden = !running || !data.paired;
    motion.textContent = data.motion ? 'Disarm phone motion' : 'Enable phone motion';
    if (pairUrl !== data.url) {
      pairUrl = data.url;
      const picture = find('#phonePairQr');
      picture.hidden = !running;
      if (running) void qr(data.url).then((src) => { if (pairUrl === data.url) picture.src = src; });
      else picture.removeAttribute('src');
    }
    if (!running) { clearInterval(interval); interval = undefined; }
    else interval ??= setInterval(sync, 140);
    if (running) sync();
  }
  function viewport(view) {
    const [selector] = surfaces[view] ?? [];
    if (!selector) return null;
    return [...document.querySelectorAll(selector)].find(visible) ?? null;
  }
  function captureRegion(target) {
    if (!target || modalBlocked()) return null;
    const box = target.getBoundingClientRect(), x = Math.max(0, Math.ceil(box.left)), y = Math.max(0, Math.ceil(box.top));
    const right = Math.min(innerWidth, Math.floor(box.right)), bottom = Math.min(innerHeight, Math.floor(box.bottom));
    return right - x > 4 && bottom - y > 4 ? { x, y, width: right - x, height: bottom - y } : null;
  }
  function list(view, available) {
    commands = new Map();
    if (!available) return [];
    const result = (controls[view] ?? []).flatMap(([selector, label], index) => {
      const field = [...document.querySelectorAll(selector)].find(visible);
      if (!field) return [];
      const id = String(index), type = field instanceof HTMLButtonElement ? 'button' :
        field instanceof HTMLSelectElement ? 'select' : field instanceof HTMLTextAreaElement ? 'textarea' : field.type;
      if (!['button', 'select', 'number', 'range', 'text', 'search', 'checkbox', 'url', 'textarea'].includes(type)) return [];
      commands.set(id, { field, type });
      return [{ id, type, label, disabled: field.disabled, value: type === 'checkbox' ? field.checked : field.value,
        ...(type === 'select' && { options: [...field.options].slice(0, 100).map((option) => [option.value, option.textContent]) }),
        min: field.min || undefined, max: field.max || undefined, step: field.step || undefined }];
    });
    if (view === 'ide') result.push({ id: 'sketch', type: 'textarea', label: 'Sketch source', value: getSketch().slice(0, 24_000) });
    if (view === 'browser') result.push({ id: 'open-url', type: 'text', label: 'Open website' });
    if (view === 'model') result.push({ id: 'primitive', type: 'select', label: 'Quick shape', value: '',
      options: [['', 'Choose a shape'], ['Box', 'Box'], ['Sphere', 'Sphere'], ['Cylinder', 'Cylinder']] });
    if (view === 'project') result.push({ id: 'preview-previous', type: 'button', label: 'Previous preview' },
      { id: 'preview-next', type: 'button', label: 'Next preview' });
    return result;
  }
  let lastPoll = 0, lastCnc = 0;
  function sync(force = false) {
    if (!running) return;
    const view = activeView(), blocked = modalBlocked(), target = viewport(view);
    surface = captureRegion(target);
    const date = Date.now(), changed = view !== lastView;
    lastView = view;
    const state = { view, title: new Map(views).get(view) ?? view, views, blocked,
      preview: Boolean(surface && !blocked),
      canDraw: Boolean(surface && !blocked && surfaces[view]?.[1]), controls: list(view, !blocked) };
    if (view === 'planning') state.tasks = getPlanning()?.snapshot().blocks.filter(({ kind }) => ['task', 'note'].includes(kind)).map(
      ({ id, title, notes, status, deadline, reminderAt, reminder, notice }) => ({ id, title, notes, status, deadline, reminderAt, reminder, notice }));
    if (view === 'cnc') state.clearance = Number(document.getElementById('cncJogClearance')?.value || 2) +
      Number(document.getElementById('cncSurfaceZ')?.value || 0);
    const key = JSON.stringify([state, surface]);
    if (force || key !== latest || view === 'cnc' && date - lastCnc > 450) {
      latest = key; if (view === 'cnc') lastCnc = date;
      api.state(state, surface);
    }
    if (!polling && (changed || date - lastPoll > 1800)) {
      lastPoll = date; polling = true;
      void api.control('status').then((next) => {
        polling = false;
        if (next.paired !== details?.paired || next.motion !== details?.motion || next.url !== details?.url || changed) renderDetails(next);
      }).catch(() => { polling = false; });
    }
  }
  toggle.hidden = false;
  toggle.addEventListener('click', async () => {
    try { renderDetails(await api.control('status')); dialog.showModal(); sync(true); }
    catch (error) { toggle.title = error.message; }
  });
  dialog.addEventListener('close', () => {
    find('#phoneWifiForm input[name=password]').value = '';
    const image = find('#phoneWifiQr');
    image.removeAttribute('src'); image.hidden = true;
    sync(true);
  });
  motion.addEventListener('click', async () => {
    if (!details?.motion && !window.confirm('Enable phone jogging and homing for two minutes? Stay at the machine with a clear view of its travel and the stop control.')) return;
    if (!details?.motion && activeView() !== 'cnc') { switchView('cnc'); sync(true); }
    try { renderDetails(await api.control(details?.motion ? 'disarm' : 'arm')); }
    catch (error) { document.getElementById('statusText')?.replaceChildren(error.message); window.alert(error.message.replace(/^Error invoking remote method .*?: Error: /, '')); }
  });
  find('#phoneWifiForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const fields = event.currentTarget.elements;
    const type = fields.security.value, ssid = fields.ssid.value.trim(), password = fields.password.value;
    if (!ssid || type === 'WPA' && password.length < 8) { report('Enter a Wi-Fi name and its password, or choose Open network.'); return; }
    try {
      const image = find('#phoneWifiQr');
      image.src = await qr(`WIFI:T:${type};S:${escapeWifi(ssid)};${type === 'nopass' ? '' : `P:${escapeWifi(password)};`};`);
      image.hidden = false; report('Scan the Wi-Fi QR first, then scan the pairing QR.');
    } catch (error) { report(error.message); }
  });
  dialog.addEventListener('click', async (event) => {
    const action = event.target.dataset.phone;
    if (!action) return;
    if (action === 'close') { dialog.close(); return; }
    try {
      renderDetails(await api.control(action, find('#phoneAdapter').value));
      report(action === 'stop' ? 'Phone access stopped.' : 'Scan the pairing QR, then close this window.');
    } catch (error) { report(error.message.replace(/^Error invoking remote method .*?: Error: /, '')); }
  });
  function edit(field, type, value) {
    if (!visible(field) || field.disabled) throw new Error('This control is unavailable.');
    if (type === 'button') { field.click(); return; }
    if (type === 'checkbox') {
      if (typeof value !== 'boolean') throw new Error('Invalid toggle.');
      if (field.checked !== value) field.click();
      return;
    }
    if (typeof value !== 'string' || value.length > (field.maxLength > 0 ? field.maxLength : 4000)) throw new Error('Invalid field value.');
    if (type === 'select' && ![...field.options].some((option) => option.value === value && !option.disabled)) return;
    const previous = field.value;
    field.value = value;
    if (!field.checkValidity()) { field.value = previous; throw new Error('Value outside this field’s range.'); }
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
  }
  api.onCommand(async (id, command) => {
    let result = {};
    try {
      const view = activeView(), { action, data } = command ?? {};
      if (!running || modalBlocked() || command?.view !== view) throw new Error('The active workspace changed. Try again.');
      if (action === 'workspace') {
        if (!views.some(([key]) => key === data?.view)) throw new Error('Unknown workspace.');
        if (data.view === 'browser' && !document.querySelector('#browserWorkbenchTabs button')) document.getElementById('browserTab').click();
        else switchView(data.view);
      } else if (action === 'photo' && view === 'documentation') {
        if (!(data instanceof Uint8Array) || data.byteLength < 16 || data.byteLength > 4_000_000) throw new Error('Invalid phone photo.');
        await addPhoto(new Blob([data], { type: 'image/jpeg' }));
      } else if (action === 'control') {
        if (view === 'ide' && data.id === 'sketch') {
          if (typeof data.value !== 'string' || data.value.length > 24000 || getSketch().length > 24000) throw new Error('Use the desktop editor for sketches over 24,000 characters.');
          setSketch(data.value);
        } else if (view === 'browser' && data.id === 'open-url') {
          const field = document.querySelector('#browserViewport [name=address]');
          if (typeof data.value !== 'string' || data.value.length > 4096) throw new Error('Invalid website address.');
          field.value = data.value; field.form.requestSubmit();
        } else if (view === 'model' && data.id === 'primitive') {
          if (data.value) await placeShape(data.value);
        } else if (view === 'project' && ['preview-previous', 'preview-next'].includes(data.id)) {
          const target = viewport(view);
          target?.scrollBy({ top: target.clientHeight * (data.id === 'preview-next' ? .8 : -.8), behavior: 'smooth' });
        } else {
          const control = commands.get(data?.id);
          if (!control) throw new Error('This control is no longer available.');
          edit(control.field, control.type, data.value);
        }
      } else if (view === 'planning' && ['plan-new', 'plan-edit'].includes(action)) {
        const title = typeof data.title === 'string' ? data.title.trim().slice(0, 120) : '';
        if (!title) throw new Error('Enter a task title.');
        const studio = getPlanning();
        if (action === 'plan-new') studio.remote('new', { title });
        else studio.remote('edit', { id: data.id, changes: { title, notes: String(data.notes || '').slice(0, 4000),
          status: Object.hasOwn(planningStatuses, data.status) ? data.status : 'todo',
          notice: String(data.notice || '').slice(0, 240), reminder: Boolean(data.reminder), deadline: reminderStamp(data.deadline),
          reminderAt: reminderStamp(data.reminderAt) } });
      } else if (action === 'pointer') {
        const target = viewport(view), area = captureRegion(target);
        if (!area || !surface || !surfaces[view]?.[1] || ![data.x, data.y].every((n) => Number.isFinite(n) && n >= 0 && n <= 1)) {
          throw new Error('The desktop canvas has changed.');
        }
        const x = clamp(area.x + Math.floor(data.x * area.width), area.x, area.x + area.width - 1);
        const y = clamp(area.y + Math.floor(data.y * area.height), area.y, area.y + area.height - 1);
        if (data.phase !== 'cancel' && !target.contains(document.elementFromPoint(x, y))) {
          await api.pointer({ view, phase: 'cancel', x, y }); return;
        }
        await api.pointer({ view, phase: data.phase, x, y, button: data.button });
      } else throw new Error('This action is unavailable.');
    } catch (error) { result = { error: error.message.replace(/^Error invoking remote method .*?: Error: /, '') }; }
    finally { api.response(id, result); sync(true); }
  });
  return { sync };
}
