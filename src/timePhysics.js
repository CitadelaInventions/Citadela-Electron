/**
 * Model-time controls and a transmission-line transit estimate.
 *
 * The circuit solver uses lumped copper resistance. The transmission-line
 * estimate is independent of the solver's charge-carrier integration.
 */

// Exact SI definition, not a tunable simulation parameter.
export const LIGHT_SPEED_METERS_PER_SECOND = 299_792_458;

// One workspace square is one scene unit wide and one centimetre long.
export const DEFAULT_METERS_PER_UNIT = 0.01;

// Gives about 18 cm/ns, the example PCB transmission-line velocity in MIT 6.004.
// Effective permittivity depends on the actual conductor and dielectric geometry.
export const DEFAULT_EFFECTIVE_PERMITTIVITY =
  (LIGHT_SPEED_METERS_PER_SECOND / 180_000_000) ** 2;

// The zero tick is real time. Each half uses a logarithmic scale.
export const TIME_SLIDER_MIN = -200;
export const TIME_SLIDER_MAX = 100;
export const TIME_SCALE_MIN = 0.01;
export const TIME_SCALE_MAX = 100;
export const LIVE_MAX_STEP_SECONDS = 1 / 120;
export const MIN_SOLVER_STEP_SECONDS = 1e-5;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function timeScaleFromSlider(value) {
  const position = clamp(Number.isFinite(Number(value)) ? Number(value) : 0,
    TIME_SLIDER_MIN, TIME_SLIDER_MAX);
  return position <= 0 ? 10 ** (position / 100) : TIME_SCALE_MAX ** (position / TIME_SLIDER_MAX);
}

export function sliderFromTimeScale(value) {
  const scale = clamp(Number.isFinite(Number(value)) ? Number(value) : 1,
    TIME_SCALE_MIN, TIME_SCALE_MAX);
  return scale <= 1 ? 100 * Math.log10(scale)
    : TIME_SLIDER_MAX * Math.log(scale) / Math.log(TIME_SCALE_MAX);
}

export function formatTimeScale(value) {
  const scale = clamp(Number.isFinite(Number(value)) ? Number(value) : 1,
    TIME_SCALE_MIN, TIME_SCALE_MAX);
  return `${Number(scale.toPrecision(3))}×`;
}

/**
 * Advance a model clock only for solver steps that actually execute.
 *
 * The adaptive step gives about 30 solves per wall second below 1× while
 * retaining the solver's original 1/30 s maximum step at high rates. Work is
 * bounded per frame. If the CPU cannot keep up, requested time is reported as
 * unserved rather than added to the displayed simulated time.
 */
export function createModelClock({
  initialSeconds = 0,
  targetWallStepsPerSecond = 30,
  maxStepSeconds = 1 / 30,
  minStepSeconds = MIN_SOLVER_STEP_SECONDS,
  maxStepsPerFrame = 16,
  maxWallDeltaSeconds = 0.05,
} = {}) {
  if (!Number.isFinite(targetWallStepsPerSecond) || targetWallStepsPerSecond <= 0
    || !Number.isFinite(maxStepSeconds) || maxStepSeconds <= 0.0 || maxStepSeconds > 0.05
    || !Number.isFinite(minStepSeconds) || minStepSeconds <= 0.0
    || minStepSeconds > maxStepSeconds
    || !Number.isInteger(maxStepsPerFrame) || maxStepsPerFrame < 1
    || !Number.isFinite(maxWallDeltaSeconds) || maxWallDeltaSeconds <= 0) {
    throw new RangeError('Invalid model clock limits');
  }

  let simulatedSeconds = Number.isFinite(Number(initialSeconds))
    ? Math.max(0, Number(initialSeconds)) : 0;
  let pendingSeconds = 0;
  let totalUnservedSeconds = 0;

  function advance(wallDeltaSeconds, rate, onStep, stepLimitSeconds = maxStepSeconds) {
    if (typeof onStep !== 'function') throw new TypeError('onStep must be a function');
    const wallSeconds = Math.max(0, Number.isFinite(Number(wallDeltaSeconds))
      ? Number(wallDeltaSeconds) : 0);
    const scale = clamp(Number.isFinite(Number(rate)) ? Number(rate) : 1,
      TIME_SCALE_MIN, TIME_SCALE_MAX);
    const availableWallSeconds = Math.min(wallSeconds, maxWallDeltaSeconds);
    const nominalStep = clamp(scale / targetWallStepsPerSecond, minStepSeconds, maxStepSeconds);
    const stepAt = () => {
      const stepLimit = typeof stepLimitSeconds === 'function'
        ? stepLimitSeconds(simulatedSeconds) : stepLimitSeconds;
      return Number.isFinite(stepLimit) ? clamp(stepLimit, minStepSeconds, nominalStep) : nominalStep;
    };
    const capacitySeconds = maxStepsPerFrame *
      (typeof stepLimitSeconds === 'function' ? nominalStep : stepAt());
    const requestedSeconds = wallSeconds * scale;

    // Keep less than one extra step in reserve. This bounds latency when a
    // browser tab slows down, while never representing uncomputed time as solved.
    const maximumPendingSeconds = capacitySeconds + nominalStep;
    let nextPending = pendingSeconds + availableWallSeconds * scale;
    let unservedSeconds = (wallSeconds - availableWallSeconds) * scale;
    if (nextPending > maximumPendingSeconds) {
      unservedSeconds += nextPending - maximumPendingSeconds;
      nextPending = maximumPendingSeconds;
    }

    let advancedSeconds = 0;
    let steps = 0;
    let solverRejected = false;
    let stepSeconds = stepAt();
    while (steps < maxStepsPerFrame && nextPending + 1e-12 >= stepSeconds) {
      // If the solver throws, retain the unexecuted time for a later attempt.
      try {
        if (onStep(stepSeconds) === false) {
          solverRejected = true;
          break;
        }
      } catch (error) {
        pendingSeconds = nextPending;
        totalUnservedSeconds += unservedSeconds;
        throw error;
      }
      nextPending = Math.max(0, nextPending - stepSeconds);
      advancedSeconds += stepSeconds;
      simulatedSeconds += stepSeconds;
      steps += 1;
      stepSeconds = stepAt();
    }
    pendingSeconds = nextPending;
    totalUnservedSeconds += unservedSeconds;

    return {
      requestedSeconds,
      advancedSeconds,
      simulatedSeconds,
      pendingSeconds,
      unservedSeconds,
      totalUnservedSeconds,
      effectiveRate: wallSeconds > 0 ? advancedSeconds / wallSeconds : 0,
      limited: unservedSeconds > 1e-12 || solverRejected,
      solverRejected,
      steps,
      stepSeconds,
    };
  }

  function reset(seconds = 0) {
    simulatedSeconds = Number.isFinite(Number(seconds))
      ? Math.max(0, Number(seconds)) : 0;
    pendingSeconds = 0;
    totalUnservedSeconds = 0;
    return simulatedSeconds;
  }

  return {
    advance,
    reset,
    get simulatedSeconds() { return simulatedSeconds; },
    get pendingSeconds() { return pendingSeconds; },
    get totalUnservedSeconds() { return totalUnservedSeconds; },
  };
}

