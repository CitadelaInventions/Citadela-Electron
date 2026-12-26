import assert from 'node:assert/strict';
import { getComponentDefinition, createComponent } from '../src/componentCatalog.js';
import { analyzeCircuit } from '../src/circuitModel.js';
import { createEspSketchRuntime, parseEspSketch } from '../src/espSketch.js';
import { espBoards, ideBoards } from '../src/microcontrollerBoards.js';
import { espCircuitConnections } from '../src/espFirmwareBench.js';
import ide from '../electron/citadelaIde.cjs';

const type = 'esp32_c3';
const definition = getComponentDefinition(type);
assert.ok(espBoards.length >= 10);
assert.equal(ideBoards.length, new Set(ideBoards.map(([, fqbn]) => fqbn)).size);
for (const [, fqbn] of ideBoards) assert.ok(ide.validBoard(fqbn));
assert.throws(() => ide.validBoard('--config-dir'), /valid Arduino board/);
const sketch = `const int LED = 4;
void setup() { pinMode(LED, OUTPUT); }
void loop() { digitalWrite(LED, HIGH); delay(100); digitalWrite(LED, LOW); delay(100); }`;
const program = parseEspSketch(sketch, definition);
const runtime = createEspSketchRuntime(program);
const board = createComponent(type, 0, 0, 'board');
const load = createComponent('resistor', 3, 0, 'load');
load.params.resistance = 330;
const circuit = { components: [board, load], wires: [
  { id: 'output', from: { componentId: 'board', pin: 'io4' }, to: { componentId: 'load', pin: 'a' } },
  { id: 'return', from: { componentId: 'load', pin: 'b' }, to: { componentId: 'board', pin: 'gnd' } },
] };
let result = analyzeCircuit(circuit);
assert.ok(result.componentReadouts.board.powered);
let modes = runtime.advance(.01, result.componentReadouts.board);
result = analyzeCircuit(circuit, .01, result.state, { board: modes });
assert.ok(result.componentReadouts.board.pinVoltages.io4 > 2.8);
modes = runtime.advance(.1, result.componentReadouts.board);
result = analyzeCircuit(circuit, .01, result.state, { board: modes });
assert.ok(result.componentReadouts.board.pinVoltages.io4 < .01);
result = analyzeCircuit(circuit, .01, result.state, { board: { io4: { duty: .5, pulseSeconds: .001 } } });
assert.ok(Math.abs(result.componentReadouts.board.pinVoltages.io4 - 1.65 * 330 / 365) < .02);
const sensor = createComponent('sht31', 3, 3, 'sensor');
const withSensor = { components: [board, load, sensor], wires: [...circuit.wires,
  { id: 'sda', from: { componentId: 'board', pin: 'io6' }, to: { componentId: 'sensor', pin: 'sda' } },
  { id: 'scl', from: { componentId: 'board', pin: 'io7' }, to: { componentId: 'sensor', pin: 'scl' } },
] };
assert.deepEqual(espCircuitConnections(withSensor, board).sensors, [{ id: 'sensor', scl: 7, sda: 6, address: 0x44 }]);
assert.throws(() => parseEspSketch('void setup() { WiFi(); } void loop() {}', definition), /does not support/);
assert.throws(() => parseEspSketch('void setup() { pinMode(39, OUTPUT); } void loop() {}',
  getComponentDefinition('esp32_dev')), /unsupported mode/i);
console.log('Citadela IDE board selection, ESP GPIO sketch parsing and circuit-coupled blinking passed.');
