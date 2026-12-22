import { getComponentDefinition } from './componentCatalog.js';

const name = (part) => part?.name || getComponentDefinition(part?.type)?.label || part?.id;
const value = (item) => item == null ? 'unset' : typeof item === 'object' ? JSON.stringify(item) : String(item);
const label = (key) => key.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
const equal = (first, second) => JSON.stringify(first) === JSON.stringify(second);

export function schematicDiff(before, after) {
  const result = { added: [], removed: [], changed: [] };
  const group = (key, describe) => {
    const old = new Map((before[key] ?? []).map((item) => [item.id, item]));
    const next = new Map((after[key] ?? []).map((item) => [item.id, item]));
    for (const [id, item] of next) {
      if (!old.has(id)) result.added.push(describe(item, after));
      else if (!equal(old.get(id), item)) {
        const change = describe(item, after, old.get(id), before);
        if (change.details.length) result.changed.push(change);
      }
    }
    for (const [id, item] of old) if (!next.has(id)) result.removed.push(describe(item, before));
  };
  group('components', (part, _document, previous) => {
    if (!previous) return { text: `${name(part)} (${part.id})`, details: [], componentId: part.id };
    const details = [];
    for (const key of new Set([...Object.keys(previous.params ?? {}), ...Object.keys(part.params ?? {})])) {
      if (previous.params?.[key] !== part.params?.[key]) details.push(`${label(key)} · ${value(previous.params?.[key])} → ${value(part.params?.[key])}`);
    }
    for (const key of ['name', 'type', 'partNumber', 'rotation']) {
      if (previous[key] !== part[key]) details.push(`${label(key)} · ${value(previous[key])} → ${value(part[key])}`);
    }
    if (previous.x !== part.x || previous.y !== part.y) details.push(`Position · (${previous.x}, ${previous.y}) → (${part.x}, ${part.y})`);
    if (!equal(previous.firmware, part.firmware)) details.push('Firmware changed');
    return { text: `${name(part)} (${part.id})`, details, componentId: part.id };
  });
  const endpoints = (wire, document) => [wire.from, wire.to].map(({ componentId, pin }) =>
    `${name(document.components.find(({ id }) => id === componentId)) ?? componentId}.${pin}`).join(' ↔ ');
  group('wires', (wire, document, previous, oldDocument) => {
    const text = endpoints(wire, document);
    const details = [];
    if (previous) {
      if (!equal(previous.from, wire.from) || !equal(previous.to, wire.to)) details.push(`Connection · ${endpoints(previous, oldDocument)} → ${text}`);
      if (!equal(previous.points ?? [], wire.points ?? []) || !equal(previous.waypoints ?? [], wire.waypoints ?? [])) details.push('Wire route changed');
      if (previous.gauge !== wire.gauge) details.push(`Wire gauge · ${value(previous.gauge)} → ${value(wire.gauge)}`);
    }
    return { text, details, wireId: wire.id };
  });
  for (const [key, title] of [['title', 'Schematic title'], ['boardSize', 'Board dimensions']]) {
    if (!equal(before[key], after[key])) result.changed.push({ text: title, details: [`${value(before[key])} → ${value(after[key])}`] });
  }
  return result;
}
