import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { getComponentDefinition } from './componentCatalog.js';
import { BAND_HEX, resistorBands } from './resistorBands.js';
import { UNO_BOARD } from './arduinoUno.js';
import { getElectricalModel } from './electricalPartsCatalog.js';
import { attachSimulationShell } from './hardwareModels.js';
import { componentPackage, isUsbConnector } from './componentPackages.js';

const COPPER = 0xb7793b;
const STEEL = 0xa8b0b5;
const CASE = 0x272f36;
const CREAM = 0xd8c7a5;

function material(color, { metalness = 0.15, roughness = 0.58,
  opacity = 1, emissive = 0x000000 } = {}) {
  return new THREE.MeshStandardMaterial({ color, metalness, roughness,
    transparent: opacity < 1, opacity, emissive });
}

function box(parent, width, height, depth, x, y, z, color, options = {}, radius = 0.04) {
  const geometry = radius > 0
    ? new RoundedBoxGeometry(width, height, depth, 2, Math.min(radius, width / 4, height / 4, depth / 4))
    : new THREE.BoxGeometry(width, height, depth);
  const mesh = new THREE.Mesh(geometry, material(color, options));
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

function cylinder(parent, radius, length, x, y, z, color, axis = 'x', options = {}) {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, length, 20),
    material(color, options));
  if (axis === 'x') mesh.rotation.z = Math.PI / 2;
  else if (axis === 'z') mesh.rotation.x = Math.PI / 2;
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

function torus(parent, radius, tube, x, y, z, color, axis = 'x') {
  const mesh = new THREE.Mesh(new THREE.TorusGeometry(radius, tube, 7, 28),
    material(color, { metalness: 0.7, roughness: 0.28 }));
  if (axis === 'x') mesh.rotation.y = Math.PI / 2;
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

function text(parent, value, x, y, z, width = 0.9, height = 0.24, color = '#f0f5f7') {
  const canvas = document.createElement('canvas');
  const label = String(value).slice(0, 60);
  const context = canvas.getContext('2d');
  const font = '700 54px Arial, sans-serif';
  context.font = font;
  canvas.width = Math.ceil(context.measureText(label).width + 12);
  canvas.height = 68;
  context.font = font;
  context.fillStyle = color;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText(label, canvas.width / 2, canvas.height / 2);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const scale = Math.min(width / canvas.width, height / canvas.height);
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(canvas.width * scale, canvas.height * scale),
    new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false, alphaTest: .08,
      polygonOffset: true, polygonOffsetFactor: -1 }));
  mesh.position.set(x, y, z);
  mesh.userData.modelLabel = true;
  parent.add(mesh);
  return mesh;
}

function pairLeads(parent, inner = 0.40, z = 0.55) {
  const length = 0.65 - inner;
  for (const sign of [-1, 1]) {
    cylinder(parent, 0.035, length, sign * (inner + length / 2), 0, z,
      STEEL, 'x', { metalness: 0.82, roughness: 0.26 }).userData.previewLead = true;
  }
}

function boardPins(parent, pins) {
  for (const pin of pins) {
    const outerX = Math.abs(pin.x) >= 0.58;
    if (outerX) {
      box(parent, 0.14, 0.08, 0.10, Math.sign(pin.x) * 0.55,
        pin.y, 0.50, STEEL, { metalness: 0.75 }, 0.01).userData.previewLead = true;
    } else if (Math.abs(pin.y) >= 0.58) {
      box(parent, 0.08, 0.14, 0.10, pin.x,
        Math.sign(pin.y) * 0.55, 0.50, STEEL, { metalness: 0.75 }, 0.01).userData.previewLead = true;
    }
  }
}

