import { workflowGuest } from './workflowWeb.js';
import './workflowCollaboration.css';

const surface = {
  planning: '#planningViewport .planning-canvas', documentation: '#documentationViewport',
  schematic: '#schematicViewport', preview: '#viewport', pcb: '#pcb3dViewport:not([hidden]), #pcbViewport',
  ide: '#ideViewport', engineering: '#engineeringViewport .engineering-stage', mechanical: '#mechanicalViewport',
  model: '#modelViewport', aero: '#aeroViewport', designer: '#cncDesignerViewport', liquidity: '#liquidityViewport',
  heat: '#heatViewport', cnc: '#cncViewport', optical: '#opticalViewport', plotter: '#plotterViewport',
  project: '#projectViewport', chat: '#chatViewport', browser: '#browserViewport',
};
const tabId = (view) => view === 'designer' ? 'cncDesignerTab' : view + 'Tab';
const anchors = ['data-block', 'data-component-id', 'data-trace-id', 'data-gear', 'data-wire-id'];
const visible = (el) => el && !el.closest('[hidden]') && el.getBoundingClientRect().width > 0 && getComputedStyle(el).visibility !== 'hidden';
const escape = (text) => String(text ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const colour = (text) => /^#[0-9a-f]{6}$/i.test(text ?? '') ? text : '#117468';

export function installWorkflowPresence({ rpc, view, switchView, getIde, onReviews }) {
  const chrome = document.querySelector('.app-shell');
  const canvas = (room = view()) => [...document.querySelectorAll(surface[room] ?? '.stage')].find(visible);
  const cursors = document.createElement('div'), banner = document.createElement('div'), gate = document.createElement('div');
  cursors.className = 'workflow-cursors';
  cursors.setAttribute('aria-hidden', 'true');
  banner.className = 'workflow-room-bar'; banner.hidden = true; banner.dataset.workflowUi = '';
  banner.innerHTML = '<div class="workflow-room-controls"></div><output role="status"></output>';
  const roomControls = banner.querySelector('.workflow-room-controls'), error = banner.querySelector('output');
  document.querySelector('.stage').before(banner);
  gate.className = 'workflow-fullscreen'; gate.hidden = true;
  gate.innerHTML = '<section><h2>Citadela Workflow</h2><p>Enter fullscreen to show your shared workbench.</p><button class="pcb-tool pcb-route-tool">Enter fullscreen</button><output role="status"></output></section>';
  document.body.append(cursors, gate);
  const chat = document.querySelector('#chatViewport');
  chat.classList.add('workflow-chat');
  chat.innerHTML = `<nav aria-label="Project Chat rooms"></nav><main><header><h2>Project Chat</h2><small></small></header>
    <ol aria-label="Messages"></ol><form><label class="visually-hidden">Message<textarea name="text" maxlength="4000" placeholder="Write a message…"></textarea></label>
    <label class="workflow-attachment">Attach file<input name="attachment" type="file"></label><button class="pcb-tool pcb-route-tool">Send</button></form>
    <output role="status"></output></main>`;
  chat.querySelector('textarea').closest('label').classList.remove('visually-hidden');
  chat.querySelector('textarea').setAttribute('aria-label', 'Message');
  chat.querySelector('textarea').closest('label').firstChild.textContent = '';
  const cnc = document.createElement('aside');
  cnc.className = 'workflow-machine'; cnc.hidden = true; cnc.dataset.workflowUi = '';
  cnc.innerHTML = '<strong>Shared CNC progress</strong><progress max="100" value="0"></progress><output></output><small>Machine commands are controlled by the host.</small><button class="pcb-tool" type="button">Request CNC run</button>';
  document.querySelector('#cncViewport').prepend(cnc);
  let state, live = false, interval, busy = false, blocked = false, ready = false, selectedChat = workflowGuest ? 'general' : 'all';
  let point, pressed = false, lastRoom, chatSince = 0, messages = [], chatDrawKey, roomKey, chatKey;
  const tags = new Map();
  const allowed = (room) => !workflowGuest || !state?.permissions.blocked.includes(room);
  function isLocked() {
    return live && Boolean(state?.solo && state.solo.id !== state.me || workflowGuest && view() === 'cnc' && state?.cnc?.job?.active);
  }
  function fullscreenGate() {
    const show = live && workflowGuest && state?.permissions.fullscreen !== false && !document.fullscreenElement;
    if (show === blocked) return;
    blocked = show;
    document.body.toggleAttribute('data-workflow-fullscreen-blocked', show);
    gate.hidden = !show;
    chrome.inert = show || !ready && workflowGuest;
    if (show) {
      for (const modal of document.querySelectorAll('dialog[open]')) modal.close();
      gate.querySelector('button').focus();
    }
  }
  async function enterFullscreen() {
    try { await document.documentElement.requestFullscreen(); }
    catch { gate.querySelector('output').textContent = 'Fullscreen is unavailable in this browser window. Open the link in a regular browser tab.'; }
  }
  gate.querySelector('button').addEventListener('click', enterFullscreen);
  document.addEventListener('fullscreenchange', () => { fullscreenGate(); if (live) void poll(); });
  document.addEventListener('pointermove', (event) => {
    const target = canvas(), rect = target?.getBoundingClientRect();
    if (!rect || !target.contains(event.target) && !pressed) { point = undefined; return; }
    const x = (event.clientX - rect.x) / rect.width, y = (event.clientY - rect.y) / rect.height;
    const anchored = event.target.closest(anchors.map((name) => `[${name}]`).join(','));
    const attr = anchors.find((name) => anchored?.hasAttribute(name)), box = anchored?.getBoundingClientRect();
    point = { x, y, editing: pressed, area: view(),
      anchor: attr && target.contains(anchored) && box.width && box.height ?
        { attr, id: anchored.getAttribute(attr), x: (event.clientX - box.x) / box.width, y: (event.clientY - box.y) / box.height } : undefined };
  }, { passive: true });
  document.addEventListener('pointerdown', () => { pressed = true; if (point) point.editing = true; }, { passive: true });
  for (const event of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(event, () => { pressed = false; if (point) point.editing = false; });
  document.addEventListener('pointerleave', () => { point = undefined; });
  for (const eventName of ['pointerdown', 'click', 'keydown', 'beforeinput', 'change', 'drop']) {
    document.addEventListener(eventName, (event) => {
      if (!isLocked() || !event.target.closest?.('.stage, .editor-toolbar, .detail-panel, .palette-panel, #contextToolbar, #circuitToolbar') ||
          event.target.closest('[data-workflow-ui], .view-tabs-group, .statusbar') ||
          eventName === 'keydown' && ['Tab', 'Escape'].includes(event.key)) return;
      event.preventDefault(); event.stopImmediatePropagation();
    }, true);
  }
  function markers() {
    const target = canvas(), rect = target?.getBoundingClientRect(), shown = new Set();
    if (rect && !blocked && live) for (const peer of state?.peers ?? []) {
      const codePoint = view() === 'ide' && peer.code ? getIde()?.workflowPoint(peer.code) : null;
      const anchor = peer.cursor?.anchor;
      const element = anchor && anchors.includes(anchor.attr) && target.querySelector(`[${anchor.attr}="${CSS.escape(anchor.id)}"]`);
      const box = visible(element) ? element.getBoundingClientRect() : rect;
      const offset = box === rect ? peer.cursor : anchor;
      const p = codePoint ?? (peer.cursor?.area === view() && { x: box.x + box.width * offset.x, y: box.y + box.height * offset.y });
      if (!p) continue;
      const id = peer.id;
      shown.add(id);
      let tag = tags.get(id);
      if (!tag) {
        tag = document.createElement('span');
        tag.className = 'workflow-peer-cursor';
        tag.innerHTML = '<svg width="16" height="19" viewBox="0 0 16 19" aria-hidden="true"><path d="M1 1l13 11-6 1-3 5z"/></svg><b></b>';
        tag.querySelector('b').textContent = peer.name;
        tags.set(id, tag); cursors.append(tag);
      }
      tag.style.setProperty('--peer', colour(peer.color));
      tag.style.transform = `translate3d(${Math.round(p.x)}px,${Math.round(p.y)}px,0)`;
      tag.toggleAttribute('data-code', Boolean(codePoint));
      tag.toggleAttribute('data-editing', Boolean(peer.cursor?.editing));
    }
    for (const [id, tag] of tags) if (!shown.has(id)) { tag.remove(); tags.delete(id); }
  }
  const action = (action, data = {}) => rpc('room-action', { room: view(), action, ...data });
  function controls() {
    const room = view(), stateName = state?.rooms[room] ?? room, solo = state?.solo, ballot = state?.ballot;
    const notice = state?.notice && Date.now() - state.notice.at < 5000 ? state.notice : undefined;
    const key = JSON.stringify([room, stateName, solo, ballot, notice?.id, state?.peers.map(({ id, name }) => [id, name]), live, allowed('chat')]);
    banner.hidden = !live || !state || blocked;
    if (key === roomKey) return;
    roomKey = key;
    const button = (label, cmd) => `<button class="pcb-tool" type="button" data-room-action="${cmd}">${label}</button>`;
    const lockLabel = solo && (solo.id === state.me ? 'You are working solo' : `${solo.name} is working solo · read-only`);
    const voting = ballot && (ballot.tie ? 'Tied vote · host deciding' :
      `${ballot.name} requests Solo Work Mode · ${ballot.votes}/${ballot.count} voted`);
    roomControls.innerHTML = `<strong>${escape(stateName)}</strong>
      <span class="workflow-peers">${(state?.peers ?? []).map(({ name, color }) => `<span style="--peer:${colour(color)}">${escape(name)}</span>`).join('')}</span>
      <span class="workflow-room-label">${escape(lockLabel || voting || notice?.message || '')}</span>
      ${room !== 'chat' && allowed('chat') ? button('Room chat', 'chat') : ''}
      ${ballot?.canVote ? button('Allow solo', 'yes') + button('Vote no', 'no') : ''}
      ${solo && (solo.id === state?.me || !workflowGuest) ? button('End solo', 'solo-end') : ''}
      ${!solo && !ballot && room !== 'general' ? button('Request Solo Work Mode', 'solo-request') : ''}`;
  }
  function reportCnc() {
    cnc.hidden = !workflowGuest || !live || view() !== 'cnc' || !state?.cnc;
    if (cnc.hidden) return;
    const { state: phase, connected, job, work, feed, spindle, operator, requesting } = state.cnc;
    cnc.querySelector('button').disabled = Boolean(!connected || job?.active || requesting);
    const percent = job?.total ? Math.min(100, Math.round(job.accepted / job.total * 100)) : 0;
    cnc.querySelector('progress').value = percent;
    cnc.querySelector('output').textContent = [connected ? phase : 'Disconnected', job?.phase, operator && `Requested by ${operator}`,
      job?.total ? `${percent}% queued · executed line ${job.executedLine ?? '—'}` : '',
      work && `X ${work.x?.toFixed(2)} · Y ${work.y?.toFixed(2)} · Z ${work.z?.toFixed(2)}`,
      Number.isFinite(feed) && `Feed ${feed}`, Number.isFinite(spindle) && `Spindle ${spindle}`].filter(Boolean).join(' · ');
  }
  cnc.querySelector('button').addEventListener('click', async () => {
    try { await action('cnc-request'); error.textContent = ''; }
    catch (failure) { error.textContent = failure.message; }
  });
  function navigateChat(room) {
    selectedChat = allowed(room) && room !== 'chat' ? room : 'general'; switchView('chat'); renderChat();
  }
  banner.addEventListener('click', async (event) => {
    const cmd = event.target.closest('[data-room-action]')?.dataset.roomAction;
    if (!cmd) return;
    try {
      if (cmd === 'chat') { navigateChat(view()); return; }
      await action(['yes', 'no'].includes(cmd) ? 'solo-vote' : cmd, { vote: state?.ballot?.id, yes: cmd === 'yes' });
      error.textContent = ''; void poll();
    } catch (failure) { error.textContent = failure.message; }
  });
  const nav = chat.querySelector('nav'), messageList = chat.querySelector('ol'), form = chat.querySelector('form');
  const chatReport = (message) => { chat.querySelector('output').textContent = message; };
  function renderChat() {
    if (view() !== 'chat') return;
    form.hidden = !state || !live;
    if (!state || !live) { chatReport('Start Citadela Workflow from Project to chat.'); return; }
    if (!allowed(selectedChat) && selectedChat !== 'all') selectedChat = 'general';
    const rooms = [...(workflowGuest ? [] : [['all', 'All rooms']]),
      ...Object.entries(state.rooms).filter(([id]) => id !== 'chat' && allowed(id))];
    const navKey = JSON.stringify([rooms, selectedChat]);
    if (navKey !== chatKey) {
      chatKey = navKey;
      nav.innerHTML = rooms.map(([id, label]) => `<button class="pcb-tool" type="button" aria-pressed="${selectedChat === id}" data-chat-room="${escape(id)}">${escape(label)}</button>`).join('');
      chat.querySelector('header small').textContent = selectedChat === 'all' ? 'All rooms · messages you send go to Project' : state.rooms[selectedChat];
    }
    const matching = messages.filter((row) => selectedChat === 'all' || row.room === selectedChat);
    const listKey = [selectedChat, matching.length, matching.at(-1)?.seq].join('/');
    if (listKey === chatDrawKey) return;
    chatDrawKey = listKey;
    const end = messageList.scrollHeight - messageList.scrollTop - messageList.clientHeight < 70;
    messageList.innerHTML = matching.map((row) => `<li><strong style="--peer:${colour(row.color)}">${escape(row.name)}</strong>
      ${selectedChat === 'all' ? `<small>${escape(state.rooms[row.room])}</small>` : ''}<time>${escape(new Date(row.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))}</time>
      <p>${escape(row.body)}</p>${row.attachment ? `<button class="pcb-tool" data-chat-file="${escape(row.attachment.id)}">${escape(row.attachment.name)}</button>` : ''}</li>`).join('');
    if (end) messageList.scrollTop = messageList.scrollHeight;
  }
  chat.addEventListener('click', async (event) => {
    const room = event.target.closest('[data-chat-room]')?.dataset.chatRoom;
    if (room) { selectedChat = room; renderChat(); }
    const id = event.target.closest('[data-chat-file]')?.dataset.chatFile;
    if (!id) return;
    try {
      if (workflowGuest) {
        const link = document.createElement('a');
        link.href = '/api/attachment/' + encodeURIComponent(id); link.download = ''; link.click();
      } else {
        const { saveCitadelaBlob } = await import('./fileManager.js');
        const file = await rpc('attachment', { id });
        await saveCitadelaBlob(file.name, new Blob([file.bytes]));
      }
    } catch (failure) { chatReport(failure.message); }
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const send = form.querySelector('button'), fields = form.elements;
    if (send.disabled) return;
    send.disabled = true;
    try {
      const file = fields.attachment.files[0];
      let attachment;
      if (file) {
        if (file.size > 8_000_000) throw new Error('Choose an attachment under 8 MB.');
        const b64 = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result.split(',')[1]); reader.onerror = reject; reader.readAsDataURL(file);
        });
        attachment = { name: file.name, b64 };
      }
      await action('message', { room: selectedChat === 'all' ? 'general' : selectedChat, text: fields.text.value, attachment });
      form.reset(); chatReport(''); void poll();
    } catch (failure) { chatReport(failure.message); }
    finally { send.disabled = false; }
  });
  async function poll() {
    if (!live || busy) return;
    busy = true;
    const room = view();
    try {
      const includeChat = room === 'chat' && !blocked;
      const next = await rpc('room', { view: room, fullscreen: Boolean(document.fullscreenElement), chatSince, includeChat,
        pointer: point?.area === room && point, code: room === 'ide' && getIde()?.workflowCaret() });
      if (!live || room !== view()) return;
      state = next; fullscreenGate();
      if (includeChat) { chatSince = next.chatCursor; messages = [...messages, ...next.chat].slice(-500); }
      for (const name of Object.keys(state.rooms)) {
        const tab = document.getElementById(tabId(name));
        if (tab && workflowGuest) {
          const denied = !allowed(name); tab.toggleAttribute('data-workflow-denied', denied);
          if (denied) tab.setAttribute('aria-disabled', 'true'); else tab.removeAttribute('aria-disabled');
        }
      }
      if (!allowed(room)) {
        const next = ['planning', 'project', ...Object.keys(state.rooms)].find((key) => allowed(key) && visible(document.getElementById(tabId(key))));
        if (next) {
          for (const modal of document.querySelectorAll('dialog[open]')) modal.close();
          switchView(next);
        }
      }
      for (const tool of document.querySelectorAll('.stage')) tool.toggleAttribute('data-workflow-locked', isLocked());
      markers(); controls(); renderChat(); reportCnc(); onReviews(next.conflicts);
    } catch (failure) {
      if ([401, 423].includes(failure.status)) {
        state = undefined; roomKey = undefined; controls(); markers(); reportCnc();
      }
    } finally { busy = false; }
  }
  window.addEventListener('scroll', markers, true);
  window.addEventListener('resize', markers);
  return {
    start() { live = true; ready = !workflowGuest; state = undefined; chatSince = 0; messages = []; chatDrawKey = undefined;
      fullscreenGate(); clearInterval(interval); interval = setInterval(poll, 170); void poll(); },
    stop() { live = false; clearInterval(interval); state = undefined; controls(); markers(); fullscreenGate(); renderChat(); reportCnc(); },
    ready() { ready = true; chrome.inert = blocked; },
    allows: allowed, blocked: () => blocked,
    viewChanged() { const next = view(); if (next !== lastRoom) { point = undefined; lastRoom = next; }
      void poll(); renderChat(); reportCnc(); },
  };
}
