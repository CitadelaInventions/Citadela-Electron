import { brushGroups, brushes, globalBrush, sculptPositions, volumeBrush } from './solidSculpt.js';

const descriptions = {
  raise: 'Lift the surface into a soft ridge.', dent: 'Press shallow dents into a surface.',
  smooth: 'Soften raised and recessed details around the brush.', flatten: 'Bring the surface toward the tangent plane.',
  pinch: 'Draw nearby geometry together.', spread: 'Move nearby geometry out from the center.',
  clay: 'Build up a broad layer on the existing surface.', crease: 'Make a narrow groove with pinched edges.',
  scrape: 'Trim the high points under the brush.',
  add: 'Fuse new solid material onto the body along the stroke.', carve: 'Cut a channel or hole by removing solid material.',
  twist: 'Rotate the cross-sections around an axis.', bend: 'Curve the body along an axis.',
  taper: 'Narrow one end while widening the other.', bulge: 'Expand the center while preserving the ends.',
  shear: 'Lean the body sideways while keeping its sections level.', stretch: 'Lengthen one axis while narrowing the other two.',
  waist: 'Draw in the middle of the body.', ripple: 'Create repeating rises and recesses along the body.',
};

function wireframe(tool) {
  const morph = globalBrush(tool);
  const surface = (u, v) => morph
    ? [Math.cos(u * Math.PI * 2) * .32, v - .5, Math.sin(u * Math.PI * 2) * .25]
    : [u - .5, tool === 'smooth' || tool === 'scrape' || tool === 'flatten' ? .19 * Math.max(0, 1 - 4 * (u - .5) ** 2 - 4 * (v - .5) ** 2) : 0, v - .5];
  const paths = [];
  for (const rotate of [false, true]) for (let i = 0; i <= 8; i++) {
    const points = [];
    for (let j = 0; j <= 22; j++) points.push(...(rotate ? surface(j / 22, i / 8) : surface(i / 8, j / 22)));
    paths.push(points);
  }
  const project = ([x, y, z], center) => morph
    ? [center + 41 * x - 30 * y + 20 * z, 32 - 40 * y - 10 * z + 6 * x]
    : [center + 43 * x - 24 * z, 36 - 29 * y + 12 * z + 8 * x];
  const path = (lines, center) => lines.map((points) => {
    const values = [];
    for (let i = 0; i < points.length; i += 3) {
      values.push(project(points.slice(i, i + 3), center).map((value) => value.toFixed(1)).join(' '));
    }
    return 'M' + values.join('L');
  }).join(' ');
  const changes = volumeBrush(tool) ? paths : paths.map((points) => sculptPositions(points, tool, { radius: .46, strength: .8 }));
  const stamp = volumeBrush(tool) ? `<circle class="sculpt-demo-stamp" cx="153" cy="${tool === 'add' ? '26' : '36'}" r="13"/>` : '';
  return `<svg viewBox="0 0 202 63" aria-hidden="true"><path class="sculpt-demo-before" d="${path(paths, 48)}"/>
    <path class="sculpt-demo-arrow" d="M92 32h19m-5-5 5 5-5 5"/>
    <g class="sculpt-demo-result" data-volume="${tool}"><path d="${path(changes, 153)}"/>${stamp}</g></svg>`;
}

export function createBrushCatalog(root, onChoose) {
  const tabs = Object.keys(brushGroups);
  const previews = new Map(Object.keys(brushes).map((id) => [id, wireframe(id)]));
  root.innerHTML = `<div class="sculpt-catalog-tabs" aria-label="Brush categories">${tabs.map((name) =>
    `<button type="button" class="pcb-tool" data-brush-group="${name}" aria-pressed="false">${name}</button>`).join('')}</div>
    <div class="sculpt-brush-preview" aria-label="Brush preview"></div><div class="sculpt-brush-list" aria-label="Brushes"></div>`;
  const list = root.querySelector('.sculpt-brush-list'), preview = root.querySelector('.sculpt-brush-preview');
  let active, group;
  function showPreview(id) {
    if (preview.dataset.previewBrush === id) return;
    preview.dataset.previewBrush = id;
    preview.innerHTML = `${previews.get(id)}<strong>${brushes[id]}</strong><p>${descriptions[id]}</p>`;
  }
  function showGroup(name) {
    group = name;
    for (const button of root.querySelectorAll('[data-brush-group]')) button.setAttribute('aria-pressed', String(button.dataset.brushGroup === name));
    list.replaceChildren(...brushGroups[name].map((id) => {
      const card = document.createElement('button');
      card.className = 'sculpt-brush-card';
      card.type = 'button';
      card.dataset.brush = id;
      card.textContent = brushes[id];
      card.setAttribute('aria-pressed', String(id === active));
      card.addEventListener('pointerenter', () => showPreview(id));
      card.addEventListener('focus', () => showPreview(id));
      card.addEventListener('click', () => onChoose(id));
      return card;
    }));
    showPreview(brushGroups[name].includes(active) ? active : brushGroups[name][0]);
  }
  root.addEventListener('click', (event) => {
    const name = event.target.closest('[data-brush-group]')?.dataset.brushGroup;
    if (name && name !== group) showGroup(name);
  });
  return (id) => {
    active = id;
    const name = tabs.find((entry) => brushGroups[entry].includes(id));
    if (name !== group) showGroup(name);
    else for (const card of list.children) card.setAttribute('aria-pressed', String(card.dataset.brush === id));
    showPreview(id);
  };
}