function unoBoard(parent, pins) {
  const { width, height } = UNO_BOARD;
  const x = width / 2, y = height / 2;
  const outline = new THREE.Shape();
  outline.moveTo(-x, -y);
  for (const [px, py] of [[x - .16, -y], [x, -y + .16], [x, y - .20],
    [x - .2, y], [-x, y]]) outline.lineTo(px, py);
  outline.closePath();
  for (const [px, py] of [[-2.27, 1.56], [-2.10, -1.56], [2.28, 1.46], [2.28, -1.47]]) {
    const hole = new THREE.Path();
    hole.absarc(px, py, .105, 0, Math.PI * 2, true);
    outline.holes.push(hole);
    const ring = new THREE.Mesh(new THREE.RingGeometry(.105, .17, 24),
      material(STEEL, { metalness: .8 }));
    ring.position.set(px, py, .322);
    parent.add(ring);
  }
  const board = new THREE.Mesh(new THREE.ExtrudeGeometry(outline, { depth: .12, bevelEnabled: false, curveSegments: 16 }),
    material(0x1e7191, { roughness: .59 }));
  board.position.z = .2;
  parent.add(board);

  for (const pin of pins) {
    box(parent, .19, .23, .18, pin.x, pin.y, .41, 0x18202a, {}, .012);
    box(parent, .084, .086, .022, pin.x, pin.y, .507, 0xc49956, { metalness: .74 }, .005);
    box(parent, .044, .044, .012, pin.x, pin.y, .519, 0x11151b, {}, 0);
  }
  box(parent, 1.99, .61, .22, .45, -.61, .53, 0x23252c, {}, .055);
  for (let index = 0; index < 14; index += 1) {
    for (const sign of [-1, 1]) box(parent, .052, .18, .07, -.46 + index * .14,
      -.61 + sign * .34, .395, STEEL, { metalness: .78 }, .008);
  }
  text(parent, 'ATMEGA328P', .43, -.60, .65, 1.45, .19, '#ccd4d9');
  box(parent, 1.04, .81, .61, -2.37, .88, .63, STEEL, { metalness: .8 }, .06);
  box(parent, .022, .59, .42, -2.902, .88, .635, 0x252b30, {}, .025);
  box(parent, .022, .34, .14, -2.917, .88, .635, 0xc9d2d3, {}, .012);
  box(parent, .96, .67, .62, -2.32, -.90, .63, 0x20262b, {}, .055);
  cylinder(parent, .215, .035, -2.818, -.90, .65, 0x080e13, 'x');
  cylinder(parent, .045, .048, -2.84, -.90, .65, STEEL, 'x', { metalness: .8 });
  box(parent, .39, .36, .12, -1.78, 1.58, .38, STEEL, { metalness: .55 });
  cylinder(parent, .105, .105, -1.78, 1.58, .5, 0xc54843, 'z');
  for (const capX of [-1.57, -1.20]) {
    cylinder(parent, .14, .37, capX, -.91, .50, 0x26373e, 'z');
    cylinder(parent, .13, .024, capX, -.91, .69, STEEL, 'z', { metalness: .78 });
  }
  box(parent, .48, .34, .13, -1.74, .55, .4, CASE, {}, .025);
  box(parent, .34, .14, .08, -.65, .57, .39, STEEL, { metalness: .82 }, .045);
  for (const headerX of [-1.04, 1.89]) {
    box(parent, .36, .49, .15, headerX, .56, .405, CASE, {}, .03);
    for (const dx of [-.082, .082]) for (const dy of [-.15, 0, .15]) {
      box(parent, .052, .052, .18, headerX + dx, .56 + dy, .49, 0xc49956, { metalness: .75 }, .008);
    }
  }
  for (let index = 0; index < 9; index += 1) {
    box(parent, .12, .06, .038, -1.03 + index * .26, -.12 + .10 * Math.sin(index),
      .34, index % 2 ? 0x2d3539 : 0xe6d6a5, {}, 0);
  }
  parent.userData.unoIndicators = [['powered', .93, 1.35, 0x77ed85], ['d13High', .34, 1.35, 0xffc258]]
    .map(([key, px, py, color]) => ({ key, material: box(parent, .14, .10, .052, px, py, .36,
      color, { emissive: color }, .014).material }));
  text(parent, 'UNO R3', .37, .80, .35, 1.02, .38, '#ebf7fa');
  text(parent, 'POWER', .04, -1.57, .35, .57, .15);
  text(parent, 'ANALOG IN', 1.55, -1.57, .35, .82, .15);
  text(parent, 'DIGITAL', .87, 1.61, .35, .75, .15);
}

function axialResistor(parent, component) {
  const bandCode = resistorBands(component.params?.resistance ?? 24);
  pairLeads(parent, 0.39);
  cylinder(parent, 0.225, 0.78, 0, 0, 0.55, CREAM, 'x',
    { metalness: 0.04, roughness: 0.76 });
  for (const x of [-0.37, 0.37]) {
    cylinder(parent, 0.20, 0.055, x, 0, 0.55, 0xada599,
      'x', { metalness: 0.45, roughness: 0.42 });
  }
  if (bandCode) {
    const positions = bandCode.bands.length === 5
      ? [-0.29, -0.18, -0.07, 0.10, 0.29]
      : [-0.27, -0.13, 0.09, 0.28];
    bandCode.bands.forEach((band, index) => {
      cylinder(parent, 0.229, 0.044, positions[index], 0, 0.55,
        BAND_HEX[band], 'x', { metalness: band === 'gold' || band === 'silver' ? 0.55 : 0.1,
          roughness: 0.45 });
    });
  } else {
    // Unusually low/high values have no honest standard band encoding.
    text(parent, 'R', 0, 0, 0.80, 0.25, 0.18, '#473b2b');
  }
  parent.userData.resistorBandCode = bandCode;
}

function diode(parent, type, color = 0x2c3439) {
  pairLeads(parent, 0.38);
  cylinder(parent, 0.19, 0.76, 0, 0, 0.55, color, 'x',
    { roughness: 0.34, opacity: type === 'led' ? 0.58 : 1 });
  if (type !== 'led') cylinder(parent, 0.193, 0.07, 0.26, 0, 0.55,
    type === 'zener' ? 0xe3a95d : 0xe9e8df, 'x', { roughness: 0.3 });
}

function chip(parent, component, size = 'small') {
  const large = size === 'large';
  const width = large ? 1.13 : 0.83;
  const height = large ? 0.92 : 0.62;
  const definition = getComponentDefinition(component.type);
  box(parent, width, height, 0.30, 0, 0, 0.51, CASE,
    { metalness: 0.12, roughness: 0.54 }, 0.07);
  const count = large ? 5 : 3;
  for (let index = 0; index < count; index += 1) {
    const y = (index - (count - 1) / 2) * (large ? 0.18 : 0.16);
    for (const sign of [-1, 1]) {
      box(parent, 0.18, 0.05, 0.07, sign * (width / 2 + 0.075), y,
        0.44, STEEL, { metalness: 0.82 }, 0.01).userData.previewLead = true;
    }
  }
  text(parent, definition?.symbol || component.type.toUpperCase(),
    0, 0, 0.69, large ? 0.82 : 0.61, 0.19);
}

