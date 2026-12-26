import { getComponentDefinition } from './componentCatalog.js';

const profiles = {
  vsource: ['source', 'Maintains its DC voltage while supplying current within its limit.'],
  acsource: ['source', 'Alternates the terminal voltage. Current can reverse as the circuit responds.'],
  isource: ['source', 'Sets branch current. The circuit determines the voltage needed across its terminals.'],
  logic_input: ['logic', 'Drives its output high or low. The attached load determines output current.'],
  clock: ['logic', 'Repeats high and low levels at the set frequency and duty cycle.'],
  ground: ['ground', 'Defines the circuit’s 0 V reference and can carry return current.'],
  resistor: ['heat', 'Carriers drift through the resistive film. Electrical energy dissipates as heat.'],
  capacitor: ['electric', 'Blue electrons collect on the negative plate. Gold + marks show electrons missing from the opposite plate. The gap holds the electric field.'],
  inductor: ['magnetic', 'Winding current creates a magnetic field. The induced voltage opposes changes in current.'],
  potentiometer: ['wiper', 'The movable wiper taps the resistive track and divides it into two resistances.'],
  diode: ['junction', 'The junction conducts when forward biased and largely blocks reverse current.'],
  schottky: ['junction', 'A metal–semiconductor junction conducts at a lower forward voltage than a typical silicon PN diode.'],
  zener: ['junction', 'The junction conducts forward and also conducts in reverse when it reaches breakdown.'],
  led: ['emission', 'Forward current lets electrons and holes recombine at the junction, releasing light.'],
  photodiode: ['optical', 'Light creates charge carriers. The modeled photocurrent runs opposite the forward diode current.'],
  rgb_led: ['emission', 'Three separately driven junctions emit red, green, and blue through a shared cathode.'],
  npn: ['channel', 'Base current controls the collector–emitter current. Electrons dominate transport through the device.'],
  pnp: ['channel', 'Base current controls the emitter–collector current. Holes dominate inside the device.'],
  nmos: ['gate', 'A positive gate-to-source voltage opens the electron channel. The gate is insulated and the body diode can conduct independently.'],
  pmos: ['gate', 'A gate voltage below the source opens the hole channel. The gate is insulated and the body diode can conduct independently.'],
  and: ['logic', 'Drives the output high when both inputs are high.'],
  or: ['logic', 'Drives the output high when either input is high.'],
  not: ['logic', 'Drives the output to the opposite logic level of its input.'],
  nand: ['logic', 'Drives the output low only when both inputs are high.'],
  nor: ['logic', 'Drives the output high only when both inputs are low.'],
  xor: ['logic', 'Drives the output high when the two input levels differ.'],
  xnor: ['logic', 'Drives the output high when the two input levels match.'],
  comparator: ['logic', 'Compares the input voltages and drives the output high when the positive input is higher.'],
  opamp: ['logic', 'Amplifies the input voltage difference within the model’s output limits.'],
  switch: ['contact', 'Closing the contacts makes a continuous conducting path. Opening them creates an air gap.'],
  pushbutton: ['contact', 'Pressing the button joins the contacts. Releasing it breaks the path.'],
  fuse: ['contact', 'The fuse link carries current until the modeled current exceeds its rating and opens the link.'],
  relay: ['relay', 'Coil current creates a magnetic field that closes a separate pair of contacts.'],
  spdt_switch: ['contact', 'The movable contact connects COM to one throw at a time.'],
  lamp: ['emission', 'Current heats the filament until it emits light.'],
  buzzer: ['sound', 'The buzzer draws electrical power to make sound. Ring motion illustrates the driven diaphragm.'],
  voltmeter: ['meter', 'Reads the potential difference with a high input resistance and very little current.'],
  ammeter: ['meter', 'Measures the current passing through a low-resistance shunt.'],
  battery: ['source', 'Chemical energy maintains a terminal voltage. The model tracks remaining charge as current flows.'],
  thermistor: ['sensor', 'An NTC element’s resistance falls as the sensed temperature rises.'],
  ptc_thermistor: ['sensor', 'A PTC element’s resistance rises as the sensed temperature rises.'],
  rtd_sensor: ['sensor', 'The metal sensing element changes resistance with temperature.'],
  photoresistor: ['optical', 'More light makes the sensing track more conductive.'],
  strain_gauge: ['sensor', 'Stretching or compressing the sensing track changes its resistance.'],
  varistor: ['junction', 'Normally high resistance, the element conducts when the voltage reaches either clamp region.'],
  solar_cell: ['optical', 'Light separates charge in the junction and can drive current through an external load.'],
  thermocouple: ['sensor', 'A temperature difference between the hot and cold junctions generates a small voltage.'],
  bridge_rectifier: ['junction', 'Each AC polarity uses a different pair of junctions, keeping the DC output polarity the same.'],
  phototransistor: ['optical', 'Light controls conduction between the collector and emitter.'],
  dc_motor: ['motor', 'Winding current makes torque. The spinning rotor develops a voltage that opposes the drive.'],
  servo: ['motor', 'The signal commands a position. The separate supply powers the internal motor as it moves toward that angle.'],
  arduino_uno: ['board', 'The ATmega328P reads analog inputs and drives digital outputs. Power and I/O paths respond to the sketch or pin controls.'],
  arduino_nano: ['board', 'The model reads A0 and drives D2 and D3 when the board is powered.'],
  bench_supply: ['source', 'Supplies the set DC voltage until the configured current limit takes over.'],
  function_generator: ['source', 'Drives a repeating analog waveform with the configured amplitude, frequency and offset.'],
  microphone: ['source', 'The source model generates the small AC voltage of a microphone signal.'],
  pwm_source: ['logic', 'Repeats high and low output levels. Duty cycle sets the fraction of each period that is high.'],
  shunt_resistor: ['heat', 'Current through the low-value element makes a small measurable voltage drop and dissipates heat.'],
  heating_element: ['heat', 'The resistive element converts electrical power into heat.'],
  supercapacitor: ['electric', 'The high capacitance stores charge and energy. The cutaway shows separated charge using the capacitor model.'],
  variable_capacitor: ['electric', 'Changing the capacitance setting changes how much charge is stored for the same voltage.'],
  ferrite_bead: ['magnetic', 'The winding-equivalent inductance opposes fast changes in current. The modeled resistance dissipates energy.'],
  rectifier_diode: ['junction', 'The junction passes one polarity and blocks most reverse current, allowing rectification.'],
  tvs_diode: ['junction', 'The suppression diode conducts in breakdown when its reverse clamp voltage is reached.'],
  laser_diode: ['emission', 'The driven junction represents light output. Brightness follows the diode model’s forward current.'],
  infrared_led: ['emission', 'Forward current drives infrared emission. A visible glow represents the otherwise invisible output.'],
  reed_switch: ['contact', 'The contact setting represents a magnetic field opening or closing the metal reeds.'],
  loudspeaker: ['sound', 'A speaker uses a driven coil and diaphragm. The resistive load model provides the drive level for the visual.'],
  piezo_transducer: ['sound', 'Changing voltage strains the piezoelectric element. The electrical model stores charge like a capacitor.'],
  electromagnet: ['magnetic', 'Current through its winding produces the magnetic field used by the electromagnet.'],
  cooling_fan: ['motor', 'Winding current creates torque that spins the fan. Rotor speed and load affect the current.'],
  darlington_npn: ['channel', 'A small base current controls a larger collector current through the high-gain transistor model.'],
  connector: ['port', 'Each contact is a separate connection for wiring to another circuit or cable. Check the datasheet before assigning physical pad numbers.'],
  rf_antenna: ['port', 'A high level across the feed and return radiates a simplified burst at the configured frequency.'],
  rf_transmitter: ['port', 'Power the radio and drive Data in high to transmit an on-off keyed carrier.'],
  rf_receiver: ['port', 'The powered receiver drives Data out high when a carrier on its channel arrives above its programmed sensitivity.'],
  peltier: ['heat', 'DC current transports heat between the ceramic faces. Reversing the direction of current swaps the hot and cold sides.'],
  segment_display: ['emission', 'Individual LED junctions light the segments and decimal point. The selected display model sets the polarity of the common terminal.'],
  i2c_screen: ['board', 'The supply powers the display module, and SDA and SCL carry its two-wire interface. The circuit shows the display’s supply state.'],
  esp_board: ['board', 'Use the 3.3 V rail and common ground. The Citadela IDE simulation can drive or sample the exposed GPIO pins.'],
  sht31: ['board', 'An ESP firmware session can read temperature and relative humidity over I²C. Connect 3.3 V, ground, SDA and SCL.'],
  touch_sensor: ['logic', 'A touch changes the sensed capacitance. The powered controller drives its digital output in response to the touch or latch control.'],
  aux_switched: ['contact', 'Inserting a plug opens the two normally closed contacts. The tip, ring and sleeve remain available to the inserted plug.'],
};

