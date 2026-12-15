import { CATALOG, createComponent } from './componentCatalog.js';

const pin = (componentId, pinId) => ({ componentId, pin: pinId });

function pinPosition(component, pinId) {
  const definition = CATALOG[component.type].pins.find((candidate) => candidate.id === pinId);
  if (!definition) throw new Error(`Unknown pin ${component.id}:${pinId}`);
  return { x: component.x + definition.x, y: component.y + definition.y };
}

function orthogonalWaypoints(start, end) {
  if (Math.abs(start.x - end.x) < 1e-9 || Math.abs(start.y - end.y) < 1e-9) return [];
  const middleX = Math.round(((start.x + end.x) / 2) * 100) / 100;
  return [{ x: middleX, y: start.y }, { x: middleX, y: end.y }];
}

class CounterBuilder {
  constructor() {
    this.components = [];
    this.wires = [];
    this.parts = new Map();
  }

  part(type, id, x, y, params = {}, name = '') {
    const component = createComponent(type, x, y, id);
    Object.assign(component.params, params);
    if (name) component.name = name;
    this.components.push(component);
    this.parts.set(id, component);
    return component;
  }

  join(from, to) {
    this.wires.push({ id: `W${this.wires.length + 1}`, from, to });
  }

  document() {
    return {
      version: 1, title: 'Two-bit transistor counter',
      components: this.components,
      wires: this.wires.map((wire) => {
        const source = this.parts.get(wire.from.componentId);
        const target = this.parts.get(wire.to.componentId);
        if (!source || !target) throw new Error('Counter wire references a missing component.');
        return { ...wire, waypoints: orthogonalWaypoints(
          pinPosition(source, wire.from.pin), pinPosition(target, wire.to.pin)),
        };
      }),
    };
  }

  // A 2-input resistor-load NOR: either NMOS pulls the common output low.
  // This parallel topology has no floating series midpoint in the simulator.
  nor(id, inputA, inputB, x, y, label) {
    const pullUp = `${id}_PU`;
    const transistorA = `${id}_TA`;
    const transistorB = `${id}_TB`;
    this.part('resistor', pullUp, x, y + 1.8,
      { resistance: 1000 }, `${label} pull-up`);
    this.part('nmos', transistorA, x - 0.85, y, {}, `${label} A`);
    this.part('nmos', transistorB, x + 0.85, y, {}, `${label} B`);
    const output = pin(pullUp, 'b');
    this.join(pin('VCC', 'p'), pin(pullUp, 'a'));
    this.join(output, pin(transistorA, 'd'));
    this.join(output, pin(transistorB, 'd'));
    this.join(pin(transistorA, 's'), pin('GND', 'g'));
    this.join(pin(transistorB, 's'), pin('GND', 'g'));
    this.join(inputA, pin(transistorA, 'g'));
    this.join(inputB, pin(transistorB, 'g'));
    return output;
  }

  stage(index, clock, centerY) {
    const prefix = `B${index}`;
    const at = (name) => pin(`${prefix}_${name}_PU`, 'b');
    const q = at('Q');
    const qBar = at('QB');
    const master = at('M');
    const masterBar = at('MB');
    const inverseClock = this.nor(`${prefix}_NC`, clock, clock,
      -13, centerY + 1.5, `Bit ${index} inverted clock`);

    // Master is transparent while clock is low. D = Q-bar, so the bit toggles
    // on each rising edge after the slave captures the master's next state.
    const masterSet = this.nor(`${prefix}_MS`, q, clock,
      -7, centerY + 5, `Bit ${index} master set`);
    const masterReset = this.nor(`${prefix}_MR`, qBar, clock,
      -7, centerY - 5, `Bit ${index} master reset`);
    this.nor(`${prefix}_M`, masterReset, masterBar,
      -1, centerY + 5, `Bit ${index} master Q`);
    this.nor(`${prefix}_MB`, masterSet, master,
      -1, centerY - 5, `Bit ${index} master Q-bar`);

    // Slave is transparent while clock is high. The previous bit's Q-bar
    // clocks the next stage on the previous bit's falling Q edge.
    const slaveSet = this.nor(`${prefix}_SS`, masterBar, inverseClock,
      5, centerY + 5, `Bit ${index} slave set`);
    const slaveReset = this.nor(`${prefix}_SR`, master, inverseClock,
      5, centerY - 5, `Bit ${index} slave reset`);
    this.nor(`${prefix}_Q`, slaveReset, qBar,
      11, centerY + 5, `Bit ${index} Q`);
    this.nor(`${prefix}_QB`, slaveSet, q,
      11, centerY - 5, `Bit ${index} Q-bar`);
    return { q, qBar, master };
  }
}

