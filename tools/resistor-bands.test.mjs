import assert from 'node:assert/strict';
import { resistorBands } from '../src/resistorBands.js';

assert.deepEqual(resistorBands(24).bands,
  ['red', 'yellow', 'black', 'gold', 'brown']);
assert.deepEqual(resistorBands(4700).bands,
  ['yellow', 'violet', 'black', 'brown', 'brown']);
assert.deepEqual(resistorBands(0.47).bands,
  ['yellow', 'violet', 'silver', 'gold']);
const rounded = resistorBands(24.123);
assert.equal(rounded.nominalOhms, 24.1);
assert.equal(rounded.exact, false);
assert.ok(Math.abs(24.123 - rounded.nominalOhms) <=
  rounded.nominalOhms * rounded.tolerancePercent / 100);
for (const value of [0, -10, Number.NaN, 0.001, 1e14]) {
  assert.equal(resistorBands(value), null, `${value} should not receive a misleading code`);
}
console.log('Resistor band checks passed: 5-band, low-ohm 4-band, tolerance, unsupported values.');
