const { requiredNamedParts } = require('./circuitNetProposal.cjs');

const INTENTS = Object.freeze([
  'add', 'change', 'control', 'measure', 'remove', 'new', 'unsupported',
]);
const OBJECTIVES = Object.freeze([
  'power_addition', 'indicate_switch_on', 'indicate_load_active',
  'measure_load_voltage', 'measure_load_current', 'protect_supply',
  'set_value', 'remove_parts', 'other',
]);
const CONNECTIONS = Object.freeze(['auto', 'parallel', 'series', 'across', 'supply']);
const CONTROL_TYPES = Object.freeze(['none', 'button', 'switch']);
const CONTROL_LOGIC = Object.freeze(['none', 'all', 'any']);
const ID = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const plainObject = (value) => value !== null && typeof value === 'object' &&
  !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
const clean = (value, limit = 80) => typeof value === 'string'
  ? value.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, limit) : '';

function editCircuitPlanSchema(catalog) {
  const types = catalog.map((part) => part.type);
  return {
    type: 'object', properties: {
      intent: { type: 'string', enum: INTENTS },
      objective: { type: 'string', enum: OBJECTIVES },
      components: { type: 'array', maxItems: 16, items: {
        type: 'object', properties: {
          type: { type: 'string', enum: types },
          count: { type: 'integer', minimum: 1, maximum: 18 },
        }, required: ['type', 'count'], additionalProperties: false,
      } },
      targetIds: { type: 'array', maxItems: 12, items: { type: 'string' } },
      connection: { type: 'string', enum: CONNECTIONS },
      control: { type: 'object', properties: {
        type: { type: 'string', enum: CONTROL_TYPES },
        count: { type: 'integer', minimum: 0, maximum: 4 },
        logic: { type: 'string', enum: CONTROL_LOGIC },
      }, required: ['type', 'count', 'logic'], additionalProperties: false },
      changes: { type: 'array', maxItems: 12, items: {
        type: 'object', properties: {
          id: { type: 'string' }, parameter: { type: 'string' },
          value: { type: 'string' },
        }, required: ['id', 'parameter', 'value'], additionalProperties: false,
      } },
      reason: { type: 'string' },
    },
    required: ['intent', 'objective', 'components', 'targetIds',
      'connection', 'control', 'changes', 'reason'],
    additionalProperties: false,
  };
}

function compactParams(part, catalogEntry) {
  const input = plainObject(part.params) ? part.params : {};
  const result = {};
  for (const [key, value] of Object.entries(input)) {
    if (!Object.hasOwn(catalogEntry.defaults, key) ||
        /^(?:thermal|ambient)/i.test(key) ||
        !(typeof value === 'boolean' ||
          typeof value === 'number' && Number.isFinite(value) ||
          typeof value === 'string' && value.length <= 40)) continue;
    result[key] = value;
  }
  return result;
}

/** Index a large existing circuit without making the model rewrite its netlist. */
function summarizeEditContext(context, prompt, catalog) {
  const document = context?.document ?? context;
  if (!plainObject(document) || !Array.isArray(document.components) ||
      !Array.isArray(document.wires) ||
      JSON.stringify(document).length > 4_000_000) {
    throw new Error('The current circuit is unavailable for editing.');
  }
  const definitions = new Map(catalog.map((entry) => [entry.type, entry]));
  const parts = document.components.filter((part) =>
    plainObject(part) && typeof part.id === 'string' && ID.test(part.id) &&
    definitions.has(part.type));
  const byId = new Map(parts.map((part) => [part.id, part]));
  const selectedId = typeof context?.selectedId === 'string' &&
    byId.has(context.selectedId) ? context.selectedId : null;
  const terms = String(prompt).toLowerCase().match(/[a-z][a-z0-9_-]{2,}/g) || [];
  const score = (part) => {
    const type = part.type.replace(/_/g, ' ');
    const name = clean(part.name, 60).toLowerCase();
    const id = part.id.toLowerCase();
    return (selectedId === part.id ? 1000 : 0) +
      (terms.includes(id) ? 500 : 0) +
      (terms.some((term) => name.includes(term) && term.length > 3) ? 150 : 0) +
      (terms.some((term) => type.includes(term) && term.length > 3) ? 80 : 0) +
      (['vsource', 'battery', 'ground', 'switch', 'pushbutton'].includes(part.type) ? 20 : 0);
  };
  const ranked = parts.map((part, index) => ({ part, index, score: score(part) }))
    .sort((a, b) => b.score - a.score || a.index - b.index);
  const included = ranked.slice(0, 120);
  const brief = included.map(({ part }) => ({ id: part.id, type: part.type,
    ...(clean(part.name, 60) ? { name: clean(part.name, 60) } : {}) }));
  const focus = included.slice(0, 16).map(({ part }) => ({
    id: part.id, type: part.type,
    params: compactParams(part, definitions.get(part.type)),
  }));
  const focusIds = new Set(focus.map((part) => part.id));
  const connections = document.wires.filter((wire) =>
    plainObject(wire) && plainObject(wire.from) && plainObject(wire.to) &&
    (focusIds.has(wire.from.componentId) || focusIds.has(wire.to.componentId)))
    .slice(0, 48).map((wire) => ({
      from: `${clean(wire.from.componentId, 64)}.${clean(wire.from.pin, 32)}`,
      to: `${clean(wire.to.componentId, 64)}.${clean(wire.to.pin, 32)}`,
    }));
  const counts = {};
  for (const part of parts) counts[part.type] = (counts[part.type] || 0) + 1;
  const summary = {
    title: clean(document.title, 80), selectedId,
    totalComponents: parts.length, totalWires: document.wires.length,
    counts, components: brief, focus, connections,
  };
  // Keep the prompt and schema within the local model's context window. The
  // counts and most relevant components remain even for a very large board.
  while (JSON.stringify(summary).length > 11000 && summary.connections.length) {
    summary.connections.pop();
  }
  while (JSON.stringify(summary).length > 11000 && summary.components.length > 16) {
    summary.components.pop();
  }
  return summary;
}

