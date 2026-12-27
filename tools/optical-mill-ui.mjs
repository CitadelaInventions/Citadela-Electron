import assert from 'node:assert/strict';
import net from 'node:net';
import path from 'node:path';
import os from 'node:os';
import { mkdtemp, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { firstWorkspaceWindow } from './workspace-window.mjs';

export async function checkOpticalMillUi(page) {
  const lines = [];
  let connection;
  const position = { x: 75, y: 75, z: 5 };
  const offset = { x: -40, y: -20, z: -10 };
  let workSystem = 'G55';
  const server = net.createServer((socket) => {
    connection = socket;
    let pending = '';
    socket.setEncoding('latin1');
    socket.on('data', (payload) => {
      for (const byte of payload) {
        if (byte === '?') socket.write(`<Idle|WPos:${position.x},${position.y},${position.z}|WCO:${offset.x},${offset.y},${offset.z}|FS:0,0>\r\n`);
        else if (byte === '\n') {
          const line = pending.trim();
          pending = '';
          if (!line) continue;
          lines.push(line);
          if (line === '$I') socket.write('[VER:1.1h.20190825:]\r\n');
          if (line === '$G') socket.write(`[GC:G0 ${workSystem} G17 G21 G90 G94 M5 M9 T0 F0 S0]\r\n`);
          if (line === '$$') socket.write('$13=0\r\n$23=0\r\n$27=1\r\n$30=10000\r\n$31=0\r\n$32=0\r\n$130=120\r\n$131=120\r\n$132=30\r\n');
          if (line === '$H') Object.assign(position, { x: 75, y: 75, z: 5 });
          const jog = /^\$J=G21 G90 G53 X([\d.-]+) Y([\d.-]+) F([\d.-]+)$/.exec(line);
          if (line.startsWith('$J=') && !jog) { socket.write('error:16\r\n'); continue; }
          if (jog) Object.assign(position, { x: Number(jog[1]) - offset.x, y: Number(jog[2]) - offset.y });
          if (/^N\d+M(?:2|30)$/.test(line)) workSystem = 'G54';
          socket.write('ok\r\n');
        } else if (byte !== '\r') pending += byte;
      }
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const accept = (dialog) => void dialog.accept();
  page.on('dialog', accept);
  try {
    await page.evaluate(async (port) => {
      window.opticalMockUnsubscribe = window.cncMachine.onEvent((event) => {
        if (event.type === 'state') window.opticalMockState = event;
      });
      await window.cncMachine.command('sender-options', { polling: true, interval: 100, single: false });
      await window.cncMachine.command('connect', { driver: 'tcp', host: '127.0.0.1', networkPort: port, firmware: 'grbl' });
      const source = document.createElement('canvas');
      source.width = 640;
      source.height = 360;
      const draw = source.getContext('2d');
      let cut = true;
      let board = false;
      let sweep = false;
      const paint = () => {
        draw.fillStyle = board ? '#292929' : '#b6b6b6';
        draw.fillRect(0, 0, 640, 360);
        if (board) {
          draw.fillStyle = '#d7a24a';
          const work = window.opticalMockState?.work;
          if (sweep && work) draw.fillRect(320 + (58 - work.x) * 60, 180 + (work.y - 57) * 60, 480, 240);
          else draw.fillRect(100, 150, 240, 120);
        } else if (cut) {
          draw.fillStyle = '#383838';
          draw.fillRect(0, 173, 640, 14);
        }
      };
      window.opticalMockUncut = () => { cut = false; paint(); };
      window.opticalMockBoard = () => { board = true; paint(); };
      window.opticalMockSweep = () => { board = sweep = true; paint(); };
      navigator.mediaDevices.getUserMedia = async () => {
        paint();
        const timer = setInterval(paint, 100);
        const stream = source.captureStream(10);
        const track = stream.getVideoTracks()[0];
        const stop = track.stop.bind(track);
        track.stop = () => { clearInterval(timer); stop(); };
        return stream;
      };
    }, server.address().port);
    await page.waitForFunction(() => {
      const live = window.opticalMockState;
      return live?.state === 'Idle' && !live.busy && live.workSystem === 'G55' && live.settings.length >= 9;
    });
    await page.evaluate(() => window.cncMachine.command('home'));
    await page.waitForFunction(() => window.opticalMockState?.homed && !window.opticalMockState.busy);
    const tab = page.getByRole('tab', { name: 'Optical Mill Inspection' });
    await tab.click();
    const optical = page.locator('#opticalViewport');
    async function selectControls(name) {
      const button = optical.locator(`[data-optical-control=${name}]`);
      if (await button.isVisible() && await button.getAttribute('aria-pressed') !== 'true') await button.click();
    }
    await optical.getByRole('button', { name: 'Start camera' }).click();
    await page.waitForFunction(() => document.getElementById('opticalVideo')?.videoWidth === 640);
    const program = 'G21 G90 G55\nG0 Z5\nG0 X10 Y10\nG1 Z-.08 F35\nG1 X14 Y10 F90\nG0 Z5\nM5\nM2';
    await selectControls('camera');
    await page.locator('#opticalFile').setInputFiles({ name: 'isolation.nc', mimeType: 'text/plain', buffer: Buffer.from(program) });
    await page.waitForFunction(() => document.getElementById('opticalSource')?.textContent.includes('isolation.nc'));
    const manual = page.locator('#opticalManualDialog');
    const manualButton = optical.getByRole('button', { name: 'Manual marks…', exact: true });
    await selectControls('alignment');
    await manualButton.click();
    for (const [field, value] of Object.entries({ AX: '10', AY: '10', BX: '20', BY: '10' })) {
      await page.locator(`#optical${field}`).fill(value);
    }
    await manual.getByRole('button', { name: 'Done' }).click();
    const settings = page.locator('#opticalSettings');
    const calibration = page.locator('#opticalCalibration');
    await optical.getByRole('button', { name: 'Calibration…', exact: true }).click();
    await settings.locator('[name="jogStep"]').fill('10');
    await calibration.getByRole('button', { name: 'Done' }).click();
    await page.locator('#opticalOverlay').press('ArrowRight');
    await manualButton.click();
    await manual.getByRole('button', { name: 'Capture A' }).click();
    await page.waitForFunction(() => document.getElementById('opticalReadA')?.textContent.includes('X 75.017'));
    await manual.getByRole('button', { name: 'Done' }).click();
    await optical.getByRole('button', { name: 'Jog Y negative' }).click();
    await page.waitForFunction(() => document.getElementById('opticalStatus')?.textContent === 'Camera jog complete.', null, { timeout: 10000 })
      .catch(async () => { throw new Error(await page.locator('#opticalStatus').textContent()); });
    await manualButton.click();
    await manual.getByRole('button', { name: 'Capture B' }).click();
    await page.waitForFunction(() => document.getElementById('opticalReadB')?.textContent.includes('65'));
    await manual.getByRole('button', { name: 'Align board', exact: true }).click();
    await manual.getByRole('button', { name: 'Done' }).click();
    await page.waitForFunction(() => document.getElementById('opticalAlignmentState')?.textContent.includes('Rotated -90.00°'));
    assert.equal(await optical.getByRole('button', { name: 'Aligned G55' }).getAttribute('aria-pressed'), 'true');
    await optical.getByRole('button', { name: 'Use current G55' }).click();
    await page.waitForFunction(() => document.getElementById('opticalAlignmentState')?.textContent.includes('Using current G55'));
    await selectControls('inspection');
    await optical.getByRole('button', { name: 'Test known cut' }).click();
    await page.waitForFunction(() => document.getElementById('opticalStatus')?.textContent.includes('Expected groove visible'));
    await page.evaluate(() => window.opticalMockUncut());
    await optical.getByRole('button', { name: 'Start inspection' }).click();
    await page.waitForFunction(() => document.getElementById('opticalStatus')?.textContent.includes('Inspected 3 points'));
    assert.equal(lines.filter((line) => /^\$J=G21 G90 G53 X/.test(line)).length, 4);
    assert.ok(lines.some((line) => line.startsWith('$J=G21 G90 G53 X35 Y45 ')), 'Camera work target must include the G55 machine offset.');
    assert.ok(lines.every((line) => !/^(?:N\d+)?M[34]S/.test(line)), 'Inspection must leave the spindle stopped.');
    await optical.getByRole('button', { name: 'Review flagged points (3)', exact: true }).click();
    const review = page.getByRole('dialog', { name: 'Flagged inspection points' });
    assert.equal(await review.locator('#opticalResults input').count(), 3);
    await review.locator('#opticalResults input').first().check();
    await review.getByRole('button', { name: 'View', exact: true }).first().click();
    await review.getByRole('img', { name: 'Camera frame for a flagged isolation sample' }).waitFor();
    await review.getByRole('button', { name: 'Done' }).click();
    await selectControls('alignment');
    await optical.getByRole('button', { name: 'Calibration…', exact: true }).click();
    await settings.locator('[name="spindle"]').fill('8000');
    await calibration.getByRole('button', { name: 'Done' }).click();
    await selectControls('inspection');
    await optical.getByRole('button', { name: 'Preview selected repairs' }).click();
    await page.waitForFunction(() => document.getElementById('cncFileName')?.textContent === 'Citadela-Optical-Repair.nc');
    assert.ok(lines.every((line) => !/^(?:N\d+)?M[34]S/.test(line)), 'Opening the repair preview must not start milling.');
    await page.locator('#cncRunStart').click();
    await page.waitForFunction(() => document.getElementById('cncRunStatus')?.textContent.startsWith('Complete'), null, { timeout: 10000 })
      .catch(async () => { throw new Error(await page.locator('#cncRunError').textContent() || await page.locator('#cncRunStatus').textContent()); });
    for (const block of ['G21G90G17G94G55G0', 'M3S8000', 'G1Z-0.08F35', 'G1X11.333Y10F100', 'M5M9']) {
      assert.ok(lines.some((line) => line.replace(/^N\d+/, '') === block), `Missing ${block} in the streamed repair.`);
    }
    await tab.click();
    await page.evaluate(() => window.opticalMockBoard());
    await optical.getByRole('button', { name: 'Start camera' }).click();
    await page.waitForFunction(() => document.getElementById('opticalVideo')?.videoWidth === 640);
    await selectControls('camera');
    await page.locator('#opticalFile').setInputFiles({ name: 'older-g54.nc', mimeType: 'text/plain', buffer: Buffer.from(program.replace('G55', 'G54')) });
    await page.waitForFunction(() => document.getElementById('opticalSource')?.textContent.includes('older-g54.nc'));
    await selectControls('alignment');
    assert.equal(await optical.getByRole('button', { name: 'Use current G55' }).isDisabled(), true);
    await optical.getByRole('button', { name: 'Stock dimensions…', exact: true }).click();
    for (const [field, value] of Object.entries({ StockW: '4', StockH: '2', StockX: '10', StockY: '9' })) {
      await page.locator(`#optical${field}`).fill(value);
    }
    await page.locator('#opticalStockDialog').getByRole('button', { name: 'Done' }).click();
    assert.ok(await optical.getByRole('button', { name: 'Scan corners…', exact: true }).isVisible());
    await optical.getByRole('button', { name: 'Detect board edges' }).click();
    await page.waitForSelector('#opticalPlan .optical-detected-edge', { timeout: 10000 })
      .catch(async () => { throw new Error(await page.locator('#opticalStatus').textContent()); });
    await page.locator('#opticalEdgeX').fill('.15');
    await optical.getByRole('button', { name: 'Use reviewed outline' }).click();
    await page.waitForFunction(() => document.getElementById('opticalStatus')?.textContent.startsWith('Reviewed board outline applied'));
    await selectControls('inspection');
    await optical.getByRole('button', { name: 'Send aligned job to CNC' }).click();
    await page.waitForFunction(() => document.getElementById('cncFileName')?.textContent === 'Citadela-Aligned-Isolation.nc');
    assert.match(await page.locator('#cncJobNotice').textContent(), /G55/);
    await page.locator('#cncRunStart').click();
    await page.waitForFunction(() => document.getElementById('cncRunStatus')?.textContent.startsWith('Complete'));
    assert.equal(workSystem, 'G55');
    assert.equal(lines.filter((line) => line === 'G21G90G17G94G55G0').length, 2);
    assert.ok(lines.every((line) => !/^N\d+M(?:2|30)$/.test(line)));
    await tab.click();
    await page.evaluate(() => window.opticalMockSweep());
    await selectControls('alignment');
    await optical.getByRole('button', { name: 'Scan corners…', exact: true }).click();
    const sweep = page.locator('#opticalSweepDialog');
    await sweep.getByRole('button', { name: 'Use current Z for camera travel' }).click();
    for (const [field, value] of Object.entries({ MinX: '54', MinY: '50', MaxX: '70', MaxY: '60' })) {
      await page.locator(`#opticalSweep${field}`).fill(value);
    }
    const scanStart = lines.length;
    await sweep.getByRole('button', { name: 'Scan workspace for board corners' }).click();
    await page.waitForFunction(() => document.getElementById('opticalStatus').textContent.startsWith('Workspace scan found'), null, { timeout: 20000 })
      .catch(async () => { throw new Error(await page.locator('#opticalStatus').textContent()); });
    assert.equal(lines.slice(scanStart).filter((line) => /^\$J=G21 G90 G53 X/.test(line)).length, 6);
    assert.ok(lines.slice(scanStart).every((line) => !/^(?:N\d+)?M[34]S/.test(line)));
  } finally {
    page.off('dialog', accept);
    await page.evaluate(() => {
      window.opticalMockUnsubscribe?.();
      return window.cncMachine.command('disconnect');
    }).catch(() => {});
    connection?.destroy();
    await new Promise((resolve) => server.close(resolve));
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const root = path.resolve(import.meta.dirname, '..');
  const profile = await mkdtemp(path.join(os.tmpdir(), 'citadela-optical-ui-'));
  let app;
  try {
    app = await electron.launch({ executablePath: path.join(root, 'node_modules/electron/dist/electron.exe'),
      cwd: root, args: ['.', `--user-data-dir=${profile}`, '--use-fake-device-for-media-stream'] });
    const page = await firstWorkspaceWindow(app);
    await page.setViewportSize({ width: 1280, height: 760 });
    await page.getByRole('tab', { name: 'Optical Mill Inspection' }).click();
    assert.ok(await page.locator('#opticalViewport').evaluate((viewport) => viewport.scrollHeight <= viewport.clientHeight + 1));
    await page.getByRole('button', { name: 'Start camera', exact: true }).click();
    await page.waitForFunction(() => document.getElementById('opticalVideo')?.videoWidth > 0, null, { timeout: 10000 });
    await page.getByRole('button', { name: 'Stop camera', exact: true }).click();
    await checkOpticalMillUi(page);
    console.log('Optical camera, G55 alignment, machine-coordinate inspection jogs and confirmed milling and repair streaming passed.');
  } finally {
    try { await app?.close(); }
    finally { await rm(profile, { recursive: true, force: true, maxRetries: 5 }); }
  }
}
