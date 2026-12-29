import { getPcbFootprints } from './pcbLayout.js';
import { normalizePcbRouting } from './pcbRouting.js';
import { escapeMarkup as e, mediaData } from './documentationModel.js';
import { gearOutline } from './mechanicalStudio.js';

const svgHeader = (x, y, w, h) => `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.max(1, Math.round(780 * Math.min(1, w / h)))}"
  height="${Math.max(1, Math.round(780 * Math.min(1, h / w)))}" viewBox="${x} ${y} ${w} ${h}">`;
const curve = (points) => points.map(({ x, y }, at) => `${at ? 'L' : 'M'}${+x.toFixed(3)},${+y.toFixed(3)}`).join(' ');
const svgMedia = (text) => mediaData(new Blob([text], { type: 'image/svg+xml' }));

export function grabCanvas(source, maximum = 960) {
  if (!source?.width || !source.height) throw new Error('Open the workspace preview before capturing it.');
  const scale = Math.min(1, maximum / Math.max(source.width, source.height));
  const canvas = Object.assign(document.createElement('canvas'), {
    width: Math.max(1, Math.round(source.width * scale)), height: Math.max(1, Math.round(source.height * scale)),
  });
  canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', .88);
}

export function workspaceSvg(source, { full = false } = {}) {
  if (!source?.children.length) return null;
  const clone = source.cloneNode(true);
  const outline = full && source.querySelector('.schematic-board');
  if (outline) {
    const { x, y, width, height } = Object.fromEntries(['x', 'y', 'width', 'height'].map((key) => [key, +outline.getAttribute(key)]));
    if (width > 0 && height > 0) clone.setAttribute('viewBox', [x - .5, y - .5, width + 1, height + 1].join(' '));
  }
  const [x, y, width, height] = clone.getAttribute('viewBox')?.trim().split(/[ ,]+/).map(Number) ?? [0, 0, 800, 450];
  if (!(width > 0 && height > 0)) return null;
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('width', Math.round(1000 * Math.min(1, width / height)));
  clone.setAttribute('height', Math.round(1000 * Math.min(1, height / width)));
  clone.removeAttribute('style');
  const fresh = [clone, ...clone.querySelectorAll('*')], original = [source, ...source.querySelectorAll('*')];
  for (const [index, node] of fresh.entries()) {
    if (node.matches('script,foreignObject,.schematic-wire-hit,.schematic-pin-hit,.schematic-hit-body,.schematic-preview,.schematic-placement-preview')) {
      node.remove(); continue;
    }
    if (!node.isConnected && index && !clone.contains(node)) continue;
    const style = getComputedStyle(original[index]);
    for (const name of ['fill', 'stroke', 'stroke-width', 'stroke-dasharray', 'stroke-linecap', 'stroke-linejoin',
      'opacity', 'font-family', 'font-size', 'font-weight', 'text-anchor', 'dominant-baseline', 'visibility']) {
      const property = style.getPropertyValue(name);
      if (property && !property.includes('url(')) node.style.setProperty(name, property);
    }
    for (const attribute of [...node.attributes]) if (/^on/i.test(attribute.name)) node.removeAttribute(attribute.name);
  }
  // The editor can hide a viewport via its parent. The exported SVG has its own viewport.
  for (const node of fresh) if (node.style?.visibility === 'hidden' && !node.classList.contains('schematic-signal-pulse')) {
    node.style.removeProperty('visibility');
  }
  const background = document.createElementNS(clone.namespaceURI, 'rect');
  for (const [name, value] of Object.entries({ x, y, width, height, fill: '#f4fbf8' })) background.setAttribute(name, value);
  clone.prepend(background);
  return svgMedia(new XMLSerializer().serializeToString(clone));
}

