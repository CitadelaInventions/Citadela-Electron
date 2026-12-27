const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { promisify } = require('node:util');
const { execFile } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { checkIntegrity, fileDigest } = require('../electron/buildIntegrity.cjs');
const { downloadAsset } = require('../electron/releaseAssets.cjs');
const { checkWindowsRelease, selectUpdate, handoff } = require('../electron/windowsUpdate.cjs');
const { cncModel, schematicModel, ensureWindowsAi, pullModel } = require('../electron/windowsAiSetup.cjs');

async function fixture() {
  const [root, target, payload, sha256, token] = process.argv.slice(3);
  assert.ok(await handoff(root, { target, portable: true }, payload, sha256, token, new AbortController().signal));
}

async function main() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'citadela-maintenance-'));
  const signal = new AbortController().signal;
  try {
    const bytes = Buffer.alloc(8192, 1);
    const source = path.join(root, 'release');
    await fs.writeFile(source, bytes);
    const digest = await fileDigest(source);
    const release = { tag_name: 'v0.51.0', draft: false, prerelease: false, assets: [
      'Citadela-Electron-0.51.0.exe', 'Citadela-Electron-Setup-0.51.0.exe',
    ].map((name) => ({ name, state: 'uploaded', size: bytes.length, digest: `sha256:${digest}`,
      browser_download_url: `https://github.com/CitadelaInventions/Citadela-Electron/releases/download/v0.51.0/${name}` })) };
    const update = selectUpdate(release, '0.50.0', false, true);
    const feed = await checkWindowsRelease({ version: '0.50.0', target: { portable: true }, signal,
      request: async () => Response.json({ ...release, body: 'New editor tools.' }) });
    assert.deepEqual({ latest: feed.latest, notes: feed.notes, available: feed.available },
      { latest: '0.51.0', notes: 'New editor tools.', available: true });
    assert.ok(update.url.endsWith('Citadela-Electron-0.51.0.exe'));
    assert.ok(selectUpdate(release, '0.50.0', false, false).url.endsWith('Setup-0.51.0.exe'));
    assert.equal(selectUpdate(release, '0.51.0', false, true), null);
    assert.equal(selectUpdate(release, '0.51.0', true, true).repair, true);
    assert.equal(selectUpdate(release, '0.51.1', true, true), null);
    assert.equal(selectUpdate({ ...release, prerelease: true }, '0.50.0', false, true), null);
    assert.throws(() => selectUpdate({ ...release, assets: [] }, '0.50.0', false, true), /no verified/);
    const payload = path.join(root, 'checked.exe');
    await downloadAsset(update, payload, signal, () => {}, async (url) => url.host === 'github.com'
      ? new Response(null, { status: 302, headers: { location: 'https://release-assets.githubusercontent.com/update' } })
      : new Response(bytes));
    assert.equal(await fileDigest(payload), digest);
    await assert.rejects(downloadAsset({ ...update, sha256: '0'.repeat(64) }, path.join(root, 'bad.exe'), signal,
      () => {}, async () => new Response(bytes)), /did not match/);
    await assert.rejects(fs.access(path.join(root, 'bad.exe')), { code: 'ENOENT' });
    await assert.rejects(downloadAsset(update, path.join(root, 'bad.exe'), signal, () => {}, async () =>
      new Response(null, { status: 302, headers: { location: 'https://example.com/any.exe' } })), /away from GitHub/);

    await fs.writeFile(path.join(root, 'integrity.json'), JSON.stringify({ version: '0.51.0', files: [
      ['resources', 'checked.exe', digest],
    ] }));
    assert.deepEqual(await checkIntegrity(root, root, '0.51.0'), []);
    await fs.writeFile(payload, 'damaged');
    assert.deepEqual(await checkIntegrity(root, root, '0.51.0'), ['checked.exe']);
    await fs.rm(payload);
    assert.deepEqual(await checkIntegrity(root, root, '0.51.0'), ['checked.exe']);

    const requests = [];
    const installed = await ensureWindowsAi({ root, signal, report: () => {}, request: async (url, options) => {
      if (url.endsWith('/api/tags')) return Response.json({ models: [{ name: cncModel, size: 2e9 },
        ...(requests.length ? [{ name: schematicModel, size: 4e9 }] : [])] });
      requests.push(JSON.parse(options.body));
      return new Response('{"status":"downloading","total":10,"completed":4}\n{"status":"success"}\n');
    } });
    assert.deepEqual(requests, [{ model: schematicModel, stream: true }]);
    assert.deepEqual(installed.downloaded, [schematicModel]);
    const existing = await ensureWindowsAi({ root, signal, interactive: true, base: 'http://127.0.0.1:1234', report: () => {}, request: async (url) => {
      assert.equal(url, 'http://127.0.0.1:1234/api/tags');
      return Response.json({ models: [cncModel, schematicModel].map((name) => ({ name, size: 3e9 })) });
    } });
    assert.deepEqual(existing.downloaded, []);
    await assert.rejects(pullModel(cncModel, signal, () => {}, async () =>
      new Response('{"status":"downloading"}\n')), /did not finish/);

    if (process.platform === 'win32') {
      const windows = path.join(process.env.SystemRoot, 'System32');
      const token = randomUUID();
      const work = path.join(root, token);
      await fs.mkdir(work);
      const staged = path.join(work, 'replacement.exe');
      const target = path.join(root, 'Citadela Проба.exe');
      await fs.copyFile(path.join(windows, 'rundll32.exe'), staged);
      await fs.copyFile(path.join(windows, 'where.exe'), target);
      const before = await fileDigest(target), after = await fileDigest(staged);
      await promisify(execFile)(process.execPath, [__filename, 'fixture', root, target, staged, after, token],
        { windowsHide: true, timeout: 24000 });
      const backup = `${target}.${token}.backup`;
      for (let attempt = 0; attempt < 70; attempt += 1) {
        if (await fileDigest(target).catch(() => '') === after && await fileDigest(backup).catch(() => '') === before) break;
        await delay(100);
      }
      const progress = await fs.readFile(path.join(work, 'ready'), 'utf8').catch(() => 'missing');
      const failure = await fs.readFile(path.join(work, 'failure.txt'), 'utf8').catch(() => 'none');
      assert.equal(await fileDigest(target), after, `Portable executable was not replaced. Helper: ${progress}; error: ${failure}`);
      assert.equal(await fileDigest(backup), before);
    }
    console.log('Windows maintenance passed stable-version selection, verified download, integrity, local model repair and portable replacement.');
  } finally { await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
}

if (process.argv[2] === 'fixture') void fixture();
else void main();
