import assert from 'node:assert/strict';
import { analyzeCircuit, createDefaultCircuit } from '../src/circuitModel.js';
import { SCENE_METERS_PER_UNIT } from '../src/electromagnetism.js';
import { WORKSPACE_GRID_STEP } from '../src/editorBoardBounds.js';
import { COPPER_SCATTERING_SECONDS, scatteringTime } from '../src/electronScattering.js';
import { advancePulseOffset, forEachPulse, pulsePitch, signalPreviewSpeed,
  SIGNAL_TRANSIT_EXPANSION } from '../src/signalFlow.js';
import {
  LIGHT_SPEED_METERS_PER_SECOND, DEFAULT_METERS_PER_UNIT,
  DEFAULT_EFFECTIVE_PERMITTIVITY,
  TIME_SLIDER_MIN, TIME_SLIDER_MAX, TIME_SCALE_MIN, TIME_SCALE_MAX,
  timeScaleFromSlider, sliderFromTimeScale, formatTimeScale,
  createModelClock, formatModelTime, signalSpeedMetersPerSecond,
  estimateSignalTransitSeconds, formatTransitTime,
  liveStepLimitSeconds, LIVE_MAX_STEP_SECONDS, MIN_SOLVER_STEP_SECONDS,
} from '../src/timePhysics.js';

const near = (actual, expected, tolerance = 1e-10) => {
  assert.ok(Math.abs(actual - expected) <= tolerance,
    `Expected ${actual} to be within ${tolerance} of ${expected}`);
};

near(timeScaleFromSlider(TIME_SLIDER_MIN), TIME_SCALE_MIN);
near(timeScaleFromSlider(0), 1);
near(timeScaleFromSlider(TIME_SLIDER_MAX), TIME_SCALE_MAX);
assert.equal(TIME_SCALE_MAX, 100);
for (const rate of [0.01, 0.1, 0.25, 1, 2, 4, 16, 100]) {
  near(timeScaleFromSlider(sliderFromTimeScale(rate)), rate);
}
assert.equal(formatTimeScale(1), '1×');
near(WORKSPACE_GRID_STEP * DEFAULT_METERS_PER_UNIT, 0.01);
assert.ok(COPPER_SCATTERING_SECONDS > 20e-15 && COPPER_SCATTERING_SECONDS < 30e-15);
assert.equal(scatteringTime(0), 0);
assert.ok(scatteringTime(0.2) > scatteringTime(0.1));

const fastClock = createModelClock({
  targetWallStepsPerSecond: 120, maxStepSeconds: LIVE_MAX_STEP_SECONDS, maxStepsPerFrame: 400,
});
for (let frame = 0; frame < 60; frame += 1) {
  const report = fastClock.advance(1 / 60, TIME_SCALE_MAX, () => {});
  assert.equal(report.limited, false);
}
near(fastClock.simulatedSeconds, 100);

// A nominal wall second must produce one solver second, never a frame count.
let model = createModelClock();
let calls = 0;
let solvedSeconds = 0;
for (let frame = 0; frame < 60; frame += 1) {
  const report = model.advance(1 / 60, 1, (dt) => {
    assert.ok(dt >= 1e-5 && dt <= 0.05);
    solvedSeconds += dt;
    calls += 1;
  });
  assert.equal(report.limited, false);
  near(report.simulatedSeconds, solvedSeconds);
}
near(model.simulatedSeconds, 1);
assert.equal(calls, 30);

// Slow motion reduces the physical dt, so circuit dynamics remain time based.
model.reset();
calls = 0;
for (let frame = 0; frame < 60; frame += 1) {
  model.advance(1 / 60, 0.01, (dt) => {
    near(dt, 1 / 3000);
    calls += 1;
  });
}
near(model.simulatedSeconds, 0.01);
assert.equal(calls, 30);

model.reset();
for (let frame = 0; frame < 60; frame += 1) model.advance(1 / 60, 16, () => {});
near(model.simulatedSeconds, 16);

// The user sees actual modeled time if the solver cannot keep up.
model.reset();
const overloaded = model.advance(0.05, 16, () => {});
assert.equal(overloaded.steps, 16);
near(overloaded.advancedSeconds, 16 / 30);
assert.equal(overloaded.limited, true);
assert.ok(overloaded.unservedSeconds > 0);
assert.ok(overloaded.simulatedSeconds < overloaded.requestedSeconds);
assert.ok(overloaded.pendingSeconds <= overloaded.stepSeconds + 1e-10);
const idle = model.advance(0, 16, () => {});
near(idle.advancedSeconds, overloaded.stepSeconds);

