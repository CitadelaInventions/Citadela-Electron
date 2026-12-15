import { basicSetup, EditorView } from 'codemirror';
import { cpp } from '@codemirror/lang-cpp';
import { UNO_BLINK, normalizeUnoFirmware } from './arduinoUno.js';

export function createUnoEditor(dialog, { upload, getRuntime }) {
  const control = (id) => dialog.querySelector(`#${id}`);
  const status = control('unoCodeStatus');
  const diagnostics = control('unoDiagnostics');
  const serial = control('unoSerialLog');
  const serialInput = control('unoSerialInput');
  const uploadButton = control('unoUpload');
  const resetButton = control('unoReset');
  const file = control('unoCodeFile');
  let boardId = null;
  let session = 0;
  let busy = false;
  let editor;

  function report(message, error = false) {
    status.textContent = message;
    status.classList.toggle('is-error', error);
  }

  function setText(source) {
    editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: source } });
  }

  async function compile() {
    if (busy) return;
    const source = editor.state.doc.toString();
    const token = session;
    busy = true;
    uploadButton.disabled = true;
    file.disabled = true;
    report('Compiling for Arduino Uno…');
    diagnostics.hidden = true;
    try {
      if (!window.arduino) throw new Error('Open Citadela Electron to compile an Arduino sketch.');
      const { hex, output } = await window.arduino.compile(source);
      if (token !== session) return;
      upload(boardId, { source, hex });
      diagnostics.textContent = output;
      diagnostics.hidden = !output;
      report('Uploaded to the simulated Uno.');
    } catch (error) {
      if (token !== session) return;
      diagnostics.textContent = error.message;
      diagnostics.hidden = false;
      report('Upload failed. The Uno kept its previous program.', true);
    } finally {
      if (token === session) {
        busy = false;
        uploadButton.disabled = false;
        file.disabled = false;
      }
    }
  }

  function update() {
    if (!dialog.open) return;
    const runtime = getRuntime(boardId);
    const message = runtime?.serial() || '';
    if (serial.textContent !== message) {
      serial.textContent = message;
      serial.scrollTop = serial.scrollHeight;
    }
    resetButton.disabled = !runtime;
    control('unoSerialSend').disabled = !runtime;
  }

  control('closeUnoEditor').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => { if (!dialog.open) session += 1; });
  uploadButton.addEventListener('click', compile);
  resetButton.addEventListener('click', () => {
    getRuntime(boardId)?.boot();
    report('Uno reset.');
  });
  control('unoClearSerial').addEventListener('click', () => {
    getRuntime(boardId)?.clearSerial();
    update();
  });
  control('unoSerialForm').addEventListener('submit', (event) => {
    event.preventDefault();
    if (getRuntime(boardId)?.send(`${serialInput.value}\n`)) serialInput.value = '';
    else report('The Uno serial input queue is full or unavailable.', true);
  });
  file.addEventListener('change', async () => {
    const [selected] = file.files;
    const token = session;
    if (!selected) return;
    try {
      if (selected.size > 150_000) throw new Error('Choose an Uno sketch or HEX file under 150 KB.');
      const text = await selected.text();
      if (token !== session) return;
      diagnostics.hidden = true;
      if (/\.hex$/i.test(selected.name)) {
        const firmware = normalizeUnoFirmware({ source: '', hex: text });
        if (!firmware) throw new Error('This is not a valid Uno Intel HEX file.');
        upload(boardId, firmware);
        setText('');
        report('HEX uploaded to the simulated Uno.');
      } else {
        setText(text);
        report('Sketch loaded in the editor. Choose Upload to run it.');
      }
    } catch (error) {
      if (token === session) report(error.message, true);
    } finally { file.value = ''; }
  });

  return {
    open(part) {
      session += 1;
      boardId = part.id;
      busy = false;
      uploadButton.disabled = false;
      file.disabled = false;
      diagnostics.hidden = true;
      control('unoCodeTitle').textContent = `Arduino code · ${part.name || part.id}`;
      report(part.firmware ? 'Program loaded.' : 'Upload to compile and run this sketch.');
      dialog.showModal();
      if (!editor) {
        editor = new EditorView({ parent: control('unoSource'), extensions: [basicSetup, cpp(),
          EditorView.theme({ '&': { height: '100%' }, '.cm-scroller': { overflow: 'auto' },
            '.cm-content': { fontFamily: 'Consolas, monospace' } })] });
        editor.contentDOM.setAttribute('aria-label', 'Arduino sketch');
      }
      setText(part.firmware ? part.firmware.source : UNO_BLINK);
      editor.focus();
      update();
    },
    update,
  };
}
