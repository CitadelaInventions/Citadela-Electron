// Engineering uses board X/Y coordinates and Z up. Keeping the same datum
// lets subsequent PCB edits be carried into the enclosure with another build.
export function pcbEnclosure(board, { id = 'pcb-enclosure', height = 16, openings = [], cableExit = true } = {}) {
  if (!/^[a-z][a-z0-9_-]{0,28}$/i.test(id) || !Number.isFinite(height) || height < 8 || height > 100) {
    throw new Error('Use an enclosure ID starting with a letter and an internal height of 8–100 mm.');
  }
  if (!Array.isArray(openings) || openings.length > 10) throw new Error('Provide up to ten lid openings.');
  const { width, height: depth } = board.board;
  const baseHeight = 2.4, lidHeight = 2, rim = baseHeight + height;
  const floor = id + '-base', lid = id + '-lid';
  const rectangle = (width, height, x, y, offset, plane = 'XY') => ({ shape: 'rectangle', width, height, x, y, offset, plane });
  const outline = (extra, level) => rectangle(width + extra, depth + extra, width / 2, depth / 2, level);
  const features = [];
  const extrude = (...args) => features.push(...engineeringExtrusion(...args));
  extrude(floor, 'PCB enclosure base', outline(6, 0), rim);
  extrude(id + '-pocket', 'PCB cavity', outline(1.6, baseHeight), height + .4, 'cut', floor);
  extrude(lid, 'PCB enclosure lid', outline(6, rim), lidHeight);
  if (cableExit) extrude(id + '-cable', 'Power cable exit', rectangle(8, 4, depth / 2, 6, -3.2, 'YZ'), 3, 'cut', floor);
  const apertures = openings.map(({ part, diameter }, i) => {
    const placement = board.placements.find(({ componentId }) => componentId === part);
    if (!placement || !Number.isFinite(diameter) || diameter < 1 || diameter > 40) {
      throw new Error('Each lid opening needs a placed PCB component ID and a diameter of 1–40 mm.');
    }
    const { x, y } = placement, radius = diameter / 2;
    if (Math.min(x, width - x, y, depth - y) < radius + 1) throw new Error('Move ' + part + ' inward on the PCB or choose a smaller opening.');
    extrude(id + '-opening-' + i, part + ' lid opening', { shape: 'circle', width: diameter, x, y, offset: rim - .2, plane: 'XY' },
      lidHeight + .4, 'cut', lid);
    return { part, x, y, diameter };
  });
  return { features, floor, lid, width: width + 6, depth: depth + 6, height: rim + lidHeight, apertures };
}
export function engineeringExtrusion(key, name, profile, distance, operation = 'new', target = '') {
  const sketch = key + '-profile';
  const strings = (input) => Object.fromEntries(Object.entries(input).map(([field, value]) => [field, String(value)]));
  return [{ id: sketch, name: name + ' profile', kind: 'sketch', input: strings(profile) },
    { id: key, name, kind: 'extrude', input: strings({ sketch, depth: distance, operation, target, material: 'ABS' }) }];
}
