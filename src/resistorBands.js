// Standard axial resistor bands: significant figures, multiplier, tolerance.
// The chosen nominal value is rounded to the available band precision; it must
// still include the editor's exact resistance within the shown tolerance.
export const DIGIT_COLORS = [
  'black', 'brown', 'red', 'orange', 'yellow',
  'green', 'blue', 'violet', 'gray', 'white',
];

export const BAND_HEX = Object.freeze({
  black: 0x1e2024, brown: 0x7a462a, red: 0xc53a35,
  orange: 0xe67d2d, yellow: 0xe7cd49, green: 0x3d8a4b,
  blue: 0x3369b1, violet: 0x7d4b98, gray: 0x92979b,
  white: 0xf0eee8, gold: 0xc9a44a, silver: 0xb7bdc1,
});

const multiplierColor = (exponent) => exponent === -2 ? 'silver'
  : exponent === -1 ? 'gold' : DIGIT_COLORS[exponent] ?? null;

function encode(ohms, significantDigits, tolerancePercent, toleranceColor) {
  let exponent = Math.floor(Math.log10(ohms)) - significantDigits + 1;
  let figures = Math.round(ohms / 10 ** exponent);
  if (figures >= 10 ** significantDigits) {
    figures = Math.round(figures / 10);
    exponent += 1;
  }
  if (figures < 10 ** (significantDigits - 1) || figures >= 10 ** significantDigits) return null;
  const multiplier = multiplierColor(exponent);
  if (!multiplier) return null;
  const nominalOhms = figures * 10 ** exponent;
  if (Math.abs(ohms - nominalOhms) > nominalOhms * tolerancePercent / 100 + 1e-12) return null;
  const bands = [...String(figures).split('').map((digit) => DIGIT_COLORS[Number(digit)]),
    multiplier, toleranceColor];
  return {
    bands,
    nominalOhms,
    tolerancePercent,
    exact: Math.abs(ohms - nominalOhms) <= Math.max(1e-12, ohms * 1e-12),
  };
}

/** Return a representable standard band code, or null for specialist low/high values. */
export function resistorBands(ohmsInput) {
  const ohms = Number(ohmsInput);
  if (!Number.isFinite(ohms) || ohms <= 0) return null;
  return ohms >= 1
    ? encode(ohms, 3, 1, 'brown')
    : encode(ohms, 2, 5, 'gold');
}