const absolute = (value) => Math.abs(Number(value) || 0);
const normalized = (value, reference) => Math.min(1, Math.sqrt(absolute(value) / reference));
const modeLabel = {
  on: 'Conducting', off: 'Off', forward: 'Forward conduction', breakdown: 'Reverse breakdown',
  clamping: 'Clamping',
};

export function componentBehavior(type) {
  const definition = getComponentDefinition(type);
  if (definition?.electricalModel === 'interactive_part') return { effect: 'logic', explanation: definition.guide };
  const [effect, explanation] = profiles[type] ?? profiles[getComponentDefinition(type)?.electricalModel] ?? profiles.connector;
  return { effect, explanation };
}

export function componentEffectStrength(part, readout, returnCurrent = 0) {
  if (!readout) return 0;
  const { effect } = componentBehavior(part.type);
  const { voltage, current, power, logic, closed, mode } = readout;
  switch (effect) {
    case 'source': return Math.max(normalized(voltage, 12) * 0.6, normalized(current, 0.1));
    case 'ground': return normalized(returnCurrent, 0.1);
    case 'heat':
    case 'wiper': return normalized(power, 0.6);
    case 'electric': return normalized(voltage, 12);
    case 'magnetic':
    case 'motor': return normalized(current, 0.1);
    case 'relay': return normalized(readout.coilCurrent, 0.025);
    case 'junction': return normalized(current, 0.02);
    case 'emission': return Math.max(readout.brightness || 0, readout.redBrightness || 0,
      readout.greenBrightness || 0, readout.blueBrightness || 0, ...Object.values(readout.segments ?? {}));
    case 'optical': return Math.sqrt(Math.min(1, Math.max(0,
      readout.lightLevel ?? absolute(part.params?.lightCurrent) * 1000)));
    case 'contact': return closed ? 0.7 : 0;
    case 'channel': return mode === 'on' ? Math.max(0.35, normalized(current, 0.05)) : 0;
    case 'gate': return normalized(Math.max(0, Number(readout.gateDrive) || 0), 8);
    case 'logic': return logic || readout.outputHigh ? 0.85 : normalized(voltage, 5);
    case 'board': return readout.powered ? 0.8 : 0;
    case 'sound': return part.type === 'piezo_transducer'
      ? normalized(current, 0.00005) : normalized(power, 0.5);
    case 'sensor': return part.type === 'thermocouple' ? normalized(readout.setpoint, 0.01)
      : normalized(readout.resistance, 5_000) * 0.7;
    case 'meter': return normalized(part.type === 'voltmeter' ? voltage : current,
      part.type === 'voltmeter' ? 12 : 0.1);
    default: return 0;
  }
}

