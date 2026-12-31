const from = (id) => `#${id}`;
const action = (id, label) => ({ selector: from(id), label });
const inPane = (pane, selector, label) => ({ selector: `#${pane}Viewport ${selector}`, label });

const controls = {
  planning: [inPane('planning', '.planning-toolbar [data-plan="add-task"]'), inPane('planning', '.planning-toolbar [data-plan="connect"]'),
    action('planningWorkflowButton', 'Citadela Workflow'), inPane('planning', '[data-plan="fit"]', 'Fit board')],
  documentation: [inPane('documentation', '[data-doc="add"]'), inPane('documentation', '[data-doc="ai"]'),
    inPane('documentation', '[data-doc="export"]')],
  preview: [action('inspectElectrons', 'Inspect electrons'), action('resetView', 'Fit circuit')],
  ide: [action('ideBoard', 'Board'), action('idePort', 'Board port'), action('ideCompile'),
    action('ideUpload'), action('ideFlashPython')],
  designer: [action('cncDesignPreview'), action('cncDesignPcbPreview'), action('cncDesignExport')],
  cnc: [action('cncMachinePort', 'Serial port'), action('cncConnect'), action('cncRunStart'),
    action('cncRunPause'), action('cncRunResume'), action('cncRunStop'), action('cncHome', 'Home')],
  plotter: [inPane('plotter', '[data-plot="pen"]'), inPane('plotter', '[data-plot="schematic"]'),
    inPane('plotter', '[data-plot="preview"]')],
  optical: [action('opticalCameraToggle'), action('opticalDetectEdges', 'Detect board'),
    action('opticalAcceptEdges', 'Use outline'), action('opticalStart', 'Inspect'), action('opticalStop', 'Stop')],
  mechanical: [inPane('mechanical', '[data-action="add"]'), inPane('mechanical', '[data-action="mesh"]'),
    inPane('mechanical', '[data-action="remove"]'), inPane('mechanical', '[data-action="send"]', 'Send gears to CNC'),
    inPane('mechanical', '[data-action="send-model"]', 'Send gears to 3D')],
  engineering: [inPane('engineering', '[data-eng="draw"]'), inPane('engineering', '[data-eng="extrude"]'),
    inPane('engineering', '[data-eng="face"]'), inPane('engineering', '[data-eng="save"]')],
  model: [inPane('model', '[data-model="catalog"]', 'Shape catalog'), inPane('model', '[data-model="import"]', 'Import model'),
    inPane('model', '[data-model="translate"]'), inPane('model', '[data-model="scale"]'),
    inPane('model', '[data-model="rotate"]'), inPane('model', '[data-model="export"]')],
  assembly: [inPane('assembly', '[data-assembly="import"]', 'Import parts'),
    inPane('assembly', '[data-assembly="hardware"]', 'Fasteners'),
    inPane('assembly', '[data-assembly="run"]'), inPane('assembly', '[data-assembly="reset"]'),
    inPane('assembly', '[data-assembly="fit"]', 'Fit assembly')],
  aero: [inPane('aero', '[data-wind]'), inPane('aero', '[name="tracers"]', 'Particles')],
  liquidity: [inPane('liquidity', '[data-lab=pause]'), inPane('liquidity', '[data-lab=reset]'), inPane('liquidity', '[data-lab=fit]')],
  heat: [inPane('heat', '[data-lab=pause]'), inPane('heat', '[data-lab=reset]'), inPane('heat', '[data-lab=fit]')],
  project: [inPane('project', '[data-project="open"]'), inPane('project', '[data-project="save"]'),
    inPane('project', '[data-project="attach"]')],
};
const labels = { planning: 'Planning', documentation: 'Documentation', preview: 'Physics', ide: 'IDE', designer: 'CNC Designer', cnc: 'CNC', plotter: 'Plotter', optical: 'Optical',
  mechanical: 'Mechanical', engineering: 'Engineering', model: '3D Modeling', assembly: '3D Assembly Core', aero: 'Aerodynamics', liquidity: 'Liquidity', heat: 'Heat dissipation', project: 'Project' };

export function createContextToolbar(bar, circuit) {
  const observers = [];
  function show(view) {
    observers.splice(0).forEach((observer) => observer.disconnect());
    const schematic = view === 'schematic' || view === 'pcb';
    circuit.hidden = !schematic;
    bar.replaceChildren();
    bar.hidden = schematic || !controls[view]?.length;
    if (bar.hidden) return;
    bar.setAttribute('aria-label', `${labels[view]} actions`);
    for (const { selector, label } of controls[view]) {
      const source = document.querySelector(selector);
      if (!source) continue;
      const uid = selector.replace(/[^\w-]/g, '-');
      const button = source instanceof HTMLButtonElement;
      const type = button ? 'button' : source instanceof HTMLSelectElement ? 'select' : 'input';
      const proxy = document.createElement(type);
      const wrapper = button ? proxy : document.createElement('label');
      const caption = document.createElement('span');
      proxy.dataset.contextControl = source.id || uid;
      proxy.className = button ? 'top-action context-command' : 'context-field';
      if (button) {
        proxy.type = 'button';
        proxy.classList.toggle('context-primary', source.classList.contains('pcb-route-tool'));
        proxy.classList.toggle('context-stop', source.classList.contains('cnc-stop'));
        proxy.addEventListener('click', () => { if (!source.disabled && !source.hidden) source.click(); });
      } else {
        caption.textContent = label;
        wrapper.className = 'context-field-label';
        wrapper.append(caption, proxy);
        if (type === 'input') {
          proxy.type = source.type;
          for (const key of ['min', 'max', 'step']) proxy[key] = source[key];
        }
        proxy.addEventListener(type === 'input' ? 'input' : 'change', () => {
          source.value = proxy.value;
          source.dispatchEvent(new Event(type === 'input' ? 'input' : 'change', { bubbles: true }));
          if (type === 'input') caption.textContent = `${label} ${Number(proxy.value).toLocaleString()}`;
        });
      }
      function sync() {
        const name = label || source.textContent.trim();
        proxy.setAttribute('aria-label', `${labels[view]} toolbar · ${name}`);
        proxy.title = source.title || name;
        wrapper.hidden = source.hidden || (!button && source.parentElement.hidden);
        proxy.disabled = source.disabled;
        if (button) {
          proxy.textContent = name;
          const pressed = source.getAttribute('aria-pressed');
          if (pressed !== null) proxy.setAttribute('aria-pressed', pressed);
        } else if (type === 'select') {
          if (proxy.innerHTML !== source.innerHTML) proxy.replaceChildren(...[...source.children].map((node) => node.cloneNode(true)));
          proxy.value = source.value;
        } else {
          proxy.value = source.value;
          caption.textContent = `${label} ${Number(proxy.value).toLocaleString()}`;
        }
      }
      const observer = new MutationObserver(sync);
      observer.observe(source, { attributes: true, childList: true, subtree: true, characterData: true });
      if (!button) observer.observe(source.parentElement, { attributes: true, attributeFilter: ['hidden'] });
      observers.push(observer, { disconnect() { source.removeEventListener('change', sync); source.removeEventListener('input', sync); } });
      source.addEventListener('change', sync);
      source.addEventListener('input', sync);
      proxy.addEventListener('focus', sync);
      sync(); bar.append(wrapper);
    }
  }
  return { show };
}
