function completedExpressions(code) {
  const start = /"solids"\s*:\s*\[/.exec(code);
  if (!start) return [];
  const solids = [];
  let depth = 0, quoted = false, escaped = false, left = -1;
  for (let cursor = start.index + start[0].length; cursor < code.length && solids.length < 12; cursor++) {
    const character = code[cursor];
    if (quoted) {
      if (escaped) escaped = false;
      else if (character === '\\') escaped = true;
      else if (character === '"') quoted = false;
      continue;
    }
    if (character === '"') quoted = true;
    else if (character === '{' || character === '[') {
      if (!depth) left = cursor;
      depth++;
    } else if (character === '}' || character === ']') {
      if (!depth) break;
      if (--depth === 0) {
        try { solids.push(JSON.parse(code.slice(left, cursor + 1))); } catch { break; }
      }
    }
  }
  return solids;
}

async function streamShape(base, body, signal, status) {
  const response = await fetch(`${base}/api/chat`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...body, stream: true }), signal,
  });
  if (!response.ok) throw new Error(`Local model returned ${response.status}.`);
  const decoder = new TextDecoder();
  let rest = '', code = '', count = 0, lastScan = -500;
  function read(line) {
    if (!line.trim()) return;
    const chunk = JSON.parse(line);
    if (chunk.error) throw new Error(String(chunk.error).slice(0, 360));
    code += chunk.message?.content ?? '';
    if (code.length > 60000) throw new Error('The shape program exceeds 60,000 characters.');
    if (chunk.done || code.length - lastScan > 100 || code.endsWith('}')) {
      lastScan = code.length;
      const solids = completedExpressions(code);
      if (solids.length > count) {
        count = solids.length;
        status(`Building preview for ${count} ${count === 1 ? 'body' : 'bodies'}…`, JSON.stringify({ solids }));
      }
    }
  }
  for await (const chunk of response.body) {
    rest += decoder.decode(chunk, { stream: true });
    if (rest.length > 130000) throw new Error('The model sent an oversized response.');
    let newline;
    while ((newline = rest.indexOf('\n')) >= 0) {
      read(rest.slice(0, newline)); rest = rest.slice(newline + 1);
    }
  }
  read(rest + decoder.decode());
  return code;
}

module.exports = { completedExpressions, streamShape };