export function pcbDocumentImage(document, bare = false) {
  const pcb = normalizePcbRouting(document, document.pcb), { width, height, points } = pcb.board;
  const pads = getPcbFootprints(document, pcb).flatMap(({ pads }) => pads);
  const path = curve(points) + 'Z', size = Math.max(.65, Math.min(2.4, width * .022));
  const copper = bare ? '#b97932' : '#9ad9ae';
  return svgMedia(svgHeader(-3, -3, width + 6, height + 6) +
    `<path d="${path}" fill="${bare ? '#d5bd85' : '#205c48'}" stroke="#264b41" stroke-width=".28"/>` +
    pcb.traces.map((trace) => `<path d="${curve(trace.points)}" stroke="${copper}" fill="none" stroke-width="${trace.width}"
     stroke-linejoin="round" stroke-linecap="round" opacity="${trace.layer === 'B.Cu' ? '.38' : '.95'}"/>`).join('') +
    [...pads, ...pcb.vias].map(({ x, y, diameter, drill }) => `<circle cx="${x}" cy="${y}" r="${diameter / 2}" fill="#e1ae55"/>` +
      (drill ? `<circle cx="${x}" cy="${y}" r="${drill / 2}" fill="#253b37"/>` : '')).join('') +
    pcb.holes.map(({ x, y, diameter }) => `<circle cx="${x}" cy="${y}" r="${diameter / 2}" fill="#f3f9f5"/>`).join('') +
    (bare ? '' : pcb.texts.map(({ text, x, y, rotation, size }) => `<text x="${x}" y="${y}" font-family="sans-serif" font-size="${size}"
    fill="#fadead" transform="rotate(${rotation} ${x} ${y})">${e(text)}</text>`).join('')) +
    `<text x="0" y="${height + 2.4}" font-family="sans-serif" font-size="${size}" fill="#35695c">${width} × ${height} mm</text></svg>`);
}

export function planningDocumentImage(board) {
  if (!board?.blocks?.length) return null;
  const blocks = new Map(board.blocks.map((block) => [block.id, block]));
  const minX = Math.min(...board.blocks.map(({ x }) => x)) - 26, minY = Math.min(...board.blocks.map(({ y }) => y)) - 26;
  const w = Math.max(...board.blocks.map(({ x, w }) => x + w)) - minX + 26;
  const h = Math.max(...board.blocks.map(({ y, h }) => y + h)) - minY + 26;
  const edges = board.arrows.map(({ from, to }) => {
    const a = blocks.get(from), b = blocks.get(to);
    return a && b ? `<path d="M${a.x + a.w / 2},${a.y + a.h / 2}L${b.x + b.w / 2},${b.y + b.h / 2}" stroke="#608e81" stroke-width="4"/>` : '';
  });
  const nodes = board.blocks.map(({ x, y, w, h, title, text, status }) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="14"
    fill="${status === 'done' ? '#d3efde' : status === 'pending' ? '#f8ead0' : '#f8fffc'}" stroke="#87aa9d" stroke-width="2"/>
    <text x="${x + 14}" y="${y + 28}" fill="#184b41" font-family="sans-serif" font-weight="bold" font-size="17">${e(title.slice(0, 24))}</text>
    <text x="${x + 14}" y="${y + 54}" fill="#45655b" font-family="sans-serif" font-size="14">${e(text.replace(/\s+/g, ' ').slice(0, 26))}</text>`);
  return svgMedia(svgHeader(minX, minY, w, h) + `<rect x="${minX}" y="${minY}" width="${w}" height="${h}" fill="#e6f4ee"/>` +
    edges.join('') + nodes.join('') + '</svg>');
}

export function mechanicalDocumentImage(gears) {
  if (!gears?.length) return null;
  const outlines = gears.map((gear) => {
    const angle = gear.angle || 0, cos = Math.cos(angle), sin = Math.sin(angle);
    return gearOutline(gear).map(({ x, y }) => ({ x: gear.x + x * cos - y * sin, y: gear.y + x * sin + y * cos }));
  });
  const points = outlines.flat();
  if (!points.length) return null;
  const minX = Math.min(...points.map(({ x }) => x)) - 4, minY = Math.min(...points.map(({ y }) => y)) - 4;
  const w = Math.max(...points.map(({ x }) => x)) - minX + 4, h = Math.max(...points.map(({ y }) => y)) - minY + 4;
  return svgMedia(svgHeader(minX, minY, w, h) + outlines.map((part) =>
    `<path d="${curve(part)}Z" fill="#c6d5d1" stroke="#396758" stroke-width=".45"/>`).join('') + '</svg>');
}

export function toolpathDocumentImage(points) {
  const lines = points.filter((line) => line.length > 1);
  if (!lines.length) return null;
  let x = Infinity, y = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const part of lines) for (const p of part) {
    x = Math.min(x, p.x); y = Math.min(y, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y);
  }
  const gap = Math.max(1, (maxX - x + maxY - y) * .03);
  const width = Math.max(2, maxX - x + 2 * gap), height = Math.max(2, maxY - y + 2 * gap);
  return svgMedia(svgHeader(x - gap, y - gap, width, height) + `<rect x="${x - gap}" y="${y - gap}" width="${width}" height="${height}" fill="#edf8f4"/>` +
    lines.map((line) => `<path d="${curve(line)}" fill="none" stroke="#24594c" stroke-width="${Math.min(width, height) / 150}"/>`).join('') + '</svg>');
}
