import { motionEnabled } from './interfaceMotion.js';

export function installWorkspaceMotion(workspace, controls) {
  const stage = workspace.querySelector('.stage');
  const buttons = [...controls.querySelectorAll('button')];
  let closed;
  try { closed = new Set(JSON.parse(localStorage.getItem('citadela-closed-panels') || '[]')); }
  catch { closed = new Set(); }

  function apply(view) {
    const modular = view === 'preview' || view === 'schematic';
    workspace.toggleAttribute('data-modular', modular);
    controls.inert = !modular;
    for (const button of buttons) {
      const id = button.getAttribute('aria-controls');
      const panel = document.getElementById(id);
      const hidden = closed.has(id);
      button.setAttribute('aria-pressed', String(!hidden));
      panel.toggleAttribute('data-collapsed', modular && hidden);
      panel.inert = modular && hidden;
    }
  }

  for (const button of buttons) button.addEventListener('click', () => {
    const id = button.getAttribute('aria-controls');
    if (!closed.delete(id)) closed.add(id);
    try { localStorage.setItem('citadela-closed-panels', JSON.stringify([...closed])); } catch {}
    apply(stage.dataset.view);
  });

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
