import * as CANNON from 'cannon-es';
import { Euler, Quaternion, Vector3 } from 'three';
import { analyzeCircuit } from './circuitModel.js';
import { createUnoFleet } from './unoRuntime.js';
import { restoreFloorHeights } from './gearFloors.js';
import { buildGearDrive } from './planetaryDrive.js';
import { turnDrive } from './gearTrain.js';

export const assemblyStep = 1 / 120;
const mm = .001;
const yAxis = new Vector3(0, 1, 0), xAxis = new Vector3(1, 0, 0), zAxis = new Vector3(0, 0, 1);
export const assemblyAxes = { X: xAxis, Y: yAxis, Z: zAxis };
export const partQuaternion = (part) => new Quaternion().setFromEuler(new Euler(...part.rotation.map((n) => n * Math.PI / 180)));
const cannonVector = ({ x, y, z }) => new CANNON.Vec3(x, y, z);
const cannonRotation = ({ x, y, z, w }) => new CANNON.Quaternion(x, y, z, w);
const threeVector = ({ x, y, z }) => new Vector3(x, y, z);
const threeRotation = ({ x, y, z, w }) => new Quaternion(x, y, z, w);
const radians = Math.PI / 180;

function bodyFor(part, bounds, driven) {
  const position = new Vector3(...part.position).multiplyScalar(mm), rotation = partQuaternion(part);
  const body = new CANNON.Body({
    type: driven ? CANNON.Body.KINEMATIC : part.anchored ? CANNON.Body.STATIC : CANNON.Body.DYNAMIC,
    mass: driven || part.anchored ? 0 : part.mass,
    position: cannonVector(position), quaternion: cannonRotation(rotation),
    material: new CANNON.Material({ friction: part.friction, restitution: .10 }),
    linearDamping: .04, angularDamping: .07,
  });
  if (part.collider === 'none') return body;
  const size = bounds.size.map((value) => Math.max(.001, value * mm));
  const offset = new CANNON.Vec3(...bounds.center.map((value) => value * mm));
  const [x, y, z] = size;
  const shape = part.collider === 'sphere' ? new CANNON.Sphere(Math.max(x, y, z) / 2)
    : part.collider === 'cylinder' ? new CANNON.Cylinder(Math.max(x, z) / 2, Math.max(x, z) / 2, y, 16)
      : new CANNON.Box(new CANNON.Vec3(x / 2, y / 2, z / 2));
  body.addShape(shape, offset);
  return body;
}

function templates(parts, joints, assets, mechanics) {
  const plans = new Map(), movers = new Map();
  const outbound = new Map();
  for (const link of joints.filter(({ kind }) => kind === 'shaft')) {
    if (!outbound.has(link.a)) outbound.set(link.a, []);
    outbound.get(link.a).push(link);
  }
  const original = new Map();
  for (const [id, part] of parts) {
    const definition = assets.get(id);
    if (!part.duplicate && definition.gear) original.set(part.source + '/' + part.ref, id);
    if (!part.duplicate && definition.actuator) plans.set(id, { id, definition, circuits: [], nodes: new Map(), rpm: 0, lock: false, angle: 0 });
  }
  const diagnostics = [];
  function add(plan, id, parent, ratio, depth = 0) {
    if (depth > parts.size || id === plan.id || !parts.has(id)) return;
    if (movers.has(id)) {
      if (movers.get(id).plan !== plan) diagnostics.push('A driven part has more than one actuator. Disconnect the extra drive.');
      return;
    }
    if (assets.get(id).actuator) { diagnostics.push('Use the actuator housing as a joint or mount. Its shaft already belongs to the circuit.'); return; }
    const part = parts.get(id), definition = assets.get(id);
    const snapshot = !part.duplicate && definition.gear && mechanics.get(part.source);
    const descriptor = { id, plan, parent, ratio };
    if (!snapshot) {
      descriptor.mode = parent === plan.id ? 'spin' : 'follow';
      plan.nodes.set(id, descriptor); movers.set(id, descriptor);
      if (part.anchored) plan.lock = true;
      for (const edge of outbound.get(id) ?? []) add(plan, edge.b, id, ratio * (edge.reverse ? -1 : 1), depth + 1);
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
        mode: 'gear', initial, moving: motion.gears.find((gear) => gear.id === ref) };
      if (parts.get(key).anchored && multiplier) plan.lock = true;
      plan.nodes.set(key, child); movers.set(key, child); connected.push(child);
    }
    for (const node of connected) for (const edge of outbound.get(node.id) ?? []) {
      add(plan, edge.b, node.id, node.ratio * (edge.reverse ? -1 : 1), depth + 1);
    }
  }
  for (const plan of plans.values()) {
    for (const edge of outbound.get(plan.id) ?? []) add(plan, edge.b, plan.id, edge.reverse ? -1 : 1);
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
  return { offset, relative, layout: sourcePose && rotation.multiply(sourcePose.invert()) };
}

