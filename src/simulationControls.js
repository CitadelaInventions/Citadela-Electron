import { getComponentDefinition } from './componentCatalog.js';

const controls = {
  potentiometer: ['position', 'Knob angle', 'range', 0, 1, .01, (value) => `${Math.round(value * 270)}°`],
  photoresistor: ['lightLevel', 'Light level', 'range', 0, 1, .01],
  photodiode: ['lightLevel', 'Light level', 'range', 0, 1, .01],
  phototransistor: ['lightLevel', 'Light level', 'range', 0, 1, .01],
  solar_cell: ['lightLevel', 'Light level', 'range', 0, 1, .01],
  thermistor: ['sensedTemperature', 'Temperature', 'range', -20, 120, 1, (value) => `${value} °C`],
  ptc_thermistor: ['sensedTemperature', 'Temperature', 'range', -20, 120, 1, (value) => `${value} °C`],
  rtd_sensor: ['sensedTemperature', 'Temperature', 'range', -20, 120, 1, (value) => `${value} °C`],
  pushbutton: ['pressed', 'Hold to press', 'momentary'],
  touch_sensor: ['touched', 'Hold to touch', 'momentary'],
  touch_toggle: ['touched', 'Touch latch', 'toggle'],
  aux_switched: ['plugged', 'Plug inserted', 'toggle'],
  switch: ['closed', 'Closed', 'toggle'],
  spdt_switch: ['toB', 'Throw B', 'toggle'],
  logic_input: ['value', 'Logic high', 'toggle'],
};

export function createSimulationControls(container, { preview, commit }) {
  let selected = null;
  let input;
  let readout;
  let release = () => {};
  const title = container.querySelector('strong');
  const content = container.querySelector('.simulation-control-content');

  function show(part) {
    const definition = getComponentDefinition(part?.type);
    const control = controls[part?.type] ?? controls[definition?.electricalModel];
    if (!control || !part) {
      release();
      selected = null;
      container.hidden = true;
      return;
    }
    const [key, label, kind, min, max, step, format = (value) => `${Math.round(value * 100)}%`] = control;
    const value = part.params[key] ?? definition.defaults[key];
    container.hidden = false;
    title.textContent = part.name || definition.label;
    if (selected === part.id) {
      if (kind === 'range' && document.activeElement !== input) {
        input.value = value;
        readout.value = format(value);
      }
      if (kind === 'toggle') input.checked = value;
      return;
    }
    release();
    selected = part.id;
    content.replaceChildren();
    if (kind === 'momentary') {
      input = document.createElement('button');
      input.type = 'button';
      input.className = 'pcb-tool';
      input.textContent = label;
      input.setAttribute('aria-pressed', 'false');
      let held = false;
      const hold = () => {
        if (held) return;
        held = true;
        input.setAttribute('aria-pressed', 'true');
        preview(part.id, key, true);
      };
      release = () => {
        if (!held) return;
        held = false;
        input.setAttribute('aria-pressed', 'false');
        preview(part.id, key, undefined);
      };
      input.addEventListener('pointerdown', (event) => {
        if (event.button !== 0) return;
        input.setPointerCapture(event.pointerId);
        hold();
      });
      for (const event of ['pointerup', 'pointercancel', 'lostpointercapture', 'blur']) {
        input.addEventListener(event, release);
      }
      input.addEventListener('keydown', (event) => {
        if (event.key !== ' ' && event.key !== 'Enter') return;
        event.preventDefault();
        event.stopPropagation();
        hold();
      });
      input.addEventListener('keyup', (event) => {
        if (event.key === ' ' || event.key === 'Enter') release();
      });
      content.append(input);
      return;
    }
    const field = document.createElement('label');
    input = document.createElement('input');
    input.type = kind === 'range' ? 'range' : 'checkbox';
    field.append(label, input);
    if (kind === 'range') {
      input.min = min;
      input.max = max;
      input.step = step;
      input.value = value;
      readout = document.createElement('output');
      readout.value = format(value);
      field.append(readout);
      input.addEventListener('input', () => {
        readout.value = format(input.valueAsNumber);
        preview(part.id, key, input.valueAsNumber);
      });
      input.addEventListener('change', () => commit(part.id, key, input.valueAsNumber));
      release = () => preview(part.id, key, undefined);
    } else {
      input.checked = value;
      input.addEventListener('change', () => commit(part.id, key, input.checked));
      release = () => {};
    }
    content.append(field);
  }

  window.addEventListener('blur', () => {
    if (input?.type === 'button') release();
  });
  return { show };
}
