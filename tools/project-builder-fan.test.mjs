import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { compileUnoSketch } from '../electron/arduinoCompiler.cjs';
import { builderCommandGuide, builderPrompt, projectBuilderCommands } from '../src/projectBuilderCommands.js';
import { buildProjectDraft } from '../src/projectBuilderSession.js';
import { projectBuilderWorkbench } from '../src/projectBuilderWorkbench.js';

globalThis.document = { createElement: () => ({ getContext: () => ({
  measureText: (text) => ({ width: text.length * 22 }), fillText() {}, fillRect() {}, clearRect() {},
  createImageData: (width, height) => ({ data: new Uint8ClampedArray(width * height * 4) }), putImageData() {},
}) }) };

const goal = 'build a desktop fan that can be controlled with a potentiometer to control the fan speed. Make a casing.';
const original = {}, files = {}, checks = [], commands = [], labels = [];
const signal = new AbortController().signal;
const cache = await mkdtemp(path.join(os.tmpdir(), 'ct-fan-'));
const worker = new Worker(new URL('../electron/cadWorker.cjs', import.meta.url));
let call = 0;
const exact = (model, action = 'build') => new Promise((resolve, reject) => {
  worker.once('message', ({ error, result }) => error ? reject(new Error(error)) : resolve(result));
  worker.postMessage({ id: ++call, model, action });
});
const compile = (_board, source) => compileUnoSketch(source, path.resolve('build/arduino'), cache);
const execute = projectBuilderCommands({ files, custom: [], pendingChat: [], validate: (input) => input, signal,
  api: { exact, compile, route: () => { throw new Error('The fan workflow must not attempt PCB routing.'); } } });

