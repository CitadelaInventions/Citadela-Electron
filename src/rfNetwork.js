// Digital on-off keying in free space. The solver samples the RF envelope,
// so the usable data bandwidth is limited by the transient step.
const LIGHT_SPEED = 299792458;
const METERS_PER_GRID_UNIT = .01;

export function freeSpaceLink(distance, frequencyMHz, transmitDbm) {
  const wavelength = LIGHT_SPEED / (frequencyMHz * 1e6);
  const farFieldDistance = Math.max(distance, wavelength / (4 * Math.PI));
  return {
    delay: distance / LIGHT_SPEED,
    powerDbm: transmitDbm - 20 * Math.log10(4 * Math.PI * farFieldDistance / wavelength),
  };
}

export function advanceRf(components, paramsOf, oldState) {
  const time = oldState.time || 0;
  const transmitters = {};
  const receivers = {};
  const pin = (part, id) => oldState.pinVoltages?.[`${part.id}:${id}`] || 0;
  for (const part of components) {
    const type = part.type;
    if (type !== 'rf_transmitter' && type !== 'rf_antenna') continue;
    const params = paramsOf(part);
    const supply = pin(part, 'vcc') - pin(part, 'gnd');
    const high = type === 'rf_antenna' ? pin(part, 'feed') - pin(part, 'gnd') >= 2 :
      supply >= 2.5 && pin(part, 'data') - pin(part, 'gnd') >= supply * .6;
    const settings = { frequencyMHz: Math.max(1, Number(params.frequencyMHz) || 433.92),
      transmitDbm: Number(params.transmitDbm) || 0, x: part.x, y: part.y };
    const previous = oldState.rf?.transmitters?.[part.id];
    const events = (previous?.events ?? []).filter(({ time: at }) => at >= time - .01);
    if (high !== (previous?.high ?? false)) events.push({ time, high });
    transmitters[part.id] = { ...settings, high, events,
      lastTransition: events.at(-1)?.time ?? previous?.lastTransition,
      initial: previous ? (previous.events.findLast(({ time: at }) => at < time - .01)?.high ?? previous.initial) : false };
  }
  for (const part of components) {
    if (part.type !== 'rf_receiver') continue;
    const { frequencyMHz, sensitivityDbm } = paramsOf(part);
    const powered = pin(part, 'vcc') - pin(part, 'gnd') >= 2.5;
    let best;
    if (powered) for (const [source, tx] of Object.entries(transmitters)) {
      if (Math.abs(tx.frequencyMHz - frequencyMHz) > .05) continue;
      const distance = Math.hypot(part.x - tx.x, part.y - tx.y) * METERS_PER_GRID_UNIT;
      const link = freeSpaceLink(distance, tx.frequencyMHz, tx.transmitDbm);
      if (link.powerDbm < sensitivityDbm || (best && link.powerDbm < best.powerDbm)) continue;
      const high = tx.events.findLast((event) => event.time <= time - link.delay)?.high ?? tx.initial;
      // The simple receiver ORs on-channel energy and identifies the strongest arriving carrier.
      if (high) best = { source, distance, ...link };
    }
    receivers[part.id] = { powered, high: Boolean(best), ...best,
      changed: oldState.rf?.receivers?.[part.id]?.high !== Boolean(best) };
  }
  return { transmitters, receivers };
}
