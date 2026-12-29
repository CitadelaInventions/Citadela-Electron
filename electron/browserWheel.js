const veil = document.querySelector('.veil'), wheel = document.querySelector('.wheel');
const center = wheel.querySelector('.center'), output = wheel.querySelector('output');
const icons = {
  copy: 'M8 8h12v12H8zM16 8V4H4v12h4',
  planning: 'M3 4h7v6H3zm11 10h7v6h-7zM10 7h3v10h1',
  ide: 'm8 7-5 5 5 5m8-10 5 5-5 5m-3-13-2 16',
  designer: 'm3 17 13-13 4 4L7 21H3zm8-8 4 4',
  plotter: 'm4 16 12-12 4 4L8 20H4zm9-9 4 4M3 22h18',
  pcb: 'M4 4h16v16H4zm3 4h3l4 4h3m-10 4h3l2-2',
  project: 'M3 6h7l2 3h9v11H3z',
  documentation: 'M5 3h10l4 4v14H5zM15 3v5h4M8 11h8m-8 4h8m-8 3h5',
  cut: 'm7 7 11 11M7 17 18 6M8 5a2 2 0 1 1-4 0 2 2 0 1 1 4 0zm0 14a2 2 0 1 1-4 0 2 2 0 1 1 4 0z',
  paste: 'M7 6H5v15h14V6h-2M9 3h6v5H9zm0 10h6m-6 4h6',
  select: 'M4 8V4h4m8 0h4v4m0 8v4h-4m-8 0H4v-4m2-4h12',
  back: 'm11 5-7 7 7 7M4 12h16', forward: 'm13 5 7 7-7 7m7-7H4',
  reload: 'M19 11a7 7 0 1 0-1 6m1-12v6h-6',
  undo: 'M9 5 4 10l5 5M4 10h10a5 5 0 0 1 0 10', redo: 'm15 5 5 5-5 5m5-5H10a5 5 0 0 0 0 10',
  'open-link': 'M12 5h7v7m0-7-9 9m7-1v6H5V7h6', 'open-page': 'M4 5h12v12H4zm4 15h12V8',
};
let state, busy = false;
function position() {
  if (!state) return;
  const scale = Math.min(1, innerWidth / 345, innerHeight / 276);
  const insetX = 162 * scale, insetY = 128 * scale;
  wheel.style.left = `${Math.max(insetX, Math.min(innerWidth - insetX, state.x))}px`;
  wheel.style.top = `${Math.max(insetY, Math.min(innerHeight - insetY, state.y))}px`;
  wheel.style.setProperty('--scale', scale);
}
window.browserWheel.onShow((menu) => {
  state = menu;
  busy = false;
  wheel.removeAttribute('aria-busy');
  veil.hidden = false;
  veil.className = 'veil';
  document.body.dataset.motion = menu.motion ? 'full' : 'reduced';
  output.hidden = true;
  wheel.querySelectorAll('button').forEach((button) => button.remove());
  center.querySelector('span').textContent = menu.kind === 'image' ? 'Image' : menu.kind === 'page' ? 'Browser' : `${menu.length.toLocaleString()} chars`;
  center.querySelector('strong').textContent = menu.kind === 'page' ? 'Actions' : 'Use in…';
  menu.choices.forEach(([action, label, disabled], index) => {
    const angle = -Math.PI / 2 + index * 2 * Math.PI / menu.choices.length;
    const button = document.createElement('button');
    button.type = 'button'; button.dataset.action = action;
    button.disabled = Boolean(disabled);
    button.style.setProperty('--x', `${Math.cos(angle) * 112}px`);
    button.style.setProperty('--y', `${Math.sin(angle) * 91}px`);
    button.style.setProperty('--delay', `${index * 12}ms`);
    button.setAttribute('role', 'menuitem');
    button.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24"><path/></svg><span></span>';
    button.querySelector('path').setAttribute('d', icons[action] || icons.copy);
    button.querySelector('span').textContent = label;
    wheel.append(button);
  });
  position();
  void veil.offsetWidth;
  veil.classList.add('open');
  wheel.focus({ preventScroll: true });
});
window.browserWheel.onDismiss(() => {
  veil.classList.remove('open');
  state = undefined;
});
async function select(action) {
  if (!state || (busy && action !== 'cancel')) return;
  const token = state.token;
  output.hidden = true;
  if (state.kind !== 'page' && !['copy', 'cancel'].includes(action)) {
    busy = true;
    wheel.setAttribute('aria-busy', 'true');
    center.querySelector('strong').textContent = 'Sending…';
  }
  try { await window.browserWheel.select(token, action); }
  catch (error) {
    if (state?.token !== token) return;
    output.textContent = error.message.replace(/^Error invoking remote method .*?: Error: /, '');
    output.hidden = false;
  } finally {
    if (state?.token === token && action !== 'cancel') {
      busy = false;
      wheel.removeAttribute('aria-busy');
      center.querySelector('strong').textContent = state.kind === 'page' ? 'Actions' : 'Use in…';
    }
  }
}
addEventListener('resize', position);
addEventListener('contextmenu', (event) => event.preventDefault());
veil.addEventListener('click', (event) => {
  if (event.target === veil) void select('cancel');
  else {
    const action = event.target.closest('button')?.dataset.action;
    if (action) void select(action);
  }
});
addEventListener('keydown', (event) => {
  if (event.key === 'Escape') { event.preventDefault(); void select('cancel'); return; }
  if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return;
  const buttons = [...wheel.querySelectorAll('button:not(:disabled)')];
  if (!buttons.length) return;
  event.preventDefault();
  const index = buttons.indexOf(document.activeElement);
  const offset = ['ArrowUp', 'ArrowLeft'].includes(event.key) ? -1 : 1;
  buttons[index < 0 ? 0 : (index + offset + buttons.length) % buttons.length].focus();
});
