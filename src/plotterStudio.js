import { decodeArtworkImage, traceImage, traceText } from './cncArtwork.js';
import { saveCitadelaBlob } from './fileManager.js';
import { fitPlotter, normalizePlotter, plotterProgram, plotterStorage, schematicStrokes } from './plotterModel.js';

const NS = 'http://www.w3.org/2000/svg';
function svg(tag, attributes = {}) {
  const node = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
}
const drawPath = (points) => points.map(({ x, y }, i) => (i ? 'L' : 'M') + x + ' ' + y).join(' ');

export function readPlotterSvg(text) {
  const root = new DOMParser().parseFromString(text, 'image/svg+xml').documentElement;
  if (root.localName !== 'svg' || root.namespaceURI !== NS) throw new Error('Choose a valid SVG drawing.');
  const profile = svg('svg', { width: 1000, height: 1000 });
  profile.style.cssText = 'position:fixed;left:-2000px;top:-2000px;visibility:hidden;pointer-events:none';
  const geometry = new Set(['path', 'polyline', 'polygon', 'line', 'circle', 'ellipse', 'rect']);
  const attrs = ['x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'width', 'height', 'points', 'd'];
  let nodeCount = 0;
  function collect(source, parent) {
    for (const node of source.children) {
      if (++nodeCount > 3000) throw new Error('The SVG contains too many objects.');
      if (node.getAttribute('display') === 'none' || node.getAttribute('visibility') === 'hidden') continue;
      if (!geometry.has(node.localName) && node.localName !== 'g') continue;
      const copy = svg(node.localName);
      for (const key of ['transform', ...(geometry.has(node.localName) ? attrs : [])]) {
        if (node.hasAttribute(key)) copy.setAttribute(key, node.getAttribute(key));
      }
      parent.append(copy);
      if (node.localName === 'g') collect(node, copy);
    }
  }
  collect(root, profile);
  document.body.append(profile);
  try {
    const paths = [];
    let points = 0;
    for (const item of profile.querySelectorAll([...geometry].join(','))) {
      // Split compound paths so the pen lifts between disjoint subpaths.
      const pieces = item.localName === 'path' ? item.getAttribute('d')?.match(/[Mm][^Mm]*/g) ?? [] : [null];
      for (const [index, piece] of pieces.entries()) {
        const node = piece === null || pieces.length === 1 ? item : item.cloneNode();
        if (node !== item) {
          if (index && piece[0] === 'm') throw new Error('Export SVG paths with absolute move commands before plotting.');
          node.setAttribute('d', piece);
          item.parentNode.append(node);
        }
        try {
          const length = node.getTotalLength(), transform = node.getCTM();
          if (!Number.isFinite(length) || length < .001 || !transform) continue;
          const count = node.localName === 'line' ? 1
            : Math.min(1400, Math.max(12, Math.ceil(length / 1.8)));
          if ((points += count + 1) > 40000) throw new Error('The SVG exceeds the plotting point limit.');
          paths.push(Array.from({ length: count + 1 }, (_, i) => {
            const p = node.getPointAtLength(length * i / count).matrixTransform(transform);
            return { x: p.x, y: p.y };
          }));
        } finally { if (node !== item) node.remove(); }
      }
    }
    if (!paths.length) throw new Error('The SVG contains no supported paths or basic shapes.');
    return paths;
  } finally { profile.remove(); }
}

export function createPlotterStudio(host, { circuit, validate, preview, workSystem }) {
  host.classList.add('plotter-studio');
  host.innerHTML = `<header class="plotter-toolbar" role="toolbar" aria-label="Plotter tools">
    <button class="pcb-tool" data-plot="pen" aria-pressed="true">Pen</button>
    <button class="pcb-tool" data-plot="line" aria-pressed="false">Line</button>
    <button class="pcb-tool" data-plot="erase" aria-pressed="false">Erase stroke</button>
    <button class="pcb-tool" data-plot="undo">Undo</button><button class="pcb-tool" data-plot="fit">Fit artwork</button>
    <button class="pcb-tool" data-plot="schematic">Use current schematic</button>
    <button class="pcb-tool" data-plot="import">Import SVG or schematic</button>
    <input type="file" accept=".svg,.json" hidden><button class="pcb-tool pcb-route-tool" data-plot="preview">Preview in CNC</button>
  </header>
  <div class="plotter-main"><div class="plotter-board"><svg class="plotter-paper" role="img" aria-label="Plotter drawing surface" tabindex="0"></svg></div>
    <aside class="plotter-tools">
      <h2>Paper and pen</h2>
      <div class="plotter-fields">
      ${[['width','Paper width (mm)'],['height','Paper height (mm)'],['up','Pen up Z (mm)'],['down','Pen down Z (mm)'],['feed','Drawing feed (mm/min)'],['plunge','Pen feed (mm/min)']]
        .map(([key, title]) => `<label>${title}<input type="number" step=".1" name="${key}" required></label>`).join('')}
      </div>
      <h2>Lettering</h2>
      <label>Text <textarea name="lettering" rows="2" maxlength="300"></textarea></label>
      <div class="plotter-fields"><label>Letter height (mm)<input type="number" name="fontSize" min="1" max="60" step="1" value="8"></label>
      <label>Font<select name="font"><option>Arial</option><option>Georgia</option><option>Consolas</option></select></label></div>
      <div class="studio-actions"><button class="pcb-tool" data-plot="letter">Place text</button>
        <button class="pcb-tool" data-plot="gcode">Export G-code</button><button class="pcb-tool" data-plot="clear">Clear paper</button></div>
      <p class="plotter-hint">Set work zero at the paper’s lower-left corner. Use CNC preview to review pen lifts and travel before running.</p>
    </aside></div><output class="plotter-status" role="status"></output>`;
  const find = (selector) => host.querySelector(selector);
  const surface = find('svg'), status = find('output'), file = find('[type=file]');
  const fields = [...host.querySelectorAll('.plotter-fields input[name]:not([name=fontSize])')];
  for (const field of fields) {
    const limits = ['width', 'height'].includes(field.name) ? [10, 1000] : ['up','down'].includes(field.name) ? [-1000, 1000] :
      [1, field.name === 'plunge' ? 1500 : 5000];
    field.min = limits[0]; field.max = limits[1];
  }
  let model, mode = 'pen', drawing, lettering;
  const history = [];
  function paint() {
    const { width, height } = model.settings, w = Math.max(10, width), h = Math.max(10, height);
    surface.setAttribute('viewBox', `-4 -4 ${w + 8} ${h + 8}`);
    const grid = svg('pattern', { id: 'plotter-mm', width: 10, height: 10, patternUnits: 'userSpaceOnUse' });
    grid.append(svg('path', { d: 'M10 0H0V10', fill: 'none', stroke: '#c4e0d9', 'stroke-width': '.22' }));
    const defs = svg('defs'); defs.append(grid);
    surface.replaceChildren(defs, svg('rect', { x: 0, y: 0, width: w, height: h, fill: '#fff', class: 'plotter-sheet' }),
      svg('rect', { x: 0, y: 0, width: w, height: h, fill: 'url(#plotter-mm)' }));
    for (const [i, points] of model.strokes.entries()) surface.append(svg('path', { d: drawPath(points), 'data-stroke': i, class: 'plotter-ink' }));
    status.textContent = model.strokes.length + ' strokes · ' + w + ' × ' + h + ' mm';
    find('[data-plot=undo]').disabled = !history.length;
  }
  function persist() { try { localStorage.setItem(plotterStorage, JSON.stringify(model)); } catch {} }
  function commit(strokes) {
    history.push(model.strokes);
    if (history.length > 25) history.shift();
    model = normalizePlotter({ ...model, strokes });
    paint(); persist();
  }
  function load(data) {
    model = normalizePlotter(data); history.length = 0;
    for (const field of fields) field.value = model.settings[field.name];
    paint(); persist();
  }
  function location(event) {
    const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(surface.getScreenCTM().inverse());
    return { x: Math.max(0, Math.min(model.settings.width, p.x)), y: Math.max(0, Math.min(model.settings.height, p.y)) };
  }
  surface.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    if (mode === 'erase') {
      const index = event.target.closest('[data-stroke]')?.dataset.stroke;
      if (index != null) commit(model.strokes.filter((_, i) => i !== Number(index)));
      return;
    }
    const p = location(event);
    if (lettering) {
      if (p.x + lettering.width > model.settings.width || p.y + lettering.height > model.settings.height) {
        status.textContent = 'Place the lettering where it fits on the paper.';
        return;
      }
      const art = lettering;
      const paths = art.layers[0]?.paths.map((path) => {
        const moved = path.map(({ x, y }) => ({ x: p.x + x * art.width, y: p.y + y * art.height }));
        return [...moved, moved[0]];
      }) ?? [];
      lettering = null;
      commit([...model.strokes, ...paths]);
      return;
    }
    const ghost = svg('path', { class: 'plotter-ink', d: drawPath([p]) });
    surface.append(ghost); drawing = { path: [p], ghost };
    surface.setPointerCapture(event.pointerId);
  });
  surface.addEventListener('pointermove', (event) => {
    if (!drawing) return;
    const p = location(event), last = drawing.path.at(-1);
    if (mode === 'line') drawing.path[1] = p;
    else if (Math.hypot(p.x - last.x, p.y - last.y) >= .16) drawing.path.push(p);
    drawing.ghost.setAttribute('d', drawPath(drawing.path));
  });
  surface.addEventListener('pointerup', () => {
    if (!drawing) return;
    const path = drawing.path; drawing.ghost.remove(); drawing = null;
    if (path.length > 1) commit([...model.strokes, path]);
  });
  surface.addEventListener('lostpointercapture', () => { drawing?.ghost.remove(); drawing = null; });
  host.addEventListener('change', (event) => {
    if (event.target === file) return;
    if (fields.includes(event.target) && event.target.checkValidity()) {
      model.settings[event.target.name] = event.target.valueAsNumber; paint(); persist();
    }
  });
  function addImport(paths) {
    if (!paths.length) throw new Error('No finished paths were found.');
    commit([...model.strokes, ...fitPlotter(paths, model.settings)]);
  }
  function prepareLettering(text, size) {
    if (!text.trim() || !Number.isFinite(size) || size < 1 || size > 60) throw new Error('Enter text and a letter height from 1 to 60 mm.');
    mode = 'pen';
    for (const name of ['pen', 'line', 'erase']) find(`[data-plot=${name}]`).setAttribute('aria-pressed', String(mode === name));
    lettering = traceText({ text, font: find('[name=font]').value, align: 'left', textSize: size });
    status.textContent = 'Click the paper to place the lettering.';
  }
  file.addEventListener('change', async () => {
    const selected = file.files[0]; file.value = '';
    if (!selected) return;
    try {
      if (selected.size > 4_000_000) throw new Error('Choose a design under 4 MB.');
      const text = await selected.text();
      addImport(/\.svg$/i.test(selected.name) ? readPlotterSvg(text) : schematicStrokes(validate(JSON.parse(text))));
    } catch (error) { status.textContent = error.message; }
  });
  host.addEventListener('click', async (event) => {
    const action = event.target.closest('[data-plot]')?.dataset.plot;
    try {
      if (['pen', 'line', 'erase'].includes(action)) {
        mode = action; lettering = null;
        for (const name of ['pen', 'line', 'erase']) find(`[data-plot=${name}]`).setAttribute('aria-pressed', String(mode === name));
      }
      if (action === 'clear' && model.strokes.length && window.confirm('Clear every stroke from this paper?')) commit([]);
      if (action === 'fit') commit(fitPlotter(model.strokes, model.settings));
      if (action === 'undo' && history.length) { model.strokes = history.pop(); paint(); persist(); }
      if (action === 'schematic') addImport(schematicStrokes(circuit()));
      if (action === 'import') file.click();
      if (action === 'letter') {
        const text = find('[name=lettering]').value, size = find('[name=fontSize]').valueAsNumber;
        prepareLettering(text, size);
      }
      if (action === 'preview' || action === 'gcode') {
        const { width, height, up, down } = model.settings;
        const frame = workSystem?.() ?? 'G54';
        const text = plotterProgram(model, frame);
        if (action === 'gcode') await saveCitadelaBlob('Citadela Plotter.nc', new Blob([text]));
        else preview({ file: 'Citadela Plotter.nc', text, workSystem: frame, startZ: up, surface: down,
          outline: [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height }],
          notice: 'Plotter job · spindle off · verify paper zero, pen contact Z and lift Z before starting.' });
      }
    } catch (error) { status.textContent = error.message; }
  });
  try { load(JSON.parse(localStorage.getItem(plotterStorage))); } catch { load(null); }
  return {
    snapshot: () => structuredClone(model), load,
    placeText(text) {
      if (text.length > 300 || text.split('\n').length > 10) throw new Error('Select up to 300 characters on at most 10 lines for Plotter lettering.');
      const field = find('[name=fontSize]');
      const unit = traceText({ text, font: find('[name=font]').value, align: 'left', textSize: 1 });
      const size = Math.min(field.valueAsNumber || 8, Math.floor(.9 * model.settings.width / unit.width),
        Math.floor(.9 * model.settings.height / unit.height));
      if (size < 1) throw new Error('This text will not fit the paper. Select a shorter passage.');
      find('[name=lettering]').value = text; field.value = size;
      prepareLettering(text, size);
    },
    async importImage(file) {
      const image = await decodeArtworkImage(file);
      const { width, height, layers } = traceImage(image, { resolution: 192, threshold: 158, smooth: 3 });
      const paths = (layers[0]?.paths ?? []).map((path) => {
        const stroke = path.map(({ x, y }) => ({ x: x * width, y: y * height }));
        return [...stroke, stroke[0]];
      });
      const combined = [...model.strokes, ...paths];
      if (combined.length > 1800 || combined.reduce((sum, path) => sum + path.length, 0) > 50000) {
        throw new Error('The image adds too many contours. Try a simpler image.');
      }
      addImport(paths);
    },
  };
}
