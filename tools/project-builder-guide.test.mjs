import assert from 'node:assert/strict';
import { Worker } from 'node:worker_threads';
import { autoRoutePcb } from '../src/pcbRouteAll.js';
import { validatePcbRouting } from '../src/pcbRouting.js';
import { builderCommandGuide, builderPrompt, builderWorkspaces, projectBuilderCommands } from '../src/projectBuilderCommands.js';
import { buildProjectDraft } from '../src/projectBuilderSession.js';

const goal = 'Make a dimmable LED with a potentiometer and make a casing for it.';
const worker = new Worker(new URL('../electron/cadWorker.cjs', import.meta.url));
const signal = new AbortController().signal;
const files = {}, checks = [], progress = [], previous = [];
let cad, counter = 0;
const execute = projectBuilderCommands({
  files, custom: [], pendingChat: [], validate: (input) => input, signal,
  api: {
    route: autoRoutePcb,
    exact: (model) => new Promise((resolve, reject) => {
      worker.once('message', ({ error, result }) => {
        if (error) reject(new Error(error));
        else { cad = result; resolve(result); }
      });
      worker.postMessage({ id: ++counter, model, action: 'build' });
    }),
  },
});
try {
  for (const workspace of Object.keys(builderWorkspaces)) {
    const guide = builderCommandGuide({ workspace });
    assert.ok(guide.commands.some(({ action }) => action === 'inspect'), workspace);
    for (const { action } of guide.commands) assert.match(builderPrompt, new RegExp('^' + action + ' ', 'm'));
  }
  const search = await execute('catalog', { queries: ['pmos', 'potentiometer'] });
  assert.deepEqual(search.evidence[0].parts[0].ranges.offResistance, [1e3, 1e15]);
  assert.equal(search.evidence[1].parts[0].type, 'potentiometer');
  await assert.rejects(execute('schematic', { components: [{ id: 'Q1' }], nets: [['Q1.g', 'Q1.s']] }), /needs a type/);
  const noSource = { components: [{ id: 'GND', type: 'ground' }, { id: 'R1', type: 'resistor' }], nets: [['GND.g', 'R1.b']] };
  await assert.rejects(execute('schematic', noSource), /vsource has pins p\/n/);
  const badMosfet = { components: [{ id: 'Q1', type: 'pmos', params: { offResistance: 99 } },
    { id: 'V1', type: 'vsource' }, { id: 'GND', type: 'ground' }], nets: [['V1.p', 'Q1.s'], ['V1.n', 'GND.g', 'Q1.g']] };
  await assert.rejects(execute('schematic', badMosfet), /Omit offResistance to use its catalog default/);
  assert.deepEqual(files, {});
  const summary = await buildProjectDraft({
    goal, priority: 'balanced', files, original: {}, prompt: builderPrompt, signal, checks, context: () => ({}), execute,
    refine: false,
    update(result) { progress.push(result.label); if (result.checked) checks.push(result); },
    step(messages) {
      const state = JSON.parse(messages.at(-1).content);
      previous.push(state.previousResult);
      if (previous.length <= 2) return JSON.stringify({ action: 'schematic', ...badMosfet });
      return JSON.stringify(state.suggestedNext ?? { action: 'finish', summary: 'Dimming, routing and the enclosure verified.' });
    },
  });
  assert.match(summary, /enclosure verified/);
  assert.match(previous[1], /Omit offResistance/);
  assert.ok(progress.includes('Recovering with the documented circuit module command.'));
  assert.ok(progress.some((label) => label.includes('same input already failed')));
  const document = JSON.parse(files['circuits/schematic.json']);
  const board = JSON.parse(files['pcb/board.json']);
  assert.equal(validatePcbRouting(document, board).remainingAirwires, 0);
  assert.ok(document.components.some(({ type }) => type === 'potentiometer'));
  assert.deepEqual(cad.errors, {});
  const enclosure = checks.find(({ view }) => view === 'engineering').evidence;
  assert.deepEqual(enclosure.apertures.map(({ part }) => part).sort(), ['LED1', 'P1']);
  const lid = cad.parts.find(({ id }) => id === 'pcb-enclosure-lid');
  const uncutVolume = enclosure.width * enclosure.depth * 2;
  const cutVolume = enclosure.apertures.reduce((volume, { diameter }) => volume + Math.PI * diameter ** 2 / 2, 0);
  assert.ok(Math.abs(lid.volume - (uncutVolume - cutVolume)) < .1, 'Both lid openings cut completely through.');

  const other = projectBuilderCommands({ files: {}, custom: [], pendingChat: [], validate: (input) => input, signal });
  const variant = await other('circuit_module', { kind: 'led_dimmer', voltage: 9, potentiometerOhms: 2200, limitOhms: 680 });
  assert.equal(variant.evidence.voltage, 9);
  assert.equal(variant.evidence.potentiometerOhms, 2200);
  assert.ok(variant.evidence.dimmerMilliamps[0] > variant.evidence.dimmerMilliamps[2] * 2);
  console.log('Command guide, repeat-failure recovery, simulated dimmer, routed PCB and exact enclosure passed.');
} finally {
  await worker.terminate();
}
