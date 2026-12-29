import { isConnectable, isPlanningTask, planningKinds, planningStatuses, planningTabs } from './planningModel.js';
import { motionEnabled } from './interfaceMotion.js';

const svg = (tag, attributes = {}) => {
  const element = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  return element;
};
const clamp = (n, low, high) => Math.min(high, Math.max(low, n));
const rounded = (n) => Math.round(n * 10) / 10;
const port = ({ x, y, w, h }, output) => [x + (output ? w : 0), y + h / 2];
const button = (action, text) => {
  const node = document.createElement('button');
  node.type = 'button'; node.dataset.plan = action; node.textContent = text;
  return node;
};

function route(a, b) {
  const [x, y] = a, [endX, endY] = b;
  if (endX - x >= 38) {
    const r = Math.min(12, Math.abs(endY - y) / 2), mid = (x + endX) / 2, turn = Math.sign(endY - y);
    return { d: `M${x} ${y}H${mid - r}Q${mid} ${y} ${mid} ${y + r * turn}V${endY - r * turn}Q${mid} ${endY} ${mid + r} ${endY}H${endX}`,
      label: [mid, (y + endY) / 2] };
  }
  const outer = Math.max(y, endY) + 108, right = x + 24, left = endX - 24;
  return { d: `M${x} ${y}H${right - 9}Q${right} ${y} ${right} ${y + 9}V${outer - 9}Q${right} ${outer} ${right - 9} ${outer}H${left + 9}Q${left} ${outer} ${left} ${outer - 9}V${endY + 9}Q${left} ${endY} ${left + 9} ${endY}H${endX}`,
    label: [(left + right) / 2, outer] };
}

