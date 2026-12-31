import { createToolWheel } from './engineeringWheel.js';

const back = ['back', 'Back', 'M19 12H5l5-5m-5 5 5 5'];
const move = 'M12 3v18M3 12h18M9 6l3-3 3 3m-6 12 3 3 3-3M6 9l-3 3 3 3m12-6 3 3-3 3';
const link = 'M10 8l2-2a4 4 0 0 1 6 6l-2 2m-2 2-2 2a4 4 0 0 1-6-6l2-2m1 5 6-6';
const view = 'M3 12s3-6 9-6 9 6 9 6-3 6-9 6-9-6-9-6zm9-3a3 3 0 1 0 0 6 3 3 0 0 0 0-6';
const copy = 'M9 8h10v12H9zM15 5H5v12';
const pages = {
  main: ['Assembly tools', [
    ['translate', 'Move', move], ['rotate', 'Rotate', 'M19 11a7 7 0 1 0-2 6m2-11v5h-5'],
    ['connect', 'Join parts', link], ['edit', 'Edit parts', copy],
    ['anchor', 'Anchor / release', 'M12 7v14M8 11h8M3 15v2l4 4h10l4-4v-2M12 3a2 2 0 1 0 0 4 2 2 0 1 0 0-4'],
    ['transparent', 'Make transparent', view], ['fit', 'Fit assembly', 'M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5'],
    ['run', 'Run / pause', 'M7 5l8 7-8 7zM18 5v14'],
  ]],
  connect: ['Join parts', [
    ['shaft', 'Couple shaft', link], ['glue', 'Glue', 'M12 3C10 8 6 11 6 15a6 6 0 0 0 12 0c0-4-4-7-6-12z'],
    ['weld', 'Weld', 'M13 3 5 14h6l-1 7 9-11h-6z'], ['hinge', 'Hinge', 'M4 6h7v12H4zm9 0h7v12h-7zM12 4v16'],
    ['detach', 'Remove joints', 'M3 12h7m4 0h7M12 4v4m0 8v4M5 5l3 3m8 8 3 3'],
    ['fasten', 'Fasten', 'M8 3h8v4H8zm2 4v12l2 2 2-2V7m-4 4 4 2m-4 1 4 2'],
    ['bores', 'Show bores', view], back,
  ]],
  actuator: ['Actuator tools', [
    ['shaft', 'Couple shaft', link], ['pivot', 'Couple at pivot', 'M12 3v5m0 8v5M3 12h5m8 0h5m-9-4a4 4 0 1 0 0 8 4 4 0 0 0 0-8'],
    ['shaft-view', 'Show shaft', view],
    ['fit-part', 'Fit part', 'M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5'],
    ['detach', 'Remove joints', 'M3 12h7m4 0h7m-9-8v4m0 8v4'],
    ['main', 'Assembly tools', move],
  ]],
  edit: ['Edit parts', [
    ['duplicate', 'Duplicate', 'M9 8h10v12H9zM15 5H5v12m9-6v6m-3-3h6'], ['copy', 'Copy', copy],
    ['paste', 'Paste', 'M6 6h12v15H6zm3-3h6v5H9z'], ['delete', 'Delete', 'M5 7h14m-12 0 1 13h8l1-13M9 7V4h6v3'],
    ['undo', 'Undo', 'M9 5 4 10l5 5M4 10h10a5 5 0 0 1 0 10'], ['redo', 'Redo', 'm15 5 5 5-5 5m5-5H10a5 5 0 0 0 0 10'], back,
  ]],
};
export function installAssemblyWheel(stage, canvas, run, enabled) {
  let active, x, y;
  const wheels = new Map();
  function close(focus = false) {
    if (active) wheels.get(active).close();
    active = null;
    if (focus) canvas.focus({ preventScroll: true });
  }
  function open(page) {
    close();
    if (wheels.get(page).open(x, y)) active = page;
  }
  function choose(action) {
    if (action === 'back') open('main');
    else if (wheels.has(action)) open(action);
    else { close(true); run(action); }
  }
  for (const [page, [label, entries]] of Object.entries(pages)) {
    wheels.set(page, createToolWheel(stage, { label, entries, choose, dismiss: () => close(true), boundsTarget: canvas, enabled }));
  }
  stage.addEventListener('pointerdown', (event) => {
    if (active && !event.target.closest('.engineering-wheel')) close();
  }, true);
  return {
    open(event, page = 'main') {
      const bounds = canvas.getBoundingClientRect();
      x = event?.clientX ?? bounds.left + bounds.width / 2;
      y = event?.clientY ?? bounds.top + bounds.height / 2;
      open(page);
    },
    close,
  };
}
