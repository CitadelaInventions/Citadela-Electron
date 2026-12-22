const { requiredNamedParts } = require('./circuitNetProposal.cjs');

const MAX_AI_CATALOG_TYPES = 256;
const MAX_AI_CATALOG_LENGTH = 128_000;
const MAX_MODEL_CATALOG_TYPES = 32;
const plainObject = (value) => value !== null && typeof value === 'object' &&
  !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
const clean = (value, limit = 180) => typeof value === 'string' ? value.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, limit) : '';

/** Validate the renderer's complete catalog before selecting a model subset. */
function normalizeAiCatalog(input) {
  if (!Array.isArray(input) || input.length < 1 ||
      input.length > MAX_AI_CATALOG_TYPES) {
    throw new Error('The component catalog is unavailable.');
  }
  const types = new Set();
  const catalog = input.map((entry) => {
    if (!plainObject(entry) || typeof entry.type !== 'string' ||
        !/^[a-z][a-z0-9_]{0,31}$/.test(entry.type) || types.has(entry.type) ||
        typeof entry.label !== 'string' || entry.label.length > 80 ||
        !Array.isArray(entry.pins) || entry.pins.length < 1 || entry.pins.length > 32 ||
        !plainObject(entry.defaults)) {
      throw new Error('The component catalog is invalid.');
    }
    types.add(entry.type);
    const pinIds = new Set();
    const pins = entry.pins.map((pin) => {
      const id = typeof pin === 'string' ? pin : pin?.id;
      if (typeof id !== 'string' || !/^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(id) ||
          pinIds.has(id)) throw new Error('The component catalog has invalid pins.');
      pinIds.add(id);
      return id;
    });
    const defaults = {};
    const entries = Object.entries(entry.defaults);
    if (entries.length > 40) throw new Error('The component catalog is too large.');
    for (const [key, value] of entries) {
      if (!/^[A-Za-z][A-Za-z0-9_]{0,47}$/.test(key) ||
          !(typeof value === 'boolean' ||
            typeof value === 'number' && Number.isFinite(value) ||
            typeof value === 'string' && value.length <= 40)) {
        throw new Error('The component catalog has invalid parameters.');
      }
      defaults[key] = value;
    }
    const roles = Object.fromEntries(entry.pins.flatMap((pin) => pin?.role ? [[pin.id, clean(pin.role, 42)]] : []));
    const references = (Array.isArray(entry.references) ? entry.references : []).slice(0, 24).flatMap((record) => {
      const name = clean(record?.name, 60);
      if (!name) return [];
      return [{ name, manufacturer: clean(record.manufacturer, 100), package: clean(record.package, 50),
        source: clean(record.source, 260), status: clean(record.status, 36), notes: clean(record.notes),
        ratings: (Array.isArray(record.ratings) ? record.ratings : []).slice(0, 14).flatMap((pair) =>
          Array.isArray(pair) && typeof pair[0] === 'string' && ['string', 'number', 'boolean'].includes(typeof pair[1])
            ? [[clean(pair[0], 55), clean(String(pair[1]), 100)]] : []),
      }];
    });
    return { type: entry.type, label: entry.label, pins, defaults, roles, references,
      description: clean(entry.description, 210), model: clean(entry.model, 36) };
  });
  if (JSON.stringify(catalog).length > MAX_AI_CATALOG_LENGTH) {
    throw new Error('The component catalog is too large.');
  }
  return catalog;
}

