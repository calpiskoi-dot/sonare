// Runs the analysis off the main thread.
import { analyze } from './analysis-core.js';
self.onmessage = (e) => {
  const { id, channels, sr } = e.data;
  try {
    const pcm = new Float32Array(channels[0].length);
    for (const ch of channels) for (let i = 0; i < pcm.length; i++) pcm[i] += ch[i] / channels.length;
    const result = analyze(pcm, sr, (p) => self.postMessage({ id, progress: p }));
    self.postMessage({ id, result });
  } catch (err) {
    self.postMessage({ id, error: String(err && err.message || err) });
  }
};
