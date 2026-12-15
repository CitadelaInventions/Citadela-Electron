import { createHash } from 'node:crypto';
import { createReadStream, constants as fsConstants } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const destination = path.join(projectRoot, 'build', 'local-ai');
const runtimeSource = process.env.CITADELA_OLLAMA_RESOURCES ||
  '/Applications/Ollama.app/Contents/Resources';
const modelSource = process.env.CITADELA_OLLAMA_MODELS ||
  path.join(os.homedir(), '.ollama', 'models');
const modelTag = 'qwen3.5:4b-q4_K_M';
const modelLicenseFile = 'Qwen3.5-4B-LICENSE.txt';
const modelManifestRelative = path.join('manifests', 'registry.ollama.ai',
  'library', 'qwen3.5', '4b-q4_K_M');
const BUNDLE_FORMAT = 2;

async function localizeRuntimeLinks(sourceRoot, stagedRoot, directory = stagedRoot) {
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    const stagedPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      await localizeRuntimeLinks(sourceRoot, stagedRoot, stagedPath);
      continue;
    }
    if (!entry.isSymbolicLink()) continue;
    const target = await fs.readlink(stagedPath);
    if (!path.isAbsolute(target)) continue;
    const relativeToSource = path.relative(sourceRoot, target);
    if (relativeToSource === '..' || relativeToSource.startsWith(`..${path.sep}`) ||
        path.isAbsolute(relativeToSource)) {
      throw new Error(`The Ollama runtime links outside its own bundle: ${stagedPath}`);
    }
    const localTarget = path.join(stagedRoot, relativeToSource);
    await fs.stat(localTarget);
    await fs.unlink(stagedPath);
    await fs.symlink(path.relative(path.dirname(stagedPath), localTarget), stagedPath);
  }
}

async function requiredFile(filename, help) {
  try {
    const details = await fs.stat(filename);
    if (details.isFile()) return details;
  } catch { /* Give the same actionable error for a missing file or directory. */ }
  throw new Error(`${help}\nMissing: ${filename}`);
}

async function sha256(filename) {
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(filename)) digest.update(chunk);
  return digest.digest('hex');
}

function blobName(digest) {
  if (typeof digest !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(digest)) {
    throw new Error('The local Qwen model manifest contains an invalid blob digest.');
  }
  return digest.replace(':', '-');
}

const runtimeBinary = path.join(runtimeSource, 'ollama');
const sourceManifest = path.join(modelSource, modelManifestRelative);
await requiredFile(runtimeBinary,
  'Install the official Ollama macOS app, or set CITADELA_OLLAMA_RESOURCES to its extracted CLI runtime folder.');
await requiredFile(sourceManifest,
  `Run \`ollama pull ${modelTag}\`, or set CITADELA_OLLAMA_MODELS to an Ollama models folder containing that model.`);

const manifestText = await fs.readFile(sourceManifest, 'utf8');
const manifest = JSON.parse(manifestText);
if (manifest.schemaVersion !== 2 || !Array.isArray(manifest.layers) ||
    manifest.layers.length === 0 || !manifest.config?.digest) {
  throw new Error(`The local Qwen model manifest is incomplete. Pull ${modelTag} again.`);
}
const modelLayer = manifest.layers.find((layer) =>
  layer.mediaType === 'application/vnd.ollama.image.model');
const licenseLayer = manifest.layers.find((layer) =>
  layer.mediaType === 'application/vnd.ollama.image.license');
if (!modelLayer || !licenseLayer) {
  throw new Error('The Qwen model or its license is missing from the local Ollama manifest.');
}

const blobs = new Map([manifest.config, ...manifest.layers].map((layer) =>
  [blobName(layer.digest), layer]));
for (const [filename, layer] of blobs) {
  const source = path.join(modelSource, 'blobs', filename);
  const details = await requiredFile(source,
    `A referenced model blob is missing. Pull ${modelTag} again.`);
  if (details.size !== layer.size) throw new Error(`Model blob has the wrong size: ${filename}`);
}

