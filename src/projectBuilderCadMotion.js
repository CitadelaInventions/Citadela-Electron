import { BufferAttribute, BufferGeometry, Vector3 } from 'three';
import { createEngineeringPhysics } from './engineeringPhysics.js';

export async function inspectEngineeringMotion(exact, { body, axis = 'X', rail, displacement = [0, 0, 0], gravity = false, seconds = 0 }, signal) {
  const { parts, errors } = exact;
  if (Object.keys(errors).length || parts.length > 24 || !parts.some(({ id }) => id === body)) {
    throw new Error('Resolve Engineering errors and choose a moving solid in an assembly of at most 24 solids.');
  }
  if (!['X', 'Y', 'Z', 'free'].includes(axis) || !Array.isArray(displacement) || displacement.length !== 3 ||
      !displacement.every((value) => Number.isFinite(value) && Math.abs(value) <= 2000) ||
      !Number.isFinite(seconds) || seconds < 0 || seconds > 2 || typeof gravity !== 'boolean') {
    throw new Error('Use X/Y/Z/free, a displacement vector in mm and a simulation duration of 0–2 seconds.');
  }
  const selectedRail = rail && parts.find(({ id }) => id === rail.body)?.edges.filter(({ pick }) => pick)[rail.edge]?.pick;
  if (rail && (!selectedRail?.start || rail.body === body)) throw new Error('Select a straight edge on a stationary body using its index from engineering_inspect.');
  const mesh = parts.map(({ id, name, vertices, triangles }) => ({ id, name, geometry: new BufferGeometry()
    .setAttribute('position', new BufferAttribute(vertices, 3)).setIndex(new BufferAttribute(triangles, 1)) }));
  let motion;
  try {
    motion = await createEngineeringPhysics(mesh, body, { axis, rail: selectedRail, gravity });
    signal.throwIfAborted();
    motion.begin();
    motion.move(new Vector3(...displacement));
    motion.end();
    for (let frame = 0; frame < Math.round(seconds * 120); frame++) {
      signal.throwIfAborted();
      motion.step(1 / 120);
      if (frame % 12 === 11) await new Promise((resolve) => setTimeout(resolve, 0));
    }
    return { body, displacement: motion.current().displacement.toArray(), contacts: motion.contacts, stoppedBy: motion.stoppedBy };
  } finally {
    motion?.destroy();
    for (const { geometry } of mesh) geometry.dispose();
  }
}
