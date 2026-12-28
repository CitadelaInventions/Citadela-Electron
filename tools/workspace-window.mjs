import { setTimeout as delay } from 'node:timers/promises';

export async function firstWorkspaceWindow(app) {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    const workspace = app.windows().find((page) => page.url().endsWith('/index.html') && !page.isClosed());
    if (workspace) {
      await workspace.waitForFunction(() => document.body &&
        (!window.citadelaStartup || ['revealing', 'ready'].includes(document.body.dataset.startup)), null, { polling: 120 });
      return workspace;
    }
    await delay(25);
  }
  throw new Error('Citadela Electron did not open the main workspace.');
}

export async function showCircuitTools(page) {
  if (!await page.locator('#circuitToolbar').isVisible()) await page.locator('#schematicTab').click();
}
