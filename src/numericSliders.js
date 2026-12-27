import { sliderFromTimeScale, timeScaleFromSlider, TIME_SCALE_MAX, TIME_SCALE_MIN } from './timePhysics.js';

const candidates = 'input[type=range], input[type=number][min][max], input[data-slider-min][data-slider-max]';
const valueProperty = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
const decimal = (n) => String(Number(n.toPrecision(10)));
const speedScale = { min: TIME_SCALE_MIN, max: TIME_SCALE_MAX, read: timeScaleFromSlider, write: sliderFromTimeScale };

function nameOf(input) {
  return input.getAttribute('aria-label') || input.labels?.[0]?.textContent.trim().replace(/\s+/g, ' ') ||
    input.title || input.name || 'Value';
}

export function installNumericSliders(root = document.body) {
  const controls = new WeakMap();
  function enhance(input) {
    if (controls.has(input) || input.dataset.numericCompanion !== undefined || input.id === 'cncProgress' || !input.parentNode) return;
    const fromNumber = input.type !== 'range';
    const expression = input.dataset.sliderMin !== undefined;
    const minimum = () => input.dataset.sliderMin ?? input.min ?? '';
    const maximum = () => input.dataset.sliderMax ?? input.max ?? '';
    const scale = input.id === 'timeScale' ? speedScale : null;
    if (fromNumber && (minimum() === '' || maximum() === '' || !Number.isFinite(Number(minimum())) ||
        !Number.isFinite(Number(maximum())) || Number(maximum()) <= Number(minimum()))) return;
    const name = nameOf(input), wrapper = document.createElement('span'), companion = document.createElement('input');
    wrapper.className = 'numeric-slider';
    companion.type = fromNumber ? 'range' : 'number';
    companion.dataset.numericCompanion = '';
    companion.setAttribute('form', 'citadela-numeric-companion');
    companion.setAttribute('aria-label', fromNumber ? `Adjust ${name}` : `Enter ${name} exactly`);
    if (!fromNumber) { companion.inputMode = 'decimal'; companion.title = 'Click to enter an exact value'; }
    else input.title ||= 'Click to enter an exact value';
    if (fromNumber) wrapper.classList.add('numeric-slider-number-first');
    if (expression) wrapper.classList.add('numeric-slider-expression');
    input.before(wrapper);
    wrapper.append(input, companion);

    function sync() {
      const bounds = { min: scale ? String(scale.min) : minimum() || '0', max: scale ? String(scale.max) : maximum() || '100',
        step: scale ? 'any' : input.dataset.sliderStep || input.step || '1', disabled: input.disabled || input.readOnly };
      for (const [key, value] of Object.entries(bounds)) if (companion[key] !== value) companion[key] = value;
      let current = expression && input.value.trim() ? Number(input.value) : input.valueAsNumber;
      if (expression && !Number.isFinite(current)) current = Number(input.dataset.sliderValue);
      const value = Number.isFinite(current) ? decimal(scale ? scale.read(current) : current) : '';
      if (companion.value !== value) companion.value = value;
    }
    function transfer(type) {
      const number = companion.valueAsNumber;
      if (!Number.isFinite(number)) { if (type === 'change') sync(); return; }
      const bounded = Math.min(Number(companion.max), Math.max(Number(companion.min), number));
      input.value = decimal(scale ? scale.write(bounded) : bounded);
      input.dispatchEvent(new Event(type, { bubbles: true }));
    }
    controls.set(input, sync);
    Object.defineProperty(input, 'value', { configurable: true, get() { return valueProperty.get.call(this); },
      set(value) { valueProperty.set.call(this, value); sync(); } });
    input.addEventListener('input', sync);
    input.addEventListener('change', sync);
    companion.addEventListener('input', (event) => { event.stopPropagation(); if (fromNumber) transfer('input'); });
    companion.addEventListener('change', (event) => {
      event.stopPropagation();
      if (!fromNumber) transfer('input');
      transfer('change');
    });
    if (!fromNumber) companion.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); companion.blur(); }
    });
    sync();
  }
  function visit(node) {
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    if (node.matches(candidates)) enhance(node);
    for (const input of node.querySelectorAll(candidates)) enhance(input);
  }
  visit(root);
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === 'attributes') {
        const sync = controls.get(record.target);
        if (sync) sync(); else if (record.target.matches(candidates)) enhance(record.target);
      } else for (const node of record.addedNodes) if (node.isConnected) visit(node);
    }
  });
  observer.observe(root, { subtree: true, childList: true, attributes: true,
    attributeFilter: ['min', 'max', 'step', 'disabled', 'readonly', 'value', 'data-slider-min', 'data-slider-max', 'data-slider-value'] });
}
