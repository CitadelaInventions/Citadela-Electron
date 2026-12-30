import './browserStudio.css';
import { installBrowserHome } from './browserHome.js';
import { motionEnabled } from './interfaceMotion.js';
import { workflowGuest } from './workflowWeb.js';
import { workflowBrowser } from './workflowBrowser.js';

const globe = '<svg class="browser-globe" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a15 15 0 0 1 0 18m0-18a15 15 0 0 0 0 18"/></svg>';

export function createBrowserStudio(panel, strip, { activate, transfer }) {
  let api = window.workspaceBrowser;
  panel.innerHTML = `<form class="browser-toolbar" aria-label="Browser navigation">
      <button class="pcb-tool" type="button" data-browser="back" aria-label="Back">←</button>
      <button class="pcb-tool" type="button" data-browser="forward" aria-label="Forward">→</button>
      <button class="pcb-tool" type="button" data-browser="reload" aria-label="Reload">⟳</button>
      <input name="address" aria-label="Website address or search" placeholder="Enter a website or search" spellcheck="false" maxlength="4096" autocomplete="off">
      <button class="pcb-tool pcb-route-tool" type="submit">Go</button></form>
    <aside class="browser-side" aria-label="Browser tabs"><h2>Browser tabs</h2><div class="browser-side-list"></div></aside>
    <section class="browser-page"><div class="browser-home"></div></section>
    <output class="browser-status" role="status" hidden></output>`;
  const toolbar = panel.querySelector('form'), address = toolbar.elements.address;
  const page = panel.querySelector('.browser-page'), status = panel.querySelector('.browser-status'), home = page.querySelector('.browser-home');
  const side = panel.querySelector('.browser-side-list');
  if (workflowGuest) api = workflowBrowser(page);
  const rememberIcon = installBrowserHome(home, (url) => void command('go', url), (url) => api?.command('shortcut-icon', url));
  const rows = new Map();
  const sessionKey = 'citadela-browser-tabs-v1';
  let visible = false, tabs = [], selected, lastLayout, frame, preferred;
  let savedTabs;
  try { savedTabs = JSON.parse(localStorage.getItem(sessionKey)); } catch {}

  function report(message = '') { status.textContent = message; status.hidden = !message; }
  function makeTab(id) {
    const row = document.createElement('span'), tab = document.createElement('button'), close = document.createElement('button');
    row.dataset.browserId = id; row.className = 'browser-workbench-item';
    tab.type = close.type = 'button'; tab.className = 'view-tab browser-workbench-tab'; close.className = 'browser-tab-close';
    tab.dataset.browser = 'select'; close.dataset.browser = 'close';
    tab.setAttribute('role', 'tab'); tab.setAttribute('aria-controls', panel.id);
    tab.innerHTML = globe;
    const icon = new Image(18, 18);
    icon.alt = ''; icon.hidden = true;
    tab.append(icon);
    close.textContent = '×';
    row.append(tab, close);
    rows.set(id, row);
    strip.append(row);
    return row;
  }
  function selectVisibleTab() {
    for (const [id, row] of rows) {
      const active = visible && selected === id;
      row.firstElementChild.setAttribute('aria-selected', String(active));
      row.firstElementChild.classList.toggle('is-active', active);
      if (active) panel.setAttribute('aria-labelledby', row.firstElementChild.id);
    }
  }
  function apply(state) {
    if (!state) return;
    const lastId = selected;
    tabs = state.tabs; selected = state.selected;
    try { localStorage.setItem(sessionKey, JSON.stringify({
      active: tabs.findIndex(({ id }) => id === selected), tabs: tabs.map(({ url, title, icon }) => ({ url, title, icon })),
    })); } catch {}
    const active = tabs.find(({ id }) => id === selected), loading = active?.loading === true;
    if (visible && !tabs.length && lastId != null) {
      panel.setAttribute('aria-label', 'Browser');
      panel.removeAttribute('aria-labelledby');
    }
    const liveIds = new Set(tabs.map(({ id }) => id));
    for (const [id, row] of rows) if (!liveIds.has(id)) { row.remove(); rows.delete(id); }
    for (const { id, title, url, loading, icon } of tabs) {
      const row = rows.get(id) ?? makeTab(id), [tab, close] = row.children;
      const name = title || (url ? new URL(url).hostname : 'New tab');
      tab.id = `website-tab-${id}`;
      tab.title = name; tab.setAttribute('aria-label', name); close.setAttribute('aria-label', 'Close ' + name);
      row.toggleAttribute('data-loading', loading);
      const image = tab.querySelector('img');
      if (icon && image.getAttribute('src') !== icon) image.src = icon;
      if (!icon) image.removeAttribute('src');
      image.hidden = !icon;
      tab.querySelector('svg').toggleAttribute('hidden', Boolean(icon));
      rememberIcon(url, icon);
    }
    selectVisibleTab();
    const sideKey = JSON.stringify([selected, tabs.map(({ id, title, url }) => [id, title, url])]);
    if (sideKey !== side.dataset.state) {
      side.dataset.state = sideKey;
      side.replaceChildren(...tabs.map(({ id, title, url }) => {
        const row = document.createElement('button');
        row.type = 'button'; row.className = 'pcb-tool'; row.textContent = title || (url ? new URL(url).hostname : 'New tab');
        row.setAttribute('aria-current', String(id === selected));
        row.addEventListener('click', () => void command('select', id));
        return row;
      }));
      const newTab = document.createElement('button');
      newTab.type = 'button'; newTab.className = 'pcb-tool'; newTab.textContent = 'New browser tab';
      newTab.addEventListener('click', () => void command('new'));
      side.append(newTab);
    }
    if (document.activeElement !== address || preferred !== selected) address.value = active?.url ?? '';
    preferred = selected;
    toolbar.querySelector('[data-browser=back]').disabled = !active?.back;
    toolbar.querySelector('[data-browser=forward]').disabled = !active?.forward;
    const reload = toolbar.querySelector('[data-browser=reload]');
    reload.disabled = !active?.url && !loading;
    reload.textContent = loading ? '■' : '⟳'; reload.setAttribute('aria-label', loading ? 'Stop loading' : 'Reload');
    home.hidden = Boolean(active?.url);
    report(active?.error || (loading ? 'Loading page…' : ''));
    if (visible && selected !== lastId && selected != null) {
      rows.get(selected)?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: motionEnabled() ? 'smooth' : 'instant' });
    }
    queueLayout();
  }
  async function command(name, value) {
    if (!api) { report('The browser is available in Citadela Electron for Windows.'); return; }
    try { await restored; apply(await api.command(name, value)); }
    catch (error) { report(error.message.replace(/^Error invoking remote method .*?: Error: /, '')); }
  }
  function layout() {
    frame = null;
    const box = page.getBoundingClientRect();
    const bounds = { x: box.x, y: box.y, width: box.width, height: box.height, motion: motionEnabled(),
      visible: visible && !panel.hidden && !document.querySelector('dialog[open], .workflow-tab-menu:not([hidden])') &&
        !document.body.classList.contains('on-launch') };
    const key = JSON.stringify(bounds);
    if (key === lastLayout) return;
    lastLayout = key;
    void api?.command('layout', bounds);
  }
  function queueLayout() { if (!frame) frame = requestAnimationFrame(layout); }
  new ResizeObserver(queueLayout).observe(page);
  new MutationObserver((changes) => {
    if (visible && changes.some(({ target }) =>
      target instanceof HTMLDialogElement || target.classList?.contains('workflow-tab-menu'))) layout();
  }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open', 'hidden'] });
  window.addEventListener('resize', queueLayout);
  api?.onState(apply);
  api?.onTransfer(transfer);
  const restored = api?.command('restore', savedTabs).then(apply).catch(() => {});
  const clickedTab = (event) => event.target.closest('[data-browser-id]');
  strip.addEventListener('click', (event) => {
    const tab = clickedTab(event), action = event.target.closest('[data-browser]')?.dataset.browser;
    if (!tab || !action) return;
    if (action === 'select') activate();
    void command(action, Number(tab.dataset.browserId));
  });
  strip.addEventListener('auxclick', (event) => {
    const tab = clickedTab(event);
    if (tab && event.button === 1) { event.preventDefault(); void command('close', Number(tab.dataset.browserId)); }
  });
  strip.addEventListener('keydown', (event) => {
    const tab = clickedTab(event);
    if (tab && event.key === 'Delete') { event.preventDefault(); void command('close', Number(tab.dataset.browserId)); }
  });
  toolbar.addEventListener('click', (event) => {
    const action = event.target.closest('[data-browser]')?.dataset.browser;
    if (action) void command(action);
  });
  toolbar.addEventListener('submit', (event) => {
    event.preventDefault();
    void command('go', address.value).then(() => address.blur());
  });
  return {
    show() { visible = true; selectVisibleTab(); queueLayout(); },
    newTab() { void command('new').then(() => address.focus({ preventScroll: true })); },
    links: () => tabs.filter(({ url }) => url).map(({ url, title, icon }) => ({ url, title, icon })),
    hide() { visible = false; selectVisibleTab(); layout(); },
  };
}
