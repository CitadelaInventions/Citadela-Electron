export const planningStorage = 'citadela-planning-v1';
export const planningTabs = {
  documentation: 'Documentation',
  liquidity: 'Liquidity', heat: 'Heat dissipation',
  schematic: 'Schematic', preview: '3D View', pcb: 'PCB', ide: 'Citadela IDE', designer: 'CNC Designer',
  cnc: 'CNC Machine', plotter: 'Plotter Scribble', optical: 'Optical Inspection', mechanical: 'Mechanical',
  engineering: 'Engineering', model: '3D Modeling', assembly: '3D Assembly Core', aero: 'Aerodynamics', project: 'Project',
};
export const planningStatuses = { todo: 'Not started', pending: 'Pending development', done: 'Completed' };
export const planningKinds = { task: 'Task', note: 'Note', text: 'Text', image: 'Image', shape: 'Shape', section: 'Section' };
export const planningColors = { teal: 'Teal', blue: 'Ocean', amber: 'Amber', violet: 'Violet', slate: 'Slate' };
export const planningShapes = { rectangle: 'Rectangle', ellipse: 'Ellipse', diamond: 'Diamond' };
export const planningLimits = { blocks: 160, arrows: 320, images: 2_500_000 };
export const isPlanningTask = (block) => ['task', 'note'].includes(block?.kind);
export const isConnectable = (block) => Boolean(block && block.kind !== 'section');
const validId = (id) => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(id);
const within = (value, min, max, fallback) => Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
const cleanText = (value, limit) => typeof value === 'string' ? value.slice(0, limit) : '';
const choose = (options, key, fallback) => Object.hasOwn(options, key) ? key : fallback;
const blank = () => ({ version: 1, id: crypto.randomUUID(), blocks: [], arrows: [], order: [] });
export const reminderStamp = (value) => typeof value === 'string' && Number.isFinite(Date.parse(value))
  ? new Date(value).toISOString() : '';

export function newPlanningBlock(id, kind, x, y, input = {}) {
  const [width, height] = { task: [224, 132], note: [224, 132], text: [224, 102], shape: [160, 112],
    image: [250, 190], section: [540, 332] }[kind];
  return { id, kind, x, y, w: width, h: height, title: planningKinds[kind], text: '', notes: '', tab: '',
    status: 'todo', color: kind === 'note' ? 'amber' : 'teal', shape: 'rectangle', image: '', ...input };
}

export function normalizePlanning(input) {
  if (input == null) return blank();
  if (input.version !== 1 || !Array.isArray(input.blocks) || !Array.isArray(input.arrows)) {
    throw new Error('This planning board has an unsupported format.');
  }
  const board = blank(), byId = new Map(), arrowIds = new Set();
  if (validId(input.id)) board.id = input.id;
  let remainingImages = planningLimits.images;
  for (const raw of input.blocks.slice(0, planningLimits.blocks)) {
    if (!validId(raw?.id) || byId.has(raw.id) || !Object.hasOwn(planningKinds, raw.kind)) continue;
    const block = newPlanningBlock(raw.id, raw.kind, within(raw.x, -30000, 30000, 0), within(raw.y, -30000, 30000, 0));
    for (const [dimension, min] of [['w', 110], ['h', 64]]) block[dimension] = within(raw[dimension], min, 3200, block[dimension]);
    block.title = cleanText(raw.title, 120);
    block.text = cleanText(raw.text, 2000);
    block.notes = cleanText(raw.notes, 4000);
    block.tab = choose(planningTabs, raw.tab, '');
    block.status = choose(planningStatuses, raw.status, 'todo');
    if (isPlanningTask(block)) {
      block.deadline = reminderStamp(raw.deadline);
      block.reminderAt = reminderStamp(raw.reminderAt);
      block.reminder = raw.reminder === true;
      block.notice = cleanText(raw.notice, 240);
    }
    block.color = choose(planningColors, raw.color, block.color);
    block.shape = choose(planningShapes, raw.shape, 'rectangle');
    if (block.kind === 'image' && typeof raw.image === 'string' && raw.image.length <= remainingImages &&
      /^data:image\/(?:webp|jpeg|png);base64,[A-Za-z0-9+/]+={0,2}$/.test(raw.image)) {
      block.image = raw.image;
      remainingImages -= block.image.length;
    }
    board.blocks.push(block);
    byId.set(block.id, block);
  }
  for (const raw of input.arrows.slice(0, planningLimits.arrows)) {
    if (!validId(raw?.id) || arrowIds.has(raw.id)) continue;
    const error = planningLinkError(board, raw.from, raw.to, 'reference');
    if (error || !isConnectable(byId.get(raw.from)) || !isConnectable(byId.get(raw.to))) continue;
    const kind = raw.kind === 'sequence' && !planningLinkError(board, raw.from, raw.to, 'sequence') ? 'sequence' : 'reference';
    board.arrows.push({ id: raw.id, from: raw.from, to: raw.to, kind, notes: cleanText(raw.notes, 4000) });
    arrowIds.add(raw.id);
  }
  const tasks = board.blocks.filter(isPlanningTask).map(({ id }) => id);
  const incomingOrder = Array.isArray(input.order) ? input.order.slice(0, planningLimits.blocks) : [];
  board.order = [...new Set([...incomingOrder.filter((id) => tasks.includes(id)), ...tasks])];
  return board;
}

