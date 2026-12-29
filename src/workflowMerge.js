const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const plain = (value) => value && typeof value === 'object' && !Array.isArray(value);
const keyed = (values) => values.every((item) => plain(item) && typeof item.id === 'string') &&
  new Set(values.map((item) => item.id)).size === values.length;
const missing = Symbol('conflict');

function merge(base, local, remote) {
  if (same(local, remote)) return local;
  if (same(local, base)) return remote;
  if (same(remote, base)) return local;
  if ([base, local, remote].every(Array.isArray) && [base, local, remote].every(keyed)) {
    const maps = [base, local, remote].map((values) => new Map(values.map((entry) => [entry.id, entry])));
    const entries = [];
    for (const id of new Set([...maps[2].keys(), ...maps[1].keys()])) {
      const item = merge(...maps.map((map) => map.get(id)));
      if (item === missing) return missing;
      if (item !== undefined) entries.push(item);
    }
    return entries;
  }
  if ([base, local, remote].every(plain)) {
    const fields = [];
    for (const name of new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(remote)])) {
      const value = merge(...[base, local, remote].map((record) => Object.hasOwn(record, name) ? record[name] : undefined));
      if (value === missing) return missing;
      if (value !== undefined) fields.push([name, value]);
    }
    return Object.fromEntries(fields);
  }
  return missing;
}

export function mergeWorkflowFile(base, local, remote) {
  if (same(local, remote)) return { value: local };
  if (same(local, base)) return { value: remote };
  if (same(remote, base)) return { value: local };
  try {
    if (![base, local, remote].every((value) => typeof value === 'string')) return { conflict: true };
    const value = merge(JSON.parse(base), JSON.parse(local), JSON.parse(remote));
    if (value !== missing) return { value: JSON.stringify(value, null, 2) };
  } catch { /* Plain code files require an explicit choice on overlapping edits. */ }
  return { conflict: true };
}
