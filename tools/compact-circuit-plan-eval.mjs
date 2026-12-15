// Experimental end-to-end Ollama benchmark for the compact intent format.
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { compactCircuitPlanSchema, compactCircuitPlanMessages,
  normalizeCompactCircuitPlan } = require('../electron/compactCircuitPlan.cjs');

const CASES = [
  ['Make a doorbell that rings when I press a button.', 'simple-load', 'buzzer'],
  ['Build an electric heater with an on/off switch and fuse.', 'heater-switch', 'resistor'],
  ['Power a lamp and an LED in parallel from a 9 V battery.', 'simple-load', 'lamp'],
  ['Make an RC high-pass filter using a capacitor in series and a grounded resistor.', 'rc-high-pass', null],
  ['Make an RC low-pass filter with a resistor then capacitor to ground.', 'rc-low-pass', null],
  ['Rectify an AC source with one diode and measure the load voltage.', 'rectifier', null],
  ['Create a 5 V potentiometer divider and read the wiper with a voltmeter.', 'pot-divider', null],
  ['Turn an LED on when a light sensor sees darkness.', 'light-sensor-led', 'led'],
  ['Use a thermistor to turn on a fan when it gets hot.', 'thermistor-fan', 'dc_motor'],
  ['Create a four-row keyboard matrix with column resistors.', 'keyboard-matrix', null],
  ['Build a two-bit transistor counter that advances on clock pulses.', 'transistor-counter', null],
  ['Make a volume-controlled audio amplifier for headphones.', 'audio-amplifier', null],
  ['Dim an LED using a potentiometer.', 'led-dimmer', 'led'],
  ['Use an NMOS transistor and logic input to switch a DC motor.', 'motor-driver', 'dc_motor'],
  ['Build an electromagnet with a powered coil.', 'electromagnet', 'inductor'],
  ['Build a NAND gate using two NPN transistors.', 'transistor-nand', null],
  ['Build a transistor inverter with a 5 V supply.', 'transistor-inverter', null],
  ['Build a 4-bit binary counter from transistors.', 'unsupported', null],
  ['Make a WiFi radio with USB audio.', 'unsupported', null],
];

const model = process.env.CITADELA_LOCAL_AI_MODEL || 'qwen3.5:4b-q4_K_M';
const results = [];
for (const [prompt, expectedKind, expectedLoad] of CASES) {
  const started = Date.now();
  try {
    const response = await fetch('http://127.0.0.1:11434/api/chat', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(120000),
      body: JSON.stringify({ model, stream: false, think: false,
        format: compactCircuitPlanSchema(), keep_alive: '10m',
        options: { temperature: 0, num_ctx: 3072, num_predict: 320 },
        messages: compactCircuitPlanMessages(prompt),
      }),
    });
    if (!response.ok) throw new Error(`Ollama returned ${response.status}`);
    const data = await response.json();
    const plan = normalizeCompactCircuitPlan(JSON.parse(data.message?.content || '{}'), prompt);
    const row = { prompt, expectedKind, actualKind: plan.kind,
      passKind: plan.kind === expectedKind,
      passLoad: expectedLoad === null ||
        plan.loads?.some((part) => part.type === expectedLoad) === true,
      seconds: Math.round((Date.now() - started) / 100) / 10,
      outputTokens: data.eval_count, plan };
    results.push(row); console.log(JSON.stringify(row));
  } catch (error) {
    const row = { prompt, expectedKind, actualKind: null, passKind: false,
      passLoad: false, seconds: Math.round((Date.now() - started) / 100) / 10,
      error: error.message };
    results.push(row); console.log(JSON.stringify(row));
  }
}
const summary = { tested: results.length,
  kindCorrect: results.filter((row) => row.passKind).length,
  loadCorrect: results.filter((row) => row.passLoad).length,
  under120Seconds: results.filter((row) => row.seconds <= 120).length };
await fs.mkdir('qa', { recursive: true });
await fs.writeFile('qa/compact-circuit-plan-eval.json',
  `${JSON.stringify({ model, summary, results }, null, 2)}\n`);
console.log(JSON.stringify({ summary }));
