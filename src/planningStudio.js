import './planning.css';
import { createPlanningCanvas } from './planningCanvas.js';
import { decodeArtworkImage } from './cncArtwork.js';
import { isConnectable, isPlanningTask, newPlanningBlock, normalizePlanning, planningColors, planningExample, planningKinds,
  planningLimits, planningLinkError, planningSequence, planningShapes, planningStatuses, planningStorage, planningTabs, reminderStamp } from './planningModel.js';

const escape = (text) => String(text ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const options = (values, current) => Object.entries(values).map(([id, name]) =>
  `<option value="${id}"${id === current ? ' selected' : ''}>${escape(name)}</option>`).join('');
const labelOf = (block) => block?.title || planningKinds[block?.kind] || 'Block';
const localInputTime = (stamp) => {
  const date = new Date(stamp || NaN);
  return Number.isFinite(date.valueOf()) ? new Date(date - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '';
};
const icons = {
  task: 'M12 5v14m-7-7h14', note: 'M5 4h14v11l-5 5H5zM14 20v-5h5M8 8h8m-8 4h5', text: 'M5 8V5h14v3M12 5v14m-4 0h8',
  shape: 'M12 3 21 12l-9 9L3 12z', section: 'M9 4H4v5m11-5h5v5M4 15v5h5m6 0h5v-5',
  image: 'M4 5h16v14H4zM7 15l4-4 3 3 2-2 4 4M15 8.5h.01',
  link: 'M4 7h6v6H4zm10 4h6v6h-6zM10 10h2v4h2',
  undo: 'M9 5 4 10l5 5M4 10h10a5 5 0 1 1 0 10h-2', redo: 'm15 5 5 5-5 5m5-5H10a5 5 0 1 0 0 10h2',
};
const icon = (key) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${icons[key]}"></path></svg>`;
const tool = (action, label, glyph, primary = false) => `<button class="pcb-tool${primary ? ' pcb-route-tool' : ''}" type="button" data-plan="${action}" title="${label}">${glyph ? icon(glyph) : ''}<span>${label}</span></button>`;
const noteEditor = (name, value, heading = 'Side note') => `<section class="planning-side-note">
  <h4>${heading}</h4><p data-note-preview>${escape(value || 'No side note yet.')}</p>
  <details><summary>Edit note</summary><textarea name="${name}" maxlength="4000" rows="4" aria-label="${heading}">${escape(value)}</textarea></details></section>`;

async function encodePlanningImage(file) {
  const image = await decodeArtworkImage(file);
  const ratio = Math.min(1, 1200 / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio));
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
  return { data: canvas.toDataURL('image/webp', .82), ratio: canvas.width / canvas.height };
}

export function createPlanningStudio(panel, initial, openTab, syncReminders) {
  panel.innerHTML = `<aside class="planning-sidebar" aria-label="Planning details">
    <header class="planning-sidebar-head"><h2>Project plan</h2><output class="planning-progress"></output>
      <progress class="planning-progress-bar" max="1" value="0" aria-label="Task completion"></progress></header>
    <nav class="planning-sidebar-tabs" aria-label="Planning sidebar views">
      <button type="button" data-plan="details" aria-pressed="true">Details</button>
      <button type="button" data-plan="sequence" aria-pressed="false">Sequence</button>
    </nav>
    <div class="planning-inspector"></div>
  </aside>
  <main class="planning-main">
    <div class="planning-toolbar" role="toolbar" aria-label="Planning board tools">
      ${tool('add-task', 'Add task', 'task', true)}${tool('add-note', 'Note', 'note')}
      ${tool('add-text', 'Text', 'text')}${tool('add-shape', 'Shape', 'shape')}
      ${tool('add-section', 'Section', 'section')}${tool('import-image', 'Image', 'image')}
      <div class="planning-toolbar-divider"></div>
      ${tool('connect', 'Connect', 'link')}<button id="planningWorkflowButton" class="pcb-tool planning-workflow" type="button" aria-haspopup="dialog" ${window.citadelaWorkflow ? '' : 'hidden'}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5h8v8m-8 6H4v-8m3 2 5-5m0 8 5-5"/><circle cx="7" cy="5" r="2"/><circle cx="17" cy="19" r="2"/></svg>Citadela Workflow</button>
      ${tool('undo', 'Undo', 'undo')}${tool('redo', 'Redo', 'redo')}
      <input type="file" accept=".png,.jpg,.jpeg,.webp,.gif,.bmp,.avif" aria-label="Open planning image" multiple hidden>
    </div>
    <div class="planning-canvas" tabindex="0" aria-label="Planning canvas">
      <div class="planning-world">
        <div class="planning-sections"></div>
        <svg class="planning-wires" aria-label="Planning arrows">
          <defs>${['sequence', 'reference', 'selected'].map((type) => `<marker id="planning-arrow-${type}" viewBox="0 0 10 10"
            refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path class="planning-tip-${type}" d="M0 0L10 5 0 10z"></path></marker>`).join('')}</defs>
        </svg><div class="planning-cards"></div>
      </div>
      <section class="planning-empty">
        <div class="planning-empty-icon" aria-hidden="true">${icon('link')}</div>
        <h3>Plan your project</h3><p>Lay out the work, connect the steps, and jump to the tools you need.</p>
        <div class="planning-inline">${tool('add-task', 'Add first task', '', true)}${tool('example', 'Try an example')}</div>
      </section>
      <div class="planning-canvas-chrome planning-link-bar" hidden>
        <span></span><label>Arrow <select name="planning-link-kind"><option value="sequence">Sequence</option><option value="reference">Reference</option></select></label>
        ${tool('cancel-link', 'Cancel')}
      </div>
      <div class="planning-canvas-chrome planning-zoom" role="group" aria-label="Board zoom">
        <button type="button" data-plan="zoom-out" aria-label="Zoom out">−</button><output>100%</output>
        <button type="button" data-plan="zoom-in" aria-label="Zoom in">+</button><button type="button" data-plan="fit">Fit</button>
      </div>
      <div class="planning-canvas-chrome planning-context" hidden></div>
    </div>
    <footer class="planning-footer"><output role="status">Drag blocks to move them, or drag empty space to pan.</output>
      <span>Scroll to zoom</span></footer>
  </main>`;
  const find = (selector) => panel.querySelector(selector);
  const stage = find('.planning-canvas'), inspector = find('.planning-inspector');
  const context = find('.planning-context'), linkBar = find('.planning-link-bar'), filePicker = find('input[type=file]');
  const toolButton = (name) => find(`.planning-toolbar [data-plan="${name}"]`);
  const undo = [], redo = [];
  let board, side = 'details', selected, arrowId, from, choosing = false, linkKind = 'sequence';
  let saveError = false, fitted = false, generation = 0, reorderId, reminderQueue = Promise.resolve();
  const blockBy = (id) => board.blocks.find((block) => block.id === id);
  const selectedBlock = () => blockBy(selected);
  const selectedArrow = () => board.arrows.find(({ id }) => id === arrowId);
  const report = (message) => { find('.planning-footer output').textContent = message; };

  const canvas = createPlanningCanvas(stage, {
    select: (id) => select(id),
    background: () => { if (!choosing && !from) select(); },
    menu: openMenu,
    move: (blocks) => record({ ...board, blocks: board.blocks.map((block) => blocks.get(block.id) ?? block) }),
    linkStart, linkFinish, linkCancel,
    addAt: ([x, y]) => { if (!from && !choosing) add('task', x - 112, y - 66, true); },
    zoom: (value) => { find('.planning-zoom output').textContent = value + '%'; },
  });
  function persist() {
    try { localStorage.setItem(planningStorage, JSON.stringify(board)); saveError = false; }
    catch { saveError = true; report('The plan is in memory. Save a CI2E project to keep it.'); }
    if (syncReminders) {
      const { id, blocks } = board;
      const tasks = blocks.filter((block) => isPlanningTask(block) && block.status !== 'done' && block.reminder &&
        (block.reminderAt || block.deadline)).map((block) => ({ id: block.id, when: block.reminderAt || block.deadline,
        title: block.title || 'Citadela Planning', message: block.notice || (block.deadline ? 'Deadline ' + new Date(block.deadline).toLocaleString() : 'Planning reminder') }));
      reminderQueue = reminderQueue.catch(() => {}).then(() => syncReminders(id, tasks)).catch((error) => report(error.message));
    }
  }
  function record(next, { repaint = true } = {}) {
    undo.push(board);
    if (undo.length > 50) undo.shift();
    redo.length = 0;
    board = next;
    persist();
    draw(repaint);
  }
  function history(direction) {
    const [take, put] = direction === 'undo' ? [undo, redo] : [redo, undo];
    if (!take.length) return;
    put.push(board);
    board = take.pop();
    selected = arrowId = from = undefined; choosing = false;
    persist(); draw();
  }
  function blockUpdate(block, changes, repaint = true) {
    if (!Object.keys(changes).some((key) => changes[key] !== block[key])) return;
    record({ ...board, blocks: board.blocks.map((item) => item.id === block.id ? { ...item, ...changes } : item) }, { repaint });
  }
  function arrowUpdate(arrow, changes, repaint = true) {
    if (!Object.keys(changes).some((key) => changes[key] !== arrow[key])) return;
    record({ ...board, arrows: board.arrows.map((item) => item.id === arrow.id ? { ...item, ...changes } : item) }, { repaint });
  }
  function select(id, edge, reveal = false) {
    if (selected === id && arrowId === edge && !reveal) return;
    if (inspector.contains(document.activeElement) && document.activeElement.matches('textarea, input')) document.activeElement.blur();
    selected = id; arrowId = edge;
    if (id || edge) side = 'details';
    context.hidden = true;
    draw();
    if (reveal && id) canvas.focusBlock(blockBy(id));
  }
  function draw(repaint = true) {
    const tasks = board.blocks.filter(isPlanningTask), done = tasks.filter(({ status }) => status === 'done').length;
    find('.planning-progress').textContent = tasks.length ? `${done} of ${tasks.length} completed` : 'No tasks yet';
    const progress = find('.planning-progress-bar');
    progress.max = Math.max(1, tasks.length); progress.value = done;
    find('.planning-empty').hidden = board.blocks.length > 0;
    for (const name of ['details', 'sequence']) find(`.planning-sidebar-tabs [data-plan="${name}"]`).ariaPressed = String(side === name);
    toolButton('undo').disabled = !undo.length;
    toolButton('redo').disabled = !redo.length;
    toolButton('connect').ariaPressed = String(choosing || Boolean(from));
    linkBar.hidden = !choosing && !from;
    linkBar.querySelector('span').textContent = from ? `Connect from ${labelOf(blockBy(from))}` : 'Choose the first block';
    linkBar.querySelector('select').value = linkKind;
    canvas.draw(board, { block: selected, arrow: arrowId, from });
    if (repaint) drawInspector();
  }
  function blockFields(block) {
    const trackable = isPlanningTask(block);
    const shape = block.kind === 'shape';
    return `<div class="planning-inspector-title"><h3>${planningKinds[block.kind]} details</h3>${tool('duplicate', 'Duplicate')}</div>
      <label>Title<input name="block-title" maxlength="120" value="${escape(block.title)}" placeholder="${planningKinds[block.kind]}"></label>
      ${block.kind === 'section' ? '' : `<label>${block.kind === 'image' ? 'Image description' : 'On the board'}<textarea name="block-text" maxlength="2000" rows="2" placeholder="Add text">${escape(block.text)}</textarea></label>`}
      ${noteEditor('block-notes', block.notes)}
      ${trackable ? `<label>Status<select name="block-status">${options(planningStatuses, block.status)}</select></label>` : ''}
      ${trackable ? `<fieldset class="planning-reminders"><legend>Schedule</legend>
        <label>Deadline <input type="datetime-local" name="block-deadline" value="${localInputTime(block.deadline)}"></label>
        <label class="planning-notify"><input type="checkbox" name="block-reminder" ${block.reminder ? 'checked' : ''}> Windows notification</label>
        ${block.reminder ? `<label>Remind me at <input type="datetime-local" name="block-reminderAt" value="${localInputTime(block.reminderAt)}"></label>
        <label>Notification message <textarea name="block-notice" maxlength="240" rows="2">${escape(block.notice)}</textarea></label>
        <small>${block.reminderAt ? 'A reminder is scheduled for the selected time.' : block.deadline ? 'The notification is scheduled for the deadline.' : 'Set a reminder time or deadline.'}</small>` : ''}
        </fieldset>` : ''}
      ${shape ? `<label>Shape<select name="block-shape">${options(planningShapes, block.shape)}</select></label>` : ''}
      <label>Linked workspace<select name="block-tab"><option value="">None</option>${options(planningTabs, block.tab)}</select></label>
      <fieldset class="planning-colors"><legend>Color</legend>${Object.entries(planningColors).map(([id, name]) =>
        `<button type="button" data-plan="color" data-color="${id}" aria-label="${name}" title="${name}" aria-pressed="${block.color === id}"></button>`).join('')}</fieldset>
      <div class="planning-inline planning-detail-actions">${block.tab ? tool('open-linked', `Open ${planningTabs[block.tab]} ↗`, '', true) : ''}
        ${isConnectable(block) ? tool('connect', 'Connect') : ''}${tool('remove', 'Delete')}</div>`;
  }
  function drawInspector() {
    const block = selectedBlock(), arrow = selectedArrow();
    if (side === 'sequence') {
      const rows = planningSequence(board);
      const ready = rows.find(({ block, blockedBy }) => block.status !== 'done' && !blockedBy.length);
      inspector.innerHTML = `<div class="planning-inspector-title"><h3>Task sequence</h3></div>
        ${rows.length ? `<p class="planning-inspector-hint">Drag the handles to set priorities. Arrows keep prerequisites first.</p>
          <ol class="planning-sequence">${rows.map(({ block, blockedBy }, index) => {
            const state = block.status === 'done' ? 'Completed' : blockedBy.length
              ? 'Waiting for ' + blockedBy.map(labelOf).join(', ') : block.status === 'pending' ? 'Pending development' : 'Ready';
            return `<li data-seq="${block.id}" data-status="${block.status}">
              <button type="button" class="planning-reorder" draggable="true" data-plan="reorder-handle" title="Drag or use ↑ and ↓ to reorder" aria-label="Reorder ${escape(labelOf(block))}">⠿</button>
              <button type="button" class="planning-step" data-plan="reveal" data-id="${block.id}"><small>${index + 1}</small><strong>${escape(labelOf(block))}</strong><span>${escape(state)}</span></button>
              <button type="button" class="planning-step-status" data-plan="mark-seq" data-id="${block.id}" aria-label="${block.status === 'done' ? 'Reopen' : 'Complete'} ${escape(labelOf(block))}">${block.status === 'done' ? '✓' : '○'}</button>
            </li>`;
          }).join('')}</ol>${ready ? `<button type="button" class="pcb-tool pcb-route-tool" data-plan="reveal" data-id="${ready.block.id}">Go to next ready task</button>` : ''}`
          : '<p class="planning-inspector-hint">Add a task or note to start the sequence.</p>'}`;
    } else if (block) inspector.innerHTML = blockFields(block);
    else if (arrow) {
      inspector.innerHTML = `<div class="planning-inspector-title"><h3>Arrow details</h3></div>
        <div class="planning-edge-summary"><strong>${escape(labelOf(blockBy(arrow.from)))}</strong><span aria-hidden="true">↓</span><strong>${escape(labelOf(blockBy(arrow.to)))}</strong></div>
        <label>Relationship<select name="arrow-kind">${options({ sequence: 'Sequence · prerequisite', reference: 'Reference · related work' }, arrow.kind)}</select></label>
        ${noteEditor('arrow-notes', arrow.notes, 'Arrow side note')}
        <div class="planning-inline">${tool('reverse', 'Reverse arrow')}${tool('remove', 'Delete arrow')}</div>`;
    } else {
      inspector.innerHTML = `<h3>Details</h3><p class="planning-inspector-hint">Select a block or arrow to see its side note, edit its details, or link it to a workspace.</p>
        ${board.blocks.length ? tool('sequence', 'View task sequence') : ''}`;
    }
  }
  function openMenu(id, edge, [x, y]) {
    select(id, edge);
    const block = selectedBlock();
    context.innerHTML = `${block?.tab ? tool('open-linked', 'Open linked workspace') : ''}
      ${isConnectable(block) ? tool('connect', 'Connect from here') : ''}${block ? tool('duplicate', 'Duplicate block') : ''}
      ${edge ? tool('reverse', 'Reverse arrow') : ''}${tool('remove', edge ? 'Delete arrow' : 'Delete block')}`;
    context.hidden = false;
    context.style.left = `${Math.max(8, Math.min(x, stage.clientWidth - context.offsetWidth - 8))}px`;
    context.style.top = `${Math.max(8, Math.min(y, stage.clientHeight - context.offsetHeight - 8))}px`;
  }
  function add(kind, x, y, edit = false, settings) {
    if (board.blocks.length >= planningLimits.blocks) { report('This plan has reached the block limit.'); return; }
    const first = board.blocks.length === 0;
    const [cx, cy] = canvas.center();
    const id = crypto.randomUUID();
    const block = newPlanningBlock(id, kind, 0, 0, settings);
    block.x = Math.round(x ?? cx - block.w / 2);
    block.y = Math.round(y ?? cy - block.h / 2);
    if (x == null && y == null && kind !== 'section') {
      const anchor = selectedBlock();
      if (isConnectable(anchor)) {
        block.x = anchor.x + anchor.w + 48; block.y = anchor.y;
      }
      while (board.blocks.some((other) => isConnectable(other) && block.x < other.x + other.w + 28 &&
        block.x + block.w + 28 > other.x && block.y < other.y + other.h + 24 && block.y + block.h + 24 > other.y)) {
        block.x += block.w + 40;
        if (block.x > 28000) { block.x = Math.min(28000, Math.round(cx - block.w / 2)); block.y += block.h + 40; }
      }
    }
    block.x = Math.min(30000, Math.max(-30000, block.x));
    block.y = Math.min(30000, Math.max(-30000, block.y));
    selected = id; arrowId = from = undefined; choosing = false; side = 'details';
    record({ ...board, blocks: [...board.blocks, block], order: isPlanningTask(block) ? [...board.order, id] : board.order });
    if (first) canvas.fit(); else canvas.focusBlock(block);
    if (edit) { const field = find('[name=block-title]'); field?.focus(); field?.select(); }
    return block;
  }
  function linkStart(id) {
    const block = blockBy(id);
    if (!isConnectable(block)) return;
    from = id; choosing = true; context.hidden = true;
    linkKind = isPlanningTask(block) ? 'sequence' : 'reference';
    report('Choose the destination block or drop the arrow onto it.');
    draw(false);
  }
  function linkCancel() {
    from = undefined; choosing = false;
    report('Drag blocks to move them, or drag empty space to pan.');
    draw(false);
  }
  function linkFinish(to) {
    if (!from) { linkStart(to); return; }
    if (board.arrows.length >= planningLimits.arrows) { report('This plan has reached the arrow limit.'); return; }
    const kind = isPlanningTask(blockBy(to)) ? linkKind : 'reference';
    const error = planningLinkError(board, from, to, kind);
    if (error) { report(error); return; }
    const arrow = { id: crypto.randomUUID(), from, to, kind, notes: '' };
    arrowId = arrow.id; selected = from = undefined; side = 'details'; choosing = false;
    record({ ...board, arrows: [...board.arrows, arrow] });
    report(kind === 'sequence' ? 'Sequence arrow added.' : 'Reference arrow added.');
  }
  function remove() {
    const block = selectedBlock(), arrow = selectedArrow();
    if (!block && !arrow) return;
    selected = arrowId = from = undefined; choosing = false;
    record({ ...board, blocks: board.blocks.filter(({ id }) => block?.id !== id),
      order: board.order.filter((id) => block?.id !== id),
      arrows: board.arrows.filter(({ id, from, to }) => id !== arrow?.id && from !== block?.id && to !== block?.id) });
  }
  function reverse(arrow) {
    if (!arrow) return;
    const error = planningLinkError(board, arrow.to, arrow.from, arrow.kind, arrow.id);
    if (error) report(error);
    else arrowUpdate(arrow, { from: arrow.to, to: arrow.from });
  }
  function moveSequence(id, before) {
    const previous = planningSequence(board).map(({ block }) => block.id);
    const next = previous.filter((item) => item !== id), index = next.indexOf(before);
    next.splice(index < 0 ? next.length : index, 0, id);
    if (previous.every((item, index) => item === next[index])) return;
    if (planningSequence(board, next).some(({ block }, index) => block.id !== next[index])) {
      report('A prerequisite must stay ahead of the task that depends on it.'); return;
    }
    record({ ...board, order: next });
  }
  async function importImages(files, at) {
    const version = generation;
    const [x, y] = at ?? canvas.center();
    let offset = 0;
    for (const file of files) {
      try {
        const { data, ratio } = await encodePlanningImage(file);
        if (version !== generation) return;
        const used = board.blocks.reduce((sum, block) => sum + block.image.length, 0);
        if (used + data.length > planningLimits.images) throw new Error('The board has reached its image budget. Use a smaller image or delete an image first.');
        const w = Math.round(Math.max(160, Math.min(320, 210 * ratio))), h = Math.round(Math.max(120, Math.min(320, w / ratio + 68)));
        add('image', x - w / 2 + offset, y - h / 2 + offset, false, {
          title: file.name.replace(/\.[^.]+$/, '').slice(0, 120), image: data, w, h,
        });
        offset += 40;
      } catch (error) { report(error.message); return; }
    }
  }
  function linked(block) { if (block?.tab) openTab(block.tab); }
  function cycle(block) {
    if (!isPlanningTask(block)) return;
    const statuses = Object.keys(planningStatuses);
    blockUpdate(block, { status: statuses[(statuses.indexOf(block.status) + 1) % statuses.length] });
  }
  panel.addEventListener('click', (event) => {
    const button = event.target.closest('[data-plan]'), action = button?.dataset.plan;
    const id = event.target.closest('[data-block]')?.dataset.block;
    const edge = event.target.closest('[data-arrow]')?.dataset.arrow;
    const block = id ? blockBy(id) : selectedBlock(), arrow = selectedArrow();
    context.hidden = true;
    if (edge) { select(undefined, edge); return; }
    if (id && (from || choosing) && ['select-block', 'port-in', undefined].includes(action)) { linkFinish(id); return; }
    if ((action === 'port-in' || action === 'select-block' || !action) && id) { select(id); return; }
    if (action?.startsWith('add-') && Object.hasOwn(planningKinds, action.slice(4))) { add(action.slice(4), undefined, undefined, true); return; }
    if (action === 'import-image') filePicker.click();
    else if (action === 'example' && !board.blocks.length) { record(planningExample()); canvas.fit(true); }
    else if (action === 'details' || action === 'sequence') { side = action; draw(); }
    else if (action === 'connect') {
      if (isConnectable(block)) linkStart(block.id);
      else { choosing = true; draw(false); }
    } else if (action === 'port-out' && event.detail === 0) linkStart(id);
    else if (action === 'cancel-link') linkCancel();
    else if (action === 'cycle-status') cycle(block);
    else if (action === 'open-linked') linked(block);
    else if (action === 'reverse') reverse(arrow);
    else if (action === 'remove') remove();
    else if (action === 'duplicate' && block) {
      if (block.kind === 'image' && board.blocks.reduce((sum, item) => sum + item.image.length, block.image.length) > planningLimits.images) {
        report('The board has reached its image budget.'); return;
      }
      const { id, x, y, status, ...settings } = block;
      add(block.kind, x + 36, y + 36, false, { ...settings, status: 'todo', reminder: false, reminderAt: '' });
    } else if (action === 'color' && block) blockUpdate(block, { color: button.dataset.color });
    else if (action === 'fit') canvas.fit(true);
    else if (action === 'zoom-out' || action === 'zoom-in') canvas.zoom(action === 'zoom-in' ? 1.2 : 1 / 1.2, undefined, true);
    else if (action === 'undo' || action === 'redo') history(action);
    else if (action === 'reveal') select(button.dataset.id, undefined, true);
    else if (action === 'mark-seq') {
      const task = blockBy(button.dataset.id);
      blockUpdate(task, { status: task.status === 'done' ? 'todo' : 'done' });
    }
  });
  panel.addEventListener('change', (event) => {
    const { name, value } = event.target, block = selectedBlock(), arrow = selectedArrow();
    if (event.target === filePicker) {
      const files = [...filePicker.files]; filePicker.value = ''; void importImages(files); return;
    }
    if (name === 'planning-link-kind') linkKind = value;
    if (block && name?.startsWith('block-')) {
      const key = name.slice(6);
      const change = ['deadline', 'reminderAt'].includes(key) ? reminderStamp(value) : key === 'reminder' ? event.target.checked : value;
      blockUpdate(block, { [key]: change }, !['title', 'text', 'notes', 'notice'].includes(key));
    }
    if (arrow && name === 'arrow-notes') arrowUpdate(arrow, { notes: value }, false);
    if (name === 'block-notes' || name === 'arrow-notes') inspector.querySelector('[data-note-preview]').textContent = value || 'No side note yet.';
    if (arrow && name === 'arrow-kind') {
      const error = planningLinkError(board, arrow.from, arrow.to, value, arrow.id);
      if (error) { event.target.value = arrow.kind; report(error); }
      else arrowUpdate(arrow, { kind: value });
    }
  });
  inspector.addEventListener('dragstart', (event) => {
    if (event.target.dataset.plan !== 'reorder-handle') { event.preventDefault(); return; }
    reorderId = event.target.closest('[data-seq]').dataset.seq;
    event.dataTransfer.setData('text/plain', reorderId);
    event.dataTransfer.effectAllowed = 'move';
  });
  inspector.addEventListener('dragover', (event) => {
    if (!reorderId) return;
    event.preventDefault();
    inspector.querySelector('.is-drop-target')?.classList.remove('is-drop-target');
    event.target.closest('[data-seq]')?.classList.add('is-drop-target');
  });
  inspector.addEventListener('drop', (event) => {
    if (!reorderId) return;
    event.preventDefault();
    const row = event.target.closest('[data-seq]');
    if (row?.dataset.seq !== reorderId) {
      const bounds = row?.getBoundingClientRect();
      const next = bounds && event.clientY > bounds.y + bounds.height / 2 ? row.nextElementSibling : row;
      moveSequence(reorderId, next?.dataset.seq);
    }
    reorderId = undefined;
    inspector.querySelector('.is-drop-target')?.classList.remove('is-drop-target');
  });
  inspector.addEventListener('dragend', () => {
    reorderId = undefined;
    inspector.querySelector('.is-drop-target')?.classList.remove('is-drop-target');
  });
  stage.addEventListener('dragover', (event) => {
    if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); stage.classList.add('is-file-drop'); }
  });
  stage.addEventListener('dragleave', (event) => {
    if (!stage.contains(event.relatedTarget)) stage.classList.remove('is-file-drop');
  });
  stage.addEventListener('drop', (event) => {
    stage.classList.remove('is-file-drop');
    if (!event.dataTransfer.files.length) return;
    event.preventDefault();
    void importImages([...event.dataTransfer.files], canvas.position(event));
  });
  panel.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') { context.hidden = true; if (from || choosing) linkCancel(); return; }
    if (event.target.matches('input, textarea, select')) return;
    if (event.target.dataset.plan === 'reorder-handle' && ['ArrowUp', 'ArrowDown'].includes(event.key)) {
      event.preventDefault();
      const row = event.target.closest('[data-seq]');
      const neighbor = event.key === 'ArrowUp' ? row.previousElementSibling : row.nextElementSibling;
      if (!neighbor) return;
      const position = event.key === 'ArrowUp' ? neighbor : neighbor.nextElementSibling;
      moveSequence(row.dataset.seq, position?.dataset.seq);
      inspector.querySelector(`[data-seq="${row.dataset.seq}"] .planning-reorder`)?.focus();
      return;
    }
    const arrow = event.target.closest('[data-arrow]');
    if (arrow && ['Enter', ' '].includes(event.key)) { event.preventDefault(); select(undefined, arrow.dataset.arrow); return; }
    if (event.key === 'Delete') { event.preventDefault(); remove(); }
    if ((event.ctrlKey || event.metaKey) && ['z', 'y'].includes(event.key.toLowerCase())) {
      event.preventDefault(); history(event.shiftKey || event.key.toLowerCase() === 'y' ? 'redo' : 'undo');
    }
  });
  function load(value) {
    board = normalizePlanning(value);
    generation++;
    selected = arrowId = from = undefined; choosing = saveError = false; side = 'details'; fitted = false;
    undo.length = redo.length = 0; context.hidden = true;
    persist(); draw();
    if (!panel.hidden) show();
  }
  function show() {
    if (!fitted && stage.clientWidth) { canvas.fit(); fitted = true; }
    if (saveError) report('The plan is in memory. Save a CI2E project to keep it.');
  }
  try { load(initial); }
  catch (error) { board = normalizePlanning(null); draw(); report(error.message); }
  return {
    load, show, history, snapshot: () => board,
    revealTask: (plan, id) => {
      if (board.id !== plan || !blockBy(id)) return false;
      select(id, undefined, true);
      return true;
    },
    remote(action, input) {
      if (action === 'new') { add('task', undefined, undefined, false, { title: input.title }); return; }
      const task = blockBy(input.id);
      if (!isPlanningTask(task)) throw new Error('This task is no longer on the board.');
      if (action === 'select') select(task.id, undefined, true);
      if (action === 'edit') blockUpdate(task, input.changes);
    },
    importImage: (file) => importImages([file]),
    addText(text, title) {
      if (text.length > 2000) throw new Error('Select up to 2,000 characters for a Planning text block.');
      add('text', null, null, false, { title: title || 'Web selection', text });
    },
  };
}
