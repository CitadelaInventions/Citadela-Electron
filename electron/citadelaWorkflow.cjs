const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs/promises');
const { networkInterfaces } = require('node:os');
const { randomBytes, randomInt, createHash } = require('node:crypto');
const { ipcMain, dialog, app, shell } = require('electron');
const { makeRooms, rooms: roomNames, canEnter, policy } = require('./workflowRooms.cjs');
const { createWorkflowDiscovery, workflowOrigin } = require('./workflowDiscovery.cjs');

const rosterLimit = 50, maximum = 88 * 1024 ** 2, dormant = 90_000;
const token = () => randomBytes(24).toString('base64url');
const pinCode = () => String(randomInt(0, 1000000)).padStart(6, '0');
const deviceHash = (key) => typeof key === 'string' && /^[A-Za-z0-9_-]{32}$/.test(key) ?
  createHash('sha256').update(key).digest('hex') : undefined;
const cookie = (req, name) => (req.headers.cookie ?? '').split(';').map((part) => part.trim())
  .find((part) => part.startsWith(name + '='))?.slice(name.length + 1);
const fileName = (name) => typeof name === 'string' && name.length <= 180 &&
  /^[\p{L}\p{N} ._()@+/-]+$/u.test(name) &&
  name.split('/').every((part) => part && !['.', '..', '__proto__', 'constructor', 'prototype'].includes(part));
const valueBytes = (value) => typeof value === 'string' ? Buffer.byteLength(value) :
  value && typeof value.b64 === 'string' && value.b64.length % 4 === 0 && /^[A-Za-z0-9+/]*={0,2}$/.test(value.b64) ?
    Buffer.byteLength(value.b64, 'base64') : -1;
const jsonFiles = new Set(['planning/board.json', 'documentation/document.json', 'circuits/schematic.json',
  'pcb/board.json', 'simulation/3d-view.json', 'ide/settings.json', 'mechanical/gear-train.json',
  'plotter/paper.json', 'engineering/model.cieng', 'modeling/solids.json', 'aerodynamics/wind-tunnel.json',
  'cnc/design.json', 'liquidity/settings.json', 'thermal/settings.json', 'cnc/program.json']);
const local = /^(127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+)$/;
const adapters = () => [{ name: 'This PC only', address: '127.0.0.1' },
  ...Object.entries(networkInterfaces()).flatMap(([name, list]) => (list ?? [])
    .filter(({ family, address, internal }) => !internal && family === 'IPv4' && local.test(address))
    .map(({ address }) => ({ name, address })))];
const types = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.css': 'text/css',
  '.wasm': 'application/wasm', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.json': 'application/json', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ico': 'image/x-icon' };
const services = {
  models: 'metadata', plan: 'circuit', planCompact: 'circuit', planGroups: 'circuit', planEdit: 'circuit',
  design: 'circuit', firmware: 'circuit', generate: 'circuit', shapeProgram: 'shape',
  cancelShape: 'shape', documentation: 'documentation', draft: 'sketch',
};
const labels = { circuit: 'Schematic AI', shape: 'AI Shape Builder', documentation: 'Documentation AI', sketch: 'IDE Sketch AI' };
function fail(status, message) { throw Object.assign(new Error(message), { status }); }
function reply(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(value));
}
async function readJson(req, limit) {
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '')) fail(415, 'Use JSON.');
  if (Number(req.headers['content-length']) > limit) fail(413, 'Request exceeds the workspace limit.');
  const data = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > limit) fail(413, 'Request exceeds the workspace limit.');
    data.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(data, length)); } catch { fail(400, 'Invalid request.'); }
}

