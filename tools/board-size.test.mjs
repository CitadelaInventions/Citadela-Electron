import assert from 'node:assert/strict';
import { createDefaultCircuit } from '../src/circuitModel.js';
import { boardExtentForDocument, editableBoundsForExtent,
  minimumBoardSizeForDocument, normalizeBoardSize,
  DEFAULT_BOARD_EXTENT } from '../src/editorBoardBounds.js';

const circuit = createDefaultCircuit();
const original = structuredClone(circuit);
assert.deepEqual(boardExtentForDocument(circuit), DEFAULT_BOARD_EXTENT);
assert.deepEqual(minimumBoardSizeForDocument(circuit), { width: 13, height: 9 });
assert.deepEqual(circuit, original, 'Measuring the board must not move parts or wires.');

circuit.boardSize = { width: 30, height: 18 };
assert.deepEqual(boardExtentForDocument(circuit),
  { minX: -15, maxX: 15, minY: -9, maxY: 9 });

circuit.boardSize = { width: 12, height: 8 };
assert.deepEqual(boardExtentForDocument(circuit),
  { minX: -6.5, maxX: 6.5, minY: -4.5, maxY: 4.5 },
  'Shrinking must retain enough space for every placed part and bend.');

circuit.components.push({ id: 'far', x: 22, y: -14 });
circuit.wires[0].waypoints.push({ x: -30, y: 16 });
assert.deepEqual(minimumBoardSizeForDocument(circuit),
  { width: 62, height: 34 });
const large = boardExtentForDocument(circuit);
assert.deepEqual(large,
  { minX: -31, maxX: 31, minY: -17, maxY: 17 });
const editable = editableBoundsForExtent(large);
assert.ok(editable.minX > large.minX && editable.maxX < large.maxX &&
  editable.minY > large.minY && editable.maxY < large.maxY);
assert.deepEqual(normalizeBoardSize({ width: NaN, height: Infinity }),
  { width: 18, height: 11.5 });
assert.deepEqual(normalizeBoardSize({ width: 1000, height: -10 }),
  { width: 200, height: 8 });

console.log('Board size bounds and content-preserving resize passed.');