/** Geometric package approximations, not manufacturer-specific CAD models. */
export function physicalPcbPackage(component) {
  const type = getComponentDefinition(component.type)?.visualModel ?? component.type;
  if (type !== 'arduino_nano') return physicalComponentModel(component, false);
  const group = new THREE.Group();
  const blue = 0x226685;
  box(group, 45, 18, 1.55, 0, 0, .775, blue, { roughness: .61 }, .24);
  for (const sign of [-1, 1]) {
    box(group, 38, 2.45, 1.9, 0, sign * 7.45, 2.45, 0x1e252a, {}, .13);
    for (let index = 0; index < 15; index += 1) {
      const x = (index - 7) * 2.54;
      box(group, .65, .65, 1.1, x, sign * 7.45, 3.78, 0xc59b53, { metalness: .81 }, .03);
    }
  }
  box(group, 8.3, 5.65, 3.45, -18.35, 0, 3.24, STEEL, { metalness: .86, roughness: .26 }, .24);
  box(group, .17, 4.9, 2.5, -22.54, 0, 3.25, 0x12191e, {}, .07);
  box(group, .22, 3.7, .32, -22.58, 0, 2.79, 0xcfccbd, {}, .035);
  box(group, 6.7, 6.7, 1.15, -.5, .15, 2.5, CASE, {}, .16);
  for (let index = 0; index < 8; index += 1) {
    const position = (index - 3.5) * .8;
    for (const direction of [-1, 1]) {
      box(group, .30, .95, .18, position - .5, .15 + 3.75 * direction, 1.82, STEEL, { metalness: .79 }, .03);
      box(group, .95, .30, .18, -.5 + 3.75 * direction, position + .15, 1.82, STEEL, { metalness: .79 }, .03);
    }
  }
  cylinder(group, .34, .045, -2.94, 2.68, 3.10, 0x89969a, 'z');
  text(group, 'ATMEGA328P', -.56, .12, 3.14, 5.15, .81, '#c2cacc');
  box(group, 3.15, 1.35, .63, -6.5, -.8, 1.92, STEEL, { metalness: .78 }, .16);
  box(group, 3.2, 2.6, .72, 10.1, .2, 1.95, STEEL, { metalness: .61 }, .11);
  cylinder(group, .72, .6, 10.1, .2, 2.6, 0x2d3035, 'z');
  for (let index = 0; index < 14; index += 1) {
    const location = index < 7 ? -13 + index * 1.13 : 4.8 + (index - 7) * 1.55;
    box(group, .95, .5, .35, location, index % 2 ? 4.45 : -4.5, 1.77,
      index % 3 ? 0xdbc69e : CASE, {}, .06);
  }
  for (let index = 0; index < 4; index += 1) {
    const x = 14.6 + index * 1.22;
    box(group, 1.0, .6, .45, x, 3.45, 1.80, index % 2 ? 0xe7bd43 : 0x91ce85, { roughness: .32 }, .07);
  }
  text(group, 'NANO', 15.5, -2.8, 1.64, 5.6, 1.1);
  return group;
}

