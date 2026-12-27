export function installFileManager() {
  const api = window.citadelaFiles;
  if (!api) return;
  const dialog = document.createElement('dialog');
  dialog.className = 'workspace-modal citadela-file-manager';
  dialog.setAttribute('aria-labelledby', 'citadelaFileTitle');
  dialog.innerHTML = `<header><div><span>Citadela File Manager</span><h2 id="citadelaFileTitle"></h2></div>
      <button type="button" class="pcb-tool" data-close>Cancel</button></header>
    <form class="file-location"><button type="button" class="pcb-tool" data-up>↑ Up</button>
      <input aria-label="Folder path" name="location" spellcheck="false"><button class="pcb-tool">Go</button></form>
    <div class="file-main"><nav aria-label="Locations"></nav><section><label class="file-search">Filter files
      <input type="search" autocomplete="off"></label><div class="file-list" role="group" aria-label="Folder contents"></div></section></div>
    <form class="file-create" hidden><label>Folder name <input name="folder" required></label><button class="pcb-tool">Create folder</button></form>
    <form class="file-submit"><button type="button" class="pcb-tool" data-folder>New folder</button>
      <label data-file-name>File name <input name="filename" autocomplete="off" spellcheck="false"></label>
      <span data-selection></span><button class="pcb-tool pcb-route-tool" data-accept></button></form>
    <output class="file-message" role="status"></output>`;
  document.body.append(dialog);
  const find = (selector) => dialog.querySelector(selector);
  const location = find('[name=location]');
  const search = find('input[type=search]');
  const filename = find('[name=filename]');
  const list = find('.file-list');
  const message = find('output');
  const accept = find('[data-accept]');
  const places = find('nav');
  const create = find('.file-create');
  let active, loaded, overwrite, loading, saving, navigation = 0;
  let previousFocus;
  const queue = [];
  const selected = new Set();

  function announce(value) { message.textContent = value; }
  function updateSelection() {
    find('[data-selection]').textContent = active.mode === 'open' && selected.size ? selected.size + ' selected' : '';
    accept.textContent = overwrite ? 'Replace file' : active.mode === 'save' ? 'Save' : 'Open';
    accept.disabled = loading || saving || (active.mode === 'open' ? !selected.size : !filename.value.trim());
    for (const row of list.querySelectorAll('button[data-file]')) row.setAttribute('aria-pressed', String(selected.has(row.dataset.file)));
  }

  function draw() {
    const term = search.value.toLowerCase();
    const rows = [];
    for (const item of loaded?.items ?? []) {
      if (!item.name.toLowerCase().includes(term)) continue;
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'file-row';
      const mark = document.createElement('span');
      mark.className = item.folder ? 'file-folder-icon' : 'file-document-icon';
      mark.setAttribute('aria-hidden', 'true');
      const name = document.createElement('span');
      name.textContent = item.name;
      row.append(mark, name);
      row.title = item.name;
      if (!item.folder) row.dataset.file = item.name;
      const folderPath = () => loaded.directory.replace(/[\\/]$/, '') + (loaded.directory.includes('\\') ? '\\' : '/') + item.name;
      row.addEventListener('click', (event) => {
        if (item.folder) return;
        overwrite = null;
        announce('');
        const already = selected.has(item.name);
        if (!active.multiple || !(event.ctrlKey || event.metaKey || event.shiftKey)) selected.clear();
        if (already && (event.ctrlKey || event.metaKey)) selected.delete(item.name);
        else selected.add(item.name);
        if (active.mode === 'save') filename.value = item.name;
        updateSelection();
      });
      const open = () => {
        if (item.folder) void navigate(folderPath());
        else if (active.mode === 'open') { selected.add(item.name); void finish(); }
      };
      row.addEventListener('dblclick', open);
      row.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && item.folder) { event.preventDefault(); open(); }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          (event.key === 'ArrowDown' ? row.nextElementSibling : row.previousElementSibling)?.focus();
        }
      });
      rows.push(row);
    }
    if (!rows.length) {
      const empty = document.createElement('p');
      empty.textContent = term ? 'No matching files.' : 'No files of the selected type in this folder.';
      rows.push(empty);
    }
    list.replaceChildren(...rows);
    updateSelection();
  }

  async function navigate(path) {
    const ticket = ++navigation;
    loading = true;
    updateSelection();
    announce('Opening folder…');
    try {
      const result = await api.list(active.id, path.trim());
      if (ticket !== navigation) return;
      loaded = result;
      location.value = loaded.directory;
      find('[data-up]').disabled = loaded.parent === loaded.directory;
      search.value = '';
      selected.clear();
      overwrite = null;
      announce(active.filters.length && !active.filters.includes('*') ? 'File types ' + active.filters.join(', ') : '');
      draw();
    } catch (error) { if (ticket === navigation) announce(error.message); }
    finally {
      if (ticket === navigation) { loading = false; updateSelection(); }
    }
  }

  async function finish(cancel = false) {
    if (!active || saving || (!cancel && accept.disabled)) return;
    saving = true;
    updateSelection();
    try {
      const names = cancel ? null : active.mode === 'save' ? [filename.value.trim()] : [...selected];
      const result = await api.finish(active.id, names, overwrite);
      if (result.overwrite) {
        overwrite = result.overwrite;
        announce(overwrite + ' already exists. Select Replace file to overwrite it.');
        return;
      }
      active = null;
      navigation++;
      dialog.close();
      if (queue.length) show(queue.shift());
      else previousFocus?.focus?.({ preventScroll: true });
    } catch (error) { announce(error.message); }
    finally { saving = false; if (active) updateSelection(); }
  }

  function addPlace(name, target) {
    const button = document.createElement('button');
    button.className = 'pcb-tool';
    button.type = 'button';
    button.textContent = name;
    button.addEventListener('click', () => void navigate(target));
    places.append(button);
  }

  function show(request) {
    previousFocus = document.activeElement;
    active = request;
    loaded = null;
    overwrite = null;
    filename.value = request.filename;
    find('h2').textContent = request.title;
    find('[data-file-name]').hidden = request.mode !== 'save';
    create.hidden = true;
    places.replaceChildren();
    list.replaceChildren();
    selected.clear();
    for (const place of request.places) addPlace(place.name, place.path);
    void api.drives(request.id).then((values) => {
      if (active === request) for (const drive of values) addPlace(drive, drive);
    }).catch(() => {});
    dialog.showModal();
    (request.mode === 'save' ? filename : location).focus();
    void navigate(request.initial);
  }

  find('[data-close]').addEventListener('click', () => void finish(true));
  dialog.addEventListener('cancel', (event) => { event.preventDefault(); void finish(true); });
  find('[data-up]').addEventListener('click', () => { if (loaded) void navigate(loaded.parent); });
  find('.file-location').addEventListener('submit', (event) => { event.preventDefault(); void navigate(location.value); });
  find('.file-submit').addEventListener('submit', (event) => { event.preventDefault(); void finish(); });
  find('[data-folder]').addEventListener('click', () => {
    create.hidden = !create.hidden;
    if (!create.hidden) create.elements.folder.focus();
  });
  create.addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      const location = await api.folder(active.id, create.elements.folder.value.trim());
      create.reset();
      create.hidden = true;
      await navigate(location);
    } catch (error) { announce(error.message); }
  });
  search.addEventListener('input', draw);
  filename.addEventListener('input', () => { overwrite = null; announce(''); updateSelection(); });
  api.onPicker((request) => { if (active) queue.push(request); else show(request); });

  document.addEventListener('click', (event) => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || input.type !== 'file' || input.disabled) return;
    event.preventDefault();
    const title = input.getAttribute('aria-label') || input.title || (input.multiple ? 'Open files' : 'Open file');
    void api.importFiles(title, input.accept, input.multiple).then((files) => {
      if (!files.length) return;
      const transfer = new DataTransfer();
      for (const file of files) transfer.items.add(new File([file.bytes], file.name, { lastModified: file.modified,
        type: imageType(file.name) }));
      input.files = transfer.files;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }).catch((error) => reportFileError(error));
  }, true);
}

function imageType(name) {
  const extension = name.split('.').at(-1).toLowerCase();
  const types = { jpg: 'jpeg', jfif: 'jpeg', svg: 'svg+xml', ico: 'x-icon', tif: 'tiff' };
  return /^(png|jpg|jpeg|jfif|svg|bmp|gif|webp|avif|ico|tif|tiff)$/.test(extension) ? 'image/' + (types[extension] || extension) : '';
}

export function reportFileError(error) {
  const status = document.createElement('output');
  status.className = 'file-toast';
  status.setAttribute('role', 'alert');
  status.textContent = error.message || 'Citadela could not read or write that file.';
  document.body.append(status);
  setTimeout(() => status.remove(), 6000);
}

export async function saveCitadelaBlob(name, blob) {
  if (window.citadelaFiles) return window.citadelaFiles.exportFile(name, new Uint8Array(await blob.arrayBuffer()));
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1500);
  return { canceled: false };
}
