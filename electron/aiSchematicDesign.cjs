'use strict';

const text = (value, limit) => typeof value === 'string'
  ? value.trim().replace(/[\x00-\x1f\x7f]/g, ' ').slice(0, limit) : '';

const designSchema = {
  type: 'object', additionalProperties: false, required: ['architecture', 'blocks', 'componentTypes', 'checks'],
  properties: {
    architecture: { type: 'string' },
    blocks: { type: 'array', maxItems: 7, items: { type: 'string' } },
    componentTypes: { type: 'array', maxItems: 20, items: { type: 'string' } },
    checks: { type: 'array', maxItems: 8, items: { type: 'string' } },
  },
};

function sanitizeDesign(brief, catalog) {
  const allowed = new Set(catalog.map(({ type }) => type));
  const list = (items, count) => Array.isArray(items) ? [...new Set(items.map((item) => text(item, 180)).filter(Boolean))].slice(0, count) : [];
  const architecture = text(brief?.architecture, 350);
  const blocks = list(brief?.blocks, 7);
  const componentTypes = list(brief?.componentTypes, 20).filter((type) => allowed.has(type));
  const checks = list(brief?.checks, 8);
  if (!architecture || !blocks.length || !componentTypes.length || !checks.length) {
    throw new Error('The model did not return an actionable design plan.');
  }
  return { architecture, blocks, componentTypes, checks };
}

const checkSchema = {
  type: 'object', additionalProperties: false, required: ['label', 'part', 'metric', 'pin', 'minimum', 'maximum', 'durationMs', 'inputs'],
  properties: {
    label: { type: 'string' }, part: { type: 'string' },
    metric: { enum: ['voltage', 'voltageSwing', 'current', 'currentSwing', 'targetAngle', 'powered', 'serial'] },
    pin: { type: 'string' }, minimum: { type: 'number' }, maximum: { type: 'number' }, durationMs: { type: 'integer', minimum: 40, maximum: 3500 },
    inputs: { type: 'array', maxItems: 8, items: {
      type: 'object', additionalProperties: false, required: ['part', 'setting', 'value'], properties: {
        part: { type: 'string' }, setting: { enum: ['pressed', 'closed', 'value', 'position'] }, value: { type: 'number' },
      },
    } },
  },
};

function firmwareSchemaFor(circuit) {
  const parts = Array.isArray(circuit) ? circuit : [];
  const controls = parts.filter(({ control }) => control).map(({ id, control }) => ({
    type: 'object', additionalProperties: false, required: ['part', 'setting', 'value'],
    properties: {
      part: { enum: [id] },
      setting: { enum: [control] },
      value: control === 'position' ? { type: 'number', minimum: 0, maximum: 1 } : { enum: [0, 1] },
    },
  }));
  const inputSchema = controls.length
    ? { type: 'array', maxItems: 8, items: { anyOf: controls } }
    : { type: 'array', maxItems: 0 };
  const properties = { ...checkSchema.properties, inputs: inputSchema };
  const variants = [{
    ...checkSchema,
    properties: {
      ...properties,
      part: { enum: parts.map(({ id }) => id) },
      metric: { enum: ['current', 'currentSwing', 'targetAngle', 'powered', 'serial'] },
      pin: { enum: [''] },
    },
  }];
  for (const { id, pins } of parts) {
    if (!Array.isArray(pins) || !pins.length) continue;
    variants.push({
      ...checkSchema,
      properties: {
        ...properties,
        part: { enum: [id] },
        metric: { enum: ['voltage', 'voltageSwing'] },
        pin: { enum: pins },
      },
    });
  }
  return {
    type: 'object', additionalProperties: false, required: ['source', 'checks'],
    properties: {
      source: { type: 'string' },
      checks: { type: 'array', maxItems: 8, items: parts.length ? { anyOf: variants } : checkSchema },
    },
  };
}

const checkInstructions = 'For live tests use the draft component IDs. Supply label, part, metric (voltage or voltageSwing in volts, current or currentSwing in amps, targetAngle in degrees, powered 0 or 1, serial character count), pin (exact pin for voltage, otherwise an empty string), minimum, maximum, durationMs from 40 to 3500, and inputs. Each input sets a circuit control part ID with setting pressed, closed, value (0 or 1), or position (0 to 1). A swing is maximum minus minimum. Use meaningful limits and test both input changes where an input controls an output. A powered board alone does not demonstrate an output. Tests must cover the request and do not replace the simulator’s independent checks.';

function checkSketch(source) {
  if (typeof source !== 'string' || source.length > 12000 ||
      !/\bvoid\s+setup\s*\(/.test(source) || !/\bvoid\s+loop\s*\(/.test(source)) {
    throw new Error('Return a complete Arduino sketch with setup() and loop(), up to 12,000 characters.');
  }
  if (/(?:\\\r?\n|\?\?\/|%:|\b(?:asm|__asm__|__has_include)\b|\x00)/.test(source)) {
    throw new Error('Use ordinary Arduino C++ without assembler or indirect preprocessor directives.');
  }
  const stripped = source.replace(/\/\*[^]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  for (const match of stripped.matchAll(/^\s*#\s*(.*)$/gm)) {
    if (!/^(?:include[ \t]+<(?:Arduino|Servo|Wire|SPI|EEPROM|math)\.h>[ \t]*$|(?:define|if|ifdef|ifndef|elif|else|endif|undef)\b)/.test(match[1])) {
      throw new Error('Use only the bundled Arduino core, Servo, Wire, SPI, EEPROM or math headers.');
    }
  }
  return source.trim();
}

module.exports = { designSchema, sanitizeDesign, checkSchema, firmwareSchemaFor, checkInstructions, checkSketch };