export function planningLinkError(board, from, to, kind, ignore) {
  const origin = board.blocks.find(({ id }) => id === from), target = board.blocks.find(({ id }) => id === to);
  if (from === to || !isConnectable(origin) || !isConnectable(target)) return 'Connect two different blocks.';
  if (board.arrows.some((arrow) => arrow.id !== ignore && arrow.from === from && arrow.to === to)) return 'These blocks already have an arrow in that direction.';
  if (kind !== 'sequence') return '';
  if (!isPlanningTask(origin) || !isPlanningTask(target)) return 'Sequence arrows connect tasks or notes.';
  const queue = [to], visited = new Set();
  for (const next of queue) {
    if (next === from) return 'That arrow would create a circular sequence. Use a Reference arrow for feedback links.';
    if (visited.has(next)) continue;
    visited.add(next);
    for (const arrow of board.arrows) {
      if (arrow.id !== ignore && arrow.kind === 'sequence' && arrow.from === next) queue.push(arrow.to);
    }
  }
  return '';
}

export function planningSequence(board, order = board.order) {
  const byId = new Map(board.blocks.filter(isPlanningTask).map((block) => [block.id, block]));
  const queue = [...new Set([...order, ...byId.keys()])].filter((id) => byId.has(id));
  const prerequisites = new Map(queue.map((id) => [id, []]));
  for (const { kind, from, to } of board.arrows) {
    if (kind === 'sequence' && byId.has(from) && byId.has(to)) prerequisites.get(to).push(from);
  }
  const rows = [], included = new Set();
  while (rows.length < queue.length) {
    const id = queue.find((id) => !included.has(id) && prerequisites.get(id).every((parent) => included.has(parent)));
    if (!id) break;
    included.add(id);
    const blockedBy = prerequisites.get(id).map((parent) => byId.get(parent)).filter(({ status }) => status !== 'done');
    rows.push({ block: byId.get(id), blockedBy });
  }
  return rows;
}

export function planningExample() {
  const board = blank();
  board.blocks = [
    newPlanningBlock('hardware', 'task', 58, 122, { title: 'Input hardware', text: 'Choose sensors and define the signal inputs.',
      notes: 'List the connector pins and supply requirements before wiring.', tab: 'schematic', status: 'pending', color: 'teal' }),
    newPlanningBlock('control', 'task', 350, 122, { title: 'Control logic', text: 'Read the inputs and test the controller sketch.',
      notes: 'Start with one input. Verify the readings before adding the output logic.', tab: 'ide', color: 'blue' }),
    newPlanningBlock('board', 'task', 642, 122, { title: 'PCB layout', text: 'Place footprints, route nets, and check clearances.',
      tab: 'pcb', color: 'violet' }),
    newPlanningBlock('verification', 'note', 642, 318, { title: 'Bench checklist', text: 'Check the supply, inputs, and outputs in order.',
      notes: 'Record observations here after each test.', tab: 'preview' }),
    newPlanningBlock('design-phase', 'section', 28, 54, { title: 'Prototype design', w: 870, h: 236 }),
  ];
  board.arrows = [
    { id: 'to-logic', from: 'hardware', to: 'control', kind: 'sequence', notes: 'Pass the pin map and expected input ranges to firmware.' },
    { id: 'to-layout', from: 'control', to: 'board', kind: 'sequence', notes: 'Use the tested pin assignments to finalize the board.' },
    { id: 'to-test', from: 'board', to: 'verification', kind: 'sequence', notes: 'Use the layout and circuit to check each signal path.' },
  ];
  board.order = ['hardware', 'control', 'board', 'verification'];
  return board;
}
