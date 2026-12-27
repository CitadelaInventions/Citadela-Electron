import * as THREE from 'three';
import { surfaceMaterial } from './surfaceMaterials.js';

const spindleOffset = 112;

export function cncYPresentation(workY, originY, anchored) {
  const relative = workY - originY - spindleOffset;
  return { frame: anchored ? relative : 0, stock: anchored ? 0 : -relative };
}

export function createCnc3018() {
  const root = new THREE.Group();
  root.name = 'Genmitsu 3018-PRO reference model';
  const base = new THREE.Group(), table = new THREE.Group(), carriage = new THREE.Group(), spindle = new THREE.Group();
  root.add(base, table);
  base.add(carriage);
  carriage.add(spindle);
  const materials = {
    rail: surfaceMaterial('brushed-1', '#6f7780', 2),
    bed: surfaceMaterial('brushed-3', '#d2d7d9', 2),
    steel: surfaceMaterial('turned-1', '#c4cbd0'),
    polymer: surfaceMaterial('plastic-5', '#849099'),
    motor: surfaceMaterial('powder-7', '#acb1b8'),
    rubber: surfaceMaterial('rubber-1'),
    brass: surfaceMaterial('brushed-4'),
    copper: surfaceMaterial('brushed-5'),
    board: surfaceMaterial('plastic-7', '#47865d'),
    blue: new THREE.MeshStandardMaterial({ color: '#23748e', roughness: .55 }),
    red: new THREE.MeshStandardMaterial({ color: '#a94b40', roughness: .85 }),
    slot: new THREE.MeshStandardMaterial({ color: '#2c373e', roughness: .9 }),
    sticker: new THREE.MeshStandardMaterial({ color: '#deddd1', roughness: .8 }),
  };
  const geometry = new Set(), extraMaterials = new Set();
  function mesh(parent, shape, material, x, y, z) {
    geometry.add(shape);
    const object = new THREE.Mesh(shape, material);
    object.position.set(x, y, z);
    parent.add(object);
    return object;
  }
  const box = (parent, material, width, depth, height, x, y, z) =>
    mesh(parent, new THREE.BoxGeometry(width, depth, height), material, x, y, z);
  function cylinder(parent, material, radius, length, x, y, z, axis = 'z', sides = 26, end = radius) {
    const object = mesh(parent, new THREE.CylinderGeometry(end, radius, length, sides), material, x, y, z);
    if (axis === 'z') object.rotation.x = Math.PI / 2;
    if (axis === 'x') object.rotation.z = Math.PI / 2;
    return object;
  }
  function cable(parent, material, points, radius = 1.4) {
    return mesh(parent, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map((point) => new THREE.Vector3(...point))),
      Math.max(12, points.length * 5), radius, 6, false), material, 0, 0, 0);
  }
  function beam(axis, length, x, y, z, profile = 20) {
    const across = profile / 2;
    const run = (material, w, h, offset, rise) => axis === 'x'
      ? box(base, material, length, w, h, x, y + offset, z + rise)
      : box(base, material, w, length, h, x + offset, y, z + rise);
    run(materials.rail, profile, profile, 0, 0);
    run(materials.slot, 4.7, .45, 0, across + .06);
    for (const sign of [-1, 1]) {
      run(materials.bed, 2.3, .46, sign * (across - 1.6), across + .09);
      run(materials.slot, .45, 4, sign * (across + .05), 1);
    }
  }

  function screw(parent, x, y, z, axis = 'z', radius = 2.6) {
    cylinder(parent, materials.steel, radius, 1.8, x, y, z, axis);
    const displacement = axis === 'z' ? [0, 0, 1] : axis === 'x' ? [1, 0, 0] : [0, 1, 0];
    cylinder(parent, materials.slot, radius * .44, .35, x + displacement[0], y + displacement[1], z + displacement[2], axis, 6);
  }

  function drive(parent, x, y, z, axis, length) {
    cylinder(parent, materials.steel, 3.2, length, x, y, z, axis);
    const turns = Math.ceil(length / 3.1), vertices = [];
    for (let i = 0; i <= turns * 10; i++) {
      const t = i / 10 * Math.PI * 2, along = length * (i / (turns * 10) - .5),
        a = Math.cos(t) * 3.35, b = Math.sin(t) * 3.35;
      vertices.push(new THREE.Vector3(...(axis === 'x' ? [x + along, y + a, z + b] : axis === 'y' ?
        [x + a, y + along, z + b] : [x + a, y + b, z + along])));
    }
    const wire = new THREE.BufferGeometry().setFromPoints(vertices);
    geometry.add(wire);
    const material = new THREE.LineBasicMaterial({ color: '#444c51' });
    extraMaterials.add(material);
    parent.add(new THREE.Line(wire, material));
  }

  function sleeve(parent, material, center, length, inner, outer, axis = 'z') {
    const ring = new THREE.Shape();
    ring.absarc(0, 0, outer, 0, Math.PI * 2, false);
    const bore = new THREE.Path();
    bore.absarc(0, 0, inner, 0, Math.PI * 2, true);
    ring.holes.push(bore);
    const geometry = new THREE.ExtrudeGeometry(ring, { depth: length, bevelEnabled: false, curveSegments: 22 });
    geometry.translate(0, 0, -length / 2);
    if (axis === 'x') geometry.rotateY(Math.PI / 2);
    if (axis === 'y') geometry.rotateX(-Math.PI / 2);
    return mesh(parent, geometry, material, ...center);
  }

  function antiBacklash(parent, x, y, z, axis) {
    const at = (length) => axis === 'y' ? [x, y + length, z] : axis === 'x' ? [x + length, y, z] : [x, y, z + length];
    sleeve(parent, materials.brass, at(-7), 5, 3.35, 7.3, axis);
    sleeve(parent, materials.brass, at(7), 4, 3.35, 6.2, axis);
    for (const distance of [-11, 10]) sleeve(parent, materials.rail, at(distance), 2.2, 3.35, 8.4, axis);
    const spiral = Array.from({ length: 60 }, (_, i) => {
      const t = i / 59, point = at(-5.1 + t * 10);
      const a = Math.cos(t * Math.PI * 8) * 5.2, b = Math.sin(t * Math.PI * 8) * 5.2;
      if (axis !== 'x') point[0] += a; else point[1] += a;
      if (axis === 'z') point[1] += b; else point[2] += b;
      return point;
    });
    cable(parent, materials.steel, spiral, .58);
  }

  function bearing(parent, point, axis) {
    sleeve(parent, materials.steel, point, 22, 4.8, 8.7, axis);
    for (const direction of [-1, 1]) {
      const cap = [...point]; cap[axis === 'x' ? 0 : axis === 'y' ? 1 : 2] += 10.8 * direction;
      sleeve(parent, materials.rubber, cap, 1.5, 4.7, 7.8, axis);
    }
  }

  function coupling(parent, point, axis) {
    sleeve(parent, materials.bed, point, 24, 3.05, 9.4, axis);
    const turns = Array.from({ length: 61 }, (_, i) => {
      const t = i / 60, a = Math.cos(t * Math.PI * 9) * 9.5, b = Math.sin(t * Math.PI * 9) * 9.5, l = (t - .5) * 13;
      return axis === 'x' ? [point[0] + l, point[1] + a, point[2] + b] : [point[0] + a, point[1] + l, point[2] + b];
    });
    cable(parent, materials.slot, turns, .56);
    screw(parent, point[0] + (axis === 'x' ? 9 : 0), point[1] + (axis === 'y' ? 9 : 0), point[2] + 9.4, 'z', 2.25);
  }

  function motor(parent, x, y, z, axis) {
    const group = new THREE.Group();
    group.position.set(x, y, z);
    if (axis === 'x') group.rotation.y = Math.PI / 2;
    if (axis === 'y') group.rotation.x = -Math.PI / 2;
    parent.add(group);
    box(group, materials.motor, 42, 42, 27, 0, 0, 0);
    for (const side of [-1, 1]) box(group, materials.rail, 43, 43, 4.2, 0, 0, side * 15);
    for (let n = -10; n <= 10; n += 4) {
      box(group, materials.slot, .5, 37, 1, 21.3, 0, n);
      box(group, materials.slot, 37, .5, 1, 0, 21.3, n);
    }
    cylinder(group, materials.rail, 12, 3, 0, 0, 17.5);
    cylinder(group, materials.steel, 3, 15, 0, 0, 25);
    for (const a of [-15.5, 15.5]) for (const b of [-15.5, 15.5]) screw(group, a, b, 17, 'z', 2.5);
    box(group, materials.rubber, 12, 4, 5, 12, 21, -11);
  }

  for (const x of [-25, 325]) {
    beam('y', 314, x, 90, -43);
    for (const y of [-54, 234]) {
      box(base, materials.polymer, 22, 23, 5, x, y, -56);
      box(base, materials.rubber, 29, 27, 4, x, y, -60);
      screw(base, x, y, -31);
    }
    beam('y', 61, x, 170, 41, 20);
    box(base, materials.rail, 22, 28, 158, x, 163, 19);
    box(base, materials.polymer, 27, 65, 92, x, 154, 38);
    box(base, materials.brass, 1.4, 50, 37, x + (x < 0 ? -14 : 14), 152, 64);
    for (const y of [134, 174]) for (const z of [8, 57, 78]) screw(base, x, y, z, 'x');
  }
  for (const y of [-62, 242]) beam('x', 350, 150, y, -43);
  for (const x of [72, 228]) {
    cylinder(base, materials.steel, 4.8, 294, x, 90, -27, 'y');
    for (const y of [30, 150]) {
      box(table, materials.polymer, 32, 38, 17, x, y, -23);
      box(table, materials.rail, 25, 36, 4, x, y, -15);
      bearing(table, [x, y, -27], 'y');
      for (const offset of [-11, 11]) for (const side of [-13, 13]) screw(table, x + offset, y + side, -12.3, 'z', 2.45);
    }
    for (const y of [-52, 232]) box(base, materials.polymer, 20, 17, 18, x, y, -27);
  }
  drive(base, 150, 90, -26, 'y', 295);
  coupling(base, [150, -53, -26], 'y');
  antiBacklash(table, 150, 91, -26, 'y');
  bearing(base, [150, 232, -26], 'y');
  for (const x of [30, 270]) {
    const bracket = box(base, materials.rail, 20, 20, 16, x, 232, -24);
    bracket.rotation.z = Math.PI / 4;
    screw(base, x, 232, -15, 'z', 2.5);
  }
  motor(base, 150, -79, -26, 'y');
  for (const z of [63, 107]) cylinder(base, materials.steel, 5, 346, 150, 154, z, 'x');
  drive(base, 150, 154, 85, 'x', 348);
  motor(base, -49, 154, 85, 'x');
  coupling(base, [-20, 154, 85], 'x');
  antiBacklash(carriage, 0, 154, 85, 'x');
  for (const z of [63, 107]) bearing(carriage, [0, 154, z], 'x');

  box(table, materials.bed, 300, 180, 11, 150, 90, -9.5);
  for (let x = 7; x < 298; x += 16) {
    box(table, materials.slot, 5.2, 178.5, .5, x, 90, -3.84);
    box(table, materials.steel, .8, 180, .6, x - 3.6, 90, -3.77);
    box(table, materials.steel, .8, 180, .6, x + 3.6, 90, -3.77);
    box(table, materials.slot, 6.7, .45, 4.2, x, .1, -8);
    box(table, materials.slot, 6.7, .45, 4.2, x, 179.9, -8);
  }
  for (const x of [18, 281]) for (const y of [13, 167]) {
    box(table, materials.bed, 22, 9, 3, x, y, -1.7);
    box(table, materials.slot, 11, 3, .5, x, y, -.12);
    screw(table, x, y, 1.1, 'z', 3.1);
  }

  box(carriage, materials.polymer, 77, 32, 90, 0, 150, 82);
  box(carriage, materials.rail, 65, 4, 78, 0, 131, 79);
  for (const x of [-25, 25]) {
    cylinder(carriage, materials.steel, 4.1, 96, x, 130, 77);
    for (const z of [34, 120]) screw(carriage, x, 135, z, 'y');
  }
  drive(carriage, 0, 130, 80, 'z', 89);
  motor(carriage, 0, 138, 139, 'z');
  box(spindle, materials.polymer, 62, 18, 46, 0, 18, 61);
  antiBacklash(spindle, 0, 18, 65, 'z');
  for (const x of [-25, 25]) bearing(spindle, [x, 18, 65], 'z');
  box(spindle, materials.polymer, 54, 54, 13, 0, 0, 45);
  cylinder(spindle, materials.steel, 21, 64, 0, 0, 64);
  cylinder(spindle, materials.motor, 21.3, 8, 0, 0, 97);
  cylinder(spindle, materials.rail, 18, 6, 0, 0, 31);
  for (let n = 0; n < 12; n++) {
    const angle = n * Math.PI / 6;
    const vent = box(spindle, materials.slot, 7, .62, 3, Math.sin(angle) * 20.25, Math.cos(angle) * 20.25, 93);
    vent.rotation.z = -angle;
  }
  cylinder(spindle, materials.steel, 8, 10, 0, 0, 23);
  cylinder(spindle, materials.rail, 9.4, 11, 0, 0, 15, 'z', 6, 8.5);
  sleeve(spindle, materials.slot, [0, 0, 10.3], 1.15, 1.85, 6.8);
  for (let i = 0; i < 10; i++) {
    const angle = i * Math.PI / 5;
    const fin = box(spindle, materials.rail, .85, 4.3, 1.1, Math.cos(angle) * 16.3, Math.sin(angle) * 16.3, 102);
    fin.rotation.z = angle + Math.PI / 2;
  }
  for (const y of [-12, 12]) screw(spindle, -26.6, y, 44.7, 'x', 2.9);
  cylinder(spindle, materials.steel, 1.6, 10, 0, 0, 6, 'z', 14, 1.6);
  cylinder(spindle, materials.steel, .18, 3, 0, 0, 1.5, 'z', 12, 1.2);
  for (const x of [-24, 24]) screw(spindle, x, -12, 48, 'y');

  const controller = new THREE.Group();
  controller.position.set(246, 232, 10);
  base.add(controller);
  box(controller, materials.polymer, 102, 24, 64, 0, 0, 0);
  box(controller, materials.board, 94, 1.8, 55, 0, -13.1, 0);
  box(controller, materials.sticker, 39, .5, 12, -14, -14.2, 15);
  for (let x = -34; x <= 34; x += 17) {
    box(controller, materials.steel, 13, 10, 16, x, -17, -13);
    for (let j = -4; j <= 4; j += 2) box(controller, materials.slot, .85, 10.3, 16, x + j, -17, -13);
  }
  for (const x of [-44, 44]) for (const z of [-25, 25]) screw(controller, x, -14.1, z, 'y');
  for (let n = 0; n < 3; n++) box(controller, n === 0 ? materials.red : materials.blue, 4, 3, 4, 26 + n * 6, -14, 16);
  for (const x of [216, 234, 252, 270]) {
    box(base, materials.brass, 10, 4, 5, x, 219, 40);
    for (let i = 0; i < 3; i++) cylinder(base, materials.steel, .55, 3.9, x - 3 + i * 2.8, 216, 41, 'y', 10);
  }
  cable(base, materials.rubber, [[282, 244, 3], [275, 253, -31], [134, 251, -34], [2, 235, -29], [-34, 180, -20], [-52, 167, 66]], 2.2);
  cable(base, materials.red, [[286, 248, 6], [280, 261, -12], [185, 251, -13], [54, 248, -10], [-31, 232, 21], [-42, 165, 70]], 1);
  cable(spindle, materials.red, [[5, 7, 100], [10, 12, 107], [18, 24, 106], [24, 29, 89]], 1.35);
  cable(spindle, materials.rubber, [[-7, 7, 100], [-5, 14, 111], [15, 29, 114], [27, 32, 91]], 1.8);

  let stock, offset = { x: 0, y: 0, z: 0 };
  function setStock(outline, surface, bounds) {
    if (stock) {
      table.remove(stock);
      geometry.delete(stock.geometry);
      stock.geometry.dispose();
      stock = null;
    }
    const part = outline?.length > 2 ? outline : [];
    if (!part.length || !bounds || bounds.isEmpty()) return;
    const shape = new THREE.Shape(part.map(({ x, y }) => new THREE.Vector2(x - offset.x, y - offset.y)));
    shape.closePath();
    const board = new THREE.ExtrudeGeometry(shape, { depth: .8, bevelEnabled: false, curveSegments: 1 });
    stock = mesh(table, board, [materials.copper, materials.board], 0, 0, surface - offset.z - .81);
  }
  function place(area, bounds, surface) {
    const x = area?.x.min ?? (bounds && (bounds.min.x < 0 || bounds.max.x > 300) ? bounds.getCenter(new THREE.Vector3()).x - 150 : 0);
    const y = area?.y.min ?? (bounds && (bounds.min.y < 0 || bounds.max.y > 180) ? bounds.getCenter(new THREE.Vector3()).y - 90 : 0);
    const dx = offset.x - x, dy = offset.y - y, dz = offset.z - surface;
    offset = { x, y, z: surface };
    root.position.set(x, y, surface);
    if (stock) stock.position.add(new THREE.Vector3(dx, dy, dz));
  }
  function setTip(point, anchored = true) {
    if (!point) return 0;
    const x = point.x - offset.x, z = point.z - offset.z;
    const position = cncYPresentation(point.y, offset.y, anchored);
    base.position.y = position.frame;
    table.position.y = position.stock;
    carriage.position.x = THREE.MathUtils.clamp(x, -35, 335);
    spindle.position.set(0, spindleOffset, THREE.MathUtils.clamp(z, -30, 90));
    return position.stock;
  }
  place(null, null, 0);
  setTip({ x: 150, y: 90, z: 6 });
  return { root, place, setStock, setTip,
    dispose() {
      for (const item of geometry) item.dispose();
      for (const material of [...Object.values(materials), ...extraMaterials]) material.dispose();
    },
  };
}
