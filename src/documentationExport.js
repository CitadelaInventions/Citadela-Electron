import { documentationMedia, escapeMarkup as e, highlightDocumentCode } from './documentationModel.js';

export const documentFormats = { html: 'HTML', docx: 'Word', pptx: 'PowerPoint', rtf: 'Rich text',
  pdf: 'PDF', md: 'Markdown', txt: 'Plain text', json: 'JSON' };
const paragraph = (item) => [item.text, item.url].filter(Boolean).join('\n');
const heading = (item) => item.title || (item.kind === 'heading' ? item.text : '');
const mime = (type) => ({
  html: 'text/html', rtf: 'application/rtf', md: 'text/markdown', txt: 'text/plain', json: 'application/json',
})[type];

export function documentationHtml(doc) {
  const sections = doc.items.map((item) => {
    const title = heading(item), name = title && `<h2>${e(title)}</h2>`;
    if (item.kind === 'heading') return name;
    if (item.kind === 'image' && documentationMedia(item.data)) return `<figure>${name}
      <img style="width:${item.width || 100}%" src="${item.data}" alt="${e(title)}"><figcaption>${e(item.text)}</figcaption></figure>`;
    if (item.kind === 'link' && item.url) return `<section>${name}<p><a href="${e(item.url)}">${e(item.url)}</a></p><p>${e(item.text)}</p></section>`;
    if (item.kind === 'code' || item.kind === 'tree') return `<section>${name}<pre>${highlightDocumentCode(item.text)}</pre></section>`;
    return `<section>${name}<p>${e(item.text)}</p></section>`;
  }).join('\n');
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${e(doc.title)}</title><style>
  body{max-width:850px;margin:36px auto;padding:0 24px;color:#183a34;background:#fff;font:16px/1.6 "Segoe UI",sans-serif}
  h1,h2{color:#145c50;line-height:1.2} h1{font-size:38px;border-bottom:1px solid #bddcd3;padding-bottom:18px}
  h2{margin-top:28px} p,figcaption{white-space:pre-wrap;overflow-wrap:anywhere}
  figure{margin-inline:0} img{max-width:100%;height:auto;border-radius:7px} figcaption{color:#52716a}
  pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#eef6f3;padding:14px;border-radius:7px}
  .code-comment{color:#627872}.code-string{color:#8f4d24}.code-number{color:#17696d}.code-keyword{color:#68479a;font-weight:600}
  @media print{body{margin:0}figure{break-inside:avoid}h2{break-after:avoid}}
  </style><main><h1>${e(doc.title)}</h1>${sections}</main></html>`;
}

async function raster(data) {
  const image = new Image();
  image.src = data;
  await image.decode();
  const scale = Math.min(1, 1200 / Math.max(image.naturalWidth, image.naturalHeight));
  const width = Math.max(1, Math.round(image.naturalWidth * scale)), height = Math.max(1, Math.round(image.naturalHeight * scale));
  const canvas = Object.assign(document.createElement('canvas'), { width, height });
  canvas.getContext('2d').drawImage(image, 0, 0, width, height);
  const url = canvas.toDataURL('image/png');
  return { url, width, height, bytes: Uint8Array.from(atob(url.split(',')[1]), (letter) => letter.charCodeAt(0)) };
}

async function word(doc) {
  const { Document, HeadingLevel, ImageRun, Packer, Paragraph, TextRun, ExternalHyperlink } = await import('docx');
  const children = [new Paragraph({ text: doc.title, heading: HeadingLevel.TITLE })];
  for (const item of doc.items) {
    if (heading(item)) children.push(new Paragraph({ text: heading(item), heading: HeadingLevel.HEADING_1 }));
    if (item.kind === 'heading') continue;
    if (item.kind === 'image' && documentationMedia(item.data)) {
      const { bytes, width, height } = await raster(item.data);
      const scale = Math.min(1, (item.width || 100) * 5.85 / width, 610 / height);
      children.push(new Paragraph({ children: [new ImageRun({ data: bytes, type: 'png',
        transformation: { width: Math.round(width * scale), height: Math.round(height * scale) } })] }));
    }
    if (item.url) children.push(new Paragraph({ children: [new ExternalHyperlink({ link: item.url,
      children: [new TextRun({ text: item.url, style: 'Hyperlink' })] })] }));
    if (item.text) {
      const monospace = ['code', 'tree'].includes(item.kind);
      for (const line of item.text.split('\n')) children.push(new Paragraph({ spacing: { after: monospace ? 0 : 90 },
        children: [new TextRun({ text: line, ...(monospace && { font: 'Consolas', size: 19 }) })] }));
    }
  }
  return Packer.toBlob(new Document({ title: doc.title, sections: [{ children }] }));
}

async function presentation(doc) {
  const { default: PptxGenJS } = await import('pptxgenjs');
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE'; pptx.title = doc.title;
  const slideWith = (title) => {
    const slide = pptx.addSlide();
    slide.background = { color: 'F1F8F5' };
    slide.addText(title, { x: .6, y: .32, w: 12.1, h: .8, color: '184F44', fontSize: 24, bold: true, fit: 'shrink' });
    return slide;
  };
  slideWith(doc.title);
  for (const item of doc.items) {
    const name = heading(item) || item.source || 'Project documentation';
    const prose = item.kind === 'heading' ? '' : paragraph(item);
    if (item.kind === 'image' && documentationMedia(item.data)) {
      const { url, width, height } = await raster(item.data);
      const slide = slideWith(name), scale = Math.min((item.width || 100) * .118 / width, (prose ? 4.9 : 5.85) / height);
      slide.addImage({ data: url, x: (13.333 - width * scale) / 2, y: 1.24, w: width * scale, h: height * scale });
      if (prose) slide.addText(prose, { x: .65, y: 6.3, w: 12, h: .78, color: '345850', fontSize: 13, fit: 'shrink' });
      continue;
    }
    const lines = prose.split('\n'), pageSize = ['code', 'tree'].includes(item.kind) ? 21 : 12;
    for (let from = 0; from < lines.length; from += pageSize) {
      const slide = slideWith(from ? name + ' · continued' : name);
      if (prose) slide.addText(lines.slice(from, from + pageSize).join('\n'), { x: .68, y: 1.34, w: 12, h: 5.8, valign: 'top',
        fit: 'shrink', color: '203D35', fontFace: pageSize === 21 ? 'Consolas' : 'Aptos', fontSize: pageSize === 21 ? 14 : 19 });
    }
  }
  return pptx.write({ outputType: 'blob' });
}

const rtfEscape = (value) => String(value).replace(/[\\{}\n\u0080-\uFFFF]/g, (char) =>
  char === '\n' ? '\\line\n' : char.charCodeAt(0) > 127 ? '\\u' + ((char.charCodeAt(0) << 16) >> 16) + '?' : '\\' + char);

async function richText(doc) {
  const parts = ['{\\rtf1\\ansi\\uc1{\\fonttbl{\\f0 Segoe UI;}{\\f1 Consolas;}}\\f0',
    '\\fs42\\b ' + rtfEscape(doc.title) + '\\b0\\par\n'];
  for (const item of doc.items) {
    if (heading(item)) parts.push('\\fs30\\b ' + rtfEscape(heading(item)) + '\\b0\\par\n');
    if (item.kind === 'image' && documentationMedia(item.data)) {
      const { bytes, width, height } = await raster(item.data);
      const scale = Math.min((item.width || 100) * 82 / width, 8400 / height);
      parts.push(`{\\pict\\pngblip\\picw${width}\\pich${height}\\picwgoal${Math.round(width * scale)}\\pichgoal${Math.round(height * scale)}\n`,
        Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join(''), '}\\par\n');
    }
    if (item.kind !== 'heading') parts.push(`\\f${['code', 'tree'].includes(item.kind) ? 1 : 0}\\fs22 ${rtfEscape(paragraph(item))}\\par\n`);
  }
  return parts.join('') + '}';
}

export async function exportDocumentation(doc, format) {
  if (!Object.hasOwn(documentFormats, format)) throw new Error('Choose a supported export format.');
  if (format === 'docx') return word(doc);
  if (format === 'pptx') return presentation(doc);
  if (format === 'pdf') {
    if (!window.documentationPDF) throw new Error('PDF export is available in the desktop app.');
    return new Blob([await window.documentationPDF(documentationHtml(doc))], { type: 'application/pdf' });
  }
  let text;
  if (format === 'html') text = documentationHtml(doc);
  if (format === 'rtf') text = await richText(doc);
  if (format === 'json') text = JSON.stringify(doc, null, 2);
  if (format === 'txt' || format === 'md') {
    const md = format === 'md';
    text = [md ? '# ' + doc.title : doc.title, ...doc.items.map((item) => {
      const label = heading(item), title = label && (md ? '## ' : '') + label;
      const body = item.kind === 'heading' ? '' : md && item.kind === 'code'
        ? '\x60\x60\x60' + item.language + '\n' + item.text + '\n\x60\x60\x60'
        : md && item.kind === 'image' && documentationMedia(item.data)
          ? `<img alt="${e(item.title)}" src="${item.data}">\n${item.text}` : paragraph(item) || (item.kind === 'image' ? '[Image]' : '');
      return [title, body].filter(Boolean).join('\n\n');
    })].join('\n\n');
  }
  return new Blob([text], { type: mime(format) });
}
