import { createComponent, getComponentDefinition } from './componentCatalog.js';
import { isEducationChip } from './educationChips.js';
import { logicIcInfo } from './logicIcCatalog.js';

const directions = {
  vsource: 'Connect the load between positive and negative. Use the negative terminal as the return reference.',
  acsource: 'Connect the intended load across the two output terminals. The voltage reverses over each cycle.',
  isource: 'Give current a closed path through the load. The load sets the voltage required from the source.',
  logic_input: 'Connect OUT to a logic input and use a shared ground. Switch the source between low and high.',
  clock: 'Connect OUT to a clock input with a common return. Watch the voltage alternate between logic levels.',
  ground: 'Place ground at the common return where you want the circuit to read 0 V.',
  resistor: 'Place the resistor in series to limit current. Measure the voltage drop across its two leads.',
  capacitor: 'Put a resistor in series to limit charge current. Switch the supply to 0 V to release charge through the resistor.',
  inductor: 'Wire the winding in series with the load. Switch the drive and watch the winding current ramp.',
  potentiometer: 'Apply the supply across the ends A and B. Connect your signal to the center wiper.',
  diode: 'Connect the anode toward the positive side and the cathode toward the return. Reverse the drive to see it block.',
  schottky: 'Point the cathode toward the return for forward conduction. Compare its forward drop to a silicon diode.',
  zener: 'Connect the cathode to the positive supply through a resistor. Increase reverse voltage to reach the clamp region.',
  led: 'Place a current-limiting resistor in series and connect the cathode toward the return.',
  photodiode: 'Reverse-bias the diode through a load or current-sensing input. Increase light and watch the reverse current.',
  rgb_led: 'Return the common cathode to ground. Give each anode its own resistor and drive the colors independently.',
  npn: 'Connect the emitter to ground, put the load above the collector, and drive the base through a resistor.',
  pnp: 'Connect the emitter to the positive rail, put the load below the collector, and pull the base lower through a resistor.',
  nmos: 'Connect the source to ground and put the load between drain and the positive rail. Raise gate voltage above source.',
  pmos: 'Connect the source to the positive rail and put the load below the drain. Pull the gate below the source to switch on.',
  comparator: 'Drive the + input and put a reference on −. Sweep the + input through the reference to switch the output.',
  opamp: 'For a voltage follower, apply the signal to + and feed OUT directly back to −.',
  switch: 'Place the switch in series with the load so the contact controls the current path.',
  pushbutton: 'Insert the button in series. Hold it closed to complete the path and release it to open the path.',
  fuse: 'Put the fuse in series with the load. Increase current to trip the fuse and reset the demo to replace it.',
  relay: 'Energize the coil from its drive. Wire the load through the separate contact A and contact B terminals.',
  spdt_switch: 'Drive COM and connect a different load to each throw. Toggle which branch receives power.',
  lamp: 'Connect the lamp across a supply rated for the lamp. Watch output change with the drive.',
  buzzer: 'Apply the rated voltage across the buzzer. A switch in series controls when the buzzer sounds.',
  voltmeter: 'Connect across the two nodes you want to measure, in parallel with the load.',
  ammeter: 'Open the branch and insert the meter in series, so the branch current flows through it.',
  battery: 'Wire the positive and negative terminals across the load. Watch voltage under load and the remaining charge.',
  thermistor: 'Form a divider with a fixed resistor and measure the divider node. Increasing temperature lowers NTC resistance.',
  ptc_thermistor: 'Use a fixed resistor as the other half of a divider. Increasing temperature raises PTC resistance.',
  rtd_sensor: 'Excite the element with a small current or a divider. Read resistance as temperature changes.',
  photoresistor: 'Pair the sensor with a fixed resistor in a voltage divider. Shine more light to reduce its resistance.',
  strain_gauge: 'Use the sensing element in a resistive bridge or divider. Compare its resistance as strain changes.',
  varistor: 'Use it across the node you want to clamp, with a source current limit. Sweep past the clamp voltage.',
  solar_cell: 'Connect a load across the cell and increase illumination to see the cell deliver power.',
  thermocouple: 'Measure across the leads with a high-impedance meter. Vary the hot junction relative to the cold junction.',
  bridge_rectifier: 'Connect the AC source to the two ~ terminals and the load to + and −.',
  phototransistor: 'Return the emitter to ground and place a load at the collector. Increase light to turn the channel on.',
  dc_motor: 'Connect the winding to its drive supply. Reverse the voltage to reverse the rotation.',
  servo: 'Supply VCC and ground separately from the signal. Adjust the signal to change the requested position.',
  arduino_uno: 'Provide board power and a common ground. Connect an LED through a resistor to D2 and toggle the output.',
  arduino_nano: 'Provide 5 V and a common ground. Connect an LED through a resistor to D2 and toggle the output.',
  pwm_source: 'Drive a logic input with OUT and use a shared return. Vary duty cycle to change the high fraction.',
  reed_switch: 'Place the reed contacts in series with the load. Moving a magnet near the contacts changes their state.',
  shunt_resistor: 'Insert the shunt in series and measure across it. Current equals the measured voltage divided by shunt resistance.',
  heating_element: 'Apply the rated supply across the element. Vary voltage and compare electrical power dissipated as heat.',
  supercapacitor: 'Charge through a current-limiting resistor and keep the capacitor within its voltage and polarity ratings.',
  variable_capacitor: 'Adjust capacitance to change stored charge at the same voltage, or use it to tune an LC circuit.',
  ferrite_bead: 'Place the bead in series with the line. The equivalent model shows its response when the input current changes.',
  rectifier_diode: 'Place it in series between an AC source and the load to pass one half-cycle.',
  tvs_diode: 'Put it across the node to be protected. Reverse-bias it with a current-limited test supply to demonstrate clamping.',
  laser_diode: 'Drive the junction using a regulated current driver. The demo uses a series resistor to illustrate its electrical behavior.',
  infrared_led: 'Use a series resistor or current driver. The visible schematic glow represents infrared output.',
  loudspeaker: 'Use an AC or audio drive. The lesson models the electrical load and alternating current.',
  piezo_transducer: 'Drive the piezo with a changing voltage. Its electrical model charges and discharges as a capacitor.',
  electromagnet: 'Put a switch in series with the coil. Winding current produces a magnetic field.',
  cooling_fan: 'Apply the rated supply with the correct polarity. Raise the drive to see the motor accelerate.',
  darlington_npn: 'Use a base resistor and place the load on the collector. The model shows the larger current gain of the Darlington pair.',
  connector: 'Wire each signal to its own contact. This example measures the voltage at one contact. Consult the part drawing for the package pinout.',
  rf_antenna: 'Identify the RF feed and reference return. Select a catalog part and use the datasheet for operating bands and board clearance.',
  rf_transmitter: 'Drive Data in high to send a burst. The receiver drives its output high when it detects the same channel.',
  rf_receiver: 'Enable the transmitter and check the receiver output. The parts need matching channel frequencies and power on both sides.',
  peltier: 'Vary the DC drive and compare the estimated heat pumping. Reversing the voltage swaps the marked face between cold and hot.',
  segment_display: 'Each segment has its own LED junction. Drive A through a resistor and use COM for the shared return on a common-cathode display.',
  i2c_screen: 'Power the screen and connect SDA and SCL to the host bus. The example shows the screen’s supply state and its four wiring connections.',
  touch_sensor: 'Power the sensor and touch the pad to drive OUT high. A latching part holds its state until the next touch.',
  aux_switched: 'Follow the signal through the normal contact. Insert a plug to open the normally closed switch.',
};

