import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtemp, rm } from 'node:fs/promises';
import { _electron as electron } from 'playwright-core';
import { firstWorkspaceWindow, showCircuitTools } from './workspace-window.mjs';
import electronPath from 'electron';

const root = path.resolve(import.meta.dirname, '..');
const executable = process.argv[2] || process.env.ELECTRON_EXECUTABLE;
const profile = await mkdtemp(path.join(tmpdir(), 'citadela-glow-'));
const app = await electron.launch({
  executablePath: executable ? path.resolve(root, executable) : electronPath,
  args: [...(executable ? [] : ['.']), `--user-data-dir=${profile}`], cwd: root,
});

try {
  const page = await firstWorkspaceWindow(app);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await showCircuitTools(page);
  await page.locator('#openSchemeAssistant').press('Enter');
  const aura = page.locator('#schemeAssistantDialog .scheme-ai-aura');
  const rim = page.locator('#schemeAssistantDialog .scheme-ai-rim');
  const surface = page.locator('#schemeAssistantDialog .scheme-assistant-surface');
  assert.equal(await aura.count(), 1);
  assert.equal(await rim.count(), 1);
  assert.equal(await aura.getAttribute('aria-hidden'), 'true');
  assert.equal(await aura.evaluate((node) => getComputedStyle(node).pointerEvents), 'none');
  assert.equal(await page.locator('.scheme-prompt-example, .scheme-prompt-examples').count(), 0);

  if (executable) {
    // Repeated screenshots can stall Chromium's GPU capture in the packaged
    // build. Read the animated, rendered CSS values in the installed app.
    const readMotion = () => rim.evaluate((node) => {
      const style = getComputedStyle(node);
      return {
        angle: Number.parseFloat(style.getPropertyValue('--ai-base-angle')),
        running: node.hasAttribute('data-glow-clock'),
        gradient: style.backgroundImage,
      };
    });
    const first = await readMotion();
    await page.waitForTimeout(1700);
    const second = await readMotion();
    assert.ok(first.running && second.running);
    assert.ok(Number.isFinite(first.angle) && Number.isFinite(second.angle));
    assert.ok(Math.abs(second.angle - first.angle) > 5,
      `The installed rim did not move: ${JSON.stringify({ first, second })}`);
    assert.ok(first.gradient.includes('conic-gradient') &&
      (first.gradient.match(/conic-gradient/g) || []).length >= 4,
    'The installed rim must contain the moving colour layers.');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    assert.equal(await aura.getAttribute('data-glow-clock'), '');
    assert.equal(await rim.getAttribute('data-glow-clock'), '');
    const continued = await readMotion();
    await page.waitForTimeout(900);
    assert.ok(Math.abs((await readMotion()).angle - continued.angle) > 5);
    console.log(JSON.stringify({ packaged: true, firstAngle: first.angle,
      secondAngle: second.angle, gradientLayers: 4, remainsAnimated: true }));
  } else {
  await page.screenshot({ path: path.join(root, 'qa', 'ai-glow-in-app.png') });
  // Keep the backdrop static so frame differences come from the Ask AI glow.
  await page.addStyleTag({ content: '.app-shell > header, .app-shell > main { visibility: hidden !important; }' });
  await page.locator('#schemePrompt').evaluate((node) => node.blur());
  const box = await surface.boundingBox();
  const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  assert.ok(box && viewport, 'The Ask AI card must be visible.');
  const margin = 44;
  const clip = {
    x: Math.max(0, Math.floor(box.x - margin)),
    y: Math.max(0, Math.floor(box.y - margin)),
    width: Math.min(viewport.width - Math.max(0, Math.floor(box.x - margin)),
      Math.ceil(box.width + margin * 2)),
    height: Math.min(viewport.height - Math.max(0, Math.floor(box.y - margin)),
      Math.ceil(box.height + margin * 2)),
  };
  const capture = async (name) => (await page.screenshot({ clip, scale: 'css',
    timeout: 30000, path: path.join(root, 'qa', name) })).toString('base64');
  const first = await capture('ai-glow-dialog-first.png');
  await page.waitForTimeout(1700);
  const second = await capture('ai-glow-dialog-second.png');

  const compare = (a, b) => page.evaluate(async ({ a, b, clip, box }) => {
    const decode = async (base64) => {
      const image = new Image();
      image.src = `data:image/png;base64,${base64}`;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.width; canvas.height = image.height;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      context.drawImage(image, 0, 0);
      return context.getImageData(0, 0, image.width, image.height).data;
    };
    const left = await decode(a);
    const right = await decode(b);
    const width = Math.round(clip.width);
    const height = Math.round(clip.height);
    const stride = width;
    let total = 0;
    let changed = 0;
    let deltaTotal = 0;
    const hues = new Set();
    const movingHues = new Set();
    for (let y = 0; y < height; y += 2) {
      for (let x = 0; x < width; x += 2) {
        const px = clip.x + x;
        const py = clip.y + y;
        if (px >= box.x && px <= box.x + box.width &&
            py >= box.y && py <= box.y + box.height) continue;
        const index = (y * stride + x) * 4;
        const delta = Math.max(...[0, 1, 2].map((channel) =>
          Math.abs(left[index + channel] - right[index + channel])));
        total += 1;
        deltaTotal += delta;
        if (delta >= 8) changed += 1;
        for (const data of [left, right]) {
          const r = data[index] / 255;
          const g = data[index + 1] / 255;
          const b = data[index + 2] / 255;
          const high = Math.max(r, g, b);
          const low = Math.min(r, g, b);
          const range = high - low;
          if (high < .24 || !range || range / high < .25) continue;
          let hue = high === r ? (g - b) / range % 6
            : high === g ? (b - r) / range + 2
              : (r - g) / range + 4;
          hue = (hue * 60 + 360) % 360;
          const family = hue >= 15 && hue < 65 ? 'warm'
            : hue >= 160 && hue < 205 ? 'cyan'
              : hue >= 205 && hue < 255 ? 'blue'
                : hue >= 255 && hue < 300 ? 'violet'
                  : hue >= 300 || hue < 15 ? 'pink' : null;
          if (family) {
            hues.add(family);
            if (delta >= 8) movingHues.add(family);
          }
        }
      }
    }
    return { changedFraction: changed / total,
      meanDelta: deltaTotal / total,
      hues: [...hues].sort(), movingHues: [...movingHues].sort() };
  }, { a, b, clip, box });

  const moving = await compare(first, second);
  assert.ok(moving.changedFraction > .015 && moving.meanDelta > 1,
    `The visible glow does not move: ${JSON.stringify(moving)}`);
  assert.ok(moving.movingHues.includes('cyan') &&
    (moving.movingHues.includes('violet') || moving.movingHues.includes('pink')) &&
    moving.movingHues.length >= 3,
  `The edge glow needs multiple moving colour families: ${JSON.stringify(moving)}`);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(await aura.getAttribute('data-glow-clock'), '');
  assert.equal(await rim.getAttribute('data-glow-clock'), '');
  await page.waitForTimeout(450);
  const reducedFirst = await capture('ai-glow-reduced.png');
  await page.waitForTimeout(900);
  const reducedSecond = await capture('ai-glow-reduced-second.png');
  const continued = await compare(reducedFirst, reducedSecond);
  assert.ok(continued.changedFraction > .015, `The Windows animation preference must leave the glow moving: ${JSON.stringify(continued)}`);
  console.log(JSON.stringify({ moving, continued }));
  }
} finally {
  try { await app.close(); }
  finally { await rm(profile, { recursive: true, force: true, maxRetries: 5 }); }
}
