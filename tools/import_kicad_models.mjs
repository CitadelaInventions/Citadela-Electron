/** Tessellate a pinned, attributed subset of the KiCad 3D library for offline use. */
import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';

const cache = path.resolve(process.argv[2] ?? '');
if (!process.argv[2]) throw new Error('Pass the cache directory containing occt-import-js.');
const folder = path.resolve(import.meta.dirname, '../src/assets/hardware-models');
const manifestPath = path.resolve(import.meta.dirname, '../src/data/hardware-model-sources.json');
const require = createRequire(path.join(cache, 'package.json'));
const occt = await require('occt-import-js')();
const exec = promisify(execFile);
const ref = '9.0.0';
const project = 'https://gitlab.com/kicad/libraries/kicad-packages3D';
const models = {
  resistor: ['Resistor_THT', 'R_Axial_DIN0207_L6.3mm_D2.5mm_P7.62mm_Horizontal'],
  diode: ['Diode_THT', 'D_DO-35_SOD27_P7.62mm_Horizontal'],
  capacitor: ['Capacitor_THT', 'CP_Radial_D5.0mm_P2.50mm'],
  ceramic: ['Capacitor_THT', 'C_Disc_D5.0mm_W2.5mm_P2.50mm'],
  led: ['LED_THT', 'LED_D5.0mm_Clear'],
  rgb: ['LED_THT', 'LED_D5.0mm-4_RGB'],
  to92: ['Package_TO_SOT_THT', 'TO-92_Inline'],
  to220: ['Package_TO_SOT_THT', 'TO-220-3_Vertical'],
  trimPot: ['Potentiometer_THT', 'Potentiometer_Bourns_3296W_Vertical'],
  pushbutton: ['Button_Switch_THT', 'SW_PUSH_6mm'],
  slide: ['Button_Switch_THT', 'SW_E-Switch_EG1224_SPDT_Angled'],
  relay: ['Relay_THT', 'Relay_SPDT_Omron_G5V-1'],
  inductor: ['Inductor_THT', 'L_Axial_L11.0mm_D4.5mm_P15.24mm_Horizontal_Fastron_MECC'],
  dip8: ['Package_DIP', 'DIP-8_W7.62mm'],
  usbA: ['Connector_USB', 'USB_A_Molex_67643_Horizontal'],
  usbC: ['Connector_USB', 'USB_C_Receptacle_Amphenol_12401610E4-2A'],
  usbC16: ['Connector_USB', 'USB_C_Receptacle_GCT_USB4105-xx-A_16P_TopMnt_Horizontal'],
  usbC6: ['Connector_USB', 'USB_C_Receptacle_GCT_USB4135-GF-A_6P_TopMnt_Horizontal'],
  usbMicro: ['Connector_USB', 'USB_Micro-B_Molex_47346-0001'],
  usbMini: ['Connector_USB', 'USB_Mini-B_Lumberg_2486_01_Horizontal'],
  audioJack: ['Connector_Audio', 'Jack_3.5mm_CUI_SJ1-3525N_Horizontal'],
  vga: ['Connector_Dsub', 'DSUB-15-HD_Socket_Horizontal_P2.29x1.90mm_EdgePinOffset3.03mm_Housed_MountingHolesOffset4.94mm'],
  serial: ['Connector_Dsub', 'DSUB-9_Pins_Horizontal_P2.77x2.84mm_EdgePinOffset9.40mm'],
  lcd: ['Display', 'LCD-016N002L'],
  dip14: ['Package_DIP', 'DIP-14_W7.62mm'],
  dip16: ['Package_DIP', 'DIP-16_W7.62mm'],
  dip18: ['Package_DIP', 'DIP-18_W7.62mm'],
  dip20: ['Package_DIP', 'DIP-20_W7.62mm'],
  dip24: ['Package_DIP', 'DIP-24_W7.62mm'],
  do41: ['Diode_THT', 'D_DO-41_SOD81_P7.62mm_Horizontal'],
  do201: ['Diode_THT', 'D_DO-201AD_P12.70mm_Horizontal'],
  sod123: ['Diode_SMD', 'D_SOD-123'],
  sma: ['Diode_SMD', 'D_SMA'],
  smbj: ['Diode_SMD', 'D_SMB'],
  smcj: ['Diode_SMD', 'D_SMC'],
  sot23: ['Package_TO_SOT_SMD', 'SOT-23'],
  sot223: ['Package_TO_SOT_SMD', 'SOT-223'],
  to126: ['Package_TO_SOT_THT', 'TO-126-3_Vertical'],
  to247: ['Package_TO_SOT_THT', 'TO-247-3_Vertical'],
  soic8: ['Package_SO', 'SOIC-8_3.9x4.9mm_P1.27mm'],
  soic14: ['Package_SO', 'SOIC-14_3.9x8.7mm_P1.27mm'],
  soic16: ['Package_SO', 'SOIC-16_3.9x9.9mm_P1.27mm'],
  res0603: ['Resistor_SMD', 'R_0603_1608Metric'],
  res0805: ['Resistor_SMD', 'R_0805_2012Metric'],
  res1206: ['Resistor_SMD', 'R_1206_3216Metric'],
  led0805: ['LED_SMD', 'LED_0805_2012Metric'],
  led1206: ['LED_SMD', 'LED_1206_3216Metric'],
  radial8: ['Capacitor_THT', 'CP_Radial_D8.0mm_P3.50mm'],
  radial10: ['Capacitor_THT', 'CP_Radial_D10.0mm_P5.00mm'],
  ldr: ['OptoDevice', 'R_LDR_5.1x4.3mm_P3.4mm_Vertical'],
  buzzer12: ['Buzzer_Beeper', 'Buzzer_12x9.5RM7.6'],
  relaySrd: ['Relay_THT', 'Relay_SPDT_SANYOU_SRD_Series_Form_C'],
  sevenSegment: ['Display', 'HDSM-441B_HDSM-443B'],
  bargraph: ['Display', 'HDSP-4830'],
  oled128: ['Display', 'Adafruit_SSD1306'],
  db25: ['Connector_Dsub', 'DSUB-25_Pins_Horizontal_P2.77x2.84mm_EdgePinOffset4.94mm_Housed_MountingHolesOffset4.94mm'],
  photodiode: ['OptoDevice', 'Osram_SFH205'],
  phototransistor: ['OptoDevice', 'Osram_LPT80A'],
  fuse0805: ['Fuse', 'Fuse_0805_2012Metric'],
  pin2: ['Connector_PinHeader_2.54mm', 'PinHeader_1x02_P2.54mm_Vertical'],
  antenna: ['RF_Antenna', 'Johanson_2450AT18x100'],
};

