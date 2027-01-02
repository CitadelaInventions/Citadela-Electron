'use strict';

const { createJobSender, prepareJob, validWorkSystem } = require('./cncJob.cjs');
const { runCncMotion } = require('./cncProbing.cjs');
const { verifiedWorkspace, sameWorkspace, compileAiMotion } = require('./cncAiMotion.cjs');
const { close, digest, findCheckpoints, restartBlocks } = require('./cncRecovery.cjs');
const { randomUUID } = require('node:crypto');
const { isIP } = require('node:net');
const { setTimeout: delay } = require('node:timers/promises');
const AXES = ['x', 'y', 'z'];
const FIRMWARE = new Set(['grbl', 'grblhal']);
const BAUD_RATES = new Set([9600, 19200, 38400, 57600, 115200, 230400, 250000, 460800, 921600]);
const REPORT_INTERVAL = 250;
const MAX_REPORT_AGE = 1800;
const HOME_POSITION_TIMEOUT = 5000;
const fmt = (value) => Number(value.toFixed(3));
const SOFT_TRAVEL_EPSILON = .0005;

function vector(text) {
  const values = text?.split(',').slice(0, 3);
  return values?.length === 3 && values.every((value) => /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(value))
    ? Object.fromEntries(AXES.map((axis, index) => [axis, Number(values[index])])) : null;
}

function statusReport(line, previousOffset, scale, previousRates = {}, previousSystem) {
  if (!line.startsWith('<') || !line.endsWith('>')) return null;
  const [stateText, ...words] = line.slice(1, -1).split('|');
  const state = stateText.split(':')[0];
  if (!/^(Idle|Run|Hold|Jog|Alarm|Door|Check|Home|Sleep|Tool|Estop)$/.test(state)) return null;
  const fields = new Map(words.map((word) => {
    const index = word.indexOf(':');
    return [word.slice(0, index), word.slice(index + 1)];
  }));
  const reportedSystem = fields.get('WCS');
  const workSystem = /^G5[4-9](?:\.[123])?$/.test(reportedSystem ?? '') ? reportedSystem : null;
  const offset = vector(fields.get('WCO')) ??
    (previousSystem && workSystem && previousSystem !== workSystem ? null : previousOffset);
  let machine = vector(fields.get('MPos'));
  let work = vector(fields.get('WPos'));
  if (machine && offset && !work) work = Object.fromEntries(AXES.map((axis) => [axis, machine[axis] - offset[axis]]));
  if (work && offset && !machine) machine = Object.fromEntries(AXES.map((axis) => [axis, work[axis] + offset[axis]]));
  const inMm = (value) => value && scale !== null
    ? Object.fromEntries(AXES.map((axis) => [axis, value[axis] * scale])) : null;
  const [feed, spindle] = (fields.get('FS') ?? fields.get('F') ?? '').split(',');
  const rate = (text) => /^(?:\d+(?:\.\d+)?|\.\d+)$/.test(text ?? '') ? Number(text) : null;
  const rawFeed = rate(feed) ?? previousRates?.rawFeed ?? null;
  const sourceLine = fields.get('Ln');
  const buffer = fields.get('Bf')?.split(',')[1];
  const override = fields.get('Ov')?.split(',')[2];
  return { state, machine: inMm(machine), work: inMm(work), offset, rawFeed,
    probeTriggered: fields.get('Pn')?.includes('P') ?? false,
    spindleOverride: /^\d+$/.test(override ?? '') ? Number(override) : previousRates?.spindleOverride ?? null,
    line: /^\d+$/.test(sourceLine ?? '') ? Number(sourceLine) : null,
    buffer: /^\d+$/.test(buffer ?? '') ? Number(buffer) : null,
    stopped: stateText === 'Hold:0' || stateText === 'Door:0' || stateText === 'Door:1',
    workSystem,
    feed: rawFeed !== null && scale !== null ? rawFeed * scale : null,
    spindle: rate(spindle) ?? previousRates?.spindle ?? null };
}

function workArea(c, report) {
  if (!c.homePosition || !report?.machine || !report.work) return null;
  const direction = Number(c.settings.get('23'));
  const pullOff = Number(c.settings.get('27'));
  const travel = AXES.map((_, index) => Number(c.settings.get(String(130 + index))));
  if (!Number.isInteger(direction) || !Number.isFinite(pullOff) || pullOff < 0 ||
      !travel.slice(0, 2).every((size) => Number.isFinite(size) && size > pullOff)) return null;
  return Object.fromEntries(AXES.map((axis, index) => {
    const homesNegative = Boolean(direction & (1 << index));
    const offset = report.machine[axis] - report.work[axis];
    const home = c.homePosition[axis] - offset;
    const min = c.forceHomeOrigin
      ? -offset - (homesNegative ? 0 : travel[index])
      : homesNegative ? home - pullOff : home + pullOff - travel[index];
    return [axis, Number.isFinite(min) && travel[index] > pullOff ? { min, max: min + travel[index] } : null];
  }));
}

function enforceTravel(target, ranges, workSystem, line) {
  for (const axis of AXES) {
    const range = ranges?.[axis];
    const value = target?.[axis];
    if (!range || !Number.isFinite(value) || (value >= range.min - SOFT_TRAVEL_EPSILON &&
        value <= range.max + SOFT_TRAVEL_EPSILON)) continue;
    const prefix = line ? `Line ${line} · ` : '';
    throw new Error(`${prefix}${workSystem} ${axis.toUpperCase()} ${fmt(value)} mm is outside the verified travel range ${fmt(range.min)} to ${fmt(range.max)} mm.`);
  }
}

