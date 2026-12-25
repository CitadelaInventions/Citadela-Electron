const digital = (type, label, symbol, left, right, guide, datasheet) => ({
  type, label, symbol, category: 'Integrated circuits', electricalModel: 'interactive_part',
  pins: [left, right].flatMap((side, index) => side.map(([id, label], row) =>
    ({ id, label, x: index ? .65 : -.65, y: (side.length - 1 - row * 2) * .17 }))),
  defaults: {}, guide, datasheet,
});
const power = [['vcc', 'VCC'], ['gnd', 'GND']];
const series = (length, prefix) => Array.from({ length }, (_, i) => [`${prefix}${i}`, `${prefix.toUpperCase()}${i}`]);
export const educationChips = [
  digital('ne555', 'NE555 timer', '555', [...power, ['trig', 'TRIG'], ['thresh', 'THRESH'], ['reset', 'RESET'], ['ctrl', 'CONT']],
    [['out', 'OUT'], ['disch', 'DISCH']],
    'Tie RESET high. A trigger below one third of the supply sets the latch. A threshold above two thirds resets it and turns on DISCH.',
    'https://www.ti.com/product/NE555'),
  digital('cd4017', 'CD4017 decade counter', '4017', [...power, ['clock', 'CLK'], ['reset', 'RESET'], ['inhibit', 'INHIBIT']],
    [...series(10, 'q'), ['carry', 'CARRY']],
    'Pulse CLK to advance the active output from Q0 through Q9. Hold RESET high to return to Q0 or use INHIBIT to pause counting.',
    'https://www.ti.com/product/CD4017B'),
  digital('sn74hc595', '74HC595 shift register', '595',
    [...power, ['data', 'SER'], ['clock', 'SRCLK'], ['latch', 'RCLK'], ['clear', 'SRCLR̅'], ['enable', 'OĒ']],
    [...series(8, 'q'), ['serial', 'QH′']],
    'Clock serial data into the register with SRCLK and copy it to the 8 outputs with RCLK. Keep clear high and output enable low for normal operation.',
    'https://www.ti.com/product/SN74HC595'),
  digital('l293d', 'L293D dual motor driver', 'L293D',
    [...power, ['vmotor', 'VCC2'], ['enable1', '1,2 EN'], ['enable2', '3,4 EN'], ...series(4, 'in')],
    series(4, 'out'),
    'Power VCC from the logic supply and VCC2 from the motor supply. Drive two input pins in opposite states for forward or reverse, and use EN to enable each pair.',
    'https://www.ti.com/product/L293D'),
];
const models = new Set(educationChips.map(({ type }) => type));
export const isEducationChip = (type) => models.has(type);
const threshold = (voltage) => Math.min(voltage * .62, 2.4);

export function educationChipState(type, v, previous = {}) {
  const rail = v('vcc', 'gnd');
  if (rail < (type === 'sn74hc595' ? 2 : 3.2)) return {};
  const high = (pin) => v(pin, 'gnd') >= threshold(rail);
  if (type === 'ne555') {
    const control = v('ctrl', 'gnd') > .1 ? v('ctrl', 'gnd') : rail * 2 / 3;
    const out = !high('reset') || v('thresh', 'gnd') > control ? false
      : v('trig', 'gnd') < control / 2 ? true : previous.out ?? false;
    return { out };
  }
  const clock = high('clock');
  const rise = clock && !previous.clock;
  if (type === 'cd4017') {
    return { clock, count: high('reset') ? 0 : ((previous.count ?? 0) + Number(rise && !high('inhibit'))) % 10 };
  }
  if (type === 'sn74hc595') {
    const shift = !high('clear') ? 0 : rise ? ((previous.shift ?? 0) << 1 | Number(high('data'))) & 255 : previous.shift ?? 0;
    const latch = high('latch');
    return { clock, latch, shift, store: latch && !previous.latch ? previous.shift ?? 0 : previous.store ?? 0 };
  }
  return {};
}

export function educationChipBranches(type, v, previous) {
  const rail = v('vcc', 'gnd');
  const branches = [['vcc', 'gnd', type === 'ne555' ? 1400 : 1e5]];
  if (rail < (type === 'sn74hc595' ? 2 : 3.2)) return branches;
  const high = (pin) => v(pin, 'gnd') >= threshold(rail);
  const state = educationChipState(type, v, previous);
  const output = (pin, active, resistance = 45) => branches.push([pin, active ? 'vcc' : 'gnd', resistance]);
  if (type === 'ne555') {
    branches.push(['ctrl', 'vcc', 4700], ['ctrl', 'gnd', 9400]);
    output('out', state.out, 23);
    if (!state.out) branches.push(['disch', 'gnd', 15]);
  } else if (type === 'cd4017') {
    for (let i = 0; i < 10; i += 1) output(`q${i}`, state.count === i, 220);
    output('carry', state.count < 5, 220);
  } else if (type === 'sn74hc595') {
    if (!high('enable')) for (let i = 0; i < 8; i += 1) output(`q${i}`, state.store & (1 << i));
    output('serial', state.shift & 128);
  } else if (type === 'l293d' && v('vmotor', 'gnd') >= 3.5) {
    for (let i = 0; i < 4; i += 1) {
      if (!high(i < 2 ? 'enable1' : 'enable2')) continue;
      const active = high(`in${i}`);
      // The bipolar output stage loses voltage on both the sourcing and sinking sides.
      branches.push([`out${i}`, active ? 'vmotor' : 'gnd', 3.5, active ? -1.2 : .8]);
    }
  }
  return branches;
}
