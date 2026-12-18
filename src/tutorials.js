import { getComponentDefinition, COMPONENT_LIST } from './componentCatalog.js';
import { analyzeCircuit } from './circuitModel.js';
import { componentBehavior, componentBehaviorReadings } from './componentBehavior.js';
import { createSchematicView } from './schematicView.js';
import { terminalName } from './terminalNames.js';
import { tutorialCircuit } from './tutorialCircuit.js';

const byId = (id) => document.getElementById(id);
function element(tag, text, className) {
  const item = document.createElement(tag);
  if (text) item.textContent = text;
  if (className) item.className = className;
  return item;
}

export function installTutorials(getSelection, getCustomParts) {
  const dialog = byId('tutorialDialog');
  const library = byId('tutorialLibrary'), search = byId('tutorialSearch'), panel = byId('tutorialCircuit');
  const controls = byId('tutorialControls'), readings = byId('tutorialReadings'), pins = byId('tutorialPins');
  const graph = byId('tutorialGraphPath'), run = byId('tutorialRun');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  let view, lesson, selected = 'resistor', state, running = false, timer, history = [], phase = 0;
  const limit = 100;

  function drawReading() {
    if (!lesson || !view || !dialog.open) return;
    const { doc, target } = lesson;
    const result = analyzeCircuit(doc, 1 / 30, state);
    state = result.state;
    view.setAnalysis(result);
    const returnCurrent = Object.values(result.wireCurrents || {}).find((current) => Math.abs(current) > 1e-8) || 0;
    const readout = result.componentReadouts[target.id] || { voltage: 0, current: 0 };
    const values = componentBehaviorReadings(target, readout, { returnCurrent,
      chargingState: Math.abs(readout.current) > 1e-5 ? readout.current * (readout.voltage || 1) > 0 ? 'charging' : 'discharging' : '' });
    const readoutText = values.join(' · ');
    if (readings.textContent !== readoutText) readings.textContent = readoutText;
    const model = getComponentDefinition(target.type).electricalModel ?? target.type;
    const metric = model === 'dc_motor' ? (state.motorSpeeds?.[target.id] || 0)
      : model === 'servo' ? (state.servoAngles?.[target.id] || 0)
        : model === 'ground' ? returnCurrent : (readout.voltage || 0);
    const label = model === 'dc_motor' ? 'Rotor speed' : model === 'servo' ? 'Servo position'
      : model === 'ground' ? 'Return current' : 'Terminal voltage';
    byId('tutorialGraphLabel').textContent = label;
    history.push(metric);
    if (history.length > limit) history.shift();
    const min = Math.min(0, ...history), max = Math.max(.001, ...history);
    graph.setAttribute('d', history.map((value, i) => `${i ? 'L' : 'M'}${i * 300 / (limit - 1)} ${38 - (value - min) * 32 / (max - min)}`).join(' '));
    phase += .065;
    const signals = !reduced.matches && running ? doc.wires.flatMap(({ id }) => {
      const current = result.wireCurrents?.[id] || 0;
      return Math.abs(current) > 1e-7 ? [{ id, offset: Math.sign(current) * phase, pitch: .53, length: 5, color: '#58e1d3' }] : [];
    }) : [];
    view.render(signals);
  }

  function setRunning(value) {
    running = value;
    clearInterval(timer);
    run.textContent = value ? 'Pause' : 'Play';
    run.setAttribute('aria-pressed', String(value));
    if (value) timer = setInterval(drawReading, 33);
    drawReading();
  }
  function fillLibrary() {
    const term = search.value.trim().toLowerCase();
    library.replaceChildren();
    const categories = new Map();
    for (const definition of COMPONENT_LIST) {
      if (!`${definition.label} ${definition.category} ${definition.symbol}`.toLowerCase().includes(term)) continue;
      if (!categories.has(definition.category)) categories.set(definition.category, []);
      categories.get(definition.category).push(definition);
    }
    const custom = getCustomParts().filter(({ name, partNumber }) =>
      `${name} ${partNumber}`.toLowerCase().includes(term)).slice(0, 200);
    if (custom.length) categories.set('Your parts', custom.map(({ id, name }) => ({ type: id, label: name })));
    for (const [category, definitions] of categories) {
      library.append(element('h3', category));
      for (const { type, label } of definitions) {
        const button = element('button', label);
        button.type = 'button';
        button.dataset.lesson = type;
        if (type === selected) button.setAttribute('aria-current', 'true');
        library.append(button);
      }
    }
    if (!categories.size) library.append(element('p', 'No matching tutorials.'));
  }
  function select(type) {
    const custom = getCustomParts().find(({ id }) => id === type);
    const model = custom?.baseType ?? (getComponentDefinition(type) ? type : 'resistor');
    selected = custom?.id ?? model;
    lesson = tutorialCircuit(model, custom?.params);
    state = null;
    history = [];
    phase = 0;
    const definition = getComponentDefinition(model);
    byId('tutorialPartName').textContent = custom?.name ?? definition.label;
    byId('tutorialGuide').textContent = lesson.guide;
    byId('tutorialBehavior').textContent = componentBehavior(model).explanation;
    view ??= createSchematicView(panel);
    view.setDocument(lesson.doc);
    view.canvas.setAttribute('viewBox', '-6.7 -3.2 13.4 7.3');
    controls.replaceChildren();
    for (const { part, key, label, min, max, step } of lesson.controls) {
      const row = element('label', label);
      const input = document.createElement('input');
      if (typeof part.params[key] === 'boolean') {
        input.type = 'checkbox';
        input.checked = part.params[key];
      } else {
        input.type = 'range';
        Object.assign(input, { min, max, step, value: part.params[key] });
      }
      const value = element('output', input.type === 'checkbox' ? '' : input.value);
      input.addEventListener('input', () => {
        part.params[key] = input.type === 'checkbox' ? input.checked : input.valueAsNumber;
        if (input.type !== 'checkbox') value.value = input.value;
        if (key === 'stateOfCharge') state = null;
        drawReading();
      });
      row.append(input, value);
      controls.append(row);
    }
    pins.replaceChildren(...definition.pins.map(({ id }) => element('li', terminalName(model, id))));
    fillLibrary();
    drawReading();
  }
  library.addEventListener('click', (event) => {
    const type = event.target.closest('button')?.dataset.lesson;
    if (type) select(type);
  });
  search.addEventListener('input', fillLibrary);
  run.addEventListener('click', () => setRunning(!running));
  byId('tutorialReset').addEventListener('click', () => select(selected));
  byId('openTutorials').addEventListener('click', () => {
    search.value = '';
    dialog.showModal();
    select(getSelection()?.type || selected);
    setRunning(!reduced.matches);
  });
  dialog.addEventListener('close', () => { clearInterval(timer); running = false; });
}
