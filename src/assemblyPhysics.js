import RAPIER from '@dimforge/rapier3d-compat';
import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { analyzeCircuit } from './circuitModel.js';
import { createUnoFleet } from './unoRuntime.js';
import { restoreFloorHeights } from './gearFloors.js';
import { buildGearDrive } from './planetaryDrive.js';
import { gearConnections, turnDrive } from './gearTrain.js';
import { collisionMesh, collisionObstacle, collisionPair, isConvexAssemblyMesh,
  axialSweepEnvelope, meshesInterfere, movingCollisionObstacle, sweptAssemblyInterference } from './assemblyCollision.js';

export const assemblyStep = 1 / 120;
const mm = .001;
const yAxis = new Vector3(0, 1, 0), xAxis = new Vector3(1, 0, 0), zAxis = new Vector3(0, 0, 1);
export const assemblyAxes = { X: xAxis, Y: yAxis, Z: zAxis };
export const partQuaternion = (part) => new Quaternion().setFromEuler(new Euler(...part.rotation.map((n) => n * Math.PI / 180)));
const threeVector = ({ x, y, z }) => new Vector3(x, y, z);
const threeRotation = ({ x, y, z, w }) => new Quaternion(x, y, z, w).normalize();
const radians = Math.PI / 180;
let engineReady;
export const initializeAssemblyPhysics = () => engineReady ??= RAPIER.init();
const bodyPose = (body) => ({ position: threeVector(body.translation()), rotation: threeRotation(body.rotation()) });

function bodyFor(world, part, entry, driven, fixed) {
  const [x, y, z] = part.position.map((value) => value * mm);
  const description = driven ? RAPIER.RigidBodyDesc.kinematicPositionBased()
    : fixed ? RAPIER.RigidBodyDesc.fixed() : RAPIER.RigidBodyDesc.dynamic();
  const body = world.createRigidBody(description.setTranslation(x, y, z).setRotation(partQuaternion(part))
    .setLinearDamping(.04).setAngularDamping(.07).setCcdEnabled(!fixed && !driven));
  if (part.collider === 'none') { if (body.isDynamic()) body.setAdditionalMass(part.mass, true); return { body }; }
  const size = entry.bounds.size.map((value) => Math.max(.0005, value * mm));
  const mesh = part.collider === 'mesh' ? collisionMesh(entry.asset) : null;
  const [w, h, d] = size;
  let shape;
  if (mesh) {
    const positions = Float32Array.from(mesh.geometry.attributes.position.array, (value) => value * mm);
    if (!driven && !fixed && isConvexAssemblyMesh(mesh)) shape = RAPIER.ColliderDesc.convexHull(positions);
    shape ??= RAPIER.ColliderDesc.trimesh(positions, Uint32Array.from(mesh.geometry.index.array),
      RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES_TWO_SIDED | RAPIER.TriMeshFlags.MERGE_DUPLICATE_VERTICES);
  } else {
    shape = part.collider === 'sphere' ? RAPIER.ColliderDesc.ball(Math.max(w, h, d) / 2)
      : part.collider === 'cylinder' ? RAPIER.ColliderDesc.cylinder(h / 2, Math.max(w, d) / 2)
        : RAPIER.ColliderDesc.cuboid(w / 2, h / 2, d / 2);
    shape.setTranslation(...entry.bounds.center.map((value) => value * mm));
  }
  const collider = world.createCollider(shape.setFriction(part.friction).setRestitution(.10)
    .setActiveHooks(RAPIER.ActiveHooks.FILTER_CONTACT_PAIRS).setDensity(0), body);
  if (!fixed && !driven) {
    const inertia = new Vector3(h * h + d * d, w * w + d * d, w * w + h * h).multiplyScalar(part.mass / 12);
    body.setAdditionalMassProperties(part.mass, new Vector3(...entry.bounds.center).multiplyScalar(mm), inertia, new Quaternion(), true);
  }
  return { body, collider, mesh };
}

