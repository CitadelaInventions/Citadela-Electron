import { createGearScene, gearModelAssets, gearSurfaces } from './gearScene.js';
import { surfaceSwatch } from './surfaceMaterials.js';

const radians = Math.PI / 180;
const materials = { Steel: [210000, 0.30], Aluminium: [69000, 0.33], Nylon: [2500, 0.38] };
const number = (value, min, max, fallback) => Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
const radius = (gear) => gear.teeth * gear.module / 2;
const involute = (angle) => Math.tan(angle) - angle;

export function gearOutline(gear) {
  const pitch = radius(gear), pressure = 20 * radians, base = pitch * Math.cos(pressure);
  const root = Math.max(gear.module, pitch - 1.25 * gear.module), outer = pitch + gear.module;
  const flank = Array.from({ length: 7 }, (_, index) => {
    const r = Math.max(base, root) + (outer - Math.max(base, root)) * index / 6;
    return [r, Math.PI / (2 * gear.teeth) + involute(pressure) - involute(Math.acos(base / r))];
  });
  const half = Math.PI / gear.teeth;
  const profile = [[root, -half], [root, -flank[0][1]], ...flank.map(([r, a]) => [r, -a]),
    ...flank.toReversed(), [root, flank[0][1]], [root, half]];
  return Array.from({ length: gear.teeth }, (_, tooth) => profile.map(([r, a]) => {
    const theta = a + 2 * half * tooth;
    return { x: r * Math.cos(theta), y: r * Math.sin(theta) };
  })).flat();
}

const toothPath = (gear) => gearOutline(gear).map(({ x, y }) => `${x.toFixed(3)},${y.toFixed(3)}`).join(' ');

export function gearManufacturingProfiles(gears, stock) {
  const gap = Math.max(4, stock.diameter * 2 + 1);
  const diameters = gears.map((gear) => 2 * (radius(gear) + gear.module));
  const width = Math.max(stock.width, Math.ceil(Math.max(0, ...diameters) + gap * 2));
  let x = gap, y = gap, row = 0;
  const items = gears.map((gear, index) => {
    const diameter = diameters[index], half = diameter / 2;
    if (x + diameter + gap > width) { x = gap; y += row + gap; row = 0; }
    const location = { x: x + half, y: y + half };
    x += diameter + gap; row = Math.max(row, diameter);
    const paths = [gearOutline(gear).map(({ x, y }) => ({ x: .5 + x / diameter, y: .5 + y / diameter }))];
    if (gear.bore > 0) paths.push(Array.from({ length: 64 }, (_, i) => {
      const theta = -i * Math.PI / 32, r = gear.bore / (2 * diameter);
      return { x: .5 + r * Math.cos(theta), y: .5 + r * Math.sin(theta) };
    }));
    return { id: crypto.randomUUID(), name: `Gear ${index + 1} · ${gear.teeth} teeth`.replace('·', '-'),
      type: 'gear', ...location, width: diameter, height: diameter, rotation: Math.round(-gear.angle / radians),
      depth: Math.min(gear.width, stock.thickness), operation: 'outside', enabled: true, gearBore: gear.bore,
      tabs: false, tabCount: 2, tabWidth: 3, tabHeight: .3,
      art: { width: diameter, height: diameter, layers: [{ fraction: 1, paths }] } };
  });
  const height = Math.max(stock.height, Math.ceil(y + row + gap));
  if (width > 2000 || height > 2000) throw new Error('These gears exceed the stock layout limit. Transfer a smaller set.');
  return { width, height, items };
}

export function gearContacts(gears, torque, rpm, friction) {
  const result = [];
  for (const [index, a] of gears.entries()) for (const b of gears.slice(index + 1)) {
    const distance = Math.hypot(b.x - a.x, b.y - a.y);
    if (Math.abs(a.module - b.module) > 0.001 || Math.abs(distance - radius(a) - radius(b)) > a.module * 0.25) continue;
    const pressure = 20 * radians;
    const [ea, va] = materials[a.material], [eb, vb] = materials[b.material];
    const reducedE = 1 / ((1 - va ** 2) / ea + (1 - vb ** 2) / eb);
    const curvature = Math.sin(pressure) / (1 / radius(a) + 1 / radius(b));
    const load = torque * 1000 / radius(a), normal = load / Math.cos(pressure);
    const face = Math.min(a.width, b.width);
    const contact = Math.sqrt(normal * reducedE / (Math.PI * face * curvature));
    const bending = load / (face * a.module * (0.484 - 2.87 / Math.min(a.teeth, b.teeth)));
    const sliding = Math.abs(rpm) * Math.PI / 30 * a.module / 1000;
    result.push({ a, b, contact, bending, sliding, heat: friction * normal * sliding });
  }
  return result;
}

