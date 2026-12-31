import { reportFileError, saveCitadelaBlob } from './fileManager.js';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { createProjectPreviews } from './projectPreviews.js';
import { projectAutosave } from './projectAutosave.js';

export const MAX_PROJECT = 64 * 1024 ** 2;
const manifestName = 'citadela.json';
const validPath = (name) => typeof name === 'string' && name.length <= 180 &&
  /^[\p{L}\p{N} ._()@+/-]+$/u.test(name) &&
  name.split('/').every((part) => part && !['.', '..', '__proto__', 'constructor', 'prototype'].includes(part));

export function writeProject(title, files) {
  const paths = Object.keys(files);
  if (!paths.length || paths.length > 200 || paths.some((name) => !validPath(name) || name === manifestName)) {
    throw new Error('Invalid project file paths.');
  }
  const manifest = { format: 'Citadela Electron Project', version: 1, title: String(title || 'Untitled').slice(0, 100), files: paths };
  const manifestBytes = strToU8(JSON.stringify(manifest, null, 2));
  const encoded = Object.entries(files).map(([name, value]) => [name, typeof value === 'string' ? strToU8(value) : value]);
  if (encoded.reduce((size, [, bytes]) => size + bytes.length, manifestBytes.length) > MAX_PROJECT) throw new Error('Project exceeds 64 MB.');
  return zipSync(Object.fromEntries([[manifestName, manifestBytes], ...encoded]), { level: 4 });
}

export function readProject(bytes) {
  if (!bytes?.length || bytes.length > MAX_PROJECT) throw new Error('Project exceeds 64 MB.');
  const names = new Set();
  let total = 0;
  const entries = unzipSync(bytes, { filter(entry) {
    total += entry.originalSize;
    if (!validPath(entry.name) || names.has(entry.name) || names.size >= 201 || total > MAX_PROJECT) {
      throw new Error('Project contains invalid paths, duplicate names or oversized files.');
    }
    names.add(entry.name);
    return true;
  } });
  if (!entries[manifestName]) throw new Error('This archive is missing the Citadela project manifest.');
  const manifest = JSON.parse(strFromU8(entries[manifestName]));
  if (manifest.format !== 'Citadela Electron Project' || manifest.version !== 1 || !Array.isArray(manifest.files) ||
      manifest.files.includes(manifestName) || manifest.files.length !== new Set(manifest.files).size ||
      manifest.files.length !== names.size - 1 || manifest.files.some((name) => !names.has(name))) {
    throw new Error('The CI2E project manifest is invalid.');
  }
  return { title: String(manifest.title || 'Untitled').slice(0, 100), files: Object.fromEntries(manifest.files.map((name) => [name, entries[name]])) };
}

export function downloadFile(name, bytes) {
  void saveCitadelaBlob(name, new Blob([bytes])).catch(reportFileError);
}

