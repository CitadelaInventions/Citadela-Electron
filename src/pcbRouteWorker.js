import { autoRoutePcb } from './pcbRouteAll.js';

import { compactPcb } from './pcbCompact.js';

self.addEventListener('message', ({ data }) => {
  try {
    const route = data.compact ? compactPcb : autoRoutePcb;
    const result = route(data.document, {
      onProgress: (progress) => self.postMessage({ type: 'progress', ...progress }),
    });
    self.postMessage({ type: 'result', ...result });
  } catch (error) {
    self.postMessage({ type: 'error', message: error.message });
  }
});
