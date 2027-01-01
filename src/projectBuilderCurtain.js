import { curtainSwitches } from './projectBuilderCircuits.js';

const gear = (id, name, kind, teeth, x, y, width, bore) => ({ id, name, kind, teeth, x, y, width, bore, module: 1,
  angle: 0, material: 'Steel', axis: 'Y', floor: 0 });
export const curtainMechanism = {
  gears: [
    gear('input', 'Motor pinion · 12T', 'spur', 12, -20, 25, 4, 2),
    gear('reduction', 'Reduction gear · 28T', 'spur', 28, 0, 25, 4, 3),
    gear('rack', 'Linear drive rack', 'rack', 56, 0, 11, 4, 0),
  ],
  sourceId: 'input', mechanicalVersion: 2, attachments: [], planetary: [],
};
const shaped = (id, name, width, height, x, y, elevation, depth, extra = {}) => [
  { id: id + '-profile', name: name + ' profile', kind: 'sketch',
    input: { shape: 'rectangle', plane: 'XY', width, height, x, y, offset: elevation } },
  { id, name, kind: 'extrude', input: { sketch: id + '-profile', depth, material: 'Aluminium', ...extra } },
];
export const curtainEngineering = [
  ...shaped('track', 'Curtain rail base', 144, 22, 0, 0, 0, 3),
  ...shaped('upper-wall', 'Positive-Z guide wall', 144, 3, 0, -7.9, 3, 7, { operation: 'join', target: 'track' }),
  ...shaped('lower-wall', 'Negative-Z guide wall', 144, 3, 0, 7.9, 3, 7, { operation: 'join', target: 'track' }),
  ...shaped('positive-stop', 'Open mechanical stop', 3, 12.8, 63, 0, 3, 6, { operation: 'join', target: 'track' }),
  ...shaped('negative-stop', 'Close mechanical stop', 3, 12.8, -63, 0, 3, 6, { operation: 'join', target: 'track' }),
  ...shaped('mount-base', 'Motor mounting foot', 32, 24, -27.8, -48, 0, 4),
  ...shaped('mount-post', 'Motor mounting riser', 12, 4, -27.8, -42, 4, 35, { operation: 'join', target: 'mount-base' }),
  ...shaped('pcb-tray', 'PCB casing floor', 164, 124, 0, 105, 8, 4),
  ...shaped('tray-wall-top', 'Casing wall · top', 164, 2, 0, 166, 12, 11, { operation: 'join', target: 'pcb-tray' }),
  ...shaped('tray-wall-bottom', 'Casing wall · bottom', 164, 2, 0, 44, 12, 11, { operation: 'join', target: 'pcb-tray' }),
  ...shaped('tray-wall-left', 'Casing wall · left', 2, 120, -81, 105, 12, 11, { operation: 'join', target: 'pcb-tray' }),
  ...shaped('tray-wall-right', 'Casing wall · right', 2, 120, 81, 105, 12, 11, { operation: 'join', target: 'pcb-tray' }),
].map((feature) => ({ ...feature,
  input: Object.fromEntries(Object.entries(feature.input).map(([field, value]) => [field, String(value)])) }));

export const curtainModels = [
  { id: 'curtain-slider', shape: 'Box', size: [18, 4, 12], position: [0, 5.3, 0], angles: [0, 0, 0], color: '#308379' },
];

export function curtainAssemblyInput() {
  return {
    controller: 'Uno',
    driveTest: { part: 'model/curtain-slider', open: curtainSwitches.open, close: curtainSwitches.close, motor: 'M1' },
    travelLimits: [{ part: 'model/curtain-slider', axis: 'X', min: -43, max: 43,
      lowSwitch: curtainSwitches.low, highSwitch: curtainSwitches.high }],
    parts: [
      { source: 'engineering', ref: 'track', anchored: true },
      { source: 'engineering', ref: 'mount-base', anchored: true },
      { source: 'engineering', ref: 'pcb-tray', anchored: true },
      { source: 'model', ref: 'curtain-slider', position: [0, 5.3, 0] },
      { source: 'preview', ref: 'M1', position: [-27.8, 41, 25], rotation: [0, 0, -90], anchored: true },
      { source: 'pcb', ref: 'board', position: [0, 14, -105], anchored: true },
      ...curtainMechanism.gears.map(({ id, x, y }) => ({ source: 'mechanical', ref: id, position: [x, 17, y] })),
    ],
    joints: [
      { a: 'preview/M1', b: 'mechanical/input', kind: 'shaft', axis: 'Y' },
      { a: 'mechanical/rack', b: 'model/curtain-slider', kind: 'fasten' },
    ],
  };
}

export async function exerciseCurtain(runtime, exercise, limit, signal) {
  const direction = limit.axis.toLowerCase(), position = () => runtime.pose(exercise.part).position[direction];
  async function advance(frames, until) {
    for (let frame = 0; frame < frames; frame++) {
      if (frame % 24 === 0) { await new Promise((resolve) => setTimeout(resolve, 0)); signal.throwIfAborted(); }
      runtime.step();
      if (until?.(frame)) return true;
    }
    return false;
  }
  const motorId = 'preview/' + exercise.motor;
  const hazard = (description) => {
    const motor = runtime.readout(exercise.motor), jam = runtime.jam(motorId);
    throw new Error(description + ` Position ${position().toFixed(2)} mm, motor ${(motor?.rpm ?? 0).toFixed(1)} RPM` +
      `; limit switches ${runtime.part(limit.lowSwitch)?.params.closed}/${runtime.part(limit.highSwitch)?.params.closed}` +
      (jam ? `; contact: ${jam.part} against ${jam.name} at ${jam.point?.map((coordinate) => coordinate.toFixed(2)).join(', ')} mm.` : '.'));
  };
  async function reach(button, sensor, directionSign, target) {
    runtime.inputs(exercise.open, 'closed', button === exercise.open);
    runtime.inputs(exercise.close, 'closed', button === exercise.close);
    const origin = position();
    const travel = await advance(1200, (frame) => {
      if (frame === 180 && directionSign * (position() - origin) < 1) hazard('The commanded drive stalled or moved in the wrong direction.');
      return runtime.part(sensor)?.params.closed;
    });
    if (!travel || directionSign * (position() - origin) < 20) hazard('The slider did not reach the ' + sensor + '.');
    await advance(100);
    const stopped = position();
    await advance(50);
    if (Math.abs(position() - stopped) > .3 || Math.abs(runtime.rpm(motorId)) > 1 || Math.abs(stopped - target) > 7 || runtime.jam(motorId)) {
      hazard('The slider failed to stop on the ' + sensor + ' with the command held.');
    }
    return stopped;
  }
  await advance(20);
  const opening = await reach(exercise.open, limit.highSwitch, 1, limit.max);
  const closing = await reach(exercise.close, limit.lowSwitch, -1, limit.min);
  runtime.inputs(exercise.open, 'closed', true);
  await advance(45);
  if (Math.abs(position() - closing) > .3) hazard('Simultaneous open and close commands moved the slider.');
  return { opening, closing, travel: opening - closing, simultaneousCommands: 'stopped' };
}
