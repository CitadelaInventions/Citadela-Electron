// A deliberately small Arduino GPIO interpreter. The hardware compiler is
// separate. This bench executes parsed instructions without evaluating C++.
export function parseEspSketch(source, definition) {
  if (typeof source !== 'string' || source.length > 24000) throw new Error('The GPIO bench accepts sketches up to 24,000 characters.');
  const contents = source.replace(/"(?:[^"\\]|\\.)*"|\/\*[\s\S]*?\*\/|\/\/[^\n]*|^[ \t]*#\s*include\s*<Arduino\.h>[^\n]*/gm,
    (token) => token.startsWith('"') ? token : ' ');
  const tokens = contents.match(/[A-Za-z_]\w*|\d+|==|!=|"(?:[^"\\]|\\.)*"|[^\s]/g) ?? [];
  const constants = { LOW: 0, HIGH: 1, INPUT: 0, OUTPUT: 1, INPUT_PULLUP: 2 };
  let at = 0;
  const expect = (value) => {
    if (tokens[at++] !== value) throw new Error(`GPIO bench expected “${value}” near “${tokens[at - 1] ?? 'end of sketch'}”.`);
  };
  function value() {
    const token = tokens[at++];
    if (/^\d+$/.test(token ?? '')) return Number(token);
    if (Object.hasOwn(constants, token)) return constants[token];
    throw new Error(`GPIO bench does not recognize “${token ?? 'end of sketch'}”.`);
  }
  function pin() {
    const id = `io${value()}`;
    const entry = definition.pins.find((item) => item.id === id);
    if (!entry) throw new Error(`GPIO ${id.slice(2)} is unavailable on this board model.`);
    return entry;
  }
  function statement(depth) {
    if (depth > 8) throw new Error('GPIO bench supports up to eight nested condition blocks.');
    const command = tokens[at++];
    if (command === 'if') {
      expect('('); expect('digitalRead'); expect('(');
      const input = pin().id;
      expect(')');
      const check = tokens[at++];
      if (!['==', '!='].includes(check)) throw new Error('Use == HIGH or == LOW in a GPIO bench condition.');
      const high = value();
      if (high !== 0 && high !== 1) throw new Error('Compare digital inputs to HIGH or LOW.');
      expect(')');
      const yes = block(depth + 1);
      let no = [];
      if (tokens[at] === 'else') { at += 1; no = block(depth + 1); }
      return { command, input, high, invert: check === '!=', yes, no };
    }
    if (command === 'Serial') {
      expect('.');
      const method = tokens[at++];
      expect('(');
      const text = tokens[at++];
      expect(')'); expect(';');
      if (method === 'begin' && /^\d+$/.test(text)) return { command: 'print', text: '' };
      if (method === 'println' && /^"/.test(text)) return { command: 'print', text: JSON.parse(text) + '\n' };
      throw new Error('GPIO bench supports Serial.begin and Serial.println with a string literal.');
    }
    expect('(');
    let instruction;
    if (command === 'delay') {
      const duration = value();
      if (duration > 600000) throw new Error('GPIO bench delays must be 600,000 ms or less.');
      instruction = { command, duration };
    } else if (command === 'pinMode' || command === 'digitalWrite') {
      const entry = pin();
      expect(',');
      const level = value();
      if (level > (command === 'pinMode' ? 2 : 1) || (entry.inputOnly && (level || command === 'digitalWrite'))) {
        throw new Error(`Unsupported mode for ${entry.label}.`);
      }
      instruction = { command, pin: entry.id, level };
    } else throw new Error(`GPIO bench does not support “${command ?? 'end of sketch'}”.`);
    expect(')'); expect(';');
    return instruction;
  }
  function block(depth) {
    const instructions = [];
    expect('{');
    while (at < tokens.length && tokens[at] !== '}') instructions.push(statement(depth));
    expect('}');
    return instructions;
  }
  const sketch = {};
  while (at < tokens.length) {
    if (tokens[at] === 'const') {
      at += 1; expect('int');
      const name = tokens[at++];
      if (!/^[A-Za-z_]\w*$/.test(name ?? '')) throw new Error('Name the GPIO constant.');
      expect('='); constants[name] = value(); expect(';');
    } else {
      expect('void');
      const name = tokens[at++];
      if (!['setup', 'loop'].includes(name) || sketch[name]) throw new Error('GPIO bench requires one setup() and one loop().');
      expect('('); expect(')');
      sketch[name] = block(0);
    }
  }
  if (!sketch.setup || !sketch.loop) throw new Error('GPIO bench requires setup() and loop().');
  return sketch;
}

export function createEspSketchRuntime(sketch) {
  let modes, levels, stack, wait, serial;
  function boot() { modes = {}; levels = {}; stack = [{ code: sketch.setup, index: 0 }]; wait = 0; serial = ''; }
  boot();
  function advance(seconds, readout) {
    if (!readout?.powered) { boot(); return {}; }
    if (seconds > 0) {
      wait -= seconds;
      for (let count = 0; wait <= 0 && count < 60; count += 1) {
        if (!stack.length) stack.push({ code: sketch.loop, index: 0, loop: true });
        const frame = stack.at(-1);
        const item = frame.code[frame.index++];
        if (!item) {
          stack.pop();
          if (frame.loop) { wait = Math.max(0, wait) + .001; }
          continue;
        }
        if (item.command === 'delay') wait += item.duration / 1000;
        else if (item.command === 'pinMode') modes[item.pin] = item.level;
        else if (item.command === 'digitalWrite') levels[item.pin] = item.level;
        else if (item.command === 'print') serial = (serial + item.text).slice(-6000);
        else if (item.command === 'if') {
          const high = Number(readout.pinVoltages?.[item.input] >= readout.supply * .65);
          const matched = (high === item.high) !== item.invert;
          stack.push({ code: matched ? item.yes : item.no, index: 0 });
        }
      }
    }
    return Object.fromEntries(Object.entries(modes).map(([pin, mode]) => [pin, mode === 1 ? 1 + (levels[pin] ?? 0) : mode === 2 ? 3 : 0]));
  }
  return { advance, boot, serial: () => serial };
}
