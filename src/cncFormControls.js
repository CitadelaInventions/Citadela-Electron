// Keep native input editing and validation. Some Windows layouts emit a comma
// for the keypad decimal key while Chromium's numeric control expects a dot.
export function installNumericKeyboard(root) {
  for (const input of root.querySelectorAll('input[type="number"]')) input.inputMode = 'decimal';
  root.addEventListener('keydown', (event) => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || input.type !== 'number' || input.disabled || input.readOnly ||
        event.isComposing || event.altKey || event.ctrlKey || event.metaKey ||
        (event.key !== ',' && !(event.code === 'NumpadDecimal' && event.key === 'Decimal'))) return;
    event.preventDefault();
    input.ownerDocument.execCommand('insertText', false, '.');
  });
}

export function addAdvancedValues(form, names) {
  const advanced = document.createElement('details');
  advanced.className = 'cnc-advanced cnc-full';
  const summary = document.createElement('summary');
  summary.textContent = 'Advanced Values';
  const grid = document.createElement('div');
  grid.className = 'cnc-setup';
  for (const name of names) {
    const label = form.elements.namedItem(name)?.closest('label');
    if (label) grid.append(label);
  }
  advanced.append(summary, grid);
  form.querySelector('button[type="submit"]')?.before(advanced);
  if (!advanced.parentNode) form.append(advanced);
  form.addEventListener('invalid', (event) => {
    if (advanced.contains(event.target)) advanced.open = true;
  }, true);
  return advanced;
}
