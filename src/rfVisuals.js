import * as THREE from 'three';

export function createRfVisuals(scene) {
  const geometry = new THREE.RingGeometry(.988, 1, 96);
  const pulses = Array.from({ length: 30 }, () => {
    const material = new THREE.MeshBasicMaterial({ color: 0x32b5df, transparent: true,
      opacity: 0, depthWrite: false, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.visible = false;
    scene.add(mesh);
    return { mesh, started: -Infinity };
  });
  const cooldown = new Map();
  let next = 0;
  function update(rf, components, now) {
    for (const [id, emitter] of Object.entries(rf?.transmitters ?? {})) {
      const group = components.get(id);
      if (!group || !emitter.high || now < (cooldown.get(id) ?? 0)) continue;
      cooldown.set(id, now + 280);
      const pulse = pulses[next++ % pulses.length];
      pulse.started = now;
      pulse.mesh.position.set(group.position.x, group.position.y, .23);
    }
    for (const pulse of pulses) {
      const age = (now - pulse.started) / 1100;
      pulse.mesh.visible = age >= 0 && age < 1;
      if (pulse.mesh.visible) {
        pulse.mesh.scale.setScalar(.18 + age * 10);
        pulse.mesh.material.opacity = .24 * (1 - age);
      }
    }
    for (const [id, receiver] of Object.entries(rf?.receivers ?? {})) {
      const model = components.get(id)?.userData.realisticModel;
      if (!model) continue;
      model.rotation.z = receiver.high ? .018 * Math.sin(now / 34) : 0;
      if (model.userData.rfIndicator) model.userData.rfIndicator.emissiveIntensity = receiver.high ? .68 : 0;
    }
  }
  function dispose() {
    geometry.dispose();
    for (const { mesh } of pulses) {
      scene.remove(mesh);
      mesh.material.dispose();
    }
  }
  return { update, dispose };
}
