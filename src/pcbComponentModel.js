import * as THREE from 'three';
import { getComponentDefinition } from './componentCatalog.js';
import { physicalPcbPackage } from './physicalComponents.js';
import { UNO_BOARD } from './arduinoUno.js';
import { attachExactPcbPackage, attachSimulationShell } from './hardwareModels.js';
import { isUsbConnector } from './componentPackages.js';

const AXIAL = new Set(['resistor', 'diode', 'zener', 'schottky', 'photodiode', 'fuse', 'inductor', 'dc_motor']);
const RADIAL = new Set(['led', 'rgb_led', 'capacitor', 'buzzer', 'lamp', 'phototransistor']);
const BODY_MM = {
  resistor: [6.3, 2.5], diode: [4.6, 2.1], zener: [4.1, 2.0], schottky: [4.5, 2.2],
  led: [5, 5], rgb_led: [5, 5], capacitor: [5, 5], inductor: [6.8, 3.8],
  npn: [4.8, 3.8], pnp: [4.8, 3.8], nmos: [5.1, 4], pmos: [5.1, 4],
  relay: [16.5, 11.6], servo: [16, 11.5], dc_motor: [15.5, 11.8], potentiometer: [8.8, 6.5],
};

function bodyBounds(body) {
  const bounds = new THREE.Box3();
  body.updateMatrixWorld(true);
  body.traverse((object) => {
    if (!object.isMesh || object.userData.modelLabel) return;
    object.geometry.computeBoundingBox();
    bounds.union(object.geometry.boundingBox.clone().applyMatrix4(object.matrixWorld));
  });
  return bounds;
}

function localPad(footprint, pad) {
  const angle = -footprint.rotation * Math.PI / 180;
  const x = pad.x - footprint.x, y = pad.y - footprint.y;
  return new THREE.Vector2(x * Math.cos(angle) - y * Math.sin(angle), x * Math.sin(angle) + y * Math.cos(angle));
}

function joint(parent, x, y, z, outer, inner, inverted, material) {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(inner, outer, .25, 16, 1, true), material);
  mesh.rotation.x = inverted ? -Math.PI / 2 : Math.PI / 2;
  mesh.position.set(x, y, z + (inverted ? -.125 : .125));
  parent.add(mesh);
}

function lead(parent, pad, contact, thickness, radius, material) {
  const { x, y } = pad;
  const bottom = new THREE.Vector3(x, y, -thickness - .48);
  const lift = new THREE.Vector3(x, y, Math.max(.18, contact.z * .59));
  const end = new THREE.Vector3(contact.x, contact.y, contact.z);
  const curve = new THREE.CurvePath();
  curve.add(new THREE.LineCurve3(bottom, lift));
  if (lift.distanceTo(end) > .005) {
    curve.add(new THREE.QuadraticBezierCurve3(lift, new THREE.Vector3(x, y, contact.z), end));
  }
  const mesh = new THREE.Mesh(new THREE.TubeGeometry(curve, 18, radius, 10, false), material);
  mesh.userData.pcbPadContact = { x, y, z: 0 };
  parent.add(mesh);
}

