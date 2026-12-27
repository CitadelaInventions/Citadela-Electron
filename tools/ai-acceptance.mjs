// Held-out Ask AI acceptance test. Clicks the actual UI and checks the committed
// schematic, rather than calling the local model or a planner directly.
// Examples:
//   node tools/ai-acceptance.mjs --list
//   ELECTRON_EXECUTABLE='/Applications/Citadela Electron.app/Contents/MacOS/Citadela Electron' node tools/ai-acceptance.mjs
//   node tools/ai-acceptance.mjs --case button_led --timeout-ms 600000
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { firstWorkspaceWindow, showCircuitTools } from './workspace-window.mjs';
import electronPath from 'electron';
import { analyzeCircuit } from '../src/circuitModel.js';
import { missingRequestedComponents } from '../src/aiPromptCoverage.js';
import { missingRequestedValues } from '../src/aiValueCoverage.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const types = (document, type) => document.components.filter((part) => part.type === type);
const one = (document, type) => {
  const found = types(document, type)[0];
  assert.ok(found, `Missing ${type}`);
  return found;
};
const count = (document, type, minimum = 1) =>
  assert.ok(types(document, type).length >= minimum,
    `Needs ${minimum} ${type} part${minimum === 1 ? '' : 's'}`);
const near = (value, wanted, tolerance = 0.02) =>
  Number.isFinite(value) && Math.abs(value - wanted) <=
    Math.max(Math.abs(wanted) * tolerance, 1e-12);
const hasSupply = (document, voltage) =>
  assert.ok(document.components.some((part) =>
    ['battery', 'vsource'].includes(part.type) && near(part.params.voltage, voltage)),
  `Needs a ${voltage} V DC supply`);

function netMap(document) {
  const parent = new Map();
  const key = (end) => `${end.componentId}:${end.pin}`;
  const find = (name) => {
    if (!parent.has(name)) parent.set(name, name);
    const next = parent.get(name);
    if (next === name) return name;
    const result = find(next);
    parent.set(name, result);
    return result;
  };
  for (const wire of document.wires) parent.set(find(key(wire.to)), find(key(wire.from)));
  return (part, pin) => find(`${part.id}:${pin}`);
}

function solve(document, modify = () => {}, steps = 24) {
  const circuit = structuredClone(document);
  modify(circuit);
  let state = null;
  let result;
  for (let step = 0; step < steps; step += 1) {
    result = analyzeCircuit(circuit, 1 / 60, state);
    state = result.state;
  }
  assert.equal(result.converged, true, 'Circuit solver did not converge');
  assert.deepEqual(result.warnings, [], 'Circuit solver reported warnings');
  return result;
}

function originalCircuitPreserved(before, after) {
  const parts = new Map(after.components.map((part) => [part.id, part]));
  const wires = new Map(after.wires.map((wire) => [wire.id, wire]));
  for (const part of before.components) {
    const updated = parts.get(part.id);
    assert.ok(updated, `Existing component ${part.id} was removed`);
    assert.equal(updated.type, part.type, `Existing component ${part.id} changed type`);
    assert.deepEqual(updated.params, part.params,
      `Existing component ${part.id} changed electrical values`);
  }
  for (const wire of before.wires) {
    const updated = wires.get(wire.id);
    assert.ok(updated, `Existing wire ${wire.id} was removed`);
    assert.deepEqual(updated.from, wire.from,
      `Existing wire ${wire.id} changed its start connection`);
    assert.deepEqual(updated.to, wire.to,
      `Existing wire ${wire.id} changed its end connection`);
  }
}

function switchLoad(document, loadType, controlType = 'switch') {
  const load = one(document, loadType);
  count(document, controlType);
  const state = (enabled) => solve(document, (circuit) => {
    for (const part of circuit.components) {
      if (part.type === 'switch') part.params.closed = enabled;
      if (part.type === 'pushbutton') part.params.pressed = enabled;
    }
  });
  const off = Math.abs(state(false).componentReadouts[load.id]?.current || 0);
  const on = Math.abs(state(true).componentReadouts[load.id]?.current || 0);
  assert.ok(on > 0.001 && on > off * 8 + 0.0005,
    `Operating the ${controlType} does not power the ${loadType}`);
}

