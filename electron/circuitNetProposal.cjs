const ID = /^[A-Za-z][A-Za-z0-9_-]{0,31}$/;
const NET = /^[A-Za-z0-9_]{1,32}$/;
const { checkSchema } = require('./aiSchematicDesign.cjs');

const plainObject = (value) => value !== null && typeof value === 'object' &&
  !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;

/** Find component names the prompt explicitly states, including small counts. */
function requiredNamedParts(prompt, catalog) {
  const text = prompt.toLowerCase().replace(/[_-]/g, ' ');
  const countWords = { one: 1, two: 2, three: 3, four: 4, five: 5,
    six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11,
    twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
    sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
    twenty: 20, a: 1, an: 1, 'pair of': 2, 'couple of': 2 };
  const aliases = {
    led: ['light emitting diode'], lamp: ['bulb'],
    pushbutton: ['button', 'momentary switch'], dc_motor: ['fan'],
    buzzer: ['bell', 'doorbell', 'chime'], photoresistor: ['ldr'],
  };
  return catalog.flatMap((entry) => {
    const names = [
      ...(['and', 'or', 'not'].includes(entry.type)
        ? [] : [entry.type.replace(/_/g, ' ')]),
      (entry.label || entry.type).toLowerCase().replace(/[_-]/g, ' '),
      ...(aliases[entry.type] || []),
      ...(entry.references ?? []).map(({ name }) => name.toLowerCase().replace(/[_-]/g, ' ')),
    ];
    let requested = 0;
    for (const name of new Set(names)) {
      const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const plural = name.endsWith('y')
        ? `${escaped.slice(0, -1)}(?:y|ies)` : `${escaped}(?:s|es)?`;
      const countToken = `(${Object.keys(countWords).join('|')}|[1-9]\\d?)`;
      const descriptors = '(?:(?:small|large|red|green|blue|white|yellow|orange|dc|indicator|separate)\\s+){0,3}';
      const pattern = new RegExp(`\\b(?:${countToken}\\s+${descriptors})?${plural}\\b`, 'gi');
      for (const match of text.matchAll(pattern)) {
        requested = Math.max(requested, countWords[match[1]] || Number(match[1]) || 1);
      }
    }
    // Disjoint LED color groups add up: "five red LEDs and five blue LEDs"
    // names ten parts, while "ten LEDs, five red and five blue" still names ten.
    if (entry.type === 'led') {
      const byColor = new Map();
      const colored = /\b(?:(a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|[1-9]\d?)\s+)?(red|green|blue|white|yellow|orange|amber|cyan|purple|pink)\s+leds?\b/gi;
      for (const match of text.matchAll(colored)) {
        const count = countWords[match[1]] || Number(match[1]) || 1;
        const color = match[2].toLowerCase();
        byColor.set(color, Math.max(byColor.get(color) || 0, count));
      }
      if (byColor.size > 1) {
        requested = Math.max(requested, [...byColor.values()]
          .reduce((sum, count) => sum + count, 0));
      }
    }
    return requested ? [{ type: entry.type, count: requested }] : [];
  });
}

/** A compact electrical-net format for Ollama structured output. */
function circuitNetSchema(catalog) {
  return {
    type: 'object',
    properties: {
      supported: { type: 'boolean' },
      reason: { type: 'string' },
      title: { type: 'string' },
      summary: { type: 'string' },
      checks: { type: 'array', maxItems: 8, items: checkSchema },
      components: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            type: { type: 'string', enum: catalog.map((part) => part.type) },
            params: { type: 'object' },
            nets: { type: 'object', additionalProperties: { type: 'string' } },
          },
          required: ['id', 'type', 'params', 'nets'],
          additionalProperties: false,
        },
      },
    },
    required: ['supported', 'reason', 'title', 'summary', 'components'],
    additionalProperties: false,
  };
}

