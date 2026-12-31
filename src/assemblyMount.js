import { Euler, Quaternion, Vector3 } from 'three';
import { assemblyAxes, partQuaternion } from './assemblyPhysics.js';

const yAxis = new Vector3(0, 1, 0);
const degrees = 180 / Math.PI;

export function writeAssemblyPose(part, position, quaternion) {
  part.position = position.toArray();
  part.rotation = new Euler().setFromQuaternion(quaternion).toArray().slice(0, 3).map((value) => value * degrees);
}

export function moveAssemblyGroup(model, ids, origin, translation, rotation, originals) {
  for (const part of model.parts) if (ids.has(part.id)) {
    const original = originals?.get(part.id) ?? part;
    const position = new Vector3(...original.position).sub(origin).applyQuaternion(rotation).add(origin).add(translation);
    writeAssemblyPose(part, position, rotation.clone().multiply(partQuaternion(original)));
  }
}

export function snapAssemblyShaft(model, first, second, entries, axis) {
  const driver = entries.get(first.id), target = entries.get(second.id);
  if (!driver?.asset.actuator && !driver?.asset.gear &&
      !model.joints.some(({ b, kind }) => b === first.id && kind === 'shaft')) {
    throw new Error('Select a motor, servo, or driven shaft first.');
  }
  if (target?.asset.actuator && !second.duplicate) throw new Error('Select a gear or a load for the output shaft.');
  const driverRotation = partQuaternion(first), targetRotation = partQuaternion(second);
  const direction = driver.asset.actuator ? new Vector3(...driver.asset.actuator.axis)
    : driver.asset.gear ? yAxis.clone() : assemblyAxes[axis].clone();
  const socket = driver.asset.actuator ? new Vector3(...driver.asset.actuator.socket)
    : direction.clone().multiplyScalar(driver.bounds.center[1] + driver.bounds.size[1] / 2);
  const world = socket.applyQuaternion(driverRotation).add(new Vector3(...first.position));
  const origin = new Vector3(...second.position), end = direction.applyQuaternion(driverRotation);
  const rotation = new Quaternion().setFromUnitVectors(yAxis.clone().applyQuaternion(targetRotation), end);
  if (target.asset.gear && Math.abs(end.y) < .7) {
    const from = assemblyAxes.X.clone().applyQuaternion(targetRotation).applyQuaternion(rotation);
    const flat = yAxis.clone().cross(end).normalize();
    const twist = Math.atan2(end.dot(from.clone().cross(flat)), from.dot(flat));
    rotation.premultiply(new Quaternion().setFromAxisAngle(end, twist));
  }
  const group = target.asset.gear && !second.duplicate
    ? new Set(model.parts.filter((part) => part.source === second.source && !part.duplicate && entries.get(part.id)?.asset.gear).map(({ id }) => id))
    : new Set([second.id]);
  if (group.has(first.id)) throw new Error('This gear train already defines how these gears mesh. Choose a separate load.');
  moveAssemblyGroup(model, group, origin, world.sub(origin), rotation);
  second.anchored = false;
}
