export const floorPitch = 28;
export const maxGearFloor = 63;
export const floorClearance = 2;
const limit = [-1800, 9000];

export function floorHeight(heights, floor) {
  if (heights?.has(floor)) return heights.get(floor);
  let lower, upper;
  for (const [level, value] of heights ?? []) {
    if (level < floor && (!lower || level > lower[0])) lower = [level, value];
    if (level > floor && (!upper || level < upper[0])) upper = [level, value];
  }
  if (lower && upper) return lower[1] + (floor - lower[0]) * (upper[1] - lower[1]) / (upper[0] - lower[0]);
  const reference = lower ?? upper ?? [0, 0];
  return reference[1] + (floor - reference[0]) * floorPitch;
}

export function setFloorHeight(heights, floors, floor, requested) {
  const next = new Map(heights);
  for (const level of floors) if (!next.has(level)) next.set(level, floorHeight(heights, level));
  let min = limit[0], max = limit[1];
  for (const [level, value] of next) {
    if (level < floor) min = Math.max(min, value + (floor - level) * floorClearance);
    if (level > floor) max = Math.min(max, value - (level - floor) * floorClearance);
  }
  next.set(floor, Math.max(min, Math.min(max, Math.round(requested * 2) / 2)));
  return next;
}

export function restoreFloorHeights(input) {
  const heights = new Map();
  for (const [key, value] of Object.entries(input ?? {})) {
    const level = Number(key);
    if (!Number.isInteger(level) || level < 0 || level > maxGearFloor || !Number.isFinite(value)) continue;
    const prior = [...heights].at(-1);
    if (value >= limit[0] && value <= limit[1] && (!prior || value - prior[1] >= (level - prior[0]) * floorClearance)) heights.set(level, value);
  }
  return heights;
}
