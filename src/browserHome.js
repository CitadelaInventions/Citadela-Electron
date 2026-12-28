const previewImages = import.meta.glob('./browserShortcuts/*.svg', { eager: true, import: 'default', query: '?url' });
const stock = [
  ['GitHub', 'https://github.com/', 'github'],
  ['Pastebin', 'https://pastebin.com/', 'pastebin'],
  ['Tinkercad', 'https://www.tinkercad.com/', 'tinkercad'],
  ['Spotify', 'https://open.spotify.com/', 'spotify'],
  ['ChatGPT', 'https://chatgpt.com/', 'openai'],
  ['Claude', 'https://claude.ai/', 'claude'],
  ['Arduino', 'https://www.arduino.cc/', 'arduino'],
  ['KiCad', 'https://www.kicad.org/', 'kicad'],
].map(([name, url, brand]) => ({ name, url, brand }));
const storage = 'citadela-browser-shortcuts';
const pageSize = 8, maxShortcuts = 40;
const stockByUrl = new Map(stock.map((shortcut) => [shortcut.url, shortcut]));

function shortcutAddress(text) {
  const url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('Enter an HTTP or HTTPS website.');
  return url.href;
}

export function installBrowserHome(host, open, requestIcon) {
  host.innerHTML = `<header class="browser-home-heading"><div><h2>New tab</h2><p>Open a shortcut or enter a website above.</p></div>
    <button class="pcb-tool" type="button" data-home="edit" aria-pressed="false">Edit shortcuts</button></header>
    <form class="browser-shortcut-form" hidden>
      <label>Name <input name="name" maxlength="32" required></label>
      <label>Website <input name="url" maxlength="2048" placeholder="example.com" required></label>
      <button class="pcb-tool pcb-route-tool" type="submit">Add site</button>
      <button class="pcb-tool" type="button" data-home="cancel" hidden>Cancel edit</button>
    </form>
    <div class="browser-shortcut-grid"></div>
    <div class="browser-home-pages" hidden><button class="pcb-tool" type="button" data-home="previous" aria-label="Previous shortcuts">‹</button>
      <span></span><button class="pcb-tool" type="button" data-home="next" aria-label="More shortcuts">›</button></div>
    <output class="browser-home-status" hidden></output>`;
  const grid = host.querySelector('.browser-shortcut-grid'), form = host.querySelector('form');
  const edit = host.querySelector('[data-home=edit]'), cancel = host.querySelector('[data-home=cancel]');
  const pages = host.querySelector('.browser-home-pages'), status = host.querySelector('output');
  const icons = new Map();
  let editing = false, changeIndex, page = 0, shortcuts = stock;
  try {
    const saved = JSON.parse(localStorage.getItem(storage));
    if (Array.isArray(saved)) shortcuts = saved.slice(0, maxShortcuts).flatMap(({ name, url, icon }) => {
      try {
        if (typeof icon === 'string' && icon.length <= 90_000 && /^data:image\/[a-z+.-]+;base64,[a-z\d+/=]+$/i.test(icon)) icons.set(url, icon);
        return typeof name === 'string' && typeof url === 'string' && name.trim()
          ? [{ ...stockByUrl.get(shortcutAddress(url)), name: name.slice(0, 32), url: shortcutAddress(url) }] : [];
      } catch { return []; }
    });
  } catch { /* use the default shortcuts */ }
  function report(message = '') { status.textContent = message; status.hidden = !message; }
  function save() {
    try { localStorage.setItem(storage, JSON.stringify(shortcuts.map(({ name, url }) => ({ name, url, icon: icons.get(url) })))); }
    catch { report('Shortcut changes could not be saved to this profile.'); }
  }
  function reset() { form.reset(); changeIndex = undefined; cancel.hidden = true; form.querySelector('[type=submit]').textContent = 'Add site'; }
  function render() {
    edit.setAttribute('aria-pressed', String(editing));
    edit.textContent = editing ? 'Done' : 'Edit shortcuts';
    form.hidden = !editing;
    const count = Math.max(1, Math.ceil(shortcuts.length / pageSize));
    page = Math.min(page, count - 1);
    pages.hidden = count < 2;
    pages.querySelector('span').textContent = `${page + 1} / ${count}`;
    pages.querySelector('[data-home=previous]').disabled = !page;
    pages.querySelector('[data-home=next]').disabled = page + 1 >= count;
    grid.replaceChildren();
    shortcuts.slice(page * pageSize, (page + 1) * pageSize).forEach(({ name, url, brand }, index) => {
      const card = document.createElement('article');
      const link = document.createElement('button'), thumb = document.createElement('span'), title = document.createElement('span');
      link.type = 'button'; link.dataset.home = editing ? 'change' : 'open'; card.dataset.shortcut = index + page * pageSize;
      link.className = 'browser-shortcut'; link.title = new URL(url).hostname;
      thumb.className = 'browser-thumb'; thumb.dataset.brand = brand || 'site';
      title.textContent = name;
      thumb.setAttribute('aria-hidden', 'true');
      const thumbnail = previewImages[`./browserShortcuts/${brand}.svg`] || icons.get(url);
      if (thumbnail) {
        const image = new Image();
        image.src = thumbnail; image.alt = '';
        thumb.append(image);
      } else {
        thumb.textContent = name[0].toUpperCase();
      }
      link.append(thumb, title);
      card.append(link);
      if (editing) {
        const remove = document.createElement('button');
        remove.className = 'browser-shortcut-remove'; remove.dataset.home = 'remove'; remove.type = 'button'; remove.textContent = '×';
        remove.setAttribute('aria-label', 'Remove ' + name); card.append(remove);
      }
      grid.append(card);
    });
  }
  host.addEventListener('click', (event) => {
    const button = event.target.closest('[data-home]');
    if (!button) return;
    const index = Number(button.closest('[data-shortcut]')?.dataset.shortcut);
    const shortcut = shortcuts[index];
    switch (button.dataset.home) {
      case 'edit': editing = !editing; reset(); report(); render(); break;
      case 'open': if (shortcut) open(shortcut.url); break;
      case 'change':
        if (!shortcut) break;
        changeIndex = index; form.elements.name.value = shortcut.name; form.elements.url.value = shortcut.url;
        form.querySelector('[type=submit]').textContent = 'Save site'; cancel.hidden = false; form.elements.name.focus(); break;
      case 'remove': shortcuts = shortcuts.filter((_item, at) => at !== index); reset(); save(); render(); break;
      case 'cancel': reset(); report(); break;
      case 'previous': page--; render(); break;
      case 'next': page++; render(); break;
    }
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    try {
      report();
      const name = form.elements.name.value.trim(), url = shortcutAddress(form.elements.url.value.trim());
      if (!name) throw new Error('Enter a shortcut name.');
      if (changeIndex == null && shortcuts.length >= maxShortcuts) throw new Error('Remove a shortcut before adding another.');
      const index = changeIndex ?? shortcuts.length;
      shortcuts = [...shortcuts];
      shortcuts[index] = { ...stockByUrl.get(url), name, url };
      page = Math.floor(index / pageSize);
      reset(); save(); render();
      if (!stockByUrl.has(url) && !icons.has(url)) void Promise.resolve(requestIcon(url)).then((icon) => {
        if (icon && shortcuts.some((shortcut) => shortcut.url === url)) { icons.set(url, icon); save(); render(); }
      }).catch(() => {});
    } catch (error) { report(error.message === 'Invalid URL' ? 'Enter a valid website address.' : error.message); }
  });
  render();
  return (url, icon) => {
    if (!url || !icon) return;
    const site = new URL(url).origin;
    const matched = shortcuts.filter((shortcut) => new URL(shortcut.url).origin === site && !shortcut.brand);
    const changed = matched.some((shortcut) => icons.get(shortcut.url) !== icon);
    if (changed) {
      matched.forEach((shortcut) => icons.set(shortcut.url, icon));
      save();
      render();
    }
  };
}
