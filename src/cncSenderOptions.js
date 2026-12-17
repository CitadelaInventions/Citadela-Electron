const STORAGE = 'citadela-cnc-sender';
const DEFAULTS = { driver: 'serial', host: '', networkPort: 23, polling: true, interval: 250,
  single: false, step: false, port: 8080, lan: false };

export function createCncSenderOptions(changed) {
  const api = window.cncMachine;
  const node = (id) => document.getElementById(id);
  const form = node('cncSenderForm');
  const wifi = node('cncWifiForm');
  const pendant = node('cncPendantForm');
  let settings = { ...DEFAULTS };
  let lastState;
  let pendantUrl;
  let writingWifi = false;
  try { Object.assign(settings, JSON.parse(localStorage.getItem(STORAGE) || '{}')); } catch { /* use defaults */ }

  function persist() {
    try { localStorage.setItem(STORAGE, JSON.stringify(settings)); } catch { /* use session settings */ }
  }
  function fields(container) {
    for (const field of container.elements) {
      if (!field.name) continue;
      if (field.type === 'checkbox') field.checked = Boolean(settings[field.name]);
      else field.value = settings[field.name];
    }
  }
  function networkFields() {
    const show = form.elements.driver.value === 'tcp';
    for (const field of form.querySelectorAll('[data-cnc-network]')) {
      field.hidden = !show;
      field.querySelector('input').disabled = !show;
    }
  }
  function readable(error) {
    return String(error?.message ?? error).replace(/^Error invoking remote method .*?: Error: /, '');
  }
  function paint() {
    const enabled = lastState?.wifi && lastState.state === 'Idle' && !lastState.busy && !writingWifi;
    for (const control of wifi.elements) control.disabled = !enabled;
    node('cncWifiHint').textContent = lastState?.wifi
      ? 'Join an existing network and enable the controller’s TCP service. Restart the controller after saving.'
      : 'Connect a Wi-Fi-capable grblHAL controller by USB.';
  }
  const updateSender = (value) => api?.command('sender-options', {
    single: value.single, step: value.step, polling: value.polling, interval: value.interval,
  });
  form.elements.driver.addEventListener('change', networkFields);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const next = Object.fromEntries([...form.elements].filter((field) => field.name).map((field) =>
      [field.name, field.type === 'checkbox' ? field.checked : field.type === 'number' ? field.valueAsNumber : field.value.trim()]));
    try {
      if (next.driver !== settings.driver && lastState?.connected) throw new Error('Disconnect to switch connection driver.');
      if (next.driver === 'tcp' && !next.host) throw new Error('Enter the controller host or IP address.');
      await updateSender(next);
      settings = { ...settings, ...next };
      persist();
      changed();
      node('cncSenderStatus').textContent = 'Sender options saved.';
    } catch (error) { node('cncSenderStatus').textContent = readable(error); }
  });
  wifi.addEventListener('submit', async (event) => {
    event.preventDefault();
    const ssid = wifi.elements.ssid.value;
    if (!window.confirm(`Save the controller’s Wi-Fi settings for ${ssid}?`)) return;
    writingWifi = true;
    paint();
    try {
      await api.command('wifi', { ssid, password: wifi.elements.password.value });
      node('cncWifiStatus').textContent = 'Wi-Fi settings saved. Restart the controller, then select Network TCP / Telnet and enter its address.';
    } catch (error) {
      node('cncWifiStatus').textContent = readable(error);
    } finally { writingWifi = false; wifi.elements.password.value = ''; paint(); }
  });
  pendant.addEventListener('submit', async (event) => {
    event.preventDefault();
    const port = pendant.elements.port.valueAsNumber;
    const lan = pendant.elements.lan.checked;
    try {
      pendantUrl = await api.command('pendant-start', { port, lan });
      Object.assign(settings, { port, lan });
      persist();
      node('cncPendantStatus').textContent = pendantUrl;
      node('cncPendantStop').disabled = node('cncPendantCopy').disabled = false;
    } catch (error) {
      pendantUrl = null;
      node('cncPendantStop').disabled = node('cncPendantCopy').disabled = true;
      node('cncPendantStatus').textContent = readable(error);
    }
  });
  node('cncPendantStop').addEventListener('click', async () => {
    try {
      await api.command('pendant-stop');
      pendantUrl = null;
      node('cncPendantStatus').textContent = 'Read-only machine status.';
      node('cncPendantStop').disabled = node('cncPendantCopy').disabled = true;
    } catch (error) { node('cncPendantStatus').textContent = readable(error); }
  });
  node('cncPendantCopy').addEventListener('click', async () => {
    if (!pendantUrl) return;
    try { await navigator.clipboard.writeText(pendantUrl); }
    catch (error) { node('cncPendantStatus').textContent = readable(error); }
  });
  fields(form);
  fields(pendant);
  networkFields();
  paint();
  updateSender(settings)?.catch((error) => { node('cncSenderStatus').textContent = readable(error); });
  return {
    get settings() { return settings; },
    state(value) { lastState = value; paint(); },
  };
}