function templates(parts, joints, assets, mechanics) {
  const plans = new Map(), movers = new Map();
  const outbound = new Map();
  for (const link of joints.filter(({ kind }) => kind === 'shaft')) {
    if (!outbound.has(link.a)) outbound.set(link.a, []);
    outbound.get(link.a).push(link);
  }
  const original = new Map(), actuators = new Map();
  for (const [id, part] of parts) {
    const definition = assets.get(id);
    if (!part.duplicate && definition.gear) original.set(part.source + '/' + part.ref, id);
    if (!part.duplicate && definition.actuator) {
      const current = actuators.get(definition.circuitId);
      if (!current || outbound.has(id) && !outbound.has(current) || outbound.has(id) === outbound.has(current) && part.source === 'pcb') {
        actuators.set(definition.circuitId, id);
      }
    }
  }
  for (const id of actuators.values()) plans.set(id, { id, definition: assets.get(id), circuits: [], nodes: new Map(), rpm: 0, lock: false, angle: 0 });
  const diagnostics = [];
  function add(plan, id, parent, ratio, depth = 0, mount) {
    if (depth > parts.size || id === plan.id || !parts.has(id)) return;
    if (movers.has(id)) {
      if (movers.get(id).plan !== plan) diagnostics.push('A driven part has more than one actuator. Disconnect the extra drive.');
      return;
    }
    if (assets.get(id).actuator) { diagnostics.push('Use the actuator housing as a joint or mount. Its shaft already belongs to the circuit.'); return; }
    const part = parts.get(id), definition = assets.get(id);
    const snapshot = !part.duplicate && definition.gear && mechanics.get(part.source);
    const descriptor = { id, plan, parent, ratio, bore: mount };
    if (!snapshot) {
      descriptor.mode = parent === plan.id ? 'spin' : 'follow';
      plan.nodes.set(id, descriptor); movers.set(id, descriptor);
      if (part.anchored) plan.lock = true;
      for (const edge of outbound.get(id) ?? []) add(plan, edge.b, id, ratio * (edge.reverse ? -1 : 1), depth + 1, edge.mount);
      return;
    }
    const gears = snapshot.gears.filter((gear) => original.has(part.source + '/' + gear.id));
    const drive = buildGearDrive(gears, snapshot.attachments ?? [], snapshot.planetary ?? [], part.ref, restoreFloorHeights(snapshot.floorHeights));
    const motion = { gears: structuredClone(gears), drive, ratio };
    plan.circuits.push(motion);
    plan.lock ||= drive.locked;
    const connected = [];
    for (const [ref, multiplier] of drive.speeds) {
      const key = original.get(part.source + '/' + ref);
      if (!key || movers.has(key)) continue;
      const initial = gears.find((gear) => gear.id === ref);
      if (!initial) continue;
      const child = { id: key, plan, parent: plan.id, ratio: ratio * multiplier, motion,
        mode: 'gear', initial };
      if (parts.get(key).anchored && multiplier) plan.lock = true;
      plan.nodes.set(key, child); movers.set(key, child); connected.push(child);
    }
    for (const node of connected) for (const edge of outbound.get(node.id) ?? []) {
      add(plan, edge.b, node.id, node.ratio * (edge.reverse ? -1 : 1), depth + 1, edge.mount);
    }
  }
  for (const plan of plans.values()) {
    for (const edge of outbound.get(plan.id) ?? []) add(plan, edge.b, plan.id, edge.reverse ? -1 : 1, 0, edge.mount);
    if (plan.lock) diagnostics.push('An anchor or gear constraint locks the drive.');
  }
  const movingJoints = new Set([...movers].filter(([, node]) => node.parent !== node.plan.id || node.mode === 'spin').map(([id]) => id));
  if (joints.some(({ a, b, kind }) => kind === 'shaft' && !movingJoints.has(b) && !movers.has(a) && !plans.has(a))) {
    diagnostics.push('A shaft has no electrical actuator upstream.');
  }
  return { plans, movers, diagnostics };
}

function mountingData(node, parts, definitions) {
  const part = parts.get(node.id), parent = parts.get(node.parent);
  const rotation = partQuaternion(part), parentRotation = partQuaternion(parent);
  const inverse = parentRotation.clone().invert();
  const offset = new Vector3(...part.position).sub(new Vector3(...parent.position)).applyQuaternion(inverse).multiplyScalar(mm);
  const relative = inverse.multiply(rotation);
  const sourcePose = node.mode === 'gear' ? partQuaternion(definitions.get(node.id)) : null;
  const axis = node.bore?.axis ? new Vector3(...node.bore.axis) : yAxis.clone();
  if (axis.lengthSq() < 1e-8) axis.copy(yAxis);
  axis.normalize();
  const pivot = new Vector3(...(node.bore?.mouth ?? [0, 0, 0])).multiplyScalar(mm);
  return { offset, relative, layout: sourcePose && rotation.multiply(sourcePose.invert()), parentRotation, axis, pivot };
}

