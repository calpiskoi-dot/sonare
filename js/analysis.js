// Main-thread side of music analysis: decode → worker → cache in IndexedDB.
import { db } from './db.js';
import { getTrackFile } from './library.js';
import { applyChordEdits } from './analysis-core.js';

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

// mem holds the analysis with the user's chord corrections applied; IndexedDB keeps the two apart
const editsOf = async (id) => (await db.get('kv', `edit:${id}`)) || [];
async function remember(id, raw) {
  const an = applyChordEdits(raw, await editsOf(id).catch(() => []));
  mem.set(id, an);
  return an;
}

export async function loadAnalysis(id) {
  if (mem.has(id)) return mem.get(id);
  try {
    const r = await db.get('kv', `ana:${VERSION}:${id}`);
    return r ? remember(id, r) : null;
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
    db.put('kv', result, `ana:${VERSION}:${t.id}`).catch(() => {});
    return remember(t.id, result);
  })();
  running.set(t.id, { promise, listeners });
  promise.finally(() => running.delete(t.id));
  return promise;
}

export async function clearAnalysis(id) { mem.delete(id); await db.del('kv', `ana:${VERSION}:${id}`); }

/** Corrects the given chords to { root, q }, or puts them back to the automatic result when `to` is null. */
export async function saveChordEdits(id, chords, to) {
  const near = (e, c) => Math.min(e.end, c.end) - Math.max(e.start, c.start) > 0.5 * Math.max(e.end - e.start, c.end - c.start);
  const edits = (await editsOf(id)).filter((e) => !chords.some((c) => near(e, c)));
  if (to) for (const { start, end } of chords) edits.push({ start, end, root: to.root, q: to.q });
  await db.put('kv', edits, `edit:${id}`);
  mem.delete(id);
}
export async function exportEdits() {
  const keys = (await db.getAllKeys('kv')).filter((k) => typeof k === 'string' && k.startsWith('edit:'));
  return Promise.all(keys.map(async (k) => ({ id: k.slice(5), edits: await db.get('kv', k) })));
}
export async function importEdits(items) {
  for (const { id, edits } of items) {
    if ((await editsOf(id)).length) continue; // corrections made on this device win
    await db.put('kv', edits, `edit:${id}`);
    mem.delete(id);
  }
}