function rcTopology(document, mode) {
  const source = one(document, 'acsource');
  const resistor = one(document, 'resistor');
  const capacitor = one(document, 'capacitor');
  const ground = one(document, 'ground');
  const net = netMap(document);
  const supply = net(source, 'p');
  const zero = net(ground, 'g');
  assert.equal(net(source, 'n'), zero, 'AC return is not grounded');
  const first = mode === 'low' ? resistor : capacitor;
  const second = mode === 'low' ? capacitor : resistor;
  const firstNets = [net(first, 'a'), net(first, 'b')];
  const secondNets = [net(second, 'a'), net(second, 'b')];
  assert.ok(firstNets.includes(supply), `${mode}-pass first part is not at the input`);
  assert.ok(secondNets.includes(zero), `${mode}-pass second part is not grounded`);
  const output = firstNets.find((candidate) =>
    candidate !== supply && secondNets.includes(candidate));
  assert.ok(output && output !== zero, `${mode}-pass series junction is missing`);
  const meter = one(document, 'voltmeter');
  assert.deepEqual([net(meter, 'a'), net(meter, 'b')].sort(),
    [output, zero].sort(), 'Voltmeter is not across the filtered output');
  solve(document);
}

const supported = [
  {
    id: 'ten_leds_new_circuit',
    prompt: 'Make a new circuit with 10 LEDs',
    check(document) {
      assert.equal(types(document, 'led').length, 10,
        'The request needs exactly ten LED objects, not one LED standing for ten');
      assert.ok(types(document, 'resistor').length >= 10,
        'Each LED branch needs a current-limiting resistor');
      const readouts = solve(document).componentReadouts;
      for (const led of types(document, 'led')) {
        assert.ok(Math.abs(readouts[led.id]?.current || 0) > 0.0001,
          `${led.id} is disconnected or cannot light`);
      }
    },
  },
  {
    id: 'five_independent_led_branches',
    prompt: 'Make five green LEDs light from a 9 V battery. Give each LED its own 470 ohm resistor so one failed LED does not turn off the others.',
    check(document) {
      const leds = types(document, 'led');
      assert.equal(leds.length, 5, 'Needs exactly five LED objects');
      assert.ok(leds.every((led) => led.params.color?.toLowerCase() === '#38c77b'),
        'All five LEDs should be green');
      hasSupply(document, 9);
      const limiters = types(document, 'resistor').filter((part) =>
        near(part.params.resistance, 470));
      assert.ok(limiters.length >= 5, 'Each LED needs its own 470 ohm resistor');
      const battery = one(document, 'battery');
      const net = netMap(document);
      const supply = net(battery, 'p');
      const ground = net(battery, 'n');
      const usedLimiters = new Set();
      for (const led of leds) {
        assert.equal(net(led, 'b'), ground,
          `${led.id} needs a direct battery return for an independent branch`);
        const anode = net(led, 'a');
        const limiter = limiters.find((part) =>
          (net(part, 'a') === supply && net(part, 'b') === anode) ||
          (net(part, 'b') === supply && net(part, 'a') === anode));
        assert.ok(limiter, `${led.id} has no dedicated series resistor`);
        assert.ok(!usedLimiters.has(limiter.id), `${limiter.id} is shared between LEDs`);
        usedLimiters.add(limiter.id);
      }
      const readouts = solve(document).componentReadouts;
      assert.ok(leds.every((led) => Math.abs(readouts[led.id]?.current || 0) > 0.0001),
        'All five LEDs should light');
    },
  },
  {
    id: 'two_button_and_light',
    prompt: 'Make a red LED turn on only while both of two buttons are held down, using a 5 V battery.',
    check(document) {
      const led = one(document, 'led');
      assert.equal(led.params.color?.toLowerCase(), '#f56f57', 'The LED should be red');
      hasSupply(document, 5);
      const buttons = types(document, 'pushbutton');
      assert.equal(buttons.length, 2, 'The condition needs two separate pushbuttons');
      const ledCurrent = (first, second) => Math.abs(solve(document, (circuit) => {
        circuit.components.find((part) => part.id === buttons[0].id).params.pressed = first;
        circuit.components.find((part) => part.id === buttons[1].id).params.pressed = second;
      }).componentReadouts[led.id]?.current || 0);
      const both = ledCurrent(true, true);
      assert.ok(both > 0.001, 'Both buttons held should light the LED');
      for (const [first, second] of [[false, false], [true, false], [false, true]]) {
        assert.ok(ledCurrent(first, second) < both / 20,
          'The LED must stay off unless both buttons are held');
      }
    },
  },
  {
    id: 'either_button_two_lamps',
    prompt: 'A pair of lamps should illuminate whenever either of two buttons is pressed, and go dark when neither is pressed. Use a 9 V battery.',
    check(document) {
      hasSupply(document, 9);
      const lamps = types(document, 'lamp');
      const buttons = types(document, 'pushbutton');
      assert.equal(lamps.length, 2, 'The pair needs two distinct lamps');
      assert.equal(buttons.length, 2, 'Either button requires two distinct controls');
      const currents = (first, second) => {
        const readouts = solve(document, (circuit) => {
          circuit.components.find((part) => part.id === buttons[0].id).params.pressed = first;
          circuit.components.find((part) => part.id === buttons[1].id).params.pressed = second;
        }).componentReadouts;
        return lamps.map((lamp) => Math.abs(readouts[lamp.id]?.current || 0));
      };
      const off = currents(false, false);
      for (const [first, second] of [[true, false], [false, true], [true, true]]) {
        const on = currents(first, second);
        for (const [index, current] of on.entries()) {
          assert.ok(current > 0.001 && current > off[index] * 20 + 0.0005,
            `Lamp ${index + 1} must light when either button is pressed`);
        }
      }
    },
  },
  {
    id: 'button_led_and_buzzer',
    prompt: 'A 5 V battery powers a red LED and a buzzer. One pushbutton should activate the LED and buzzer together.',
    check(document) {
      hasSupply(document, 5);
      const led = one(document, 'led');
      const buzzer = one(document, 'buzzer');
      const button = one(document, 'pushbutton');
      assert.equal(led.params.color?.toLowerCase(), '#f56f57', 'The LED should be red');
      const readings = (pressed) => solve(document, (circuit) => {
        circuit.components.find((part) => part.id === button.id).params.pressed = pressed;
      }).componentReadouts;
      const off = readings(false);
      const on = readings(true);
      for (const load of [led, buzzer]) {
        const low = Math.abs(off[load.id]?.current || 0);
        const high = Math.abs(on[load.id]?.current || 0);
        assert.ok(high > 0.001 && high > low * 20 + 0.0005,
          `${load.type} must activate when the button is pressed`);
      }
    },
  },
  {
    id: 'button_led',
    prompt: 'Could you make a 6 V battery circuit where a pushbutton lights a red LED through a 220 Ω current limiting resistor?',
    check(document) {
      count(document, 'battery'); count(document, 'led');
      count(document, 'resistor'); count(document, 'pushbutton');
      hasSupply(document, 6);
      assert.ok(types(document, 'resistor').some((part) => near(part.params.resistance, 220)));
      switchLoad(document, 'led', 'pushbutton');
    },
  },
  {
    id: 'three_bulbs',
    prompt: 'I want three small bulbs lit side by side from a 9 V battery so each has the full supply voltage.',
    check(document) {
      const lamps = types(document, 'lamp');
      assert.equal(lamps.length, 3, 'Needs exactly three lamp components');
      const battery = one(document, 'battery');
      hasSupply(document, 9);
      const net = netMap(document);
      const across = [net(battery, 'p'), net(battery, 'n')].sort();
      assert.notEqual(across[0], across[1]);
      for (const lamp of lamps) {
        assert.deepEqual([net(lamp, 'a'), net(lamp, 'b')].sort(), across,
          'Each lamp must be across the battery in parallel');
      }
      const result = solve(document);
      assert.ok(lamps.every((lamp) =>
        Math.abs(result.componentReadouts[lamp.id]?.current || 0) > 0.001));
    },
  },
  {
    id: 'fused_heater',
    prompt: 'A 9 V test bench heater should draw current only after I flip a toggle, with a fuse on the input.',
    check(document) {
      hasSupply(document, 9); count(document, 'switch'); count(document, 'fuse');
      const loads = document.components.filter((part) =>
        part.type === 'resistor' || part.type === 'lamp');
      assert.ok(loads.length, 'Needs a resistive heating load');
      const state = (closed) => solve(document, (circuit) => {
        for (const part of circuit.components) if (part.type === 'switch') part.params.closed = closed;
      });
      const off = state(false); const on = state(true);
      assert.ok(loads.some((part) => {
        const low = Math.abs(off.componentReadouts[part.id]?.power || 0);
        const high = Math.abs(on.componentReadouts[part.id]?.power || 0);
        return high > 0.1 && high > low * 10 + 0.01;
      }), 'Toggle does not control heating power');
    },
  },
  {
    id: 'motor_logic',
    prompt: 'A logic signal should start and stop a 12 V DC motor through an NMOS transistor; put a protection diode across the motor.',
    check(document) {
      hasSupply(document, 12);
      const motor = one(document, 'dc_motor');
      count(document, 'nmos'); count(document, 'logic_input');
      const diode = one(document, 'diode');
      const net = netMap(document);
      assert.deepEqual([net(diode, 'a'), net(diode, 'b')].sort(),
        [net(motor, 'a'), net(motor, 'b')].sort(),
        'Protection diode must be across the motor');
      const input = one(document, 'logic_input');
      const current = (value) => Math.abs(solve(document, (circuit) => {
        circuit.components.find((part) => part.id === input.id).params.value = value;
      }, 30).componentReadouts[motor.id]?.current || 0);
      assert.ok(current(true) > current(false) * 5 + 0.005,
        'Logic signal does not switch motor current');
    },
  },
  {
    id: 'motor_direction_lamp',
    prompt: "dc motor controlled with a resistor to controll direction & speed + a lamp to show it's speed",
    check(document) {
      const motor = one(document, 'dc_motor');
      const lamp = one(document, 'lamp');
      count(document, 'resistor'); count(document, 'potentiometer');
      count(document, 'logic_input'); count(document, 'nmos', 2);
      count(document, 'pmos', 2);
      const net = netMap(document);
      assert.deepEqual([net(lamp, 'a'), net(lamp, 'b')].sort(),
        [net(motor, 'a'), net(motor, 'b')].sort(),
        'Lamp must show motor drive voltage');
      const direction = one(document, 'logic_input');
      const rpm = (value) => solve(document, (circuit) => {
        circuit.components.find((part) => part.id === direction.id).params.value = value;
      }, 240).componentReadouts[motor.id]?.rpm;
      assert.ok(rpm(true) * rpm(false) < 0,
        'Direction control must reverse motor rotation');
    },
  },
  {
    id: 'lamp_series_resistor',
    prompt: 'Use a 9 V battery, switch, incandescent lamp, and 220 ohm resistor in series.',
    check(document) {
      count(document, 'battery'); count(document, 'switch');
      count(document, 'lamp');
      assert.ok(types(document, 'resistor').some((part) => near(part.params.resistance, 220)));
      switchLoad(document, 'lamp');
    },
  },
  {
    id: 'rc_low_pass',
    prompt: 'Smooth a 2 Hz AC signal with a 2 kΩ resistor followed by a 10 µF capacitor to ground. Measure the filtered node.',
    check(document) { rcTopology(document, 'low'); },
  },
  {
    id: 'rc_high_pass',
    prompt: 'Reject low frequencies using a 100 nF series capacitor then a 47 kΩ resistor to ground, driven by a 3 Hz AC source. Add an output voltmeter.',
    check(document) { rcTopology(document, 'high'); },
  },
  {
    id: 'semantic_high_pass',
    prompt: 'Let higher frequencies from a 3 Hz AC signal pass using a 100 nF capacitor and 47 kΩ resistor. Measure the output.',
    check(document) { rcTopology(document, 'high'); },
  },
  {
    id: 'semantic_low_pass',
    prompt: 'Smooth high-frequency noise on an AC signal using a resistor at the input and a capacitor between the output and ground. Measure the output.',
    check(document) { rcTopology(document, 'low'); },
  },
  {
    id: 'two_bit_counter',
    prompt: 'Please draw a discrete two-bit binary up-counter: clock input, transistor stages, and two indicator LEDs.',
    check(document) {
      count(document, 'clock'); count(document, 'led', 2);
      assert.ok(types(document, 'nmos').length + types(document, 'npn').length >= 2,
        'Counter needs discrete transistor stages');
      const issues = missingRequestedComponents('two-bit binary transistor counter', document);
      assert.deepEqual(issues, [], `Counter behavior: ${issues.join(', ')}`);
    },
  },
  {
    id: 'keypad_matrix',
    prompt: 'A keypad has three rows and two columns. Give every key its own pushbutton and use resistors to keep the column inputs low.',
    check(document) {
      count(document, 'pushbutton', 6); count(document, 'resistor', 2);
      const net = netMap(document);
      const pairs = types(document, 'pushbutton').map((part) =>
        [net(part, 'a'), net(part, 'b')].sort().join('|'));
      assert.equal(new Set(pairs).size, 6, 'The six keys need distinct row/column connections');
      const issues = missingRequestedComponents('keyboard row-and-column key matrix', document);
      assert.deepEqual(issues, [], `Matrix behavior: ${issues.join(', ')}`);
    },
  },
  {
    id: 'audio_preamp',
    prompt: 'I need a 9 V preamplifier for an audio tone. Add a volume knob and set closed-loop voltage gain near 10×.',
    check(document) {
      hasSupply(document, 9); count(document, 'acsource');
      count(document, 'potentiometer');
      assert.ok(types(document, 'opamp').length + types(document, 'npn').length >= 1,
        'Needs an active amplifier stage');
      count(document, 'resistor', 2);
      solve(document, () => {}, 60);
    },
  },
  {
    id: 'dusk_led',
    prompt: 'At dusk, turn on an LED from a 5 V supply using a light-dependent resistor and a transistor.',
    check(document) {
      hasSupply(document, 5); count(document, 'photoresistor'); count(document, 'led');
      assert.ok(['npn', 'pnp', 'nmos', 'pmos'].some((type) => types(document, type).length),
        'Needs a transistor for light-controlled switching');
      const sensor = one(document, 'photoresistor');
      const led = one(document, 'led');
      const current = (lightLevel) => Math.abs(solve(document, (circuit) => {
        circuit.components.find((part) => part.id === sensor.id).params.lightLevel = lightLevel;
      }).componentReadouts[led.id]?.current || 0);
      assert.ok(current(0) > current(1) * 2 + 0.0005,
        'LED does not turn on more strongly in darkness');
    },
  },
  {
    id: 'heat_alarm',
    prompt: 'Ring a buzzer at high temperature. Use an NTC sensor and a transistor or comparator to switch a 5 V supply.',
    check(document) {
      hasSupply(document, 5); count(document, 'thermistor'); count(document, 'buzzer');
      assert.ok(['npn', 'pnp', 'nmos', 'pmos', 'comparator'].some((type) =>
        types(document, type).length), 'Needs an active temperature-controlled switch');
      const sensor = one(document, 'thermistor');
      const buzzer = one(document, 'buzzer');
      const current = (temperature) => Math.abs(solve(document, (circuit) => {
        circuit.components.find((part) => part.id === sensor.id).params.sensedTemperature = temperature;
      }).componentReadouts[buzzer.id]?.current || 0);
      assert.ok(current(80) > current(20) * 2 + 0.0005,
        'Buzzer does not respond more strongly to high temperature');
    },
  },
  {
    id: 'metered_resistor',
    prompt: 'From a 9 V source, feed a 470 Ω resistor. Show current with a series ammeter and measure the resistor voltage with a voltmeter.',
    check(document) {
      hasSupply(document, 9); count(document, 'ammeter'); count(document, 'voltmeter');
      const resistor = types(document, 'resistor').find((part) => near(part.params.resistance, 470));
      assert.ok(resistor, 'Needs a 470 Ω resistor');
      const net = netMap(document);
      const meter = one(document, 'voltmeter');
      assert.deepEqual([net(meter, 'a'), net(meter, 'b')].sort(),
        [net(resistor, 'a'), net(resistor, 'b')].sort(),
        'Voltmeter is not across the resistor');
      const ammeter = one(document, 'ammeter');
      assert.notEqual(net(ammeter, 'a'), net(ammeter, 'b'),
        'Ammeter is shorted rather than in series');
      const readout = solve(document).componentReadouts[ammeter.id];
      assert.ok(Math.abs(readout?.current || 0) > 0.005,
        'Ammeter shows no powered current');
    },
  },
];