export function createAssemblySimulation(model, entries, document, mechanics = new Map()) {
  const usable = model.parts.filter(({ id }) => entries.has(id));
  const parts = new Map(usable.map((part) => [part.id, { ...part }]));
  const definitions = new Map(usable.map(({ id }) => [id, entries.get(id).asset]));
  const { plans, movers, diagnostics } = templates(parts, model.joints, definitions, mechanics);
  const joints = [...model.joints];
  for (const [id, asset] of definitions) if (asset.mountTo && !parts.get(id).duplicate && parts.has(asset.mountTo)) {
    joints.push({ a: asset.mountTo, b: id, kind: 'mount' });
  }
  const fixed = new Map(), ignored = new Set();
  for (const joint of joints) {
    ignored.add(collisionPair(joint.a, joint.b));
    if (joint.kind === 'shaft' || joint.kind === 'hinge') continue;
    for (const [a, b] of [[joint.a, joint.b], [joint.b, joint.a]]) {
      if (!fixed.has(a)) fixed.set(a, []);
      fixed.get(a).push(b);
    }
  }
  for (const [source, snapshot] of mechanics) {
    const installed = new Map(usable.filter((part) => part.source === source && !part.duplicate).map((part) => [part.ref, part.id]));
    for (const link of gearConnections(snapshot.gears, snapshot.attachments, restoreFloorHeights(snapshot.floorHeights))) {
      if (installed.has(link.a.id) && installed.has(link.b.id)) ignored.add(collisionPair(installed.get(link.a.id), installed.get(link.b.id)));
    }
    for (const set of snapshot.planetary ?? []) for (const id of set.planets) {
      for (const member of [set.carrier, set.sun, set.ring]) {
        if (installed.has(id) && installed.has(member)) ignored.add(collisionPair(installed.get(id), installed.get(member)));
      }
    }
  }
  const stationary = new Set(usable.filter((part) => part.anchored && !movers.has(part.id)).map(({ id }) => id));
  for (const id of stationary) for (const next of fixed.get(id) ?? []) {
    if (!movers.has(next)) stationary.add(next);
  }
  for (const plan of plans.values()) {
    for (const node of plan.nodes.values()) for (const id of fixed.get(node.id) ?? []) {
      if (!parts.has(id)) continue;
      if (id === plan.id || stationary.has(id)) { plan.lock = true; continue; }
      if (movers.has(id) || plans.has(id)) continue;
      const follower = { id, plan, parent: node.id, ratio: node.ratio, mode: 'follow' };
      movers.set(id, follower); plan.nodes.set(id, follower);
    }
  }
  const world = new RAPIER.World({ x: 0, y: -model.gravity, z: 0 });
  world.lengthUnit = .025;
  world.numSolverIterations = 10;
  if (model.floor) world.createCollider(new RAPIER.ColliderDesc(new RAPIER.HalfSpace(yAxis)).setFriction(.65));
  const bodies = new Map(), colliders = new Map(), colliderIds = new Map(), meshes = new Map();
  for (const [id, part] of parts) {
    const { body, collider, mesh } = bodyFor(world, part, entries.get(id), movers.has(id), stationary.has(id));
    bodies.set(id, body);
    if (collider) { colliders.set(id, collider); colliderIds.set(collider.handle, id); }
    if (mesh) meshes.set(id, mesh);
  }
  const hooks = {
    filterContactPair(a, b) { return ignored.has(collisionPair(colliderIds.get(a), colliderIds.get(b))) ? null : RAPIER.SolverFlags.COMPUTE_IMPULSE; },
    filterIntersectionPair() { return true; },
  };
  for (const joint of joints) {
    const a = bodies.get(joint.a), b = bodies.get(joint.b);
    if (!a || !b || joint.kind === 'shaft' || !a.isDynamic() && !b.isDynamic()) continue;
    const one = bodyPose(a), two = bodyPose(b);
    const anchorAt = (pose, p) => p.clone().sub(pose.position).applyQuaternion(pose.rotation.clone().invert());
    const base = anchorAt(one, two.position);
    if (joint.kind === 'hinge') {
      const axis = assemblyAxes[joint.axis].clone().applyQuaternion(one.rotation);
      for (const sign of [-1, 1]) {
        const p = two.position.clone().addScaledVector(axis, sign * .009);
        const hinge = world.createImpulseJoint(RAPIER.JointData.spherical(anchorAt(one, p), anchorAt(two, p)), a, b, true);
        hinge.setContactsEnabled(false);
      }
    } else {
      const frame = one.rotation.clone().invert().multiply(two.rotation);
      const connection = world.createImpulseJoint(RAPIER.JointData.fixed(base, frame, new Vector3(), new Quaternion()), a, b, true);
      connection.setContactsEnabled(false);
    }
  }
  for (const node of movers.values()) Object.assign(node, mountingData(node, parts, definitions));
  const rotor = model.fan && movers.get(model.fan.rotor);
  const axialRotor = rotor?.mode === 'spin' && Math.abs(rotor.axis.z) > .9999 && rotor.pivot.lengthSq() < 1e-12 && meshes.get(rotor.id)
    ? axialSweepEnvelope(meshes.get(rotor.id)) : null;
  const clearance = new Map(), unit = new Vector3(1, 1, 1);
  function drivenRoot(node) {
    while (node.mode === 'follow' && movers.has(node.parent)) node = movers.get(node.parent);
    return node;
  }
  for (const plan of plans.values()) {
    const loads = new Map();
    for (const node of plan.nodes.values()) {
      if (!node.ratio) continue;
      const queue = [node.id];
      for (let i = 0; i < queue.length; i++) {
        const id = queue[i], part = parts.get(id);
        if (!part || loads.has(id) || movers.has(id) && id !== node.id || id === plan.id) continue;
        if (part.anchored) plan.lock = true;
        loads.set(id, node);
        queue.push(...fixed.get(id) ?? []);
      }
    }
    plan.loads = loads;
    plan.inertia = 0;
    for (const [id, node] of loads) {
      const part = parts.get(id), body = bodies.get(id);
      if (drivenRoot(node).initial?.kind === 'rack') {
        plan.inertia += part.mass * (node.ratio * mm) ** 2;
        continue;
      }
      const [x, y, z] = entries.get(id).bounds.size.map((value) => value * mm), axis = drivenRoot(node).axis;
      const offset = threeVector(body.translation()).distanceTo(bodies.get(node.id).translation());
      const diameterSquared = (1 - axis.x ** 2) * x * x + (1 - axis.y ** 2) * y * y + (1 - axis.z ** 2) * z * z;
      plan.inertia += part.mass * (diameterSquared / 12 + offset ** 2) * node.ratio ** 2;
    }
  }
  const fleet = createUnoFleet(), circuit = structuredClone(document ?? { components: [], wires: [] });
  const circuitParts = new Map(circuit.components.map((part) => [part.id, part]));
  const motorParams = new Map(circuit.components.map((part) => [part.id, { ...part.params }]));
  fleet.sync(circuit.components);
  const electrical = circuit.components.length > 0;
  const servoAngles = Object.fromEntries([...plans.values()].filter(({ definition }) => definition.actuator.type === 'servo')
    .map(({ definition }) => [definition.circuitId, 90]));
  let analysis = electrical ? analyzeCircuit(circuit, 0, { servoAngles }, {}, { sampleOnly: true }) : null;
  let time = 0, contacts = 0, contactDetails = [];
  const liveMoves = new Map();
  const limits = (model.travelLimits ?? []).flatMap((limit) => {
    const body = bodies.get(limit.part), low = circuitParts.get(limit.lowSwitch), high = circuitParts.get(limit.highSwitch);
    if (!body || !low || !high || typeof low.params.closed !== 'boolean' || typeof high.params.closed !== 'boolean') return [];
    return [{ ...limit, body, axis: limit.axis.toLowerCase(), low, high }];
  });
  const electricalReadings = () => analysis?.componentReadouts ?? {};
  function updateCircuit(dt) {
    if (!electrical) return;
    for (const { body, axis, min, max, low, high } of limits) {
      const position = body.translation()[axis] / mm;
      low.params.closed = position <= min;
      high.params.closed = position >= max;
    }
    for (const plan of plans.values()) {
      const id = plan.definition.circuitId, part = circuitParts.get(id);
      if (!part || plan.definition.actuator.type !== 'motor') continue;
      const original = motorParams.get(id);
      const brake = parts.get(plan.id).brake + [...plan.loads].reduce((sum, [key, node]) =>
        sum + parts.get(key).brake * Math.abs(node.ratio), 0);
      part.params.loadTorque = (original.loadTorque ?? .01) + brake + (plan.reaction ?? 0) + (plan.lock || plan.jam ? 10 : 0);
      part.params.inertia = (original.inertia ?? .005) + plan.inertia;
    }
    const elapsed = dt / 2;
    for (let i = 0; i < 2; i++) {
      const outputs = fleet.advance(elapsed, electricalReadings());
      analysis = analyzeCircuit(circuit, elapsed, analysis?.state, outputs, { integrate: true });
    }
  }

  function planPoses(plan, delta, moving) {
    const poses = new Map();
    for (const node of plan.nodes.values()) {
      const parent = poses.get(node.parent) ?? bodyPose(bodies.get(node.parent));
      const position = node.offset.clone().applyQuaternion(parent.rotation).add(parent.position);
      const rotation = parent.rotation.clone().multiply(node.relative);
      if (node.mode === 'gear') {
        const gear = moving.get(node.motion).find(({ id }) => id === node.initial.id), original = node.initial;
        const fromLayout = parent.rotation.clone().multiply(node.parentRotation.clone().invert()).multiply(node.layout);
        position.add(new Vector3(gear.x - original.x + (gear.travel ?? 0) - (original.travel ?? 0), 0,
          gear.y - original.y).multiplyScalar(mm).applyQuaternion(fromLayout));
        rotation.multiply(new Quaternion().setFromAxisAngle(yAxis, original.angle - gear.angle));
      } else if (node.mode === 'spin') {
        const origin = node.pivot.clone().applyQuaternion(rotation);
        rotation.multiply(new Quaternion().setFromAxisAngle(node.axis, (plan.angle + delta) * node.ratio));
        position.add(origin).sub(node.pivot.clone().applyQuaternion(rotation));
      }
      poses.set(node.id, { position, rotation });
    }
    return poses;
  }

  function movePlan(plan, dt, obstacles) {
    const readout = electricalReadings()[plan.definition.circuitId];
    const servo = plan.definition.actuator.type === 'servo';
    const speed = Number(readout?.rpm ?? 0) * Math.PI / 30;
    let delta = servo ? ((readout?.angleDegrees ?? 90) - 90) * radians - plan.angle : speed * dt;
    if (plan.jam && !servo && Math.abs(delta) < .001 && Math.abs(readout?.torque ?? 0) > .001) delta = Math.sign(readout.torque) * .001;
    if (plan.jam?.fixed && Math.sign(delta) === plan.jam.direction) delta = 0;
    if (plan.lock) delta = 0;
    // Sample the trajectory before committing gear phases. This also keeps planetary orbits and rack motion coherent at a stall.
    const simulate = (amount) => new Map(plan.circuits.map((group) => {
      const gears = group.gears.map((gear) => ({ ...gear }));
      turnDrive(gears, group.drive, -amount * group.ratio);
      return [group, gears];
    }));
    let moving = simulate(delta), poses = planPoses(plan, delta, moving);
    if (delta || poses.size) {
      const pairs = [];
      for (const [id, pose] of poses) {
        const mesh = meshes.get(id);
        if (!mesh) continue;
        const from = bodyPose(bodies.get(id));
        from.position.multiplyScalar(1 / mm);
        pairs.push({ id, mesh, from, to: { rotation: pose.rotation, position: pose.position.clone().multiplyScalar(1 / mm) } });
      }
      const relevant = [...obstacles.filter(({ id }) => movers.get(id)?.plan !== plan),
        ...pairs.map((motion) => movingCollisionObstacle(motion, parts.get(motion.id).name))];
      let collisionPairs = ignored;
      const spinning = axialRotor && stationary.has(plan.id) && pairs.find(({ id }) => id === rotor.id);
      if (spinning) {
        const axis = zAxis.clone().applyQuaternion(spinning.from.rotation);
        const worldAxis = new Quaternion().setFromUnitVectors(zAxis, axis);
        const world = new Matrix4().compose(spinning.from.position, worldAxis, unit);
        for (const obstacle of relevant) {
          if (obstacle.id !== model.fan.shroud && obstacle.id !== model.fan.guard || !stationary.has(obstacle.id) || liveMoves.has(obstacle.id)) continue;
          const previous = clearance.get(obstacle.id);
          const clear = previous?.obstacle.equals(obstacle.world) && previous.position.distanceToSquared(spinning.from.position) < 1e-8 &&
              previous.axis.distanceToSquared(axis) < 1e-8 ? previous.clear : !meshesInterfere(axialRotor, world, obstacle.mesh, obstacle.world);
          clearance.set(obstacle.id, { obstacle: obstacle.world, position: spinning.from.position, axis, clear });
          if (clear) {
            if (collisionPairs === ignored) collisionPairs = new Set(ignored);
            collisionPairs.add(collisionPair(rotor.id, obstacle.id));
          }
        }
      }
      const { fraction, hit } = sweptAssemblyInterference(pairs, relevant, model.floor, collisionPairs);
      if (hit) {
        plan.jam = { ...hit, direction: Math.sign(delta),
          fixed: stationary.has(plan.id) && !liveMoves.has(plan.id) &&
            (hit.obstacle === 'floor' || stationary.has(hit.obstacle) && !liveMoves.has(hit.obstacle)) };
        delta *= fraction;
        moving = simulate(delta); poses = planPoses(plan, delta, moving);
      } else if (Math.abs(delta) > .00001) plan.jam = null;
    }
    plan.rpm = plan.lock || plan.jam ? 0 : delta / dt * 30 / Math.PI;
    plan.angle = servo ? plan.angle + delta : (plan.angle + delta) % (2 * Math.PI);
    if (plan.jam || plan.lock) {
      const id = plan.definition.circuitId;
      if (servo && analysis?.state.servoAngles) analysis.state.servoAngles[id] = plan.angle / radians + 90;
      if (!servo && analysis?.state.motorSpeeds) analysis.state.motorSpeeds[id] = 0;
    }
    for (const [group, gears] of moving) group.gears = gears;
    return poses;
  }

  function contactMomentArm(node, point, normal) {
    const shaft = drivenRoot(node);
    const pose = bodyPose(bodies.get(shaft.id));
    if (shaft.initial?.kind === 'rack') {
      const direction = xAxis.clone().applyQuaternion(pose.rotation);
      return Math.abs(direction.dot(normal) * mm * shaft.ratio);
    }
    const axis = shaft.axis.clone().applyQuaternion(pose.rotation);
    const pivot = shaft.pivot.clone().applyQuaternion(pose.rotation).add(pose.position);
    return Math.abs(point.clone().sub(pivot).cross(normal).dot(axis) * shaft.ratio);
  }

  function step(dt = assemblyStep) {
    updateCircuit(dt);
    const obstacles = [...meshes].flatMap(([id, mesh]) => {
      if (!stationary.has(id) && !movers.has(id) && !liveMoves.has(id)) return [];
      const pose = bodyPose(bodies.get(id));
      pose.position.multiplyScalar(1 / mm);
      return [collisionObstacle(id, parts.get(id).name, mesh, pose)];
    });
    for (const plan of plans.values()) for (const [id, { position, rotation }] of movePlan(plan, dt, obstacles)) {
      const body = bodies.get(id);
      body.setNextKinematicTranslation(position); body.setNextKinematicRotation(rotation);
    }
    world.timestep = dt;
    world.step(undefined, hooks);
    const drag = new Map();
    contacts = 0;
    const details = [];
    for (const [id, collider] of colliders) {
      const node = movers.get(id);
      world.contactPairsWith(collider, (peer) => world.contactPair(collider, peer, (manifold, flipped) => {
        const firstPair = collider.handle > peer.handle;
        if (firstPair) contacts += manifold.numContacts();
        const normal = threeVector(manifold.normal()).multiplyScalar(flipped ? -1 : 1);
        for (let i = 0; i < manifold.numContacts(); i++) {
          const local = flipped ? manifold.localContactPoint2(i) : manifold.localContactPoint1(i);
          if (!local) continue;
          const force = Math.abs(manifold.contactImpulse(i) / dt);
          if (force < 1e-6) continue;
          const point = threeVector(local).applyQuaternion(threeRotation(collider.rotation())).add(collider.translation());
          if (firstPair) details.push({ part: id, obstacle: colliderIds.get(peer.handle) ?? 'floor',
            point: point.clone().multiplyScalar(1 / mm).toArray(), normal: normal.toArray(), force, estimated: false });
          if (node?.ratio) {
            const torque = force * contactMomentArm(node, point, normal);
            drag.set(node.plan.id, (drag.get(node.plan.id) ?? 0) + torque);
          }
        }
      }));
    }
    for (const plan of plans.values()) {
      plan.reaction = .86 * (plan.reaction ?? 0) + .14 * Math.min(1, drag.get(plan.id) ?? 0);
      const jam = plan.jam, node = jam && movers.get(jam.part);
      if (jam?.point && node) {
        const arm = contactMomentArm(node, new Vector3(...jam.point).multiplyScalar(mm), new Vector3(...jam.normal));
        const torque = electricalReadings()[plan.definition.circuitId]?.torque;
        const force = arm > .00001 && Number.isFinite(torque) ? Math.abs(torque) / arm : null;
        details.push({ ...jam, force, estimated: true });
      }
    }
    contactDetails = details;
    time += dt;
  }
  return {
    step, diagnostics,
    pose(id) {
      const body = bodies.get(id);
      if (!body) return null;
      return { position: threeVector(body.translation()).multiplyScalar(1 / mm), rotation: threeRotation(body.rotation()) };
    },
    get time() { return time; },
    get contacts() { return contacts + [...plans.values()].filter((plan) => plan.jam).length; },
    get contactDetails() { return contactDetails; },
    get warnings() { return (analysis?.warnings ?? []).filter(Boolean); },
    wire(id) { return analysis?.wireCurrents?.[id] ?? 0; },
    part(id) { return circuitParts.get(id); },
    inputs(id, parameter, value) {
      const part = circuitParts.get(id);
      if (part) part.params[parameter] = value;
    },
    brake(id, amount) { if (parts.has(id)) parts.get(id).brake = amount; },
    gravity(value) { world.gravity.y = -value; for (const body of bodies.values()) if (body.isDynamic()) body.wakeUp(); },
    readout(id) { return electricalReadings()[id]; },
    rpm(id) {
      const node = movers.get(id);
      return node ? node.plan.rpm * node.ratio : plans.get(id)?.rpm ?? 0;
    },
    isDriven: (id) => movers.has(id) || plans.has(id),
    canMove: (id) => bodies.has(id) && !movers.has(id) && !plans.has(id),
    beginMove(ids) {
      for (const id of ids) {
        const body = bodies.get(id);
        if (!body || movers.has(id) || plans.has(id)) continue;
        liveMoves.set(id, body.bodyType());
        if (body.isDynamic()) body.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, true);
      }
    },
    move(id, position, rotation) {
      const body = bodies.get(id);
      if (!body || !liveMoves.has(id)) return;
      body.setTranslation(position.clone().multiplyScalar(mm), true);
      body.setRotation(rotation, true);
      if (body.isKinematic()) {
        body.setNextKinematicTranslation(body.translation());
        body.setNextKinematicRotation(rotation);
      }
      world.propagateModifiedBodyPositionsToColliders();
      for (const plan of plans.values()) if (plan.jam?.obstacle === id) plan.jam.fixed = false;
    },
    endMove() {
      for (const [id, type] of liveMoves) {
        const body = bodies.get(id);
        if (body.bodyType() !== type) body.setBodyType(type, true);
      }
      liveMoves.clear();
    },
    jam(id) { return (movers.get(id)?.plan ?? plans.get(id))?.jam; },
    get obstruction() { return [...plans.values()].find((plan) => plan.jam)?.jam; },
    shaftAngle(id) { return plans.get(id)?.angle; },
    destroy() { axialRotor?.geometry.dispose(); world.free(); },
    serial: (id) => fleet.get(id)?.serial() ?? '',
  };
}
