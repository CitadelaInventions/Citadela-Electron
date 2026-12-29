import { authorizeWorkflowAI } from './workflowWeb.js';
import { saveCitadelaBlob } from './fileManager.js';
import { basicSetup, EditorView } from 'codemirror';
import { cpp } from '@codemirror/lang-cpp';
import { python } from '@codemirror/lang-python';
import { Compartment } from '@codemirror/state';
import { syntaxHighlighting, HighlightStyle } from '@codemirror/language';
import { tags } from '@lezer/highlight';
import { ideBoards } from './microcontrollerBoards.js';
import { getComponentDefinition } from './componentCatalog.js';
import { compiledEspChip } from './espFirmwareBench.js';

const storage = 'citadela-ide-sketch';
const pythonStarter = 'from time import sleep\n\nwhile True:\n    print("Hello from Citadela")\n    sleep(1)\n';
const starter = '// Pick a board and verify the sketch.\n\nvoid setup() {\n  Serial.begin(115200);\n}\n\nvoid loop() {\n  Serial.println("Hello from Citadela");\n  delay(1000);\n}\n';
const editorColors = EditorView.theme({
  '&': { color: 'var(--ide-text)', backgroundColor: 'var(--ide-editor)' },
  '.cm-content': { caretColor: 'var(--ide-accent)', fontSize: '13px', lineHeight: '1.65' },
  '.cm-gutters': { backgroundColor: 'var(--ide-background)', color: 'var(--ide-comment)', border: 'none' },
  '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'color-mix(in srgb, var(--ide-accent) 9%, transparent)' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
    background: 'color-mix(in srgb, var(--ide-accent) 27%, transparent)',
  },
});
const syntax = syntaxHighlighting(HighlightStyle.define([
  { tag: [tags.keyword, tags.modifier, tags.definitionKeyword, tags.processingInstruction], color: 'var(--ide-keyword)' },
  { tag: [tags.string, tags.character], color: 'var(--ide-string)' },
  { tag: [tags.number, tags.bool, tags.atom], color: 'var(--ide-number)' },
  { tag: [tags.comment, tags.lineComment], color: 'var(--ide-comment)', fontStyle: 'italic' },
  { tag: [tags.typeName, tags.className, tags.standard(tags.variableName),
    tags.function(tags.definition(tags.variableName)), tags.function(tags.variableName)], color: 'var(--ide-function)' },
]));

function installOutputSplitter(pane, handle) {
  const key = 'citadela-ide-console-height';
  let height = 172;
  try { height = Number(localStorage.getItem(key)) || height; } catch { /* use initial height */ }
  function resize(value, persist = false) {
    const available = pane.parentElement.clientHeight;
    if (!available) return;
    const max = Math.max(70, available - 135);
    height = Math.round(Math.max(70, Math.min(max, value)));
    pane.style.setProperty('--ide-console-height', `${height}px`);
    handle.setAttribute('aria-valuemax', String(max));
    handle.setAttribute('aria-valuenow', String(height));
    if (persist) { try { localStorage.setItem(key, String(height)); } catch { /* optional */ } }
  }
  let drag;
  handle.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || !pane.open) return;
    handle.setPointerCapture(event.pointerId);
    drag = { top: event.clientY, height };
    event.preventDefault();
  });
  handle.addEventListener('pointermove', (event) => {
    if (drag) resize(drag.height + drag.top - event.clientY, true);
  });
  handle.addEventListener('lostpointercapture', () => { drag = null; });
  handle.addEventListener('keydown', (event) => {
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    if (!pane.open) pane.open = true;
    resize({ ArrowUp: height + 24, ArrowDown: height - 24, Home: 70, End: Infinity }[event.key], true);
  });
  const observer = new ResizeObserver(() => resize(height));
  observer.observe(pane.parentElement);
  return () => resize(height);
}

