import assert from 'node:assert/strict';
import { buildPromptScheme, missingSchemeRequirements } from '../src/aiSchemePipeline.js';
import { missingRequestedComponents } from '../src/aiPromptCoverage.js';

const prompt = "dc motor controlled with a resistor to controll direction & speed + a lamp to show it's speed";
const generated = await buildPromptScheme(prompt);
assert.ok(generated?.document, 'Ask AI must insert a schematic for the exact user request');
const document = generated.document;
assert.deepEqual(missingSchemeRequirements(prompt, document), []);

const parts = (type) => document.components.filter((part) => part.type === type);
const motor = parts('dc_motor')[0];
const lamp = parts('lamp')[0];
const speed = document.components.find((part) => part.type === 'potentiometer' ||
  part.type === 'resistor' && /speed|variable|control/i.test(`${part.id} ${part.name}`));
const bridge = document.components.filter((part) =>
  ['nmos', 'pmos', 'npn', 'pnp'].includes(part.type));
assert.ok(motor, 'The requested DC motor is missing');
assert.ok(lamp, 'The requested lamp is missing');
assert.ok(speed, 'The requested resistive speed control is missing');
assert.ok(bridge.length >= 4, 'Motor direction needs a reversible H-bridge');
assert.ok(parts('logic_input').length >= 1, 'Direction should have one usable control');

function netMap(circuit) {
  const parent = new Map();
  const key = (end) => `${end.componentId}:${end.pin}`;
  const find = (name) => {
    if (!parent.has(name)) parent.set(name, name);
    const next = parent.get(name);
    if (next === name) return name;
    const root = find(next);
    parent.set(name, root);
    return root;
  };
  for (const wire of circuit.wires) parent.set(find(key(wire.to)), find(key(wire.from)));
  return (part, pin) => find(`${part.id}:${pin}`);
}
const net = netMap(document);
assert.deepEqual([net(lamp, 'a'), net(lamp, 'b')].sort(),
  [net(motor, 'a'), net(motor, 'b')].sort(),
  'Lamp should sense the voltage across the motor as an approximate speed cue');
assert.match(generated.summary, /voltage|proxy|approx|indicator/i,
  'Summary should explain what the lamp actually indicates');

const withoutBridge = { ...document,
  components: document.components.filter((part) =>
    !['nmos', 'pmos', 'npn', 'pnp'].includes(part.type)) };
assert.ok(missingRequestedComponents(prompt, withoutBridge)
  .includes('motor direction control'),
'Coverage must reject a motor/lamp circuit that silently omits direction control');

console.log(`Motor/lamp user prompt passed: ${document.components.length} parts, ` +
  `${bridge.length} bridge transistors, lamp connected across motor.`);
