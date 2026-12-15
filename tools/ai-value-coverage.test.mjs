import assert from 'node:assert/strict';
import { missingRequestedValues } from '../src/aiValueCoverage.js';

const document = { components: [
  { type: 'battery', params: { voltage: 9, internalResistance: 0.2 } },
  { type: 'resistor', params: { resistance: 1000 } },
  { type: 'capacitor', params: { capacitance: 0.000001 } },
  { type: 'acsource', params: { amplitude: 5, frequency: 1 } },
] };
assert.deepEqual(missingRequestedValues(
  '9 V battery, 1 kΩ resistor, 1 µF capacitor, and 5 V 1 Hz AC source', document), []);
assert.match(missingRequestedValues('Build a 10 V battery', document)[0], /10V voltage/);
assert.match(missingRequestedValues('Use a 2 kΩ resistor', document)[0], /2kΩ resistance/);
assert.match(missingRequestedValues('Use a 2 µF capacitor', document)[0], /2µF capacitance/);
assert.match(missingRequestedValues('Use a 2 Hz AC source', document)[0], /2Hz frequency/);
assert.deepEqual(missingRequestedValues('Put two lamps in parallel', document), []);
console.log('AI requested-value checks passed: voltage, resistance, capacitance, frequency, and bare counts.');
