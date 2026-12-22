const coordinate = [-100000, 100000];
const feed = [1, 5000];
const maxBlocks = 80;
const maxDepth = 4;

const definitions = {
  xy: { label: 'Move XY', group: 'motion', fields: [['x', 'X (mm)', 0, ...coordinate], ['y', 'Y (mm)', 0, ...coordinate], ['feed', 'Feed (mm/min)', 200, ...feed]],
    code: ({ x, y, feed }) => `G1 X${x} Y${y} F${feed}` },
  z: { label: 'Move Z', group: 'motion', fields: [['z', 'Z (mm)', 5, ...coordinate], ['feed', 'Feed (mm/min)', 60, ...feed]],
    code: ({ z, feed }) => `G1 Z${z} F${feed}` },
  spindle: { label: 'Start spindle clockwise', group: 'output', fields: [['rpm', 'RPM', 1000, 1, 100000]], code: ({ rpm }) => `M3 S${rpm}` },
  stop: { label: 'Stop spindle', group: 'output', fields: [], code: () => 'M5' },
  wait: { label: 'Wait', group: 'control', fields: [['seconds', 'Seconds', 1, .001, 60]], code: ({ seconds }) => `G4 P${seconds}` },
  repeat: { label: 'Repeat', group: 'control', fields: [['count', 'Times', 2, 2, 20]] },
};

export function compileMacroBlocks(blocks) {
  const lines = ['G21 G90 G54 G94'];
  let count = 0;
  function emit(stack, depth) {
    if (!Array.isArray(stack) || !stack.length || depth > maxDepth) throw new Error('Add commands to each block stack.');
    for (const block of stack) {
      const definition = block && Object.hasOwn(definitions, block.type) && definitions[block.type];
      if (!definition || ++count > 300) throw new Error('The macro has too many expanded blocks or an invalid block type.');
      const values = Object.fromEntries(definition.fields.map(([key, label, , min, max]) => {
        const value = block[key];
        if (!Number.isFinite(value) || value < min || value > max || (['count', 'rpm'].includes(key) && !Number.isInteger(value))) {
          throw new Error(`${definition.label} · enter ${label} from ${min} to ${max}.`);
        }
        return [key, Number(value.toFixed(3))];
      }));
      if (block.type === 'repeat') {
        for (let i = 0; i < values.count; i += 1) emit(block.children, depth + 1);
      } else lines.push(definition.code(values));
    }
  }
  emit(blocks, 0);
  const text = lines.join('\n');
  if (text.length > 8000) throw new Error('The generated macro exceeds 8,000 characters.');
  return text;
}

export function createMacroBlockEditor(root, preview, report) {
  let blocks;
  let dragged;
  const make = (tag, text, className = '') => {
    const node = document.createElement(tag);
    node.className = className;
    if (text) node.textContent = text;
    return node;
  };
  function button(text, label, act) {
    const node = make('button', text, 'pcb-tool');
    node.type = 'button';
    node.setAttribute('aria-label', label);
    node.addEventListener('click', act);
    return node;
  }
  function previewCode() {
    try { preview.textContent = compileMacroBlocks(blocks); report(''); return preview.textContent; }
    catch (error) { preview.textContent = ''; report(error.message); return ''; }
  }
  function render() {
    let total = 0;
    function count(stack) {
      for (const block of stack) {
        total += 1;
        if (block.type === 'repeat') count(block.children);
      }
    }
    count(blocks);
    function renderStack(stack, depth) {
      const list = make('div', '', 'cnc-block-stack');
      for (const [index, block] of stack.entries()) {
        const def = definitions[block.type];
        const node = make('article', '', `cnc-block cnc-block-${def.group}`);
        const header = make('div', '', 'cnc-block-heading');
        const handle = make('span', '⠿', 'cnc-block-grip');
        handle.title = 'Drag to reorder within this stack';
        handle.draggable = true;
        handle.addEventListener('dragstart', (event) => {
          dragged = { stack, index };
          event.dataTransfer.setData('text/plain', def.label);
          event.dataTransfer.effectAllowed = 'move';
        });
        handle.addEventListener('dragend', () => { dragged = null; });
        header.addEventListener('dragover', (event) => {
          if (dragged?.stack === stack) event.preventDefault();
        });
        header.addEventListener('drop', (event) => {
          if (dragged?.stack !== stack) return;
          event.preventDefault();
          const [item] = stack.splice(dragged.index, 1);
          stack.splice(index, 0, item);
          dragged = null;
          render();
        });
        const up = button('↑', `Move ${def.label} block up`, () => {
          [stack[index - 1], stack[index]] = [block, stack[index - 1]];
          render();
        });
        const down = button('↓', `Move ${def.label} block down`, () => {
          [stack[index + 1], stack[index]] = [block, stack[index + 1]];
          render();
        });
        up.disabled = index === 0;
        down.disabled = index === stack.length - 1;
        header.append(handle, make('strong', def.label), up, down, button('×', `Remove ${def.label} block`, () => {
          stack.splice(index, 1);
          render();
        }));
        node.append(header);
        if (def.fields.length) {
          const fields = make('div', '', 'cnc-block-fields');
          for (const [key, label, , min, max] of def.fields) {
            const holder = make('label', label);
            const input = make('input');
            input.type = 'number';
            input.min = min;
            input.max = max;
            input.step = ['count', 'rpm'].includes(key) ? '1' : 'any';
            input.value = Number.isFinite(block[key]) ? block[key] : '';
            input.addEventListener('input', () => { block[key] = input.valueAsNumber; previewCode(); });
            holder.append(input);
            fields.append(holder);
          }
          node.append(fields);
        }
        if (block.type === 'repeat') node.append(renderStack(block.children, depth + 1));
        list.append(node);
      }
      const addRow = make('div', '', 'cnc-buttons cnc-block-add');
      const picker = make('select');
      picker.setAttribute('aria-label', depth ? 'Block type inside repeat' : 'Block type');
      for (const [type, def] of Object.entries(definitions)) {
        if (type !== 'repeat' || depth < maxDepth) picker.add(new Option(def.label, type));
      }
      const add = button('Add block', depth ? 'Add block inside repeat' : 'Add block', () => {
        const type = picker.value;
        const values = Object.fromEntries(definitions[type].fields.map(([key, , value]) => [key, value]));
        stack.push({ type, ...values, ...(type === 'repeat' ? { children: [] } : {}) });
        render();
      });
      add.disabled = total >= maxBlocks;
      addRow.append(picker, add);
      list.append(addRow);
      return list;
    }
    root.replaceChildren(renderStack(blocks, 0));
    if (blocks.length) previewCode();
    else { preview.textContent = ''; report(''); }
  }
  function load(value = []) {
    blocks = structuredClone(value);
    render();
  }
  load();
  return { load, convert: previewCode, blocks: () => structuredClone(blocks) };
}
