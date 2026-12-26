// Main-thread side of music analysis: decode → worker → cache in IndexedDB.
import { db } from './db.js';
import { getTrackFile } from './library.js';

const VERSION = 2; // 2: peak-picked, tuning-corrected chroma with per-song switching
const mem = new Map();
const running = new Map();
let worker = null, seq = 0;
const pending = new Map();

function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('./analysis-worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = (e) => {
    const p = pending.get(e.data.id);
    if (!p) return;
    if (e.data.progress != null) { p.progress?.(0.3 + e.data.progress * 0.7); return; }
    pending.delete(e.data.id);
    if (e.data.error) p.reject(new Error(e.data.error)); else p.resolve(e.data.result);
  };
  return worker;
}

export function cachedAnalysis(id) { return mem.get(id) || null; }

export async function loadAnalysis(id) {
  if (mem.has(id)) return mem.get(id);
  try {
    const r = await db.get('kv', `ana:${VERSION}:${id}`);
    if (r) mem.set(id, r);
    return r || null;
  } catch { return null; }
}

export function analyzeTrack(t, progress) {
  if (mem.has(t.id)) return Promise.resolve(mem.get(t.id));
  if (running.has(t.id)) { const r = running.get(t.id); r.listeners.add(progress); return r.promise; }
  const listeners = new Set([progress]);
  const emit = (p) => listeners.forEach((fn) => fn?.(p));
  const promise = (async () => {
    const cached = await loadAnalysis(t.id);
    if (cached) return cached;
    emit(0.02);
    const file = await getTrackFile(t);
    const buf = await file.arrayBuffer();
    emit(0.1);
    const sr = 22050;
    const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const ctx = new OAC(1, 1, sr);
    const audio = await new Promise((res, rej) => {
      const p = ctx.decodeAudioData(buf, res, rej);
      if (p && p.then) p.then(res, rej);
    });
    emit(0.25);
    // the worker mixes to mono: millions of samples would freeze the screen for a moment here
    const channels = [];
    for (let c = 0; c < audio.numberOfChannels; c++) {
      channels.push(audio.getChannelData(c).slice());
      await new Promise((r) => setTimeout(r));
    }
    const id = ++seq;
    const result = await new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject, progress: emit });
      getWorker().postMessage({ id, channels, sr: audio.sampleRate }, channels.map((c) => c.buffer));
    });
    mem.set(t.id, result);
    db.put('kv', result, `ana:${VERSION}:${t.id}`).catch(() => {});
    return result;
  })();
  running.set(t.id, { promise, listeners });
  promise.finally(() => running.delete(t.id));
  return promise;
}

export async function clearAnalysis(id) { mem.delete(id); await db.del('kv', `ana:${VERSION}:${id}`); }
