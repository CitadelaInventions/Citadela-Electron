import { DEFAULT_STOCK, designGeometry, planCncDesign } from './cncDesignModel.js';
import { addAdvancedValues } from './cncFormControls.js';
import { decodeArtworkImage, svgArtworkPaths, traceImage, traceText } from './cncArtwork.js';
import { createCncDesignView3d } from './cncDesignView3d.js';
import { effectiveCutDiameter } from './pcbMilling.js';
import { installCncBoardImport } from './cncBoardImportDialog.js';
import { createCncObjectBrowser } from './cncObjectBrowser.js';
import { planCncSequence } from './cncSequence.js';
import { gearManufacturingProfiles } from './mechanicalStudio.js';

const STORAGE = 'citadela-cnc-design';
const SVG = 'http://www.w3.org/2000/svg';
const SHAPES = { rectangle: 'Rectangle', circle: 'Ellipse', triangle: 'Triangle', line: 'Line',
  point: 'Drill point', text: 'Text', image: 'Image', pcb: 'PCB geometry', gear: 'Gear profile' };
const lookup = (id) => document.getElementById(id);
const cap = (value, min, max) => Math.min(max, Math.max(min, value));
const rounded = (number) => Number(number.toFixed(3));

function svgNode(parent, tag, attributes) {
  const node = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  parent.append(node);
  return node;
}

function installImageConverter(place, saveSvg) {
  const dialog = lookup('cncImageDialog');
  const fileInput = lookup('cncImageFile');
  const preview = lookup('cncImagePreview');
  const save = lookup('cncImageSave');
  const add = lookup('cncImagePlace');
  const status = lookup('cncImageStatus');
  const fields = ['Threshold', 'Smooth', 'Layers', 'Resolution', 'Invert'].map((name) => lookup('cncImage' + name));
  let source;
  let artwork;
  let filename = 'Image';
  let timer;
  let loadId = 0;

  function draw() {
    artwork = null;
    preview.replaceChildren();
    save.disabled = add.disabled = true;
    if (!source) return;
    try {
      if (!fields.every((input) => input.checkValidity())) throw new Error('Use 1–8 layers and a trace resolution of 32–512 pixels.');
      const [threshold, smooth, layers, resolution] = fields.map((input) => input.valueAsNumber);
      artwork = traceImage(source, { threshold, smooth, layers, resolution, invert: fields[4].checked });
      preview.setAttribute('viewBox', `0 0 ${artwork.width} ${artwork.height}`);
      for (const { fraction, d } of svgArtworkPaths(artwork)) {
        const gray = Math.round(200 * (1 - fraction));
        svgNode(preview, 'path', { d, fill: `rgb(${gray},${gray},${gray})`,
          'fill-rule': 'evenodd', 'data-depth-fraction': fraction });
      }
      const count = artwork.layers.reduce((sum, layer) => sum + layer.paths.length, 0);
      save.disabled = add.disabled = !count;
      status.textContent = count ? `${count.toLocaleString()} contours · ${artwork.layers.length} depth layers`
        : 'No contours at this threshold.';
    } catch (error) { status.textContent = error.message; }
  }

  async function loadImage(file) {
    const id = ++loadId;
    source = null;
    draw();
    status.textContent = 'Reading image…';
    try {
      const image = await decodeArtworkImage(file);
      if (id !== loadId) return;
      source = image;
      filename = file.name.replace(/\.[^.]+$/, '').slice(0, 60) || 'Image';
      draw();
    } catch (error) {
      if (id === loadId) status.textContent = error.message;
    }
  }
  fileInput.addEventListener('change', () => {
    const file = fileInput.files[0];
    fileInput.value = '';
    if (file) void loadImage(file);
  });
  for (const input of fields) input.addEventListener('input', () => {
    save.disabled = add.disabled = true;
    clearTimeout(timer);
    timer = setTimeout(draw, 120);
  });
  add.addEventListener('click', () => {
    if (!artwork?.layers.length) return;
    place('image', { name: filename, art: artwork });
    dialog.close();
  });
  save.addEventListener('click', async () => {
    if (!artwork?.layers.length) return;
    const output = preview.cloneNode(true);
    output.removeAttribute('id');
    output.removeAttribute('aria-label');
    output.setAttribute('width', artwork.width);
    output.setAttribute('height', artwork.height);
    try { await saveSvg(`${filename}.svg`, `<?xml version="1.0" encoding="UTF-8"?>\n${new XMLSerializer().serializeToString(output)}`); }
    catch (error) { status.textContent = error.message; }
  });
  lookup('cncDesignImage').addEventListener('click', () => dialog.showModal());
  return (file) => { if (!dialog.open) dialog.showModal(); return loadImage(file); };
}

