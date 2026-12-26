'use strict';

const { motionLine, verifiedWorkspace, sameWorkspace } = require('./cncAiMotion.cjs');
const axes = ['x', 'y', 'z'];
const mm = (value) => Number(value.toFixed(3));
const tolerance = .005;
const fixture = (live) => Object.fromEntries(axes.map((axis) => [axis, live.machine[axis] - live.work[axis]]));
const near = (a, b) => Math.abs(a - b) <= tolerance;

function number(value, min, max, label) {
  if (!Number.isFinite(value) || value < min || value > max) throw new Error(`${label} must be ${min}–${max} mm${label.endsWith('feed') ? '/min' : ''}.`);
  return mm(value);
}

function verifyTarget(live, target, required = false) {
  for (const [axis, value] of Object.entries(target)) {
    const limits = live.workArea?.[axis];
    if (!limits && required) throw new Error('Home the machine and verify its XYZ travel settings first.');
    if (limits && (value < limits.min - .0005 || value > limits.max + .0005)) {
      throw new Error(`${axis.toUpperCase()} ${value} mm is outside the homed travel range.`);
    }
  }
}

function scanGrid(request) {
  const { xMin, xMax, yMin, yMax } = Object.fromEntries(['xMin', 'xMax', 'yMin', 'yMax']
    .map((key) => [key, number(request[key], -100_000, 100_000, key)]));
  const spacing = number(request.spacing, .1, 2000, 'Sample spacing');
  const nx = Math.ceil(mm(xMax - xMin) / spacing) + 1;
  const ny = Math.ceil(mm(yMax - yMin) / spacing) + 1;
  if (nx < 2 || ny < 2) throw new Error('Enter increasing X and Y bounds for the scan.');
  if (nx * ny > 1600) throw new Error('Increase sample spacing to keep the scan at 1,600 points or fewer.');
  const points = [];
  for (let row = 0; row < ny; row += 1) {
    for (let i = 0; i < nx; i += 1) {
      const col = row % 2 ? nx - i - 1 : i;
      points.push({ row, col, x: mm(xMin + (xMax - xMin) * col / (nx - 1)), y: mm(yMin + (yMax - yMin) * row / (ny - 1)) });
    }
  }
  return { nx, ny, points };
}

