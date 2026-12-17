import { autoRoutePcb } from './pcbRouteAll.js';

self.addEventListener('message', ({ data }) => {
  try {
    const result = autoRoutePcb(data, {
      onProgress: (progress) => self.postMessage({ type: 'progress', ...progress }),
    });
    self.postMessage({ type: 'result', ...result });
  } catch (error) {
    self.postMessage({ type: 'error', message: error.message });
  }
});
