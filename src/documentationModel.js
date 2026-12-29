export const documentKinds = ['heading', 'text', 'image', 'code', 'link', 'tree'];
export const documentLimit = 12 * 1024 * 1024;
const clean = (value, limit) => typeof value === 'string' ? value.slice(0, limit) : '';

export function documentationLink(value) {
  try {
    const url = new URL(value);
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) return url.href;
  } catch {}
  return '';
}

export function documentationMedia(value) {
  return typeof value === 'string' && value.length < documentLimit &&
    /^data:image\/(?:png|jpeg|webp|gif|svg\+xml);base64,[a-z0-9+/]+={0,2}$/i.test(value) ? value : '';
}

export function normalizeDocumentation(input) {
  const items = [], ids = new Set();
  let mediaBudget = documentLimit;
  for (const raw of (Array.isArray(input?.items) ? input.items : []).slice(0, 100)) {
    if (!raw || typeof raw.id !== 'string' || !/^[\w-]{1,80}$/.test(raw.id) || ids.has(raw.id) ||
      !documentKinds.includes(raw.kind)) continue;
    ids.add(raw.id);
    const item = { id: raw.id, kind: raw.kind, title: clean(raw.title, 160), text: clean(raw.text, 40_000),
      source: clean(raw.source, 120), language: clean(raw.language, 20), url: documentationLink(raw.url) };
    if (raw.kind === 'image') {
      const data = documentationMedia(raw.data);
      item.data = data.length <= mediaBudget ? data : '';
      mediaBudget -= item.data.length;
      item.width = Number.isFinite(raw.width) ? Math.min(100, Math.max(25, raw.width)) : 100;
    }
    items.push(item);
  }
  return { version: 1, title: clean(input?.title, 140), items };
}

export function newDocumentItem(input) {
  return { id: crypto.randomUUID(), ...input };
}

export const escapeMarkup = (value) => String(value ?? '').replace(/[&<>"']/g, (char) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

export async function mediaData(blob) {
  return new Promise((resolve, reject) => {
    const read = new FileReader();
    read.onload = () => resolve(read.result);
    read.onerror = () => reject(new Error('Could not read the image.'));
    read.readAsDataURL(blob);
  });
}

export function projectFileGroup(name) {
  return ({
    planning: 'planning', documentation: 'documentation', circuits: 'schematic', simulation: 'preview', pcb: 'pcb',
    ide: 'ide', engineering: 'engineering', mechanical: 'mechanical', modeling: 'model', aerodynamics: 'aero', liquidity: 'liquidity', thermal: 'heat',
    cnc: /\/(?:design|source)/i.test(name) ? 'designer' : 'cnc', optical: 'optical', plotter: 'plotter', browser: 'browser',
  })[name.split('/')[0]] ?? 'files';
}

const tokens = /(\/\*[\s\S]*?\*\/|\/\/[^\n]*|^\s*#[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b(?:0x[\da-fA-F]+|\d+(?:\.\d+)?)\b|\b(?:def|return|include|class|function|const|let|var|void|unsigned|char|int|bool|float|double|long|short|if|else|for|while|import|from|try|except|true|false|null|None|True|False|public|private|new|print|await|async|using|static|case|break|continue)\b)/gm;

export function highlightDocumentCode(value) {
  const text = String(value ?? '');
  let position = 0, html = '';
  for (const match of text.matchAll(tokens)) {
    const token = match[0], type = /^\s*(?:\/\/|\/\*|#)/.test(token) ? 'comment' : /^['"]/.test(token) ? 'string' :
      /^\d/.test(token) ? 'number' : 'keyword';
    html += escapeMarkup(text.slice(position, match.index)) + `<span class="code-${type}">${escapeMarkup(token)}</span>`;
    position = match.index + token.length;
  }
  return html + escapeMarkup(text.slice(position));
}
