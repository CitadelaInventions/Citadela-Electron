function address(input) {
  const text = String(input ?? '').trim();
  if (!text) return '';
  let url;
  if (/^[a-z][a-z0-9+.-]*:/i.test(text)) url = new URL(text);
  else if (/^(?:localhost|[^\s]+\.[^\s]+)(?::\d+)?(?:\/.*)?$/i.test(text)) url = new URL('https://' + text);
  else url = new URL('https://www.google.com/search?q=' + encodeURIComponent(text));
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Use an HTTP or HTTPS website address.');
  return url.href;
}

export function workflowBrowser(page) {
  const surface = document.createElement('div'), frame = document.createElement('iframe'), open = document.createElement('a');
  surface.className = 'workflow-browser';
  frame.title = 'Website';
  frame.setAttribute('sandbox', 'allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox');
  frame.referrerPolicy = 'no-referrer';
  open.textContent = 'Open site in a browser tab'; open.target = '_blank'; open.rel = 'noopener noreferrer';
  surface.append(frame, open); surface.hidden = true; page.append(surface);
  const tabs = [];
  let selected, counter = 0, shown;
  function add(url = '') {
    const tab = { id: ++counter, trail: [url], position: 0 };
    tabs.push(tab); selected = tab; return tab;
  }
  function state() {
    const url = selected?.trail[selected.position] ?? '';
    if (url !== shown) {
      if (url) frame.src = open.href = url; else frame.removeAttribute('src');
      shown = url;
    }
    surface.hidden = !url;
    return { selected: selected?.id, tabs: tabs.map(({ id, trail, position }) => ({
      id, url: trail[position], title: trail[position] ? new URL(trail[position]).hostname : 'New tab',
      back: position > 0, forward: position + 1 < trail.length,
    })) };
  }
  return {
    onState() {}, onTransfer() {},
    async command(name, value) {
      if (name === 'layout' || name === 'shortcut-icon') return;
      if (name === 'restore' && !tabs.length) {
        for (const previous of (value?.tabs ?? []).slice(0, 40)) {
          try { add(address(previous.url)); } catch {}
        }
        selected = tabs[value?.active] ?? tabs.at(-1);
      }
      if (name === 'new') add();
      if (name === 'go') {
        const url = address(value), tab = selected ?? add();
        tab.trail.splice(tab.position + 1, tab.trail.length, url); tab.position++;
      }
      if (name === 'select') selected = tabs.find(({ id }) => id === value) ?? selected;
      if (name === 'close') {
        const index = tabs.findIndex(({ id }) => id === value);
        if (index >= 0) { const [closed] = tabs.splice(index, 1); if (closed === selected) selected = tabs[index] ?? tabs[index - 1]; }
      }
      if (name === 'back' && selected?.position > 0) selected.position--;
      if (name === 'forward' && selected && selected.position + 1 < selected.trail.length) selected.position++;
      if (name === 'reload' && shown) frame.src = shown;
      return state();
    },
  };
}
