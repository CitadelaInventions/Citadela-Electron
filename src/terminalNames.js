import { getComponentDefinition } from './componentCatalog.js';

const names = {
  npn: { b: 'Base', c: 'Collector', e: 'Emitter' },
  pnp: { b: 'Base', c: 'Collector', e: 'Emitter' },
  nmos: { g: 'Gate', d: 'Drain', s: 'Source' },
  pmos: { g: 'Gate', d: 'Drain', s: 'Source' },
  phototransistor: { c: 'Collector', e: 'Emitter' },
  rgb_led: { r: 'Red anode', g: 'Green anode', b: 'Blue anode', k: 'Common cathode' },
  relay: { coilA: 'Coil A', coilB: 'Coil B', contactA: 'Contact A', contactB: 'Contact B' },
  spdt_switch: { com: 'Common', a: 'Throw A', b: 'Throw B' },
  bridge_rectifier: { ac1: 'AC input 1', ac2: 'AC input 2', p: 'Positive DC output', n: 'Negative DC output' },
  potentiometer: { a: 'Track end A', w: 'Wiper', b: 'Track end B' },
};
const common = {
  p: 'Positive', n: 'Negative', gnd: 'Ground', gnd2: 'Ground', gnd3: 'Ground',
  in: 'Input', in1: 'Input A', in2: 'Input B', out: 'Output', plus: 'Non-inverting input',
  minus: 'Inverting input', vcc: 'Supply', signal: 'Control signal', vin: 'Supply input',
  reset: 'Reset', aref: 'Analog reference', ioref: 'I/O voltage reference', v3v3: '3.3 V supply',
  scl: 'I²C clock', sda: 'I²C data', nc: 'No connection', a: 'Terminal A', b: 'Terminal B',
  trig: 'Trigger input', echo: 'Echo output', sig: 'Bidirectional trigger and echo',
};

export function terminalName(type, id) {
  const definition = getComponentDefinition(type);
  const pin = definition?.pins.find((entry) => entry.id === id);
  if (!pin) return '';
  const model = definition.electricalModel ?? type;
  if (['connector', 'aux_switched', 'segment_display', 'peltier', 'rf_antenna'].includes(model)) return pin.label;
  const name = names[type]?.[id] || names[model]?.[id]
    || (['diode', 'schottky', 'zener', 'led', 'photodiode'].includes(model) && { a: 'Anode', b: 'Cathode' }[id])
    || (model === 'ground' && 'Ground')
    || (/^a\d+$/.test(id) && model !== 'interactive_part' && 'Analog input')
    || (/^d\d+$/.test(id) && 'Digital I/O')
    || common[id] || pin.label;
  return name === pin.label ? name : `${name} (${pin.label})`;
}
