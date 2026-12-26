// Synthesizes demo songs off the main thread, so animations keep running while the next song is prepared.
import { demoAudio } from './demo.js';
self.onmessage = async (e) => {
  const { id, track } = e.data;
  try { self.postMessage({ id, blob: await demoAudio(track) }); } catch (err) { self.postMessage({ id, error: String(err && err.message || err) }); }
};
