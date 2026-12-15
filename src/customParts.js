import { createComponent, getComponentDefinition } from './componentCatalog.js';

export const MAX_CUSTOM_PART_TEMPLATES = 5_000;

function cleanText(value, limit) {
  if (typeof value !== 'string') return null;
  return value.normalize('NFKC').replace(/[\u0000-\u001f\u007f<>]/g, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, limit).trim();
}

function templateId(value) {
  const clean = cleanText(value, 96);
  if (!clean) return null;
  const slug = clean.toLowerCase().normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return slug ? slug.startsWith('custom-') ? slug : `custom-${slug}` : null;
}

function normalizedParams(input, definition) {
  if (input === undefined) return { ...definition.defaults };
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const params = { ...definition.defaults };
  for (const [key, value] of Object.entries(input)) {
    if (!Object.hasOwn(definition.defaults, key) ||
        typeof value !== typeof definition.defaults[key]) return null;
    if (typeof value === 'number' && !Number.isFinite(value)) return null;
    if (typeof value === 'string') {
      const clean = cleanText(value, 40);
      if (clean === null || key === 'color' && !/^#[0-9a-f]{6}$/i.test(clean)) return null;
      params[key] = clean;
    } else params[key] = value;
  }
  return params;
}

/** A template is a named variant of an already supported electrical model. */
export function normalizeCustomPartTemplate(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const name = cleanText(raw.name, 60);
  const partNumber = raw.partNumber === undefined ? '' : cleanText(raw.partNumber, 40);
  const id = templateId(raw.id ?? `${name || 'part'}-${partNumber || 'generic'}`);
  const definition = typeof raw.baseType === 'string'
    ? getComponentDefinition(raw.baseType) : null;
  if (!name || partNumber === null || !id || !definition) return null;
  const params = normalizedParams(raw.params, definition);
  return params ? { id, name, partNumber, baseType: definition.type, params } : null;
}

/** Ignore malformed and duplicate saved entries; never load more than 5,000. */
export function normalizeCustomPartTemplates(rawList, { limit = MAX_CUSTOM_PART_TEMPLATES } = {}) {
  let entries = rawList;
  if (typeof entries === 'string') {
    try { entries = JSON.parse(entries); } catch { return []; }
  }
  if (!Array.isArray(entries)) return [];
  const maximum = Number.isInteger(limit)
    ? Math.max(0, Math.min(MAX_CUSTOM_PART_TEMPLATES, limit)) : MAX_CUSTOM_PART_TEMPLATES;
  const templates = [];
  const ids = new Set();
  for (const raw of entries) {
    if (templates.length >= maximum) break;
    const template = normalizeCustomPartTemplate(raw);
    if (!template || ids.has(template.id)) continue;
    ids.add(template.id);
    templates.push(template);
  }
  return templates;
}

/** Capture one configured instance as a reusable variant of its base model. */
export function createTemplateFromComponent(part, options = {}) {
  const definition = getComponentDefinition(part?.type);
  if (!definition) throw new Error('The component has no supported electrical model.');
  const template = normalizeCustomPartTemplate({
    id: options.id ?? part.id,
    name: options.name ?? part.name ?? definition.label,
    partNumber: options.partNumber ?? part.partNumber ?? '',
    baseType: part.type,
    params: part.params,
  });
  if (!template) throw new Error('The custom part has an invalid name or parameters.');
  return template;
}

/** Keep the base type so the solver, schematic, 3D view, and files still work. */
export function createComponentFromTemplate(rawTemplate, x = 0, y = 0, id) {
  const template = normalizeCustomPartTemplate(rawTemplate);
  if (!template || !Number.isFinite(x) || !Number.isFinite(y)) {
    throw new Error('The custom part template or position is invalid.');
  }
  const part = id === undefined ? createComponent(template.baseType, x, y)
    : createComponent(template.baseType, x, y, id);
  part.name = template.name;
  part.partNumber = template.partNumber;
  part.params = { ...template.params };
  return part;
}
