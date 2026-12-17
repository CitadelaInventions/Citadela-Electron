import assert from 'node:assert/strict';
import path from 'node:path';
import { _electron as electron } from 'playwright-core';
import { firstWorkspaceWindow } from './workspace-window.mjs';
import electronPath from 'electron';

const root = path.resolve(import.meta.dirname, '..');
const executable = process.env.ELECTRON_EXECUTABLE;
const enlarged = process.argv.includes('--large-particles');
const app = await electron.launch({
  executablePath: executable ? path.resolve(root, executable) : electronPath,
  args: executable ? [] : ['.'],
  cwd: root,
});

try {
  const page = await firstWorkspaceWindow(app);
  await page.waitForSelector('#viewport canvas');
  await page.waitForFunction(() =>
    !document.querySelector('#densityStatus')?.textContent.includes('STARTING'));
  const stageBackground = await page.locator('.stage').evaluate((node) =>
    getComputedStyle(node).backgroundImage);
  assert.ok(stageBackground.includes('251, 255, 255') ||
    stageBackground.includes('251,255,255'));
  if (enlarged) {
    const slider = page.locator('#particleSizeScale');
    await slider.evaluate((node) => {
      node.value = '6';
      node.dispatchEvent(new Event('input', { bubbles: true }));
      node.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await slider.scrollIntoViewIfNeeded();
    assert.equal(await page.locator('#particleSizeScaleValue').textContent(), '6×');
  }
  const screenshot = await page.screenshot({ scale: 'css',
    path: path.join(root, 'qa', enlarged ? 'viewer-enlarged-particles.png' : 'viewer-light.png') });
  const medianLuminance = await page.evaluate(async (base64) => {
    const image = new Image();
    image.src = `data:image/png;base64,${base64}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(image, 0, 0);
    const { x, y, width, height } = document.querySelector('.stage').getBoundingClientRect();
    const luminance = [];
    for (let row = 2; row <= 5; row += 1) {
      for (let column = 1; column <= 5; column += 1) {
        const pixel = context.getImageData(Math.round(x + width * column / 6),
          Math.round(y + height * row / 7), 1, 1).data;
        luminance.push(.2126 * pixel[0] + .7152 * pixel[1] + .0722 * pixel[2]);
      }
    }
    luminance.sort((a, b) => a - b);
    return luminance[Math.floor(luminance.length / 2)];
  }, screenshot.toString('base64'));
  assert.ok(medianLuminance > 180,
    `The rendered 3D scene is still dark: ${medianLuminance.toFixed(1)}`);
  console.log(JSON.stringify({ medianLuminance,
    screenshot: enlarged ? 'qa/viewer-enlarged-particles.png' : 'qa/viewer-light.png' }));
} finally {
  await app.close();
}
