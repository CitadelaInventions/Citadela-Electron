import createKernel from 'replicad-opencascadejs';
import wasm from 'replicad-opencascadejs/wasm?url';
import { setOC } from 'replicad';
import { buildExactCad } from './exactCad.js';

let ready, queue = Promise.resolve();
self.onmessage = ({ data: { id, model, action } }) => {
  queue = queue.then(async () => {
    try {
      ready ??= fetch(wasm).then((response) => response.arrayBuffer())
        .then((wasmBinary) => createKernel({ wasmBinary })).then(setOC);
      await ready;
      const result = await buildExactCad(model, action);
      const transfers = result.parts?.flatMap((part) => [part.vertices.buffer, part.triangles.buffer, part.normals.buffer, part.lines.buffer]);
      self.postMessage({ id, result }, transfers ?? []);
    } catch (error) { self.postMessage({ id, error: error.message }); }
  });
};