const unsupported = [
  { id: 'wifi_transmitter',
    prompt: 'Please design an actual 2.4 GHz Wi-Fi radio transmitter with an antenna from scratch.',
    reason: /radio|wireless|antenna|wi[ -]?fi|signal model/i },
  { id: 'mains_transformer',
    prompt: 'Make a mains transformer circuit for a 230 V wall outlet.',
    reason: /transformer|mains|power model/i },
];

const edits = [
  {
    id: 'add_ten_leds_to_starter',
    prompt: 'add 10 LEDs',
    check(document, before) {
      assert.equal(before.title, 'Starter circuit',
        'The count-addition test must start from the current starter circuit');
      originalCircuitPreserved(before, document);
      assert.equal(types(document, 'led').length, types(before, 'led').length + 10,
        'The edit needs ten additional LED objects');
      const newResistors = types(document, 'resistor').filter((part) =>
        !before.components.some((existing) => existing.id === part.id));
      assert.ok(newResistors.length >= 10,
        'Each added LED needs a separate current limiter');
      assert.equal(types(document, 'vsource').length, types(before, 'vsource').length,
        'The LEDs should use the existing supply');
      const readouts = solve(document, () => {}, 60).componentReadouts;
      for (const led of types(document, 'led')) {
        assert.ok(Math.abs(readouts[led.id]?.current || 0) > 0.0001,
          `${led.id} does not light from the existing supply`);
      }
      const baseResistor = one(before, 'resistor');
      assert.ok(Math.abs(readouts[baseResistor.id]?.current || 0) > 0.001,
        'The original powered branch stopped working');
    },
  },
  {
    id: 'extend_motor_with_voltage_indicator',
    example: 'motor',
    prompt: 'Add a voltmeter across the motor terminals in this circuit so I can read the voltage applied to the motor. Keep the motor, coil, relay, and their wiring.',
    check(document, before) {
      originalCircuitPreserved(before, document);
      const motor = one(document, 'dc_motor');
      const newMeters = types(document, 'voltmeter').filter((part) =>
        !before.components.some((existing) => existing.id === part.id));
      assert.equal(newMeters.length, 1, 'The edit needs one new voltmeter');
      const net = netMap(document);
      assert.deepEqual([net(newMeters[0], 'a'), net(newMeters[0], 'b')].sort(),
        [net(motor, 'a'), net(motor, 'b')].sort(),
        'The new meter must be connected across the existing motor');
      const readouts = solve(document, () => {}, 60).componentReadouts;
      const motorVoltage = Math.abs(readouts[motor.id]?.voltage || 0);
      const meterVoltage = Math.abs(readouts[newMeters[0].id]?.voltage || 0);
      assert.ok(motorVoltage > 0.1 && near(meterVoltage, motorVoltage),
        'The added meter must read the actual motor terminal voltage');
    },
  },
  {
    id: 'extend_heater_with_switched_led',
    basePrompt: 'Build a 12 V electric heater with a switch',
    prompt: 'Add an LED indicator that lights only while the heater switch is closed, with its own resistor. Keep the existing heater wiring.',
    check(document, before) {
      originalCircuitPreserved(before, document);
      const switchPart = one(before, 'switch');
      const heater = types(before, 'resistor').find((part) =>
        /heat/i.test(`${part.id} ${part.name || ''}`));
      assert.ok(heater, 'The base needs a heating element');
      const newLeds = types(document, 'led').filter((part) =>
        !before.components.some((existing) => existing.id === part.id));
      const newResistors = types(document, 'resistor').filter((part) =>
        !before.components.some((existing) => existing.id === part.id));
      assert.equal(newLeds.length, 1, 'The edit needs one new LED indicator');
      assert.ok(newResistors.length, 'The LED needs its own series resistor');
      const net = netMap(document);
      const ledAnode = net(newLeds[0], 'a');
      const zero = net(one(before, 'ground'), 'g');
      assert.equal(net(newLeds[0], 'b'), zero, 'The new LED needs the common return');
      assert.ok(newResistors.some((part) =>
        (net(part, 'a') === ledAnode && net(part, 'b') !== zero) ||
        (net(part, 'b') === ledAnode && net(part, 'a') !== zero)),
      'The new LED needs a separate series current limiter');
      const readouts = (closed) => solve(document, (circuit) => {
        circuit.components.find((part) => part.id === switchPart.id).params.closed = closed;
      }, 60).componentReadouts;
      const off = readouts(false);
      const on = readouts(true);
      const lowLed = Math.abs(off[newLeds[0].id]?.current || 0);
      const highLed = Math.abs(on[newLeds[0].id]?.current || 0);
      assert.ok(highLed > 0.001 && highLed > lowLed * 20 + 0.0005,
        'The LED must indicate the heater switch state');
      const lowHeat = Math.abs(off[heater.id]?.power || 0);
      const highHeat = Math.abs(on[heater.id]?.power || 0);
      assert.ok(highHeat > 0.1 && highHeat > lowHeat * 20 + 0.01,
        'The existing heater must still respond to its switch');
    },
  },
  {
    id: 'change_existing_resistor_value',
    example: 'led',
    prompt: "Change this circuit's resistor R1 to 100 ohms.",
    check(document, before) {
      assert.equal(document.components.length, before.components.length,
        'Changing a resistor value should not add or remove parts');
      originalCircuitPreserved({ ...before,
        components: before.components.filter((part) => part.id !== 'R1'),
      }, document);
      const previous = before.components.find((part) => part.id === 'R1');
      const updated = document.components.find((part) => part.id === 'R1');
      assert.ok(previous && updated && previous.type === 'resistor' &&
        updated.type === 'resistor', 'R1 must remain the same resistor');
      assert.ok(near(updated.params.resistance, 100, 0), 'R1 must be 100 ohms');
      for (const [key, value] of Object.entries(previous.params)) {
        if (key !== 'resistance') assert.deepEqual(updated.params[key], value,
          `R1.${key} changed unexpectedly`);
      }
      const led = one(document, 'led');
      const previousCurrent = Math.abs(solve(before).componentReadouts[led.id]?.current || 0);
      const updatedCurrent = Math.abs(solve(document).componentReadouts[led.id]?.current || 0);
      assert.ok(updatedCurrent > previousCurrent * 1.5,
        'The changed resistance should increase LED current');
    },
  },
];

