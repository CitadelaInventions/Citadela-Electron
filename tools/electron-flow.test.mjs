import assert from 'node:assert/strict';
import * as THREE from 'three';
import { COPPER_ATOMS_PER_M3, electronDriftMetersPerSecond } from '../src/electronPhysics.js';

// The overlay only needs a canvas when creating its point sprite texture.
globalThis.document = {
  createElement(name) {
    assert.equal(name, 'canvas');
    return {
      width: 32,
      height: 32,
      getContext() {
        return {
          createRadialGradient() { return { addColorStop() {} }; },
          fillRect() {},
          set fillStyle(_value) {},
        };
      },
    };
  },
};

const { createElectronFlowOverlay, FLOW_LENS_MARKERS } =
  await import('../src/electronFlow.js');
const { createElectronMicroscopeSample } =
  await import('../src/electronMicroscope.js');
const flow = createElectronFlowOverlay(new THREE.Scene());
try {
  flow.setDocument([{ id: 'wire', points: [{ x: 0, y: 0 }, { x: 1, y: 0 }] }]);
  flow.setTargetWire('wire', { x: 0.5, y: 0 });
  const initial = flow.summary();
  const normalSize = flow.points.material.size;
  const lensPoints = flow.lens.children.find((child) => child.isPoints);
  const normalLensSize = lensPoints.material.size;
  const initialPosition = flow.points.geometry.attributes.position.array.slice();
  assert.equal(flow.setParticleSizeScale(4), true);
  assert.equal(flow.points.material.size, normalSize * 4);
  assert.equal(lensPoints.material.size, normalLensSize * 4);
  assert.equal(flow.summary().markerSize, normalSize * 4);
  assert.equal(flow.summary().visibleMarkers, initial.visibleMarkers);
  assert.deepEqual(flow.points.geometry.attributes.position.array, initialPosition);
  assert.equal(flow.setParticleSizeScale(7), false);
  assert.equal(flow.points.material.size, normalSize * 4);
  flow.setEnabled(false);
  flow.setEnabled(true);
  assert.equal(flow.points.material.size, normalSize * 4);
  assert.equal(flow.setParticleSizeScale(1), true);
  const microscope = createElectronMicroscopeSample();
  try {
    const microscopePoints = microscope.group.children.find((child) => child.isPoints);
    const sampleSize = microscopePoints.material.size;
    assert.equal(microscope.setParticleSizeScale(4), true);
    assert.equal(microscopePoints.material.size, sampleSize * 4);
  } finally { microscope.dispose(); }
  const expectedSample = COPPER_ATOMS_PER_M3 * 1e-18 * 50e-6;
  assert.equal(initial.lens.visibleGlyphs, FLOW_LENS_MARKERS);
  assert.ok(Math.abs(initial.lens.expectedMobileElectrons / expectedSample - 1) < 1e-12);
  assert.ok(Math.abs(initial.lens.representedElectronsPerGlyph * FLOW_LENS_MARKERS /
    expectedSample - 1) < 1e-12);

  const drift = electronDriftMetersPerSecond(0.5, { areaMm2: 1 });
  flow.setAnalysis({ wireCurrents: { wire: 0.5 } });
  flow.advance(1);
  const forward = flow.summary().lens;
  assert.ok(Math.abs(forward.driftMetersPerModelSecond - drift) < 1e-15);
  assert.ok(Math.abs(forward.phase - (1 + drift / 50e-6)) < 1e-9);

  flow.setAnalysis({ wireCurrents: { wire: -0.5 } });
  flow.advance(1);
  const reversed = flow.summary().lens;
  assert.ok(Math.min(reversed.phase, 1 - reversed.phase) < 1e-9);
  assert.ok(Math.abs(reversed.absoluteTravelMeters - 2 * Math.abs(drift)) < 1e-12);

  flow.setAnalysis({ wireCurrents: { wire: 0 } });
  flow.advance(1);
  assert.equal(flow.summary().lens.absoluteTravelMeters, reversed.absoluteTravelMeters);

  const moving = createElectronFlowOverlay(new THREE.Scene());
  try {
    moving.setDocument([{ id: 'wire', points: [{ x: 0, y: 0 }, { x: 1, y: 0 }] }]);
    const positions = moving.points.geometry.getAttribute('position');
    const midpoint = Math.floor(positions.count / 2);
    const startX = positions.getX(midpoint);
    assert.ok(startX > 0.3 && startX < 0.7);
    moving.setAnalysis({ wireCurrents: { wire: 0.5 } });
    moving.advance(0.1);
    moving.flush();
    const movedX = positions.getX(midpoint);
    const shiftSceneUnits = drift * 0.1 / 0.01;
    assert.ok(Math.abs((movedX - startX) - shiftSceneUnits) < 1e-7);
    const afterForward = moving.summary();
    assert.ok(Math.abs(afterForward.absoluteCarrierTravelMeters - Math.abs(drift * 0.1)) < 1e-12);
    assert.ok(Math.abs(moving.displacementFor('wire') - drift * 0.1) < 1e-12);

    moving.setEnabled(false);
    moving.setAnalysis({ wireCurrents: { wire: -0.5 } });
    moving.advance(0.1);
    moving.setEnabled(true);
    moving.flush();
    assert.ok(Math.abs(positions.getX(midpoint) - startX) < 1e-7);
    moving.setAnalysis({ wireCurrents: { wire: 0 } });
    moving.advance(0.1);
    moving.flush();
    assert.ok(Math.abs(positions.getX(midpoint) - startX) < 1e-7);
    moving.resetMotion();
    assert.equal(moving.summary().absoluteCarrierTravelMeters, 0);
  } finally {
    moving.dispose();
  }
} finally {
  flow.dispose();
  delete globalThis.document;
}

console.log('Grouped electron flow checks passed: copper sample count, physical displacement, hidden motion, reversal, and zero current.');
