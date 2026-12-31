const widthsKey = 'citadela-workspace-sidebar-widths';
const leftPanels = '#workspaceComponents, .planning-sidebar, .engineering-history, .project-area, .workflow-chat > nav, .browser-side, .assembly-browser';
const widthProperty = (side) => `--user-${side}-width`;

export function installWorkspaceSplitters(workspace) {
  const layer = document.createElement('div');
  layer.className = 'workspace-splitters';
  workspace.append(layer);
  let widths = {}, handles = [], hosts = [], drag, frame;
  try { widths = JSON.parse(localStorage.getItem(widthsKey) || '{}') ?? {}; } catch {}

  function store() {
    try { localStorage.setItem(widthsKey, JSON.stringify(widths)); } catch {}
  }

  function limits({ host }) {
    const shared = handles.filter((entry) => entry.host === host && !entry.panel.inert).length > 1;
    const max = Math.min(780, Math.floor(host.clientWidth * (shared ? .37 : .56)), Math.max(0, host.clientWidth - 200));
    return { min: Math.min(155, max), max };
  }

  function currentWidth({ panel }) {
    const style = getComputedStyle(panel);
    return Math.round(panel.getBoundingClientRect().width + parseFloat(style.marginLeft) + parseFloat(style.marginRight));
  }

  function layout() {
    frame = undefined;
    const bounds = layer.getBoundingClientRect();
    for (const entry of handles) {
      const { handle, panel, side } = entry;
      const box = panel.getBoundingClientRect();
      handle.hidden = panel.inert || box.width < 18 || box.height < 30;
      if (handle.hidden) continue;
      const edge = side === 'left' ? box.right + 3 : box.left - 3;
      handle.style.left = `${edge - bounds.left}px`;
      handle.style.top = `${box.top - bounds.top + 10}px`;
      handle.style.height = `${box.height - 20}px`;
      const { min, max } = limits(entry);
      handle.setAttribute('aria-valuemin', min);
      handle.setAttribute('aria-valuemax', max);
      handle.setAttribute('aria-valuenow', currentWidth(entry));
    }
  }

  function schedule() { if (frame === undefined) frame = requestAnimationFrame(layout); }
  function resize(entry) {
    const { host, side, key } = entry, { min, max } = limits(entry);
    const width = widths[key];
    if (Number.isFinite(width)) host.style.setProperty(widthProperty(side), `${Math.max(min, Math.min(max, width))}px`);
    else host.style.removeProperty(widthProperty(side));
  }

  const observer = new ResizeObserver((entries) => {
    if (entries.some(({ target }) => hosts.includes(target))) handles.forEach(resize);
    schedule();
  });
  const transitions = new MutationObserver(() => { handles.forEach(resize); schedule(); });

  function finish() {
    if (!drag) return;
    const { entry, moved } = drag;
    drag = undefined;
    entry.host.removeAttribute('data-resizing-sidebar');
    entry.handle.classList.remove('is-dragging');
    if (moved) store();
    schedule();
  }

  function createHandle(view, { panel, selector, label }) {
    const host = panel.parentElement, side = panel.matches(leftPanels) ? 'left' : 'right';
    const handle = document.createElement('div');
    handle.className = 'workspace-sidebar-splitter';
    handle.tabIndex = 0;
    handle.setAttribute('role', 'separator');
    handle.setAttribute('aria-orientation', 'vertical');
    handle.setAttribute('aria-controls', panel.id);
    handle.setAttribute('aria-label', `Resize ${label}`);
    handle.title = 'Drag to resize. Double-click to reset.';
    const entry = { host, panel, side, handle, key: `${view}/${selector}` };
    const direction = side === 'left' ? 1 : -1;
    function setWidth(width) {
      const { min, max } = limits(entry);
      widths[entry.key] = Math.round(Math.max(min, Math.min(max, width)));
      resize(entry);
      schedule();
    }
    handle.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || drag) return;
      drag = { entry, x: event.clientX, width: currentWidth(entry), moved: false };
      host.setAttribute('data-resizing-sidebar', '');
      handle.classList.add('is-dragging');
      handle.setPointerCapture(event.pointerId);
      event.preventDefault();
    });
    handle.addEventListener('pointermove', (event) => {
      if (drag?.entry !== entry || event.clientX === drag.x && !drag.moved) return;
      drag.moved = true;
      setWidth(drag.width + direction * (event.clientX - drag.x));
    });
    handle.addEventListener('lostpointercapture', finish);
    function reset() { delete widths[entry.key]; store(); resize(entry); schedule(); }
    handle.addEventListener('dblclick', reset);
    handle.addEventListener('keydown', (event) => {
      if (event.key === 'Home') reset();
      else if (['ArrowLeft', 'ArrowRight'].includes(event.key)) {
        setWidth(currentWidth(entry) + (event.key === 'ArrowRight' ? 1 : -1) * direction * (event.shiftKey ? 40 : 10));
        store();
      } else return;
      event.preventDefault();
    });
    return entry;
  }

  return (view, panels) => {
    finish();
    observer.disconnect();
    transitions.disconnect();
    for (const { host, side } of handles) host.style.removeProperty(widthProperty(side));
    handles = panels.filter(({ panel }) => panel.id !== 'ideOutputPane').map((entry) => createHandle(view, entry));
    hosts = [...new Set(handles.map(({ host }) => host))];
    layer.replaceChildren(...handles.map(({ handle }) => handle));
    hosts.forEach((host) => observer.observe(host));
    for (const entry of handles) {
      observer.observe(entry.panel);
      transitions.observe(entry.panel, { attributes: true, attributeFilter: ['data-collapsed'] });
      resize(entry);
    }
    schedule();
  };
}
