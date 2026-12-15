// Check values stated with electrical units before accepting a model draft.
// This does not infer a value from a bare number (such as "two lamps").
const PREFIX = { G: 1e9, M: 1e6, k: 1e3, m: 1e-3,
  u: 1e-6, 'µ': 1e-6, 'μ': 1e-6, n: 1e-9, p: 1e-12 };
const VALUE = /(^|[^\dA-Za-z])(\d+(?:\.\d+)?)\s*(G|M|k|m|u|µ|μ|n|p)?\s*(volts?|V|v|hertz|Hz|hz|ohms?|Ohms?|OHMS?|Ω|farads?|F)(?![A-Za-z])/g;

export function missingRequestedValues(prompt, document) {
  const text = String(prompt ?? '');
  const components = document?.components || [];
  const missing = [];
  for (const match of text.matchAll(VALUE)) {
    const target = Number(match[2]) * (PREFIX[match[3]] || 1);
    const unit = match[4].toLowerCase();
    const kind = /^(?:v|volt)/.test(unit) ? 'voltage'
      : /^(?:hz|hertz)/.test(unit) ? 'frequency'
        : /^(?:ohm|ω|Ω)/i.test(unit) ? 'resistance' : 'capacitance';
    const values = components.flatMap((part) => {
      if (kind === 'voltage') {
        if (part.type === 'vsource' || part.type === 'battery') return [part.params?.voltage];
        if (part.type === 'acsource') return [part.params?.amplitude];
        if (part.type === 'logic_input') return [part.params?.highVoltage];
      }
      if (kind === 'frequency' && (part.type === 'acsource' || part.type === 'clock')) {
        return [part.params?.frequency];
      }
      if (kind === 'capacitance' && part.type === 'capacitor') return [part.params?.capacitance];
      if (kind === 'resistance') {
        if (/\bresistor\b/i.test(text) && part.type !== 'resistor' &&
            part.type !== 'potentiometer') return [];
        return Object.entries(part.params || {}).filter(([key]) =>
          /resistance$/i.test(key)).map(([, value]) => value);
      }
      return [];
    });
    if (!values.some((value) => Number.isFinite(value) &&
        Math.abs(value - target) <= Math.max(Math.abs(target) * 0.02, 1e-12))) {
      missing.push(`requested ${match[2]}${match[3] || ''}${match[4]} ${kind}`);
    }
  }
  return [...new Set(missing)];
}
