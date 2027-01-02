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
  const traceGeometry = new THREE.BufferGeometry();
  const trace = new THREE.LineSegments(traceGeometry, new THREE.LineBasicMaterial({
    color: '#47e9d8', transparent: true, opacity: .73, depthWrite: false,
  }));
  trace.frustumCulled = false;
  scene.add(trace);
  const record = () => ({
    point: new THREE.Vector3(), velocity: new THREE.Vector3(), old: Array.from({ length: history }, () => new THREE.Vector3()),
    age: 0, contact: 0, spawn: 0,
  });
  const records = Array.from({ length: capacity }, record), bursts = Array.from({ length: burstCapacity }, record);
  for (const particle of bursts) particle.heading = new THREE.Vector3();
  const flow = new THREE.Vector3(1, 0, 0), right = new THREE.Vector3(), up = new THREE.Vector3(), origin = new THREE.Vector3();
  const axis = new THREE.Vector3(), normal = new THREE.Vector3(), turn = new THREE.Vector3(), sample = new THREE.Vector3();
  const ray = new THREE.Raycaster();
  ray.firstHitOnly = true;
  let solids = [], targets = [], lanes = [], width = 45, run = 75, stretch = 1, speed = 0, count = 900, playing = true;
  let frame = 0, previous = 0, burstCount = 0, nextBurst = 0;
  let recording;
  const inlet = new THREE.Vector3();
  const probe = new THREE.Raycaster();
  probe.firstHitOnly = true;
  const contacts = [];
  function intersects(point, direction) {
    probe.set(point, direction);
    probe.far = run * 3;
    contacts.length = 0;
    return probe.intersectObjects(targets, false, contacts).length > 0;
  }

  function seed(particle, acrossVolume = false) {
    particle.spawn++;
    particle.point.copy(lanes[Math.floor(Math.random() * lanes.length)]);
    if (acrossVolume) particle.point.addScaledVector(flow, -Math.random() * run * .72);
    particle.velocity.copy(flow);
    particle.age = 0; particle.contact = 0;
    for (const point of particle.old) point.copy(particle.point);
  }

  function tick(now) {
    frame = 0;
    if (!recording && (!playing || (!burstCount && (speed <= 0 || !lanes.length)))) return;
    const interval = previous ? (now - previous) / 1000 : 1 / 60;
    if (interval < .024 && previous) { frame = requestAnimationFrame(tick); return; }
    previous = now;
    const dt = Math.min(.055, interval);
    const streamStep = Math.min(run * .12, (7 + Math.sqrt(speed) * 10) * dt * stretch);
    const jetStep = Math.min(run * .12, (23 + Math.sqrt(Math.max(8, speed)) * 11) * dt * stretch);
    const hits = [];
    const ambient = speed > 0 && lanes.length ? recording ? Math.min(count, 180) : count : 0;
    if (recording) recording.elapsed += dt;
    const takeSample = recording && recording.elapsed - recording.last >= .04;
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
      if (takeSample && (jet ? i % 9 === 0 : i % Math.max(1, Math.ceil(ambient / 96)) === 0)) {
        const last = recording.lastPoints.get(particle);
        const start = last?.spawn === particle.spawn ? last.point : old[0];
        recording.points.push(start.x, start.y, start.z, point.x, point.y, point.z);
        if (last) { last.point.copy(point); last.spawn = particle.spawn; }
        else recording.lastPoints.set(particle, { point: point.clone(), spawn: particle.spawn });
      }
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
    particles.visible = lines.visible = active > 0 && !recording;
    head.needsUpdate = trails.needsUpdate = colors.needsUpdate = true;
    if (takeSample) recording.last = recording.elapsed;
    if (recording && recording.elapsed >= recording.duration) {
      const { points, complete } = recording;
      recording = null;
      traceGeometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
      trace.visible = Boolean(points.length);
      heads.setDrawRange(0, 0); paths.setDrawRange(0, 0);
      complete(points.length / 6);
    }
    render();
    frame = requestAnimationFrame(tick);
  }

  function configure(meshes, direction, velocity, amount, ductLanes) {
    flow.copy(direction);
    up.set(0, 1, 0);
    if (Math.abs(flow.dot(up)) > .95) up.set(0, 0, 1);
    right.crossVectors(up, flow).normalize();
    up.crossVectors(flow, right).normalize();
    const group = new THREE.Box3();
    solids = meshes.map((mesh) => {
      mesh.geometry.boundsTree ??= new MeshBVH(mesh.geometry);
      mesh.raycast = acceleratedRaycast;
      const box = new THREE.Box3().setFromBufferAttribute(mesh.geometry.attributes.position);
      group.union(box);
      return { mesh, box, center: box.getCenter(new THREE.Vector3()) };
    });
    targets = meshes;
    lanes = [];
    if (group.isEmpty()) { origin.set(0, 12, 0); width = 42; run = 75; }
    else {
      group.getCenter(origin);
      const length = group.getSize(sample).length();
      width = Math.max(.25, length * .72); run = Math.max(1, length * 1.35);
      // Sample the projected bounds of each body. Only keep lanes that actually hit a mesh.
      inlet.copy(origin).addScaledVector(flow, -run);
      const point = new THREE.Vector3(), candidate = new THREE.Vector3();
      const trials = Math.min(12000, Math.max(400, Math.round(amount * 1.8)));
      const perBody = Math.max(64, Math.ceil(trials / solids.length));
      for (const { box } of solids) {
        let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
        for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) {
          for (const z of [box.min.z, box.max.z]) {
            point.set(x, y, z).sub(origin);
            const u = point.dot(right), v = point.dot(up);
            minU = Math.min(minU, u); maxU = Math.max(maxU, u);
            minV = Math.min(minV, v); maxV = Math.max(maxV, v);
          }
        }
        const grid = Math.ceil(Math.sqrt(perBody));
        for (let k = 0; k < perBody; k++) {
          const u = (k % grid + Math.random()) / grid, v = (Math.floor(k / grid) + Math.random()) / grid;
          candidate.copy(inlet).addScaledVector(right, THREE.MathUtils.lerp(minU, maxU, u))
            .addScaledVector(up, THREE.MathUtils.lerp(minV, maxV, v));
          if (intersects(candidate, flow)) lanes.push(candidate.clone());
        }
      }
    }
    if (ductLanes) lanes = ductLanes;
    solids.forEach((entry) => { entry.swept = entry.box.clone().expandByScalar(run * .24 + width * .10); });
    stretch = run / 90;
    speed = velocity;
    count = Math.round(Math.max(80, Math.min(capacity, amount)));
    burstCount = nextBurst = 0;
    heads.setDrawRange(0, 0); paths.setDrawRange(0, 0);
    particles.visible = lines.visible = speed > 0 && Boolean(lanes.length);
    particles.material.size = THREE.MathUtils.clamp(width / 34, .025, 5);
    clearSample();
    if (lanes.length) for (const record of records.slice(0, count)) seed(record, true);
    previous = 0;
    if (playing && speed > 0 && lanes.length && !frame) frame = requestAnimationFrame(tick);
  }
  function launch(target, direction) {
    sample.subVectors(target, origin);
    if (sample.lengthSq() > (run * 1.55) ** 2 || direction.lengthSq() < .5) return false;
    const heading = direction.clone().normalize(), across = new THREE.Vector3(0, 1, 0);
    if (Math.abs(heading.dot(across)) > .95) across.set(0, 0, 1);
    across.cross(heading).normalize();
    const vertical = new THREE.Vector3().crossVectors(heading, across);
    const nozzle = target.clone().addScaledVector(heading, -run * .42);
    const point = new THREE.Vector3();
    let launched = 0;
    for (let i = 0; i < 36; i++) {
      const spread = width * .028, angle = Math.random() * Math.PI * 2, radius = i ? Math.sqrt(Math.random()) : 0;
      point.copy(nozzle).addScaledVector(heading, -Math.random() * spread)
        .addScaledVector(across, Math.cos(angle) * radius * spread).addScaledVector(vertical, Math.sin(angle) * radius * spread);
      if (!intersects(point, heading)) continue;
      const particle = bursts[burstCount < burstCapacity ? burstCount++ : nextBurst++ % burstCapacity];
      particle.spawn++;
      particle.point.copy(point);
      particle.heading.copy(heading);
      particle.velocity.copy(heading);
      particle.hit = false;
      particle.age = particle.contact = 0;
      for (const point of particle.old) point.copy(particle.point);
      launched++;
    }
    if (launched && playing && !frame) frame = requestAnimationFrame(tick);
    return launched > 0;
  }
  function clearSample() {
    const previousSample = recording;
    recording = null;
    trace.visible = false;
    traceGeometry.deleteAttribute('position');
    previousSample?.complete(0);
    render();
  }
  function samplePaths(duration, complete) {
    if (!(speed > 0 && lanes.length)) return false;
    clearSample();
    playing = false;
    previous = 0;
    burstCount = nextBurst = 0;
    heads.setDrawRange(0, 0); paths.setDrawRange(0, 0);
    particles.visible = lines.visible = false;
    for (const particle of records.slice(0, Math.min(count, 180))) seed(particle, true);
    recording = { duration, elapsed: 0, last: -.04, lastPoints: new WeakMap(), points: [], complete };
    if (!frame) frame = requestAnimationFrame(tick);
    render();
    return true;
  }
  return { configure, launch, clearSample, samplePaths, suspend() {
    if (recording) clearSample();
    this.play(false);
  }, play(value) {
    playing = value;
    if (!playing && !recording && frame) { cancelAnimationFrame(frame); frame = 0; previous = 0; }
    if (playing && ((speed > 0 && lanes.length) || burstCount) && !frame) frame = requestAnimationFrame(tick);
  } };
}