const cases = [
  ...supported.map((item) => ({ ...item, expected: 'schematic' })),
  ...unsupported.map((item) => ({ ...item, expected: 'rejection' })),
  ...edits.map((item) => ({ ...item, expected: 'edit' })),
];

function parseArgs(argv) {
  const options = { ids: [], timeoutMs: 600000, json: 'qa/ai-acceptance.json', list: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--list') options.list = true;
    else if (arg === '--case') options.ids.push(argv[++index]);
    else if (arg === '--timeout-ms') options.timeoutMs = Number(argv[++index]);
    else if (arg === '--json') options.json = argv[++index];
    else throw new Error(`Unknown option: ${arg}`);
  }
  assert.ok(options.ids.every((id) => cases.some((item) => item.id === id)),
    'Unknown --case ID');
  assert.ok(Number.isInteger(options.timeoutMs) && options.timeoutMs >= 1000 &&
    options.timeoutMs <= 600000, 'Use --timeout-ms from 1000 to 600000');
  assert.ok(options.json && typeof options.json === 'string');
  return options;
}

const options = parseArgs(process.argv.slice(2));
if (options.list) {
  for (const item of cases) console.log(`${item.id}\t${item.expected}\t${item.prompt}`);
  process.exit(0);
}
const selected = options.ids.length
  ? cases.filter((item) => options.ids.includes(item.id)) : cases;
