import { sculptVolume } from './sculptVolume.js';

self.onmessage = ({ data: { coordinates, scale, tool, stamps } }) => {
  try {
    const result = sculptVolume(coordinates, scale, tool, stamps);
    self.postMessage({ result }, [result.buffer]);
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
