import * as THREE from 'three';
import { getPcbFootprints, normalizePcbLayout } from './pcbLayout.js';
import { normalizePcbOptions } from './pcbRouting.js';

export function createPcbEngineeringReference(circuit) {
  if (!circuit.pcb) throw new Error('Open the PCB tab and place a board first.');
  const { board, native } = normalizePcbLayout(circuit);
  const { boardThickness } = normalizePcbOptions(circuit.pcb.options);
  const footprints = getPcbFootprints(circuit).slice(0, 1000);
  const outline = new THREE.Shape(board.points.map(({ x, y }) => new THREE.Vector2(x, y)));
  for (const cutout of native?.cutouts ?? []) {
    outline.holes.push(new THREE.Path(cutout.map(({ x, y }) => new THREE.Vector2(x, y))));
  }
  const holes = (circuit.pcb.holes ?? []).map(({ x, y, diameter }) => ({ x, y, radius: diameter / 2 }));
  for (const { x, y, drill } of footprints.flatMap(({ pads }) => pads).filter(({ mechanical }) => mechanical)) {
    holes.push({ x, y, radius: drill / 2 });
  }
  for (const { x, y, radius } of holes) {
    if (![x, y, radius].every(Number.isFinite) || radius <= 0 ||
        x - radius < 0 || y - radius < 0 || x + radius > board.width || y + radius > board.height) continue;
    const bore = new THREE.Path();
    bore.absarc(x, y, radius, 0, Math.PI * 2, true);
    outline.holes.push(bore);
  }
  const geometry = new THREE.ExtrudeGeometry(outline, { depth: boardThickness, bevelEnabled: false, curveSegments: 12 });
  const meshes = [geometry];
  for (const footprint of footprints) {
    const height = footprint.type?.startsWith('usb_') ? (['usb_a', 'usb_a_3', 'usb_b', 'usb_b_3'].includes(footprint.type) ? 11 : 3.5)
      : footprint.type === 'dc_motor' ? 16 : footprint.type === 'pushbutton' ? 5 : 3;
    const indexed = new THREE.BoxGeometry(footprint.width, footprint.height, height);
    const keepout = indexed.toNonIndexed();
    indexed.dispose();
    keepout.rotateZ(THREE.MathUtils.degToRad(footprint.rotation));
    keepout.translate(footprint.x, footprint.y, boardThickness + height / 2);
    meshes.push(keepout);
  }
  // Engineering references use the same normalized Y-up mesh convention as imported models.
  const bounds = new THREE.Box3();
  for (const mesh of meshes) {
    mesh.rotateX(-Math.PI / 2);
    mesh.computeBoundingBox();
    bounds.union(mesh.boundingBox);
  }
  const center = bounds.getCenter(new THREE.Vector3()), size = bounds.getSize(new THREE.Vector3());
  const vertices = [];
  const vertex = new THREE.Vector3();
  for (const mesh of meshes) {
    const positions = mesh.getAttribute('position');
    for (let index = 0; index < positions.count; index += 1) {
      vertex.fromBufferAttribute(positions, index).sub(center).divide(size);
      vertices.push(vertex.x, vertex.y, vertex.z);
    }
    mesh.dispose();
  }
  return { name: 'PCB reference', kind: 'pcb', size: size.toArray(), mesh: vertices,
    position: [center.x, -center.z, center.y], rotation: [0, 0, 0] };
}
