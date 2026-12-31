import { Box3, Mesh, Quaternion, Vector3 } from 'three';
import { collisionMesh, collisionObstacle, sweptAssemblyInterference } from './assemblyCollision.js';
import { createAssemblySimulation, initializeAssemblyPhysics } from './assemblyPhysics.js';

const xAxis = new Vector3(1, 0, 0);
const toPhysics = new Quaternion().setFromAxisAngle(xAxis, -Math.PI / 2);
const fromPhysics = toPhysics.clone().invert();
const empty = new Set();
const toWorld = (pose) => ({ position: pose.position.applyQuaternion(fromPhysics),
  rotation: fromPhysics.clone().multiply(pose.rotation).multiply(toPhysics) });

function contactTolerance(mesh, distance) {
  const index = mesh.geometry.index, position = mesh.geometry.attributes.position;
  const keys = [], normals = new Map(), p = [new Vector3(), new Vector3(), new Vector3()];
  for (let i = 0; i < position.count; i++) {
    const key = new Vector3().fromBufferAttribute(position, i).toArray().map((n) => Math.round(n * 10000)).join('/');
    keys.push(key);
    if (!normals.has(key)) normals.set(key, new Map());
  }
  for (let i = 0; i < index.count; i += 3) {
    const corners = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
    corners.forEach((value, j) => p[j].fromBufferAttribute(position, value));
    const normal = p[1].sub(p[0]).cross(p[2].sub(p[0])).normalize();
    const sign = normal.toArray().map((value) => Math.round(value * 1000)).join('/');
    for (const corner of corners) normals.get(keys[corner]).set(sign, normal.clone());
  }
  const geometry = mesh.geometry.clone(), target = geometry.attributes.position;
  const inward = new Map([...normals].map(([key, directions]) => [key, [...directions.values()]
    .reduce((sum, normal) => sum.add(normal), new Vector3()).normalize()]));
  for (let i = 0; i < position.count; i++) {
    p[0].fromBufferAttribute(position, i).addScaledVector(inward.get(keys[i]), -distance);
    target.setXYZ(i, p[0].x, p[0].y, p[0].z);
  }
  return { object: new Mesh(geometry) };
}

