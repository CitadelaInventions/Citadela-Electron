import { motionEnabled } from './interfaceMotion.js';

const icons = {
  solo: '<path d="M5 10V7a7 7 0 0 1 14 0v3M4 10h16v11H4zM12 14v3"/>',
  chat: '<path d="M3 5h18v12H9l-5 4v-4H3zM7 10h10m-10 3h7"/>',
};

export function installWorkflowTabMenu({ actions, choose }) {
  const strip = document.querySelector('.view-tabs-group');
  const menu = document.createElement('div');
  menu.className = 'workflow-tab-menu';
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', 'Workflow tab actions');
  menu.hidden = true;
  document.body.append(menu);
  let anchor, shown, closing;
  function position() {
    if (!shown || !anchor?.isConnected) return;
    const box = anchor.getBoundingClientRect();
    const left = Math.max(8, Math.min(box.left, innerWidth - menu.offsetWidth - 8));
    menu.style.left = `${left}px`;
    menu.style.top = `${box.bottom + 5}px`;
    menu.style.transformOrigin = `${Math.max(14, box.left + box.width / 2 - left)}px top`;
  }
  function dismiss(focus = false) {
    if (!shown) return;
    shown = false;
    if (focus) anchor?.focus({ preventScroll: true });
    menu.classList.remove('is-open');
    menu.inert = true;
    clearTimeout(closing);
    if (motionEnabled()) closing = setTimeout(() => { if (!shown) menu.hidden = true; }, 135);
    else menu.hidden = true;
  }
  function open(event, keyboard = false) {
    const tab = event.target.closest('.view-tab[aria-selected="true"]');
    if (!tab || !strip.contains(tab)) return;
    const choices = actions();
    if (!choices.length) return;
    event.preventDefault();
    clearTimeout(closing);
    anchor = tab; shown = true;
    menu.replaceChildren(...choices.map(({ id, type, label, disabled }) => {
      const button = document.createElement('button');
      button.type = 'button'; button.dataset.workflowAction = id;
      button.setAttribute('role', 'menuitem'); button.setAttribute('aria-disabled', String(Boolean(disabled)));
      button.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">${icons[type]}</svg><span></span>`;
      button.querySelector('span').textContent = label;
      return button;
    }));
    menu.inert = false; menu.hidden = false;
    position();
    requestAnimationFrame(() => { if (shown) { position(); menu.classList.add('is-open'); if (keyboard) menu.firstElementChild.focus(); } });
  }
  strip.addEventListener('contextmenu', open);
  strip.addEventListener('keydown', (event) => {
    if (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10') open(event, true);
  });
  menu.addEventListener('click', (event) => {
    const button = event.target.closest('[data-workflow-action]');
    if (!button || button.getAttribute('aria-disabled') === 'true') return;
    dismiss(true); void choose(button.dataset.workflowAction);
  });
  window.addEventListener('pointerdown', (event) => { if (shown && !menu.contains(event.target)) dismiss(); }, true);
  window.addEventListener('keydown', (event) => {
    if (!shown) return;
    if (event.key === 'Escape') { event.preventDefault(); dismiss(true); }
    if (!menu.contains(event.target) || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
    const buttons = [...menu.children];
    event.preventDefault();
    buttons[(buttons.indexOf(event.target) + (event.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length]?.focus();
  });
  window.addEventListener('resize', position);
  window.addEventListener('scroll', position, true);
  strip.addEventListener('transitionrun', position);
  strip.addEventListener('transitionend', position);
  return { dismiss };
}