function build(type, overrides) {
  const definition = getComponentDefinition(type);
  const model = definition.electricalModel ?? type;
  const doc = { title: definition.label, components: [], wires: [] };
  const add = (kind, id, label, x, y, params) => {
    const part = createComponent(kind, x, y, id);
    part.name = label;
    Object.assign(part.params, params);
    doc.components.push(part);
    return part;
  };
  const target = add(type, 'lesson-part', null, 0, 0, overrides);
  const gnd = add('ground', 'return', 'Ground', 0, -3.1);
  const connect = (a, pin, b, next) => doc.wires.push({
    id: `lesson-wire-${doc.wires.length + 1}`, from: { componentId: a.id, pin }, to: { componentId: b.id, pin: next }, points: [],
  });
  const ground = (part, pin) => connect(part, pin, gnd, 'g');
  const load = (id = 'load', x = 3.3, y = 0, resistance = 220, label = `Load · ${resistance} Ω`) =>
    add('resistor', id, label, x, y, { resistance });
  const source = (voltage = 5, id = 'drive', x = -4.3, y = 0, ac = false) => {
    const part = add(ac ? 'acsource' : 'vsource', id, id === 'supply' ? 'Supply' : 'Drive', x, y,
      ac ? { amplitude: voltage, frequency: .8 } : { voltage });
    ground(part, 'n');
    return part;
  };
  const slider = (part, key, label, min, max, step = 1) => ({ part, key, label, min, max, step });
  const toggle = (part, key, label) => ({ part, key, label });
  const drive = (part, min = 0, max = 5) => slider(part, 'voltage', 'Drive voltage · V', min, max, .1);
  const series = (p, pinA = 'a', pinB = 'b', resistance = 220) => {
    const resistor = load('load', -2, 1.5, resistance);
    connect(p, 'p', resistor, 'a'); connect(resistor, 'b', target, pinA); ground(target, pinB);
  };
  let controls = [];
  let guide = definition.guide || directions[type] || directions[model];
  const logic = logicIcInfo(type);
  if (logic) {
    const power = source(5, 'logic-supply', -4.5, 0);
    connect(power, 'p', target, 'vcc');
    ground(target, 'gnd');
    const driver = add('logic_input', 'driver', 'Logic input', -3.1, 2.2, { value: false });
    connect(driver, 'out', target, logic.input);
    for (const pin of logic.high) connect(power, 'p', target, pin);
    const consumer = load('output-load', 4.1, -.4, 10000);
    connect(target, logic.output, consumer, 'a');
    ground(consumer, 'b');
    controls = [toggle(driver, 'value', 'Drive input high')];
  } else if (isEducationChip(type)) {
    const power = source(5, 'supply', -4.6, -.5);
    connect(power, 'p', target, 'vcc');
    ground(target, 'gnd');
    const consumer = load('chip-load', 4, -.4, 470);
    const clock = (id, x, y, frequency) => add('clock', id, id === 'clock' ? 'Clock' : 'Latch clock', x, y, { frequency });
    const driver = (id, x, y, value) => add('logic_input', id, id, x, y, { value });
    if (type === 'ne555') {
      const trig = source(4, 'trigger', -4.3, 2.2);
      const threshold = source(0, 'threshold', 2.2, 2.2);
      connect(trig, 'p', target, 'trig');
      connect(threshold, 'p', target, 'thresh');
      connect(power, 'p', target, 'reset');
      connect(target, 'out', consumer, 'a');
      ground(consumer, 'b');
      controls = [slider(trig, 'voltage', 'Trigger voltage · V', 0, 5, .1),
        slider(threshold, 'voltage', 'Threshold voltage · V', 0, 5, .1)];
    } else if (type === 'l293d') {
      const first = driver('Input A', -.5, 2.1, true);
      const second = driver('Input B', 2.3, 2.1, false);
      connect(power, 'p', target, 'vmotor');
      connect(power, 'p', target, 'enable1');
      ground(target, 'enable2');
      connect(first, 'out', target, 'in0');
      connect(second, 'out', target, 'in1');
      connect(target, 'out0', consumer, 'a');
      connect(target, 'out1', consumer, 'b');
      controls = [toggle(first, 'value', 'Input A'), toggle(second, 'value', 'Input B')];
    } else {
      const driveClock = clock('clock', -4.3, 2, 2);
      connect(driveClock, 'out', target, 'clock');
      ground(consumer, 'b');
      controls = [slider(driveClock, 'frequency', 'Clock frequency · Hz', .2, 8, .2)];
      if (type === 'cd4017') {
        const reset = driver('Reset', 2.5, 2, false);
        connect(reset, 'out', target, 'reset');
        ground(target, 'inhibit');
        connect(target, 'q1', consumer, 'a');
        controls.push(toggle(reset, 'value', 'Reset counter'));
      } else {
        const serial = driver('Serial data', .1, 2.2, true);
        const latch = clock('latch', 2.9, 2.3, .7);
        connect(power, 'p', target, 'clear');
        ground(target, 'enable');
        connect(serial, 'out', target, 'data');
        connect(latch, 'out', target, 'latch');
        connect(target, 'q0', consumer, 'a');
        controls.push(toggle(serial, 'value', 'Serial data high'));
      }
    }
  } else if (model === 'interactive_part') {
    const power = source();
    const pins = new Set(definition.pins.map(({ id }) => id));
    const consumer = load('meter-load', 4, -.35, 10000);
    ground(consumer, 'b');
    if (pins.has('vcc')) {
      connect(power, 'p', target, 'vcc');
      ground(target, 'gnd');
      const signal = pins.has('out') ? 'out' : pins.has('echo') ? 'echo' : 'sig';
      connect(target, signal, consumer, 'a');
      if (pins.has('trig') || pins.has('sig')) {
        const clock = add('clock', 'trigger', 'Trigger pulses', -3, 2.2, { frequency: 10, dutyCycle: .025 });
        if (pins.has('trig')) connect(clock, 'out', target, 'trig');
        else {
          clock.params.outputResistance = 1500;
          connect(clock, 'out', target, 'sig');
        }
      }
      if (type === 'hall_switch') {
        const pullup = load('pullup', 2, 1.8, 4700);
        connect(power, 'p', pullup, 'a'); connect(pullup, 'b', target, 'out');
      }
    } else {
      const input = pins.has('a') ? 'a' : 'r1', output = pins.has('b') ? 'b' : 'c1';
      connect(power, 'p', target, input); connect(target, output, consumer, 'a');
      if (pins.has('h1')) { connect(power, 'p', target, 'h1'); ground(target, 'h2'); }
    }
    controls = definition.controls.map((control) => ({ ...control, part: target }));
  } else if (['vsource', 'acsource', 'battery', 'isource', 'thermocouple', 'solar_cell'].includes(model)) {
    const [a, b] = definition.pins.map(({ id }) => id);
    const resistor = load('load', 3.5, .2, model === 'thermocouple' ? 100000 : 100);
    connect(target, a, resistor, 'a'); ground(resistor, 'b'); ground(target, b);
    const control = {
      vsource: ['voltage', 'Supply voltage · V', 0, 24, .1],
      acsource: ['amplitude', 'Amplitude · V', 0, 12, .1],
      battery: ['stateOfCharge', 'Initial charge', .1, 1, .01],
      isource: ['current', 'Set current · A', 0, .05, .001],
      thermocouple: ['hotTemperature', 'Hot junction · °C', 0, 200, 1],
      solar_cell: ['lightLevel', 'Light level', 0, 1, .02],
    }[model];
    if (model === 'acsource') target.params.frequency = .8;
    controls = [slider(target, ...control)];
  } else if (model === 'ground') {
    doc.components.splice(doc.components.indexOf(gnd), 1);
    const supply = add('vsource', 'drive', 'Supply', -4, 0, {});
    const resistor = load('load', 3.2);
    connect(supply, 'p', resistor, 'a'); connect(supply, 'n', target, 'g'); connect(resistor, 'b', target, 'g');
    controls = [drive(supply, 0, 12)];
  } else if (model === 'logic_input' || model === 'clock' || definition.category === 'Logic gates') {
    const resistor = load('load', 3.5); connect(target, 'out', resistor, 'a'); ground(resistor, 'b');
    if (model === 'logic_input') controls = [toggle(target, 'value', 'Logic high')];
    else if (model === 'clock') {
      target.params.frequency = .8;
      controls = [slider(target, 'dutyCycle', 'Duty cycle', .1, .9, .05)];
    } else if (model === 'comparator' || model === 'opamp') {
      const input = source(3, 'drive', -4.5, 1.4);
      connect(input, 'p', target, 'plus');
      if (model === 'opamp') connect(target, 'out', target, 'minus');
      else connect(source(2.5, 'reference', -4.4, -1.5), 'p', target, 'minus');
      controls = [drive(input)];
    } else {
      const pins = definition.pins.filter(({ id }) => id !== 'out');
      controls = pins.map(({ id }, index) => {
        const label = pins.length === 1 ? 'Input' : index ? 'Input B' : 'Input A';
        const input = add('logic_input', `input-${index}`, label, -4.3, index ? -1.6 : 1.2, { value: !index });
        connect(input, 'out', target, id);
        return toggle(input, 'value', label);
      });
      guide = 'Drive the inputs with logic levels referenced to a common ground. Change the inputs and watch the output.';
    }
  } else if (['npn', 'pnp', 'nmos', 'pmos'].includes(model)) {
    const high = model === 'pnp' || model === 'pmos', bjt = model === 'npn' || model === 'pnp';
    const emitter = bjt ? 'e' : 's', collector = bjt ? 'c' : 'd', control = bjt ? 'b' : 'g';
    const supply = source(5, 'supply', 5.2, 1.6), input = source(high ? 5 : 0, 'drive', -4.6, .2);
    const resistor = load('load', 2.8, .8, 100);
    const inputResistor = load('input-resistor', -2, 1.5, 1000, bjt ? 'Base · 1 kΩ' : 'Gate · 1 kΩ');
    connect(input, 'p', inputResistor, 'a'); connect(inputResistor, 'b', target, control);
    connect(target, collector, resistor, 'a');
    if (high) { connect(supply, 'p', target, emitter); ground(resistor, 'b'); }
    else { connect(supply, 'p', resistor, 'b'); ground(target, emitter); }
    controls = [slider(input, 'voltage', bjt ? 'Base drive · V' : 'Gate drive · V', 0, 5, .1)];
  } else if (model === 'relay') {
    const coil = source(0), supply = source(5, 'supply', 5.3, 1.6), resistor = load('load', 3.4, -.7);
    connect(coil, 'p', target, 'coilA'); ground(target, 'coilB');
    connect(supply, 'p', target, 'contactA'); connect(target, 'contactB', resistor, 'a'); ground(resistor, 'b');
    controls = [drive(coil, 0, 8)];
  } else if (model === 'spdt_switch') {
    connect(source(5), 'p', target, 'com');
    for (const [id, y] of [['a', 1.5], ['b', -1.3]]) {
      const resistor = load(id, 3.1, y); connect(target, id, resistor, 'a'); ground(resistor, 'b');
    }
    controls = [toggle(target, 'toB', 'Select throw B')];
  } else if (model === 'bridge_rectifier') {
    const ac = source(5, 'drive', -4.2, .5, true);
    const resistor = load();
    connect(ac, 'p', target, 'ac1'); connect(ac, 'n', target, 'ac2');
    connect(target, 'p', resistor, 'a'); connect(target, 'n', resistor, 'b');
    controls = [slider(ac, 'amplitude', 'AC amplitude · V', 0, 10, .1)];
  } else if (model === 'potentiometer') {
    connect(source(5), 'p', target, 'a'); ground(target, 'b');
    const meter = add('voltmeter', 'wiper-meter', 'Wiper voltage', 3.4, 0, {});
    connect(target, 'w', meter, 'a'); ground(meter, 'b');
    controls = [slider(target, 'position', 'Wiper position', 0, 1, .01)];
  } else if (model === 'rgb_led') {
    const power = source(5);
    for (const [index, color] of ['r', 'g', 'b'].entries()) {
      const resistor = load(color, -2.1, 1.9 - index * 1.65, 220, `${color.toUpperCase()} · 220 Ω`);
      const sw = add('switch', `sw-${color}`, color.toUpperCase(), 3.3, 1.9 - index * 1.65, { closed: index === 0 });
      connect(power, 'p', resistor, 'a'); connect(resistor, 'b', sw, 'a'); connect(sw, 'b', target, color);
      controls.push(toggle(sw, 'closed', { r: 'Red', g: 'Green', b: 'Blue' }[color]));
    }
    ground(target, 'k');
  } else if (model === 'sht31') {
    const power = source(3.3, 'supply');
    connect(power, 'p', target, 'vcc'); ground(target, 'gnd');
    controls = [slider(target, 'temperatureC', 'Temperature · °C', -40, 125, 1),
      slider(target, 'humidityPct', 'Relative humidity · %', 0, 100, 1)];
    guide = 'Wire SDA and SCL to an ESP board and read the virtual sensor at address 0x44 in compiled firmware.';
  } else if (model === 'touch_sensor' || model === 'i2c_screen') {
    const power = source(3.3, 'supply');
    connect(power, 'p', target, 'vcc'); ground(target, 'gnd');
    if (model === 'touch_sensor') {
      const led = add('led', 'output-led', 'Output indicator', 4.2, 0, { onResistance: 330 });
      connect(target, 'out', led, 'a'); ground(led, 'b');
      controls = [toggle(target, 'touched', 'Touch pad')];
    } else controls = [drive(power)];
  } else if (model === 'segment_display') {
    const power = source(5);
    const resistor = load('segment-limit', -2.3, 0);
    connect(power, 'p', resistor, 'a');
    connect(resistor, 'b', target, target.params.commonAnode ? 'com' : 'a');
    ground(target, target.params.commonAnode ? 'a' : 'com');
    controls = [drive(power)];
  } else if (['rf_transmitter', 'rf_receiver', 'rf_antenna'].includes(model)) {
    const power = source(5, 'radio-supply', -4, -2.7);
    const tx = model === 'rf_receiver' ? add('rf_transmitter', 'radio-tx', 'RF transmitter', -3, 0, {}) : target;
    const rx = model === 'rf_receiver' ? target : add('rf_receiver', 'radio-rx', 'RF receiver', 3.3, 0, {});
    const driver = add('logic_input', 'radio-data', 'Transmit', -4.4, 2, { value: false });
    const meter = add('voltmeter', 'radio-meter', 'Received voltage', 4.7, 2.2, {});
    if (model !== 'rf_antenna') connect(power, 'p', tx, 'vcc');
    connect(power, 'p', rx, 'vcc');
    connect(driver, 'out', tx, model === 'rf_antenna' ? 'feed' : 'data'); ground(tx, 'gnd');
    ground(rx, 'gnd'); connect(rx, 'out', meter, 'a'); ground(meter, 'b');
    controls = [toggle(driver, 'value', 'Transmit RF signal')];
  } else if (model === 'connector') {
    const power = source(1);
    const meter = add('voltmeter', 'contact-meter', 'Contact voltage', 3.4, 0, {});
    const [pin, reference] = definition.pins;
    connect(power, 'p', target, pin.id); connect(target, pin.id, meter, 'a');
    ground(target, reference.id); ground(meter, 'b');
    controls = [drive(power)];
  } else if (model === 'aux_switched') {
    const power = source(1);
    const resistor = load();
    connect(power, 'p', target, 'tip'); connect(target, 'tip_nc', resistor, 'a'); ground(resistor, 'b');
    controls = [toggle(target, 'plugged', 'Insert plug')];
  } else if (model === 'peltier') {
    const power = source(4);
    connect(power, 'p', target, 'a'); ground(target, 'b');
    controls = [drive(power, -6, 6)];
  } else if (model === 'esp_board') {
    const pin = definition.pins.find(({ id, inputOnly }) => id.startsWith('io') && !inputOnly).id;
    const resistor = load('led-resistor', 3, 0, 330);
    const led = add('led', 'output-led', 'GPIO indicator', 4.5, 0, {});
    connect(target, pin, resistor, 'a'); connect(resistor, 'b', led, 'a'); ground(led, 'b'); ground(target, 'gnd');
    controls = [slider(target, pin, 'GPIO mode (0 input, 1 low, 2 high)', 0, 2, 1)];
    guide = 'Switch the GPIO from input to low or high and watch the wired indicator. ESP GPIO uses 3.3 V.';
  } else if (model === 'servo' || model.startsWith('arduino_')) {
    connect(source(5, 'supply', -4.2, 1.4), 'p', target, 'vcc'); ground(target, 'gnd');
    if (model === 'servo') {
      const input = source(2.5, 'drive', -4.2, -1.4);
      connect(input, 'p', target, 'signal');
      controls = [slider(input, 'voltage', 'Position command · V', 0, 5, .1)];
    } else {
      const resistor = load('load', 4.2, 1), led = add('led', 'output-led', 'Output indicator', 4.2, -1.35, {});
      connect(target, 'd2', resistor, 'a'); connect(resistor, 'b', led, 'a'); ground(led, 'b');
      controls = [toggle(target, 'd2High', 'Drive D2 high')];
    }
  } else {
    const reverse = ['zener', 'photodiode'].includes(model);
    const ac = ['piezo_transducer', 'loudspeaker', 'rectifier_diode'].includes(type);
    const p = source(model === 'varistor' || model === 'zener' ? 3 : 5, 'drive', -4.4, 0, ac);
    if (model === 'voltmeter') {
      const resistor = load(); connect(p, 'p', target, 'a'); connect(p, 'p', resistor, 'a');
      ground(target, 'b'); ground(resistor, 'b');
    } else {
      const [a, b] = definition.pins.map(({ id }) => id);
      series(p, reverse ? b : a, reverse ? a : b, model === 'dc_motor' || model === 'inductor' ? 4.7 : 100);
    }
    controls = [ac ? slider(p, 'amplitude', 'AC amplitude · V', 0, 10, .1)
      : drive(p, ['dc_motor', 'diode', 'schottky'].includes(model) ? -5 : 0, ['varistor', 'zener'].includes(model) ? 24 : 12)];
    const extras = {
      switch: ['closed', 'Close the switch'], pushbutton: ['pressed', 'Press the button'],
      photoresistor: ['lightLevel', 'Light level', 0, 1, .02],
      photodiode: ['lightCurrent', 'Photocurrent · A', 0, .004, .0001],
      phototransistor: ['lightLevel', 'Light level', 0, 1, .02],
      thermistor: ['sensedTemperature', 'Temperature · °C', -20, 90, 1],
      ptc_thermistor: ['sensedTemperature', 'Temperature · °C', -20, 90, 1],
      rtd_sensor: ['sensedTemperature', 'Temperature · °C', -20, 90, 1],
      strain_gauge: ['strain', 'Strain', -.01, .01, .0002],
      fuse: ['rating', 'Fuse rating · A', .01, .15, .005],
    }[model];
    if (extras) controls.push(extras.length === 2 ? toggle(target, ...extras) : slider(target, ...extras));
    if (model === 'capacitor' && type === 'capacitor') target.params.capacitance = .01;
    if (model === 'fuse') target.params.rating = .08;
    if (type === 'variable_capacitor') controls.push(slider(target, 'capacitance', 'Capacitance · F', .000001, .01, .000001));
  }
  return { doc, target, controls, guide };
}

export function tutorialCircuit(type, overrides) {
  return build(type, overrides);
}
