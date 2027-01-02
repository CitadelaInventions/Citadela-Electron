import { BufferAttribute, BufferGeometry, DoubleSide, Euler, Mesh, MeshBasicMaterial, Quaternion, Raycaster, Vector3 } from 'three';
import { acceleratedRaycast, MeshBVH } from 'three-mesh-bvh';

const radians = Math.PI / 180;
const axial = new Vector3(0, 0, 1);
const diskArea = (radius) => Math.PI * radius * radius;
const golden = Math.PI * (3 - Math.sqrt(5));

export function assembledFanTunnel(machine, exact) {
  const fan = machine?.fan;
  const rotor = machine?.parts?.find(({ id }) => id === fan?.rotor);
  if (!fan || !rotor) throw new Error('Fit a fan rotor and casing in Assembly Core first.');
  const casings = [fan.shroud, fan.guard].map((id) => {
    const part = machine.parts.find((candidate) => candidate.id === id);
    const source = exact.parts.find(({ id: ref }) => ref === part?.ref);
    if (!source || part.source !== 'engineering') throw new Error('The Assembly fan casing or rear guard is missing from Engineering.');
    return { source, part };
  });
  const solids = casings.map(({ source, part }) => {
    const geometry = new BufferGeometry().setAttribute('position', new BufferAttribute(source.vertices.slice(), 3))
      .setIndex(new BufferAttribute(source.triangles.slice(), 1)).rotateX(-Math.PI / 2);
    geometry.computeBoundingBox();
    geometry.translate(...geometry.boundingBox.getCenter(new Vector3()).negate().toArray());
    geometry.applyQuaternion(new Quaternion().setFromEuler(new Euler(...part.rotation.map((n) => n * radians))));
    geometry.translate(...part.position);
    geometry.computeVertexNormals();
    return geometry;
  });
  const center = new Vector3(...rotor.position);
  const direction = axial.clone().applyEuler(new Euler(...rotor.rotation.map((n) => n * radians)));
  const right = new Vector3(1, 0, 0).applyEuler(new Euler(...rotor.rotation.map((n) => n * radians)));
  const up = direction.clone().cross(right).normalize();
  return { solids, center, direction, right, up, radius: fan.diameter / 2, hub: fan.diameter * .13, length: fan.rear + 8 };
}

export function sampleFanDuct(tunnel, count = 384) {
  const { center, direction, right, up, radius, hub, length } = tunnel;
  const material = new MeshBasicMaterial({ side: DoubleSide });
  const surfaces = tunnel.solids.map((geometry) => {
    geometry.boundsTree ??= new MeshBVH(geometry);
    const mesh = new Mesh(geometry, material);
    mesh.raycast = acceleratedRaycast;
    return mesh;
  });
  const source = center.clone().addScaledVector(direction, -length);
  const ray = new Raycaster(undefined, undefined, 0, length * 2);
  ray.firstHitOnly = true;
  const lanes = [];
  try {
    for (let i = 0; i < count; i++) {
      const angle = golden * i, r = Math.sqrt(hub ** 2 + (radius ** 2 - hub ** 2) * (i + .5) / count);
      const point = source.clone().addScaledVector(right, Math.cos(angle) * r).addScaledVector(up, Math.sin(angle) * r);
      ray.set(point, direction);
      if (!ray.intersectObjects(surfaces, false).length) lanes.push(point);
    }
  } finally { material.dispose(); }
  return { lanes, sampled: count, openFraction: lanes.length / count, annulus: (diskArea(radius) - diskArea(hub)) / 1e6 };
}

export function estimateFanFlow(tunnel, sample, rpm) {
  const tipSpeed = 2 * Math.PI * (tunnel.radius / 1000) * Math.max(0, rpm) / 60;
  const speed = tipSpeed * .3;
  const flow = speed * sample.annulus * sample.openFraction * 3600;
  return { rpm, speed, flow, openFraction: sample.openFraction };
}
