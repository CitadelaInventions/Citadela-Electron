import assert from 'node:assert/strict';
import { buildPromptScheme } from '../src/aiSchemePipeline.js';
import { applyCircuitEdit } from '../src/aiCircuitEditor.js';
import { createDefaultCircuit } from '../src/circuitModel.js';
import { boardExtentForDocument, minimumBoardSizeForDocument } from '../src/editorBoardBounds.js';
import { getWireWorldPolyline } from '../src/editorScene.js';
import { validateGeneratedCircuit } from '../src/generatedCircuitValidator.js';

const EPSILON = 1e-7;
const prompts = [
  ['audio amplifier', 'Build a 12 V audio amplifier with volume control and gain of 10'],
  ['switched heater', 'Build a 12 V electric heater with a switch'],
  ['keyboard matrix', 'Make a keyboard using rows and columns and resistors'],
  ['transistor counter', 'Make counting transistor logic'],
  ['LED bank', 'Add 10 LEDs with individual current-limiting resistors', { avoidBodies: true }],
  ['dense LED bank', 'Add 14 LEDs with individual current-limiting resistors', { avoidBodies: true }],
  ['parallel lamps', 'Power five lamps from a 9 V battery in parallel'],
  ['motor control', 'dc motor controlled with a resistor to controll direction & speed + a lamp to show its speed'],
];

function assertLayout(document, name, { requireBoardSize = true, avoidBodies = false,
  ordinarySpacing = 2.6 } = {}) {
  const byId = new Map(document.components.map((part) => [part.id, part]));
  assert.equal(byId.size, document.components.length, `${name}: duplicate component IDs`);
  const extent = boardExtentForDocument(document);
  const required = minimumBoardSizeForDocument(document);
  if (requireBoardSize) {
    assert.ok(document.boardSize, `${name}: generated circuit should store board size`);
    assert.ok(document.boardSize.width + EPSILON >= required.width &&
      document.boardSize.height + EPSILON >= required.height,
    `${name}: saved board must contain components and wire bends`);
  }
  let minimumSpacing = Infinity;
  for (let i = 0; i < document.components.length; i += 1) {
    const part = document.components[i];
    assert.ok(Number.isFinite(part.x) && Number.isFinite(part.y),
      `${name}: ${part.id} has invalid coordinates`);
    assert.ok(part.x > extent.minX + 1.25 - EPSILON &&
      part.x < extent.maxX - 1.25 + EPSILON &&
      part.y > extent.minY + 1.25 - EPSILON &&
      part.y < extent.maxY - 1.25 + EPSILON,
    `${name}: ${part.id} touches the board edge`);
    for (let j = i + 1; j < document.components.length; j += 1) {
      const neighbor = document.components[j];
      const spacing = Math.hypot(part.x - neighbor.x, part.y - neighbor.y);
      const threshold = part.type === 'ground' || neighbor.type === 'ground' ? 1.6
        : ordinarySpacing;
      assert.ok(spacing >= threshold - EPSILON,
        `${name}: ${part.id} and ${neighbor.id} are only ${spacing.toFixed(2)} units apart`);
      if (threshold === ordinarySpacing) minimumSpacing = Math.min(minimumSpacing, spacing);
    }
  }
  const bodyCrossings = new Set();
  for (const wire of document.wires) {
    const from = byId.get(wire.from.componentId);
    const to = byId.get(wire.to.componentId);
    assert.ok(from && to, `${name}: ${wire.id} has a missing endpoint`);
    const points = getWireWorldPolyline(wire, byId);
    assert.ok(points.length >= 2, `${name}: ${wire.id} has no visible route`);
    for (let i = 1; i < points.length; i += 1) {
      const a = points[i - 1];
      const b = points[i];
      assert.ok(Math.abs(a.x - b.x) < EPSILON || Math.abs(a.y - b.y) < EPSILON,
        `${name}: ${wire.id} contains a diagonal segment`);
      assert.ok(b.x >= extent.minX - EPSILON && b.x <= extent.maxX + EPSILON &&
        b.y >= extent.minY - EPSILON && b.y <= extent.maxY + EPSILON,
      `${name}: ${wire.id} leaves the board`);
      for (const other of document.components) {
        if (other.id === from.id || other.id === to.id) continue;
        const x0 = other.x - 0.55;
        const x1 = other.x + 0.55;
        const y0 = other.y - 0.4;
        const y1 = other.y + 0.4;
        if (Math.abs(a.x - b.x) < EPSILON && a.x > x0 && a.x < x1 &&
            Math.max(a.y, b.y) > y0 && Math.min(a.y, b.y) < y1 ||
            Math.abs(a.y - b.y) < EPSILON && a.y > y0 && a.y < y1 &&
            Math.max(a.x, b.x) > x0 && Math.min(a.x, b.x) < x1) {
          bodyCrossings.add(`${wire.id}:${other.id}`);
        }
      }
    }
  }
  if (avoidBodies) assert.equal(bodyCrossings.size, 0,
    `${name}: wires cross unrelated component bodies: ${[...bodyCrossings].join(', ')}`);
  return { parts: document.components.length, wires: document.wires.length,
    minimumSpacing: Number(minimumSpacing.toFixed(2)),
    bodyCrossings: bodyCrossings.size,
    board: `${document.boardSize?.width || required.width} × ${document.boardSize?.height || required.height}` };
}

