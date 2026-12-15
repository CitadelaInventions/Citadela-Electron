import assert from 'node:assert/strict';
import {
  ELEMENTARY_CHARGE_COULOMBS, COPPER_ATOMS_PER_M3, DEFAULT_WIRE_AREA_MM2,
  electronInventory, electronDriftMetersPerSecond, electronDriftDistanceMeters,
  electronThroughputPerSecond, formatElectronCount, formatDriftSpeed,
  formatDriftDistance, copperResistanceOhms,
} from '../src/electronPhysics.js';

const near = (actual, expected, relativeTolerance = 1e-12) => {
  assert.ok(Math.abs(actual - expected) <= Math.max(1e-30, Math.abs(expected) * relativeTolerance),
    `Expected ${actual} ≈ ${expected}`);
};

assert.equal(ELEMENTARY_CHARGE_COULOMBS, 1.602176634e-19);
assert.equal(DEFAULT_WIRE_AREA_MM2, 1);
near(COPPER_ATOMS_PER_M3, 8.491231739149593e28);
near(copperResistanceOhms(100), 0.01724);
near(copperResistanceOhms(200, 2), 0.01724);
assert.equal(copperResistanceOhms(1, 0), null);

const centimetre = electronInventory(1);
near(centimetre.lengthMeters, 0.01);
near(centimetre.crossSectionM2, 1e-6);
near(centimetre.conductorVolumeM3, 1e-8);
near(centimetre.mobileElectrons, 8.491231739149593e20);
near(centimetre.totalElectrons, 29 * centimetre.mobileElectrons);
near(electronInventory(10).mobileElectrons, 10 * centimetre.mobileElectrons);
near(electronInventory(1, { areaMm2: 2 }).mobileElectrons,
  2 * centimetre.mobileElectrons);
near(electronInventory(0).mobileElectrons, 0);
assert.equal(electronInventory(-1), null);
assert.equal(electronInventory(1, { areaMm2: 0 }), null);
assert.equal(electronInventory(1, { mobileElectronsPerAtom: 30 }), null);

const speed = electronDriftMetersPerSecond(0.5);
near(speed, -3.675267185138594e-5);
near(electronDriftMetersPerSecond(-0.5), -speed);
near(electronDriftMetersPerSecond(0), 0);
near(electronDriftMetersPerSecond(0.5, { areaMm2: 2 }), speed / 2);
near(electronDriftDistanceMeters(0.5, 1), speed);
near(electronDriftDistanceMeters(0.5, 10), speed * 10);
assert.equal(electronDriftDistanceMeters(0.5, -1), null);
assert.equal(electronDriftMetersPerSecond(NaN), null);

const throughput = electronThroughputPerSecond(0.5);
near(throughput, 0.5 / ELEMENTARY_CHARGE_COULOMBS);
near(throughput, Math.abs(speed) * COPPER_ATOMS_PER_M3 * 1e-6);
assert.equal(electronThroughputPerSecond(Infinity), null);

assert.equal(formatElectronCount(centimetre.mobileElectrons), '8.49 × 10²⁰');
assert.equal(formatElectronCount(centimetre.totalElectrons), '2.46 × 10²²');
assert.equal(formatElectronCount(0), '0');
assert.equal(formatElectronCount(null), '—');
assert.equal(formatDriftSpeed(speed), '−36.8 µm/s');
assert.equal(formatDriftDistance(speed), '−36.8 µm');
assert.equal(formatDriftSpeed(0), '0 m/s');

console.log('Electron inventory and physical drift checks passed.');
