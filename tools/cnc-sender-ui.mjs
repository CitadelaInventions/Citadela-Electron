import assert from 'node:assert/strict';
import net from 'node:net';

export async function checkCncSender(page) {
  let phase = 'Idle';
  let x = 0;
  let line = 0;
  let pending = '';
  let connection;
  const received = [];
  const machine = net.createServer((socket) => {
    connection = socket;
    socket.setEncoding('ascii');
    socket.on('data', (data) => {
      for (const byte of data) {
        if (byte === '?') socket.write(`<${phase}|WPos:${x},0,3|WCO:0,0,0|Ln:${line}|FS:100,0>\r\n`);
        else if (byte === '!') { received.push(byte); phase = 'Hold:0'; }
        else if (byte === '~') { received.push(byte); phase = 'Run'; }
        else if (byte === '\n') {
          const block = pending;
          pending = '';
          received.push(block);
          if (block === '$I') socket.write('[VER:1.1h]\r\n');
          if (block === '$$') socket.write('$13=0\r\n');
          if (block === '$G') socket.write('[GC:G0 G54 G17 G21 G90 G94 M5 M9 T0 F0 S0]\r\n');
          if (block.startsWith('N2G1')) { phase = 'Run'; line = 2; x = 6; }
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
    await page.getByRole('tab', { name: 'Simulation' }).click();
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