// Models sometimes give a high-side switch input its own net label instead of
// reusing the DC supply label. Complete only the case where the switch output
// has a forward load path to the single supply return. Ambiguous dangling
// pins still go through the normal repair loop with a precise error.
function completeHighSideSwitchInputs(parts, byNet) {
  const sources = parts.filter((part) =>
    (part.type === 'vsource' || part.type === 'battery') &&
    typeof part.nets?.p === 'string' && typeof part.nets?.n === 'string');
  if (!sources.length) return;
  const positives = new Set(sources.map((part) => part.nets.p));
  const returns = new Set(sources.map((part) => part.nets.n));
  if (positives.size !== 1 || returns.size !== 1) return;
  const supply = [...positives][0];
  const reference = [...returns][0];
  if (supply === reference) return;

  const graph = new Map();
  const link = (from, to) => {
    if (!graph.has(from)) graph.set(from, new Set());
    graph.get(from).add(to);
  };
  for (const part of parts) {
    const a = part.nets?.a;
    const b = part.nets?.b;
    if (!a || !b || a === b) continue;
    if (part.type === 'led') {
      link(a, b);
    } else if (['resistor', 'lamp', 'buzzer', 'dc_motor', 'fuse',
      'ammeter', 'inductor'].includes(part.type)) {
      link(a, b);
      link(b, a);
    }
  }
  // An isolated LED cathode can be completed to the sole return after its
  // supply path is checked below. Treat it as a provisional return here so a
  // switch and cathode with different stray net names can be repaired together.
  const provisionalReturns = new Set(parts.filter((part) =>
    part.type === 'led' &&
    (byNet.get(part.nets?.a)?.length || 0) >= 2 &&
    byNet.get(part.nets?.b)?.length === 1 &&
    byNet.get(part.nets?.b)?.[0]?.componentId === part.id &&
    byNet.get(part.nets?.b)?.[0]?.pin === 'b')
    .map((part) => part.nets.b));
  const reachesReturn = (start) => {
    const seen = new Set([start]);
    const pending = [start];
    while (pending.length) {
      const current = pending.shift();
      if (current === reference || provisionalReturns.has(current)) return true;
      for (const next of graph.get(current) || []) {
        if (next === supply || seen.has(next)) continue;
        seen.add(next);
        pending.push(next);
      }
    }
    return false;
  };

  for (const part of parts) {
    if (part.type !== 'switch' && part.type !== 'pushbutton') continue;
    const a = part.nets?.a;
    const b = part.nets?.b;
    if (!a || !b || a === b) continue;
    for (const [dangling, output, pin] of [[a, b, 'a'], [b, a, 'b']]) {
      const endpoints = byNet.get(dangling);
      if (dangling === supply || dangling === reference ||
          output === supply || output === reference ||
          endpoints?.length !== 1 ||
          endpoints[0].componentId !== part.id || endpoints[0].pin !== pin ||
          (byNet.get(output)?.length || 0) < 2 || !reachesReturn(output)) continue;
      byNet.delete(dangling);
      byNet.get(supply).push(endpoints[0]);
      part.nets[pin] = supply;
      break;
    }
  }
  return { supply, reference };
}

// Complete an isolated LED cathode only when its anode traces back to the
// unique DC supply through a real current limiter. This is a net-label repair,
// not a circuit template: all other model-authored nodes and parts remain.
function completeLedCathodes(parts, byNet, rails) {
  if (!rails) return;
  const { supply, reference } = rails;
  const graph = new Map();
  const link = (a, b, limiter) => {
    if (!graph.has(a)) graph.set(a, []);
    graph.get(a).push({ net: b, limiter });
  };
  for (const part of parts) {
    const a = part.nets?.a;
    const b = part.nets?.b;
    if (!a || !b || a === b) continue;
    const limiter = part.type === 'resistor';
    if (!limiter && !['switch', 'pushbutton', 'fuse', 'ammeter',
      'inductor'].includes(part.type)) continue;
    link(a, b, limiter);
    link(b, a, limiter);
  }
  const reachesLimitedSupply = (start) => {
    const seen = new Set();
    const pending = [{ net: start, limited: false }];
    while (pending.length) {
      const { net, limited } = pending.shift();
      if (net === supply && limited) return true;
      if (net === reference) continue;
      const key = `${net}:${limited}`;
      if (seen.has(key)) continue;
      seen.add(key);
      for (const edge of graph.get(net) || []) {
        pending.push({ net: edge.net, limited: limited || edge.limiter });
      }
    }
    return false;
  };
  for (const part of parts) {
    if (part.type !== 'led') continue;
    const anode = part.nets?.a;
    const cathode = part.nets?.b;
    const endpoints = byNet.get(cathode);
    if (!anode || !cathode || cathode === supply || cathode === reference ||
        (byNet.get(anode)?.length || 0) < 2 ||
        endpoints?.length !== 1 ||
        endpoints[0].componentId !== part.id || endpoints[0].pin !== 'b' ||
        !byNet.has(reference) || !reachesLimitedSupply(anode)) continue;
    byNet.delete(cathode);
    byNet.get(reference).push(endpoints[0]);
    part.nets.b = reference;
  }
}

