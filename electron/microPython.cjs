const fs = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { SerialPort } = require('serialport');

const exec = promisify(execFile);
const offsets = { esp32: 0x1000, esp32wrover: 0x1000, esp32s2: 0x1000, esp32s3: 0, esp32c3: 0,
  esp32c5: 0, esp32c6: 0, esp32h2: 0, esp32p4: 0, nano_nora: 0 };

function target(fqbn) {
  const [owner, platform, name] = String(fqbn).split(':');
  if (!((owner === 'esp32' && platform === 'esp32') ||
    (owner === 'arduino' && platform === 'esp32' && name === 'nano_nora')) || !Object.hasOwn(offsets, name)) {
    throw new Error('Choose a supported MicroPython ESP32 board or Arduino Nano ESP32.');
  }
  return { chip: { nano_nora: 'esp32s3', esp32wrover: 'esp32' }[name] ?? name, offset: offsets[name] };
}

async function esptool(data) {
  for (const owner of ['esp32', 'arduino']) {
    const root = path.join(data, 'packages', owner, 'tools', 'esptool_py');
    const versions = await fs.readdir(root).catch(() => []);
    for (const version of versions.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))) {
      const file = path.join(root, version, 'esptool.exe');
      if (await fs.stat(file).then((entry) => entry.isFile(), () => false)) return { file, separator: Number(version.split('.')[0]) >= 5 ? '-' : '_' };
    }
  }
  throw new Error('Install the ESP32 board tools in Board Manager first.');
}

async function flash(data, port, input) {
  const { chip, offset } = target(input.fqbn);
  if (typeof input.image !== 'string' || path.extname(input.image).toLowerCase() !== '.bin') throw new Error('Choose the official MicroPython BIN for this exact board.');
  const size = (await fs.stat(input.image)).size;
  if (size < 4096 || size > 32 * 1024 ** 2) throw new Error('The firmware image has an unexpected size.');
  const tool = await esptool(data);
  const args = ['--chip', chip, '--port', port, '--baud', '115200'];
  async function run(suffix) {
    try { return (await exec(tool.file, [...args, ...suffix], { windowsHide: true, timeout: 240000 })).stdout; }
    catch (error) { throw new Error((error.stderr || error.stdout || error.message).slice(-6000)); }
  }
  if (input.erase) await run([`erase${tool.separator}flash`]);
  return run([`write${tool.separator}flash`, `0x${offset.toString(16)}`, input.image]);
}

function uploadProgram(source) {
  const raw = Buffer.from(source, 'utf8');
  const chunks = [];
  for (let at = 0; at < raw.length; at += 480) chunks.push(raw.subarray(at, at + 480).toString('base64'));
  return `import os, binascii
with open('.citadela-main.py', 'wb') as f:
${chunks.map((chunk) => `    f.write(binascii.a2b_base64('${chunk}'))`).join('\n')}
try:
    os.remove('.citadela-main.old')
except OSError:
    pass
try:
    os.rename('main.py', '.citadela-main.old')
except OSError:
    pass
try:
    os.rename('.citadela-main.py', 'main.py')
except OSError:
    try:
        os.rename('.citadela-main.old', 'main.py')
    except OSError:
        pass
    raise
print('Citadela Python uploaded')
`;
}

async function upload(portName, input) {
  target(input.fqbn);
  if (typeof input.source !== 'string' || !input.source.trim() || Buffer.byteLength(input.source) > 40000) {
    throw new Error('Enter a Python script under 40 KB.');
  }
  const port = new SerialPort({ path: portName, baudRate: 115200, autoOpen: false, hupcl: false });
  let text = '', pending;
  port.on('data', (data) => { text = (text + data.toString()).slice(-8192); pending?.(); });
  port.on('error', () => { pending?.(); });
  const operation = (name, ...args) => new Promise((resolve, reject) => port[name](...args, (error) => error ? reject(error) : resolve()));
  const wait = (test, timeout, message) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending = undefined; reject(new Error(message)); }, timeout);
    pending = () => {
      if (!test(text)) return;
      clearTimeout(timer); pending = undefined; resolve();
    };
    pending();
  });
  await operation('open');
  try {
    await operation('write', '\r\x03\x03\r\x01');
    await wait((value) => /raw REPL[\s\S]*>/.test(value), 4500, 'MicroPython raw REPL did not respond. Verify the firmware and serial port.');
    text = '';
    const code = Buffer.from(uploadProgram(input.source));
    for (let at = 0; at < code.length; at += 160) {
      await operation('write', code.subarray(at, at + 160));
      await operation('drain');
      await new Promise((resolve) => setTimeout(resolve, 16));
    }
    await operation('write', '\x04');
    await wait((value) => value.includes('\x04\x04>') || /\x04[\s\S]+\x04>/.test(value), 10000, 'Timed out writing main.py.');
    if (!text.includes('Citadela Python uploaded')) throw new Error(text.replace(/[\x00-\x09]/g, '').slice(-1200));
    await operation('write', '\x02\x04');
    return 'Uploaded main.py and restarted MicroPython.';
  } finally { if (port.isOpen) await operation('close'); }
}

module.exports = { flash, upload, target, uploadProgram };
