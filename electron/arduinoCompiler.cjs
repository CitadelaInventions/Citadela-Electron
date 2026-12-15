const { execFile } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');

const run = promisify(execFile);

async function compileUnoSketch(source, runtime, cache) {
  if (typeof source !== 'string' || source.length > 100_000 || !source.trim()) {
    throw new Error('Enter an Arduino sketch under 100,000 characters.');
  }
  const cli = path.join(runtime, 'arduino-cli.exe');
  try { await fs.access(cli); }
  catch { throw new Error('The Arduino compiler is missing from this build. You can still load a compiled Uno HEX file.'); }

  const work = await fs.mkdtemp(path.join(os.tmpdir(), 'citadela-uno-'));
  const sketch = path.join(work, 'CircuitSketch');
  const output = path.join(work, 'output');
  try {
    await fs.mkdir(sketch);
    await fs.mkdir(cache, { recursive: true });
    await fs.writeFile(path.join(sketch, 'CircuitSketch.ino'), source, 'utf8');
    const env = { ...process.env,
      ARDUINO_DIRECTORIES_DATA: path.join(runtime, 'data'),
      ARDUINO_DIRECTORIES_DOWNLOADS: path.join(work, 'downloads'),
      ARDUINO_DIRECTORIES_USER: path.join(runtime, 'sketchbook'),
      ARDUINO_BUILD_CACHE_PATH: cache,
      ARDUINO_METRICS_ENABLED: 'false',
    };
    const { stdout, stderr } = await run(cli, ['compile', '--fqbn', 'arduino:avr:uno',
      '--output-dir', output, sketch], { env, cwd: work, timeout: 120_000,
      windowsHide: true, maxBuffer: 256_000 });
    const hex = await fs.readFile(path.join(output, 'CircuitSketch.ino.hex'), 'utf8');
    return { hex, output: [stdout, stderr].filter(Boolean).join('\n').trim().slice(-8000) };
  } catch (error) {
    const detail = error.stderr || error.stdout || error.message;
    throw new Error(String(detail).replaceAll(`${sketch}${path.sep}`, '').trim().slice(-8000));
  } finally {
    await fs.rm(work, { recursive: true, force: true, maxRetries: 5 });
  }
}

module.exports = { compileUnoSketch };
