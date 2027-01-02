import * as THREE from 'three';
import { componentPackage, isUsbConnector } from './componentPackages.js';

// Nominal package dimensions in mm along the model's X, Y and Z axes.
// The schematic anchor positions represent the ends of the flexible leads.
const PACKAGES = {
  resistor: [6.3, 2.4, 2.4], capacitor: [6.3, 6.3, 11], inductor: [11, 4.5, 4.5],
  diode: [5.2, 2.7, 2.7], zener: [3.8, 1.8, 1.8], schottky: [5.2, 2.7, 2.7],
  led: [5.8, 5.8, 8.7], rgb_led: [5.8, 5.8, 8.7], photodiode: [5.8, 5.8, 8.7],
  npn: [4.8, 4.8, 4.0], pnp: [4.8, 4.8, 4.0], nmos: [10, 4.5, 15], pmos: [10, 4.5, 15],
  relay: [19, 15.5, 15], potentiometer: [9.5, 9.5, 10], pushbutton: [6, 6, 5],
  switch: [8.6, 4.3, 5.3], spdt_switch: [12, 5, 8], servo: [32, 12, 25],
  dc_motor: [25, 20.1, 15.1], battery: [26.5, 48.5, 17.5],
  ultrasonic_hcsr04: [45, 20, 15], ultrasonic_ping: [46, 22, 16],
  arduino_uno: [68.6, 53.4, 13], arduino_nano: [45, 18, 8.5],
  microphone: [14, 9, 6], pir_motion: [32, 24, 25], touch_sensor: [24, 15, 5],
  rf_transmitter: [19, 19, 5], rf_receiver: [30, 14, 6], rf_antenna: [20, 10, 3],
  keypad4x4: [69, 77, 2], peltier: [40, 40, 4], segment_display: [13, 19, 8],
  usb_c: [9, 7.5, 3.2], usb_a: [14, 15, 7],
};

export function nominalPackageMm(part, definition) {
  if (isUsbConnector(part.type)) {
    const { width, height } = componentPackage(part.type);
    return [width, height, 12];
  }
  if (definition.category === 'Integrated circuits') {
    return [7.6, Math.max(9.8, definition.pins.length / 2 * 2.54), 4.3];
  }
  const type = definition.visualModel ?? part.type;
  if (type === 'esp_board') return [25.4, definition.pins.length >= 26 ? 54 : 45, 8];
  if (type === 'sht31') return [14, 14, 3];
  if (type === 'i2c_screen') {
    const diagonal = (Number(part.params?.displayDiagonal) || 1) * 25.4;
    return [diagonal * .9 + 5, diagonal * .6 + 5, 4];
  }
  return PACKAGES[type];
}

export function sizeSimulationPackage(model, part, definition) {
  const dimensions = nominalPackageMm(part, definition);
  if (!dimensions) return;
  const bounds = new THREE.Box3();
  model.updateMatrixWorld(true);
  model.traverse((object) => {
    if (!object.visible || !object.isMesh || object.userData.previewLead || object.userData.modelLabel) return;
    object.geometry.computeBoundingBox();
    bounds.union(object.geometry.boundingBox.clone().applyMatrix4(object.matrixWorld));
  });
  if (bounds.isEmpty()) return;
  const span = bounds.getSize(new THREE.Vector3());
  const scale = model.userData.physicalUnits ? 1 : Math.min(...dimensions.map((mm, index) => mm / 10 / Math.max(.02, span.getComponent(index))));
  model.scale.setScalar(scale);
  model.position.z = .19 - bounds.min.z * scale;
  return dimensions;
}

export function connectPackageLeads(model, definition) {
  const leads = new THREE.Group();
  const material = new THREE.MeshStandardMaterial({ color: 0xb5b3ad, metalness: .66, roughness: .33 });
  const up = new THREE.Vector3(0, 1, 0);
  for (const [index, pin] of definition.pins.entries()) {
    const terminal = model.userData.terminals?.[index];
    const from = new THREE.Vector3(...(terminal ?? [pin.x, pin.y, .48])).multiply(model.scale).add(model.position);
    const to = new THREE.Vector3(pin.x, pin.y, .55);
    if (terminal) {
      const usb = isUsbConnector(definition.type);
      const tail = from.clone().add(usb
        ? new THREE.Vector3(Math.sign(to.x) * .16, 0, -.025)
        : new THREE.Vector3(-.26, Math.sign(from.y) * .40, -.03));
      const corner = new THREE.Vector3(to.x, tail.y, .25);
      const curve = new THREE.CatmullRomCurve3([from, tail, corner, to]);
      leads.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 22, .024, 8, false), material));
    } else {
      const delta = to.clone().sub(from);
      if (delta.lengthSq() < .0004) continue;
      const lead = new THREE.Mesh(new THREE.CylinderGeometry(.017, .017, delta.length(), 8), material);
      lead.position.copy(from).lerp(to, .5);
      lead.quaternion.setFromUnitVectors(up, delta.normalize());
      leads.add(lead);
    }
  }
  if (!leads.children.length) material.dispose();
  return leads;
}
