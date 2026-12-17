import { boardImportSources, importedBoardDesign, prepareBoardImport } from './camBoardImport.js';

let sources = [];
const boards = new Map();
function boardAt(index) {
  if (!boards.has(index)) {
    if (boards.size >= 3) boards.delete(boards.keys().next().value);
    boards.set(index, prepareBoardImport(sources[index].read()));
  }
  return boards.get(index);
}
self.addEventListener('message', ({ data: { id, action, inputs, index, options } }) => {
  try {
    let result;
    if (action === 'open') {
      boards.clear();
      const { sources: next, errors } = boardImportSources(inputs);
      sources = next;
      result = { names: sources.map(({ name }) => name), errors };
    } else if (action === 'preview') result = boardAt(index);
    else if (action === 'design') result = importedBoardDesign(boardAt(index), options);
    else throw new Error('Unknown PCB import operation.');
    self.postMessage({ id, result });
  } catch (error) {
    self.postMessage({ id, error: error.message });
  }
});
