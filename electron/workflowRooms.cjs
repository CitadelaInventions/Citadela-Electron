const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');

const rooms = Object.freeze({ general: 'Project', planning: 'Planning', documentation: 'Documentation',
  schematic: 'Schematic', preview: '3D Preview', pcb: 'PCB', ide: 'Citadela IDE', engineering: 'Engineering',
  mechanical: 'Mechanical', model: '3D Modeling', assembly: '3D Assembly Core', aero: 'Aerodynamics', liquidity: 'Liquidity',
  heat: 'Heat dissipation', designer: 'CNC Designer', cnc: 'CNC', optical: 'Optical Inspection',
  plotter: 'Plotter Scribble', project: 'Project files', browser: 'Browser', chat: 'Project Chat' });
const roots = { planning: 'planning', documentation: 'documentation', circuits: 'schematic', simulation: 'preview',
  pcb: 'pcb', ide: 'ide', engineering: 'engineering', mechanical: 'mechanical', modeling: 'model', aerodynamics: 'aero',
  assembly: 'assembly', liquidity: 'liquidity', thermal: 'heat', plotter: 'plotter' };
const fileRoom = (name) => {
  const [folder, file] = name.split('/');
  if (folder === 'cnc') return file === 'design.json' ? 'designer' : 'cnc';
  return Object.hasOwn(roots, folder) ? roots[folder] : 'project';
};
const text = (value, limit) => typeof value === 'string' ? value.replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim().slice(0, limit) : '';
const validRoom = (room) => typeof room === 'string' && Object.hasOwn(rooms, room);
const anchors = new Set(['data-block', 'data-component-id', 'data-trace-id', 'data-gear', 'data-wire-id']);
const policy = (input) => ({ trusted: Boolean(input?.trusted), fullscreen: input?.fullscreen !== false,
  blocked: Array.isArray(input?.blocked) ? [...new Set(input.blocked.filter((room) => validRoom(room) && room !== 'general'))] : [] });
const canEnter = (person, room) => validRoom(room) && !person.permissions?.blocked.includes(room);
const canChat = (person, room) => canEnter(person, 'chat') && canEnter(person, room);
const workspaceOf = (person) => person.view === 'chat' ? 'chat:' + (person.chatRoom ?? 'general') : person.view;
const allowedChatRoom = (person, room) => room === 'all' ? person.id === 'host' : room !== 'chat' && canChat(person, room);
const colour = (i) => ['#087f71', '#885ad1', '#b64f71', '#246ea5', '#a76412', '#4f7c22', '#b34b35', '#4262bc'][i % 8];
const host = () => ({ id: 'host', name: 'Host', state: 'active', color: '#117468', permissions: policy({ fullscreen: false }) });

