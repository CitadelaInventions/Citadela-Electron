function findMove(moves, line, after = false) {
  let low = 0, high = moves.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (moves[middle].line < line || (after && moves[middle].line === line)) low = middle + 1;
    else high = middle;
  }
  return low;
}

export function trackLiveProgress(program) {
  const { moves } = program;
  const cuts = new Float64Array(moves.length + 1);
  for (const [i, move] of moves.entries()) {
    const { from, to } = move;
    cuts[i + 1] = cuts[i] + (move.rapid ? 0 : Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z));
  }
  let cursor = 0;
  let part = 0;

  return (job, position) => {
    const finish = findMove(moves, job.executedLine, true);
    const running = job.activeLine ? findMove(moves, job.activeLine) : 0;
    const limit = findMove(moves, job.activeLine || job.acceptedLine, true);
    if (job.phase === 'complete') { cursor = moves.length; part = 0; }
    else if (Math.max(finish, running) > cursor) { cursor = Math.max(finish, running); part = 0; }
    if (position && cursor < moves.length) {
      let closest = .6 ** 2;
      let best = null;
      const end = Math.min(moves.length, job.activeLine ? limit : Math.max(cursor + 1, Math.min(limit + 1, cursor + 350)));
      for (let index = cursor; index < end; index += 1) {
        const { from, to } = moves[index];
        const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z;
        const x = position.x - from.x, y = position.y - from.y, z = position.z - from.z;
        const square = dx * dx + dy * dy + dz * dz;
        if (!square) continue;
        const fraction = Math.max(0, Math.min(1, (x * dx + y * dy + z * dz) / square));
        if (index === cursor && fraction < part) continue;
        const gap = (x - dx * fraction) ** 2 + (y - dy * fraction) ** 2 + (z - dz * fraction) ** 2;
        if (gap < closest - 1e-8) { best = { index, fraction }; closest = gap; }
      }
      if (best) { cursor = best.index; part = best.fraction; }
    }
    const length = cursor < moves.length ? cuts[cursor] + part * (cuts[cursor + 1] - cuts[cursor]) : cuts.at(-1);
    const ratio = cuts.at(-1) ? length / cuts.at(-1) : cursor / moves.length;
    return { cursor, part, percent: job.phase === 'complete' ? 100 : Math.min(99, Math.floor(100 * ratio)),
      line: job.activeLine ?? moves[cursor]?.line, estimated: !job.activeLine && job.phase !== 'complete' };
  };
}
