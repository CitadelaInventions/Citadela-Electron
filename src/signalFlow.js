import { DEFAULT_METERS_PER_UNIT, signalSpeedMetersPerSecond } from './timePhysics.js';

// Display 1.67 ns of estimated signal travel in one model second. The
// electrical solve and physical drift keep their own, unexpanded time.
export const SIGNAL_TRANSIT_EXPANSION = 600_000_000;
export const SIGNAL_VISIBLE_CURRENT_A = 1e-7;

export function signalPreviewSpeed(effectivePermittivity) {
  return signalSpeedMetersPerSecond(effectivePermittivity) /
    (SIGNAL_TRANSIT_EXPANSION * DEFAULT_METERS_PER_UNIT);
}

export function pulsePitch(length) {
  return length / Math.max(1, Math.ceil(length / 1.8));
}

export function advancePulseOffset(offset, pitch, current, travel) {
  if (Math.abs(current) <= SIGNAL_VISIBLE_CURRENT_A || !(pitch > 0) || !(travel > 0)) return offset;
  const signed = (offset + Math.sign(current) * travel) % pitch;
  return signed < 0 ? signed + pitch : signed;
}

export function forEachPulse(length, offset, current, visit) {
  if (!(length > 0) || Math.abs(current) <= SIGNAL_VISIBLE_CURRENT_A) return;
  const pitch = pulsePitch(length);
  const direction = Math.sign(current);
  const tail = Math.min(0.14, pitch * 0.18);
  for (let arc = offset % pitch; arc < length; arc += pitch) {
    visit(arc, 1);
    for (let i = 1; i < 3; i += 1) {
      const trail = arc - direction * tail * i;
      if (trail >= 0 && trail < length) visit(trail, 1 - i * 0.27);
    }
  }
}
