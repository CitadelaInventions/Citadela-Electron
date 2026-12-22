// Check explicit part requests before showing a generated scheme. This is a
// conservative guard: it catches omitted named parts without guessing intent
// from generic words such as "control", "output", or "amplifier".
import { analyzeCircuit } from './circuitModel.js';
import { requestsUno } from './aiCircuitChecks.js';

const RULES = [
  ['AC source', /\b(?:ac (?:source|signal|input|supply|voltage)|alternating(?:\s+current)? (?:source|signal|input)|sine[ -]?wave (?:source|signal|input))\b/i, ['acsource']],
  ['current source', /\bcurrent source\b/i, ['isource']],
  ['voltage source', /\b(?:voltage source|dc source)\b/i, ['vsource', 'battery']],
  ['logic input', /\b(?:logic input|digital input)\b/i, ['logic_input', 'clock']],
  ['clock', /\b(?:clock|oscillator)\b/i, ['clock']],
  ['ground', /\bground\b/i, ['ground']],
  ['resistor', /\bresistors?\b/i, ['resistor', 'potentiometer']],
  ['capacitor', /\bcapacitors?\b/i, ['capacitor']],
  ['inductor', /\b(?:inductors?|coils?)\b/i, ['inductor', 'relay', 'dc_motor']],
  ['potentiometer', /\b(?:potentiometers?|pots?)\b/i, ['potentiometer']],
  ['Schottky diode', /\bschottky\b/i, ['schottky']],
  ['Zener diode', /\bzener\b/i, ['zener']],
  ['photodiode', /\bphotodiodes?\b/i, ['photodiode']],
  ['diode', /\bdiodes?\b/i, ['diode', 'schottky', 'zener', 'photodiode']],
  ['RGB LED', /\brgb[ -]?leds?\b/i, ['rgb_led']],
  ['LED', /\bleds?\b/i, ['led', 'rgb_led']],
  ['NPN transistor', /\bnpn\b/i, ['npn']],
  ['PNP transistor', /\bpnp\b/i, ['pnp']],
  ['N-channel MOSFET', /\b(?:n[ -]?channel mosfet|nmos)\b/i, ['nmos']],
  ['P-channel MOSFET', /\b(?:p[ -]?channel mosfet|pmos)\b/i, ['pmos']],
  ['MOSFET', /\bmosfets?\b/i, ['nmos', 'pmos']],
  ['transistor', /\btransistors?\b/i, ['npn', 'pnp', 'nmos', 'pmos']],
  ['switch', /\bswitch(?:es)?\b/i, ['switch', 'pushbutton']],
  ['push button', /\bpush[ -]?buttons?\b/i, ['pushbutton']],
  ['button', /\bbuttons?\b/i, ['pushbutton']],
  ['fuse', /\bfuses?\b/i, ['fuse']],
  ['relay', /\brelays?\b/i, ['relay']],
  ['lamp', /\b(?:lamps?|bulbs?|incandescent\s+lights?)\b/i, ['lamp']],
  ['buzzer', /\b(?:buzzers?|doorbells?|chimes?)\b/i, ['buzzer']],
  ['voltmeter', /\bvoltmeters?\b/i, ['voltmeter']],
  ['ammeter', /\bammeters?\b/i, ['ammeter']],
  ['current meter', /\b(?:measure|read|show|monitor)\s+(?:the\s+)?current\b/i, ['ammeter']],
  ['output meter', /\b(?:measure|read|monitor|probe)\s+(?:the\s+)?(?:filtered\s+)?(?:output|output\s+node|node)\b/i,
    ['voltmeter', 'ammeter']],
  ['comparator', /\bcomparators?\b/i, ['comparator']],
  ['AND gate', /\band\s+gates?\b/i, ['and']],
  ['OR gate', /\bor\s+gates?\b/i, ['or']],
  ['XOR gate', /\bxor\s+gates?\b/i, ['xor']],
  ['XNOR gate', /\bxnor\s+gates?\b/i, ['xnor']],
  ['op-amp', /\b(?:op[ -]?amps?|operational amplifiers?)\b/i, ['opamp']],
  ['battery', /\bbatter(?:y|ies)\b/i, ['battery']],
  ['thermistor', /\bthermistors?\b/i, ['thermistor']],
  ['photoresistor', /\b(?:photoresistors?|ldrs?|light[ -]?dependent resistors?)\b/i, ['photoresistor']],
  ['light sensor', /\b(?:light sensors?|photosensors?|photocells?)\b/i,
    ['photoresistor', 'photodiode']],
  ['thermostat sensor', /\bthermostats?\b/i, ['thermistor']],
  ['DC motor', /\b(?:dc motors?|motors?|fans?)\b/i, ['dc_motor', 'servo']],
  ['Arduino Uno', /\b(?:arduino\s+uno|uno\s+board)\b/i, ['arduino_uno']],
  ['Arduino Nano', /\b(?:arduino\s+nano|nano\s+board)\b/i, ['arduino_nano']],
  ['servo', /\bservos?\b/i, ['servo']],
];

