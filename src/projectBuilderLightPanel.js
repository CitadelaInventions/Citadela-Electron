import Clipper from 'clipper-lib';
import { createDraftSimulation } from './aiCircuitChecks.js';
import { getPcbFootprints, validatePcbLayout } from './pcbLayout.js';
import { insideBoard, pointSegmentDistance } from './pcbRouteGeometry.js';

const mm = (value) => Number(value.toFixed(2));
const terminals = (from, to) => ({ from, to });
const darkness = 0.00005;

function heartPoint(angle) {
  return [16 * Math.sin(angle) ** 3,
    -13 * Math.cos(angle) + 5 * Math.cos(2 * angle) + 2 * Math.cos(3 * angle) + Math.cos(4 * angle)];
}

function evenlySpacedHeart(count) {
  const points = Array.from({ length: 241 }, (_, i) => heartPoint(i * Math.PI / 120));
  const length = [0];
  for (let i = 1; i < points.length; i++) {
    length.push(length[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  }
  return Array.from({ length: count }, (_, i) => {
    const distance = length.at(-1) * i / count;
    const end = length.findIndex((value, index) => index > 0 && value >= distance);
    const blend = (distance - length[end - 1]) / (length[end] - length[end - 1]);
    return points[end].map((value, dim) => points[end - 1][dim] * (1 - blend) + value * blend);
  });
}

function feature(id, name, kind, input) {
  return { id, name, kind, input: Object.fromEntries(Object.entries(input).map(([field, value]) => [field, String(value)])) };
}

function extruded(id, name, outline, depth, operation = 'new', target = '') {
  return [
    feature(id + '-profile', name + ' profile', 'sketch', outline),
    feature(id, name, 'extrude', { sketch: id + '-profile', depth, operation, target, material: 'ABS' }),
  ];
}

function placeResistors(document, board, positions) {
  const definitions = new Map(getPcbFootprints(document).map((part) => [part.componentId, part]));
  const box = (placement) => {
    const { width, height } = definitions.get(placement.componentId);
    return { ...placement, w: placement.rotation === 90 ? height : width, h: placement.rotation === 90 ? width : height };
  };
  const used = board.placements.map(box);
  const free = (part) => part.x >= part.w / 2 + 2 && part.x <= board.board.width - part.w / 2 - 2 &&
    part.y >= part.h / 2 + 2 && part.y <= board.board.height - part.h / 2 - 2 &&
    used.every((other) => Math.abs(part.x - other.x) > (part.w + other.w) / 2 + .65 ||
      Math.abs(part.y - other.y) > (part.h + other.h) / 2 + .65) &&
    board.holes.every((hole) => Math.abs(part.x - hole.x) > part.w / 2 + 2.4 || Math.abs(part.y - hole.y) > part.h / 2 + 2.4);
  for (const { resistor, x, y, rx, ry } of positions) {
    let best, score = Infinity;
    for (let py = 4; py < board.board.height - 4; py += 2) for (let px = 4; px < board.board.width - 4; px += 2) {
      for (const rotation of [0, 90]) {
        const cost = Math.hypot(px - rx, py - ry) + .12 * Math.hypot(px - x, py - y);
        if (cost >= score) continue;
        const part = box({ componentId: resistor, x: px, y: py, rotation });
        if (free(part)) { best = part; score = cost; }
      }
    }
    if (!best) throw new Error('Increase the board size to leave clearance for each LED resistor.');
    const { componentId, x: px, y: py, rotation } = best;
    board.placements.push({ componentId, x: px, y: py, rotation });
    used.push(best);
  }
}

export function heartLightPanel({ count = 14, voltage = 5, resistance, width = 90, height = 82 } = {}) {
  if (!Number.isInteger(count) || count < 8 || count > 18 || !Number.isFinite(voltage) || voltage < 3.3 || voltage > 12 ||
      !Number.isFinite(width) || !Number.isFinite(height) || width < 78 || width > 140 || height < 70 || height > 130) {
    throw new Error('Use 8–18 LEDs, 3.3–12 V, and a board 78–140 mm wide and 70–130 mm high.');
  }
  resistance ??= 10 * Math.round((voltage - 2) / .009 / 10);
  if (!Number.isFinite(resistance) || resistance < 82 || resistance > 10000 || (voltage - 2) / (resistance + 10) > .02) {
    throw new Error('Choose a per-LED resistor that keeps the branch current below 20 mA.');
  }
  const centerX = width / 2, centerY = height / 2 - 3;
  const scale = Math.min((width - 32) / 32, (height - 29) / 30), buttonY = mm(height * .69), inputY = mm(height * .78);
  const positions = evenlySpacedHeart(count).map(([x, y], i) => ({
    id: 'LED' + (i + 1), resistor: 'R' + (i + 1), x: mm(centerX + x * scale), y: mm(centerY + y * scale),
    rx: mm(centerX + x * scale * .61), ry: mm(centerY + y * scale * .68 + (i ? 2 : -10)),
  }));
  const switchId = 'SW1', supply = 'PWR1', ground = 'GND1';
  const schematic = {
    components: [
      { id: supply, type: 'vsource', name: `${voltage} V external supply · input pads`, params: { voltage, currentLimit: .5 } },
      { id: switchId, type: 'switch', name: 'Latching side pushbutton', params: { closed: true } },
      { id: ground, type: 'ground' },
      ...positions.flatMap(({ id, resistor }) => [
        { id, type: 'led', params: { color: '#f52753', forwardVoltage: 2, onResistance: 10 } },
        { id: resistor, type: 'resistor', params: { resistance } },
      ]),
    ],
    wires: [
      terminals(supply + '.p', switchId + '.a'), terminals(supply + '.n', ground + '.g'),
      ...positions.flatMap(({ id, resistor }) => [
        terminals(switchId + '.b', resistor + '.a'), terminals(resistor + '.b', id + '.a'), terminals(id + '.b', ground + '.g'),
      ]),
    ],
  };
  const supports = [[6, 6], [width - 6, 6], [width - 6, height - 6], [6, height - 6]];
  const board = {
    board: { width, height },
    placements: [
      { componentId: supply, x: 8, y: inputY, rotation: 0 },
      { componentId: switchId, x: width - 7, y: buttonY, rotation: 90 },
      ...positions.map(({ id, x, y }) => ({ componentId: id, x, y, rotation: 0 })),
    ],
    holes: supports.map(([x, y], index) => ({ id: 'mount-' + index, x, y, diameter: 2.8, plated: false })),
  };
  placeResistors(schematic, board, positions);
  const rect = (w, h, x, y, offset, plane = 'XY') => ({ shape: 'rectangle', width: w, height: h, x, y, offset, plane });
  const circle = (diameter, x, y, offset, plane = 'XY') => ({ shape: 'circle', width: diameter, x, y, offset, plane });
  const perimeter = Array.from({ length: 64 }, (_, i) => {
    const [x, y] = heartPoint(i * Math.PI / 32);
    return { X: Math.round((centerX + x * scale) * 1000), Y: Math.round((centerY + y * scale) * 1000) };
  });
  const offset = new Clipper.ClipperOffset(2, 75), expanded = [];
  offset.AddPath(perimeter, Clipper.JoinType.jtRound, Clipper.EndType.etClosedPolygon);
  offset.Execute(expanded, 4250);
  const opening = Clipper.Clipper.CleanPolygon(expanded[0] ?? [], 105).map(({ X, Y }) => [mm(X / 1000), mm(Y / 1000)]);
  const engineering = [
    ...extruded('heart-case', 'Light panel enclosure', rect(width + 6, height + 6, width / 2, height / 2, 0), 12.4),
    ...extruded('pcb-pocket', 'PCB cavity', rect(width + 1.4, height + 1.4, width / 2, height / 2, 2.2), 11, 'cut', 'heart-case'),
    ...supports.flatMap(([x, y], index) => extruded('pcb-support-' + index, 'PCB standoff ' + (index + 1),
      circle(5.4, x, y, 2.1), 2.1, 'join', 'heart-case')),
    ...extruded('button-hole', 'Side pushbutton clearance', circle(6.6, buttonY, 8, width - .1, 'YZ'), 4, 'cut', 'heart-case'),
    ...extruded('power-slot', '5 V power lead exit', rect(9, 4.2, inputY, 6.2, -3.2, 'YZ'), 3, 'cut', 'heart-case'),
    ...extruded('heart-face', 'Front faceplate', rect(width + 6, height + 6, width / 2, height / 2, 12.4), 1.8),
    ...extruded('heart-opening', 'Heart-shaped light opening', { shape: 'freeform', plane: 'XY',
      vertices: JSON.stringify(opening), offset: 12.2 }, 2.3, 'cut', 'heart-face'),
    ...extruded('button', 'Side pushbutton plunger', circle(5.2, buttonY, 8, width - 1.2, 'YZ'), 7),
    ...extruded('button-cap', 'Pushbutton cap', circle(8.2, buttonY, 8, width + 4.9, 'YZ'), 2.1, 'join', 'button'),
  ];
  return { schematic, board, engineering, positions, switchId, voltage, resistance, opening };
}

export function lightPanelCheck(document, pattern) {
  const readings = [false, true].map((closed) => {
    const candidate = structuredClone(document);
    const control = candidate.components.find(({ id }) => id === pattern.switchId);
    if (!control) throw new Error('The side switch is missing from the schematic.');
    control.params.closed = closed;
    const simulator = createDraftSimulation(candidate);
    let result;
    for (let step = 0; step < 12; step++) result = simulator.step(1 / 120);
    if (!result.converged) throw new Error('The LED circuit failed to converge in one of the switch states.');
    return pattern.positions.map(({ id }) => Math.abs(result.componentCurrents[id]));
  });
  if (readings[0].some((value) => !Number.isFinite(value) || value > darkness) ||
      readings[1].some((value) => !Number.isFinite(value) || value < .00015 || value > .02)) {
    throw new Error('The side switch failed to turn every LED off and on within the expected current range.');
  }
  return { count: pattern.positions.length, onMilliamps: Math.min(...readings[1]) * 1000, offMilliamps: Math.max(...readings[0]) * 1000 };
}

export function lightPanelPlacementCheck(document, pcb, pattern) {
  const layout = validatePcbLayout(document, pcb);
  if (!layout.valid) throw new Error('PCB placement: ' + layout.issues.filter(({ code }) => code !== 'unmapped-footprint')
    .slice(0, 3).map(({ message }) => message).join(' '));
  const components = new Map(getPcbFootprints(document, pcb).map((part) => [part.componentId, part]));
  const boundary = { shape: 'polygon', points: pattern.opening.map(([x, y]) => ({ x, y })) };
  for (const { id, x, y } of pattern.positions) {
    const placed = components.get(id);
    if (!placed || Math.hypot(placed.x - x, placed.y - y) > .02) throw new Error(id + ' no longer follows the heart layout.');
    if (!insideBoard(boundary, placed) || boundary.points.some((start, index, points) =>
      pointSegmentDistance(placed, start, points[(index + 1) % points.length]) < 3.2)) {
      throw new Error(id + ' needs more clearance inside the faceplate opening.');
    }
  }
  return true;
}
