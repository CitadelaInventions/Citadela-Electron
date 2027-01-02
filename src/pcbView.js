import {
  autoArrangePcb, fitPcbBoardToContents, getPcbFootprints, movePcbComponent,
  resizePcbBoard, rotatePcbComponent, setPcbPolygon,
} from './pcbLayout.js';
import { addPcbFeature, updatePcbFeature } from './pcbFeatures.js';
import { getRemainingPcbAirwires, insertPcbTraceBend, movePcbTraceVertex, normalizePcbRouting,
  routePcbPads, updatePcbOptions, validatePcbRouting } from './pcbRouting.js';
import { getPcbLayerGeometry, pcbPolygonPath } from './pcbIsolation.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const MIN_VIEW_WIDTH = 18;
const MAX_VIEW_WIDTH = 1200;

function svgNode(parent, tag, attributes = {}, content) {
  const element = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, String(value));
  if (content !== undefined) element.textContent = String(content);
  parent.appendChild(element);
  return element;
}

function boardPolygon(board) {
  const points = board.shape === 'polygon' && Array.isArray(board.points) && board.points.length >= 3
    ? board.points : [
      { x: 0, y: 0 }, { x: board.width, y: 0 },
      { x: board.width, y: board.height }, { x: 0, y: board.height },
    ];
  return points.map((point) => `${point.x},${point.y}`).join(' ');
}

