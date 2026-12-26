const fs = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { promisify } = require('node:util');
const { compareVersions, downloadAsset, latestRelease, verifiedAsset, versionNumber } = require('./releaseAssets.cjs');

const repository = 'CitadelaInventions/Citadela-Electron';
const run = promisify(execFile);
const exists = (file) => fs.stat(file).then((value) => value.isFile(), () => false);

function powershell() {
  return path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}
function powershellEnv() {
  // PowerShell 7 can export module paths incompatible with Windows PowerShell.
  return Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toUpperCase() !== 'PSMODULEPATH'));
}

async function updateTarget(executable, portableFile) {
  if (portableFile && path.isAbsolute(portableFile) && /\.exe$/i.test(portableFile) &&
      portableFile.toLowerCase() !== executable.toLowerCase() && await exists(portableFile)) {
    return { target: portableFile, portable: true };
  }
  if (await exists(path.join(path.dirname(executable), 'Uninstall Citadela Electron.exe'))) {
    return { target: executable, portable: false };
  }
  return null;
}

function selectUpdate(release, currentVersion, damaged, portable) {
  if (release.draft !== false || release.prerelease !== false) return null;
  const version = versionNumber(release.tag_name);
  if (!version) return null;
  const order = compareVersions(version, currentVersion);
  if (order < 0 || (order === 0 && !damaged)) return null;
  const name = `Citadela-Electron-${portable ? '' : 'Setup-'}${version}.exe`;
  return { ...verifiedAsset(release, repository, name), version, repair: order === 0 };
}

async function checkWindowsRelease({ version, target, signal, request }) {
  const release = await latestRelease(repository, signal, request);
  const latest = versionNumber(release.tag_name);
  return { latest, notes: String(release.body ?? '').slice(0, 14000),
    available: compareVersions(latest, version) > 0,
    update: target ? selectUpdate(release, version, false, target.portable) : null };
}

async function clearHealthyBackup(root, target) {
  if (!target?.portable) return;
  const record = path.join(root, 'portable-backup.txt');
  const backup = await fs.readFile(record, 'utf8').catch(() => '');
  const suffix = backup.slice(target.target.length);
  if (backup.startsWith(target.target) && /^\.[\da-f-]{36}\.backup$/.test(suffix)) {
    await fs.rm(backup, { force: true });
    await fs.rm(record, { force: true });
  }
}

async function handoff(root, target, payload, sha256, token, signal, visual = false) {
  const ready = path.join(path.dirname(payload), 'ready');
  const statePath = path.join(path.dirname(payload), 'update.json');
  await fs.writeFile(statePath, JSON.stringify({
    ...target, payload, sha256, token, ready, visual,
    pid: process.pid, parentPid: process.ppid, processPath: process.execPath,
    backupRecord: path.join(root, 'portable-backup.txt'),
  }));
  const script = await fs.readFile(path.join(__dirname, 'windowsUpdate.ps1'), 'utf8');
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const launch = 'Start-Process -FilePath (Join-Path $PSHOME "powershell.exe") ' +
    '-ArgumentList "-NoProfile", "-NonInteractive", "-EncodedCommand", $env:CITADELA_UPDATE_SCRIPT -WindowStyle Hidden';
  await run(powershell(), ['-NoProfile', '-NonInteractive', '-Command', launch], {
    env: { ...powershellEnv(), CITADELA_UPDATE_JOB: statePath, CITADELA_UPDATE_SCRIPT: encoded },
    cwd: root, windowsHide: true, signal, timeout: 10000,
  });
  const deadline = Date.now() + 18000;
  const failurePath = path.join(path.dirname(payload), 'failure.txt');
  while (Date.now() < deadline) {
    if (await exists(ready)) return true;
    if (await exists(failurePath)) break;
    await delay(120, undefined, { signal });
  }
  const detail = await fs.readFile(failurePath, 'utf8').catch(() => '');
  throw new Error(detail ? `Windows could not start the update helper. ${detail.slice(0, 500)}` : 'Windows could not start the update helper.');
}

async function updateWindows({ root, version, target, damaged, signal, report }) {
  if (!target) return false;
  await fs.mkdir(root, { recursive: true });
  if (!damaged) await clearHealthyBackup(root, target).catch(() => {});
  const last = path.join(root, 'last-attempt.json');
  const previous = await fs.readFile(last, 'utf8').then(JSON.parse).catch(() => null);
  if (process.argv.includes('--citadela-recover')) {
    report('The previous update could not finish. Opening Citadela.');
    return false;
  }
  report('Checking GitHub for updates');
  const release = await latestRelease(repository, signal);
  const update = selectUpdate(release, version, damaged, target.portable);
  if (!update) return false;
  if (previous?.version === version && previous.sha256 === update.sha256 && previous.target === target.target &&
      Date.now() - previous.at < 15 * 60 * 1000) {
    report('The last repair did not complete. Opening Citadela.');
    return false;
  }
  return installWindowsRelease({ root, version, target, update, signal, report });
}

async function installWindowsRelease({ root, version, target, update, signal, report, visual = false }) {
  await fs.mkdir(root, { recursive: true });
  const last = path.join(root, 'last-attempt.json');
  const token = randomUUID();
  const work = path.join(root, token);
  const payload = path.join(work, 'CitadelaUpdate.exe');
  await fs.mkdir(work);
  let handedOff = false;
  try {
    const action = update.repair ? 'Downloading repair' : `Downloading Citadela ${update.version}`;
    report(action, 0, 'download');
    await downloadAsset(update, payload, signal, (percent) => report(`${action} · ${percent}%`, percent, 'download'));
    await fs.writeFile(last, JSON.stringify({ version, release: update.version,
      target: target.target, sha256: update.sha256, at: Date.now() }));
    report('Download verified · Windows is preparing the installation', null, 'install');
    handedOff = await handoff(root, target, payload, update.sha256, token, signal, visual);
    return handedOff;
  } finally {
    if (!handedOff) await fs.rm(work, { recursive: true, force: true });
  }
}

module.exports = { checkWindowsRelease, handoff, installWindowsRelease, powershell, powershellEnv,
  selectUpdate, updateTarget, updateWindows };