function hardwarePackage(group, part, definition) {
  const type = definition.visualModel ?? part.type;
  const record = getElectricalModel(part.catalogPartId);
  boardPins(group, definition.pins);
  if (type === 'segment_display') {
    box(group, 1.05, 1.27, .33, 0, 0, .51, CASE, {}, .04);
    box(group, .92, 1.13, .025, 0, 0, .69, 0x22272b);
    const color = part.params?.color || '#f56f57';
    const segments = [['a', 0, .43, .47, .07], ['b', .27, .23, .07, .35],
      ['c', .27, -.23, .07, .35], ['d', 0, -.43, .47, .07], ['e', -.27, -.23, .07, .35],
      ['f', -.27, .23, .07, .35], ['g', 0, 0, .47, .07], ['dp', .38, -.43, .08, .08]];
    group.userData.segmentMaterials = segments.map(([pin, x, y, w, h]) => {
      const led = box(group, w, h, .023, x, y, .714, 0x63494c,
        { emissive: color, emissiveIntensity: 0 }, .024);
      return { pin, material: led.material };
    });
  } else if (type === 'i2c_screen') {
    const size = THREE.MathUtils.clamp((part.params?.displayDiagonal ?? 1) / 1.3, .65, 1.2);
    box(group, 1.50 * size, 1.13 * size, .12, 0, 0, .40, 0x237877);
    box(group, 1.36 * size, .90 * size, .17, 0, .04, .54, CASE, {}, .035);
    const panel = box(group, 1.14 * size, .72 * size, .04, 0, .04, .64, 0x101f2a, { emissive: 0x326c96, emissiveIntensity: 0 });
    group.userData.powerIndicator = panel.material;
  } else if (type === 'touch_sensor') {
    box(group, 1.07, .89, .14, 0, 0, .42, 0x216c80);
    const pad = cylinder(group, .29, .026, 0, .07, .51, COPPER, 'z',
      { metalness: .48, emissive: 0xe7a447, emissiveIntensity: 0 });
    torus(group, .31, .018, 0, .07, .522, STEEL, 'z');
    group.userData.powerIndicator = pad.material;
  } else if (type === 'peltier') {
    box(group, 1.02, .86, .12, 0, 0, .35, 0xeeede2);
    for (const x of [-.35, -.18, 0, .18, .35]) {
      for (const y of [-.29, -.10, .10, .29]) {
        box(group, .12, .13, .16, x, y, .49, 0x6a6068, {}, .012);
      }
    }
    const ceramicFace = box(group, 1.02, .86, .12, 0, 0, .63, 0xf6f5e9, { emissive: 0x518dd4, emissiveIntensity: 0 });
    group.userData.powerIndicator = ceramicFace.material;
  } else if (type === 'sht31') {
    box(group, 1.16, 1.00, .11, 0, 0, .39, 0x226966, { roughness: .66 });
    box(group, .31, .29, .10, 0, .14, .50, CASE);
    cylinder(group, .057, .018, 0, .14, .559, STEEL, 'z', { metalness: .65 });
    text(group, 'SHT31', 0, -.26, .449, .81, .18);
  } else if (type === 'esp_board') {
    const height = Math.max(...definition.pins.map(({ y }) => Math.abs(y))) * 2 + .44;
    box(group, 2.43, height, .14, 0, 0, .34, 0x233d48, { roughness: .64 });
    box(group, 1.57, height * .63, .12, 0, height * .13, .47, 0x194f48);
    box(group, 1.27, height * .42, .14, 0, height * .08, .58, STEEL, { metalness: .72 });
    box(group, .65, .34, .18, 0, -height / 2 + .16, .50, STEEL, { metalness: .74 });
    text(group, part.type.replace(/^esp32_/, 'ESP32-').toUpperCase(), 0, height * .08, .665, 1.2, .22);
    for (const pin of definition.pins) {
      cylinder(group, .053, .16, Math.sign(pin.x) * 1.10, pin.y, .46, COPPER, 'z', { metalness: .8 });
    }
  } else if (type === 'rf_receiver' || type === 'rf_transmitter') {
    box(group, 1.15, .76, .082, 0, 0, .39, 0x236756, { roughness: .61 });
    box(group, .31, .29, .075, -.26, 0, .464, CASE);
    box(group, .21, .22, .08, .03, -.13, .465, STEEL, { metalness: .7 });
    for (let index = 0; index < 5; index += 1) {
      box(group, .027, .49, .008, .22 + index * .06, 0, .438, COPPER, { metalness: .65 });
    }
    group.userData.rfIndicator = box(group, .077, .051, .022, -.43, .23, .448,
      0x30a8ca, { emissive: 0x33b8ee, emissiveIntensity: 0 }).material;
    text(group, definition.symbol, -.19, -.26, .44, .44, .11);
  } else if (type === 'rf_antenna') {
    const flexible = record?.package === 'Flexible PCB';
    box(group, 1.10, .61, flexible ? .055 : .19, 0, 0, .48, flexible ? 0xb28343 : 0xe2d6bc);
    for (const x of [-.32, -.16, 0, .16, .32]) box(group, .030, .42, .02, x, 0, flexible ? .524 : .585,
      0xb17032, { metalness: .62 }, 0);
    for (const x of [-.24, -.08, .08, .24]) box(group, .15, .026, .02, x, x < 0 ? .19 : -.19,
      flexible ? .524 : .585, 0xb17032, { metalness: .62 }, 0);
  } else {
    const typeId = part.type;
    const height = Math.max(.60, ...definition.pins.map(({ y }) => Math.abs(y) * 1.85));
    const round = typeId.startsWith('aux') || typeId === 'rca';
    const atx = typeId.startsWith('atx');
    const metal = { metalness: .75, roughness: .29 };
    if (round) {
      box(group, .95, height, .41, 0, .05, .49, CASE, {}, .06);
      torus(group, .174, .058, 0, -height / 2 + .01, .53, STEEL, 'y');
      cylinder(group, .147, .075, 0, -height / 2 + .032, .53, 0x15181b, 'y');
    } else {
      const width = atx ? 1.28 : 1.00;
      const finish = atx ? 0xe6e1d1 : STEEL;
      box(group, width, height, .095, 0, 0, .33, finish, metal);
      box(group, width, height, .095, 0, 0, .67, finish, metal);
      for (const side of [-1, 1]) box(group, .09, height, .32, side * (width / 2 - .045), 0, .50, finish, metal);
      box(group, width * .81, height * .58, .25, 0, height * .19, .49, CASE, {}, .027);
      box(group, width * .70, height * .26, .075, 0, -height * .38, .48,
        part.type === 'usb_a_3' ? 0x2466a5 : 0x343b40);
      const contacts = Math.min(12, Math.max(3, definition.pins.length - 1));
      for (let index = 0; index < contacts; index += 1) {
        const x = (index / (contacts - 1) - .5) * .63;
        box(group, .025, height * .18, .018, x, -height * .37, .53, 0xcfa450, metal, .003);
      }
    }
  }
}

