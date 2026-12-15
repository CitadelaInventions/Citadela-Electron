// Quick, model-free audit of Ask AI's checked builders and circuit compiler.
// It records current coverage; a failure here is an implementation gap, not a
// claim that every free-form circuit request should be accepted.
import fs from 'node:fs/promises';
import { buildPromptScheme } from '../src/aiSchemePipeline.js';

const cases = [
  ['lamp', 'Connect a lamp to a 9 V battery.', ['battery', 'lamp']],
  ['lamp_switch', 'Connect a lamp to a 9 V battery and a switch.', ['battery', 'switch', 'lamp']],
  ['bulb', 'Power a light bulb using a battery.', ['battery', 'lamp']],
  ['incandescent_light', 'Power an incandescent light using a 9 V battery.', ['battery', 'lamp']],
  ['lamp_resistor', 'Use a 9 V battery, switch, lamp, and 220 ohm resistor.', ['battery', 'switch', 'lamp', 'resistor']],
  ['lamp_capacitor', 'Use a 9 V battery, lamp, and capacitor in parallel.', ['battery', 'lamp', 'capacitor']],
  ['buzzer', 'Ring a buzzer from a 9 V battery with a switch.', ['battery', 'switch', 'buzzer']],
  ['motor', 'Run a DC motor from a 12 V battery and a switch.', ['battery', 'switch', 'dc_motor']],
  ['resistor', 'Power a 470 ohm resistor from a 9 V battery.', ['battery', 'resistor']],
  ['capacitor_charge', 'Charge a 100 uF capacitor from a 9 V battery through a 1 kOhm resistor.', ['battery', 'resistor', 'capacitor']],
  ['inductor', 'Power a 10 mH inductor from a 5 V DC source.', ['vsource', 'inductor']],
  ['diode', 'Power a silicon diode from a 5 V battery through a resistor.', ['battery', 'resistor', 'diode']],
  ['schottky', 'Power a Schottky diode from a 5 V battery through a resistor.', ['battery', 'resistor', 'schottky']],
  ['zener', 'Make a 5 V Zener diode regulator from a 9 V battery.', ['battery', 'resistor', 'zener']],
  ['photodiode', 'Connect a photodiode and resistor to a 5 V supply.', ['vsource', 'resistor', 'photodiode']],
  ['led', 'Light a green LED using a 3 V battery and 220 ohm resistor.', ['battery', 'resistor', 'led']],
  ['rgb_led', 'Power an RGB LED from a 5 V battery with three resistors.', ['battery', 'resistor', 'rgb_led']],
  ['potentiometer', 'Make a potentiometer divider from a 5 V battery.', ['battery', 'potentiometer']],
  ['switch', 'Connect a switch and resistor to a 9 V battery.', ['battery', 'switch', 'resistor']],
  ['pushbutton', 'Press a pushbutton to light an LED from a 5 V battery.', ['battery', 'pushbutton', 'led']],
  ['fuse', 'Put a fuse and lamp in series with a 9 V battery.', ['battery', 'fuse', 'lamp']],
  ['relay', 'Use a 5 V relay to switch a lamp from a 9 V battery.', ['battery', 'relay', 'lamp']],
  ['thermistor', 'Use a thermistor to turn on a fan when hot.', ['thermistor', 'dc_motor']],
  ['photoresistor', 'Use a photoresistor to turn on an LED in the dark.', ['photoresistor', 'led']],
  ['voltmeter', 'Measure the voltage across a resistor from a 9 V battery.', ['battery', 'resistor', 'voltmeter']],
  ['ammeter', 'Measure current through a 470 ohm resistor from a 9 V battery.', ['battery', 'resistor', 'ammeter']],
  ['npn', 'Use an NPN transistor to switch an LED from a 5 V battery.', ['battery', 'npn', 'led']],
  ['pnp', 'Use a PNP transistor to switch an LED from a 5 V battery.', ['battery', 'pnp', 'led']],
  ['nmos', 'Use an NMOS transistor to switch a lamp from a 12 V battery.', ['battery', 'nmos', 'lamp']],
  ['pmos', 'Use a PMOS transistor to switch a lamp from a 12 V battery.', ['battery', 'pmos', 'lamp']],
  ['and_gate', 'Build a 2-input AND gate with indicator LED.', ['and', 'led']],
  ['comparator', 'Use a comparator to turn on a lamp when a sensor voltage is high.', ['comparator', 'lamp']],
  ['opamp', 'Make an audio amplifier using an op-amp and a potentiometer.', ['opamp', 'potentiometer']],
  ['servo', 'Power a servo motor from a 5 V battery and control it with a logic input.', ['battery', 'servo', 'logic_input']],
  ['arduino', 'Power an Arduino Uno board from a 5 V battery and blink an LED.', ['battery', 'arduino_uno', 'led']],
];

const results = [];
for (const [id, prompt, required] of cases) {
  try {
    const built = await buildPromptScheme(prompt);
    const types = built.document.components.map((part) => part.type);
    const missing = required.filter((type) => !types.includes(type));
    results.push({ id, prompt, passed: missing.length === 0,
      source: built.source, missing, types });
  } catch (error) {
    results.push({ id, prompt, passed: false, error: error.message });
  }
}
const summary = { total: results.length,
  passed: results.filter((result) => result.passed).length,
  rejected: results.filter((result) => result.error).length,
  silentOmissions: results.filter((result) => result.missing?.length).length,
  scope: 'Checked builders and compiler only; local model is not called.',
};
await fs.mkdir('qa', { recursive: true });
await fs.writeFile('qa/ai-basic-components-audit.json',
  `${JSON.stringify({ summary, results }, null, 2)}\n`);
console.log(JSON.stringify(summary));
