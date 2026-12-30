const dgram = require('node:dgram');
const { hostname } = require('node:os');

const group = '239.255.81.74', port = 48174, protocol = 'citadela-workflow/1', life = 11000;
const privateAddress = /^(127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+)$/;

function workflowOrigin(value) {
  try {
    const url = new URL(String(value));
    if (url.protocol === 'http:' && privateAddress.test(url.hostname) && !url.username && !url.password) return url.origin;
  } catch {}
  return null;
}

function createWorkflowDiscovery(adapters, current) {
  const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  const seen = new Map(), memberships = new Set();
  let listening = false;
  const name = hostname().replace(/[\x00-\x1f\x7f]/g, '').slice(0, 60) || 'Citadela host';
  socket.on('error', () => { listening = false; });
  socket.on('message', (message, peer) => {
    if (message.length > 512 || !privateAddress.test(peer.address) || peer.address === '127.0.0.1') return;
    try {
      const { service, address, name } = JSON.parse(message.toString());
      const origin = workflowOrigin(address);
      if (service !== protocol || !origin || new URL(origin).hostname !== peer.address || typeof name !== 'string') return;
      if (seen.size >= 100 && !seen.has(origin)) seen.delete(seen.keys().next().value);
      seen.set(origin, { address: origin, name: name.replace(/[\x00-\x1f\x7f]/g, '').slice(0, 60), seen: Date.now() });
    } catch {}
  });
  function announce() {
    if (!listening) return;
    for (const { address } of adapters()) {
      if (address === '127.0.0.1' || memberships.has(address)) continue;
      try { socket.addMembership(group, address); memberships.add(address); } catch {}
    }
    const address = current();
    if (!address || new URL(address).hostname === '127.0.0.1') return;
    try {
      socket.setMulticastInterface(new URL(address).hostname);
      socket.send(JSON.stringify({ service: protocol, address, name }), port, group, () => {});
    } catch {}
  }
  socket.bind(port, () => {
    listening = true;
    socket.setMulticastTTL(1);
    socket.setMulticastLoopback(true);
    socket.unref();
    announce();
  });
  const pending = setInterval(announce, 2500);
  pending.unref();
  return {
    announce,
    list() {
      const at = Date.now(), active = current();
      for (const [address, entry] of seen) if (at - entry.seen > life) seen.delete(address);
      const hosts = [...seen.values()].filter(({ address }) => address !== active);
      if (active) hosts.unshift({ address: active, name, seen: at });
      return hosts;
    },
    close() { clearInterval(pending); try { socket.close(); } catch {} },
  };
}

module.exports = { createWorkflowDiscovery, workflowOrigin };