model.reset(2.5);
near(model.simulatedSeconds, 2.5);
near(model.pendingSeconds, 0);
near(model.totalUnservedSeconds, 0);

// Solver failure does not add unsolved time to the displayed clock.
model.reset();
assert.throws(() => model.advance(1 / 30, 1, () => { throw new Error('solver failed'); }),
  /solver failed/);
near(model.simulatedSeconds, 0);
near(model.pendingSeconds, 1 / 30);
model.advance(0, 1, () => {});
near(model.simulatedSeconds, 1 / 30);
model.reset();
const rejected = model.advance(1 / 30, 1, () => false);
assert.equal(rejected.solverRejected, true);
assert.equal(rejected.limited, true);
near(rejected.advancedSeconds, 0);
near(model.pendingSeconds, 1 / 30);

// Compare model clock against the circuit solver's own state.time.
model.reset();
let state = null;
const circuit = createDefaultCircuit();
for (let frame = 0; frame < 30; frame += 1) {
  model.advance(1 / 30, 0.25, (dt) => {
    state = analyzeCircuit(circuit, dt, state).state;
  });
}
near(model.simulatedSeconds, state.time);
near(model.simulatedSeconds, 0.25);

near(liveStepLimitSeconds([{ type: 'acsource', params: { frequency: 60 } }]), 1 / 1920);
near(liveStepLimitSeconds([{ type: 'clock', params: { frequency: 60, dutyCycle: 0.01 } }]),
  0.01 / 240);
near(liveStepLimitSeconds([{ type: 'resistor' }]), LIVE_MAX_STEP_SECONDS);
const live = createModelClock({ targetWallStepsPerSecond: 120,
  maxStepSeconds: LIVE_MAX_STEP_SECONDS, maxStepsPerFrame: 64 });
const liveSteps = [];
for (let frame = 0; frame < 60; frame++) {
  live.advance(1 / 60, 1, (dt) => liveSteps.push(dt),
    (time) => MIN_SOLVER_STEP_SECONDS + time);
}
near(liveSteps[0], MIN_SOLVER_STEP_SECONDS);
assert.ok(liveSteps.at(-1) > liveSteps[0]);
near(live.simulatedSeconds + live.pendingSeconds, 1);
assert.ok(live.simulatedSeconds > 1 - LIVE_MAX_STEP_SECONDS);

// The propagation estimate is distinct from the solver and follows line length.
assert.equal(LIGHT_SPEED_METERS_PER_SECOND, 299_792_458);
near(DEFAULT_METERS_PER_UNIT, SCENE_METERS_PER_UNIT);
near(signalSpeedMetersPerSecond(1), LIGHT_SPEED_METERS_PER_SECOND);
near(signalSpeedMetersPerSecond(DEFAULT_EFFECTIVE_PERMITTIVITY), 180_000_000);
const tenCentimetreDelay = estimateSignalTransitSeconds(10);
near(tenCentimetreDelay, 0.1 / 180_000_000, 1e-18);
near(estimateSignalTransitSeconds(20), 2 * tenCentimetreDelay, 1e-18);
near(estimateSignalTransitSeconds(10, { effectivePermittivity: 4 }),
  0.1 / (LIGHT_SPEED_METERS_PER_SECOND / 2), 1e-18);
assert.equal(signalSpeedMetersPerSecond(0.5), null);
assert.equal(estimateSignalTransitSeconds(-1), null);
assert.equal(formatTransitTime(tenCentimetreDelay), '556 ps');
near(10 / signalPreviewSpeed(), tenCentimetreDelay * SIGNAL_TRANSIT_EXPANSION);
assert.ok(signalPreviewSpeed(4) < signalPreviewSpeed());
const pitch = pulsePitch(5);
near(advancePulseOffset(0.5, pitch, 0, 0.2), 0.5);
near(advancePulseOffset(0.5, pitch, 1, 0.2), 0.7);
near(advancePulseOffset(0.5, pitch, -1, 0.2), 0.3);
const samples = [];
forEachPulse(5, 0, 0, (arc) => samples.push(arc));
assert.equal(samples.length, 0);
forEachPulse(5, 0.15, 0.5, (arc) => samples.push(arc));
assert.ok(samples.length > 3 && samples.every((arc) => arc >= 0 && arc < 5));
assert.equal(formatTransitTime(null), '—');
assert.equal(formatTransitTime(-1), '—');
assert.equal(formatModelTime(0), '0 s');
assert.equal(formatModelTime(0.025), '25 ms');
assert.equal(formatModelTime(61.25), '1:01.25');

console.log('Time physics checks passed: slider, solver clock, overload, failure, and signal transit estimate.');
