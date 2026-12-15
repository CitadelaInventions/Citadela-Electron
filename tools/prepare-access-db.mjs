import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const root = path.resolve(import.meta.dirname, '..');
const output = path.join(root, 'build', 'access-db');
const jar = path.join(output, 'jackcess-5.2.0.jar');
const bridge = path.join(output, 'bridge');
const runtime = path.join(output, 'runtime');
const runtimeJava = path.join(runtime, 'bin', 'java');
const expectedJarSha256 = '9451d6f336cfaa82f5af178d5f6668b933cda4f27e261f29a1faa83630f95775';
const jarUrl = 'https://repo.maven.apache.org/maven2/io/github/spannm/jackcess/5.2.0/jackcess-5.2.0.jar';
const licenseUrl = 'https://raw.githubusercontent.com/spannm/jackcess/jackcess-5.2.0/LICENSE.txt';

if (process.platform !== 'darwin' || process.arch !== 'arm64') {
  throw new Error('Prepare the Access database bridge on an Apple Silicon Mac.');
}
await fs.mkdir(output, { recursive: true });

async function download(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(45_000) });
  if (!response.ok) throw new Error(`Could not download ${url}: HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

async function jarIsValid() {
  try {
    const bytes = await fs.readFile(jar);
    return createHash('sha256').update(bytes).digest('hex') === expectedJarSha256;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

if (!await jarIsValid()) {
  const bytes = await download(jarUrl);
  const actual = createHash('sha256').update(bytes).digest('hex');
  if (actual !== expectedJarSha256) {
    throw new Error(`Jackcess JAR checksum mismatch: ${actual}`);
  }
  await fs.writeFile(jar, bytes);
}

const license = path.join(output, 'LICENSE-Jackcess.txt');
try { await fs.access(license); }
catch (error) {
  if (error.code !== 'ENOENT') throw error;
  await fs.writeFile(license, await download(licenseUrl));
}

const bridgeTemp = path.join(output, 'bridge-building');
await fs.rm(bridgeTemp, { recursive: true, force: true });
await fs.mkdir(bridgeTemp);
try {
  await run('javac', ['-encoding', 'UTF-8', '-cp', jar, '-d', bridgeTemp,
    path.join(root, 'tools', 'AccessLibraryBridge.java')], { timeout: 60_000 });
  await fs.rm(bridge, { recursive: true, force: true });
  await fs.rename(bridgeTemp, bridge);
} finally {
  await fs.rm(bridgeTemp, { recursive: true, force: true });
}

try { await fs.access(runtimeJava); }
catch (error) {
  if (error.code !== 'ENOENT') throw error;
  const runtimeTemp = path.join(output, 'runtime-building');
  await fs.rm(runtimeTemp, { recursive: true, force: true });
  try {
    await run('jlink', ['--add-modules', 'java.base,java.scripting,java.sql',
      '--strip-debug', '--no-header-files', '--no-man-pages', '--compress=2',
      '--output', runtimeTemp], { timeout: 120_000 });
    await fs.rm(runtime, { recursive: true, force: true });
    await fs.rename(runtimeTemp, runtime);
  } finally {
    await fs.rm(runtimeTemp, { recursive: true, force: true });
  }
}

await run(runtimeJava, ['-cp', `${bridge}${path.delimiter}${jar}`,
  'AccessLibraryBridge'], { timeout: 10_000 }).then(() => {
  throw new Error('The bridge unexpectedly accepted missing arguments.');
}, (error) => {
  if (error.code !== 1 || !String(error.stderr).includes('Usage: AccessLibraryBridge')) {
    throw error;
  }
});

console.log(`Prepared Access bridge at ${path.relative(root, output)}.`);
