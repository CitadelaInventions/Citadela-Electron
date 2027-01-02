'use strict';
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createCncController, statusReport, jogCommand } = require('../electron/cncController.cjs');

assert.deepEqual(statusReport('<Idle|MPos:1,2,3|WCO:0,1,2>', null, 25.4).work,
  { x: 25.4, y: 25.4, z: 25.4 });
assert.equal(statusReport('<Idle|MPos:1,2,3>', null, 1).work, null);
assert.equal(statusReport('<Run|FS:4,1800>', null, 25.4).feed, 101.6);
assert.equal(statusReport('<Run|FS:4,1800>', null, 25.4).spindle, 1800);
assert.equal(statusReport('<Idle|F:0>', null, 1).spindle, null);
assert.equal(statusReport('<Idle|WPos:0,0,0|Pn:YP|Ov:100,100,80>', null, 1).probeTriggered, true);
assert.equal(statusReport('<Idle|WPos:0,0,0|Ov:100,100,80>', null, 1).spindleOverride, 80);
assert.equal(jogCommand({ mode: 'step', axis: 'y', distance: -.5, feed: 120 }), '$J=G91 G21 Y-0.5 F120');
assert.throws(() => jogCommand({ mode: 'step', axis: 'z', distance: 30, feed: 120 }), /step/);
const rates = new Map([['110', '2500'], ['111', '1700'], ['112', '300']]);
assert.equal(jogCommand({ mode: 'work', x: 1, y: 1, feed: 1624.016 }, rates), '$J=G90 G21 X1 Y1 F1624');
assert.throws(() => jogCommand({ mode: 'work', x: 1, y: 1, feed: 1701 }, rates), /1700 mm\/min/);
assert.throws(() => jogCommand({ mode: 'step', axis: 'z', distance: 1, feed: 301 }, rates), /300 mm\/min/);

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
      ['$$\n', '$13=0\r\n$23=2\r\n$27=1\r\n$100=250.000\r\n$130=200\r\n$131=120\r\n$132=80\r\nok\r\n'],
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
  port.report('<Home|MPos:-20,-100,-5|WCO:10,20,30>');
  assert.equal((await machine.command('snapshot')).workArea, null);
  port.report('ok');
  await homing;
  assert.equal(port.writes.at(-1), '?');
  port.report('<Idle|MPos:-1,-119,-1|WCO:-100,-50,-6|FS:0,0>');
  let live = await machine.command('snapshot');
  assert.equal(live.homeId, 1);
  assert.deepEqual(live.workArea, {
    x: { min: -100, max: 100 }, y: { min: -70, max: 50 }, z: { min: -74, max: 6 },
  });
  assert.equal(live.spindle, 0);
  port.report('<Idle|MPos:-1,-119,-1|WCO:-101,-50,-6>');
  live = await machine.command('snapshot');
  assert.deepEqual(live.workArea.x, { min: -99, max: 101 });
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
  const { connectionId } = await machine.command('snapshot');
  await assert.rejects(machine.command('tool-touch-off', { id: connectionId + 1, machineZ: 3, height: 1 }), /verified G54/);
  port.report('<Idle|MPos:4,5,6|WCO:1,2,3|FS:0,0>');
  await assert.rejects(machine.command('tool-touch-off', { id: connectionId, machineZ: 5, height: 1 }), /verified G54/);
  const touched = machine.command('tool-touch-off', { id: connectionId, machineZ: 6, height: 1 });
  assert.equal(port.writes.at(-1), 'G21 G10 L20 P1 Z1\n');
  port.report('ok');
  await touched;
  port.report('<Idle|MPos:4,5,6|WCO:1,2,5>');
  const start = (await machine.command('snapshot')).work;
  const liveFrame = { id: connectionId, homeId: 1, offset: { x: 1, y: 2, z: 5 } };
  await assert.rejects(machine.command('start-job', { key: 'drill', start, text: 'G0 Z2\nM30',
    confirmedFrame: { ...liveFrame, offset: { ...liveFrame.offset, x: 0 } } }), /work zero or homing changed/);
  await assert.rejects(machine.command('start-job', { key: 'drill', start, text: 'G0 Z2\nM30',
    setup: { id: connectionId, x: 1, y: 2, z: 5, clearance: 2 } }), /Retract/);
  await assert.rejects(machine.command('start-job', { key: 'drill', start, text: 'G0 Z2\nM30',
    setup: { id: connectionId, x: 0, y: 2, z: 5, clearance: 1 } }), /setup changed/);
  time += 2000;
  await assert.rejects(machine.command('home'), /live controller status/);
  await machine.command('disconnect');
  assert.equal((await machine.command('snapshot')).connected, false);
}