const executable = process.env.ELECTRON_EXECUTABLE;
let app;
let page;
async function launch() {
  app = await electron.launch({
    executablePath: executable ? path.resolve(root, executable) : electronPath,
    args: executable ? [] : ['.'], cwd: root, env: process.env,
  });
  if (process.env.CITADELA_AI_DEBUG === '1') {
    app.process()?.stderr?.on('data', (chunk) => process.stderr.write(chunk));
  }
  page = await firstWorkspaceWindow(app);
  await showCircuitTools(page);
  await page.locator('#openSchemeAssistant').waitFor({ timeout: 30000 });
}

async function insertBasePrompt(prompt) {
  await showCircuitTools(page);
  await page.locator('#openSchemeAssistant').click();
  await page.locator('#schemePrompt').fill(prompt);
  await page.locator('#generateScheme').click();
  await page.waitForFunction(() => {
    const dialog = document.querySelector('#schemeAssistantDialog');
    const button = document.querySelector('#generateScheme');
    return !dialog?.open || button && !button.disabled;
  }, null, { timeout: options.timeoutMs });
  const state = await page.evaluate(() => ({
    open: document.querySelector('#schemeAssistantDialog')?.open,
    status: document.querySelector('#schemeAssistantStatus')?.textContent || '',
  }));
  assert.equal(state.open, false, `Could not create the checked base: ${state.status}`);
}