export function createCitadelaIde({ activateSimulation, getDocument, placeBoard, installSketch,
  stopSketch, getRuntime, getVoltage, setPin, snapshot, pause, ensureRunning, espFirmware }) {
  const $ = (id) => document.getElementById(id);
  const api = window.citadelaIde;
  const board = $('ideBoard'), port = $('idePort'), bench = $('ideBenchBoard'), pin = $('ideGpioPin');
  const mode = $('ideGpioMode'), output = $('ideOutput'), serial = $('ideSimSerial');
  const engine = $('ideEspEngine');
  const partition = $('idePartition');
  const language = $('ideLanguage'), grammar = new Compartment();
  const libs = $('ideLibraries'), target = $('ideSource');
  const states = new Map(ideBoards.map(([name, fqbn, type]) => [fqbn, { name, type, fqbn }]));
  let visible = false, pane = 'sketch', installed = [], busy = false, monitoring = false, initialized = false, draft;
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(storage)) ?? {}; } catch { /* use initial sketch */ }
  for (const [name, fqbn] of ideBoards) board.add(new Option(name, fqbn));
  if (states.has(saved.board)) board.value = saved.board;
  if (['no_ota', 'huge_app'].includes(saved.partition)) partition.value = saved.partition;
  let fileName = typeof saved.fileName === 'string' ? saved.fileName : 'Sketch.ino';
  let pythonFile = typeof saved.pythonFile === 'string' ? saved.pythonFile : 'main.py';
  let cppText = typeof saved.source === 'string' ? saved.source.slice(0, 100000) : starter;
  let pythonText = typeof saved.pythonSource === 'string' ? saved.pythonSource.slice(0, 100000) : pythonStarter;
  let editing = saved.language === 'python' ? 'python' : 'cpp';
  language.value = editing;
  const currentName = () => editing === 'python' ? pythonFile : fileName;
  $('ideFileName').textContent = currentName();
  const selected = () => states.get(board.value);
  const currentBoard = () => getDocument().components.find(({ id }) => id === bench.value);
  const report = (message) => { $('ideStatus').textContent = message; };
  const source = () => editor.state.doc.toString();
  function remember() {
    if (editing === 'python') pythonText = source();
    else cppText = source();
    try { localStorage.setItem(storage, JSON.stringify(sketchSnapshot())); } catch { /* optional */ }
  }
  const sketchSnapshot = () => ({ board: board.value, partition: partition.value, fileName, source: cppText,
    pythonFile, pythonSource: pythonText, language: editing });
  const editor = new EditorView({
    doc: editing === 'python' ? pythonText : cppText,
    parent: target, extensions: [basicSetup, grammar.of(editing === 'python' ? python() : cpp()), syntax, editorColors,
      EditorView.contentAttributes.of({ 'aria-label': 'Citadela sketch' }),
      EditorView.updateListener.of((change) => { if (change.docChanged) remember(); })],
  });
  const measureOutput = installOutputSplitter($('ideOutputPane'), $('ideOutputSplitter'));
  const replace = (text) => editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: text } });
  function chooseLanguage(next) {
    editing = next === 'python' ? 'python' : 'cpp';
    const text = editing === 'python' ? pythonText : cppText;
    language.value = editing;
    $('ideFileName').textContent = currentName();
    editor.dispatch({ effects: grammar.reconfigure(editing === 'python' ? python() : cpp()),
      changes: { from: 0, to: editor.state.doc.length, insert: text } });
    remember(); paint();
  }
  const appendOutput = (text) => {
    output.textContent = (output.textContent + text).slice(-18000);
    output.scrollTop = output.scrollHeight;
  };
  const boundButtons = ['ideCompile', 'ideUpload', 'ideRunSketch', 'ideInstallCore', 'ideRefreshLibraryIndex'];
  function paint() {
    for (const id of boundButtons) $(id).disabled = busy || (id !== 'ideRunSketch' && !api);
    $('ideUpload').disabled ||= !port.value;
    const usingPython = editing === 'python';
    const pythonTarget = usingPython && (board.value.startsWith('esp32:esp32:') || board.value === 'arduino:esp32:nano_nora');
    $('ideCompile').hidden = usingPython;
    $('ideFlashPython').hidden = !usingPython;
    $('ideFlashPython').disabled = busy || !port.value || !api || !pythonTarget;
    $('ideUpload').disabled ||= usingPython && !pythonTarget;
    $('ideUpload').textContent = usingPython ? 'Upload main.py' : 'Upload to board';
    document.querySelector('.ide-ai-panel').hidden = usingPython;
    libs.closest('details').hidden = usingPython;
    $('ideMonitor').disabled = !api || !port.value;
    $('ideMonitor').textContent = monitoring ? 'Close serial monitor' : 'Open serial monitor';
    $('ideSendSerial').hidden = !monitoring;
    $('idePlaceBoard').disabled = !selected()?.type;
    $('ideRunSketch').disabled ||= usingPython || !selected()?.type || !bench.value;
    $('ideStopSketch').disabled = !getRuntime(bench.value);
    $('ideFlashLayout').hidden = !selected()?.type?.startsWith('esp32_');
  }
  function unroll(error) { return error.message.replace(/^Error invoking remote method .*?: Error: /, ''); }
  async function task(label, callback) {
    if (busy) return;
    busy = true; report(label); paint();
    try { await callback(); }
    catch (error) { const message = unroll(error); report(message.split('\n')[0]); appendOutput(`${message}\n`); }
    finally { busy = false; paint(); }
  }
  const command = (name, data) => {
    if (!api) throw new Error('Open the Windows desktop app to use Arduino CLI.');
    return api.command(name, data);
  };

  function refreshBench() {
    const needed = selected()?.type;
    const boards = getDocument().components.filter(({ type }) => type === needed);
    const value = bench.value;
    const choices = boards.map((part) => new Option(part.name || `${selected().name} · ${part.id}`, part.id));
    if (!choices.length) choices.push(new Option('No matching board in the circuit', ''));
    bench.replaceChildren(...choices);
    if (boards.some(({ id }) => id === value)) bench.value = value;
    refreshPins(); paint();
  }
  function refreshPins() {
    const part = currentBoard();
    const esp = getComponentDefinition(part?.type)?.electricalModel === 'esp_board';
    const compiled = Boolean(compiledEspChip(part?.type));
    $('ideEspEngineRow').hidden = !compiled;
    const previous = pin.value;
    if (esp) {
      pin.replaceChildren(...getComponentDefinition(part.type).pins.filter(({ id }) => id.startsWith('io'))
        .map(({ id, label }) => new Option(label, id)));
      if ([...pin.options].some(({ value }) => value === previous)) pin.value = previous;
    }
    $('ideGpioControls').hidden = !esp;
    $('ideBenchHint').textContent = esp
      ? compiled && engine.value === 'compiled'
        ? 'Arduino CLI boots the compiled sketch. Wire analog sensors or an SHT31 to the board and use the virtual radios below.'
        : '3.3 V GPIO bench for simple pinMode, digitalRead, digitalWrite and delay sketches.'
      : part ? 'ATmega328P firmware runs in the circuit. Add parts and wire them in the 3D view.'
        : 'Place the selected Uno R3, classic Nano, or ESP board to run a sketch in the circuit.';
    espFirmware?.paint(part, engine.value);
    sync();
  }
  function sync() {
    if (!visible || pane !== 'simulation') return;
    const part = currentBoard();
    if (part && !$('ideGpioControls').hidden) {
      const readout = getVoltage(part.id, pin.value);
      const voltage = Number.isFinite(readout) ? `${readout.toFixed(2)} V` : '—';
      const pwm = espFirmware?.getPwm(part.id, pin.value);
      $('idePinVoltage').textContent = pwm
        ? `${voltage} · ${Math.round(1 / pwm.periodSeconds)} Hz · ${(pwm.duty * 100).toFixed(1)}% duty` : voltage;
      mode.value = String(part.params[pin.value] ?? 0);
      mode.disabled = Boolean(getRuntime(part.id)) || !Object.hasOwn(part.params, pin.value);
    }
    const text = part && getRuntime(part.id)?.serial() || '';
    serial.hidden = !text;
    if (serial.textContent !== text) serial.textContent = text;
  }
  function choosePane(next) {
    pane = next;
    for (const [key, name] of [['sketch', 'Sketch'], ['simulation', 'Simulation']]) {
      $(`ide${name}Tab`).setAttribute('aria-selected', String(key === next));
      $(`ide${name}Panel`).hidden = key !== next;
    }
    activateSimulation(next);
    if (next === 'simulation') refreshBench();
    else { editor.requestMeasure(); measureOutput(); }
  }
  async function ports() {
    try {
      const value = port.value;
      const rows = await command('ports');
      port.replaceChildren(new Option('Select a board port', ''), ...rows.map(({ path, label }) => new Option(`${path} · ${label}`, path)));
      if (rows.some(({ path }) => path === value)) port.value = value;
      paint();
    } catch (error) { report(unroll(error)); }
  }
  function showLibraries(results) {
    libs.replaceChildren();
    for (const entry of results) {
      const found = installed.find(({ name }) => name === entry.name);
      const card = document.createElement('article');
      const label = document.createElement('strong');
      label.textContent = `${entry.name}${(found ?? entry).version ? ` · ${(found ?? entry).version}` : ''}`;
      const description = document.createElement('p');
      description.textContent = entry.description || '';
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'pcb-tool';
      button.textContent = found ? 'Include in sketch' : 'Install';
      button.disabled = Boolean(found && !found.headers.length);
      button.addEventListener('click', () => {
        if (found) {
          const current = source();
          const lines = found.headers.map((header) => `#include <${header}>`).filter((line) => !current.includes(line));
          if (lines.length) editor.dispatch({ changes: { from: 0, insert: `${lines.join('\n')}\n\n` } });
          editor.focus(); report(`Included ${entry.name}.`);
        } else void task(`Installing ${entry.name}…`, async () => {
          installed = await command('library-install', { name: entry.name });
          showLibraries(results); report(`${entry.name} installed.`);
        });
      });
      card.append(label, description, button); libs.append(card);
    }
    if (!results.length) libs.textContent = 'No libraries match.';
  }
  function showBoards(results) {
    const holder = $('ideBoardResults'); holder.replaceChildren();
    for (const [name, fqbn] of results) {
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'pcb-tool'; button.textContent = name;
      button.addEventListener('click', () => {
        if (!states.has(fqbn)) { states.set(fqbn, { name, fqbn }); board.add(new Option(name, fqbn)); }
        board.value = fqbn; refreshBench(); remember(); report(`Selected ${name}.`);
      });
      holder.append(button);
    }
    if (!results.length) holder.textContent = 'No installed boards match.';
  }
  const request = () => ({
    fqbn: selected()?.type?.startsWith('esp32_') && partition.value
      ? `${board.value}:PartitionScheme=${partition.value}` : board.value,
    source: source(), ...(port.value ? { port: port.value } : {}),
  });
  $('ideSketchTab').addEventListener('click', () => choosePane('sketch'));
  $('ideSimulationTab').addEventListener('click', () => choosePane('simulation'));
  board.addEventListener('change', () => { remember(); refreshBench(); });
  partition.addEventListener('change', remember);
  language.addEventListener('change', () => { chooseLanguage(language.value); refreshPins(); });
  bench.addEventListener('change', () => { refreshPins(); paint(); });
  engine.addEventListener('change', () => refreshPins());
  port.addEventListener('change', paint);
  $('ideRefreshPorts').addEventListener('click', () => void ports());
  $('ideCompile').addEventListener('click', () => void task('Compiling the sketch…', async () => {
    const result = await command('compile', request());
    appendOutput(`${result.output}\n`); report('Sketch compiled successfully.');
  }));
  $('ideUpload').addEventListener('click', () => void task('Compiling and uploading…', async () => {
    if (editing === 'python') {
      if (!window.confirm(`Replace main.py on ${port.value} and restart the board?`)) return report('Python upload canceled.');
      const result = await command('python-upload', request());
      monitoring = false; appendOutput(`${result}\n`); report(result); return;
    }
    const result = await command('upload', request());
    monitoring = false;
    appendOutput(`${result.output}\n`); report('Upload complete.');
  }));
  $('ideFlashPython').addEventListener('click', () => void task('Installing MicroPython firmware…', async () => {
    const result = await api.flashPython(request());
    if (result === null) return report('Firmware installation canceled.');
    monitoring = false; appendOutput(`${result}\n`); report('MicroPython firmware installed.');
  }));
  $('ideInstallCore').addEventListener('click', () => void task('Installing board tools…', async () => {
    const result = await command('core-install', request());
    appendOutput(`${result}\n`); report('Board package installed.');
  }));
  $('ideFindBoards').addEventListener('submit', (event) => {
    event.preventDefault();
    const query = event.currentTarget.querySelector('input').value;
    void task('Finding installed boards…', async () => {
      showBoards(await command('boards', { query }));
      report('Installed boards loaded.');
    });
  });
  $('ideLibrarySearch').addEventListener('submit', (event) => {
    event.preventDefault();
    const query = event.currentTarget.querySelector('input').value;
    void task('Searching the Arduino library index…', async () => {
      showLibraries(query.trim() ? await command('library-search', { query }) : installed); report('Library search complete.');
    });
  });
  $('ideRefreshLibraryIndex').addEventListener('click', () => void task('Refreshing the Arduino library index…', async () => {
    await command('library-index'); installed = await command('libraries'); showLibraries(installed); report('Library index refreshed.');
  }));
  $('ideOpen').addEventListener('click', () => $('ideOpenFile').click());
  $('ideOpenFile').addEventListener('change', async (event) => {
    const file = event.target.files[0]; event.target.value = '';
    if (!file) return;
    if (file.size > 200000) { report('Choose a sketch under 200 KB.'); return; }
    if (/\.py$/i.test(file.name)) {
      pythonFile = file.name; pythonText = await file.text(); chooseLanguage('python');
    } else {
      fileName = file.name; cppText = await file.text(); chooseLanguage('cpp');
    }
  });
  $('ideSave').addEventListener('click', () => void task('Saving sketch…', async () => {
    const name = currentName();
    const result = await saveCitadelaBlob(name, new Blob([source()], { type: 'text/plain' }));
    report(result.canceled ? 'Save canceled.' : `Saved ${name}.`);
  }));
  $('ideMonitor').addEventListener('click', () => void task('Updating the serial monitor…', async () => {
    if (monitoring) { await command('monitor-close'); monitoring = false; }
    else { await command('monitor-open', { port: port.value, baud: $('ideBaud').valueAsNumber }); monitoring = true; }
    report(monitoring ? 'Serial monitor open.' : 'Serial monitor closed.');
  }));
  $('ideClearOutput').addEventListener('click', () => { output.textContent = ''; });
  $('ideSendSerial').addEventListener('submit', (event) => {
    event.preventDefault();
    const input = event.currentTarget.querySelector('input');
    void command('monitor-send', { text: input.value }).then(() => { input.value = ''; }).catch((error) => report(unroll(error)));
  });
  api?.onSerial(appendOutput);
  $('idePlaceBoard').addEventListener('click', () => {
    if (selected()?.type) { placeBoard(selected().type); report('Click the 3D workspace to place the board.'); }
  });
  $('ideRunSketch').addEventListener('click', () => void task('Preparing the simulation…', async () => {
    const part = currentBoard(), settings = request();
    if (!part || !selected()?.type) throw new Error('Place the selected board in the circuit first.');
    const avr = ['arduino_uno', 'arduino_nano'].includes(part.type);
    if (compiledEspChip(part.type) && engine.value === 'compiled') {
      report('Compiling ESP firmware and starting the emulator…');
      const result = await espFirmware.run(part, settings);
      appendOutput(`${result.output}\n`);
      serial.hidden = false;
      ensureRunning();
    } else {
      espFirmware?.stop(part.id);
      const compiled = avr ? await command('compile', settings) : null;
      await installSketch(part.id, settings.source, compiled);
    }
    report('Sketch running in the circuit.'); refreshBench();
  }));
  $('ideStopSketch').addEventListener('click', () => { if (bench.value) stopSketch(bench.value); refreshBench(); report('Sketch stopped.'); });
  $('ideRunPause').addEventListener('click', pause);
  pin.addEventListener('change', sync);
  mode.addEventListener('change', () => setPin(bench.value, pin.value, Number(mode.value)));
  $('ideAskAi').addEventListener('submit', (event) => {
    event.preventDefault();
    const prompt = $('ideAiPrompt').value.trim();
    if (!prompt) return;
    if (busy) return;
    const form = event.currentTarget;
    form.setAttribute('aria-busy', 'true');
    const submit = form.querySelector('button');
    submit.disabled = true;
    void task('Qwen 9B is drafting a sketch from the circuit…', async () => {
      if (!api) throw new Error('Open the Windows desktop app to use the local AI.');
      await authorizeWorkflowAI('sketch', prompt);
      const sketch = request(), view = snapshot(currentBoard()?.id);
      draft = { ...await api.draft({ ...sketch, ...view, prompt }), board: sketch.fqbn, base: sketch.source };
      $('ideAiDraft').hidden = false; $('ideAiSummary').textContent = draft.summary;
      $('ideAiSource').textContent = draft.source; report('AI draft ready for review.');
    }).finally(() => { form.setAttribute('aria-busy', 'false'); submit.disabled = false; });
  });
  $('ideAcceptAi').addEventListener('click', () => {
    if (!draft) return;
    if (draft.board !== request().fqbn || draft.base !== source()) { report('The board or sketch changed. Request a new draft.'); return; }
    replace(draft.source); draft = null; $('ideAiDraft').hidden = true; report('AI sketch applied to the editor.');
  });
  $('ideDismissAi').addEventListener('click', () => { draft = null; $('ideAiDraft').hidden = true; });
  return {
    setVisible(value) {
      visible = value; $('ideViewport').hidden = !value;
      if (!visible) return;
      choosePane(pane);
      if (pane === 'sketch') refreshBench();
      if (!initialized && api) {
        initialized = true; void ports();
        void task('Loading Arduino tooling…', async () => {
          installed = await command('libraries'); showLibraries(installed); report('Arduino tooling ready.');
        });
      }
    },
    refreshBench, sync, snapshot: sketchSnapshot,
    sourceText: source,
    workflowCaret() {
      if (pane !== 'sketch' || target.offsetWidth === 0) return null;
      const { head, anchor } = editor.state.selection.main, doc = editor.state.doc;
      const current = doc.lineAt(head), from = doc.lineAt(anchor);
      return { language: editing, line: current.number, column: head - current.from,
        anchorLine: from.number, anchorColumn: anchor - from.from };
    },
    workflowPoint(caret) {
      if (pane !== 'sketch' || caret.language !== editing || caret.line < 1 || caret.line > editor.state.doc.lines) return null;
      const line = editor.state.doc.line(caret.line);
      const rect = editor.coordsAtPos(Math.min(line.to, line.from + caret.column));
      const clip = editor.scrollDOM.getBoundingClientRect();
      return rect && rect.top >= clip.top - 2 && rect.top < clip.bottom && rect.left >= clip.left && rect.left < clip.right
        ? { x: rect.left, y: rect.top } : null;
    },
    replaceSource(text) { if (typeof text === 'string' && text.length <= 100_000) replace(text); },
    insertText(text) {
      const selection = editor.state.selection.main;
      if (editor.state.doc.length - (selection.to - selection.from) + text.length > 100_000) {
        throw new Error('This selection would exceed the 100,000 character sketch limit.');
      }
      choosePane('sketch');
      editor.dispatch({ changes: { from: selection.from, to: selection.to, insert: text },
        selection: { anchor: selection.from + text.length }, scrollIntoView: true, userEvent: 'input.paste' });
      editor.focus();
      report('Text inserted into ' + currentName() + '.');
    },
    loadSketches(data) {
      board.value = states.has(data?.board) ? data.board : ideBoards[0][1];
      partition.value = data?.partition === 'no_ota' || data?.partition === 'huge_app' ? data.partition : '';
      fileName = typeof data?.fileName === 'string' ? data.fileName.slice(0, 100) : 'Sketch.ino';
      pythonFile = typeof data?.pythonFile === 'string' ? data.pythonFile.slice(0, 100) : 'main.py';
      cppText = typeof data?.source === 'string' ? data.source.slice(0, 100000) : starter;
      pythonText = typeof data?.pythonSource === 'string' ? data.pythonSource.slice(0, 100000) : pythonStarter;
      chooseLanguage(data?.language); refreshBench();
    },
  };
}
