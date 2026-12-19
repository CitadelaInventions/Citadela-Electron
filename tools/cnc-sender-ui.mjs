import assert from 'node:assert/strict';
import net from 'node:net';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DEFAULT_STOCK } from '../src/cncDesignModel.js';
import { planCncSequence } from '../src/cncSequence.js';

export async function checkCncSender(page, app, profile) {
  let phase = 'Idle';
  let x = 0;
  let y = 0;
  let line = 0;
  let machineZ = 3;
  let offsetZ = 0;
  let rpm = 0;
  let override = 100;
  let pin = false;
  let pending = '';
  let connection;
  const received = [];
  const machine = net.createServer((socket) => {
    connection = socket;
    socket.setEncoding('latin1');
    socket.on('data', (data) => {
      for (const byte of data) {
        if (byte === '?') socket.write(`<${phase}|WPos:${x},${y},${machineZ - offsetZ}|WCO:0,0,${offsetZ}|Ln:${line}|FS:100,${rpm}|Ov:100,100,${override}${pin ? '|Pn:P' : ''}>\r\n`);
        else if (byte === '!') { received.push(byte); phase = 'Hold:0'; }
        else if (byte === '~') { received.push(byte); phase = 'Run'; }
        else if (byte.charCodeAt(0) === 0x9b) override -= 10;
        else if (byte === '\n') {
          const block = pending;
          pending = '';
          received.push(block);
          if (block === '$I') socket.write('[VER:1.1h]\r\n');
          if (block === '$$') socket.write('$13=0\r\n$23=0\r\n$27=1\r\n$30=10000\r\n$31=1000\r\n$32=0\r\n$130=200\r\n$131=120\r\n$132=80\r\n');
          if (block === '$G') socket.write('[GC:G0 G54 G17 G21 G90 G94 M5 M9 T0 F0 S0]\r\n');
          if (block === '$H') { x = y = 80; machineZ = 25; }
          if (block === 'M5') rpm = 0;
          if (/^M3 S/.test(block)) rpm = Number(block.split('S')[1]);
          if (block.startsWith('N2G1')) { phase = 'Run'; line = 2; x = 6; }
          const touch = /^G21 G10 L20 P1 Z(.*)$/.exec(block);
          if (touch) offsetZ = machineZ - Number(touch[1]);
          const jog = /^\$J=G91 G21 Z([\d.-]+) F/.exec(block);
          if (jog) machineZ += Number(jog[1]);
          const rapid = /^N\d+G0Z([\d.-]+)$/.exec(block);
          if (rapid) machineZ = offsetZ + Number(rapid[1]);
          const sample = /^G21 G90 G54 G94 G38\.([23]) Z([\d.-]+) F/.exec(block);
          if (sample) {
            pin = sample[1] === '2';
            machineZ = pin ? Number((1 + x / 100 + y / 100).toFixed(3)) : offsetZ + Number(sample[2]);
            socket.write(`[PRB:${x},${y},${machineZ}:${Number(pin)}]\r\n`);
          }
          const move = /^G21 G90 G54 G94 G1 (.*) F/.exec(block);
          if (move) {
            for (const [, axis, value] of move[1].matchAll(/([XYZ])(-?[\d.]+)/g)) {
              if (axis === 'X') x = Number(value);
              if (axis === 'Y') y = Number(value);
              if (axis === 'Z') { machineZ = offsetZ + Number(value); pin = false; }
            }
          }
          socket.write('ok\r\n');
        } else pending += byte;
      }
    });
  });
  await new Promise((resolve) => machine.listen(0, '127.0.0.1', resolve));
  const port = machine.address().port;
  const reservation = net.createServer();
  await new Promise((resolve) => reservation.listen(0, '127.0.0.1', resolve));
  const pendantPort = reservation.address().port;
  await new Promise((resolve) => reservation.close(resolve));
  const accept = (dialog) => dialog.accept();
  page.on('dialog', accept);
  try {
    await page.evaluate(() => window.cncMachine.command('sender-options', { polling: true, interval: 250, single: false }));
    await page.getByRole('button', { name: 'Options', exact: true }).click();
    const options = page.getByRole('dialog', { name: 'Options' });
    await options.getByRole('tab', { name: 'Sender Options' }).click();
    const sender = options.getByRole('tabpanel', { name: 'Sender Options' });
    await sender.getByLabel('Connection driver').selectOption('tcp');
    await sender.getByLabel('Controller host or IP').fill('127.0.0.1');
    await sender.getByLabel('Controller TCP port').fill(String(port));
    await sender.getByLabel('Status interval').fill('100');
    await sender.getByRole('button', { name: 'Save sender options' }).click();
    await page.waitForFunction(() => document.getElementById('cncSenderStatus').textContent === 'Sender options saved.');
    await sender.getByLabel('Pendant web port').fill(String(pendantPort));
    await sender.getByRole('button', { name: 'Start pendant' }).click();
    await page.waitForFunction(() => document.getElementById('cncPendantStatus').textContent.startsWith('http://127.0.0.1:'));
    const pendantUrl = await page.locator('#cncPendantStatus').textContent();
    assert.match(await (await fetch(pendantUrl)).text(), /CNC Pendant/);
    assert.equal((await (await fetch(new URL('status', pendantUrl))).json()).state, 'Disconnected');
    assert.equal((await fetch(new URL('status', pendantUrl), { method: 'POST' })).status, 404);
    await sender.getByRole('button', { name: 'Stop pendant' }).click();
    await page.waitForFunction(() => document.getElementById('cncPendantStatus').textContent === 'Read-only machine status.');
    await options.getByRole('button', { name: 'Close options' }).click();
    await page.getByRole('tab', { name: 'CNC', exact: true }).click();
    await page.getByRole('tab', { name: 'Machine' }).click();
    const machinePanel = page.getByRole('tabpanel', { name: 'Machine' });
    await machinePanel.getByRole('button', { name: 'Connect', exact: true }).click();
    await page.waitForFunction(() => document.getElementById('cncDroFrame').textContent === 'G54 · mm');
    const keyboard = machinePanel.getByRole('button', { name: 'Keyboard jog' });
    const up = machinePanel.getByRole('button', { name: 'Jog Y positive' });
    for (const [label, value] of [['XY step (mm)', '1.75'], ['Z step (mm)', '.2'],
      ['XY feed (mm/min)', '420'], ['Z feed (mm/min)', '65']]) {
      await machinePanel.getByLabel(label, { exact: true }).fill(value);
    }
    async function waitForStep(command) {
      await page.waitForFunction((text) => document.getElementById('cncConsoleLog').textContent.includes(text), command);
      await page.waitForFunction(() => !document.querySelector('[data-jog="y+"]').disabled);
      assert.ok(received.includes(command));
    }
    await up.click();
    await waitForStep('$J=G91 G21 Y1.75 F420');
    assert.equal(await keyboard.getAttribute('aria-pressed'), 'false');
    await keyboard.click();
    assert.equal(await keyboard.getAttribute('aria-pressed'), 'true');
    const zStep = machinePanel.getByLabel('Z step (mm)', { exact: true });
    await zStep.press('ArrowDown');
    await zStep.fill('.2');
    await keyboard.focus();
    await page.keyboard.down('ArrowLeft');
    await page.keyboard.down('ArrowLeft');
    await page.keyboard.up('ArrowLeft');
    await waitForStep('$J=G91 G21 X-1.75 F420');
    await page.keyboard.press('PageUp');
    await waitForStep('$J=G91 G21 Z0.2 F65');
    await page.keyboard.press('Escape');
    assert.equal(await keyboard.getAttribute('aria-pressed'), 'false');
    await page.keyboard.press('ArrowDown');
    await keyboard.click();
    await page.getByRole('tab', { name: 'Simulation' }).click();
    assert.equal(await page.locator('#cncKeyboardJog').getAttribute('aria-pressed'), 'false');
    assert.deepEqual(received.filter((command) => command.startsWith('$J=')), [
      '$J=G91 G21 Y1.75 F420', '$J=G91 G21 X-1.75 F420', '$J=G91 G21 Z0.2 F65',
    ], 'Ignore held keys, arrows in form fields, and arrows while disarmed.');
    await page.locator('#cncLoadFile').setInputFiles({
      name: 'sender-check.nc', mimeType: 'text/plain',
      buffer: Buffer.from('G0 X4\nG1 X8 F100\nM30'),
    });
    const actions = page.getByRole('region', { name: 'Run G-code on machine' });
    await actions.getByRole('button', { name: 'Start', exact: true }).click();
    await page.waitForFunction(() => document.getElementById('cncRunPercent').textContent.startsWith('50%') ||
      document.getElementById('cncRunError').textContent);
    assert.equal(await page.locator('#cncRunError').textContent(), '');
    assert.equal(await page.locator('#cncDro-x').textContent(), '6.000');
    assert.ok(received.includes('N2G1X8F100'));
    await actions.getByRole('button', { name: 'Pause', exact: true }).click();
    await actions.getByRole('button', { name: 'Resume', exact: true }).click();
    await page.waitForFunction(() => document.getElementById('cncRunStatus').textContent.startsWith('Running'));
    assert.ok(received.includes('!') && received.includes('~'));
    phase = 'Idle';
    line = 0;
    x = 8;
    await page.waitForFunction(() => document.getElementById('cncRunPercent').textContent.startsWith('100%'));

    const stock = { ...DEFAULT_STOCK, clearance: 2 };
    const base = { width: 5, height: 5, depth: .2, rotation: 0 };
    const combined = planCncSequence(stock, [
      { ...base, name: 'Mill line', type: 'line', operation: 'path', x: 10, y: 10 },
      { ...base, name: 'Drill hole', type: 'point', operation: 'drill', x: 27, y: 16, requiredDiameter: .8 },
    ]);
    await page.locator('#cncLoadFile').setInputFiles({ name: combined.file, mimeType: 'application/json', buffer: Buffer.from(combined.text) });
    await page.waitForFunction(() => document.getElementById('cncFileName').textContent.endsWith('.citadela-cnc'));
    await actions.getByRole('button', { name: 'Start', exact: true }).click();
    const toolChange = page.getByRole('dialog', { name: 'Change CNC bit' });
    await toolChange.waitFor();
    assert.match(await toolChange.textContent(), /Drill bit · 0\.8 mm/);
    assert.equal(received.some((block) => /G0X27Y16/.test(block)), false, 'The drill operation must wait for tool change.');
    const next = toolChange.getByRole('button', { name: 'Run next operation' });
    assert.equal(await next.isDisabled(), true);
    await toolChange.getByLabel('Touch-off height above stock (mm)').fill('1');
    await toolChange.getByRole('button', { name: 'Set work Z here' }).click();
    await page.waitForFunction(() => document.getElementById('cncToolChangeZ').value === '1.000 mm' &&
      document.getElementById('cncToolChangeStatus').textContent.startsWith('Work Z set.'));
    assert.ok(received.includes('G21 G10 L20 P1 Z1'));
    assert.equal(await next.isDisabled(), true, 'Wait for cutter clearance after touching off.');
    await toolChange.getByLabel('Z jog step (mm)').fill('1.5');
    await toolChange.getByRole('button', { name: 'Jog Z+', exact: true }).click();
    await page.waitForFunction(() => document.getElementById('cncToolChangeZ').value === '2.500 mm');
    await next.click();
    await toolChange.waitFor({ state: 'hidden' });
    await page.waitForFunction(() => document.getElementById('cncRunPercent').textContent.startsWith('100%'));
    assert.ok(received.some((block) => /G0X27Y16/.test(block)));

    await actions.getByRole('button', { name: 'Start', exact: true }).click();
    await toolChange.waitFor();
    await toolChange.getByText('Automatic Z touch probe', { exact: true }).click();
    await toolChange.getByLabel('Plate thickness (mm)', { exact: true }).fill('1.25');
    await toolChange.getByLabel('Retract work Z (mm)', { exact: true }).fill('4');
    await toolChange.getByRole('button', { name: 'Probe, zero and retract' }).click();
    await page.waitForFunction(() => document.getElementById('cncToolChangeStatus').textContent.startsWith('Work Z set and bit retracted.') ||
      document.getElementById('cncToolChangeError').textContent);
    assert.equal(await toolChange.locator('#cncToolChangeError').textContent(), '');
    assert.equal(await toolChange.locator('#cncToolChangeZ').textContent(), '4.000 mm');
    assert.ok(received.includes('G21 G10 L20 P1 Z1.25'));
    await next.click();
    await toolChange.waitFor({ state: 'hidden' });
    await page.waitForFunction(() => document.getElementById('cncRunPercent').textContent.startsWith('100%'));

    await page.getByRole('tab', { name: 'Machine' }).click();
    await machinePanel.getByRole('button', { name: 'Home machine' }).click();
    await page.waitForFunction(() => !document.getElementById('cncMinPos').disabled);
    await machinePanel.getByLabel('Max XYZ (mm)').fill('10, 12, 3');
    await machinePanel.getByRole('button', { name: 'Max Pos', exact: true }).click();
    await page.waitForFunction(() => document.getElementById('cncDro-y').textContent === '12.000' &&
      document.getElementById('cncDro-z').textContent === '3.000' && !document.getElementById('cncMinPos').disabled);
    await machinePanel.getByRole('button', { name: 'Min Pos', exact: true }).click();
    await page.waitForFunction(() => document.getElementById('cncDro-y').textContent === '0.000' &&
      document.getElementById('cncDro-z').textContent === '0.000' && !document.getElementById('cncMinPos').disabled);
    await machinePanel.getByRole('button', { name: 'Start / apply', exact: true }).click();
    await page.waitForFunction(() => document.getElementById('cncDroSpindle').textContent === '5500 rpm');
    await page.locator('#cncSpindleOverride').evaluate((input) => { input.value = '90'; input.dispatchEvent(new Event('input')); });
    await machinePanel.getByRole('button', { name: 'Apply override', exact: true }).click();
    await page.waitForFunction(() => document.getElementById('cncSpindleOverrideValue').textContent.endsWith('live 90%'));
    await machinePanel.getByRole('button', { name: 'Spindle off', exact: true }).click();
    await page.waitForFunction(() => document.getElementById('cncDroSpindle').textContent === '0 rpm');

    await page.getByRole('tab', { name: 'Surface probe' }).click();
    const surface = page.getByRole('tabpanel', { name: 'Surface probe' });
    await surface.getByRole('button', { name: 'Use homed workspace bounds' }).click();
    for (const [label, value] of [['Min X (mm)', '0'], ['Max X (mm)', '10'], ['Min Y (mm)', '0'], ['Max Y (mm)', '10']]) {
      await surface.getByLabel(label, { exact: true }).fill(value);
    }
    await surface.getByRole('button', { name: 'Start scan', exact: true }).click();
    await page.waitForFunction(() => document.getElementById('cncSurfaceStatus').textContent.startsWith('4 points') ||
      document.getElementById('cncSurfaceError').textContent);
    assert.equal(await surface.locator('#cncSurfaceError').textContent(), '');
    assert.equal(received.filter((block) => /^G21 G90 G54 G94 G38\.2 Z-2 F30$/.test(block)).length, 4);
    const objPath = join(profile, 'surface.obj');
    await app.evaluate(({ dialog }, filePath) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath }); }, objPath);
    await surface.getByRole('button', { name: 'Export 3D surface (.obj)' }).click();
    let obj;
    for (let tries = 0; tries < 40 && !obj; tries += 1) {
      try { obj = await readFile(objPath, 'utf8'); }
      catch (error) {
        if (error.code !== 'ENOENT') throw error;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    }
    assert.equal(obj?.match(/^v /gm)?.length, 4);
    assert.equal(obj?.match(/^f /gm)?.length, 2);

    await page.getByRole('tab', { name: 'Macros', exact: true }).click();
    await page.getByRole('button', { name: 'Edit macros' }).click();
    const editor = page.getByRole('tabpanel', { name: 'Macro Editing' });
    await editor.getByLabel('Name', { exact: true }).fill('Coolant off');
    await editor.getByLabel('G-code', { exact: true }).fill('M9');
    await editor.getByRole('button', { name: 'Save macro' }).click();
    await options.getByRole('button', { name: 'Close options' }).click();
    await page.getByRole('button', { name: 'Run macro', exact: true }).click();
    await page.waitForFunction(() => document.getElementById('cncMacroStatus').textContent === 'Coolant off · Complete' ||
      document.getElementById('cncMacroError').textContent);
    assert.equal(await page.locator('#cncMacroError').textContent(), '');
    assert.ok(received.includes('N1M9'));

    await page.getByRole('tab', { name: 'Machine' }).click();
    await machinePanel.getByRole('button', { name: 'Disconnect' }).click();
    await page.waitForFunction(() => document.getElementById('cncMachineState').textContent === 'Disconnected');
  } catch (error) {
    connection?.destroy();
    throw error;
  } finally {
    page.off('dialog', accept);
    await new Promise((resolve) => machine.close(resolve));
  }
}

