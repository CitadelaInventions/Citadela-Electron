import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { surfaceMaterial } from './surfaceMaterials.js';

const spindleOffset = 112;
const gantryY = 153;
const zGuideY = 130;
const frontY = -54;
const rearY = 248;
const sideX = [-30, 330];
const bedSlots = [22.5, 67.5, 112.5, 157.5];

export function cncYPresentation(workY, originY, anchored) {
  const relative = workY - originY - spindleOffset;
  return { frame: anchored ? relative : 0, stock: anchored ? 0 : -relative };
}

export function createCnc3018() {
  const root = new THREE.Group();
  root.name = 'Genmitsu 3018-PRO reference model';
  const base = new THREE.Group(), table = new THREE.Group(), carriage = new THREE.Group(), spindle = new THREE.Group();
  base.name = 'Frame'; table.name = 'Y worktable'; carriage.name = 'X carriage'; spindle.name = 'Z spindle';
  root.add(base, table);
  base.add(carriage);
  carriage.add(spindle);
  const materials = {
    rail: surfaceMaterial('brushed-6', '#707477'),
    bed: surfaceMaterial('brushed-3'),
    steel: surfaceMaterial('turned-8'),
    polymer: surfaceMaterial('plastic-5', '#adaba8'),
    motor: surfaceMaterial('powder-7', '#6d7172'),
    rubber: surfaceMaterial('rubber-1'),
    brass: surfaceMaterial('brushed-4'),
    copper: surfaceMaterial('brushed-5'),
    board: surfaceMaterial('plastic-7', '#47865d'),
    red: new THREE.MeshStandardMaterial({ color: '#a13429', roughness: .85 }),
    slot: new THREE.MeshStandardMaterial({ color: '#161d1f', roughness: .9 }),
    connector: new THREE.MeshStandardMaterial({ color: '#dfddd3', roughness: .8 }),
  };
  for (const [material, color] of [[materials.bed, '#aeb8bf'], [materials.steel, '#c2c9cc'], [materials.rail, '#33393e']]) {
    material.roughnessMap = material.map;
    material.map = null;
    material.color.set(color);
    material.roughness = .56;
  }
  materials.bed.metalness = .42;
  materials.steel.metalness = .57;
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
  function extrusion(parent, name, material, outline, length, axis, x, y, z, holes = [], bevel = 0) {
    const shape = new THREE.Shape(outline.map(([u, v]) => new THREE.Vector2(u, v)));
    shape.closePath();
    for (const [u, v, radius] of holes) {
      const path = new THREE.Path();
      path.absarc(u, v, radius, 0, Math.PI * 2, true);
      shape.holes.push(path);
    }
    const section = new THREE.ExtrudeGeometry(shape, { depth: length, bevelEnabled: bevel > 0,
      bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2, curveSegments: 14 });
    const uv = section.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / 80, uv.getY(i) / 80);
    section.translate(0, 0, -length / 2);
    if (axis === 'x') section.applyMatrix4(new THREE.Matrix4().makeBasis(
      new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(1, 0, 0)));
    if (axis === 'y') section.rotateX(-Math.PI / 2);
    const object = mesh(parent, section, material, x, y, z);
    object.name = name;
    return object;
  }

  function beam(axis, length, x, y, z) {
    const side = [[-9.5, -10], [-3, -10], [-3, -8], [-5.7, -8], [-4.6, -5.3],
      [4.6, -5.3], [5.7, -8], [3, -8], [3, -10], [9.5, -10]];
    const outline = [...side, ...side.map(([u, v]) => [-v, u]),
      ...side.map(([u, v]) => [-u, -v]), ...side.map(([u, v]) => [v, -u])];
    return extrusion(base, '2020 aluminum extrusion', materials.rail, outline, length, axis, x, y, z, [[0, 0, 2.1]]);
  }

  function screw(parent, x, y, z, axis = 'z', radius = 2.6, direction = 1) {
    cylinder(parent, materials.steel, radius, 1.8, x, y, z, axis);
    const displacement = axis === 'z' ? [0, 0, 1] : axis === 'x' ? [1, 0, 0] : [0, 1, 0];
    cylinder(parent, materials.slot, radius * .44, .35, x + direction * displacement[0],
      y + direction * displacement[1], z + direction * displacement[2], axis, 6);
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
      if (axis === 'x') return [point[0] + l, point[1] + a, point[2] + b];
      if (axis === 'y') return [point[0] + a, point[1] + l, point[2] + b];
      return [point[0] + a, point[1] + b, point[2] + l];
    });
    cable(parent, materials.slot, turns, .56);
    if (axis === 'z') screw(parent, point[0], point[1] - 9.4, point[2] + 9, 'y', 2.25, -1);
    else screw(parent, point[0] + (axis === 'x' ? 9 : 0), point[1] + (axis === 'y' ? 9 : 0), point[2] + 9.4, 'z', 2.25);
  }

  function motor(parent, x, y, z, axis) {
    const group = new THREE.Group();
    group.position.set(x, y, z);
    group.name = axis.toUpperCase() + ' stepper motor';
    if (axis === 'x') group.rotation.y = -Math.PI / 2;
    if (axis === 'y') group.rotation.x = Math.PI / 2;
    if (axis === 'z') group.rotation.x = Math.PI;
    parent.add(group);
    box(group, materials.motor, 42, 42, 27, 0, 0, 0);
    for (const side of [-1, 1]) box(group, materials.bed, 42, 42, 4.2, 0, 0, side * 15);
    for (let n = -10; n <= 10; n += 4) {
      box(group, materials.slot, .5, 37, 1, 21.3, 0, n);
      box(group, materials.slot, 37, .5, 1, 0, 21.3, n);
    }
    cylinder(group, materials.rail, 12, 3, 0, 0, 17.5);
    cylinder(group, materials.steel, 3, 15, 0, 0, 25);
    for (const a of [-15.5, 15.5]) for (const b of [-15.5, 15.5]) screw(group, a, b, 17, 'z', 2.5);
    box(group, materials.rubber, 12, 4, 5, 12, 21, -11);
  }

  // The PRO frame uses Bakelite end plates and uprights around slotted 2020 beams.
  // Local coordinates are millimeters, with usable stock spanning X 0–300 and Y 0–180.
  for (const x of sideX) {
    beam('y', rearY - frontY - 12, x, (frontY + rearY) / 2, -37);
    extrusion(base, 'Bakelite gantry upright', materials.polymer,
      [[111, -46], [180, -46], [189, -37], [189, 105], [181, 115], [141, 115], [134, 108],
        [134, 64], [124, 26], [111, 2]],
      11, 'x', x, 0, 0, [[gantryY, 47, 5], [gantryY, 92, 5], [gantryY, 69.5, 4.3]], .7);
    for (const [y, z] of [[121, -35], [173, -35], [174, 24], [174, 102]]) {
      const outward = x < 0 ? -1 : 1;
      screw(base, x + 6.6 * outward, y, z, 'x', 2.8, outward);
    }
    for (const y of [frontY + 9, rearY - 9]) {
      box(base, materials.rubber, 22, 23, 5, x, y, -51);
      screw(base, x, y, -25.6);
    }
  }

  for (const y of [frontY, rearY]) {
    const outward = y === frontY ? -1 : 1;
    extrusion(base, y === frontY ? 'Front Bakelite end plate' : 'Rear Bakelite end plate', materials.polymer,
      [[-42, 46], [342, 46], [346, 42], [346, 13], [341, 8], [-41, 8], [-46, 13], [-46, 42]],
      11.6, 'y', 0, y, 0, [[62, 24, 5], [238, 24, 5], [150, 25, 4.3]], .55);
    for (const x of [...sideX, 62, 238]) {
      screw(base, x, y + 6.7 * outward, x < 0 || x > 300 ? -37 : -13, 'y', 2.7, outward);
    }
  }
  for (const x of [62, 238]) {
    cylinder(base, materials.steel, 5, rearY - frontY + 8, x, (frontY + rearY) / 2, -24, 'y');
    for (const y of [57, 123]) {
      box(table, materials.polymer, 26, 30, 20, x, y, -23.8);
      bearing(table, [x, y, -24], 'y');
      for (const face of [-1, 1]) sleeve(table, materials.steel, [x, y + 15.4 * face, -24], 1, 5.1, 8, 'y');
      for (const offset of [-9, 9]) screw(table, x + offset, y, -12.7);
    }
  }
  drive(base, 150, 105, -25, 'y', 326);
  sleeve(base, materials.steel, [150, frontY - 6, -25], 2.2, 3.35, 7.6, 'y');
  coupling(base, [150, 263, -25], 'y');
  motor(base, 150, 288, -25, 'y');
  for (const x of [134.5, 165.5]) for (const z of [-40.5, -9.5]) {
    cylinder(base, materials.steel, 3, 17, x, 263, z, 'y');
  }
  antiBacklash(table, 150, 91, -25, 'y');
  box(table, materials.polymer, 22, 12, 14, 150, 91, -19.2);

  const bedProfile = [[0, -13], [0, -2.1], [1.2, -.95]];
  for (const y of bedSlots) {
    bedProfile.push([y - 3.1, -.95], [y - 3.1, -3.4], [y - 5.9, -3.4],
      [y - 5.9, -7.5], [y + 5.9, -7.5], [y + 5.9, -3.4], [y + 3.1, -3.4], [y + 3.1, -.95]);
  }
  bedProfile.push([178.8, -.95], [180, -2.1], [180, -13]);
  extrusion(table, 'Four-slot aluminum worktable', materials.bed, bedProfile, 300, 'x', 150, 0, 0);
  for (const y of bedSlots) box(table, materials.rail, 300, 11.72, .12, 150, y, -7.41);

  for (const z of [24, 102]) beam('x', 347.6, 150, 174, z);
  for (const z of [47, 92]) {
    cylinder(base, materials.steel, 5, 373, 150, gantryY, z, 'x');
    bearing(carriage, [0, gantryY, z], 'x');
    for (const x of [-21, 21]) sleeve(carriage, materials.steel, [x, gantryY, z], 1.4, 5.05, 7.6, 'x');
  }
  drive(base, 162, gantryY, 69.5, 'x', 383);
  sleeve(base, materials.steel, [-37, gantryY, 69.5], 2, 3.35, 7.3, 'x');
  coupling(base, [345, gantryY, 69.5], 'x');
  motor(base, 370, gantryY, 69.5, 'x');
  for (const y of [gantryY - 15.5, gantryY + 15.5]) for (const z of [54, 85]) {
    cylinder(base, materials.steel, 3, 12, 342, y, z, 'x');
  }
  antiBacklash(carriage, 0, gantryY, 69.5, 'x');

  const carriageOutline = [[-34, -42], [34, -42], [38, -35], [38, 31], [29, 39], [-29, 39], [-38, 31], [-38, -35]];
  extrusion(carriage, 'Molded X/Z carrier', materials.polymer, carriageOutline, 10, 'y', 0, 146, 77, [], 1.2);
  for (const z of [47, 92]) {
    box(carriage, materials.polymer, 41, 17, 18, 0, 152, z);
  }
  for (const z of [37, 132]) {
    box(carriage, materials.polymer, 70, 29, 8, 0, 137.5, z);
    for (const x of [-26, 26]) screw(carriage, x, zGuideY, z + 4.4, 'z', 2.45);
  }
  for (const x of [-26, 26]) cylinder(carriage, materials.steel, 4, 95, x, zGuideY, 84.5);
  drive(carriage, 0, zGuideY, 85, 'z', 98);
  coupling(carriage, [0, zGuideY, 137], 'z');
  motor(carriage, 0, zGuideY, 161, 'z');
  for (const x of [-15.5, 15.5]) for (const y of [zGuideY - 15.5, zGuideY + 15.5]) {
    cylinder(carriage, materials.steel, 2.7, 9, x, y, 140);
  }

  const guideOffset = zGuideY - spindleOffset;
  box(spindle, materials.polymer, 65, 16, 29, 0, guideOffset - 4, 60);
  antiBacklash(spindle, 0, guideOffset, 60, 'z');
  for (const x of [-26, 26]) bearing(spindle, [x, guideOffset, 60], 'z');
  for (const x of [-20, 20]) {
    box(spindle, materials.polymer, 12, 21, 15, x, 6, 51);
    screw(spindle, x, -12, 55, 'y', 2.5, -1);
  }
  sleeve(spindle, materials.polymer, [0, 0, 48], 16, 21, 25);
  box(spindle, materials.polymer, 16, 14, 16, 23, -10, 48);
  for (const y of [-12, -3]) screw(spindle, 31.7, y, 48, 'x', 2.7);
  cylinder(spindle, materials.steel, 21, 58, 0, 0, 65, 'z', 40).name = '775 spindle motor';
  cylinder(spindle, materials.polymer, 20.25, 7, 0, 0, 96);
  cylinder(spindle, materials.bed, 19.3, 3, 0, 0, 35);
  for (let n = 0; n < 8; n++) {
    const angle = n * Math.PI / 4;
    const vent = box(spindle, materials.slot, 7, .85, 3.25, Math.sin(angle) * 20.5, Math.cos(angle) * 20.5, 90.5);
    vent.rotation.z = -angle;
    const capVent = box(spindle, materials.slot, .95, 4.4, .45, Math.cos(angle) * 16.3, Math.sin(angle) * 16.3, 99.65);
    capVent.rotation.z = angle + Math.PI / 2;
  }
  cylinder(spindle, materials.motor, 9, 12, 0, 0, 26);
  cylinder(spindle, materials.steel, 9.4, 9, 0, 0, 15.5, 'z', 6, 9.4);
  cylinder(spindle, materials.bed, 8.15, 2, 0, 0, 10, 'z', 26, 8.8);
  sleeve(spindle, materials.slot, [0, 0, 8.9], 1, 1.56, 6);
  cylinder(spindle, materials.steel, 1.58, 7, 0, 0, 6.3, 'z', 18);
  cylinder(spindle, materials.steel, .13, 3, 0, 0, 1.5, 'z', 14, 1.58);
  const cutterTip = new THREE.Object3D();
  cutterTip.name = 'Cutter tip';
  spindle.add(cutterTip);
  cable(spindle, materials.red, [[7, 8, 98], [10, 10, 110], [17, 17, 107], [24, 27, 86]], 1);
  cable(spindle, materials.rubber, [[-7, 8, 98], [-6, 11, 109], [9, 19, 110], [24, 27, 86]], 1);

  const controller = new THREE.Group();
  controller.name = 'Rear control enclosure';
  controller.position.set(231, 189, 75);
  base.add(controller);
  box(controller, materials.polymer, 110, 26, 65, 0, 0, 0);
  box(controller, materials.board, 103, 1.5, 59, 0, 8, 0);
  box(controller, materials.motor, 108, 2.5, 63, 0, 14.2, 0);
  for (const x of [-48, 48]) for (const z of [-26, 26]) screw(controller, x, 16.3, z, 'y');
  for (const x of [-48, -39, -30, -21, -12, -3, 6, 15, 24, 33, 42]) {
    box(controller, materials.slot, 3, .7, 9, x, 15.8, -18);
  }
  sleeve(controller, materials.slot, [18, 16.1, 10], 1.4, 13.5, 16.6, 'y');
  cylinder(controller, materials.slot, 13.4, 1, 18, 15.8, 10, 'y');
  cylinder(controller, materials.rail, 5, 2.1, 18, 16.2, 10, 'y');
  for (let n = -2; n <= 2; n++) box(controller, materials.polymer, 1.3, 1.2, 24, 18 + n * 4.7, 17, 10);
  box(controller, materials.bed, 13, 3.5, 10, -37, 16, 11);
  box(controller, materials.slot, 9, .8, 6, -37, 18, 11);
  for (const x of [-38, -19, 0, 19, 38]) box(controller, materials.connector, 10, 11, 5, x, 5, 33);

  cable(base, materials.rubber, [[193, 194, 110], [210, 192, 119], [304, 183, 116], [339, 171, 106], [378, 164, 87]], 1.9);
  cable(base, materials.rubber, [[231, 194, 110], [229, 194, 121], [197, 194, 120],
    [169, 196, 101], [152, 229, 33], [148, 255, -2], [148, 298, -5]], 1.8);
  for (const x of [250, 300]) box(base, materials.polymer, 2, 9, 8, x, 182, 112);
  // Flexible service leads follow the carriage without pulling the frame or spindle off their guides.
  const loom = new THREE.Group();
  base.add(loom);
  for (const assembly of [base, table, carriage, spindle]) {
    const groups = new Map();
    for (const child of assembly.children) {
      if (!child.isMesh || Array.isArray(child.material)) continue;
      const batch = groups.get(child.material) ?? [];
      batch.push(child);
      groups.set(child.material, batch);
    }
    for (const [material, batch] of groups) {
      if (batch.length < 2) continue;
      const shapes = batch.map((child) => {
        child.updateMatrix();
        const shape = child.geometry.index ? child.geometry.toNonIndexed() : child.geometry.clone();
        return shape.applyMatrix4(child.matrix);
      });
      const merged = mergeGeometries(shapes);
      for (const shape of shapes) shape.dispose();
      if (!merged) continue;
      for (const child of batch) {
        child.removeFromParent();
        geometry.delete(child.geometry);
        child.geometry.dispose();
      }
      mesh(assembly, merged, material, 0, 0, 0);
    }
  }
  let loomX = Infinity, loomZ = Infinity;
  function updateLoom() {
    const x = carriage.position.x, z = spindle.position.z;
    if (Math.abs(x - loomX) < 4 && Math.abs(z - loomZ) < 3) return;
    loomX = x; loomZ = z;
    while (loom.children.length) {
      const lead = loom.children[0];
      lead.removeFromParent();
      geometry.delete(lead.geometry);
      lead.geometry.dispose();
    }
    cable(loom, materials.rubber, [[193, 194, 110], [197, 186, 128], [(193 + x) / 2, 183, 152],
      [x + 25, 171, 174], [x + 10, 144, 176]], 2.1);
    cable(loom, materials.rubber, [[x + 25, 171, 174], [x + 32, 151, 155],
      [x + 34, 144, 109 + z * .5], [x + 24, spindleOffset + 27, 86 + z]], 1.7);
  }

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
    stock.name = 'Program stock';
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
    carriage.position.x = THREE.MathUtils.clamp(x, -9, 309);
    spindle.position.set(0, spindleOffset, THREE.MathUtils.clamp(z, -12, 59));
    updateLoom();
    return position.stock;
  }
  place(null, null, 0);
  setTip({ x: 150, y: 90, z: 6 });
  return { root, frame: base, place, setStock, setTip,
    dispose() {
      for (const item of geometry) item.dispose();
      for (const material of [...Object.values(materials), ...extraMaterials]) material.dispose();
    },
  };
}
