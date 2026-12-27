import * as THREE from 'three';
import { acceleratedRaycast, MeshBVH } from 'three-mesh-bvh';

export const MAX_WIND_PARTICLES = 6000;
const capacity = MAX_WIND_PARTICLES;
const burstCapacity = 480;
const history = 6;

export function turnAlongSurface(direction, normal, outward, result) {
  result.copy(direction).addScaledVector(normal, -Math.min(0, direction.dot(normal)));
  if (result.lengthSq() < .18) result.copy(outward).addScaledVector(normal, -outward.dot(normal));
  if (result.lengthSq() < 1e-8) result.set(Math.abs(normal.x) < .7 ? 1 : 0, Math.abs(normal.x) < .7 ? 0 : 1, 0)
    .addScaledVector(normal, Math.abs(normal.x) < .7 ? -normal.x : -normal.y);
  return result.normalize().addScaledVector(normal, .08).normalize();
}

export function createWindTracers(scene, render) {
  const head = new THREE.Float32BufferAttribute(new Float32Array((capacity + burstCapacity) * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const trails = new THREE.Float32BufferAttribute(new Float32Array((capacity + burstCapacity) * (history - 1) * 6), 3).setUsage(THREE.DynamicDrawUsage);
  const colors = new THREE.Float32BufferAttribute(new Float32Array(trails.count * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const heads = new THREE.BufferGeometry().setAttribute('position', head);
  const paths = new THREE.BufferGeometry().setAttribute('position', trails).setAttribute('color', colors);
  const particles = new THREE.Points(heads, new THREE.PointsMaterial({ size: 1.85, sizeAttenuation: true, color: '#bffff2',
    transparent: true, opacity: .8, depthWrite: false }));
  const lines = new THREE.LineSegments(paths, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true,
    opacity: .54, depthWrite: false }));
  particles.frustumCulled = lines.frustumCulled = false;
  scene.add(lines, particles);
  const record = () => ({
    point: new THREE.Vector3(), velocity: new THREE.Vector3(), old: Array.from({ length: history }, () => new THREE.Vector3()),
    age: 0, contact: 0,
  });
  const records = Array.from({ length: capacity }, record), bursts = Array.from({ length: burstCapacity }, record);
  for (const particle of bursts) particle.heading = new THREE.Vector3();
  const flow = new THREE.Vector3(1, 0, 0), right = new THREE.Vector3(), up = new THREE.Vector3(), origin = new THREE.Vector3();
  const axis = new THREE.Vector3(), normal = new THREE.Vector3(), turn = new THREE.Vector3(), sample = new THREE.Vector3();
  const ray = new THREE.Raycaster();
  ray.firstHitOnly = true;
  let solids = [], bounds = new THREE.Box3(), width = 45, run = 75, stretch = 1, speed = 0, count = 900, playing = true;
  let frame = 0, previous = 0, burstCount = 0, nextBurst = 0;
  const inlet = new THREE.Vector3();

  function seed(particle, acrossVolume = false) {
    particle.point.copy(inlet).addScaledVector(right, (Math.random() * 2 - 1) * width)
      .addScaledVector(up, (Math.random() * 2 - 1) * width);
    if (acrossVolume) {
      sample.copy(particle.point).addScaledVector(flow, Math.random() * run * 2);
      if (!bounds.containsPoint(sample) && (sample.clone().sub(origin).dot(flow) < -run * .33 ||
          !solids.some(({ box }) => box.clone().expandByScalar(width * .18).containsPoint(sample)))) particle.point.copy(sample);
    }
    particle.velocity.copy(flow);
    particle.age = 0; particle.contact = 0;
    for (const point of particle.old) point.copy(particle.point);
  }

  function tick(now) {
    frame = 0;
    if (!playing || (speed <= 0 && !burstCount)) return;
    const interval = previous ? (now - previous) / 1000 : 1 / 60;
    if (interval < .024 && previous) { frame = requestAnimationFrame(tick); return; }
    previous = now;
    const dt = Math.min(.055, interval);
    const streamStep = Math.min(run * .12, (7 + Math.sqrt(speed) * 10) * dt * stretch);
    const jetStep = Math.min(run * .12, (23 + Math.sqrt(Math.max(8, speed)) * 11) * dt * stretch);
    const hits = [];
    const ambient = speed > 0 ? count : 0;
    let active = ambient;
    for (let i = 0; i < ambient + burstCount; i += 1) {
      const jet = i >= ambient, particle = jet ? bursts[i - ambient] : records[i];
      const { point, velocity, old } = particle, step = jet ? jetStep : streamStep;
      particle.age += dt; particle.contact = Math.max(0, particle.contact - dt * .38);
      sample.subVectors(point, origin);
      const outside = jet ? sample.lengthSq() > (run * 2.7) ** 2 :
        sample.dot(flow) > run || Math.abs(sample.dot(right)) > width * 1.5 || Math.abs(sample.dot(up)) > width * 1.5;
      if (outside || particle.age > (jet ? 5 : 16)) {
        if (jet) {
          [bursts[i - ambient], bursts[burstCount - 1]] = [bursts[burstCount - 1], particle];
          burstCount--; nextBurst = 0; i--; continue;
        }
        seed(particle);
      }
      for (let k = history - 1; k > 0; k -= 1) old[k].copy(old[k - 1]);
      old[0].copy(point);
      if (jet) {
        if (!particle.hit) velocity.lerp(particle.heading, dt * .34).normalize();
        else if (speed > 0) velocity.lerp(flow, dt * .38).normalize();
      } else velocity.lerp(flow, dt * (particle.contact ? .58 : 2.8)).normalize();
      ray.set(point, velocity); ray.far = step + width * .075;
      let near = null;
      for (const entry of solids) {
        if (!entry.swept.containsPoint(point)) continue;
        hits.length = 0;
        ray.intersectObject(entry.mesh, false, hits);
        if (hits[0] && (!near || hits[0].distance < near.hit.distance)) near = { entry, hit: hits[0] };
      }
      if (near?.hit.face) {
        const { entry, hit } = near;
        normal.copy(hit.face.normal);
        if (normal.dot(velocity) > 0) normal.negate();
        axis.subVectors(point, entry.center);
        const direction = jet ? particle.heading : flow;
        axis.addScaledVector(direction, -axis.dot(direction));
        if (axis.lengthSq() < .01) axis.copy(i % 2 ? right : up).multiplyScalar(i % 4 < 2 ? 1 : -1);
        turnAlongSurface(velocity, normal, axis, turn);
        velocity.copy(turn);
        particle.contact = 1;
        if (jet) particle.hit = true;
        point.addScaledVector(normal, step * .14);
      }
      point.addScaledVector(velocity, step);
      const index = jet ? active++ : i;
      head.setXYZ(index, point.x, point.y, point.z);
      for (let k = 0; k < history - 1; k += 1) {
        const at = (index * (history - 1) + k) * 2;
        const start = k === 0 ? point : old[k - 1];
        const end = old[k];
        trails.setXYZ(at, start.x, start.y, start.z);
        trails.setXYZ(at + 1, end.x, end.y, end.z);
        const f = 1 - k / history, w = particle.contact;
        const red = jet ? 1 : .095 + .91 * w, green = jet ? .8 - .47 * w : .85 - .19 * w;
        const blue = jet ? .23 + .20 * w : .8 - .55 * w;
        colors.setXYZ(at, red * f, green * f, blue * f);
        colors.setXYZ(at + 1, red * (f - .11), green * (f - .11), blue * (f - .11));
      }
    }
    heads.setDrawRange(0, active); paths.setDrawRange(0, active * (history - 1) * 2);
    particles.visible = lines.visible = active > 0;
    head.needsUpdate = trails.needsUpdate = colors.needsUpdate = true;
    render();
    frame = requestAnimationFrame(tick);
  }

  function configure(meshes, direction, velocity, amount) {
    flow.copy(direction);
    up.set(0, 1, 0);
    if (Math.abs(flow.dot(up)) > .95) up.set(0, 0, 1);
    right.crossVectors(up, flow).normalize();
    up.crossVectors(flow, right).normalize();
    const group = new THREE.Box3();
    solids = meshes.map((mesh) => {
      mesh.geometry.boundsTree = new MeshBVH(mesh.geometry);
      mesh.raycast = acceleratedRaycast;
      const box = new THREE.Box3().setFromBufferAttribute(mesh.geometry.attributes.position);
      group.union(box);
      return { mesh, box, center: box.getCenter(new THREE.Vector3()) };
    });
    bounds = group;
    if (group.isEmpty()) { origin.set(0, 12, 0); width = 42; run = 75; }
    else {
      group.getCenter(origin);
      const length = group.getSize(sample).length();
      width = Math.max(25, length * .82); run = Math.max(48, length * 1.45);
    }
    solids.forEach((entry) => { entry.swept = entry.box.clone().expandByScalar(run * .22 + width * .10); });
    inlet.copy(origin).addScaledVector(flow, -run);
    stretch = Math.max(1, run / 90);
    speed = velocity;
    count = Math.round(Math.max(80, Math.min(capacity, amount)));
    burstCount = nextBurst = 0;
    heads.setDrawRange(0, 0); paths.setDrawRange(0, 0);
    particles.visible = lines.visible = speed > 0;
    for (const record of records.slice(0, count)) seed(record, true);
    previous = 0;
    if (playing && speed > 0 && !frame) frame = requestAnimationFrame(tick);
  }
  function launch(target, direction) {
    sample.subVectors(target, origin);
    if (sample.lengthSq() > (run * 1.55) ** 2 || direction.lengthSq() < .5) return false;
    const heading = direction.clone().normalize(), across = new THREE.Vector3(0, 1, 0);
    if (Math.abs(heading.dot(across)) > .95) across.set(0, 0, 1);
    across.cross(heading).normalize();
    const vertical = new THREE.Vector3().crossVectors(heading, across);
    const nozzle = target.clone().addScaledVector(heading, -Math.max(14, run * .42));
    for (let i = 0; i < 80; i++) {
      const particle = bursts[burstCount < burstCapacity ? burstCount++ : nextBurst++ % burstCapacity];
      const spread = Math.max(.7, width * .036), angle = Math.random() * Math.PI * 2, radius = Math.sqrt(Math.random());
      particle.point.copy(nozzle).addScaledVector(heading, -Math.random() * spread * 2)
        .addScaledVector(across, Math.cos(angle) * radius * spread).addScaledVector(vertical, Math.sin(angle) * radius * spread);
      particle.heading.copy(heading);
      particle.velocity.copy(heading).addScaledVector(across, Math.cos(angle) * radius * .035)
        .addScaledVector(vertical, Math.sin(angle) * radius * .035).normalize();
      particle.hit = false;
      particle.age = particle.contact = 0;
      for (const point of particle.old) point.copy(particle.point);
    }
    if (playing && !frame) frame = requestAnimationFrame(tick);
    return true;
  }
  return { configure, launch, play(value) {
    playing = value;
    if (!playing && frame) { cancelAnimationFrame(frame); frame = 0; previous = 0; }
    if (playing && (speed > 0 || burstCount) && !frame) frame = requestAnimationFrame(tick);
  } };
}