/** Turn one net label per pin into the editor's pairwise wires. */
function compileCircuitNets(answer, catalog, { maxComponents = 32, maxWires = 96 } = {}) {
  if (!plainObject(answer) || typeof answer.supported !== 'boolean') {
    throw new Error('Return one JSON object with supported, title, summary, and components.');
  }
  if (!answer.supported) return { ...answer, wires: [] };
  if (!Array.isArray(answer.components) || answer.components.length < 1 ||
      answer.components.length > maxComponents) {
    throw new Error(`Use 1–${maxComponents} catalog components.`);
  }
  const definitions = new Map(catalog.map((part) => [part.type, part]));
  const ids = new Set();
  const byNet = new Map();
  const components = [];
  for (const part of answer.components) {
    if (!plainObject(part) || typeof part.id !== 'string' || !ID.test(part.id) ||
        ids.has(part.id)) {
      throw new Error('Every component needs a unique short letter-led ID.');
    }
    ids.add(part.id);
    const definition = definitions.get(part.type);
    if (!definition) throw new Error(`${part.id} uses an unavailable component type.`);
    if (!plainObject(part.params) || !plainObject(part.nets)) {
      throw new Error(`${part.id} needs params and nets objects.`);
    }
    const pins = new Set(definition.pins);
    for (const [pin, net] of Object.entries(part.nets)) {
      if (!pins.has(pin)) {
        throw new Error(`${part.id} has no pin ${pin}; use ${definition.pins.join(', ')}.`);
      }
      if (typeof net !== 'string' || !NET.test(net)) {
        throw new Error(`${part.id}.${pin} needs a short named electrical net.`);
      }
      if (!byNet.has(net)) byNet.set(net, []);
      byNet.get(net).push({ componentId: part.id, pin });
    }
    components.push({ id: part.id, type: part.type, params: part.params });
  }

  // Missing GND was the most common failure in the original wire format. A
  // clearly named ground net uniquely determines this reference component.
  const hasGround = components.some((part) => part.type === 'ground');
  if (!hasGround) {
    const groundNet = [...byNet.keys()].find((name) => /^(?:gnd|ground|0)$/i.test(name));
    if (groundNet && definitions.has('ground') && components.length < maxComponents) {
      let id = 'GND';
      for (let index = 1; ids.has(id); index += 1) id = `GND${index}`;
      components.push({ id, type: 'ground', params: {} });
      byNet.get(groundNet).push({ componentId: id, pin: 'g' });
    }
  }

  const netParts = answer.components.map((part) =>
    ({ ...part, nets: { ...part.nets } }));
  const rails = completeHighSideSwitchInputs(netParts, byNet);
  completeLedCathodes(netParts, byNet, rails);

  const singletonNets = [...byNet].filter(([, endpoints]) => endpoints.length < 2);
  if (singletonNets.length) {
    const describe = ([net, endpoints]) =>
      `Net ${net} has only ${endpoints[0].componentId}.${endpoints[0].pin}`;
    if (singletonNets.length > 1) {
      const details = singletonNets.slice(0, 10).map(describe).join('; ');
      const omitted = singletonNets.length > 10
        ? `; and ${singletonNets.length - 10} more` : '';
      throw new Error(`Unconnected nets (${singletonNets.length}): ${details}${omitted}. Reuse intended net names so every pin joins its circuit.`);
    }
    const [net, endpoints] = singletonNets[0];
    const end = endpoints[0];
    const part = components.find((item) => item.id === end.componentId);
    const hint = ['led', 'diode', 'schottky', 'zener'].includes(part?.type) && end.pin === 'b'
      ? 'A cathode normally joins an existing return net such as GND.'
      : ['vsource', 'battery', 'acsource'].includes(part?.type) && end.pin === 'p'
        ? 'Connect this supply to a load, or remove the unused source if another source already drives the circuit.'
        : 'Reuse an existing intended net name on another pin; do not make a new net for every pin.';
    throw new Error(`${describe([net, endpoints])}. ${hint}`);
  }

  const wires = [];
  for (const [net, endpoints] of byNet) {
    for (let index = 1; index < endpoints.length; index += 1) {
      wires.push({ from: endpoints[0], to: endpoints[index] });
      if (wires.length > maxWires) throw new Error(`Use at most ${maxWires} circuit connections.`);
    }
  }
  return { ...answer, components, wires };
}

/** Retry malformed or internally invalid model drafts with exact error text. */
async function runDraftRepairLoop({ messages, callModel, validateDraft, maxAttempts = 3 }) {
  if (!Array.isArray(messages) || typeof callModel !== 'function' ||
      typeof validateDraft !== 'function' || !Number.isInteger(maxAttempts) ||
      maxAttempts < 1 || maxAttempts > 6) throw new Error('Invalid circuit repair setup.');
  let context = [...messages];
  let lastError;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const raw = await callModel(context, attempt);
    try {
      if (typeof raw !== 'string' || !raw.trim() || raw.length > 60000) {
        throw new Error('The model response is empty or too large.');
      }
      const value = validateDraft(JSON.parse(raw));
      return { value, raw, attempts: attempt + 1 };
    } catch (error) {
      lastError = error;
      if (attempt + 1 === maxAttempts) break;
      context = [...messages,
        { role: 'assistant', content: typeof raw === 'string' ? raw.slice(0, 10000) : '' },
        { role: 'user', content: `Your previous circuit failed this check: ${String(error.message).slice(0, 600)} Fix those issues together. Keep the requested topology and values. Recheck all component pins, net names, source return, ground, and catalog parameter names. Return a complete replacement JSON object.` },
      ];
    }
  }
  throw lastError;
}

module.exports = { circuitNetSchema, compileCircuitNets, runDraftRepairLoop,
  requiredNamedParts };
