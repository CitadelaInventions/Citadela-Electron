import * as THREE from 'three';
import { createComponent } from './componentCatalog.js';
import { electricalAssemblyAssets, mechanicalAssemblyAssets } from './assemblyAssets.js';
import { assemblyPartKey } from './assemblyModel.js';

export const assemblyDemoSketch = `const int motor = 9;
const int enable = 2;
const int statusLED = 7;

void setup() {
  pinMode(enable, INPUT_PULLUP);
  pinMode(motor, OUTPUT);
  pinMode(statusLED, OUTPUT);
}

void loop() {
  bool running = digitalRead(enable) == LOW;
  analogWrite(motor, running ? 215 : 0);
  digitalWrite(statusLED, running ? HIGH : LOW);
  delay(2);
}
`;

export function assemblyDemoCircuit() {
  const place = (type, x, y, id, params = {}) => {
    const part = createComponent(type, x, y, id);
    Object.assign(part.params, params);
    return part;
  };
  const components = [
    place('arduino_uno', -7.5, 1, 'Uno', { usbPower: true, outputResistance: 25 }),
    place('battery', -7.5, -4.1, 'Battery', { voltage: 9 }),
    place('dc_motor', -2, 0, 'Motor', { inertia: .00008, loadTorque: .001, viscousFriction: .00018 }),
    place('nmos', -4.4, -2.7, 'Driver', { onResistance: .12 }),
    place('diode', -2, -3.2, 'Flyback', { onResistance: .28 }),
    place('switch', -8.2, 4.9, 'Run switch', { closed: true }),
    place('led', -4.3, 4.9, 'Status', { color: '#46e0ad' }),
    place('resistor', -6, 4.9, 'R1', { resistance: 330 }),
    place('ground', -10, -2.7, 'Ground'),
  ];
  const wire = (componentId, pin, to, target, i) => ({ id: 'W' + i,
    from: { componentId, pin }, to: { componentId: to, pin: target } });
  const wires = [
    ['Uno', 'gnd', 'Ground', 'g'], ['Battery', 'n', 'Ground', 'g'], ['Driver', 's', 'Ground', 'g'],
    ['Battery', 'p', 'Motor', 'a'], ['Motor', 'b', 'Driver', 'd'], ['Uno', 'd9', 'Driver', 'g'],
    ['Flyback', 'a', 'Motor', 'b'], ['Flyback', 'b', 'Motor', 'a'],
    ['Uno', 'd2', 'Run switch', 'a'], ['Run switch', 'b', 'Ground', 'g'],
    ['Uno', 'd7', 'R1', 'a'], ['R1', 'b', 'Status', 'a'], ['Status', 'b', 'Ground', 'g'],
  ].map(([from, pin, to, target], index) => wire(from, pin, to, target, index));
  return { version: 1, title: 'Arduino gear drive', components, wires };
}

export const assemblyDemoGears = {
  gears: [
    { id: 'input', kind: 'spur', name: 'Input gear · 16T', x: 0, y: 0, teeth: 16, module: 2, width: 7, bore: 3, angle: 0, material: 'Steel' },
    { id: 'output', kind: 'spur', name: 'Output gear · 28T', x: 44, y: 0, teeth: 28, module: 2, width: 7, bore: 4, angle: Math.PI / 28, material: 'Aluminium' },
  ],
};

function demoMesh(ref, name, geometry, material, position, extra) {
  geometry.computeVertexNormals();
  return { source: 'demo', ref, name, key: assemblyPartKey('demo', ref), object: new THREE.Mesh(geometry, material),
    position, rotation: [0, 0, 0], ...extra };
}

export function assemblyDemoAssets() {
  const blade = new THREE.Shape();
  blade.moveTo(0, -2.8);
  blade.bezierCurveTo(10, -9, 25, -5, 32, 4);
  blade.bezierCurveTo(19, 9, 8, 7, 0, 3);
  blade.closePath();
  const impeller = demoMesh('impeller', 'Impeller', new THREE.CylinderGeometry(8, 8, 6, 32),
    new THREE.MeshStandardMaterial({ color: '#35a297', roughness: .36, metalness: .16 }), [0, 0, 0],
    { anchored: false, mass: .04, collider: 'box' });
  for (let i = 0; i < 4; i++) {
    const geometry = new THREE.ExtrudeGeometry(blade, { depth: 2, bevelEnabled: false, curveSegments: 10 }).rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geometry, impeller.object.material);
    mesh.rotation.y = Math.PI * i / 2;
    impeller.object.add(mesh);
  }
  const base = demoMesh('base', 'Aluminium base', new THREE.BoxGeometry(195, 4, 161),
    new THREE.MeshStandardMaterial({ color: '#8fa6ac', metalness: .48, roughness: .44 }),
    [-39, 2, -5], { anchored: true, mass: .61 });
  const electronics = electricalAssemblyAssets(assemblyDemoCircuit(), 'demo');
  for (const part of electronics) part.position[1] = part.ref === 'Motor' ? 22 : 4;
  return [base, ...electronics, ...mechanicalAssemblyAssets(assemblyDemoGears, 'demo'), impeller];
}