export function createCncDesigner({ getPcb, getPcbMillingSettings, getWorkSystem, openPreview, save, saveSvg, openBoard }) {
  const svg = lookup('cncDesignPlan');
  const perspective = lookup('cncDesignPerspective');
  const stockForm = lookup('cncDesignStock');
  addAdvancedValues(stockForm, ['stepDown', 'feed', 'plunge', 'spindle']);
  const itemForm = lookup('cncDesignItem');
  const itemPicker = lookup('cncDesignItems');
  const shapePicker = lookup('cncDesignShape');
  const pane = lookup('cncDesignerPanel');
  const hint = lookup('cncDesignHint');
  const status = lookup('cncDesignStatus');
  const pcbPreview = lookup('cncDesignPcbPreview');
  const multiInput = lookup('cncDesignMulti');
  const textCache = new WeakMap();
  let scene;
  let is3d = false;
  let selected;
  let pending;
  let gesture;
  let drawings = [];
  let items = [];
  let pcbBrowser = [];
  let groups = [];
  let focus = new Set();
  let solo = false;
  let stock = { ...DEFAULT_STOCK };
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE));
    if (saved?.stock && Array.isArray(saved.items)) {
      for (const key of Object.keys(stock)) if (Number.isFinite(saved.stock[key])) stock[key] = saved.stock[key];
      items = saved.items.filter((item) => SHAPES[item.type]);
      if (Array.isArray(saved.pcbBrowser)) pcbBrowser = saved.pcbBrowser;
      if (Array.isArray(saved.groups)) groups = saved.groups;
      multiInput.checked = saved.multi === true;
    }
  } catch { /* start with blank stock */ }

  function persist() {
    try { localStorage.setItem(STORAGE, JSON.stringify({ stock, items, pcbBrowser, groups, multi: multiInput.checked })); }
    catch { status.textContent = 'Storage is full. Export the toolpath before closing the app.'; }
  }

  function fields(form, values) {
    for (const field of form.elements) {
      if (!field.name) continue;
      if (field.type === 'checkbox') field.checked = values[field.name];
      else field.value = values[field.name] ?? '';
    }
  }

  function fieldValue(field) {
    return field.type === 'checkbox' ? field.checked : field.type === 'number' ? field.valueAsNumber : field.value;
  }

  function inspector() {
    itemPicker.replaceChildren(new Option(items.length ? 'Select an object' : 'No objects placed', ''),
      ...items.map((item) => new Option(item.name, item.id)));
    itemPicker.value = selected?.id ?? '';
    itemForm.hidden = !selected;
    if (!selected) return;
    fields(itemForm, selected);
    itemForm.elements.enabled.checked = selected.enabled !== false;
    itemForm.elements.enabled.disabled = Boolean(selected.referenceOnly);
    const drill = selected.operation === 'drill';
    const fixedOperations = selected.openGeometry ? ['path'] : selected.type === 'line' ? ['path', 'drill']
      : selected.type === 'point' || selected.requiredDiameter ? ['drill'] : null;
    for (const option of itemForm.elements.operation.options) {
      option.disabled = Boolean(fixedOperations && !fixedOperations.includes(option.value));
    }
    for (const [group, enabled] of [
      ['shape', !drill && selected.type !== 'text'], ['text', !drill && selected.type === 'text'],
      ['tool', multiInput.checked && !selected.requiredDiameter && !selected.referenceOnly],
      ['tabs', !drill && !selected.openGeometry && selected.type !== 'line' && selected.operation !== 'pocket'],
      ['tab-size', !drill && !selected.openGeometry && selected.type !== 'line' && selected.operation !== 'pocket' && selected.tabs],
    ]) {
      for (const label of itemForm.querySelectorAll(`[data-cnc-${group}]`)) {
        label.hidden = !enabled;
        label.querySelector('input, select, textarea').disabled = !enabled;
      }
    }
    itemForm.elements.height.disabled ||= selected.type === 'line';
    itemForm.elements.height.closest('label').hidden ||= selected.type === 'line';
  }

  function geometry(item) {
    if (item.type !== 'text' || item.operation === 'drill') return item.art;
    const key = JSON.stringify([item.text, item.font, item.align, item.textSize]);
    if (textCache.get(item)?.key !== key) textCache.set(item, { key, art: traceText(item) });
    return textCache.get(item).art;
  }

  function draw() {
    const toDraw = items.filter(({ id }) => !solo || !focus.size || focus.has(id));
    const anchor = items.find((item) => item.pcbRole === 'copper') || items.find((item) => item.pcbImport);
    if (anchor && focus.size) for (const { parts } of pcbBrowser) for (const part of parts) {
      if (!focus.has(part.id)) continue;
      toDraw.push({ ...anchor, ...part, operation: 'path', openGeometry: !part.closed, enabled: false, depth: 0,
        art: { layers: [{ fraction: 1, paths: part.paths }] } });
    }
    drawings = toDraw.map((item) => {
      const layers = designGeometry(item, geometry(item));
      const points = layers.flatMap(({ paths }) => paths.flat());
      const bounds = points.reduce((rect, { x, y }) => ({
        left: Math.min(rect.left, x), right: Math.max(rect.right, x),
        bottom: Math.min(rect.bottom, y), top: Math.max(rect.top, y),
      }), { left: Infinity, right: -Infinity, bottom: Infinity, top: -Infinity });
      return { item, layers, bounds, selected: focus.has(item.id) };
    });
    if (is3d && scene) { scene.update(stock, drawings); return; }
    const margin = Math.max(stock.width, stock.height) * .085;
    svg.setAttribute('viewBox', [-margin, -stock.height - margin, stock.width + margin * 2, stock.height + margin * 2].join(' '));
    svg.replaceChildren();
    const step = stock.width > 350 || stock.height > 350 ? 20 : 5;
    const defs = svgNode(svg, 'defs', {});
    const pattern = svgNode(defs, 'pattern', { id: 'cnc-design-grid', width: step, height: step, patternUnits: 'userSpaceOnUse' });
    svgNode(pattern, 'path', { d: `M0 ${step} V0 H${step}`, fill: 'none', stroke: '#c0d8d1', 'stroke-width': '.38' });
    const board = { x: 0, y: -stock.height, width: stock.width, height: stock.height };
    svgNode(svg, 'rect', { ...board, class: 'cnc-design-stock' });
    svgNode(svg, 'rect', { ...board, fill: 'url(#cnc-design-grid)' });
    svgNode(svg, 'circle', { cx: 0, cy: 0, r: Math.max(.18, margin * .082), fill: '#177d7d' });
    for (const { item, layers, selected } of drawings) {
      const group = svgNode(svg, 'g', { 'data-cnc-object': item.id,
        class: `cnc-drawing${selected ? ' is-selected' : ''}${item.enabled === false ? ' is-reference' : ''}` });
      for (const layer of layers) {
        if (layer.paths[0]?.length === 1) {
          for (const [point] of layer.paths) svgNode(group, 'circle',
            { cx: point.x, cy: -point.y, r: Math.max(.25, margin * .065), class: 'cnc-drill-point' });
          continue;
        }
        const d = layer.paths.map((path) => path.map(({ x, y }, i) =>
          `${i ? 'L' : 'M'}${rounded(x)} ${rounded(-y)}`).join(' ') + (layer.closed ? ' Z' : '')).join(' ');
        svgNode(group, 'path', { d, class: layer.closed ? 'cnc-closed-shape' : 'cnc-open-shape',
          'fill-rule': 'evenodd', 'fill-opacity': .12 + .25 * layer.fraction, 'vector-effect': 'non-scaling-stroke' });
      }
    }
  }

  function refresh() {
    inspector();
    browser.render();
    draw();
    pcbPreview.hidden = !pcbIsolationItems().length;
  }

  const browser = createCncObjectBrowser({ getItems: () => items, getPcb: () => pcbBrowser, groups,
    onFocus(ids, isolated) {
      focus = new Set(ids);
      solo = isolated;
      selected = ids.length === 1 ? items.find((item) => item.id === ids[0]) : null;
      inspector();
      draw();
    },
    onSave: persist,
  });
  function chooseItem(item) {
    selected = item;
    focus = new Set(item ? [item.id] : []);
    browser.sync([...focus]);
  }

  function pcbIsolationItems() {
    return items.filter((item) => item.pcbImport && item.operation === 'pocket' && item.enabled !== false &&
      (!item.pcbRole || item.pcbRole === 'isolation'));
  }

  function place(type, extra = {}) {
    pending = { type, extra };
    hint.textContent = `Click the stock to place ${extra.name || SHAPES[type]}. Press Esc to cancel.`;
    lookup('cncDesignerViewport').classList.add('is-placing');
  }
  function finishPlacement() {
    pending = null;
    lookup('cncDesignerViewport').classList.remove('is-placing');
    hint.textContent = is3d ? 'Right-drag to orbit · scroll to zoom' : 'Drag objects to move them · dimensions in mm';
  }

  function add(point) {
    if (items.length >= 100) { status.textContent = 'This design already has 100 objects.'; return; }
    const { type, extra } = pending;
    const size = Math.min(20, stock.width * .55, stock.height * .55);
    const ratio = extra.art ? extra.art.width / extra.art.height : 1.4;
    const width = Math.max(.1, size * Math.min(1, ratio));
    const height = Math.max(.1, size * Math.min(1, 1 / ratio));
    const item = { id: crypto.randomUUID(), name: SHAPES[type], type, x: point.x, y: point.y,
      width, height, rotation: 0, depth: type === 'point' ? stock.thickness : .5,
      operation: type === 'point' ? 'drill' : type === 'image' ? 'pocket' : 'path', enabled: true,
      text: 'Text', font: 'Arial', align: 'center', textSize: Math.min(5, size / 3),
      tabs: false, tabCount: 2, tabWidth: 3, tabHeight: .3, ...extra };
    const art = type === 'text' ? geometry(item) : null;
    const halfW = type === 'point' ? 0 : (art?.width ?? width) / 2;
    const halfH = ['point', 'line'].includes(type) ? 0 : (art?.height ?? height) / 2;
    item.x = rounded(cap(point.x, halfW, stock.width - halfW));
    item.y = rounded(cap(point.y, halfH, stock.height - halfH));
    items.push(item);
    chooseItem(item);
    status.textContent = '';
    finishPlacement();
    refresh();
    persist();
  }

  function planPoint(event) {
    const matrix = svg.getScreenCTM();
    if (!matrix) return null;
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    return { x: point.x, y: -point.y };
  }

  function bindPointer(canvas, cursor) {
    canvas.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      const point = cursor(event);
      if (!point) return;
      if (pending) {
        if (point.x >= 0 && point.x <= stock.width && point.y >= 0 && point.y <= stock.height) add(point);
        return;
      }
      const id = event.target.closest('[data-cnc-object]')?.dataset.cncObject;
      const pad = Math.max(.55, Math.max(stock.width, stock.height) * .009);
      const picked = id ? items.find((item) => item.id === id) : drawings.findLast(({ item, bounds }) =>
        !item.id.startsWith('pcb:') &&
        point.x >= bounds.left - pad && point.x <= bounds.right + pad &&
        point.y >= bounds.bottom - pad && point.y <= bounds.top + pad)?.item;
      chooseItem(picked);
      if (picked) {
        gesture = { id: event.pointerId, item: picked, x: picked.x, y: picked.y, point };
        canvas.setPointerCapture(event.pointerId);
      }
      refresh();
    });
    canvas.addEventListener('pointermove', (event) => {
      if (gesture?.id !== event.pointerId) return;
      const point = cursor(event);
      if (!point) return;
      gesture.item.x = rounded(cap(gesture.x + point.x - gesture.point.x, 0, stock.width));
      gesture.item.y = rounded(cap(gesture.y + point.y - gesture.point.y, 0, stock.height));
      itemForm.elements.x.value = gesture.item.x;
      itemForm.elements.y.value = gesture.item.y;
      draw();
    });
    function finish(event) {
      if (gesture?.id !== event.pointerId) return;
      gesture = null;
      persist();
    }
    canvas.addEventListener('pointerup', finish);
    canvas.addEventListener('pointercancel', finish);
  }
  bindPointer(svg, planPoint);

  function choose3d(enabled) {
    is3d = enabled;
    svg.toggleAttribute('hidden', enabled);
    perspective.hidden = !enabled;
    for (const dim of [2, 3]) {
      const button = lookup(`cncDesign${dim}D`);
      const active = (dim === 3) === enabled;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    }
    if (enabled && !scene) {
      scene = createCncDesignView3d(perspective);
      bindPointer(scene.canvas, scene.point);
    }
    if (!pending) finishPlacement();
    draw();
    if (enabled) scene.resize();
  }
  lookup('cncDesign2D').addEventListener('click', () => choose3d(false));
  lookup('cncDesign3D').addEventListener('click', () => choose3d(true));

  for (const form of [stockForm, itemForm]) form.addEventListener('submit', (event) => event.preventDefault());
  stockForm.addEventListener('change', ({ target }) => {
    if (!target.name || !target.checkValidity()) return;
    stock[target.name] = fieldValue(target);
    draw();
    persist();
  });
  itemForm.addEventListener('input', ({ target }) => {
    if (!selected || !target.name || !target.checkValidity()) return;
    if (target.name === 'toolDiameter' && !target.value) delete selected.toolDiameter;
    else selected[target.name] = fieldValue(target);
    if (target.name === 'operation' && ['drill', 'pocket'].includes(selected.operation)) selected.tabs = false;
    if (['operation', 'tabs', 'name'].includes(target.name)) { inspector(); browser.render(); }
    pcbPreview.hidden = !pcbIsolationItems().length;
    draw();
    persist();
  });
  itemPicker.addEventListener('change', () => {
    chooseItem(items.find((item) => item.id === itemPicker.value));
    refresh();
  });
  shapePicker.addEventListener('change', () => {
    if (shapePicker.value) place(shapePicker.value);
    shapePicker.value = '';
  });
  lookup('cncDesignText').addEventListener('click', () => place('text'));
  lookup('cncDesignDelete').addEventListener('click', () => {
    items = items.filter((item) => item !== selected);
    chooseItem(null);
    refresh();
    persist();
  });
  lookup('cncDesignPcb').addEventListener('click', () => {
    const pcb = getPcb();
    Object.assign(stock, { width: pcb.board.width, height: pcb.board.height, thickness: pcb.options.boardThickness });
    fields(stockForm, stock);
    draw();
    persist();
  });
  function syncMulti() {
    lookup('cncDesignExport').textContent = multiInput.checked ? 'Export CNC job' : 'Export G-code';
    inspector();
  }
  multiInput.addEventListener('change', () => { syncMulti(); persist(); });
  function selectedWorkSystem() {
    const selection = lookup('cncDesignOffset').value;
    return selection === 'active' ? getWorkSystem?.() ?? 'G54' : selection;
  }
  for (const [id, output] of [['cncDesignPreview', openPreview], ['cncDesignExport', save]]) {
    lookup(id).addEventListener('click', async () => {
      if (!stockForm.reportValidity() || (selected && !itemForm.reportValidity())) return;
      try {
        const prepared = items.map((item) => ({ ...item, renderArt: geometry(item) }));
        const jobSettings = { ...stock, workSystem: selectedWorkSystem() };
        const job = multiInput.checked ? planCncSequence(jobSettings, prepared, getPcbMillingSettings)
          : planCncDesign(jobSettings, prepared);
        status.textContent = job.notice;
        await output(job);
      } catch (error) {
        const pcbBlocked = pcbIsolationItems().some((item) => error.message.includes(`${item.name} (Mill pocket)`));
        status.textContent = error.message + (pcbBlocked ? '\nUse Preview PCB isolation to run the isolation with the PCB milling bit.' : '');
      }
    });
  }
  pcbPreview.addEventListener('click', async () => {
    try {
      const isolation = pcbIsolationItems();
      if (!isolation.length) return;
      const tool = getPcbMillingSettings();
      const depth = Math.max(...isolation.map((item) => item.depth));
      const diameter = effectiveCutDiameter({ ...tool, depth });
      if (!(diameter >= .01) || !Number.isFinite(diameter)) throw new Error('Enter a valid bit in PCB → CNC Manufacturing.');
      const settings = { ...stock, thickness: isolation[0].pcbThickness ?? stock.thickness,
        diameter, stepDown: tool.stepDown, clearance: tool.clearance,
        feed: tool.feed, plunge: tool.plunge, spindle: tool.spindle, workSystem: tool.workSystem };
      const job = planCncDesign(settings, isolation);
      const bit = `PCB isolation · ${diameter.toFixed(3)} mm cutting width at ${depth} mm depth`;
      status.textContent = bit;
      await openPreview({ ...job, notice: [bit, job.notice].filter(Boolean).join(' · ') });
    } catch (error) { status.textContent = error.message; }
  });
  const importImage = installImageConverter(place, saveSvg);
  function importPcb(design, tool, notice = 'PCB imported. Enable the outline or a drill group when ready for that operation.') {
    if (items.some((item) => item.pcbImport) && !window.confirm('Replace the previous PCB import in this design?')) return false;
    const manual = items.filter((item) => !item.pcbImport);
    if (manual.length + design.items.length > 100) throw new Error('The layout has too many objects to add this PCB.');
    if (!manual.length) Object.assign(stock, design.stock, tool);
    else {
      stock.width = Math.max(stock.width, design.stock.width);
      stock.height = Math.max(stock.height, design.stock.height);
    }
    const imported = design.items.map((item) => ({ ...item, id: crypto.randomUUID() }));
    items = [...manual, ...imported];
    pcbBrowser = design.browser || [];
    for (const group of groups) group.members = group.members.filter((id) => !id.startsWith('pcb:') && items.some((item) => item.id === id));
    browser.reset();
    solo = false;
    chooseItem(imported[0]);
    fields(stockForm, stock);
    finishPlacement();
    refresh();
    persist();
    status.textContent = notice;
    return true;
  }
  installCncBoardImport(importPcb, getPcbMillingSettings, openBoard);
  fields(stockForm, stock);
  syncMulti();
  refresh();
  finishPlacement();
  return {
    importPcb,
    importImage,
    placeText(text) {
      if (text.length > 100 || text.split('\n').length > 10) throw new Error('Select up to 100 characters on at most 10 lines for CNC lettering.');
      const art = traceText({ text, font: 'Arial', align: 'center', textSize: 1 });
      const textSize = Math.min(5, stock.width * .9 / art.width, stock.height * .9 / art.height);
      if (textSize < 1) throw new Error('This text will not fit the stock. Select a shorter passage.');
      place('text', { text, textSize });
    },
    importEngineeringProfile(profile, name) {
      if (items.length >= 100) throw new Error('The layout has too many objects.');
      const left = Math.min(...profile.points.map(({ x }) => x)), right = Math.max(...profile.points.map(({ x }) => x));
      const bottom = Math.min(...profile.points.map(({ y }) => y)), top = Math.max(...profile.points.map(({ y }) => y));
      const width = right - left, height = top - bottom, margin = Math.max(3, stock.diameter * 2);
      const y = items.length ? stock.height : 0;
      const nextWidth = Math.max(stock.width, Math.ceil(width + margin * 2));
      const nextHeight = Math.max(stock.height, Math.ceil(y + height + margin * 2));
      if (nextWidth > 2000 || nextHeight > 2000) throw new Error('The profile does not fit the available stock size.');
      const item = { id: crypto.randomUUID(), name, type: 'image', x: margin + width / 2, y: y + margin + height / 2,
        width, height, rotation: 0, depth: Math.min(.5, stock.thickness), operation: 'outside', enabled: false,
        tabs: false, tabCount: 2, tabWidth: 3, tabHeight: .3,
        art: { width, height, layers: [{ fraction: 1, paths: [profile.points.map((point) =>
          ({ x: (point.x - left) / width, y: (top - point.y) / height }))] }] } };
      stock.width = nextWidth; stock.height = nextHeight;
      items.push(item); chooseItem(item); fields(stockForm, stock); finishPlacement(); refresh(); persist();
      status.textContent = 'Engineering profile added at 1:1. Set the cutting operation and enable the profile when ready.';
    },
    importGears(gears) {
      if (items.length + gears.length > 100) throw new Error('The layout has too many objects for these gears.');
      const offset = items.length ? stock.height : 0;
      const design = gearManufacturingProfiles(gears, offset ? { ...stock, height: 0 } : stock);
      const height = offset + design.height;
      if (height > 2000) throw new Error('The existing stock leaves too little room for these gear profiles.');
      stock.width = design.width; stock.height = height;
      for (const gear of design.items) { gear.y += offset; items.push(gear); }
      chooseItem(design.items[0]); fields(stockForm, stock); finishPlacement(); refresh(); persist();
      status.textContent = `${gears.length} gear profile${gears.length === 1 ? '' : 's'} added at 1:1 scale. Review stock, bit, depth and alignment before previewing.`;
    },
    snapshot: () => structuredClone({ stock, items, pcbBrowser, groups, multi: multiInput.checked }),
    loadProject(data) {
      stock = { ...DEFAULT_STOCK };
      for (const key of Object.keys(stock)) if (Number.isFinite(data?.stock?.[key])) stock[key] = data.stock[key];
      items = Array.isArray(data?.items) ? data.items.slice(0, 1000).filter((item) => item && Object.hasOwn(SHAPES, item.type)) : [];
      pcbBrowser = Array.isArray(data?.pcbBrowser) ? data.pcbBrowser.slice(0, 2000) : [];
      groups.splice(0, groups.length, ...(Array.isArray(data?.groups) ? data.groups.slice(0, 100) : []));
      multiInput.checked = data?.multi === true;
      selected = null; focus.clear(); solo = false;
      browser.reset(); fields(stockForm, stock); syncMulti(); finishPlacement(); refresh(); persist();
    },
    setVisible(visible) {
      pane.hidden = !visible;
      if (visible && is3d) scene.resize();
    },
    fit: () => { if (is3d) scene.fit(); },
    keyboard(event) {
      if (event.key === 'Escape' && pending) finishPlacement();
      if (event.key === 'Delete' && selected && !event.target.matches('input, select, textarea, dialog *')) {
        lookup('cncDesignDelete').click();
      }
    },
    dispose: () => scene?.dispose(),
  };
}