const COUNTED_PARTS = {
  led: ['led', 'rgb_led'], leds: ['led', 'rgb_led'],
  lamp: ['lamp'], lamps: ['lamp'], bulb: ['lamp'], bulbs: ['lamp'],
  switch: ['switch', 'pushbutton'], switches: ['switch', 'pushbutton'],
  button: ['pushbutton'], buttons: ['pushbutton'],
  pushbutton: ['pushbutton'], pushbuttons: ['pushbutton'],
  resistor: ['resistor'], resistors: ['resistor'],
  capacitor: ['capacitor'], capacitors: ['capacitor'],
  diode: ['diode', 'schottky', 'zener'], diodes: ['diode', 'schottky', 'zener'],
  motor: ['dc_motor'], motors: ['dc_motor'],
  buzzer: ['buzzer'], buzzers: ['buzzer'],
};
const COUNT_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6,
  seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18 };

function missingRequestedCounts(text, document) {
  const missing = [];
  const pattern = /\b(?:(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|\d{1,2})\s+|(?:(?:a|one)\s+)?(pair|couple)\s+of\s+)(?:(?:small|large|red|green|blue|white|dc|manual|indicator|parallel|series|identical|separate)\s+)*(leds?|lamps?|bulbs?|switch(?:es)?|push[ -]?buttons?|buttons?|resistors?|capacitors?|diodes?|motors?|buzzers?)\b/gi;
  const counted = [...text.matchAll(pattern)];
  for (const match of counted) {
    // Color-qualified LED counts are checked per color by the behavior
    // validator. Comparing each one to the total LED count rejects valid
    // requests such as five red plus five blue LEDs.
    if (counted.length > 1 &&
        /\b(?:red|orange|amber|yellow|green|lime|cyan|blue|purple|pink|white)\s+leds?\b/i.test(match[0])) {
      continue;
    }
    const count = match[2] ? 2 : COUNT_WORDS[match[1].toLowerCase()] || Number(match[1]);
    const allowed = COUNTED_PARTS[match[3].toLowerCase().replace(/[ -]/g, '')];
    const actual = document?.components?.filter((part) => allowed.includes(part.type)).length || 0;
    const preceding = text.slice(Math.max(0, match.index - 16), match.index);
    const atLeast = /\bat\s+least\s*$/i.test(preceding);
    if (atLeast ? actual < count : actual !== count) {
      missing.push(`${count} ${match[3].toLowerCase()}`);
    }
  }
  return missing;
}

