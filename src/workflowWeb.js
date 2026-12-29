export const workflowGuest = globalThis.location?.protocol === 'http:' && location.pathname === '/workbench/';

export async function workflowRequest(route, body) {
  const response = await fetch('/api/' + route, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    signal: AbortSignal.timeout(route === 'sync' ? 45_000 : 355_000),
  });
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error), { status: response.status });
  return result;
}

const kinds = {
  models: '', plan: 'circuit', planCompact: 'circuit', planGroups: 'circuit', planEdit: 'circuit',
  design: 'circuit', firmware: 'circuit', generate: 'circuit', shapeProgram: 'shape',
  cancelShape: 'shape', documentation: 'documentation', draft: 'sketch',
};
const grants = new Map(), activity = new Set(), shapes = new Set();
export async function authorizeWorkflowAI(kind, prompt) {
  if (!workflowGuest) return;
  const { grant } = await workflowRequest('approve', { kind, prompt });
  grants.set(kind, grant);
}
const call = (method, ...args) => workflowRequest('service', { method, args, grant: grants.get(kinds[method]) });
const watch = (listeners) => (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
export function workflowActivity(events) {
  for (const { type, entry } of events ?? []) for (const listener of type === 'shape' ? shapes : activity) listener(entry);
}
if (workflowGuest) {
  // HTTP LAN pages can use getRandomValues, while randomUUID is restricted to secure contexts.
  if (!crypto.randomUUID) Object.defineProperty(crypto, 'randomUUID', { configurable: true, value() {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = bytes[6] & 15 | 64; bytes[8] = bytes[8] & 63 | 128;
    const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  } });
  window.localAI = { ...Object.fromEntries(Object.keys(kinds).filter((key) => !['draft', 'documentation'].includes(key))
    .map((key) => [key, (...args) => call(key, ...args)])), onActivity: watch(activity), onShapeProgress: watch(shapes) };
  window.documentationAI = (input) => call('documentation', input);
  window.citadelaIde = { draft: (input) => call('draft', input), onSerial() {}, onEsp() {},
    async command(name) {
      if (['ports', 'libraries', 'boards', 'library-search'].includes(name)) return [];
      throw new Error('Board deployment and toolchain commands are available in the Windows app.');
    } };
  let cad;
  window.engineeringCAD = { async run(model, action) {
    cad ??= import('./workflowCad.js');
    return (await cad).runLocalCad(model, action);
  } };
}