try {
  const first = [
    { action: 'planning', tasks: [{ id: 'rpm', title: 'Verify the fan speed', tab: 'schematic' }] },
    { action: 'circuit_module', kind: 'led_dimmer' },
    { action: 'enclosure', height: 18 },
  ];
  const summary = await buildProjectDraft({
    goal, priority: 'balanced', files, original, prompt: builderPrompt, checks, signal, refine: false,
    context: () => ({}),
    step(messages) {
      const { suggestedNext } = JSON.parse(messages.at(-1).content);
      return JSON.stringify(first.shift() ?? suggestedNext ?? { action: 'finish', summary: 'Fan controller and casing verified.' });
    },
    execute(action, params) { commands.push(action); return execute(action, params); },
    update(result) { labels.push(result.label); if (result.checked) checks.push(result); },
  });
  assert.equal(summary, 'Fan controller and casing verified.', labels.join('\n'));
  assert.deepEqual(commands, ['planning', 'fan_speed', 'fan_housing']);
  assert.ok(labels.some((label) => label.includes('goal calls for a fan speed controller')));
  assert.ok(labels.some((label) => label.includes('fan casing uses Engineering')));
  const rpm = checks[0].evidence.fanSpeed;
  assert.equal(rpm[0].rpm, 0);
  assert.ok(rpm[0].rpm < rpm[1].rpm && rpm[1].rpm < rpm[2].rpm && rpm[2].rpm < rpm[3].rpm);
  assert.ok(rpm.every(({ peakAmps }) => peakAmps < .8));
  assert.equal(files['pcb/board.json'], undefined);
  assert.match(files['ide/Sketch.ino'], /analogRead\(speedInput\)/);
  assert.ok(JSON.parse(files['circuits/schematic.json']).components.find(({ id }) => id === 'Uno').firmware.hex.startsWith(':'));
  const housing = checks[1].evidence;
  assert.deepEqual(housing.fanHousing.frame, [80, 80, 25]);
  assert.equal(housing.parts.length, 2);
  assert.deepEqual((await execute('engineering_check', {})).evidence.collisions, []);
  const cad = JSON.parse(files['engineering/model.cieng']);
  assert.equal(cad.features.filter(({ name, kind }) => /mounting hole/.test(name) && kind === 'extrude').length, 8);

  const simulator = projectBuilderCommands({ files, custom: [], pendingChat: [], validate: (input) => input, signal,
    api: projectBuilderWorkbench({ exact, compile }) });
  const assembled = await simulator('fan_assembly', {});
  assert.ok(assembled.evidence.rotor);
  assert.equal(JSON.parse(files['modeling/solids.json'])[0].shape, 'Imported mesh');
  const spinning = await simulator('assembly_check', {});
  assert.ok(spinning.evidence.controls[3].rpm > 600);
  assert.ok(spinning.evidence.controls[3].revolutions > spinning.evidence.controls[1].revolutions);
  assert.ok(spinning.evidence.controls[4].rpm < spinning.evidence.controls[3].rpm * .35);
  const airflow = await simulator('fan_airflow', {});
  assert.ok(airflow.evidence.openLanes > 0 && airflow.evidence.openLanes < airflow.evidence.testedLanes);
  assert.equal(airflow.evidence.readings[0].flow, 0);
  assert.ok(airflow.evidence.readings[3].flow > airflow.evidence.readings[1].flow);
  console.log('Assembly sweep:', spinning.evidence.controls.map(({ rpm }) => rpm), 'airflow:', airflow.evidence.readings.map(({ flow }) => flow.toFixed(2)));

  const featureReference = builderCommandGuide({ feature: 'forceback' });
  assert.ok(Object.hasOwn(featureReference.inputs, 'selector'));
  await assert.rejects(execute('engineering', { features: [{ id: 'case-box', kind: 'Box' }] }),
    /"case-box" used invalid kind "Box".*sketch feature/);
  const { evidence: solid } = await execute('engineering_inspect', { body: 'fan-shroud' });
  assert.ok(solid.faces.some(({ normal }) => normal.length === 3));
  assert.ok(solid.edges.some(({ length }) => length > 0));
  await execute('engineering', { variables: { control_opening: '9' },
    features: [{ id: 'fan-knob-profile', input: { width: 'control_opening' } }] });
  const profile = await execute('engineering_inspect', { feature: 'fan-knob-profile' });
  assert.equal(profile.evidence.input.width, 'control_opening');
  assert.equal(profile.evidence.input.shape, 'circle');
  await execute('engineering_export', { name: 'desktop-fan' });
  assert.match(files['engineering/desktop-fan.step'], /^ISO-10303-21;/);

  const imported = { 'engineering/desktop-fan.step': files['engineering/desktop-fan.step'] };
  const importCommands = projectBuilderCommands({ files: imported, custom: [], pendingChat: [], signal, api: { exact } });
  const reference = await importCommands('engineering_import', { path: 'engineering/desktop-fan.step', id: 'reference' });
  assert.equal(reference.evidence.length, 2);

  const motionFiles = {};
  const motion = projectBuilderCommands({ files: motionFiles, custom: [], pendingChat: [], signal, api: { exact } });
  const box = (id, x, y, width, height, depth) => [
    { id: id + '-profile', kind: 'sketch', input: { shape: 'rectangle', x, y, width, height } },
    { id, kind: 'extrude', input: { sketch: id + '-profile', depth } },
  ];
  await motion('engineering', { features: [...box('slider', 0, 0, 12, 8, 4), ...box('rail', 0, 7, 62, 3, 5)] });
  await assert.rejects(motion('engineering_check', { expect: [{ body: 'slider', size: [12, 7, 4] }] }),
    /size measured \[12, 8, 4\] mm; expected \[12, 7, 4\]/);
  const measured = await motion('engineering_check', { expect: [{ body: 'slider', size: [12, 8, 4], center: [0, 0, null] }] });
  assert.equal(measured.evidence.measurements.length, 1);
  const track = await motion('engineering_inspect', { body: 'rail' });
  const along = track.evidence.edges.find(({ length, start, end }) => length > 60 && start[0] < end[0]);
  assert.ok(along);
  const slide = await motion('engineering_motion', { body: 'slider', rail: { body: 'rail', edge: along.index }, displacement: [100, 1, 0] });
  assert.ok(Math.abs(slide.evidence.displacement[0] - 25) < .03);
  assert.equal(slide.evidence.stoppedBy, 'rail end');

  const plateFiles = {}, plateChecks = [], plateLog = [];
  const plateExecute = projectBuilderCommands({ files: plateFiles, custom: [], pendingChat: [], signal, api: { exact } });
  const exportPlate = { action: 'engineering_export', name: 'plate' };
  const replies = [
    { action: 'engineering', features: box('plate', 0, 0, 44, 28, 5) },
    exportPlate, { action: 'engineering_check' }, exportPlate, { action: 'finish', summary: 'Editable measured plate exported.' },
  ];
  assert.equal(await buildProjectDraft({
    goal: 'In Engineering create a 44 mm by 28 mm by 5 mm plate centered at X=0 and Y=0, then export STEP.',
    priority: 'balanced', files: plateFiles, original: {}, prompt: builderPrompt, checks: plateChecks, signal, refine: false,
    context: () => ({}), execute: plateExecute, step: () => JSON.stringify(replies.shift()),
    update(result) { plateLog.push(result.label); if (result.checked) plateChecks.push(result); },
  }), 'Verified the requested Engineering geometry and exported the editable design as STEP.');
  assert.ok(plateLog.some((label) => label.includes('before exporting STEP')));
  assert.ok(plateLog.some((label) => label.includes('dimensions passed')));
  assert.match(plateFiles['engineering/plate.step'], /^ISO-10303-21;/);

  const adjacentFiles = {};
  const adjacent = projectBuilderCommands({ files: adjacentFiles, custom: [], pendingChat: [], signal,
    api: projectBuilderWorkbench({ exact, compile }) });
  await adjacent('planning', { tasks: [{ id: 'draw', title: 'Draw fixture', tab: 'designer' }, { id: 'verify', title: 'Verify fixture', tab: 'cnc' }],
    links: [{ from: 'draw', to: 'verify', kind: 'sequence', notes: 'Review the cutter path first.' }] });
  await adjacent('planning', { tasks: [{ id: 'draw', status: 'done' }] });
  assert.equal(JSON.parse(adjacentFiles['planning/board.json']).blocks[0].status, 'done');
  const meshRecovery = await adjacent('mechanical', { sourceId: 'gear-train-01', attachments: [{ a: 'drive', b: 'output', kind: 'shaft' }], gears: [
    { id: 'drive', kind: 'spur', teeth: 20, module: 2, x: 0, y: 0 },
    { id: 'output', kind: 'spur', teeth: 40, module: 2, x: 60, y: 0 },
  ] });
  assert.deepEqual(meshRecovery.evidence.shaftLinksReplacedByMesh, [['drive', 'output']]);
  const gears = await adjacent('gear_check', { rpm: 120 });
  assert.equal(gears.evidence.gearsRpm.find(({ id }) => id === 'output').rpm, -60);
  await adjacent('cnc_objects', { stock: { width: 80, height: 50, thickness: 4, diameter: 2, workSystem: 'G55' },
    items: [{ id: 'pocket', type: 'rectangle', operation: 'pocket', x: 40, y: 25, width: 22, height: 12, depth: 1 }] });
  await adjacent('cnc_preview', { export: true });
  const gcode = await adjacent('gcode_check', {});
  assert.equal(gcode.evidence.workSystem, 'G55');
  assert.ok(gcode.evidence.cutCount > 0);
  assert.equal(builderCommandGuide({ workspace: 'aero', command: 'scenario' }).controls.tracers[1], 6000);
  console.log('Fan simulation RPM:', rpm.map(({ rpm: speed }) => speed).join(' / '),
    '· casing, clearances, feature revision, STEP round-trip and rail motion passed.');
} finally {
  await worker.terminate();
  await rm(cache, { recursive: true, force: true, maxRetries: 5 });
}