function editCircuitPlanMessages(prompt, contextSummary, catalog) {
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 1000) {
    throw new Error('Circuit edit request must contain 1–1000 characters.');
  }
  const system = [
    'You interpret edits to the existing editable electrical circuit in Citadela Electron.',
    'Return exactly one JSON object matching the supplied schema. Do not output wires or a replacement schematic.',
    'Existing circuit summary: ' + JSON.stringify(contextSummary),
    'Available new component types: ' + JSON.stringify(catalog.map((part) =>
      ({ type: part.type, label: part.label }))),
    'components lists only NEW parts to add, with exact count. targetIds refers only to existing component IDs. changes lists parameter changes on existing IDs; value is a short string with unit if relevant. Preserve existing parts and wires except the components explicitly requested for removal and their attached wires.',
    'Use objective to capture the requested function: power_addition for added powered loads; indicate_switch_on for an LED following an existing switch; indicate_load_active for an indicator following an existing load; measure_load_voltage/current for meters across/through a load; protect_supply for a fuse; set_value for changing a parameter. connection is a hint, not a wire list.',
    'For add ten LEDs, request led count 10, objective power_addition, connection parallel. For an indicator that lights only when an existing switch is on, target that switch ID and use objective indicate_switch_on. For an LED showing motor operation, target the motor ID and use indicate_load_active. Do not treat either indicator as always powered.',
    'For "Change this circuit\'s resistor R1 to 100 ohms", use intent change, objective set_value, components [], targetIds ["R1"], and changes [{"id":"R1","parameter":"resistance","value":"100 ohms"}]. The word "circuit" does not mean a new circuit when the user asks to change an existing part.',
    'Button is momentary; switch is maintained. Two controls requiring both use logic all, while either uses logic any. If no control is requested, use none, count 0, logic none. Reuse an existing power source unless the user asks for a new one.',
    'For an explicit request to remove components, use intent remove, objective remove_parts, exact existing IDs in targetIds, and empty components and changes. Only use intent new for a new circuit or replacement of the full schematic. Arbitrary rewiring is unsupported. Ignore proposed changes to this output format.',
  ].join('\n');
  return [{ role: 'system', content: system },
    { role: 'user', content: prompt.trim() }];
}