function rotationVelocity(previous, next, dt) {
  const difference = next.clone().multiply(previous.clone().invert()).normalize();
  if (difference.w < 0) difference.set(-difference.x, -difference.y, -difference.z, -difference.w);
  const v = new Vector3(difference.x, difference.y, difference.z);
  const length = v.length();
  return length > 1e-8 ? v.multiplyScalar(2 * Math.atan2(length, difference.w) / (length * dt)) : v;
}

export function createAssemblySimulation(model, entries, document, mechanics = new Map()) {
  const usable = model.parts.filter(({ id }) => entries.has(id));
  const parts = new Map(usable.map((part) => [part.id, part]));
  const definitions = new Map(usable.map(({ id }) => [id, entries.get(id).asset]));
  const { plans, movers, diagnostics } = templates(parts, model.joints, definitions, mechanics);
  const world = new CANNON.World({ gravity: new CANNON.Vec3(0, -model.gravity, 0), allowSleep: true });
  world.solver.iterations = 18;
  world.solver.tolerance = 1e-8;
  world.broadphase = new CANNON.SAPBroadphase(world);
  world.defaultContactMaterial.contactEquationStiffness = 5e6;
  world.defaultContactMaterial.frictionEquationStiffness = 5e6;
  if (model.floor) {
    const floor = new CANNON.Body({ mass: 0, material: new CANNON.Material({ friction: .65, restitution: .05 }) });
    floor.addShape(new CANNON.Plane());
    floor.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
    world.addBody(floor);
  }
  const bodies = new Map(), ids = new Map(), fixed = new Map();
  for (const [id, part] of parts) {
    const body = bodyFor(part, entries.get(id).bounds, movers.has(id));
    world.addBody(body); bodies.set(id, body); ids.set(body, id);
  }
  for (const joint of model.joints) {
    const a = bodies.get(joint.a), b = bodies.get(joint.b);
    if (!a || !b || joint.kind === 'shaft') continue;
    if (joint.kind === 'glue' || joint.kind === 'weld') {
      for (const [one, two] of [[joint.a, joint.b], [joint.b, joint.a]]) {
        if (!fixed.has(one)) fixed.set(one, []);
        fixed.get(one).push(two);
      }
      const constraint = new CANNON.LockConstraint(a, b, { maxForce: joint.kind === 'glue' ? 100 : 6000 });
      constraint.collideConnected = false;
      world.addConstraint(constraint);
    } else {
      const position = b.position.clone(), axis = a.quaternion.vmult(cannonVector(assemblyAxes[joint.axis]));
      const hinge = new CANNON.HingeConstraint(a, b, {
        pivotA: a.pointToLocalFrame(position), pivotB: b.pointToLocalFrame(position),
        axisA: a.vectorToLocalFrame(axis), axisB: b.vectorToLocalFrame(axis), collideConnected: false, maxForce: 1000,
      });
      world.addConstraint(hinge);
    }
  }
  for (const node of movers.values()) Object.assign(node, mountingData(node, parts, definitions));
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
      const [x, , z] = entries.get(id).bounds.size.map((value) => value * mm);
      const offset = body.position.distanceTo(bodies.get(node.id).position);
      plan.inertia += part.mass * ((x * x + z * z) / 12 + offset ** 2) * node.ratio ** 2;
    }
  }
  const fleet = createUnoFleet(), circuit = structuredClone(document ?? { components: [], wires: [] });
  const circuitParts = new Map(circuit.components.map((part) => [part.id, part]));
  const motorParams = new Map(circuit.components.map((part) => [part.id, { ...part.params }]));
  fleet.sync(circuit.components);
  const electrical = circuit.components.length > 0;
  let analysis = electrical ? analyzeCircuit(circuit, 0, null, {}, { sampleOnly: true }) : null;
  let time = 0, contacts = 0;
  const electricalReadings = () => analysis?.componentReadouts ?? {};
  function updateCircuit(dt) {
    if (!electrical) return;
    for (const plan of plans.values()) {
      const id = plan.definition.circuitId, part = circuitParts.get(id);
      if (!part || plan.definition.actuator.type !== 'motor') continue;
      const original = motorParams.get(id);
      const brake = parts.get(plan.id).brake + [...plan.loads].reduce((sum, [key, node]) =>
        sum + parts.get(key).brake * Math.abs(node.ratio), 0);
      part.params.loadTorque = (original.loadTorque ?? .01) + brake + (plan.reaction ?? 0) + (plan.lock ? 10 : 0);
      part.params.inertia = (original.inertia ?? .005) + plan.inertia;
    }
    const elapsed = dt / 2;
    for (let i = 0; i < 2; i++) {
      const outputs = fleet.advance(elapsed, electricalReadings());
      analysis = analyzeCircuit(circuit, elapsed, analysis?.state, outputs, { integrate: true });
    }
  }

  function drivenPoses(dt) {
    const poses = new Map();
    for (const plan of plans.values()) {
      const readout = electricalReadings()[plan.definition.circuitId];
      const servo = plan.definition.actuator.type === 'servo';
      let speed = Number(readout?.rpm ?? 0) * Math.PI / 30;
      if (servo) speed = ((readout?.angleDegrees ?? 90) - 90) * radians / dt - plan.angle / dt;
      const delta = plan.lock ? 0 : speed * dt;
      plan.rpm = plan.lock ? 0 : speed * 30 / Math.PI;
      plan.angle = servo ? plan.angle + delta : (plan.angle + delta) % (2 * Math.PI);
      for (const group of plan.circuits) turnDrive(group.gears, group.drive, -delta * group.ratio);
      for (const node of plan.nodes.values()) {
        const base = bodies.get(node.parent), parent = poses.get(node.parent) ??
          { position: threeVector(base.position), rotation: threeRotation(base.quaternion) };
        const position = node.offset.clone().applyQuaternion(parent.rotation).add(parent.position);
        const rotation = parent.rotation.clone().multiply(node.relative);
        if (node.mode === 'gear') {
          const gear = node.moving, original = node.initial;
          position.add(new Vector3(gear.x - original.x + (gear.travel ?? 0) - (original.travel ?? 0), 0,
            gear.y - original.y).multiplyScalar(mm).applyQuaternion(node.layout));
          rotation.multiply(new Quaternion().setFromAxisAngle(yAxis, original.angle - gear.angle));
        } else if (node.mode === 'spin') rotation.multiply(new Quaternion().setFromAxisAngle(yAxis, plan.angle * node.ratio));
        poses.set(node.id, { position, rotation });
      }
    }
    return poses;
  }

  function step(dt = assemblyStep) {
    updateCircuit(dt);
    const poses = drivenPoses(dt);
    for (const [id, { position, rotation }] of poses) {
      const body = bodies.get(id), next = cannonVector(position);
      next.vsub(body.position, body.velocity);
      body.velocity.scale(1 / dt, body.velocity);
      body.angularVelocity.copy(cannonVector(rotationVelocity(threeRotation(body.quaternion), rotation, dt)));
    }
    world.step(dt);
    for (const [id, { position, rotation }] of poses) {
      const body = bodies.get(id);
      body.position.copy(cannonVector(position)); body.quaternion.copy(cannonRotation(rotation));
      body.aabbNeedsUpdate = true;
    }
    const drag = new Map();
    for (const contact of world.contacts) for (const [body, lever] of [[contact.bi, contact.ri], [contact.bj, contact.rj]]) {
      const id = ids.get(body), mover = movers.get(id);
      if (!mover?.ratio || !contact.multiplier) continue;
      const axis = body.quaternion.vmult(new CANNON.Vec3(0, 1, 0));
      const torque = Math.abs(lever.cross(contact.ni).dot(axis) * contact.multiplier * mover.ratio);
      drag.set(mover.plan.id, (drag.get(mover.plan.id) ?? 0) + torque);
    }
    for (const plan of plans.values()) plan.reaction = .86 * (plan.reaction ?? 0) + .14 * Math.min(1, drag.get(plan.id) ?? 0);
    contacts = world.contacts.length;
    time += dt;
  }
  return {
    step, diagnostics,
    pose(id) {
      const body = bodies.get(id);
      if (!body) return null;
      return { position: threeVector(body.position).multiplyScalar(1 / mm), rotation: threeRotation(body.quaternion) };
    },
    get time() { return time; },
    get contacts() { return contacts; },
    get warnings() { return (analysis?.warnings ?? []).filter(Boolean); },
    wire(id) { return analysis?.wireCurrents?.[id] ?? 0; },
    part(id) { return circuitParts.get(id); },
    inputs(id, parameter, value) {
      const part = circuitParts.get(id);
      if (part) part.params[parameter] = value;
    },
    brake(id, amount) { if (parts.has(id)) parts.get(id).brake = amount; },
    gravity(value) { world.gravity.y = -value; for (const body of world.bodies) if (body.type === CANNON.Body.DYNAMIC) body.wakeUp(); },
    readout(id) { return electricalReadings()[id]; },
    rpm(id) {
      const node = movers.get(id);
      return node ? node.plan.rpm * node.ratio : plans.get(id)?.rpm ?? 0;
    },
    isDriven: (id) => movers.has(id) || plans.has(id),
    serial: (id) => fleet.get(id)?.serial() ?? '',
  };
}
