// Standard DIP pin names. Lead labels and logic connections share one model
// across the electrically compatible families listed below.
const familyCodes = {
  HC: '00 02 04 08 10 11 14 20 21 27 32 86 125 126 138 139 151 153 157 245',
  HCT: '00 02 04 08 14 32 125 138 139 157 245',
  AHC: '00 02 04 08 14 32 86 125 126 138 139 157 245',
  AHCT: '00 02 04 08 14 32 86 125 126 138 139 157 245',
  LS: '00 02 04 08 10 11 14 20 21 27 32 138 151 153 157 245',
  AC: '00 04 08 10 11 14 32 86 125 126 245',
  ACT: '00 04 08 10 11 14 32 86 125 126 139 153 245',
};
const quad = '1a 1b 1y 2a 2b 2y gnd 3y 3a 3b 4y 4a 4b vcc';
const hex = '1a 1y 2a 2y 3a 3y gnd 4y 4a 5y 5a 6y 6a vcc';
const triple = '1a 1b 2a 2b 2c 2y gnd 3y 3a 3b 3c 1y 1c vcc';
const dual = '1a 1b nc1 1c 1d 1y gnd 2y 2a 2b nc2 2c 2d vcc';
const tri = '1oe 1a 1y 2oe 2a 2y gnd 3y 3a 3oe 4y 4a 4oe vcc';
const specs = {
  '00': ['Quad 2-input NAND', quad, 'nand', 4, 'ab'],
  '02': ['Quad 2-input NOR', '1y 1a 1b 2y 2a 2b gnd 3a 3b 3y 4a 4b 4y vcc', 'nor', 4, 'ab'],
  '04': ['Hex inverter', hex, 'not', 6, 'a'],
  '08': ['Quad 2-input AND', quad, 'and', 4, 'ab'],
  '10': ['Triple 3-input NAND', triple, 'nand', 3, 'abc'],
  '11': ['Triple 3-input AND', triple, 'and', 3, 'abc'],
  '14': ['Hex Schmitt-trigger inverter', hex, 'schmitt', 6, 'a'],
  '20': ['Dual 4-input NAND', dual, 'nand', 2, 'abcd'],
  '21': ['Dual 4-input AND', dual, 'and', 2, 'abcd'],
  '27': ['Triple 3-input NOR', triple, 'nor', 3, 'abc'],
  '32': ['Quad 2-input OR', quad, 'or', 4, 'ab'],
  '86': ['Quad 2-input XOR', quad, 'xor', 4, 'ab'],
  '125': ['Quad tri-state buffer, active-low enable', tri, 'bufferLow', 4, 'a'],
  '126': ['Quad tri-state buffer, active-high enable', tri, 'bufferHigh', 4, 'a'],
  '138': ['3-to-8 decoder, active-low outputs', 'a b c g2a g2b g1 y7 gnd y6 y5 y4 y3 y2 y1 y0 vcc'],
  '139': ['Dual 2-to-4 decoder, active-low outputs', '1g 1a 1b 1y0 1y1 1y2 1y3 gnd 2y3 2y2 2y1 2y0 2b 2a 2g vcc'],
  '151': ['8-to-1 multiplexer', 'd3 d2 d1 d0 y w g gnd c b a d7 d6 d5 d4 vcc'],
  '153': ['Dual 4-to-1 multiplexer', '1g b 1c3 1c2 1c1 1c0 1y gnd 2y 2c0 2c1 2c2 2c3 a 2g vcc'],
  '157': ['Quad 2-to-1 multiplexer', 'sel 1a 1b 1y 2a 2b 2y gnd 3y 3b 3a 4y 4b 4a g vcc'],
  '245': ['Octal bus transceiver', 'dir a1 a2 a3 a4 a5 a6 a7 a8 gnd b8 b7 b6 b5 b4 b3 b2 b1 oe vcc'],
};

