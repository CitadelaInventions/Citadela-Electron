import { Box3, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import sources from './data/hardware-model-sources.json' with { type: 'json' };
import { getComponentDefinition } from './componentCatalog.js';
import { getElectricalModel } from './electricalPartsCatalog.js';

const packages = {
  resistor: 'resistor', diode: 'diode', zener: 'diode', schottky: 'diode',
  capacitor: 'capacitor', led: 'led', rgb_led: 'rgb', npn: 'to92', pnp: 'to92',
  nmos: 'to220', pmos: 'to220', potentiometer: 'trimPot', pushbutton: 'pushbutton',
  switch: 'slide', spdt_switch: 'slide', relay: 'relay', inductor: 'inductor',
  opamp: 'dip8', comparator: 'dip8', usb_a: 'usbA', usb_c: 'usbC', usb_c_16: 'usbC16',
  usb_c_6: 'usbC6', usb_micro: 'usbMicro', usb_mini: 'usbMini', vga: 'vga',
  serial_de9: 'serial', aux_trs_switched: 'audioJack',
};
const exactPcb = {
  resistor: { model: 'resistor', anchorX: 3.81, reverse: false },
  diode: { model: 'diode', anchorX: 3.81, reverse: true },
  led: { model: 'led', anchorX: 1.27, reverse: true, name: 'LED_D5.0mm' },
};
const pending = new Map();
const embeddedModels = () => import.meta.glob('./assets/hardware-models/*.glb', { query: '?url&inline', import: 'default' });
let loader;

function packageFor(part) {
  const definition = getComponentDefinition(part.type);
  const record = getElectricalModel(part.catalogPartId);
  const type = definition?.visualModel ?? part.type;
  const materialName = record?.package?.toLowerCase() ?? '';
  if (type === 'capacitor' && part.params?.capacitance < 1e-6) return 'ceramic';
  if (type === 'rf_antenna') return materialName === 'chip antenna' || !record ? 'antenna' : null;
  if (type === 'i2c_screen') return record?.model === 'Adafruit 292' ? 'lcd' : null;
  if (definition?.hardware) return packages[part.type];
  return packages[type];
}

function load(key) {
  if (!pending.has(key)) {
    loader ??= new GLTFLoader();
    const resolveModel = embeddedModels()[`./assets/hardware-models/${key}.glb`];
    if (!resolveModel) return Promise.reject(new Error('The bundled model file is missing.'));
    pending.set(key, resolveModel().then((url) => loader.loadAsync(url)).then(({ scene }) => scene));
  }
  return pending.get(key);
}

function install(owner, id, callback) {
  if (!globalThis.document?.baseURI || !sources[id]) return;
  load(id).then((template) => {
    if (!owner.parent) return;
    const model = template.clone(true);
    model.traverse((object) => {
      if (!object.isMesh) return;
      object.geometry = object.geometry.clone();
      object.material = Array.isArray(object.material)
        ? object.material.map((material) => material.clone()) : object.material.clone();
      object.userData = { kind: 'component', componentId: owner.userData.componentId };
    });
    callback(model);
    owner.userData.hardwareAsset = id;
    owner.userData.hardwareSource = sources[id].source;
    owner.add(model);
    window.dispatchEvent(new CustomEvent('citadela:hardware-shell', { detail: id }));
  }).catch((error) => {
    if (!owner.userData.failedHardwareAsset) console.warn(`Component shell ${id}:`, error.message);
    owner.userData.failedHardwareAsset = id;
  });
}

export function attachSimulationShell(owner, part, scale = 'schematic') {
  const id = packageFor(part);
  if (!id) return;
  const fallback = [...owner.children];
  owner.userData.componentId = part.id;
  install(owner, id, (model) => {
    const bounds = new Box3().setFromObject(model);
    const span = bounds.getSize(new Vector3());
    const center = bounds.getCenter(new Vector3());
    const height = Math.max(.80, ...getComponentDefinition(part.type).pins.map((pin) => Math.abs(pin.y) * 2));
    const factor = scale === 'pcb' ? 1 : Math.min(1.64 / span.x, (height + .25) / span.y, 1.15 / span.z);
    const plane = scale === 'pcb' ? 0 : .15 - Math.min(0, bounds.min.z * factor);
    model.scale.setScalar(factor);
    model.position.set(-center.x * factor, -center.y * factor, plane);
    if (scale === 'pcb') model.rotation.x = Math.PI;
    for (const child of fallback) if (!child.userData.previewLead && !child.userData.liveControl) child.visible = false;
    if (scale !== 'pcb') {
      const actuator = owner.userData.actuator;
      if (actuator) {
        actuator.restZ = Math.max(actuator.restZ, plane + bounds.max.z * factor + .015);
        actuator.object.position.z = actuator.restZ;
      }
      if (id === 'led') {
        const color = part.params?.color || '#f56f57';
        model.updateMatrixWorld(true);
        model.traverse((object) => {
          if (!object.isMesh || new Box3().setFromObject(object).max.z < plane + bounds.max.z * factor * .85) return;
          const materials = Array.isArray(object.material) ? object.material : [object.material];
          for (const material of materials) {
            material.color.set(color);
            material.emissive.set(color);
            owner.userData.ledDomeMaterial = material;
          }
        });
      }
    }
  });
}

export function attachExactPcbPackage(root, part, footprint) {
  const match = exactPcb[part.type];
  const source = match && sources[match.model];
  if (!source || footprint.footprintId !== `${source.library}:${match.name ?? source.name}`) return false;
  const mounting = [...root.children];
  install(root, match.model, (model) => {
    // KiCad models are millimetres on a +Z-up, +Y-up PCB plane. Citadela's
    // PCB coordinates increase down the screen, just as its routed pads do.
    model.scale.y = -1;
    model.rotation.z = match.reverse ? Math.PI : 0;
    model.position.x = match.reverse ? match.anchorX : -match.anchorX;
    for (const child of mounting) child.visible = false;
  });
  return true;
}
