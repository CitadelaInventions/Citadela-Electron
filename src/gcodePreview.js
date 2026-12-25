const TAU = Math.PI * 2;
const AXES = ['x', 'y', 'z'];
const MAX_MOVES = 250_000;
const word = /([A-Z])\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+))/gy;

function centeredArc(from, to, words, scale, clockwise, absoluteCenter, offset) {
  const sweepFor = (x, y) => {
    const start = Math.atan2(from.y - y, from.x - x);
    const finish = Math.atan2(to.y - y, to.x - x);
    const magnitude = ((clockwise ? start - finish : finish - start) + TAU) % TAU || TAU;
    return { x, y, start, sweep: clockwise ? -magnitude : magnitude };
  };
  if (!words.has('R')) {
    if (!words.has('I') && !words.has('J')) throw new Error('an arc needs I/J or R');
    const center = (name, axis) => words.has(name)
      ? words.get(name) * scale + (absoluteCenter ? offset[axis] : from[axis]) : from[axis];
    return sweepFor(center('I', 'x'), center('J', 'y'));
  }
  if (words.has('I') || words.has('J')) throw new Error('choose either R or I/J for an arc');
  const radius = Math.abs(words.get('R') * scale);
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const chord = Math.hypot(dx, dy);
  if (chord < 1e-8 || chord > radius * 2 + 0.0001) throw new Error('arc radius cannot reach its endpoint');
  const rise = Math.sqrt(Math.max(0, radius ** 2 - (chord / 2) ** 2));
  const midX = (from.x + to.x) / 2;
  const midY = (from.y + to.y) / 2;
  const first = sweepFor(midX - dy * rise / chord, midY + dx * rise / chord);
  const second = sweepFor(midX + dy * rise / chord, midY - dx * rise / chord);
  return (Math.abs(first.sweep) <= Math.abs(second.sweep)) === (words.get('R') >= 0) ? first : second;
}

