import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { compileUnoSketch } from '../electron/arduinoCompiler.cjs';
import { createComponent } from '../src/componentCatalog.js';
import { analyzeCircuit } from '../src/circuitModel.js';
import { createUnoFleet } from '../src/unoRuntime.js';

const root = path.resolve(import.meta.dirname, '..');
const cache = await mkdtemp(path.join(os.tmpdir(), 'citadela-uno-test-'));
try {
  const source = `#include <Servo.h>
Servo arm;
void setup() {
  Serial.begin(9600);
  pinMode(4, INPUT_PULLUP);
  analogWrite(5, 64);
  arm.attach(9);
  arm.write(135);
}
void loop() {
  Serial.print(analogRead(A0));
  Serial.print(',');
  Serial.println(digitalRead(4));
  if (Serial.available()) { Serial.print("RX:"); Serial.println(char(Serial.read())); }
  delay(30);
}`;
  const { hex } = await compileUnoSketch(source, path.join(root, 'build', 'arduino'), cache);
  const uno = createComponent('arduino_uno', 0, 0, 'U1');
  uno.params.usbPower = true;
  uno.firmware = { source, hex };
  const first = createComponent('resistor', 0, 0, 'R1');
  const second = createComponent('resistor', 0, 0, 'R2');
  first.params.resistance = second.params.resistance = 10_000;
  const servo = createComponent('servo', 0, 0, 'S1');
  const wire = (id, firstId, firstPin, secondId, secondPin) => ({ id,
    from: { componentId: firstId, pin: firstPin }, to: { componentId: secondId, pin: secondPin } });
  const document = { components: [uno, first, second, servo], wires: [
    wire('W1', 'U1', 'vcc', 'R1', 'a'), wire('W2', 'R1', 'b', 'U1', 'a0'),
    wire('W3', 'U1', 'a0', 'R2', 'a'), wire('W4', 'R2', 'b', 'U1', 'gnd2'),
    wire('W5', 'U1', 'gnd3', 'U1', 'd4'), wire('W6', 'U1', 'd9', 'S1', 'signal'),
    wire('W7', 'U1', 'vcc', 'S1', 'vcc'), wire('W8', 'U1', 'gnd2', 'S1', 'gnd'),
  ] };
  const fleet = createUnoFleet();
  fleet.sync(document.components);
  fleet.get('U1').send('Z');
  let result = analyzeCircuit(document);
  let outputs;
  for (let frame = 0; frame < 110; frame += 1) {
    outputs = fleet.advance(.008, result.componentReadouts);
    result = analyzeCircuit(document, .008, result.state, outputs);
  }
  assert.equal(result.converged, true);
  assert.equal(result.componentReadouts.U1.powered, true);
  assert.match(fleet.get('U1').serial(), /(?:511|512),0/);
  assert.match(fleet.get('U1').serial(), /RX:Z/);
  assert.ok(Math.abs(outputs.U1.d5.duty - .25) < .09, JSON.stringify(outputs.U1.d5));
  assert.ok(Math.abs(result.componentReadouts.U1.d5Current) < 1e-6,
    'An open PWM pin should not draw current.');
  assert.ok(Math.abs(result.componentReadouts.S1.targetAngle - 135) < 4,
    JSON.stringify(result.componentReadouts.S1));
  assert.equal(result.pinNodes['U1:gnd'], result.pinNodes['U1:gnd3']);
  assert.equal(result.pinNodes['U1:a4'], result.pinNodes['U1:sda']);
  console.log('Uno compilation, virtual USB, analog and digital input, PWM, serial, Servo, and pin aliases passed.');
} finally {
  await rm(cache, { recursive: true, force: true, maxRetries: 5 });
}