function finite(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function snap(value) { return Math.round(value * 2) / 2; }
function clampBoardDimension(value) { return Math.min(500, Math.max(10, value)); }
function boardDimension(value) { return clampBoardDimension(snap(value)); }

/**
 * A millimetre-based placement view. Changes are proposed as complete `pcb`
 * objects via onChange; the owner commits them to the circuit document once.
 * onSelect receives a component ID or null.
 */
export function createPcbView({ container, getDocument, onChange, onSelect = () => {} }) {
  if (!container || typeof getDocument !== 'function' || typeof onChange !== 'function') {
    throw new Error('PCB view requires a container, document getter, and change callback.');
  }

  const controls = {
    place: document.getElementById('pcbPlaceTool'),
    draw: document.getElementById('pcbDrawBoard'),
    arrange: document.getElementById('pcbAutoArrange'),
    rotate: document.getElementById('pcbRotateFootprint'),
    route: document.getElementById('pcbRouteTrace'),
    routeAll: document.getElementById('pcbAutoRouteAll'),
    compact: document.getElementById('pcbCompactAutomagic'),
    check: document.getElementById('pcbCheckBoard'),
    drcReport: document.getElementById('pcbDrcReport'),
    fit: document.getElementById('pcbFitView'),
    fitBoard: document.getElementById('pcbFitToParts'),
    width: document.getElementById('pcbBoardWidth'),
    height: document.getElementById('pcbBoardHeight'),
    boardText: document.getElementById('pcbBoardSizeText'),
    componentCount: document.getElementById('pcbComponentCount'),
    airwireCount: document.getElementById('pcbAirwireCount'),
    routeHint: document.getElementById('pcbRouteHint'),
    workspaceGrid: document.getElementById('pcbWorkspaceGrid'),
    optionInputs: {
      traceWidth: document.getElementById('pcbTraceWidth'),
      isolationWidth: document.getElementById('pcbIsolationWidth'),
      fixedTraceIsolation: document.getElementById('pcbFixedTraceIsolation'),
      bendAngle: document.getElementById('pcbBendAngle'),
      gridSize: document.getElementById('pcbGridSize'),
      clearance: document.getElementById('pcbClearance'),
      copperLayer: document.getElementById('pcbCopperLayer'),
      traceColor: document.getElementById('pcbTraceColor'),
      boardThickness: document.getElementById('pcbBoardThickness'),
      solderMaskColor: document.getElementById('pcbMaskColor'),
    },
  };
  const sidebar = [
    { name: 'properties', tab: document.getElementById('pcbPropertiesTab'), panel: document.getElementById('pcbPropertiesPanel') },
    { name: 'options', tab: document.getElementById('pcbOptionsTab'), panel: document.getElementById('pcbOptionsPanel') },
    { name: 'cnc', tab: document.getElementById('pcbCncTab'), panel: document.getElementById('pcbCncPanel') },
  ];
  const cncCopperLayer = document.getElementById('pcbCncCopperLayer');

  const svg = svgNode(container, 'svg', {
    class: 'pcb-svg', role: 'group', tabindex: '0',
    'aria-label': 'PCB board outline, component footprints, pads, and unrouted connections',
  });
  const defs = svgNode(svg, 'defs');
  const gridId = `pcb-grid-${Math.random().toString(36).slice(2)}`;
  const boardLayer = svgNode(svg, 'g', { class: 'pcb-board-layer' });
  const gridPatterns = [1, 5].map((multiple) => {
    const pattern = svgNode(defs, 'pattern', { id: `${gridId}-${multiple}`, patternUnits: 'userSpaceOnUse' });
    const line = svgNode(pattern, 'path', { fill: 'none', stroke: '#94bbb1',
      'stroke-opacity': multiple === 1 ? .35 : .65 });
    const overlay = svgNode(svg, 'rect', { class: 'pcb-grid', x: -2000, y: -2000,
      width: 4000, height: 4000, fill: `url(#${gridId}-${multiple})` });
    return { pattern, line, overlay, multiple };
  });
  const isolationLayer = svgNode(svg, 'g', { class: 'pcb-isolation-layer' });
  const airwiresLayer = svgNode(svg, 'g', { class: 'pcb-airwires-layer' });
  const tracesLayer = svgNode(svg, 'g', { class: 'pcb-traces-layer' });
  const featuresLayer = svgNode(svg, 'g', { class: 'pcb-features-layer' });
  const footprintsLayer = svgNode(svg, 'g', { class: 'pcb-footprints-layer' });
  const overlayLayer = svgNode(svg, 'g', { class: 'pcb-overlay-layer' });

  let selected = null;
  let drawing = false;
  let routeMode = false;
  let routeStart = null;
  let routeWaypoints = [];
  let routeCursor = null;
  let placeMode = '';
  let silkscreenDraft;
  let polygonPoints = [];
  let drcTraceIds = new Set();
  let drag = null;
  let currentPcb = null;
  let viewBox = null;
  let initialized = false;
  let bareBoard = false;
  let showIsolation = false;
  let autoRouting;
  const listeners = [];

  function listen(element, type, callback, options) {
    if (!element) return;
    element.addEventListener(type, callback, options);
    listeners.push(() => element.removeEventListener(type, callback, options));
  }

  function circuit() { return getDocument() || { components: [], wires: [] }; }
  function layout() { return normalizePcbRouting(circuit(), circuit().pcb); }
  function withLayoutChange(base, previous = currentPcb || layout()) {
    const next = normalizePcbRouting(circuit(), { ...previous, board: base.board,
      placements: base.placements });
    if (['vias', 'holes', 'texts'].some((list) =>
      next[list].length !== previous[list]?.length)) {
      throw new Error('Move placed vias, holes, or text before shrinking the board outline.');
    }
    return next;
  }
  function snapped(value) {
    const gridSize = currentPcb?.options?.gridSize || 0.5;
    return Math.round(value / gridSize) * gridSize;
  }

  function setView(next) {
    viewBox = next;
    svg.setAttribute('viewBox', `${next.x} ${next.y} ${next.width} ${next.height}`);
    renderGrid();
  }

  function renderGrid() {
    const step = currentPcb?.options.gridSize ?? 0.5;
    svg.dataset.gridMm = String(step);
    const pixelsPerMm = container.clientWidth / (viewBox?.width ?? 120);
    for (const { pattern, line, overlay, multiple } of gridPatterns) {
      const pitch = step * multiple;
      pattern.setAttribute('width', pitch);
      pattern.setAttribute('height', pitch);
      line.setAttribute('d', `M0 ${pitch}V0H${pitch}`);
      line.setAttribute('stroke-width', Math.min(pitch * .12, 0.85 / Math.max(0.01, pixelsPerMm)));
      overlay.style.display = pitch * pixelsPerMm >= 2.4 ? '' : 'none';
    }
  }

  function resetView() {
    const pcb = currentPcb || layout();
    const { width, height } = pcb.board;
    const rect = container.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    const aspect = Math.max(.5, rect.width / Math.max(1, rect.height));
    const margin = Math.max(7, Math.min(20, Math.max(width, height) * .1));
    const viewWidth = Math.max(MIN_VIEW_WIDTH, width + margin * 2,
      (height + margin * 2) * aspect);
    const viewHeight = viewWidth / aspect;
    setView({ x: (width - viewWidth) / 2, y: (height - viewHeight) / 2,
      width: viewWidth, height: viewHeight });
    initialized = true;
    return true;
  }

  function worldPoint(clientX, clientY) {
    const matrix = svg.getScreenCTM();
    if (!matrix) return null;
    const point = svg.createSVGPoint();
    point.x = clientX;
    point.y = clientY;
    const local = point.matrixTransform(matrix.inverse());
    return { x: local.x, y: local.y };
  }

  function normalizeSelection(value) {
    if (typeof value === 'string') return { kind: 'component', componentId: value };
    if (value?.kind === 'component' && typeof value.componentId === 'string') return value;
    if (value?.kind === 'trace' && typeof value.traceId === 'string') return value;
    if (value?.kind === 'feature' && ['via', 'hole', 'text'].includes(value.featureKind) &&
        typeof value.featureId === 'string') return value;
    return null;
  }

  function select(value) {
    const next = normalizeSelection(value);
    if (JSON.stringify(selected) === JSON.stringify(next)) return;
    selected = next;
    onSelect(next);
    for (const group of footprintsLayer.querySelectorAll('.pcb-footprint')) {
      group.classList.toggle('is-selected', next?.kind === 'component' &&
        group.dataset.componentId === next.componentId);
    }
    for (const group of tracesLayer.querySelectorAll('.pcb-trace-group')) {
      group.classList.toggle('is-selected', next?.kind === 'trace' &&
        group.dataset.traceId === next.traceId);
    }
    for (const group of featuresLayer.querySelectorAll('.pcb-feature')) {
      group.classList.toggle('is-selected', next?.kind === 'feature' &&
        group.dataset.featureId === next.featureId);
    }
    if (controls.rotate) controls.rotate.disabled = next?.kind !== 'component';
  }

  function renderBoard(board) {
    boardLayer.replaceChildren();
    const polygon = boardPolygon(board);
    const shadow = svgNode(boardLayer, 'polygon', {
      class: 'pcb-board-shadow', points: polygon,
      transform: 'translate(1 1.4)',
    });
    const face = svgNode(boardLayer, 'polygon', { class: 'pcb-board-face', points: polygon });
    svgNode(boardLayer, 'polygon', { class: 'pcb-board-outline', points: polygon });
    svgNode(boardLayer, 'circle', { class: 'pcb-board-origin', cx: 0, cy: 0, r: 1 });
    svgNode(boardLayer, 'text', {
      class: 'pcb-board-dimension', x: board.width / 2, y: -2.6,
    }, `${board.width} mm`);
    svgNode(boardLayer, 'text', {
      class: 'pcb-board-dimension', x: -4.5, y: board.height / 2,
      transform: `rotate(-90 -4.5 ${board.height / 2})`,
    }, `${board.height} mm`);
    const handle = svgNode(boardLayer, 'rect', {
      class: 'pcb-board-handle', x: board.width - 1.5, y: board.height - 1.5,
      width: 3, height: 3, rx: .65,
    });
    handle.dataset.hitKind = 'board-handle';
    face.dataset.hitKind = 'board-face';
    shadow.setAttribute('aria-hidden', 'true');
  }

  function renderAirwires(airwires) {
    airwiresLayer.replaceChildren();
    for (const wire of airwires) {
      if (!Number.isFinite(wire.from?.x) || !Number.isFinite(wire.from?.y) ||
          !Number.isFinite(wire.to?.x) || !Number.isFinite(wire.to?.y)) continue;
      const line = svgNode(airwiresLayer, 'line', {
        class: 'pcb-airwire', x1: wire.from.x, y1: wire.from.y,
        x2: wire.to.x, y2: wire.to.y,
      });
      svgNode(line, 'title', {}, `Unrouted connection ${wire.netId || ''}`.trim());
    }
  }

  function renderTraces(traces) {
    tracesLayer.replaceChildren();
    for (const trace of traces) {
      const active = selected?.kind === 'trace' && selected.traceId === trace.id;
      const group = svgNode(tracesLayer, 'g', {
        class: `pcb-trace-group${active ? ' is-selected' : ''}${drcTraceIds.has(trace.id) ? ' is-error' : ''}`,
      });
      group.dataset.traceId = trace.id;
      const path = trace.points.map((point) => `${point.x},${point.y}`).join(' ');
      const style = trace.layer === 'B.Cu' ? 'pcb-trace pcb-trace-back' : 'pcb-trace';
      svgNode(group, 'polyline', {
        class: style, points: path, fill: 'none', stroke: trace.color,
        'data-default-finish': trace.color === '#27a3a8' ? 'true' : 'false',
        'stroke-width': trace.width, 'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
      });
      const hit = svgNode(group, 'polyline', {
        class: 'pcb-trace-hit', points: path, fill: 'none',
        'stroke-width': Math.max(2.4, trace.width + 1.6),
      });
      hit.dataset.hitKind = 'trace';
      hit.dataset.traceId = trace.id;
      svgNode(group, 'title', {}, `${trace.id} · ${trace.layer} · ${trace.width} mm${trace.freeAngle ? ' · Double-click to add a bend' : ''}`);
      if (active) trace.points.forEach((point, index) => {
        if (index === 0 && !trace.from.junctionId || index === trace.points.length - 1 && !trace.to.junctionId) return;
        const handle = svgNode(group, 'circle', {
          class: 'pcb-trace-vertex', cx: point.x, cy: point.y, r: 1.05,
        });
        handle.dataset.hitKind = 'trace-vertex';
        handle.dataset.traceId = trace.id;
        handle.dataset.pointIndex = String(index);
      });
    }
  }

  function renderFeatures(pcb) {
    featuresLayer.replaceChildren();
    for (const via of pcb.vias) {
      const group = svgNode(featuresLayer, 'g', { class: 'pcb-feature pcb-via' });
      group.dataset.hitKind = 'feature';
      group.dataset.featureKind = 'via';
      group.dataset.featureId = via.id;
      if (selected?.featureId === via.id) group.classList.add('is-selected');
      svgNode(group, 'circle', { class: 'pcb-via-ring', cx: via.x, cy: via.y,
        r: via.diameter / 2 });
      svgNode(group, 'circle', { class: 'pcb-via-hole', cx: via.x, cy: via.y,
        r: via.drill / 2 });
      svgNode(group, 'title', {}, `Via ${via.id} · ${via.diameter} / ${via.drill} mm`);
    }
    for (const hole of pcb.holes) {
      const group = svgNode(featuresLayer, 'g', { class: 'pcb-feature pcb-hole' });
      group.dataset.hitKind = 'feature';
      group.dataset.featureKind = 'hole';
      group.dataset.featureId = hole.id;
      if (selected?.featureId === hole.id) group.classList.add('is-selected');
      if (hole.plated) svgNode(group, 'circle', { class: 'pcb-plated-hole',
        cx: hole.x, cy: hole.y, r: hole.diameter / 2 + .6 });
      svgNode(group, 'circle', { class: 'pcb-drill-hole', cx: hole.x, cy: hole.y,
        r: hole.diameter / 2 });
      svgNode(group, 'title', {}, `${hole.plated ? 'Plated' : 'Mounting'} hole ${hole.id} · ${hole.diameter} mm`);
    }
    for (const label of pcb.texts) {
      const group = svgNode(featuresLayer, 'g', { class: 'pcb-feature pcb-text' });
      group.dataset.hitKind = 'feature';
      group.dataset.featureKind = 'text';
      group.dataset.featureId = label.id;
      if (selected?.featureId === label.id) group.classList.add('is-selected');
      svgNode(group, 'text', { class: 'pcb-silkscreen-text', x: label.x, y: label.y,
        'font-size': label.size, transform: `rotate(${label.rotation} ${label.x} ${label.y})` },
      label.text);
      svgNode(group, 'title', {}, `Silkscreen text ${label.id} · ${label.layer}`);
    }
  }

  function padFor(ref) {
    if (ref?.viaId) return currentPcb?.vias?.find((via) => via.id === ref.viaId);
    return getPcbFootprints(circuit(), currentPcb).find((footprint) =>
      footprint.componentId === ref?.componentId)?.pads.find((pad) =>
        pad.pinId === ref?.pinId || pad.aliases?.includes(ref?.pinId));
  }

  function routeLeg(a, b, bendAngle) {
    const dx = b.x - a.x, dy = b.y - a.y;
    if (Math.abs(dx) < 1e-5 || Math.abs(dy) < 1e-5) return [a, b];
    if (bendAngle === 90) return [a, { x: b.x, y: a.y }, b];
    const diagonal = Math.min(Math.abs(dx), Math.abs(dy));
    return [a, { x: a.x + Math.sign(dx) * diagonal,
      y: a.y + Math.sign(dy) * diagonal }, b];
  }

  function renderRoutePreview() {
    if (!routeStart) return;
    overlayLayer.replaceChildren();
    const start = padFor(routeStart);
    if (!start) { routeStart = null; routeWaypoints = []; return; }
    const anchors = [start, ...routeWaypoints, routeCursor].filter(Boolean);
    const points = [];
    for (let index = 1; index < anchors.length; index += 1) {
      for (const point of routeLeg(anchors[index - 1], anchors[index],
        currentPcb.options.bendAngle)) {
        if (!points.length || points.at(-1).x !== point.x || points.at(-1).y !== point.y) {
          points.push(point);
        }
      }
    }
    if (points.length < 2) return;
    svgNode(overlayLayer, 'polyline', {
      class: 'pcb-trace-preview', points: points.map((point) =>
        `${point.x},${point.y}`).join(' '), fill: 'none',
      stroke: currentPcb.options.traceColor,
      'stroke-width': Math.max(0.35, currentPcb.options.traceWidth),
    });
  }

  function renderPolygonPreview(cursor = null) {
    overlayLayer.replaceChildren();
    const points = [...polygonPoints, cursor].filter(Boolean);
    if (points.length < 2) return;
    svgNode(overlayLayer, 'polyline', {
      class: 'pcb-draw-preview', points: points.map((point) =>
        `${point.x},${point.y}`).join(' '), fill: 'none',
    });
  }

  function renderFootprints(footprints) {
    footprintsLayer.replaceChildren();
    for (const [index, footprint] of footprints.entries()) {
      const width = Math.max(footprint.imported ? .6 : 2, finite(footprint.width, 6));
      const height = Math.max(footprint.imported ? .6 : 2, finite(footprint.height, 4));
      const rotation = finite(footprint.rotation, 0);
      const group = svgNode(footprintsLayer, 'g', {
        class: `pcb-footprint${selected?.kind === 'component' && selected.componentId === footprint.componentId ? ' is-selected' : ''}${footprint.footprintSource === 'unmapped' ? ' is-unmapped' : ''}`,
        transform: `translate(${footprint.x} ${footprint.y}) rotate(${rotation})`,
      });
      group.dataset.componentId = footprint.componentId;
      group.dataset.hitKind = 'component';
      const title = footprint.label || footprint.type || 'Component';
      svgNode(group, 'title', {}, footprint.imported ? `${footprint.reference} · ${title}` : `${title} · ${footprint.footprintId || 'No footprint assigned'}`);
      svgNode(group, 'rect', {
        class: 'pcb-footprint-body', x: -width / 2, y: -height / 2,
        width, height, rx: Math.min(1.3, height / 5),
      });
      for (const pad of footprint.pads || []) {
        const x = finite(pad.localX, finite(pad.x, footprint.x) - footprint.x);
        const y = finite(pad.localY, finite(pad.y, footprint.y) - footprint.y);
        const radius = (pad.diameter ?? 2.2) / 2;
        const padHit = pad.localRings?.length ? svgNode(group, 'path', {
          class: 'pcb-pad', 'fill-rule': 'evenodd',
          d: pad.localRings.map((ring) => `M${ring.map(({ x, y }) => `${x} ${y}`).join('L')}Z`).join(''),
        }) : svgNode(group, 'circle', {
          class: 'pcb-pad', cx: x, cy: y, r: radius,
        });
        if (pad.mechanical) {
          padHit.setAttribute('class', 'pcb-pad-hole');
          continue;
        }
        padHit.dataset.hitKind = 'pad';
        padHit.dataset.componentId = footprint.componentId;
        padHit.dataset.pinId = pad.pinId;
        svgNode(padHit, 'title', {}, `${footprint.componentId}:${pad.label} · pad ${pad.number}`);
        if (pad.localDrill?.path) {
          svgNode(group, 'polyline', { class: 'pcb-pad-hole', points: pad.localDrill.path.map(({ x, y }) => `${x},${y}`).join(' '),
            stroke: '#283b3c', 'stroke-width': pad.drill, 'stroke-linecap': 'round' });
        } else if (pad.drill !== 0) svgNode(group, 'circle', { class: 'pcb-pad-hole', cx: pad.localDrill?.x ?? x, cy: pad.localDrill?.y ?? y,
          r: (pad.drill ?? .8) / 2 });
      }
      const originalId = String(footprint.componentId || '');
      const reference = footprint.reference || (/^[A-Za-z]{1,5}\d{1,4}$/.test(originalId)
        ? originalId : `${String(title).charAt(0).toUpperCase() || 'U'}${index + 1}`);
      svgNode(group, 'text', { class: 'pcb-footprint-label', x: 0, y: 0 }, reference);
    }
    if (!footprints.length) {
      svgNode(footprintsLayer, 'text', {
        class: 'pcb-empty-label', x: currentPcb.board.width / 2,
        y: currentPcb.board.height / 2,
      }, 'Add components in Schematic to place them here');
    }
  }

  function render(pcb) {
    currentPcb = normalizePcbRouting(circuit(), pcb);
    pcb = currentPcb;
    const documentValue = circuit();
    const footprints = getPcbFootprints(documentValue, pcb);
    const airwires = getRemainingPcbAirwires(documentValue, pcb);
    svg.dataset.bare = String(bareBoard);
    svg.style.setProperty('--pcb-mask', pcb.options.solderMaskColor);
    renderBoard(pcb.board);
    renderGrid();
    isolationLayer.replaceChildren();
    for (const cutout of pcb.native?.cutouts ?? []) {
      svgNode(isolationLayer, 'polygon', { points: cutout.map(({ x, y }) => `${x},${y}`).join(' '),
        class: 'pcb-native-cutout', 'pointer-events': 'none' });
    }
    for (const { layer, rings } of pcb.native?.copper ?? []) {
      if (layer !== pcb.options.copperLayer) continue;
      const d = rings.map((path) => `M${path.map(({ x, y }) => `${x} ${y}`).join('L')}Z`).join('');
      svgNode(isolationLayer, 'path', { class: 'pcb-native-copper', d, 'fill-rule': 'evenodd', 'pointer-events': 'none' });
    }
    if (showIsolation) {
      const { isolation } = getPcbLayerGeometry(pcb, footprints, pcb.options.copperLayer);
      const d = pcbPolygonPath(isolation);
      if (d) svgNode(isolationLayer, 'path', { class: 'pcb-isolation', d, 'fill-rule': 'evenodd' });
    }
    renderAirwires(airwires);
    renderTraces(pcb.traces);
    renderFeatures(pcb);
    renderFootprints(footprints);
    renderRoutePreview();
    if (controls.width && document.activeElement !== controls.width) controls.width.value = String(pcb.board.width);
    if (controls.height && document.activeElement !== controls.height) controls.height.value = String(pcb.board.height);
    if (controls.boardText) controls.boardText.textContent = `${pcb.board.width} × ${pcb.board.height} mm`;
    if (controls.componentCount) controls.componentCount.textContent = String(footprints.length);
    if (controls.airwireCount) controls.airwireCount.textContent = String(airwires.length);
    if (controls.rotate) controls.rotate.disabled = selected?.kind !== 'component';
    for (const [name, input] of Object.entries(controls.optionInputs)) {
      if (input?.type === 'checkbox') input.checked = pcb.options[name];
      else if (input && document.activeElement !== input) input.value = String(pcb.options[name]);
    }
    if (cncCopperLayer) cncCopperLayer.value = pcb.options.copperLayer;
    for (const input of [controls.workspaceGrid, controls.optionInputs.gridSize]) {
      if (!input) continue;
      const value = String(pcb.options.gridSize);
      if (![...input.options].some((option) => option.value === value)) input.add(new Option(`${value} mm`, value));
      input.value = value;
    }
    const traceColorValue = document.getElementById('pcbTraceColorValue');
    const maskColorValue = document.getElementById('pcbMaskColorValue');
    if (traceColorValue) traceColorValue.textContent = pcb.options.traceColor.toUpperCase();
    if (maskColorValue) maskColorValue.textContent = pcb.options.solderMaskColor.toUpperCase();
    if (!initialized) resetView();
  }

  function update() {
    const documentValue = circuit();
    const pcb = normalizePcbRouting(documentValue, documentValue.pcb);
    if (currentPcb && JSON.stringify(currentPcb) !== JSON.stringify(pcb)) {
      drcTraceIds = new Set();
      if (controls.drcReport) controls.drcReport.hidden = true;
    }
    if (selected?.kind === 'component' && !pcb.placements.some((item) =>
      item.componentId === selected.componentId) || selected?.kind === 'trace' &&
      !pcb.traces.some((item) => item.id === selected.traceId) ||
      selected?.kind === 'feature' && !pcb[`${selected.featureKind}s`]?.some((item) =>
        item.id === selected.featureId)) select(null);
    render(pcb);
  }

  function propose(pcb) {
    if (!pcb) return false;
    const next = normalizePcbRouting(circuit(), { ...(currentPcb || layout()), ...pcb });
    if (JSON.stringify(next) === JSON.stringify(layout())) return true;
    drcTraceIds = new Set();
    if (controls.drcReport) controls.drcReport.hidden = true;
    if (onChange(next) === false) {
      render(layout());
      routeHint('Placement blocked by trace clearance.', true);
      return false;
    }
    return true;
  }

  function showSidebar(which) {
    for (const { name, tab, panel } of sidebar) {
      const active = name === which;
      panel.hidden = !active;
      tab.tabIndex = active ? 0 : -1;
      tab.setAttribute('aria-selected', String(active));
    }
  }

  function routeHint(message, error = false, batch = false) {
    if (!controls.routeHint) return;
    controls.routeHint.textContent = message;
    controls.routeHint.classList.toggle('is-error', error);
    controls.routeHint.toggleAttribute('data-batch', batch);
  }

  function pcbRevision(document) {
    return JSON.stringify([document.pcb, document.wires,
      document.components.map((part) => [part.id, part.type, part.params])]);
  }

  function endAutoRoute() {
    autoRouting?.worker?.terminate();
    autoRouting = null;
    controls.routeAll.textContent = 'Auto Route All';
    controls.compact.textContent = 'Compact Automagic';
  }

  async function startAutoRoute(compact = false) {
    if (autoRouting) {
      endAutoRoute();
      routeHint('Auto routing canceled.', false, true);
      return;
    }
    routeMode = false;
    controls.route.setAttribute('aria-pressed', 'false');
    clearRoute();
    deactivateDraw();
    placeMode = '';
    polygonPoints = [];
    controls.place.value = '';
    svg.classList.remove('is-placing');
    const document = circuit();
    const run = { revision: pcbRevision(document), document };
    autoRouting = run;
    (compact ? controls.compact : controls.routeAll).textContent = compact ? 'Cancel Compact Automagic' : 'Cancel Auto Route';
    routeHint(compact ? 'Packing footprints and checking routes…' : 'Finding clear paths…', false, true);
    try {
      const { default: RouteWorker } = await import('./pcbRouteWorker.js?worker&inline');
      if (autoRouting !== run) return;
      const worker = run.worker = new RouteWorker();
      worker.addEventListener('message', ({ data }) => {
        if (autoRouting !== run) return;
        if (data.type === 'progress') {
          const stage = compact ? `Layout ${data.candidate} of ${data.candidates} · ` : '';
          routeHint(`${stage}${data.retry ? 'Trying blocked nets first' : 'Auto routing'} · ${data.routed} of ${data.total} connected · ${data.vias} vias`, false, true);
          return;
        }
        endAutoRoute();
        if (data.type === 'error') { routeHint(data.message, true, true); return; }
        if (circuit() !== run.document || pcbRevision(circuit()) !== run.revision) {
          routeHint('The board changed during auto routing. Run Auto Route All again.', true, true);
          return;
        }
        if ((data.routed || compact) && !propose(data.pcb)) return;
        if (compact && data.packed) resetView();
        const remaining = data.remaining.length;
        const message = data.total
          ? `${data.routed} connected · ${data.vias} vias · ${remaining} still unrouted`
          : 'All connections are already routed.';
        const netNames = [...new Set(data.remaining.map((wire) => wire.netName))];
        const blocked = netNames.length ? ` (${netNames.slice(0, 4).join(', ')}${netNames.length > 4 ? ', …' : ''})` : '';
        const prefix = !compact ? '' : data.packed ? `Board fitted to ${data.pcb.board.width} × ${data.pcb.board.height} mm · ` :
          data.locked ? 'Existing board geometry preserved · ' : 'Existing placement kept · ';
        routeHint(prefix + message + blocked, Boolean(remaining), true);
      });
      worker.addEventListener('error', () => {
        if (autoRouting !== run) return;
        endAutoRoute();
        routeHint('Auto routing could not complete.', true, true);
      });
      worker.postMessage({ document, compact });
    } catch (error) {
      if (autoRouting !== run) return;
      endAutoRoute();
      routeHint(error.message, true, true);
    }
  }

  function clearRoute() {
    routeStart = null;
    routeWaypoints = [];
    routeCursor = null;
    overlayLayer.replaceChildren();
    routeHint('Click a pad to start a trace');
  }

  function deactivateDraw() {
    drawing = false;
    svg.classList.remove('is-drawing');
    if (controls.draw) controls.draw.setAttribute('aria-pressed', 'false');
  }

  function finishPolygon() {
    if (placeMode !== 'polygon' || polygonPoints.length < 3) return;
    try {
      const next = withLayoutChange(setPcbPolygon(circuit(), currentPcb, polygonPoints));
      polygonPoints = [];
      overlayLayer.replaceChildren();
      placeMode = '';
      controls.place.value = '';
      svg.classList.remove('is-placing');
      propose(next);
      routeHint('Polygon board outline placed');
    } catch (error) { routeHint(error.message, true); }
  }

  function choosePad(ref, point) {
    const refLabel = ref.viaId || `${ref.componentId}:${ref.pinId}`;
    if (!routeStart) {
      routeStart = ref;
      routeWaypoints = [];
      routeCursor = point;
      routeHint(`Routing from ${refLabel} · click destination pad or via; add bends if needed`);
      renderRoutePreview();
      return;
    }
    try {
      const { traceWidth, traceColor, copperLayer, bendAngle } = currentPcb.options;
      const next = routePcbPads(circuit(), currentPcb, routeStart, ref, {
        waypoints: routeWaypoints, width: traceWidth, color: traceColor, layer: copperLayer, bendAngle,
      });
      const traceId = next.traces.at(-1)?.id;
      clearRoute();
      propose(next);
      if (traceId) select({ kind: 'trace', traceId });
      routeHint(`Trace ${traceId} placed · click another pad or via to route`);
    } catch (error) {
      routeHint(error.message, true);
    }
  }

  function pointerDown(event) {
    if (event.button !== 0 && event.button !== 1 && event.button !== 2) return;
    const point = worldPoint(event.clientX, event.clientY);
    if (!point) return;
    const target = event.target.closest?.('[data-hit-kind]');
    const hit = target && svg.contains(target) ? target.dataset.hitKind : null;
    event.preventDefault();
    svg.focus({ preventScroll: true });
    svg.setPointerCapture(event.pointerId);
    if (event.button === 1 || event.button === 2 || event.shiftKey && !drawing) {
      drag = { kind: 'pan', pointerId: event.pointerId,
        clientX: event.clientX, clientY: event.clientY, view: { ...viewBox } };
      svg.classList.add('is-panning');
      return;
    }
    if (placeMode === 'polygon') {
      const vertex = { x: snapped(point.x), y: snapped(point.y) };
      if (!polygonPoints.length || Math.hypot(vertex.x - polygonPoints.at(-1).x,
        vertex.y - polygonPoints.at(-1).y) > .05) polygonPoints.push(vertex);
      renderPolygonPreview();
      routeHint(`${polygonPoints.length} outline points · double-click to finish`);
      return;
    }
    if (placeMode && placeMode !== 'rectangle') {
      const kind = placeMode === 'plated-hole' ? 'hole' : placeMode;
      try {
        const next = addPcbFeature(circuit(), currentPcb, kind,
          snapped(point.x), snapped(point.y),
          placeMode === 'plated-hole' ? { plated: true } : kind === 'text' && silkscreenDraft ? { text: silkscreenDraft } : {});
        const list = kind === 'via' ? 'vias' : kind === 'hole' ? 'holes' : 'texts';
        const featureId = next[list].at(-1).id;
        propose(next);
        placeMode = '';
        silkscreenDraft = undefined;
        controls.place.value = '';
        svg.classList.remove('is-placing');
        select({ kind: 'feature', featureKind: kind, featureId });
        routeHint(`${kind === 'text' ? 'Silkscreen text' : kind === 'via' ? 'Via' : 'Drill hole'} ${featureId} placed · choose Properties to edit`);
      } catch (error) { routeHint(error.message, true); }
      return;
    }
    if (drawing) {
      drag = { kind: 'draw', pointerId: event.pointerId, start: point,
        draft: currentPcb, moved: false };
      return;
    }
    if (hit === 'board-handle') {
      drag = { kind: 'board', pointerId: event.pointerId,
        draft: currentPcb, moved: false };
      return;
    }
    const pad = hit === 'pad' && { componentId: target.dataset.componentId, pinId: target.dataset.pinId };
    if (pad && (routeMode || routeStart) || hit === 'feature' && target.dataset.featureKind === 'via' && routeMode) {
      choosePad(pad || { viaId: target.dataset.featureId }, point);
      return;
    }
    if (routeStart && event.button === 0) {
      routeWaypoints.push({ x: snapped(point.x), y: snapped(point.y) });
      routeCursor = point;
      routeHint(`${routeWaypoints.length} bend${routeWaypoints.length === 1 ? '' : 's'} · click a destination pad`);
      renderRoutePreview();
      return;
    }
    if (hit === 'trace-vertex') {
      const traceId = target.dataset.traceId;
      select({ kind: 'trace', traceId });
      drag = { kind: 'trace-vertex', pointerId: event.pointerId,
        traceId, pointIndex: Number(target.dataset.pointIndex),
        initial: currentPcb, draft: currentPcb, moved: false };
      svg.classList.add('is-dragging');
      return;
    }
    if (hit === 'trace') {
      select({ kind: 'trace', traceId: target.dataset.traceId });
      return;
    }
    if (hit === 'feature') {
      const featureKind = target.dataset.featureKind;
      const featureId = target.dataset.featureId;
      const list = featureKind === 'via' ? 'vias' : featureKind === 'hole' ? 'holes' : 'texts';
      const feature = currentPcb[list].find((item) => item.id === featureId);
      select({ kind: 'feature', featureKind, featureId });
      if (feature) {
        drag = { kind: 'feature', pointerId: event.pointerId, featureKind, featureId,
          offsetX: point.x - feature.x, offsetY: point.y - feature.y,
          draft: currentPcb, moved: false };
        svg.classList.add('is-dragging');
      }
      return;
    }
    if (hit === 'component' || pad) {
      const componentId = target.dataset.componentId;
      const footprint = getPcbFootprints(circuit(), currentPcb)
        .find((entry) => entry.componentId === componentId);
      select({ kind: 'component', componentId });
      if (!footprint) return;
      drag = { kind: 'component', pointerId: event.pointerId, componentId,
        offsetX: point.x - footprint.x, offsetY: point.y - footprint.y,
        ...(pad && !footprint.imported && { pendingPad: pad, clientX: event.clientX, clientY: event.clientY }),
        draft: currentPcb, moved: false };
      svg.classList.add('is-dragging');
      return;
    }
    select(null);
    drag = { kind: 'pan', pointerId: event.pointerId,
      clientX: event.clientX, clientY: event.clientY, view: { ...viewBox } };
    svg.classList.add('is-panning');
  }

  function pointerMove(event) {
    if (!drag) {
      if (placeMode === 'polygon') {
        const point = worldPoint(event.clientX, event.clientY);
        if (point) renderPolygonPreview({ x: snapped(point.x), y: snapped(point.y) });
      }
      if (routeStart) {
        const point = worldPoint(event.clientX, event.clientY);
        if (point) { routeCursor = { x: snapped(point.x), y: snapped(point.y) }; renderRoutePreview(); }
      }
      return;
    }
    if (drag.pointerId !== event.pointerId) return;
    if (drag.kind === 'pan') {
      const rect = svg.getBoundingClientRect();
      setView({ ...drag.view,
        x: drag.view.x - (event.clientX - drag.clientX) * drag.view.width / Math.max(1, rect.width),
        y: drag.view.y - (event.clientY - drag.clientY) * drag.view.height / Math.max(1, rect.height),
      });
      return;
    }
    const point = worldPoint(event.clientX, event.clientY);
    if (!point) return;
    if (drag.kind === 'trace-vertex') {
      try {
        const next = movePcbTraceVertex(circuit(), drag.initial, drag.traceId,
          drag.pointIndex, snapped(point.x), snapped(point.y));
        if (JSON.stringify(next) !== JSON.stringify(drag.draft)) {
          drag.draft = next;
          drag.moved = true;
          render(next);
        }
      } catch (error) { routeHint(error.message, true); }
      return;
    }
    if (drag.kind === 'feature') {
      try {
        const next = normalizePcbRouting(circuit(), updatePcbFeature(circuit(),
          drag.draft, drag.featureKind, drag.featureId,
          { x: snapped(point.x - drag.offsetX), y: snapped(point.y - drag.offsetY) }));
        if (JSON.stringify(next) !== JSON.stringify(drag.draft)) {
          drag.draft = next;
          drag.moved = true;
          render(next);
        }
      } catch (error) { routeHint(error.message, true); }
      return;
    }
    if (drag.kind === 'component') {
      if (drag.pendingPad) {
        if (Math.hypot(event.clientX - drag.clientX, event.clientY - drag.clientY) < 5) return;
        delete drag.pendingPad;
      }
      let next;
      try { next = withLayoutChange(movePcbComponent(circuit(), drag.draft, drag.componentId,
        snapped(point.x - drag.offsetX), snapped(point.y - drag.offsetY)), drag.draft); }
      catch (error) { routeHint(error.message, true); return; }
      if (JSON.stringify(next) !== JSON.stringify(drag.draft)) {
        drag.draft = next;
        drag.moved = true;
        render(next);
      }
      return;
    }
    if (drag.kind === 'board') {
      let next;
      try { next = withLayoutChange(resizePcbBoard(circuit(), drag.draft,
        boardDimension(point.x), boardDimension(point.y)), drag.draft); }
      catch (error) { routeHint(error.message, true); return; }
      if (JSON.stringify(next) !== JSON.stringify(drag.draft)) {
        drag.draft = next;
        drag.moved = true;
        render(next);
      }
      return;
    }
    if (drag.kind === 'draw') {
      const width = boardDimension(Math.abs(point.x - drag.start.x));
      const height = boardDimension(Math.abs(point.y - drag.start.y));
      overlayLayer.replaceChildren();
      svgNode(overlayLayer, 'rect', {
        class: 'pcb-draw-preview', x: 0, y: 0, width, height, rx: .8,
      });
      try {
        drag.draft = withLayoutChange(resizePcbBoard(circuit(), currentPcb, width, height));
        drag.moved = true;
      } catch (error) { routeHint(error.message, true); drag.moved = false; }
    }
  }

  function pointerUp(event) {
    if (!drag || drag.pointerId !== event.pointerId) {
      if (svg.hasPointerCapture(event.pointerId)) svg.releasePointerCapture(event.pointerId);
      return;
    }
    if (svg.hasPointerCapture(event.pointerId)) svg.releasePointerCapture(event.pointerId);
    overlayLayer.replaceChildren();
    svg.classList.remove('is-dragging', 'is-panning');
    const completed = drag;
    drag = null;
    if (completed.kind === 'draw') {
      deactivateDraw();
      placeMode = '';
      controls.place.value = '';
      svg.classList.remove('is-placing');
    }
    if (completed.moved && completed.kind !== 'pan') propose(completed.draft);
    else if (completed.kind === 'draw') render(currentPcb);
    else if (completed.pendingPad && event.type === 'pointerup') {
      const point = worldPoint(event.clientX, event.clientY);
      if (point) choosePad(completed.pendingPad, point);
    }
  }

  function resizeFromInputs() {
    const value = currentPcb || layout();
    const inputDimension = (control, fallback) => {
      const raw = control?.value.trim();
      const parsed = raw ? Number(raw) : NaN;
      return Number.isFinite(parsed) ? clampBoardDimension(parsed) : fallback;
    };
    const width = inputDimension(controls.width, value.board.width);
    const height = inputDimension(controls.height, value.board.height);
    if (controls.width) controls.width.value = String(width);
    if (controls.height) controls.height.value = String(height);
    try { propose(withLayoutChange(resizePcbBoard(circuit(), value, width, height), value)); }
    catch (error) { routeHint(error.message, true); }
    update();
  }

  listen(svg, 'pointerdown', pointerDown);
  listen(svg, 'dblclick', (event) => { event.preventDefault(); finishPolygon(); });
  listen(svg, 'pointermove', pointerMove);
  listen(svg, 'dblclick', (event) => {
    const traceId = event.target.closest('[data-trace-id]')?.dataset.traceId;
    if (!traceId || !currentPcb?.traces.some((trace) => trace.id === traceId && trace.freeAngle)) return;
    const cursor = worldPoint(event.clientX, event.clientY);
    if (cursor && propose(insertPcbTraceBend(circuit(), currentPcb, traceId, cursor))) {
      select({ kind: 'trace', traceId });
      routeHint('Drag the bend handle to reshape this trace.', false, true);
    }
  });
  listen(svg, 'pointerup', pointerUp);
  listen(svg, 'pointercancel', (event) => {
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (svg.hasPointerCapture(event.pointerId)) svg.releasePointerCapture(event.pointerId);
    if (drag.kind === 'draw') deactivateDraw();
    drag = null;
    overlayLayer.replaceChildren();
    svg.classList.remove('is-dragging', 'is-panning');
    update();
  });
  listen(svg, 'contextmenu', (event) => event.preventDefault());
  listen(svg, 'wheel', (event) => {
    event.preventDefault();
    const point = worldPoint(event.clientX, event.clientY);
    if (!point || !viewBox) return;
    const scale = Math.exp(event.deltaY * .001);
    const width = Math.min(MAX_VIEW_WIDTH, Math.max(MIN_VIEW_WIDTH, viewBox.width * scale));
    const height = viewBox.height * width / viewBox.width;
    const fractionX = (point.x - viewBox.x) / viewBox.width;
    const fractionY = (point.y - viewBox.y) / viewBox.height;
    setView({ x: point.x - fractionX * width, y: point.y - fractionY * height,
      width, height });
  }, { passive: false });
  listen(svg, 'keydown', (event) => {
    if (event.key === 'Escape' && (drawing || routeStart || routeMode || placeMode)) {
      event.preventDefault();
      event.stopPropagation();
      deactivateDraw();
      clearRoute();
      routeMode = false;
      placeMode = '';
      polygonPoints = [];
      controls.place.value = '';
      svg.classList.remove('is-placing');
      controls.route?.setAttribute('aria-pressed', 'false');
      if (drag?.kind === 'draw') {
        if (svg.hasPointerCapture(drag.pointerId)) svg.releasePointerCapture(drag.pointerId);
        drag = null;
      }
      overlayLayer.replaceChildren();
      return;
    }
    if (event.key.toLowerCase() === 'r' && selected?.kind === 'component') {
      event.preventDefault();
      event.stopPropagation();
      const placed = (currentPcb || layout()).placements.find((item) =>
        item.componentId === selected.componentId);
      if (placed) propose(withLayoutChange(rotatePcbComponent(circuit(), currentPcb,
        selected.componentId, (placed.rotation + 90) % 360)));
    }
  });
  listen(controls.draw, 'click', () => {
    placeMode = '';
    polygonPoints = [];
    controls.place.value = '';
    svg.classList.remove('is-placing');
    drawing = !drawing;
    svg.classList.toggle('is-drawing', drawing);
    controls.draw.setAttribute('aria-pressed', String(drawing));
    if (drawing) svg.focus({ preventScroll: true });
  });
  listen(controls.arrange, 'click', () => propose(withLayoutChange(
    autoArrangePcb(circuit(), currentPcb || layout()))));
  listen(controls.rotate, 'click', () => {
    if (selected?.kind !== 'component') return;
    const placed = (currentPcb || layout()).placements.find((item) =>
      item.componentId === selected.componentId);
    if (placed) propose(withLayoutChange(rotatePcbComponent(circuit(), currentPcb,
      selected.componentId, (placed.rotation + 90) % 360)));
  });
  listen(controls.route, 'click', () => {
    placeMode = '';
    polygonPoints = [];
    controls.place.value = '';
    svg.classList.remove('is-placing');
    routeMode = !routeMode;
    controls.route.setAttribute('aria-pressed', String(routeMode));
    if (!routeMode) clearRoute();
    else {
      deactivateDraw();
      routeHint('Click a pad to start a trace');
      svg.focus({ preventScroll: true });
    }
  });
  listen(controls.routeAll, 'click', () => startAutoRoute());
  listen(controls.compact, 'click', () => startAutoRoute(true));
  listen(controls.check, 'click', () => {
    const report = validatePcbRouting(circuit(), currentPcb || layout());
    drcTraceIds = new Set(report.issues.flatMap((issue) => [issue.traceId, issue.otherTraceId]).filter(Boolean));
    const holder = controls.drcReport;
    if (holder) {
      holder.replaceChildren();
      const heading = document.createElement('strong');
      heading.textContent = report.issues.length
        ? `${report.issues.length} clearance or routing issue${report.issues.length === 1 ? '' : 's'}`
        : 'No trace clearance issues found';
      holder.append(heading);
      const remaining = document.createElement('span');
      remaining.textContent = `${report.remainingAirwires} unrouted connection${report.remainingAirwires === 1 ? '' : 's'}. Footprints are provisional; run final DRC in CAD.`;
      holder.append(remaining);
      if (report.issues.length) {
        const list = document.createElement('ul');
        for (const issue of report.issues.slice(0, 20)) {
          const item = document.createElement('li');
          item.textContent = issue.message;
          list.append(item);
        }
        holder.append(list);
      }
      holder.classList.toggle('has-issues', Boolean(report.issues.length));
      holder.hidden = false;
    }
    showSidebar('options');
    renderTraces((currentPcb || layout()).traces);
    routeHint(report.issues.length ? `Board check found ${report.issues.length} issue(s)` :
      `Board check clear · ${report.remainingAirwires} unrouted`);
  });
  function beginPlacement(text) {
    silkscreenDraft = text;
    placeMode = controls.place.value;
    polygonPoints = [];
    routeMode = false;
    controls.route.setAttribute('aria-pressed', 'false');
    clearRoute();
    deactivateDraw();
    drawing = placeMode === 'rectangle';
    svg.classList.toggle('is-drawing', drawing);
    svg.classList.toggle('is-placing', Boolean(placeMode));
    if (drawing) controls.draw.setAttribute('aria-pressed', 'true');
    if (placeMode) {
      document.getElementById('pcbView2d')?.click();
      routeHint(placeMode === 'polygon' ? 'Click outline corners · double-click to finish' :
        placeMode === 'rectangle' ? 'Drag to draw a rectangular board outline' :
          text ? 'Click the board to place the selected text' : 'Click the board to place this item');
      svg.focus({ preventScroll: true });
    }
  }
  listen(controls.place, 'change', () => beginPlacement());
  for (const [index, { name, tab }] of sidebar.entries()) {
    listen(tab, 'click', () => showSidebar(name));
    listen(tab, 'keydown', (event) => {
      const target = { ArrowLeft: (index + sidebar.length - 1) % sidebar.length,
        ArrowRight: (index + 1) % sidebar.length, Home: 0, End: sidebar.length - 1 }[event.key];
      if (target === undefined) return;
      event.preventDefault();
      showSidebar(sidebar[target].name);
      sidebar[target].tab.focus();
    });
  }
  for (const [name, input] of [...Object.entries(controls.optionInputs), ['copperLayer', cncCopperLayer]]) {
    listen(input, 'change', () => {
      if (name === 'isolationWidth' && !input.checkValidity()) {
        input.value = String((currentPcb || layout()).options.isolationWidth);
        routeHint('Enter an isolation width from 0 to 5 mm per side.', true, true);
        return;
      }
      const raw = input.value;
      const value = input.type === 'checkbox' ? input.checked : input.type === 'number' || name === 'bendAngle' ||
        name === 'gridSize' ? Number(raw) : raw;
      const next = updatePcbOptions(circuit(), currentPcb || layout(), { [name]: value });
      if (input.type !== 'checkbox') input.value = String(next.options[name]);
      if (propose(next)) render(next);
    });
  }
  listen(controls.workspaceGrid, 'change', () => {
    const next = updatePcbOptions(circuit(), currentPcb || layout(), { gridSize: Number(controls.workspaceGrid.value) });
    if (propose(next)) render(next);
  });
  listen(controls.fit, 'click', resetView);
  listen(controls.fitBoard, 'click', () => {
    const pcb = layout();
    if (pcb.board.shape === 'polygon' && !window.confirm('Replace the custom board outline with a rectangle fitted around its contents?')) return;
    try {
      const fitted = fitPcbBoardToContents(circuit(), pcb);
      if (propose(fitted)) {
        resetView();
        routeHint(`Board fitted to ${fitted.board.width} × ${fitted.board.height} mm.`, false, true);
      }
    } catch (error) { routeHint(error.message, true, true); }
  });
  listen(controls.width, 'change', resizeFromInputs);
  listen(controls.height, 'change', resizeFromInputs);

  showSidebar('properties');
  update();
  return {
    update, resetView, setSelection: select, showSidebar,
    placeText(text) {
      const line = text.trim().replace(/\s+/g, ' ');
      if (line.length > 80) throw new Error('Select up to 80 characters for a PCB silkscreen label.');
      controls.place.value = 'text';
      beginPlacement(line);
    },
    setPresentation(presentation) {
      ({ bareBoard, showIsolation } = presentation);
      if (currentPcb) render(currentPcb);
    },
    destroy() {
      if (autoRouting) endAutoRoute();
      for (const remove of listeners) remove();
      svg.remove();
    },
  };
}
