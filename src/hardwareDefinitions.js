function pins(contacts) {
  const rows = Math.ceil(contacts.length / 2);
  const spacing = Math.max(.21, Math.min(.50, 3.8 / Math.max(1, rows - 1)));
  return contacts.map(([id, label], index) => ({
    id, label, x: index < rows ? -.65 : .65,
    y: ((rows - 1) / 2 - index % rows) * spacing,
  }));
}

const numbered = (labels) => labels.map((label, index) => [`p${index + 1}`, label]);
const shell = ['shield', 'Shield'];
const usb2 = ['VBUS', 'D−', 'D+', 'GND'];
const usbA3 = [...usb2, 'RX−', 'RX+', 'Drain', 'TX−', 'TX+'];
const usbB3 = [...usb2, 'TX−', 'TX+', 'Drain', 'RX−', 'RX+'];
const mini = ['VBUS', 'D−', 'D+', 'ID', 'GND'];
const typeC = ['GND', 'TX1+', 'TX1−', 'VBUS', 'CC1', 'D+', 'D−', 'SBU1', 'VBUS', 'RX2−', 'RX2+', 'GND',
  'GND', 'TX2+', 'TX2−', 'VBUS', 'CC2', 'D+', 'D−', 'SBU2', 'VBUS', 'RX1−', 'RX1+', 'GND']
  .map((label, index) => [`${index < 12 ? 'a' : 'b'}${index % 12 + 1}`, label]);
const typeC16 = typeC.filter(([id]) => !/[ab](?:2|3|10|11)$/.test(id));
const typeC6 = [['vbus', 'VBUS'], ['gnd', 'GND'], ['cc1', 'CC1'], ['cc2', 'CC2'], ['dp', 'D+'], ['dm', 'D−']];
const serial9 = ['DCD', 'RXD', 'TXD', 'DTR', 'GND', 'DSR', 'RTS', 'CTS', 'RI'];
const vga = ['Red', 'Green', 'Blue', 'ID2', 'GND', 'Red return', 'Green return', 'Blue return',
  '+5 V', 'Sync GND', 'ID0', 'DDC SDA', 'HSync', 'VSync', 'DDC SCL'];
const hdmi = ['Data 2+', 'Data 2 shield', 'Data 2−', 'Data 1+', 'Data 1 shield', 'Data 1−',
  'Data 0+', 'Data 0 shield', 'Data 0−', 'Clock+', 'Clock shield', 'Clock−', 'CEC',
  'Utility / HEAC+', 'SCL', 'SDA', 'DDC/CEC GND', '+5 V', 'HPD / HEAC−'];
const hdmiMini = ['Data 2 shield', 'Data 2+', 'Data 2−', 'Data 1 shield', 'Data 1+', 'Data 1−',
  'Data 0 shield', 'Data 0+', 'Data 0−', 'Clock shield', 'Clock+', 'Clock−', 'DDC/CEC GND',
  'CEC', 'SCL', 'SDA', 'Utility / HEAC+', '+5 V', 'HPD / HEAC−'];
const hdmiMicro = ['HPD / HEAC−', 'Utility / HEAC+', 'Data 2+', 'Data 2 shield', 'Data 2−', 'Data 1+',
  'Data 1 shield', 'Data 1−', 'Data 0+', 'Data 0 shield', 'Data 0−', 'Clock+', 'Clock shield',
  'Clock−', 'CEC', 'DDC/CEC GND', 'SCL', 'SDA', '+5 V'];
const atx24 = ['+3.3 V', '+3.3 V', 'COM', '+5 V', 'COM', '+5 V', 'COM', 'PWR_OK', '+5 VSB', '+12 V',
  '+12 V', '+3.3 V', '+3.3 V', '−12 V', 'COM', 'PS_ON#', 'COM', 'COM', 'COM', 'NC', '+5 V', '+5 V', '+5 V', 'COM'];
const atx20 = ['+3.3 V', '+3.3 V', 'COM', '+5 V', 'COM', '+5 V', 'COM', 'PWR_OK', '+5 VSB', '+12 V',
  '+3.3 V', '−12 V', 'COM', 'PS_ON#', 'COM', 'COM', 'COM', 'Legacy −5 V / NC', '+5 V', '+5 V'];
const i2c = [['vcc', 'VCC'], ['gnd', 'GND'], ['sda', 'SDA'], ['scl', 'SCL']];

const connector = (type, label, symbol, contacts, catalogGroup = type) => ({
  type, label, symbol, category: 'Connectors', pins: pins(contacts),
  defaults: type.startsWith('usb_') ? { usbPower: false } : {}, catalogGroup, hardware: true,
  electricalModel: 'connector', visualModel: 'connector',
});
const usb = (type, label, symbol, labels, group) =>
  connector(type, label, symbol, [...numbered(labels), shell], group);
const part = (type, label, category, symbol, contacts, defaults, extra = {}) => ({
  type, label, category, symbol, pins: pins(contacts), defaults, hardware: true, ...extra,
});
const touchPins = [['vcc', 'VCC'], ['gnd', 'GND'], ['out', 'OUT']];
const touchDefaults = { touched: false, idleCurrent: .0005, outputResistance: 70, minimumSupplyVoltage: 1.8 };

export const segmentPins = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'dp'];

