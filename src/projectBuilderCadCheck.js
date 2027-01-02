function vector(input, name) {
  if (!Array.isArray(input) || input.length !== 3 || input.every((value) => value === null) ||
      !input.every((value) => value === null || Number.isFinite(value))) {
    throw new Error('Provide three coordinates for ' + name + '. Use null for an axis that is unspecified.');
  }
  return input;
}

export function checkEngineeringDimensions(parts, expected) {
  if (!Array.isArray(expected) || !expected.length || expected.length > 12) throw new Error('Supply 1–12 expected Engineering measurements.');
  return expected.map(({ body, size, center, volume, tolerance = .05 }) => {
    const part = body ? parts.find(({ id }) => id === body) : parts.length === 1 ? parts[0] : null;
    if (!part || !Number.isFinite(tolerance) || tolerance <= 0 || tolerance > 2 || !size && !center && volume === undefined) {
      throw new Error('Choose a solid ID and expected size, center or volume. Use a linear tolerance of more than 0 and at most 2 mm.');
    }
    const [lo, hi] = part.bounds;
    const measured = { size: hi.map((value, i) => value - lo[i]), center: hi.map((value, i) => (value + lo[i]) / 2) };
    for (const [field, values] of Object.entries({ size, center })) {
      if (values === undefined) continue;
      if (vector(values, field).some((value, i) => value !== null && Math.abs(measured[field][i] - value) > tolerance)) {
        throw new Error(`${part.id} ${field} measured [${measured[field].map((n) => Number(n.toFixed(3))).join(', ')}] mm; expected [${values.map((n) => n ?? 'any').join(', ')}] mm. Revise the sketch and extrusion, including related cuts, then recheck.`);
      }
    }
    if (volume !== undefined) {
      const allowed = Math.max(.05, Math.abs(volume) * .0001);
      if (!Number.isFinite(volume) || volume <= 0 || Math.abs(part.volume - volume) > allowed) {
        throw new Error(`${part.id} volume measured ${part.volume.toFixed(3)} mm³; expected ${volume} mm³. Inspect the requested through cuts, their diameter and full travel through the solid.`);
      }
    }
    return { body: part.id, ...measured, volume: part.volume };
  });
}
