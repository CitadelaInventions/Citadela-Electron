import { getComponentDefinition } from './componentCatalog.js';
import { terminalName } from './terminalNames.js';
import { getOrthogonalPreviewPolyline, getWireWorldPolyline } from './editorScene.js';
import { UNO_BOARD } from './arduinoUno.js';
import { boardExtentForDocument, editableBoundsForExtent,
  DEFAULT_BOARD_EXTENT, EDITOR_SNAP_STEP, WORKSPACE_GRID_STEP } from './editorBoardBounds.js';

const SVG = 'http://www.w3.org/2000/svg';
const HOME = { x: -9, y: -5.75, width: 18, height: 11.5 };

function node(parent, tag, attrs = {}, text = null) {
  const element = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, String(value));
  if (text !== null) element.textContent = String(text);
  parent.appendChild(element);
  return element;
}

function line(parent, x1, y1, x2, y2, className = 'schematic-symbol') {
  return node(parent, 'line', { x1, y1, x2, y2, class: className });
}

function path(parent, d, className = 'schematic-symbol') {
  return node(parent, 'path', { d, class: className });
}

function text(parent, value, x = 0, y = 0, className = 'schematic-text') {
  return node(parent, 'text', { x, y, class: className }, value);
}

function componentLabel(component, definition) {
  const p = component.params || {};
  switch (definition.electricalModel ?? component.type) {
    case 'vsource': return `${p.voltage ?? definition.defaults.voltage} V`;
    case 'acsource': return `${p.amplitude ?? definition.defaults.amplitude} V AC`;
    case 'isource': return `${p.current ?? definition.defaults.current} A`;
    case 'resistor': return `${p.resistance ?? definition.defaults.resistance} Ω`;
    case 'capacitor': return `${p.capacitance ?? definition.defaults.capacitance} F`;
    case 'inductor': return `${p.inductance ?? definition.defaults.inductance} H`;
    case 'potentiometer': return `${p.resistance ?? definition.defaults.resistance} Ω`;
    case 'battery': return `${p.voltage ?? definition.defaults.voltage} V battery`;
    case 'thermistor': return `${p.resistanceAt25 ?? definition.defaults.resistanceAt25} Ω @ 25°C`;
    case 'photoresistor': return `Light ${p.lightLevel ?? definition.defaults.lightLevel}`;
    case 'dc_motor': return 'DC motor';
    case 'arduino_uno': return 'Arduino Uno';
    case 'arduino_nano': return 'Arduino Nano';
    case 'rgb_led': return 'RGB LED';
    case 'servo': return 'Servo motor';
    case 'ptc_thermistor': return `${p.resistanceAt25 ?? definition.defaults.resistanceAt25} Ω @ 25°C`;
    case 'rtd_sensor': return `${p.resistanceAt0 ?? definition.defaults.resistanceAt0} Ω @ 0°C`;
    case 'strain_gauge': return `${p.resistance ?? definition.defaults.resistance} Ω`;
    case 'varistor': return `${p.clampVoltage ?? definition.defaults.clampVoltage} V clamp`;
    case 'solar_cell': return `${p.lightCurrent ?? definition.defaults.lightCurrent} A light`;
    case 'thermocouple': return `${p.hotTemperature ?? definition.defaults.hotTemperature} °C hot`;
    case 'spdt_switch': return p.toB ? 'COM → B' : 'COM → A';
    case 'bridge_rectifier': return 'AC → DC bridge';
    case 'phototransistor': return `Light ${p.lightLevel ?? definition.defaults.lightLevel}`;
    default: return component.name || definition.label;
  }
}

