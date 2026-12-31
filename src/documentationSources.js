import { strFromU8 } from 'fflate';
import { designGeometry } from './cncDesignModel.js';
import { traceText } from './cncArtwork.js';
import { parseGcode } from './gcodePreview.js';
import { mechanicalDocumentImage, pcbDocumentImage, planningDocumentImage, toolpathDocumentImage, workspaceSvg } from './workspaceMedia.js';

export const docSources = {
  schematic: { label: 'Schematic SVG' }, model: { label: '3D Modeling', view: true }, engineering: { label: 'Engineering', view: true },
  ide: { label: 'Code blocks' }, planning: { label: 'Planning notes' }, browser: { label: 'Browser links' },
  pcb: { label: 'PCB' }, fr4: { label: 'Bare FR-4' }, aero: { label: 'Airflow image', view: true },
  files: { label: 'File tree' }, plotter: { label: 'Plotter' }, mechanical: { label: 'Mechanical' },
  assembly: { label: '3D Assembly Core', view: true },
};

export const projectPreviews = [
  ['planning', 'Planning'], ['documentation', 'Documentation'], ['assembly', '3D Assembly Core'], ['schematic', 'Schematic'], ['preview', '3D Physics'],
  ['pcb', 'PCB'], ['ide', 'Citadela IDE'], ['engineering', 'Engineering'], ['mechanical', 'Mechanical'],
  ['model', '3D Modeling'], ['aero', 'Aerodynamics'], ['liquidity', 'Liquidity'], ['heat', 'Heat dissipation'], ['designer', 'CNC Designer'], ['cnc', 'CNC Machine'],
  ['optical', 'Optical Inspection'], ['plotter', 'Plotter Scribble'], ['browser', 'Browser'], ['files', 'Project files'],
];

export const fileText = (value) => typeof value === 'string' ? value : value ? strFromU8(value) : '';
function json(files, key) { try { return JSON.parse(fileText(files[key])); } catch { return null; } }
export function treeText(paths) {
  const tree = new Map();
  for (const full of [...paths].sort((a, b) => a.localeCompare(b))) {
    let node = tree;
    for (const name of full.split('/')) {
      if (!node.has(name)) node.set(name, new Map());
      node = node.get(name);
    }
  }
  const lines = [];
  function draw(node, prefix) {
    [...node].forEach(([name, children], index) => {
      const last = index === node.size - 1;
      lines.push(prefix + (last ? '└─ ' : '├─ ') + name);
      draw(children, prefix + (last ? '   ' : '│  '));
    });
  }
  draw(tree, '');
  return lines.join('\n');
}
const picture = async (data, title, source) => {
  const result = await data;
  return result ? [{ kind: 'image', data: result, title, source, width: 100 }] : [];
};
const label = (title, text, source) => ({ kind: 'text', title, text, source });
function codeBlocks(files) {
  return [['ide/Sketch.ino', 'Arduino sketch', 'cpp'], ['ide/main.py', 'Python sketch', 'python']].flatMap(([path, title, language]) => {
    const text = fileText(files[path]);
    return text ? [{ kind: 'code', title, text: text.slice(0, 40_000), language, source: path }] : [];
  });
}
function cncArtwork(data) {
  if (!data?.items?.length) return null;
  return toolpathDocumentImage(data.items.flatMap((item) => {
    const art = item.type === 'text' ? traceText(item) : item.art;
    return designGeometry(item, art).flatMap(({ paths, closed }) => paths.map((path) =>
      (closed && path.length ? [...path, path[0]] : path).map(({ x, y }) => ({ x, y: -y }))));
  }));
}

export async function collectWorkspace(source, { circuit, schematic, files, browser, capture3d }, { preview = false } = {}) {
  switch (source) {
    case 'planning': {
      const board = json(files, 'planning/board.json');
      if (preview) return picture(planningDocumentImage(board), 'Planning board', 'Planning');
      return (board?.blocks ?? []).filter(({ kind, notes, text }) => ['task', 'note', 'text'].includes(kind) || notes || text)
        .slice(0, 60).map(({ title, text, notes }) => label(title, [text, notes].filter(Boolean).join('\n\n'), 'Planning'));
    }
    case 'documentation': return (json(files, 'documentation/document.json')?.items ?? []).slice(0, 4)
      .map(({ title, text, kind }) => label(title, kind === 'image' ? text || 'Picture' : text.slice(0, 420), 'Documentation'));
    case 'schematic': return picture(circuit.components.length ? workspaceSvg(schematic?.canvas, { full: true }) : null, 'Circuit schematic', 'Schematic');
    case 'preview': case 'model': case 'engineering': case 'aero':
      return picture(capture3d(source, preview), ({ preview: 'Physics preview', model: '3D model', engineering: 'Engineering view', aero: 'Airflow' })[source],
        ({ preview: '3D Physics', model: '3D Modeling', engineering: 'Engineering', aero: 'Aerodynamics' })[source]);
    case 'liquidity': case 'heat': {
      const title = source === 'heat' ? 'Heat dissipation' : 'Liquidity';
      return picture(capture3d(source, preview), title, title);
    }
    case 'pcb': case 'fr4': return picture(pcbDocumentImage(circuit, source === 'fr4'), source === 'fr4' ? 'PCB · bare FR-4' : 'PCB layout', 'PCB');
    case 'ide': return codeBlocks(files);
    case 'mechanical': return picture(mechanicalDocumentImage(json(files, 'mechanical/gear-train.json')?.gears), 'Gear train', 'Mechanical');
    case 'assembly': return picture(capture3d(source, preview), 'Assembled machine', '3D Assembly Core');
    case 'plotter': return picture(toolpathDocumentImage(json(files, 'plotter/paper.json')?.strokes ?? []), 'Plotter drawing', 'Plotter Scribble');
    case 'designer': return picture(cncArtwork(json(files, 'cnc/design.json')), 'CNC design', 'CNC Designer');
    case 'cnc': {
      const text = fileText(files['cnc/program.nc']);
      if (!text) return [];
      try {
        const { moves } = parseGcode(text);
        const lines = moves.slice(0, 9000).map(({ from, to }) => [from, to].map(({ x, y }) => ({ x, y: -y })));
        return picture(toolpathDocumentImage(lines), 'CNC toolpath', 'CNC Machine');
      } catch { return [{ kind: 'code', title: 'G-code', text: text.slice(0, 40_000), language: 'gcode', source: 'CNC Machine' }]; }
    }
    case 'optical': return picture(workspaceSvg(document.getElementById('opticalPlan')), 'Inspection workspace', 'Optical Inspection');
    case 'browser': return browser.map(({ url, title }) => ({ kind: 'link', url, title, source: 'Browser' }));
    case 'files': return [{ kind: 'tree', title: 'Project file tree', text: treeText(Object.keys(files)), source: 'Project files' }];
    default: return [];
  }
}
