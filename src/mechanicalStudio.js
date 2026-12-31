import { createGearScene, gearModelAssets, gearSurfaces } from './gearScene.js';
import { surfaceSwatch } from './surfaceMaterials.js';
import { bevelApex, carrierExtent, circleOutline, contactAt, gearConnections, gearContactPitch, gearDriveKind, gearFloor,
  gearSpacing, gearTypes, maxGearFloor, pitchRadius as radius, rackLength, shaftAxis, shaftVector, stagesOf, straightProfiles, turnDrive,
  upperGearFloor } from './gearTrain.js';
import { floorHeight, restoreFloorHeights, setFloorHeight } from './gearFloors.js';
import { assignPlanetaryRole, buildGearDrive, findLegacyPlanetarySets, memberNames, membersOf, planetaryMembers, planetaryRoles } from './planetaryDrive.js';
import { installMechanicalWheel } from './mechanicalWheel.js';
import { motionEnabled } from './interfaceMotion.js';

const radians = Math.PI / 180;
const materials = { Steel: [210000, 0.30], Aluminium: [69000, 0.33], Nylon: [2500, 0.38] };
const number = (value, min, max, fallback) => Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
const involute = (angle) => Math.tan(angle) - angle;

export function gearOutline(gear) {
  if (gear.kind === 'carrier') return Array.from({ length: 108 }, (_, index) => {
    const theta = index * Math.PI * 2 / 108;
    const arm = Math.max(0, (Math.cos(theta * 3) - .55) / .45) ** .68;
    const hub = gear.module * 5.3, r = hub + (carrierExtent(gear) - hub) * arm;
    return { x: r * Math.cos(theta), y: r * Math.sin(theta) };
  });
  if (gear.kind === 'rack') {
    const length = rackLength(gear), start = -length / 2, step = Math.PI * gear.module;
    return [{ x: start, y: gear.module * 3 }, { x: start, y: gear.module * 1.25 },
      ...Array.from({ length: gear.teeth }, (_, i) => [[.12, 1.25], [.35, -1], [.65, -1], [.88, 1.25]]
        .map(([along, rise]) => ({ x: start + (i + along) * step, y: rise * gear.module }))).flat(),
      { x: length / 2, y: gear.module * 1.25 }, { x: length / 2, y: gear.module * 3 }];
  }
  if (gear.kind === 'worm') {
    return Array.from({ length: 64 }, (_, i) => {
      const theta = Math.PI * i / 32, r = gear.module * (1.55 + .76 * ((1 + Math.cos(theta * (gear.starts || 1))) / 2) ** 2);
      return { x: r * Math.cos(theta), y: r * Math.sin(theta) };
    });
  }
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
    const distance = gear.kind === 'internal' ? 2 * pitch - r : r;
    return { x: distance * Math.cos(theta), y: distance * Math.sin(theta) };
  })).flat();
}

const toothPath = (gear) => gearOutline(gear).map(({ x, y }) => `${x.toFixed(3)},${y.toFixed(3)}`).join(' ');
const polygonPath = (points) => 'M' + points.map(({ x, y }) => `${x.toFixed(3)} ${y.toFixed(3)}`).join('L') + 'Z';
const ringPath = (gear) => polygonPath(circleOutline(radius(gear) + 3.6 * gear.module)) + polygonPath(gearOutline(gear));
const gearTransform = (gear) => `translate(${gear.x + (gear.travel ?? 0)} ${gear.y}) rotate(${(gear.kind === 'rack' ? 0 : gear.angle) / radians})`;

export function gearManufacturingProfiles(gears, stock) {
  if (gears.some(({ kind }) => kind && !straightProfiles.has(kind))) {
    throw new Error('Use 3D Modeling to export helical and angled gears. CNC Designer accepts flat gear profiles.');
  }
  const gap = Math.max(4, stock.diameter * 2 + 1);
  const stages = gears.flatMap((gear) => stagesOf(gear));
  const blanks = stages.map((gear) => {
    const diameter = 2 * (gear.kind === 'carrier' ? carrierExtent(gear) : radius(gear) + (gear.kind === 'internal' ? 3.6 : 1) * gear.module);
    return gear.kind === 'rack' ? [rackLength(gear), gear.module * 4] : [diameter, diameter];
  });
  const width = Math.max(stock.width, Math.ceil(blanks.reduce((largest, [w]) => Math.max(w, largest), 0) + gap * 2));
  let x = gap, y = gap, row = 0;
  const items = stages.map((gear, index) => {
    const [w, h] = blanks[index], rack = gear.kind === 'rack';
    if (x + w + gap > width) { x = gap; y += row + gap; row = 0; }
    const location = { x: x + w / 2, y: y + h / 2 };
    x += w + gap; row = Math.max(row, h);
    const normalize = (points) => points.map(({ x, y }) => ({ x: .5 + x / w, y: .5 + (y - (rack ? gear.module : 0)) / h }));
    const paths = gear.kind === 'internal'
      ? [normalize(circleOutline(w / 2)), normalize(gearOutline(gear).toReversed())] : [normalize(gearOutline(gear))];
    if (gear.bore > 0 && !rack && gear.kind !== 'internal') paths.push(Array.from({ length: 64 }, (_, i) => {
      const theta = -i * Math.PI / 32, r = gear.bore / (2 * w);
      return { x: .5 + r * Math.cos(theta), y: .5 + r * Math.sin(theta) };
    }));
    if (gear.kind === 'carrier') for (let i = 0; i < 3; i++) {
      const bearing = i * Math.PI * 2 / 3;
      paths.push(normalize(circleOutline(.85 * gear.module, 32).reverse().map(({ x, y }) =>
        ({ x: x + gear.orbitRadius * Math.cos(bearing), y: y + gear.orbitRadius * Math.sin(bearing) }))));
    }
    return { id: crypto.randomUUID(), name: gear.kind === 'carrier' ? 'Planet carrier plate' : `Gear ${index + 1} - ${gear.teeth} teeth`,
      type: 'gear', ...location, width: w, height: h, rotation: rack ? 0 : Math.round(-gear.angle / radians),
      depth: Math.min(gear.width, stock.thickness), operation: 'outside', enabled: true, gearBore: gear.bore,
      tabs: false, tabCount: 2, tabWidth: 3, tabHeight: .3,
      art: { width: w, height: h, layers: [{ fraction: 1, paths }] } };
  });
  const height = Math.max(stock.height, Math.ceil(y + row + gap));
  if (width > 2000 || height > 2000) throw new Error('These gears exceed the stock layout limit. Transfer a smaller set.');
  return { width, height, items };
}

export function gearContacts(gears, torque, rpm, friction, connections = gearConnections(gears)) {
  return connections.filter(({ mode }) => mode !== 'shaft').map(({ a, b, mode, overlap }) => {
    const pressure = 20 * radians;
    const [ea, va] = materials[a.material], [eb, vb] = materials[b.material];
    const reducedE = 1 / ((1 - va ** 2) / ea + (1 - vb ** 2) / eb);
    const inverseRadius = mode === 'rack' ? 1 / radius(a.kind === 'rack' ? b : a)
      : mode === 'internal' ? Math.abs(1 / radius(a) - 1 / radius(b)) : 1 / radius(a) + 1 / radius(b);
    const curvature = Math.sin(pressure) / Math.max(.0001, inverseRadius);
    const load = torque * 1000 / radius(a), normal = load / Math.cos(pressure);
    const face = overlap;
    const contact = Math.sqrt(normal * reducedE / (Math.PI * face * curvature));
    const bending = load / (face * a.module * (0.484 - 2.87 / Math.min(a.teeth, b.teeth)));
    const sliding = Math.abs(rpm) * Math.PI / 30 * a.module / 1000;
    return { a, b, mode, contact, bending, sliding, heat: friction * normal * sliding };
  });
}

