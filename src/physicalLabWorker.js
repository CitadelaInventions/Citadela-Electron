import { createLiquidFlow, createThermalSolid, createWaveTank } from './physicalLabMath.js';

let simulation, version;
self.onmessage = ({ data: request }) => {
  try {
    if (request.kind === 'reset') {
      version = request.version;
      const make = { tank: createWaveTank, flow: createLiquidFlow, heat: createThermalSolid }[request.mode];
      simulation = make(request.config);
      if (request.splash && request.mode === 'tank') simulation.push(...request.splash);
    } else if (simulation && request.version === version) {
      const result = simulation.step(request.settings), payload = { version };
      const transfers = [];
      for (const [key, value] of Object.entries(result)) {
        payload[key] = value instanceof Float32Array ? new Float32Array(value) : value;
        if (payload[key] instanceof Float32Array) transfers.push(payload[key].buffer);
      }
      self.postMessage(payload, transfers);
    }
  } catch (error) { self.postMessage({ version, error: error.message }); }
};
