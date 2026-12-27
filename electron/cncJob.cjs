'use strict';

const FOOTER = 'M5M9';
const validWorkSystem = (value) => /^G5[4-9]$/.test(value ?? '');
const travelAlarm = (message) => /^ALARM:2(?:\D|$)/i.test(message) ? `${message} · Firmware soft limit. The target exceeds machine travel.` : message;

function prepareJob(text, workSystem = 'G54', { keepWorkSystem = false } = {}) {
  if (typeof text !== 'string' || text.length > 10_000_000) throw new Error('Choose a G-code file up to 10 MB.');
  if (!validWorkSystem(workSystem)) throw new Error('Select a work coordinate system from G54 to G59.');
  const blocks = [{ line: 0, text: `G21G90G17G94${workSystem}G0` }];
  let ended = false;
  for (const [index, raw] of text.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/).entries()) {
    const line = index + 1;
    const clean = raw.replace(/\([^()]*\)/g, '').split(';', 1)[0].replace(/[ \t]/g, '').toUpperCase();
    if (!clean || clean === '%') continue;
    const words = clean.match(/[A-Z][+-]?(?:\d+(?:\.\d*)?|\.\d+)/g);
    if (!words || words.join('') !== clean || line > 999999 || blocks.length > 250000) {
      throw new Error(`Line ${line}: unexpected G-code or program limit.`);
    }
    if (ended) throw new Error(`Line ${line}: commands follow the program end.`);
    const motion = words.filter((word) => word[0] !== 'N');
    for (const word of motion) {
      const code = Number(word.slice(1));
      if (word[0] === 'G' && validWorkSystem(`G${code}`) && `G${code}` !== workSystem) {
        throw new Error(`Line ${line} uses G${code}, but ${workSystem} is active. Select G${code} before running this file.`);
      }
      if (word[0] === 'G' && ![0, 1, 2, 3, 4, 17, 20, 21, 40, 49, 54, 55, 56, 57, 58, 59, 61, 80, 90, 91, 91.1, 94].includes(code) ||
          word[0] === 'M' && ![0, 1, 2, 3, 4, 5, 7, 8, 9, 30].includes(code) ||
          !'GMXYZIJRFSPT'.includes(word[0]) || !Number.isFinite(code)) {
        throw new Error(`Line ${line}: ${word} is unavailable for live XYZ streaming.`);
      }
      if (word[0] === 'M' && [2, 30].includes(code)) ended = true;
    }
    if (!motion.length) continue;
    // Grbl's M2/M30 resets the fixture to G54. Our drained footer stops the
    // spindle and coolant while keeping the fixture for inspection/tool changes.
    const streamed = keepWorkSystem && ended
      ? motion.filter((word) => word[0] !== 'M' || ![2, 30].includes(Number(word.slice(1)))) : motion;
    if (!streamed.length) continue;
    const numbered = `N${line}${streamed.join('')}`;
    if (numbered.length > 79) throw new Error(`Line ${line}: block exceeds the Grbl line buffer.`);
    blocks.push({ line, text: numbered });
  }
  if (blocks.length === 1) throw new Error('The program has no commands to run.');
  blocks.push({ line: 0, text: FOOTER });
  return blocks;
}

