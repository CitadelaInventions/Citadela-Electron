import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { unzipSync } from 'fflate';

const root = path.resolve(import.meta.dirname, '..');
const runtime = path.join(root, 'build', 'arduino');
const downloads = path.join(root, 'build', 'arduino-downloads');
const cli = path.join(runtime, 'arduino-cli.exe');
const data = path.join(runtime, 'data');
const sketchbook = path.join(runtime, 'sketchbook');
const coreVersion = '1.8.6';
const cliVersion = '1.6.0';
const platform = path.join(data, 'packages', 'arduino', 'hardware', 'avr', coreVersion, 'platform.txt');
const marker = path.join(runtime, 'version.txt');

if (process.platform !== 'win32' || process.arch !== 'x64') {
  throw new Error('Prepare the Arduino toolchain on Windows x64.');
}

async function exists(file) {
  return fs.stat(file).then((entry) => entry.isFile(), (error) => {
    if (error.code === 'ENOENT') return false;
    throw error;
  });
}

await fs.mkdir(runtime, { recursive: true });
if (!await exists(cli) || !await exists(marker) ||
    (await fs.readFile(marker, 'utf8')).trim() !== cliVersion) {
  const url = `https://github.com/arduino/arduino-cli/releases/download/v${cliVersion}/arduino-cli_${cliVersion}_Windows_64bit.zip`;
  const response = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw new Error(`Arduino CLI download returned HTTP ${response.status}.`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const digest = createHash('sha256').update(bytes).digest('hex');
  if (digest !== '2769b9b282ce597db9679d8ec14d726d57004ca4205ef4d7a795bf36b6cdc9d8') {
    throw new Error('The Arduino CLI archive failed SHA-256 verification.');
  }
  const files = unzipSync(bytes);
  for (const [filename, file] of Object.entries(files)) {
    if (filename === 'arduino-cli.exe' || /^LICENSE(?:\.|$)/i.test(filename)) {
      await fs.writeFile(path.join(runtime, filename), file);
    }
  }
  if (!await exists(cli)) throw new Error('Arduino CLI was missing from the archive.');
  await fs.writeFile(marker, `${cliVersion}\n`);
}

const env = { ...process.env, ARDUINO_DIRECTORIES_DATA: data,
  ARDUINO_DIRECTORIES_DOWNLOADS: downloads,
  ARDUINO_DIRECTORIES_USER: sketchbook, ARDUINO_METRICS_ENABLED: 'false' };
const run = (args) => new Promise((resolve, reject) => {
  const child = spawn(cli, args, { env, windowsHide: true, stdio: 'inherit' });
  child.once('error', reject);
  child.once('exit', (code) => code === 0 ? resolve() :
    reject(new Error(`Arduino CLI ${args[0]} exited with code ${code}.`)));
});

if (!await exists(platform)) {
  await run(['core', 'update-index']);
  await run(['core', 'install', `arduino:avr@${coreVersion}`, '--skip-post-install']);
}
if (!await exists(path.join(sketchbook, 'libraries', 'Servo', 'src', 'Servo.h'))) {
  await run(['lib', 'install', 'Servo@1.2.2']);
}
if (!await exists(platform)) throw new Error('The Arduino AVR core was not installed.');
console.log(`Prepared Arduino CLI ${cliVersion} and AVR Boards ${coreVersion}.`);
