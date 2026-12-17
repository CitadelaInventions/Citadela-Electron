'use strict';

const { EventEmitter } = require('node:events');
const net = require('node:net');
const http = require('node:http');
const { randomBytes } = require('node:crypto');
const { networkInterfaces } = require('node:os');

class CncTcpPort extends EventEmitter {
  constructor(options) {
    super();
    this.options = options;
    this.isOpen = false;
    this.telnetCommand = 0;
    this.subnegotiating = false;
  }

  open(callback) {
    const socket = this.socket = net.createConnection(this.options);
    const timeout = setTimeout(() => socket.destroy(new Error('CNC network connection timed out.')), 5000);
    socket.setNoDelay(true);
    socket.setKeepAlive(true, 2000);
    socket.once('connect', () => {
      clearTimeout(timeout);
      this.isOpen = true;
      callback();
    });
    socket.on('error', (error) => {
      clearTimeout(timeout);
      if (this.isOpen) this.emit('error', error);
      else callback(error);
    });
    socket.once('close', () => {
      clearTimeout(timeout);
      this.isOpen = false;
      this.emit('close');
    });
    socket.on('data', (data) => this.receive(data));
  }

  receive(data) {
    const printable = [];
    for (const byte of data) {
      const command = this.telnetCommand;
      if (this.subnegotiating) {
        if (command === 255 && byte === 240) this.subnegotiating = false;
        this.telnetCommand = command !== 255 && byte === 255 ? 255 : 0;
      } else if (command === 255) {
        this.telnetCommand = byte >= 251 && byte <= 254 ? byte : 0;
        this.subnegotiating = byte === 250;
        if (byte === 255) printable.push(byte);
      } else if (command) {
        if (command === 251 || command === 253) this.socket.write(Buffer.from([255, command === 251 ? 254 : 252, byte]));
        this.telnetCommand = 0;
      } else if (byte === 255) this.telnetCommand = 255;
      else if (byte !== 0) printable.push(byte);
    }
    if (printable.length) this.emit('data', Buffer.from(printable));
  }

  write(value, callback) { this.socket.write(value, callback); }
  close(callback) {
    this.socket.once('close', callback);
    this.socket.end();
    this.socket.destroySoon();
  }
}

const PENDANT_PAGE = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Citadela CNC Pendant</title><link rel="stylesheet" href="style.css">
<main><h1>CNC Pendant</h1><p id="state">Waiting for status…</p>
<dl><dt>WPos · mm</dt><dd id="work">—</dd><dt>MPos · mm</dt><dd id="machine">—</dd>
<dt>Feed · mm/min</dt><dd id="feed">—</dd><dt>Spindle · rpm</dt><dd id="spindle">—</dd>
<dt>Program</dt><dd id="job">—</dd></dl></main><script src="status.js"></script>`;
const PENDANT_SCRIPT = `const show=(id,text)=>document.getElementById(id).textContent=text;
const xyz=value=>value?['x','y','z'].map(axis=>axis.toUpperCase()+' '+value[axis].toFixed(3)).join('  '):'—';
async function update(){try{const s=await fetch('status',{cache:'no-store'}).then(response=>response.json());
show('state',s.state);show('work',xyz(s.work));show('machine',xyz(s.machine));
show('feed',s.feed??'—');show('spindle',s.spindle??'—');
show('job',s.job?s.job.phase+' · '+s.job.accepted+'/'+s.job.total+' blocks accepted':'—');}
catch{show('state','Connection unavailable');}setTimeout(update,750);}update();`;
const PENDANT_STYLE = 'body{margin:0;background:#e7f2ef;color:#14373c;font:16px system-ui}main{max-width:39rem;margin:5vh auto;padding:24px}dl{display:grid;grid-template-columns:9rem 1fr;gap:12px;background:white;padding:18px;border-radius:12px}dt{font-weight:bold}dd{margin:0;font:1rem monospace}';

function createPendant(readStatus) {
  let server;
  let url;
  let changing = false;
  async function stop() {
    const running = server;
    server = undefined;
    url = undefined;
    if (!running?.listening) return;
    await new Promise((resolve) => running.close(resolve));
  }
  async function start(port, lan) {
    if (changing) throw new Error('Wait for the pendant to finish updating.');
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Use a pendant port between 1024 and 65535.');
    changing = true;
    try {
      await stop();
      const token = randomBytes(18).toString('base64url');
      server = http.createServer((request, response) => {
        response.setHeader('Cache-Control', 'no-store');
        response.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; base-uri 'none'");
        response.setHeader('Referrer-Policy', 'no-referrer');
        response.setHeader('X-Content-Type-Options', 'nosniff');
        if (request.method !== 'GET' || !request.url.startsWith(`/${token}/`)) {
          response.writeHead(404).end();
          return;
        }
        const resource = request.url.slice(token.length + 2);
        const file = {
          '': ['text/html', PENDANT_PAGE], 'style.css': ['text/css', PENDANT_STYLE],
          'status.js': ['text/javascript', PENDANT_SCRIPT],
        };
        if (resource === 'status') {
          readStatus().then(({ state, work, machine, feed, spindle, job }) => response.writeHead(200,
            { 'Content-Type': 'application/json' }).end(JSON.stringify({
            state, work, machine, feed, spindle, job: job && { phase: job.phase, total: job.total, accepted: job.accepted },
          })), () => response.writeHead(503).end());
        } else if (Object.hasOwn(file, resource)) {
          const [type, contents] = file[resource];
          response.writeHead(200, { 'Content-Type': type + '; charset=utf-8' }).end(contents);
        } else response.writeHead(404).end();
      });
      server.keepAliveTimeout = 1000;
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, lan ? '0.0.0.0' : '127.0.0.1', resolve);
      });
      const local = lan && Object.values(networkInterfaces()).flat()
        .find((entry) => entry?.family === 'IPv4' && !entry.internal && !entry.address.startsWith('169.254.'));
      url = `http://${local?.address ?? '127.0.0.1'}:${port}/${token}/`;
      return url;
    } finally { changing = false; }
  }
  return { start, stop, get url() { return url; } };
}

module.exports = { CncTcpPort, createPendant };