export function gearContactOutlines({ a, b, contact }) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const share = radius(a) / (radius(a) + radius(b));
  const pitch = { x: a.x + dx * share, y: a.y + dy * share };
  const contactWidth = a.module * (1.45 + Math.min(.95, contact / 600));
  const segments = [a, b].map((gear) => {
    const cos = Math.cos(gear.angle), sin = Math.sin(gear.angle);
    const world = gearOutline(gear).map(({ x, y }) => ({ x: gear.x + x * cos - y * sin, y: gear.y + x * sin + y * cos }));
    const amount = world.map((point, index) => {
      const next = world[(index + 1) % world.length];
      return { point, next, distance: Math.hypot((point.x + next.x) / 2 - pitch.x, (point.y + next.y) / 2 - pitch.y) };
    }).sort((first, second) => first.distance - second.distance);
    const edges = amount.filter(({ distance }, index) => index === 0 || distance < contactWidth).map(({ point, next, distance }) => ({
      point, next, stress: contact * Math.max(.18, Math.exp(-2.2 * (distance / contactWidth) ** 2)),
    }));
    return { gear, pitch, spread: gear.module * (1.6 + Math.min(1.6, contact / 550)),
      points: edges.flatMap(({ point, next }) => [point, next]), edges };
  });
  return { color: stressColor(contact), segments };
}

const thermalStops = [[0, '#302db1'], [110, '#277bea'], [225, '#28d9d4'], [380, '#e3ec50'],
  [540, '#ff9629'], [720, '#f33e30'], [920, '#fff0bd']];
export function stressColor(mpa) {
  for (let i = 1; i < thermalStops.length; i++) {
    const [max, high] = thermalStops[i];
    if (mpa > max) continue;
    const [min, low] = thermalStops[i - 1];
    const fraction = Math.max(0, (mpa - min) / (max - min));
    const read = (color, offset) => Number.parseInt(color.slice(offset, offset + 2), 16);
    return '#' + [1, 3, 5].map((offset) => Math.round(read(low, offset) * (1 - fraction) + read(high, offset) * fraction)
      .toString(16).padStart(2, '0')).join('');
  }
  return thermalStops.at(-1)[1];
}

const svg = (tag, attributes = {}) => {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
};

function normalizedGear(raw, index) {
  const gear = { id: String(raw?.id ?? index).slice(0, 60), x: number(raw?.x, -1000, 1000, 60),
    y: number(raw?.y, -1000, 1000, 60), angle: number(raw?.angle, -1e6, 1e6, 0),
    teeth: Math.round(number(raw?.teeth, 12, 100, 24)), module: number(raw?.module, 0.25, 12, 2),
    width: number(raw?.width, 1, 150, 12), material: Object.hasOwn(materials, raw?.material) ? raw.material : 'Steel' };
  gear.bore = number(raw?.bore, 0, Math.max(0, (gear.teeth - 4) * gear.module), 3.6 * gear.module);
  return gear;
}