async function exerciseWifi() {
  const port = new MockPort();
  const emitted = [];
  const baseWrite = port.write.bind(port);
  port.write = (text, callback) => {
    baseWrite(text, callback);
    if (text === '$$\n') queueMicrotask(() => port.report('$70=4\r\n$73=0\r\n$75=ProtectedValue'));
    if (typeof text === 'string' && /^\$(?:70|73|74|75)=/.test(text)) {
      queueMicrotask(() => port.report(text.trim() + '\r\nok'));
    }
  };
  const machine = createCncController({
    listPorts: async () => [{ path: 'COM4' }], makePort: () => port, emit: (event) => emitted.push(event),
  });
  await machine.command('connect', { path: 'COM4', baud: 115200, firmware: 'grblhal' });
  port.report('<Idle|WPos:0,0,3|WCO:0,0,0>');
  await new Promise((resolve) => setImmediate(resolve));
  port.report('<Idle|WPos:0,0,3>');
  assert.equal((await machine.command('snapshot')).wifi, true);
  await assert.rejects(machine.command('wifi', { ssid: 'Mill', password: 'Bad!Password' }), /reserved serial/);
  await machine.command('wifi', { ssid: 'Mill', password: 'FixtureOnly123' });
  assert.deepEqual(port.writes.filter((text) => typeof text === 'string' && /^\$(?:70|73|74|75)=/.test(text)),
    ['$74=Mill\n', '$75=FixtureOnly123\n', '$73=1\n', '$70=5\n']);
  assert.doesNotMatch(JSON.stringify(emitted), /ProtectedValue|FixtureOnly123/);
  await machine.command('disconnect');
}

async function exerciseSoftLimits() {
  const port = new MockPort();
  port.write = (data, cb) => {
    port.writes.push(String(data));
    cb();
    const responses = {
      '$I\n': '[VER:1.1h]\r\n[OPT:VPHSW,15,256]\r\nok',
      '$$\n': '$13=0\r\n$20=1\r\n$23=1\r\n$27=1\r\n$130=290\r\n$131=173\r\n$132=43\r\nok',
      '$G\n': '[GC:G0 G55 G17 G21 G90 G94 M5 M9 T0 F0 S0]\r\nok',
      '$H\n': 'ok',
      '$#\n': '[TLO:0.000]\r\nok',
      '?': '<Idle|WPos:-144,85.5,20.5|WCO:145,-86.5,-21.5|FS:0,0>',
    };
    if (responses[data]) queueMicrotask(() => port.report(responses[data]));
  };
  const machine = createCncController({ listPorts: async () => [{ path: 'COM3' }], makePort: () => port, emit: () => {} });
  try {
    await machine.command('connect', { path: 'COM3', baud: 115200, firmware: 'grbl' });
    await machine.command('status');
    await new Promise((resolve) => setImmediate(resolve));
    const initial = await machine.command('snapshot');
    assert.equal(initial.softLimits, true);
    assert.equal(initial.workSystem, 'G55');
    assert.deepEqual(initial.travel, { x: 290, y: 173, z: 43 });
    await machine.command('home');
    await new Promise((resolve) => setImmediate(resolve));
    const homed = await machine.command('snapshot');
    assert.deepEqual(homed.workArea, {
      x: { min: -145, max: 145 }, y: { min: -86.5, max: 86.5 }, z: { min: -21.5, max: 21.5 },
    });
    const request = { key: 'G55', workSystem: 'G55', start: homed.work, text: 'G21 G55 G49\nG0 X-140\nM30' };
    assert.deepEqual(await machine.command('check-job', request), {
      workSystem: 'G55', softLimits: true, checkedTravel: true, blocks: 3,
    });
    await assert.rejects(machine.command('start-job', { ...request, text: 'G0 X145.1\nM30' }), /Line 1 · G55 X 145.1.*travel range -145 to 145/);
    await assert.rejects(machine.command('start-job', { ...request, text: 'G54\nG0 X-140\nM30' }), /G55 is active/);
    await assert.rejects(machine.command('jog', { mode: 'step', axis: 'y', distance: 2, feed: 80 }), /outside the verified travel range/);
    assert.ok(port.writes.every((line) => !/^G/.test(line) && !line.startsWith('$J=')));
  } finally { await machine.command('disconnect'); }
}