/** Reuse the detailed exteriors at a uniform scale and form a separate lead for each real pad. */
export function createPcbComponentModel(component, footprint, thickness, { live = false } = {}) {
  const type = getComponentDefinition(component.type)?.visualModel ?? component.type;
  const root = new THREE.Group();
  root.name = `${component.id} package and leads`;
  const body = physicalPcbPackage(component);
  const usb = isUsbConnector(component.type);
  const pinIds = getComponentDefinition(component.type)?.pins.map(({ id }) => id) ?? [];
  for (const mesh of body.children.filter((child) => child.userData.previewLead)) {
    mesh.removeFromParent();
    mesh.geometry.dispose();
    mesh.material.dispose();
  }
  const bounds = bodyBounds(body);
  const span = bounds.getSize(new THREE.Vector3());
  const uno = type === 'arduino_uno';
  const [width, height] = BODY_MM[type] ?? [footprint.width * .79, footprint.height * .78];
  const nano = type === 'arduino_nano';
  const scale = uno ? UNO_BOARD.widthMm / UNO_BOARD.width : nano
    ? 1 : body.userData.physicalUnits ? 10
    : Math.min(width / span.x, height / span.y, footprint.width / span.x, footprint.height / span.y);
  const lift = uno ? 3 : nano ? 1.55 : AXIAL.has(type) ? .34 : .16;
  root.userData.packageScale = scale;
  body.scale.setScalar(scale);
  if (usb || type === 'dc_motor') body.scale.y = -scale;
  body.position.z = lift - bounds.min.z * scale;
  root.userData.packageLift = body.position.z;
  root.add(body);
  const tinned = new THREE.MeshStandardMaterial({ color: '#b9c9d1', metalness: .88, roughness: .24 });
  const solder = new THREE.MeshStandardMaterial({ color: '#becdd0', metalness: .79, roughness: .32,
    side: THREE.DoubleSide });
  const xMin = bounds.min.x * scale, xMax = bounds.max.x * scale;
  const yMin = bounds.min.y * scale, yMax = bounds.max.y * scale;
  if (uno) {
    const standoffMaterial = new THREE.MeshStandardMaterial({ color: '#b28d50', metalness: .82, roughness: .33 });
    for (const [x, y] of [[-2.27, 1.56], [-2.10, -1.56], [2.28, 1.46], [2.28, -1.47]]) {
      const standoff = new THREE.Mesh(new THREE.CylinderGeometry(1.7, 1.7, lift, 6), standoffMaterial);
      standoff.rotation.x = Math.PI / 2;
      standoff.position.set(x * scale, y * scale, lift / 2 + .03);
      root.add(standoff);
    }
  }
  for (const pad of footprint.pads) {
    if (pad.mechanical) continue;
    const position = localPad(footprint, pad);
    if (pad.drill === 0) {
      const tab = new THREE.Mesh(new THREE.BoxGeometry(pad.width * .72, pad.height * .76, .2), tinned);
      tab.position.set(position.x, position.y, .13);
      tab.userData.pcbPadContact = { x: position.x, y: position.y, z: 0 };
      root.add(tab);
      continue;
    }
    const radius = Math.min(.25, (pad.drill ?? .8) * .34);
    const contact = {
      x: THREE.MathUtils.clamp(position.x, xMin + .12, xMax - .12),
      y: THREE.MathUtils.clamp(position.y, yMin + .12, yMax - .12),
      z: lift + Math.min(.55, span.z * scale * .25),
    };
    const terminal = body.userData.terminals?.[pinIds.indexOf(pad.pinId)];
    if (terminal && type === 'dc_motor') {
      contact.x = terminal[0] * scale;
      contact.y = -terminal[1] * scale;
      contact.z = body.position.z + terminal[2] * scale;
    } else if (usb || type === 'pushbutton') {
      contact.x = position.x;
      contact.y = position.y;
      contact.z = lift + .25;
    } else if (AXIAL.has(type)) {
      contact.x = position.x < 0 ? xMin + radius : xMax - radius;
      contact.y = 0;
      contact.z = body.position.z + .55 * scale;
    } else if (uno) {
      contact.x = position.x;
      contact.y = position.y;
      contact.z = lift + .7;
    } else if (RADIAL.has(type)) {
      contact.x *= .75;
      contact.y *= .75;
      contact.z = lift + .4;
    }
    lead(root, position, contact, thickness, radius, tinned);
    const outer = Math.max(radius, (pad.diameter ?? 2.2) * .33);
    joint(root, position.x, position.y, .036, outer, radius * 1.08, false, solder);
    joint(root, position.x, position.y, -thickness - .036, outer, radius * 1.08, true, solder);
  }
  root.position.set(footprint.x, footprint.y, 0);
  root.rotation.z = footprint.rotation * Math.PI / 180;
  const liveShell = live && (body.userData.actuator || body.userData.ledDomeMaterial ||
    body.userData.powerIndicator || body.userData.segmentMaterials || body.userData.rotor || body.userData.servoHorn);
  if (!liveShell && component.type !== 'pushbutton' && !attachExactPcbPackage(root, component, footprint)) {
    if (!usb) attachSimulationShell(body, component, 'pcb-body');
  }
  return root;
}
