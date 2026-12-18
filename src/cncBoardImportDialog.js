import { DEFAULT_STOCK } from './cncDesignModel.js';
import { effectiveCutDiameter } from './pcbMilling.js';

const lookup = (id) => document.getElementById(`cncBoardImport${id}`);
const sizeText = (value) => Number(value.toFixed(2));
const svg = 'http://www.w3.org/2000/svg';

export function installCncBoardImport(place, getTool, openBoard) {
  const dialog = lookup('Dialog'), form = lookup('Form'), input = lookup('Files'), fields = lookup('Fields');
  const source = lookup('Source'), layer = lookup('Layer'), mirror = lookup('Mirror'), preview = lookup('Preview');
  const status = lookup('Status'), add = lookup('Add'), thickness = lookup('Thickness'), width = lookup('Width');
  let WorkerClass, worker, board, sources = [], errors = [], request = 0, messageId = 0, editable = false;
  const pending = new Map();
  function work(action, payload, transfer = []) {
    if (!worker) {
      worker = new WorkerClass();
      worker.addEventListener('message', ({ data }) => {
        const job = pending.get(data.id);
        pending.delete(data.id);
        if (data.error) job?.reject(new Error(data.error));
        else job?.resolve(data.result);
      });
      worker.addEventListener('error', () => stopWork('The PCB reader stopped. Choose the files again to retry.'));
    }
    return new Promise((resolve, reject) => {
      const id = ++messageId;
      worker.postMessage({ id, action, ...payload }, transfer);
      pending.set(id, { resolve, reject });
    });
  }
  function stopWork(reason) {
    worker?.terminate();
    worker = null;
    for (const job of pending.values()) job.reject(new Error(reason));
    pending.clear();
  }

  function draw() {
    preview.replaceChildren();
    preview.toggleAttribute('hidden', !board);
    add.disabled = !board;
    if (!board) return;
    const side = board.layers[Number(layer.value)];
    const margin = Math.max(board.width, board.height) * .075;
    preview.setAttribute('viewBox', [-margin, -margin, board.width + 2 * margin, board.height + 2 * margin].join(' '));
    const x = (x) => sizeText(mirror.checked ? board.box.maxX - x : x - board.box.minX);
    const y = (y) => sizeText(board.box.maxY - y);
    function element(tag, attributes) {
      const shape = document.createElementNS(svg, tag);
      for (const [key, value] of Object.entries(attributes)) shape.setAttribute(key, value);
      preview.append(shape);
    }
    function path(paths, name, closed) {
      if (!paths.length) return;
      const d = paths.map((path) => path.map((p, index) => `${index ? 'L' : 'M'}${x(p.x)},${y(p.y)}`).join(' ') + (closed ? ' Z' : '')).join(' ');
      element('path', { d, class: name, 'fill-rule': 'evenodd', 'vector-effect': 'non-scaling-stroke' });
    }
    path(board.outline.closed, 'cam-preview-stock', true);
    path(side?.rings || [], 'cam-preview-copper', true);
    path(board.outline.open, 'cam-preview-edge', false);
    const slots = board.drills.filter(({ path }) => path);
    if (slots.length) path(slots.map(({ path }) => path), 'cam-preview-edge', false);
    if (board.drills.length) {
      const d = board.drills.filter(({ path }) => !path).map((hole) => {
        const px = x(hole.x), py = y(hole.y), r = hole.diameter / 2;
        return `M${px - r},${py}a${r},${r} 0 1 0 ${2 * r},0a${r},${r} 0 1 0 ${-2 * r},0`;
      }).join(' ');
      element('path', { d, class: 'cam-preview-drill' });
    }
    const preface = `${sizeText(board.width)} × ${sizeText(board.height)} mm · ${board.drills.length} drills and slots`;
    const warning = side?.side === 'inner' ? 'Inner copper is imported as reference artwork.' : '';
    status.textContent = [preface, warning, ...board.warnings, ...errors].filter(Boolean).join('\n');
    width.disabled = editable || !side || board.incomplete || ['unknown', 'inner'].includes(side.side);
  }

  async function selectBoard() {
    const token = ++request;
    const index = Number(source.value);
    board = null;
    draw();
    if (!sources[index]) return;
    status.textContent = 'Reading PCB geometry…';
    try {
      const result = await work('preview', { index });
      if (token !== request) return;
      board = result;
      layer.replaceChildren(...board.layers.map(({ name }, i) => new Option(name, String(i))), new Option('Outline and drills only', '-1'));
      const top = board.layers.findIndex(({ side }) => side === 'top');
      layer.value = String(top >= 0 ? top : board.layers.length ? 0 : -1);
      layer.disabled = !board.layers.length;
      mirror.checked = !editable && board.layers[Number(layer.value)]?.side === 'bottom';
      fields.hidden = false;
      draw();
    } catch (error) {
      if (token === request) status.textContent = error.message;
    }
  }

  input.addEventListener('change', async () => {
    const token = ++request;
    const files = [...input.files];
    board = null;
    sources = [];
    stopWork('The PCB file selection changed.');
    fields.hidden = true;
    draw();
    status.textContent = files.length ? 'Opening PCB files…' : '';
    if (!files.length) return;
    try {
      if (files.length > 256 || files.reduce((total, file) => total + file.size, 0) > 64 * 1024 * 1024) {
        throw new Error('Choose up to 256 files totaling 64 MB or less.');
      }
      const [workerModule, inputs] = await Promise.all([
        import('./camBoardImportWorker.js?worker&inline'),
        Promise.all(files.map(async (file) => ({ name: file.name, data: new Uint8Array(await file.arrayBuffer()) }))),
      ]);
      if (token !== request) return;
      WorkerClass = workerModule.default;
      const result = await work('open', { inputs, editable }, inputs.map(({ data }) => data.buffer));
      if (token !== request) return;
      ({ names: sources, errors } = result);
      source.replaceChildren(...sources.map((name, i) => new Option(name, String(i))));
      lookup('SourceField').hidden = sources.length < 2;
      fields.hidden = false;
      await selectBoard();
    } catch (error) {
      if (token === request) status.textContent = error.message;
    }
  });
  source.addEventListener('change', selectBoard);
  layer.addEventListener('change', () => {
    mirror.checked = !editable && board?.layers[Number(layer.value)]?.side === 'bottom';
    draw();
  });
  mirror.addEventListener('change', draw);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!board || add.disabled) return;
    const token = ++request;
    add.disabled = true;
    try {
      if (editable) {
        const content = await work('editor', { index: Number(source.value) });
        if (token === request && dialog.open) {
          openBoard(content);
          dialog.close();
        }
        return;
      }
      const tool = getTool();
      const depth = Math.min(Number(tool.depth) || .12, thickness.valueAsNumber);
      const design = await work('design', {
        index: Number(source.value),
        options: {
          layerIndex: Number(layer.value), mirror: mirror.checked, isolation: width.disabled ? .55 : width.valueAsNumber,
          depth, thickness: thickness.valueAsNumber,
        },
      });
      if (token !== request || !dialog.open) return;
      if (!design.items.length) throw new Error('Choose a copper layer for this board. No outline or drills are available.');
      const diameter = effectiveCutDiameter({ ...tool, depth });
      const settings = { diameter: Number.isFinite(diameter) && diameter >= .01 ? diameter : DEFAULT_STOCK.diameter,
        stepDown: tool.stepDown, clearance: tool.clearance, feed: tool.feed, plunge: tool.plunge, spindle: tool.spindle };
      const notice = design.items.some((item) => item.pcbRole === 'isolation')
        ? 'PCB imported. Preview the isolation before milling. Enable the outline and drill groups separately.'
        : 'PCB imported. Review the objects in the designer before selecting cuts.';
      if (place(design, settings, notice)) dialog.close();
    } catch (error) { if (token === request) status.textContent = error.message; }
    finally { if (token === request) add.disabled = !board; }
  });
  function show(forEditing) {
    editable = forEditing;
    request += 1;
    stopWork('The PCB import was reset.');
    board = null;
    sources = [];
    input.value = '';
    fields.hidden = true;
    status.textContent = '';
    lookup('Title').textContent = editable ? 'Open editable PCB' : 'Import PCB for milling';
    lookup('Help').textContent = editable
      ? 'KiCad or EasyEDA native board. Opens as a new PCB project. Undo returns to the previous project.'
      : 'Gerber ZIP or separate copper, outline and drill files · KiCad boards · EasyEDA Standard JSON and Pro projects';
    add.textContent = editable ? 'Open in PCB editor' : 'Add to CNC Designer';
    for (const label of fields.querySelectorAll('[data-cam-only]')) {
      label.hidden = editable;
      label.querySelector('input').disabled = editable;
    }
    draw();
    dialog.showModal();
  }
  document.getElementById('cncDesignImport').addEventListener('click', () => show(false));
  document.getElementById('pcbImport').addEventListener('click', () => show(true));
}