function usbPackage(group, component, definition) {
  const { width, height, pads } = componentPackage(component.type);
  const typeA = /^usb_a/.test(component.type), typeB = /^usb_b/.test(component.type);
  const sideOpening = component.type === 'usb_b';
  const depth = typeB ? 1.09 : typeA ? .65 : /^usb_c/.test(component.type) ? .32 : .29;
  const w = (sideOpening ? height : width) * .083;
  const h = (sideOpening ? width : height) * .078;
  const wall = .035, metal = { metalness: .8, roughness: .26 };
  const shell = new THREE.Group();
  if (sideOpening) shell.rotation.z = Math.PI / 2;
  group.add(shell);
  box(shell, w, h, wall, 0, 0, wall / 2, STEEL, metal);
  box(shell, w, h, wall, 0, 0, depth - wall / 2, STEEL, metal, .018);
  for (const x of [-w / 2 + wall / 2, w / 2 - wall / 2]) box(shell, wall, h, depth, x, 0, depth / 2, STEEL, metal);
  box(shell, w - wall * 2, wall * 2, depth - 2 * wall, 0, h / 2 - wall, depth / 2, CASE);
  const tongue = /^usb_c/.test(component.type) ? depth / 2 : depth * .34;
  box(shell, w * .77, h * .62, .05, 0, -h * .17, tongue, /_3$/.test(component.type) ? 0x2466a5 : CASE);
  const contacts = pads.filter(({ pin }) => pin && pin !== 'shield').length;
  const duplex = /^usb_c/.test(component.type) && contacts > 12;
  const rowSize = duplex ? Math.ceil(contacts / 2) : contacts;
  for (let index = 0; index < contacts; index++) {
    const x = (index % rowSize / Math.max(1, rowSize - 1) - .5) * w * .64;
    box(shell, w / rowSize * .42, h * .12, .012, x, -h * .33,
      index >= rowSize ? tongue - .028 : tongue + .029, 0xcfa450, metal);
  }
  group.userData.physicalUnits = true;
  group.userData.terminals = definition.pins.map(({ id }) => {
    const pad = pads.find(({ pin, aliases }) => pin === id || aliases?.includes(id));
    return pad ? [pad.x / 10, -pad.y / 10, pad.drill ? .055 : .024] : null;
  });
}