async function runCase(item) {
  const started = Date.now();
  try {
    if (item.example) {
      await showCircuitTools(page);
      await page.locator('#exampleCircuit').selectOption(item.example);
    }
    if (item.basePrompt) await insertBasePrompt(item.basePrompt);
  } catch (error) {
    try {
      if (await page.locator('#schemeAssistantDialog').evaluate((dialog) => dialog.open)) {
        await page.locator('#closeSchemeAssistant').click();
      }
    } catch { /* The base setup failure is the test result. */ }
    return { id: item.id, expected: item.expected, prompt: item.prompt,
      passed: false, seconds: Math.round((Date.now() - started) / 100) / 10,
      timedOut: false, committed: false, status: '',
      issue: `Base setup: ${error.message}`, components: 0, wires: 0, types: {} };
  }
  const before = await page.evaluate(() => window.previewSync.latest());
  let timedOut = false;
  let status = '';
  let committed = false;
  let document = null;
  let issue = null;
  try {
    await showCircuitTools(page);
    await page.locator('#openSchemeAssistant').click();
    await page.locator('#schemePrompt').fill(item.prompt);
    await page.locator('#generateScheme').click();
    try {
      await page.waitForFunction(() => {
        const dialog = document.querySelector('#schemeAssistantDialog');
        const button = document.querySelector('#generateScheme');
        return !dialog?.open || button && !button.disabled;
      }, null, { timeout: options.timeoutMs });
    } catch (error) {
      timedOut = true;
      throw new Error(`Ask AI stayed busy for ${options.timeoutMs} ms: ${error.message}`);
    }
    const state = await page.evaluate(async () => ({
      open: document.querySelector('#schemeAssistantDialog')?.open,
      status: document.querySelector('#schemeAssistantStatus')?.textContent || '',
      schematic: document.querySelector('#schematicTab')?.getAttribute('aria-selected'),
      circuit: await window.previewSync.latest(),
    }));
    status = state.status;
    committed = !state.open;
    document = state.circuit;
    if (item.expected === 'schematic' || item.expected === 'edit') {
      assert.equal(state.open, false, `No schematic was inserted: ${status}`);
      assert.equal(state.schematic, 'true', 'Result did not open in the schematic view');
      assert.ok(document.components.length >= 3 && document.wires.length >= 2,
        'Committed circuit is missing parts or wires');
      assert.notDeepEqual(document, before, 'Circuit did not change after Ask AI');
      const missingParts = missingRequestedComponents(item.prompt, document);
      const missingValues = missingRequestedValues(item.prompt, document);
      assert.deepEqual(missingParts, [], `Missing requested parts: ${missingParts.join(', ')}`);
      assert.deepEqual(missingValues, [], `Wrong requested values: ${missingValues.join(', ')}`);
      item.check(document, before);
      if (item.maxSeconds) {
        assert.ok((Date.now() - started) / 1000 <= item.maxSeconds,
          `Ask AI took more than ${item.maxSeconds} seconds for this request`);
      }
    } else {
      assert.equal(state.open, true, 'Unsupported request unexpectedly inserted a schematic');
      assert.match(status, item.reason, 'Unsupported request did not explain the missing model');
      assert.deepEqual(document, before, 'Unsupported request changed the circuit');
    }
  } catch (error) {
    issue = error.message;
  } finally {
    if (!timedOut) {
      try {
        if (committed) {
          await page.locator('#undoButton').click();
          const restored = await page.evaluate(() => window.previewSync.latest());
          if (item.expected === 'edit') {
            assert.deepEqual(restored, before,
              'Undo did not restore the original circuit');
          } else {
            assert.equal(restored.components.length, before.components.length,
              'Undo did not restore the previous component count');
            assert.equal(restored.wires.length, before.wires.length,
              'Undo did not restore the previous wire count');
          }
        } else if (await page.locator('#schemeAssistantDialog').evaluate((dialog) => dialog.open)) {
          await page.locator('#closeSchemeAssistant').click();
        }
      } catch (cleanupError) {
        issue = [issue, `Cleanup: ${cleanupError.message}`].filter(Boolean).join('; ');
      }
    }
  }
  return { id: item.id, expected: item.expected, prompt: item.prompt,
    passed: !issue, seconds: Math.round((Date.now() - started) / 100) / 10,
    timedOut, committed, status, issue,
    components: document?.components.length || 0,
    wires: document?.wires.length || 0,
    types: document ? Object.fromEntries([...new Set(document.components.map((part) => part.type))]
      .map((type) => [type, types(document, type).length])) : {},
  };
}

const results = [];
try {
  await launch();
  for (const [index, item] of selected.entries()) {
    const result = await runCase(item);
    results.push(result);
    console.log(JSON.stringify(result));
    if (result.timedOut && index + 1 < selected.length) {
      await app.close(); // Drop the outstanding inference before the next case.
      await launch();
    }
  }
} finally {
  if (app) await app.close();
}

const summary = { total: results.length,
  supported: results.filter((item) => item.expected === 'schematic').length,
  unsupported: results.filter((item) => item.expected === 'rejection').length,
  edits: results.filter((item) => item.expected === 'edit').length,
  passed: results.filter((item) => item.passed).length,
  failed: results.filter((item) => !item.passed).length,
  model: 'Ask AI UI, including its selected local model and checked builders',
};
const output = path.resolve(root, options.json);
await fs.mkdir(path.dirname(output), { recursive: true });
await fs.writeFile(output, `${JSON.stringify({ summary, results }, null, 2)}\n`);
console.log(JSON.stringify({ summary, report: output }));
if (summary.failed) process.exitCode = 1;
