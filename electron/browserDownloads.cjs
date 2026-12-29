const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const formats = new Set(['stl', 'obj', 'glb', 'gltf', 'ply', '3mf', 'fbx', 'dae', 'amf', '3ds', 'vtk', 'step', 'stp', 'cieng']);
const maximum = 40 * 1024 * 1024;

function browserDownloads(notify, owns) {
  const pending = new Map();
  function watch(browser) {
    browser.on('will-download', (_event, item, contents) => {
      if (!owns(contents)) return;
      const name = item.getFilename(), extension = path.extname(name).slice(1).toLowerCase();
      if (!formats.has(extension)) return;
      item.once('done', (_done, state) => {
        const file = item.getSavePath();
        if (state !== 'completed' || !file) return;
        if (pending.size >= 24) pending.delete(pending.keys().next().value);
        const id = randomUUID();
        pending.set(id, { file, name });
        notify({ id, name, extension, size: item.getReceivedBytes() });
      });
    });
  }
  async function take(id) {
    if (!pending.has(id)) throw new Error('This download is no longer available.');
    const { file, name } = pending.get(id);
    pending.delete(id);
    const handle = await fs.open(file, 'r');
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size > maximum) throw new Error('Choose a model up to 40 MB.');
      return { name, bytes: new Uint8Array(await handle.readFile()) };
    } finally { await handle.close(); }
  }
  return { watch, take, forget: (id) => pending.delete(id), clear: () => pending.clear() };
}
module.exports = { browserDownloads };