export function unmodeledRequestReason(prompt) {
  const text = String(prompt ?? '');
  const hardware = requestsUno(text) ? text.replace(/\busb[ -]?(?:power(?:ed|ing)?|supply|serial)\b/gi, '') : text;
  const signals = hardware.replace(/\busb(?:[ -]+(?:type[ -]+)?[abc]|[ -]+(?:micro|mini)(?:[ -]+b)?)?[ -]+(?:connector|port|socket|receptacle|plug)s?\b/gi, '')
    .replace(/\brf[ -]+antennas?\b/gi, '');
  if (/\b(?:rf|radio|microwave|transmitters?|transceivers?|receivers?|wi[ -]?fi|wireless|bluetooth|usb)\b/i.test(signals)) {
    return 'Radio, wireless, and USB hardware need additional protocol or signal models to simulate communication.';
  }
  if (/\b(?:transformers?|mains|grid[ -]?tie)\b/i.test(text)) {
    return 'This simulator does not have a transformer or mains power model.';
  }
  if (/\b(?:firmware|arduino sketch|microcontroller code)\b/i.test(text) && !requestsUno(text)) {
    return 'Executable Arduino firmware is available on the simulated Uno. Name an Arduino Uno in your request.';
  }
  return null;
}

const endpointKey = (end) => `${end.componentId}:${end.pin}`;

function wireNets(document) {
  const parent = new Map();
  const find = (key) => {
    if (!parent.has(key)) parent.set(key, key);
    const root = parent.get(key);
    if (root === key) return key;
    const result = find(root);
    parent.set(key, result);
    return result;
  };
  for (const wire of document?.wires || []) {
    const first = endpointKey(wire.from);
    const second = endpointKey(wire.to);
    parent.set(find(second), find(first));
  }
  return (componentId, pin) => find(`${componentId}:${pin}`);
}

function hasSwitchedHeatingLoad(document) {
  const parts = document?.components || [];
  const competingLoad = parts.some((part) =>
    ['capacitor', 'inductor', 'dc_motor', 'servo', 'led', 'rgb_led',
      'buzzer', 'relay', 'arduino_uno', 'arduino_nano'].includes(part.type));
  const heatingLoads = parts.filter((part) =>
    (part.type === 'resistor' || part.type === 'lamp') &&
    (!competingLoad || /heat|element|load/i.test(`${part.id} ${part.name || ''}`)));
  if (!parts.some((part) => part.type === 'switch' || part.type === 'pushbutton') ||
      !heatingLoads.length) return false;
  const circuit = structuredClone(document);
  const closed = structuredClone(document);
  for (const part of circuit.components) {
    if (part.type === 'switch') part.params = { ...part.params, closed: false };
    if (part.type === 'pushbutton') part.params = { ...part.params, pressed: false };
  }
  for (const part of closed.components) {
    if (part.type === 'switch') part.params = { ...part.params, closed: true };
    if (part.type === 'pushbutton') part.params = { ...part.params, pressed: true };
  }
  try {
    const off = analyzeCircuit(circuit);
    const on = analyzeCircuit(closed);
    if (!off.converged || !on.converged || off.warnings.length || on.warnings.length) return false;
    return heatingLoads.some((part) => {
      const offPower = Math.max(0, off.componentReadouts[part.id]?.power || 0);
      const onPower = Math.max(0, on.componentReadouts[part.id]?.power || 0);
      return onPower > 0.1 && onPower > offPower * 20 + 0.01;
    });
  } catch {
    return false;
  }
}

function requestedKeyboardDimensions(text) {
  const size = text.match(/\b(\d+)\s*(?:x|×|by)\s*(\d+)\b/i);
  if (size) return { rows: Number(size[1]), columns: Number(size[2]) };
  const rows = text.match(/\b(\d+)\s+rows?\b/i);
  const columns = text.match(/\b(\d+)\s+columns?\b/i);
  return { rows: Number(rows?.[1] || 2), columns: Number(columns?.[1] || 2) };
}