async function runCncMotion(action, request, live, io) {
  const offsets = fixture(live);
  const { workSystem } = live;
  function verifyFrame(current, withZ = true) {
    const currentOffsets = fixture(current);
    if (current.connectionId !== live.connectionId || current.workSystem !== workSystem || (withZ ? axes : axes.slice(0, 2))
      .some((axis) => !near(currentOffsets[axis], offsets[axis]))) throw new Error(`The active ${workSystem} setup changed.`);
  }
  async function move(target, feed) {
    const current = io.current();
    const distance = Math.hypot(...Object.keys(target).map((axis) => target[axis] - current.work[axis]));
    await io.send(motionLine(target, feed, workSystem), 7000);
    const moved = await io.wait((state) => Object.keys(target).every((axis) => near(target[axis], state.work[axis])),
      distance / feed * 90_000 + 8000);
    verifyFrame(moved);
    return moved;
  }
  if (action === 'optical-step') {
    const scanZ = number(request.z, -100_000, 100_000, 'Camera work Z');
    const feed = number(request.feed, 1, 1500, 'Camera travel feed');
    const target = Object.fromEntries(axes.slice(0, 2).map((axis) => [
      axis, number(request.target?.[axis], -100_000, 100_000, axis.toUpperCase()),
    ]));
    const current = await io.wait();
    verifyFrame(current);
    const expected = request.frame;
    if (!current.homed || current.homeId !== expected?.homeId || current.connectionId !== expected?.connectionId ||
        workSystem !== expected?.workSystem ||
        axes.some((axis) => !Number.isFinite(expected.offset?.[axis]) || !near(offsets[axis], expected.offset[axis]))) {
      throw new Error('Refresh the optical alignment after homing or changing the work offset.');
    }
    if (current.spindle !== 0 || current.probeTriggered || Math.abs(current.work.z - scanZ) > .02) {
      throw new Error('Optical motion requires the spindle stopped, the probe released, and the camera at the confirmed scan Z.');
    }
    verifyTarget(current, { ...target, z: scanZ }, true);
    if (axes.slice(0, 2).every((axis) => near(target[axis], current.work[axis]))) return current.work;
    const duration = Math.hypot(target.x - current.work.x, target.y - current.work.y) / feed * 90_000 + 8000;
    const machineTarget = { x: mm(target.x + offsets.x), y: mm(target.y + offsets.y) };
    await io.send(`$J=G21 G90 G53 X${machineTarget.x} Y${machineTarget.y} F${feed}`, 7000);
    const arrived = await io.wait((state) => near(state.work.x, target.x) && near(state.work.y, target.y), duration);
    verifyFrame(arrived);
    if (arrived.spindle !== 0 || Math.abs(arrived.work.z - scanZ) > .02) throw new Error('The spindle or camera height changed during the scan.');
    return arrived.work;
  }
  if (action === 'ai-motion') {
    let current = await io.wait();
    if (!sameWorkspace(request.workspace, verifiedWorkspace({ ...current, busy: false }, workSystem))) {
      throw new Error('The machine position or homed workspace changed. Generate a new plan.');
    }
    for (const { target, feed } of request.moves) {
      if (!current.homed || current.homeId !== live.homeId || current.spindle !== 0 || current.probeTriggered) {
        throw new Error('Verified homing, spindle or probe state changed during AI motion.');
      }
      verifyTarget(current, target, true);
      current = await move(target, feed);
    }
    return current.work;
  }
  const fast = number(request.fast, 1, 5000, 'Travel feed');
  const safe = number(request.safe, -100_000, 100_000, 'Safe Z');
  async function probe(target, feed, search = true) {
    const current = await io.wait();
    verifyFrame(current);
    if (current.probeTriggered) throw new Error('The probe input is already triggered. Check the probe and refresh status.');
    if (target >= current.work.z - .0005) throw new Error('The probe target must be below the current work Z.');
    const distance = current.work.z - target;
    const hit = await io.send(`G21 G90 ${workSystem} G94 G38.${search ? 2 : 3} Z${target} F${feed}`, distance / feed * 90_000 + 8000);
    if (!hit || hit.success !== search) throw new Error(search ? 'The controller did not report a successful probe contact.'
      : 'The probe touched the surface above Safe Z. Raise Safe Z and check clearance.');
    if (!near(hit.x, current.machine.x) || !near(hit.y, current.machine.y) ||
        hit.z > current.machine.z + tolerance || hit.z < target + offsets.z - tolerance) {
      throw new Error('The probe report is outside the commanded Z travel.');
    }
    const stopped = await io.wait((state) => search ? near(state.machine.z, hit.z) : near(state.work.z, target));
    verifyFrame(stopped);
    return { hit, stopped };
  }

  if (action === 'position-preset') {
    if (live.spindle > 0) throw new Error('Stop the spindle before moving to a position preset.');
    const xyz = Object.fromEntries(axes.map((axis) => [axis, number(request.target?.[axis], -100_000, 100_000, axis.toUpperCase())]));
    const zFeed = number(request.feed, 1, 5000, 'Z feed');
    if (safe < xyz.z) throw new Error('Travel clearance must be at or above the target Z.');
    const traverseZ = Math.max(safe, mm(live.work.z));
    verifyTarget(live, { ...xyz, z: traverseZ }, true);
    verifyTarget(live, xyz, true);
    await move({ z: traverseZ }, fast);
    await move({ x: xyz.x, y: xyz.y }, fast);
    return move({ z: xyz.z }, zFeed);
  }

  const feed = number(request.feed, 1, 500, 'Probe feed');
  const thickness = number(request.thickness, 0, 100, 'Probe plate thickness');
  if (live.probeTriggered) throw new Error('The probe input is already triggered. Check the probe and refresh status.');
  if (live.spindle > 0) throw new Error('Stop the spindle before probing.');
  const limit = number(request.limit, -100_000, 100_000, 'Lowest probe Z');
  if (action === 'tool-probe') {
    const clearance = number(request.clearance, -100_000, 100_000, 'Next operation clearance');
    if (live.connectionId !== request.id || workSystem !== (request.workSystem ?? 'G54') ||
        !near(offsets.x, request.x) || !near(offsets.y, request.y)) {
      throw new Error(`The controller or the verified ${workSystem} XY setup changed.`);
    }
    if (safe < clearance || safe <= thickness + .01) throw new Error('Retract Z must clear the plate and be at or above the next operation clearance.');
    const distance = live.work.z - limit;
    if (distance < .001 || distance > 100) throw new Error('Choose a downward probe travel of 0.001–100 mm.');
    verifyTarget(live, { z: limit });
    await io.send('M5', 7000);
    const { hit, stopped } = await probe(limit, feed);
    const touchHeight = mm(thickness + stopped.machine.z - hit.z);
    const retractMachine = mm(hit.z - thickness + safe);
    verifyTarget(live, { z: mm(retractMachine - offsets.z) });
    await io.setWorkZ(touchHeight);
    const referenced = await io.wait((state) => near(state.work.z, touchHeight) && near(state.machine.z, stopped.machine.z));
    verifyFrame(referenced, false);
    offsets.z = referenced.machine.z - referenced.work.z;
    const raised = await move({ z: safe }, fast);
    if (raised.probeTriggered) throw new Error('The probe input stayed triggered after retracting.');
    return { offset: raised.machine.z - raised.work.z, retractZ: raised.work.z };
  }

  const grid = scanGrid(request);
  if (safe <= limit) throw new Error('Safe Z must be above the lowest probe Z.');
  verifyTarget(live, { z: limit }, true);
  for (const { x, y } of grid.points) verifyTarget(live, { x, y, z: safe }, true);
  await io.send('M5', 7000);
  const measured = [];
  if (live.work.z > safe + tolerance) await probe(safe, fast, false);
  else await move({ z: safe }, fast);
  for (const { row, col, x, y } of grid.points) {
    await move({ x, y }, fast);
    const { hit } = await probe(limit, feed);
    const raised = await move({ z: safe }, fast);
    if (raised.probeTriggered) throw new Error('The probe input stayed triggered after retracting.');
    const point = { row, col, x, y, z: mm(hit.z - offsets.z - thickness) };
    measured.push(point);
    io.sample({ nx: grid.nx, ny: grid.ny, point, completed: measured.length, total: grid.points.length });
  }
  return { nx: grid.nx, ny: grid.ny, points: measured };
}

module.exports = { runCncMotion, scanGrid };
