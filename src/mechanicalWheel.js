import { createToolWheel } from './engineeringWheel.js';

const back = ['back', 'Back', 'M19 12H5l5-5m-5 5 5 5'];
const up = 'M12 19V5m-5 5 5-5 5 5', down = 'M12 5v14m-5-5 5 5 5-5';
const source = 'M13 3L5 14h6l-1 7 9-11h-7z';
const mesh = 'M4 8h7v8H4zM13 8h7v8h-7zM11 12h2';
const eye = 'M3 12s3-6 9-6 9 6 9 6-3 6-9 6-9-6-9-6zm9-3a3 3 0 1 0 0 6 3 3 0 0 0 0-6';
const pages = {
  main: ['Gear tools', [
    ['drive', 'Run / stop', 'M7 5l8 7-8 7zM18 5v14'], ['source', 'Set drive', source], ['roles', 'Planetary roles', 'M12 12m-3 0a3 3 0 1 1 6 0 3 3 0 1 1-6 0M3 12a9 9 0 1 1 18 0 9 9 0 1 1-18 0'],
    ['floors', 'Floors', 'M12 4 3 9l9 5 9-5zm-9 9 9 5 9-5m-18 4 9 5 9-5'],
    ['add', 'Add gear', 'M12 5v14M5 12h14'], ['mesh', 'Mesh gear', mesh], ['planetary', 'Add planetary', 'M12 12m-3 0a3 3 0 1 1 6 0 3 3 0 1 1-6 0M12 3v3m-7 11 3-2m11 2-3-2'],
    ['edit', 'Gear edits', 'M6 4v16m6-16v16m6-16v16M4 8h4m2 8h4m2-6h4'],
  ]],
  floors: ['Gear floors', [
    ['floor-up', 'Floor up', up], ['move-up', 'Move up', up + 'M5 20h14'],
    ['floor-down', 'Floor down', down], ['move-down', 'Move down', down + 'M5 5h14'],
    ['shaft', 'Link shafts', mesh], ['visibility', 'Visibility', eye], ['floor-heights', 'Drag height', 'M12 5v14m-4-10 4-4 4 4m-8 6 4 4 4-4'], back,
  ]],
  visibility: ['Floor visibility', [
    ['floor-hide', 'Hide floor', eye + 'M4 20 20 4'], ['floor-show', 'Show floor', eye],
    ['floor-isolate', 'Isolate floor', 'M5 5h14v14H5zM9 9h6v6H9z'], ['floor-show-all', 'Show all', 'M3 6h18M3 12h18M3 18h18'], back,
  ]],
  edit: ['Gear edits', [
    ['teeth-more', 'More teeth', 'M12 5v14M5 12h14'], ['teeth-fewer', 'Fewer teeth', 'M5 12h14'],
    ['gear-type', 'Gear type', 'M5 6h14M5 12h14M5 18h14'], ['link', 'Mesh existing', mesh],
    ['orientation', 'Rotate gear', 'M19 11a7 7 0 1 0-2 6m2-11v5h-5'], ['fit', 'Fit train', 'M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5'],
    ['remove', 'Delete', 'M5 7h14m-12 0 1 13h8l1-13M9 7V4h6v3'], back,
  ]],
  orientation: ['Rotate gear', [
    ['axis-y', 'Y shaft', 'M6 4l6 8 6-8m-6 8v8'], ['axis-x', 'X shaft', 'M6 5l12 14M18 5 6 19'], ['axis-z', 'Z shaft', 'M6 5h12L6 19h12'],
    ['axis-flip', 'Flip shaft', 'M4 7h16m-4-4 4 4-4 4M20 17H4m4-4-4 4 4 4'],
    ['phase-plus', 'Turn 15° CW', 'M19 11a7 7 0 1 0-2 6m2-11v5h-5'], ['phase-minus', 'Turn 15° CCW', 'M5 11a7 7 0 1 1 2 6M5 6v5h5'],
    ['right-angle', 'Add miter pair', 'M5 4v15h15m-4-4 4 4-4 4'], back,
  ]],
  roles: ['Planetary roles', [
    ['fixed', 'Fixed member', 'M6 11h12v9H6zm2 0V7a4 4 0 0 1 8 0v4'],
    ['input', 'Input member', source], ['output', 'Output member', 'M4 12h15m-5-5 5 5-5 5'], back,
  ]],
  member: ['Choose planetary member', [
    ['sun', 'Sun', 'M12 12m-5 0a5 5 0 1 1 10 0 5 5 0 1 1-10 0M12 3v4m0 10v4M3 12h4m10 0h4'],
    ['ring', 'Ring', 'M12 12m-8 0a8 8 0 1 1 16 0 8 8 0 1 1-16 0m3 0a5 5 0 1 0 10 0 5 5 0 1 0-10 0'],
    ['carrier', 'Carrier', 'M12 4v8m0 0-7 5m7-5 7 5'], back,
  ]],
};

export function installMechanicalWheel(stage, viewport, execute, allowed) {
  let active, x, y, role;
  const menus = {};
  function close(focus = false) {
    if (!active) return;
    menus[active].close();
    active = undefined;
    if (focus) viewport()?.focus({ preventScroll: true });
  }
  function open(page) {
    close();
    active = page;
    if (!menus[page].open(x, y)) active = undefined;
  }
  function choose(action) {
    if (action === 'back') { open(({ member: 'roles', orientation: 'edit', visibility: 'floors' })[active] ?? 'main'); return; }
    if (active === 'roles') { role = action; open('member'); return; }
    if (active === 'member') { close(true); execute('role', { role, member: action }); return; }
    if (Object.hasOwn(menus, action)) { open(action); return; }
    close(true);
    execute(action);
  }
  // The wheel is positioned using the canvas bounds in either view, with the workbench panel as its coordinate space.
  const boundsTarget = { getBoundingClientRect: () => viewport().getBoundingClientRect() };
  for (const [page, [label, entries]] of Object.entries(pages)) {
    menus[page] = createToolWheel(stage, { label, entries, choose, boundsTarget, enabled: allowed, dismiss: () => close(true) });
  }
  stage.addEventListener('pointerdown', (event) => {
    if (active && !event.target.closest('.engineering-wheel')) close();
  }, true);
  return {
    show(event) {
      const bounds = viewport().getBoundingClientRect();
      x = event?.clientX ?? bounds.left + bounds.width / 2;
      y = event?.clientY ?? bounds.top + bounds.height / 2;
      open('main');
    },
    close,
  };
}
