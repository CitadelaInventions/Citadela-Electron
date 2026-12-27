export function installWorkspaceMotion(workspace, controls) {
  const stage = workspace.querySelector('.stage');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const buttons = [...controls.querySelectorAll('button')];
  let viewAnimation;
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
      if (stage.dataset.view === next || reduced.matches) return;
      viewAnimation?.cancel();
      viewAnimation = stage.animate([{ opacity: .48 }, { opacity: 1 }],
        { duration: 220, easing: 'cubic-bezier(.2,.8,.2,1)' });
    },
  };
}
