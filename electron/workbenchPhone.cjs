const http = require('node:http');
const path = require('node:path');
const { networkInterfaces } = require('node:os');
const { readFileSync } = require('node:fs');
const { randomBytes, timingSafeEqual } = require('node:crypto');
const { app, ipcMain } = require('electron');

const assets = new Map([
  ['/', ['text/html', 'phone.html']], ['/phone.css', ['text/css', 'phone.css']], ['/phone.js', ['application/javascript', 'phone.js']],
]);
const local = (ip) => /^(?:127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+)$/.test(ip);
function interfaces() {
  const found = Object.entries(networkInterfaces()).flatMap(([name, adapters]) => (adapters ?? []).filter(({ address, family, internal }) =>
    !internal && family === 'IPv4' && local(address)).map(({ address }) => ({ name, address })));
  return [...found, { name: 'This PC only', address: '127.0.0.1' }];
}
const token = () => randomBytes(24).toString('base64url');
function sameSecret(given, expected) {
  return typeof given === 'string' && typeof expected === 'string' && given.length === expected.length &&
    Buffer.byteLength(given) === expected.length && timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}
async function body(request) {
  if (!/^application\/json(?:;|$)/i.test(request.headers['content-type'] || '')) throw new Error('Use JSON for phone commands.');
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > 32_000) throw new Error('Phone command too large.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
function machineState(state, armed) {
  const safe = state?.homed && state?.work && state?.workArea && !state.positionUnverified;
  return { armed, connected: Boolean(state?.connected), state: state?.state || 'Disconnected',
    homed: Boolean(safe), work: state?.work, spindle: state?.spindle, workSystem: state?.workSystem };
}
function createWorkbenchPhone({ getWindow, controller, trusted }) {
  let server, endpoint, secret, session, state = {}, previous = '', surface, lastPair, armedUntil = 0, armedId, starting = false;
  let frame, frameTime = 0, frameWork, pointer, sendingMotion = false, pending = new Map(), sendId = 0;
  const peers = new Set(), sockets = new Set();
  const snapshot = () => ({ ...state, paired: Boolean(session), motion: Boolean(armedUntil > Date.now()) });
  const control = () => ({ url: endpoint && `${endpoint}/#pair=${secret}`, paired: Boolean(session),
    motion: armedUntil > Date.now(), interfaces: interfaces() });
  function push(force = false) {
    const data = JSON.stringify(snapshot());
    if (!force && data === previous) return;
    previous = data;
    for (const response of peers) {
      if (response.writableLength > 1_000_000) response.destroy();
      else response.write(`data: ${data}\n\n`);
    }
  }
  function releasePointer() {
    if (!pointer) return;
    const win = getWindow();
    if (win && !win.isDestroyed()) win.webContents.sendInputEvent({ type: 'mouseUp', button: pointer.button,
      x: pointer.x, y: pointer.y, clickCount: 1 });
    pointer = undefined;
  }
  function disarm(cancel = false) {
    const active = armedId !== undefined || sendingMotion;
    armedUntil = 0; armedId = undefined;
    if (cancel && active) void controller.command('cancel-jog').catch(() => {});
  }
  function revoke() {
    session = undefined; secret = token(); lastPair = 0;
    disarm(true); releasePointer();
    for (const response of peers) response.end();
    peers.clear();
    for (const request of pending.values()) request.reject(new Error('Phone access ended.'));
    pending = new Map();
  }
  async function stop() {
    const running = server;
    server = endpoint = undefined;
    revoke(); frame = surface = undefined; previous = ''; state = {};
    if (running?.listening) await new Promise((resolve) => {
      running.close(resolve);
      for (const socket of sockets) socket.destroy();
    });
  }
  function sendToWorkspace(input) {
    const win = getWindow();
    if (!win || win.isDestroyed()) throw new Error('The desktop workspace is unavailable.');
    if (pending.size >= 24) throw new Error('The desktop is busy.');
    const id = ++sendId;
    return new Promise((resolve, reject) => {
      const expiry = setTimeout(() => { pending.delete(id); reject(new Error('The desktop did not respond.')); }, 4500);
      pending.set(id, { resolve(value) { clearTimeout(expiry); resolve(value); }, reject(error) { clearTimeout(expiry); reject(error); } });
      win.webContents.send('phone:command', id, input);
    });
  }
  async function motion(input) {
    if (input.action === 'cancel-jog') {
      if (state.view !== 'cnc') throw new Error('Open the CNC workspace first.');
      disarm(); push();
      await controller.command('cancel-jog');
      return;
    }
    if (state.view !== 'cnc' || armedUntil <= Date.now()) throw new Error('Enable phone motion on the desktop while at the machine.');
    if (sendingMotion) throw new Error('Wait for the current command to finish.');
    const live = await controller.command('snapshot');
    if (armedUntil <= Date.now() || state.view !== 'cnc' || !live.connected || live.connectionId !== armedId || live.spindle !== 0 || live.busy) {
      disarm(); push(); throw new Error('Reconnect and enable phone motion at the desktop.');
    }
    sendingMotion = true;
    try {
      if (input.action === 'home' && input.confirm === true) await controller.command('home');
      else if (input.action === 'jog') {
        const { axis, direction, step } = input;
        const allowed = axis === 'z' ? [.05, .1, .25, .5, 1] : [.1, .25, .5, 1, 5];
        if (!['x', 'y', 'z'].includes(axis) || ![-1, 1].includes(direction) || !allowed.includes(step)) throw new Error('Choose a bounded jog step.');
        const range = live.workArea?.[axis];
        if (!live.homed || live.positionUnverified || !live.work || !range || !Number.isFinite(range.min) || !Number.isFinite(range.max) ||
            live.softLimits !== true || live.state !== 'Idle') {
          throw new Error('Home the machine and enable firmware soft limits before jogging.');
        }
        if (axis !== 'z' && (!Number.isFinite(state.clearance) || live.work.z < state.clearance)) throw new Error('Raise Z above the desktop jog clearance.');
        await controller.command('jog', { mode: 'step', axis, distance: step * direction, feed: axis === 'z' ? 45 : 100 });
      } else throw new Error('Choose a supported motion command.');
    } finally { sendingMotion = false; }
  }
  async function makeFrame() {
    if (frame && Date.now() - frameTime < 190) return frame;
    if (frameWork) return frameWork;
    const win = getWindow(), region = surface;
    if (!win || win.isDestroyed() || win.isMinimized() || !region) return;
    frameWork = win.webContents.capturePage(region).then((image) => {
      if (surface !== region || image.isEmpty()) return;
      frameTime = Date.now();
      frame = image.resize({ width: Math.min(780, image.getSize().width) }).toJPEG(68);
      return frame;
    }).finally(() => { frameWork = undefined; });
    return frameWork;
  }
  function encode(response, code, data) {
    response.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(data));
  }
  async function handle(request, response) {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    if (!endpoint || request.headers.host !== new URL(endpoint).host) { response.writeHead(404).end(); return; }
    const route = request.url.split('?')[0];
    if (request.method === 'GET' && assets.has(route)) {
      const [type, name] = assets.get(route);
      response.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(readFileSync(path.join(__dirname, 'phone', name)));
      return;
    }
    if (request.method === 'POST' && request.headers.origin !== endpoint) { response.writeHead(403).end(); return; }
    if (request.method === 'POST' && route === '/pair') {
      if (Date.now() - lastPair < 500) { encode(response, 429, { error: 'Wait a moment and try again.' }); return; }
      lastPair = Date.now();
      const { key } = await body(request);
      if (!sameSecret(key, secret)) { encode(response, 403, { error: 'Scan the current QR code on the desktop.' }); return; }
      revoke();
      session = token();
      response.setHeader('Set-Cookie', `ctPhone=${session}; Path=/; HttpOnly; SameSite=Strict`);
      encode(response, 200, { paired: true });
      return;
    }
    const cookie = (request.headers.cookie || '').split(';').map((part) => part.trim()).find((part) => part.startsWith('ctPhone='));
    if (!sameSecret(cookie?.slice(8), session)) { encode(response, 401, { error: 'Scan the phone-access QR code on the desktop.' }); return; }
    if (request.method === 'GET' && route === '/state') { encode(response, 200, snapshot()); return; }
    if (request.method === 'GET' && route === '/events') {
      if (peers.size >= 4) { response.writeHead(429).end(); return; }
      response.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', Connection: 'keep-alive' });
      peers.add(response); response.write(`data: ${JSON.stringify(snapshot())}\n\n`);
      const ping = setInterval(() => response.write(': heartbeat\n\n'), 12000);
      response.on('close', () => { peers.delete(response); clearInterval(ping); if (!peers.size) { disarm(true); releasePointer(); } });
      return;
    }
    if (request.method === 'GET' && route === '/frame') {
      const picture = await makeFrame();
      if (!picture) { response.writeHead(204).end(); return; }
      response.writeHead(200, { 'Content-Type': 'image/jpeg' }).end(picture); return;
    }
    if (request.method === 'POST' && route === '/photo') {
      if (state.view !== 'documentation' || state.blocked) throw new Error('Open Documentation on the desktop before sending a photo.');
      if (request.headers['content-type'] !== 'image/jpeg') throw new Error('Send a JPEG photo.');
      const chunks = [];
      let total = 0;
      for await (const chunk of request) {
        total += chunk.length;
        if (total > 4_000_000) throw new Error('The photo exceeds 4 MB.');
        chunks.push(chunk);
      }
      const picture = Buffer.concat(chunks, total);
      if (total < 16 || picture[0] !== 255 || picture[1] !== 216 || picture[total - 2] !== 255 || picture[total - 1] !== 217) {
        throw new Error('The phone sent an unreadable photo.');
      }
      await sendToWorkspace({ view: 'documentation', action: 'photo', data: new Uint8Array(picture) });
      encode(response, 200, { ok: true }); return;
    }
    if (request.method === 'POST' && route === '/action') {
      const input = await body(request);
      if (input.action === 'cnc-motion') await motion(input.data || {});
      else await sendToWorkspace(input);
      encode(response, 200, { ok: true }); return;
    }
    response.writeHead(404).end();
  }
  ipcMain.handle('phone:control', async (event, name, input) => {
    if (!trusted(event)) throw new Error('Open Phone Access in the main window.');
    if (name === 'start') {
      if (server) return control();
      if (starting) throw new Error('Phone Access is starting.');
      if (!interfaces().some(({ address }) => address === input)) throw new Error('Choose a local network address.');
      starting = true;
      try {
        const next = http.createServer({ requestTimeout: 8000, headersTimeout: 6000, maxHeaderSize: 8192 }, (request, response) => {
          void handle(request, response).catch((error) => {
            if (!response.headersSent) encode(response, 400, { error: error.message }); else response.end();
          });
        });
        next.maxConnections = 20;
        next.on('connection', (socket) => { sockets.add(socket); socket.once('close', () => sockets.delete(socket)); });
        await new Promise((resolve, reject) => { next.once('error', reject); next.listen(0, input, resolve); });
        server = next;
        next.on('error', () => { void stop(); });
        endpoint = `http://${input}:${server.address().port}`;
        secret = token(); return control();
      } finally { starting = false; }
    }
    if (name === 'stop') await stop();
    if (name === 'rotate') { revoke(); push(); }
    if (name === 'arm') {
      if (!session || state.view !== 'cnc') throw new Error('Pair a phone and open the CNC tab first.');
      const live = await controller.command('snapshot');
      if (!live.connected || live.busy || !['Idle', 'Alarm'].includes(live.state) || live.spindle !== 0) {
        throw new Error('Connect an idle controller with its spindle stopped.');
      }
      armedId = live.connectionId;
      armedUntil = Date.now() + 120000;
      push();
    }
    if (name === 'disarm') { disarm(true); push(); }
    return control();
  });
  ipcMain.on('phone:state', (event, data, nextSurface) => {
    if (!trusted(event) || !server || typeof data?.view !== 'string') return;
    if (state.view !== data.view || data.blocked) {
      releasePointer(); disarm(true); frame = undefined;
    }
    state = data;
    if (JSON.stringify(surface) !== JSON.stringify(nextSurface)) { surface = nextSurface; frame = undefined; }
    if (data.view === 'cnc') {
      void controller.command('snapshot').then((live) => { if (state === data) { state.machine = machineState(live, armedUntil > Date.now()); push(); } });
    } else push();
  });
  ipcMain.on('phone:response', (event, id, result) => {
    if (!trusted(event)) return;
    const request = pending.get(id);
    if (!request) return;
    pending.delete(id);
    if (result?.error) request.reject(new Error(result.error)); else request.resolve();
  });
  ipcMain.handle('phone:pointer', (event, motion) => {
    if (!trusted(event) || !server || !session || !surface || state.blocked || motion?.view !== state.view || !state.canDraw) {
      throw new Error('The active workspace is unavailable for touch input.');
    }
    const { phase, x, y, button = 'left' } = motion;
    if (!['start', 'move', 'end', 'cancel'].includes(phase) || !['left', 'right'].includes(button)) throw new Error('Unsupported touch gesture.');
    if (phase === 'cancel') { releasePointer(); return; }
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < surface.x || y < surface.y || x >= surface.x + surface.width || y >= surface.y + surface.height) {
      releasePointer(); throw new Error('Touch the active canvas.');
    }
    const win = getWindow();
    if (phase === 'start') {
      releasePointer();
      if (!win || win.isDestroyed() || win.isMinimized()) throw new Error('Restore the Citadela window to use touch input.');
      if (!win.isFocused()) win.focus();
      pointer = { x, y, button };
      win.webContents.sendInputEvent({ type: 'mouseDown', button, clickCount: motion.double ? 2 : 1, x, y });
    } else if (pointer) {
      pointer.x = x; pointer.y = y;
      if (phase === 'move') win.webContents.sendInputEvent({ type: 'mouseMove', x, y,
        modifiers: [pointer.button === 'right' ? 'rightButtonDown' : 'leftButtonDown'] });
      else releasePointer();
    }
  });
  app.on('will-quit', () => { void stop(); });
}
module.exports = { createWorkbenchPhone };