function createJobSender({ write, now, changed, checkpoint = () => {} }) {
  let run;
  let sequence = 0;
  const active = () => Boolean(run && !['complete', 'stopped', 'failed'].includes(run.phase));
  const view = () => run && ({
    id: run.id, key: run.key, phase: run.phase, active: active(), single: run.single,
    total: run.total, checkpointLine: run.checkpointLine, recoveryNotice: run.recoveryNotice, accepted: run.accepted, acceptedLine: run.acceptedLine,
    executedLine: run.executedLine, currentLine: run.currentLine, activeLine: run.activeLine, message: run.message,
    canResume: run.phase === 'step' || (run.phase === 'paused' && run.ready),
  });

  function next() {
    if (run.phase !== 'streaming' || run.waitIdle || run.barrier || run.pending.at(-1)?.checkpoint) return;
    while (run.next < run.blocks.length) {
      const block = run.blocks[run.next];
      if (run.pending.length && (run.single || run.pending[0].line === 0 || !block.line ||
          run.bytes + block.text.length + 1 > run.bufferLimit)) return;
      run.next += 1;
      run.pending.push({ ...block, sentAt: now() });
      run.bytes += block.text.length + 1;
      write(block.text + '\n');
      if (run.single || !block.line || block.checkpoint) return;
    }
  }

  function start(blocks, key, { single, step, buffer, fromLine = 0, recoveryNotice = '' }) {
    run = { id: ++sequence, key, blocks, single: single || step, step, next: 0, pending: [],
      bytes: 0, bufferLimit: Math.min(120, buffer || 120),
      phase: 'streaming', accepted: 0, acceptedLine: fromLine, executedLine: fromLine, currentLine: fromLine,
      total: blocks.filter(({ line }) => line).length, checkpointLine: fromLine, recoveryNotice,
      reportAt: now(), idleReports: 0 };
    changed();
    next();
  }

  function acknowledge() {
    if (!active() || !run.pending.length || ['stopping', 'resetting'].includes(run.phase)) return;
    const done = run.pending.shift();
    run.bytes -= done.text.length + 1;
    if (done.line) {
      run.accepted += 1;
      run.acceptedLine = done.line;
    }
    if (done.checkpoint) {
      run.barrier = { ...done.checkpoint, idleReports: 0 };
      write('?');
    } else if ((run.next === run.blocks.length && !run.pending.length) || (run.step && done.line)) {
      run.waitIdle = true;
      run.idleReports = 0;
      write('?');
    } else next();
    changed();
  }

  function stop(message) {
    if (!active() || ['stopping', 'resetting'].includes(run.phase)) return;
    run.phase = 'stopping';
    run.message = message;
    run.stopAt = now();
    write('!');
    write('?');
    changed();
  }

  function reset() {
    if (run.phase !== 'stopping') return;
    run.phase = 'resetting';
    run.resetAt = now();
    write(Buffer.from([0x18]));
    changed();
  }

  function finishStopped() {
    if (run?.phase !== 'resetting') return false;
    run.phase = run.message ? 'failed' : 'stopped';
    run.message ||= 'Controller reset. Check the machine position before restarting.';
    changed();
    return true;
  }

  function lost(message) {
    if (!active()) return;
    run.phase = 'failed';
    run.message = message;
    changed();
  }

  function report(status) {
    if (!active()) return;
    run.reportAt = now();
    if (run.phase === 'stopping') {
      if (status.state === 'Idle' || status.state === 'Alarm' || status.stopped) reset();
      return;
    }
    if (run.phase === 'resetting') return;
    if (['Alarm', 'Estop', 'Sleep'].includes(status.state)) {
      stop(`Controller reported ${status.state}.`);
      return;
    }
    if (['Hold', 'Door', 'Tool'].includes(status.state)) {
      if (run.phase !== 'step') run.phase = 'paused';
      run.ready = status.state === 'Hold' && status.stopped;
    } else if (run.phase === 'pausing' && status.state === 'Idle') {
      run.phase = 'paused';
      run.ready = true;
    } else if (run.phase === 'paused') {
      // Door and tool interlocks can clear into Idle before the operator resumes.
      run.ready = status.state === 'Idle' || status.state === 'Run';
    }
    const onLine = status.line <= (run.pending.findLast(({ line }) => line)?.line || run.acceptedLine) &&
      status.line >= run.currentLine;
    run.activeLine = status.line && onLine ? status.line : null;
    if (status.line && onLine) run.currentLine = status.line;
    if (status.state === 'Idle') run.executedLine = Math.max(run.executedLine, run.currentLine);
    if (run.barrier && run.phase === 'streaming') {
      const barrier = run.barrier;
      barrier.idleReports = status.state === 'Idle' ? barrier.idleReports + 1 : 0;
      if (barrier.idleReports < 2) return;
      run.barrier = null;
      run.executedLine = barrier.line;
      try {
        checkpoint(barrier, status);
        run.checkpointLine = barrier.line;
      } catch (error) { run.recoveryNotice = error.message; }
      if (run.step && run.next < run.blocks.length - 1) run.phase = 'step';
      else next();
      changed();
      return;
    }
    if (!run.waitIdle || run.phase !== 'streaming') return;
    run.idleReports = status.state === 'Idle' ? run.idleReports + 1 : 0;
    if (run.idleReports < 2) return;
    run.waitIdle = false;
    run.executedLine = run.acceptedLine;
    if (run.next === run.blocks.length) run.phase = 'complete';
    else if (run.next === run.blocks.length - 1) next();
    else run.phase = 'step';
  }

  function pause() {
    if (run?.phase !== 'streaming') throw new Error('Start a running program first.');
    run.phase = 'pausing';
    write('!');
    write('?');
    changed();
  }

  function resume() {
    if (!view()?.canResume) throw new Error('Wait for the controller to finish holding.');
    const hold = run.phase === 'paused';
    run.phase = 'streaming';
    run.ready = false;
    if (hold) write('~');
    next();
    changed();
  }

  function tick(pollMs, report) {
    if (!active()) return;
    const time = now();
    if (run.phase === 'stopping' && time - run.stopAt >= 5000) reset();
    else if (run.phase === 'resetting' && time - run.resetAt >= 6000) {
      lost('Controller reset was not confirmed. Check the machine locally and reconnect.');
      return true;
    } else if (!['stopping', 'resetting'].includes(run.phase) && time - run.reportAt > Math.max(4500, 4 * pollMs)) {
      stop('Machine status timed out. Check the connection and the machine.');
    } else if (run.pending.length && run.phase === 'streaming' && report?.state === 'Idle' &&
        time - run.pending[0].sentAt > 60000) {
      stop('The controller did not acknowledge a program block.');
    }
    return false;
  }

  function rejection(message) {
    if (!active()) return;
    const line = run.pending[0]?.line;
    const detail = travelAlarm(message);
    stop(line ? `Line ${line}: ${detail}` : detail);
  }

  return { active, view, start, acknowledge, report, pause, resume, stop, finishStopped, lost, tick, rejection };
}

module.exports = { createJobSender, prepareJob, validWorkSystem };
