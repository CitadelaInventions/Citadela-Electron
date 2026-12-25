import { planCncDesign } from './cncDesignModel.js';
import { effectiveCutDiameter } from './pcbMilling.js';

const FORMAT = 'citadela-cnc-sequence';
const FILE = 'Citadela-CNC-Job.citadela-cnc';
const MAX_STAGES = 100;
const MAX_SIZE = 10_000_000;
const numberIn = (value, min, max) => Number.isFinite(value) && value >= min && value <= max;
const textLabel = (label) => String(label).replace(/[\r\n\u0000-\u001f]/g, ' ').trim().slice(0, 100);

function envelope(outline, stages) {
  const text = JSON.stringify({ format: FORMAT, version: 1, outline, stages });
  if (text.length > MAX_SIZE) throw new Error('This CNC job exceeds the 10 MB limit.');
  return { file: FILE, text, outline, stages, surface: 0, startZ: stages[0].startZ,
    notice: `${stages.length} operations · Confirm each tool change before continuing.` };
}

export function planCncSequence(stock, items, getPcbTool) {
  const active = items.filter((item) => item.enabled !== false && !item.referenceOnly);
  if (!active.length) throw new Error('Include at least one object in the toolpath.');
  const groups = new Map();
  for (const item of active) {
    let order = 0, operation = 'Mill', bitName = 'Milling bit', settings = stock;
    let diameter = item.toolDiameter ?? stock.diameter;
    if (item.operation === 'outside') { operation = 'Cut outside profile'; order = 3; }
    if (item.openGeometry && item.requiredDiameter) {
      operation = 'Mill slots'; order = 2; diameter = item.requiredDiameter;
    }
    if (item.operation === 'drill') {
      operation = 'Drill'; bitName = 'Drill bit'; order = 1; diameter = item.requiredDiameter ?? diameter;
    }
    if (item.pcbRole === 'isolation' && item.toolDiameter == null) {
      const tool = getPcbTool();
      diameter = effectiveCutDiameter({ ...tool, depth: item.depth });
      operation = 'Mill PCB isolation';
      bitName = `${tool.name || 'PCB engraving bit'} (cut width)`;
      settings = { ...stock, thickness: item.pcbThickness ?? stock.thickness,
        stepDown: tool.stepDown, clearance: tool.clearance, feed: tool.feed, plunge: tool.plunge, spindle: tool.spindle };
    }
    if (!numberIn(diameter, .01, 30)) throw new Error(`${item.name} needs a bit diameter from 0.01 to 30 mm.`);
    const key = JSON.stringify([operation, diameter, settings.stepDown, settings.clearance, settings.feed, settings.plunge, settings.spindle]);
    if (!groups.has(key)) groups.set(key, { name: operation, order, settings: { ...settings, diameter }, bitName, items: [] });
    groups.get(key).items.push(item);
  }
  const ordered = [...groups.values()].sort((a, b) => a.order - b.order);
  if (ordered.length > MAX_STAGES) throw new Error('This CNC job has too many operations.');
  let outline;
  const stages = ordered.map(({ name, settings, items, bitName }) => {
    const job = planCncDesign({ ...settings, workSystem: 'G54' }, items);
    outline = job.outline;
    return { name, bit: textLabel(`${bitName} · ${Number(settings.diameter.toFixed(3))} mm`),
      startZ: job.startZ, text: job.text, notice: job.notice };
  });
  return envelope(outline, stages);
}

export function readCncSequence(text, file = FILE) {
  if (text.length > MAX_SIZE) throw new Error('Choose a CNC job up to 10 MB.');
  const input = JSON.parse(text);
  if (input?.format !== FORMAT || input.version !== 1 || !Array.isArray(input.stages) ||
      input.stages.length < 1 || input.stages.length > MAX_STAGES || !Array.isArray(input.outline) ||
      input.outline.length !== 4 || input.outline.some((p) => !numberIn(p?.x, 0, 2000) || !numberIn(p?.y, 0, 2000))) {
    throw new Error('Invalid Citadela CNC job.');
  }
  const stages = input.stages.map((stage) => {
    if (typeof stage?.text !== 'string' || typeof stage?.name !== 'string' || typeof stage?.bit !== 'string' ||
        !numberIn(stage.startZ, .1, 200)) throw new Error('A CNC operation has missing tool or clearance information.');
    const commands = stage.text.split(/\r?\n/).map((line) => line.split(';', 1)[0].trim()).filter(Boolean);
    const initial = commands[0] === 'G21 G90 G17 G94 G54 G40 G49 G80' && commands[1] === `G0 Z${stage.startZ}`;
    const end = commands.at(-3) === `G0 Z${stage.startZ}` && commands.at(-2) === 'M5' && commands.at(-1) === 'M30';
    if (!initial || !end) throw new Error('Each operation must begin and end at its programmed clearance and stop the spindle.');
    return { name: textLabel(stage.name), bit: textLabel(stage.bit), startZ: stage.startZ,
      text: stage.text, notice: typeof stage.notice === 'string' ? textLabel(stage.notice) : '' };
  });
  return { ...envelope(input.outline, stages), file };
}
