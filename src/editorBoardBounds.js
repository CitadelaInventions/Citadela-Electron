import { UNO_BOARD } from './arduinoUno.js';
import { getComponentDefinition } from './componentCatalog.js';

/** Board geometry shared by the schematic and 3D editors. */
export const WORKSPACE_GRID_STEP = 1;
export const EDITOR_SNAP_STEP = WORKSPACE_GRID_STEP / 4;
export const snapEditorCoordinate = (value) => Math.round(value / EDITOR_SNAP_STEP) * EDITOR_SNAP_STEP;
export const DEFAULT_BOARD_EXTENT = Object.freeze({
  minX: -9, maxX: 9, minY: -5.75, maxY: 5.75,
});
export const DEFAULT_BOARD_SIZE = Object.freeze({ width: 18, height: 11.5 });
export const MIN_BOARD_SIZE = Object.freeze({ width: 12, height: 8 });
export const MAX_BOARD_SIZE = Object.freeze({ width: 200, height: 120 });

const COMPONENT_CLEARANCE = 1.5;
const ROUTE_CLEARANCE = 0.8;
const EDGE_INSET = 0.45;

const ceilHalf = (value) => Math.ceil(value * 2) / 2;

/** Smallest centered board that still contains all placed parts and wire bends. */
export function minimumBoardSizeForDocument(document) {
  let halfWidth = MIN_BOARD_SIZE.width / 2;
  let halfHeight = MIN_BOARD_SIZE.height / 2;
  for (const component of document?.components || []) {
    if (!Number.isFinite(component?.x) || !Number.isFinite(component?.y)) continue;
    let clearanceX = COMPONENT_CLEARANCE, clearanceY = COMPONENT_CLEARANCE;
    if (component.type === 'arduino_uno') {
      const vertical = Math.abs((component.rotation || 0) % 180) === 90;
      clearanceX = (vertical ? UNO_BOARD.height : UNO_BOARD.width) / 2 + .75;
      clearanceY = (vertical ? UNO_BOARD.width : UNO_BOARD.height) / 2 + .75;
    } else {
      const definition = getComponentDefinition(component.type);
      if (definition?.hardware) {
        const vertical = Math.abs((component.rotation || 0) % 180) === 90;
        const depth = Math.max(COMPONENT_CLEARANCE, ...definition.pins.map(({ y }) => Math.abs(y) + .75));
        if (vertical) clearanceX = depth;
        else clearanceY = depth;
      }
    }
    halfWidth = Math.max(halfWidth, Math.abs(component.x) + clearanceX);
    halfHeight = Math.max(halfHeight, Math.abs(component.y) + clearanceY);
  }
  for (const wire of document?.wires || []) {
    for (const point of wire.points || wire.waypoints || []) {
      if (!Number.isFinite(point?.x) || !Number.isFinite(point?.y)) continue;
      halfWidth = Math.max(halfWidth, Math.abs(point.x) + ROUTE_CLEARANCE);
      halfHeight = Math.max(halfHeight, Math.abs(point.y) + ROUTE_CLEARANCE);
    }
  }
  return { width: 2 * ceilHalf(halfWidth), height: 2 * ceilHalf(halfHeight) };
}

/** Board size belongs to the circuit file and is independent of display zoom. */
export function normalizeBoardSize(value) {
  const width = Number(value?.width);
  const height = Number(value?.height);
  return {
    width: Number.isFinite(width)
      ? Math.max(MIN_BOARD_SIZE.width, Math.min(MAX_BOARD_SIZE.width, width))
      : DEFAULT_BOARD_SIZE.width,
    height: Number.isFinite(height)
      ? Math.max(MIN_BOARD_SIZE.height, Math.min(MAX_BOARD_SIZE.height, height))
      : DEFAULT_BOARD_SIZE.height,
  };
}

/** Keep user-selected dimensions, expanding only when existing content needs room. */
export function boardExtentForDocument(document) {
  const requested = normalizeBoardSize(document?.boardSize);
  const required = minimumBoardSizeForDocument(document);
  const halfWidth = Math.max(requested.width, required.width) / 2;
  const halfHeight = Math.max(requested.height, required.height) / 2;
  return { minX: -halfWidth, maxX: halfWidth,
    minY: -halfHeight, maxY: halfHeight };
}

/** The pointer clamp stays inside the visible board rim. */
export function editableBoundsForExtent(extent) {
  return {
    minX: extent.minX + EDGE_INSET,
    maxX: extent.maxX - EDGE_INSET,
    minY: extent.minY + EDGE_INSET,
    maxY: extent.maxY - EDGE_INSET,
  };
}
