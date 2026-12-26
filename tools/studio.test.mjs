import assert from 'node:assert/strict';
import { strFromU8, zipSync, strToU8 } from 'fflate';
import { readProject, writeProject } from '../src/projectStudio.js';
import { gearContacts } from '../src/mechanicalStudio.js';
import { moistAir } from '../src/modelStudio.js';
import python from '../electron/microPython.cjs';

const source = { 'circuits/schematic.json': '{"components":[]}', 'ide/main.py': 'print("hello")',
  'pcb/source/copper.gbr': Uint8Array.of(10, 20, 255), 'cnc/program.nc': 'G21\nG1 X1' };
const packed = readProject(writeProject('Multidisciplinary test', source));
assert.deepEqual(Object.keys(packed.files), Object.keys(source));
assert.deepEqual(packed.files['pcb/source/copper.gbr'], source['pcb/source/copper.gbr']);
assert.equal(strFromU8(packed.files['ide/main.py']), source['ide/main.py']);
assert.throws(() => writeProject('Unsafe', { '../outside': 'bad' }), /invalid/i);
assert.throws(() => readProject(zipSync({ '../outside': strToU8('bad') })), /invalid/i);
const a = { teeth: 24, module: 2, width: 10, x: 0, y: 0, material: 'Steel' };
const b = { ...a, teeth: 16, x: 40 };
const [mesh] = gearContacts([a, b], 2, 300, .08);
assert.ok(mesh.contact > mesh.bending && mesh.heat > 0);
assert.equal(gearContacts([a, { ...b, x: 45 }], 2, 300, .08).length, 0);
assert.ok(moistAir({ temperature: 20, humidity: 50, pressure: 101325 }) < moistAir({ temperature: 20, humidity: 0, pressure: 101325 }));
assert.deepEqual(python.target('esp32:esp32:esp32c3'), { chip: 'esp32c3', offset: 0 });
assert.deepEqual(python.target('arduino:esp32:nano_nora'), { chip: 'esp32s3', offset: 0 });
assert.throws(() => python.target('arduino:avr:uno'), /MicroPython/);
const original = 'print("Hello from a Python script")\n';
assert.ok(python.uploadProgram(original).includes(Buffer.from(original).toString('base64')));
console.log('CI2E archive round trip, traversal protection, gear stress, humidity and MicroPython targets passed.');