export function physicalComponentModel(component, useCad = true) {
  const group = new THREE.Group();
  group.name = `${component.type} exterior`;
  const definition = getComponentDefinition(component.type);
  const type = definition?.visualModel ?? component.type;
  const pins = definition?.pins || [];
  if (isUsbConnector(component.type)) {
    usbPackage(group, component, definition);
  } else if (type === 'ultrasonic_hcsr04' || type === 'ultrasonic_ping') {
    boardPins(group, pins);
    box(group, 1.24, .69, .08, 0, 0, .38, type === 'ultrasonic_ping' ? 0x277b59 : 0x224c9a, {}, .04);
    for (const x of [-.32, .32]) {
      cylinder(group, .205, .28, x, .025, .57, STEEL, 'z', { metalness: .8, roughness: .28 });
      cylinder(group, .16, .025, x, .025, .715, 0x333b40, 'z');
      for (const row of [-.065, -.024, .022, .067]) box(group, .21, .009, .006, x, row + .025, .732, 0x7d8485);
    }
    text(group, type === 'ultrasonic_ping' ? 'PING' : 'HC-SR04', 0, -.275, .436, .60, .12);
  } else if (type === 'pir_motion') {
    boardPins(group, pins);
    box(group, 1.1, .84, .09, 0, 0, .38, 0x1e6e52, {}, .05);
    const lens = new THREE.Mesh(new THREE.SphereGeometry(.30, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2),
      material(0xf0f0dc, { flatShading: true, roughness: .6 }));
    lens.rotation.x = Math.PI / 2;
    lens.position.z = .44;
    group.add(lens);
  } else if (type === 'microphone') {
    boardPins(group, pins);
    cylinder(group, .32, .21, 0, 0, .5, STEEL, 'z', { metalness: .72 });
    cylinder(group, .248, .014, 0, 0, .61, 0x303940, 'z');
    cylinder(group, .065, .011, 0, .11, .623, 0xacaaa1, 'z');
  } else if (type === 'keypad4x4') {
    boardPins(group, pins);
    box(group, 1.1, 1.4, .11, 0, 0, .42, 0x252c39, {}, .07);
    const values = '123A456B789C*0#D';
    for (let i = 0; i < values.length; i += 1) {
      const x = (i % 4 - 1.5) * .22, y = (1.5 - Math.floor(i / 4)) * .27;
      box(group, .18, .21, .044, x, y, .49, i % 4 === 3 ? 0xa84035 : 0x354988, {}, .02);
      text(group, values[i], x, y, .52, .17, .15);
    }
  } else if (type === 'flex_sensor' || type === 'force_sensor') {
    boardPins(group, pins);
    const height = type === 'flex_sensor' ? .26 : .48;
    box(group, 1.14, height, .04, 0, 0, .43, 0x352f24, {}, .09);
    box(group, .91, height * .63, .014, 0, 0, .46, 0x9b7c42, {}, .07);
  } else if (definition?.category === 'Integrated circuits') {
    const bodyLength = Math.max(.9, ...pins.map((pin) => Math.abs(pin.y) * 2 + .26));
    box(group, 1.16, bodyLength, .31, 0, 0, .54, 0x262b2f, { roughness: .48 }, .043);
    cylinder(group, .062, .009, -.43, bodyLength / 2 - .14, .697, 0x777e81, 'z');
    for (const pin of pins) {
      const direction = Math.sign(pin.x);
      box(group, .23, .065, .036, direction * .64, pin.y, .51,
        STEEL, { metalness: .80, roughness: .28 }, .015).userData.previewLead = true;
      box(group, .046, .063, .167, direction * .755, pin.y, .43,
        STEEL, { metalness: .80, roughness: .28 }, .014).userData.previewLead = true;
    }
    text(group, definition.symbol, 0, .03, .698, .94, .18, '#b9c4c6');
  } else if (definition?.hardware) {
    hardwarePackage(group, component, definition);
  } else if (type === 'resistor') {
    axialResistor(group, component);
  } else if (type === 'potentiometer') {
    boardPins(group, pins);
    box(group, 0.91, 0.58, 0.43, 0, 0, 0.54, 0x47849b,
      { roughness: 0.62 }, 0.06);
    cylinder(group, 0.18, 0.12, 0, 0, 0.82, 0xd9d6ca, 'z',
      { metalness: 0.58, roughness: 0.32 });
    const slot = box(group, .29, .036, .026, 0, 0, .886, 0x41494a);
    slot.userData.liveControl = true;
    group.userData.actuator = { object: slot, restZ: .886, mode: 'knob' };
    text(group, 'POT', 0, -0.20, 0.79, 0.52, 0.16);
  } else if (['diode', 'zener', 'schottky', 'photodiode'].includes(type)) {
    diode(group, type, type === 'photodiode' ? 0x2c3b48 : 0x2b3238);
  } else if (type === 'led' || type === 'rgb_led') {
    if (type === 'rgb_led') {
      for (const pin of pins) {
        const sign = Math.sign(pin.x);
        cylinder(group, 0.025, 0.36, sign * 0.48, pin.y, 0.48,
          STEEL, 'x', { metalness: 0.8, roughness: 0.24 }).userData.previewLead = true;
      }
    } else pairLeads(group, 0.38);
    const ledColor = type === 'led' && /^#[0-9a-f]{6}$/i.test(component.params?.color || '')
      ? new THREE.Color(component.params.color).getHex() :
        type === 'rgb_led' ? 0xd7ecf0 : 0xf56f57;
    cylinder(group, 0.32, 0.09, 0, 0, 0.46, 0xc1c7c2, 'z',
      { metalness: 0.3, roughness: 0.34 });
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.31, 20, 14),
      material(ledColor, { roughness: 0.16, opacity: 0.62 }));
    dome.material.emissive.setHex(ledColor);
    dome.material.emissiveIntensity = 0.015;
    dome.position.z = 0.64;
    group.add(dome);
    group.userData.ledDomeMaterial = dome.material;
    if (type === 'rgb_led') {
      for (const [y, color] of [[-0.13, 0xe96b62], [0, 0x78d598], [0.13, 0x7e9edd]]) {
        box(group, 0.12, 0.09, 0.07, 0, y, 0.70, color, {}, 0.01);
      }
    }
  } else if (type === 'capacitor') {
    pairLeads(group, 0.33);
    cylinder(group, 0.29, 0.64, 0, 0, 0.58, 0x3e5865, 'z',
      { metalness: 0.25, roughness: 0.42 });
    cylinder(group, 0.285, 0.035, 0, 0, 0.92, STEEL, 'z',
      { metalness: 0.75, roughness: 0.3 });
    box(group, 0.08, 0.48, 0.015, 0.21, 0, 0.59, 0xc9d5d7, {}, 0.005);
    text(group, 'C', 0, -0.04, 0.96, 0.25, 0.18);
  } else if (type === 'inductor') {
    group.userData.physicalUnits = true;
    pairLeads(group, .55, .50);
    cylinder(group, .187, .90, 0, 0, .50, 0x313f43, 'x',
      { metalness: 0.3, roughness: 0.57 });
    for (const x of [-.50, .50]) cylinder(group, .225, .10, x, 0, .50, 0x30373a);
    const winding = Array.from({ length: 193 }, (_, i) => {
      const t = i / 192, angle = t * Math.PI * 24;
      return new THREE.Vector3((t - .5) * .88, Math.cos(angle) * .201, .50 + Math.sin(angle) * .201);
    });
    group.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(winding), 192, .021, 7, false),
      material(COPPER, { metalness: .8, roughness: .29 })));
  } else if (type === 'dc_motor') {
    // FA-130RA envelope: 25 mm body, Ø20.1 mm rolled can, 15.1 mm flats.
    group.userData.physicalUnits = true;
    group.userData.terminals = [[-1.47, -.46, .78], [-1.47, .46, .78]];
    const profile = new THREE.Shape();
    for (let i = 0; i < 64; i++) {
      const angle = 2 * Math.PI * i / 64;
      const flat = THREE.MathUtils.clamp(Math.cos(angle) * 1.005, -.755, .755), arc = Math.sin(angle) * 1.005;
      if (i === 0) profile.moveTo(flat, arc); else profile.lineTo(flat, arc);
    }
    profile.closePath();
    for (const [x, depth, color, sheen] of [[-1.04, 2.28, 0xbec5c8, .83], [-1.25, .22, 0x3c474c, .12]]) {
      const can = new THREE.Mesh(new THREE.ExtrudeGeometry(profile, { depth, bevelEnabled: false }), material(color, { metalness: sheen, roughness: .32 }));
      can.geometry.rotateY(Math.PI / 2);
      can.position.set(x, 0, .78); group.add(can);
    }
    for (const y of [-.46, .46]) {
      box(group, .31, .12, .035, -1.36, y, .78, 0xc3aa73, { metalness: .78 }, .008);
      box(group, .14, .21, .22, -1.26, y, .78, CASE, {}, .025);
    }
    cylinder(group, .3075, .17, 1.29, 0, .78, 0xa2abb0, 'x', { metalness: .83, roughness: .23 });
    for (const y of [-.64, .64]) cylinder(group, .08, .015, 1.248, y, .78, CASE);
    const rotor = new THREE.Group();
    rotor.position.set(1.70, 0, .78);
    group.add(rotor);
    cylinder(rotor, .10, .94, .02, 0, 0, STEEL, 'x', { metalness: .86, roughness: .22 });
    box(rotor, .40, .044, .013, .25, 0, .091, 0x707b7f, { metalness: .75 }, .002);
    group.userData.rotor = rotor;
  } else if (type === 'servo') {
    boardPins(group, pins);
    box(group, 0.94, 0.82, 0.47, 0, 0, 0.53, 0x3576a0,
      { roughness: 0.42 }, 0.06);
    cylinder(group, 0.22, 0.09, 0.23, 0, 0.83, 0xd9dfdf, 'z',
      { metalness: 0.58 });
    const horn = box(group, 0.42, 0.06, 0.06, 0.23, 0, 0.92, 0xe4e5d7,
      { roughness: 0.4 }, 0.012);
    group.userData.servoHorn = horn;
    text(group, 'SERVO', -0.18, -0.24, 0.82, 0.47, 0.16);
  } else if (type === 'battery') {
    boardPins(group, pins);
    box(group, 0.86, 0.92, 0.49, 0, 0, 0.53, 0x354c3e,
      { metalness: 0.14, roughness: 0.6 }, 0.09);
    box(group, 0.32, 0.92, 0.50, -0.27, 0, 0.53, 0xc6aa50,
      { metalness: 0.36 }, 0.03);
    text(group, 'BAT', 0.12, 0, 0.80, 0.46, 0.18);
  } else if (['vsource', 'acsource', 'isource'].includes(type)) {
    boardPins(group, pins);
    box(group, 0.78, 0.82, 0.51, 0, 0, 0.53, 0x425a65,
      { metalness: 0.3, roughness: 0.47 }, 0.06);
    box(group, 0.48, 0.29, 0.035, 0, 0.14, 0.81, 0x1e3036, {}, 0.02);
    text(group, type === 'vsource' ? 'DC' : type === 'acsource' ? 'AC' : 'I',
      0, 0.14, 0.84, 0.36, 0.17, '#b5e4d8');
    for (const y of [-0.23, 0.0]) {
      cylinder(group, 0.055, 0.04, 0.22, y, 0.82, y ? COPPER : 0x869fac,
        'z', { metalness: 0.7 });
    }
  } else if (type === 'ground') {
    cylinder(group, 0.09, 0.38, 0, 0.34, 0.55, COPPER, 'y',
      { metalness: 0.8 });
    for (const [y, width] of [[0.03, 0.62], [-0.10, 0.43], [-0.22, 0.22]]) {
      box(group, width, 0.07, 0.10, 0, y, 0.44, STEEL,
        { metalness: 0.8 }, 0.015);
    }
  } else if (['switch', 'pushbutton'].includes(type)) {
    pairLeads(group, 0.38);
    box(group, 0.82, 0.62, 0.29, 0, 0, 0.49, CASE, {}, 0.05);
    if (type === 'switch') {
      const lever = box(group, 0.11, 0.10, 0.36, 0, 0, 0.78, STEEL,
        { metalness: 0.75 }, 0.025);
      lever.rotation.y = component.params?.closed ? 0 : 0.35;
    } else {
      const cap = cylinder(group, 0.19, 0.15, 0, 0, 0.75, 0xd65d4f, 'z',
        { roughness: 0.4 });
      cap.userData.liveControl = true;
      group.userData.actuator = { object: cap, restZ: .75, mode: 'button' };
    }
  } else if (type === 'fuse') {
    pairLeads(group, 0.42);
    cylinder(group, 0.16, 0.76, 0, 0, 0.55, 0xcbd4d3, 'x',
      { opacity: 0.42, roughness: 0.16 });
    for (const x of [-0.37, 0.37]) {
      cylinder(group, 0.17, 0.13, x, 0, 0.55, STEEL, 'x',
        { metalness: 0.8 });
    }
  } else if (type === 'relay') {
    boardPins(group, pins);
    box(group, 0.93, 0.76, 0.52, 0, 0, 0.55, 0x3f7aa3,
      { opacity: 0.76, roughness: 0.38 }, 0.06);
    text(group, 'RELAY', 0, 0, 0.84, 0.62, 0.17);
  } else if (type === 'lamp') {
    pairLeads(group, 0.32);
    cylinder(group, 0.24, 0.17, 0, 0, 0.38, STEEL, 'z',
      { metalness: 0.74 });
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.32, 22, 16),
      material(0xf9deb0, { opacity: 0.58, roughness: 0.14 }));
    bulb.material.emissive.setHex(0xffbd67);
    bulb.material.emissiveIntensity = 0.015;
    bulb.position.z = 0.68;
    group.add(bulb);
    group.userData.ledDomeMaterial = bulb.material;
  } else if (type === 'buzzer') {
    pairLeads(group, 0.38);
    cylinder(group, 0.34, 0.45, 0, 0, 0.55, CASE, 'z',
      { roughness: 0.48 });
    cylinder(group, 0.14, 0.02, 0, 0, 0.80, 0x12181b, 'z');
  } else if (type === 'arduino_uno') {
    unoBoard(group, pins);
  } else if (type === 'arduino_nano') {
    boardPins(group, pins);
    box(group, 0.77, 0.96, 0.12,
      0, 0, 0.45, 0x28799d,
      { roughness: 0.66 }, 0.055);
    box(group, 0.34, 0.35,
      0.13, 0.03, 0, 0.59, CASE, {}, 0.03);
    for (const x of [-0.32, 0.32]) {
      for (const y of [-0.34, -0.17, 0, 0.17, 0.34]) {
        box(group, 0.08, 0.08, 0.12, x, y, 0.57, CASE, {}, 0.01);
      }
    }
    text(group, 'NANO', 0, -0.34, 0.57, 0.38, 0.16);
  } else if (['npn', 'pnp', 'nmos', 'pmos'].includes(type)) {
    boardPins(group, pins);
    box(group, 0.64, 0.75, 0.40, 0.05, 0, 0.52, CASE, {}, 0.08);
    text(group, type.toUpperCase(), 0.05, 0, 0.75, 0.55, 0.17);
  } else if (['and', 'or', 'not', 'nand', 'nor', 'xor', 'xnor',
    'comparator', 'opamp'].includes(type)) {
    boardPins(group, pins);
    chip(group, component);
  } else if (['voltmeter', 'ammeter'].includes(type)) {
    pairLeads(group, 0.42);
    box(group, 0.78, 0.65, 0.35, 0, 0, 0.54, 0x3c535d, {}, 0.05);
    box(group, 0.51, 0.27, 0.03, 0, 0.08, 0.75, 0x1c3036, {}, 0.015);
    text(group, type === 'voltmeter' ? 'V' : 'A', 0, 0.08, 0.80,
      0.27, 0.19, '#b5e4d8');
  } else if (['thermistor', 'photoresistor', 'ptc_thermistor',
    'rtd_sensor', 'strain_gauge', 'varistor'].includes(type)) {
    pairLeads(group, 0.34);
    cylinder(group, 0.29, 0.13, 0, 0, 0.54,
      type === 'thermistor' ? 0x9a6347 : 0xbda769, 'z');
    text(group, definition?.symbol || (type === 'thermistor' ? 'NTC' : 'LDR'),
      0, 0, 0.64, 0.52, 0.17, '#2c2c2a');
  } else if (type === 'solar_cell') {
    boardPins(group, pins);
    box(group, 0.90, 0.69, 0.16, 0, 0, 0.51, 0x275f72, {}, 0.025);
    for (const x of [-0.28, 0, 0.28]) {
      box(group, 0.20, 0.52, 0.015, x, 0, 0.60, 0x2584a1, {}, 0.008);
      box(group, 0.015, 0.49, 0.018, x, 0, 0.615, STEEL, { metalness: 0.8 }, 0);
    }
  } else if (type === 'thermocouple') {
    pairLeads(group, 0.38);
    cylinder(group, 0.11, 0.45, -0.22, 0.04, 0.55, COPPER);
    cylinder(group, 0.11, 0.45, 0.22, -0.04, 0.55, STEEL);
    text(group, 'TC', 0, 0, 0.72, 0.40, 0.18);
  } else if (type === 'spdt_switch') {
    boardPins(group, pins);
    box(group, 0.87, 0.74, 0.30, 0, 0, 0.50, CASE, {}, 0.05);
    const lever = box(group, 0.45, 0.075, 0.10, 0.06,
      component.params?.toB ? -0.09 : 0.09, 0.69, STEEL,
      { metalness: 0.7 }, 0.015);
    lever.rotation.z = component.params?.toB ? -0.3 : 0.3;
    text(group, 'SPDT', 0, -0.26, 0.74, 0.48, 0.15);
  } else if (type === 'bridge_rectifier') {
    boardPins(group, pins);
    box(group, 0.90, 0.76, 0.41, 0, 0, 0.55, CASE, {}, 0.06);
    text(group, 'BR', 0, 0, 0.79, 0.45, 0.19);
    text(group, '+', 0.29, 0.22, 0.79, 0.13, 0.14);
  } else if (type === 'phototransistor') {
    pairLeads(group, 0.34);
    cylinder(group, 0.26, 0.51, 0, 0, 0.55, 0x276776, 'z',
      { opacity: 0.72, roughness: 0.3 });
    text(group, 'PT', 0, 0, 0.84, 0.35, 0.17);
  } else {
    // Remaining uncommon devices use a distinct, labeled generic package.
    boardPins(group, pins);
    const wide = pins.length >= 3;
    box(group, wide ? 0.98 : 0.83, wide ? 0.81 : 0.68,
      0.41, 0, 0, 0.54, 0x374e58, {}, 0.055);
    text(group, getComponentDefinition(type)?.symbol || type.toUpperCase(),
      0, 0, 0.79, wide ? 0.75 : 0.60, 0.19);
  }
  if (useCad) attachSimulationShell(group, component);
  return group;
}