async function exerciseProbing() {
  const port = new MockPort();
  const events = [];
  const p = { x: 3, y: 4, z: 9 };
  let offset = 0;
  let phase = 'Idle';
  let pin = false;
  let miss = false;
  let stall = false;
  let spindle = 0;
  let override = 100;
  const baseWrite = port.write.bind(port);
  port.write = (data, cb) => {
    baseWrite(data, cb);
    if (data === '$$\n') queueMicrotask(() => port.report('$30=10000\r\n$31=1000\r\n$32=0'));
    else if (data === '?') queueMicrotask(() => port.report(`<${phase}|MPos:${p.x},${p.y},${p.z}|WCO:0,0,${offset}|FS:0,${spindle}|Ov:100,100,${override}${pin ? '|Pn:P' : ''}>`));
    else if (data === '!') phase = 'Hold:0';
    else if (Buffer.isBuffer(data)) {
      if (data[0] === 0x9b) override -= 10;
      if (data[0] === 0x18) { phase = 'Idle'; queueMicrotask(() => port.report("Grbl 1.1h ['$' for help]")); }
    } else if (data === '$H\n') { phase = 'Idle'; Object.assign(p, { x: 20, y: -79, z: 20 }); queueMicrotask(() => port.report('ok')); }
    else if (data === 'M5\n') { spindle = 0; queueMicrotask(() => port.report('ok')); }
    else if (/^M3 S/.test(data)) { spindle = Number(data.split('S')[1]); queueMicrotask(() => port.report('ok')); }
    else if (data.startsWith('G21 G90 G54 G94 G38.')) {
      if (stall) { phase = 'Run'; return; }
      const target = Number(data.match(/Z(\S+)/)[1]);
      if (miss) { phase = 'Alarm'; queueMicrotask(() => port.report('ALARM:5')); return; }
      const hit = data.includes('G38.2');
      p.z = hit ? Number((1 + p.x / 10 + p.y / 10).toFixed(3)) : target + offset;
      pin = hit;
      queueMicrotask(() => port.report(`[PRB:${p.x},${p.y},${p.z}:${Number(hit)}]\r\nok`));
    } else if (/^G21 G90 G54 G94 G1 /.test(data)) {
      for (const match of data.matchAll(/([XYZ])(-?[\d.]+)/g)) {
        const axis = match[1].toLowerCase();
        p[axis] = Number(match[2]) + (axis === 'z' ? offset : 0);
      }
      pin = false;
      queueMicrotask(() => port.report('ok'));
    } else if (data.startsWith('G21 G10 L20 P1 Z')) {
      offset = p.z - Number(data.split('Z')[1]);
      queueMicrotask(() => port.report('ok'));
    }
  };
  const machine = createCncController({ listPorts: async () => [{ path: 'COM4' }], makePort: () => port, emit: (event) => events.push(event) });
  const state = () => machine.command('snapshot');
  const status = async () => { await machine.command('status'); return state(); };
  try {
    await machine.command('connect', { path: 'COM4', baud: 115200, firmware: 'grbl' });
    await status();
    await new Promise((resolve) => setImmediate(resolve));
    await machine.command('home');
    assert.ok((await status()).workArea.z);
    Object.assign(p, { x: 3, y: 4, z: 9 });
    const live = await status();
    const tool = { id: live.connectionId, x: 0, y: 0, fast: 200, safe: 5, thickness: 1.5, feed: 30, limit: 0, clearance: 2 };
    await assert.rejects(machine.command('tool-probe', { ...tool, x: 1 }), /setup changed/);
    pin = true;
    await status();
    await assert.rejects(machine.command('tool-probe', tool), /already triggered/);
    pin = false;
    await status();
    const result = await machine.command('tool-probe', tool);
    assert.ok(Math.abs(result.offset - .2) < .00001);
    assert.equal(result.retractZ, 5);
    assert.deepEqual(port.writes.filter((line) => typeof line === 'string' && /^G21 G/.test(line)), [
      'G21 G90 G54 G94 G38.2 Z0 F30\n', 'G21 G10 L20 P1 Z1.5\n', 'G21 G90 G54 G94 G1 Z5 F200\n',
    ]);
    const grid = { xMin: 1, xMax: 3, yMin: 2, yMax: 4, spacing: 2, fast: 300, safe: 5, feed: 35, limit: -1, thickness: 0 };
    await assert.rejects(machine.command('surface-scan', { ...grid, xMax: 300 }), /travel range/);
    const scanned = await machine.command('surface-scan', grid);
    assert.deepEqual(scanned.points.map(({ x, y, z }) => [x, y, z]), [[1, 2, 1.1], [3, 2, 1.3], [3, 4, 1.5], [1, 4, 1.3]]);
    assert.equal(events.filter(({ type }) => type === 'surface-sample').length, 4);
    assert.equal((await status()).work.z, 5);
    assert.ok(Math.abs(offset - .2) < .00001);
    await machine.command('position-preset', { target: { x: 2, y: 3, z: 0 }, fast: 300, feed: 60, safe: 5 });
    assert.deepEqual((await status()).work, { x: 2, y: 3, z: 0 });
    await machine.command('spindle', { mode: 'cw', rpm: 3500 });
    assert.equal((await status()).spindle, 3500);
    await machine.command('spindle-override', { percent: 80 });
    assert.equal((await status()).spindleOverride, 80);
    await assert.rejects(machine.command('surface-scan', grid), /Stop the spindle/);
    await machine.command('spindle', { mode: 'off' });
    await status();
    miss = true;
    await assert.rejects(machine.command('surface-scan', grid), /ALARM:5/);
    assert.equal(events.filter(({ type }) => type === 'surface-sample').length, 4);
    await machine.command('home');
    await status();
    Object.assign(p, { x: 3, y: 4, z: 9 });
    await status();
    miss = false;
    stall = true;
    const stopped = assert.rejects(machine.command('tool-probe', tool), /restarted|stopped/);
    for (let tries = 0; tries < 40 && phase !== 'Run'; tries += 1) await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(phase, 'Run');
    await assert.rejects(machine.command('jog'), /current motion/);
    await machine.command('stop-motion');
    await stopped;
    assert.ok(port.writes.includes(0x18));
    assert.equal((await state()).positionUnverified, true);
    assert.equal(port.writes.filter((line) => typeof line === 'string' && line.startsWith('G21 G10 L20')).length, 1);
  } finally { await machine.disconnect(); }
}