function createSharedProject(entries = []) {
  const files = new Map();
  let revision = 0, bytes = 0;
  function exchange(input, author) {
    const { since, changes = [] } = input ?? {};
    if (!Number.isSafeInteger(since) || since < 0 || since > revision || !Array.isArray(changes) || changes.length > 200) {
      fail(400, 'Invalid project revision.');
    }
    const unique = new Set(), conflicts = [], accepted = [], planned = [];
    let projectedBytes = bytes, projectedCount = [...files.values()].filter(({ value }) => value !== null).length;
    for (const change of changes) {
      if (!change || !fileName(change.name) || unique.has(change.name) || !Number.isSafeInteger(change.rev) || change.rev < 0) fail(400, 'Invalid project file.');
      const { name, value } = change;
      unique.add(name);
      const size = value === null ? 0 : valueBytes(value);
      if (size < 0 || size > 64 * 1024 ** 2) fail(413, 'Project file exceeds 64 MB.');
      if (value !== null && jsonFiles.has(name)) {
        let parsed;
        try { if (typeof value !== 'string') throw new Error(); parsed = JSON.parse(value); }
        catch { fail(400, `Invalid Citadela project data in ${name}.`); }
        if (name === 'circuits/schematic.json' && (!Array.isArray(parsed?.components) || !Array.isArray(parsed?.wires))) {
          fail(400, 'The shared schematic is missing its components or wire list.');
        }
      }
      if (name === 'circuits/schematic.json' && value === null) fail(400, 'The shared schematic cannot be removed.');
      const prior = files.get(name);
      if (change.rev !== (prior?.rev ?? 0)) { conflicts.push({ name, rev: prior?.rev ?? 0, value: prior?.value ?? null, author: prior?.author }); continue; }
      if (!prior && value === null) continue;
      planned.push({ name, value, size });
      projectedBytes += size - (prior?.size ?? 0);
      projectedCount += (value === null ? 0 : 1) - (prior && prior.value !== null ? 1 : 0);
    }
    if (projectedBytes > 64 * 1024 ** 2 || projectedCount > 200 || files.size + planned.length > 4096) fail(413, 'Shared project exceeds its archive limit.');
    if (planned.length) revision++;
    for (const item of planned) { files.set(item.name, { ...item, rev: revision, author }); accepted.push(item.name); }
    bytes = projectedBytes;
    return { cursor: revision, accepted, conflicts,
      updates: [...files.values()].filter((item) => item.rev > since && item.author !== author)
        .map(({ name, value, rev, author }) => ({ name, value, rev, author })) };
  }
  exchange({ since: 0, changes: entries.map(([name, value]) => ({ name, value, rev: 0 })) }, 'initial');
  return { exchange, file: (name) => files.get(name) };
}