export function createPlanningCanvas(canvas, callbacks) {
  const world = canvas.querySelector('.planning-world');
  const wires = canvas.querySelector('.planning-wires');
  const cards = canvas.querySelector('.planning-cards');
  const sections = canvas.querySelector('.planning-sections');
  const edgeNodes = new Map(), blockNodes = new Map();
  const draft = svg('path', { class: 'planning-draft', 'marker-end': 'url(#planning-arrow-selected)' });
  wires.append(draft);
  let board, state, gesture, preview = new Map(), hoveredPoint;
  let x = 0, y = 0, scale = 1, frame, cameraFrame;
  const local = (event) => {
    const rect = canvas.getBoundingClientRect();
    return [event.clientX - rect.x, event.clientY - rect.y];
  };
  const fromScreen = ([a, b]) => [(a - x) / scale, (b - y) / scale];
  const blockAt = (id) => preview.get(id) ?? board.blocks.find((block) => block.id === id);
  let notifyZoom = 0;
  function camera() {
    world.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
    canvas.style.setProperty('--planning-grid-size', `${24 * scale}px`);
    canvas.style.setProperty('--planning-grid-x', `${x}px`);
    canvas.style.setProperty('--planning-grid-y', `${y}px`);
    if (notifyZoom !== scale) { notifyZoom = scale; callbacks.zoom(Math.round(scale * 100)); }
  }
  function setCamera(nextX, nextY, nextScale, smooth = false) {
    cancelAnimationFrame(cameraFrame);
    if (!smooth || !motionEnabled()) {
      x = nextX; y = nextY; scale = nextScale;
      camera();
      return;
    }
    const start = performance.now(), oldX = x, oldY = y, oldScale = scale;
    const step = (now) => {
      const progress = clamp((now - start) / 170, 0, 1);
      const eased = 1 - (1 - progress) ** 3;
      x = oldX + (nextX - oldX) * eased;
      y = oldY + (nextY - oldY) * eased;
      scale = oldScale + (nextScale - oldScale) * eased;
      camera();
      if (progress < 1) cameraFrame = requestAnimationFrame(step);
    };
    cameraFrame = requestAnimationFrame(step);
  }
  function zoom(factor, at, smooth = false) {
    const anchor = at ?? [canvas.clientWidth / 2, canvas.clientHeight / 2];
    const [u, v] = fromScreen(anchor), nextScale = clamp(scale * factor, .22, 2.5);
    setCamera(anchor[0] - u * nextScale, anchor[1] - v * nextScale, nextScale, smooth);
  }
  function fit(smooth = false) {
    if (!canvas.clientWidth || !canvas.clientHeight) return;
    if (!board?.blocks.length) {
      setCamera(0, 0, 1, smooth);
    } else {
      const west = Math.min(...board.blocks.map(({ x }) => x)), east = Math.max(...board.blocks.map(({ x, w }) => x + w));
      const north = Math.min(...board.blocks.map(({ y }) => y)), south = Math.max(...board.blocks.map(({ y, h }) => y + h));
      const nextScale = clamp(Math.min((canvas.clientWidth - 100) / (east - west), (canvas.clientHeight - 108) / (south - north)), .22, 1.25);
      setCamera((canvas.clientWidth - (west + east) * nextScale) / 2,
        (canvas.clientHeight - (north + south) * nextScale) / 2, nextScale, smooth);
    }
  }
  function focusBlock(block) {
    const [cx, cy] = [x + (block.x + block.w / 2) * scale, y + (block.y + block.h / 2) * scale];
    if (cx > 60 && cx < canvas.clientWidth - 60 && cy > 60 && cy < canvas.clientHeight - 60 &&
      block.x * scale + x > 14 && (block.x + block.w) * scale + x < canvas.clientWidth - 14) return;
    setCamera(canvas.clientWidth / 2 - (block.x + block.w / 2) * scale,
      canvas.clientHeight / 2 - (block.y + block.h / 2) * scale, scale, true);
  }

  function makeCard(block) {
    const node = document.createElement('article');
    node.className = 'planning-block';
    node.dataset.block = block.id;
    node.dataset.kind = block.kind;
    const surface = document.createElement('div'), head = document.createElement('header');
    surface.className = 'planning-block-surface';
    const kind = document.createElement('span'), status = button('cycle-status', '');
    kind.className = 'planning-kind'; kind.textContent = planningKinds[block.kind];
    status.className = 'planning-status-chip'; status.hidden = !isPlanningTask(block);
    head.append(kind, status);
    const title = button('select-block', '');
    title.className = 'planning-block-title';
    const text = document.createElement('p'), image = document.createElement('img'), go = button('open-linked', '');
    const footer = document.createElement('div'), deadline = document.createElement('time');
    footer.className = 'planning-block-footer'; deadline.className = 'planning-due';
    text.className = 'planning-block-copy';
    image.className = 'planning-block-image'; image.hidden = true; image.draggable = false;
    go.className = 'planning-block-link';
    footer.append(go, deadline); surface.append(head, title, text, image, footer);
    const input = button('port-in', ''), output = button('port-out', '');
    input.className = 'planning-port planning-port-in';
    output.className = 'planning-port planning-port-out';
    input.hidden = output.hidden = !isConnectable(block);
    input.title = 'Incoming arrow';
    output.title = 'Drag an arrow to another block, or click here and then click the other block.';
    const resize = document.createElement('span'); resize.className = 'planning-resize'; resize.dataset.resize = '';
    resize.title = 'Drag to resize';
    node.append(surface, input, output, resize);
    (block.kind === 'section' ? sections : cards).append(node);
    return { node, title, text, image, go, status, input, output, deadline, footer };
  }
  function makeWire(id) {
    const node = svg('g', { 'data-arrow': id, role: 'button', tabindex: '0' });
    const hit = svg('path', { class: 'planning-wire-target' });
    const line = svg('path', { class: 'planning-wire-line' });
    const badge = svg('g', { class: 'planning-wire-note' });
    badge.append(svg('circle', { r: 10 }), svg('path', { d: 'M-4-3h8m-8 3h8m-8 3h5' }));
    node.append(hit, line, badge);
    wires.insertBefore(node, draft);
    return { node, hit, line, badge };
  }
  function placeNode(block, node) {
    node.style.transform = `translate(${block.x}px, ${block.y}px)`;
    node.style.width = `${block.w}px`; node.style.height = `${block.h}px`;
  }
  function geometry() {
    const byId = new Map(board.blocks.map((block) => [block.id, preview.get(block.id) ?? block]));
    for (const [id, block] of byId) placeNode(block, blockNodes.get(id).node);
    for (const arrow of board.arrows) {
      const { hit, line, badge } = edgeNodes.get(arrow.id);
      const { d, label } = route(port(byId.get(arrow.from), true), port(byId.get(arrow.to), false));
      hit.setAttribute('d', d); line.setAttribute('d', d);
      badge.setAttribute('transform', `translate(${label.join(' ')})`);
    }
    if (state.from && hoveredPoint) {
      const anchor = port(byId.get(state.from), true);
      draft.setAttribute('d', route(anchor, fromScreen(hoveredPoint)).d);
    } else draft.removeAttribute('d');
  }
  function draw(model, selection) {
    board = model; state = selection;
    for (const [id, item] of blockNodes) if (!board.blocks.some((block) => block.id === id)) {
      item.node.remove(); blockNodes.delete(id);
    }
    for (const [id, item] of edgeNodes) if (!board.arrows.some((arrow) => arrow.id === id)) {
      item.node.remove(); edgeNodes.delete(id);
    }
    for (const block of board.blocks) {
      const item = blockNodes.get(block.id) ?? makeCard(block);
      blockNodes.set(block.id, item);
      const { node, title, text, image, go, status, input, output, deadline, footer } = item;
      node.dataset.color = block.color;
      node.dataset.shape = block.shape;
      node.dataset.status = block.status;
      node.classList.toggle('is-selected', state.block === block.id);
      node.classList.toggle('is-connection-source', state.from === block.id);
      title.textContent = block.title || planningKinds[block.kind];
      text.textContent = block.text;
      text.hidden = !block.text || block.kind === 'image' || block.kind === 'section';
      image.hidden = !block.image;
      image.alt = block.text || block.title || 'Planning image';
      if (block.image && image.getAttribute('src') !== block.image) image.src = block.image;
      if (!block.image) image.removeAttribute('src');
      go.hidden = !block.tab;
      go.textContent = block.tab ? planningTabs[block.tab] + ' ↗' : '';
      go.setAttribute('aria-label', block.tab ? 'Open ' + planningTabs[block.tab] + ' for ' + title.textContent : '');
      const scheduled = block.deadline && isPlanningTask(block);
      deadline.hidden = !scheduled;
      footer.hidden = !scheduled && !block.tab;
      if (scheduled) {
        const due = new Date(block.deadline);
        deadline.dateTime = block.deadline;
        deadline.title = due.toLocaleString();
        deadline.textContent = 'Due ' + due.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
        deadline.toggleAttribute('data-overdue', due < new Date() && block.status !== 'done');
      }
      status.textContent = planningStatuses[block.status];
      status.ariaLabel = 'Change status for ' + title.textContent + ' (' + status.textContent + ')';
      input.ariaLabel = 'Connect to ' + title.textContent;
      output.ariaLabel = 'Connect from ' + title.textContent;
    }
    for (const arrow of board.arrows) {
      const item = edgeNodes.get(arrow.id) ?? makeWire(arrow.id);
      edgeNodes.set(arrow.id, item);
      const selected = state.arrow === arrow.id;
      item.node.dataset.kind = arrow.kind;
      item.node.classList.toggle('is-selected', selected);
      const source = blockAt(arrow.from), target = blockAt(arrow.to);
      item.node.setAttribute('aria-label', `${source.title || planningKinds[source.kind]} → ${target.title || planningKinds[target.kind]}`);
      item.line.setAttribute('marker-end', selected ? 'url(#planning-arrow-selected)' : `url(#planning-arrow-${arrow.kind})`);
      item.badge.style.display = arrow.notes ? '' : 'none';
    }
    canvas.classList.toggle('is-linking', Boolean(state.from));
    geometry();
  }

  canvas.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 && event.button !== 1) return;
    if (event.target.closest('.planning-canvas-chrome, [data-arrow], .planning-empty')) return;
    cancelAnimationFrame(cameraFrame);
    const node = event.target.closest('[data-block]'), action = event.target.closest('[data-plan]')?.dataset.plan;
    if (event.button === 0 && ['port-in', 'cycle-status', 'open-linked'].includes(action)) return;
    const block = event.button === 0 && node ? blockAt(node.dataset.block) : null;
    if (state.from && block && action !== 'port-out') return;
    const point = local(event);
    const mode = action === 'port-out' ? 'link' : event.target.matches('[data-resize]') ? 'resize' : block ? 'move' : 'pan';
    gesture = { mode, block, point, x, y, moved: false };
    if (block && block.id !== state.block && mode !== 'link') callbacks.select(block.id);
    if (mode === 'move' && block.kind === 'section') {
      const contained = new Set([block.id]);
      for (const entry of board.blocks) {
        if (entry.id !== block.id && entry.x >= block.x && entry.y >= block.y &&
          entry.x + entry.w <= block.x + block.w && entry.y + entry.h <= block.y + block.h) contained.add(entry.id);
      }
      gesture.contained = contained;
    }
    if (event.button === 1) event.preventDefault();
    if (mode === 'link') {
      hoveredPoint = point;
      callbacks.linkStart(block.id);
    }
  });
  canvas.addEventListener('pointermove', (event) => {
    const point = local(event);
    hoveredPoint = point;
    if (!gesture) {
      if (state?.from) geometry();
      return;
    }
    if (!event.buttons) return;
    const dx = point[0] - gesture.point[0], dy = point[1] - gesture.point[1];
    if (!gesture.moved && Math.hypot(dx, dy) < 4) return;
    if (!gesture.moved) canvas.setPointerCapture(event.pointerId);
    gesture.moved = true;
    canvas.dataset.gesture = gesture.mode;
    if (gesture.mode === 'pan') { x = gesture.x + dx; y = gesture.y + dy; camera(); return; }
    const block = gesture.block;
    const snapped = (value) => event.shiftKey ? rounded(value) : Math.round(value / 8) * 8;
    if (gesture.mode === 'resize') {
      preview.set(block.id, { ...block, w: clamp(snapped(block.w + dx / scale), 110, 3200), h: clamp(snapped(block.h + dy / scale), 64, 3200) });
    }
    if (gesture.mode === 'move') {
      const newX = clamp(snapped(block.x + dx / scale), -30000, 30000), newY = clamp(snapped(block.y + dy / scale), -30000, 30000);
      for (const item of board.blocks) if (item.id === block.id || gesture.contained?.has(item.id)) {
        preview.set(item.id, { ...item, x: clamp(item.x + newX - block.x, -30000, 30000),
          y: clamp(item.y + newY - block.y, -30000, 30000) });
      }
    }
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; geometry(); });
  });
  function finish(event, canceled) {
    if (!gesture) return;
    const { mode, moved, block } = gesture;
    gesture = null; delete canvas.dataset.gesture;
    const positions = preview; preview = new Map();
    if (!canceled && moved && mode === 'link') {
      const target = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-block]');
      if (target && target.dataset.block !== block.id) callbacks.linkFinish(target.dataset.block);
    }
    if (!canceled && positions.size) callbacks.move(positions);
    if (canceled && mode === 'link') callbacks.linkCancel();
    if (!canceled && !moved && mode === 'pan' && event.button === 0) callbacks.background();
    geometry();
  }
  window.addEventListener('pointerup', (event) => finish(event, false));
  canvas.addEventListener('pointercancel', (event) => finish(event, true));
  canvas.addEventListener('lostpointercapture', (event) => finish(event, true));
  canvas.addEventListener('dblclick', (event) => {
    if (!event.target.closest('[data-block], [data-arrow], .planning-empty, .planning-canvas-chrome')) {
      callbacks.addAt(fromScreen(local(event)));
    }
  });
  canvas.addEventListener('wheel', (event) => {
    if (event.target.closest('.planning-canvas-chrome, .planning-empty')) return;
    event.preventDefault();
    zoom(Math.exp(-clamp(event.deltaY, -150, 150) / 450), local(event));
  }, { passive: false });
  canvas.addEventListener('contextmenu', (event) => {
    if (!event.target.closest('[data-block], [data-arrow]')) return;
    event.preventDefault();
    const blockId = event.target.closest('[data-block]')?.dataset.block;
    const arrowId = event.target.closest('[data-arrow]')?.dataset.arrow;
    callbacks.menu(blockId, arrowId, local(event));
  });
  camera();
  return { draw, fit, zoom, focusBlock, position: (event) => fromScreen(local(event)),
    center: () => fromScreen([canvas.clientWidth / 2, canvas.clientHeight / 2]) };
}
