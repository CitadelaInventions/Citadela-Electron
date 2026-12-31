import { mergeWorkflowFile, reviewWorkflowFile } from './workflowMerge.js';
import { installWorkflowPresence } from './workflowPresence.js';
import { workflowGuest, workflowRequest, workflowActivity } from './workflowWeb.js';
import { createWorkflowLobby } from '../electron/workflow/join.js';
import '../electron/workflow/join.css';
import './workflowStudio.css';

const same = (a, b) => a === b || a?.b64 !== undefined && a.b64 === b?.b64;
function encode(bytes) {
  if (bytes.toBase64) return { b64: bytes.toBase64() };
  const chunks = [];
  for (let offset = 0; offset < bytes.length; offset += 16383) chunks.push(btoa(String.fromCharCode(...bytes.subarray(offset, offset + 16383))));
  return { b64: chunks.join('') };
}
const decode = (value) => value === null || typeof value === 'string' ? value :
  Uint8Array.fromBase64 ? Uint8Array.fromBase64(value.b64) : Uint8Array.from(atob(value.b64), (char) => char.charCodeAt(0));
const describe = (error) => error.message.replace(/^Error invoking remote method .*?: Error: /, '');

function installHostServices(api) {
  const ids = { planGroups: 3, planEdit: 4, generate: 4, design: 4, firmware: 3, shapeProgram: 3, cancelShape: 0 };
  const methods = new Set(['models', 'plan', 'planCompact', ...Object.keys(ids)]);
  const streaming = new Map(), reverse = new Map();
  let next = -1;
  function relay(type, entry) {
    const ticket = reverse.get(entry.requestId);
    if (ticket) api.progress(ticket.id, type, { ...entry, requestId: ticket.remote });
  }
  window.localAI?.onActivity((entry) => relay('circuit', entry));
  window.localAI?.onShapeProgress((entry) => relay('shape', entry));
  api.onService(async (id, user, method, args) => {
    const index = ids[method], shape = method === 'shapeProgram' || method === 'cancelShape', remote = args[index];
    const key = `${user}/${shape ? 'shape' : 'circuit'}/${remote}`;
    let active;
    try {
      let value;
      if (method === 'draft') value = await window.citadelaIde.draft(args[0]);
      else if (method === 'documentation') value = await window.documentationAI(args[0]);
      else if (method === 'cancelShape') {
        const request = streaming.get(key);
        if (request !== undefined) value = await window.localAI.cancelShape(request);
      } else if (methods.has(method)) {
        if (index !== undefined && Number.isSafeInteger(remote)) {
          active = next--;
          streaming.set(key, active); reverse.set(active, { id, remote });
          args[index] = active;
        }
        value = await window.localAI[method](...args);
      } else throw new Error('Unsupported host service.');
      api.reply(id, { value: value ?? null });
    } catch (error) { api.reply(id, { error: describe(error) }); }
    finally { if (active !== undefined) { if (streaming.get(key) === active) streaming.delete(key); reverse.delete(active); } }
  });
}

