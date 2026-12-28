import { setTimeout as delay } from 'node:timers/promises';

export async function firstWorkspaceWindow(app, { showHome = false } = {}) {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    const workspace = app.windows().find((page) => page.url().endsWith('/index.html') && !page.isClosed());
    if (workspace) {
      await workspace.waitForFunction(() => document.body &&
        (!window.citadelaStartup || ['revealing', 'ready'].includes(document.body.dataset.startup)), null, { polling: 120 });
      if (!showHome) await workspace.evaluate(() => {
        const home = document.getElementById('projectHome');
        if (!home) return;
        home.hidden = true;
        document.querySelector('.app-shell').inert = false;
        document.body.classList.remove('on-launch');
      });
      return workspace;
    }
    await delay(25);
  }
  throw new Error('Citadela Electron did not open the main workspace.');
}

export async function showCircuitTools(page) {
  if (!await page.locator('#circuitToolbar').isVisible()) await page.locator('#schematicTab').click();
}
