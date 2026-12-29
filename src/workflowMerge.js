const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const plain = (value) => value && typeof value === 'object' && !Array.isArray(value);
const keyed = (values) => values.every((item) => plain(item) && typeof item.id === 'string') &&
  new Set(values.map((item) => item.id)).size === values.length;
function merge(base, local, remote, conflict, trail = [], record = false) {
  if (same(local, remote)) return local;
  if (same(local, base)) return remote;
  if (same(remote, base)) return local;
  if (record) return conflict(trail, base, local, remote);
  if ([base, local, remote].every(Array.isArray) && [base, local, remote].every(keyed)) {
    const maps = [base, local, remote].map((values) => new Map(values.map((entry) => [entry.id, entry])));
    const entries = [];
    for (const id of new Set([...maps[2].keys(), ...maps[1].keys()])) {
      const item = merge(...maps.map((map) => map.get(id)), conflict, [...trail, id], true);
      if (item !== undefined) entries.push(item);
    }
    return entries;
  }
  if ([base, local, remote].every(plain)) {
    const fields = [];
    for (const name of new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(remote)])) {
      const value = merge(...[base, local, remote].map((record) => Object.hasOwn(record, name) ? record[name] : undefined), conflict, [...trail, name]);
      if (value !== undefined) fields.push([name, value]);
    }
    return Object.fromEntries(fields);
  }
  return conflict(trail, base, local, remote);
}

export function reviewWorkflowFile(base, local, remote, choices = []) {
  const disagreements = [];
  const choose = (trail, original, mine, shared) => {
    const index = disagreements.length;
    disagreements.push({ trail, original, mine, shared });
    return choices[index] === 'mine' ? mine : shared;
  };
  if (same(local, remote)) return { value: local, disagreements };
  if (same(local, base)) return { value: remote, disagreements };
  if (same(remote, base)) return { value: local, disagreements };
  try {
    if ([base, local, remote].every((value) => typeof value === 'string')) {
      const value = merge(JSON.parse(base), JSON.parse(local), JSON.parse(remote), choose);
      return { value: JSON.stringify(value, null, 2), disagreements };
    }
  } catch { /* Plain code files require an explicit choice on overlapping edits. */ }
  return { value: choose([], base, local, remote), disagreements };
}
export function mergeWorkflowFile(base, local, remote) {
  const { value, disagreements } = reviewWorkflowFile(base, local, remote);
  return disagreements.length ? { conflict: true } : { value };
}