export function installWorkflow({ getProject, view, switchView, getIde }) {
  const api = window.citadelaWorkflow, button = document.querySelector('#citadelaWorkflowButton');
  if (!api && !workflowGuest) return;
  const modal = document.createElement('dialog');
  modal.className = 'workspace-modal workflow-dialog workflow-dashboard';
  modal.setAttribute('aria-label', 'Citadela Workflow');
  modal.innerHTML = `<header><div class="workflow-heading"><div class="workflow-heading-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 5h8v8m-8 6H4v-8m3 2 5-5m0 8 5-5"/><circle cx="7" cy="5" r="2"/><circle cx="17" cy="19" r="2"/></svg></div>
      <div><h2>Citadela Workflow</h2><p data-session-info></p></div></div><button class="pcb-tool" data-workflow="close">Close</button></header>
    ${api ? `<div class="workflow-dashboard-body">
      <section class="workflow-network" aria-label="Session access"><h3>Session access</h3>
        <div class="workflow-share"><label>Network adapter<select aria-label="LAN address"></select></label>
        <button class="pcb-tool pcb-route-tool" data-workflow="start">Start Workflow</button>
        <button class="pcb-tool" data-workflow="stop" hidden>Stop Workflow</button></div>
        <div class="workflow-share workflow-invite" data-invite hidden>
          <label>Join address<input readonly aria-label="Workflow invitation"></label>
          <label>6-digit PIN<input readonly aria-label="Workflow PIN" class="workflow-pin"></label>
          <button class="pcb-tool" data-workflow="copy">Copy address</button><button class="pcb-tool" data-workflow="invite">New PIN</button>
        </div>
      </section>
      <section class="workflow-roster-section"><div class="workflow-roster-heading"><h3>Collaborators</h3><span data-roster-total></span></div>
        <section class="workflow-roster" aria-label="Collaborators"></section>
        <p data-roster-empty>Waiting for collaborators to join.</p>
      </section></div>` : ''}
    <section class="workflow-conflicts" aria-label="Conflicting project edits" hidden></section>
    <output class="workflow-status" role="status"></output>`;
  document.body.append(modal);
  const find = (selector) => modal.querySelector(selector);
  const report = (message) => { find('output').textContent = message; };
  const status = document.createElement('button');
  status.className = 'top-action workflow-indicator';
  status.type = 'button'; status.hidden = true;
  status.setAttribute('aria-haspopup', 'dialog');
  document.querySelector('.statusbar')?.prepend(status);
  const roster = find('.workflow-roster'), conflicts = find('.workflow-conflicts');
  const permissions = document.createElement('dialog'), review = document.createElement('dialog');
  permissions.className = 'workspace-modal workflow-permissions';
  permissions.setAttribute('aria-label', 'Collaborator permissions');
  review.className = 'workspace-modal workflow-dialog workflow-review';
  review.setAttribute('aria-label', 'Compare project changes');
  document.body.append(permissions, review);
  const known = new Map(), unresolved = new Map(), byteCache = new WeakMap();
  let roomInfo = {}, collaborators = [], sharedReviews = [], latestReview, reviewingLocal;
  let baseline = new Map(), cursor = 0, live = false, first = true, busy = false, generation = 0, pointer = false;
  let interval, heartbeat, lastAlive, lastStatus, lastHost = 0, reloadNeeded = false;
  const snapshot = () => new Map(Object.entries(getProject().contents()).map(([name, value]) => {
    if (typeof value === 'string') return [name, value];
    let wire = byteCache.get(value);
    if (!wire) { wire = encode(value); byteCache.set(value, wire); }
    return [name, wire];
  }));
  const exchange = (input) => api ? api.host('sync', input) : workflowRequest('sync', input);
  const rpc = (name, input) => api ? api.host(name, input) : workflowRequest(name, input);
  const presence = installWorkflowPresence({ rpc, view, switchView, getIde, onReviews(next) {
    if (JSON.stringify(next) === JSON.stringify(sharedReviews)) return;
    sharedReviews = next; conflictPane();
    badge(api ? 'Workflow live' : 'Workflow connected');
  } });
  function badge(text) {
    const count = new Set([...unresolved.keys(), ...sharedReviews.map(({ name }) => name)]).size;
    const value = count ? `${count} workflow conflict${count === 1 ? '' : 's'}` : text;
    if (value !== lastStatus) { status.textContent = value; lastStatus = value; }
    status.hidden = !value;
  }
  function makeButton(text, action, id) {
    const element = document.createElement('button');
    element.type = 'button'; element.className = 'pcb-tool'; element.textContent = text; element.dataset.workflow = action;
    if (id) element.dataset.id = id;
    return element;
  }
  function renderHost({ adapters, url, pin, users, rooms }) {
    if (!api) return;
    const select = find('select'), address = select.value;
    if (select.options.length !== adapters.length || adapters.some(({ address }, index) => select.options[index]?.value !== address)) {
      select.replaceChildren(...adapters.map(({ name, address }) => new Option(`${name} · ${address}`, address)));
      select.value = adapters.some((adapter) => adapter.address === address) ? address : (adapters[1] ?? adapters[0])?.address ?? '';
    }
    select.disabled = Boolean(url);
    find('[data-workflow=start]').hidden = Boolean(url);
    find('[data-workflow=stop]').hidden = !url;
    find('[data-invite]').hidden = !url;
    find('[data-invite] input').value = url ?? '';
    find('.workflow-pin').value = pin ?? '';
    roomInfo = rooms; collaborators = users;
    modal.toggleAttribute('data-session-live', Boolean(url));
    find('[data-roster-total]').textContent = `${users.length} / 50`;
    find('[data-roster-empty]').hidden = Boolean(users.length);
    find('[data-roster-empty]').textContent = url ? 'Waiting for collaborators to join.' : 'Start a session to invite collaborators.';
    find('[data-session-info]').textContent = url ? 'Live on your local network' : 'Share your current project over the local network.';
    const rosterKey = JSON.stringify(users.map(({ seen, ...person }) => person));
    if (roster.dataset.key === rosterKey) return;
    roster.dataset.key = rosterKey;
    roster.replaceChildren(...users.map(({ id, name, state, view: workspace, activity, permissions }) => {
      const row = document.createElement('article'), label = document.createElement('div'), title = document.createElement('strong');
      const note = document.createElement('small'), actions = document.createElement('div');
      row.className = 'workflow-person'; row.dataset.connection = state; title.textContent = name;
      const work = { ide: 'Citadela IDE', designer: 'CNC Designer', cnc: 'CNC', pcb: 'PCB', model: '3D Modeling',
        aero: 'Aerodynamics', optical: 'Optical Inspection', plotter: 'Plotter Scribble', heat: 'Heat dissipation', preview: '3D Preview' };
      note.textContent = state === 'waiting' ? 'Waiting for admission' : state === 'paused' ? 'Paused' :
        [work[workspace] || (workspace && workspace[0].toUpperCase() + workspace.slice(1)), activity].filter(Boolean).join(' · ');
      if (permissions.trusted) title.title = 'Trusted user';
      const avatar = document.createElement('span');
      avatar.className = 'workflow-person-avatar'; avatar.textContent = [...name][0]?.toLocaleUpperCase() ?? '?';
      avatar.setAttribute('aria-hidden', 'true');
      label.append(title, note); row.append(avatar, label, actions);
      actions.className = 'studio-actions';
      actions.append(makeButton(state === 'waiting' ? 'Admit' : state === 'paused' ? 'Resume' : 'Pause',
        state === 'waiting' ? 'admit' : state === 'paused' ? 'resume' : 'pause', id), makeButton('Permissions', 'permissions', id),
      makeButton('Disconnect', 'disconnect', id));
      for (const control of actions.children) control.setAttribute('aria-label', `${control.textContent} ${name}`);
      return row;
    }));
  }
  function conflictPane() {
    const entries = [...sharedReviews, ...[...unresolved.keys()].filter((name) => !sharedReviews.some((item) => item.name === name))
      .map((name) => ({ name }))];
    conflicts.hidden = !entries.length;
    conflicts.replaceChildren(...entries.map(({ name, key, localName, sharedName }) => {
      const row = document.createElement('article'), label = document.createElement('span'), actions = document.createElement('div');
      row.className = 'workflow-person';
      label.textContent = key ? `${name} · ${localName} and ${sharedName}` : name;
      actions.className = 'studio-actions';
      actions.append(makeButton('Compare changes', key ? 'compare-shared' : 'compare-local', key ?? name));
      row.append(label, actions); return row;
    }));
  }
  function permissionsFor(id) {
    const person = collaborators.find((item) => item.id === id);
    if (!person) return;
    permissions.innerHTML = '<header><h2></h2></header><form><fieldset><legend>Access</legend><label><input type="checkbox" name="trusted"> Trusted user</label><label><input type="checkbox" name="fullscreen"> Require fullscreen</label></fieldset><fieldset class="workflow-permission-tabs"><legend>Allowed workbench tabs</legend></fieldset><div class="studio-actions"><button class="pcb-tool" data-close type="button">Cancel</button><button class="pcb-tool pcb-route-tool">Save permissions</button></div><output role="status"></output></form>';
    permissions.querySelector('h2').textContent = person.name;
    const form = permissions.querySelector('form');
    form.elements.trusted.checked = person.permissions.trusted;
    form.elements.fullscreen.checked = person.permissions.fullscreen;
    for (const [view, name] of Object.entries(roomInfo)) {
      if (view === 'general') continue;
      const label = document.createElement('label'), box = document.createElement('input');
      box.type = 'checkbox'; box.name = 'allowed'; box.value = view; box.checked = !person.permissions.blocked.includes(view);
      label.append(box, ' ', name);
      permissions.querySelector('.workflow-permission-tabs').append(label);
    }
    permissions.querySelector('[data-close]').onclick = () => permissions.close();
    form.onsubmit = async (event) => {
      event.preventDefault();
      const blocked = [...form.querySelectorAll('input[name=allowed]:not(:checked)')].map(({ value }) => value);
      try {
        renderHost(await api.host('permissions', { id, permissions: { blocked, fullscreen: form.elements.fullscreen.checked,
          trusted: form.elements.trusted.checked } }));
        permissions.close();
      } catch (error) { form.querySelector('output').textContent = describe(error); }
    };
    permissions.showModal();
  }
  function compare(record, local) {
    latestReview = record; reviewingLocal = local;
    const { disagreements } = reviewWorkflowFile(record.base, record.local, record.shared);
    const parts = disagreements.length ? disagreements : [{ trail: [], mine: record.local, shared: record.shared }];
    review.innerHTML = '<header><div><h2>Compare changes</h2><small></small></div><button class="pcb-tool" type="button">Close</button></header><form><div class="workflow-comparisons"></div><div class="studio-actions"><button class="pcb-tool pcb-route-tool">Apply selected changes</button></div><output role="status"></output></form>';
    review.querySelector('header small').textContent = record.name;
    review.querySelector('header button').onclick = () => review.close();
    const format = (value) => value === undefined || value === null ? '(removed)' : value?.b64 ?
      `Attachment · ${Math.round(value.b64.length * .75).toLocaleString()} bytes` :
      (typeof value === 'string' ? value : JSON.stringify(value, null, 2)).slice(0, 90000);
    for (const [index, item] of parts.entries()) {
      const group = document.createElement('fieldset'), label = document.createElement('legend'), pair = document.createElement('div');
      label.textContent = item.trail.length ? item.trail.join(' › ') : 'File changes';
      pair.className = 'workflow-editor-pair'; group.append(label, pair);
      for (const [side, name, data] of [['mine', record.localName, item.mine], ['shared', record.sharedName, item.shared]]) {
        const section = document.createElement('section'), option = document.createElement('label'), radio = document.createElement('input');
        radio.name = 'edit-' + index; radio.type = 'radio'; radio.value = side; radio.required = true;
        const pre = document.createElement('pre'); pre.textContent = format(data);
        option.append(radio, ' Keep ' + name); section.append(option, pre); pair.append(section);
      }
      review.querySelector('.workflow-comparisons').append(group);
    }
    review.querySelector('form').onsubmit = async (event) => {
      event.preventDefault();
      const selection = [...new FormData(event.currentTarget).values()];
      const item = latestReview;
      try {
        const value = disagreements.length ? reviewWorkflowFile(item.base, item.local, item.shared, selection).value :
          selection[0] === 'mine' ? item.local : item.shared;
        if (reviewingLocal) {
          if (selection[0] !== 'mine' || disagreements.length) applyRemote(new Map([[item.name, value]]));
          if (!same(value, item.shared)) baseline.set(item.name, item.shared);
          unresolved.delete(item.name);
        } else {
          await rpc('room-action', { action: 'resolve-conflict', key: item.key, value });
          sharedReviews = sharedReviews.filter(({ key }) => key !== item.key);
        }
        review.close(); conflictPane();
      } catch (error) {
        review.querySelector('output').textContent = describe(error);
        if (error.status === 409 && item.key) {
          const current = await rpc('review', { key: item.key }).catch(() => null);
          if (current) { compare(current, false); review.querySelector('output').textContent = 'A newer revision arrived. Compare it before choosing.'; }
        }
      }
    };
    if (!review.open) review.showModal();
  }
  function start(baselineAtStart, host) {
    generation++;
    baseline = baselineAtStart; cursor = 0; first = true; live = true;
    known.clear(); unresolved.clear(); sharedReviews = []; conflictPane();
    clearInterval(interval);
    interval = setInterval(tick, 1150);
    badge(host ? 'Workflow live' : 'Joining Workflow…');
    presence.start();
    if (workflowGuest) {
      lastAlive = Date.now();
      heartbeat = setInterval(checkConnection, 1900);
    }
    void tick();
  }
  function stop() {
    generation++; live = false; clearInterval(interval); clearInterval(heartbeat); unresolved.clear(); sharedReviews = []; conflictPane(); badge(''); presence.stop();
  }
  function leaveWorkspace() {
    if (!workflowGuest || reloadNeeded) return;
    reloadNeeded = true;
    stop();
    switchView('planning');
    for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
    document.querySelector('.workflow-loading')?.remove();
    const shell = document.querySelector('.app-shell');
    shell.hidden = true; shell.inert = true;
    document.body.classList.add('workflow-session-ended');
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    const cover = document.createElement('div'), lobby = document.createElement('main');
    cover.className = 'workflow-lobby-cover';
    cover.append(lobby);
    document.body.append(cover);
    createWorkflowLobby(lobby, { disconnected: true });
    lobby.querySelector('[name=name]').focus();
  }
  async function checkConnection() {
    if (!live || reloadNeeded) return;
    try {
      const response = await fetch('/api/access', { signal: AbortSignal.timeout(1600), cache: 'no-store' });
      if (response.status === 401) leaveWorkspace();
      else if (response.ok) lastAlive = Date.now();
    } catch { if (Date.now() - lastAlive > 5500) leaveWorkspace(); }
  }
  function applyRemote(remote) {
    if (!remote.size) return;
    const accepted = getProject().applyWorkflow(Object.fromEntries([...remote].map(([key, value]) => [key, decode(value)])));
    const captured = snapshot();
    for (const name of accepted) baseline.set(name, captured.get(name) ?? null);
  }
  async function tick() {
    if (!live || busy) return;
    busy = true;
    const epoch = generation;
    try {
      if (api && modal.open && Date.now() - lastHost > 1200) { lastHost = Date.now(); renderHost(await api.host('status')); }
      if (pointer || presence.blocked()) return;
      const before = first ? baseline : snapshot(), changes = [];
      if (!first) for (const name of new Set([...baseline.keys(), ...before.keys()])) {
        const value = before.get(name) ?? null;
        if (!unresolved.has(name) && !same(value, baseline.get(name) ?? null)) changes.push({ name, value, rev: known.get(name)?.rev ?? 0 });
      }
      const response = await exchange({ since: cursor, changes, view: view() });
      if (!live || generation !== epoch) return;
      const after = first ? before : snapshot(), updates = new Map(), resubmit = new Map();
      const sent = new Map(changes.map(({ name, value }) => [name, value]));
      for (const name of response.accepted) {
        const value = sent.get(name);
        known.set(name, { rev: response.cursor, value });
        baseline.set(name, value);
      }
      for (const item of [...response.updates, ...response.conflicts]) {
        const { name, rev, value, author } = item;
        if (!workflowGuest && first) { known.set(name, item); continue; }
        const local = after.get(name) ?? null, prior = baseline.get(name) ?? null;
        const base = unresolved.get(name)?.base ?? prior;
        const result = mergeWorkflowFile(base, local, value);
        const needsMachineReview = api && ['cnc/program.nc', 'cnc/program.json'].includes(name);
        if (author === 'review') {
          unresolved.delete(name); updates.set(name, value);
        } else if (first || !needsMachineReview && !unresolved.has(name) && !result.conflict) {
          updates.set(name, first ? value : result.value);
          if (!first && !same(result.value, value)) resubmit.set(name, value);
        } else {
          const ticket = unresolved.get(name);
          unresolved.set(name, { value, rev, base, local });
          if (!needsMachineReview && ticket?.rev !== rev) void rpc('room-action',
            { action: 'report-conflict', name, base, local, rev }).catch(() => {});
        }
        known.set(name, item);
      }
      if (updates.size) {
        if (first && workflowGuest) {
          getProject().loadWorkflow(Object.fromEntries([...updates].map(([name, value]) => [name, decode(value)])));
          baseline = snapshot(); switchView('planning');
          presence.ready();
          document.querySelector('.workflow-loading')?.remove();
        } else {
          applyRemote(updates);
          for (const [name, value] of resubmit) baseline.set(name, value);
        }
      }
      cursor = response.cursor; first = false; reloadNeeded = false;
      workflowActivity(response.activity);
      conflictPane(); badge(api ? 'Workflow live' : 'Workflow connected');
      if (workflowGuest) find('[data-session-info]').textContent = 'Changes are shared with the host and admitted collaborators.';
    } catch (error) {
      if (!live || generation !== epoch) return;
      if (first && workflowGuest) {
        const loading = document.querySelector('.workflow-loading');
        if (loading) loading.textContent = describe(error);
      }
      if (error.status === 401 && workflowGuest) {
        leaveWorkspace();
        return;
      } else {
        badge(error.status === 423 ? 'Workflow paused' : 'Reconnecting Workflow…');
      }
      report(describe(error));
    } finally { busy = false; }
  }
  if (api) {
    installHostServices(api);
    button.hidden = false;
    document.addEventListener('click', async (event) => {
      if (!event.target.closest('#citadelaWorkflowButton, #planningWorkflowButton')) return;
      try { renderHost(await api.host('status')); if (!modal.open) modal.showModal(); }
      catch (error) { report(describe(error)); }
    });
  }
  status.addEventListener('click', () => { if (!modal.open) modal.showModal(); });
  modal.addEventListener('click', async (event) => {
    const target = event.target.closest('[data-workflow]');
    if (!target) return;
    const { workflow: action, id } = target.dataset;
    try {
      if (action === 'close') modal.close();
      else if (action === 'permissions') permissionsFor(id);
      else if (action === 'compare-shared') compare(await rpc('review', { key: id }), false);
      else if (action === 'compare-local') {
        const item = unresolved.get(id);
        if (item) compare({ name: id, base: item.base, local: item.local, shared: item.value, localName: 'my edit', sharedName: 'shared edit' }, true);
      } else if (action === 'start') {
        const files = snapshot();
        renderHost(await api.host('start', { address: find('select').value, files: [...files] }));
        start(files, true); report('Share the invitation and admit each collaborator.');
      } else if (action === 'stop') {
        renderHost(await api.host('stop')); stop(); report('Workflow stopped.');
      } else if (action === 'copy') {
        await navigator.clipboard.writeText(find('[data-invite] input').value); report('Invitation copied.');
      } else if (api) renderHost(await api.host(action, id));
    } catch (error) { report(describe(error)); }
  });
  window.addEventListener('pointerdown', (event) => { if (event.target.closest('.stage') && event.pointerType !== 'touch') pointer = true; });
  for (const event of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(event, () => { pointer = false; });
  return {
    postBuilderMessage: presence.postBuilderMessage,
    async stop() { if (api && live) { renderHost(await api.host('stop')); stop(); } },
    allows: presence.allows,
    viewChanged: () => queueMicrotask(presence.viewChanged),
    connect() {
      if (!workflowGuest || reloadNeeded || live) return;
      document.querySelector('.app-shell').inert = true;
      const blocking = document.createElement('p');
      blocking.className = 'workflow-loading'; blocking.textContent = 'Opening the shared Citadela project…';
      document.body.append(blocking);
      start(new Map(), false);
    },
  };
}