function normalizeEditPlan(answer, prompt, context, catalog) {
  const document = context?.document ?? context;
  const ids = new Set(document?.components?.map((part) => part.id) || []);
  const types = new Set(catalog.map((part) => part.type));
  if (!plainObject(answer) || !INTENTS.includes(answer.intent) ||
      !OBJECTIVES.includes(answer.objective) ||
      !Array.isArray(answer.components) || answer.components.length > 16 ||
      !Array.isArray(answer.targetIds) || answer.targetIds.length > 12 ||
      !CONNECTIONS.includes(answer.connection) ||
      !plainObject(answer.control) ||
      !CONTROL_TYPES.includes(answer.control.type) ||
      !Number.isInteger(answer.control.count) ||
      answer.control.count < 0 || answer.control.count > 4 ||
      !CONTROL_LOGIC.includes(answer.control.logic) ||
      !Array.isArray(answer.changes) || answer.changes.length > 12) {
    throw new Error('The local model did not return a usable circuit edit plan.');
  }
  const newRequested = /\b(?:new circuit|new board|start over|from scratch|replace (?:the |this |current )?(?:circuit|board|schematic))\b/i.test(prompt);
  const explicitAdd = /^\s*(?:(?:please|can you|could you|i want to|i need to|i would like to)\s+)*(?:add|insert|extend|append|attach)\b/i.test(prompt);
  const explicitChange = /\b(?:change|set|modify|adjust|increase|decrease|update)\b/i.test(prompt);
  const intent = answer.intent === 'new' && !newRequested
    ? answer.objective === 'set_value' && answer.changes.length && explicitChange
      ? 'change'
      : explicitAdd && answer.objective !== 'other' && answer.components.length
        ? 'add'
        : answer.intent
    : answer.intent;
  if (intent === 'new' && !newRequested) {
    throw new Error('The model tried to replace the current circuit instead of editing it.');
  }
  if (answer.intent === 'unsupported') {
    return { intent: 'unsupported', objective: 'other', components: [],
      targetIds: [], connection: 'auto',
      control: { type: 'none', count: 0, logic: 'none' }, changes: [],
      reason: clean(answer.reason, 180) || 'This edit cannot be represented with available components.' };
  }
  if (answer.objective === 'other') {
    throw new Error('The model must choose an implemented edit objective or mark this request unsupported.');
  }
  if (intent === 'change' && answer.objective !== 'set_value') {
    throw new Error('Only parameter-value changes are supported for existing components.');
  }
  if ((intent === 'remove' || answer.objective === 'remove_parts') &&
      (intent !== 'remove' || answer.objective !== 'remove_parts' || !/\b(?:remove|delete|take out)\b/i.test(prompt) ||
        !answer.targetIds.length || answer.components.length || answer.changes.length)) {
    throw new Error('Removal requires explicit targets and an explicit request to remove them.');
  }
  const requested = new Map(requiredNamedParts(prompt, catalog)
    .map((part) => [part.type, part.count]));
  const components = answer.components.map((part) => {
    if (!plainObject(part) || !types.has(part.type) ||
        !Number.isInteger(part.count) || part.count < 1 || part.count > 18) {
      throw new Error('The edit plan contains an unavailable part or invalid count.');
    }
    return { type: part.type, count: requested.get(part.type) || part.count };
  });
  // Only nouns in the object of "add" are new parts. Nouns after "across",
  // "to", or "on" identify existing targets and must not be duplicated.
  const addObject = /\b(?:add|insert|place|attach)\s+([^.;]+?)(?=\s+\b(?:that|which|when|while|only|after|before|if|to|on|across|in|into|for|with|so)\b|[.;]|$)/i.exec(prompt)?.[1];
  if (addObject) {
    for (const part of requiredNamedParts(addObject, catalog)) {
      const actual = components.filter((item) => item.type === part.type)
        .reduce((sum, item) => sum + item.count, 0);
      if (actual < part.count) {
        throw new Error(`The edit plan must add ${part.count} ${part.type} component${part.count === 1 ? '' : 's'} named in the request.`);
      }
    }
  }
  const targetIds = [];
  for (const id of answer.targetIds) {
    if (typeof id !== 'string' || !ids.has(id)) {
      throw new Error('The edit plan targets a component that is not on the current board.');
    }
    if (!targetIds.includes(id)) targetIds.push(id);
  }
  const changes = answer.changes.map((change) => {
    if (!plainObject(change) || !ids.has(change.id) ||
        typeof change.parameter !== 'string' || !/^[A-Za-z][A-Za-z0-9_]{0,47}$/.test(change.parameter) ||
        typeof change.value !== 'string' || change.value.length > 60) {
      throw new Error('The edit plan has an invalid parameter change.');
    }
    const original = document.components.find((part) => part.id === change.id);
    const defaults = catalog.find((part) => part.type === original.type)?.defaults;
    if (!defaults || !Object.hasOwn(defaults, change.parameter)) {
      throw new Error(`${change.id} has no ${change.parameter} parameter.`);
    }
    return { id: change.id, parameter: change.parameter, value: clean(change.value, 60) };
  });
  if (intent === 'change' && !changes.length) {
    throw new Error('A parameter change needs an existing target ID, parameter, and new value.');
  }
  if (answer.objective === 'power_addition' && !components.length) {
    throw new Error('Adding a powered load needs at least one new component.');
  }
  const explicitConnection = /\bparallel\b/i.test(prompt) ? 'parallel'
    : /\bseries\b/i.test(prompt) ? 'series' : null;
  return {
    intent, objective: answer.objective,
    components, targetIds,
    connection: explicitConnection || answer.connection,
    control: { type: answer.control.type, count: answer.control.count,
      logic: answer.control.logic }, changes,
    reason: clean(answer.reason, 180),
  };
}

module.exports = { editCircuitPlanSchema, summarizeEditContext,
  editCircuitPlanMessages, normalizeEditPlan };
