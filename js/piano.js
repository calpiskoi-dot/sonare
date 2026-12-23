// Built-in piano: sampled grand (Salamander Grand Piano V3, CC BY 3.0, see samples/piano/README.md).
import { isIOS } from './player.js';

const BASE = new URL('../samples/piano/', import.meta.url);
const ROOTS = Array.from({ length: 30 }, (_, i) => 21 + i * 3);
const SPLIT = 72; // velocity where the harder layer takes over
const NO_DAMPER = 89; // the top strings of a real piano ring on after release

export function createPiano(ctx) {
  const out = ctx.createGain();
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -8; limiter.ratio.value = 8; limiter.attack.value = 0.002; limiter.release.value = 0.15;
  out.connect(limiter); limiter.connect(ctx.destination);

  const samples = new Map(); // '60h' -> { buf, offset }
  const voices = new Map(); // note -> voice
  const sustained = new Set();
  let pedal = false, loading = null;

  async function loadOne(key) {
    if (samples.has(key)) return;
    const r = await fetch(new URL(`${key}.mp3`, BASE));
    if (!r.ok) throw new Error(`${key}: ${r.status}`);
    const buf = await ctx.decodeAudioData(await r.arrayBuffer());
    // MP3 decoders may leave some silence in front; skip it so keys respond at once
    const ch = buf.getChannelData(0), max = Math.min(ch.length, buf.sampleRate * 0.08);
    let i = 0;
    while (i < max && Math.abs(ch[i]) < 0.002) i++;
    samples.set(key, { buf, offset: Math.max(0, i / buf.sampleRate - 0.001) });
  }
  // Resolves once the middle of the keyboard is playable; the rest keeps loading.
  function load() {
    if (loading) return loading;
    const near = [...ROOTS].sort((a, b) => Math.abs(a - 60) - Math.abs(b - 60));
    const keys = near.map((m) => `${m}h`).concat(isIOS ? [] : near.map((m) => `${m}s`));
    const run = (list) => Promise.all(Array.from({ length: 6 }, async () => { while (list.length) await loadOne(list.shift()); }));
    loading = run(keys.splice(0, 12));
    loading.then(() => run(keys)).catch(() => { loading = null; });
    return loading;
  }
  function pick(note, velocity) {
    const layers = velocity < SPLIT ? ['s', 'h'] : ['h', 's'];
    const byDistance = [...ROOTS].sort((a, b) => Math.abs(a - note) - Math.abs(b - note));
    for (const root of byDistance) for (const l of layers) { const s = samples.get(root + l); if (s) return { ...s, root }; }
    return null;
  }

  function stop(v, time) {
    const t = ctx.currentTime;
    v.gain.gain.cancelScheduledValues(t);
    v.gain.gain.setTargetAtTime(0, t, time);
    v.src.stop(t + time * 7);
  }
  function release(note) {
    const v = voices.get(note);
    if (!v) return;
    voices.delete(note);
    if (note < NO_DAMPER) stop(v, 0.07);
  }
  return {
    out, load,
    get ready() { return samples.size > 0; },
    on(note, velocity = 90) {
      const s = pick(note, velocity);
      if (!s) return;
      const old = voices.get(note);
      if (old) { voices.delete(note); stop(old, 0.03); }
      sustained.delete(note);
      const src = ctx.createBufferSource();
      src.buffer = s.buf;
      src.playbackRate.value = 2 ** ((note - s.root) / 12);
      const gain = ctx.createGain();
      gain.gain.value = 0.12 + 1.1 * (velocity / 127) ** 1.7;
      src.connect(gain); gain.connect(out);
      src.start(0, s.offset);
      const v = { src, gain };
      voices.set(note, v);
      src.onended = () => { gain.disconnect(); if (voices.get(note) === v) voices.delete(note); };
    },
    off(note) { if (pedal) sustained.add(note); else release(note); },
    pedal(down) {
      pedal = down;
      if (!down) { for (const n of sustained) release(n); sustained.clear(); }
    },
    allOff() { pedal = false; sustained.clear(); for (const [, v] of voices) stop(v, 0.05); voices.clear(); },
  };
}
