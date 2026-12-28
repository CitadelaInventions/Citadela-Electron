import './browserStudio.css';

export function createBrowserStudio(panel) {
  const api = window.workspaceBrowser;
  panel.innerHTML = `<div class="browser-tabbar"><div class="browser-tabs" role="tablist" aria-label="Browser tabs"></div>
    <button class="pcb-tool" type="button" data-browser="new" aria-label="New browser tab" title="New browser tab">+</button></div>
    <form class="browser-toolbar" aria-label="Browser navigation">
      <button class="pcb-tool" type="button" data-browser="back" aria-label="Back">←</button>
      <button class="pcb-tool" type="button" data-browser="forward" aria-label="Forward">→</button>
      <button class="pcb-tool" type="button" data-browser="reload" aria-label="Reload">⟳</button>
      <input name="address" aria-label="Website address or search" placeholder="Enter a website or search" spellcheck="false" maxlength="4096" autocomplete="off">
      <button class="pcb-tool pcb-route-tool" type="submit">Go</button></form>
    <section class="browser-page"><div class="browser-empty">
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a15 15 0 0 1 0 18m0-18a15 15 0 0 0 0 18"/></svg>
      <h2>Browser</h2><p>Enter a website or search to open a page.</p></div></section>
    <output class="browser-status" role="status"></output>`;
  const strip = panel.querySelector('.browser-tabs'), toolbar = panel.querySelector('form'), address = toolbar.elements.address;
  const page = panel.querySelector('.browser-page'), status = panel.querySelector('output');
  let visible = false, tabs = [], selected, lastLayout, frame, preferred;
  function report(message = '') { status.textContent = message; status.hidden = !message; }
  function apply(state) {
    if (!state) return;
    tabs = state.tabs; selected = state.selected;
    const active = tabs.find(({ id }) => id === selected), loading = active?.loading === true;
    const ids = [...strip.children].map((row) => Number(row.dataset.id));
    if (ids.length !== tabs.length || ids.some((id, index) => id !== tabs[index].id)) {
      strip.replaceChildren(...tabs.map(({ id }) => {
        const row = document.createElement('div'), label = document.createElement('button'), close = document.createElement('button');
        row.dataset.id = id; row.className = 'browser-tab-item';
        label.type = close.type = 'button'; label.dataset.browser = 'select'; close.dataset.browser = 'close';
        label.setAttribute('role', 'tab');
        close.textContent = '×';
        row.append(label, close);
        return row;
      }));
    }
    tabs.forEach(({ id, title, loading }, index) => {
      const row = strip.children[index], [label, close] = row.children, name = title || 'New tab';
      label.textContent = name; label.title = name; close.setAttribute('aria-label', 'Close ' + name);
      label.setAttribute('aria-selected', String(id === selected));
      row.toggleAttribute('data-loading', loading);
    });
    if (document.activeElement !== address || preferred !== selected) address.value = active?.url ?? '';
    preferred = selected;
    toolbar.querySelector('[data-browser=back]').disabled = !active?.back;
    toolbar.querySelector('[data-browser=forward]').disabled = !active?.forward;
    const reload = toolbar.querySelector('[data-browser=reload]');
    reload.disabled = !active?.url && !loading;
    reload.textContent = loading ? '■' : '⟳'; reload.setAttribute('aria-label', loading ? 'Stop loading' : 'Reload');
    page.querySelector('.browser-empty').hidden = Boolean(active?.url);
    report(active?.error || (loading ? 'Loading page…' : ''));
    queueLayout();
  }
  async function command(name, value) {
    if (!api) { report('The browser is available in Citadela Electron for Windows.'); return; }
    try { apply(await api.command(name, value)); }
    catch (error) { report(error.message.replace(/^Error invoking remote method .*?: Error: /, '')); }
  }
  function layout() {
    frame = null;
    const box = page.getBoundingClientRect();
    const bounds = { x: box.x, y: box.y, width: box.width, height: box.height,
      visible: visible && !panel.hidden && !document.querySelector('dialog[open]') && !document.body.classList.contains('on-launch') };
    const key = JSON.stringify(bounds);
    if (key === lastLayout) return;
    lastLayout = key;
    void api?.command('layout', bounds);
  }
  function queueLayout() { if (!frame) frame = requestAnimationFrame(layout); }
  new ResizeObserver(queueLayout).observe(page);
  // Native page content sits above the app renderer and must move out of the way of dialogs.
  new MutationObserver((changes) => {
    if (visible && changes.some(({ target }) => target instanceof HTMLDialogElement)) layout();
  }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] });
  window.addEventListener('resize', queueLayout);
  api?.onState(apply);
  panel.addEventListener('click', (event) => {
    const button = event.target.closest('[data-browser]');
    if (!button) return;
    const action = button.dataset.browser;
    void command(action, Number(button.closest('[data-id]')?.dataset.id));
    if (action === 'new') address.focus();
  });
  toolbar.addEventListener('submit', (event) => {
    event.preventDefault();
    void command('go', address.value).then(() => address.blur());
  });
  return {
    show(newTab = false) {
      visible = true;
      if (newTab || !tabs.length) { void command('new'); address.focus({ preventScroll: true }); }
      queueLayout();
    },
    hide() { visible = false; layout(); },
  };
}