function jogCommand(request, settings) {
  const { mode } = request;
  const axes = mode === 'step' ? [request.axis] : ['x', 'y'];
  const rates = axes.map((axis) => Number(settings?.get(String(110 + AXES.indexOf(axis)))))
    .filter((value) => Number.isFinite(value) && value > 0);
  const limit = rates.length ? Math.floor(Math.min(...rates)) : 5000;
  const feed = Math.round(request.feed);
  if (!Number.isFinite(request.feed) || feed < 1 || feed > limit) throw new Error(`Jog feed must be between 1 and ${limit} mm/min.`);
  if (mode === 'step') {
    if (!AXES.includes(request.axis) || !Number.isFinite(request.distance) ||
        Math.abs(request.distance) < .001 || Math.abs(request.distance) > 25) {
      throw new Error('Choose a jog axis and a step of 0.001–25 mm.');
    }
    return `$J=G91 G21 ${request.axis.toUpperCase()}${fmt(request.distance)} F${fmt(feed)}`;
  }
  if (mode !== 'work' || ![request.x, request.y].every((value) =>
    Number.isFinite(value) && Math.abs(value) <= 2000)) throw new Error('Choose a valid XY work target.');
  return `$J=G90 G21 X${fmt(request.x)} Y${fmt(request.y)} F${fmt(feed)}`;
}