export const hardwareDefinitions = [
  usb('usb_a', 'USB Type A', 'USB-A', usb2),
  usb('usb_a_3', 'USB Type A SuperSpeed', 'USB-A', usbA3, 'usb_a'),
  usb('usb_b', 'USB Type B', 'USB-B', usb2),
  usb('usb_b_3', 'USB Type B SuperSpeed', 'USB-B', usbB3, 'usb_b'),
  connector('usb_c', 'USB Type C', 'USB-C', [...typeC, shell]),
  connector('usb_c_16', 'USB Type C 16 contacts', 'USB-C', [...typeC16, shell], 'usb_c'),
  connector('usb_c_6', 'USB Type C 6 contacts', 'USB-C', [...typeC6, shell], 'usb_c'),
  usb('usb_micro', 'USB Micro', 'MICRO', mini),
  usb('usb_micro_3', 'USB Micro B SuperSpeed', 'MICRO', [...mini, 'TX−', 'TX+', 'Drain', 'RX−', 'RX+'], 'usb_micro'),
  usb('usb_mini', 'USB Mini', 'MINI', mini),
  connector('vga', 'VGA DE-15', 'VGA', [...numbered(vga), shell]),
  connector('serial_de9', 'Serial RS-232 DE-9', 'RS-232', [...numbered(serial9), shell]),
  connector('serial_db25', 'Serial RS-232 DB-25', 'DB25', [...numbered(Array.from({ length: 25 }, (_, i) =>
    ({ 1: 'Protective GND', 2: 'TXD', 3: 'RXD', 4: 'RTS', 5: 'CTS', 6: 'DSR', 7: 'Signal GND',
      8: 'DCD', 20: 'DTR', 22: 'RI' })[i + 1] ?? `Pin ${i + 1}`)), shell], 'serial_de9'),
  connector('rca', 'AV RCA jack', 'RCA', [['signal', 'Center'], ['gnd', 'Sleeve']]),
  connector('hdmi_a', 'HDMI', 'HDMI', [...numbered(hdmi), shell]),
  connector('hdmi_c', 'HDMI Mini (Type C)', 'MINI HDMI', [...numbered(hdmiMini), shell], 'hdmi_a'),
  connector('hdmi_d', 'HDMI Micro (Type D)', 'MICRO HDMI', [...numbered(hdmiMicro), shell], 'hdmi_a'),
  connector('atx24', 'ATX motherboard power', 'ATX', numbered(atx24)),
  connector('atx20', 'ATX 20-pin motherboard power', 'ATX', numbered(atx20), 'atx24'),
  connector('atx12v4', 'ATX12V 4-pin CPU power', 'ATX12V', numbered(['COM', 'COM', '+12 V', '+12 V']), 'atx24'),
  connector('aux_trrs', 'AUX 3.5 mm four-contact jack', 'AUX', [['tip', 'Tip'], ['ring1', 'Ring 1'], ['ring2', 'Ring 2'], ['sleeve', 'Sleeve']]),
  part('aux_trs_switched', 'AUX 3.5 mm five-terminal switched jack', 'Connectors', 'AUX', [
    ['tip', 'Tip'], ['ring', 'Ring'], ['sleeve', 'Sleeve'], ['tip_nc', 'Tip normal'], ['ring_nc', 'Ring normal'],
  ], { plugged: false }, { electricalModel: 'aux_switched', visualModel: 'connector', catalogGroup: 'aux_trrs' }),
  part('rf_antenna', 'RF antenna', 'RF & wireless', 'ANT', [['feed', 'RF feed'], ['gnd', 'RF return']],
    { frequencyMHz: 433.92, transmitDbm: 0 }),
  part('rf_transmitter', 'Digital RF transmitter (OOK)', 'RF & wireless', 'RF TX',
    [['vcc', 'VCC'], ['gnd', 'Ground'], ['data', 'Data in']], { frequencyMHz: 433.92, transmitDbm: 10 }),
  part('rf_receiver', 'Digital RF receiver (OOK)', 'RF & wireless', 'RF RX',
    [['vcc', 'VCC'], ['gnd', 'Ground'], ['out', 'Data out']], { frequencyMHz: 433.92, sensitivityDbm: -95 }),
  part('sht31', 'SHT31 temperature and humidity', 'Sensors', 'SHT31', i2c,
    { temperatureC: 22, humidityPct: 50, alternateAddress: false },
    { datasheet: 'https://sensirion.com/products/catalog/SHT31-DIS-B/', controls: [
      { key: 'temperatureC', label: 'Temperature', min: -40, max: 125, step: 1, unit: '°C' },
      { key: 'humidityPct', label: 'Relative humidity', min: 0, max: 100, step: 1 },
    ] }),
  part('peltier', 'Peltier module', 'Loads', 'TEC', [['a', 'Positive'], ['b', 'Negative']],
    { resistance: 2, maxHeatPumped: 50, ratedCurrent: 6, maxDeltaTemperature: 65 }),
  part('segment_display', 'LED display (7 segments + decimal)', 'Displays', '7+DP',
    [...segmentPins.map((pin) => [pin, pin.toUpperCase()]), ['com', 'Common']],
    { commonAnode: false, forwardVoltage: 2, onResistance: 8, color: '#f56f57' }),
  part('i2c_screen', 'I²C screen', 'Displays', 'I²C', i2c,
    { idleCurrent: .015, minimumSupplyVoltage: 3, displayDiagonal: .96 }),
  part('touch_sensor', 'Capacitive touch sensor', 'Sensors', 'TOUCH', touchPins, touchDefaults),
  part('touch_toggle', 'Latching capacitive touch sensor', 'Sensors', 'TOUCH', touchPins, touchDefaults,
    { electricalModel: 'touch_sensor', visualModel: 'touch_sensor', catalogGroup: 'touch_sensor' }),
];
