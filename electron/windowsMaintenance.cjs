const path = require('node:path');
const { checkIntegrity } = require('./buildIntegrity.cjs');
const { updateTarget, updateWindows } = require('./windowsUpdate.cjs');
const { ensureWindowsAi } = require('./windowsAiSetup.cjs');

async function maintainWindows({ app, signal, report, showMaintenance }) {
  const root = path.join(app.getPath('userData'), 'maintenance');
  const version = app.getVersion();
  report('Checking app integrity');
  const problems = await checkIntegrity(app.getAppPath(), process.resourcesPath, version).catch(() => ['Build integrity manifest']);
  if (signal.aborted) return false;
  try {
    const target = await updateTarget(process.execPath, process.env.PORTABLE_EXECUTABLE_FILE);
    if (await updateWindows({ root, version, target, damaged: problems.length > 0, signal, report })) return true;
  } catch (error) {
    if (signal.aborted) return false;
    console.warn('Citadela update check:', error.message);
    showMaintenance('Update check unavailable. Citadela will retry on the next launch.');
  }
  if (problems.length) {
    console.warn('Citadela package integrity:', problems.slice(0, 12).join(', '));
    showMaintenance(`Some app files need repair (${problems.length}). Citadela will retry on the next launch.`);
  }
  if (!signal.aborted) {
    void ensureWindowsAi({ root, signal, report: showMaintenance }).catch((error) => {
      if (!signal.aborted) showMaintenance(`Local AI setup incomplete. ${error.message}`);
    });
  }
  return false;
}

module.exports = { maintainWindows };