function createCncController({ listPorts, makePort, makeNetwork, emit, now = Date.now, recoveryStore }) {
  let connection = null;
  let closing = false;
  let lastJob = null;
  let connectionId = 0;
  let positionUnverified = false;
  let recovery;
  let recoveryLoaded = false;
  let review;
  const recoveryInfo = () => {
    if (!recoveryLoaded) { recovery = recoveryStore?.load(); recoveryLoaded = true; }
    return recovery;
  };
  const saveRecovery = (value) => {
    if (!value) { recovery = null; recoveryLoaded = true; }
    recoveryStore?.save(value);
    recovery = value;
    recoveryLoaded = true;
  };
  let sender = { polling: true, interval: REPORT_INTERVAL, single: false, step: false };
  const ports = async () => (await listPorts()).map(({ path, manufacturer }) =>
    ({ path, manufacturer: manufacturer || '' }));

  function snapshot() {
    const c = connection;
    if (!c) return { connected: false, state: 'Disconnected', homed: false, settings: [], job: lastJob, sender, recovery: recoveryInfo() };
    const fresh = c.reportAt !== null && now() - c.reportAt <= Math.max(MAX_REPORT_AGE, sender.interval * 3) && !c.fault;
    return {
      connected: Boolean(c.port.isOpen), busy: Boolean(c.pending || c.syncing || c.configuringWifi || c.job.active() || c.operation || awaitingHome(c)),
      connectionId: c.id,
      state: c.fault ? 'Connection error' : fresh ? c.report.state : 'Waiting for status',
      path: c.path, firmware: c.firmware, identity: c.identity, driver: c.driver, sender,
      wifi: c.firmware === 'grblhal' && c.driver === 'serial' && c.settings.has('73') && c.settings.has('70'),
      job: c.job.view() ?? lastJob, positionUnverified, recovery: recoveryInfo(),
      work: fresh ? c.report.work : null, machine: fresh ? c.report.machine : null,
      feed: fresh ? c.report.feed : null, spindle: fresh ? c.report.spindle : null,
      operation: c.operation?.type ?? null, probeTriggered: fresh ? c.report.probeTriggered : null,
      spindleOverride: fresh ? c.report.spindleOverride : null,
      homeId: c.homeId, homed: Boolean(c.homePosition) && !positionUnverified, workArea: workArea(c, fresh ? c.report : null),
      workSystem: c.workSystem, fault: c.fault,
      softLimits: c.settings.has('20') ? Number(c.settings.get('20')) !== 0 : null,
      travel: Object.fromEntries(AXES.map((axis, index) => {
        const value = Number(c.settings.get(String(130 + index)));
        return [axis, Number.isFinite(value) && value > 0 ? value : null];
      })),
      settings: [...c.settings].sort(([a], [b]) => Number(a) - Number(b)),
    };
  }
  const awaitingHome = (c) => c.homeCompletedAt !== null && now() - c.homeCompletedAt < HOME_POSITION_TIMEOUT;
  const publish = () => emit({ type: 'state', ...snapshot() });
  const log = (message) => emit({ type: 'console', message });
  function invalidateHome(c) {
    c.homePosition = null;
    c.homeCompletedAt = null;
  }

  function settle(c, error) {
    if (!c.pending) return;
    const pending = c.pending;
    c.pending = null;
    clearTimeout(pending.timer);
    if (pending.motion) c.reportAt = null;
    if (!error && pending.command === '$H') {
      c.homeId += 1;
      c.homeCompletedAt = now();
      c.offset = null;
      positionUnverified = false;
    }
    if (error) pending.reject(new Error(error));
    else pending.resolve(pending.contact);
    if (pending.motion && !sender.polling && connection === c && !c.fault && c.port.isOpen) write(c, '?');
    publish();
  }

  function fault(c, error) {
    if (connection !== c) return;
    c.fault = error?.message || String(error);
    c.reportAt = null;
    invalidateHome(c);
    if (c.operation) positionUnverified = true;
    c.job.lost('The connection failed while sending. Check the machine locally.');
    settle(c, c.fault);
    log(c.fault);
    publish();
  }

  function write(c, data) {
    if (!c.port.isOpen) throw new Error('Connect a CNC controller first.');
    c.port.write(data, (error) => { if (error) fault(c, error); });
  }

  function send(c, command, { timeout = 7000, motion = false, privateSetting = false } = {}) {
    if (connection !== c || c.fault) throw new Error('Reconnect the CNC controller.');
    if (c.pending) throw new Error('Wait for the controller to finish the current command.');
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => fault(c, new Error('Controller acknowledgment timed out. Reconnect before sending more commands.')), timeout);
      c.pending = { timer, resolve, reject, motion, command };
      log(privateSetting ? '› Writing Wi-Fi credentials' : `› ${command}`);
      publish();
      try { write(c, `${command}\n`); } catch (error) { fault(c, error); }
    });
  }

  async function synchronize(c) {
    c.syncing = true;
    c.needsSync = false;
    try {
      if (!c.identity) await send(c, '$I');
      if (!c.settings.size) await send(c, '$$');
      await send(c, '$G');
    } catch (error) {
      if (connection === c) log(error.message);
    } finally {
      c.syncing = false;
      if (connection === c) {
        if (!sender.polling && !c.fault) write(c, '?');
        publish();
      }
    }
  }

  function receive(c, data) {
    if (connection !== c) return;
    c.buffer += Buffer.from(data).toString('utf8');
    if (c.buffer.length > 65536) {
      c.buffer = '';
      fault(c, new Error('Unexpected serial data. Check firmware and baud rate.'));
      return;
    }
    const lines = c.buffer.split(/[\r\n]+/);
    c.buffer = lines.pop();
    for (const raw of lines) {
      const line = raw.trim();
      if (!line) continue;
      const report = statusReport(line, c.offset, c.scale, c.report, c.workSystem);
      if (report) {
        c.offset = report.offset;
        c.report = report;
        c.reportAt = now();
        c.reportIndex += 1;
        if (['Alarm', 'Estop', 'Sleep'].includes(report.state)) invalidateHome(c);
        if (report.workSystem) c.workSystem = report.workSystem;
        if (awaitingHome(c) && report.state === 'Idle' && report.machine) {
          c.homePosition = report.machine;
          c.homeCompletedAt = null;
        }
        const wasRunning = c.job.active();
        c.job.report(report);
        if (wasRunning && c.job.view()?.phase === 'complete') {
          if (c.recovery) {
            try { saveRecovery(null); } catch { log('Completed the job but could not remove its recovery record.'); }
            c.recovery = null;
          }
          // Program end can restore G54 without an explicit WCS status field.
          c.workSystem = null;
          c.offset = null;
          c.reportAt = null;
          c.needsSync = true;
        }
        publish();
        if (c.needsSync && !c.job.active() && !c.pending && !c.syncing && !c.configuringWifi &&
            !c.fault && ['Idle', 'Alarm'].includes(report.state)) {
          void synchronize(c);
        }
        continue;
      }
      if (!c.configuringWifi && !/^\$(?:74|75|76|77|330|331)\s*=/i.test(line) &&
          !(c.job.active() && /^ok$/i.test(line))) log(line);
      if (/^(?:Grbl(?=\s|HAL)|\[(?:VER|FIRMWARE):)/i.test(line)) {
        c.identity = line;
        if (/^Grbl/i.test(line)) {
          c.resetCount += 1;
          if (c.operation) positionUnverified = true;
          if (!c.job.finishStopped()) c.job.lost('The controller restarted during the program. Verify the machine position.');
          c.scale = null;
          c.offset = null;
          c.workSystem = null;
          c.forceHomeOrigin = false;
          c.receiveCapacity = null;
          invalidateHome(c);
          c.report = null;
          c.settings.clear();
          c.reportAt = null;
          c.needsSync = true;
          settle(c, 'The controller restarted.');
        }
      }
      const options = line.match(/^\[OPT:([^,]*),\d+,(\d+)/);
      if (options) {
        c.forceHomeOrigin = c.firmware === 'grbl' && options[1].includes('Z');
        c.receiveCapacity = Number(options[2]);
      }
      const setting = line.match(/^\$(\d{1,5})=([+-]?(?:\d+(?:\.\d*)?|\.\d+))(?:\s|$)/);
      if (setting && !['74', '75', '76', '77', '330', '331'].includes(setting[1])) {
        c.settings.set(setting[1], setting[2]);
        if (setting[1] === '13') {
          const scale = Number(setting[2]) ? 25.4 : 1;
          if (c.scale !== null && c.scale !== scale) c.offset = null;
          c.scale = scale;
        }
      }
      const length = line.match(/^\[TLO:([+\-.\d,]+)\]$/);
      if (length && c.pending?.command === '$#') {
        const offsets = length[1].split(',');
        if (offsets.every((value) => /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value))) {
          c.toolLength = Math.max(...offsets.map((value) => Math.abs(Number(value))));
        }
      }
      if (/^\[GC:/i.test(line)) {
        const workSystem = line.match(/\bG(?:5[4-9](?:\.[123])?)\b/)?.[0] ?? null;
        if (c.workSystem && workSystem !== c.workSystem) {
          c.offset = null;
          c.reportAt = null;
        }
        c.workSystem = workSystem;
      }
      const contact = line.match(/^\[PRB:([^:]+):([01])\]$/i);
      if (contact && c.scale !== null && /^G21 G90 G5[4-9] G94 G38\.[23] /.test(c.pending?.command ?? '')) {
        const point = vector(contact[1]);
        if (point) c.pending.contact = { ...Object.fromEntries(AXES.map((axis) => [axis, point[axis] * c.scale])), success: contact[2] === '1' };
      }
      if (/^ok$/i.test(line)) {
        if (c.job.active()) c.job.acknowledge();
        else settle(c);
      }
      else if (/^(?:error:|alarm:)/i.test(line)) {
        c.reportAt = null;
        if (/^alarm:/i.test(line)) invalidateHome(c);
        if (c.job.active()) c.job.rejection(line);
        else settle(c, c.configuringWifi ? line.split(/\s/, 1)[0] : line);
      }
      publish();
    }
  }

  async function disconnect() {
    const c = connection;
    if (!c) return;
    if (c.job.active() || c.operation) throw new Error('Stop the program or motion before disconnecting.');
    lastJob = c.job.view() ?? lastJob;
    connection = null;
    closing = true;
    clearInterval(c.poll);
    settle(c, 'The CNC controller disconnected.');
    publish();
    try {
      if (c.port.isOpen) await new Promise((resolve, reject) =>
        c.port.close((error) => error ? reject(error) : resolve()));
    } finally { closing = false; }
  }

  function poll(c) {
    if (connection !== c || c.fault) return;
    try {
      if (c.job.tick(sender.interval, c.report)) {
        fault(c, new Error('Controller reset was not confirmed. Reconnect after checking the machine.'));
        return;
      }
      if (sender.polling || c.job.active() || c.needsSync || c.pending?.motion || awaitingHome(c)) write(c, '?');
      publish();
    } catch (error) { fault(c, error); }
  }

  function setPollingTimer(c) {
    clearInterval(c.poll);
    c.poll = setInterval(() => poll(c), sender.interval);
    c.poll.unref?.();
  }

  async function connect({ path, baud, firmware, driver = 'serial', host, networkPort }) {
    if (connection || closing) throw new Error('Disconnect the current CNC controller first.');
    if (!FIRMWARE.has(firmware)) throw new Error('Choose a supported firmware.');
    if (driver === 'tcp') {
      if (!makeNetwork || typeof host !== 'string' || !(isIP(host) || /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/i.test(host)) ||
          !Number.isInteger(networkPort) || networkPort < 1 || networkPort > 65535) throw new Error('Enter the controller hostname and TCP port.');
      path = isIP(host) === 6 ? `[${host}]:${networkPort}` : `${host}:${networkPort}`;
    } else if (driver !== 'serial' || !BAUD_RATES.has(baud) || typeof path !== 'string' ||
        !(await ports()).some((port) => port.path === path)) throw new Error('Choose an available port, firmware and baud rate.');
    if (connection || closing) throw new Error('A CNC connection is already opening.');
    const port = driver === 'tcp' ? makeNetwork({ host, port: networkPort })
      : makePort({ path, baudRate: baud, autoOpen: false, dataBits: 8, stopBits: 1, parity: 'none' });
    const c = connection = { id: ++connectionId, token: randomUUID(), port, path, firmware, driver, buffer: '', pending: null, report: null, reportAt: null,
      scale: null, offset: null, workSystem: null, identity: '', settings: new Map(), fault: null, needsSync: true,
      homeId: 0, homePosition: null, homeCompletedAt: null, reportIndex: 0, resetCount: 0 };
    c.job = createJobSender({ write: (data) => write(c, data), now, checkpoint: (checkpoint, status) => {
      if (!c.recovery || c.workSystem !== c.recovery.workSystem || !close(status.work, checkpoint.point) ||
          !close(status.machine, Object.fromEntries(AXES.map((axis) => [axis, checkpoint.point[axis] + c.recovery.offset[axis]])))) {
        throw new Error('The controller position did not verify this recovery checkpoint.');
      }
      const { line, lastCut, lastCutCommand, point } = checkpoint;
      saveRecovery({ ...c.recovery, checkpoint: { line, lastCut, lastCutCommand, point }, savedAt: now() });
    }, changed: () => {
      if (['stopping', 'failed'].includes(c.job.view()?.phase)) positionUnverified = true;
      publish();
    } });
    port.on('data', (data) => receive(c, data));
    port.on('error', (error) => fault(c, error));
    port.on('close', () => {
      if (connection !== c) return;
      clearInterval(c.poll);
      c.job.lost('Connection closed while sending. Check the machine locally.');
      if (c.operation) positionUnverified = true;
      lastJob = c.job.view() ?? lastJob;
      connection = null;
      settle(c, 'The CNC serial port closed.');
      publish();
    });
    try {
      await new Promise((resolve, reject) => port.open((error) => error ? reject(error) : resolve()));
      if (connection !== c) {
        if (port.isOpen) await new Promise((resolve) => port.close(() => resolve()));
        return;
      }
      setPollingTimer(c);
      publish();
    } catch (error) {
      if (connection === c) await disconnect();
      throw error;
    }
  }

  function stopMotion(c) {
    const operation = c.operation;
    if (operation.stop) return operation.stop;
    positionUnverified = true;
    operation.cancelled = true;
    operation.stop = (async () => {
      const previous = c.reportIndex;
      write(c, '!');
      for (let tries = 0; tries < 10 && connection === c && c.port.isOpen; tries += 1) {
        write(c, '?');
        await delay(100);
        if (c.reportIndex > previous && (c.report?.stopped || ['Idle', 'Alarm'].includes(c.report?.state))) break;
      }
      if (connection !== c || !c.port.isOpen) return;
      // Discard the remainder of an interrupted motion and require a verified position again.
      c.reportAt = null;
      const marker = c.resetCount;
      write(c, Buffer.from([0x18]));
      for (let tries = 0; tries < 30 && connection === c && c.resetCount === marker; tries += 1) await delay(100);
      if (connection === c && c.resetCount === marker) fault(c, new Error('Controller reset was not confirmed. Check the machine locally.'));
    })();
    publish();
    return operation.stop;
  }

  async function controlledMotion(c, action, request, live) {
    const workSystem = action === 'optical-step' ? request.frame?.workSystem
      : action === 'tool-probe' ? request.workSystem ?? 'G54' : action === 'ai-motion' ? request.workspace?.workSystem ?? 'G54' : 'G54';
    if (!validWorkSystem(workSystem) || !live.work || !live.machine || live.workSystem !== workSystem || live.positionUnverified) {
      throw new Error('Motion requires a verified live position in the operation’s work offset.');
    }
    const operation = c.operation = { type: action, resetCount: c.resetCount };
    publish();
    const check = () => {
      if (operation.cancelled) throw new Error('CNC motion stopped. Verify the machine position before continuing.');
      if (connection !== c || c.fault || operation.resetCount !== c.resetCount) throw new Error('The active controller connection was lost or reset.');
    };
    const wait = async (test = () => true, timeout = 6500) => {
      const started = Date.now();
      while (Date.now() - started < timeout) {
        check();
        const previous = c.reportIndex;
        write(c, '?');
        await delay(100);
        check();
        if (c.reportIndex === previous) continue;
        if (['Alarm', 'Door', 'Hold', 'Estop', 'Sleep'].includes(c.report?.state)) throw new Error(`Controller entered ${c.report.state}.`);
        const state = snapshot();
        if (state.workSystem && state.workSystem !== workSystem) throw new Error(`The active work offset changed from ${workSystem}.`);
        if (state.state === 'Idle' && state.workSystem === workSystem && state.machine && state.work && test(state)) return state;
      }
      throw new Error(`The controller did not verify the expected ${workSystem} position.`);
    };
    try {
      return await runCncMotion(action, request, live, {
        send: (line, timeout) => { check(); return send(c, line, { timeout, motion: true }); },
        wait, current: () => ({ work: c.report?.work ?? live.work }),
        setWorkZ: (height) => {
          check();
          c.offset = null;
          return send(c, `G21 G10 L20 P${Number(workSystem.slice(1)) - 53} Z${fmt(height)}`, { motion: true });
        },
        sample: (data) => emit({ type: 'surface-sample', ...data }),
      });
    } catch (error) {
      if (connection === c && !operation.cancelled && (c.fault || ['Run', 'Jog', 'Hold', 'Door'].includes(c.report?.state))) {
        await stopMotion(c);
      }
      throw error;
    } finally {
      await operation.stop;
      c.operation = null;
      if (connection === c && !c.fault) write(c, '?');
      publish();
    }
  }

  async function runAiMotion(proposal, settings, reviewedWorkspace) {
    const live = snapshot();
    const workspace = verifiedWorkspace(live, reviewedWorkspace.workSystem ?? 'G54');
    if (!sameWorkspace(workspace, reviewedWorkspace)) throw new Error('The machine or work offset changed. Generate a new plan.');
    const c = connection;
    if (c.overriding) throw new Error('Wait for the spindle override to finish.');
    // Recompile from the reviewed snapshot so status report rounding cannot silently change a move.
    const moves = compileAiMotion(proposal, settings, reviewedWorkspace);
    if (!moves.length) throw new Error('There is no motion to run.');
    return controlledMotion(c, 'ai-motion', { moves, workspace: reviewedWorkspace }, live);
  }

  async function checkReviewedProgram(text, live, allowStationary = false, keepWorkSystem = false) {
    const blocks = prepareJob(text, live.workSystem ?? 'G54', { keepWorkSystem });
    const { parseGcode } = await import('../src/gcodePreview.js');
    let program;
    try { program = parseGcode(text, { start: live.work }); }
    catch (error) {
      if (!allowStationary || error.message !== 'The file has no XYZ moves to preview.') throw error;
    }
    if (program?.moves.some(({ to }) => AXES.some((axis) => {
      const range = live.limits[axis];
      return to[axis] < range.min || to[axis] > range.max;
    }))) throw new Error('A reviewed program move exceeds the homed XYZ travel range.');
    return { blocks, program };
  }

  async function command(action, request = {}) {
    if (action === 'list') return ports();
    if (action === 'snapshot') return snapshot();
    if (action === 'discard-recovery') {
      if (connection?.job.active() || connection?.operation) throw new Error('Finish the running operation first.');
      saveRecovery(null);
      review = null;
      publish();
      return;
    }
    if (action === 'sender-options') {
      if (connection?.job.active() || connection?.operation) throw new Error('Finish or stop CNC motion before changing sender options.');
      const { polling, interval, single, step = false } = request;
      if (typeof polling !== 'boolean' || typeof single !== 'boolean' || typeof step !== 'boolean' ||
          !Number.isInteger(interval) || interval < 100 || interval > 2000) throw new Error('Use a status interval of 100–2000 ms.');
      sender = { polling, interval, single, step };
      if (connection?.port.isOpen) setPollingTimer(connection);
      publish();
      return;
    }
    if (action === 'connect') return connect(request);
    if (action === 'disconnect') return disconnect();
    const c = connection;
    if (!c?.port.isOpen) throw new Error('Connect a CNC controller first.');
    if (action === 'status') { write(c, '?'); return; }
    if (action === 'stop-motion' && c.operation) return stopMotion(c);
    if (c.operation) throw new Error('Finish the current motion or use Stop motion.');
    if (action === 'spindle-override') {
      const { percent } = request;
      if (c.fault || !['Idle', 'Run', 'Hold'].includes(snapshot().state) || !Number.isInteger(percent) || percent < 10 || percent > 200) {
        throw new Error('Set a spindle override from 10% to 200% while the controller is available.');
      }
      // Grbl sets latch bits for real-time overrides. Wait for the reported change before sending another step.
      if (c.overriding) throw new Error('Wait for the spindle override to finish.');
      if (!Number.isInteger(c.report.spindleOverride)) throw new Error('The controller does not report spindle overrides.');
      c.overriding = true;
      try {
        while (c.report.spindleOverride !== percent) {
          const current = c.report.spindleOverride;
          const delta = percent - current;
          const code = percent === 100 ? 0x99 : delta >= 10 ? 0x9a : delta <= -10 ? 0x9b : delta > 0 ? 0x9c : 0x9d;
          write(c, Buffer.from([code]));
          for (let attempts = 0; attempts < 10 && connection === c && c.report?.spindleOverride === current; attempts += 1) {
            write(c, '?');
            await delay(100);
          }
          const value = c.report?.spindleOverride;
          if (connection !== c || c.fault || !Number.isInteger(value) || Math.abs(value - percent) >= Math.abs(current - percent)) {
            throw new Error('The controller did not confirm the requested spindle override step.');
          }
        }
      } finally { c.overriding = false; }
      return;
    }
    if (action === 'stop-job') {
      if (!c.job.active()) throw new Error('There is no active program.');
      c.job.stop();
      return;
    }
    if (c.job.active()) {
      if (action === 'pause-job' || action === 'hold') return c.job.pause();
      if (action === 'resume-job' || action === 'resume') return c.job.resume();
      throw new Error('Pause, resume or stop the running program before sending other commands.');
    }
    if (action === 'hold' || action === 'cancel-jog') {
      write(c, action === 'hold' ? '!' : Buffer.from([0x85]));
      return;
    }
    const live = snapshot();
    if (action === 'resume') {
      if (live.state !== 'Hold') throw new Error('Resume requires a live Hold state.');
      write(c, '~');
      return;
    }
    if (c.fault || live.state === 'Waiting for status') throw new Error('Wait for a live controller status.');
    if (live.busy) throw new Error('Wait for the current CNC command to finish.');
    if (action === 'review-recovery' || action === 'run-recovery') {
      const record = recoveryInfo();
      if (!record) throw new Error('There is no verified recovery checkpoint.');
      const workspace = verifiedWorkspace(live, record.workSystem);
      if (c.path !== record.path || c.firmware !== record.firmware || c.driver !== record.driver ||
          c.token === record.connectionToken && live.homeId <= record.homeId) {
        throw new Error('Reconnect to the recorded controller and home it after the interruption.');
      }
      const offset = Object.fromEntries(AXES.map((axis) => [axis, live.machine[axis] - live.work[axis]]));
      if (!close(offset, record.offset, .02)) throw new Error('The work offset changed since recording this checkpoint.');
      if (action === 'run-recovery') {
        if (!review || review.token !== request.token || now() - review.at > 90000 ||
            record !== review.record || !sameWorkspace(workspace, review.workspace) ||
            typeof request.key !== 'string' || request.key.length > 80) {
          throw new Error('The recovery setup changed. Review it again before starting.');
        }
        const approved = review;
        review = null;
        c.recovery = { ...record, connectionToken: c.token, homeId: live.homeId };
        c.job.start(approved.blocks, request.key, { ...sender, buffer: c.receiveCapacity || c.report.buffer,
          fromLine: record.checkpoint.line });
        return;
      }
      review = null;
      if (typeof request.text !== 'string' || request.text.length > 10_000_000 ||
          digest(request.text) !== record.fingerprint) throw new Error(`Open the original ${record.file} before recovering.`);
      const blocks = prepareJob(request.text, record.workSystem);
      const { parseGcode } = await import('../src/gcodePreview.js');
      const original = parseGcode(request.text, { start: record.start });
      const { candidates } = findCheckpoints(blocks, original, record.clearance);
      const checkpoint = candidates.get(record.checkpoint.line);
      if (!checkpoint || !close(checkpoint.point, record.checkpoint.point, .0001) ||
          checkpoint.lastCut !== record.checkpoint.lastCut) throw new Error('The recorded checkpoint could not be verified against this file.');
      for (const move of original.moves) if (move.line > checkpoint.line) {
        enforceTravel(move.to, workspace.limits, workspace.workSystem, move.line);
      }
      const resumed = restartBlocks(record.workSystem, checkpoint, workspace.work, blocks, workspace.limits)
        .map((block) => ({ ...block, checkpoint: candidates.get(block.line) }));
      const capacity = c.receiveCapacity || c.report?.buffer;
      if (capacity && resumed.some((block) => block.text.length + 1 > capacity)) {
        throw new Error('A recovery block exceeds the controller receive buffer.');
      }
      if (c !== connection || !sameWorkspace(verifiedWorkspace(snapshot(), record.workSystem), workspace)) {
        throw new Error('The machine moved. Review the recovery again.');
      }
      review = { token: randomUUID(), workspace, record, blocks: resumed, at: now() };
      return { token: review.token, workSystem: record.workSystem, start: record.start, checkpoint: record.checkpoint,
        approachZ: workspace.work.z, remaining: resumed.filter(({ line }) => line).length };
    }
    if (['start-job', 'check-job', 'start-macro', 'start-reviewed-program', 'start-optical-job'].includes(action)) {
      const optical = action === 'start-optical-job';
      const reviewed = action === 'start-reviewed-program' || optical;
      const workSystem = live.workSystem;
      if (live.state !== 'Idle' || !validWorkSystem(workSystem) || !live.work || positionUnverified) {
        throw new Error('Start requires an idle controller and a live, verified work position.');
      }
      if (action === 'start-macro' && workSystem !== 'G54') {
        throw new Error('This operation requires G54. Select it in CNC → Machine and verify its work zero.');
      }
      if (request.workSystem && workSystem !== request.workSystem) throw new Error('The active work offset changed. Review the job again.');
      if (typeof request.key !== 'string' || request.key.length > 80) throw new Error('Load a G-code program first.');
      if (optical) {
        const { frame, spindle } = request;
        const minimum = Math.max(1, Number(c.settings.get('31') ?? 0));
        const maximum = Number(c.settings.get('30'));
        const spindleCodes = typeof request.text === 'string' ? [...request.text.matchAll(/^M3 S(\d+)$/gm)] : [];
        if (!frame || frame.workSystem !== workSystem || !live.machine ||
            frame.homeId !== live.homeId || frame.connectionId !== live.connectionId ||
            AXES.some((axis) => !Number.isFinite(frame.offset?.[axis]) ||
              Math.abs(live.machine[axis] - live.work[axis] - frame.offset[axis]) > .005)) {
          throw new Error('The homing or work offset changed. Align and preview the optical program again.');
        }
        if (Number(c.settings.get('32')) === 1 || !Number.isFinite(maximum) ||
            !Number.isInteger(spindle) || spindle < minimum || spindle > maximum ||
            spindleCodes.length !== 1 || Number(spindleCodes[0][1]) !== spindle) {
          throw new Error(Number.isFinite(maximum)
            ? `Use milling mode and set the optical job spindle between ${minimum} and ${maximum} RPM.`
            : 'The controller has not reported its milling spindle range. Read its settings.');
        }
        request = { ...request, workspace: verifiedWorkspace(live, workSystem), setup: {
          id: frame.connectionId, ...frame.offset, workSystem, clearance: request.clearance,
        } };
      }
      if (reviewed && !sameWorkspace(verifiedWorkspace(live, workSystem), request.workspace)) throw new Error('The reviewed CNC setup changed.');
      if (action === 'start-macro' && !live.homed) throw new Error('Home the connected machine before running a macro.');
      if (action === 'start-macro' && (typeof request.text !== 'string' || request.text.length > 8000)) {
        throw new Error('Enter a G-code macro of up to 8,000 characters.');
      }
      function verifySetup(state) {
        if (request.confirmedFrame) {
          const { id, homeId, offset } = request.confirmedFrame;
          if (state.connectionId !== id || state.homeId !== homeId || !state.machine || !state.work ||
              AXES.some((axis) => !Number.isFinite(offset?.[axis]) ||
                Math.abs(state.machine[axis] - state.work[axis] - offset[axis]) > .005)) {
            throw new Error('The confirmed work zero or homing changed. Preview the job from the live position again.');
          }
        }
        if (!request.setup) return;
        const { id, x, y, z, clearance } = request.setup;
        if (state.connectionId !== id || state.workSystem !== (request.setup.workSystem ?? 'G54') ||
            !state.machine || !state.work || ![x, y, clearance].every(Number.isFinite) ||
            (z !== undefined && (!Number.isFinite(z) || Math.abs(state.machine.z - state.work.z - z) > .005)) ||
            Math.abs(state.machine.x - state.work.x - x) > .005 || Math.abs(state.machine.y - state.work.y - y) > .005) {
          throw new Error(`The controller or the verified ${request.setup.workSystem ?? 'G54'} setup changed.`);
        }
        if (state.work.z + .0005 < clearance) throw new Error(`Retract to at least Z ${clearance} mm before starting this operation.`);
      }
      verifySetup(live);
      if (!request.start || AXES.some((axis) => !Number.isFinite(request.start[axis]) ||
          Math.abs(request.start[axis] - live.work[axis]) > .05)) throw new Error('The confirmed start position changed. Review it before starting.');
      const keepWorkSystem = Boolean(request.setup);
      const checked = reviewed ? await checkReviewedProgram(request.text, request.workspace, request.stationary, keepWorkSystem) : null;
      const blocks = checked?.blocks ?? prepareJob(request.text, workSystem, { keepWorkSystem });
      const capacity = c.receiveCapacity || c.report.buffer;
      if (capacity && blocks.some((block) => block.text.length + 1 > capacity)) {
        throw new Error('A G-code block exceeds the controller’s reported receive buffer.');
      }
      const { parseGcode } = await import('../src/gcodePreview.js');
      let parsed;
      try { parsed = reviewed ? checked.program : parseGcode(request.text, { start: live.work }); }
      catch (error) {
        if (action !== 'start-macro' || error.message !== 'The file has no XYZ moves to preview.') throw error;
      }
      if (live.softLimits !== null && blocks.some(({ text }) => /G0*49(?:\.0+)?(?![\d.])/.test(text))) {
        c.toolLength = null;
        await send(c, '$#');
        if (c.toolLength == null || Math.abs(c.toolLength) > .00001) {
          throw new Error('The file cancels tool length with G49. Verify that the controller reports zero tool length offset before running it.');
        }
      }
      const current = snapshot();
      if (c !== connection || c.job.active() || current.state !== 'Idle' || current.busy ||
          current.positionUnverified || current.workSystem !== workSystem || !current.work ||
          AXES.some((axis) => Math.abs(current.work[axis] - live.work[axis]) > .05)) {
        throw new Error('The active machine position changed. Review it before starting.');
      }
      if (AXES.some((axis) => live.machine && (!current.machine ||
          Math.abs(current.machine[axis] - live.machine[axis]) > .05))) {
        throw new Error('The machine coordinates changed. Review the work offset before starting.');
      }
      if (action === 'start-macro' && (!current.homed || current.homeId !== live.homeId)) {
        throw new Error('Homing changed. Review the macro before starting.');
      }
      if (reviewed && !sameWorkspace(verifiedWorkspace(current, workSystem), request.workspace)) throw new Error('The reviewed CNC setup changed.');
      if (action === 'start-macro' && parsed?.moves.some(({ to }) => AXES.some((axis) => {
        const range = current.workArea?.[axis];
        return !range || to[axis] < range.min || to[axis] > range.max;
      }))) throw new Error('A macro move is outside the verified XYZ travel range.');
      if (current.softLimits && !AXES.every((axis) => current.workArea?.[axis])) {
        throw new Error('Home the machine in Citadela and wait for its verified XYZ travel before checking or running this job.');
      }
      if (current.workArea) for (const { line, to } of parsed?.moves ?? []) {
        enforceTravel(to, current.workArea, workSystem, line);
      }
      verifySetup(current);
      if (action === 'check-job') {
        return { workSystem, softLimits: current.softLimits,
          checkedTravel: Boolean(AXES.every((axis) => current.workArea?.[axis])),
          blocks: blocks.length - 2 };
      }
      let stream = blocks, recoveryNotice = '';
      c.recovery = null;
      review = null;
      if (action === 'start-job' && !request.setup && request.recovery && Number(c.settings.get('32')) !== 1) {
        const clearance = request.recovery.clearance;
        if (!Number.isFinite(clearance) || Math.abs(clearance) > 2000) throw new Error('Enter a valid recovery clearance Z.');
        if (current.homed && current.machine) {
          const { candidates, reason } = findCheckpoints(blocks, parsed, clearance);
          recoveryNotice = reason;
          if (candidates.size) {
            c.recovery = { version: 1, fingerprint: digest(request.text), clearance,
              file: String(request.recovery.file || 'program.nc').slice(0, 120), start: current.work,
              path: c.path, driver: c.driver, firmware: c.firmware, workSystem, connectionToken: c.token, homeId: current.homeId,
              offset: Object.fromEntries(AXES.map((axis) => [axis, current.machine[axis] - current.work[axis]])) };
            stream = blocks.map((block) => ({ ...block, checkpoint: candidates.get(block.line) }));
          }
        } else recoveryNotice = 'Home before starting to record recovery checkpoints.';
      }
      if (recoveryInfo()) saveRecovery(null);
      c.job.start(stream, request.key, { ...sender, buffer: capacity, recoveryNotice });
      return;
    }
    if (action === 'wifi') {
      if (!live.wifi || live.state !== 'Idle') throw new Error('Connect an idle Wi-Fi-capable grblHAL controller by USB.');
      const { ssid, password } = request;
      const safe = (value) => typeof value === 'string' && /^[\x20-\x7e]*$/.test(value) &&
        value === value.trim() && !/[?!~();]/.test(value);
      if (!safe(ssid) || !ssid.length || ssid.length > 32 || !safe(password) ||
          (password.length && (password.length < 8 || password.length > 32))) {
        throw new Error('Use a 1–32 character SSID and either an empty or 8–32 character password. Use the controller web interface for credentials with reserved serial characters.');
      }
      c.configuringWifi = true;
      publish();
      try {
        await send(c, `$74=${ssid}`, { privateSetting: true });
        await send(c, `$75=${password}`, { privateSetting: true });
        await send(c, '$73=1');
        const services = Number(c.settings.get('70'));
        if (!(services & 1)) await send(c, `$70=${services | 1}`);
        c.needsSync = true;
        write(c, '?');
      } finally { c.configuringWifi = false; publish(); }
      return;
    }
    if (action === 'home') {
      if (!['Idle', 'Alarm'].includes(live.state)) throw new Error('Homing requires Idle or Alarm state.');
      c.offset = null;
      invalidateHome(c);
      await send(c, '$H', { timeout: 240_000, motion: true });
      if (connection === c) write(c, '?');
      return;
    }
    if (action === 'console') {
      const line = typeof request.line === 'string' ? request.line.trim() : '';
      if (!/^[\x20-\x7e]{1,79}$/.test(line)) throw new Error('Enter one command of up to 79 printable characters.');
      if (/^\$(?:74|75|76|77|330|331)\s*=/i.test(line)) throw new Error('Use Sender Options to write Wi-Fi credentials.');
      if (!['Idle', 'Alarm', 'Check'].includes(live.state)) throw new Error('The controller is moving or paused. Use the dedicated motion controls.');
      if (line.toUpperCase() === '$H') return command('home');
      const readOnly = /^\$(?:\$|G|#|I|N|\d+)?$/i.test(line);
      if (!readOnly) {
        c.offset = null;
        c.workSystem = null;
        if (/^\$\d+=|^\$RST/i.test(line)) { invalidateHome(c); c.settings.clear(); c.scale = null; }
        c.needsSync = true;
      }
      return send(c, line, { timeout: readOnly ? 10_000 : 60_000, motion: !readOnly });
    }
    if (action === 'read-settings' && ['Idle', 'Alarm'].includes(live.state)) {
      c.settings.clear();
      return send(c, '$$');
    }
    if (live.state !== 'Idle') throw new Error('Wait for the controller to report Idle.');
    if (action === 'work-system') {
      if (!validWorkSystem(request.workSystem)) throw new Error('Select a work offset from G54 to G59.');
      if (live.workSystem === request.workSystem) return;
      c.offset = null;
      c.workSystem = null;
      c.needsSync = true;
      await send(c, request.workSystem, { motion: true });
      if (connection === c) write(c, '?');
      return;
    }
    if (['tool-probe', 'surface-scan', 'position-preset', 'optical-step'].includes(action)) {
      if (c.overriding) throw new Error('Wait for the spindle override to finish.');
      return controlledMotion(c, action, request, live);
    }
    if (action === 'spindle') {
      if (request.mode === 'off') return send(c, 'M5', { motion: true });
      const maximum = Number(c.settings.get('30'));
      const minimum = Math.max(1, Number(c.settings.get('31') ?? 0));
      if (!['cw', 'ccw'].includes(request.mode) || !Number.isInteger(request.rpm) || request.rpm < minimum || request.rpm > maximum ||
          !Number.isFinite(maximum) || Number(c.settings.get('32')) === 1) {
        throw new Error('Select a speed within the controller’s spindle RPM range. Manual spindle start requires milling mode.');
      }
      return send(c, `${request.mode === 'cw' ? 'M3' : 'M4'} S${request.rpm}`, { motion: true });
    }
    if (action === 'jog') {
      if (live.positionUnverified || (live.softLimits !== null && (!live.homed || !live.work || !live.workArea))) {
        throw new Error('Home the machine in Citadela to establish its safe jogging bounds.');
      }
      if (request.mode === 'work') {
        if (!validWorkSystem(live.workSystem) || !live.work) throw new Error('Workspace jogging requires a live work position.');
        if (!Number.isFinite(request.minimumZ) || live.work.z + .0005 < request.minimumZ) {
          throw new Error('Raise the cutter to the configured jog clearance first.');
        }
      }
      const line = jogCommand(request, c.settings);
      if (live.workArea && live.work) {
        const target = request.mode === 'work' ? { x: fmt(request.x), y: fmt(request.y) }
          : { [request.axis]: live.work[request.axis] + fmt(request.distance) };
        if (Object.keys(target).some((axis) => !live.workArea[axis])) throw new Error('Firmware travel is missing for the selected jog axis.');
        enforceTravel(target, live.workArea, live.workSystem);
      }
      return send(c, line, { motion: true });
    }
    if (action === 'zero') {
      if (!['xyz', ...AXES].includes(request.axes) || !validWorkSystem(live.workSystem) || !live.work) {
        throw new Error('Zeroing requires a live work position and a valid axis selection.');
      }
      c.offset = null;
      const axes = [...request.axes.toUpperCase()].map((axis) => `${axis}0`).join(' ');
      return send(c, `G10 L20 P${Number(live.workSystem.slice(1)) - 53} ${axes}`, { motion: true });
    }
    if (action === 'tool-touch-off') {
      const { id, machineZ, height } = request;
      const workSystem = request.workSystem ?? 'G54';
      if (!validWorkSystem(workSystem) || live.connectionId !== id || live.workSystem !== workSystem || !live.work || !live.machine ||
          live.spindle > 0 || positionUnverified || !Number.isFinite(machineZ) || Math.abs(machineZ - live.machine.z) > .005) {
        throw new Error(`Refresh the verified ${workSystem} position before setting the new tool’s Z reference.`);
      }
      if (!Number.isFinite(height) || height < 0 || height > 100) throw new Error('Enter a touch-off height from 0 to 100 mm.');
      c.offset = null;
      await send(c, `G21 G10 L20 P${Number(workSystem.slice(1)) - 53} Z${fmt(height)}`, { motion: true });
      if (connection === c) write(c, '?');
      return;
    }
    if (action === 'setting') {
      const { id, value } = request;
      if (!c.settings.has(id) || typeof value !== 'string' || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value) ||
          value.length > 22 || !Number.isFinite(Number(value))) throw new Error('Choose a reported setting and a numeric value.');
      await send(c, `$${id}=${value}`, { motion: true });
      if (/^(?:[234]|2[0-7]|1[023][0-2]|18[0-9])$/.test(id)) invalidateHome(c);
      if (id === '13') { c.scale = Number(value) ? 25.4 : 1; c.offset = null; }
      c.settings.set(id, value);
      publish();
      return;
    }
    throw new Error('Unknown CNC operation.');
  }

  return { command, disconnect, runAiMotion, checkReviewedProgram, isSending: () => Boolean(connection?.job.active() || connection?.operation) };
}

module.exports = { createCncController, statusReport, jogCommand };
