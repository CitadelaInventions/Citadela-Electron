import * as THREE from 'three';

const families = [
  ['Brushed metal', 'brushed', ['#9fabba', '#9caaaf', '#adadad', '#bd8d57', '#b57a64', '#666f79', '#93a3a1', '#9e9d8c', '#c3c4d2', '#748b98'], .69, .37],
  ['Machined steel', 'turned', ['#aeb4bd', '#646f80', '#b0bbb7', '#8898a4', '#b4b1a7', '#a8adba', '#72777c', '#cbccd0', '#aea7b1', '#615e60'], .78, .43],
  ['Wood grain', 'wood', ['#bb8856', '#d2ab75', '#8d5337', '#c18762', '#a47447', '#6f5344', '#d6a062', '#ac6d43', '#ddb787', '#9e7767'], 0, .69],
  ['Stone', 'stone', ['#b2aea4', '#727a7a', '#8e8d88', '#c6c5bd', '#a28f80', '#777578', '#b3a5a4', '#d6c6b4', '#a5b1a3', '#5f6668'], 0, .87],
  ['Woven fabric', 'woven', ['#81998e', '#b4937e', '#aead99', '#726b80', '#8699a8', '#53605b', '#a3938a', '#b7b2a1', '#76867a', '#696971'], 0, .91],
  ['Molded polymer', 'plastic', ['#4e8b8b', '#b0c1c5', '#ae8653', '#c07c6d', '#444a52', '#7b8fa7', '#7c9a82', '#9d977d', '#bcb1c1', '#747679'], 0, .55],
  ['Grip rubber', 'rubber', ['#343b42', '#63716c', '#655c5f', '#484f62', '#755d49', '#4b5c53', '#707677', '#3e5257', '#776f60', '#585664'], 0, .96],
  ['Glazed ceramic', 'ceramic', ['#e1e4d7', '#b2c9c4', '#d2b799', '#b7bed2', '#6f8e98', '#ceb6b0', '#e1cfc3', '#b6c0a3', '#bfd0cc', '#cccad2'], 0, .29],
  ['Composite weave', 'carbon', ['#373e44', '#485b61', '#70675d', '#414d5f', '#5b585d', '#667479', '#384f4f', '#615853', '#526258', '#696b76'], .26, .4],
  ['Powder coat', 'paint', ['#bd6350', '#3e7677', '#e0b15b', '#648e63', '#c5c6b6', '#547584', '#374753', '#9d7158', '#64768c', '#95727f'], .12, .68],
];
const finishes = [
  ['Silver','Nickel','Satin','Brass','Copper','Graphite','Titanium','Champagne','Palladium','Blue-grey'],
  ['Polished','Blued','Satin','Tempered','Pewter','Chromed','Blackened','Bright','Warm','Oxide'],
  ['Oak','Birch','Walnut','Cherry','Teak','Smoked','Pine','Cedar','Maple','Ash'],
  ['Limestone','Slate','Granite','Marble','Sandstone','Basalt','Travertine','Calcite','Soapstone','Shale'],
  ['Sage','Rust','Flax','Plum','Denim','Forest','Clay','Canvas','Moss','Charcoal'],
  ['Teal','Frost','Amber','Coral','Black','Denim','Green','Khaki','Lilac','Grey'],
  ['Black','Sage','Claret','Navy','Brown','Forest','Grey','Marine','Olive','Slate'],
  ['Porcelain','Celadon','Buff','Periwinkle','Ocean','Rose','Cream','Olive','Mint','Lavender'],
  ['Carbon','Petrol','Bronze','Navy','Plum','Titanium','Deep teal','Copper','Moss','Slate'],
  ['Terracotta','Teal','Ochre','Green','Ivory','Marine','Charcoal','Clay','Blue','Mauve'],
];
export const surfaceCatalog = new Map(families.flatMap(([family, grain, colors, metalness, roughness], group) =>
  colors.map((color, variant) => {
    const id = grain + '-' + (variant + 1);
    return [id, { id, family, grain, variant, name: finishes[group][variant], color, metalness, roughness }];
  })));
const images = new Map(), textures = new Map(), urls = new Map();

function pattern(grain, x, y, variant, noise) {
  const phase = variant * 1.7;
  switch (grain) {
    case 'brushed': return Math.sin(y * .94 + Math.sin(x * .037) + phase) * 13 + Math.sin(y * 2.71) * 9;
    case 'turned': return Math.sin(Math.hypot(x - 64, y - 64) * 2 + phase) * 14 + Math.cos(x * .07) * 8;
    case 'wood': return Math.sin(y * .39 + Math.sin(x * .05 + phase) * 2.6 + Math.sin(y * .07)) * 18 +
      Math.sin(y * 1.2 + Math.sin(x * .035 + phase) * 2) * 10;
    case 'stone': return Math.sin((x + y) * .17 + Math.cos(y * .12) * 2) * 11 + noise * 26;
    case 'woven': return Math.sin(x * 1.65) * Math.cos(y * 1.58) * 20 + Math.cos(y * 1.58) * 11;
    case 'plastic': return Math.sin(x * 2.7 + phase) * Math.cos(y * 2.9) * 10 + noise * 8;
    case 'rubber': return Math.sin((x + y) * .71) * Math.sin((y - x) * .72) * 21 - 5;
    case 'ceramic': return Math.sin(x * .147 + Math.sin(y * .197) * 3) * Math.cos(y * .28) * 7;
    case 'carbon': return ((Math.floor(x / 8) + Math.floor(y / 8)) % 2 ? Math.sin(x * 2.4) : Math.sin(y * 2.4)) * 20;
    default: return noise * 14 + Math.sin(x * .36) * Math.sin(y * .32) * 5;
  }
}