function symbol(group, component, definition) {
  const type = definition.visualModel ?? component.type;
  const stroke = 'schematic-symbol';
  const accent = 'schematic-symbol-accent';
  const lead = (x1, y1, x2, y2) => line(group, x1, y1, x2, y2);
  const horizontalLeads = () => {
    lead(-0.65, 0, -0.45, 0);
    lead(0.45, 0, 0.65, 0);
  };

  if (type === 'ground') {
    lead(0, -0.65, 0, -0.15);
    line(group, -0.36, -0.14, 0.36, -0.14, accent);
    line(group, -0.25, 0.03, 0.25, 0.03, accent);
    line(group, -0.12, 0.2, 0.12, 0.2, accent);
  } else if (type === 'battery') {
    lead(0, -0.65, 0, -0.28);
    lead(0, 0.28, 0, 0.65);
    line(group, -0.34, -0.25, 0.34, -0.25, accent);
    line(group, -0.20, -0.08, 0.20, -0.08, stroke);
    line(group, -0.34, 0.09, 0.34, 0.09, accent);
    line(group, -0.20, 0.26, 0.20, 0.26, stroke);
    text(group, '+', 0.40, -0.27);
  } else if (['vsource', 'acsource'].includes(type)) {
    lead(0, -0.65, 0, -0.37);
    lead(0, 0.37, 0, 0.65);
    node(group, 'circle', { cx: 0, cy: 0, r: 0.37, class: 'schematic-symbol-fill' });
    if (type === 'vsource') {
      text(group, '+', 0, -0.17);
      text(group, '−', 0, 0.18);
    } else text(group, '~', 0, 0, 'schematic-text');
  } else if (type === 'isource') {
    horizontalLeads();
    node(group, 'circle', { cx: 0, cy: 0, r: 0.37, class: 'schematic-symbol-fill' });
    line(group, -0.18, 0, 0.2, 0, accent);
    path(group, 'M.06 -.12 L.23 0 L.06 .12', accent);
  } else if (type === 'solar_cell' || type === 'thermocouple') {
    horizontalLeads();
    node(group, 'circle', { cx: 0, cy: 0, r: 0.37, class: 'schematic-symbol-fill' });
    text(group, type === 'solar_cell' ? 'PV' : 'TC', 0, 0);
    if (type === 'solar_cell') {
      path(group, 'M-.23 -.57 L-.10 -.39 M-.10 -.39 L-.20 -.42 M-.10 -.39 L-.11 -.50', accent);
      path(group, 'M.01 -.60 L.14 -.42 M.14 -.42 L.04 -.45 M.14 -.42 L.13 -.53', accent);
    }
  } else if (type === 'logic_input' || type === 'clock') {
    node(group, 'rect', { x: -0.48, y: -0.34, width: 0.96, height: 0.68, rx: 0.08,
      class: 'schematic-symbol-fill' });
    lead(0.48, 0, 0.65, 0);
    text(group, type === 'clock' ? 'CLK' : component.params?.value ? '1' : '0', 0, 0);
  } else if (type === 'resistor' || type === 'potentiometer') {
    horizontalLeads();
    path(group, 'M-.45 0 L-.35 -.17 L-.23 .17 L-.11 -.17 L.01 .17 L.13 -.17 L.25 .17 L.36 -.17 L.45 0');
    if (type === 'potentiometer') {
      lead(0, -0.65, 0, -0.31);
      path(group, 'M-.11 -.39 L0 -.27 L.11 -.39', accent);
    }
  } else if (type === 'thermistor' || type === 'photoresistor') {
    horizontalLeads();
    path(group, 'M-.45 0 L-.32 -.17 L-.19 .17 L-.06 -.17 L.07 .17 L.20 -.17 L.33 .17 L.45 0');
    if (type === 'thermistor') {
      line(group, -0.38, 0.31, 0.37, -0.31, accent);
      text(group, 'T', 0.36, -0.31);
    } else {
      path(group, 'M-.27 -.55 L-.13 -.30 M-.13 -.30 L-.24 -.35 M-.13 -.30 L-.12 -.41', accent);
      path(group, 'M.02 -.58 L.16 -.33 M.16 -.33 L.05 -.38 M.16 -.33 L.17 -.44', accent);
    }
  } else if (['ptc_thermistor', 'rtd_sensor', 'strain_gauge', 'varistor'].includes(type)) {
    horizontalLeads();
    path(group, 'M-.45 0 L-.32 -.17 L-.19 .17 L-.06 -.17 L.07 .17 L.20 -.17 L.33 .17 L.45 0');
    text(group, type === 'ptc_thermistor' ? 'PTC' : type === 'rtd_sensor' ? 'RTD'
      : type === 'strain_gauge' ? 'SG' : 'MOV', 0, -0.36);
  } else if (type === 'capacitor') {
    lead(-0.65, 0, -0.14, 0);
    lead(0.14, 0, 0.65, 0);
    line(group, -0.14, -0.36, -0.14, 0.36, accent);
    line(group, 0.14, -0.36, 0.14, 0.36, accent);
  } else if (type === 'inductor') {
    lead(-0.65, 0, -0.43, 0);
    lead(0.43, 0, 0.65, 0);
    path(group, 'M-.43 0 C-.43 -.3 -.22 -.3 -.22 0 C-.22 -.3 0 -.3 0 0 C0 -.3 .22 -.3 .22 0 C.22 -.3 .43 -.3 .43 0', accent);
  } else if (['diode', 'schottky', 'zener', 'led', 'photodiode'].includes(type)) {
    horizontalLeads();
    path(group, 'M-.38 -.31 L.12 0 L-.38 .31 Z', 'schematic-symbol-fill');
    line(group, 0.13, -0.32, 0.13, 0.32, accent);
    if (type === 'zener') path(group, 'M.03 -.32 L.13 -.32 L.22 -.24 M.05 .31 L.13 .31 L.22 .23', accent);
    if (type === 'schottky') path(group, 'M.03 -.32 L.13 -.32 L.13 -.42 M.13 .31 L.13 .41 L.22 .41', accent);
    if (type === 'led' || type === 'photodiode') {
      const incoming = type === 'photodiode';
      const d1 = incoming ? 'M.30 -.47 L.04 -.28 M.04 -.28 L.13 -.27 M.04 -.28 L.07 -.37'
        : 'M-.05 -.32 L.22 -.52 M.22 -.52 L.13 -.52 M.22 -.52 L.19 -.43';
      const d2 = incoming ? 'M.47 -.30 L.21 -.11 M.21 -.11 L.30 -.10 M.21 -.11 L.24 -.20'
        : 'M.12 -.15 L.39 -.35 M.39 -.35 L.30 -.35 M.39 -.35 L.36 -.26';
      path(group, d1, accent);
      path(group, d2, accent);
    }
  } else if (['npn', 'pnp'].includes(type)) {
    node(group, 'circle', { cx: 0.04, cy: 0, r: 0.39, class: 'schematic-symbol-fill' });
    lead(-0.65, 0, -0.17, 0);
    line(group, -0.17, -0.30, -0.17, 0.30, accent);
    lead(-0.17, -0.13, 0.38, -0.65);
    lead(-0.17, 0.13, 0.38, 0.65);
    path(group, type === 'npn' ? 'M.15 .41 L.32 .57 L.09 .53' : 'M.16 .42 L-.04 .35 L.02 .57', accent);
  } else if (['nmos', 'pmos'].includes(type)) {
    node(group, 'rect', { x: -0.45, y: -0.39, width: 0.78, height: 0.78, rx: 0.08,
      class: 'schematic-symbol-fill' });
    lead(-0.65, 0, -0.25, 0);
    line(group, -0.25, -0.28, -0.25, 0.28, accent);
    line(group, -0.05, -0.28, -0.05, 0.28, accent);
    lead(-0.05, -0.23, 0.38, -0.65);
    lead(-0.05, 0.23, 0.38, 0.65);
    text(group, type === 'nmos' ? 'N' : 'P', 0.18, 0);
  } else if (['and', 'nand', 'or', 'nor', 'xor', 'xnor', 'not'].includes(type)) {
    if (type === 'not') {
      lead(-0.65, 0, -0.40, 0);
      path(group, 'M-.40 -.34 L.36 0 L-.40 .34 Z', 'schematic-symbol-fill');
      node(group, 'circle', { cx: 0.43, cy: 0, r: 0.07, class: 'schematic-symbol-fill' });
      lead(0.50, 0, 0.65, 0);
    } else {
      lead(-0.65, -0.35, -0.42, -0.35);
      lead(-0.65, 0.35, -0.42, 0.35);
      const isOr = ['or', 'nor', 'xor', 'xnor'].includes(type);
      path(group, isOr
        ? 'M-.42 -.38 Q-.05 -.45 .40 0 Q-.05 .45 -.42 .38 Q-.15 0 -.42 -.38 Z'
        : 'M-.42 -.38 L-.02 -.38 C.38 -.38 .40 -.14 .40 0 C.40 .14 .38 .38 -.02 .38 L-.42 .38 Z',
      'schematic-symbol-fill');
      if (['xor', 'xnor'].includes(type)) path(group, 'M-.50 -.38 Q-.23 0 -.50 .38', accent);
      if (['nand', 'nor', 'xnor'].includes(type)) {
        node(group, 'circle', { cx: 0.47, cy: 0, r: 0.07, class: 'schematic-symbol-fill' });
        lead(0.54, 0, 0.65, 0);
      } else lead(0.40, 0, 0.65, 0);
    }
    text(group, type.toUpperCase().slice(0, 2), 0.01, 0);
  } else if (type === 'comparator' || type === 'opamp') {
    path(group, 'M-.42 -.42 L.44 0 L-.42 .42 Z', 'schematic-symbol-fill');
    lead(-0.65, -0.35, -0.42, -0.35);
    lead(-0.65, 0.35, -0.42, 0.35);
    lead(0.44, 0, 0.65, 0);
    text(group, '+', -0.30, -0.20);
    text(group, '−', -0.30, 0.19);
  } else if (type === 'switch') {
    lead(-0.65, 0, -0.34, 0);
    lead(0.34, 0, 0.65, 0);
    node(group, 'circle', { cx: -0.34, cy: 0, r: 0.07, class: 'schematic-symbol-fill' });
    node(group, 'circle', { cx: 0.34, cy: 0, r: 0.07, class: 'schematic-symbol-fill' });
    line(group, -0.30, 0, 0.30, component.params?.closed ? 0 : -0.25, accent);
  } else if (type === 'spdt_switch') {
    lead(-0.65, 0, -0.34, 0);
    lead(0.34, -0.35, 0.65, -0.35);
    lead(0.34, 0.35, 0.65, 0.35);
    node(group, 'circle', { cx: -0.34, cy: 0, r: 0.06, class: 'schematic-symbol-fill' });
    node(group, 'circle', { cx: 0.34, cy: -0.35, r: 0.06, class: 'schematic-symbol-fill' });
    node(group, 'circle', { cx: 0.34, cy: 0.35, r: 0.06, class: 'schematic-symbol-fill' });
    line(group, -0.30, 0, 0.30, component.params?.toB ? 0.35 : -0.35, accent);
  } else if (type === 'pushbutton') {
    lead(-0.65, 0, -0.30, 0);
    lead(0.30, 0, 0.65, 0);
    node(group, 'circle', { cx: -0.30, cy: 0, r: 0.06, class: 'schematic-symbol-fill' });
    node(group, 'circle', { cx: 0.30, cy: 0, r: 0.06, class: 'schematic-symbol-fill' });
    line(group, -0.26, component.params?.pressed ? 0 : -0.13,
      0.26, component.params?.pressed ? 0 : -0.13, accent);
    line(group, 0, -0.15, 0, -0.43, accent);
  } else if (type === 'fuse') {
    horizontalLeads();
    node(group, 'rect', { x: -0.43, y: -0.21, width: 0.86, height: 0.42, rx: 0.14,
      class: 'schematic-symbol-fill' });
    line(group, -0.3, 0, 0.3, 0, accent);
  } else if (type === 'relay') {
    node(group, 'rect', { x: -0.43, y: -0.44, width: 0.86, height: 0.88, rx: 0.08,
      class: 'schematic-symbol-fill' });
    path(group, 'M-.65 -.35 L-.32 -.35 C-.32 -.18 -.12 -.18 -.12 -.35 C-.12 -.18 .08 -.18 .08 -.35', accent);
    line(group, -0.65, 0.35, -0.30, 0.35);
    line(group, 0.08, -0.28, 0.65, -0.35);
    line(group, 0.10, 0.28, 0.65, 0.35);
    line(group, 0.08, -0.28, 0.18, 0.12, accent);
  } else if (type === 'dc_motor') {
    horizontalLeads();
    node(group, 'circle', { cx: 0, cy: 0, r: 0.36, class: 'schematic-symbol-fill' });
    text(group, 'M', 0, 0);
    path(group, 'M-.14 -.48 Q0 -.60 .14 -.48', accent);
  } else if (type === 'arduino_uno') {
    const { width, height } = UNO_BOARD;
    node(group, 'rect', { x: -width / 2, y: -height / 2, width, height, rx: .12,
      class: 'schematic-symbol-fill' });
    node(group, 'rect', { x: -2.72, y: -1.18, width: .68, height: .60, rx: .05,
      class: 'schematic-symbol-accent' });
    node(group, 'rect', { x: -.65, y: .32, width: 1.76, height: .58, rx: .06,
      class: 'schematic-symbol-accent' });
    text(group, 'ATmega328P', .24, .62).style.fontSize = '.20px';
    text(group, 'UNO R3', -.04, -.27).style.fontSize = '.34px';
    for (const [index, pin] of definition.pins.entries()) {
      const direction = Math.sign(pin.y);
      const pinLabel = text(group, pin.label, pin.x, -pin.y + direction * (index % 2 ? .40 : .25));
      pinLabel.style.fontSize = '.115px';
    }
  } else if (type === 'arduino_nano') {
    node(group, 'rect', { x: -0.48, y: -0.70, width: 0.96, height: 1.40,
      rx: 0.08, class: 'schematic-symbol-fill' });
    for (const y of [-0.60, 0, 0.60]) lead(-0.65, y, -0.48, y);
    for (const y of [-0.35, 0.35]) lead(0.48, y, 0.65, y);
    node(group, 'rect', { x: -0.16, y: -0.23, width: 0.37, height: 0.46,
      rx: 0.04, class: 'schematic-symbol-accent' });
    text(group, 'NANO', 0, 0);
    const pinText = (value, x, y) => {
      const item = text(group, value, x, y);
      item.setAttribute('style', 'font-size:.14px');
    };
    pinText('5V', -0.29, -0.58);
    pinText('A0', -0.29, -0.04);
    pinText('GND', -0.28, 0.57);
    pinText('D2', 0.34, -0.34);
    pinText('D3', 0.34, 0.33);
  } else if (type === 'servo') {
    node(group, 'rect', { x: -0.46, y: -0.60, width: 0.92, height: 1.20,
      rx: 0.10, class: 'schematic-symbol-fill' });
    lead(-0.65, -0.50, -0.46, -0.50);
    lead(-0.65, 0.50, -0.46, 0.50);
    lead(0.46, 0, 0.65, 0);
    node(group, 'circle', { cx: 0.03, cy: 0, r: 0.25, class: 'schematic-symbol-accent' });
    line(group, 0.03, 0, 0.22, -0.13, accent);
    text(group, 'S', 0.02, 0.03);
  } else if (type === 'rgb_led') {
    node(group, 'rect', { x: -0.44, y: -0.58, width: 0.88, height: 1.16,
      rx: 0.10, class: 'schematic-symbol-fill' });
    for (const [y, label, color] of [[-0.50, 'R', '#ef7570'], [0, 'G', '#8de8a1'],
      [0.50, 'B', '#83b8f0']]) {
      lead(-0.65, y, -0.44, y);
      node(group, 'line', { x1: -0.37, y1: y, x2: 0.20, y2: 0,
        stroke: color, 'stroke-width': 0.045 });
      const labelNode = text(group, label, -0.27, y - 0.10);
      labelNode.setAttribute('style', 'font-size:.15px');
    }
    lead(0.20, 0, 0.65, 0);
    line(group, 0.21, -0.27, 0.21, 0.27, accent);
  } else if (type === 'bridge_rectifier') {
    node(group, 'rect', { x: -0.43, y: -0.49, width: 0.86, height: 0.98,
      rx: 0.08, class: 'schematic-symbol-fill' });
    for (const y of [-0.35, 0.35]) {
      lead(-0.65, y, -0.43, y);
      lead(0.43, y, 0.65, y);
    }
    path(group, 'M-.23 0 L0 -.30 L.23 0 L0 .30 Z', accent);
    text(group, 'BR', 0, 0);
  } else if (type === 'phototransistor') {
    horizontalLeads();
    node(group, 'circle', { cx: 0, cy: 0, r: 0.34, class: 'schematic-symbol-fill' });
    line(group, -0.31, 0, 0.31, 0, accent);
    path(group, 'M-.34 -.55 L-.15 -.34 M-.15 -.34 L-.25 -.37 M-.15 -.34 L-.16 -.45', accent);
    path(group, 'M-.10 -.60 L.09 -.39 M.09 -.39 L-.01 -.42 M.09 -.39 L.08 -.50', accent);
  } else if (type === 'lamp' || type === 'buzzer' || type === 'voltmeter' || type === 'ammeter') {
    horizontalLeads();
    node(group, 'circle', { cx: 0, cy: 0, r: 0.36, class: 'schematic-symbol-fill' });
    if (type === 'lamp') {
      line(group, -0.22, -0.22, 0.22, 0.22, accent);
      line(group, -0.22, 0.22, 0.22, -0.22, accent);
    } else text(group, type === 'buzzer' ? 'BZ' : type === 'voltmeter' ? 'V' : 'A');
  } else if (definition.hardware || definition.electricalModel === 'interactive_part') {
    const height = Math.max(.80, ...definition.pins.map((pin) => Math.abs(pin.y) * 2 + .26));
    node(group, 'rect', { x: -.42, y: -height / 2, width: .84, height, rx: .08, class: 'schematic-symbol-fill' });
    for (const { id, x, y } of definition.pins) {
      line(group, x, -y, Math.sign(x) * .42, -y);
      if (definition.pins.length >= 8) {
        const contact = text(group, id.replace(/^p(?=\d)/, '').toUpperCase(), Math.sign(x) * .23, -y + .032, 'schematic-text');
        contact.setAttribute('font-size', '.095');
      }
    }
    if (definition.pins.length < 8) text(group, definition.symbol);
  } else {
    horizontalLeads();
    node(group, 'rect', { x: -0.44, y: -0.35, width: 0.88, height: 0.70, rx: 0.08,
      class: 'schematic-symbol-fill' });
    text(group, definition.symbol);
  }
}