function hasKeyboardMatrix(document, text) {
  const parts = document?.components || [];
  const keys = parts.filter((part) => part.type === 'pushbutton');
  const pulls = parts.filter((part) => part.type === 'resistor');
  if (keys.length < 4 || pulls.length < 2) return false;
  const net = wireNets(document);
  const ground = new Set(parts.filter((part) => part.type === 'ground')
    .map((part) => net(part.id, 'g')));
  const supply = new Set(parts.filter((part) => part.type === 'vsource' || part.type === 'battery')
    .map((part) => net(part.id, 'p')));
  const rowNets = new Set();
  for (const part of parts) {
    if (part.type === 'logic_input' || part.type === 'clock') rowNets.add(net(part.id, 'out'));
    if (part.type === 'switch') {
      for (const pin of ['a', 'b']) {
        const candidate = net(part.id, pin);
        if (!ground.has(candidate) && !supply.has(candidate)) rowNets.add(candidate);
      }
    }
  }
  const columnNets = new Set();
  for (const part of pulls) {
    const a = net(part.id, 'a');
    const b = net(part.id, 'b');
    if (ground.has(a) || supply.has(a)) columnNets.add(b);
    if (ground.has(b) || supply.has(b)) columnNets.add(a);
  }
  const pairs = new Set();
  const usedRows = new Set();
  const usedColumns = new Set();
  for (const key of keys) {
    const a = net(key.id, 'a');
    const b = net(key.id, 'b');
    const row = rowNets.has(a) && columnNets.has(b) ? a
      : rowNets.has(b) && columnNets.has(a) ? b : null;
    const column = row === a ? b : row === b ? a : null;
    if (row && column) {
      usedRows.add(row);
      usedColumns.add(column);
      pairs.add(`${row}|${column}`);
    }
  }
  const requested = requestedKeyboardDimensions(text);
  if (usedRows.size < requested.rows || usedColumns.size < requested.columns) return false;
  // A rectangular 2×2 submatrix is enough to distinguish a keyboard from a
  // collection of unrelated switches, resistors, and pushbuttons.
  for (const firstRow of usedRows) for (const secondRow of usedRows) {
    if (firstRow === secondRow) continue;
    const sharedColumns = [...usedColumns].filter((column) =>
      pairs.has(`${firstRow}|${column}`) && pairs.has(`${secondRow}|${column}`));
    if (sharedColumns.length >= 2) return true;
  }
  return false;
}

function hasClockedCountingOutput(document, text) {
  const parts = document?.components || [];
  const clocks = parts.filter((part) => part.type === 'clock');
  const transistorCount = parts.filter((part) =>
    ['nmos', 'pmos', 'npn', 'pnp'].includes(part.type)).length;
  const outputs = parts.filter((part) => part.type === 'voltmeter' || part.type === 'led');
  const requestedBits = Number(text.match(/\b(\d+)\s*[- ]?bits?\b/i)?.[1] || 1);
  if (!clocks.length || transistorCount < 4 || outputs.length < requestedBits ||
      requestedBits > 4) return false;

  function samples(clockEnabled) {
    const circuit = structuredClone(document);
    for (const part of circuit.components) {
      if (part.type === 'clock') part.params = {
        ...part.params, frequency: clockEnabled ? 1 : 0, dutyCycle: 0.5,
      };
    }
    let state = null;
    const readings = new Map(outputs.map((part) => [part.id, []]));
    for (let frame = 0; frame <= 102; frame += 1) {
      const result = analyzeCircuit(circuit, 1 / 24, state);
      state = result.state;
      if (!result.converged || result.warnings.length) return null;
      if (frame % 24 !== 6) continue;
      for (const part of outputs) {
        const reading = result.componentReadouts[part.id];
        const high = part.type === 'led' ? reading?.brightness > 0.2
          : reading?.voltage > 2.5;
        readings.get(part.id).push(Boolean(high));
      }
    }
    return readings;
  }

  try {
    const running = samples(true);
    if (!running) return false;
    const divided = outputs.filter((part) => {
      const sequence = running.get(part.id);
      return sequence?.length === 5 && sequence.every((value, index) =>
        index === 0 || value !== sequence[index - 1]);
    });
    if (!divided.length) return false;
    const stopped = samples(false);
    return Boolean(stopped) && divided.some((part) =>
      stopped.get(part.id).every((value) => value === stopped.get(part.id)[0]));
  } catch {
    return false;
  }
}

