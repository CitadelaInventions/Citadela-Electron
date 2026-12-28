const key = 'citadela-interface-motion';

export function motionEnabled() {
  return document.documentElement.dataset.interfaceMotion !== 'reduced';
}

export function installInterfaceMotion(toggle) {
  try { toggle.checked = localStorage.getItem(key) !== 'reduced'; } catch { toggle.checked = true; }
  const apply = () => {
    const value = toggle.checked ? 'full' : 'reduced';
    document.documentElement.dataset.interfaceMotion = value;
    try { localStorage.setItem(key, value); } catch {}
  };
  toggle.addEventListener('change', apply);
  apply();
}
