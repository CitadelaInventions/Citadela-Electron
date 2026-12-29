export const autosaveSetting = 'citadela-autosave-minutes';
export const autosaveMinutes = (value) => Number.isFinite(Number(value)) && Number(value) >= .1 && Number(value) <= 60 ? Number(value) : 2;
function equal(previous, next) {
  if (!previous) return false;
  const paths = Object.keys(next);
  return paths.length === Object.keys(previous).length && paths.every((name) => previous[name] === next[name]);
}
const message = (error) => error.message.replace(/^Error invoking remote method .*?: Error: /, '');

export function projectAutosave({ api, getTitle, contents, build, report }) {
  let id, last, timer, pending, interval = 2, generation = 0;
  try { interval = autosaveMinutes(localStorage.getItem(autosaveSetting)); } catch {}
  function arm() {
    clearInterval(timer);
    if (api?.draftWrite && id) timer = setInterval(() => { void flush().catch((error) => report(message(error))); }, interval * 60000);
  }
  async function flush() {
    if (!api?.draftWrite || !id) return;
    await pending?.catch(() => {});
    const active = id, revision = generation, snapshot = contents(), title = getTitle();
    if (!active || equal(last, snapshot)) return;
    const job = api.draftWrite(active, title, build(title, snapshot));
    pending = job;
    try { await job; if (generation === revision) last = snapshot; }
    finally { if (pending === job) pending = undefined; }
  }
  function begin({ draftId, create } = {}) {
    ++generation;
    id = draftId || crypto.randomUUID();
    last = create ? undefined : contents();
    api?.draftActive?.(true);
    arm();
    if (create) void flush().catch((error) => report(message(error)));
  }
  async function saved(snapshot) {
    const active = id;
    last = snapshot;
    await pending?.catch(() => {});
    if (active && id === active) {
      last = snapshot;
      await api?.draftForget?.(id);
    }
  }
  api?.onDraftFlush?.((token) => {
    void flush().catch((error) => report(message(error))).finally(() => api.draftFlush(token));
  });
  return { begin, flush, saved, interval(value) { interval = autosaveMinutes(value); arm(); } };
}