export function missingRequestedComponents(prompt, document) {
  const types = new Set(document?.components?.map((component) => component.type) ?? []);
  const text = String(prompt ?? '');
  const plainResistorText = text.replace(/\blight[ -]?dependent resistors?\b/gi, 'LDR');
  const manualSwitchText = text.replace(/\bto switch\b/gi, 'to control')
    .replace(/\bswitch(?:es|ed|ing)?\s+(?:on|off)\b/gi, 'turns on');
  const transistorComparatorChoice = /\b(?:transistor\s+or\s+comparator|comparator\s+or\s+transistor)\b/i.test(text);
  const hasChosenActivePart = [...types].some((type) =>
    ['npn', 'pnp', 'nmos', 'pmos', 'comparator'].includes(type));
  const missing = RULES.filter(([label, regex, alternatives]) =>
    !(label === 'switch' && /\b(?:transistor|mosfet)\s+switch\b/i.test(text)) &&
    !(label === 'transistor' && /\b(?:npn|pnp)\b/i.test(text)) &&
    !(transistorComparatorChoice && hasChosenActivePart &&
      (label === 'transistor' || label === 'comparator')) &&
    regex.test(label === 'resistor' ? plainResistorText
      : label === 'switch' ? manualSwitchText : text) &&
    !alternatives.some((type) => types.has(type)))
    .map(([label]) => label);
  missing.push(...missingRequestedCounts(text, document));
  if (/\bcmos\b/i.test(text)) {
    if (!types.has('nmos') || !types.has('pmos')) missing.push('CMOS PMOS/NMOS pair');
  }
  if (/\b(?:blink(?:ing)?|flash(?:ing)?|puls(?:e|ing))\b/i.test(text) &&
      /\b(?:led|light|lamp)\b/i.test(text) &&
      !types.has('clock') &&
      !(types.has('capacitor') &&
        [...types].some((type) => ['npn', 'pnp', 'nmos', 'pmos', 'opamp'].includes(type)))) {
    missing.push('timing circuit for flashing light');
  }
  if (/\bthermostats?\b/i.test(text) &&
      ![...types].some((type) => ['comparator', 'relay', 'npn', 'pnp', 'nmos', 'pmos'].includes(type))) {
    missing.push('temperature-controlled switch');
  }
  if (/\b(?:direction|revers(?:e|es|ing|ible)?|bidirectional|forward|backward)\b/i.test(text) &&
      /\b(?:motor|fan)\b/i.test(text) &&
      document?.components?.filter((part) =>
        ['nmos', 'pmos', 'npn', 'pnp', 'switch', 'relay'].includes(part.type)).length < 4) {
    missing.push('motor direction control');
  }
  if (/\b(?:control|controll|adjust|vary|variable)\b.{0,40}\bspeed\b|\bspeed\b.{0,40}\b(?:control|controll|adjust|vary|variable)\b/i.test(text) &&
      /\b(?:motor|fan)\b/i.test(text) &&
      !types.has('potentiometer')) missing.push('adjustable motor speed control');
  if (/\b(?:heater|heating element|heat element)\b/i.test(text) &&
      !hasSwitchedHeatingLoad(document)) {
    missing.push('switched heating load');
  }
  if (/\b(?:keyboard|keypad|key matrix)\b/i.test(text) &&
      !hasKeyboardMatrix(document, text)) {
    missing.push('row-and-column key matrix');
  }
  if (!/\bcounter[- ]clockwise\b/i.test(text) &&
      (/\bcounters?\b/i.test(text) ||
       /\b(?:count|counting|counts)\b/i.test(text) &&
         /\b(?:transistor|binary|clock|pulses?|logic)\b/i.test(text)) &&
      !hasClockedCountingOutput(document, text)) {
    missing.push('clocked transistor counter output');
  }
  return [...new Set(missing)];
}
