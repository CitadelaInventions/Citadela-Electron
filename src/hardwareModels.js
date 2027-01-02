import { Box3, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import sources from './data/hardware-model-sources.json' with { type: 'json' };
import { getComponentDefinition } from './componentCatalog.js';
import { getElectricalModel } from './electricalPartsCatalog.js';
import { getMosfetModel } from './mosfetCatalog.js';
import { getBjtModel } from './bjtCatalog.js';
import { componentPackage, isUsbConnector, usbPackageOrigin } from './componentPackages.js';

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

const integratedCircuits = /^(?:sn74|ne555$|cd4017$|l293d$)/;
const namedPackages = {
  resistor: { '0603': 'res0603', '0805': 'res0805', '1206': 'res1206' },
  led: { '0805': 'led0805', '1206': 'led1206' },
};
const packageFamilies = [
  [/TO[- ]?247/, 'to247'], [/TO[- ]?220/, 'to220'], [/TO[- ]?126/, 'to126'], [/TO[- ]?92/, 'to92'],
  [/SOT[- ]?223/, 'sot223'], [/SOT[- ]?23(?:[^0-9]|$)/, 'sot23'], [/DO[- ]?201/, 'do201'], [/DO[- ]?41/, 'do41'],
  [/DO[- ]?35/, 'diode'], [/SOD[- ]?123/, 'sod123'], [/SMCJ|DO[- ]?214AB/, 'smcj'],
  [/SMBJ|DO[- ]?214AA/, 'smbj'], [/SMAJ|DO[- ]?214AC/, 'sma'],
];

export function hardwarePackageFor(part) {
  const definition = getComponentDefinition(part.type);
  const record = getElectricalModel(part.catalogPartId) ?? getMosfetModel(part.mosfetModel) ?? getBjtModel(part.bjtModel);
  const type = definition?.visualModel ?? part.type;
  const packageName = record?.package?.toUpperCase() ?? '';
  const pick = (id, match = 'Package reference') => sources[id] ? { id, match, ...sources[id] } : null;
  if (type === 'rf_antenna') return packageName === 'CHIP ANTENNA' || !record ? pick('antenna') : null;
  if (type === 'i2c_screen') {
    if (record?.model === 'Adafruit 292') return pick('lcd');
    if (record?.model === 'Adafruit 326') return pick('oled128');
    return null;
  }
  if (part.type === 'capacitor') {
    if (part.params?.capacitance < 1e-6) return pick('ceramic');
    const width = record?.dimensionsMm?.[0] ?? record?.dimensionsMm?.width;
    return pick(width >= 9.5 ? 'radial10' : width >= 7.5 ? 'radial8' : 'capacitor');
  }
  if (record && packageName && !definition?.hardware) {
    for (const [pattern, id] of packageFamilies) if (pattern.test(packageName)) return pick(id);
    const smallPackage = Object.entries(namedPackages[type] ?? {}).find(([name]) => new RegExp('(^|[^0-9])' + name + '([^0-9]|$)').test(packageName));
    if (smallPackage) return pick(smallPackage[1]);
    if (/SOD|SOT|DO[- ]?[0-9]|0603|0402|2512|SC[- ]?[0-9]|DPAK|DFN|QFN|TO[- ]?[0-9]/.test(packageName)) return null;
  }
  if (part.type === 'l293d') return pick('dip16');
  if (integratedCircuits.test(part.type)) return pick('dip' + definition.pins.length);
  if (part.type === 'rectifier_diode') return record ? null : pick('do41');
  if (part.type === 'tvs_diode') return record ? null : pick('sma');
  if (part.type === 'relay' && /SRD/.test(record?.model ?? '')) return pick('relaySrd');
  if (part.type === 'photoresistor') return pick('ldr');
  if (part.type === 'segment_display') {
    if (!record || /HDSM-44[13]B/.test(record.model)) return pick('sevenSegment');
    if (/HDSP-4830/.test(record.model)) return pick('bargraph');
  }
  if (!record && part.type === 'serial_db25') return pick('db25');
  if (!record && part.type === 'photodiode') return pick('photodiode');
  if (!record && part.type === 'phototransistor') return pick('phototransistor');
  if (!record && part.type === 'fuse') return pick('fuse0805');
  if (!record && ['tmp36', 'hall_switch'].includes(part.type)) return pick('to92');
  if (part.type === 'buzzer' || part.type === 'piezo_transducer') return pick('buzzer12');
  return pick(definition?.hardware ? packages[part.type] : packages[type]);
}

export const MILLIMETRES_PER_SCHEMATIC_UNIT = 10;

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
  const asset = hardwarePackageFor(part);
  if (!asset) { owner.userData.hardwareFidelity = 'Procedural reference'; return; }
  const usbOrigin = usbPackageOrigin(part.type);
  if (isUsbConnector(part.type) && !usbOrigin) {
    owner.userData.hardwareFidelity = 'Procedural reference';
    return;
  }
  const { id } = asset;
  const fallback = [...owner.children];
  owner.userData.componentId = part.id;
  install(owner, id, (model) => {
    const bounds = new Box3().setFromObject(model);
    const span = bounds.getSize(new Vector3());
    const center = bounds.getCenter(new Vector3());
    const board = scale === 'pcb-body';
    const reciprocalScale = 1 / Math.max(.001, owner.scale.x);
    const factor = reciprocalScale * (board ? 1 : 1 / MILLIMETRES_PER_SCHEMATIC_UNIT);
    const plane = (board ? -owner.position.z : .19 - owner.position.z) * reciprocalScale;
    model.scale.setScalar(factor);
    if (usbOrigin) model.position.set(-usbOrigin[0] * factor, usbOrigin[1] * factor, 0);
    else model.position.set(-center.x * factor, -center.y * factor, plane - (board ? 0 : bounds.min.z * factor));
    owner.userData.hardwareFidelity = asset.match;
    owner.userData.hardwareDimensionsMm = span.toArray();
    for (const child of fallback) if (!child.userData.previewLead && !child.userData.liveControl) child.visible = false;
    if (!board) {
      const actuator = owner.userData.actuator;
      if (actuator) {
        actuator.restZ = model.position.z + bounds.max.z * factor + .015 * reciprocalScale;
        actuator.object.position.z = actuator.restZ;
      }
      if (id === 'led') {
        const color = part.params?.color || '#f56f57';
        model.updateMatrixWorld(true);
        model.traverse((object) => {
          if (!object.isMesh || new Box3().setFromObject(object).max.z < model.position.z + bounds.max.z * factor * .85) return;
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
  const origin = usbPackageOrigin(part.type);
  if (origin && footprint.footprintId === componentPackage(part.type).library) {
    const mounting = [...root.children];
    install(root, packages[part.type], (model) => {
      model.scale.y = -1;
      model.position.set(-origin[0], -origin[1], 0);
      root.userData.hardwareFidelity = 'Verified footprint match';
      for (const child of mounting) child.visible = false;
    });
    return true;
  }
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
    root.userData.hardwareFidelity = 'Verified footprint match';
    for (const child of mounting) child.visible = false;
  });
  return true;
}
