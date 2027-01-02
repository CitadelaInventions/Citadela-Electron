import { showCircuitTools } from './workspace-window.mjs';
import assert from 'node:assert/strict';
import net from 'node:net';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DEFAULT_STOCK } from '../src/cncDesignModel.js';
import { planCncSequence } from '../src/cncSequence.js';

export async function createCncAiFixture() {
  const model = 'qwen3.5:4b-q4_K_M';
  const ideModel = 'qwen3.5:9b-q3_K_M';
  let ideEnabled = false;
  let sketchAttempts = 0;
  const server = createServer(async (request, response) => {
    response.setHeader('content-type', 'application/json');
    if (request.url === '/api/tags') {
      const models = [{ name: model, size: 2_500_000_000 }];
      if (ideEnabled) models.push({ name: ideModel, size: 4_000_000_000 });
      response.end(JSON.stringify({ models }));
      return;
    }
    if (ideEnabled && request.url === '/api/show') { response.end(JSON.stringify({ capabilities: ['vision'] })); return; }
    try {
      assert.equal(request.url, '/api/chat');
      let raw = '';
      for await (const chunk of request) raw += chunk;
      const body = JSON.parse(raw);
      const requestText = body.messages.at(-1).content;
      const respond = (answer) => response.end(JSON.stringify({ message: { content: JSON.stringify(answer) } }));
      if (ideEnabled && body.model === ideModel && body.format.properties.summary && body.format.properties.source) {
        const request = JSON.parse(requestText);
        assert.equal(request.fqbn, 'esp32:esp32:esp32c3');
        assert.match(request.circuit, /esp32_c3/);
        assert.ok(JSON.parse(request.circuit).boardId);
        assert.ok(body.messages.at(-1).images?.[0]?.length > 100, 'AI should receive the circuit image for a vision model.');
        await new Promise((resolve) => setTimeout(resolve, 350));
        respond({ source: 'void setup() { pinMode(4, OUTPUT); digitalWrite(4, HIGH); } void loop() { delay(25); }',
          summary: 'Set GPIO 4 high on the ESP32-C3.' });
        return;
      }
      assert.equal(body.model, model);
      if (body.format.properties.architecture) {
        respond({ architecture: 'Use an Uno GPIO drive with a series current limiting resistor.', blocks: ['5 V supply and common ground', 'D9 controlled LED branch'],
          componentTypes: ['vsource', 'ground', 'arduino_uno', 'resistor', 'led', 'pushbutton'], checks: ['Check that the LED current switches when the firmware changes D9.'] });
        return;
      }
      if (body.format.properties.source?.type === 'string') {
        assert.match(body.messages[0].content, /U1\.d9/);
        const checks = body.format.properties.checks.items.anyOf.map(({ properties }) => properties);
        const ledVoltage = checks.find(({ part, metric }) => part.enum.length === 1 &&
          part.enum[0] === 'D1' && metric.enum.includes('voltage'));
        assert.deepEqual(ledVoltage?.pin.enum, ['a', 'b']);
        assert.deepEqual(ledVoltage.inputs.items.anyOf[0].properties.setting.enum, ['pressed']);
        const pin = ++sketchAttempts % 2 === 1 ? 8 : 9;
        respond({ source: `void setup() { pinMode(${pin}, OUTPUT); pinMode(4, INPUT_PULLUP); }\nvoid loop() { if (digitalRead(4) == LOW) { digitalWrite(${pin}, HIGH); delay(150); } digitalWrite(${pin}, LOW); delay(150); }`,
          checks: [{ label: 'LED current changes', part: 'D1', metric: 'currentSwing', pin: '', minimum: .002, maximum: .03, durationMs: 530,
            inputs: [{ part: 'S1', setting: 'pressed', value: 1 }] }] });
        return;
      }
      if (body.format.properties.components && !body.format.properties.objective) {
        assert.match(body.messages[0].content, /Design brief for this request/);
        respond({ supported: true, reason: '', title: 'Programmed Uno LED', summary: 'The Uno drives an LED through a resistor.', components: [
          { id: 'V1', type: 'vsource', params: { voltage: 5 }, nets: { p: 'V5', n: 'GND' } },
          { id: 'GND1', type: 'ground', params: {}, nets: { g: 'GND' } },
          { id: 'U1', type: 'arduino_uno', params: {}, nets: { vcc: 'V5', gnd: 'GND', d9: 'DRIVE', d4: 'BUTTON' } },
          { id: 'R1', type: 'resistor', params: { resistance: 220 }, nets: { a: 'DRIVE', b: 'LED_IN' } },
          { id: 'D1', type: 'led', params: {}, nets: { a: 'LED_IN', b: 'GND' } },
          { id: 'S1', type: 'pushbutton', params: {}, nets: { a: 'BUTTON', b: 'GND' } },
        ] });
        return;
      }
      if (body.format.properties.objective) {
        const answer = /remove X1/i.test(requestText) ? { intent: 'remove', objective: 'remove_parts', components: [], targetIds: ['X1'],
          connection: 'auto', control: { type: 'none', count: 0, logic: 'none' }, changes: [], reason: 'Remove the requested LED.' }
          : { supported: true, reason: 'Adjust the series resistor to the requested value.', intent: 'change', objective: 'set_value',
          components: [], targetIds: ['R1'], connection: 'parallel', control: { type: 'none', count: 0, logic: 'none' },
          changes: [{ id: 'R1', parameter: 'resistance', value: '470 Ω' }] };
        response.end(JSON.stringify({ message: { content: JSON.stringify(answer) } }));
        return;
      }
      if (body.format.properties.groups) {
        const answer = { supported: true, reason: '', title: 'Reviewed LED circuit', summary: 'A series resistor limits LED current.',
          source: { type: 'vsource', voltage: 5 }, groups: [{ type: 'led', color: 'red', count: 1,
            resistorOhms: 330, controlType: 'none', controlScope: 'none', controlKey: '' }] };
        response.end(JSON.stringify({ message: { content: JSON.stringify(answer) } }));
        return;
      }
      assert.ok(body.format.properties.steps);
      const x = requestText.includes('900') ? 900 : 20;
      const listed = body.messages[0].content.match(/^Available programs: (.*)$/m);
      const catalog = listed ? JSON.parse(listed[1]) : [];
      const selected = /loaded/i.test(requestText) ? catalog.find(({ id }) => id === 'loaded')
        : /Block repeat/i.test(requestText) ? catalog.find(({ name }) => name === 'Block repeat') : null;
      const answer = selected ? { answer: `Run ${selected.name}.`, programId: selected.id, steps: [{ action: 'xy', frame: 'work', x: 900, y: 900 }] }
        : { answer: `Position to X${x} Y15.`, programId: null, steps: [{ action: 'xy', frame: 'work', x, y: 15 }] };
      response.end(JSON.stringify({ message: { content: JSON.stringify(answer) } }));
    } catch (error) { response.writeHead(500).end(JSON.stringify({ error: error.message })); }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { port: String(server.address().port), enableIde: () => { ideEnabled = true; },
    close: () => new Promise((resolve) => server.close(resolve)) };
}

export async function checkCncSender(page, app, profile) {
  let phase = 'Idle';
  let x = 0;
  let y = 0;
  let line = 0;
  let machineZ = 3;
  let workSystem = 'G54';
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
        else if (byte.charCodeAt(0) === 0x18) { received.push(byte); phase = 'Idle'; socket.write("Grbl 1.1h ['$' for help]\r\n"); }
        else if (byte === '\n') {
          const block = pending;
          pending = '';
          received.push(block);
          if (block === '$I') socket.write('[VER:1.1h]\r\n');
          if (block === '$$') socket.write('$13=0\r\n$20=1\r\n$23=0\r\n$27=1\r\n$30=10000\r\n$31=1000\r\n$32=0\r\n$130=200\r\n$131=120\r\n$132=80\r\n');
          if (block === '$G') socket.write(`[GC:G0 ${workSystem} G17 G21 G90 G94 M5 M9 T0 F0 S0]\r\n`);
          if (block === '$#') socket.write('[TLO:0.000]\r\n');
          if (/^G5[4-9]$/.test(block)) workSystem = block;
          if (block === '$H') { x = y = 80; machineZ = 25; }
          if (block === 'M5') rpm = 0;
          if (/^M3 S/.test(block)) rpm = Number(block.split('S')[1]);
          if (block.startsWith('N2G1')) { phase = 'Run'; line = 2; x = 6; }
          if (/^N\d+M(?:2|30)$/.test(block)) workSystem = 'G54';
          const touch = /^G21 G10 L20 P[12] Z(.*)$/.exec(block);
          if (touch) offsetZ = machineZ - Number(touch[1]);
          const jog = /^\$J=G91 G21 Z([\d.-]+) F/.exec(block);
          if (jog) machineZ += Number(jog[1]);
          const rapid = /^N\d+G0Z([\d.-]+)$/.exec(block);
          if (rapid) machineZ = offsetZ + Number(rapid[1]);
          const sample = /^G21 G90 G5[45] G94 G38\.([23]) Z([\d.-]+) F/.exec(block);
          if (sample) {
            pin = sample[1] === '2';
            machineZ = pin ? Number((1 + x / 100 + y / 100).toFixed(3)) : offsetZ + Number(sample[2]);
            socket.write(`[PRB:${x},${y},${machineZ}:${Number(pin)}]\r\n`);
          }
          const move = /^G21 G90 G5[45] G94 G1 (.*) F/.exec(block);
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
    await sender.getByRole('spinbutton', { name: /Controller TCP port/ }).fill(String(port));
    await sender.getByRole('spinbutton', { name: /Status interval/ }).fill('100');
    await sender.getByRole('button', { name: 'Save sender options' }).click();
    await page.waitForFunction(() => document.getElementById('cncSenderStatus').textContent === 'Sender options saved.');
    await sender.getByRole('spinbutton', { name: /Pendant web port/ }).fill(String(pendantPort));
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
    await page.waitForFunction(() => document.getElementById('cncDroFrame').textContent === 'G54 · mm' && !document.getElementById('cncHome').disabled);
    await page.getByRole('tab', { name: 'CNC AI' }).click();
    await page.locator('#cncAiPanel textarea[name="prompt"]').pressSequentially('Move X20');
    assert.equal(await page.locator('#cncAiPanel textarea[name="prompt"]').inputValue(), 'Move X20');
    assert.equal(await page.locator('#cncAiPrepare').isDisabled(), true);
    assert.match(await page.locator('#cncAiHoming').textContent(), /Homing required/);
    await assert.rejects(page.evaluate(() => window.cncMachine.command('ai-prepare', { prompt: 'Move X20', safe: 5, xyFeed: 200, zFeed: 60 })), /Home the connected machine/);
    await assert.rejects(page.evaluate(() => window.cncMachine.command('start-macro', { text: 'M9', key: 'macro-before-home' })), /Home the connected machine/);
    await page.getByRole('tab', { name: 'Machine' }).click();
    const keyboard = machinePanel.getByRole('button', { name: 'Keyboard jog' });
    const up = machinePanel.getByRole('button', { name: 'Jog Y positive' });
    assert.equal(await up.isDisabled(), true);
    await machinePanel.getByRole('button', { name: 'Home machine' }).click();
    await page.waitForFunction(() => !document.getElementById('cncMinPos').disabled);
    x = y = 6;
    machineZ = 3;
    await page.waitForFunction(() => document.getElementById('cncDro-y').textContent === '6.000');
    const beforeLimit = received.length;
    await assert.rejects(page.evaluate(() => window.cncMachine.command('jog', {
      mode: 'work', x: 100, y: 6, minimumZ: 2, feed: 120,
    })), /outside the verified travel/);
    x = 80;
    await page.waitForFunction(() => document.getElementById('cncDro-x').textContent === '80.000');
    await assert.rejects(page.evaluate(() => window.cncMachine.command('jog', {
      mode: 'step', axis: 'x', distance: 5, feed: 120,
    })), /outside the verified travel/);
    assert.ok(!received.slice(beforeLimit).some((block) => block.startsWith('$J=')));
    x = 6;
    await page.waitForFunction(() => document.getElementById('cncDro-x').textContent === '6.000');
    for (const [label, value] of [['XY step (mm)', '1.75'], ['Z step (mm)', '.2'],
      ['XY feed (mm/min)', '420'], ['Z feed (mm/min)', '65']]) {
      const input = machinePanel.getByLabel(label, { exact: true });
      await input.fill('');
      await input.pressSequentially(value);
      assert.equal(Number(await input.inputValue()), Number(value));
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
    await machinePanel.getByLabel('Active work offset').selectOption('G55');
    await page.waitForFunction(() => document.getElementById('cncDroFrame').textContent === 'G55 · mm');
    assert.match(await page.locator('#cncSoftLimitState').textContent(), /On.*200 × 120 × 80/);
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
    await actions.getByRole('button', { name: 'Check job' }).click();
    await page.waitForFunction(() => document.getElementById('cncJobCheckStatus').textContent.includes('G55'));
    assert.ok(!received.some((block) => block.startsWith('G21G90G17G94')), 'Preflight must not stream a header.');
    await actions.getByRole('button', { name: 'Start', exact: true }).click();
    await page.waitForFunction(() => document.getElementById('cncRunPercent').textContent.startsWith('50%') ||
      document.getElementById('cncRunError').textContent);
    assert.equal(await page.locator('#cncRunError').textContent(), '');
    assert.equal(await page.locator('#cncDro-x').textContent(), '6.000');
    assert.ok(received.includes('N2G1X8F100'));
    assert.ok(received.includes('G21G90G17G94G55G0'));
    await actions.getByRole('button', { name: 'Pause', exact: true }).click();
    await actions.getByRole('button', { name: 'Resume', exact: true }).click();
    await page.waitForFunction(() => document.getElementById('cncRunStatus').textContent.startsWith('Running'));
    assert.ok(received.includes('!') && received.includes('~'));
    phase = 'Idle';
    line = 0;
    x = 8;
    workSystem = 'G54';
    await page.waitForFunction(() => document.getElementById('cncRunPercent').textContent.startsWith('100%'));
    await page.getByRole('tab', { name: 'Machine' }).click();
    await machinePanel.getByLabel('Active work offset').selectOption('G55');
    await page.waitForFunction(() => document.getElementById('cncDroFrame').textContent === 'G55 · mm');
    await page.getByRole('tab', { name: 'Simulation' }).click();

    const stock = { ...DEFAULT_STOCK, clearance: 2 };
    const base = { width: 5, height: 5, depth: .2, rotation: 0 };
    const combined = planCncSequence(stock, [
      { ...base, name: 'Mill line', type: 'line', operation: 'path', x: 10, y: 10 },
      { ...base, name: 'Drill hole', type: 'point', operation: 'drill', x: 27, y: 16, requiredDiameter: .8 },
    ]);
    await page.locator('#cncLoadFile').setInputFiles({ name: combined.file, mimeType: 'application/json', buffer: Buffer.from(combined.text) });
    await page.waitForFunction(() => document.getElementById('cncFileName').textContent.endsWith('.citadela-cnc'));
    const sequenceStart = received.length;
    await actions.getByRole('button', { name: 'Use G55 for this job' }).click();
    await actions.getByRole('button', { name: 'Start', exact: true }).click();
    const toolChange = page.getByRole('dialog', { name: 'Change CNC bit' });
    await toolChange.waitFor();
    assert.match(await toolChange.textContent(), /Drill bit · 0\.8 mm/);
    assert.equal(received.some((block) => /G0X27Y16/.test(block)), false, 'The drill operation must wait for tool change.');
    const next = toolChange.getByRole('button', { name: 'Run next operation' });
    assert.equal(await next.isDisabled(), true);
    await toolChange.getByRole('spinbutton', { name: /Touch-off height/ }).fill('1');
    await toolChange.getByRole('button', { name: 'Set work Z here' }).click();
    await page.waitForFunction(() => document.getElementById('cncToolChangeZ').value === '1.000 mm' &&
      document.getElementById('cncToolChangeStatus').textContent.startsWith('Work Z set.'));
    assert.ok(received.includes('G21 G10 L20 P2 Z1'));
    assert.equal(await next.isDisabled(), true, 'Wait for cutter clearance after touching off.');
    await toolChange.getByRole('spinbutton', { name: /Z jog step/ }).fill('1.5');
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
    assert.ok(received.includes('G21 G10 L20 P2 Z1.25'));
    assert.ok(received.some((block) => /^G21 G90 G55 G94 G38\.2 /.test(block)));
    await next.click();
    await toolChange.waitFor({ state: 'hidden' });
    await page.waitForFunction(() => document.getElementById('cncRunPercent').textContent.startsWith('100%'));
    assert.equal(workSystem, 'G55');
    assert.equal(received.slice(sequenceStart).filter((block) => block === 'G21G90G17G94G55G0').length, 4);
    assert.ok(received.slice(sequenceStart).every((block) => !/^N\d+M(?:2|30)$/.test(block)));

    await page.getByRole('tab', { name: 'Machine' }).click();
    await machinePanel.getByLabel('Active work offset').selectOption('G54');
    await page.waitForFunction(() => document.getElementById('cncDroFrame').textContent === 'G54 · mm');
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
    await app.evaluate(({ app }, filePath) => { process.getBuiltinModule('node:module').createRequire(app.getAppPath() + '/package.json')('./electron/fileManager.cjs').showSaveDialog = async () => ({ canceled: false, filePath }); }, objPath);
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
    await editor.getByRole('textbox', { name: 'G-code', exact: true }).fill('M9');
    await editor.getByRole('button', { name: 'Save macro' }).click();
    await options.getByRole('button', { name: 'Close options' }).click();
    await page.getByRole('button', { name: 'Run macro', exact: true }).click();
    await page.waitForFunction(() => document.getElementById('cncMacroStatus').textContent === 'Coolant off · Complete' ||
      document.getElementById('cncMacroError').textContent);
    assert.equal(await page.locator('#cncMacroError').textContent(), '');
    assert.ok(received.includes('N1M9'));

    await page.getByRole('button', { name: 'Edit macros' }).click();
    await editor.getByRole('button', { name: 'New macro' }).click();
    await editor.getByLabel('Name', { exact: true }).fill('Block repeat');
    await editor.getByRole('tab', { name: 'Block code' }).click();
    await editor.getByLabel('Block type', { exact: true }).selectOption('repeat');
    await editor.getByRole('button', { name: 'Add block', exact: true }).click();
    await editor.getByLabel('Block type inside repeat').selectOption('wait');
    await editor.getByRole('button', { name: 'Add block inside repeat' }).click();
    await editor.getByRole('button', { name: 'Convert to G-code' }).click();
    assert.equal(await editor.locator('#cncMacroGenerated').textContent(), 'G21 G90 G54 G94\nG4 P1\nG4 P1');
    await editor.getByRole('button', { name: 'Save macro' }).click();
    await options.getByRole('button', { name: 'Close options' }).click();
    await page.getByRole('button', { name: 'Run macro', exact: true }).click();
    await page.waitForFunction(() => document.getElementById('cncMacroStatus').textContent === 'Block repeat · Complete' ||
      document.getElementById('cncMacroError').textContent);
    assert.equal(await page.locator('#cncMacroError').textContent(), '');
    assert.ok(received.includes('N2G4P1') && received.includes('N3G4P1'));
    await page.getByRole('button', { name: 'Edit macros' }).click();
    assert.equal(await editor.getByRole('tab', { name: 'Block code' }).getAttribute('aria-selected'), 'true');
    assert.equal(await editor.getByLabel('Times', { exact: true }).inputValue(), '2');
    await options.getByRole('button', { name: 'Close options' }).click();

    const storedMacro = await page.evaluate(() => JSON.parse(localStorage.getItem('citadela-cnc-macros')).find((item) => item.name === 'Block repeat'));
    assert.equal(storedMacro.blocks[0].children[0].type, 'wait');
    await page.getByRole('tab', { name: 'CNC AI' }).click();
    const ai = page.getByRole('tabpanel', { name: 'CNC AI' });
    const commandsBefore = received.length;
    const stale = await page.evaluate(() => window.cncMachine.command('ai-prepare', { prompt: 'Move X20 Y15', safe: 5, xyFeed: 200, zFeed: 60 }));
    x += 2;
    await page.waitForFunction((position) => Number(document.getElementById('cncDro-x').textContent) === position, x);
    await assert.rejects(page.evaluate((token) => window.cncMachine.command('ai-run', { token }), stale.token), /(?:setup|machine or work offset) changed/);
    assert.equal(received.length, commandsBefore);
    await ai.getByLabel('Request').fill('Move to X900');
    await ai.getByRole('button', { name: 'Preview AI plan' }).click();
    await page.waitForFunction(() => document.getElementById('cncAiError').textContent.includes('outside the homed travel range'));
    assert.equal(received.length, commandsBefore);
    await ai.getByLabel('Request').fill('Move to G54 X20 Y15');
    await ai.getByRole('button', { name: 'Preview AI plan' }).click();
    await page.waitForFunction(() => !document.getElementById('cncAiRun').disabled);
    assert.match(await ai.locator('#cncAiGcode').textContent(), /G1 X20 Y15 F200/);
    assert.equal(received.length, commandsBefore, 'Preview must not send motion.');
    await app.evaluate(({ dialog }) => {
      const show = dialog.showMessageBox;
      globalThis.restoreCncReviewDialog = () => { dialog.showMessageBox = show; };
      globalThis.cncReviewResponse = 0;
      dialog.showMessageBox = (...args) => args[1]?.title === 'Run reviewed CNC motion'
        ? Promise.resolve({ response: globalThis.cncReviewResponse }) : show(...args);
    });
    await ai.getByRole('button', { name: 'Run reviewed plan' }).click();
    await page.waitForFunction(() => document.getElementById('cncAiAnswer').textContent === 'Motion canceled.');
    assert.equal(received.length, commandsBefore, 'Declining native confirmation must send nothing.');
    await ai.getByRole('button', { name: 'Preview AI plan' }).click();
    await page.waitForFunction(() => !document.getElementById('cncAiRun').disabled);
    await app.evaluate(() => { globalThis.cncReviewResponse = 1; });
    await ai.getByRole('button', { name: 'Run reviewed plan' }).click();
    await page.waitForFunction(() => document.getElementById('cncAiAnswer').textContent.includes('Complete · G54 X 20.000'));
    assert.deepEqual(received.slice(commandsBefore), ['G21 G90 G54 G94 G1 X20 Y15 F200']);

    await ai.getByLabel('Request').fill('Run my Block repeat macro');
    const blocksBefore = received.filter((block) => block === 'N2G4P1').length;
    await ai.getByRole('button', { name: 'Preview AI plan' }).click();
    await page.waitForFunction(() => !document.getElementById('cncAiRun').disabled);
    assert.match(await ai.getByLabel('Program G-code').inputValue(), /G4 P1\nG4 P1/);
    assert.equal(received.filter((block) => block === 'N2G4P1').length, blocksBefore);
    await ai.getByRole('button', { name: 'Run reviewed plan' }).click();
    await page.waitForFunction(() => document.getElementById('cncAiActivityLog').textContent.includes('Controller confirmed the operation is complete'));
    assert.equal(received.filter((block) => block === 'N2G4P1').length, blocksBefore + 1);

    await page.getByRole('tab', { name: 'Simulation' }).click();
    await page.locator('#cncLoadFile').setInputFiles({ name: combined.file, mimeType: 'application/json', buffer: Buffer.from(combined.text) });
    await page.waitForFunction(() => document.getElementById('cncFileName').textContent.endsWith('.citadela-cnc'));
    await page.getByRole('tab', { name: 'CNC AI' }).click();
    await ai.getByLabel('Request').fill('Run the loaded job');
    const drillBefore = received.filter((block) => /G0X27Y16/.test(block)).length;
    await ai.getByRole('button', { name: 'Preview AI plan' }).click();
    await page.waitForFunction(() => !document.getElementById('cncAiRun').disabled);
    assert.equal(await ai.getByLabel('Reviewed operation').locator('option').count(), 2);
    await ai.getByLabel('Reviewed operation').selectOption('1');
    assert.match(await ai.getByLabel('Program G-code').inputValue(), /G0 X27 Y16/);
    await ai.getByRole('button', { name: 'Run reviewed plan' }).click();
    await toolChange.waitFor();
    assert.equal(received.filter((block) => /G0X27Y16/.test(block)).length, drillBefore);
    await toolChange.getByRole('spinbutton', { name: /Touch-off height/ }).fill('1');
    await toolChange.getByRole('button', { name: 'Set work Z here' }).click();
    await page.waitForFunction(() => document.getElementById('cncToolChangeZ').value === '1.000 mm' &&
      document.getElementById('cncToolChangeStatus').textContent.startsWith('Work Z set.'));
    await toolChange.getByRole('spinbutton', { name: /Z jog step/ }).fill('2');
    await toolChange.getByRole('button', { name: 'Jog Z+', exact: true }).click();
    await next.click();
    await toolChange.waitFor({ state: 'hidden' });
    await page.waitForFunction(() => document.getElementById('cncRunPercent').textContent.startsWith('100%'));
    assert.equal(received.filter((block) => /G0X27Y16/.test(block)).length, drillBefore + 1);

    await page.getByRole('tab', { name: 'Simulation' }).click();
    const loadedText = 'G0 X4\nG1 X8 F100\nM30';
    await page.locator('#cncLoadFile').setInputFiles({ name: 'ai-stop-test.nc', mimeType: 'text/plain', buffer: Buffer.from(loadedText) });
    await page.waitForFunction(() => document.getElementById('cncFileName').textContent === 'ai-stop-test.nc');
    await page.getByRole('tab', { name: 'CNC AI' }).click();
    await ai.getByLabel('Request').fill('Run the loaded program');
    await ai.getByRole('button', { name: 'Preview AI plan' }).click();
    await page.waitForFunction(() => !document.getElementById('cncAiRun').disabled);
    assert.equal(await ai.getByLabel('Program G-code').inputValue(), loadedText);
    await ai.getByRole('button', { name: 'Run reviewed plan' }).click();
    await page.getByRole('button', { name: 'Stop AI motion' }).waitFor();
    await page.getByRole('tab', { name: 'Schematic', exact: true }).click();
    await page.getByRole('button', { name: 'Stop AI motion' }).click();
    await page.waitForFunction(() => document.getElementById('cncAiHoming').textContent === 'Homing required.' &&
      document.getElementById('cncAiActivityLog').textContent.includes('Controller stopped'));
    assert.ok(received.includes(String.fromCharCode(0x18)));
    assert.equal(await ai.getByRole('button', { name: 'Preview AI plan' }).isDisabled(), true);
    await app.evaluate(() => {
      globalThis.restoreCncReviewDialog();
      delete globalThis.restoreCncReviewDialog;
      delete globalThis.cncReviewResponse;
    });

    await page.getByRole('tab', { name: 'Machine' }).click();
    await machinePanel.getByRole('button', { name: 'Disconnect' }).click();
    await page.waitForFunction(() => document.getElementById('cncMachineState').textContent === 'Disconnected');
    assert.equal(await page.evaluate(async () => (await window.cncMachine.command('snapshot')).homed), false);
  } catch (error) {
    connection?.destroy();
    throw error;
  } finally {
    page.off('dialog', accept);
    await new Promise((resolve) => machine.close(resolve));
  }
}

export async function checkSchemeAiActivity(page) {
  await showCircuitTools(page);
  await page.locator('#exampleCircuit').selectOption('led');
  await page.waitForFunction(async () => (await window.previewSync.latest())?.title === 'LED junction');
  const savedCircuit = await page.evaluate(async () => { const { components, wires } = await window.previewSync.latest(); return JSON.stringify({ components, wires }); });
  await showCircuitTools(page);
  await page.getByRole('button', { name: 'Ask AI' }).click();
  const dialog = page.getByRole('dialog', { name: 'Ask Citadela' });
  async function draft(prompt) {
    await page.locator('#schemePrompt').fill(prompt);
    await page.locator('#generateScheme').click();
    await page.waitForFunction(() => !document.getElementById('schemeAiReview').hidden ||
      document.getElementById('schemeAssistantStatus').classList.contains('is-error'));
    assert.equal(await dialog.locator('#schemeAiReview').isVisible(), true, await page.locator('#schemeAssistantStatus').textContent());
  }
  await draft('Remove X1 from this schematic');
  assert.match(await dialog.locator('#schemeAiDiff').textContent(), /Removed · 3/);
  await dialog.getByRole('button', { name: 'Reject edit' }).click();
  assert.equal(await page.locator('#schematicViewport [data-component-id="X1"]').count() > 0, true);
  assert.equal(await page.evaluate(async () => { const { components, wires } = await window.previewSync.latest(); return JSON.stringify({ components, wires }); }), savedCircuit);
  await draft('Change resistor R1 to 470 ohms');
  assert.match(await dialog.locator('#schemeAiDiff').textContent(), /220 → 470/);
  assert.match(await dialog.locator('#schemeAiTelemetry').textContent(), /mA/);
  assert.match(await dialog.locator('#schemeAiLog').textContent(), /Changed .*resistance.*470/);
  assert.match(await dialog.locator('#schemeAiLog').textContent(), /local edit planner/);
  await dialog.getByRole('button', { name: /Changed .*resistance/ }).click();
  const mini = dialog.getByLabel('AI schematic preview');
  assert.ok(await mini.locator('.schematic-component.is-selected').count());
  assert.match(await dialog.locator('#schemeAiCaption').textContent(), /470/);
  await dialog.getByRole('button', { name: 'Approve and apply' }).click();
  await dialog.waitFor({ state: 'hidden' });
  await page.waitForFunction(async () => (await window.previewSync.latest())?.components.find(({ id }) => id === 'R1')?.params.resistance === 470);
  await page.getByRole('button', { name: 'AI activity', exact: true }).click();
  await page.locator('#schemePrompt').fill('Build a new circuit with a 5 V source, one red LED and a 330 Ω resistor');
  await page.locator('#generateScheme').click();
  await page.waitForFunction(() => !document.getElementById('schemeAssistantDialog').open ||
    document.getElementById('schemeAssistantStatus').classList.contains('is-error'));
  assert.equal(await page.locator('#schemeAssistantDialog').evaluate((element) => element.open), false,
    await page.locator('#schemeAssistantStatus').textContent());
  await dialog.waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: 'AI activity', exact: true }).click();
  assert.match(await dialog.locator('#schemeAiLog').textContent(), /Model grouped the design/);
  assert.match(await dialog.locator('#schemeAiLog').textContent(), /Schematic verified/);
  await dialog.getByRole('button', { name: 'Close Ask AI' }).click();
}

export async function checkCncLayout(page) {
  const current = page.viewportSize();
  await page.locator('#cncTab').click();
  for (const width of [900, 1100, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    const contained = await page.locator('#cncPanel > [role="tablist"]').evaluate((group) => {
      const bounds = group.getBoundingClientRect();
      const tabs = [...group.children].map((tab) => tab.getBoundingClientRect());
      return tabs.every((tab, index) => tab.width > 40 && tab.left >= bounds.left && tab.right <= bounds.right &&
        tabs.every((other, i) => i <= index || tab.right <= other.left || other.right <= tab.left || tab.bottom <= other.top || other.bottom <= tab.top));
    });
    assert.equal(contained, true, `CNC tabs overlap or overflow at ${width}px`);
    await page.getByRole('tab', { name: 'CNC AI' }).click();
    assert.equal(await page.getByRole('tabpanel', { name: 'CNC AI' }).isVisible(), true);
  }
  if (current) await page.setViewportSize(current);
}

export async function checkAiArduino(page) {
  await showCircuitTools(page);
  await page.getByRole('button', { name: 'Ask AI' }).click();
  const dialog = page.getByRole('dialog', { name: 'Ask Citadela' });
  await page.locator('#schemePrompt').fill('Build a new circuit with an Arduino Uno that blinks an LED on D9 through a 220 Ω resistor every 150 ms while a pushbutton on D4 is held. Keep the LED off when released. Generate the sketch.');
  await page.locator('#generateScheme').click();
  await dialog.getByLabel('AI schematic preview').waitFor({ timeout: 35000 });
  const adjacent = await dialog.locator('#schemeAiWorkspace').evaluate((node) => {
    const [preview, notes] = [...node.children].map((element) => element.getBoundingClientRect());
    return preview.right < notes.left && Math.abs(preview.top - notes.top) <= 1;
  });
  assert.equal(adjacent, true);
  try {
    await page.waitForFunction(() => !document.getElementById('schemeAssistantDialog').open ||
      document.getElementById('schemeAssistantStatus').classList.contains('is-error'), null, { timeout: 90000 });
  } catch (error) {
    const recent = (await dialog.locator('#schemeAiLog li').allTextContents()).slice(-12);
    throw new Error(`The Arduino draft did not finish.\n${recent.join('\n')}`, { cause: error });
  }
  assert.equal(await page.locator('#schemeAssistantDialog').evaluate((element) => element.open), false,
    await page.locator('#schemeAssistantStatus').textContent());
  await dialog.waitFor({ state: 'hidden' });
  await page.waitForFunction(async () => (await window.previewSync.latest()).components.some((part) =>
    part.id === 'U1' && /^:/.test(part.firmware?.hex || '') && part.firmware?.source.includes('pinMode(9, OUTPUT)')));
  await page.getByRole('button', { name: 'AI activity', exact: true }).click();
  assert.match(await dialog.locator('#schemeAiLog').textContent(), /ran but drove no wired output/i);
  assert.match(await dialog.locator('#schemeAiLog').textContent(), /Passed D1 off with the button released/);
  assert.match(await dialog.locator('#schemeAiLog').textContent(), /Passed LED current changes/);
  await dialog.getByRole('button', { name: 'Close Ask AI' }).click();
}

export async function checkPcbTransfer(page) {
  await page.getByRole('tab', { name: 'PCB', exact: true }).click();
  await page.getByRole('tab', { name: 'CNC Manufacturing' }).click();
  const global = page.getByLabel('Use fixed isolation for all traces');
  await global.check();
  const width = page.getByRole('spinbutton', { name: /Fixed trace isolation/ });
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
