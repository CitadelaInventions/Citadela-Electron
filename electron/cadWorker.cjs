'use strict';

const { parentPort } = require('node:worker_threads');
const transport = parentPort ?? process.parentPort;
const fs = require('node:fs/promises');
const createKernel = require('replicad-opencascadejs');

let ready;
async function receive({ id, model, action }) {
  try {
    ready ??= (async () => {
      const wasmBinary = await fs.readFile(require.resolve('replicad-opencascadejs/wasm'));
      const kernel = await createKernel({ wasmBinary });
      (await import('replicad')).setOC(kernel);
      return import('../src/exactCad.js');
    })();
    const { buildExactCad } = await ready;
    const result = await buildExactCad(model, action);
    const buffers = result.parts?.flatMap((part) => [part.vertices.buffer, part.triangles.buffer, part.normals.buffer, part.lines.buffer]);
    if (parentPort) parentPort.postMessage({ id, result }, buffers ?? []);
    else transport.postMessage({ id, result });
  } catch (error) {
    transport.postMessage({ id, error: typeof error?.message === 'string' ? error.message : 'OpenCascade could not complete the operation.' });
  }
}
let queue = Promise.resolve();
transport.on('message', (message) => { queue = queue.then(() => receive(parentPort ? message : message.data)); });
