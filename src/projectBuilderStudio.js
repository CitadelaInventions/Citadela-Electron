import { projectBuilderPreview } from './projectBuilderPreview.js';
import { builderMemory, builderPriorities, readBuilderFile, buildProjectDraft,
  builderChanges, projectBuilderMemory, checkBuilderConflicts } from './projectBuilderSession.js';
import { builderCatalogHints, builderCommandGuide, builderPrompt, builderReference, builderWorkspaces, projectBuilderCommands } from './projectBuilderCommands.js';
import { fileText } from './documentationSources.js';
import './projectBuilderStudio.css';

const errorText = (error) => String(error.message || error).replace(/^Error invoking remote method '[^']+': Error: /, '');

export function installProjectBuilderStudio({ button, registerGlow, service, getProject, getView, switchView, validate, custom, api, postChat }) {
  const dialog = document.createElement('dialog');
  dialog.id = 'projectBuilderDialog';
  dialog.className = 'scheme-assistant-dialog model-ai-dialog project-builder-dialog';
  dialog.setAttribute('aria-labelledby', 'projectBuilderTitle');
  dialog.innerHTML = `<span class="scheme-ai-aura" aria-hidden="true"></span><span class="scheme-ai-rim" aria-hidden="true"></span>
    <div class="builder-shell scheme-assistant-surface">
      <header><h2 id="projectBuilderTitle">AI Project Builder</h2><div class="builder-actions">
        <button class="pcb-tool" type="button" data-builder="guide" aria-expanded="false" aria-controls="builderCommandGuide">Command guide</button>
        <button class="pcb-tool" type="button" data-builder="close">Back to workbench</button></div></header>
      <form class="builder-form">
        <label class="builder-goal"><span>Project goal or revision</span><textarea name="goal" rows="3" maxlength="4000" required placeholder="Describe what you want to build and what it should do."></textarea></label>
        <div class="builder-controls">
          <label>Priority <select name="priority">${Object.entries(builderPriorities).map(([id, name]) => `<option value="${id}">${name}</option>`).join('')}</select></label>
          <label><input name="refine" type="checkbox" checked> Review and refine</label>
          <button type="submit" class="pcb-tool pcb-route-tool" disabled>Start building</button>
          <button type="button" class="pcb-tool" data-builder="stop" disabled>Stop</button>
        </div>
      </form>
      <p class="builder-status" role="status"></p>
      <div class="builder-body">
        <section class="builder-progress" aria-label="Project Builder progress"><h3>Progress</h3><ol></ol></section>
        <section class="builder-review" aria-label="Project Builder preview">
          <div class="builder-preview-bar"><label>Preview <select name="preview" aria-label="Preview workspace" disabled><option>Waiting for draft</option></select></label>
            <button type="button" class="pcb-tool" data-builder="view" disabled>Open workspace</button></div>
          <div class="builder-preview"></div><div class="builder-detail"></div>
        </section>
        <section class="builder-guide" id="builderCommandGuide" aria-label="Workbench command guide" hidden>
          <div class="builder-actions builder-guide-filters"><label>Workspace <select name="commands"></select></label>
            <label hidden>Feature <select name="feature"></select></label></div>
          <p class="builder-guide-note"></p>
          <table><thead><tr><th scope="col">Command</th><th scope="col">Inputs and behavior</th><th scope="col">Example</th></tr></thead><tbody></tbody></table>
        </section>
      </div>
      <footer class="builder-footer">
        <details class="builder-files" hidden><summary></summary><ul></ul></details>
        <div class="builder-actions"><button type="button" class="pcb-tool pcb-route-tool" data-builder="apply" disabled>Apply draft</button>
          <button type="button" class="pcb-tool" data-builder="undo" disabled>Undo applied draft</button>
          <button type="button" class="pcb-tool" data-builder="discard" disabled>Discard</button></div>
      </footer>
    </div>`;
  document.body.append(dialog);
  registerGlow(dialog, () => dialog.open && dialog.getAttribute('aria-busy') === 'true');
  const find = (selector) => dialog.querySelector(selector);
  const form = find('form'), launch = find('button[type=submit]'), field = (name) => find('[name=' + name + ']');
  const action = (name) => find('[data-builder=' + name + ']'), status = find('.builder-status'), log = find('ol');
  const fileList = find('.builder-files'), viewField = field('preview');
  const preview = projectBuilderPreview(find('.builder-preview'), find('.builder-detail'));
  const appliedDrafts = new WeakMap();
  let model, running, draft, selected, projectKey;

  const commandWorkspace = field('commands'), commandFeature = field('feature');
  for (const { workspace } of builderCommandGuide()) commandWorkspace.add(new Option(builderWorkspaces[workspace], workspace));
  commandFeature.add(new Option('All commands', ''));
  for (const kind of builderCommandGuide({ workspace: 'engineering' }).featureKinds) commandFeature.add(new Option(kind, kind));
  commandWorkspace.value = 'schematic';
  function showCommands() {
    const guide = builderCommandGuide({ workspace: commandWorkspace.value });
    commandFeature.closest('label').hidden = !guide.featureKinds;
    const feature = guide.featureKinds && commandFeature.value ? builderCommandGuide({ feature: commandFeature.value }) : null;
    find('.builder-guide-note').textContent = guide.note ?? '';
    const rows = feature ? [{ action: feature.kind, usage: feature.usage, example: feature.inputs }] : guide.commands;
    find('.builder-guide tbody').replaceChildren(...rows.map(({ action, usage, example }) => {
      const row = document.createElement('tr');
      row.insertCell().textContent = action;
      row.insertCell().textContent = usage;
      const code = document.createElement('code');
      code.textContent = JSON.stringify(example);
      row.insertCell().append(code);
      return row;
    }));
  }
  commandWorkspace.addEventListener('change', showCommands);
  commandFeature.addEventListener('change', showCommands);
  action('guide').addEventListener('click', () => {
    const panel = find('.builder-guide'), open = panel.hidden;
    if (open && getView() === 'engineering') commandWorkspace.value = 'engineering';
    panel.hidden = !open;
    action('guide').setAttribute('aria-expanded', String(open));
    if (open) { showCommands(); commandWorkspace.focus(); }
  });

  function showStatus(message) { status.textContent = message; }
  service.progress?.(({ phase, characters }) => {
    if (!running || running.signal.aborted) return;
    showStatus(phase === 'writing' ? 'Writing the next workbench command · ' + characters + ' characters' : 'Waiting for the local model…');
  });
  function changed() { return draft ? builderChanges(draft.original, draft.files) : {}; }
  function buttons() {
    const active = Boolean(running), paths = Object.keys(changed());
    dialog.setAttribute('aria-busy', String(active));
    launch.disabled = !model || active;
    launch.textContent = paths.length ? 'Revise draft' : 'Start building';
    action('stop').disabled = !active;
    action('apply').disabled = active || !paths.length;
    action('undo').disabled = active || Boolean(paths.length) || !projectKey || !appliedDrafts.has(projectKey);
    action('discard').disabled = active || !draft || (!paths.length && !draft.chat.length);
    fileList.hidden = !paths.length;
    fileList.querySelector('summary').textContent = paths.length + (paths.length === 1 ? ' changed file' : ' changed files');
    fileList.querySelector('ul').replaceChildren(...paths.map((path) => {
      const item = document.createElement('li');
      item.textContent = (draft.original[path] && fileText(draft.original[path]) !== 'null' ? 'Updated · ' : 'Added · ') + path;
      return item;
    }));
  }
  function showPreview(view) {
    selected = view;
    const entry = draft?.views.get(view);
    action('view').disabled = !entry;
    if (!entry || !dialog.open) return;
    try { preview.show(view, draft.files, draft.original, entry); }
    catch (error) { showStatus('Preview could not be displayed. ' + errorText(error)); }
    if (view === 'chat') for (const [index, chat] of draft.chat.entries()) {
      const group = document.createElement('section'), label = document.createElement('p'), post = document.createElement('button');
      label.textContent = '#' + chat.room + ' · ' + chat.message;
      post.textContent = 'Post to room'; post.className = 'pcb-tool'; post.type = 'button'; post.disabled = chat.posted || Boolean(running);
      post.addEventListener('click', async () => {
        post.disabled = true;
        try {
          await postChat(chat.room, 'AI Project Builder: ' + chat.message);
          if (draft?.chat[index] === chat) chat.posted = true;
          post.textContent = 'Posted';
        } catch (error) { post.disabled = false; showStatus(errorText(error)); }
      });
      group.append(label, post); find('.builder-preview').append(group);
    }
  }
  function record(entry) {
    const row = document.createElement('li');
    if (entry.view) {
      const target = document.createElement('button');
      target.type = 'button'; target.textContent = entry.label;
      target.addEventListener('click', () => { viewField.value = entry.view; showPreview(entry.view); });
      row.append(target);
      if (!draft.views.has(entry.view)) {
        if (viewField.disabled) viewField.replaceChildren();
        viewField.add(new Option(builderWorkspaces[entry.view] || entry.view, entry.view));
      }
      viewField.disabled = false; draft.views.set(entry.view, entry);
      viewField.value = entry.view; showPreview(entry.view);
    } else row.textContent = entry.label;
    log.append(row);
    if (log.children.length > 100) log.firstElementChild.remove();
    log.scrollTop = log.scrollHeight;
    if (entry.checked) draft.checks.push(entry);
    buttons();
  }
  function clearDraft() {
    draft = undefined; selected = undefined;
    preview.clear(); log.replaceChildren(); viewField.replaceChildren(new Option('Waiting for draft'));
    viewField.disabled = action('view').disabled = true;
    buttons();
  }
  button.addEventListener('click', async () => {
    const key = getProject().identity();
    if (projectKey !== key) {
      if (running) { showStatus('Stop the previous project’s draft before starting another.'); }
      else { projectKey = key; clearDraft(); field('goal').value = ''; }
    }
    if (!dialog.open) dialog.showModal();
    if (selected) showPreview(selected);
    if (model || running) return;
    showStatus('Checking the local Ollama model…');
    try { model = await service.model(); showStatus('Local Project Builder model is ready.'); }
    catch (error) { showStatus(errorText(error)); }
    buttons();
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const goal = field('goal').value.trim(), priority = field('priority').value, project = getProject();
    if (!goal || !model || running) return;
    if (project.identity() !== projectKey) { projectKey = project.identity(); clearDraft(); }
    const controller = new AbortController();
    const { signal } = controller;
    const original = project.contents();
    draft ??= { original, files: { ...original }, chat: [], views: new Map(), checks: [], dependencies: new Set(), summary: '' };
    const job = draft;
    job.goal = goal; job.priority = priority;
    running = controller; buttons();
    record({ label: 'Goal · ' + goal.slice(0, 340) });
    const history = readBuilderFile(job.files, builderMemory, []);
    const execute = projectBuilderCommands({ files: job.files, custom: custom(), validate, api, signal, pendingChat: job.chat, progress: record });
    try {
      const reference = builderReference(goal, job.files);
      let verified, referenceError;
      if (reference) {
        const { action: command, ...parameters } = reference;
        showStatus('Building and testing the matching reference design…');
        try {
          const result = await execute(command, parameters);
          record(result);
          verified = result;
        } catch (error) {
          signal.throwIfAborted();
          referenceError = 'Reference check needs attention. ' + errorText(error);
          record({ label: referenceError });
        }
      }
      job.summary = await buildProjectDraft({ goal, priority, original: job.original, files: job.files, prompt: builderPrompt, signal,
        verified, referenceError,
        checks: job.checks, refine: field('refine').checked,
        context: () => ({ activeWorkspace: getView(), files: Object.keys(job.files).slice(0, 60), catalogExamples: builderCatalogHints(goal), memory: Array.isArray(history) ? history.slice(-2)
          .map(({ goal, summary }) => ({ goal: String(goal).slice(0, 360), summary: String(summary).slice(0, 360) })) : [],
          previousDraft: job.summary.slice(0, 800) }),
        step: async (messages) => {
          if (project.identity() !== projectKey) throw new Error('The active project changed while the builder was running.');
          showStatus('Building on this computer…');
          return service.step(messages);
        },
        execute: async (command, params) => {
          if (project.identity() !== projectKey) throw new Error('The active project changed while the builder was running.');
          showStatus('Running ' + command.replaceAll('_', ' ') + '…');
          const result = await execute(command, params);
          if (result.paths?.length && ['pcb', 'assembly', 'cnc_design', 'enclosure', 'fan_speed'].includes(command)) {
            for (const path of ['circuits/schematic.json', 'pcb/board.json']) job.dependencies.add(path);
          }
          if (result.paths?.length && ['assembly', 'assembly_check', 'fan_assembly', 'fan_airflow'].includes(command)) {
            for (const path of ['modeling/solids.json', 'engineering/model.cieng', 'mechanical/gear-train.json', 'ide/Sketch.ino', 'ide/settings.json']) job.dependencies.add(path);
            job.dependencies.add('circuits/schematic.json');
            if (command === 'fan_airflow') job.dependencies.add('assembly/machine.json');
          }
          if (result.paths?.length && command === 'scenario') job.dependencies.add('modeling/solids.json');
          if (result.paths?.length && command === 'engineering_import') job.dependencies.add(params.path);
          if (result.paths?.length && command === 'engineering_export') job.dependencies.add('engineering/model.cieng');
          return result;
        },
        update: record,
      });
      showStatus(job.summary); record({ label: job.summary });
    } catch (error) { showStatus(signal.aborted ? 'Stopped. Completed draft changes are available for review.' : errorText(error)); }
    finally { running = undefined; buttons(); if (selected === 'chat') showPreview(selected); }
  });
  action('stop').addEventListener('click', () => {
    if (!running) return;
    running.abort(); showStatus('Stopping the active request…');
    void service.stop().catch(() => {});
  });
  action('apply').addEventListener('click', () => {
    if (!draft || running) return;
    try {
      const project = getProject(), updates = changed(), paths = Object.keys(updates);
      if (project.identity() !== projectKey) throw new Error('The active project changed. This draft belongs to the previous project.');
      const current = project.contents(), affected = [...paths, builderMemory];
      checkBuilderConflicts(draft.original, current, [...new Set([...affected, ...draft.dependencies])]);
      updates[builderMemory] = projectBuilderMemory(draft.files, draft.goal, draft.priority, draft.summary, paths, draft.checks);
      project.applyWorkflow(updates);
      appliedDrafts.set(projectKey, { affected, after: project.contents(),
        undo: Object.fromEntries(affected.map((path) => [path, current[path] ?? null])) });
      const unposted = draft.chat.filter((entry) => !entry.posted);
      clearDraft();
      if (unposted.length) {
        const now = project.contents();
        draft = { original: now, files: { ...now }, chat: unposted, views: new Map(), checks: [], dependencies: new Set(), summary: '' };
        record({ view: 'chat', label: 'Room messages awaiting review.' });
      }
      showStatus('Applied ' + paths.length + (paths.length === 1 ? ' project file.' : ' project files.'));
    } catch (error) { showStatus(errorText(error)); }
  });
  action('undo').addEventListener('click', () => {
    const project = getProject(), identity = project.identity(), applied = appliedDrafts.get(identity);
    if (!applied || identity !== projectKey || running || Object.keys(changed()).length) return;
    try {
      checkBuilderConflicts(applied.after, project.contents(), applied.affected);
      project.applyWorkflow(applied.undo);
      appliedDrafts.delete(identity);
      const chat = draft?.chat ?? [];
      clearDraft();
      if (chat.length) {
        const now = project.contents();
        draft = { original: now, files: { ...now }, chat, views: new Map(), checks: [], dependencies: new Set(), summary: '' };
        record({ view: 'chat', label: 'Room messages awaiting review.' });
      }
      showStatus('Undid the applied draft.');
    } catch (error) { showStatus(errorText(error)); }
  });
  action('discard').addEventListener('click', () => { clearDraft(); showStatus('Draft discarded.'); });
  action('close').addEventListener('click', () => dialog.close());
  action('view').addEventListener('click', () => { if (selected) { dialog.close(); switchView(selected); } });
  viewField.addEventListener('change', () => showPreview(viewField.value));
  dialog.addEventListener('close', () => preview.clear());
}