function wirePath(points) {
  return points.map((point, index) => `${index ? 'L' : 'M'}${point.x.toFixed(4)} ${(-point.y).toFixed(4)}`).join(' ');
}

/** An SVG schematic view with the same pointer-facing API as the 3D editor. */
export function createSchematicView(container) {
  if (!container) throw new Error('The schematic viewport is missing.');
  const svg = node(container, 'svg', {
    class: 'schematic-svg', viewBox: `${HOME.x} ${HOME.y} ${HOME.width} ${HOME.height}`,
    preserveAspectRatio: 'xMidYMid meet', 'aria-label': 'Editable circuit schematic',
  });
  const patternId = `schematic-grid-${Math.random().toString(36).slice(2)}`;
  const defs = node(svg, 'defs');
  const step = WORKSPACE_GRID_STEP;
  const major = step * 5;
  const sub = node(defs, 'pattern', { id: `${patternId}-snap`, width: EDITOR_SNAP_STEP, height: EDITOR_SNAP_STEP,
    patternUnits: 'userSpaceOnUse' });
  node(sub, 'path', { d: `M ${EDITOR_SNAP_STEP} 0 L 0 0 0 ${EDITOR_SNAP_STEP}`, fill: 'none',
    stroke: '#315167', 'stroke-width': .008, opacity: .21 });
  const fine = node(defs, 'pattern', { id: `${patternId}-fine`, width: step, height: step,
    patternUnits: 'userSpaceOnUse' });
  node(fine, 'rect', { width: step, height: step, fill: `url(#${patternId}-snap)` });
  node(fine, 'path', { d: `M ${step} 0 L 0 0 0 ${step}`, fill: 'none', stroke: '#315167',
    'stroke-width': 0.015, opacity: 0.5 });
  const coarse = node(defs, 'pattern', { id: patternId, width: major, height: major,
    patternUnits: 'userSpaceOnUse' });
  node(coarse, 'rect', { x: 0, y: 0, width: major, height: major,
    fill: `url(#${patternId}-fine)` });
  node(coarse, 'path', { d: `M ${major} 0 L 0 0 0 ${major}`, fill: 'none', stroke: '#3e6a80',
    'stroke-width': 0.025, opacity: 0.55 });

  const boardFace = node(svg, 'rect', { x: -8.85, y: -5.59, width: 17.7, height: 11.18,
    rx: 0.17, class: 'schematic-board' });
  const boardGrid = node(svg, 'rect', { x: -8.75, y: -5.49, width: 17.5, height: 10.98,
    rx: 0.12, fill: `url(#${patternId})`, stroke: 'none', 'pointer-events': 'none' });
  const boardLabel = text(svg, 'SCHEMATIC / XY GRID', -8.45, -5.1, 'schematic-board-label');
  const wiresLayer = node(svg, 'g', { class: 'schematic-wires' });
  const partsLayer = node(svg, 'g', { class: 'schematic-components' });
  const previewLayer = node(svg, 'g', { class: 'schematic-preview-layer' });
  const placementLayer = node(svg, 'g', { class: 'schematic-placement-preview' });
  let placementSource;
  function setPlacementPreview(part, point) {
    if (!part || !point) {
      placementLayer.setAttribute('visibility', 'hidden');
      if (!part) { placementSource = null; placementLayer.replaceChildren(); }
      return;
    }
    if (part !== placementSource) {
      placementSource = part;
      placementLayer.replaceChildren();
      const definition = getComponentDefinition(part.type);
      symbol(placementLayer, part, definition);
      for (const pin of definition.pins) node(placementLayer, 'rect', { x: pin.x - .055, y: -pin.y - .04,
        width: .11, height: .08, rx: .013, class: 'schematic-pin' });
    }
    placementLayer.setAttribute('transform', `translate(${point.x} ${-point.y}) rotate(${-(part.rotation || 0)})`);
    placementLayer.setAttribute('visibility', 'visible');
  }

  const partElements = new Map();
  const wireElements = new Map();
  let activeSignals = new Set();
  const pinElements = new Map();
  let circuitDocument = { components: [], wires: [] };
  let selection = null;
  let hover = null;
  let analysis = null;
  let view = { ...HOME };
  let panning = null;
  let boardExtent = { ...DEFAULT_BOARD_EXTENT };
  const boardBounds = editableBoundsForExtent(boardExtent);

  function resizeBoard(extent) {
    const width = extent.maxX - extent.minX;
    const height = extent.maxY - extent.minY;
    for (const [element, inset] of [[boardFace, 0.15], [boardGrid, 0.25]]) {
      element.setAttribute('x', String(extent.minX + inset));
      element.setAttribute('y', String(-extent.maxY + inset));
      element.setAttribute('width', String(width - 2 * inset));
      element.setAttribute('height', String(height - 2 * inset));
    }
    boardLabel.setAttribute('x', String(extent.minX + 0.55));
    boardLabel.setAttribute('y', String(-extent.maxY + 0.65));
  }
  resizeBoard(boardExtent);

  function fittedView() {
    if (boardExtent.minX === DEFAULT_BOARD_EXTENT.minX &&
        boardExtent.maxX === DEFAULT_BOARD_EXTENT.maxX &&
        boardExtent.minY === DEFAULT_BOARD_EXTENT.minY &&
        boardExtent.maxY === DEFAULT_BOARD_EXTENT.maxY) return { ...HOME };
    const ratio = HOME.width / HOME.height;
    const boardWidth = boardExtent.maxX - boardExtent.minX;
    const boardHeight = boardExtent.maxY - boardExtent.minY;
    const width = Math.max(HOME.width, boardWidth + 1.6,
      (boardHeight + 1.6) * ratio);
    const height = width / ratio;
    return {
      x: (boardExtent.minX + boardExtent.maxX - width) / 2,
      y: -(boardExtent.minY + boardExtent.maxY + height) / 2,
      width, height,
    };
  }

  function setView(next) {
    view = next;
    svg.setAttribute('viewBox', `${view.x} ${view.y} ${view.width} ${view.height}`);
  }

  function getWorldPoint(clientX, clientY) {
    const matrix = svg.getScreenCTM();
    if (!matrix) return null;
    const point = svg.createSVGPoint();
    point.x = clientX;
    point.y = clientY;
    const local = point.matrixTransform(matrix.inverse());
    return { x: local.x, y: -local.y };
  }

  function hitTest(clientX, clientY) {
    const target = document.elementFromPoint(clientX, clientY);
    if (!target || !svg.contains(target)) return null;
    const found = target.closest?.('[data-hit-kind]');
    if (!found || !svg.contains(found)) return null;
    const kind = found.dataset.hitKind;
    if (kind === 'pin') return { kind, componentId: found.dataset.componentId, pin: found.dataset.pin };
    if (kind === 'wire') return { kind, wireId: found.dataset.wireId };
    if (kind === 'component') return { kind, componentId: found.dataset.componentId };
    return null;
  }

  function renderWire(wire, lookup) {
    const polyline = getWireWorldPolyline(wire, lookup);
    if (polyline.length < 2) return;
    const group = node(wiresLayer, 'g');
    const visible = path(group, wirePath(polyline), 'schematic-wire');
    const hit = path(group, wirePath(polyline), 'schematic-wire-hit');
    const pulse = path(group, wirePath(polyline), 'schematic-signal-pulse');
    pulse.setAttribute('pathLength', '1');
    pulse.dataset.wireId = wire.id;
    hit.dataset.hitKind = 'wire';
    hit.dataset.wireId = wire.id;
    wireElements.set(wire.id, { group, visible, hit, pulse });
  }

  function renderPart(component) {
    const definition = getComponentDefinition(component.type);
    if (!definition) return;
    const outer = node(partsLayer, 'g', {
      class: 'schematic-component',
      transform: `translate(${component.x} ${-component.y})`,
    });
    const rotated = node(outer, 'g', {
      transform: `rotate(${-(Number(component.rotation) || 0)})`,
    });
    const uno = component.type === 'arduino_uno';
    const dense = (definition.hardware && definition.pins.length >= 8) || definition.electricalModel === 'interactive_part';
    const bodyWidth = uno ? UNO_BOARD.width : 1.10;
    const bodyHeight = uno ? UNO_BOARD.height : dense
      ? Math.max(...definition.pins.map((pin) => Math.abs(pin.y) * 2 + .28)) : .96;
    node(rotated, 'rect', { x: uno ? -bodyWidth / 2 - .09 : -.78,
      y: uno || dense ? -bodyHeight / 2 - .09 : -.77, width: uno ? bodyWidth + .18 : 1.56,
      height: uno || dense ? bodyHeight + .18 : 1.54,
      rx: 0.12, class: 'schematic-selection' });
    symbol(rotated, component, definition);
    const bodyHit = node(rotated, 'rect', { x: -bodyWidth / 2, y: -bodyHeight / 2, width: bodyWidth,
      height: bodyHeight, class: 'schematic-hit-body' });
    bodyHit.dataset.hitKind = 'component';
    bodyHit.dataset.componentId = component.id;
    if (container.id === 'schematicViewport') {
      bodyHit.setAttribute('tabindex', '0');
      bodyHit.setAttribute('role', 'button');
      bodyHit.setAttribute('aria-label', `Select ${component.name || definition.label}`);
    }
    for (const pin of definition.pins) {
      const key = `${component.id}:${pin.id}`;
      const size = uno || dense ? .092 : .126;
      const marker = node(rotated, 'rect', { x: pin.x - size / 2, y: -pin.y - size * .34, width: size, height: size * .68, rx: .012,
        class: 'schematic-pin' });
      const hit = node(rotated, 'circle', { cx: pin.x, cy: -pin.y, r: uno || dense ? .095 : .18,
        class: 'schematic-pin-hit' });
      hit.dataset.hitKind = 'pin';
      hit.dataset.componentId = component.id;
      hit.dataset.pin = pin.id;
      hit.setAttribute('aria-label', terminalName(component.type, pin.id));
      pinElements.set(key, { marker, hit });
    }
    const label = text(outer, componentLabel(component, definition), 0, uno || dense ? bodyHeight / 2 + .31 : .94,
      'schematic-component-name');
    label.setAttribute('font-size', '.20');
    const liveVoltage = component.type === 'voltmeter'
      ? text(outer, '—', 0, 1.24, 'schematic-text schematic-component-live') : null;
    partElements.set(component.id, { outer, rotated, liveVoltage });
  }

  function applyAppearance() {
    for (const [id, item] of partElements) {
      const selected = (selection?.kind === 'component' || selection?.kind === 'pin') &&
        selection.componentId === id;
      const hovered = (hover?.kind === 'component' || hover?.kind === 'pin') &&
        hover.componentId === id;
      item.outer.classList.toggle('is-selected', selected);
      item.outer.classList.toggle('is-hovered', hovered);
      const part = circuitDocument.components.find((component) => component.id === id);
      const readout = analysis?.componentReadouts?.[id];
      if (item.liveVoltage) {
        const voltage = Number(readout?.voltage);
        const available = readout?.voltage !== undefined && Number.isFinite(voltage);
        const counterBit = /^Q[01]_METER$/.test(id) && available
          ? Number(voltage >= 2.5) : null;
        item.liveVoltage.textContent = available
          ? `${counterBit === null ? '' : `${counterBit} · `}${Number(voltage.toPrecision(3))} V`
          : '—';
        if (available) item.outer.dataset.liveVoltage = String(voltage);
        else delete item.outer.dataset.liveVoltage;
        if (counterBit !== null) item.outer.dataset.logicBit = String(counterBit);
        else delete item.outer.dataset.logicBit;
      }
      item.outer.classList.toggle('schematic-led-on',
        (getComponentDefinition(part?.type)?.electricalModel === 'led' || part?.type === 'led') &&
        Math.abs(Number(readout?.current) || 0) > 0.001);
    }
    for (const [id, wire] of wireElements) {
      wire.visible.classList.toggle('is-selected', selection?.kind === 'wire' && selection.wireId === id);
      wire.visible.classList.toggle('is-hovered', hover?.kind === 'wire' && hover.wireId === id);
      wire.visible.classList.toggle('is-live',
        Math.abs(Number(analysis?.wireCurrents?.[id]) || 0) > 1e-7);
    }
    for (const [key, item] of pinElements) {
      const selected = selection?.kind === 'pin' && key === `${selection.componentId}:${selection.pin}`;
      const hovered = hover?.kind === 'pin' && key === `${hover.componentId}:${hover.pin}`;
      item.marker.classList.toggle('is-selected', selected);
      item.marker.classList.toggle('is-hovered', hovered);
    }
  }

  function setDocument(next) {
    circuitDocument = next || { components: [], wires: [] };
    const nextExtent = boardExtentForDocument(circuitDocument);
    if (Object.keys(nextExtent).some((key) => nextExtent[key] !== boardExtent[key])) {
      boardExtent = nextExtent;
      Object.assign(boardBounds, editableBoundsForExtent(boardExtent));
      resizeBoard(boardExtent);
      resetView();
    }
    wiresLayer.replaceChildren();
    partsLayer.replaceChildren();
    partElements.clear();
    wireElements.clear();
    activeSignals.clear();
    pinElements.clear();
    const lookup = new Map((circuitDocument.components || []).map((component) => [component.id, component]));
    for (const wire of circuitDocument.wires || []) renderWire(wire, lookup);
    for (const component of circuitDocument.components || []) renderPart(component);
    applyAppearance();
  }

  function moveComponent(componentId, x, y, nextDocument = null) {
    if (nextDocument) circuitDocument = nextDocument;
    const item = partElements.get(componentId);
    if (item) item.outer.setAttribute('transform', `translate(${x} ${-y})`);
    const lookup = new Map((circuitDocument.components || []).map((component) => [component.id, component]));
    for (const wire of circuitDocument.wires || []) {
      if (wire.from.componentId !== componentId && wire.to.componentId !== componentId) continue;
      const item = wireElements.get(wire.id);
      if (!item) continue;
      const points = getWireWorldPolyline(wire, lookup);
      const d = wirePath(points);
      item.visible.setAttribute('d', d);
      item.hit.setAttribute('d', d);
    }
  }

  function updateWire(wireId, nextDocument = null) {
    if (nextDocument) circuitDocument = nextDocument;
    const item = wireElements.get(wireId);
    const wire = (circuitDocument.wires || []).find((entry) => entry.id === wireId);
    if (!item || !wire) return false;
    const points = getWireWorldPolyline(wire, circuitDocument);
    if (points.length < 2) return false;
    const d = wirePath(points);
    item.visible.setAttribute('d', d);
    item.hit.setAttribute('d', d);
    item.pulse.setAttribute('d', d);
    return true;
  }

  function setAnalysis(next) { analysis = next; applyAppearance(); }
  function setSelection(next) { selection = next; applyAppearance(); }
  function setHover(next) { hover = next; applyAppearance(); }
  function setWirePreview(from, to) {
    previewLayer.replaceChildren();
    if (!from || !to) return;
    path(previewLayer, wirePath(getOrthogonalPreviewPolyline(from, to)), 'schematic-preview');
  }
  function resetView() { setView(fittedView()); }
  function render(signalWires = []) {
    const next = new Set();
    for (const { id, offset, length, pitch, color, intensity = 1, staticPulse = false } of signalWires) {
      const pulse = wireElements.get(id)?.pulse;
      if (!pulse) continue;
      next.add(id);
      if (!activeSignals.has(id)) pulse.classList.add('is-active');
      pulse.setAttribute('stroke-dasharray', staticPulse ? 'none' : `${pitch * 0.36 / length} ${pitch * 0.64 / length}`);
      pulse.setAttribute('stroke-dashoffset', String(-offset / length));
      pulse.setAttribute('stroke', color);
      pulse.setAttribute('opacity', intensity);
    }
    for (const id of activeSignals) {
      if (!next.has(id)) wireElements.get(id)?.pulse.classList.remove('is-active');
    }
    activeSignals = next;
  }

  svg.addEventListener('wheel', (event) => {
    event.preventDefault();
    const center = getWorldPoint(event.clientX, event.clientY);
    if (!center) return;
    const fractionX = (center.x - view.x) / view.width;
    const fractionY = (-center.y - view.y) / view.height;
    const scale = Math.exp(event.deltaY * 0.001);
    const width = Math.max(7, Math.min(Math.max(36, fittedView().width * 1.25), view.width * scale));
    const height = width * HOME.height / HOME.width;
    setView({ x: center.x - fractionX * width, y: -center.y - fractionY * height,
      width, height });
  }, { passive: false });
  svg.addEventListener('contextmenu', (event) => event.preventDefault());
  svg.addEventListener('pointerdown', (event) => {
    if (event.button !== 1 && event.button !== 2) return;
    event.preventDefault();
    panning = { pointerId: event.pointerId, x: event.clientX, y: event.clientY,
      view: { ...view } };
    svg.setPointerCapture(event.pointerId);
  }, true);
  svg.addEventListener('pointermove', (event) => {
    if (!panning || panning.pointerId !== event.pointerId) return;
    const rect = svg.getBoundingClientRect();
    const dx = (event.clientX - panning.x) * panning.view.width / rect.width;
    const dy = (event.clientY - panning.y) * panning.view.height / rect.height;
    setView({ ...panning.view, x: panning.view.x - dx, y: panning.view.y - dy });
  }, true);
  const endPan = (event) => {
    if (!panning || panning.pointerId !== event.pointerId) return;
    if (svg.hasPointerCapture(event.pointerId)) svg.releasePointerCapture(event.pointerId);
    panning = null;
  };
  svg.addEventListener('pointerup', endPan, true);
  svg.addEventListener('pointercancel', endPan, true);

  function dispose() { svg.remove(); }
  return { canvas: svg, boardBounds, setDocument, moveComponent, updateWire,
    setAnalysis, setSelection, setHover, setWirePreview, setPlacementPreview, getWorldPoint, hitTest,
    render, resetView, dispose };
}
