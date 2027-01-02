import { Box3, BufferGeometry, CylinderGeometry, Float32BufferAttribute, Vector3 } from 'three';

export const fanRotorId = 'desktop-fan-rotor';

// Each closed blade is pitched about its span. Coordinates are normalized
// for the same project mesh format used by the Modeling tab.
export function fanRotor(diameter, thickness) {
  const radius = diameter / 2, halfSpan = radius * .9, hub = radius * .26;
  const depth = Math.min(7, thickness * .32);
  const cylinder = new CylinderGeometry(hub, hub, depth, 32).rotateX(Math.PI / 2);
  const triangles = cylinder.toNonIndexed(), vertices = Array.from(triangles.attributes.position.array);
  cylinder.dispose(); triangles.dispose();
  const faces = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7],
    [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
  const outline = [[hub * .86, -hub * .24], [halfSpan, -radius * .15],
    [halfSpan * .99, radius * .13], [hub * .86, hub * .39]];
  for (let blade = 0; blade < 7; blade++) {
    const angle = 2 * Math.PI * blade / 7, c = Math.cos(angle), s = Math.sin(angle);
    const points = [-.7, .7].flatMap((side) => outline.map(([x, y]) =>
      [x * c - y * s, x * s + y * c, side + depth * .34 * y / (radius * .15)]));
    for (const face of faces) for (const i of face) vertices.push(...points[i]);
  }
  const mesh = new BufferGeometry().setAttribute('position', new Float32BufferAttribute(vertices, 3));
  const dimensions = new Box3().setFromBufferAttribute(mesh.attributes.position).getSize(new Vector3()).toArray();
  mesh.dispose();
  // Keep the pivot at the shaft, even though seven blades have asymmetric bounds.
  const size = [diameter, diameter, Math.max(depth, dimensions[2] + .1)];
  return { id: fanRotorId, name: 'Seven-blade axial rotor', shape: 'Imported mesh', size, position: [0, 0, 0],
    angles: [0, 0, 0], color: '#d3e2e4', mesh: vertices.map((value, i) => value / size[i % 3]) };
}

export function fanAssemblyLayout({ frame, rear, shroud, guard, motor, control, controller }) {
  const lift = -Math.min(-1, -shroud.position[2] - shroud.height / 2);
  const diameter = frame - 11, rotorZ = 2.4 + (rear - 2.4) * .34;
  const shellPose = ({ position: [x, z, y] }) => [x, lift - y, z];
  return {
    rotor: fanRotor(diameter, rear - 2.4),
    fan: { motor: 'preview/' + motor, control, rotor: 'model/' + fanRotorId, shroud: shroud.id, guard: guard.id, diameter, rear },
    assembly: { controller, parts: [
      { source: 'engineering', ref: shroud.ref, position: shellPose(shroud), rotation: [90, 0, 0], anchored: true },
      { source: 'engineering', ref: guard.ref, position: shellPose(guard), rotation: [90, 0, 0], anchored: true },
      { source: 'model', ref: fanRotorId, position: [0, lift, rotorZ], rotation: [0, 0, 0], anchored: false, mass: .006 },
      { source: 'preview', ref: motor, position: [0, lift, rotorZ], rotation: [0, 0, 0], anchored: true },
      { source: 'preview', ref: controller, position: [0, 4, 33], rotation: [0, 0, 0], anchored: true, collider: 'none' },
      { source: 'preview', ref: control, position: [0, lift - (frame + 8) / 2 - 12.5, 6.7], rotation: [-90, 0, 0], anchored: true, collider: 'none' },
    ], joints: [{ a: 'preview/' + motor, b: 'model/' + fanRotorId, kind: 'shaft', axis: 'Z',
      mount: { axis: [0, 0, -1], mouth: [0, 0, 0], boreId: 'rotor-hub' } }] },
  };
}

export async function exerciseAssemblyInputs(runtime, exercise, signal) {
  const { control, parameter = 'position', track, positions = [0, .35, .65, 1, 0], seconds = .85 } = exercise;
  if (!runtime.part(control) || runtime.part(control).type !== 'potentiometer' || parameter !== 'position' || !runtime.isDriven(track) ||
      !Array.isArray(positions) || !positions.length || positions.length > 8 || positions.some((value) => !Number.isFinite(value) || value < 0 || value > 1) ||
      !Number.isFinite(seconds) || seconds < .2 || seconds > 2) throw new Error('Choose a potentiometer, driven part, and up to eight 0–1 knob positions.');
  const samples = [], frames = Math.round(seconds * 120);
  for (const position of positions) {
    runtime.inputs(control, parameter, position);
    let rpm = 0, count = 0, turn = 0, pose = runtime.pose(track).rotation;
    for (let frame = 0; frame < frames; frame++) {
      signal.throwIfAborted();
      runtime.step();
      const current = runtime.pose(track).rotation;
      turn += pose.angleTo(current);
      pose = current;
      if (frame >= frames * .8) { rpm += Math.abs(runtime.rpm(track)); count++; }
      if (frame % 12 === 11) await new Promise((resolve) => setTimeout(resolve, 0));
    }
    if (runtime.jam(track)) throw new Error('The driven part hit ' + runtime.jam(track).name + '. Inspect its placement and clearance.');
    samples.push({ position, rpm: Number((rpm / count).toFixed(1)), revolutions: Number((turn / (2 * Math.PI)).toFixed(3)) });
  }
  return samples;
}
