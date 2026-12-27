const fs = require('node:fs/promises');
const path = require('node:path');
const { spawn, execFile } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const { promisify } = require('node:util');
const { latestRelease, verifiedAsset, downloadAsset } = require('./releaseAssets.cjs');
const { powershell, powershellEnv } = require('./windowsUpdate.cjs');

const run = promisify(execFile);
const aiBase = 'http://127.0.0.1:11434';
const cncModel = 'qwen3.5:4b-q4_K_M';
const schematicModel = 'qwen3.5:9b-q3_K_M';
const models = [cncModel, schematicModel];
const jobs = new Map();

async function ollamaExecutable() {
  for (const root of [process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs'),
    process.env.ProgramFiles, process.env.ProgramW6432].filter(Boolean)) {
    const candidate = path.join(root, 'Ollama', 'ollama.exe');
    if (await fs.stat(candidate).then((value) => value.isFile(), () => false)) return candidate;
  }
  return null;
}

async function availableModels(signal, request, base = aiBase) {
  try {
    const response = await request(`${base}/api/tags`, {
      redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(2200)]),
    });
    if (!response.ok) return null;
    const result = await response.json();
    return Array.isArray(result.models) ? result.models : null;
  } catch { return null; }
}

async function installOllama(root, signal, report) {
  await fs.mkdir(root, { recursive: true });
  const folder = await fs.mkdtemp(path.join(root, 'ollama-'));
  try {
    report('Local AI · downloading Ollama');
    const release = await latestRelease('ollama/ollama', signal);
    const asset = verifiedAsset(release, 'ollama/ollama', 'OllamaSetup.exe');
    const installer = path.join(folder, 'OllamaSetup.exe');
    await downloadAsset(asset, installer, signal, (percent) => report(`Local AI · downloading Ollama ${percent}%`));
    const check = [
      '$signature = Get-AuthenticodeSignature -LiteralPath $env:CITADELA_OLLAMA_INSTALLER',
      'if ($signature.Status -ne "Valid" -or $signature.SignerCertificate.GetNameInfo("SimpleName", $false) -ne "Ollama Inc.") { exit 1 }',
    ].join('\n');
    try {
      await run(powershell(), ['-NoProfile', '-NonInteractive', '-Command', check], {
        env: { ...powershellEnv(), CITADELA_OLLAMA_INSTALLER: installer }, signal, windowsHide: true, timeout: 30000,
      });
    } catch { throw new Error('The Ollama installer did not have the expected Windows signature.'); }
    report('Local AI · installing Ollama');
    // Let the vendor installer finish its transaction after it has started.
    await run(installer, ['/VERYSILENT', '/NORESTART', '/SUPPRESSMSGBOXES'], { windowsHide: true });
  } finally { await fs.rm(folder, { recursive: true, force: true, maxRetries: 3 }); }
}

async function startOllama(executable, signal, report, request) {
  report('Local AI · starting Ollama');
  const server = spawn(executable, ['serve'], {
    env: { ...process.env, OLLAMA_HOST: '127.0.0.1:11434' },
    cwd: path.dirname(executable), stdio: 'ignore', windowsHide: true,
  });
  let spawnError;
  server.once('error', (error) => { spawnError = error; });
  server.unref();
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const installed = await availableModels(signal, request);
    if (installed) return installed;
    if (spawnError) throw spawnError;
    await delay(350, undefined, { signal });
  }
  throw new Error('Ollama did not start its local service.');
}

async function pullModel(model, signal, report, request = fetch, base = aiBase) {
  const response = await request(`${base}/api/pull`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, stream: true }), redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(3 * 60 * 60 * 1000)]),
  });
  if (!response.ok || !response.body) throw new Error(`Ollama could not download ${model} (HTTP ${response.status}).`);
  const decoder = new TextDecoder();
  let buffer = '', success = false, last = '';
  function progress(line) {
    if (!line.trim()) return;
    const event = JSON.parse(line);
    if (event.error) throw new Error(`Ollama could not download ${model}: ${String(event.error).slice(0, 150)}`);
    if (event.status === 'success') success = true;
    const status = event.total > 0 ? `${Math.min(100, Math.floor(100 * event.completed / event.total))}%` : event.status;
    if (typeof status === 'string' && status !== last) { last = status; report(`Local AI · ${model} · ${status}`); }
  }
  for await (const chunk of response.body) {
    const lines = (buffer + decoder.decode(chunk, { stream: true })).split('\n');
    buffer = lines.pop();
    for (const line of lines) progress(line);
    if (buffer.length > 65536) throw new Error('Ollama returned incomplete download progress.');
  }
  progress(buffer + decoder.decode());
  if (!success) throw new Error(`Ollama did not finish downloading ${model}.`);
}

function modelsPresent(available = []) {
  return new Set(available.filter(({ size, remote_model: remote }) => size >= 50_000_000 && !remote).map(({ name }) => name));
}

async function repairModels({ root, signal, report, request, base }) {
  report('Checking Ollama for Qwen 9B and 4B…');
  let available = await availableModels(signal, request, base);
  signal.throwIfAborted();
  if (!available) {
    if (base !== aiBase) throw new Error('Ollama is unavailable on the configured local port.');
    let exe = await ollamaExecutable();
    if (!exe) {
      await installOllama(root, signal, report);
      exe = await ollamaExecutable();
      if (!exe) throw new Error('The Ollama installer did not create its local executable.');
    }
    available = await availableModels(signal, request) || await startOllama(exe, signal, report, request);
  }
  const present = modelsPresent(available);
  const missing = models.filter((model) => !present.has(model));
  for (const model of missing) {
    report(`Local AI · preparing ${model}`);
    await pullModel(model, signal, report, request, base);
  }
  if (missing.length) {
    const confirmed = modelsPresent(await availableModels(signal, request, base) ?? []);
    if (models.some((model) => !confirmed.has(model))) {
      throw new Error('Ollama did not confirm both models after downloading. Run AI Integrity to retry.');
    }
  }
  return { installed: [...models], downloaded: missing };
}

async function ensureWindowsAi({ root, signal, report, request = fetch, base = aiBase, interactive = false }) {
  if (!interactive && process.env.CITADELA_LOCAL_AI_PORT) return;
  let job = jobs.get(base);
  if (!job) {
    job = { reports: new Set(), latest: '' };
    jobs.set(base, job);
    job.promise = repairModels({ root, signal, request, base, report: (message) => {
      job.latest = message;
      for (const listener of job.reports) listener(message);
    } }).finally(() => jobs.delete(base));
  }
  job.reports.add(report);
  try {
    if (job.latest) report(job.latest);
    const result = await job.promise;
    if (!interactive && result.downloaded.length) report('Local AI is ready');
    return result;
  } finally { job.reports.delete(report); }
}

module.exports = { cncModel, schematicModel, ensureWindowsAi, pullModel };
