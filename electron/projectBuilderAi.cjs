const modelNames = [
  'citadela-project-builder:18b',
  'hf.co/JThomas-CoE/coe-qwen3.5-coding-18b-a3b:Q4_K_M',
];

function installProjectBuilder(ipc, { mainContents, choices }) {
  let active;
  const requireMain = (event) => {
    if (event.sender !== mainContents() || event.senderFrame !== event.sender.mainFrame) {
      throw new Error('Open AI Project Builder in the desktop workspace.');
    }
  };
  const installed = async () => {
    const { base, models, reason } = await choices();
    const byName = new Map((models ?? []).map((name) => [name.toLowerCase(), name]));
    const model = modelNames.map((name) => byName.get(name.toLowerCase())).find(Boolean);
    if (!model) throw new Error(models?.length ? 'Install the Project Builder model with tools/install-project-builder.py.'
      : reason || 'The Project Builder model is missing from Ollama.');
    return { base, model };
  };
  ipc.handle('project-builder:model', async (event) => {
    requireMain(event);
    return (await installed()).model;
  });
  ipc.handle('project-builder:stop', (event) => {
    requireMain(event);
    active?.abort();
  });
  ipc.handle('project-builder:step', async (event, messages) => {
    requireMain(event);
    if (active) throw new Error('The previous Project Builder request is still closing.');
    if (!Array.isArray(messages) || messages.length > 10 || messages.some((message) =>
      !['system', 'assistant', 'user'].includes(message?.role) || typeof message?.content !== 'string') ||
      messages.reduce((total, { content }) => total + content.length, 0) > 32000) {
      throw new Error('The Project Builder request exceeds the context budget.');
    }
    const controller = new AbortController();
    active = controller;
    event.sender.once('destroyed', close);
    function close() { controller.abort(); }
    try {
      const { base, model } = await installed();
      event.sender.send('project-builder:progress', { phase: 'waiting' });
      const response = await fetch(base + '/api/chat', {
        method: 'POST', signal: controller.signal, headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, messages, think: false, format: 'json', stream: true, keep_alive: '5m',
          options: { num_ctx: 8192, num_predict: 3200, temperature: 0.2 } }),
      });
      if (!response.ok) {
        const detail = await response.json().catch(() => ({}));
        throw new Error(detail.error || 'Ollama returned HTTP ' + response.status + '.');
      }
      const decoder = new TextDecoder();
      let buffer = '', content = '', done = false, stopReason, lastProgress = 0;
      function receive(line) {
        if (!line.trim()) return;
        const entry = JSON.parse(line);
        if (entry.error) throw new Error(entry.error);
        content += entry.message?.content ?? '';
        if (entry.done) { done = true; stopReason = entry.done_reason; }
        if (content.length > 60000) throw new Error('Use smaller edits. This command exceeded 60,000 characters.');
        if (content.length && Date.now() - lastProgress > 750 && !event.sender.isDestroyed()) {
          lastProgress = Date.now();
          event.sender.send('project-builder:progress', { phase: 'writing', characters: content.length });
        }
      }
      for await (const chunk of response.body) {
        const lines = (buffer + decoder.decode(chunk, { stream: true })).split('\n');
        buffer = lines.pop();
        if (buffer.length > 130000) throw new Error('Ollama returned an oversized stream entry.');
        for (const line of lines) receive(line);
      }
      receive(buffer + decoder.decode());
      if (!done || !content.trim()) throw new Error('Ollama ended the response before returning a command.');
      return { text: content, truncated: stopReason === 'length' };
    } finally {
      event.sender.removeListener('destroyed', close);
      if (active === controller) active = undefined;
    }
  });
}

module.exports = { installProjectBuilder };
