import { createSchematicView } from './schematicView.js';

export function createSchemeAiActivity() {
  const activity = document.getElementById('schemeAiActivity');
  const list = document.getElementById('schemeAiLog');
  const canvas = document.getElementById('schemeAiPreview');
  const caption = document.getElementById('schemeAiCaption');
  let view;
  let selected;

  function show(entry, snapshot, focusId) {
    selected?.removeAttribute('aria-current');
    selected = entry;
    selected.setAttribute('aria-current', 'step');
    canvas.hidden = caption.hidden = false;
    caption.textContent = entry.textContent;
    view ??= createSchematicView(canvas);
    view.canvas.setAttribute('aria-label', 'AI schematic preview');
    view.setDocument(snapshot);
    view.setSelection(focusId ? { kind: 'component', componentId: focusId } : null);
    view.resetView();
  }

  function record(message, snapshot, focusId) {
    activity.hidden = false;
    const row = document.createElement('li');
    if (snapshot) {
      const saved = structuredClone(snapshot);
      const entry = document.createElement('button');
      entry.type = 'button';
      entry.textContent = message;
      entry.addEventListener('click', () => show(entry, saved, focusId));
      row.append(entry);
      list.append(row);
      show(entry, saved, focusId);
    } else {
      row.textContent = message;
      list.append(row);
    }
    list.scrollTop = list.scrollHeight;
  }

  return { record, reset() {
    list.replaceChildren();
    selected = null;
    canvas.hidden = caption.hidden = true;
    activity.open = true;
  } };
}