export function createProjectStudio(panel, { capture, restore, title, accounts, preview, openWorkspace, sendToDocument, beforeReplace }) {
  const access = panel.querySelector('#projectAccessActions');
  panel.classList.add('project-summary-studio');
  panel.innerHTML = `<main class="project-area"><h2>Project files</h2>
    <div class="studio-actions"><button class="pcb-tool" data-project="open">Open CI2E</button><button class="pcb-tool" data-project="save">Save CI2E</button>
    <button class="pcb-tool" data-project="attach">Add files</button></div><input type="file" id="projectAttachments" multiple hidden>
    <input type="file" id="projectArchive" accept=".ci2e" hidden><ul class="project-files"></ul></main>
    <section class="project-summary"><h2>Workspace preview</h2><div class="project-preview-scroll" aria-label="Project preview stack"></div></section>
    <aside class="studio-tools"><h2>Collaboration</h2>
    <div class="project-account"><span data-project-account>Sign in to share projects</span><button class="pcb-tool" data-project="accounts">Accounts</button></div>
    <div class="studio-fields"><label>Project code <input name="code" maxlength="24" autocomplete="off"></label></div>
    <div class="studio-actions"><button class="pcb-tool" data-project="create">Share new project</button>
    <button class="pcb-tool" data-project="join">Join project</button>
    <button class="pcb-tool" data-project="pull">Pull revision</button>
    <button class="pcb-tool" data-project="push">Push revision</button></div><output class="studio-readout" aria-live="polite"></output></aside>`;
  if (access) panel.querySelector('.project-area > .studio-actions').after(access);
  const field = (name) => panel.querySelector(`[name="${name}"]`);
  const list = panel.querySelector('ul'), output = panel.querySelector('output');
  let files = Object.create(null), room, busy = false;
  let projectIdentity = {};
  const contents = () => ({ ...files, ...capture() });
  const build = () => writeProject(title(), contents());
  const api = window.citadelaProjects;
  const draft = projectAutosave({ api, getTitle: title, contents, build: writeProject,
    report: (error) => { output.textContent = 'Autosave · ' + error; } });
  const previews = createProjectPreviews(panel.querySelector('.project-preview-scroll'), preview, openWorkspace, sendToDocument);
  function show() {
    const currentFiles = contents();
    const paths = Object.entries(currentFiles).sort(([a], [b]) => a.localeCompare(b));
    const folders = new Map([['', list]]);
    list.replaceChildren();
    for (const [name, value] of paths) {
      const parts = name.split('/'), leaf = parts.pop();
      let directory = '', parent = list;
      for (const part of parts) {
        directory += `/${part}`;
        if (!folders.has(directory)) {
          const item = document.createElement('li'), branch = document.createElement('details');
          const summary = document.createElement('summary'), children = document.createElement('ul');
          summary.textContent = part; branch.open = true; children.className = 'project-files';
          branch.append(summary, children); item.append(branch); parent.append(item);
          folders.set(directory, children);
        }
        parent = folders.get(directory);
      }
      const row = document.createElement('li'), button = document.createElement('button');
      button.className = 'pcb-tool'; button.textContent = leaf; button.setAttribute('aria-label', name);
      button.addEventListener('click', () => downloadFile(leaf, value));
      button.addEventListener('contextmenu', (event) => { event.preventDefault(); void previews.jump(name); });
      button.addEventListener('keydown', (event) => {
        if (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10') { event.preventDefault(); void previews.jump(name); }
      });
      row.append(button);
      if (Object.hasOwn(files, name)) {
        const remove = document.createElement('button');
        remove.className = 'pcb-tool'; remove.textContent = 'Remove'; remove.setAttribute('aria-label', `Remove ${name}`);
        remove.addEventListener('click', () => { delete files[name]; show(); });
        row.append(' ', remove);
      }
      parent.append(row);
    }
    previews.show(currentFiles);
  }
  function load(bytes, options) {
    const project = readProject(bytes);
    const managed = restore(project);
    files = Object.assign(Object.create(null), Object.fromEntries(Object.entries(project.files).filter(([name]) => !managed.includes(name))));
    projectIdentity = {};
    draft.begin(options);
    show();
  }
  function loadWorkflow(entries) {
    const filesReady = Object.fromEntries(Object.entries(entries).filter(([, value]) => value !== null)
      .map(([name, value]) => [name, typeof value === 'string' ? strToU8(value) : value]));
    load(writeProject('Shared Citadela project', filesReady));
  }
  function applyWorkflow(updates) {
    const changed = Object.keys(updates);
    const complete = { ...contents(), ...updates };
    const incoming = Object.fromEntries(Object.entries(complete).filter(([, value]) => value !== null)
      .map(([name, value]) => [name, typeof value === 'string' ? strToU8(value) : value]));
    const managed = restore({ title: title(), files: incoming }, new Set(changed));
    for (const [name, value] of Object.entries(updates)) {
      if (managed.includes(name)) continue;
      if (value === null) delete files[name]; else files[name] = value;
    }
    if (!panel.hidden) show();
    return changed;
  }
  async function addSourceFiles(folder, selected) {
    const staged = { ...files };
    for (const file of selected) {
      const path = `${folder}/${file.name.replace(/[^\p{L}\p{N} ._()@+-]/gu, '_')}`;
      if (!validPath(path) || file.size > MAX_PROJECT) throw new Error('An attachment is too large or has an invalid filename.');
      staged[path] = new Uint8Array(await file.arrayBuffer());
    }
    writeProject(title(), { ...staged, ...capture() });
    files = staged;
    if (!panel.hidden) show();
  }
  async function task(run) {
    if (busy) return;
    busy = true;
    try { await run(); } catch (error) { output.textContent = error.message.replace(/^Error invoking remote method .*?: Error: /, ''); }
    finally { busy = false; }
  }
  const request = (action, data = {}) => accounts.request(action, data);
  let current = accounts.getSession();
  function showAccount(session) {
    if (session !== current) { room = null; current = session; }
    panel.querySelector('[data-project-account]').textContent = session ? `Signed in as ${session.account}` : 'Sign in to share projects';
  }
  accounts.onChange(showAccount);
  showAccount(current);
  panel.addEventListener('click', (event) => {
    const action = event.target.dataset.project;
    if (!action) return;
    void task(async () => {
      if (action === 'accounts') { accounts.open(); return; }
      if (action === 'attach') { panel.querySelector('#projectAttachments').click(); return; }
      if (action === 'save') {
        const name = `${title().replace(/[<>:"/\\|?*\p{Cc}]/gu, '_').slice(0, 80) || 'Citadela Project'}.CI2E`;
        const snapshot = contents(), bytes = writeProject(title(), snapshot);
        if (api) { const result = await api.save(name, bytes); if (result.canceled) return; await draft.saved(snapshot); }
        else downloadFile(name, bytes);
        output.textContent = `Saved ${name}.`; return;
      }
      if (action === 'open') {
        if (!api) { panel.querySelector('#projectArchive').click(); return; }
        const result = await api.open();
        if (result.canceled) return;
        await beforeReplace?.();
        await draft.flush(); load(new Uint8Array(result.bytes), result); room = null; field('code').value = '';
        output.textContent = 'Opened local project.'; return;
      }
      if (!accounts.getSession()) throw new Error('Sign in from Accounts to use shared projects.');
      if (action === 'create') {
        room = await request('create', { title: title(), bytes: build() });
        field('code').value = room.code;
      } else if (action === 'join' || action === 'pull') {
        const code = field('code').value.trim();
        if (action === 'pull' && (!room || room.code !== code)) throw new Error('Join the project before pulling.');
        const result = await request(action, { code });
        if (action === 'join' || result.revision !== room.revision) {
          if (!window.confirm('Replace the current workspace with this project revision? Save a CI2E copy first to keep local work.')) return;
          await beforeReplace?.();
          await draft.flush(); load(new Uint8Array(result.bytes));
        }
        room = { code: result.code, revision: result.revision };
      } else if (action === 'push') {
        if (!room || room.code !== field('code').value.trim()) throw new Error('Join a project before pushing changes.');
        room = await request('push', { code: room.code, revision: room.revision, bytes: build() });
      }
      if (room) output.textContent = `Project ${room.code} · revision ${room.revision}. Share the code with collaborators.`;
    });
  });
  panel.querySelector('#projectArchive').addEventListener('change', (event) => {
    const file = event.target.files[0]; event.target.value = '';
    if (file) void task(async () => {
      if (file.size > MAX_PROJECT) throw new Error('Project exceeds 64 MB.');
      await beforeReplace?.();
      await draft.flush(); load(new Uint8Array(await file.arrayBuffer())); room = null; field('code').value = '';
    });
  });
  panel.querySelector('#projectAttachments').addEventListener('change', (event) => {
    const selected = [...event.target.files]; event.target.value = '';
    void task(() => addSourceFiles('attachments', selected));
  });
  return { show, addSourceFiles, contents, identity: () => projectIdentity, loadWorkflow, applyWorkflow, setAutosaveInterval: draft.interval, async openBytes(bytes, options) {
    await draft.flush();
    load(new Uint8Array(bytes), options);
    room = null;
    field('code').value = '';
  } };
}
