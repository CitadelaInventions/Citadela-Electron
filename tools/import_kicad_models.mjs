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
      indices.push(...groupIndices);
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
const outcomes = await Promise.allSettled(jobs.map(async ([id, [library, name]]) => {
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
}));
if (only.size) {
  const existing = JSON.parse(await readFile(manifestPath, 'utf8').catch(() => '{}'));
  Object.assign(existing, stepManifest);
  Object.assign(stepManifest, existing);
}
const manifest = Object.fromEntries(Object.entries(stepManifest).sort(([a], [b]) => a.localeCompare(b)));
await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
const failed = outcomes.flatMap((outcome, index) => outcome.status === 'rejected' ? [`${jobs[index][0]}: ${outcome.reason.message}`] : []);
if (failed.length) throw new Error(failed.join('\n'));