const results = {};
for (const [name, prompt, options] of prompts) {
  const result = await buildPromptScheme(prompt);
  assert.ok(result?.document, `${name}: no circuit generated`);
  results[name] = assertLayout(result.document, name, options);
  const repeated = await buildPromptScheme(prompt);
  assert.deepEqual(repeated.document, result.document,
    `${name}: equivalent prompts must produce a stable layout`);
}

const ref = (componentId, pin) => ({ componentId, pin });
const authored = validateGeneratedCircuit({ proposal: {
  title: 'NPN transistor inverter',
  components: [
    { id: 'VCC', type: 'vsource', params: { voltage: 5 } },
    { id: 'GND', type: 'ground' },
    { id: 'RPU', type: 'resistor', params: { resistance: 1000 } },
    { id: 'Q1', type: 'npn' },
    { id: 'IN', type: 'logic_input' },
    { id: 'RB', type: 'resistor', params: { resistance: 1000 } },
    { id: 'OUT', type: 'voltmeter' },
  ],
  wires: [
    { from: ref('VCC', 'p'), to: ref('RPU', 'a') },
    { from: ref('RPU', 'b'), to: ref('Q1', 'c') },
    { from: ref('Q1', 'e'), to: ref('GND', 'g') },
    { from: ref('VCC', 'n'), to: ref('GND', 'g') },
    { from: ref('IN', 'out'), to: ref('RB', 'a') },
    { from: ref('RB', 'b'), to: ref('Q1', 'b') },
    { from: ref('OUT', 'a'), to: ref('Q1', 'c') },
    { from: ref('OUT', 'b'), to: ref('GND', 'g') },
  ],
} }, 'Build an NPN transistor inverter');
results['model netlist'] = assertLayout(authored.document, 'model netlist',
  { requireBoardSize: false, avoidBodies: true });

const starter = createDefaultCircuit();
const edited = applyCircuitEdit(starter, {
  intent: 'add', objective: 'power_addition',
  components: [{ type: 'led', count: 10 }],
  targetIds: [], connection: 'parallel',
  control: { type: 'none', count: 0, logic: 'none' },
}, 'Add 10 LEDs');
assert.ok(edited?.document);
for (const part of starter.components) {
  assert.deepEqual(edited.document.components.find((item) => item.id === part.id), part,
    `AI edit moved original part ${part.id}`);
}
for (const wire of starter.wires) {
  assert.deepEqual(edited.document.wires.find((item) => item.id === wire.id), wire,
    `AI edit rerouted original wire ${wire.id}`);
}
const originalIds = new Set(starter.components.map((part) => part.id));
const newParts = edited.document.components.filter((part) => !originalIds.has(part.id));
assert.equal(newParts.length, 20, 'Each added LED needs its own current-limit resistor');
for (const part of newParts) {
  for (const original of starter.components) {
    assert.ok(Math.hypot(part.x - original.x, part.y - original.y) >= 2.0 - EPSILON,
      `AI edit crowded ${part.id} against original ${original.id}`);
  }
}
results['edited LED bank'] = assertLayout(edited.document, 'edited LED bank',
  { ordinarySpacing: 2.3 });

console.log(`AI layout acceptance passed: ${JSON.stringify(results)}`);
