'use strict';

const { createHash } = require('node:crypto');
const fs = require('node:fs');
const axes = ['x', 'y', 'z'];
const digest = (text) => createHash('sha256').update(text).digest('hex');
const close = (a, b, tolerance = .025) => axes.every((axis) => Number.isFinite(a?.[axis]) &&
  Number.isFinite(b?.[axis]) && Math.abs(a[axis] - b[axis]) <= tolerance);

function findCheckpoints(blocks, program, clearance) {
  const candidates = new Map(), lastMoves = new Map();
  for (const move of program?.moves ?? []) lastMoves.set(move.line, move);
  let feed = 0, speed = 0, spindle = 5, coolant = new Set(), lastCut = 0, lastCutCommand = '', lastSavedCut = 0;
  let motion = 0;
  for (const block of blocks) {
    if (!block.line) continue;
    const words = [...block.text.matchAll(/([A-Z])([+-]?(?:\d+(?:\.\d*)?|\.\d+))/g)]
      .map(([, address, number]) => [address, Number(number)]);
    const codes = words.filter(([address]) => address === 'G').map(([, value]) => value);
    if (words.some(([address, value]) => address === 'T' || address === 'M' && [0, 1].includes(value) ||
        address === 'G' && [20, 91].includes(value))) {
      return { candidates: new Map(), reason: 'Recovery supports absolute millimetre jobs without tool selections or programmed stops.' };
    }
    for (const [address, value] of words) {
      if (address === 'F') feed = value;
      if (address === 'S') speed = value;
      if (address === 'G' && [0, 1, 2, 3, 80].includes(value)) motion = value;
      if (address !== 'M') continue;
      if ([2, 30].includes(value)) { spindle = 5; coolant.clear(); }
      if ([3, 4, 5].includes(value)) spindle = value;
      if ([7, 8].includes(value)) coolant.add(value);
      if (value === 9) coolant.clear();
    }
    const move = lastMoves.get(block.line);
    if (!move) continue;
    if (!move.rapid && !move.dwell && spindle !== 5 && speed > 0) {
      lastCut = block.line;
      lastCutCommand = block.text.replace(/^N[0-9]+/, '');
    }
    const pureRetract = move.rapid && motion === 0 && !codes.includes(4) &&
      words.some(([address]) => address === 'Z') && !words.some(([address]) => ['X', 'Y', 'M'].includes(address)) &&
      move.to.z > move.from.z + .001 && move.to.z >= clearance;
    if (!pureRetract || !lastCut || lastSavedCut === lastCut) continue;
    candidates.set(block.line, { line: block.line, lastCut, lastCutCommand, point: move.to, feed, speed, spindle, coolant: [...coolant] });
    lastSavedCut = lastCut;
  }
  return { candidates, reason: candidates.size ? '' : 'No cutting pass ends in a vertical rapid at or above the recovery clearance.' };
}

function restartBlocks(workSystem, checkpoint, current, blocks, limits) {
  const point = checkpoint.point;
  const fits = (value) => axes.every((axis) => value[axis] >= limits[axis].min && value[axis] <= limits[axis].max);
  if (!fits(current) || !fits({ ...point, z: current.z }) || !fits(point) || current.z < point.z - .001) {
    throw new Error('Jog Z to at least the checkpoint height within verified machine travel before reviewing recovery.');
  }
  const format = (n) => Number(n.toFixed(5));
  const setup = ['M5M9', `G21G90G17G94G91.1${workSystem}G0`,
    `G0X${format(point.x)}Y${format(point.y)}`, `G0Z${format(point.z)}`];
  if (checkpoint.feed > 0) setup.push(`F${format(checkpoint.feed)}`);
  if (checkpoint.spindle !== 5) setup.push(`M${checkpoint.spindle}S${format(checkpoint.speed)}`);
  for (const coolant of checkpoint.coolant) setup.push(`M${coolant}`);
  const remaining = blocks.filter(({ line }) => line > checkpoint.line);
  if (!remaining.length) throw new Error('No commands remain after this checkpoint.');
  return [...setup.map((text) => ({ line: 0, text })), ...remaining, { line: 0, text: 'M5M9' }];
}

function recoveryJournal(file) {
  return {
    load() {
      try {
        const name = file();
        if (fs.statSync(name).size > 16000) return null;
        const entry = JSON.parse(fs.readFileSync(name, 'utf8'));
        return entry?.version === 1 && /^[a-f0-9]{64}$/.test(entry.fingerprint) &&
          Number.isInteger(entry.checkpoint?.line) && entry.checkpoint.line > 0 ? entry : null;
      } catch { return null; }
    },
    save(entry) {
      const name = file();
      if (!entry) {
        try { fs.unlinkSync(name); } catch (error) { if (error.code !== 'ENOENT') throw error; }
        return;
      }
      const temporary = name + '.tmp';
      fs.writeFileSync(temporary, JSON.stringify(entry), { encoding: 'utf8', flush: true });
      fs.renameSync(temporary, name);
    },
  };
}

module.exports = { axes, close, digest, findCheckpoints, recoveryJournal, restartBlocks };
