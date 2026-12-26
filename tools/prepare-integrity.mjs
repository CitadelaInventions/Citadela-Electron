import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import integrity from '../electron/buildIntegrity.cjs';

const version = JSON.parse(await readFile('package.json', 'utf8')).version;
const files = [];
async function add(area, source, name = source) {
  files.push([area, name, await integrity.fileDigest(source)]);
}
async function addDirectory(area, directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const child = `${directory}/${entry.name}`;
    if (entry.isDirectory()) await addDirectory(area, child);
    else if (entry.isFile()) await add(area, child);
  }
}
await addDirectory('app', 'dist');
await addDirectory('app', 'electron');
for (const name of ['esp_emu.mjs', 'esp_emu_bg.wasm', 'esp_cosim_pb.mjs', 'LICENSE', 'version.txt']) {
  await add('resources', `build/esp-emulator/${name}`, `esp-emulator/${name}`);
}
await add('resources', 'electron/espFirmwareWorker.cjs', 'esp-emulator/worker.cjs');
const arduinoRoot = 'build/arduino';
for (const relative of ['arduino-cli.exe', 'data/packages/arduino/hardware/avr/1.8.6/boards.txt',
  'data/packages/arduino/hardware/avr/1.8.6/platform.txt',
  'data/packages/arduino/hardware/avr/1.8.6/cores/arduino/Arduino.h',
  'data/packages/arduino/tools/avr-gcc/7.3.0-atmel3.6.1-arduino7/bin/avr-gcc.exe']) {
  await add('resources', path.posix.join(arduinoRoot, relative), `arduino/${relative}`);
}
const serialBinding = 'node_modules/@serialport/bindings-cpp/prebuilds/win32-x64';
for (const entry of await readdir(serialBinding)) {
  if (entry.endsWith('.node')) await add('resources', `${serialBinding}/${entry}`, `app.asar.unpacked/${serialBinding}/${entry}`);
}
await writeFile('build/integrity.json', JSON.stringify({ version, files }));
