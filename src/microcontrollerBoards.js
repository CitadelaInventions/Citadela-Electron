export const espBoards = [
  ['esp32_dev', 'ESP32 Dev Module', 'esp32', [0, 2, 4, 5, 12, 13, 14, 15, 16, 17, 18, 19, 21, 22, 23, 25, 26, 27, 32, 33, 34, 35, 36, 39], [34, 35, 36, 39]],
  ['esp32_wrover', 'ESP32 WROVER Module', 'esp32wrover', [0, 2, 4, 5, 12, 13, 14, 15, 18, 19, 21, 22, 23, 25, 26, 27, 32, 33, 34, 35, 36, 39], [34, 35, 36, 39]],
  ['esp32_s2', 'ESP32-S2 Dev Module', 'esp32s2', [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 33, 34, 35, 36, 37, 38, 39, 40], []],
  ['esp32_s3', 'ESP32-S3 Dev Module', 'esp32s3', [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 38, 39, 40, 41, 42, 43, 44, 47], []],
  ['esp32_c3', 'ESP32-C3 Dev Module', 'esp32c3', [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 18, 19, 20, 21], []],
  ['esp32_c5', 'ESP32-C5 Dev Module', 'esp32c5', [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 23, 24, 25], []],
  ['esp32_c6', 'ESP32-C6 Dev Module', 'esp32c6', [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 18, 19, 20, 21, 22, 23], []],
  ['esp32_h2', 'ESP32-H2 Dev Module', 'esp32h2', [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 22, 23, 24, 25, 26, 27], []],
  ['esp32_p4', 'ESP32-P4 Dev Module', 'esp32p4', [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23], []],
  ['esp8266_node', 'ESP8266 NodeMCU 1.0', 'nodemcuv2', [0, 1, 2, 3, 4, 5, 12, 13, 14, 15, 16], []],
];

export const espDefinitions = espBoards.map(([type, label, , gpio, inputOnly]) => {
  const contacts = [{ id: 'vcc', label: '3.3 V' }, { id: 'gnd', label: 'GND' },
    ...gpio.map((pin) => ({ id: `io${pin}`, label: `GPIO ${pin}`, inputOnly: inputOnly.includes(pin) }))];
  const count = Math.ceil(contacts.length / 2);
  return {
    type, label, category: 'Microcontrollers', hardware: true, symbol: 'ESP',
    visualModel: 'esp_board', electricalModel: 'esp_board',
    datasheet: type === 'esp8266_node' ? 'https://docs.espressif.com/projects/esp8266-rtos-sdk/en/latest/'
      : 'https://docs.espressif.com/projects/arduino-esp32/en/latest/boards/boards.html',
    pins: contacts.map((contact, index) => ({ ...contact, x: index < count ? -1.3 : 1.3,
      y: ((count - 1) / 2 - index % count) * .245 })),
    defaults: { usbPower: true, ...Object.fromEntries(gpio.filter((pin) => !inputOnly.includes(pin)).map((pin) => [`io${pin}`, 0])) },
  };
});

export const ideBoards = [
  ['Arduino Uno R3', 'arduino:avr:uno', 'arduino_uno'],
  ['Arduino Nano (ATmega328P)', 'arduino:avr:nano:cpu=atmega328', 'arduino_nano'],
  ['Arduino Nano (Old Bootloader)', 'arduino:avr:nano:cpu=atmega328old', 'arduino_nano'],
  ['Arduino Mega 2560', 'arduino:avr:mega:cpu=atmega2560'],
  ['Arduino Leonardo', 'arduino:avr:leonardo'],
  ['Arduino Micro', 'arduino:avr:micro'],
  ['Arduino Nano Every', 'arduino:megaavr:nona4809'],
  ['Arduino MKR Zero', 'arduino:samd:mkrzero'],
  ['Arduino Uno R4 Minima', 'arduino:renesas_uno:minima'],
  ['Arduino Uno R4 WiFi', 'arduino:renesas_uno:unor4wifi'],
  ['Arduino Nano ESP32', 'arduino:esp32:nano_nora'],
  ['Arduino Nano RP2040 Connect', 'arduino:mbed_nano:nanorp2040connect'],
  ['Arduino GIGA R1 WiFi', 'arduino:mbed_giga:giga'],
  ...espBoards.map(([type, label, board]) => [label, `${type === 'esp8266_node' ? 'esp8266:esp8266' : 'esp32:esp32'}:${board}`, type]),
];