// Resolve a full AC cycle with at least 32 samples and retain at least
// four samples during the shorter phase of a square wave.
export function liveStepLimitSeconds(components) {
  let step = LIVE_MAX_STEP_SECONDS;
  for (const { type, params = {}, firmware } of components) {
    if (type === 'ultrasonic_hcsr04' || type === 'ultrasonic_ping') step = MIN_SOLVER_STEP_SECONDS;
    if (type === 'ir_receiver' && params.transmit) step = Math.min(step, .0001);
    let frequency;
    let duty = 0.5;
    if (['acsource', 'clock', 'microphone', 'function_generator'].includes(type)) {
      frequency = Number(params.frequency ?? 1);
      duty = Number(params.dutyCycle ?? 0.5);
    } else if ((type === 'arduino_uno' && !firmware || type === 'arduino_nano') && params.d3Pwm) {
      frequency = Number(params.pwmFrequency ?? 1);
      duty = Number(params.pwmDutyCycle ?? 0.5);
    }
    if (!(frequency > 0) || !Number.isFinite(frequency)) continue;
    step = Math.min(step, 1 / (32 * frequency));
    if (type !== 'acsource' && duty > 0 && duty < 1) {
      step = Math.min(step, Math.min(duty, 1 - duty) / (4 * frequency));
    }
  }
  return Math.max(MIN_SOLVER_STEP_SECONDS, step);
}

export function formatModelTime(seconds) {
  const value = Number.isFinite(Number(seconds)) ? Math.max(0, Number(seconds)) : 0;
  if (value === 0) return '0 s';
  if (value < 0.001) return `${Number((value * 1e6).toPrecision(3))} µs`;
  if (value < 1) return `${Number((value * 1e3).toPrecision(4))} ms`;
  if (value < 60) return `${value.toFixed(2)} s`;
  const minutes = Math.floor(value / 60);
  return `${minutes}:${(value - minutes * 60).toFixed(2).padStart(5, '0')}`;
}

/** Approximate velocity of a low-loss TEM/quasi-TEM line with µr ≈ 1. */
export function signalSpeedMetersPerSecond(effectivePermittivity = DEFAULT_EFFECTIVE_PERMITTIVITY) {
  const epsilon = Number(effectivePermittivity);
  if (!Number.isFinite(epsilon) || epsilon < 1) return null;
  return LIGHT_SPEED_METERS_PER_SECOND / Math.sqrt(epsilon);
}

/** One-way delay estimate; it does not feed back into the lumped circuit solver. */
export function estimateSignalTransitSeconds(sceneUnits, {
  metersPerUnit = DEFAULT_METERS_PER_UNIT,
  effectivePermittivity = DEFAULT_EFFECTIVE_PERMITTIVITY,
} = {}) {
  const distance = Number(sceneUnits);
  const scale = Number(metersPerUnit);
  const speed = signalSpeedMetersPerSecond(effectivePermittivity);
  if (!Number.isFinite(distance) || distance < 0 || !Number.isFinite(scale)
    || scale <= 0 || speed === null) return null;
  return distance * scale / speed;
}

export function formatTransitTime(seconds) {
  if (seconds === null || seconds === undefined) return '—';
  const value = Number(seconds);
  if (!Number.isFinite(value) || value < 0) return '—';
  if (value === 0) return '0 ns';
  const units = [
    [1, 's'], [1e-3, 'ms'], [1e-6, 'µs'], [1e-9, 'ns'], [1e-12, 'ps'],
  ];
  for (const [size, name] of units) {
    if (value >= size) return `${Number((value / size).toPrecision(3))} ${name}`;
  }
  return `${Number((value / 1e-15).toPrecision(3))} fs`;
}