// GLTFExporter reads its binary blob with the browser FileReader API.
globalThis.FileReader ??= class FileReader {
  readAsArrayBuffer(blob) {
    blob.arrayBuffer().then((data) => {
      this.result = data;
      this.onloadend?.();
    }, (error) => this.onerror?.(error));
  }
};

async function download(uri, destination) {
  const command = 'Invoke-WebRequest -TimeoutSec 35 -Uri $env:CITADELA_CAD_URL -OutFile $env:CITADELA_CAD_DEST';
  await exec('pwsh', ['-NoProfile', '-Command', command], {
    env: { ...process.env, CITADELA_CAD_URL: uri, CITADELA_CAD_DEST: destination },
  });
  return readFile(destination);
}

function tessellation(bytes) {
  if (!bytes.subarray(0, 20).toString().includes('ISO-10303-21')) throw new Error('Expected STEP source data.');
  const result = occt.ReadStepFile(bytes, { linearUnit: 'millimeter', linearDeflectionType: 'absolute_value',
    linearDeflection: .055, angularDeflection: .3 });
  if (!result.success || !result.meshes.length) throw new Error('The STEP model has no tessellated surfaces.');
  const model = new THREE.Group();
  for (const data of result.meshes) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(data.attributes.position.array, 3));
    if (data.attributes.normal) geometry.setAttribute('normal', new THREE.Float32BufferAttribute(data.attributes.normal.array, 3));
    const faces = data.brep_faces ?? [];
    const original = data.index.array;
    const byColor = new Map();
    let faceIndex = 0;
    for (let triangle = 0; triangle < original.length / 3; triangle += 1) {
      while (faces[faceIndex] && faces[faceIndex].last < triangle) faceIndex += 1;
      const face = faces[faceIndex];
      const color = (face && face.first <= triangle ? face.color : null) ?? data.color ?? [.55, .57, .59];
      const key = color.join(',');
      if (!byColor.has(key)) byColor.set(key, { color, indices: [] });
      byColor.get(key).indices.push(...original.slice(triangle * 3, triangle * 3 + 3));
    }
    let start = 0;
    const materials = [];
    const indices = [];
    for (const { color, indices: groupIndices } of byColor.values()) {
      geometry.addGroup(start, groupIndices.length, materials.length);
      start += groupIndices.length;
      for (const index of groupIndices) indices.push(index);
      const material = new THREE.MeshStandardMaterial({ color: new THREE.Color(...color), roughness: .48,
        metalness: color.every((channel) => channel > .4) && Math.max(...color) - Math.min(...color) < .24 ? .45 : .07 });
      materials.push(material);
    }
    geometry.setIndex(indices);
    if (!data.attributes.normal) geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, materials);
    mesh.name = data.name ?? '';
    model.add(mesh);
  }
  return model;
}

await mkdir(folder, { recursive: true });
const stepManifest = {};
const only = new Set(process.argv.slice(3));
const jobs = Object.entries(models).filter(([id]) => !only.size || only.has(id));
async function convert([id, [library, name]]) {
  const source = `${project}/-/raw/${ref}/${library}.3dshapes/${name}.step`;
  const input = path.join(cache, `citadela-${id}.step`);
  const bytes = await readFile(input).catch(() => download(source, input));
  const model = tessellation(bytes);
  const bbox = new THREE.Box3().setFromObject(model);
  const stamp = { source, library, name, min: bbox.min.toArray(), max: bbox.max.toArray() };
  const glb = await new GLTFExporter().parseAsync(model, { binary: true });
  await writeFile(path.join(folder, `${id}.glb`), Buffer.from(glb));
  stepManifest[id] = stamp;
  console.log(`${id} ${glb.byteLength.toLocaleString()} bytes`);
}
const outcomes = [];
for (let index = 0; index < jobs.length; index += 6) {
  outcomes.push(...await Promise.allSettled(jobs.slice(index, index + 6).map(convert)));
}
if (only.size) {
  const existing = JSON.parse(await readFile(manifestPath, 'utf8').catch(() => '{}'));
  Object.assign(existing, stepManifest);
  Object.assign(stepManifest, existing);
}
const manifest = Object.fromEntries(Object.entries(stepManifest).sort(([a], [b]) => a.localeCompare(b)));
await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
const failed = outcomes.flatMap((outcome, index) => outcome.status === 'rejected' ? [`${jobs[index][0]}: ${outcome.reason.message}`] : []);
if (failed.length) throw new Error(failed.join('\n'));
