const storage = 'citadela-contra-origin-v1';
export const localContra = 'http://127.0.0.1:8765';
const hostnamePattern = /^(?=.{1,190}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.){2,}ts\.net$/i;

export function readContraInvite(invite) {
  const match = /^CT1\.([a-z0-9_-]{1,260})$/i.exec(String(invite).trim());
  if (!match) throw new Error('Paste a Contra connection code copied from the server.');
  let host;
  try { host = atob(match[1].replace(/-/g, '+').replace(/_/g, '/')); }
  catch { throw new Error('The Contra connection code is invalid.'); }
  if (!hostnamePattern.test(host)) throw new Error('The code must identify a private Tailscale Contra host.');
  return `https://${host.toLowerCase()}`;
}

export function createAccountsStudio(dialog, launcher) {
  dialog.innerHTML = `<header><div><h2 id="accountsTitle">Accounts</h2><p>Citadela Contra</p></div>
    <button class="pcb-tool" type="button" data-account-action="close">Close</button></header>
    <section class="account-connection"><div><strong data-account-host>This computer</strong><small data-account-connection>Checking Contra…</small></div>
    <button class="pcb-tool" type="button" data-account-action="local">Use this PC</button></section>
    <form class="account-pair-form"><label>Contra connection code <input name="invite" type="text" autocomplete="off" spellcheck="false"
      placeholder="CT1.…" maxlength="270"></label><button class="pcb-tool" type="submit">Pair</button></form>
    <form class="account-auth-form"><div class="studio-fields"><label>Account <input name="account" autocomplete="username" maxlength="40" required></label>
    <label>Password <input name="password" type="password" autocomplete="current-password" maxlength="256" required></label></div>
    <div class="studio-actions"><button class="pcb-tool pcb-route-tool" type="submit" value="login">Sign in</button>
    <button class="pcb-tool" type="submit" value="register">Create account</button></div></form>
    <section class="account-signed" hidden><div><strong data-account-name></strong><small>5 GB project storage allowance</small></div>
    <button class="pcb-tool" type="button" data-account-action="logout">Sign out</button></section>
    <output class="studio-readout" aria-live="polite"></output>`;
  const api = window.citadelaProjects;
  const pair = dialog.querySelector('.account-pair-form'), auth = dialog.querySelector('.account-auth-form');
  const signed = dialog.querySelector('.account-signed'), output = dialog.querySelector('output');
  const host = dialog.querySelector('[data-account-host]'), connection = dialog.querySelector('[data-account-connection]');
  const listeners = new Set();
  let busy = false, change = 0, session = null, origin = localContra;
  const isLocal = (server) => server.startsWith('http://127.0.0.1:');
  const findLocal = () => api?.local() ?? Promise.resolve(localContra);
  try {
    const saved = localStorage.getItem(storage);
    if (saved && /^https:\/\//.test(saved) && hostnamePattern.test(new URL(saved).hostname)) origin = new URL(saved).origin;
  } catch { /* use local Contra */ }
  function report(message = '') { output.textContent = message; output.hidden = !message; }
  function paint() {
    auth.hidden = Boolean(session);
    signed.hidden = !session;
    launcher.classList.toggle('is-signed-in', Boolean(session));
    launcher.title = session ? `Accounts · ${session.account}` : 'Accounts';
    dialog.querySelector('[data-account-name]').textContent = session?.account ?? '';
    host.textContent = isLocal(origin) ? 'This computer' : new URL(origin).hostname;
    for (const listener of listeners) listener(session);
  }
  async function check(candidate, quiet = false) {
    const step = ++change;
    connection.textContent = 'Checking Contra…';
    try {
      if (!api) throw new Error('Open the Windows app to connect to Contra.');
      if (isLocal(candidate)) candidate = await findLocal();
      if (quiet && !session && isLocal(origin)) origin = candidate;
      const state = await api.request('health', { server: candidate });
      if (state.service !== 'Citadela Contra' || state.version !== 1) throw new Error('The host did not identify itself as Contra.');
      if (step !== change) return;
      if (origin !== candidate) session = null;
      origin = candidate;
      try { localStorage.setItem(storage, origin); } catch { /* pairing holds for the session */ }
      paint();
      connection.textContent = isLocal(candidate) ? 'Local host connected' : 'Private remote host connected';
      if (!quiet) report('Paired with Contra.');
    } catch (error) {
      if (step !== change) return;
      connection.textContent = 'Contra is unavailable';
      if (!quiet) throw error;
    }
  }
  async function task(run) {
    if (busy) return;
    busy = true;
    try { await run(); } catch (error) { report(error.message.replace(/^Error invoking remote method .*?: Error: /, '')); }
    finally { busy = false; }
  }
  const open = () => {
    if (!dialog.open) dialog.showModal();
    void check(origin, true);
  };
  launcher.addEventListener('click', open);
  pair.addEventListener('submit', (event) => {
    event.preventDefault();
    void task(async () => { await check(readContraInvite(pair.elements.invite.value)); pair.reset(); });
  });
  auth.addEventListener('submit', (event) => {
    event.preventDefault();
    void task(async () => {
      if (!api) throw new Error('Open the Windows app to connect to Contra.');
      const account = auth.elements.account.value, password = auth.elements.password.value;
      if (isLocal(origin)) origin = await findLocal();
      const result = await api.request(event.submitter?.value ?? 'login', { server: origin, account, password });
      session = { server: origin, account: result.account, token: result.token };
      auth.elements.password.value = '';
      report('Signed in. Shared projects are available in the Project tab.');
      paint();
    });
  });
  dialog.addEventListener('click', (event) => {
    const action = event.target.dataset.accountAction;
    if (action === 'close') dialog.close();
    if (action === 'local') void task(() => check(localContra));
    if (action === 'logout') void task(async () => {
      if (!session) return;
      const previous = session;
      try { await api.request('logout', previous); }
      finally { session = null; report('Signed out.'); paint(); }
    });
  });
  paint();
  return { open, onChange(callback) { listeners.add(callback); return () => listeners.delete(callback); },
    getSession: () => session,
    request(action, data) {
      if (!session) throw new Error('Sign in from Accounts to use shared projects.');
      return api.request(action, { ...session, ...data });
    } };
}
