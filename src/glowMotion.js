const loopDuration = { aura: 18000, rim: 12000 };

export function installGlowMotion() {
  const prompt = document.getElementById('schemeAssistantDialog');
  const ide = document.getElementById('ideAskAi');
  const hosts = [prompt, ide].filter(Boolean).map((host) => ({ host, aura: host.querySelector('.scheme-ai-aura'),
    rim: host.querySelector('.scheme-ai-rim'), active: false, started: 0 }));
  let interval;

  function draw() {
    const now = performance.now();
    for (const { active, aura, rim, started } of hosts) {
      if (!active) continue;
      const age = now - started;
      for (const [layer, node, directions] of [['aura', aura, [-1, 2, 1, -1]], ['rim', rim, [1, 1, -1, 2]]]) {
        const angle = age % loopDuration[layer] / loopDuration[layer] * 360;
        for (const [index, color] of ['base', 'warm', 'cool', 'violet'].entries()) {
          node.style.setProperty(`--ai-${color}-angle`, `${(angle * directions[index]).toFixed(2)}deg`);
        }
      }
      rim.style.setProperty('--ai-clock-spark', `${(age % 5400 / 15).toFixed(2)}deg`);
    }
  }

  function update() {
    for (const entry of hosts) {
      const enabled = entry.host === prompt ? prompt.open : ide.getAttribute('aria-busy') === 'true';
      if (enabled === entry.active) continue;
      entry.active = enabled;
      entry.started = performance.now();
      entry.aura.toggleAttribute('data-glow-clock', enabled);
      entry.rim.toggleAttribute('data-glow-clock', enabled);
    }
    if (hosts.some(({ active }) => active)) {
      draw();
      interval ??= setInterval(draw, 32);
    } else { clearInterval(interval); interval = undefined; }
  }
  const observer = new MutationObserver(update);
  for (const { host } of hosts) observer.observe(host, { attributes: true, attributeFilter: ['open', 'aria-busy'] });
  update();
}
