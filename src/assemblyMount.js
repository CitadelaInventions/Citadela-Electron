import { Euler, Quaternion, Vector3 } from 'three';
import { assemblyAxes, partQuaternion } from './assemblyPhysics.js';
import { detectAssemblyBores, matchingAssemblyBore } from './assemblyBores.js';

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

export function assemblyShaft(part, entry, axis = 'Y') {
  const { asset, bounds } = entry;
  const quaternion = partQuaternion(part);
  const direction = asset.actuator ? new Vector3(...asset.actuator.axis)
    : asset.gear ? yAxis.clone() : assemblyAxes[axis].clone();
  const index = asset.gear ? 1 : ['X', 'Y', 'Z'].indexOf(axis);
  const radius = asset.actuator?.radius ?? (asset.gear?.bore > 0 ? asset.gear.bore * .43 : 1.5);
  const reach = asset.actuator?.reach ?? Math.max(3, radius * 2.4);
  const tip = asset.actuator ? new Vector3(...asset.actuator.socket)
    : direction.clone().multiplyScalar(bounds.center[index] + bounds.size[index] / 2 + reach);
  return { radius, reach, tip: tip.applyQuaternion(quaternion).add(new Vector3(...part.position)),
    axis: direction.applyQuaternion(quaternion).normalize() };
}

export function snapAssemblyShaft(model, first, second, entries, axis, options = {}) {
  const driver = entries.get(first.id), target = entries.get(second.id);
  if (!driver?.asset.actuator && !driver?.asset.gear &&
      !model.joints.some(({ b, kind }) => b === first.id && kind === 'shaft')) {
    throw new Error('Select a motor, servo, or driven shaft first.');
  }
  if (target?.asset.actuator && !second.duplicate) throw new Error('Select a gear or a load for the output shaft.');
  const targetRotation = partQuaternion(second), shaft = assemblyShaft(first, driver, axis);
  // Use the entry face opposite the driver, with the old pivot available explicitly for solid loads.
  const bore = options.pivot ? null : matchingAssemblyBore(target.asset, second, targetRotation, options.point, shaft, options.boreId);
  if (!options.pivot && !bore) {
    if (detectAssemblyBores(target.asset).length) throw new Error('No matching bore fits this shaft diameter.');
    throw new Error('No circular bore found. Use Couple at pivot for a solid load.');
  }
  const localAxis = bore ? new Vector3(...bore.axis).negate() : yAxis.clone();
  const mouth = new Vector3(...(bore?.mouth ?? [0, 0, 0]));
  const origin = mouth.clone().applyQuaternion(targetRotation).add(new Vector3(...second.position));
  const engagement = bore ? Math.min(shaft.reach * .84, Number.isFinite(bore.depth) ? bore.depth * .8 : shaft.reach) : 0;
  const world = shaft.tip.clone().addScaledVector(shaft.axis, -engagement);
  const end = shaft.axis;
  const rotation = new Quaternion().setFromUnitVectors(localAxis.clone().applyQuaternion(targetRotation), end);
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
  return { mount: { axis: localAxis.toArray(), mouth: mouth.toArray(), boreId: bore?.id ?? '' },
    reverse: Boolean(target.asset.gear && localAxis.y < 0), bore };
}