/** Preview a single XYZ job in one work coordinate system. Positions are millimetres. */
export function parseGcode(text, { start = { x: 0, y: 0, z: 0 }, rapidFeed = 800 } = {}) {
  if (typeof text !== 'string' || text.length > 10_000_000) throw new Error('Choose a G-code file up to 10 MB.');
  if (!AXES.every((axis) => Number.isFinite(start[axis])) || !(rapidFeed > 0)) throw new Error('Enter a valid starting position and rapid feed.');
  let position = { ...start };
  let scale = 1;
  let relative = false;
  let absoluteCenter = false;
  let motion = 0;
  let feed = 0;
  let workSystem = null;
  const offset = { x: 0, y: 0, z: 0 };
  const moves = [];
  let seconds = 0;
  let cutCount = 0;
  function addMove(to, rapid, line, dwell = 0) {
    const distance = Math.hypot(to.x - position.x, to.y - position.y, to.z - position.z);
    if (!distance && !dwell) return;
    if (!rapid && !dwell && feed <= 0) throw new Error('cutting motion needs a positive feed rate');
    if (moves.length >= MAX_MOVES) throw new Error('too many moves for one preview');
    const duration = dwell || distance * 60 / (rapid ? rapidFeed : feed);
    if (!Number.isFinite(duration) || !AXES.every((axis) => Math.abs(to[axis]) <= 100_000)) throw new Error('coordinates or timing are out of range');
    moves.push({ from: position, to, rapid, line, dwell: Boolean(dwell), startTime: seconds, endTime: seconds + duration });
    if (!rapid && distance) cutCount += 1;
    position = to;
    seconds += duration;
  }
  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.split(';', 1)[0].replace(/\([^()]*\)/g, '').trim().toUpperCase();
    if (!line || line === '%') continue;
    try {
      const words = new Map();
      const codes = [];
      const mCodes = [];
      word.lastIndex = 0;
      while (word.lastIndex < line.length) {
        while (/\s/.test(line[word.lastIndex] ?? '')) word.lastIndex += 1;
        const match = word.exec(line);
        if (!match) throw new Error('unrecognized G-code text');
        const [, address, number] = match;
        const value = Number(number);
        if (!Number.isFinite(value)) throw new Error('invalid number');
        if (address === 'G') codes.push(value);
        else if (address === 'M') mCodes.push(value);
        else if ('XYZIJRFSPNT'.includes(address) && !words.has(address)) words.set(address, value);
        else throw new Error(`unsupported or repeated ${address} word`);
      }
      let action = null;
      let lineMotion = false;
      for (const code of codes) {
        switch (code) {
          case 0: case 1: case 2: case 3: motion = code; lineMotion = true; break;
          case 4: case 92: if (action !== null) throw new Error('multiple nonmodal commands'); action = code; break;
          case 20: scale = 25.4; break;
          case 21: scale = 1; break;
          case 90: relative = false; break;
          case 91: relative = true; break;
          case 90.1: absoluteCenter = true; break;
          case 91.1: absoluteCenter = false; break;
          case 80: motion = null; break;
          case 54: case 55: case 56: case 57: case 58: case 59:
            if (workSystem && workSystem !== `G${code}`) throw new Error('use one work coordinate system per file');
            workSystem = `G${code}`;
            break;
          case 17: case 40: case 49: case 61: case 64: case 94: break;
          default: throw new Error(`G${code} is outside the supported XYZ job preview`);
        }
      }
      for (const code of mCodes) {
        if (![0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 30].includes(code)) throw new Error(`unsupported M${code}`);
      }
      if (words.has('F')) {
        feed = words.get('F') * scale;
        if (!(feed > 0)) throw new Error('feed rate must be positive');
      }
      if (action === 4) {
        const dwell = words.get('P');
        if (!(dwell >= 0) || lineMotion) throw new Error('G4 requires a dwell in seconds (P)');
        addMove(position, false, index + 1, dwell);
        continue;
      }
      if (action === 92) {
        if (lineMotion) throw new Error('separate G92 and movement into different blocks');
        for (const axis of AXES) {
          const value = words.get(axis.toUpperCase());
          if (value !== undefined) offset[axis] = position[axis] - value * scale;
        }
        continue;
      }
      const hasXYZ = AXES.some((axis) => words.has(axis.toUpperCase()));
      const hasArc = ['I', 'J', 'R'].some((axis) => words.has(axis));
      if (motion === null && (hasXYZ || hasArc)) throw new Error('axis words need a motion command after G80');
      if (words.has('P') || (hasArc && motion < 2)) throw new Error('unexpected arc or P parameter');
      if (hasXYZ || hasArc) {
        const to = { ...position };
        for (const axis of AXES) {
          const value = words.get(axis.toUpperCase());
          if (value !== undefined) to[axis] = value * scale + (relative ? position[axis] : offset[axis]);
        }
        if (motion < 2) addMove(to, motion === 0, index + 1);
        else {
          const from = position;
          const arc = centeredArc(from, to, words, scale, motion === 2, absoluteCenter, offset);
          const radius = Math.hypot(from.x - arc.x, from.y - arc.y);
          if (radius < 1e-8 || Math.abs(radius - Math.hypot(to.x - arc.x, to.y - arc.y)) > Math.max(0.01, radius * 0.001)) {
            throw new Error('arc endpoints disagree with the center');
          }
          const steps = Math.max(2, Math.ceil(Math.abs(arc.sweep) / (Math.PI / 36)),
            Math.ceil(Math.abs(arc.sweep) * radius / 0.65));
          if (steps > MAX_MOVES - moves.length) throw new Error('arc is too large to preview');
          const wraps = (angle) => ((angle % TAU) + TAU) % TAU;
          const cardinals = [0, Math.PI / 2, Math.PI, Math.PI * 1.5]
            .map((angle) => wraps(Math.sign(arc.sweep) * (angle - arc.start)) / Math.abs(arc.sweep))
            .filter((fraction) => fraction > 0 && fraction < 1 && Math.abs(fraction * steps - Math.round(fraction * steps)) > 1e-8);
          const split = [...Array.from({ length: steps }, (_, index) => (index + 1) / steps), ...cardinals].sort((a, b) => a - b);
          for (const fraction of split) {
            const angle = arc.start + arc.sweep * fraction;
            addMove(fraction === 1 ? to : { x: arc.x + radius * Math.cos(angle),
              y: arc.y + radius * Math.sin(angle), z: from.z + (to.z - from.z) * fraction }, false, index + 1);
          }
        }
      }
      if (mCodes.includes(2) || mCodes.includes(30)) break;
    } catch (error) {
      throw new Error(`Line ${index + 1}: ${error.message}`);
    }
  }
  if (!moves.length) throw new Error('The file has no XYZ moves to preview.');
  return { start, moves, seconds, cutCount, workSystem };
}

export function gcodePositionAt(program, elapsed) {
  const { moves, seconds } = program;
  const time = Math.min(seconds, Math.max(0, elapsed));
  let low = 0;
  let high = moves.length - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (moves[middle].endTime <= time) low = middle + 1;
    else high = middle;
  }
  const move = moves[low];
  const fraction = (time - move.startTime) / (move.endTime - move.startTime);
  const position = fraction >= 1 ? move.to : {
    x: move.from.x + (move.to.x - move.from.x) * fraction,
    y: move.from.y + (move.to.y - move.from.y) * fraction,
    z: move.from.z + (move.to.z - move.from.z) * fraction,
  };
  return { ...position, line: move.line, rapid: move.rapid, moveIndex: low };
}
