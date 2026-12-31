import { motionEnabled } from './interfaceMotion.js';
import { installWorkspaceSplitters } from './workspaceSplitters.js';
import './workspacePanels.css';

const components = ['Components', '#workspaceComponents'];
const properties = ['Properties', '#workspaceProperties'];
const circuit = [components, properties];
const panels = {
  preview: circuit, schematic: circuit, pcb: [properties],
  cnc: [['Controls', '#workspaceProperties']], designer: [['Objects & tools', '#workspaceProperties']],
  planning: [['Plan details', '#planningViewport > .planning-sidebar']],
  documentation: [['Properties', '#documentationViewport .doc-properties']],
  ide: [['Board & libraries', '#ideSketchPanel > .ide-sidebar'], ['Output', '#ideOutputPane']],
  engineering: [['Features', '.engineering-history'], ['Properties', '.engineering-inspector']],
  mechanical: [['Gear controls', '#mechanicalViewport > .studio-tools']],
  model: [['Model tools', '#modelViewport > .studio-tools']],
  assembly: [['Assembly browser', '#assemblyViewport > .assembly-browser'], ['Properties', '#assemblyViewport > .assembly-properties']],
  aero: [['Wind tunnel', '#aeroViewport > .studio-tools']],
  liquidity: [['Fluid controls', '#liquidityViewport > .studio-tools']],
  heat: [['Thermal controls', '#heatViewport > .studio-tools']],
  optical: [['Inspection controls', '.optical-layout > .optical-controls']],
  plotter: [['Plotter tools', '.plotter-main > .plotter-tools']],
  project: [['Files', '#projectViewport > .project-area'], ['Collaboration', '#projectViewport > .studio-tools']],
  chat: [['Rooms', '#chatViewport > nav']],
  browser: [['Browser tabs', '#browserViewport > .browser-side', false]],
};
const storage = 'citadela-workspace-panels-v2';
const fileKey = (view, selector) => `${view === 'schematic' ? 'preview' : view}/${selector}`;

export function installWorkspaceMotion(workspace, controls) {
  const stage = workspace.querySelector('.stage');
  const setupSplitters = installWorkspaceSplitters(workspace);
  let saved = {}, current = [], active, pending, serial = 0;
  try {
    saved = JSON.parse(localStorage.getItem(storage) || '{}') ?? {};
    for (const id of JSON.parse(localStorage.getItem('citadela-closed-panels') || '[]')) {
      if (['workspaceComponents', 'workspaceProperties'].includes(id) && saved['preview/#' + id] === undefined) saved['preview/#' + id] = false;
    }
  } catch { saved = {}; }
  function apply(view, refresh = false) {
    active = view;
    const modular = view === 'preview' || view === 'schematic' || view === 'ide' && stage.dataset.ideView === 'simulation';
    const definitions = modular ? circuit : panels[view] ?? [];
    workspace.toggleAttribute('data-modular', modular);
    workspace.toggleAttribute('data-outer-tools', ['pcb', 'cnc', 'designer'].includes(view));
    const next = definitions.map(([label, selector, open = true]) =>
      ({ label, panel: workspace.querySelector(selector), key: fileKey(view, selector), selector, open }));
    pending = next.some(({ panel }) => !panel);
    const ready = next.filter(({ panel }) => panel);
    if (refresh && ready.length === current.length && ready.every(({ panel, key }, index) => panel === current[index].panel && key === current[index].key)) return;
    for (const { panel } of current) if (!ready.some((entry) => entry.panel === panel)) {
      panel.removeAttribute('data-collapsed');
      panel.removeAttribute('data-workspace-panel');
      panel.inert = false;
    }
    current = ready;
    controls.inert = !ready.length;
    workspace.toggleAttribute('data-has-panels', Boolean(ready.length));
    controls.replaceChildren(...ready.map(({ label, panel, key, open }) => {
      if (!panel.id) panel.id = 'workbench-sidebar-' + ++serial;
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'view-inspect';
      button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="14" rx="2"/><path d="M10 5v14"/></svg><span></span>';
      button.querySelector('span').textContent = label;
      button.setAttribute('aria-label', label);
      button.setAttribute('aria-controls', panel.id);
      panel.setAttribute('data-workspace-panel', '');
      function sync(shown) {
        button.setAttribute('aria-pressed', String(shown));
        button.title = (shown ? 'Hide ' : 'Show ') + label;
        panel.toggleAttribute('data-collapsed', !shown);
        panel.inert = !shown;
      }
      sync(saved[key] ?? open);
      button.addEventListener('click', () => {
        const shown = button.getAttribute('aria-pressed') !== 'true';
        saved[key] = shown;
        try { localStorage.setItem(storage, JSON.stringify(saved)); } catch {}
        sync(shown);
      });
      return button;
    }));
    setupSplitters(modular && view === 'ide' ? 'ide-simulation' : view, ready);
  }
  const observer = new MutationObserver((records) => {
    if (pending || active === 'ide' && records.some(({ target, attributeName }) => target === stage && attributeName === 'data-ide-view')) apply(active, true);
  });
  observer.observe(stage, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-ide-view'] });
  apply(stage.dataset.view);
  return {
    changeView(next) {
      apply(next);
      if (stage.dataset.view === next) return;
      stage.classList.remove('citadela-workspace-entry');
      if (motionEnabled()) {
        void stage.offsetWidth;
        stage.classList.add('citadela-workspace-entry');
      }
    },
  };
}
