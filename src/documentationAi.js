import { strFromU8, unzipSync } from 'fflate';
import { fileText } from './documentationSources.js';

const textFile = /\.(?:ino|pde|py|c|h|cpp|hpp|js|ts|json|xml|ya?ml|css|html|nc|gcode|txt|md|log|csv|rtf|step|stp|cieng|svg)$/i;
const structuredNames = /"(?:components|wires|parts|vertices|steps|features|strokes|blocks|arrows|items|traces|body|bodies|doc|mesh|stepFiles|data)"\s*:/g;

function sample(text, limit = 6500) {
  if (text.length <= limit) return text;
  const cut = Math.floor(limit / 4);
  return `${text.slice(0, cut * 2)}\n[Middle excerpt]\n${text.slice(text.length / 2, text.length / 2 + cut)}\n[End excerpt]\n${text.slice(-cut)}`;
}

function previewJson(text) {
  try {
    const data = JSON.parse(text);
    if (!data || typeof data !== 'object') return sample(text);
    return sample(JSON.stringify(data, (_key, value) => {
      if (typeof value === 'string' && value.startsWith('data:image/')) return '[Embedded image]';
      if (typeof value === 'string' && value.length > 900) return sample(value, 820);
      if (Array.isArray(value) && value.length > 35) return {
        count: value.length, firstEntries: value.slice(0, 15), lastEntries: value.slice(-4),
      };
      return value;
    }));
  } catch { return sample(text.replace(structuredNames, (name) => '\n' + name)); }
}

function officeText(value) {
  if (!(value instanceof Uint8Array) || value.length > 10 * 1024 * 1024) return '';
  let total = 0;
  try {
    const parts = unzipSync(value, { filter(entry) {
      if (!/^(?:word\/document\.xml|ppt\/slides\/slide\d+\.xml)$/.test(entry.name)) return false;
      total += entry.originalSize;
      if (total > 2_000_000) throw new Error('Office attachment exceeds extraction limit.');
      return true;
    } });
    const parser = new DOMParser();
    return Object.entries(parts).sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
      .map(([, bytes]) => [...parser.parseFromString(strFromU8(bytes), 'application/xml').getElementsByTagNameNS('*', 't')]
        .map((node) => node.textContent).join(' ')).join('\n');
  } catch { return ''; }
}

export async function draftProjectDocumentation(api, files, prompt, report) {
  if (!api) throw new Error('Documentation AI is available in the desktop app.');
  if (!prompt) throw new Error('Describe the project before generating a draft.');
  const paths = Object.keys(files);
  const entries = paths.map((path) => {
    const value = files[path], size = value?.length ?? 0;
    let excerpt = '';
    if (textFile.test(path)) {
      if (/\.(json|cieng)$/i.test(path) && size < 12_500_000) excerpt = previewJson(fileText(value));
      else if (typeof value === 'string') excerpt = sample(value);
      else if (value) excerpt = size <= 6500 ? fileText(value) : [
        fileText(value.slice(0, 3600)), fileText(value.slice(size / 2, size / 2 + 1400)), fileText(value.slice(-1400)),
      ].join('\n[Excerpt]\n');
    } else if (/\.(docx|pptx)$/i.test(path)) excerpt = sample(officeText(value));
    return `FILE ${path} (${size.toLocaleString()} units)\n${excerpt || '[Empty or binary file. Content unavailable for text analysis.]'}`;
  });
  const batches = [];
  for (const entry of entries) {
    const batch = batches.at(-1);
    if (batch && batch.length + entry.length + 2 <= 37_000) batches[batches.length - 1] = batch + '\n\n' + entry;
    else batches.push(entry);
  }
  const notes = [];
  if (batches.length > 1) {
    for (const [i, batch] of batches.entries()) {
      report(`Reading ${paths.length} project files · batch ${i + 1} of ${batches.length}…`);
      notes.push(await api({ prompt, source: batch, summarize: true }));
    }
  }
  report(`Drafting from ${paths.length} project files…`);
  const draft = await api({ prompt, source: batches.length > 1 ? sample(notes.join('\n\n'), 36_000) : batches[0] || '' });
  if (!Array.isArray(draft) || !draft.length) throw new Error('The model did not return usable documentation.');
  return draft.slice(0, 30).flatMap(({ heading, text }) =>
    typeof heading === 'string' && typeof text === 'string' && text.trim()
      ? [{ kind: 'text', title: heading.slice(0, 120), text: text.slice(0, 7500), source: 'AI draft' }] : []);
}
