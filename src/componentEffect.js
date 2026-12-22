import * as THREE from 'three';
import { getComponentDefinition } from './componentCatalog.js';
import { componentBehavior, componentEffectStrength } from './componentBehavior.js';

const arc = (radius, start = 0, sweep = 2 * Math.PI) =>
  Array.from({ length: 33 }, (_, index) => {
    const angle = start + sweep * index / 32;
    return [Math.cos(angle) * radius, Math.sin(angle) * radius, 0];
  });
const line = (x1, y1, x2, y2, z = 0) => [[x1, y1, z], [x2, y2, z]];
const arrow = (x, y, dx, dy) => [
  [x, y, 0], [x + dx, y + dy, 0],
  [x + dx * 0.63 - dy * 0.20, y + dy * 0.63 + dx * 0.20, 0],
  [x + dx, y + dy, 0],
  [x + dx * 0.63 + dy * 0.20, y + dy * 0.63 - dx * 0.20, 0],
];
const rectangle = (x, y, w, h) => [
  [x, y, 0], [x + w, y, 0], [x + w, y + h, 0], [x, y + h, 0], [x, y, 0],
];
const directions = [0, Math.PI / 2, Math.PI, 3 * Math.PI / 2];
const radialArrows = (start, length) => directions.map((angle) => arrow(
  Math.cos(angle) * start, Math.sin(angle) * start, Math.cos(angle) * length, Math.sin(angle) * length,
));

// These lines illustrate the mechanism. Carrier points use the separate
// current paths and never travel along the field, light or sound indicators.
const shapes = {
  source: (type) => [0xbe8529, type === 'acsource' || type === 'function_generator' || type === 'microphone'
    ? [Array.from({ length: 33 }, (_, i) => [(i - 16) / 37, Math.sin(i * Math.PI / 8) * 0.15, 0])]
    : type === 'isource' ? [arrow(-0.25, 0, 0.5, 0)] : [
      line(-0.08, 0.30, 0.08, 0.30), line(0, 0.22, 0, 0.38), line(-0.08, -0.30, 0.08, -0.30),
    ]],
  ground: () => [0x217577, [arrow(0.17, 0.32, 0, -0.42), line(-0.2, -0.2, 0.2, -0.2),
    line(-0.14, -0.29, 0.14, -0.29), line(-0.08, -0.38, 0.08, -0.38)]],
  heat: () => [0xc75a23, [-0.28, 0, 0.28].map((x) =>
    Array.from({ length: 16 }, (_, i) => [x + 0.035 * Math.sin(i * 0.63), 0.11 + i * 0.022, i * 0.012]))],
  electric: () => [0x2679a7, [-0.22, -0.11, 0, 0.11, 0.22].map((y) => arrow(-0.13, y, 0.26, 0))],
  magnetic: () => [0x2479bd, [arc(0.48), arc(0.58), arc(0.68)]],
  wiper: () => [0x167b78, [arrow(0, 0.42, 0, -0.39)]],
  junction: (type) => [0x265993, type === 'bridge_rectifier' ? [
    [-0.24, 0.20], [0.24, 0.20], [-0.24, -0.20], [0.24, -0.20],
  ].map(([x, y]) => rectangle(x - 0.10, y - 0.07, 0.20, 0.14))
    : [line(0, -0.19, 0, 0.19), arrow(-0.40, 0.22, 0.32, 0)]],
  emission: (type) => [0xc08712, type === 'laser_diode'
    ? [arrow(0.05, 0.08, 0.72, 0)] : radialArrows(0.29, 0.25)],
  optical: () => [0xb0801c, [-0.23, 0, 0.23].map((x) => arrow(x - 0.19, 0.57, 0.19, -0.39))],
  channel: () => [0xc06730, [arrow(0.28, 0.32, 0, -0.64), arrow(-0.41, 0, 0.33, 0)]],
  gate: () => [0x3278a4, [-0.18, 0, 0.18].map((y) => arrow(-0.26, y, 0.46, 0))],
  logic: () => [0x197e7e, [[[-0.41, -0.18, 0], [-0.20, -0.18, 0], [-0.20, 0.16, 0],
    [0.15, 0.16, 0], [0.15, -0.18, 0], [0.42, -0.18, 0]]]],
  contact: (type) => [0x147f7a, [type === 'spdt_switch' ? line(-0.38, 0, 0.38, 0)
    : line(-0.30, 0, 0.30, 0)]],
  relay: () => [0x267eb3, [0.17, 0.23, 0.31].map((radius) =>
    arc(radius).map(([x, y, z]) => [x - 0.25, y, z]))],
  sound: () => [0x8353a7, [arc(0.32), arc(0.48), arc(0.64)]],
  meter: () => [0x167c82, [arc(0.30, 0.24, Math.PI - 0.48), line(0, 0, 0.26, 0)]],
  sensor: (type) => [0x916135, type === 'strain_gauge' ? [arrow(-0.18, 0, -0.32, 0), arrow(0.18, 0, 0.32, 0)]
    : [line(-0.2, -0.21, -0.2, 0.26), line(0.2, -0.21, 0.2, 0.26), line(-0.2, 0, 0.2, 0)]],
  motor: () => [0x247ca4, [arc(0.42, 0.45, Math.PI * 1.65), arrow(0.42, -0.16, 0, 0.29)]],
  port: () => [0x167b78, [-.23, 0, .23].map((y) => line(-.30, y, -.12, y))],
  board: (type) => [0x187e73, type === 'arduino_uno' ? [rectangle(-1.06, -0.45, 2.12, 0.90)]
    : [rectangle(-0.33, -0.30, 0.66, 0.60)]],
};