function bindCitadelaWorkflow(getWindow, trusted, machine) {
  const staticRoot = path.join(__dirname, '..', 'dist');
  let server, listenerOrigin, endpoint, secret, project, rooms, projectId, starting = false, transfers = 0, activeAi = 0;
  const discovery = createWorkflowDiscovery(adapters, () => endpoint);
  const users = new Map(), pending = new Map(), sockets = new Set();
  const attempts = new Map();
  let failures = [], devicePermissions = {}, trustWrites = Promise.resolve(), chatWrites = Promise.resolve();
  const trustPath = () => path.join(app.getPath('userData'), 'workflow-devices.json');
  function remember(user) {
    if (!user.device || !projectId) return Promise.resolve();
    const key = projectId + '/' + user.device;
    if (user.permissions.trusted) devicePermissions[key] = user.permissions;
    else delete devicePermissions[key];
    const snapshot = JSON.stringify(devicePermissions);
    trustWrites = trustWrites.catch(() => {}).then(async () => {
      const tmp = trustPath() + '.tmp';
      await fs.writeFile(tmp, snapshot);
      await fs.rename(tmp, trustPath());
    });
    return trustWrites;
  }
  function checkPin(req, input) {
    const currentTime = Date.now(), limit = currentTime - 300000;
    const address = req.socket.remoteAddress, fromAddress = (attempts.get(address) ?? []).filter((time) => time > limit);
    failures = failures.filter((time) => time > limit);
    if (fromAddress.length >= 8 || failures.length >= 80) fail(429, 'Too many incorrect PIN attempts. Try again in a few minutes.');
    if (input !== secret) {
      attempts.set(address, [...fromAddress, currentTime]); failures.push(currentTime);
      fail(403, 'Enter the current 6-digit PIN.');
    }
  }
  async function askTie({ name, room, label }) {
    const win = getWindow();
    if (!win || win.isDestroyed()) return false;
    const { response } = await dialog.showMessageBox(win, { type: 'question', title: 'Tied Solo Work Mode vote',
      message: `Allow ${name} to work solo in ${label ?? roomNames[room]}?`,
      buttons: ['Decline', 'Allow Solo Work Mode'], defaultId: 0, cancelId: 0, noLink: true });
    return response === 1;
  }
  async function requestCnc(person, program) {
    const win = getWindow();
    if (!win || win.isDestroyed()) return false;
    const { response } = await dialog.showMessageBox(win, { type: 'question', title: 'Workflow CNC request',
      message: `${person.name} requests a CNC run`, detail: 'Open CNC to review the shared G-code. Start only after checking the machine setup and toolpath.',
      buttons: ['Decline', 'Review on host'], defaultId: 0, cancelId: 0, noLink: true });
    if (response !== 1 || !alive(person) || machine()?.job?.active || project?.file('cnc/program.nc')?.rev !== program.rev) return false;
    win.webContents.send('workflow:cnc-review', person.name);
    return true;
  }
  function stop(closeListener = false) {
    const prior = server;
    if (rooms) chatWrites = rooms.flush().catch(() => {});
    endpoint = secret = project = rooms = projectId = undefined;
    attempts.clear(); failures = [];
    users.clear();
    for (const work of pending.values()) work.finish(undefined, 'The workflow was stopped.');
    if (closeListener && prior) {
      server = listenerOrigin = undefined;
      prior.close();
      for (const socket of sockets) socket.destroy();
    }
  }
  const alive = (user) => users.get(user.session) === user && user.state === 'active';
  function detail() {
    const now = Date.now();
    for (const [session, user] of users) if (now - user.seen > dormant) {
      users.delete(session);
      for (const work of pending.values()) if (work.user === user) work.finish(undefined, 'The collaborator disconnected.');
    }
    return { adapters: adapters(), url: endpoint && `${endpoint}/`, pin: secret, rooms: roomNames,
      users: [...users.values()].map(({ id, name, state, view, activity, seen, permissions }) => ({ id, name, state, view, activity, seen, permissions })) };
  }
  function current(req) {
    return users.get(cookie(req, 'ctWorkflow'));
  }
  function presence(user, input, result) {
    user.view = canEnter(user, input.view) ? input.view : '';
    if (result.accepted.length) {
      user.activity = 'Edited ' + [...new Set(result.accepted.slice(0, 6).map((name) => name.split('/')[0]))].join(', ');
      user.edited = Date.now();
    } else if (Date.now() - (user.edited ?? 0) > 8000) user.activity = 'Viewing';
  }
  async function asset(res, route, user) {
    const landing = { '/': 'join.html', '/join.js': 'join.js', '/join.css': 'join.css' }[route];
    let filename;
    if (landing) filename = path.join(__dirname, 'workflow', landing);
    else {
      if (route === '/workbench/' && !user) { res.writeHead(303, { Location: '/?left=1' }).end(); return; }
      if (!user || user.state === 'waiting') fail(401, 'Join the workflow first.');
      const relative = route === '/workbench/' ? 'index.html' : route.slice('/workbench/'.length);
      if (!route.startsWith('/workbench/') || !/^[a-z0-9._/-]+$/i.test(relative) || relative.split('/').some((part) => !part || part.startsWith('.'))) fail(404, 'Not found.');
      filename = path.join(staticRoot, relative);
    }
    const type = types[path.extname(filename)];
    if (!type) fail(404, 'Not found.');
    const data = await fs.readFile(filename).catch(() => fail(404, 'Not found.'));
    if (/^workflowCadWorker-[\w-]+\.js$/.test(path.basename(filename))) {
      // OpenCascade's Embind creates JavaScript wrappers inside its isolated worker.
      res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'; connect-src 'self'");
    }
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': route.includes('/assets/') ? 'private, max-age=3600' : 'no-store' }).end(data);
  }
  async function approve(user, input) {
    const kind = input?.kind;
    if (!Object.hasOwn(labels, kind) || typeof input.prompt !== 'string' || input.prompt.length > 3500) fail(400, 'Invalid AI request.');
    if (!canEnter(user, { circuit: 'schematic', shape: 'model', documentation: 'documentation', sketch: 'ide' }[kind])) fail(403, 'The host has blocked access to this tab.');
    if (user.asking || Date.now() - (user.lastAsk ?? 0) < 4000) fail(429, 'An approval is already pending or was just requested.');
    const win = getWindow();
    if (!win || win.isDestroyed()) fail(503, 'The host window is unavailable.');
    user.asking = true; user.lastAsk = Date.now();
    try {
      const { response } = await dialog.showMessageBox(win, { type: 'question', title: 'Citadela Workflow',
        message: `${user.name} requests ${labels[kind]}`, detail: input.prompt.slice(0, 420),
        buttons: ['Decline', 'Allow this task'], defaultId: 0, cancelId: 0, noLink: true });
      if (response !== 1 || !alive(user)) fail(403, 'The host declined this AI task.');
      const grant = token();
      user.grants.set(kind, { grant, expires: Date.now() + 10 * 60_000, remaining: 22 });
      return { grant };
    } finally { user.asking = false; }
  }
  async function service(user, input) {
    const kind = Object.hasOwn(services, input?.method) && services[input.method];
    if (!kind || !Array.isArray(input.args) || input.args.length > 7) fail(400, 'Unknown workflow service.');
    if (kind !== 'metadata') {
      if (!canEnter(user, { circuit: 'schematic', shape: 'model', documentation: 'documentation', sketch: 'ide' }[kind])) fail(403, 'The host has blocked access to this tab.');
      const grant = user.grants.get(kind);
      if (!grant || grant.grant !== input.grant || grant.expires < Date.now() || grant.remaining <= 0) fail(403, 'Ask the host to approve this AI task.');
      if (input.method !== 'cancelShape' && (user.busy || activeAi >= 2)) fail(429, 'Wait for the current host AI tasks.');
      grant.remaining--;
    }
    const id = token(), win = getWindow();
    if (!win || win.isDestroyed() || pending.size >= 24) fail(503, 'The host services are busy.');
    const count = kind !== 'metadata' && input.method !== 'cancelShape';
    if (count) { activeAi++; user.busy = true; user.activity = labels[kind]; user.edited = Date.now(); }
    try {
      return await new Promise((resolve, reject) => {
        const timer = setTimeout(() => finish(undefined, 'The host AI request timed out.'), 345_000);
        function finish(value, error) {
          clearTimeout(timer); pending.delete(id);
          if (error || !alive(user)) reject(new Error(error || 'The workflow connection ended.'));
          else resolve(value);
        }
        pending.set(id, { user, finish });
        win.webContents.send('workflow:service', id, user.id, input.method, input.args);
      });
    } finally { if (count) { activeAi--; user.busy = false; } }
  }
  async function handle(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; worker-src 'self' blob:; connect-src 'self' blob: data:; frame-src http: https:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    if (!listenerOrigin || req.headers.host !== new URL(listenerOrigin).host) fail(404, 'Not found.');
    const route = req.url.split('?')[0], user = current(req);
    if (req.method === 'POST' && req.headers.origin !== listenerOrigin) fail(403, 'Open the workflow from its invitation link.');
    if (req.method === 'GET' && route === '/api/lobby') {
      reply(res, 200, { hosting: Boolean(endpoint), hosts: discovery.list() }); return;
    }
    if (req.method === 'POST' && route === '/api/join') {
      if (!endpoint) fail(409, 'This host has not started a Workflow session.');
      const input = await readJson(req, 2048);
      if (user && input?.rejoin !== true) { user.seen = Date.now(); reply(res, 200, { state: user.state }); return; }
      const name = typeof input?.name === 'string' ? input.name.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 45) : '';
      checkPin(req, input?.code);
      if (!name) fail(400, 'Enter a display name.');
      if (user) {
        users.delete(user.session);
        for (const work of pending.values()) if (work.user === user) work.finish(undefined, 'The collaborator rejoined.');
      }
      detail();
      if (users.size >= rosterLimit) fail(429, 'This workspace has 50 participants.');
      const session = token();
      const deviceKey = deviceHash(cookie(req, 'ctWorkflowDevice')) ? cookie(req, 'ctWorkflowDevice') : token();
      const device = deviceHash(deviceKey);
      const permissions = policy(devicePermissions[projectId + '/' + device]);
      const state = permissions.trusted ? 'active' : 'waiting';
      users.set(session, { id: token(), session, name, state, seen: Date.now(), grants: new Map(), device, permissions, color: rooms.colour(users.size) });
      res.setHeader('Set-Cookie', [`ctWorkflow=${session}; Path=/; HttpOnly; SameSite=Strict`,
        `ctWorkflowDevice=${deviceKey}; Path=/; HttpOnly; SameSite=Strict; Max-Age=15552000`]);
      reply(res, 200, { state }); return;
    }
    if (req.method === 'GET' && route === '/api/access') {
      if (!user) fail(401, 'Use the current invitation.');
      user.seen = Date.now(); reply(res, 200, { state: user.state }); return;
    }
    if (req.method === 'GET' && route.startsWith('/api/attachment/')) {
      if (!user || !alive(user) || user.permissions.fullscreen && !user.fullscreen) fail(403, 'This attachment is unavailable.');
      const item = await rooms.attachment(user, route.split('/').at(-1));
      if (!alive(user)) fail(403, 'This attachment is unavailable.');
      res.writeHead(200, { 'Content-Type': 'application/octet-stream',
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(item.name).replace(/['()]/g, (c) => '%' + c.charCodeAt(0).toString(16))}` }).end(item.data);
      return;
    }
    if (req.method === 'GET' && !route.startsWith('/api/')) { await asset(res, route, user); return; }
    if (req.method !== 'POST' || !user) fail(401, 'Join the workflow first.');
    user.seen = Date.now();
    if (!alive(user)) fail(423, user.state === 'waiting' ? 'Waiting for the host to admit you.' : 'The host paused your connection.');
    if (route === '/api/room') {
      const input = await readJson(req, 5000);
      if (!alive(user)) fail(423, 'This connection is paused.');
      reply(res, 200, rooms.state(user, input ?? {}));
    } else if (route === '/api/sync') {
      if (user.syncing || Number(req.headers['content-length']) > 1_000_000 && transfers >= 3) fail(429, 'The workflow is busy. Retrying shortly.');
      user.syncing = true;
      const large = Number(req.headers['content-length']) > 1_000_000;
      if (large) transfers++;
      try {
        const input = await readJson(req, maximum);
        if (!alive(user)) fail(423, 'This connection is paused.');
        if (user.permissions.fullscreen && !user.fullscreen) fail(423, 'Enter fullscreen to use this workspace.');
        rooms.sweep();
        const changes = Array.isArray(input?.changes) ? input.changes : [];
        const rejected = changes.filter((change) => typeof change?.name === 'string' && !rooms.writeAllowed(user, change.name));
        const result = project.exchange({ ...input, changes: changes.filter((change) => !rejected.includes(change)) }, user.id);
        result.held = rejected.map(({ name }) => name);
        presence(user, input, result);
        result.activity = user.events?.splice(0) ?? [];
        reply(res, 200, result);
      } finally { if (large) transfers--; user.syncing = false; }
    } else if (route === '/api/room-action' || route === '/api/review') {
      const input = await readJson(req, 11_000_000);
      if (!alive(user) || user.permissions.fullscreen && !user.fullscreen) fail(423, 'Enter fullscreen to use this workspace.');
      reply(res, 200, route === '/api/review' ? rooms.review(user, input?.key) : await rooms.act(user, input ?? {}, project));
    } else if (route === '/api/approve') {
      const input = await readJson(req, 5000);
      if (user.permissions.fullscreen && !user.fullscreen) fail(423, 'Enter fullscreen to use this workspace.');
      if ([...users.values()].filter((entry) => entry.asking).length >= 5) fail(429, 'Wait for the host to review existing requests.');
      reply(res, 200, await approve(user, input));
    } else if (route === '/api/service') {
      const input = await readJson(req, 1_000_000);
      if (!alive(user)) fail(423, 'This connection is paused.');
      if (user.permissions.fullscreen && !user.fullscreen) fail(423, 'Enter fullscreen to use this workspace.');
      reply(res, 200, await service(user, input));
    } else fail(404, 'Not found.');
  }

  ipcMain.handle('workflow:host', async (event, name, input) => {
    if (!trusted(event)) fail(403, 'Open Project in Citadela.');
    if (name === 'status') return detail();
    if (name === 'discover') return { hosts: discovery.list() };
    if (name === 'join-browser') {
      const origin = workflowOrigin(input?.address);
      if (!origin) fail(400, 'Enter a local Workflow address.');
      const url = new URL(origin);
      const nick = String(input?.nickname ?? '').trim().slice(0, 45);
      if (nick) url.searchParams.set('nick', nick);
      await shell.openExternal(url.href);
      return true;
    }
    if (name === 'start') {
      if (endpoint || starting) fail(409, 'A workflow is already open.');
      if (!adapters().some(({ address }) => address === input.address) || !Array.isArray(input.files)) fail(400, 'Choose a LAN address.');
      starting = true;
      if (listenerOrigin && new URL(listenerOrigin).hostname !== input.address) stop(true);
      const next = server ?? http.createServer({ requestTimeout: 45_000, headersTimeout: 12_000, maxHeaderSize: 8192 }, (req, res) => {
        void handle(req, res).catch((error) => { if (!res.headersSent) reply(res, error.status ?? 400, { error: error.message }); });
      });
      try {
        project = createSharedProject(input.files);
        const plan = project.file('planning/board.json')?.value;
        const planId = typeof plan === 'string' ? JSON.parse(plan)?.id : null;
        projectId = createHash('sha256').update(typeof planId === 'string' && planId ? planId : token()).digest('hex');
        await trustWrites.catch(() => {});
        try { devicePermissions = JSON.parse(await fs.readFile(trustPath(), 'utf8')) ?? {}; } catch { devicePermissions = {}; }
        await chatWrites;
        rooms = makeRooms({ users: () => users.values(), machine, askTie, requestCnc, fail,
          storage: typeof planId === 'string' && planId ? path.join(app.getPath('userData'), 'Workflow Chat', projectId) : undefined });
        await rooms.restore();
        const listen = (port) => new Promise((resolve, reject) => {
          next.once('error', reject);
          next.listen(port, input.address, () => { next.removeListener('error', reject); resolve(); });
        });
        if (!server) {
          next.maxConnections = 300;
          next.on('connection', (socket) => { sockets.add(socket); socket.once('close', () => sockets.delete(socket)); });
          try { await listen(8766); } catch (error) {
            if (error.code !== 'EADDRINUSE') throw error;
            await listen(0);
          }
          next.on('error', () => stop(true));
          server = next;
          listenerOrigin = `http://${input.address}:${next.address().port}`;
        }
        secret = pinCode();
        endpoint = listenerOrigin;
        discovery.announce();
      } finally { starting = false; }
      return detail();
    }
    if (name === 'stop') { stop(); return detail(); }
    if (!endpoint) fail(409, 'Start Citadela Workflow first.');
    if (name === 'room') return rooms.state(rooms.owner, input ?? {});
    if (name === 'room-action') return rooms.act(rooms.owner, input ?? {}, project);
    if (name === 'review') return rooms.review(rooms.owner, input?.key);
    if (name === 'attachment') { const item = await rooms.attachment(rooms.owner, input?.id); return { name: item.name, bytes: new Uint8Array(item.data) }; }
    if (name === 'sync') {
      rooms.sweep();
      const changes = input.changes ?? [], permitted = changes.filter(({ name }) => rooms.writeAllowed(rooms.owner, name));
      return { ...project.exchange({ ...input, changes: permitted }, 'host'), held: changes.filter((change) => !permitted.includes(change)).map(({ name }) => name) };
    }
    if (name === 'invite') { secret = pinCode(); attempts.clear(); failures = []; return detail(); }
    const user = [...users.values()].find((entry) => entry.id === (typeof input === 'string' ? input : input?.id));
    if (!user) fail(404, 'That collaborator left.');
    if (name === 'permissions') {
      user.permissions = policy(input.permissions);
      if (user.permissions.trusted && user.state === 'waiting') user.state = 'active';
      await remember(user);
    } else if (['admit', 'resume'].includes(name)) user.state = 'active';
    else if (name === 'pause' || name === 'disconnect') {
      user.state = 'paused'; user.grants.clear();
      if (name === 'disconnect') { users.delete(user.session); user.permissions.trusted = false; await remember(user); }
      for (const work of pending.values()) if (work.user === user) work.finish(undefined, 'Your connection was paused or disconnected.');
    } else fail(400, 'Unknown workflow control.');
    return detail();
  });
  ipcMain.on('workflow:service-result', (event, id, result) => {
    if (trusted(event)) pending.get(id)?.finish(result?.value, result?.error);
  });
  ipcMain.on('workflow:service-progress', (event, id, type, entry) => {
    if (!trusted(event) || !['circuit', 'shape'].includes(type)) return;
    const user = pending.get(id)?.user;
    if (!user || !alive(user)) return;
    user.events ??= [];
    if (user.events.length >= 24) user.events.shift();
    user.events.push({ type, entry });
  });
  app.on('will-quit', () => { stop(true); discovery.close(); });
}

module.exports = { bindCitadelaWorkflow, createSharedProject };
