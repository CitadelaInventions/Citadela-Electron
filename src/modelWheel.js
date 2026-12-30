import { createToolWheel } from './engineeringWheel.js';

const brushItems = [
  ['raise', 'Raise', 'M4 17q4 0 6-7l2-4 2 4q2 7 6 7'],
  ['smooth', 'Smooth', 'M4 16q4-6 8-6t8 6M4 19h16'],
  ['add', 'Add volume', 'M12 5v14M5 12h14'],
  ['carve', 'Carve', 'M5 12h14m-13 6 4-2h4l4 2'],
  ['crease', 'Crease', 'M4 8l8 9 8-9M8 8l4 4 4-4'],
  ['twist', 'Twist', 'M9 3c6 3 6 5 0 9s-6 6 0 9m6-18c-6 3-6 5 0 9s6 6 0 9'],
  ['bend', 'Bend', 'M5 19v-5A9 9 0 0 1 14 5h5m-4-3 4 3-4 3'],
  ['more', 'More morphs', 'M7 12h.1m4.9 0h.1m4.9 0h.1'],
];
const morphItems = [
  ['stretch', 'Stretch', 'M12 3v18m-4-14 4-4 4 4m-8 10 4 4 4-4'],
  ['shear', 'Shear', 'M4 18l5-12h11l-5 12z'],
  ['taper', 'Taper', 'M8 5h8l5 14H3z'],
  ['bulge', 'Bulge', 'M8 4h8m-8 0c-6 6-6 10 0 16m8-16c6 6 6 10 0 16M8 20h8'],
  ['waist', 'Waist', 'M5 4h14M5 20h14M5 4c6 5 6 11 0 16m14-16c-6 5-6 11 0 16'],
  ['ripple', 'Ripple', 'M3 16c3 0 2-8 5-8s2 8 4 8 2-8 4-8 2 8 5 8'],
  ['flatten', 'Flatten', 'M4 16h16M8 8l4 4 4-4m-4 4V4'],
  ['back', 'Sculpt tools', 'M19 12H5l5-5m-5 5 5 5'],
];

export function createModelWheel(stage, focusTarget, choose) {
  let active, x, y;
  function close(restoreFocus = false) {
    active?.close();
    active = undefined;
    if (restoreFocus) focusTarget.focus({ preventScroll: true });
  }
  function select(id) {
    if (id === 'more' || id === 'back') {
      active.close();
      active = id === 'more' ? morph : primary;
      active.open(x, y);
      return;
    }
    close(true);
    choose(id);
  }
  const primary = createToolWheel(stage, { label: 'Sculpt wheel', entries: brushItems, choose: select, dismiss: () => close(true), boundsTarget: focusTarget });
  const morph = createToolWheel(stage, { label: 'Morph functions', entries: morphItems, choose: select, dismiss: () => close(true), boundsTarget: focusTarget });
  return {
    get opened() { return Boolean(active); },
    open(clientX, clientY) {
      close();
      x = clientX; y = clientY;
      if (primary.open(x, y)) active = primary;
    },
    close,
  };
}
