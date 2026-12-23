// Runs the analysis off the main thread.
import { analyze } from './analysis-core.js';
self.onmessage = (e) => {
  const { id, pcm, sr } = e.data;
  try {
    const result = analyze(pcm, sr, (p) => self.postMessage({ id, progress: p }));
    self.postMessage({ id, result });
  } catch (err) {
    self.postMessage({ id, error: String(err && err.message || err) });
  }
};