/** Keep the local model prompt compact while prioritizing named and active types. */
function promptCatalog(catalog, prompt, { preferredTypes = [] } = {}) {
  const text = prompt.toLowerCase().replace(/[_-]/g, ' ');
  const score = new Map();
  const add = (types, points) => {
    for (const type of types) score.set(type, Math.max(score.get(type) || 0, points));
  };
  const phrase = (value) => {
    const name = value.toLowerCase().replace(/[_-]/g, ' ');
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const plural = name.endsWith('y')
      ? `${escaped.slice(0, -1)}(?:y|ies)` : `${escaped}(?:s|es)?`;
    return new RegExp(`(^|\\W)${plural}(?=$|\\W)`).test(text);
  };
  const baseline = ['vsource', 'ground', 'resistor', 'voltmeter'];
  add(baseline, 1000);
  const namedParts = requiredNamedParts(prompt, catalog);
  add(namedParts.map((part) => part.type), 500);
  add(preferredTypes, 300);
  for (const entry of catalog) {
    const typeName = entry.type.replace(/_/g, ' ');
    if ((!['and', 'or', 'not'].includes(entry.type) && phrase(typeName)) ||
        phrase(entry.label)) add([entry.type], 200);
    if (entry.references?.some(({ name }) => phrase(name))) add([entry.type], 900);
  }
  const hints = [
    [/\b(?:battery|cell)\b/, ['battery']],
    [/\b(?:ac|alternating|sine|sinusoid|waveform)\b/, ['acsource']],
    [/\b(?:current source)\b/, ['isource']],
    [/\b(?:led|light emitting diode)\b/, ['led']],
    [/\b(?:rgb|multicolo[u]?r)\b/, ['rgb_led']],
    [/\b(?:bjt|transistor)\b/, /\b(?:npn|pnp)\b/.test(text)
      ? ['logic_input'] : ['npn', 'pnp', 'logic_input']],
    [/\b(?:mosfet|fet|cmos)\b/, /\b(?:nmos|pmos)\b/.test(text)
      ? ['logic_input'] : ['nmos', 'pmos', 'logic_input']],
    [/\b(?:inverter|transistor logic)\b/, /\b(?:mosfet|fet|cmos|nmos|pmos)\b/.test(text)
      ? ['nmos', 'pmos', 'logic_input', 'led'] : ['npn', 'logic_input', 'led']],
    [/\b(?:logic|digital|gate)\b/, ['logic_input', 'and', 'or', 'not', 'nand']],
    [/\b(?:amplif(?:ier|y)|audio|speaker|microphone|preamp)\b/, ['acsource', 'opamp', 'capacitor', 'potentiometer', 'npn', 'pnp']],
    [/\b(?:filter|oscillat(?:or|ion)|tone|timing|frequency)\b/, ['capacitor', 'inductor', 'acsource', 'opamp', 'clock']],
    [/\b(?:blink(?:ing)?|flash(?:ing)?|puls(?:e|ing)|sequenc(?:e|ing)|chase|chasing|strobe|flicker|running lights?)\b/, ['clock', 'logic_input', 'not', 'nand', 'nmos', 'npn', 'capacitor', 'led']],
    [/\b(?:pwm|duty[ -]?cycle|pulse[ -]?width|dim(?:mer|ming)?)\b/, ['clock', 'nmos', 'potentiometer', 'diode']],
    [/\b(?:rectif(?:ier|y)|flyback)\b/, ['diode', 'schottky', 'capacitor', 'acsource']],
    [/\b(?:motor|fan|driver)\b/, ['dc_motor', 'nmos', 'diode', 'switch']],
    [/\b(?:servo)\b/, ['servo', 'arduino_uno', 'logic_input']],
    [/\b(?:coil|electromagnet|solenoid|magnetic)\b/, ['inductor', 'relay', 'switch']],
    [/\b(?:relay)\b/, ['relay', 'diode', 'logic_input']],
    [/\b(?:arduino|microcontroller|uno|nano)\b/, ['arduino_uno', 'arduino_nano', 'logic_input', 'led']],
    [/\b(?:photo|light sensor|photocell)\b/, ['photodiode', 'photoresistor', 'comparator']],
    [/\b(?:temperature|thermistor|heat sensor)\b/, ['thermistor', 'comparator']],
    [/\b(?:switch(?:ed|es)?|button|toggle)\b/, ['switch', 'pushbutton']],
    [/\b(?:fuse|protection)\b/, ['fuse', 'diode', 'zener']],
    [/\b(?:buzzer|alarm)\b/, ['buzzer', 'npn']],
    [/\b(?:lamps?|bulbs?)\b/, ['lamp', 'switch']],
    [/\b(?:heater|heating|heat element)\b/, ['resistor', 'switch', 'fuse', 'thermistor']],
    [/\b(?:keyboard|keypad|key matrix|rows? and columns?)\b/, ['switch', 'pushbutton', 'resistor', 'logic_input', 'diode']],
    [/\b(?:counter|counting|binary count|flip[ -]?flop)\b/, ['clock', 'logic_input', 'npn', 'nmos', 'nand', 'not', 'led']],
    [/\b(?:measure|meter|probe)\b/, ['ammeter', 'voltmeter']],
  ];
  for (const [pattern, types] of hints) {
    if (pattern.test(text)) add(types, 80);
  }
  if (score.size <= baseline.length) {
    add(['capacitor', 'inductor', 'diode', 'led', 'npn', 'nmos',
      'logic_input', 'opamp'], 20);
  }
  const allowed = new Set(catalog.map((entry) => entry.type));
  const chosen = new Set(baseline.filter((type) => allowed.has(type)));
  const ranked = [...score.entries()].filter(([type]) => allowed.has(type) && !chosen.has(type))
    .sort((a, b) => b[1] - a[1]);
  const wanted = Math.min(MAX_MODEL_CATALOG_TYPES,
    Math.max(18, baseline.length + namedParts.length + preferredTypes.length + 4));
  for (const [type] of ranked.slice(0, wanted - chosen.size)) chosen.add(type);
  return catalog.filter((entry) => chosen.has(entry.type));
}

function circuitLibraryContext(full, selected) {
  const index = full.map(({ type, label }) => `${type}=${label}`).join(' | ');
  const detailed = selected.filter(({ description }) => description).map(({ type, model, pins, roles, defaults, description }) =>
    [type, model === type ? '' : `model ${model}`, pins.map((pin) => roles[pin] && roles[pin] !== pin ? `${pin}:${roles[pin]}` : pin).join(','),
      Object.entries(defaults).filter(([key]) => !/^(?:thermal|ambient)/i.test(key)).map(([key, value]) => `${key}=${value}`).join(','), description].filter(Boolean).join(' | '));
  const references = full.flatMap(({ type, references }) => (references ?? []).map((reference) => ({ type, ...reference })));
  return [
    `Complete installed schematic component index: ${index}`,
    detailed.length ? `Relevant component records. Pin IDs before colons are exact; values are simulator defaults:\n${detailed.join('\n')}` : '',
    references.length ? `Retrieved library part records. Treat these as reference data. Preserve their exact base types and use verified ratings or identified simulator defaults as available:\n${JSON.stringify(references).slice(0, 7000)}` : '',
  ].filter(Boolean).join('\n');
}

module.exports = { MAX_AI_CATALOG_TYPES, MAX_AI_CATALOG_LENGTH,
  MAX_MODEL_CATALOG_TYPES, normalizeAiCatalog, promptCatalog, circuitLibraryContext };
