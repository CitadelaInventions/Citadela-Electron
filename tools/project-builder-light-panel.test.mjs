import assert from 'node:assert/strict';
import { Worker } from 'node:worker_threads';
import { BufferAttribute, BufferGeometry, Matrix4, Mesh } from 'three';
import { autoRoutePcb } from '../src/pcbRouteAll.js';
import { validatePcbLayout } from '../src/pcbLayout.js';
import { validatePcbRouting } from '../src/pcbRouting.js';
import { collisionMesh, meshesInterfere } from '../src/assemblyCollision.js';
import { heartLightPanel, lightPanelCheck, lightPanelPlacementCheck } from '../src/projectBuilderLightPanel.js';
import { builderReference, projectBuilderCommands } from '../src/projectBuilderCommands.js';
import { buildProjectDraft } from '../src/projectBuilderSession.js';

const goal = 'Make a pcb with leds in the shape of a heart in a casing with a button on the side that turns them on and off.';
const reference = builderReference(goal, {});
assert.deepEqual(reference, { action: 'led_panel', pattern: 'heart' });
assert.deepEqual(builderReference('Build a 9 V PCB with 12 LEDs in a heart and an enclosure', {}),
  { action: 'led_panel', pattern: 'heart', voltage: 9, count: 12 });

const worker = new Worker(new URL('../electron/cadWorker.cjs', import.meta.url));
let built;
try {
  const exact = async (model) => {
    built ??= await new Promise((resolve, reject) => {
      worker.once('message', ({ error, result }) => error ? reject(new Error(error)) : resolve(result));
      worker.postMessage({ id: 1, model, action: 'build' });
    });
    return built;
  };
  const files = {};
  const { action, ...params } = reference;
  const builder = projectBuilderCommands({
    files, custom: [], pendingChat: [], validate: (input) => input,
    signal: new AbortController().signal,
    api: {
      exact, route: autoRoutePcb, boardDatum: () => [45, 0, -41],
      assets: async (source, _document, draft) => {
        if (source === 'pcb') return [{ id: 'pcb/board', source, ref: 'board', name: 'Board' }];
        if (source !== 'engineering') return [];
        return (await exact(JSON.parse(draft['engineering/model.cieng']))).parts
          .map(({ id, name, center }) => ({ id: 'engineering/' + id, source, ref: id, name, position: center }));
      },
    },
  });
  const result = await builder(action, params);
  const circuit = JSON.parse(files['circuits/schematic.json']);
  const board = JSON.parse(files['pcb/board.json']);
  const assembly = JSON.parse(files['assembly/machine.json']);
  const design = heartLightPanel();
  assert.equal(assembly.parts.length, 4);
  assert.ok(validatePcbLayout(circuit, board).valid);
  assert.deepEqual(validatePcbRouting(circuit, board).issues, []);
  assert.equal(result.evidence.pcb.remaining, 0);
  assert.ok(lightPanelPlacementCheck(circuit, board, design));
  const current = lightPanelCheck(circuit, design);
  assert.equal(current.count, 14);
  assert.ok(current.onMilliamps > 8.6 && current.onMilliamps < 9);
  assert.ok(current.offMilliamps < .05);
  assert.deepEqual(built.errors, {});
  const parts = new Map(built.parts.map((part) => [part.id, part]));
  assert.ok(parts.get('heart-face').volume < 12000, 'The faceplate aperture was cut through.');
  const meshes = ['heart-case', 'button'].map((id) => {
    const part = parts.get(id);
    const geometry = new BufferGeometry().setAttribute('position', new BufferAttribute(part.vertices, 3))
      .setIndex(new BufferAttribute(part.triangles, 1));
    const object = new Mesh(geometry);
    return { object, collider: collisionMesh({ object }) };
  });
  try {
    assert.equal(meshesInterfere(meshes[0].collider, new Matrix4(), meshes[1].collider, new Matrix4()), false,
      'The side plunger passes through the casing without a collision.');
  } finally {
    for (const { object, collider } of meshes) { object.geometry.dispose(); object.material.dispose(); collider.geometry.dispose(); }
  }
  console.log(`Heart panel: ${current.count} switched LEDs at ${current.onMilliamps.toFixed(2)} mA, ${board.traces.length} routed traces, casing and side-button clearance validated.`);
} finally { await worker.terminate(); }

const draft = {}, checks = [], commands = [], feedback = [];
const replies = [
  { text: '{"action":"planning","tasks":[]}' },
  { text: '{"action":"planning","tasks":[{"id":"try-again"}]}' },
  { text: '{"action":"schematic","components":[', truncated: true },
  { text: '{"action":"finish","summary":"Planner is enough"}' },
  { text: '{"action":"pcb"}' },
  { text: '{"action":"engineering"}' },
  { text: '{"action":"finish","summary":"Fabrication draft ready for review."}' },
];
const summary = await buildProjectDraft({
  goal, priority: 'balanced', original: {}, files: draft, prompt: 'Build a design', context: () => ({}), checks,
  signal: new AbortController().signal, refine: false,
  step(messages) {
    feedback.push(JSON.parse(messages.at(-1).content).previousResult);
    return replies.shift();
  },
  execute(action) {
    commands.push(action);
    const path = { planning: 'planning/board.json', pcb: 'pcb/board.json', engineering: 'engineering/model.cieng' }[action];
    draft[path] = '{}';
    const entry = { paths: [path], view: action, label: action, evidence: action === 'pcb' ? { remaining: 0 } : {} };
    if (action === 'pcb') checks.push(entry);
    return entry;
  },
  update() {},
});
assert.equal(summary, 'Fabrication draft ready for review.');
assert.deepEqual(commands, ['planning', 'pcb', 'engineering']);
assert.match(feedback[2], /Planner has been updated/);
assert.match(feedback[3], /reached its output limit/);
assert.match(feedback[4], /draft is still missing PCB, Enclosure/);
console.log('Builder refused repeated planning and premature completion, and recovered from a truncated command.');
