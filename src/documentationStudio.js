import './documentationStudio.css';
import { docSources } from './documentationSources.js';
import { documentationLink, documentationMedia, escapeMarkup as e, highlightDocumentCode, mediaData,
  newDocumentItem, normalizeDocumentation } from './documentationModel.js';
import { documentFormats, exportDocumentation } from './documentationExport.js';
import { saveCitadelaBlob } from './fileManager.js';
import { decodeArtworkImage } from './cncArtwork.js';

const primary = [['import', 'Import'], ['text', 'Text'], ['heading', 'Heading'], ['image', 'Picture'], ['link', 'Link'], ['code', 'Code']];

export function createDocumentationStudio(host, { projectTitle, pickSource, generate, registerGlow }) {
  host.classList.add('documentation-studio');
  host.innerHTML = `<header class="doc-toolbar"><label>Document name <input aria-label="Document name" maxlength="140"></label>
    <button class="pcb-tool" data-doc="add">Add block</button><button class="pcb-tool" data-doc="ai">Draft with AI</button>
    <select aria-label="Export documentation format">${Object.entries(documentFormats).map(([id, name]) =>
      `<option value="${id}">${name} (.${id})</option>`).join('')}</select>
    <button class="pcb-tool pcb-route-tool" data-doc="export">Export</button></header>
    <main class="doc-workspace">
      <div class="doc-scroll"><article aria-label="Documentation canvas" tabindex="0"></article></div>
      <aside class="doc-properties"><h2>Properties</h2><section></section></aside>
    </main>
    <output class="doc-status" role="status"></output>
    <div class="doc-wheel-layer" hidden><div class="doc-wheel" role="menu" aria-label="Documentation wheel" tabindex="-1">
      <i class="doc-wheel-ring"></i><i class="doc-wheel-ring doc-wheel-outer"></i><b>Add</b></div></div>
    <input type="file" accept="image/*,.svg" hidden>
    <dialog class="scheme-assistant-dialog documentation-ai" aria-label="Draft project documentation">
      <div class="scheme-ai-aura" aria-hidden="true"></div><div class="scheme-ai-rim" aria-hidden="true"></div>
      <div class="scheme-assistant-surface"><header><h2>Draft project documentation</h2><button class="pcb-tool" data-doc="close-ai">Close</button></header>
      <form><label>What should the documentation explain?<textarea rows="4" maxlength="3000"
        placeholder="Describe the project, its purpose, and who will read the documentation." required></textarea></label>
        <button class="pcb-tool pcb-route-tool">Generate draft</button></form>
      <output role="status"></output><section class="doc-ai-review" hidden></section>
      <button class="pcb-tool pcb-route-tool" data-doc="apply-ai" hidden>Add draft to document</button></div></dialog>`;
  const find = (selector) => host.querySelector(selector);
  const canvas = find('article'), list = find('.doc-scroll'), properties = find('.doc-properties section');
  const wheelLayer = find('.doc-wheel-layer'), wheel = find('.doc-wheel'), status = find('.doc-status');
  const name = find('[aria-label="Document name"]'), file = find('input[type=file]'), ai = find('dialog'), aiForm = ai.querySelector('form');
  let doc = normalizeDocumentation(), selected, outer = false, focus, hideTimer, replacement, draft, pending = false, generation = 0;
  const title = () => doc.title || projectTitle() || 'Project documentation';
  const current = () => doc.items.find(({ id }) => id === selected);
  const report = (message = '') => { status.textContent = message; };
  const blockMarkup = (item) => {
    const text = e(item.text), heading = e(item.title);
    if (item.kind === 'heading') return `<h2>${heading || text || 'Heading'}</h2>`;
    const label = heading ? `<h3>${heading}</h3>` : '';
    if (item.kind === 'image') return `${label}${documentationMedia(item.data) ? `<img style="width:${item.width || 100}%" src="${item.data}" alt="${heading}">` :
      '<p class="doc-placeholder">Choose a picture</p>'}${text ? `<p>${text}</p>` : ''}`;
    if (item.kind === 'code' || item.kind === 'tree') return `${label}<pre>${highlightDocumentCode(item.text || ' ')}</pre>`;
    if (item.kind === 'link') return `${label}<p class="doc-link">${e(item.url) || 'Set a website address'}</p><p>${text}</p>`;
    return `${label}<p>${text || 'Add text in Properties'}</p>`;
  };
  function draw() {
    const top = list.scrollTop;
    canvas.innerHTML = `<h1>${e(title())}</h1>` + (doc.items.length ? doc.items.map((item) =>
      `<section class="doc-block" data-block="${item.id}" tabindex="0" aria-selected="${item.id === selected}">${blockMarkup(item)}</section>`).join('') :
      '<p class="doc-empty">Right-click here to add a block or import from a workspace.</p>');
    list.scrollTop = top;
  }
  function inspector() {
    const item = current();
    if (!item) { properties.textContent = 'Select a block to edit it.'; return; }
    properties.innerHTML = `<label>Title <input name="title" maxlength="160" value="${e(item.title)}"></label>
      ${item.kind === 'heading' ? '' : `<label>${item.kind === 'image' ? 'Caption' : item.kind === 'code' ? 'Code' : 'Text'}
        <textarea name="text" rows="7" maxlength="40000" spellcheck="${item.kind === 'text'}">${e(item.text)}</textarea></label>`}
      ${item.kind === 'link' ? `<label>Website address <input name="url" type="url" value="${e(item.url)}"></label>` : ''}
      ${item.kind === 'code' ? `<label>Language <input name="language" maxlength="20" value="${e(item.language)}"></label>` : ''}
      ${item.kind === 'image' ? `<label>Picture width <input name="width" type="range" min="25" max="100" value="${item.width || 100}"></label>
        <button class="pcb-tool" data-doc="replace">Replace picture</button>
        <button class="pcb-tool" data-doc="save-image" ${item.data ? '' : 'disabled'}>Save picture</button>` : ''}
      ${item.source ? `<small>Source · ${e(item.source)}</small>` : ''}
      <div class="studio-actions"><button class="pcb-tool" data-doc="up">Move up</button><button class="pcb-tool" data-doc="down">Move down</button>
        <button class="pcb-tool" data-doc="delete">Remove block</button></div>`;
  }
  function select(id, redraw = false) {
    selected = id;
    if (redraw) draw();
    else for (const item of canvas.querySelectorAll('[data-block]')) item.setAttribute('aria-selected', String(item.dataset.block === id));
    inspector();
  }
  function append(items) {
    const batch = (Array.isArray(items) ? items : [items]).filter(Boolean).map(newDocumentItem);
    if (!batch.length) return;
    if (doc.items.length + batch.length > 100) throw new Error('This document can hold up to 100 blocks.');
    const next = normalizeDocumentation({ ...doc, items: [...doc.items, ...batch] });
    if (batch.some((item) => item.data && !next.items.find(({ id }) => id === item.id)?.data)) {
      throw new Error('This document has reached its picture budget.');
    }
    doc = next;
    select(batch[0].id, true);
    canvas.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    report(batch.length > 1 ? `Added ${batch.length} blocks.` : 'Added ' + (batch[0].title || batch[0].kind) + '.');
  }
  function placeWheel(event) {
    if (event) event.preventDefault?.();
    const box = wheelLayer.getBoundingClientRect();
    const panel = host.getBoundingClientRect();
    const width = box.width || panel.width, height = box.height || panel.height;
    const x = event?.clientX ? event.clientX - panel.left : width / 2;
    const y = event?.clientY ? event.clientY - panel.top : height / 2;
    const scale = Math.min(1, width / 478, height / 355);
    wheel.style.left = `${Math.max(231 * scale, Math.min(width - 231 * scale, x))}px`;
    wheel.style.top = `${Math.max(166 * scale, Math.min(height - 166 * scale, y))}px`;
    wheel.style.setProperty('--doc-scale', scale);
  }
  function ring(items, radius, tall, second = false) {
    items.forEach(([action, label], index) => {
      const angle = -Math.PI / 2 + index * 2 * Math.PI / items.length, button = document.createElement('button');
      button.type = 'button'; button.dataset.wheel = action; button.textContent = label;
      button.setAttribute('role', 'menuitem'); button.classList.toggle('doc-wheel-source', second);
      button.style.setProperty('--dx', `${Math.cos(angle) * radius}px`);
      button.style.setProperty('--dy', `${Math.sin(angle) * tall}px`);
      button.style.setProperty('--delay', `${index * 10}ms`);
      wheel.append(button);
    });
  }
  function openWheel(event) {
    clearTimeout(hideTimer);
    focus = document.activeElement;
    wheel.querySelectorAll('button').forEach((button) => button.remove());
    wheelLayer.hidden = false; outer = false;
    wheelLayer.classList.remove('doc-wheel-open', 'doc-wheel-expanded');
    placeWheel(event); ring(primary, 83, 68);
    void wheelLayer.offsetWidth;
    wheelLayer.classList.add('doc-wheel-open');
    wheel.focus({ preventScroll: true });
  }
  function closeWheel() {
    clearTimeout(hideTimer);
    wheelLayer.classList.remove('doc-wheel-open', 'doc-wheel-expanded');
    hideTimer = setTimeout(() => { wheelLayer.hidden = true; }, 135);
    if (host.contains(focus)) focus.focus({ preventScroll: true });
  }
  canvas.addEventListener('contextmenu', openWheel);
  canvas.addEventListener('keydown', (event) => {
    if (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10') openWheel(event);
  });
  canvas.addEventListener('click', (event) => select(event.target.closest('[data-block]')?.dataset.block));
  wheelLayer.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') { event.preventDefault(); closeWheel(); return; }
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    const buttons = [...wheel.querySelectorAll('button')], here = buttons.indexOf(document.activeElement);
    buttons[(Math.max(-1, here) + (['ArrowLeft', 'ArrowUp'].includes(event.key) ? -1 : 1) + buttons.length) % buttons.length]?.focus();
  });
  wheelLayer.addEventListener('click', (event) => {
    const action = event.target.closest('[data-wheel]')?.dataset.wheel;
    if (action === 'import') {
      outer = !outer;
      if (outer) {
        ring(Object.entries(docSources).map(([id, info]) => [id, info.label]), 186, 139, true);
        wheelLayer.classList.add('doc-wheel-expanded');
        wheel.querySelector('.doc-wheel-source')?.focus();
      } else {
        wheelLayer.classList.remove('doc-wheel-expanded');
        wheel.querySelectorAll('.doc-wheel-source').forEach((button) => button.remove());
      }
      return;
    }
    if (!action) { if (event.target === wheelLayer) closeWheel(); return; }
    closeWheel();
    if (Object.hasOwn(docSources, action)) {
      const version = generation;
      void Promise.resolve(pickSource(action)).then((items) => { if (version === generation) append(items); }).catch((error) => report(error.message));
    } else if (action === 'image') {
      replacement = undefined; file.click();
    } else append({ kind: action, title: action === 'heading' ? 'Heading' : '', text: '' });
  });
  name.addEventListener('input', () => { doc.title = name.value; draw(); });
  properties.addEventListener('input', ({ target }) => {
    const item = current();
    if (!item || !['title', 'text', 'language', 'url', 'width'].includes(target.name)) return;
    item[target.name] = target.name === 'url' ? documentationLink(target.value) : target.name === 'width' ? target.valueAsNumber : target.value;
    const block = canvas.querySelector('[aria-selected=true]');
    if (block) block.innerHTML = blockMarkup(item);
  });
  file.addEventListener('change', async () => {
    const chosen = file.files[0], id = replacement, version = generation;
    file.value = ''; replacement = undefined;
    if (!chosen) return;
    try {
      await decodeArtworkImage(chosen);
      const data = await mediaData(chosen);
      if (version !== generation) return;
      if (!id) { append({ kind: 'image', data, title: chosen.name, width: 100 }); return; }
      const next = normalizeDocumentation({ ...doc, items: doc.items.map((item) => item.id === id ? { ...item, data } : item) });
      if (!next.items.find((item) => item.id === id)?.data) throw new Error('This picture exceeds the document picture budget.');
      doc = next; select(id, true);
    } catch (error) { report(error.message); }
  });
  registerGlow?.(ai, () => ai.open && pending);
  aiForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (pending) return;
    const review = ai.querySelector('.doc-ai-review'), out = ai.querySelector('output'), apply = find('[data-doc=apply-ai]');
    const button = aiForm.querySelector('button'), version = generation;
    pending = true; ai.setAttribute('aria-busy', 'true'); button.disabled = true; draft = undefined; review.hidden = apply.hidden = true;
    out.textContent = 'Reading project files…';
    try {
      draft = await generate(aiForm.querySelector('textarea').value.trim(), (message) => { out.textContent = message; });
      if (version !== generation) { draft = undefined; return; }
      review.innerHTML = draft.map(blockMarkup).join('');
      review.hidden = apply.hidden = false; out.textContent = 'Review the draft before adding it.';
    } catch (error) { out.textContent = error.message.replace(/^Error invoking remote method .*?: Error: /, ''); }
    finally { pending = false; ai.removeAttribute('aria-busy'); button.disabled = false; }
  });
  host.addEventListener('click', async (event) => {
    const action = event.target.closest('[data-doc]')?.dataset.doc, item = current();
    if (!action) return;
    try {
      if (action === 'add') openWheel();
      if (action === 'ai') ai.showModal();
      if (action === 'close-ai') ai.close();
      if (action === 'apply-ai' && draft) { append(draft); draft = undefined; ai.close(); }
      if (action === 'replace') { replacement = selected; file.click(); }
      if (action === 'save-image' && item?.data) {
        const ext = item.data.startsWith('data:image/svg') ? 'svg' : item.data.split('/')[1].split(';')[0];
        await saveCitadelaBlob(`Documentation picture.${ext}`, await (await fetch(item.data)).blob());
      }
      if (action === 'export') {
        const format = find('select').value;
        const filename = title().replace(/[<>:"/\\|?*\p{Cc}]/gu, '_').slice(0, 100);
        report('Preparing ' + documentFormats[format] + '…');
        const saved = await saveCitadelaBlob(`${filename}.${format}`, await exportDocumentation({ ...doc, title: title() }, format));
        report(saved?.canceled ? '' : 'Export ready.');
      }
      if (item && ['up', 'down', 'delete'].includes(action)) {
        const index = doc.items.indexOf(item);
        if (action === 'delete') { doc.items.splice(index, 1); select(doc.items[Math.min(index, doc.items.length - 1)]?.id, true); return; }
        const to = index + (action === 'up' ? -1 : 1);
        if (doc.items[to]) { [doc.items[index], doc.items[to]] = [doc.items[to], item]; draw(); }
      }
    } catch (error) { report(error.message); }
  });
  return {
    snapshot: () => structuredClone(doc),
    show() { name.placeholder = projectTitle() || 'Project documentation'; draw(); inspector(); },
    load(data) { ++generation; doc = normalizeDocumentation(data); name.value = doc.title; select(undefined, true); report(); },
    append,
  };
}
