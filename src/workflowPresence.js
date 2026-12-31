import { workflowGuest } from './workflowWeb.js';
import { installWorkflowTabMenu } from './workflowTabMenu.js';
import { saveCitadelaBlob } from './fileManager.js';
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
  const notifications = document.createElement('div');
  notifications.className = 'workflow-toasts';
  notifications.setAttribute('aria-label', 'Room chat notifications');
  notifications.setAttribute('aria-live', 'polite');
  document.body.append(notifications);
  new ResizeObserver(() => {
    const height = notifications.getBoundingClientRect().height;
    document.documentElement.style.setProperty('--workflow-toast-space', height ? `${height + 12}px` : '0px');
  }).observe(notifications);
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
  chat.innerHTML = `<nav aria-label="Project Chat rooms"><header><h2>Rooms</h2></header><div class="workflow-channel-list"></div></nav>
    <main><header><div><h2>Project Chat</h2><small></small></div><div class="workflow-chat-room-actions" data-workflow-ui></div></header>
    <ol aria-label="Messages"></ol><form><textarea aria-label="Message" name="text" maxlength="4000" placeholder="Write a message…" rows="2"></textarea>
    <div class="workflow-composer-tools"><label class="workflow-attachment" title="Attach file"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 13l6-6a3 3 0 0 1 4 4l-8 8a5 5 0 0 1-7-7l9-9m-6 13 8-8"/></svg>
    <input aria-label="Attach file" name="attachment" type="file"></label><span class="workflow-file-name"></span>
    <button class="pcb-tool pcb-route-tool">Send</button></div></form>
    <output role="status"></output></main>`;
  const cnc = document.createElement('aside');
  cnc.className = 'workflow-machine'; cnc.hidden = true; cnc.dataset.workflowUi = '';
  cnc.innerHTML = '<strong>Shared CNC progress</strong><progress max="100" value="0"></progress><output></output><small>Machine commands are controlled by the host.</small><button class="pcb-tool" type="button">Request CNC run</button>';
  document.querySelector('#cncViewport').prepend(cnc);
  let state, live = false, interval, busy = false, blocked = false, ready = false, selectedChat = workflowGuest ? 'general' : 'all';
  let point, pressed = false, lastRoom, chatSince = 0, chatSeeded = false, messages = [], chatDrawKey, roomKey, chatKey;
  const unread = new Map(), toasts = new Map();
  const tags = new Map();
  const allowed = (room) => !workflowGuest || !state?.permissions.blocked.includes(room);
  const currentState = () => state?.view === view() && (view() !== 'chat' || state.chatRoom === selectedChat);
  function isLocked() {
    return live && Boolean(currentState() && state?.solo && state.solo.id !== state.me || workflowGuest && view() === 'cnc' && state?.cnc?.job?.active);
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
          event.target.closest('[data-workflow-ui], .view-tabs-group, .statusbar, .workflow-chat nav, .workflow-chat ol') ||
          eventName === 'keydown' && ['Tab', 'Escape'].includes(event.key)) return;
      event.preventDefault(); event.stopImmediatePropagation();
    }, true);
  }
  function markers() {
    const target = canvas(), rect = target?.getBoundingClientRect(), shown = new Set();
    if (rect && !blocked && live && currentState()) for (const peer of state?.peers ?? []) {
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
  const action = (action, data = {}) => rpc('room-action', { room: view(), chatRoom: view() === 'chat' ? selectedChat : undefined, action, ...data });
  const maySolo = () => currentState() && !(view() === 'chat' && selectedChat === 'all');
  function tabActions() {
    if (!live || !state || blocked) return [];
    const solo = currentState() && state.solo;
    return [
      { id: solo && (solo.id === state.me || !workflowGuest) ? 'solo-end' : 'solo-request', type: 'solo',
        label: solo && (solo.id === state.me || !workflowGuest) ? 'End Solo Work Mode' : 'Solo Work Mode',
        disabled: !maySolo() || Boolean(state.ballot || solo && solo.id !== state.me && workflowGuest) },
      { id: 'chat', type: 'chat', label: 'Room chat', disabled: !allowed('chat') || view() === 'chat' },
    ];
  }
  const tabMenu = installWorkflowTabMenu({ actions: tabActions, choose: runRoomAction });
  function controls() {
    const room = view(), stateName = state?.rooms[room] ?? room, solo = currentState() && state?.solo, ballot = currentState() && state?.ballot;
    const notice = currentState() && state?.notice && Date.now() - state.notice.at < 5000 ? state.notice : undefined;
    const key = JSON.stringify([room, stateName, selectedChat, solo, ballot, notice?.id, state?.peers.map(({ id, name }) => [id, name]), live, blocked, allowed('chat')]);
    if (key === roomKey) return;
    roomKey = key;
    const button = (label, cmd) => `<button class="pcb-tool" type="button" data-room-action="${cmd}">${label}</button>`;
    const lockLabel = solo && (solo.id === state.me ? 'You are working solo' : `${solo.name} is working solo · read-only`);
    const voting = ballot && (ballot.tie ? 'Tied vote · host deciding' :
      `${ballot.name} requests Solo Work Mode · ${ballot.votes}/${ballot.count} voted`);
    const actions = `
      ${ballot?.canVote ? button('Allow solo', 'yes') + button('Vote no', 'no') : ''}
      ${solo && (solo.id === state?.me || !workflowGuest) ? button('End solo', 'solo-end') : ''}`;
    const label = lockLabel || voting || notice?.message || '';
    const peers = currentState() ? state?.peers ?? [] : [];
    banner.hidden = !live || !state || blocked || room === 'chat' || !peers.length && !label;
    roomControls.innerHTML = `<strong>${escape(stateName)}</strong>
      <span class="workflow-peers">${peers.map(({ name, color }) => `<span style="--peer:${colour(color)}">${escape(name)}</span>`).join('')}</span>
      <span class="workflow-room-label">${escape(label)}</span>${actions}`;
    chat.querySelector('.workflow-chat-room-actions').innerHTML = room === 'chat' ? `
      <span class="workflow-room-label">${escape(label)}</span>${actions}
      ${state && selectedChat !== 'all' && !solo && !ballot && maySolo() ? button('Solo Work Mode', 'solo-request') : ''}` : '';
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
    const target = room === 'project' ? 'general' : room;
    selectRoom(allowed(target) && target !== 'chat' ? target : 'general');
    switchView('chat'); renderChat();
  }
  async function runRoomAction(cmd) {
    try {
      if (cmd === 'chat') { navigateChat(view()); return; }
      if (!currentState()) return;
      await action(['yes', 'no'].includes(cmd) ? 'solo-vote' : cmd, { vote: state?.ballot?.id, yes: cmd === 'yes' });
      error.textContent = ''; if (view() === 'chat') chatReport(''); void poll();
    } catch (failure) {
      if (view() === 'chat') chatReport(failure.message);
      else { error.textContent = failure.message; banner.hidden = false; }
    }
  }
  banner.addEventListener('click', (event) => {
    const cmd = event.target.closest('[data-room-action]')?.dataset.roomAction;
    if (cmd) void runRoomAction(cmd);
  });
  const nav = chat.querySelector('.workflow-channel-list'), messageList = chat.querySelector('ol'), form = chat.querySelector('form');
  const chatReport = (message) => { chat.querySelector('output').textContent = message; };
  function onScreen(room) { return view() === 'chat' && (selectedChat === 'all' || selectedChat === room); }
  function closeToast(room) {
    const item = toasts.get(room);
    if (!item) return;
    clearTimeout(item.timer);
    item.element.remove(); toasts.delete(room);
  }
  function selectRoom(room) {
    if (room === selectedChat) return;
    selectedChat = room; point = undefined; roomKey = undefined;
    if (room === 'all') unread.clear(); else unread.delete(room);
    for (const topic of [...toasts.keys()]) if (room === 'all' || room === topic) closeToast(topic);
    markers(); controls(); void poll();
  }
  function receive(next, tab) {
    const rows = next.chat ?? [];
    const latest = new Map();
    for (const row of rows) {
      if (!chatSeeded || row.person === next.me || onScreen(row.room)) continue;
      unread.set(row.room, (unread.get(row.room) ?? 0) + 1);
      if (row.room === tab || tab === 'project' && row.room === 'general') latest.set(row.room, row);
    }
    for (const [room, row] of latest) {
      closeToast(room);
      if (toasts.size >= 3) closeToast(toasts.keys().next().value);
      const card = document.createElement('article');
      card.className = 'workflow-toast';
      card.innerHTML = `<button class="workflow-toast-open" type="button"><small></small><strong></strong><span></span></button>
        <button class="workflow-toast-dismiss" type="button" aria-label="Dismiss chat notification">×</button>`;
      card.querySelector('small').textContent = next.rooms[room] + ' chat';
      card.querySelector('strong').textContent = row.name;
      card.querySelector('span').textContent = row.body || row.attachment?.name || '';
      card.querySelector('.workflow-toast-open').onclick = () => { closeToast(room); navigateChat(room); };
      card.querySelector('.workflow-toast-dismiss').onclick = () => closeToast(room);
      notifications.append(card);
      toasts.set(room, { element: card, timer: setTimeout(() => closeToast(room), 7000) });
    }
    if (!blocked) chatSeeded = true;
    chatSince = next.chatCursor;
    messages = [...messages, ...rows].slice(-500);
  }
  function renderChat() {
    if (view() !== 'chat') return;
    form.hidden = !state || !live;
    if (!state || !live) { chatReport('Start Citadela Workflow from Project to chat.'); return; }
    if (!allowed(selectedChat) && selectedChat !== 'all') selectedChat = 'general';
    const rooms = [...(workflowGuest ? [] : [['all', 'All rooms']]),
      ...Object.entries(state.rooms).filter(([id]) => id !== 'chat' && allowed(id))];
    form.elements.text.readOnly = isLocked();
    form.elements.attachment.disabled = isLocked();
    if (isLocked()) form.querySelector('button').disabled = true;
    else if (!form.hasAttribute('aria-busy')) form.querySelector('button').disabled = false;
    const navKey = JSON.stringify([rooms, selectedChat, [...unread]]);
    if (navKey !== chatKey) {
      chatKey = navKey;
      nav.innerHTML = rooms.map(([id, label]) => `<button type="button" aria-pressed="${selectedChat === id}" data-chat-room="${escape(id)}"><span aria-hidden="true">#</span>${escape(label)}${unread.has(id) ? `<b>${unread.get(id)}</b>` : ''}</button>`).join('');
      chat.querySelector('main header small').textContent = selectedChat === 'all' ? 'All rooms · messages you send go to Project' : state.rooms[selectedChat];
    }
    const matching = messages.filter((row) => selectedChat === 'all' || row.room === selectedChat);
    const listKey = [selectedChat, matching.length, matching.at(-1)?.seq].join('/');
    if (listKey === chatDrawKey) return;
    chatDrawKey = listKey;
    const end = messageList.scrollHeight - messageList.scrollTop - messageList.clientHeight < 70;
    messageList.innerHTML = matching.map((row) => `<li data-self="${row.person === state.me}"><span class="workflow-chat-avatar" style="--peer:${colour(row.color)}" aria-hidden="true">${escape(row.name.slice(0, 1).toUpperCase())}</span><div class="workflow-chat-bubble"><strong style="--peer:${colour(row.color)}">${escape(row.name)}</strong>
      ${selectedChat === 'all' ? `<small>${escape(state.rooms[row.room])}</small>` : ''}<time>${escape(new Date(row.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))}</time>
      ${row.body ? `<p>${escape(row.body)}</p>` : ''}${row.attachment ? `<button class="pcb-tool" data-chat-file="${escape(row.attachment.id)}">${escape(row.attachment.name)}</button>` : ''}</div></li>`).join('') ||
      '<li class="workflow-chat-empty">No messages in this room yet.</li>';
    if (end) messageList.scrollTop = messageList.scrollHeight;
  }
  chat.addEventListener('click', async (event) => {
    const room = event.target.closest('[data-chat-room]')?.dataset.chatRoom;
    if (room) { selectRoom(room); renderChat(); }
    const cmd = event.target.closest('[data-room-action]')?.dataset.roomAction;
    if (cmd) void runRoomAction(cmd);
    const id = event.target.closest('[data-chat-file]')?.dataset.chatFile;
    if (!id) return;
    try {
      if (workflowGuest) {
        const link = document.createElement('a');
        link.href = '/api/attachment/' + encodeURIComponent(id); link.download = ''; link.click();
      } else {
        const file = await rpc('attachment', { id });
        await saveCitadelaBlob(file.name, new Blob([file.bytes]));
      }
    } catch (failure) { chatReport(failure.message); }
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const send = form.querySelector('button'), fields = form.elements;
    if (send.disabled) return;
    send.disabled = true; form.setAttribute('aria-busy', 'true');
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
      form.reset(); form.querySelector('.workflow-file-name').textContent = ''; chatReport(''); void poll();
    } catch (failure) { chatReport(failure.message); }
    finally { form.removeAttribute('aria-busy'); send.disabled = isLocked(); }
  });
  form.elements.attachment.addEventListener('change', () => {
    form.querySelector('.workflow-file-name').textContent = form.elements.attachment.files[0]?.name ?? '';
  });
  async function poll() {
    if (!live || busy) return;
    busy = true;
    const room = view(), chatRoom = room === 'chat' ? selectedChat : undefined;
    try {
      const includeChat = !blocked;
      const next = await rpc('room', { view: room, chatRoom, fullscreen: Boolean(document.fullscreenElement), chatSince, includeChat,
        pointer: point?.area === room && point, code: room === 'ide' && getIde()?.workflowCaret() });
      if (!live || room !== view() || room === 'chat' && chatRoom !== selectedChat) return;
      state = next; fullscreenGate();
      if (includeChat && !blocked) receive(next, room);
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
    async postBuilderMessage(room, text) {
      if (!live || !state) throw new Error('Start Citadela Workflow before posting to a room.');
      if (!Object.hasOwn(state.rooms, room)) throw new Error('That Workflow room is unavailable.');
      await action('message', { room, text });
      void poll();
    },
    start() { live = true; ready = !workflowGuest; state = undefined; chatSince = 0; chatSeeded = false; messages = []; unread.clear(); chatDrawKey = undefined;
      fullscreenGate(); clearInterval(interval); interval = setInterval(poll, 170); void poll(); },
    stop() { live = false; clearInterval(interval); state = undefined; tabMenu.dismiss();
      for (const room of toasts.keys()) closeToast(room);
      controls(); markers(); fullscreenGate(); renderChat(); reportCnc(); },
    ready() { ready = true; chrome.inert = blocked; },
    allows: allowed, blocked: () => blocked,
    viewChanged() { const next = view(); if (next !== lastRoom) { point = undefined; lastRoom = next; tabMenu.dismiss(); }
      if (next === 'chat') { if (selectedChat === 'all') unread.clear(); else unread.delete(selectedChat); }
      void poll(); renderChat(); reportCnc(); },
  };
}
