import { COMPONENT_LIST } from './componentCatalog.js';
import { componentBehavior } from './componentBehavior.js';
import { terminalName } from './terminalNames.js';
import { mosfetModels, mosfetBaseType, mosfetRatings, applyMosfetPreset } from './mosfetCatalog.js';
import { bjtModels, bjtBaseType, bjtRatings, applyBjtPreset } from './bjtCatalog.js';
import { electricalModels, electricalRatings, electricalInstructions, applyElectricalPreset } from './electricalPartsCatalog.js';

const searchText = (text) => ` ${String(text ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;

const variants = [
  ...mosfetModels.map((part) => ({ part, name: part.model, type: mosfetBaseType(part), ratings: mosfetRatings, apply: applyMosfetPreset })),
  ...bjtModels.map((part) => ({ part, name: part.model, type: bjtBaseType(part), ratings: bjtRatings, apply: applyBjtPreset })),
  ...electricalModels.map((part) => ({ part, name: part.model, type: part.type, ratings: electricalRatings, apply: applyElectricalPreset,
    notes: electricalInstructions(part) })),
];
const records = COMPONENT_LIST.map((part) => ({
  type: part.type, label: part.label, category: part.category, model: part.electricalModel ?? part.type,
  pins: part.pins.map(({ id }) => ({ id, role: terminalName(part.type, id) })),
  defaults: part.defaults, description: componentBehavior(part.type).explanation,
}));

function reference(entry) {
  const { part, name, notes } = entry;
  return { name, manufacturer: part.manufacturer, package: part.package, source: part.source,
    status: part.status, notes: notes ?? part.applications,
    ratings: entry.ratings(part).filter(([, value]) => value != null && value !== '—').slice(0, 14) };
}

export function aiComponentLibrary(prompt, custom = [], circuit) {
  const text = searchText(prompt);
  const active = new Set((circuit?.components ?? []).flatMap((part) => [part.partNumber, part.mosfetModel, part.bjtModel, part.catalogPartId])
    .filter(Boolean).map((part) => part.toLowerCase()));
  const customVariants = custom.map((part) => ({ part, name: part.partNumber || part.name, type: part.baseType,
    ratings: () => Object.entries(part.params), notes: `User library · ${part.name}`,
    apply: (component) => {
      component.name = part.name;
      if (part.partNumber) component.partNumber = part.partNumber;
      Object.assign(component.params, part.params);
    } }));
  const candidates = [...customVariants, ...variants];
  const explicit = [];
  const context = [];
  const seen = new Set();
  for (const entry of candidates) {
    const key = searchText(entry.name);
    const named = key.trim().length > 1 && (text.includes(key) ||
      (entry.part.name?.length > 2 && text.includes(searchText(entry.part.name))));
    if ((!named && !active.has(entry.name.toLowerCase()) && !active.has(entry.part.id?.toLowerCase())) || seen.has(key)) continue;
    if (named) explicit.push(entry);
    else context.push(entry);
    seen.add(key);
  }
  const references = [...explicit, ...context].slice(0, 24);
  return {
    catalog: records.map((entry) => ({ ...entry, references: references.filter(({ type }) => type === entry.type).map(reference) })),
    counts: { types: records.length, variants: candidates.length },
    explicit,
    references: references.map(({ name }) => name),
  };
}

/** Use the same catalog presets as manual placement. Match explicit names before unnamed parts of the same type. */
export function applyAiPartReferences(circuit, references, before) {
  if (!references.length) return [];
  const preserved = new Set(before?.components.map(({ id }) => id));
  const names = [];
  const used = new Set();
  for (const reference of references) {
    const model = String(reference.name).toLowerCase();
    const candidates = circuit.components.filter((part) => part.type === reference.type && !used.has(part.id));
    const match = candidates.find((part) => String(part.partNumber || part.name || '').toLowerCase() === model) ||
      candidates.find((part) => !preserved.has(part.id) && !part.partNumber);
    if (!match) throw new Error(`The draft is missing the selected ${reference.name} component.`);
    // Components already in the schematic retain user-tuned parameters.
    if (!preserved.has(match.id)) reference.apply(match, reference.part);
    used.add(match.id);
    names.push(reference.name);
  }
  return names;
}