function makeRooms({ users, machine, askTie, requestCnc, storage, fail }) {
  const owner = host(), votes = new Map(), solo = new Map(), notices = new Map(), conflicts = new Map(), files = new Map();
  const messages = [];
  let seq = 0, bytes = 0, localSeq = 0, cncRequest, cncOperator, writing = Promise.resolve();
  const index = storage && path.join(storage, 'messages.json');
  const attachmentPath = (id) => path.join(storage, id + '.bin');
  async function restore() {
    if (!storage) return;
    try {
      if ((await fs.stat(index)).size > 10_000_000) return;
      const saved = JSON.parse(await fs.readFile(index, 'utf8'));
      if (!Array.isArray(saved)) return;
      for (const row of saved.slice(-500)) {
        if (!row || !validRoom(row.room) || !Number.isSafeInteger(row.seq)) continue;
        const item = row.attachment;
        if (item && /^[a-f0-9-]{36}$/.test(item.id) && item.size > 0 && item.size <= 8_000_000 && bytes + item.size <= 64_000_000) {
          const stat = await fs.stat(attachmentPath(item.id)).catch(() => null);
          if (stat?.size === item.size) { files.set(item.id, { name: item.name, room: row.room, size: item.size }); bytes += item.size; }
        }
        if (item && !files.has(item.id)) delete row.attachment;
        messages.push(row); seq = Math.max(seq, row.seq);
      }
    } catch { /* A missing room log starts empty. */ }
  }
  function persist(item, data, expired) {
    if (!storage) return Promise.resolve();
    const snapshot = JSON.stringify(messages);
    writing = writing.catch(() => {}).then(async () => {
      await fs.mkdir(storage, { recursive: true });
      if (item) await fs.writeFile(attachmentPath(item.id), data);
      const temporary = index + '.tmp';
      await fs.writeFile(temporary, snapshot);
      await fs.rename(temporary, index);
      await Promise.all(expired.map((id) => fs.unlink(attachmentPath(id)).catch(() => {})));
      const detail = item && files.get(item.id);
      if (detail) delete detail.data;
    });
    return writing;
  }
  const people = () => [owner, ...users()];
  const find = (id) => people().find((person) => person.id === id);
  const present = (person, scope) => person.state === 'active' && workspaceOf(person) === scope &&
    Date.now() - (person.telemetry ?? 0) < 7000 && canEnter(person, person.view) && (person.fullscreen || !person.permissions.fullscreen);
  function setCursor(person, input) {
    person.telemetry = Date.now();
    person.fullscreen = input.fullscreen === true || person.id === 'host';
    const view = canEnter(person, input.view) ? input.view : '';
    person.view = view;
    person.chatRoom = view === 'chat' && allowedChatRoom(person, input.chatRoom) ? input.chatRoom : undefined;
    const normalized = (n) => typeof n === 'number' && n >= 0 && n <= 1;
    const anchor = input.pointer?.anchor;
    person.cursor = normalized(input.pointer?.x) && normalized(input.pointer?.y) ? { x: input.pointer.x, y: input.pointer.y,
      editing: Boolean(input.pointer.editing), area: text(input.pointer.area, 25),
      anchor: anchors.has(anchor?.attr) && normalized(anchor.x) && normalized(anchor.y) && text(anchor.id, 100) ?
        { attr: anchor.attr, id: text(anchor.id, 100), x: anchor.x, y: anchor.y } : undefined } : null;
    const code = input.code;
    person.code = view === 'ide' && code && ['cpp', 'python'].includes(code.language) && ['line', 'column', 'anchorLine', 'anchorColumn']
      .every((key) => Number.isInteger(code[key]) && code[key] >= 0 && code[key] < 100001) ?
      { language: code.language, line: code.line, column: code.column, anchorLine: code.anchorLine, anchorColumn: code.anchorColumn } : null;
    return person;
  }
  function notify(room, message) { notices.set(room, { message, id: ++localSeq, at: Date.now() }); }
  function decide(vote, allowed) {
    if (votes.get(vote.room) !== vote) return;
    votes.delete(vote.room);
    if (allowed && present(find(vote.owner) ?? {}, vote.room)) {
      solo.set(vote.room, vote.owner); notify(vote.room, `${vote.name} is working solo.`);
    } else notify(vote.room, `Solo Work Mode was not granted to ${vote.name}.`);
  }
  function evaluate(vote, now = Date.now()) {
    if (vote.tie) {
      if (now > vote.deadline + 90000) decide(vote, false);
      return;
    }
    if (!present(find(vote.owner) ?? {}, vote.room)) { decide(vote, false); return; }
    // Keep an electorate snapshot so switching tabs cannot change the denominator.
    const yes = [...vote.answers.values()].filter(Boolean).length, no = vote.answers.size - yes;
    if (yes > vote.members.size / 2) decide(vote, true);
    else if (no > vote.members.size / 2) decide(vote, false);
    else if (vote.answers.size === vote.members.size || now >= vote.deadline) {
      if (yes !== no) decide(vote, yes > no);
      else {
        vote.tie = true; notify(vote.room, 'The vote tied. Waiting for the host.');
        void askTie(vote).then((allowed) => decide(vote, allowed), () => decide(vote, false));
      }
    }
  }
  function sweep() {
    for (const [room, id] of solo) {
      if (present(find(id) ?? {}, room)) continue;
      solo.delete(room); notify(room, 'Solo Work Mode ended.');
    }
    for (const vote of votes.values()) evaluate(vote);
  }
  function writeAllowed(person, name) {
    const room = fileRoom(name);
    if (person.id !== 'host' && (!canEnter(person, room) || room === 'cnc' && machine()?.job?.active)) return false;
    return !solo.has(room) || solo.get(room) === person.id;
  }
  function reportConflict(person, input, get) {
    const current = get(input.name);
    if (!current || current.rev !== input.rev) return;
    if (current.author === person.id) return;
    if (JSON.stringify(input.local).length + JSON.stringify(current.value).length + JSON.stringify(input.base).length > 2_500_000) {
      fail(413, 'This large file can be reviewed on the editor that produced the conflict.');
    }
    const key = `${person.id}/${input.name}`;
    if (conflicts.size >= 24 && !conflicts.has(key)) fail(429, 'Resolve outstanding conflicts first.');
    conflicts.set(key, { key, name: input.name, rev: current.rev, local: input.local, base: input.base, shared: current.value,
      proposedBy: person.id, localName: person.name, sharedName: find(current.author)?.name ?? 'Shared project' });
  }
  function resolveConflict(person, input, project) {
    const record = conflicts.get(input.key);
    if (!record || person.id !== 'host' && record.proposedBy !== person.id) fail(404, 'This review was already resolved.');
    const current = project.file(record.name);
    if (current.rev !== record.rev) {
      Object.assign(record, { shared: current.value, rev: current.rev, sharedName: find(current.author)?.name ?? 'Shared project' });
      fail(409, 'A newer revision arrived. Review both changes again.');
    }
    if (!writeAllowed(person, record.name)) fail(423, 'This room is read-only.');
    // Use a review author id so both participants receive the chosen value.
    const result = project.exchange({ since: record.rev, changes: [{ name: record.name, value: input.value, rev: record.rev }] }, 'review');
    conflicts.delete(record.key);
    return { name: record.name, rev: result.cursor };
  }
  function post(person, input) {
    const { room, attachment } = input;
    if (!canChat(person, room)) fail(403, 'This chat room is unavailable.');
    sweep();
    const holder = solo.get('chat:' + room);
    if (holder && holder !== person.id) fail(423, 'This chat room is in Solo Work Mode.');
    if (Date.now() - (person.lastMessage ?? 0) < 380) fail(429, 'Wait a moment before posting again.');
    const body = text(input.text, 4000);
    if (!body && !attachment) fail(400, 'Enter a message or attach a file.');
    const message = { seq: ++seq, room, body, person: person.id, name: person.name, color: person.color, at: Date.now() };
    let data;
    if (attachment) {
      const { b64 } = attachment;
      const name = text(attachment.name, 120).replace(/[<>:"/\\|?*]/g, '_');
      if (!name || typeof b64 !== 'string' || b64.length % 4 || b64.length > 10_700_000 || !/^[A-Za-z0-9+/]*={0,2}$/.test(b64)) fail(413, 'Choose an attachment under 8 MB.');
      data = Buffer.from(b64, 'base64');
      const id = randomUUID();
      if (!data.length || data.length > 8_000_000) fail(413, 'Choose an attachment under 8 MB.');
      files.set(id, { name, room, data, size: data.length }); bytes += data.length;
      message.attachment = { id, name, size: data.length };
    }
    messages.push(message); person.lastMessage = Date.now();
    const expired = [];
    while (messages.length > 500 || bytes > 64_000_000) {
      const old = messages.shift()?.attachment;
      if (old) { bytes -= old.size; files.delete(old.id); expired.push(old.id); }
    }
    return storage ? persist(message.attachment, data, expired).then(() => message) : message;
  }
  function act(person, input, project) {
    const room = input.room;
    if (input.action === 'report-conflict') { reportConflict(person, input, project.file); return {}; }
    if (input.action === 'resolve-conflict') return resolveConflict(person, input, project);
    if (input.action === 'message') return post(person, input);
    if (input.action === 'cnc-request') {
      if (!canEnter(person, 'cnc') || !present(person, 'cnc')) fail(403, 'Open the CNC tab first.');
      const current = machine(), program = project.file('cnc/program.nc');
      if (cncRequest || current?.job?.active || !current?.connected || !program?.value) fail(409, 'Wait for the connected machine and a shared G-code program to be ready.');
      if (Date.now() - (person.lastCnc ?? 0) < 15000) fail(429, 'Wait before requesting another CNC run.');
      person.lastCnc = Date.now(); cncRequest = person.id;
      notify('cnc', `${person.name} asked the host to review the G-code.`);
      void requestCnc(person, program).then((accepted) => {
        if (accepted) cncOperator = { name: person.name, expires: Date.now() + 180000 };
        notify('cnc', accepted ? 'The host is reviewing the requested run.' : 'The host declined the CNC request.');
      }, () => notify('cnc', 'The CNC request could not be opened.'))
        .finally(() => { cncRequest = undefined; });
      return {};
    }
    if (!canEnter(person, room) || room === 'general' || room === 'chat' && !allowedChatRoom(person, person.chatRoom)) fail(403, 'Solo Work Mode is unavailable in this room.');
    if (room === 'chat' && input.chatRoom !== person.chatRoom) fail(409, 'Wait for the selected chat room to connect.');
    const scope = room === 'chat' ? workspaceOf(person) : room;
    if (scope === 'chat:all') fail(403, 'Choose a specific chat room for Solo Work Mode.');
    sweep();
    if (input.action === 'solo-end' && (solo.get(scope) === person.id || person.id === 'host' && solo.has(scope))) {
      solo.delete(scope); notify(scope, 'Solo Work Mode ended.'); return {};
    }
    if (!present(person, scope)) fail(409, 'Join this room before voting.');
    if (input.action === 'solo-request') {
      if (solo.has(scope) || votes.has(scope)) fail(409, 'A Solo Work Mode session or vote is already active.');
      person.lastVotes ??= new Map();
      if (Date.now() - (person.lastVotes.get(scope) ?? 0) < 7000) fail(429, 'Wait before opening another vote.');
      const vote = { id: ++localSeq, room: scope, label: room === 'chat' ? rooms[person.chatRoom] + ' chat' : rooms[room],
        owner: person.id, name: person.name, deadline: Date.now() + 30000,
        members: new Set(people().filter((peer) => present(peer, scope)).map((peer) => peer.id)), answers: new Map([[person.id, true]]) };
      person.lastVotes.set(scope, Date.now()); votes.set(scope, vote); evaluate(vote); return {};
    }
    const vote = votes.get(scope);
    if (input.action !== 'solo-vote' || typeof input.yes !== 'boolean' || !vote || vote.id !== input.vote || vote.tie ||
        !vote.members.has(person.id) || vote.answers.has(person.id)) fail(409, 'This ballot is unavailable.');
    vote.answers.set(person.id, input.yes); evaluate(vote); return {};
  }
  function state(person, input) {
    setCursor(person, input);
    sweep();
    if (person.permissions.fullscreen && !person.fullscreen) {
      return { peers: [], me: person.id, permissions: person.permissions, rooms, chat: [],
        chatCursor: Number.isSafeInteger(input.chatSince) ? input.chatSince : 0, conflicts: [] };
    }
    const peerRoom = workspaceOf(person);
    const peers = people().filter((other) => other.id !== person.id && present(other, peerRoom)).map(({ id, name, color, cursor, code }) => ({ id, name, color, cursor, code }));
    const vote = votes.get(peerRoom), holder = find(solo.get(peerRoom)), last = Number.isSafeInteger(input.chatSince) ? input.chatSince : 0;
    const job = machine();
    if (cncOperator && job?.job?.active) cncOperator.expires = Date.now() + 10000;
    const chat = input.includeChat ? messages.filter((row) => row.seq > last && canChat(person, row.room)) : [];
    return { peers, me: person.id, permissions: person.permissions, rooms, chat, view: person.view, chatRoom: person.chatRoom,
      chatCursor: input.includeChat ? seq : last,
      conflicts: [...conflicts.values()].filter((row) => person.id === 'host' || row.proposedBy === person.id).map(({ key, name, rev, localName, sharedName }) => ({ key, name, rev, localName, sharedName })),
      solo: holder && { id: holder.id, name: holder.name },
      ballot: vote && { id: vote.id, name: vote.name, yes: [...vote.answers.values()].filter(Boolean).length,
        votes: vote.answers.size, count: vote.members.size, deadline: vote.deadline, tie: Boolean(vote.tie),
        canVote: vote.members.has(person.id) && !vote.answers.has(person.id) && !vote.tie },
      notice: notices.get(peerRoom),
      cnc: canEnter(person, 'cnc') ? { ...job, requesting: Boolean(cncRequest), operator: cncOperator?.expires > Date.now() ? cncOperator.name : undefined } : undefined };
  }
  function attachment(person, id) {
    const item = files.get(id);
    if (!item || !canChat(person, item.room)) fail(404, 'This attachment is unavailable.');
    return item.data ? item : fs.readFile(attachmentPath(id)).then((data) => ({ ...item, data }));
  }
  return { owner, state, act, setCursor, writeAllowed, sweep, attachment, colour, restore, flush: () => writing,
    review(person, key) { const row = conflicts.get(key); if (!row || person.id !== 'host' && row.proposedBy !== person.id) fail(404, 'This review is unavailable.'); return row; } };
}
module.exports = { makeRooms, rooms, canEnter, policy, fileRoom };
