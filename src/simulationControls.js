import { getComponentDefinition } from './componentCatalog.js';
import { attachMicrophoneInput } from './microphoneInput.js';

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

function interactiveField(control, part, preview, commit) {
  const label = document.createElement('label');
  const field = document.createElement(control.options ? 'select' : 'input');
  const value = part.params[control.key];
  if (control.options) {
    control.options.forEach((name, index) => field.add(new Option(name, String(index))));
    field.value = value;
  } else if (control.toggle) {
    field.type = 'checkbox';
    field.checked = value;
  } else {
    field.type = 'range';
    Object.assign(field, { min: control.min, max: control.max, step: control.step, value });
  }
  label.append(control.label, field);
  const readout = document.createElement('output');
  const readValue = () => control.toggle ? field.checked : Number(field.value);
  const describe = (value) => control.unit === '%' ? `${Math.round(value * 100)}%`
    : `${value}${control.unit ? ` ${control.unit}` : ''}`;
  if (field.type === 'range') {
    readout.value = describe(value);
    label.append(readout);
    field.addEventListener('input', () => {
      readout.value = describe(readValue());
      preview(part.id, control.key, readValue());
    });
  }
  field.addEventListener('change', () => commit(part.id, control.key, readValue()));
  return label;
}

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
    if (part?.type === 'microphone' || part && definition?.controls?.length) {
      if (selected === part.id) return;
      release();
      selected = part.id;
      input = null;
      container.hidden = false;
      title.textContent = part.name || definition.label;
      content.replaceChildren();
      if (part.type === 'microphone') release = attachMicrophoneInput(content, part, preview);
      else {
        content.append(...definition.controls.map((control) => interactiveField(control, part, preview, commit)));
        release = () => { for (const { key } of definition.controls) preview(part.id, key, undefined); };
      }
      return;
    }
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
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && selected && !input) release();
  });
  return { show };
}