export function createComponentEffect(component) {
  const { effect } = componentBehavior(component.type);
  const [color, strokes] = shapes[effect](component.type);
  const group = new THREE.Group();
  group.name = 'Selected component electrical behavior';
  group.position.z = 0.89;
  const material = new THREE.LineBasicMaterial({ color, transparent: true,
    depthTest: false, depthWrite: false, opacity: 0.8 });
  const lines = strokes.map((stroke) => {
    const geometry = new THREE.BufferGeometry().setFromPoints(stroke.map((p) => new THREE.Vector3(...p)));
    const guide = new THREE.Line(geometry, material);
    guide.renderOrder = 16;
    group.add(guide);
    return guide;
  });
  const logicPins = effect === 'logic' || effect === 'board' ? getComponentDefinition(component.type).pins
    .filter(({ id }) => effect === 'logic' || /^d\d+$/.test(id)) : [];
  const indicators = logicPins.map((pin) => {
    const geometry = new THREE.RingGeometry(0.09, 0.12, 20);
    const ring = new THREE.Mesh(geometry,
      new THREE.MeshBasicMaterial({ depthTest: false, depthWrite: false, side: THREE.DoubleSide }));
    ring.position.set(pin.x, pin.y, 0.015);
    ring.renderOrder = 17;
    group.add(ring);
    return { ring, id: pin.id };
  });

  function update(readout, analysis, modelTime) {
    const pinCurrent = analysis?.pinCurrents?.[`${component.id}:g`];
    const strength = componentEffectStrength(component, readout, pinCurrent);
    material.opacity = strength > 0 ? 0.45 + strength * 0.53 : 0.16;
    if (effect === 'electric' || effect === 'gate') {
      group.scale.x = readout?.voltage < 0 && effect === 'electric' ? -1 : 1;
    }
    if (effect === 'source' && ['vsource', 'battery', 'bench_supply'].includes(component.type)) {
      group.scale.y = readout?.voltage < 0 ? -1 : 1;
    }
    if (effect === 'wiper') group.position.x = 0.8 * ((readout?.position ?? component.params?.position ?? 0.5) - 0.5);
    if (effect === 'contact' && component.type === 'spdt_switch') {
      lines[0].position.y = readout?.toB ? -0.16 : 0.16;
      lines[0].rotation.z = readout?.toB ? -0.40 : 0.40;
    } else if (effect === 'contact') {
      group.visible = Boolean(readout?.closed);
    }
    if (effect === 'sound') {
      for (let index = 0; index < lines.length; index += 1) {
        const phase = (modelTime * 2.3 + index / lines.length) % 1;
        lines[index].scale.setScalar(1 + 0.32 * phase * strength);
      }
    }
    if (effect === 'meter') lines[1].rotation.z = 0.24 + 2.66 * strength;
    if (effect === 'motor') lines.forEach((guide) => {
      guide.rotation.z = -(readout?.angleRadians ?? (readout?.angleDegrees || 0) * Math.PI / 180);
    });
    if (effect === 'junction' && component.type === 'bridge_rectifier') {
      const positionsByBranch = [1, 3, 0, 2];
      const branches = analysis?.componentPaths?.[component.id] || [];
      lines.forEach((guide) => { guide.visible = false; });
      branches.forEach(({ currentA }, index) => {
        const guide = lines[positionsByBranch[index]];
        if (guide) guide.visible = currentA > 1e-7;
      });
    } else if (effect === 'junction' && lines.length > 1) {
      lines[1].visible = strength > 0.003;
      if (readout?.current < 0) {
        lines[1].scale.x = -1;
      } else lines[1].scale.x = 1;
    }
    const voltages = analysis?.state?.pinVoltages;
    for (const { ring, id } of indicators) {
      const voltage = voltages?.[`${component.id}:${id}`];
      const threshold = component.params?.thresholdVoltage ?? (component.params?.highVoltage ?? 5) / 2;
      const high = effect === 'board' ? readout?.powered && readout?.[`${id}High`]
        : id === 'out' && component.type !== 'opamp' ? readout?.logic : voltage >= threshold;
      ring.material.color.setHex(high ? 0x169968 : 0x52667a);
    }
  }

  function dispose() {
    group.removeFromParent();
    group.traverse((part) => {
      part.geometry?.dispose();
      if (part.material !== material) part.material?.dispose();
    });
    material.dispose();
  }
  return { group, update, dispose };
}
