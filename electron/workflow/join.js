let known = new Map(), nickname = '';
try {
  known = new Map(JSON.parse(localStorage.getItem('citadela-workflow-hosts') || '[]'));
  nickname = localStorage.getItem('citadela-workflow-nickname') || '';
} catch {}
const params = new URLSearchParams(location.search);
const privateHost = /^(127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+)$/;
const originOf = (value) => {
  try {
    const url = new URL(value.includes('://') ? value : 'http://' + value);
    return url.protocol === 'http:' && privateHost.test(url.hostname) && !url.username && !url.password ? url.origin : null;
  } catch { return null; }
};
const timeout = () => AbortSignal.timeout(2400);

export function createWorkflowLobby(root, { native, disconnected = false } = {}) {
  const local = native ? '' : location.origin;
  const signedOut = disconnected || params.has('left') || params.has('nick');
  let waiting = false, lookup = false, joinBusy = false, hosting = !native && !disconnected;
  const active = new Map();
  root.classList.add('workflow-lobby');
  root.innerHTML = '<header><span class="workflow-lobby-mark" aria-hidden="true">⌘</span><div><h1>Citadela Workflow</h1><p>Join a project on your Wi-Fi</p></div></header>' +
    '<p class="workflow-lobby-notice" hidden></p><section><div class="workflow-lobby-heading"><h2>Nearby hosts</h2><button type="button" class="workflow-lobby-refresh">Refresh</button></div>' +
    '<div class="workflow-hosts"></div></section><form><label>Display name<input name="name" maxlength="45" autocomplete="nickname" required></label>' +
    '<label data-lobby-pin>6-digit PIN<input name="pin" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="one-time-code"></label>' +
    '<button>Ask to join</button></form><details><summary>Enter host address</summary><form data-lobby-address><label>Local address<input name="address" placeholder="192.168.1.25:8766" required></label>' +
    '<button>Open host</button></form></details><p role="status" aria-live="polite"></p>';
  const mainForm = root.querySelector('form'), addressForm = root.querySelector('[data-lobby-address]');
  const name = mainForm.elements.name, pin = mainForm.elements.pin, notice = root.querySelector('.workflow-lobby-notice');
  const status = root.querySelector('[role=status]'), list = root.querySelector('.workflow-hosts');
  name.value = params.get('nick')?.slice(0, 45) || nickname;
  if (disconnected || params.has('left')) {
    notice.hidden = false; notice.textContent = 'Your connection ended. Select a host to join again.';
  }
  pin.required = !native;
  if (native) {
    pin.closest('label').hidden = true;
    mainForm.querySelector('button').hidden = true;
  }
  function remember() {
    nickname = name.value.trim();
    try { localStorage.setItem('citadela-workflow-nickname', nickname); } catch {}
  }
  function sync() {
    if (!native) {
      pin.closest('label').hidden = waiting || !hosting;
      mainForm.querySelector('button').hidden = waiting || !hosting;
    }
  }
  function destination(address) {
    const origin = originOf(address);
    if (!origin) { status.textContent = 'Enter a local Workflow address, including its port.'; return; }
    remember();
    if (native) {
      void native.host('join-browser', { address: origin, nickname }).catch((error) => { status.textContent = error.message; });
    } else if (origin === local) {
      pin.closest('label').hidden = false; mainForm.querySelector('button').hidden = false; pin.focus();
    } else {
      const url = new URL(origin);
      if (nickname) url.searchParams.set('nick', nickname);
      location.assign(url.href);
    }
  }
  let lastList;
  function showHosts() {
    const now = Date.now();
    const found = [...active.values(), ...[...known.values()].filter((item) =>
      typeof item?.address === 'string' && originOf(item.address) === item.address && !active.has(item.address) && item.address !== local)];
    const rows = found.slice(0, 12);
    const key = JSON.stringify(rows.map(({ address, name, seen }) => [address, name, active.has(address), now - seen < 10000]));
    if (key === lastList) return;
    lastList = key;
    list.replaceChildren(...rows.map(({ address, name }) => {
      const button = document.createElement('button'), title = document.createElement('strong'), detail = document.createElement('small');
      button.type = 'button'; title.textContent = name || 'Citadela host';
      detail.textContent = (active.has(address) ? 'Available' : 'Previously seen') + ' · ' + new URL(address).host;
      button.append(title, detail); button.addEventListener('click', () => destination(address));
      return button;
    }));
    if (!list.childElementCount) list.textContent = 'No hosts found. Ask the host to start Workflow or enter their address.';
  }
  async function discover() {
    if (lookup || !root.isConnected) return;
    lookup = true;
    try {
      const response = native ? await native.host('discover') :
        await fetch('/api/lobby', { signal: timeout(), cache: 'no-store' }).then((reply) => { if (!reply.ok) throw new Error(); return reply.json(); });
      hosting = Boolean(response.hosting);
      active.clear();
      for (const host of response.hosts) {
        const address = originOf(String(host.address));
        if (!address) continue;
        const row = { address, name: String(host.name).slice(0, 60), seen: Date.now() };
        active.set(address, row); known.set(address, row);
      }
      known = new Map([...known.entries()].filter(([, host]) => Date.now() - host.seen < 86400000).slice(-20));
      try { localStorage.setItem('citadela-workflow-hosts', JSON.stringify([...known])); } catch {}
    } catch { hosting = false; active.clear(); }
    finally { lookup = false; showHosts(); sync(); }
  }
  function enter(state) {
    if (state === 'active' || state === 'paused') { location.replace('/workbench/'); return; }
    waiting = true;
    status.textContent = 'Waiting for the host to admit you…';
    sync();
  }
  async function verifyAdmission() {
    if (native || !root.isConnected || joinBusy || signedOut && !waiting) return;
    try {
      const response = await fetch('/api/access', { signal: timeout(), cache: 'no-store' });
      if (response.ok) enter((await response.json()).state);
      else if (waiting) { waiting = false; status.textContent = 'Enter the current PIN to try again.'; sync(); }
    } catch { if (waiting) status.textContent = 'Waiting for the host to reconnect…'; }
  }
  mainForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (native || joinBusy) return;
    remember(); joinBusy = true;
    const button = mainForm.querySelector('button');
    button.disabled = true;
    try {
      const response = await fetch('/api/join', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: pin.value, name: name.value, rejoin: signedOut }), signal: timeout() });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      enter(result.state);
    } catch (error) { status.textContent = error.message; }
    finally { joinBusy = false; button.disabled = false; pin.value = ''; }
  });
  addressForm.addEventListener('submit', (event) => { event.preventDefault(); destination(addressForm.elements.address.value.trim()); });
  root.querySelector('.workflow-lobby-refresh').addEventListener('click', discover);
  name.addEventListener('change', remember);
  status.textContent = native ? 'Choose a nearby host to enter its passcode in your browser.' : 'Enter the six-digit PIN shown by the host.';
  showHosts(); sync(); void discover(); void verifyAdmission();
  const poll = setInterval(() => {
    if (!root.isConnected) { clearInterval(poll); return; }
    void discover(); void verifyAdmission();
  }, 2500);
}

const landing = document.getElementById('workflowLobby');
if (landing) createWorkflowLobby(landing);