export async function checkPcbTransfer(page) {
  await page.getByRole('tab', { name: 'PCB', exact: true }).click();
  await page.getByRole('tab', { name: 'CNC Manufacturing' }).click();
  const global = page.getByLabel('Use fixed isolation for all traces');
  await global.check();
  const width = page.getByLabel(/Fixed trace isolation/);
  await width.fill('.45');
  await width.press('Tab');
  assert.equal(await width.inputValue(), '0.45');
  assert.equal(await page.locator('#pcbSelectedIsolationField').isVisible(), false);
  assert.match(await page.locator('#pcbIsolationHint').textContent(), /both copper layers/);
  await page.getByRole('button', { name: 'Open in CNC Designer' }).click();
  await page.waitForFunction(() => document.querySelector('.stage').dataset.view === 'designer');
  const objects = page.getByLabel('CNC design objects');
  assert.ok((await objects.locator('option').allTextContents()).includes('PCB outline'));
  await objects.selectOption({ label: 'PCB outline' });
  assert.equal(await page.getByLabel('Include in toolpath').isChecked(), false);
  const group = objects.getByText(/^PCB drills/).first();
  assert.ok(await group.count());
  await page.getByRole('button', { name: 'Preview PCB isolation', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.stage').dataset.view === 'cnc');
  assert.match(await page.locator('#cncJobNotice').textContent(), /PCB isolation · 0\.\d{3} mm cutting width/);
}
