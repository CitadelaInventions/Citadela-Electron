const fs = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { createHash } = require('node:crypto');
const { SerialPort } = require('serialport');
const microPython = require('./microPython.cjs');

const run = promisify(execFile);
const indexes = [
  'https://espressif.github.io/arduino-esp32/package_esp32_index.json',
  'https://arduino.esp8266.com/stable/package_esp8266com_index.json',
].join(',');
const fqbnPattern = /^[a-z0-9_][\w.-]*:[\w.-]+:[\w.-]+(?::[\w.-]+=[\w.-]+(?:,[\w.-]+=[\w.-]+)*)?$/i;
const libraryPattern = /^[\w][\w .+()'-]{0,100}$/u;
const boardPort = /^COM[1-9]\d{0,3}$/i;

function validBoard(fqbn) {
  if (typeof fqbn !== 'string' || fqbn.length > 200 || !fqbnPattern.test(fqbn)) throw new Error('Choose a valid Arduino board.');
  return fqbn.split(':').slice(0, 2).join(':');
}

function clean(value, limit = 160) { return String(value ?? '').slice(0, limit); }

function compilerDirectory(root) {
  const profile = path.dirname(root);
  const local = process.platform === 'win32' && process.env.LOCALAPPDATA;
  // Espressif uses deeply nested SDK paths and Windows batch steps that fail on paths with spaces.
  if (local && (/\s/.test(profile) || profile.length > 52)) {
    const key = createHash('sha256').update(profile.toLowerCase()).digest('hex').slice(0, 8);
    return path.join(local, 'CitadelaIDE', key);
  }
  return path.join(profile, 'ide');
}

function createIde({ runtime, root, getCncState, simulateEsp }) {
  const cli = path.join(runtime, 'arduino-cli.exe');
  const compiler = compilerDirectory(root);
  const data = path.join(compiler, 'data');
  const user = path.join(root, 'sketchbook');
  const cache = path.join(compiler, 'cache');
  let initializing, busy = false, monitor;
  const env = { ...process.env, ARDUINO_DIRECTORIES_DATA: data,
    ARDUINO_DIRECTORIES_USER: user, ARDUINO_DIRECTORIES_DOWNLOADS: path.join(root, 'downloads'),
    ARDUINO_BUILD_CACHE_PATH: cache, ARDUINO_METRICS_ENABLED: 'false' };
  const exists = (file) => fs.stat(file).then(auto => auto.isFile(), () => false);

  async function seed() {
    if (!await exists(cli)) throw new Error('Arduino CLI is missing. Run the Windows build workflow to restore the compiler.');
    await fs.mkdir(root, { recursive: true });
    const marker = path.join(data, '.bundled-avr-1.8.6');
    if (await exists(marker)) return;
    const legacy = path.join(root, 'data');
    if (await fs.stat(legacy).then((entry) => entry.isDirectory(), () => false)) {
      await fs.cp(legacy, data, { recursive: true, force: false });
    }
    await Promise.all([
      fs.cp(path.join(runtime, 'data'), data, { recursive: true, force: false }),
      fs.cp(path.join(runtime, 'sketchbook'), user, { recursive: true, force: false }),
      fs.mkdir(cache, { recursive: true }),
    ]);
    await fs.writeFile(marker, '1.8.6');
  }

  async function command(args, { json = false, timeout = 120000 } = {}) {
    try {
      const { stdout, stderr } = await run(cli, [...args, ...(json ? ['--json'] : [])], {
        cwd: compiler, env, windowsHide: true, timeout, maxBuffer: 32 * 1024 ** 2,
      });
      return json ? JSON.parse(stdout) : [stdout, stderr].filter(Boolean).join('\n').trim().slice(-12000);
    } catch (error) {
      throw new Error(clean([error.stderr, error.stdout].filter(Boolean).join('\n').trim() || error.message, 12000));
    }
  }

  async function openPort(port) {
    if (typeof port !== 'string' || !boardPort.test(port)) throw new Error('Choose a serial COM port.');
    const cnc = await getCncState();
    if (cnc?.connected && cnc.path?.toUpperCase() === port.toUpperCase()) {
      throw new Error('This port is in use by CNC. Choose the microcontroller port.');
    }
    if (!(await SerialPort.list()).some((item) => item.path.toUpperCase() === port.toUpperCase())) {
      throw new Error('The board port is no longer available.');
    }
    return port;
  }

  async function closeMonitor() {
    if (monitor?.isOpen) await new Promise((resolve, reject) => monitor.close((error) => error ? reject(error) : resolve()));
    monitor = null;
  }

  async function compile(request, upload, runEsp = false) {
    validBoard(request.fqbn);
    if (typeof request.source !== 'string' || !request.source.trim() || request.source.length > 100000) {
      throw new Error('Enter a sketch under 100,000 characters.');
    }
    const work = await fs.mkdtemp(path.join(compiler, 'sketch-'));
    const sketch = path.join(work, 'CitadelaSketch'), output = path.join(work, 'build');
    try {
      await fs.mkdir(sketch);
      await fs.writeFile(path.join(sketch, 'CitadelaSketch.ino'), request.source);
      const timeout = request.fqbn.startsWith('esp32:esp32:') ? 600000 : 300000;
      let log = await command(['compile', '--fqbn', request.fqbn, '--output-dir', output, sketch], { timeout });
      if (upload) {
        const port = await openPort(request.port);
        if (monitor?.path.toUpperCase() === port.toUpperCase()) await closeMonitor();
        log += '\n' + await command(['upload', '--fqbn', request.fqbn, '--port', port, '--input-dir', output, sketch],
          { timeout: 180000 });
      }
      if (runEsp) return { output: log.trim(), ...await simulateEsp(request, output) };
      const hex = await fs.readFile(path.join(output, 'CitadelaSketch.ino.hex'), 'utf8').catch(() => null);
      return { output: log.trim(), hex };
    } finally { await fs.rm(work, { recursive: true, force: true, maxRetries: 5 }); }
  }

  async function libraries() {
    const result = await command(['lib', 'list'], { json: true });
    return (result.installed_libraries ?? []).slice(0, 200).map(({ library }) => ({
      name: clean(library.name), description: clean(library.sentence, 240), version: clean(library.version, 48),
      headers: (library.provides_includes ?? []).filter((name) => /^[\w./+-]+\.h(?:pp)?$/i.test(name) &&
        !name.split('/').includes('..')).slice(0, 12),
    }));
  }

  async function request(action, input = {}, emit = () => {}) {
    if (action === 'ports') {
      const cnc = await getCncState();
      return (await SerialPort.list()).filter(({ path: port }) =>
        boardPort.test(port) && (!cnc?.connected || cnc.path?.toUpperCase() !== port.toUpperCase()))
        .map((port) => ({ path: port.path, label: clean(port.manufacturer || port.friendlyName || 'Serial device') }));
    }
    if (action === 'monitor-close') { await closeMonitor(); return true; }
    if (action === 'monitor-send') {
      if (!monitor?.isOpen || typeof input.text !== 'string' || input.text.length > 256) throw new Error('Open the serial monitor first.');
      await new Promise((resolve, reject) => monitor.write(`${input.text}\n`, (error) => error ? reject(error) : resolve()));
      return true;
    }
    if (action === 'monitor-open') {
      if (busy) throw new Error('Wait for the current IDE operation.');
      const port = await openPort(input.port);
      const baudRate = Number(input.baud);
      if (!Number.isInteger(baudRate) || baudRate < 300 || baudRate > 2000000) throw new Error('Choose a supported serial baud rate.');
      await closeMonitor();
      monitor = new SerialPort({ path: port, baudRate, autoOpen: false });
      monitor.on('data', (data) => emit(data.toString('utf8')));
      monitor.on('error', (error) => emit(`\nSerial error: ${error.message}\n`));
      await new Promise((resolve, reject) => monitor.open((error) => error ? reject(error) : resolve()));
      return true;
    }
    if (busy) throw new Error('Wait for the current IDE operation.');
    busy = true;
    try {
      initializing ||= seed().catch((error) => { initializing = null; throw error; });
      await initializing;
      if (action === 'compile' || action === 'upload') return await compile(input, action === 'upload');
      if (action === 'esp-run') return await compile(input, false, true);
      if (action === 'python-flash' || action === 'python-upload') {
        const port = await openPort(input.port);
        if (monitor?.path.toUpperCase() === port.toUpperCase()) await closeMonitor();
        return action === 'python-flash' ? await microPython.flash(data, port, input) : await microPython.upload(port, input);
      }
      if (action === 'libraries') return await libraries();
      if (action === 'library-index') { await command(['lib', 'update-index'], { timeout: 180000 }); return true; }
      if (action === 'library-search') {
        const query = typeof input.query === 'string' && input.query.trim();
        if (!query || !libraryPattern.test(query)) return [];
        const result = await command(['lib', 'search', query], { json: true });
        return (result.libraries ?? []).slice(0, 30).map((library) => ({
          name: clean(library.name), version: clean(library.latest?.version, 48),
          description: clean(library.latest?.sentence, 220),
        }));
      }
      if (action === 'library-install') {
        if (typeof input.name !== 'string' || !libraryPattern.test(input.name)) throw new Error('Select a library from the index.');
        await command(['lib', 'install', input.name], { timeout: 300000 });
        return await libraries();
      }
      if (action === 'boards') {
        const query = typeof input.query === 'string' && input.query.trim();
        const result = await command(['board', 'listall', ...(query && libraryPattern.test(query) ? [query] : [])], { json: true });
        return (result.boards ?? []).slice(0, 160).map(({ name, fqbn }) => [clean(name), clean(fqbn, 200)]);
      }
      if (action === 'core-install') {
        const platform = validBoard(input.fqbn);
        if (!/^(arduino:[\w.-]+|esp32:esp32|esp8266:esp8266)$/.test(platform)) {
          throw new Error('Board packages come from the Arduino and Espressif indexes.');
        }
        await command(['core', 'update-index', '--additional-urls', indexes], { timeout: 180000 });
        return await command(['core', 'install', platform, '--additional-urls', indexes, '--skip-post-install'], { timeout: 900000 });
      }
      throw new Error('Unsupported IDE command.');
    } finally { busy = false; }
  }
  return { request, closeMonitor };
}

module.exports = { createIde, validBoard };