function sample(id) {
  if (images.has(id)) return images.get(id);
  const surface = surfaceCatalog.get(id);
  if (!surface) return null;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d');
  const data = ctx.createImageData(128, 128);
  const rgb = surface.color.match(/[0-9a-f]{2}/g).map((part) => parseInt(part, 16));
  let seed = 59 + surface.variant * 1511;
  for (let y = 0; y < 128; y++) for (let x = 0; x < 128; x++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const noise = seed / 4294967296 - .5;
    const grain = pattern(surface.grain, x, y, surface.variant, noise) + noise * 15;
    const index = (y * 128 + x) * 4;
    for (let j = 0; j < 3; j++) data.data[index + j] = rgb[j] + grain;
    data.data[index + 3] = 255;
  }
  ctx.putImageData(data, 0, 0);
  images.set(id, canvas);
  return canvas;
}

export function surfaceSwatch(id) {
  if (!urls.has(id)) urls.set(id, sample(id)?.toDataURL());
  return urls.get(id);
}

export function surfaceMaterial(id, color, repeat = 1) {
  const preset = surfaceCatalog.get(id);
  const key = id + ':' + repeat;
  if (preset && !textures.has(key)) {
    const map = new THREE.CanvasTexture(sample(id));
    map.colorSpace = THREE.SRGBColorSpace;
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.repeat.set(repeat, repeat);
    map.anisotropy = 4;
    textures.set(key, map);
  }
  return new THREE.MeshStandardMaterial({ color: color ?? (preset ? '#ffffff' : '#6daea5'),
    map: textures.get(key) ?? null, roughness: preset?.roughness ?? .64, metalness: preset?.metalness ?? 0 });
}

export function ensureSurfaceUV(geometry) {
  if (geometry.hasAttribute('uv')) return;
  geometry.computeBoundingBox();
  const box = geometry.boundingBox, span = box.getSize(new THREE.Vector3());
  const position = geometry.attributes.position, normals = geometry.attributes.normal;
  const coords = new Float32Array(position.count * 2);
  const point = new THREE.Vector3(), normal = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    point.fromBufferAttribute(position, i).sub(box.min);
    if (normals) normal.fromBufferAttribute(normals, i);
    const top = Math.abs(normal.y) > Math.abs(normal.z);
    const side = Math.abs(normal.x) > Math.max(Math.abs(normal.y), Math.abs(normal.z));
    coords[2 * i] = side ? point.z / (span.z || 1) : point.x / (span.x || 1);
    coords[2 * i + 1] = top ? point.z / (span.z || 1) : point.y / (span.y || 1);
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(coords, 2));
}

export function createSurfacePicker(onPick) {
  const dialog = document.createElement('dialog');
  dialog.className = 'workspace-modal solid-catalog surface-catalog';
  dialog.innerHTML = '<header><h2>Surface textures</h2><button class="pcb-tool" type="button" data-close>Close</button></header>' +
    '<label class="catalog-search">Find a texture <input type="search" placeholder="Steel, oak, ceramic…"></label>' +
    '<div class="solid-catalog-results"></div>';
  document.body.append(dialog);
  const results = dialog.querySelector('.solid-catalog-results');
  const search = dialog.querySelector('input');
  let selected, target;
  function draw() {
    const term = search.value.trim().toLowerCase(), groups = new Map();
    const plain = document.createElement('button');
    plain.type = 'button'; plain.className = 'pcb-tool'; plain.textContent = 'Plain color'; plain.dataset.texture = '';
    plain.setAttribute('aria-pressed', String(!selected));
    results.replaceChildren(plain);
    for (const [id, preset] of surfaceCatalog) {
      if (!(preset.family + ' ' + preset.name).toLowerCase().includes(term)) continue;
      if (!groups.has(preset.family)) {
        const section = document.createElement('section'), heading = document.createElement('h3'), grid = document.createElement('div');
        heading.textContent = preset.family; grid.className = 'solid-catalog-grid';
        results.append(section); section.append(heading, grid); groups.set(preset.family, grid);
      }
      const tile = document.createElement('button'), img = document.createElement('img'), label = document.createElement('span');
      tile.type = 'button'; tile.className = 'solid-catalog-card'; tile.dataset.texture = id; tile.setAttribute('aria-pressed', String(selected === id));
      img.alt = ''; img.src = surfaceSwatch(id); img.loading = 'lazy'; label.textContent = preset.name;
      tile.append(img, label); groups.get(preset.family).append(tile);
    }
  }
  search.addEventListener('input', draw);
  dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());
  results.addEventListener('click', (event) => {
    const tile = event.target.closest('[data-texture]');
    if (!tile) return;
    onPick(tile.dataset.texture, target);
    dialog.close();
  });
  return (key, id) => { target = key; selected = id; search.value = ''; draw(); dialog.showModal(); search.focus(); };
}
