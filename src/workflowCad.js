let worker, sequence = 0;
const pending = new Map();
function reset(error) {
  worker?.terminate(); worker = undefined;
  for (const ticket of pending.values()) { clearTimeout(ticket.timeout); ticket.reject(error); }
  pending.clear();
}
export function runLocalCad(model, action) {
  if (pending.size >= 5) throw new Error('Wait for the current Engineering operations.');
  if (!worker) {
    worker = new Worker(new URL('./workflowCadWorker.js', import.meta.url), { type: 'module' });
    worker.onerror = (error) => reset(new Error(error.message || 'The browser CAD kernel stopped.'));
    worker.onmessage = ({ data: { id, result, error } }) => {
      const ticket = pending.get(id);
      if (!ticket) return;
      clearTimeout(ticket.timeout); pending.delete(id);
      if (error) ticket.reject(new Error(error)); else ticket.resolve(result);
    };
  }
  const id = ++sequence;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject, timeout: setTimeout(() => reset(new Error('The browser CAD kernel timed out.')), 90_000) });
    worker.postMessage({ id, model, action });
  });
}
