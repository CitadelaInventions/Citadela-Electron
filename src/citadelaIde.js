import { basicSetup, EditorView } from 'codemirror';
import { cpp } from '@codemirror/lang-cpp';
import { syntaxHighlighting, HighlightStyle } from '@codemirror/language';
import { tags } from '@lezer/highlight';
import { ideBoards } from './microcontrollerBoards.js';
import { getComponentDefinition } from './componentCatalog.js';

const storage = 'citadela-ide-sketch';
const starter = '// Pick a board and verify the sketch.\n\nvoid setup() {\n  Serial.begin(115200);\n}\n\nvoid loop() {\n  Serial.println("Hello from Citadela");\n  delay(1000);\n}\n';
const editorColors = EditorView.theme({
  '&': { color: '#e5f1ee', backgroundColor: '#14232a' },
  '.cm-content': { caretColor: '#fff', fontSize: '13px' },
  '.cm-gutters': { backgroundColor: '#192e37', color: '#9ab3bd', border: 'none' },
  '.cm-activeLine': { backgroundColor: '#1e3540' },
  '.cm-activeLineGutter': { backgroundColor: '#27424f' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground': { background: '#305466' },
}, { dark: true });
const syntax = syntaxHighlighting(HighlightStyle.define([
  { tag: [tags.keyword, tags.modifier, tags.definitionKeyword], color: '#e2a8ff' },
  { tag: [tags.string, tags.character], color: '#aedf98' },
  { tag: [tags.number, tags.bool, tags.atom], color: '#ffc286' },
  { tag: [tags.comment, tags.lineComment], color: '#8faeb3', fontStyle: 'italic' },
  { tag: [tags.typeName, tags.className, tags.standard(tags.variableName)], color: '#77dacf' },
  { tag: [tags.function(tags.definition(tags.variableName)), tags.function(tags.variableName)], color: '#80ccff' },
]));

export function createCitadelaIde({ activateSimulation, getDocument, placeBoard, installSketch,
  stopSketch, getRuntime, getVoltage, setPin, snapshot, pause }) {
  const $ = (id) => document.getElementById(id);
  const api = window.citadelaIde;
  const board = $('ideBoard'), port = $('idePort'), bench = $('ideBenchBoard'), pin = $('ideGpioPin');
  const mode = $('ideGpioMode'), output = $('ideOutput'), serial = $('ideSimSerial');
  const libs = $('ideLibraries'), target = $('ideSource');
  const states = new Map(ideBoards.map(([name, fqbn, type]) => [fqbn, { name, type, fqbn }]));
  let visible = false, pane = 'sketch', installed = [], busy = false, monitoring = false, initialized = false, draft;
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(storage)) ?? {}; } catch { /* use initial sketch */ }
  for (const [name, fqbn] of ideBoards) board.add(new Option(name, fqbn));
  if (states.has(saved.board)) board.value = saved.board;
  let fileName = typeof saved.fileName === 'string' ? saved.fileName : 'Sketch.ino';
  $('ideFileName').textContent = fileName;
  const selected = () => states.get(board.value);
  const currentBoard = () => getDocument().components.find(({ id }) => id === bench.value);
  const report = (message) => { $('ideStatus').textContent = message; };
  const source = () => editor.state.doc.toString();
  function remember() {
    try { localStorage.setItem(storage, JSON.stringify({ board: board.value, fileName, source: source() })); } catch { /* optional */ }
  }
  const editor = new EditorView({
    doc: typeof saved.source === 'string' ? saved.source.slice(0, 100000) : starter,
    parent: target, extensions: [basicSetup, cpp(), syntax, editorColors,
      EditorView.contentAttributes.of({ 'aria-label': 'Citadela sketch' }),
      EditorView.updateListener.of((change) => { if (change.docChanged) remember(); })],
  });
  const replace = (text) => editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: text } });
  const appendOutput = (text) => {
    output.textContent = (output.textContent + text).slice(-18000);
    output.scrollTop = output.scrollHeight;
  };
  const boundButtons = ['ideCompile', 'ideUpload', 'ideRunSketch', 'ideInstallCore', 'ideRefreshLibraryIndex'];
  function paint() {
    for (const id of boundButtons) $(id).disabled = busy || (id !== 'ideRunSketch' && !api);
    $('ideUpload').disabled ||= !port.value;
    $('ideMonitor').disabled = !api || !port.value;
    $('ideMonitor').textContent = monitoring ? 'Close serial monitor' : 'Open serial monitor';
    $('ideSendSerial').hidden = !monitoring;
    $('idePlaceBoard').disabled = !selected()?.type;
    $('ideRunSketch').disabled ||= !selected()?.type || !bench.value;
    $('ideStopSketch').disabled = !getRuntime(bench.value);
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
    const previous = pin.value;
    if (esp) {
      pin.replaceChildren(...getComponentDefinition(part.type).pins.filter(({ id }) => id.startsWith('io'))
        .map(({ id, label }) => new Option(label, id)));
      if ([...pin.options].some(({ value }) => value === previous)) pin.value = previous;
    }
    $('ideGpioControls').hidden = !esp;
    $('ideBenchHint').textContent = esp ? '3.3 V GPIO bench. Run simple pinMode, digitalRead, digitalWrite and delay sketches.'
      : part ? 'ATmega328P firmware runs in the circuit. Add parts and wire them in the 3D view.'
        : 'Place the selected Uno R3, classic Nano, or ESP board to run a sketch in the circuit.';
    sync();
  }
  function sync() {
    if (!visible || pane !== 'simulation') return;
    const part = currentBoard();
    if (part && !$('ideGpioControls').hidden) {
      const readout = getVoltage(part.id, pin.value);
      $('idePinVoltage').textContent = Number.isFinite(readout) ? `${readout.toFixed(2)} V` : '—';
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
    else editor.requestMeasure();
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
  const request = () => ({ fqbn: board.value, source: source(), ...(port.value ? { port: port.value } : {}) });
  $('ideSketchTab').addEventListener('click', () => choosePane('sketch'));
  $('ideSimulationTab').addEventListener('click', () => choosePane('simulation'));
  board.addEventListener('change', () => { remember(); refreshBench(); });
  bench.addEventListener('change', () => { refreshPins(); paint(); });
  port.addEventListener('change', paint);
  $('ideRefreshPorts').addEventListener('click', () => void ports());
  $('ideCompile').addEventListener('click', () => void task('Compiling the sketch…', async () => {
    const result = await command('compile', request());
    appendOutput(`${result.output}\n`); report('Sketch compiled successfully.');
  }));
  $('ideUpload').addEventListener('click', () => void task('Compiling and uploading…', async () => {
    const result = await command('upload', request());
    monitoring = false;
    appendOutput(`${result.output}\n`); report('Upload complete.');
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
    fileName = file.name; $('ideFileName').textContent = fileName; replace(await file.text()); remember();
  });
  $('ideSave').addEventListener('click', () => {
    const url = URL.createObjectURL(new Blob([source()], { type: 'text/plain' }));
    const link = document.createElement('a'); link.href = url; link.download = fileName; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000); report(`Saved ${fileName}.`);
  });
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
      const compiled = avr ? await command('compile', settings) : null;
    await installSketch(part.id, settings.source, compiled);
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
    void task('Qwen 9B is drafting a sketch from the circuit…', async () => {
      if (!api) throw new Error('Open the Windows desktop app to use the local AI.');
      const sketch = request(), view = snapshot(currentBoard()?.id);
      draft = { ...await api.draft({ ...sketch, ...view, prompt }), board: sketch.fqbn, base: sketch.source };
      $('ideAiDraft').hidden = false; $('ideAiSummary').textContent = draft.summary;
      $('ideAiSource').textContent = draft.source; report('AI draft ready for review.');
    });
  });
  $('ideAcceptAi').addEventListener('click', () => {
    if (!draft) return;
    if (draft.board !== board.value || draft.base !== source()) { report('The board or sketch changed. Request a new draft.'); return; }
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
    refreshBench, sync,
  };
}
