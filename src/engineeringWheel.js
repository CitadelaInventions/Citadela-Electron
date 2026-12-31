import { motionEnabled } from './interfaceMotion.js';

const tools = [
  ['face', 'Push/Pull', 'M12 19V5m-5 5 5-5 5 5M5 19h14', true],
  ['pad', 'Add pad', 'M4 13h16v7H4zm5 0V7h6v6m-3-7V3', true],
  ['pocket', 'Cut pocket', 'M4 10v10h16V10m-8-7v12m-4-4 4 4 4-4', true],
  ['fillet', 'Round edge', 'M4 19h16V4M4 19v-5A10 10 0 0 1 14 4h6'],
  ['chamfer', 'Bevel edge', 'M4 19h16V4M4 19v-7l8-8h8'],
  ['move', 'Move body', 'M12 3v18M3 12h18M9 6l3-3 3 3M6 9l-3 3 3 3m3 3 3 3 3-3m3-9 3 3-3 3'],
  ['rotate', 'Rotate body', 'M20 11a8 8 0 1 0-3 7m3-14v7h-7'],
  ['align', 'Face view', 'M4 8V4h4m8 0h4v4m0 8v4h-4m-8 0H4v-4m4-4h8m-4-4v8', true],
];

const svg = (tag, properties = {}) => {
  const element = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(properties)) element.setAttribute(key, value);
  return element;
};
const polar = (radius, angle) => [150 + radius * Math.cos(angle), 150 + radius * Math.sin(angle)];
const wedge = (start, end) => [
  'M', ...polar(141, start), 'A 141 141 0 0 1', ...polar(141, end),
  'L', ...polar(43, end), 'A 43 43 0 0 0', ...polar(43, start), 'Z',
].join(' ');

export function createEngineeringWheel(stage, choose, dismiss) {
  return createToolWheel(stage, { label: 'Face tools', entries: tools, choose, dismiss });
}

export function createToolWheel(stage, { label, entries, choose, dismiss, boundsTarget = stage, enabled = () => true }) {
  const menu = document.createElement('div');
  menu.className = 'engineering-wheel';
  menu.hidden = true;
  const ring = svg('svg', { viewBox: '0 0 300 300', role: 'menu', 'aria-label': label });
  const arc = 2 * Math.PI / entries.length;
  const items = entries.map(([tool, title, icon, planar], index) => {
    const angle = -Math.PI / 2 + index * arc;
    const [x, y] = polar(102, angle);
    const button = svg('g', { role: 'menuitem', tabindex: '-1', 'aria-label': title, 'data-face-tool': tool });
    const caption = svg('text', { x, y: y + 20 });
    button.style.setProperty('--wheel-order', index);
    caption.textContent = title;
    button.append(svg('path', { class: 'engineering-wedge', d: wedge(angle - arc / 2 + .015, angle + arc / 2 - .015) }),
      svg('path', { class: 'engineering-wheel-icon', d: icon, transform: 'translate(' + (x - 11) + ' ' + (y - 11) + ') scale(.92)' }), caption);
    button.addEventListener('click', () => { if (button.getAttribute('aria-disabled') !== 'true') choose(tool); });
    ring.append(button);
    return { button, planar, tool };
  });
  const center = svg('g', { role: 'menuitem', tabindex: '-1', 'aria-label': 'Close ' + label.toLowerCase() });
  center.append(svg('circle', { cx: 150, cy: 150, r: 36 }), svg('path', { d: 'M144 144l12 12m0-12-12 12' }));
  center.addEventListener('click', dismiss);
  ring.append(center);
  ring.addEventListener('keydown', (event) => {
    const available = [...items.map(({ button }) => button).filter((button) => button.getAttribute('aria-disabled') === 'false'), center];
    if (event.key === 'Enter' || event.key === ' ') event.target.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    else if (event.key === 'Escape') dismiss();
    else if (['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown'].includes(event.key)) {
      const step = ['ArrowLeft', 'ArrowUp'].includes(event.key) ? -1 : 1;
      available[(available.indexOf(document.activeElement) + step + available.length) % available.length].focus();
    } else return;
    event.preventDefault();
    event.stopPropagation();
  });
  menu.append(ring);
  stage.append(menu);
  let closing;
  return {
    element: menu,
    close() {
      if (menu.hidden || menu.inert) return;
      menu.inert = true;
      menu.classList.remove('is-opening');
      if (!motionEnabled()) { menu.hidden = true; return; }
      menu.classList.add('is-closing');
      closing = setTimeout(() => { if (menu.inert) menu.hidden = true; }, 135);
    },
    open(clientX, clientY, flat) {
      const rect = boundsTarget.getBoundingClientRect(), parent = stage.getBoundingClientRect();
      const size = Math.min(310, rect.width - 16, rect.height - 16);
      if (size < 120) return false;
      const radius = size / 2;
      menu.style.width = size + 'px';
      menu.style.left = rect.x - parent.x + Math.max(radius + 8, Math.min(rect.width - radius - 8, clientX - rect.x)) + 'px';
      menu.style.top = rect.y - parent.y + Math.max(radius + 8, Math.min(rect.height - radius - 8, clientY - rect.y)) + 'px';
      for (const { button, planar, tool } of items) button.setAttribute('aria-disabled', String(Boolean(planar && !flat || !enabled(tool))));
      clearTimeout(closing);
      menu.classList.remove('is-opening', 'is-closing');
      menu.inert = false;
      menu.hidden = false;
      if (motionEnabled()) {
        void ring.getBoundingClientRect();
        menu.classList.add('is-opening');
      }
      center.focus({ preventScroll: true, focusVisible: false });
      return true;
    },
  };
}
