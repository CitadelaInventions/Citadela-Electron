'use strict';
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createCncController, statusReport, jogCommand } = require('../electron/cncController.cjs');

assert.deepEqual(statusReport('<Idle|MPos:1,2,3|WCO:0,1,2>', null, 25.4).work,
  { x: 25.4, y: 25.4, z: 25.4 });
assert.equal(statusReport('<Idle|MPos:1,2,3>', null, 1).work, null);
assert.equal(jogCommand({ mode: 'step', axis: 'y', distance: -.5, feed: 120 }), '$J=G91 G21 Y-0.5 F120');
assert.throws(() => jogCommand({ mode: 'step', axis: 'z', distance: 30, feed: 120 }), /step/);

class MockPort extends EventEmitter {
  constructor() {
    super();
    this.isOpen = false;
    this.writes = [];
  }
  open(callback) { this.isOpen = true; callback(); }
  close(callback) { this.isOpen = false; this.emit('close'); callback(); }
  write(text, callback) {
    this.writes.push(Buffer.isBuffer(text) ? text[0] : text);
    callback();
    for (const [command, response] of [
      ['$I\n', '[VER:1.1h]\r\nok\r\n'],
      ['$$\n', '$13=0\r\n$100=250.000\r\nok\r\n'],
      ['$G\n', '[GC:G0 G54 G17 G21 G90 G94 M5 M9 T0 F0 S0]\r\nok\r\n'],
    ]) {
      if (text === command) queueMicrotask(() => this.emit('data', response));
    }
  }
  report(text) { this.emit('data', `${text}\r\n`); }
}

async function exerciseConnection() {
  const port = new MockPort();
  let time = 10;
  const machine = createCncController({
    listPorts: async () => [{ path: 'COM4', manufacturer: 'Mock' }], makePort: () => port,
    emit: () => {}, now: () => time,
  });
  assert.deepEqual(await machine.command('list'), [{ path: 'COM4', manufacturer: 'Mock' }]);
  await assert.rejects(machine.command('connect', { path: 'COM9', baud: 115200, firmware: 'grbl' }), /available port/);
  await machine.command('connect', { path: 'COM4', baud: 115200, firmware: 'grbl' });
  await assert.rejects(machine.command('jog', { mode: 'step', axis: 'z', distance: 1, feed: 100 }), /live controller/);
  port.report('<Idle|MPos:1,2,3|WCO:0,0,1>');
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(port.writes.slice(0, 3), ['$I\n', '$$\n', '$G\n']);
  port.report('<Idle|MPos:1,2,3>');
  assert.equal((await machine.command('snapshot')).work.z, 2);
  await assert.rejects(machine.command('jog', { mode: 'work', x: 5, y: 6, feed: 100, minimumZ: 3 }), /Raise/);
  const jogging = machine.command('jog', { mode: 'work', x: 5, y: 6, feed: 100, minimumZ: 2 });
  assert.equal(port.writes.at(-1), '$J=G90 G21 X5 Y6 F100\n');
  await assert.rejects(machine.command('jog', { mode: 'step', axis: 'x', distance: 1, feed: 100 }), /current CNC command/);
  await machine.command('cancel-jog');
  assert.equal(port.writes.at(-1), 0x85);
  port.report('ok');
  await jogging;
  port.report('<Alarm|MPos:1,2,3>');
  const homing = machine.command('home');
  assert.equal(port.writes.at(-1), '$H\n');
  port.report('ok');
  await homing;
  port.report('<Idle|WPos:0,0,3|WCO:0,0,0>');
  const zeroing = machine.command('zero', { axes: 'z' });
  assert.equal(port.writes.at(-1), 'G10 L20 P1 Z0\n');
  port.report('ok');
  await zeroing;
  port.report('<Idle|WPos:0,0,0>');
  const settings = machine.command('setting', { id: '100', value: '252.5' });
  assert.equal(port.writes.at(-1), '$100=252.5\n');
  port.report('ok');
  await settings;
  port.report('<Idle|WPos:0,0,0>');
  time += 2000;
  await assert.rejects(machine.command('home'), /live controller status/);
  await machine.command('disconnect');
  assert.equal((await machine.command('snapshot')).connected, false);
}

exerciseConnection().then(() => console.log('CNC controller protocol tests passed with a mock serial port.')).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
