const icons = {
  planningTab: 'M3 4h7v6H3zm11 10h7v6h-7zM10 7h3v10h1m-2-2 2 2-2 2',
  documentationTab: 'M5 3h10l4 4v14H5zM15 3v5h4M8 11h8m-8 4h8m-8 3h5',
  browserTab: 'M12 4v16M4 12h16',
  previewTab: 'M12 3 3.5 8v8L12 21l8.5-5V8L12 3Zm0 9v9M3.5 8l8.5 4 8.5-4M7.5 6l9 5',
  schematicTab: 'M3 11h5l1-4 3 9 2-7 2 2h5M4 20h5m5 0h6M5 4h3m8 0h3',
  pcbTab: 'M5 3.5h14a1.5 1.5 0 0 1 1.5 1.5v14a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 19V5A1.5 1.5 0 0 1 5 3.5ZM7 8h4l3 3h3m-10 5h4l3-3m-7-6v2m0 6v2m10-7v2',
  ideTab: 'm8 8-4 4 4 4m8-8 4 4-4 4m-3-10-2 12',
  cncDesignerTab: 'm4 16 11-11 5 5L9 21H4v-5Zm8-8 4 4m-7-1 2 2m-5 1 2 2',
  cncTab: 'M4 20h16M6 17h12v3M5 5h14M7 5v8m10-8v8m-7-8v4h4V5m-2 4v5l-1.5 2',
  plotterTab: 'M5 19h14M5 15l4-1 10-10 2 2L11 16l-6 2Zm-1 3h7',
  opticalTab: 'M4 7h3l2-2h6l2 2h3v11H4V7Zm8 2a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7Z',
  mechanicalTab: 'M9 3h6l.5 3 2 1.2 2.8-1 2 3.5-2.2 2v2.6l2.2 2-2 3.5-2.8-1-2 1.2-.5 3H9l-.5-3-2-1.2-2.8 1-2-3.5 2.2-2v-2.6l-2.2-2 2-3.5 2.8 1 2-1.2L9 3Zm3 6a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z',
  engineeringTab: 'M4 20V4m0 16h16M8 16V9l4-4 5 4v7H8Zm0-7h9m-3 7v4M3 5h4M19 18v4',
  assemblyTab: 'm12 3 8 4.5v9L12 21l-8-4.5v-9L12 3Zm0 9 8-4.5M12 12 4 7.5m8 4.5v9m-4-15.7 8 4.5',
  modelTab: 'm4 7 8-4 8 4v10l-8 4-8-4V7Zm8 4v10M4 7l8 4 8-4m-4-2v9l-4 2',
  aeroTab: 'M3 8h11c3.5 0 3.5-5 0-5-1.5 0-2.5.8-2.5 2m-8.5 7h16c3.6 0 3.6 5 0 5-1.5 0-2.5-.8-2.5-2M3 16h7c2.8 0 2.8 4 0 4',
  liquidityTab: 'M12 3c3 4 6 7.6 6 11a6 6 0 0 1-12 0c0-3.4 3-7 6-11zm-3 11c0 1.7 1.1 3 2.5 3.5',
  heatTab: 'M12 3c.4 4-2.2 5-2.2 7.5 0 1.3.8 2 1.6 2 1.1 0 2-1.3 2-3 2.7 2 4.6 4.4 4.6 6.7a6 6 0 1 1-12 0c0-2.1 1-4.1 2.6-5.8',
  projectTab: 'M3.5 7h7l2 2.5h8v9a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1V7Zm0 0V5h7l1.5 2',
  chatTab: 'M5 5h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-8l-5 4v-4H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm3 6h8',
  accountsButton: 'M12 3.5a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM4 21v-2a5 5 0 0 1 5-4.8h6a5 5 0 0 1 5 4.8v2H4Z',
};

function icon(id) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const path = document.createElementNS(svg.namespaceURI, 'path');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'workspace-icon');
  path.setAttribute('d', icons[id]);
  svg.append(path);
  return svg;
}

export function installViewNavigation(tablist, account) {
  const tabs = [...tablist.querySelectorAll('[role="tab"], #browserTab')];
  for (const tab of tabs) {
    const label = [...tab.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE).map((node) => node.textContent).join('').trim();
    const name = tab.getAttribute('aria-label') || label;
    tab.setAttribute('aria-label', name);
    tab.title = name;
    const text = document.createElement('span');
    text.className = 'view-tab-label'; text.textContent = label;
    tab.replaceChildren(icon(tab.id), text);
  }
  account.prepend(icon(account.id));
  tablist.addEventListener('keydown', (event) => {
    const items = [...tablist.querySelectorAll('[role="tab"], #browserTab')];
    const index = items.indexOf(event.target);
    if (index < 0 || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 :
      (index + (event.key === 'ArrowRight' ? 1 : -1) + items.length) % items.length;
    items[next].focus();
    if (items[next].id !== 'browserTab') items[next].click();
  });
}
