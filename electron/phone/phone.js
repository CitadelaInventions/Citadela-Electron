const id = (name) => document.getElementById(name);
const workbench = id('workbench'), screen = id('screen'), photo = screen.querySelector('img'), workspace = id('workspaces');
const controlPanel = id('controls'), planner = id('planner'), machine = id('machine'), touch = id('touch-mode');
const portrait = matchMedia('(orientation: portrait)');
let current, events, signature = {}, viewKey, frameLoop, pointer, move, sending = Promise.resolve(), touchButton = 'left';
let lastFrame, imageObject, movePending = false;
function status(value) { id('status').textContent = value; }
function button(name, action, disabled = false) {
  const element = document.createElement('button');
  element.type = 'button'; element.textContent = name; element.disabled = disabled;
  element.addEventListener('click', action);
  return element;
}
async function post(route, data) {
  const response = await fetch(route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Phone command failed.');
  return result;
}
function action(action, data = {}, report = true) {
  return post('/action', { view: current?.view, action, data }).then(() => { if (report) status('Connected'); })
    .catch((error) => { status(error.message); throw error; });
}
const tryAction = (...args) => { void action(...args).catch(() => {}); };
function renderControls(controls) {
  const code = JSON.stringify(controls);
  if (code === signature.controls) return;
  if (controlPanel.contains(document.activeElement) && document.activeElement.matches('select,input,textarea')) return;
  signature.controls = code;
  controlPanel.replaceChildren(...controls.map(({ id, type, label, value, options, min, max, step, disabled }) => {
    if (type === 'button') return button(label, () => tryAction('control', { id }), disabled);
    const box = document.createElement('label'), field = document.createElement(type === 'select' ? 'select' : type === 'textarea' ? 'textarea' : 'input');
    box.textContent = label;
    if (type === 'select') for (const [value, name] of options ?? []) field.add(new Option(name, value));
    if (field.tagName === 'INPUT') {
      field.type = type;
      if (min != null) field.min = min;
      if (max != null) field.max = max;
      if (step != null) field.step = step;
    }
    if (type === 'checkbox') field.checked = value;
    else field.value = value ?? '';
    field.disabled = disabled;
    field.addEventListener('change', () => tryAction('control', { id, value: type === 'checkbox' ? field.checked : field.value }));
    box.append(field); return box;
  }));
}
function localTime(stamp) {
  const date = new Date(stamp || NaN);
  return Number.isFinite(date.valueOf()) ? new Date(date - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '';
}
function entry(name, type, value, field) {
  const label = document.createElement('label'), input = document.createElement(type === 'memo' ? 'textarea' : 'input');
  label.textContent = name; input.name = field;
  if (type !== 'memo') input.type = type;
  if (type === 'checkbox') input.checked = value;
  else input.value = value || '';
  label.append(input); return label;
}
function renderPlanner(tasks) {
  const code = JSON.stringify(tasks);
  if (code === signature.tasks || planner.contains(document.activeElement)) return;
  signature.tasks = code;
  const expanded = new Set([...planner.querySelectorAll('details[open]')].map((node) => node.dataset.task));
  planner.replaceChildren();
  const add = document.createElement('form');
  add.append(entry('New task', 'text', '', 'title'), button('Add task', async () => {
    const title = add.elements.title.value.trim();
    if (title) { try { await action('plan-new', { title }); add.elements.title.value = ''; document.activeElement?.blur(); } catch {} }
  }));
  add.addEventListener('submit', (event) => { event.preventDefault(); add.querySelector('button').click(); });
  planner.append(add);
  for (const task of tasks) {
    const row = document.createElement('details'), summary = document.createElement('summary'), form = document.createElement('form');
    summary.textContent = task.title;
    summary.classList.toggle('status-done', task.status === 'done'); row.dataset.task = task.id; row.open = expanded.has(task.id);
    const select = document.createElement('select'), label = document.createElement('label');
    select.name = 'status';
    for (const [key, name] of [['todo', 'Not started'], ['pending', 'Pending'], ['done', 'Completed']]) select.add(new Option(name, key));
    select.value = task.status; label.textContent = 'Status'; label.append(select);
    form.append(entry('Title', 'text', task.title, 'title'), label, entry('Notes', 'memo', task.notes, 'notes'),
      entry('Deadline', 'datetime-local', localTime(task.deadline), 'deadline'), entry('Windows notification', 'checkbox', task.reminder, 'reminder'),
      entry('Reminder time', 'datetime-local', localTime(task.reminderAt), 'reminderAt'), entry('Notification message', 'memo', task.notice, 'notice'));
    const refresh = button('Save task', async () => {
      const { title, notes, status, deadline, reminder, reminderAt, notice } = form.elements;
      const iso = (node) => node.value ? new Date(node.value).toISOString() : '';
      try {
        await action('plan-edit', { id: task.id, title: title.value, notes: notes.value, status: status.value,
          deadline: iso(deadline), reminder: reminder.checked, reminderAt: iso(reminderAt), notice: notice.value });
        refresh.blur();
      } catch {}
    });
    form.append(refresh); row.append(summary, form); planner.append(row);
  }
}
function renderMachine(info) {
  if (!info) return;
  if (!machine.childElementCount) {
    machine.append(Object.assign(document.createElement('output'), { id: 'machine-status' }));
    const step = document.createElement('select'), label = document.createElement('label');
    step.id = 'jog-step'; label.textContent = 'XY jog step'; label.append(step);
    for (const value of [.1, .25, .5, 1, 5]) step.add(new Option(value + ' mm', value));
    step.value = '1';
    const jog = document.createElement('div'); jog.className = 'jog-buttons';
    for (const [name, axis, direction] of [['X−', 'x', -1], ['Y+', 'y', 1], ['X+', 'x', 1],
      ['Z−', 'z', -1], ['Y−', 'y', -1], ['Z+', 'z', 1]]) {
      const control = button(name, () => tryAction('cnc-motion', { action: 'jog', axis, direction, step: axis === 'z' ? .1 : Number(step.value) }));
      control.dataset.jog = ''; jog.append(control);
    }
    const home = button('Home machine', () => {
      if (confirm('Home the machine now? Check that its travel is clear.')) tryAction('cnc-motion', { action: 'home', confirm: true });
    });
    home.id = 'phone-home';
    const cancel = button('Cancel jog and disarm', () => tryAction('cnc-motion', { action: 'cancel-jog' }));
    cancel.className = 'danger';
    machine.append(label, jog, home, cancel);
  }
  const pose = info.work && ['x', 'y', 'z'].map((axis) => axis.toUpperCase() + ' ' + info.work[axis]?.toFixed(2)).join('  ');
  id('machine-status').textContent = [info.state, pose, info.armed ? 'Phone motion enabled' : 'Enable phone motion on the desktop'].filter(Boolean).join(' · ');
  id('phone-home').disabled = !info.armed;
  for (const control of machine.querySelectorAll('[data-jog]')) control.disabled = !info.armed || !info.homed || info.state !== 'Idle';
}
function apply(state) {
  if (!state?.view) return;
  const changedView = viewKey !== state.view;
  if (changedView) {
    pointer = undefined; move = undefined; viewKey = state.view; signature = {};
    if (imageObject) URL.revokeObjectURL(imageObject);
    photo.removeAttribute('src'); lastFrame = 0;
  }
  current = state;
  id('pairing').hidden = true; workbench.hidden = false;
  workbench.querySelector('h1').textContent = state.title;
  workspace.disabled = state.blocked;
  if (changedView) workspace.replaceChildren(...state.views.map(([key, name]) => new Option(name, key)));
  workspace.value = state.view;
  screen.hidden = !state.preview; screen.toggleAttribute('data-touch', state.canDraw);
  touch.hidden = !state.canDraw;
  machine.hidden = state.view !== 'cnc'; planner.hidden = state.view !== 'planning';
  id('photo-controls').hidden = state.view !== 'documentation' || state.blocked;
  renderControls(state.controls ?? []);
  if (!planner.hidden) renderPlanner(state.tasks ?? []);
  if (!machine.hidden) renderMachine(state.machine);
  if (state.blocked) status('Finish the open window on the desktop.');
}
async function frames() {
  try {
    if (current?.preview && !document.hidden && Date.now() - lastFrame > 185) {
      const view = current.view;
      const response = await fetch('/frame');
      if (response.ok && response.status !== 204) {
        const blob = await response.blob();
        if (view === current?.view) {
          if (imageObject) URL.revokeObjectURL(imageObject);
          imageObject = URL.createObjectURL(blob); photo.src = imageObject; lastFrame = Date.now();
        }
      }
    }
  } catch {}
  frameLoop = setTimeout(frames, 185);
}
function connect() {
  events?.close(); clearTimeout(frameLoop);
  events = new EventSource('/events');
  events.onopen = () => status('Connected');
  events.onmessage = ({ data }) => apply(JSON.parse(data));
  events.onerror = () => status('Connection interrupted');
  void frames();
}
workspace.addEventListener('change', () => tryAction('workspace', { view: workspace.value }));
touch.addEventListener('click', () => { touchButton = touchButton === 'left' ? 'right' : 'left'; touch.textContent = touchButton === 'left' ? 'Touch' : 'Right-drag'; });
function point(event, phase) {
  const { left, top, right, width, height } = photo.getBoundingClientRect();
  const x = portrait.matches ? (event.clientY - top) / height : (event.clientX - left) / width;
  const y = portrait.matches ? (right - event.clientX) / width : (event.clientY - top) / height;
  return { phase, x: Math.max(0, Math.min(.999, x)), y: Math.max(0, Math.min(.999, y)), button: touchButton };
}
function queue(data) {
  const view = viewKey;
  if (data.phase === 'move') movePending = true;
  sending = sending.catch(() => {}).then(async () => { if (view === viewKey) await action('pointer', data, false); });
  if (data.phase === 'move') sending = sending.finally(() => { movePending = false; }).catch(() => {});
}
screen.addEventListener('pointerdown', (event) => {
  if (!current?.canDraw || pointer != null) return;
  event.preventDefault();
  pointer = event.pointerId; screen.setPointerCapture(pointer);
  queue(point(event, 'start'));
});
screen.addEventListener('pointermove', (event) => {
  if (event.pointerId === pointer) move = point(event, 'move');
});
setInterval(() => { if (move && !movePending) { queue(move); move = undefined; } }, 42);
for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) screen.addEventListener(name, (event) => {
  if (pointer !== event.pointerId) return;
  if (move) { queue(move); move = undefined; }
  queue(point(event, name === 'pointerup' ? 'end' : 'cancel'));
  pointer = undefined;
});
const fullscreen = id('phone-fullscreen');
fullscreen.addEventListener('click', async () => {
  try {
    if (document.fullscreenElement || document.webkitFullscreenElement) {
      window.screen.orientation?.unlock?.();
      await (document.exitFullscreen?.() ?? document.webkitExitFullscreen?.());
    } else {
      const shell = document.documentElement;
      if (shell.requestFullscreen) await shell.requestFullscreen({ navigationUI: 'hide' });
      else if (shell.webkitRequestFullscreen) await shell.webkitRequestFullscreen();
      else { status('Landscape layout is active.'); return; }
      try { await window.screen.orientation?.lock?.('landscape'); } catch { status('Fullscreen landscape layout is active.'); }
    }
  } catch { status('Landscape layout is active.'); }
});
for (const event of ['fullscreenchange', 'webkitfullscreenchange']) document.addEventListener(event, () => {
  const active = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
  const label = active ? 'Exit fullscreen' : 'Fullscreen';
  fullscreen.setAttribute('aria-pressed', String(active));
  fullscreen.setAttribute('aria-label', label);
  fullscreen.title = label;
});
async function sendPhoto(input) {
  const file = input.files[0];
  input.value = '';
  if (!file) return;
  status('Preparing photo…');
  let objectUrl, decoded;
  try {
    if (file.size > 35_000_000) throw new Error('Choose a photo under 35 MB.');
    try { decoded = await createImageBitmap(file); }
    catch {
      decoded = new Image();
      objectUrl = URL.createObjectURL(file);
      decoded.src = objectUrl;
      await decoded.decode();
    }
    const width = decoded.width, height = decoded.height;
    const scale = Math.min(1, 1500 / Math.max(width, height));
    const canvas = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(width * scale)),
      height: Math.max(1, Math.round(height * scale)) });
    const paint = canvas.getContext('2d', { alpha: false });
    paint.fillStyle = '#ffffff'; paint.fillRect(0, 0, canvas.width, canvas.height);
    paint.drawImage(decoded, 0, 0, canvas.width, canvas.height);
    const jpeg = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', .88));
    if (!jpeg) throw new Error('Could not prepare the photo.');
    const response = await fetch('/photo', { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: jpeg });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'The desktop rejected this photo.');
    status('Photo added to Documentation.');
  } catch (error) { status(error.message || 'Choose a readable photo.'); }
  finally { decoded?.close?.(); if (objectUrl) URL.revokeObjectURL(objectUrl); }
}
for (const key of ['phone-camera', 'phone-gallery']) id(key).addEventListener('change', (event) => { void sendPhoto(event.target); });
async function start() {
  try {
    const key = new URLSearchParams(location.hash.slice(1)).get('pair');
    if (key) { history.replaceState(null, '', '/'); await post('/pair', { key }); }
    const response = await fetch('/state');
    if (!response.ok) throw new Error('Scan the current QR code on the desktop.');
    apply(await response.json());
    connect();
  } catch (error) { status(error.message); }
}
void start();