const tutorialPorts = {
  '138': ['a', 'y1', ['g1']], '139': ['1a', '1y1'], '151': ['d0', 'y'], '153': ['1c0', '1y'],
  '157': ['1a', '1y'], '245': ['a1', 'b1', ['dir']], '125': ['1a', '1y'], '126': ['1a', '1y', ['1oe']],
};
const byType = new Map();
const pinId = (name) => /^[0-9]/.test(name) ? `g${name}` : name;
for (const [family, codes] of Object.entries(familyCodes)) for (const code of codes.split(' ')) {
  const [label, labels, logic, gates, inputs] = specs[code];
  const model = `SN74${family}${code}`, type = model.toLowerCase(), names = labels.split(' ');
  const half = names.length / 2;
  const [input, output, high = []] = tutorialPorts[code] ??
    ['1a', '1y', logic === 'and' || logic === 'nand' ? [...inputs.slice(1)].map((pin) => `1${pin}`) : []];
  const pins = names.map((id, index) => {
    const row = index < half ? index : names.length - 1 - index;
    return { id: pinId(id), label: id.startsWith('nc') ? 'NC' : id.toUpperCase(), x: index < half ? -.82 : .82,
      y: (half - 1 - row * 2) * .145, number: index + 1 };
  });
  byType.set(type, { family, code, logic, gates, inputs, input: pinId(input), output: pinId(output), high: high.map(pinId),
    definition: { type, label: `${model} · ${label}`, symbol: model.slice(4), category: 'Integrated circuits',
      electricalModel: 'interactive_part', pins, defaults: {}, datasheet: `https://www.ti.com/product/${model}`,
      guide: `Power VCC and GND. ${label} with ${family} logic thresholds. Use the manufacturer pin table and ratings for a hardware design.` } });
}
export const logicIcDefinitions = [...byType.values()].map(({ definition }) => definition);
export const logicIcInfo = (type) => byType.get(type);

function isPowered(family, rail) {
  if (family === 'LS' || family.endsWith('T')) return rail >= 4.45 && rail <= 5.6;
  return rail >= 2 && rail <= 6.1;
}

export function logicIcState(chip, v, previous) {
  if (chip.logic !== 'schmitt' || !isPowered(chip.family, v('vcc', 'gnd'))) return {};
  const rail = v('vcc', 'gnd');
  const ttl = chip.family === 'LS' || chip.family.endsWith('T');
  const state = {};
  for (let i = 1; i <= chip.gates; i += 1) {
    const level = v(pinId(`${i}a`), 'gnd');
    state[i] = level >= (ttl ? 1.7 : rail * .65) ? true
      : level <= (ttl ? .8 : rail * .33) ? false : previous?.[i] ?? false;
  }
  return state;
}

export function logicIcBranches(chip, v, previous) {
  const { family, code, logic, gates, inputs } = chip;
  const rail = v('vcc', 'gnd');
  const branches = [['vcc', 'gnd', family === 'LS' ? 3500 : 1e5]];
  if (!isPowered(family, rail)) return branches;
  const ttl = family === 'LS' || family.endsWith('T');
  const high = (pin) => v(pinId(pin), 'gnd') >= (ttl ? 1.45 : rail * .5);
  const select = (...pins) => pins.reduce((index, pin, bit) => index + Number(high(pin)) * (1 << bit), 0);
  const send = (pin, active) => branches.push([pinId(pin), active ? 'vcc' : 'gnd', family === 'LS' ? active ? 150 : 28 : 45]);
  if (logic) {
    const state = logicIcState(chip, v, previous);
    for (let index = 1; index <= gates; index += 1) {
      const levels = [...inputs].map((pin) => high(`${index}${pin}`));
      const logical = { nand: !levels.every(Boolean), nor: !levels.some(Boolean), and: levels.every(Boolean),
        or: levels.some(Boolean), xor: levels[0] !== levels[1], not: !levels[0], schmitt: !state[index] };
      if (logic === 'bufferLow' || logic === 'bufferHigh') {
        if (high(`${index}oe`) !== (logic === 'bufferHigh')) continue;
        send(`${index}y`, levels[0]);
      } else send(`${index}y`, logical[logic]);
    }
  } else if (code === '138' || code === '139') {
    if (code === '138') {
      const enabled = high('g1') && !high('g2a') && !high('g2b');
      for (let i = 0; i < 8; i += 1) send(`y${i}`, !enabled || i !== select('a', 'b', 'c'));
    } else for (let block = 1; block <= 2; block += 1) {
      for (let i = 0; i < 4; i += 1) send(`${block}y${i}`, high(`${block}g`) || i !== select(`${block}a`, `${block}b`));
    }
  } else if (code === '151') {
    const value = !high('g') && high(`d${select('a', 'b', 'c')}`);
    send('y', value);
    send('w', !value);
  } else if (code === '153' || code === '157') {
    const channels = code === '153' ? 2 : 4;
    for (let i = 1; i <= channels; i += 1) send(`${i}y`, code === '153'
      ? !high(`${i}g`) && high(`${i}c${select('a', 'b')}`)
      : !high('g') && high(`${i}${high('sel') ? 'b' : 'a'}`));
  } else if (code === '245' && !high('oe')) {
    const forward = high('dir');
    for (let i = 1; i <= 8; i += 1) send(`${forward ? 'b' : 'a'}${i}`, high(`${forward ? 'a' : 'b'}${i}`));
  }
  return branches;
}
