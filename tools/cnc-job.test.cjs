'use strict';
const assert = require('node:assert/strict');
const { createJobSender, prepareJob } = require('../electron/cncJob.cjs');

const blocks = prepareJob('(fixture)\nG21\nN99 G0 X4\nG1 X8 F100\nM30');
assert.equal(blocks[2].text, 'N3G0X4');
assert.throws(() => prepareJob('G92X0\nG0X8'), /outside|unavailable/);
assert.throws(() => prepareJob('M30\nG0X8'), /program end/);
assert.throws(() => prepareJob('G0 X4?'), /unexpected/);
assert.throws(() => prepareJob('G1 X' + '1'.repeat(90)), /line buffer/);
assert.equal(prepareJob('G55\nG0X4\nM30', 'G55')[0].text, 'G21G90G17G94G55G0');
assert.equal(prepareJob('G0X4\nM30', 'G55')[0].text, 'G21G90G17G94G55G0');
assert.throws(() => prepareJob('G54\nG0X4\nM30', 'G55'), /Line 1 uses G54, but G55 is active/);
assert.deepEqual(prepareJob('G55\nG0 X4\nM5 M30', 'G55', { keepWorkSystem: true }).map(({ text }) => text),
  ['G21G90G17G94G55G0', 'N1G55', 'N2G0X4', 'N3M5', 'M5M9']);
assert.throws(() => prepareJob('G55\nG0 X4\nM30\nG0 X5', 'G55', { keepWorkSystem: true }), /program end/);

let time = 0;
const writes = [];
const job = createJobSender({ write: (data) => writes.push(Buffer.isBuffer(data) ? data[0] : data),
  now: () => time, changed: () => {} });
const status = (state, line, stopped) => job.report({ state, line, stopped });

job.start(blocks, 'test', { single: false });
assert.deepEqual(writes, ['G21G90G17G94G54G0\n']);
job.acknowledge();
assert.equal(writes.length, 5);
assert.equal(job.view().accepted, 0);
status('Run', 3);
assert.equal(job.view().activeLine, 3);
job.pause();
assert.equal(writes.at(-2), '!');
status('Hold', 3, false);
assert.equal(job.view().canResume, false);
status('Hold', 3, true);
assert.equal(job.view().canResume, true);
job.acknowledge();
job.resume();
assert.equal(writes.at(-1), '~');
for (let i = 0; i < 4; i += 1) job.acknowledge();
assert.equal(job.view().accepted, 4);
assert.equal(job.view().phase, 'streaming');
status('Run', 4);
status('Idle');
assert.notEqual(job.view().phase, 'complete');
status('Idle');
assert.equal(job.view().phase, 'complete');

job.start(blocks, 'step', { single: true, step: true });
job.acknowledge();
assert.equal(writes.at(-1), 'N2G21\n');
job.acknowledge();
status('Idle');
status('Idle');
assert.equal(job.view().phase, 'step');
job.resume();
assert.equal(writes.at(-1), 'N3G0X4\n');
job.stop();
assert.deepEqual(writes.slice(-2), ['!', '?']);
job.acknowledge();
status('Hold', 3, false);
assert.notEqual(writes.at(-1), 0x18);
status('Hold', 3, true);
assert.equal(writes.at(-1), 0x18);
assert.equal(job.finishStopped(), true);
assert.equal(job.view().phase, 'stopped');

job.start(blocks, 'error', { single: true });
job.acknowledge();
job.acknowledge();
job.rejection('error:20');
assert.equal(job.view().message, 'Line 3: error:20');
time += 5500;
assert.equal(job.tick(250), false);
assert.equal(writes.at(-1), 0x18);
time += 7000;
assert.equal(job.tick(250), true);
assert.equal(job.view().phase, 'failed');
console.log('CNC sender buffering, progress, feed hold, single block, abort and blocked-job checks passed.');