export function createMechanicalStudio(panel, sendToDesigner, sendToModel) {
  const board = svg('svg', { viewBox: '0 0 220 140', class: 'studio-canvas', 'aria-label': 'Interactive gear layout in millimetres' });
  const model = document.createElement('div');
  model.className = 'gear-3d-host';
  model.hidden = true;
  panel.append(board, model);
  let view3d;
  const materialImages = Object.fromEntries(Object.entries(gearSurfaces).map(([name, id]) => [name, surfaceSwatch(id)]));
  const sidebar = document.createElement('aside');
  sidebar.className = 'studio-tools';
  sidebar.innerHTML = `<h2>Gear train</h2><div class="studio-actions">
    <button class="pcb-tool" data-action="view" aria-pressed="false">3D preview</button>
    <button class="pcb-tool" data-action="add">Add gear</button><button class="pcb-tool" data-action="mesh">Mesh with selected</button>
    <button class="pcb-tool" data-action="remove">Delete gear</button>
    <button class="pcb-tool" data-action="send">Send gears to CNC Designer</button>
    <button class="pcb-tool pcb-route-tool" data-action="send-model">Send gears to 3D Modeling</button></div>
    <div class="studio-fields"><label>Selected gear <select name="gear"></select></label>
    <label>Teeth <input name="teeth" type="number" min="12" max="100"></label>
    <label>Module (mm) <input name="module" type="number" min=".25" max="12" step=".25"></label>
    <label>Face width / 3D height (mm) <input name="width" type="number" min="1" max="150"></label>
    <label>Shaft bore (mm) <input name="bore" type="number" min="0" max="1152" step=".1"></label>
    <label>Material <select name="material"><option>Steel</option><option>Aluminium</option><option>Nylon</option></select></label>
    <label>Input torque (N·m) <input name="torque" type="number" min="0" max="1000" step=".1" value="2"></label>
    <label>Input speed (RPM) <input name="rpm" type="number" min="0" max="12000" value="300"></label>
    <label>Friction coefficient <input name="friction" type="number" min="0" max="1" step=".01" value=".08"></label>
    <label>Stress overlay <input name="overlay" type="checkbox" checked></label>
    <label>Transparent selected gear <input name="stress-only" type="checkbox"></label></div>
    <div class="gear-stress-legend" aria-label="Estimated contact stress in MPa"><span>Contact stress</span><i></i><small>0 MPa <b>920+ MPa</b></small></div>
    <output class="studio-readout" aria-live="polite"></output>
    <p>Left-drag rotates a gear. Right-drag moves it. Scroll over a gear to change its tooth count. In 3D, drag empty space or use the arrow keys to orbit.</p>`;
  panel.append(sidebar);
  const field = (name) => sidebar.querySelector(`[name="${name}"]`);
  const output = sidebar.querySelector('output');
  const defaultGears = [normalizedGear({ id: 'a', x: 91, y: 70 }, 0),
    normalizedGear({ id: 'b', x: 131, y: 70, teeth: 16, angle: Math.PI / 16 }, 1)];
  let gears = defaultGears, selected = gears[0].id, drag;
  const storage = 'citadela-mechanical-v1';
  const read = (name) => field(name).valueAsNumber;
  const chosen = () => gears.find((gear) => gear.id === selected);
  const options = () => ({ torque: number(read('torque'), 0, 1000, 2), rpm: number(read('rpm'), 0, 12000, 300),
    friction: number(read('friction'), 0, 1, .08), overlay: field('overlay').checked, stressOnly: field('stress-only').checked });
  const snapshot = () => ({ gears, ...options() });
  const save = () => { try { localStorage.setItem(storage, JSON.stringify(snapshot())); } catch { /* project archive remains available */ } };
  function draw() {
    const settings = options(), contacts = gearContacts(gears, settings.torque, settings.rpm, settings.friction);
    if (view3d && !model.hidden && !panel.hidden) view3d.update(gears, selected, settings.overlay ? contacts : [], settings.stressOnly);
    if (model.hidden) {
      board.replaceChildren();
      const defs = svg('defs'), grid = svg('pattern', { id: 'gear-grid', width: 10, height: 10, patternUnits: 'userSpaceOnUse' });
      grid.append(svg('path', { d: 'M 10 0 L 0 0 0 10', fill: 'none', stroke: '#c5ded9', 'stroke-width': '.35' }));
      defs.append(grid);
      for (const [name, url] of Object.entries(materialImages)) {
        const material = svg('pattern', { id: 'gear-finish-' + name, width: 21, height: 21, patternUnits: 'userSpaceOnUse' });
        material.append(svg('image', { href: url, width: 21, height: 21 }));
        defs.append(material);
      }
      board.append(defs, svg('rect', { width: '100%', height: '100%', fill: 'url(#gear-grid)' }));
      for (const gear of gears) {
        const g = svg('g', { transform: `translate(${gear.x} ${gear.y}) rotate(${gear.angle / radians})`, 'data-gear': gear.id });
        g.append(svg('polygon', { points: toothPath(gear), fill: 'url(#gear-finish-' + gear.material + ')',
          stroke: gear.id === selected ? '#087363' : '#365455', 'stroke-width': gear.id === selected ? '.9' : '.55' }),
        svg('circle', { r: radius(gear), fill: 'none', stroke: '#d3f0e9', 'stroke-width': '.4', 'stroke-dasharray': '1 1' }),
        svg('circle', { r: gear.bore / 2, fill: '#e8f4f1', stroke: '#1e5554', 'stroke-width': '.6' }),
        svg('path', { d: `M0 ${-gear.module * 2.6} V ${-radius(gear) * .79}`, stroke: '#e4fbf7', 'stroke-width': '1' }));
        if (settings.stressOnly && gear.id === selected) g.setAttribute('opacity', '.13');
        board.append(g);
      }
      if (settings.overlay) for (const [index, pair] of contacts.entries()) {
        const { segments } = gearContactOutlines(pair);
        for (const [side, { gear, pitch, spread, edges }] of segments.entries()) {
          const gradientId = `gear-spread-${index}-${side}`, clipId = `gear-clip-${index}-${side}`;
          const gradient = svg('radialGradient', { id: gradientId, gradientUnits: 'userSpaceOnUse', cx: pitch.x, cy: pitch.y, r: spread * 1.8 });
          for (const [offset, scale, alpha] of [[0, 1, .94], [.26, .64, .86], [.57, .33, .65], [.81, .10, .38], [1, 0, 0]]) {
            gradient.append(svg('stop', { offset, 'stop-color': stressColor(pair.contact * scale), 'stop-opacity': alpha }));
          }
          const clip = svg('clipPath', { id: clipId });
          clip.append(svg('polygon', { points: toothPath(gear),
            transform: `translate(${gear.x} ${gear.y}) rotate(${gear.angle / radians})` }));
          defs.append(clip, gradient);
          board.append(svg('circle', { cx: pitch.x, cy: pitch.y, r: spread * 1.8, fill: `url(#${gradientId})`,
            'clip-path': `url(#${clipId})`, 'pointer-events': 'none', class: 'gear-stress-spread' }));
          for (const { point, next, stress } of edges) board.append(svg('path', { d: `M${point.x} ${point.y}L${next.x} ${next.y}`,
            fill: 'none', stroke: stressColor(stress), 'stroke-width': Math.max(.62, pair.a.module * .30),
            'stroke-linecap': 'round', 'pointer-events': 'none', class: 'gear-contact-stress' }));
        }
      }
    }
    const contact = contacts.reduce((peak, item) => !peak || item.contact > peak.contact ? item : peak, null);
    output.textContent = contact
      ? `${contacts.length} meshed pair${contacts.length === 1 ? '' : 's'}\nPeak contact ${contact.contact.toFixed(1)} MPa · bending ${contact.bending.toFixed(1)} MPa\nSliding ${contact.sliding.toFixed(3)} m/s · friction loss ${contact.heat.toFixed(2)} W`
      : 'Move equal-module gears to their pitch-circle contact to mesh them.';
    return contacts;
  }
  function inspect() {
    field('gear').replaceChildren(...gears.map(({ id, teeth }, index) => new Option(`Gear ${index + 1} · ${teeth} teeth`, id)));
    const gear = chosen();
    if (gear) field('gear').value = gear.id;
    for (const name of ['teeth', 'module', 'width', 'bore', 'material']) {
      field(name).disabled = !gear;
      if (gear) field(name).value = gear[name];
    }
  }
  function load(data) {
    gears = Array.isArray(data?.gears) ? data.gears.slice(0, 30).map(normalizedGear)
      .filter((gear, index, list) => list.findIndex(({ id }) => id === gear.id) === index) : structuredClone(defaultGears);
    selected = gears[0]?.id;
    for (const [name, fallback] of [['torque', 2], ['rpm', 300], ['friction', .08]]) field(name).value = Number.isFinite(data?.[name]) ? data[name] : fallback;
    field('overlay').checked = data?.overlay !== false;
    field('stress-only').checked = data?.stressOnly === true;
    inspect(); draw(); save();
  }
  function rotate(gear, delta) {
    const peers = gearContacts(gears, 0, 0, 0), seen = new Set([gear.id]), queue = [[gear, delta]];
    for (const [source, amount] of queue) {
      source.angle = (source.angle + amount) % (2 * Math.PI);
      for (const pair of peers) {
        const peer = pair.a === source ? pair.b : pair.b === source ? pair.a : null;
        if (peer && !seen.has(peer.id)) { seen.add(peer.id); queue.push([peer, -amount * source.teeth / peer.teeth]); }
      }
    }
  }
  function resizeTeeth(gear, count) {
    const prior = gearContacts(gears, 0, 0, 0).filter(({ a, b }) => a === gear || b === gear);
    Object.assign(gear, normalizedGear({ ...gear, teeth: number(count, 12, 100, gear.teeth) }, 0));
    for (const { a, b } of prior) {
      const peer = a === gear ? b : a;
      const angle = Math.atan2(peer.y - gear.y, peer.x - gear.x), distance = radius(gear) + radius(peer);
      peer.x = gear.x + Math.cos(angle) * distance;
      peer.y = gear.y + Math.sin(angle) * distance;
      const phase = angle + Math.PI + Math.PI / peer.teeth - (gear.angle - angle) * gear.teeth / peer.teeth;
      const pitch = 2 * Math.PI / peer.teeth;
      peer.angle = phase + Math.round((peer.angle - phase) / pitch) * pitch;
    }
  }
  const position = (event) => new DOMPoint(event.clientX, event.clientY).matrixTransform(board.getScreenCTM().inverse());
  board.addEventListener('pointerdown', (event) => {
    if (![0, 2].includes(event.button)) return;
    const gear = gears.find(({ id }) => id === event.target.closest('[data-gear]')?.dataset.gear);
    if (!gear) return;
    selected = gear.id;
    drag = { gear, point: position(event), move: event.button === 2 };
    event.preventDefault();
    board.setPointerCapture(event.pointerId);
    inspect(); draw();
  });
  board.addEventListener('pointermove', (event) => {
    if (!drag) return;
    const { gear, point } = drag, next = position(event);
    if (drag.move) { gear.x += next.x - point.x; gear.y += next.y - point.y; }
    else {
      const delta = Math.atan2(next.y - gear.y, next.x - gear.x) - Math.atan2(point.y - gear.y, point.x - gear.x);
      rotate(gear, Math.atan2(Math.sin(delta), Math.cos(delta)));
    }
    drag.point = next;
    draw();
  });
  board.addEventListener('lostpointercapture', () => { if (drag) save(); drag = undefined; });
  board.addEventListener('contextmenu', (event) => event.preventDefault());
  let lastWheel = 0;
  board.addEventListener('wheel', (event) => {
    const gear = gears.find(({ id }) => id === event.target.closest('[data-gear]')?.dataset.gear);
    if (!gear || !event.deltaY || event.ctrlKey) return;
    event.preventDefault();
    if (event.timeStamp - lastWheel < 45 && lastWheel) return;
    lastWheel = event.timeStamp;
    selected = gear.id;
    resizeTeeth(gear, gear.teeth - Math.sign(event.deltaY));
    inspect(); draw(); save();
  }, { passive: false });
  sidebar.addEventListener('change', (event) => {
    const name = event.target.name, gear = chosen();
    if (name === 'gear') selected = field('gear').value;
    if (gear && name === 'teeth') resizeTeeth(gear, read(name));
    if (gear && ['module', 'width', 'bore', 'material'].includes(name)) {
      Object.assign(gear, normalizedGear({ ...gear, [name]: name === 'material' ? field(name).value : read(name) }, 0));
    }
    inspect(); draw(); save();
  });
  sidebar.addEventListener('click', async (event) => {
    const action = event.target.dataset.action, base = chosen();
    if (action === 'view') {
      const next = model.hidden;
      try {
        if (next) view3d ??= createGearScene(model, gearOutline, gearContactOutlines, {
          select(id) { selected = id; inspect(); draw(); },
          move(gear, dx, dy) { gear.x += dx; gear.y += dy; draw(); },
          rotate(gear, angle) { rotate(gear, angle); draw(); },
          finish() { draw(); save(); },
          teeth(gear, delta) { selected = gear.id; resizeTeeth(gear, gear.teeth + delta); inspect(); draw(); save(); },
        }, stressColor);
        board.toggleAttribute('hidden', next);
        model.toggleAttribute('hidden', !next);
        event.target.setAttribute('aria-pressed', String(next));
        event.target.textContent = next ? '2D layout' : '3D preview';
        draw();
        if (next) view3d.focus();
      } catch (error) { output.textContent = '3D preview unavailable. ' + error.message; }
      return;
    }
    if (action === 'send' || action === 'send-model') {
      try {
        if (!gears.length) throw new Error('Add a gear before sending it to CNC Designer.');
        if (action === 'send') sendToDesigner?.(structuredClone(gears));
        else await sendToModel?.(gearModelAssets(gears, gearOutline));
      } catch (error) { output.textContent = error.message; }
      return;
    }
    if (action === 'remove' && base) { gears = gears.filter((gear) => gear !== base); selected = gears[0]?.id; }
    if (['add', 'mesh'].includes(action) && gears.length < 30) {
      const gear = normalizedGear({ id: crypto.randomUUID(), x: 55 + (gears.length % 4) * 28, y: 44,
        teeth: 16, module: base?.module }, 0);
      if (action === 'mesh' && base) {
        gear.x = base.x + radius(base) + radius(gear);
        gear.y = base.y;
        gear.angle = Math.PI / gear.teeth - base.angle * base.teeth / gear.teeth;
      }
      gears.push(gear); selected = gear.id;
    }
    if (action) { inspect(); draw(); save(); }
  });
  try { load(JSON.parse(localStorage.getItem(storage))); } catch { load(); }
  return { snapshot, load, refresh: draw };
}
