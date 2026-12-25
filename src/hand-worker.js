import { createHandEngine } from './hand-engine.js';

let engine;
self.onmessage = async ({ data }) => {
  if (data.type === 'init') {
    try {
      engine = await createHandEngine();
      self.postMessage({ type: 'ready' });
    } catch (error) {
      self.postMessage({ type: 'error', message: String(error?.message || error) });
    }
  } else if (data.type === 'frame') {
    try {
      const start = performance.now();
      const observations = engine.detect(data.bitmap, data.timestamp, data.aspect);
      self.postMessage({ type: 'result', observations, time: data.time, width: data.width,
        height: data.height, inferenceMs: performance.now() - start });
    } catch (error) {
      self.postMessage({ type: 'error', message: String(error?.message || error) });
    } finally {
      data.bitmap.close();
    }
  }
};
