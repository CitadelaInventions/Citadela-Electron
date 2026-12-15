export const UNO_CLOCK_HZ = 16_000_000;
export const UNO_FLASH_BYTES = 32_768;
export const UNO_BOARD = Object.freeze({ width: 5.4, height: 4.2, widthMm: 68.6, heightMm: 53.4 });

const header = (x, y, entries) => entries.map(([id, label], index) => ({
  id, label, x: x + index * 0.20, y,
}));

export const UNO_DIGITAL_PINS = Array.from({ length: 14 }, (_, index) => `d${index}`);
export const UNO_ANALOG_PINS = Array.from({ length: 6 }, (_, index) => `a${index}`);
export const UNO_IO_PINS = [...UNO_DIGITAL_PINS, ...UNO_ANALOG_PINS];
export const UNO_ALIASES = [['gnd2', 'gnd'], ['gnd3', 'gnd'], ['ioref', 'vcc'],
  ['sda', 'a4'], ['scl', 'a5']];
export const UNO_PWM_PINS = new Set(['d3', 'd5', 'd6', 'd9', 'd10', 'd11']);

const digital = (first, last) => Array.from({ length: first - last + 1 }, (_, index) => {
  const number = first - index;
  return [`d${number}`, `D${number}`];
});

export const UNO_PINS = [
  ...header(-1.68, 1.87, [['scl', 'SCL'], ['sda', 'SDA'], ['aref', 'AREF'], ['gnd3', 'GND'],
    ...digital(13, 8)]),
  ...header(0.39, 1.87, digital(7, 0)),
  ...header(-0.75, -1.87, [['nc', 'NC'], ['ioref', 'IOREF'], ['reset', 'RESET'], ['v3v3', '3.3V'],
    ['vcc', '5V'], ['gnd', 'GND'], ['gnd2', 'GND'], ['vin', 'VIN']]),
  ...header(0.99, -1.87, UNO_ANALOG_PINS.map((pin) => [pin, pin.toUpperCase()])),
];

export const UNO_BLINK = `void setup() {
  pinMode(LED_BUILTIN, OUTPUT);
  Serial.begin(9600);
}

void loop() {
  digitalWrite(LED_BUILTIN, HIGH);
  Serial.println("LED on");
  delay(500);
  digitalWrite(LED_BUILTIN, LOW);
  Serial.println("LED off");
  delay(500);
}
`;

export function unoProgram(hex) {
  if (typeof hex !== 'string' || hex.length > 150_000) throw new Error('Invalid Uno HEX file.');
  const bytes = new Uint8Array(UNO_FLASH_BYTES).fill(0xff);
  let base = 0;
  let end = false;
  let written = 0;
  for (const raw of hex.trim().split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (end || !/^:(?:[\da-f]{2}){5,260}$/i.test(line)) throw new Error('Malformed Intel HEX record.');
    const record = line.slice(1).match(/.{2}/g).map((byte) => Number.parseInt(byte, 16));
    const [length, high, low, type] = record;
    const address = high * 256 + low;
    const data = record.slice(4, -1);
    if (data.length !== length || (record.reduce((sum, byte) => sum + byte, 0) & 255)) {
      throw new Error('Intel HEX record length or checksum is invalid.');
    }
    if (type === 0) {
      if (base + address + length > bytes.length) throw new Error('This sketch exceeds the Uno flash size.');
      bytes.set(data, base + address);
      written += length;
    } else if (type === 1 && length === 0 && address === 0) {
      end = true;
    } else if ((type === 2 || type === 4) && length === 2 && address === 0) {
      base = (data[0] * 256 + data[1]) * (type === 2 ? 16 : 65_536);
    } else if (!((type === 3 || type === 5) && length === 4 && address === 0)) {
      throw new Error('Unsupported Intel HEX record.');
    }
  }
  if (!end || !written) throw new Error('The HEX file has no complete Uno program.');
  return new Uint16Array(bytes.buffer);
}

export function normalizeUnoFirmware(input) {
  if (!input || typeof input.hex !== 'string') return null;
  try { unoProgram(input.hex); } catch { return null; }
  return { hex: input.hex, source: typeof input.source === 'string' ? input.source.slice(0, 100_000) : '' };
}
