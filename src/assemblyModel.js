export const assemblyStorage = 'citadela-assembly-core-v1';
export const assemblyFile = 'assembly/machine.json';
export const assemblySources = {
  preview: '3D View', pcb: 'PCB', ide: 'Citadela IDE', engineering: 'Engineering',
  mechanical: 'Mechanical', model: '3D Modeling',
};
export const assemblyJointTypes = { glue: 'Glue', weld: 'Weld', hinge: 'Hinge', shaft: 'Couple shaft', fasten: 'Fasten' };
export const assemblyPartLimit = 360;
export const assemblyPartKey = (source, ref) => source + '/' + ref;
export const assemblyNumber = (value, min, max, fallback) =>
  Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
const text = (value, limit = 120) => typeof value === 'string' ? value.slice(0, limit) : '';
const vector = (input, max) => Array.from({ length: 3 }, (_, axis) => assemblyNumber(input?.[axis], -max, max, 0));

export function normalizeAssembly(raw) {
  const parts = [], ids = new Set();
  for (const part of (Array.isArray(raw?.parts) ? raw.parts.slice(0, assemblyPartLimit) : [])) {
    const id = text(part?.id), ref = text(part?.ref);
    if (!id || !ref || ids.has(id) || !(Object.hasOwn(assemblySources, part.source) && part.source !== 'ide' ||
        ['demo', 'hardware'].includes(part.source))) continue;
    ids.add(id);
    parts.push({ id, ref, source: part.source, name: text(part.name), position: vector(part.position, 20000),
      rotation: vector(part.rotation, 360000), anchored: part.anchored === true, transparent: part.transparent === true,
      duplicate: part.duplicate === true, mass: assemblyNumber(part.mass, .001, 500, .1),
      friction: assemblyNumber(part.friction, 0, 1, .45),
      brake: assemblyNumber(part.brake, 0, 1, 0),
      collider: ['none', 'sphere', 'mesh'].includes(part.collider) || raw?.version >= 2 && ['box', 'cylinder'].includes(part.collider)
        ? part.collider : 'mesh' });
  }
  const joints = [], edges = new Set(), driven = new Set();
  for (const entry of (Array.isArray(raw?.joints) ? raw.joints.slice(0, assemblyPartLimit * 2) : [])) {
    const edge = [entry?.a, entry?.b].sort().join('\u0000');
    const id = text(entry?.id);
    if (!id || !Object.hasOwn(assemblyJointTypes, entry?.kind) || entry.a === entry.b ||
        !ids.has(entry.a) || !ids.has(entry.b) || edges.has(edge) || entry.kind === 'shaft' && driven.has(entry.b)) continue;
    edges.add(edge);
    if (entry.kind === 'shaft') driven.add(entry.b);
    joints.push({ id, a: entry.a, b: entry.b, kind: entry.kind,
      axis: ['X', 'Y', 'Z'].includes(entry.axis) ? entry.axis : 'Y', reverse: entry.reverse === true,
      ...(entry.kind === 'shaft' && Array.isArray(entry.mount?.axis) && Array.isArray(entry.mount?.mouth) && {
        mount: { axis: vector(entry.mount.axis, 1), mouth: vector(entry.mount.mouth, 20000), boreId: text(entry.mount.boreId) },
      }) });
  }
  const sources = [...new Set((Array.isArray(raw?.sources) ? raw.sources : []).filter((id) => Object.hasOwn(assemblySources, id)))];
  const firmware = Object.hasOwn(raw?.firmware ?? {}, 'hex') && typeof raw.firmware.hex === 'string' && raw.firmware.hex.length <= 180000
    ? { hex: raw.firmware.hex, board: text(raw.firmware.board), signature: text(raw.firmware.signature), target: text(raw.firmware.target) } : null;
  const example = ['drive', 'jam', 'pcb'].includes(raw?.example) ? raw.example : raw?.demo ? 'drive' : '';
  const travelLimits = (Array.isArray(raw?.travelLimits) ? raw.travelLimits : []).slice(0, 40).filter((limit) =>
    ids.has(limit?.part) && ['X', 'Y', 'Z'].includes(limit.axis) && Number.isFinite(limit.min) &&
    Number.isFinite(limit.max) && limit.min < limit.max && typeof limit.lowSwitch === 'string' &&
    typeof limit.highSwitch === 'string' && limit.lowSwitch !== limit.highSwitch)
    .map(({ part, axis, min, max, lowSwitch, highSwitch }) => ({ part, axis, min, max, lowSwitch, highSwitch }));
  const test = raw?.driveTest;
  const driveTest = ids.has(test?.part) && [test.open, test.close, test.motor].every((id) => text(id))
    ? { part: test.part, open: text(test.open), close: text(test.close), motor: text(test.motor) } : null;
  const fan = raw?.fan;
  const fanDrive = [fan?.motor, fan?.rotor, fan?.shroud, fan?.guard].every((id) => ids.has(id)) && text(fan.control)
    ? { motor: fan.motor, rotor: fan.rotor, shroud: fan.shroud, guard: fan.guard, control: text(fan.control),
      diameter: assemblyNumber(fan.diameter, 30, 200, 69), rear: assemblyNumber(fan.rear, 12, 60, 28.2),
      ...(Array.isArray(fan.rpmTests) && { rpmTests: fan.rpmTests.slice(0, 8).filter(({ position, rpm } = {}) =>
        Number.isFinite(position) && position >= 0 && position <= 1 && Number.isFinite(rpm) && rpm >= 0) }),
    } : null;
  return { version: 2, sources, parts, joints, firmware, controller: text(raw?.controller), demo: Boolean(example), example,
    ...(travelLimits.length && { travelLimits }), ...(driveTest && { driveTest }), ...(fanDrive && { fan: fanDrive }),
    gravity: assemblyNumber(raw?.gravity, 0, 30, 9.81), floor: raw?.floor !== false,
    speed: assemblyNumber(raw?.speed, .25, 2, 1) };
}

export function addAssemblyJoint(model, joint) {
  if (model.joints.some(({ a, b }) => a === joint.a && b === joint.b || a === joint.b && b === joint.a)) {
    throw new Error('These parts already have a joint. Remove it before adding another.');
  }
  if (joint.kind === 'shaft' && model.joints.some(({ kind, b }) => kind === 'shaft' && b === joint.b)) {
    throw new Error('This part already has a drive shaft.');
  }
  if (joint.kind === 'shaft') {
    const downstream = new Set([joint.b]);
    for (const id of downstream) for (const link of model.joints) {
      if (link.kind === 'shaft' && link.a === id) downstream.add(link.b);
    }
    if (downstream.has(joint.a)) throw new Error('A drive shaft cannot feed back into its own input.');
  }
  const next = normalizeAssembly({ ...model, joints: [...model.joints, joint] });
  if (next.joints.length === model.joints.length) throw new Error('Select two different assembly parts.');
  return next;
}

export function sketchSignature(source) {
  let fingerprint = 2166136261;
  for (let index = 0; index < source.length; index++) fingerprint = Math.imul(fingerprint ^ source.charCodeAt(index), 16777619);
  return source.length + '-' + (fingerprint >>> 0).toString(16);
}
