import { compileMacroBlocks, createMacroBlockEditor } from './cncMacroBlocks.js';

export function createCncMacros(command) {
  const field = (name) => document.getElementById(`cncMacro${name}`);
  const picker = field('Picker');
  const library = field('Library');
  const form = field('Editor');
  const editorStatus = field('EditorStatus');
  const error = field('Error');
  const storage = 'citadela-cnc-macros';
  let macros = [];
  try {
    const stored = JSON.parse(localStorage.getItem(storage) || '[]');
    if (Array.isArray(stored)) macros = stored.filter((entry) => typeof entry?.id === 'string' &&
      typeof entry.name === 'string' && typeof entry.code === 'string');
  } catch { /* start with an empty library */ }
  let live;
  let locked = false;
  let starting = false;
  let runningName = '';
  let mode = 'Text';
  const blocks = createMacroBlockEditor(field('Blocks'), field('Generated'), (message) => { editorStatus.textContent = message; });

  function chooseMode(next) {
    mode = next;
    for (const kind of ['Text', 'Block']) {
      field(`${kind}Tab`).setAttribute('aria-selected', String(kind === next));
      field(`${kind}Panel`).hidden = kind !== next;
    }
    if (mode === 'Block' && blocks.blocks().length) blocks.convert();
    else editorStatus.textContent = '';
  }
  for (const kind of ['Text', 'Block']) field(`${kind}Tab`).addEventListener('click', () => chooseMode(kind));
  field('Convert').addEventListener('click', () => {
    const code = blocks.convert();
    if (!code) return;
    form.elements.code.value = code;
    editorStatus.textContent = 'G-code generated. Save to keep the editable blocks, or open G-code to edit it as text.';
  });

  function paint(state, unavailable) {
    live = state;
    locked = unavailable;
    const macro = macros.find(({ id }) => id === picker.value);
    field('Preview').textContent = macro?.code ?? 'Create a macro in Options → Macro Editing.';
    field('Run').disabled = !macro || unavailable || starting || !state?.connected || state.busy || state.state !== 'Idle' ||
      state.workSystem !== 'G54' || !state.work || state.positionUnverified || !state.homed;
    const job = state?.job;
    const ownJob = job?.key?.startsWith('macro-');
    const description = { streaming: 'Running', pausing: 'Requesting feed hold', paused: 'Paused', step: 'Waiting for next step',
      stopping: 'Stopping', resetting: 'Resetting controller', complete: 'Complete', stopped: 'Stopped', failed: 'Failed' };
    field('Status').textContent = ownJob ? `${runningName || 'Macro'} · ${description[job.phase]}${job.message ? ` · ${job.message}` : ''}`
      : state?.connected && !state.homed ? 'Home the machine before running a macro.' : '';
  }
  function select(id) {
    const item = macros.find((macro) => macro.id === id);
    library.value = item?.id ?? '';
    form.elements.name.value = item?.name ?? '';
    form.elements.code.value = item?.code ?? '';
    let stack = [];
    if (Array.isArray(item?.blocks)) {
      try { compileMacroBlocks(item.blocks); stack = item.blocks; } catch { /* recover the saved G-code */ }
    }
    blocks.load(stack);
    chooseMode(stack.length ? 'Block' : 'Text');
    field('Delete').disabled = !item;
    editorStatus.textContent = '';
  }
  function refresh(id = '') {
    const selected = id || picker.value || macros[0]?.id;
    library.replaceChildren(new Option('New macro', ''), ...macros.map((macro) => new Option(macro.name, macro.id)));
    picker.replaceChildren(...macros.map((macro) => new Option(macro.name, macro.id)));
    if (selected) picker.value = selected;
    select(id);
    paint(live, locked);
  }
  function persist(next) {
    try { localStorage.setItem(storage, JSON.stringify(next)); }
    catch { editorStatus.textContent = 'The macro library could not be saved.'; return false; }
    macros = next;
    return true;
  }
  picker.addEventListener('change', () => paint(live, locked));
  library.addEventListener('change', () => select(library.value));
  field('New').addEventListener('click', () => { select(''); form.elements.name.focus(); });
  field('Delete').addEventListener('click', () => {
    const item = macros.find(({ id }) => id === library.value);
    if (!item || !window.confirm(`Delete the macro “${item.name}”?`)) return;
    if (persist(macros.filter(({ id }) => id !== item.id))) {
      refresh(macros[0]?.id);
      editorStatus.textContent = 'Macro deleted.';
    }
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const name = form.elements.name.value.trim();
    const code = mode === 'Block' ? blocks.convert() : form.elements.code.value.trim();
    if (mode === 'Block' && !code) return;
    if (!name || !code) { editorStatus.textContent = 'Enter a macro name and its G-code.'; return; }
    const id = library.value || crypto.randomUUID();
    const macro = { id, name, code, ...(mode === 'Block' ? { blocks: blocks.blocks() } : {}) };
    const next = library.value ? macros.map((item) => item.id === id ? macro : item) : [...macros, macro];
    if (persist(next)) {
      refresh(id);
      editorStatus.textContent = 'Macro saved.';
    }
  });
  field('Edit').addEventListener('click', () => {
    select(picker.value);
    document.getElementById('workspaceMacroTab').click();
    document.getElementById('workspaceOptions').showModal();
  });
  field('Run').addEventListener('click', async () => {
    const macro = macros.find(({ id }) => id === picker.value);
    if (field('Run').disabled || !macro || !window.confirm(`Run “${macro.name}” on the connected CNC? Review the displayed G-code before continuing.`)) return;
    const start = live.work;
    starting = true;
    runningName = macro.name;
    error.textContent = '';
    paint(live, locked);
    try { await command('start-macro', { start, key: `macro-${macro.id}`, text: macro.code }); }
    catch (failure) { error.textContent = failure.message.replace(/^Error invoking remote method .*?: Error: /, ''); }
    finally { starting = false; paint(live, locked); }
  });
  refresh();
  return { paint, blockPrograms: () => macros.filter((macro) => Array.isArray(macro.blocks)).slice(0, 50).map((macro) => ({
    id: `block-${macro.id}`, name: macro.name, kind: 'macro', stages: [{ name: macro.name, text: macro.code }],
  })) };
}
