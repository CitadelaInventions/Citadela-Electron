function simplify(points, tolerance) {
  const kept = new Uint8Array(points.length);
  const last = points.length - 1;
  const segments = [[0, last]];
  kept[0] = kept[last] = 1;
  while (segments.length) {
    const [start, end] = segments.pop();
    const a = points[start], b = points[end];
    const dx = b.x - a.x, dy = b.y - a.y;
    const squared = dx * dx + dy * dy;
    let worst = tolerance * tolerance;
    let split = -1;
    for (let i = start + 1; i < end; i += 1) {
      const { x, y } = points[i];
      const t = squared ? Math.min(1, Math.max(0, ((x - a.x) * dx + (y - a.y) * dy) / squared)) : 0;
      const distance = (x - a.x - t * dx) ** 2 + (y - a.y - t * dy) ** 2;
      if (distance > worst) { worst = distance; split = i; }
    }
    if (split < 0) continue;
    kept[split] = 1;
    segments.push([start, split], [split, end]);
  }
  return points.filter((_, i) => kept[i]);
}

// Exposed pixel edges form clockwise exterior contours and counterclockwise holes in image space.
function contours(mask, width, height, tolerance) {
  const stride = width + 1;
  const offsets = [1, stride, -1, -stride];
  const edges = new Uint8Array(stride * (height + 1));
  const add = (point, direction) => { edges[point] |= 1 << direction; };
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const i = y * width + x;
    if (!mask[i]) continue;
    const start = y * stride + x;
    if (!y || !mask[i - width]) add(start, 0);
    if (x + 1 === width || !mask[i + 1]) add(start + 1, 1);
    if (y + 1 === height || !mask[i + width]) add(start + stride + 1, 2);
    if (!x || !mask[i - 1]) add(start + stride, 3);
  }
  const loops = [];
  for (let start = 0; start < edges.length; start += 1) while (edges[start]) {
    let at = start;
    let direction = offsets.findIndex((_, i) => edges[at] & (1 << i));
    const loop = [];
    do {
      loop.push({ x: at % stride, y: Math.floor(at / stride) });
      edges[at] &= ~(1 << direction);
      at += offsets[direction];
      const next = [1, 0, 3, 2].find((turn) => edges[at] & (1 << ((direction + turn) % 4)));
      direction = next === undefined ? -1 : (direction + next) % 4;
    } while (at !== start && direction >= 0);
    if (at !== start || loop.length < 4) continue;
    const reduced = simplify([...loop, loop[0]], tolerance).slice(0, -1);
    if (reduced.length >= 3) loops.push(reduced.map(({ x, y }) => ({
      x: Number((x / width).toFixed(5)), y: Number((y / height).toFixed(5)),
    })));
  }
  return loops;
}

export function traceArtwork(image, { threshold = 160, smooth = 3, layers = 1, invert = false } = {}) {
  const { data, width, height } = image;
  const ink = new Uint8Array(width * height);
  for (let index = 0; index < ink.length; index += 1) {
    const i = index * 4;
    const luminance = .2126 * data[i] + .7152 * data[i + 1] + .0722 * data[i + 2];
    const gray = invert ? 255 - luminance : luminance;
    ink[index] = Math.round(255 + (gray - 255) * data[i + 3] / 255);
  }
  const depthLayers = [];
  let total = 0;
  for (let layer = 0; layer < layers; layer += 1) {
    const cutoff = Math.floor(threshold * (layers - layer) / layers);
    const paths = contours(Uint8Array.from(ink, (gray) => Number(gray <= cutoff && gray < 255)),
      width, height, .1 + smooth * .18);
    total += paths.reduce((sum, path) => sum + path.length, 0);
    if (total > 28000) throw new Error('The image has too many edges. Lower trace resolution or increase smoothness.');
    if (paths.length) depthLayers.push({ fraction: (layer + 1) / layers, paths });
  }
  return depthLayers;
}

export async function decodeArtworkImage(file) {
  if (file.size > 20_000_000) throw new Error('Choose an image up to 20 MB.');
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    if (!image.naturalWidth || !image.naturalHeight || image.naturalWidth * image.naturalHeight > 40_000_000) {
      throw new Error('Choose an image smaller than 40 megapixels.');
    }
    return image;
  } catch (error) {
    if (error.name === 'EncodingError') throw new Error('This image could not be decoded. Try PNG, JPEG, WebP, GIF, BMP, or SVG.');
    throw error;
  } finally { URL.revokeObjectURL(url); }
}

export function traceImage(source, { resolution, ...settings }) {
  const scale = resolution / Math.max(source.naturalWidth, source.naturalHeight);
  const width = Math.max(1, Math.round(source.naturalWidth * scale));
  const height = Math.max(1, Math.round(source.naturalHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(source, 0, 0, width, height);
  return { width, height, layers: traceArtwork(context.getImageData(0, 0, width, height), settings) };
}

export function traceText({ text, font, align, textSize }) {
  const rows = text.split('\n').slice(0, 10);
  const canvas = document.createElement('canvas');
  let context = canvas.getContext('2d', { willReadFrequently: true });
  const fontFamily = font.replace(/[\\"\r\n]/g, ' ');
  const measure = (size) => {
    context.font = `${size}px "${fontFamily}", sans-serif`;
    return Math.max(1, ...rows.map((row) => context.measureText(row || ' ').width));
  };
  const measuredAt96 = measure(96);
  const em = Math.min(96, 1800 * 96 / measuredAt96);
  const line = em * 1.25;
  const padding = em * .12;
  const measuredWidth = measure(em);
  canvas.width = Math.ceil(measuredWidth + 2 * padding);
  canvas.height = Math.ceil(rows.length * line + 2 * padding);
  context = canvas.getContext('2d', { willReadFrequently: true });
  context.font = `${em}px "${fontFamily}", sans-serif`;
  context.textAlign = align;
  context.textBaseline = 'alphabetic';
  const x = align === 'center' ? canvas.width / 2 : align === 'right' ? canvas.width - padding : padding;
  rows.forEach((row, i) => context.fillText(row, x, padding + em + i * line));
  return { width: canvas.width / em * textSize, height: canvas.height / em * textSize,
    layers: traceArtwork(context.getImageData(0, 0, canvas.width, canvas.height), { threshold: 146, smooth: 2 }) };
}

export function svgArtworkPaths(art, decimals = 2) {
  return art.layers.map(({ paths, fraction }) => ({
    fraction,
    d: paths.map((path) => path.map(({ x, y }, i) =>
      `${i ? 'L' : 'M'}${Number((x * art.width).toFixed(decimals))} ${Number((y * art.height).toFixed(decimals))}`).join(' ') + ' Z').join(' '),
  }));
}
