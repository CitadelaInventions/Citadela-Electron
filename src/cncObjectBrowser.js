function node(tag, label, attributes = {}) {
  const element = document.createElement(tag);
  if (label) element.textContent = label;
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  return element;
}

export function createCncObjectBrowser({ getItems, getPcb, groups, onFocus, onSave }) {
  const view = document.getElementById('cncObjectTree');
  const name = document.getElementById('cncObjectGroupName');
  const create = document.getElementById('cncObjectGroupAdd');
  const solo = document.getElementById('cncSoloObjects');
  const checked = new Set(), expanded = new Set(['operations']);
  let focus = new Set();
  let entries = new Map();

  function select(ids) {
    focus = new Set(ids);
    for (const button of view.querySelectorAll('[data-object-preview]')) {
      button.setAttribute('aria-pressed', String(focus.has(button.dataset.objectPreview)));
    }
    onFocus([...focus], solo.checked);
  }
  function updateCreate() {
    create.disabled = checked.size < 2 || !name.value.trim();
  }
  function render() {
    const items = getItems(), pcb = getPcb();
    entries = new Map(items.map((item) => [item.id, item]));
    for (const group of pcb) for (const part of group.parts) entries.set(part.id, part);
    for (const id of checked) if (!entries.has(id)) checked.delete(id);
    view.replaceChildren();

    function row({ id, name }) {
      const choice = node('input', '', { type: 'checkbox', 'aria-label': `Group ${name}` });
      choice.checked = checked.has(id);
      choice.addEventListener('change', () => {
        if (choice.checked) checked.add(id); else checked.delete(id);
        for (const other of view.querySelectorAll('[data-group-object]')) {
          if (other.dataset.groupObject === id) other.checked = choice.checked;
        }
        updateCreate();
      });
      choice.dataset.groupObject = id;
      const button = node('button', name, { type: 'button', 'aria-pressed': String(focus.has(id)), title: name });
      button.dataset.objectPreview = id;
      button.addEventListener('click', () => select([id]));
      return nodeRow(choice, button);
    }
    function nodeRow(...children) {
      const item = node('div', '', { class: 'cnc-tree-row' });
      item.append(...children);
      return item;
    }
    function branch(parent, id, label, draw, open = expanded.has(id)) {
      const detail = node('details');
      detail.open = open;
      detail.append(node('summary', label));
      const content = node('div', '', { class: 'cnc-tree-children' });
      detail.append(content);
      detail.addEventListener('toggle', () => {
        if (detail.open) {
          expanded.add(id);
          if (!content.hasChildNodes()) draw(content);
        } else expanded.delete(id);
      });
      if (open) draw(content);
      parent.append(detail);
    }
    branch(view, 'operations', `Operations · ${items.length}`, (body) => {
      for (const item of items) body.append(row(item));
      if (!items.length) body.append(node('p', 'No objects placed.'));
    });
    if (pcb.length) branch(view, 'pcb', 'PCB parts by net', (body) => {
      for (const group of pcb) branch(body, `net:${group.id}`, `${group.name} · ${group.parts.length}`,
        (content) => {
          const preview = node('button', 'Preview net', { type: 'button' });
          preview.addEventListener('click', () => select(group.parts.map(({ id }) => id)));
          content.append(nodeRow(preview));
          for (const part of group.parts) content.append(row(part));
        });
    });
    for (const group of groups) {
      const parts = group.members.map((id) => entries.get(id)).filter(Boolean);
      if (!parts.length) continue;
      branch(view, group.id, `${group.name} · ${parts.length}`, (content) => {
        const preview = node('button', 'Preview group', { type: 'button' });
        preview.addEventListener('click', () => select(parts.map(({ id }) => id)));
        const remove = node('button', 'Remove group', { type: 'button', 'aria-label': `Remove group ${group.name}` });
        remove.addEventListener('click', () => {
          groups.splice(groups.indexOf(group), 1);
          render();
          onSave();
        });
        content.append(nodeRow(preview, remove));
        for (const part of parts) content.append(row(part));
      });
    }
    updateCreate();
  }
  name.addEventListener('input', updateCreate);
  create.addEventListener('click', () => {
    if (create.disabled) return;
    const id = crypto.randomUUID();
    const members = [...checked];
    groups.push({ id, name: name.value.trim(), members });
    checked.clear();
    name.value = '';
    expanded.add(id);
    render();
    select(members);
    onSave();
  });
  solo.addEventListener('change', () => select([...focus]));
  return { render, sync(ids) { focus = new Set(ids); }, reset() { checked.clear(); focus.clear(); solo.checked = false; } };
}