export async function createEngineeringPhysics(shapes, selected, { axis = 'X', gravity = true, rail } = {}) {
  const free = !rail && axis === 'free';
  const start = rail && new Vector3(...rail.start);
  const end = rail && new Vector3(...rail.end);
  const guide = rail ? end.clone().sub(start).normalize() : free ? null : new Vector3().setComponent('XYZ'.indexOf(axis), 1);
  if (rail && (!guide.lengthSq() || !Number.isFinite(guide.lengthSq()))) throw new Error('Choose a straight rail edge.');
  if (free) await initializeAssemblyPhysics();
  const models = new Map(shapes.map(({ id, name, geometry, mass }) => {
    const center = new Box3().setFromBufferAttribute(geometry.attributes.position).getCenter(new Vector3());
    const local = geometry.clone().translate(...center.clone().negate().toArray());
    local.applyQuaternion(toPhysics);
    const size = new Box3().setFromBufferAttribute(local.attributes.position).getSize(new Vector3());
    const asset = { object: new Mesh(local) };
    return [id, { id, name, center, size, asset, mass: Math.max(.001, (mass ?? 100) / 1000) }];
  }));
  const active = models.get(selected);
  if (!active) throw new Error('Select the solid that should move.');
  const shape = collisionMesh(active.asset);
  const tolerance = free ? null : contactTolerance(shape, Math.min(.022, Math.min(...active.size.toArray()) / 30));
  const collider = tolerance ? collisionMesh(tolerance) : shape;
  let minimum = -Infinity, maximum = Infinity;
  if (rail) {
    const positions = active.asset.object.geometry.attributes.position;
    const point = new Vector3(), along = guide.clone().applyQuaternion(toPhysics);
    let first = Infinity, last = -Infinity;
    for (let index = 0; index < positions.count; index++) {
      const offset = point.fromBufferAttribute(positions, index).dot(along);
      first = Math.min(first, offset);
      last = Math.max(last, offset);
    }
    minimum = start.clone().sub(active.center).dot(guide) - first;
    maximum = end.clone().sub(active.center).dot(guide) - last;
    if (minimum > maximum) throw new Error('The fitted part is longer than the selected rail edge.');
    minimum = Math.min(0, minimum);
    maximum = Math.max(0, maximum);
  }
  let displacement = new Vector3(), velocity = 0, stoppedBy, held = false;
  const pose = (model) => ({ position: model.center.clone().applyQuaternion(toPhysics), rotation: new Quaternion() });
  const obstacles = [...models.values()].filter(({ id }) => id !== selected)
    .map((model) => collisionObstacle(model.id, model.name, collisionMesh(model.asset), pose(model)));
  const simulation = free ? createAssemblySimulation({
    floor: true, gravity: gravity ? 9.81 : 0, joints: [],
    parts: [...models.values()].map((model) => ({ id: model.id, position: pose(model).position.toArray(), rotation: [0, 0, 0],
      anchored: model.id !== selected, collider: 'mesh', name: model.name, mass: model.mass, friction: .55 })),
  }, new Map([...models].map(([id, model]) => [id, { asset: model.asset, bounds: { center: [0, 0, 0], size: model.size.toArray() } }]))) : null;

  function slide(requested) {
    const next = Math.min(maximum, Math.max(minimum, requested));
    const start = active.center.clone().add(displacement).applyQuaternion(toPhysics);
    const end = active.center.clone().addScaledVector(guide, next).applyQuaternion(toPhysics);
    const sweep = sweptAssemblyInterference([{ id: selected, mesh: collider,
      from: { position: start, rotation: new Quaternion() }, to: { position: end, rotation: new Quaternion() } }], obstacles, true, empty, false);
    displacement = start.lerp(end, sweep.fraction).applyQuaternion(fromPhysics).sub(active.center);
    stoppedBy = sweep.hit?.name ?? (next !== requested ? 'rail end' : undefined);
    return sweep.fraction < 1 || next !== requested;
  }
  function reposition(target) {
    if (!free) { slide(target.dot(guide)); return; }
    const from = simulation.pose(selected), to = { position: active.center.clone().add(target).applyQuaternion(toPhysics), rotation: from.rotation };
    const result = sweptAssemblyInterference([{ id: selected, mesh: collider, from, to }], obstacles, true, empty, false);
    stoppedBy = result.hit?.name;
    simulation.move(selected, from.position.lerp(to.position, result.fraction), from.rotation);
  }
  return {
    center: active.center,
    axis: guide,
    get stoppedBy() { return stoppedBy; },
    get contacts() { return simulation?.contactDetails.length ?? Number(Boolean(stoppedBy)); },
    begin() { held = true; velocity = 0; simulation?.beginMove([selected]); },
    move: reposition,
    end() { held = false; simulation?.endMove(); },
    step(dt) {
      if (free) simulation.step(dt);
      else if (!held && gravity && Math.abs(guide.z) > 1e-6) {
        velocity = Math.max(-1800, Math.min(1800, velocity - 9810 * guide.z * dt));
        if (slide(displacement.dot(guide) + velocity * dt)) velocity = 0;
      }
    },
    current() {
      if (!free) return { displacement: displacement.clone(), rotation: new Quaternion() };
      const current = toWorld(simulation.pose(selected));
      return { displacement: current.position.sub(active.center), rotation: current.rotation };
    },
    destroy() {
      simulation?.destroy();
      if (tolerance) { tolerance.collision?.geometry.dispose(); tolerance.object.geometry.dispose(); tolerance.object.material.dispose(); }
      for (const { asset } of models.values()) { asset.collision?.geometry.dispose(); asset.object.geometry.dispose(); asset.object.material.dispose(); }
    },
  };
}
