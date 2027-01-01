import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { compileUnoSketch } from '../electron/arduinoCompiler.cjs';
import { projectBuilderCommands } from '../src/projectBuilderCommands.js';
import { projectBuilderWorkbench } from '../src/projectBuilderWorkbench.js';
import { autoRoutePcb } from '../src/pcbRouteAll.js';
import { compactPcb } from '../src/pcbCompact.js';
import { validateGeneratedCircuit } from '../src/generatedCircuitValidator.js';
import { curtainCircuit, curtainSketch, groundBuilderCircuit } from '../src/projectBuilderCircuits.js';
import { curtainAssemblyInput, curtainEngineering, curtainMechanism, curtainModels } from '../src/projectBuilderCurtain.js';
import { readProject } from '../src/projectStudio.js';

// Canvas only paints package labels. The test uses the real Three.js meshes and colliders.
globalThis.document = { createElement: () => ({ getContext: () => ({
  measureText: (text) => ({ width: text.length * 22 }), fillText() {}, fillRect() {}, clearRect() {},
  createImageData: (width, height) => ({ data: new Uint8ClampedArray(width * height * 4) }), putImageData() {},
}) }) };

const temp = await mkdtemp(path.join(os.tmpdir(), 'ct-curtain-'));
const worker = new Worker(new URL('../electron/cadWorker.cjs', import.meta.url));
const compile = (_board, source) => compileUnoSketch(source, path.resolve('build/arduino'), temp);
const exact = (model) => new Promise((resolve, reject) => {
  worker.once('message', ({ error, result }) => error ? reject(new Error(error)) : resolve(result));
  worker.postMessage({ id: 1, model, action: 'build' });
});
const signal = new AbortController().signal;
const api = projectBuilderWorkbench({ compile, exact });
const assemblyOnly = process.argv.includes('--assembly-only');
api.route = (circuit, compact) => (compact ? compactPcb : autoRoutePcb)(circuit);
const archive = process.argv.find((argument) => argument.endsWith('.CI2E'));
const files = archive ? readProject(new Uint8Array(await readFile(archive))).files : {};
const build = (draft) => projectBuilderCommands({ files: draft, custom: [], api, validate: (input) => input,
  signal, pendingChat: [], progress: (entry) => console.log(entry.label) });
try {
  const resolved = groundBuilderCircuit([
    { id: 'supply', type: 'DC supply' }, { id: 'gnd', type: 'GND' }, { id: 'led', type: 'LED' },
    { id: 'r', type: 'resistor' },
  ], [{ from: 'supply.+', to: 'r.pin1' }, { from: 'r.pin2', to: 'led.anode' },
    { from: 'led.cathode', to: 'gnd.GND' }, { from: 'supply.-', to: 'gnd.pin' }]);
  assert.equal(validateGeneratedCircuit(resolved).document.wires.length, 4);
  const command = build(files);
  let result;
  if (archive) result = { evidence: { assembly: (await command('assembly_check', {})).evidence } };
  else if (assemblyOnly) {
    await command('schematic', { ...curtainCircuit(), fresh: true });
    await command('firmware', { controller: 'Uno', code: curtainSketch });
    await command('engineering', { features: curtainEngineering });
    files['modeling/solids.json'] = JSON.stringify(curtainModels);
    files['mechanical/gear-train.json'] = JSON.stringify(curtainMechanism);
    await command('assembly', curtainAssemblyInput());
    result = { evidence: { assembly: (await command('assembly_check', {})).evidence } };
  } else result = await command('motorized_curtain', {});
  assert.ok(result.evidence.assembly.travel.opening >= 43);
  assert.ok(result.evidence.assembly.travel.closing <= -43);
  assert.ok(result.evidence.assembly.travel.travel >= 86);
  assert.equal(result.evidence.assembly.travel.simultaneousCommands, 'stopped');
  console.log('Verified curtain travel', result.evidence.assembly.travel);
  const railFile = files['engineering/model.cieng'];
  const poses = await api.assets('engineering', {}, files);
  if (railFile) assert.deepEqual(poses.find(({ ref }) => ref === 'track').position.map((value) => value || 0), [0, 5, 0],
    'Assembly asset generation must leave the shared CAD tessellation in Engineering coordinates.');
  if (!assemblyOnly && !archive) {
    assert.equal(result.evidence.pcb.remaining, 0);
    for (const name of ['circuits/schematic.json', 'ide/Sketch.ino', 'pcb/board.json', 'engineering/model.cieng',
      'modeling/solids.json', 'mechanical/gear-train.json', 'assembly/machine.json']) assert.ok(files[name], name);
    const indicator = await build({})('led_indicator', { voltage: 5, resistance: 330 });
    assert.ok(indicator.evidence.currentMiliamps > 8 && indicator.evidence.currentMiliamps < 10);
    assert.equal(indicator.evidence.pcb.remaining, 0);
  }
} finally {
  await worker.terminate();
  await rm(temp, { recursive: true, force: true, maxRetries: 5 });
}
