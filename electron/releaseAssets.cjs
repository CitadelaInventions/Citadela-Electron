const fs = require('node:fs/promises');
const { createWriteStream } = require('node:fs');
const { createHash } = require('node:crypto');
const { Transform, Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');

const releaseHosts = new Set(['github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com']);
const versionNumber = (tag) => typeof tag === 'string' && /^v?(?:0|[1-9]\d{0,7})(?:\.(?:0|[1-9]\d{0,7})){2}$/.test(tag)
  ? tag.replace(/^v/, '') : null;

function compareVersions(a, b) {
  const left = versionNumber(a)?.split('.').map(Number);
  const right = versionNumber(b)?.split('.').map(Number);
  if (!left || !right) throw new Error('Invalid release version.');
  const firstDifference = left.findIndex((value, index) => value !== right[index]);
  return firstDifference === -1 ? 0 : Math.sign(left[firstDifference] - right[firstDifference]);
}

async function latestRelease(repository, signal, request = fetch) {
  const response = await request(`https://api.github.com/repos/${repository}/releases/latest`, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Citadela-Electron' },
    redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(5500)]),
  });
  if (!response.ok) throw new Error(`GitHub returned HTTP ${response.status}.`);
  const release = await response.json();
  if (release.draft !== false || release.prerelease !== false || !versionNumber(release.tag_name)) {
    throw new Error('GitHub did not return a stable release.');
  }
  return release;
}

function verifiedAsset(release, repository, name) {
  const asset = release.assets?.find((item) => item.name === name && item.state === 'uploaded');
  const url = `https://github.com/${repository}/releases/download/${release.tag_name}/${name}`;
  if (asset?.browser_download_url !== url || !/^sha256:[a-f0-9]{64}$/.test(asset.digest) ||
      !Number.isSafeInteger(asset.size) || asset.size < 4096 || asset.size > 3 * 1024 ** 3) {
    throw new Error(`GitHub has no verified ${name} asset for this release.`);
  }
  return { url, size: asset.size, sha256: asset.digest.slice(7) };
}

async function downloadAsset(asset, destination, signal, report = () => {}, request = fetch) {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(30 * 60 * 1000)]);
  let url = new URL(asset.url);
  let response;
  for (let redirects = 0; redirects < 5; redirects += 1) {
    if (url.protocol !== 'https:' || !releaseHosts.has(url.host) || url.username || url.password) {
      throw new Error('The release download redirected away from GitHub.');
    }
    response = await request(url, { redirect: 'manual', signal: deadline });
    if (response.status < 300 || response.status >= 400) break;
    await response.body?.cancel();
    const location = response.headers.get('location');
    if (!location) throw new Error('The release download has an invalid redirect.');
    url = new URL(location, url);
  }
  if (!response?.ok || !response.body) throw new Error(`Release download failed (HTTP ${response?.status}).`);
  const hash = createHash('sha256');
  let received = 0, lastProgress = -1;
  const verify = new Transform({
    transform(chunk, _encoding, done) {
      received += chunk.length;
      if (received > asset.size) { done(new Error('The release download exceeds its published size.')); return; }
      hash.update(chunk);
      const percent = Math.floor(received * 100 / asset.size);
      if (percent !== lastProgress) { lastProgress = percent; report(percent); }
      done(null, chunk);
    },
  });
  // Reserve the path first so a failed stream cannot remove a pre-existing file.
  await (await fs.open(destination, 'wx')).close();
  try {
    await pipeline(Readable.fromWeb(response.body), verify, createWriteStream(destination), { signal: deadline });
    if (received !== asset.size || hash.digest('hex') !== asset.sha256) {
      throw new Error('The release download did not match the SHA-256 published by GitHub.');
    }
  } catch (error) {
    await fs.rm(destination, { force: true });
    throw error;
  }
}

module.exports = { compareVersions, downloadAsset, latestRelease, verifiedAsset, versionNumber };