async function exerciseRecovery() {
  let saved = null;
  const store = { load: () => saved, save: (entry) => { saved = entry ? structuredClone(entry) : null; } };
  const make = (port) => createCncController({
    listPorts: async () => [{ path: 'COM4' }], makePort: () => port, emit: () => {}, recoveryStore: store,
  });
  const firstPort = new MockPort(), first = make(firstPort);
  const connect = async (machine, port) => {
    await machine.command('connect', { path: 'COM4', baud: 115200, firmware: 'grbl' });
    port.report('<Idle|MPos:-1,-119,-1|WCO:-10,-125,-6|FS:0,0>');
    await new Promise((resolve) => setImmediate(resolve));
    port.report('<Idle|MPos:-1,-119,-1|WCO:-10,-125,-6|FS:0,0>');
  };
  const home = async (machine, port) => {
    const pending = machine.command('home');
    port.report('ok');
    await pending;
    port.report('<Idle|MPos:-1,-119,-1|WCO:-10,-125,-6|FS:0,0>');
  };
  await connect(first, firstPort);
  await home(first, firstPort);
  const start = (await first.command('snapshot')).work;
  const text = ['G0 Z4', 'M3 S1000', 'G1 Z-.3 F120', 'G1 X10', 'G0 Z4', 'G0 Y10', 'G1 Z-.3', 'G0 Z4', 'M5', 'M30'].join('\n');
  await first.command('start-job', { key: 'first', text, start, recovery: { file: 'pcb.nc', clearance: 3 } });
  firstPort.report('ok');
  assert.ok(firstPort.writes.includes('N5G0Z4\n'));
  assert.ok(!firstPort.writes.includes('N6G0Y10\n'));
  for (let i = 0; i < 5; i++) firstPort.report('ok');
  assert.equal(saved, null, 'An acknowledgement does not verify physical motion.');
  firstPort.report('<Run|MPos:0,-119,-3|WCO:-10,-125,-6|FS:100,1000>');
  firstPort.report('<Idle|MPos:0,-119,-2|WCO:-10,-125,-6|FS:0,1000>');
  assert.equal(saved, null, 'Require two idle reports after the queue barrier.');
  firstPort.report('<Idle|MPos:0,-119,-2|WCO:-10,-125,-6|FS:0,1000>');
  assert.equal(saved.checkpoint.line, 5);
  assert.equal(saved.checkpoint.lastCut, 4);
  assert.equal(saved.checkpoint.lastCutCommand, 'G1X10');
  assert.ok(firstPort.writes.includes('N6G0Y10\n'));
  await new Promise((resolve) => firstPort.close(resolve));
  assert.equal((await first.command('snapshot')).job.phase, 'failed');

  const nextPort = new MockPort(), next = make(nextPort);
  await connect(next, nextPort);
  await assert.rejects(next.command('review-recovery', { text }), /home/i);
  await home(next, nextPort);
  await assert.rejects(next.command('review-recovery', { text: text + '\n; changed' }), /original/);
  nextPort.report('<Idle|MPos:-1,-119,-4|WCO:-10,-125,-6|FS:0,0>');
  await assert.rejects(next.command('review-recovery', { text }), /Jog Z/);
  nextPort.report('<Idle|MPos:-1,-119,-1|WCO:-10,-125,-6|FS:0,0>');
  const count = nextPort.writes.length;
  const review = await next.command('review-recovery', { text });
  assert.equal(nextPort.writes.slice(count).filter((value) => value !== '?').length, 0, 'Review does not start motion.');
  assert.equal(review.approachZ, 5);
  await assert.rejects(next.command('run-recovery', { token: 'unreviewed', key: 'new' }), /Review/);
  await next.command('run-recovery', { token: review.token, key: 'new' });
  assert.equal(nextPort.writes.at(-1), 'M5M9\n');
  assert.equal((await next.command('snapshot')).job.executedLine, 5);
  for (let i = 0; i < 6; i++) nextPort.report('ok');
  assert.ok(nextPort.writes.includes('G0X10Y6\n'));
  assert.ok(!nextPort.writes.includes('N4G1X10\n'));
  await new Promise((resolve) => nextPort.close(resolve));
}

exerciseConnection().then(exerciseWifi).then(exerciseSoftLimits).then(exerciseProbing).then(exerciseRecovery).then(() => console.log('CNC controller, G55 soft limit preflight, probing and spindle protocols passed with a mock serial port.')).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