const runtimeHash = await sha256(runtimeBinary);
const manifestHash = createHash('sha256').update(manifestText).digest('hex');
const markerFile = path.join(destination, 'PREPARED.json');
try {
  const marker = JSON.parse(await fs.readFile(markerFile, 'utf8'));
  const stagedModel = path.join(destination, 'models', 'blobs', blobName(modelLayer.digest));
  const stagedBinary = path.join(destination, 'ollama', 'ollama');
  const stagedLicense = path.join(destination, 'licenses', modelLicenseFile);
  if (marker.bundleFormat === BUNDLE_FORMAT && marker.model === modelTag &&
      marker.runtimeSha256 === runtimeHash && marker.manifestSha256 === manifestHash &&
      (await fs.stat(stagedModel)).size === modelLayer.size &&
      (await fs.stat(stagedLicense)).size === licenseLayer.size &&
      (await fs.stat(stagedBinary)).size === (await fs.stat(runtimeBinary)).size) {
    console.log('Bundled local AI is already prepared in build/local-ai.');
    process.exit(0);
  }
} catch { /* Prepare a new staging folder. */ }

await fs.rm(destination, { recursive: true, force: true });
await fs.mkdir(destination, { recursive: true });
try {
  // Ollama's binary loads peer dylibs, runners, and Metal payloads from this folder.
  // Copy the whole official runtime instead of copying only its executable.
  await fs.cp(runtimeSource, path.join(destination, 'ollama'),
    { recursive: true, preserveTimestamps: true });
  await localizeRuntimeLinks(runtimeSource, path.join(destination, 'ollama'));
  await fs.chmod(path.join(destination, 'ollama', 'ollama'), 0o755);

  const stagedModels = path.join(destination, 'models');
  await fs.mkdir(path.join(stagedModels, 'blobs'), { recursive: true });
  await fs.mkdir(path.dirname(path.join(stagedModels, modelManifestRelative)),
    { recursive: true });
  for (const [filename] of blobs) {
    const source = path.join(modelSource, 'blobs', filename);
    const target = path.join(stagedModels, 'blobs', filename);
    // Ollama blobs are content-addressed and immutable. A hard link keeps the
    // temporary staging tree small on the build Mac; the packager copies the
    // bytes into the app. Copy across volumes when hard links are unavailable.
    try {
      await fs.link(source, target);
    } catch (error) {
      if (!['EXDEV', 'EPERM', 'EACCES', 'ENOTSUP', 'EOPNOTSUPP'].includes(error.code)) {
        throw error;
      }
      await fs.copyFile(source, target, fsConstants.COPYFILE_FICLONE);
    }
    if (await sha256(target) !== filename.slice('sha256-'.length)) {
      throw new Error(`Model blob failed SHA-256 verification: ${filename}`);
    }
  }
  await fs.writeFile(path.join(stagedModels, modelManifestRelative), manifestText);
  const sourceMetadata = path.join(modelSource, 'metadata',
    `${blobName(modelLayer.digest)}.json`);
  try {
    await fs.mkdir(path.join(stagedModels, 'metadata'), { recursive: true });
    await fs.copyFile(sourceMetadata,
      path.join(stagedModels, 'metadata', path.basename(sourceMetadata)));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  const notices = path.join(destination, 'licenses');
  await fs.mkdir(notices);
  await fs.copyFile(path.join(projectRoot, 'licenses', 'LOCAL_AI_NOTICES.md'),
    path.join(notices, 'LOCAL_AI_NOTICES.md'));
  await fs.copyFile(path.join(projectRoot, 'licenses', 'Ollama-MIT.txt'),
    path.join(notices, 'Ollama-MIT.txt'));
  await fs.copyFile(path.join(stagedModels, 'blobs', blobName(licenseLayer.digest)),
    path.join(notices, modelLicenseFile));

  await fs.writeFile(markerFile, JSON.stringify({
    bundleFormat: BUNDLE_FORMAT,
    model: modelTag, runtimeSha256: runtimeHash,
    manifestSha256: manifestHash, modelSha256: modelLayer.digest,
  }, null, 2));
  console.log(`Bundled local AI prepared in build/local-ai (${modelTag}).`);
} catch (error) {
  await fs.rm(destination, { recursive: true, force: true });
  throw error;
}