/**
 * Build a two-bit asynchronous binary counter from discrete resistor-load
 * NMOS NOR stages. The RC reset establishes a known state after opening the
 * document; it is not dependent on private simulator state or a manual reset.
 *
 * This uses the app's educational transistor model, not transistor timing or
 * device parameters suitable for manufacturing or SPICE signoff.
 */
export function generateTransistorCounter(prompt = '') {
  const builder = new CounterBuilder();
  builder.part('vsource', 'VCC', -20, 0,
    { voltage: 5, currentLimit: 5 }, '5 V logic supply');
  builder.part('ground', 'GND', 19, -1, {}, 'Ground');
  builder.part('clock', 'CLK', -20, 12,
    { frequency: 1, dutyCycle: 0.5, highVoltage: 5 }, '1 Hz input clock');
  builder.join(pin('VCC', 'n'), pin('GND', 'g'));

  const first = builder.stage(0, pin('CLK', 'out'), 12);
  const second = builder.stage(1, first.qBar, -12);

  builder.part('voltmeter', 'Q0_METER', 17, 17, {}, 'Bit 0');
  builder.part('voltmeter', 'Q1_METER', 17, -7, {}, 'Bit 1');
  builder.join(first.q, pin('Q0_METER', 'a'));
  builder.join(second.q, pin('Q1_METER', 'a'));
  builder.join(pin('Q0_METER', 'b'), pin('GND', 'g'));
  builder.join(pin('Q1_METER', 'b'), pin('GND', 'g'));

  if (/\bleds?\b/i.test(prompt)) {
    for (const [index, stage] of [first, second].entries()) {
      const y = index === 0 ? 17 : -7;
      const resistor = `Q${index}_LED_R`;
      const led = `Q${index}_LED`;
      const driver = `Q${index}_LED_DRIVER`;
      builder.part('resistor', resistor, 22, y,
        { resistance: 470 }, `Bit ${index} LED current limit`);
      builder.part('led', led, 25, y, {}, `Bit ${index} indicator`);
      builder.part('nmos', driver, 28, y, {}, `Bit ${index} LED driver`);
      builder.join(pin('VCC', 'p'), pin(resistor, 'a'));
      builder.join(pin(resistor, 'b'), pin(led, 'a'));
      builder.join(pin(led, 'b'), pin(driver, 'd'));
      builder.join(stage.q, pin(driver, 'g'));
      builder.join(pin(driver, 's'), pin('GND', 'g'));
    }
  }

  // The capacitor starts discharged. Its node rises through RR and the NOR
  // inverter releases the reset clamps after roughly 0.1 s.
  builder.part('resistor', 'RESET_R', -16, -1,
    { resistance: 10000 }, 'Power-on reset resistor');
  builder.part('capacitor', 'RESET_C', -12, -1,
    { capacitance: 0.00001 }, 'Power-on reset capacitor');
  builder.join(pin('VCC', 'p'), pin('RESET_R', 'a'));
  builder.join(pin('RESET_R', 'b'), pin('RESET_C', 'a'));
  builder.join(pin('RESET_C', 'b'), pin('GND', 'g'));
  const reset = builder.nor('RESET_INV', pin('RESET_C', 'a'),
    pin('RESET_C', 'a'), -8, -1, 'Reset inverter');

  for (const [index, stage] of [first, second].entries()) {
    for (const [name, output] of [['Q', stage.q], ['M', stage.master]]) {
      const id = `B${index}_${name}_RESET`;
      const y = index === 0 ? 21 : -3;
      builder.part('nmos', id, name === 'Q' ? 15 : 2, y,
        { thresholdVoltage: 1, onResistance: 0.01 },
        `Bit ${index} ${name} power-on reset`);
      builder.join(reset, pin(id, 'g'));
      builder.join(output, pin(id, 'd'));
      builder.join(pin(id, 's'), pin('GND', 'g'));
    }
  }

  return {
    kind: 'transistor-counter',
    title: 'Two-bit transistor counter',
    focusId: 'Q0_METER',
    summary: 'A two-bit binary counter built from discrete NMOS transistor NOR stages with an automatic power-on reset. The 1 Hz clock makes the 00 → 01 → 10 → 11 sequence visible at the two output meters. This is an educational switching model, not a timing-accurate chip design.',
    document: builder.document(),
  };
}