function measured(label, value, unit) {
  if (!Number.isFinite(value)) return null;
  const magnitude = Math.abs(value);
  const [multiplier, prefix] = magnitude > 0 && magnitude < 1e-6 ? [1e9, 'n']
    : magnitude > 0 && magnitude < 1e-3 ? [1e6, 'µ']
      : magnitude > 0 && magnitude < 1 ? [1000, 'm'] : [1, ''];
  return `${label} ${Number((value * multiplier).toPrecision(3))} ${prefix}${unit}`;
}

const fixed = (label, value, unit = '') => Number.isFinite(value)
  ? `${label} ${Number(value.toFixed(1))}${unit}` : null;

export function componentBehaviorReadings(part, readout,
  { pinVoltage, returnCurrent, capacitorVoltage, chargingState } = {}) {
  if (!readout) return ['Waiting for circuit analysis'];
  const { effect } = componentBehavior(part.type);
  const { voltage, current, power, logic, closed, mode } = readout;
  const v = (label = 'Voltage') => measured(label, voltage, 'V');
  const i = (label = 'Current') => measured(label, current, 'A');
  const energy = measured('Stored', readout.storedEnergy, 'J');
  const heat = measured('Power', power, 'W');
  const modeText = modeLabel[mode] ?? mode;
  const p = part.params || {};
  if (part.type === 'rf_receiver') return [
    !readout.powered ? 'Unpowered' : readout.high ? 'Receiving · HIGH out' : 'Listening · LOW out',
    v('Data out'), fixed('Signal', readout.powerDbm, ' dBm'), measured('Propagation delay', readout.delay, 's'),
  ].filter(Boolean);
  if (part.type === 'rf_antenna' || part.type === 'rf_transmitter') return [
    readout.transmitting ? 'Transmitting' : 'Carrier off', `${p.frequencyMHz ?? 433.92} MHz`, v(),
  ].filter(Boolean);
  if (getComponentDefinition(part.type)?.electricalModel === 'interactive_part') {
    return [v('Signal / terminal voltage'), i(), measured('Distance', readout.distanceCm, 'cm'),
      measured('Temperature', readout.temperatureC, '°C'), readout.echoHigh ? 'Echo high' : ''].filter(Boolean);
  }
  if (part.type === 'peltier') return [readout.coldSide, i(), measured('Heat pumped at zero ΔT', readout.heatPumpedAtZeroDelta, 'W')].filter(Boolean);
  if (part.type === 'segment_display') return [`${readout.segmentsLit ?? 0} segments lit`, i('Segment current')].filter(Boolean);
  if (part.type === 'i2c_screen') return [readout.powered ? 'Powered' : 'Unpowered', v('Supply'), i()].filter(Boolean);
  if (part.type === 'sht31') return [readout.powered ? 'Powered' : 'Unpowered',
    fixed('Temperature', readout.temperatureC, ' °C'), fixed('Humidity', readout.humidityPct, '%')].filter(Boolean);
  if (['touch_sensor', 'touch_toggle'].includes(part.type)) {
    return [readout.powered ? readout.outputHigh ? 'HIGH out' : 'LOW out' : 'Unpowered', measured('Output', pinVoltage?.('out'), 'V'), i()].filter(Boolean);
  }
  if (effect === 'port') return ['Reference contacts', ...getComponentDefinition(part.type).pins
    .map(({ id, label }) => measured(label, pinVoltage?.(id), 'V')).filter(Boolean).slice(0, 3)];
  let reading;
  if (getComponentDefinition(part.type).electricalModel === 'capacitor' || part.type === 'capacitor') {
    const storedVoltage = capacitorVoltage ?? voltage;
    const capacitance = readout.capacitance;
    reading = [chargingState === 'charging' ? 'Charging' : chargingState === 'discharging'
      ? 'Discharging' : 'Steady charge', measured('Plate voltage', storedVoltage, 'V'),
      measured('Plate charge (A)', capacitance * storedVoltage, 'C'),
      measured('Stored', 0.5 * capacitance * storedVoltage ** 2, 'J')];
    if (part.type === 'piezo_transducer') reading.push(i('AC drive'));
  } else switch (effect) {
    case 'source': reading = [
      readout.currentLimited ? 'Current limit active' : null,
      v('Terminal voltage'), i(part.type === 'isource' ? 'Set current' : 'Terminal current'),
      fixed('Charge', readout.stateOfCharge * 100, '%'),
    ]; break;
    case 'ground': reading = ['0 V reference', measured('Return current', returnCurrent, 'A')]; break;
    case 'heat': reading = [v('Drop'), i(), heat]; break;
    case 'wiper': reading = [fixed('Wiper', p.position * 100, '%'),
      measured('Wiper voltage', readout.wiperVoltage, 'V'), i('A to wiper')]; break;
    case 'magnetic': reading = [i('Winding current'), energy, v()]; break;
    case 'relay': reading = [closed ? 'Contacts closed' : 'Contacts open',
      measured('Coil current', readout.coilCurrent, 'A'), i('Contact current')]; break;
    case 'junction': reading = part.type === 'bridge_rectifier'
      ? [v('DC output'), i('Rectified current')] : [modeText, v('Junction voltage'), i()]; break;
    case 'emission': reading = part.type === 'rgb_led'
      ? ['red', 'green', 'blue'].map((key) => measured(key.toUpperCase(), readout[`${key}Current`], 'A'))
      : [readout.brightness > 0 ? 'Emitting' : 'Dark', i('Drive current'), fixed('Output', readout.brightness * 100, '%')]; break;
    case 'optical': reading = [fixed('Light', readout.lightLevel * 100, '%'),
      measured('Photocurrent', readout.photocurrent ?? (part.type === 'photodiode' ? p.lightCurrent : undefined), 'A'),
      measured('Resistance', readout.resistance, 'Ω'), i()]; break;
    case 'contact': reading = [
      part.type === 'fuse' ? closed ? 'Link intact' : 'Link blown'
        : part.type === 'spdt_switch' ? `COM to ${readout.toB ? 'B' : 'A'}` : closed ? 'Closed' : 'Open',
      i('Contact current'), v('Contact voltage'),
    ]; break;
    case 'channel': reading = [modeText, measured('Base current', readout.baseCurrent, 'A'), i('Collector current')]; break;
    case 'gate': reading = [mode === 'on' ? 'Channel enabled' : 'Channel off',
      measured('Gate drive', readout.gateDrive, 'V'), i('Terminal current')]; break;
    case 'logic': {
      const inputs = getComponentDefinition(part.type).pins.filter(({ id }) => id !== 'out')
        .map(({ id, label }) => measured(label, pinVoltage?.(id), 'V'));
      reading = [...inputs, v(part.type === 'opamp' ? 'Analog out' : logic ? 'HIGH out' : 'LOW out'), i('Output current')];
      break;
    }
    case 'board': reading = [readout.powered ? readout.firmware ? 'Firmware running' : 'Powered' : 'Unpowered',
      v('Supply'), i('Supply current'), fixed('A0 ADC', readout.a0Adc),
      `D2 ${readout.d2High ? 'HIGH' : 'LOW'} · D3 ${readout.d3High ? 'HIGH' : 'LOW'}`]; break;
    case 'sound': reading = [heat, i('Drive current')]; break;
    case 'motor': reading = part.type === 'servo'
      ? [fixed('Angle', readout.angleDegrees, '°'), fixed('Target', readout.targetAngle, '°'), i('Supply current')]
      : [fixed('Speed', readout.rpm, ' rpm'), i('Winding current'), measured('Back EMF', readout.backEmf, 'V')]; break;
    case 'sensor': reading = [fixed('Sensed', readout.sensedTemperature ?? p.sensedTemperature, ' °C'),
      fixed('ΔT', p.hotTemperature - p.coldTemperature, ' °C'),
      measured('Resistance', readout.resistance, 'Ω'), v()]; break;
    case 'meter': reading = part.type === 'voltmeter' ? [v('Measured'), i('Input current')] : [i('Measured'), v('Shunt drop')]; break;
    default: reading = [v(), i()];
  }
  return reading.filter(Boolean);
}
