import assert from 'node:assert/strict';
import { BoxGeometry, TorusGeometry } from 'three';
import { createLiquidFlow, createThermalSolid, createWaveTank } from '../src/physicalLabMath.js';
import { modelLabScale, thermalDomain, tunnelDomain, voxelizeLabMesh } from '../src/physicalLabVolume.js';

const wall = new Uint8Array(33 * 29);
wall[20 + 14 * 33] = 1;
const tank = createWaveTank({ nx: 33, nz: 29, wall });
tank.push(12, 14);
let waves;
for (let frame = 0; frame < 5; frame++) waves = tank.step();
assert.ok(waves.seconds > 0 && Math.abs(waves.data[18 + 14 * 33]) > 1e-4);
assert.equal(waves.data[20 + 14 * 33], 0);
assert.ok(waves.data.every(Number.isFinite));
for (let frame = 0; frame < 110; frame++) {
  waves = tank.step(frame % 9 === 0 ? { impulse: [20, 13, .1] } : {});
  assert.ok(Math.abs(waves.data.reduce((sum, height) => sum + height, 0)) < 1e-5, 'Ripples conserve free-surface volume');
}

const ring = modelLabScale(new TorusGeometry(25, 8, 24, 56).rotateY(Math.PI / 2));
const tunnel = voxelizeLabMesh(ring.geometry, tunnelDomain);
const [nx, ny, nz] = tunnelDomain.dimensions;
const at = (x, y, z) => x + nx * (y + ny * z);
const bore = at(nx / 2, ny / 2, Math.floor(nz / 2));
const rim = at(nx / 2, ny / 2 + 6, Math.floor(nz / 2));
assert.equal(tunnel[bore], 0);
assert.equal(tunnel[rim], 1);
const flow = createLiquidFlow({ nx, ny, nz, solid: tunnel });
let current;
for (let frame = 0; frame < 20; frame++) current = flow.step();
assert.equal(current.u[rim], 0);
assert.ok(current.u[bore] > .02, 'Liquid reaches the opening in the model');
assert.ok(current.u.every(Number.isFinite));
ring.geometry.dispose();

const block = modelLabScale(new BoxGeometry(50, 50, 50));
const mask = voxelizeLabMesh(block.geometry, thermalDomain);
const thermal = { nx: 30, ny: 30, nz: 30, solid: mask, cellMetres: 1.98 * block.metrePerUnit / 30 };
const copper = createThermalSolid(thermal), plastic = createThermalSolid(thermal);
const heater = { source: [25, 15, 15], radius: 2, power: 45 };
for (let frame = 0; frame < 36; frame++) {
  copper.step({ ...heater, material: 'copper' });
  plastic.step({ ...heater, material: 'abs' });
}
const coolMetal = copper.step({ material: 'copper' }), hotPolymer = plastic.step({ material: 'abs' });
const inside = 21 + 30 * (15 + 30 * 15);
assert.ok(hotPolymer.peak > coolMetal.peak && coolMetal.data[inside] > hotPolymer.data[inside]);
const inAir = createThermalSolid({ ...thermal, initial: 72 }), inVacuum = createThermalSolid({ ...thermal, initial: 72 });
for (let frame = 0; frame < 12; frame++) {
  inAir.step({ material: 'abs' });
  inVacuum.step({ material: 'abs', pressure: 0 });
}
assert.ok(inAir.step({ material: 'abs' }).lowest < inVacuum.step({ material: 'abs', pressure: 0 }).lowest);
block.geometry.dispose();
console.log('Wave propagation, solid boundaries, liquid through an open bore, thermal conduction and pressure-dependent cooling passed.');