export function gearContactOutlines({ a, b, mode, contact }) {
  const pitch = gearContactPitch({ a, b, mode });
  const contactWidth = a.module * (1.45 + Math.min(.95, contact / 600));
  const segments = [a, b].map((gear) => {
    const angle = gear.kind === 'rack' ? 0 : gear.angle ?? 0;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const world = gearOutline(gear).map(({ x, y }) => ({ x: gear.x + (gear.travel ?? 0) + x * cos - y * sin, y: gear.y + x * sin + y * cos }));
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
  const kind = Object.hasOwn(gearTypes, raw?.kind) || raw?.kind === 'carrier' ? raw.kind : 'spur';
  const gear = { id: String(raw?.id ?? index).slice(0, 60), kind, x: number(raw?.x, -1e6, 1e6, 60),
    y: number(raw?.y, -1e6, 1e6, 60), angle: number(raw?.angle, -1e6, 1e6, 0),
    teeth: Math.round(number(raw?.teeth, kind === 'rack' ? 4 : 12, 160, kind === 'internal' ? 56 : 24)),
    module: number(raw?.module, 0.25, 12, 2), elevation: number(raw?.elevation, -10000, 10000, 0),
    floor: Math.round(number(raw?.floor, 0, maxGearFloor, 0)),
    axis: ['compound', 'rack', 'carrier'].includes(kind) ? 'Y' : shaftAxis(raw ?? {}),
    flip: !['compound', 'rack', 'carrier'].includes(kind) && Boolean(raw?.flip ?? raw?.tilt), hand: raw?.hand === -1 ? -1 : 1,
    width: number(raw?.width, 1, 150, 12), material: Object.hasOwn(materials, raw?.material) ? raw.material : 'Steel' };
  if (kind === 'compound') {
    gear.floor = Math.min(maxGearFloor - 1, gear.floor);
    gear.upperFloor = Math.round(number(raw?.upperFloor, gear.floor + 1, maxGearFloor, gear.floor + 1));
    gear.secondary = Math.round(number(raw?.secondary, 12, 160, Math.max(12, Math.round(gear.teeth * .59))));
  }
  if (kind === 'worm') gear.starts = Math.round(number(raw?.starts, 1, 8, 1));
  if (kind === 'rack') gear.travel = number(raw?.travel, -rackLength(gear) * .45, rackLength(gear) * .45, 0);
  if (kind === 'carrier') {
    gear.orbitRadius = number(raw?.orbitRadius, 1, 2000, 21 * gear.module);
    gear.pinHeight = number(raw?.pinHeight, 1, 150, 12);
  }
  const shaftLimit = kind === 'compound' ? Math.min(gear.teeth, gear.secondary) : gear.teeth;
  gear.bore = ['rack', 'internal'].includes(kind) ? 0 : kind === 'worm' ? number(raw?.bore, 0, 2.5 * gear.module, 1.4 * gear.module) :
    number(raw?.bore, 0, (shaftLimit - 4) * gear.module, 3.6 * gear.module);
  return gear;
}

export function createMechanicalStudio(panel, sendToDesigner, sendToModel) {
  const board = svg('svg', { viewBox: '0 0 220 140', class: 'studio-canvas', tabindex: '0', 'aria-label': 'Interactive gear layout in millimetres' });
  const model = document.createElement('div');
  model.className = 'gear-3d-host';
  model.hidden = true;
  panel.append(board, model);
  let view3d;
  const materialImages = Object.fromEntries(Object.entries(gearSurfaces).map(([name, id]) => [name, surfaceSwatch(id)]));
  const sidebar = document.createElement('aside');
  sidebar.className = 'studio-tools';
  const catalog = Object.entries(gearTypes).map(([id, name]) => `<option value="${id}">${name}</option>`).join('');
  const roleOptions = planetaryMembers.map((id) => `<option value="${id}">${memberNames[id]}</option>`).join('');
  sidebar.innerHTML = `<h2>Gear train</h2>
    <div class="mechanical-levels" role="group" aria-label="Gear floor">
      <button class="pcb-tool" data-action="floor-down" title="Previous floor" aria-label="Floor down">↓</button>
      <output data-gear-floor>Floor 1</output>
      <button class="pcb-tool" data-action="floor-up" title="Next floor" aria-label="Floor up">↑</button>
      <button class="pcb-tool" data-action="wheel" aria-haspopup="menu" title="Right-click the layout or press M">Gear wheel</button>
    </div>
    <small data-mechanical-floor-height></small>
    <div class="mechanical-drive">
      <button type="button" class="mechanical-knob" role="slider" aria-label="Rotation knob" aria-valuemin="0" aria-valuemax="359" aria-valuenow="0" title="Drag around the dial or use the arrow keys"><span></span></button>
      <div><button class="pcb-tool" data-action="source">Set selected as source</button>
      <button class="pcb-tool pcb-route-tool" data-action="drive" aria-pressed="false">Run motor</button>
      <output class="mechanical-source" aria-live="polite"></output></div></div>
    <fieldset class="mechanical-roles" hidden><legend>Planetary roles</legend>
      <label>Fixed member <select name="planet-fixed">${roleOptions}</select></label>
      <label>Input member <select name="planet-input">${roleOptions}</select></label>
      <label>Output member <select name="planet-output">${roleOptions}</select></label>
    </fieldset>
    <div class="mechanical-rates"><h3>Gear speeds</h3><div aria-label="Gear speeds by floor"></div></div>
    <div class="studio-actions">
    <button class="pcb-tool" data-action="view" aria-pressed="false">3D preview</button>
    <button class="pcb-tool" data-action="fit">Fit gear train</button>
    <button class="pcb-tool" data-action="add">Add gear</button><button class="pcb-tool" data-action="mesh">Mesh with selected</button>
    <button class="pcb-tool" data-action="planetary" title="Add a sun, ring, and three planets on a rotating carrier">Planetary set</button>
    <button class="pcb-tool" data-action="remove">Delete gear</button>
    <button class="pcb-tool" data-action="send">Send gears to CNC Designer</button>
    <button class="pcb-tool pcb-route-tool" data-action="send-model">Send gears to 3D Modeling</button></div>
    <div class="studio-fields"><label>Catalog <select name="new-kind"><option value="">Matching gear / spur</option>${catalog}</select></label>
    <label>Selected gear <select name="gear"></select></label>
    <label>Gear type <select name="kind">${catalog}<option value="carrier" disabled>Planet carrier</option></select></label>
    <label>Teeth <input name="teeth" type="number" min="4" max="160"></label>
    <label data-gear-field="compound" hidden>Small gear teeth <input name="secondary" type="number" min="12" max="160"></label>
    <label data-gear-field="compound" hidden>Mesh stage <select name="mesh-stage"><option value="0">Main gear</option><option value="1">Small gear</option></select></label>
    <label data-gear-field="worm" hidden>Worm starts <input name="starts" type="number" min="1" max="8"></label>
    <label data-gear-field="hand" hidden>Helix hand <select name="hand"><option value="1">Right</option><option value="-1">Left</option></select></label>
    <label>Mesh existing gear <select name="partner"></select></label>
    <div class="studio-actions"><button class="pcb-tool" data-action="link">Mesh these gears</button>
    <button class="pcb-tool" data-action="shaft" title="Couple gears on separate floors with a common shaft">Link shafts</button></div>
    <label>Module (mm) <input name="module" type="number" min=".25" max="12" step=".25"></label>
    <label>Face width / 3D height (mm) <input name="width" type="number" min="1" max="150"></label>
    <label>Shaft bore (mm) <input name="bore" type="number" min="0" max="1152" step=".1"></label>
    <label>Material <select name="material"><option>Steel</option><option>Aluminium</option><option>Nylon</option></select></label>
    <label>Input torque (N·m) <input name="torque" type="number" min="0" max="1000" step=".1" value="2"></label>
    <label>Input speed (RPM) <input name="rpm" type="number" min="-12000" max="12000" value="300"></label>
    <label>Friction coefficient <input name="friction" type="number" min="0" max="1" step=".01" value=".08"></label>
    <label>Stress overlay <input name="overlay" type="checkbox" checked></label>
    <label>Transparent selected gear <input name="stress-only" type="checkbox"></label></div>
    <div class="gear-stress-legend" aria-label="Estimated contact stress in MPa"><span>Contact stress</span><i></i><small>0 MPa <b>920+ MPa</b></small></div>
    <output class="studio-readout" aria-live="polite"></output>
    <p>Right-click for the gear wheel. Right-drag a gear to move it, or left-drag to turn the train.</p>`;
  panel.append(sidebar);
  const field = (name) => sidebar.querySelector(`[name="${name}"]`);
  const output = sidebar.querySelector('.studio-readout'), knob = sidebar.querySelector('.mechanical-knob');
  const defaultGears = [normalizedGear({ id: 'a', x: 91, y: 70 }, 0),
    normalizedGear({ id: 'b', x: 131, y: 70, teeth: 16, angle: Math.PI / 16 }, 1)];
  let gears = defaultGears, selected = gears[0].id, sourceId = selected, attachments = [], planetary = [], drag;
  let running = false, driveFrame, previousTime = 0, motionGears, drive, knobDrag;
  let graphicNodes = new Map(), clipNodes = [], bounds = [0, 0, 220, 140];
  const storage = 'citadela-mechanical-v1';
  let activeFloor = 0, heights = new Map(), hiddenFloors = new Set(), isolate = false;
  try { activeFloor = Math.round(number(Number(localStorage.getItem(storage + '.floor')), 0, maxGearFloor, 0)); } catch {}
  try {
    const visibility = JSON.parse(localStorage.getItem(storage + '.visibility'));
    hiddenFloors = new Set(visibility?.hidden ?? []);
    isolate = visibility?.isolate === true;
  } catch {}
  const read = (name) => field(name).valueAsNumber;
  const chosen = () => gears.find((gear) => gear.id === selected);
  const assemblyOf = (id) => planetary.find((set) => membersOf(set).includes(id));
  const componentOf = (set, id) => set && planetaryMembers.find((key) => set[key] === id);
  const isPlanet = (id) => Boolean(assemblyOf(id)?.planets.includes(id));
  const onFloor = (gear, floor) => gearFloor(gear) === floor || gear.kind === 'compound' && upperGearFloor(gear) === floor;
  const stageOnFloor = (gear, floor = activeFloor) => gear.kind === 'compound' && upperGearFloor(gear) === floor ? 1 : 0;
  const gearsOnFloor = () => gears.filter((gear) => onFloor(gear, activeFloor));
  const partsOnFloor = (list = gears) => list.flatMap((gear) => stagesOf(gear, heights)).filter((gear) => gearFloor(gear) === activeFloor);
  const floorsInUse = () => [...new Set([0, activeFloor, ...heights.keys(), ...gears.flatMap((gear) =>
    gear.kind === 'compound' ? [gearFloor(gear), upperGearFloor(gear)] : [gearFloor(gear)])])];
  const isVisible = (floor) => !hiddenFloors.has(floor) && (!isolate || floor === activeFloor);
  const buildDrive = (id) => buildGearDrive(gears, attachments, planetary, id, heights);
  const options = () => ({ torque: number(read('torque'), 0, 1000, 2), rpm: number(read('rpm'), -12000, 12000, 300),
    friction: number(read('friction'), 0, 1, .08), overlay: field('overlay').checked, stressOnly: field('stress-only').checked });
  const snapshot = () => ({ gears, sourceId, attachments, planetary, mechanicalVersion: 2, floorHeights: Object.fromEntries(heights), ...options() });
  const save = () => { try { localStorage.setItem(storage, JSON.stringify(snapshot())); } catch { /* project archive remains available */ } };
  const actionButton = (action) => sidebar.querySelector(`[data-action="${action}"]`);
  const memberName = (gear) => {
    const set = assemblyOf(gear.id), member = componentOf(set, gear.id);
    if (member) return memberNames[member];
    if (set) return `Planet ${set.planets.indexOf(gear.id) + 1}`;
    return `Gear ${gears.indexOf(gear) + 1}`;
  };
  const extent = (gear) => gear.kind === 'carrier' ? carrierExtent(gear) : gear.kind === 'rack' ? rackLength(gear) * .5 :
    radius(gear) + (gear.kind === 'internal' ? 3.6 : 1) * gear.module;
  function setBounds(next) { bounds = next; board.setAttribute('viewBox', bounds.join(' ')); }
  function fit() {
    const visible = partsOnFloor();
    view3d?.fit();
    if (!visible.length) { setBounds([0, 0, 220, 140]); return; }
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const gear of visible) {
      const rx = extent(gear);
      const ry = gear.kind === 'rack' ? 4 * gear.module : rx;
      const x = gear.x + (gear.travel ?? 0);
      minX = Math.min(minX, x - rx); maxX = Math.max(maxX, x + rx);
      minY = Math.min(minY, gear.y - ry); maxY = Math.max(maxY, gear.y + ry);
    }
    const pad = Math.max(12, Math.max(maxX - minX, maxY - minY) * .11);
    setBounds([minX - pad, minY - pad, maxX - minX + pad * 2, maxY - minY + pad * 2]);
  }
  function driveControls() {
    const driver = gears.find(({ id }) => id === sourceId);
    actionButton('drive').disabled = !driver || !options().rpm;
    actionButton('drive').setAttribute('aria-pressed', String(running));
    actionButton('drive').textContent = running ? 'Stop motor' : 'Run motor';
    actionButton('source').disabled = !chosen() || chosen().kind === 'rack' || isPlanet(selected) || selected === sourceId;
    const target = running ? drive?.speeds.get(selected) : undefined;
    const rate = typeof target !== 'number' ? '' : chosen()?.kind === 'rack' ?
      ` · rack ${(target * options().rpm * Math.PI / 30).toFixed(1)} mm/s` : ` · selected ${(target * options().rpm).toFixed(1)} RPM`;
    sidebar.querySelector('.mechanical-source').textContent = driver ? `Source: ${memberName(driver)}${rate}` : 'Select a gear to drive the train.';
  }
  function drawRates() {
    const container = sidebar.querySelector('.mechanical-rates > div');
    const set = assemblyOf(selected), rpm = options().rpm;
    const first = set ? [set.sun, set.ring, set.carrier, ...set.planets] : [];
    const order = [...gearsOnFloor(), ...gears.filter((gear) => !onFloor(gear, activeFloor))];
    if (first.length) order.sort((a, b) => {
      const priority = (gear) => { const index = first.indexOf(gear.id); return index < 0 ? first.length : index; };
      return priority(a) - priority(b);
    });
    container.replaceChildren(...order.map((gear) => {
      const row = document.createElement('button'), title = document.createElement('span'), status = document.createElement('strong');
      const group = assemblyOf(gear.id), member = componentOf(group, gear.id);
      const role = member && planetaryRoles.find((key) => group[key] === member);
      const value = running ? (drive?.speeds.get(gear.id) ?? 0) * rpm : 0;
      const badge = role === 'input' ? 'Drive' : role === 'output' ? 'Output' : role === 'fixed' ? 'Fixed' : '';
      row.type = 'button'; row.className = 'mechanical-rpm-row';
      row.dataset.speedGear = gear.id;
      if (group === set && member) row.dataset.speedMember = member;
      row.setAttribute('aria-current', gear.id === selected ? 'true' : 'false');
      title.textContent = memberName(gear) + (badge ? ' · ' + badge : '') +
        (gear.kind === 'compound' ? ` · F${gearFloor(gear) + 1}–F${upperGearFloor(gear) + 1}` :
          gearFloor(gear) === activeFloor ? '' : ` · F${gearFloor(gear) + 1}`);
      status.textContent = gear.kind === 'rack' ? `${Math.abs(value * Math.PI / 30).toFixed(1)} mm/s · ${value < 0 ? 'Left' : value > 0 ? 'Right' : 'Stopped'}` :
        `${Math.abs(value).toFixed(1)} RPM · ${role === 'fixed' ? 'Fixed' : value < 0 ? 'CCW' : value > 0 ? 'CW' : 'Stopped'}`;
      row.append(title, status);
      row.addEventListener('click', () => selectGear(gear.id));
      return row;
    }));
    if (!order.length) container.textContent = 'Add a gear to measure its speed.';
  }
  function moveGraphics(turning) {
    if (model.hidden) {
      for (const gear of turning) graphicNodes.get(gear.id)?.setAttribute('transform', gearTransform(gear));
      const current = new Map(turning.map((gear) => [gear.id, gear]));
      for (const { clip, id, pair, gradient, circle } of clipNodes) {
        const gear = current.get(id);
        if (gear) clip.setAttribute('transform', gearTransform(gear));
        if (pair) {
          const pitch = gearContactPitch(contactAt(pair, current));
          for (const node of [gradient, circle]) { node.setAttribute('cx', pitch.x); node.setAttribute('cy', pitch.y); }
        }
      }
    } else view3d?.move(turning);
  }
  function halt(commit = true) {
    cancelAnimationFrame(driveFrame); driveFrame = undefined; previousTime = 0;
    if (commit && motionGears) {
      for (const [index, motion] of motionGears.entries()) {
        gears[index].angle = motion.angle;
        gears[index].x = motion.x; gears[index].y = motion.y;
        if (motion.kind === 'rack') gears[index].travel = motion.travel;
      }
    }
    motionGears = undefined; drive = undefined; running = false;
  }
  function spin(now) {
    driveFrame = undefined;
    if (!running || panel.hidden) { previousTime = 0; return; }
    const seconds = previousTime ? Math.min(.045, (now - previousTime) / 1000) : 0;
    previousTime = now;
    const atEnd = turnDrive(motionGears, drive, options().rpm * seconds * Math.PI / 30);
    moveGraphics(motionGears);
    if (atEnd) { halt(); draw(); save(); output.textContent += '\nRack reached its travel limit.'; return; }
    driveFrame = requestAnimationFrame(spin);
  }
  function resumeMotor() { if (running && driveFrame === undefined && !panel.hidden) driveFrame = requestAnimationFrame(spin); }
  function startMotor() {
    if (!sourceId) return;
    drive = buildDrive(sourceId);
    if (drive.locked) { output.textContent = 'The gear train is locked by an incompatible closed loop.'; drive = undefined; return; }
    motionGears = gears.map((gear) => ({ ...gear }));
    running = true;
    draw(); resumeMotor();
  }
  function draw() {
    const turning = motionGears ?? gears, settings = options();
    const links = gearConnections(turning, attachments, heights);
    const contacts = gearContacts(turning, settings.torque, settings.rpm, settings.friction, links);
    if (view3d && !model.hidden && !panel.hidden) view3d.update(turning, selected, settings.overlay ? contacts : [],
      { stressOnly: settings.stressOnly, floor: activeFloor, links, heights, floors: floorsInUse(), isVisible });
    sidebar.querySelector('[data-mechanical-floor-height]').textContent =
      `${floorHeight(heights, activeFloor).toFixed(1)} mm${!isVisible(activeFloor) ? ' · Hidden' : isolate ? ' · Isolated' : ''}`;
    if (model.hidden) {
      graphicNodes = new Map(); clipNodes = [];
      board.replaceChildren();
      const defs = svg('defs'), grid = svg('pattern', { id: 'gear-grid', width: 10, height: 10, patternUnits: 'userSpaceOnUse' });
      grid.append(svg('path', { d: 'M 10 0 L 0 0 0 10', fill: 'none', stroke: '#c5ded9', 'stroke-width': '.35' }));
      defs.append(grid);
      for (const [name, url] of Object.entries(materialImages)) {
        const material = svg('pattern', { id: 'gear-finish-' + name, width: 21, height: 21, patternUnits: 'userSpaceOnUse' });
        material.append(svg('image', { href: url, width: 21, height: 21 }));
        defs.append(material);
      }
      board.append(defs, svg('rect', { x: -1100000, y: -1100000, width: 2200000, height: 2200000, fill: 'url(#gear-grid)' }));
      const visible = isVisible(activeFloor) ? partsOnFloor(turning).sort((a, b) => Number(b.kind === 'carrier') - Number(a.kind === 'carrier')) : [];
      for (const gear of visible) {
        const g = svg('g', { transform: gearTransform(gear), 'data-gear': gear.id, 'data-floor': activeFloor + 1, 'data-stage': gear.stage });
        const assembly = assemblyOf(gear.id), member = componentOf(assembly, gear.id);
        if (assembly) g.dataset.planetPart = member || 'planet';
        const ink = { fill: 'url(#gear-finish-' + gear.material + ')',
          stroke: gear.id === selected ? '#087363' : '#365455', 'stroke-width': gear.id === selected ? '.9' : '.55' };
        const outline = gear.kind === 'internal' ? svg('path', { d: ringPath(gear), 'fill-rule': 'evenodd', ...ink }) :
          svg('polygon', { points: toothPath(gear), ...ink });
        g.append(outline);
        if (gear.kind !== 'rack' && gear.kind !== 'carrier') {
          g.append(svg('circle', { r: radius(gear), fill: 'none', stroke: '#d3f0e9', 'stroke-width': '.4', 'stroke-dasharray': '1 1' }));
          if (gear.bore > 0) g.append(svg('circle', { r: gear.bore / 2, fill: '#e8f4f1', stroke: '#1e5554', 'stroke-width': '.6' }));
          if (gear.kind !== 'internal') g.append(svg('path', { d: `M0 ${-gear.module * 2.6} V ${-radius(gear) * .79}`, stroke: '#e4fbf7', 'stroke-width': '1' }));
          if (gear.id === sourceId) g.append(svg('circle', { r: Math.max(gear.bore * .32, gear.module * 1.15), fill: '#168271', stroke: '#dbfff5', 'stroke-width': '.55' }));
        }
        if (settings.stressOnly && gear.id === selected) g.setAttribute('opacity', '.13');
        graphicNodes.set(gear.id, g);
        board.append(g);
      }
      for (const carrier of visible.filter(({ kind }) => kind === 'carrier')) {
        const overlay = svg('g', { class: 'mechanical-carrier-arms', 'data-carrier-overlay': carrier.id, transform: gearTransform(carrier) });
        for (let i = 0; i < 3; i++) {
          const angle = i * Math.PI * 2 / 3, x = carrier.orbitRadius * Math.cos(angle), y = carrier.orbitRadius * Math.sin(angle);
          overlay.append(svg('path', { d: `M0 0L${x} ${y}` }), svg('circle', { cx: x, cy: y, r: carrier.module }));
        }
        overlay.append(svg('circle', { r: carrier.module * 1.15 }));
        board.append(overlay);
        // The visible carrier arms follow the same pose as the plate.
        clipNodes.push({ clip: overlay, id: carrier.id });
      }
      if (settings.overlay && isVisible(activeFloor)) for (const [index, pair] of contacts.entries()) {
        if (gearFloor(pair.a) !== activeFloor) continue;
        const { segments } = gearContactOutlines(pair);
        for (const [side, { gear, pitch, spread, edges }] of segments.entries()) {
          const gradientId = `gear-spread-${index}-${side}`, clipId = `gear-clip-${index}-${side}`;
          const gradient = svg('radialGradient', { id: gradientId, gradientUnits: 'userSpaceOnUse', cx: pitch.x, cy: pitch.y, r: spread * 1.8 });
          for (const [offset, scale, alpha] of [[0, 1, .94], [.26, .64, .86], [.57, .33, .65], [.81, .10, .38], [1, 0, 0]]) {
            gradient.append(svg('stop', { offset, 'stop-color': stressColor(pair.contact * scale), 'stop-opacity': alpha }));
          }
          const clip = svg('clipPath', { id: clipId });
          const cut = gear.kind === 'internal' ? svg('path', { d: ringPath(gear), 'clip-rule': 'evenodd' }) :
            svg('polygon', { points: toothPath(gear) });
          cut.setAttribute('transform', gearTransform(gear));
          clip.append(cut);
          defs.append(clip, gradient);
          const circle = svg('circle', { cx: pitch.x, cy: pitch.y, r: spread * 1.8, fill: `url(#${gradientId})`,
            'clip-path': `url(#${clipId})`, 'pointer-events': 'none', class: 'gear-stress-spread' });
          clipNodes.push({ clip: cut, id: gear.id, pair: assemblyOf(gear.id) ? pair : null, gradient, circle });
          board.append(circle);
          if (!running) for (const { point, next, stress } of edges) board.append(svg('path', { d: `M${point.x} ${point.y}L${next.x} ${next.y}`,
            fill: 'none', stroke: stressColor(stress), 'stroke-width': Math.max(.62, pair.a.module * .30),
            'stroke-linecap': 'round', 'pointer-events': 'none', class: 'gear-contact-stress' }));
        }
      }
    }
    const contact = contacts.reduce((peak, item) => !peak || item.contact > peak.contact ? item : peak, null);
    output.textContent = contact
      ? `${contacts.length} meshed pair${contacts.length === 1 ? '' : 's'}\nPeak contact ${contact.contact.toFixed(1)} MPa · bending ${contact.bending.toFixed(1)} MPa\nSliding ${contact.sliding.toFixed(3)} m/s · friction loss ${contact.heat.toFixed(2)} W`
      : 'Bring compatible gears together or use Mesh with selected.';
    driveControls();
    drawRates();
    return contacts;
  }
  function inspect() {
    const selection = field('partner').value;
    const choices = gears.map((gear) => ({ id: gear.id, floor: onFloor(gear, activeFloor) ? activeFloor : gearFloor(gear), label: gear.kind === 'carrier' ? 'Carrier' :
      `${memberName(gear)} · ${gearTypes[gear.kind]} · ${gear.teeth} teeth` }));
    field('gear').replaceChildren(...choices.filter(({ floor }) => floor === activeFloor).map(({ id, label }) => new Option(label, id)));
    field('partner').replaceChildren(new Option('Choose a gear', ''), ...choices.filter(({ id }) => id !== selected)
      .map(({ id, label, floor }) => new Option(label + (floor === activeFloor ? '' : ` · Floor ${floor + 1}`), id)));
    field('partner').value = choices.some(({ id }) => id === selection) && selection !== selected ? selection : '';
    const gear = chosen();
    const assembly = gear && assemblyOf(gear.id);
    const roles = sidebar.querySelector('.mechanical-roles');
    roles.hidden = !assembly;
    if (assembly) for (const role of planetaryRoles) field('planet-' + role).value = assembly[role];
    sidebar.querySelector('[data-gear-floor]').textContent = 'Floor ' + (activeFloor + 1);
    actionButton('floor-up').disabled = activeFloor >= maxGearFloor;
    actionButton('floor-down').disabled = activeFloor <= 0;
    if (gear) field('gear').value = gear.id;
    for (const name of ['kind', 'teeth', 'module', 'width', 'bore', 'material', 'secondary', 'starts', 'hand']) {
      field(name).disabled = !gear || (name === 'kind' ? gear.kind === 'carrier' : Boolean(assembly && name !== 'material'));
      if (gear && gear[name] !== undefined) field(name).value = gear[name];
    }
    const show = { compound: gear?.kind === 'compound', worm: gear?.kind === 'worm',
      hand: ['helical', 'herringbone', 'double', 'spiral', 'zerol', 'spiral-miter', 'crossed'].includes(gear?.kind) };
    for (const label of sidebar.querySelectorAll('[data-gear-field]')) if (Object.hasOwn(show, label.dataset.gearField)) label.hidden = !show[label.dataset.gearField];
    field('mesh-stage').value = String(gear ? stageOnFloor(gear) : 0);
    field('bore').disabled ||= ['internal', 'rack'].includes(gear?.kind);
    field('teeth').disabled ||= gear?.kind === 'worm';
    updatePartner();
  }
  function updatePartner() {
    const gear = chosen(), partner = gears.find(({ id }) => id === field('partner').value);
    actionButton('link').disabled = !field('partner').value || !gear;
    actionButton('shaft').disabled = !partner || !gear || stagesOf(partner, heights).every((stage) => gearFloor(stage) === activeFloor);
  }
  function goFloor(next, id) {
    const previous = activeFloor;
    activeFloor = Math.round(number(next, 0, maxGearFloor, activeFloor));
    const visible = gearsOnFloor();
    selected = visible.find((gear) => gear.id === (id ?? selected))?.id ?? visible[0]?.id;
    try { localStorage.setItem(storage + '.floor', String(activeFloor)); } catch {}
    fit(); inspect(); draw();
    if (previous !== activeFloor && motionEnabled()) (model.hidden ? board : model).animate(
      [{ opacity: .7, translate: `0 ${previous < activeFloor ? 5 : -5}px` }, { opacity: 1, translate: 'none' }],
      { duration: 180, easing: 'ease-out' });
  }
  function selectGear(id, floor = activeFloor) {
    const gear = gears.find((item) => item.id === id);
    if (!gear) return;
    if (!onFloor(gear, floor)) floor = gearFloor(gear);
    if (floor !== activeFloor) { goFloor(floor, id); return; }
    selected = id; inspect(); draw();
  }
  function createCarrier(sun, orbit, angle, id) {
    return normalizedGear({ id, kind: 'carrier', x: sun.x, y: sun.y, floor: sun.floor, elevation: sun.elevation, angle,
      module: sun.module, width: Math.min(20, sun.module * 2.4), bore: sun.bore, pinHeight: sun.width, orbitRadius: orbit }, 0);
  }
  function validAssemblies(input, byId) {
    if (!Array.isArray(input)) return [];
    const seen = new Set(), output = [];
    for (const raw of input) {
      if (!raw || !Array.isArray(raw.planets) || raw.planets.length !== 3 ||
          !planetaryMembers.every((member) => planetaryRoles.some((role) => raw[role] === member))) continue;
      const ids = membersOf(raw);
      if (new Set(ids).size !== 6 || ids.some((id) => !byId.has(id) || seen.has(id))) continue;
      const sun = byId.get(raw.sun), ring = byId.get(raw.ring), carrier = byId.get(raw.carrier);
      if (sun.kind !== 'spur' || ring.kind !== 'internal' || carrier.kind !== 'carrier') continue;
      if (raw.planets.some((id) => {
        const planet = byId.get(id);
        return planet.kind !== 'idler' || planet.module !== sun.module || sun.teeth + planet.teeth * 2 !== ring.teeth;
      })) continue;
      output.push({ sun: raw.sun, ring: raw.ring, carrier: raw.carrier, planets: [...raw.planets], fixed: raw.fixed, input: raw.input, output: raw.output });
      for (const id of ids) seen.add(id);
    }
    return output;
  }
  function load(data) {
    halt(false);
    heights = restoreFloorHeights(data?.floorHeights);
    const byId = new Map();
    gears = Array.isArray(data?.gears) ? data.gears.map(normalizedGear).filter((gear) => {
      if (byId.has(gear.id)) return false;
      byId.set(gear.id, gear); return true;
    }) : structuredClone(defaultGears);
    planetary = validAssemblies(data?.planetary, byId);
    if (!Array.isArray(data?.planetary)) for (const { sun, ring, planets, start, orbit } of findLegacyPlanetarySets(gears)) {
      const id = 'carrier-' + ring.id.slice(0, 40);
      if (byId.has(id)) continue;
      const carrier = createCarrier(sun, orbit, start, id);
      byId.set(id, carrier); gears.push(carrier);
      planetary.push({ sun: sun.id, ring: ring.id, carrier: id, planets: planets.map((gear) => gear.id), fixed: 'carrier', input: 'sun', output: 'ring' });
    }
    attachments = Array.isArray(data?.attachments) ? data.attachments.filter((link) => link && link.a !== link.b &&
      byId.has(link.a) && byId.has(link.b) && (link.kind === 'shaft' || [0, 1].includes(link.stageA) && [0, 1].includes(link.stageB))) : [];
    if (data?.mechanicalVersion !== 2) {
      for (const link of [...attachments]) {
        if (link.kind === 'shaft') continue;
        const base = byId.get(link.a), target = byId.get(link.b);
        const [compound, peer] = link.stageA === 1 ? [base, target] : link.stageB === 1 ? [target, base] : [];
        if (compound?.kind === 'compound' && peer.kind !== 'compound' && !assemblyOf(peer.id) &&
            gearFloor(peer) === gearFloor(compound) && Math.abs(peer.elevation - compound.elevation - compound.width - compound.module) < .01) {
          peer.floor = upperGearFloor(compound);
          peer.elevation = 0;
        }
        if (!assemblyOf(target.id) && gearDriveKind(base, target) === 'bevel') {
          try { attachmentFor(base, target, false, link.stageA, link.stageB); } catch { /* Leave unsupported legacy placement editable. */ }
        }
      }
    }
    selected = gearsOnFloor()[0]?.id;
    const canDrive = (gear) => gear.kind !== 'rack' && !isPlanet(gear.id) && !isFixed(gear.id);
    sourceId = gears.find((gear) => gear.id === data?.sourceId && canDrive(gear))?.id ?? gears.find(canDrive)?.id;
    for (const [name, fallback] of [['torque', 2], ['rpm', 300], ['friction', .08]]) field(name).value = Number.isFinite(data?.[name]) ? data[name] : fallback;
    field('overlay').checked = data?.overlay !== false;
    field('stress-only').checked = data?.stressOnly === true;
    if (data?.gears) fit();
    inspect(); draw(); save();
  }
  function rotate(gear, delta) {
    return turnDrive(gears, buildDrive(gear.id), delta);
  }
  function isFixed(id) {
    const set = assemblyOf(id);
    return Boolean(set && set[set.fixed] === id);
  }
  function resizeTeeth(gear, count) {
    if (gear.kind === 'worm' || assemblyOf(gear.id)) return;
    return updateGear(gear, { teeth: number(count, gear.kind === 'rack' ? 4 : 12, 160, gear.teeth) });
  }
  function stepTeeth(gear, amount) {
    if (stageOnFloor(gear) === 1) return updateGear(gear, { secondary: gear.secondary + amount });
    return resizeTeeth(gear, gear.teeth + amount);
  }
  function setPhase(base, target, a, b, theta, mode) {
    if (mode === 'rack' || mode === 'worm') return;
    const sign = mode === 'internal' ? 1 : -1;
    const pitch = 2 * Math.PI / b.teeth;
    let first = mode === 'internal' && a.kind !== 'internal' ? theta + Math.PI : theta;
    let second = first + (mode === 'internal' ? 0 : Math.PI);
    if (mode === 'bevel') {
      const localAngle = (gear, mate) => {
        const [x, y, z] = shaftVector(gear), [dx, dy, dz] = shaftVector(mate);
        // Express the other shaft in the gear's own XZ plane using the same basis as the 3D pose.
        if (y === -1) return Math.atan2(-dx, dz);
        return Math.atan2(dx * (1 - x * x / (1 + y)) - dy * x - dz * x * z / (1 + y),
          dz * (1 - z * z / (1 + y)) - dy * z - dx * x * z / (1 + y));
      };
      first = localAngle(a, b); second = localAngle(b, a);
    }
    const phase = second + pitch / 2 + sign * (base.angle - first) * a.teeth / b.teeth;
    target.angle = phase + Math.round((target.angle - phase) / pitch) * pitch;
  }
  function attachmentFor(base, target, newPart = false, stageA = stageOnFloor(base), stageB) {
    if (isPlanet(base.id) || assemblyOf(target.id)) throw new Error('Choose a fixed-axis gear as the part to position.');
    const a = stagesOf(base, heights)[stageA];
    const b = stagesOf(target, heights)[stageB ?? stageOnFloor(target, a && gearFloor(a))];
    if (!a || !b || gearFloor(a) !== gearFloor(b)) throw new Error('Mesh gears on the same floor, or link their shafts across floors.');
    const type = gearDriveKind(a, b);
    if (!type || Math.abs(a.module - b.module) > .001) throw new Error('Choose a compatible gear with the same module.');
    if (type === 'internal' && Math.abs(a.teeth - b.teeth) < 8) throw new Error('A ring gear needs at least eight more teeth than its pinion.');
    if (type === 'internal' && (a.kind === 'internal' ? a.teeth < b.teeth : b.teeth < a.teeth)) throw new Error('The ring must be larger than its pinion.');
    const axisA = shaftAxis(a), axisB = shaftAxis(b);
    const perpendicular = ['bevel', 'worm', 'face', 'crossed'].includes(type);
    const axis = perpendicular ? axisB !== axisA ? axisB : axisA === 'Y' ? 'X' : 'Y' : 'Y';
    if (!perpendicular && axisA !== 'Y' || axis !== 'Y' && ['compound', 'rack'].includes(target.kind)) {
      throw new Error('This mesh needs a different shaft orientation.');
    }
    b.axis = axis;
    const spacing = gearSpacing(a, b, type);
    let theta = type === 'rack' ? (a.kind === 'rack' ? -1 : 1) * Math.PI / 2 : Math.atan2(target.y - base.y, target.x - base.x);
    if (newPart && type !== 'rack') {
      const candidates = [0, 2, -2, 1, -1, 3, -3, 4, -4, 5, -5, 6].map((index) => index * Math.PI / 6);
      theta = candidates.find((option) => partsOnFloor().every((gear) => gear.id === base.id || gearFloor(gear) !== gearFloor(a) ||
        Math.abs(gear.elevation - a.elevation) >= gear.width ||
        Math.hypot(base.x + spacing * Math.cos(option) - gear.x, base.y + spacing * Math.sin(option) - gear.y) >=
        radius(target) + radius(gear) - gear.module)) ?? candidates[0];
    }
    let x = base.x + (a.travel ?? 0) + Math.cos(theta) * spacing, y = base.y + Math.sin(theta) * spacing, elevation = a.elevation;
    if (type === 'bevel') {
      const [ax, ay, az] = bevelApex(a, b), [vx, vy, vz] = shaftVector(b), size = radius(a);
      x = ax - vx * size; y = az - vz * size; elevation = ay - vy * size;
    }
    if (b.stage === 1 && Math.abs(elevation - b.elevation) > .01) throw new Error('Align both stages to the same height before meshing.');
    Object.assign(target, { x, y, axis });
    if (b.stage === 0) target.elevation = elevation - floorHeight(heights, gearFloor(b));
    if (target.kind === 'rack') target.travel = 0;
    setPhase(base, target, a, b, theta, type);
    attachments = attachments.filter(({ a, b }) => !(a === base.id && b === target.id || a === target.id && b === base.id));
    attachments.push({ a: base.id, b: target.id, stageA: a.stage, stageB: b.stage });
  }
  function updateGear(gear, changes, orient = false) {
    const touches = ({ a, b }) => a === gear.id || b === gear.id;
    const prior = gearConnections(gears, attachments, heights).filter(({ first, second }) => first === gear || second === gear);
    const set = assemblyOf(gear.id);
    if (set && changes.kind !== undefined && changes.kind !== gear.kind) {
      planetary = planetary.filter((assembly) => assembly !== set);
    }
    const next = normalizedGear({ ...gear, ...changes }, 0);
    for (const key of ['travel', 'secondary', 'starts', 'upperFloor', 'orbitRadius', 'pinHeight']) if (!(key in next)) delete gear[key];
    Object.assign(gear, next);
    if (gear.kind === 'rack' && sourceId === gear.id) sourceId = gears.find(({ id, kind }) => kind !== 'rack' && !isPlanet(id) && !isFixed(id))?.id;
    const formerlyLinked = new Set(prior.map(({ first, second }) => (first === gear ? second : first).id));
    const fits = ({ a, b }) => gearConnections(gears, attachments, heights).some(({ first, second }) =>
      first.id === a && second.id === b || first.id === b && second.id === a);
    const pending = attachments.filter(touches);
    for (const { first, second, a, b, mode } of prior) {
      const peer = first === gear ? second : first;
      if (pending.some((link) => link.a === peer.id || link.b === peer.id)) continue;
      pending.push({ a: gear.id, b: peer.id, stageA: first === gear ? a.stage : b.stage,
        stageB: first === gear ? b.stage : a.stage, kind: mode === 'shaft' ? 'shaft' : undefined });
    }
    for (const link of pending) {
      if (fits(link)) continue;
      const forward = link.a === gear.id;
      const peer = gears.find(({ id }) => id === (forward ? link.b : link.a));
      if (peer && formerlyLinked.has(peer.id) && link.kind !== 'shaft' && !assemblyOf(peer.id)) {
        const original = { ...peer };
        try {
          attachmentFor(gear, peer, false, forward ? link.stageA : link.stageB, forward ? link.stageB : link.stageA);
          if (fits(link)) continue;
        } catch { /* The new gear can still be placed and edited independently. */ }
        Object.assign(peer, original);
      }
      attachments = attachments.filter((item) => !(item.a === gear.id && item.b === peer?.id || item.b === gear.id && item.a === peer?.id));
    }
    const lost = pending.filter((link) => !fits(link)).length;
    if (!onFloor(gear, activeFloor)) goFloor(gearFloor(gear), gear.id);
    const messages = [];
    if (set && !assemblyOf(gear.id)) messages.push('Planetary constraints released. The parts are still in the layout.');
    if (lost) messages.push(`${orient ? 'Gear rotated.' : 'Gear updated.'} Released ${lost} incompatible connection${lost === 1 ? '' : 's'}.`);
    return messages.join(' ');
  }
  function moveGear(gear, dx, dy) {
    const set = assemblyOf(gear.id), ids = set && new Set(membersOf(set));
    for (const part of ids ? gears.filter(({ id }) => ids.has(id)) : [gear]) {
      part.x += dx; part.y += dy;
    }
  }
  function moveToFloor(gear, offset) {
    const upper = stageOnFloor(gear) === 1;
    const next = activeFloor + offset;
    if (next < 0 || next > maxGearFloor) return;
    if (gear.kind === 'compound' && (upper ? next <= gearFloor(gear) : upperGearFloor(gear) + offset > maxGearFloor)) return;
    halt();
    if (upper) { gear.upperFloor = next; goFloor(next, gear.id); save(); return; }
    if (gear.kind === 'compound') gear.upperFloor += offset;
    const set = assemblyOf(gear.id), ids = set && new Set(membersOf(set));
    for (const part of ids ? gears.filter(({ id }) => ids.has(id)) : [gear]) part.floor = next;
    goFloor(next, gear.id); save();
  }
  function setRole(role, member) {
    const assembly = assemblyOf(selected);
    if (!assembly) return;
    const resume = running;
    halt();
    assignPlanetaryRole(assembly, role, member);
    sourceId = assembly[assembly.input];
    inspect(); draw(); save();
    if (resume) startMotor();
  }
  function linkShafts(base, target) {
    const a = stagesOf(base, heights)[stageOnFloor(base)];
    const b = target && stagesOf(target, heights).find((stage) => gearFloor(stage) !== gearFloor(a));
    if (!b || target === base) throw new Error('Choose a second gear on another floor.');
    if (base.kind === 'rack' || target.kind === 'rack' || shaftAxis(a) !== 'Y' || shaftAxis(b) !== 'Y' || isPlanet(base.id) || isPlanet(target.id)) {
      throw new Error('Link two upright gears or carriers on fixed shafts.');
    }
    moveGear(target, base.x - target.x, base.y - target.y);
    attachments = attachments.filter(({ a, b }) => !(a === base.id && b === target.id || a === target.id && b === base.id));
    attachments.push({ a: base.id, b: target.id, kind: 'shaft', stageA: a.stage, stageB: b.stage });
  }
  const position = (event) => new DOMPoint(event.clientX, event.clientY).matrixTransform(board.getScreenCTM().inverse());
  let contextStart;
  board.addEventListener('pointerdown', (event) => {
    if (![0, 2].includes(event.button)) return;
    const gear = gears.find(({ id }) => id === event.target.closest('[data-gear]')?.dataset.gear);
    if (event.button === 2) contextStart = { x: event.clientX, y: event.clientY, gear: gear?.id, moved: false };
    board.focus({ preventScroll: true });
    if (!gear) {
      const { width, height } = board.getBoundingClientRect();
      drag = { pan: true, x: event.clientX, y: event.clientY, bounds: [...bounds], scale: Math.max(bounds[2] / width, bounds[3] / height) };
      board.setPointerCapture(event.pointerId);
      return;
    }
    if (running && event.button !== 2) halt();
    selected = gear.id;
    drag = { gear, point: position(event), move: event.button === 2 };
    event.preventDefault();
    board.setPointerCapture(event.pointerId);
    inspect(); draw();
  });
  board.addEventListener('pointermove', (event) => {
    if (!drag) return;
    if (contextStart && event.buttons === 2 && Math.hypot(event.clientX - contextStart.x, event.clientY - contextStart.y) > 5) contextStart.moved = true;
    if (drag.pan) {
      const [x, y, w, h] = drag.bounds;
      setBounds([x - (event.clientX - drag.x) * drag.scale, y - (event.clientY - drag.y) * drag.scale, w, h]);
      return;
    }
    if (drag.move && !contextStart?.moved) return;
    if (drag.move && running) halt();
    const { gear, point } = drag, next = position(event);
    if (drag.move) moveGear(gear, next.x - point.x, next.y - point.y);
    else {
      const delta = Math.atan2(next.y - gear.y, next.x - gear.x) - Math.atan2(point.y - gear.y, point.x - gear.x);
      rotate(gear, gear.kind === 'rack' ? next.x - point.x : Math.atan2(Math.sin(delta), Math.cos(delta)));
    }
    drag.point = next;
    draw();
  });
  board.addEventListener('lostpointercapture', () => { if (drag) save(); drag = undefined; });
  board.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    if (contextStart?.moved || contextStart && Math.hypot(contextStart.x - event.clientX, contextStart.y - event.clientY) > 5) return;
    showWheel(event, contextStart?.gear);
  });
  board.addEventListener('keydown', (event) => {
    if (event.key.toLowerCase() === 'm' || event.key === 'F10' && event.shiftKey) {
      event.preventDefault(); showWheel();
    } else if (['PageUp', 'PageDown'].includes(event.key)) {
      event.preventDefault(); goFloor(activeFloor + (event.key === 'PageUp' ? 1 : -1));
    }
  });
  let lastWheel = 0;
  board.addEventListener('wheel', (event) => {
    const gear = gears.find(({ id }) => id === event.target.closest('[data-gear]')?.dataset.gear);
    if (!event.deltaY) return;
    event.preventDefault();
    if (!gear || event.ctrlKey) {
      const mark = position(event), [x, y, width, height] = bounds;
      const scale = Math.max(12 / width, Math.min(300000 / width, Math.exp(Math.sign(event.deltaY) * .14)));
      setBounds([mark.x + (x - mark.x) * scale, mark.y + (y - mark.y) * scale, width * scale, height * scale]);
      return;
    }
    if (event.timeStamp - lastWheel < 45 && lastWheel) return;
    lastWheel = event.timeStamp;
    if (assemblyOf(gear.id)) return;
    if (running) halt();
    selected = gear.id;
    stepTeeth(gear, -Math.sign(event.deltaY));
    inspect(); draw(); save();
  }, { passive: false });
  sidebar.addEventListener('change', (event) => {
    const name = event.target.name, gear = chosen();
    if (name === 'partner') { updatePartner(); return; }
    if (name?.startsWith('planet-')) { setRole(name.slice(7), event.target.value); return; }
    if (name === 'new-kind') return;
    if (name === 'mesh-stage' && gear?.kind === 'compound') {
      goFloor(field(name).value === '1' ? upperGearFloor(gear) : gearFloor(gear), gear.id);
      return;
    }
    if (name === 'gear') { selected = field('gear').value; inspect(); draw(); return; }
    if (running && ['teeth', 'kind', 'module', 'width', 'bore', 'material', 'secondary', 'starts', 'hand'].includes(name)) halt();
    let notice;
    if (gear && name === 'teeth') notice = resizeTeeth(gear, read(name));
    if (gear && ['kind', 'secondary'].includes(name) && gear.kind !== 'carrier') {
      notice = updateGear(gear, { [name]: name === 'kind' ? field(name).value : read(name) });
    } else if (gear && ['module', 'width', 'bore', 'material', 'starts', 'hand'].includes(name)) {
      const value = name === 'material' ? field(name).value : name === 'hand' ? Number(field(name).value) : read(name);
      Object.assign(gear, normalizedGear({ ...gear, [name]: value }, 0));
    }
    if (running && !options().rpm) halt();
    inspect(); draw(); save();
    if (notice) output.textContent = notice;
  });
  let dialAngle = 0;
  function turnKnob(delta, dragging = false) {
    const gear = gears.find(({ id }) => id === sourceId) ?? chosen();
    if (!gear) return;
    if (running) halt();
    const plan = dragging ? knobDrag.plan : buildDrive(gear.id);
    turnDrive(gears, plan, gear.kind === 'rack' ? delta * gear.module * 3 : delta);
    dialAngle = (dialAngle + delta + Math.PI * 2) % (Math.PI * 2);
    knob.style.setProperty('--gear-knob-angle', dialAngle + 'rad');
    knob.setAttribute('aria-valuenow', Math.min(359, Math.round(dialAngle / radians)));
    if (dragging) moveGraphics(gears); else draw();
  }
  function knobPoint(event) {
    const { x, y, width, height } = knob.getBoundingClientRect();
    return Math.atan2(event.clientY - y - height / 2, event.clientX - x - width / 2);
  }
  knob.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    if (running) { halt(); draw(); }
    knob.focus({ preventScroll: true });
    knobDrag = { pointer: event.pointerId, angle: knobPoint(event),
      plan: buildDrive(sourceId ?? selected) };
    board.classList.add('mechanical-turning');
    knob.setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  knob.addEventListener('pointermove', (event) => {
    if (knobDrag?.pointer !== event.pointerId) return;
    const angle = knobPoint(event), delta = angle - knobDrag.angle;
    knobDrag.angle = angle;
    turnKnob(Math.atan2(Math.sin(delta), Math.cos(delta)), true);
  });
  knob.addEventListener('lostpointercapture', () => {
    board.classList.remove('mechanical-turning');
    if (knobDrag) { draw(); save(); }
    knobDrag = undefined;
  });
  knob.addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowDown', 'ArrowRight', 'ArrowUp'].includes(event.key)) return;
    event.preventDefault(); event.stopPropagation();
    turnKnob((['ArrowRight', 'ArrowUp'].includes(event.key) ? 1 : -1) * (event.shiftKey ? 30 : 5) * radians);
    save();
  });
  async function perform(action, data = {}) {
    const base = chosen();
    if (action === 'wheel') { showWheel(); return; }
    if (action === 'role') { setRole(data.role, data.member); return; }
    if (action === 'floor-up' || action === 'floor-down') { goFloor(activeFloor + (action === 'floor-up' ? 1 : -1)); return; }
    if (['floor-hide', 'floor-show', 'floor-isolate', 'floor-show-all'].includes(action)) {
      if (action === 'floor-hide') hiddenFloors.add(activeFloor);
      if (action === 'floor-show' || action === 'floor-isolate') hiddenFloors.delete(activeFloor);
      if (action === 'floor-isolate') isolate = true;
      if (action === 'floor-show-all') { hiddenFloors.clear(); isolate = false; }
      try { localStorage.setItem(storage + '.visibility', JSON.stringify({ hidden: [...hiddenFloors], isolate })); } catch {}
      draw(); return;
    }
    if (action === 'floor-heights') {
      hiddenFloors.delete(activeFloor);
      if (model.hidden) await perform('view');
      else draw();
      model.querySelector(`[data-floor-handle="${activeFloor + 1}"]`)?.focus();
      return;
    }
    if (base && (action === 'move-up' || action === 'move-down')) {
      moveToFloor(base, action === 'move-up' ? 1 : -1); return;
    }
    if (action === 'properties' || action === 'gear-type') {
      const fieldToFocus = action === 'gear-type' ? field('kind') : assemblyOf(selected) ? field('material') : field('teeth');
      fieldToFocus.scrollIntoView({ block: 'nearest' });
      fieldToFocus.focus({ preventScroll: true }); return;
    }
    if (base && ['axis-y', 'axis-x', 'axis-z', 'axis-flip', 'phase-plus', 'phase-minus'].includes(action)) {
      halt();
      let notice;
      if (action.startsWith('phase-')) rotate(base, (action === 'phase-plus' ? 15 : -15) * radians);
      else notice = updateGear(base, action === 'axis-flip' ? { flip: !base.flip } : { axis: action.at(-1).toUpperCase() }, true);
      inspect(); draw(); save();
      if (notice) output.textContent = notice;
      return;
    }
    if (base && (action === 'teeth-more' || action === 'teeth-fewer')) {
      halt();
      stepTeeth(base, action === 'teeth-more' ? 1 : -1); inspect(); draw(); save(); return;
    }
    if (action === 'view') {
      const next = model.hidden;
      try {
        if (next) view3d ??= createGearScene(model, gearOutline, {
          select: selectGear,
          menu: showWheel,
          floor: (delta) => goFloor(activeFloor + delta),
          selectFloor: (floor) => { if (floor !== activeFloor) goFloor(floor); },
          height: (floor, value) => {
            heights = setFloorHeight(heights, floorsInUse(), floor, value);
            draw();
          },
          saveHeight: save,
          move(gear, dx, dy) {
            if (running) halt();
            const actual = gears.find(({ id }) => id === gear.id);
            if (actual) { moveGear(actual, dx, dy); draw(); }
          },
          rotate(gear, angle) {
            if (running) halt();
            rotate(gears.find(({ id }) => id === gear.id) ?? gear, angle); draw();
          },
          finish() { draw(); save(); },
          teeth(gear, delta) {
            if (assemblyOf(gear.id)) return;
            if (running) halt();
            selectGear(gear.id, gearFloor(gear));
            const actual = chosen(); if (!actual) return;
            stepTeeth(actual, delta); inspect(); draw(); save();
          },
        });
        board.toggleAttribute('hidden', next);
        model.toggleAttribute('hidden', !next);
        actionButton('view').setAttribute('aria-pressed', String(next));
        actionButton('view').textContent = next ? '2D layout' : '3D preview';
        draw();
        if (next) view3d.focus();
      } catch (error) { output.textContent = '3D preview unavailable. ' + error.message; }
      return;
    }
    if (action === 'fit') { fit(); draw(); return; }
    if (action === 'source' && base && base.kind !== 'rack' && !isPlanet(base.id)) {
      const assembly = assemblyOf(base.id);
      if (assembly) setRole('input', componentOf(assembly, base.id));
      else { halt(); sourceId = base.id; draw(); save(); }
      return;
    }
    if (action === 'drive') { if (running) { halt(); draw(); save(); } else startMotor(); return; }
    if (action === 'send' || action === 'send-model') {
      try {
        if (!gears.length) throw new Error('Add a gear before sending it to CNC Designer.');
        const parts = motionGears ?? gears;
        if (action === 'send') sendToDesigner?.(structuredClone(parts));
        else await sendToModel?.(gearModelAssets(parts, gearOutline, heights, gearConnections(parts, attachments, heights)));
      } catch (error) { output.textContent = error.message; }
      return;
    }
    if (action === 'remove' && base) {
      halt();
      const set = assemblyOf(base.id), ids = new Set(set ? membersOf(set) : [base.id]);
      planetary = planetary.filter((assembly) => assembly !== set);
      gears = gears.filter(({ id }) => !ids.has(id)); selected = gearsOnFloor()[0]?.id;
      attachments = attachments.filter(({ a, b }) => !ids.has(a) && !ids.has(b));
      if (ids.has(sourceId)) sourceId = gears.find(({ id, kind }) => kind !== 'rack' && !isPlanet(id) && !isFixed(id))?.id;
    }
    if (action === 'planetary') {
      halt();
      const module = base?.module ?? 2;
      const right = gearsOnFloor().reduce((edge, gear) => Math.max(edge, gear.x + (gear.travel ?? 0) + extent(gear)), -Infinity);
      const x = Number.isFinite(right) ? right + 40 * module : 110, y = base?.y ?? 70;
      const add = (kind, teeth, x, y) => normalizedGear({ id: crypto.randomUUID(), kind, teeth, module, x, y, floor: activeFloor }, 0);
      const sun = add('spur', 24, x, y), ring = add('internal', 60, x, y);
      const spacing = 21 * module;
      const planets = [0, 1, 2].map((index) => {
        const theta = index * Math.PI * 2 / 3;
        const planet = add('idler', 18, x + Math.cos(theta) * spacing, y + Math.sin(theta) * spacing);
        setPhase(sun, planet, sun, planet, theta, 'external');
        return planet;
      });
      setPhase(planets[0], ring, planets[0], ring, Math.PI, 'internal');
      const carrier = createCarrier(sun, spacing, 0, crypto.randomUUID());
      planetary.push({ sun: sun.id, ring: ring.id, carrier: carrier.id, planets: planets.map(({ id }) => id),
        fixed: 'ring', input: 'sun', output: 'carrier' });
      gears.push(ring, sun, ...planets, carrier); selected = sun.id; sourceId = sun.id; fit();
    }
    if (action === 'right-angle') {
      halt();
      const edge = partsOnFloor().reduce((x, part) => Math.max(x, part.x + extent(part)), 90);
      const driver = normalizedGear({ id: crypto.randomUUID(), kind: 'miter', floor: activeFloor,
        x: edge + 85, y: base?.y ?? 70, axis: 'Y' }, 0);
      const outputGear = normalizedGear({ ...driver, id: crypto.randomUUID(), axis: 'X' }, 0);
      attachmentFor(driver, outputGear, true);
      gears.push(driver, outputGear); selected = driver.id; sourceId = driver.id; fit();
    }
    if (['link', 'shaft'].includes(action) && base) {
      halt();
      const target = gears.find(({ id }) => id === field('partner').value);
      if (!target) {
        field('partner').scrollIntoView({ block: 'nearest' }); field('partner').focus();
        output.textContent = 'Choose a second gear, then apply the connection.';
        return;
      }
      try { if (action === 'shaft') linkShafts(base, target); else attachmentFor(base, target); }
      catch (error) { output.textContent = error.message; return; }
    }
    if (['add', 'mesh'].includes(action)) {
      halt();
      const companions = { worm: 'worm-wheel', 'worm-wheel': 'worm', internal: 'spur', rack: 'spur',
        bevel: 'bevel', miter: 'miter', spiral: 'spiral', zerol: 'zerol', 'spiral-miter': 'spiral-miter', helical: 'helical', double: 'double',
        herringbone: 'herringbone', crown: 'spur', crossed: 'crossed' };
      const kind = field('new-kind').value || (action === 'mesh' && companions[base?.kind]) || 'spur';
      const teeth = kind === 'internal' ? Math.max(56, (base?.teeth ?? 0) + 32) :
        ['miter', 'spiral-miter'].includes(kind) && base ? base.teeth : kind === 'rack' ? 14 : 16;
      const gear = normalizedGear({ id: crypto.randomUUID(), kind, floor: activeFloor, x: bounds[0] + bounds[2] * .38, y: bounds[1] + bounds[3] * .3,
        teeth, module: base?.module, hand: (kind === 'crossed' ? 1 : -1) * (base?.hand ?? -1) }, 0);
      if (action === 'mesh' && base) {
        try { attachmentFor(base, gear, true); } catch (error) { output.textContent = error.message; return; }
      }
      gears.push(gear); selected = gear.id;
      if (!sourceId && gear.kind !== 'rack') sourceId = gear.id;
      const span = gear.kind === 'rack' ? rackLength(gear) / 2 : radius(gear) + (gear.kind === 'internal' ? 3.6 : 1) * gear.module;
      if (gear.x - span < bounds[0] || gear.x + span > bounds[0] + bounds[2] ||
          gear.y - span < bounds[1] || gear.y + span > bounds[1] + bounds[3]) fit();
    }
    if (action) { inspect(); draw(); save(); }
  }
  const wheel = installMechanicalWheel(panel, () => model.hidden ? board : model.querySelector('canvas'), perform, (action) => {
    const gear = chosen(), assembly = gear && assemblyOf(gear.id);
    if (action === 'roles') return Boolean(assembly);
    if (action === 'gear-type') return Boolean(gear && gear.kind !== 'carrier');
    if (action.startsWith('axis-')) return Boolean(gear && !assembly && !['rack', 'compound', 'carrier'].includes(gear.kind));
    if (action.startsWith('phase-')) return Boolean(gear && gear.kind !== 'rack' && !isFixed(gear.id));
    if (action === 'floor-up' || action === 'move-up') return activeFloor < maxGearFloor && (action === 'floor-up' || Boolean(gear));
    if (action === 'floor-down' || action === 'move-down') return activeFloor > 0 && (action === 'floor-down' || Boolean(gear));
    if (action === 'teeth-more' || action === 'teeth-fewer') return Boolean(gear && !assembly && gear.kind !== 'worm');
    if (action === 'source' || action === 'drive') return !actionButton(action).disabled || action === 'drive' && running;
    if (action === 'mesh') return Boolean(gear && gear.kind !== 'carrier' && !isPlanet(gear.id));
    if (['remove', 'properties', 'link', 'shaft'].includes(action)) return Boolean(gear);
    return true;
  });
  function showWheel(event, id) { if (id) selectGear(id); wheel.show(event); }
  sidebar.addEventListener('click', (event) => { void perform(event.target.closest('[data-action]')?.dataset.action); });
  try { load(JSON.parse(localStorage.getItem(storage))); } catch { load(); }
  return { snapshot, load, refresh() { draw(); resumeMotor(); } };
}
