import { ArrowHelper, Group, Mesh, MeshBasicMaterial, SphereGeometry, Vector3 } from 'three';

export function contactForceText(force) {
  if (!Number.isFinite(force)) return 'Force n/a';
  return force < .01 ? (force * 1000).toFixed(2) + ' mN' : force.toFixed(force < 10 ? 2 : 1) + ' N';
}

export function createAssemblyContactOverlay(host, scene, camera) {
  const root = new Group();
  scene.add(root);
  const geometry = new SphereGeometry(1, 12, 8), material = new MeshBasicMaterial({ color: '#f07746', depthTest: false });
  const layer = document.createElement('div');
  layer.className = 'assembly-contact-overlay';
  layer.setAttribute('aria-hidden', 'true');
  host.append(layer);
  const slots = Array.from({ length: 10 }, () => {
    const dot = new Mesh(geometry, material), arrow = new ArrowHelper(new Vector3(0, 1, 0), new Vector3(), 5, '#d9723c');
    const label = document.createElement('span');
    layer.append(label);
    dot.renderOrder = 20;
    for (const child of arrow.children) { child.material.depthTest = false; child.renderOrder = 20; }
    root.add(dot, arrow);
    return { dot, arrow, label };
  });
  const viewPoint = new Vector3(), direction = new Vector3();
  let contacts = [];
  return {
    update(details) {
      contacts = [...details].sort((a, b) => Number(b.estimated) - Number(a.estimated) || (b.force ?? 0) - (a.force ?? 0));
      const selected = [];
      for (const contact of contacts) {
        if (selected.some((other) => other.part === contact.part && other.obstacle === contact.obstacle &&
          other.point.every((value, i) => Math.abs(value - contact.point[i]) < 2))) continue;
        selected.push(contact);
        if (selected.length >= slots.length) break;
      }
      contacts = selected;
    },
    render() {
      for (const [i, { dot, arrow, label }] of slots.entries()) {
        const contact = contacts[i];
        dot.visible = arrow.visible = Boolean(contact);
        label.hidden = !contact;
        if (!contact) continue;
        dot.position.fromArray(contact.point);
        const scale = Math.max(.4, Math.min(7, dot.position.distanceTo(camera.position) / 230));
        dot.scale.setScalar(scale);
        const length = scale * (5 + Math.min(13, Math.log1p(contact.force ?? 0) * 2));
        direction.fromArray(contact.normal);
        if (direction.lengthSq() < 1e-10) direction.set(0, 1, 0);
        arrow.position.copy(dot.position);
        arrow.setDirection(direction.normalize());
        arrow.setLength(length, scale * 2.8, scale * 2.2);
        viewPoint.copy(arrow.position).addScaledVector(direction, length).project(camera);
        const offscreen = viewPoint.z < -1 || viewPoint.z > 1 || Math.abs(viewPoint.x) > .96 || Math.abs(viewPoint.y) > .96;
        label.hidden = offscreen;
        if (!offscreen) {
          label.style.left = `${(viewPoint.x + 1) * 50}%`;
          label.style.top = `${(1 - viewPoint.y) * 50}%`;
          label.textContent = (contact.estimated && Number.isFinite(contact.force) ? '≈ ' : '') + contactForceText(contact.force);
        }
      }
    },
  };
}
