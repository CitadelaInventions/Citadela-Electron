const STORAGE = 'citadela-workspace-colors';
const groups = [
  ['PCB Designer', 'pcb', [
    ['background', 'Visualizer background', '#eaf5f3'], ['mask', 'Solder mask', '#157b78'],
    ['copper', 'Copper and pads', '#c98b54'], ['silk', 'Silkscreen', '#f9fcfb'],
    ['rats', 'Ratsnest', '#cf9163'], ['grid', 'Grid', '#94bbb1'],
    ['substrate', 'Bare FR-4', '#bda06a'], ['isolation', 'Isolation', '#ffcd73'],
    ['outline', 'Board outline', '#16828b'],
  ]],
  ['Simulation Colors', 'sim', [
    ['background', 'Visualizer background', '#eaf4f5'], ['board', 'Board', '#e7f2f1'],
    ['rim', 'Board edge', '#9fc8cd'], ['grid', 'Grid', '#548c96'], ['wire', 'Wire copper', '#d99758'],
    ['neutral', 'Neutral flow', '#6bf5ff'], ['positive', 'Positive potential', '#ffa333'],
    ['negative', 'Negative potential', '#d175ff'], ['discharge', 'Discharge flow', '#4db8ff'],
  ]],
  ['Schematic Colors', 'schematic', [
    ['background', 'Visualizer background', '#eef7f6'], ['board', 'Board', '#ffffff'],
    ['grid', 'Grid', '#315167'], ['wire', 'Wires', '#a86d3f'], ['live', 'Energized wires', '#c88752'],
    ['symbol', 'Symbols', '#1d343b'], ['accent', 'Symbol accents', '#176e78'],
    ['label', 'Labels', '#25484f'], ['pin', 'Pins', '#24969b'], ['selection', 'Selection', '#176e78'],
  ]],
  ['IDE Colors', 'ide', [
    ['background', 'Workspace background', '#eaf5f3'], ['surface', 'Panels and toolbar', '#fbfefd'],
    ['editor', 'Editor background', '#f6fbfa'], ['text', 'Editor text', '#1d3c43'],
    ['accent', 'Accent and selection', '#16838a'], ['keyword', 'Keywords and directives', '#67509e'],
    ['string', 'Strings and characters', '#3a704a'], ['number', 'Numbers and constants', '#925829'],
    ['function', 'Functions and types', '#146774'], ['comment', 'Comments', '#607a79'],
    ['console', 'Console background', '#eff7f5'], ['console-text', 'Console text', '#235356'],
  ]],
];
const readouts = new Map(groups.flatMap(([, group, entries]) =>
  entries.map(([key, , fallback]) => [`${group}-${key}`, fallback])));
const colors = new Map();
const rgb = new Map();

export function workspaceColor(key, fallback) {
  return colors.get(key) ?? fallback;
}

export function workspaceRgb(key, fallback) {
  return rgb.get(key) ?? fallback;
}

export function installAppearance(update) {
  const modal = document.getElementById('workspaceOptions');
  const tabs = modal.querySelector('[role=tablist]');
  const panels = document.getElementById('workspaceColorPanels');
  const inputs = new Map();
  const rootStyle = document.documentElement.style;
  function chooseTab(tab) {
    for (const item of tabs.children) {
      const selected = item === tab;
      item.setAttribute('aria-selected', String(selected));
      document.getElementById(item.getAttribute('aria-controls')).hidden = !selected;
    }
  }

  function apply(key, hex) {
    if (/^#[0-9a-f]{6}$/i.test(hex ?? '')) {
      colors.set(key, hex);
      rgb.set(key, hex.slice(1).match(/.{2}/g).map((part) => parseInt(part, 16) / 255));
      rootStyle.setProperty(`--view-${key}`, hex);
    } else {
      colors.delete(key);
      rgb.delete(key);
      rootStyle.removeProperty(`--view-${key}`);
    }
    inputs.get(key).value = workspaceColor(key, readouts.get(key));
  }

  function save() {
    try { localStorage.setItem(STORAGE, JSON.stringify(Object.fromEntries(colors))); } catch { /* use session colors */ }
    update();
  }

  function read() {
    let stored;
    try { stored = JSON.parse(localStorage.getItem(STORAGE)); } catch { /* use defaults */ }
    for (const key of readouts.keys()) apply(key, stored?.[key]);
    update();
  }

  for (const [title, group, entries] of groups) {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.id = `workspace-colors-${group}`;
    tab.textContent = title;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', `workspace-colors-${group}-panel`);
    tabs.append(tab);
    const panel = document.createElement('section');
    panel.id = `workspace-colors-${group}-panel`;
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', tab.id);
    panels.append(panel);
    for (const [name, label] of entries) {
      const key = `${group}-${name}`;
      const field = document.createElement('label');
      field.textContent = label;
      const input = document.createElement('input');
      input.type = 'color';
      inputs.set(key, input);
      input.addEventListener('input', () => { apply(key, input.value); save(); });
      field.append(input);
      panel.append(field);
    }
    const reset = document.createElement('button');
    reset.className = 'pcb-tool';
    reset.type = 'button';
    reset.textContent = 'Reset these colors';
    reset.addEventListener('click', () => {
      for (const [name] of entries) apply(`${group}-${name}`, null);
      save();
    });
    panel.append(reset);
    tab.addEventListener('click', () => chooseTab(tab));
  }
  if (!document.body.classList.contains('popout-preview')) {
    for (const [kind, title] of [['Updates', 'Updates'], ['Sender', 'Sender Options'], ['Macro', 'Macro Editing']]) {
      const tab = document.createElement('button');
      tab.type = 'button';
      tab.id = `workspace${kind}Tab`;
      tab.textContent = title;
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-controls', `workspace${kind}Panel`);
      tabs.append(tab);
      tab.addEventListener('click', () => chooseTab(tab));
    }
  }
  tabs.firstElementChild.click();
  read();
  window.addEventListener('storage', (event) => { if (event.key === STORAGE) read(); });
  document.getElementById('openWorkspaceOptions').addEventListener('click', () => modal.showModal());
}
