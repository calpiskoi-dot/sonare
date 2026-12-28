// Music analysis on raw PCM: tempo & beats, key, chord progression, loudness,
// and a spectral estimate of the sound's make-up (percussion / bass / mids / air).
// Pure functions: runs in a Worker (analysis-worker.js) and in Node for tests.

// ---------- FFT ----------
const fftCache = new Map();
function fftPlan(n) {
  if (fftCache.has(n)) return fftCache.get(n);
  const bits = Math.log2(n);
  const rev = new Uint32Array(n);
  for (let i = 0; i < n; i++) { let r = 0; for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b); rev[i] = r; }
  const cos = new Float32Array(n / 2), sin = new Float32Array(n / 2);
  for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos((2 * Math.PI * i) / n); sin[i] = -Math.sin((2 * Math.PI * i) / n); }
  const win = new Float32Array(n);
  for (let i = 0; i < n; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
  const plan = { n, rev, cos, sin, win, re: new Float32Array(n), im: new Float32Array(n) };
  fftCache.set(n, plan);
  return plan;
}
// magnitude spectrum (n/2 bins) of x[start..start+n) with Hann window
function magSpectrum(x, start, plan, out) {
  const { n, rev, cos, sin, win, re, im } = plan;
  for (let i = 0; i < n; i++) { const j = rev[i]; const s = start + i; re[j] = s < x.length && s >= 0 ? x[s] * win[i] : 0; im[j] = 0; }
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1, step = n / size;
    for (let i = 0; i < n; i += size) {
      for (let j = 0, k = 0; j < half; j++, k += step) {
        const a = i + j, b = a + half;
        const tr = re[b] * cos[k] - im[b] * sin[k];
        const ti = re[b] * sin[k] + im[b] * cos[k];
        re[b] = re[a] - tr; im[b] = im[a] - ti;
        re[a] += tr; im[a] += ti;
      }
    }
  }
  for (let k = 0; k < n / 2; k++) out[k] = Math.hypot(re[k], im[k]);
  return out;
}

function decimate(x, factor) {
  if (factor <= 1) return x;
  const n = Math.floor(x.length / factor);
  const y = new Float32Array(n);
  for (let i = 0; i < n; i++) { let s = 0; for (let j = 0; j < factor; j++) s += x[i * factor + j]; y[i] = s / factor; }
  return y;
}
function median(arr) { const a = Array.from(arr).sort((p, q) => p - q); return a[a.length >> 1]; }
function percentile(arr, p) { const a = Array.from(arr).sort((x, y) => x - y); return a[Math.min(a.length - 1, Math.max(0, Math.floor(p * (a.length - 1))))]; }
const db = (v) => 20 * Math.log10(Math.max(v, 1e-9));

// ---------- music theory ----------
const SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const CHORD_TYPES = [
  { q: '', iv: [0, 4, 7], w: 1 },
  { q: 'm', iv: [0, 3, 7], w: 1 },
  { q: '7', iv: [0, 4, 7, 10], w: 0.94 },
  { q: 'maj7', iv: [0, 4, 7, 11], w: 0.88 },
  { q: 'm7', iv: [0, 3, 7, 10], w: 0.9 },
  { q: 'dim', iv: [0, 3, 6], w: 0.88 },
  { q: 'sus4', iv: [0, 5, 7], w: 0.88 },
];
// Krumhansl-Kessler key profiles
const KK_MAJ = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const KK_MIN = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

function corr(a, b) {
  const n = a.length; let ma = 0, mb = 0;
  for (let i = 0; i < n; i++) { ma += a[i]; mb += b[i]; }
  ma /= n; mb /= n;
  let s = 0, sa = 0, sb = 0;
  for (let i = 0; i < n; i++) { const x = a[i] - ma, y = b[i] - mb; s += x * y; sa += x * x; sb += y * y; }
  return s / Math.sqrt(sa * sb || 1);
}

export function detectKey(chroma) {
  const scores = [];
  for (let t = 0; t < 12; t++) {
    const rot = (p) => Array.from({ length: 12 }, (_, i) => p[(i - t + 12) % 12]);
    scores.push({ tonic: t, mode: 'major', r: corr(chroma, rot(KK_MAJ)) });
    scores.push({ tonic: t, mode: 'minor', r: corr(chroma, rot(KK_MIN)) });
  }
  scores.sort((a, b) => b.r - a.r);
  const best = scores[0];
  const flats = best.mode === 'major' ? [5, 10, 3, 8, 1, 6].includes(best.tonic) : [2, 7, 0, 5, 10, 3].includes(best.tonic);
  return { ...best, flats, confidence: Math.max(0, Math.min(1, (best.r - scores[1].r) * 6 + best.r * 0.5)) };
}

export function chordName(root, q, flats) { return (flats ? FLAT : SHARP)[root] + q; }
export function noteName(pc, flats) { return (flats ? FLAT : SHARP)[pc]; }

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];
const MAJ_SCALE = [0, 2, 4, 5, 7, 9, 11];
const MIN_SCALE = [0, 2, 3, 5, 7, 8, 10];
export function romanNumeral(root, q, key) {
  const deg = (root - key.tonic + 12) % 12;
  const scale = key.mode === 'major' ? MAJ_SCALE : MIN_SCALE;
  let i = scale.indexOf(deg), acc = '';
  if (i < 0) {
    const up = scale.indexOf((deg + 1) % 12);
    if (up >= 0) { i = up; acc = '♭'; } else { i = scale.indexOf((deg + 11) % 12); acc = '♯'; }
  }
  let r = ROMAN[i];
  const minor = q.startsWith('m') && !q.startsWith('maj') || q === 'dim';
  if (minor) r = r.toLowerCase();
  const suffix = q === 'dim' ? '°' : q === '7' ? '7' : q === 'maj7' ? 'M7' : q === 'm7' ? '7' : q === 'sus4' ? 'sus4' : '';
  return acc + r + suffix;
}

// ---------- main ----------
export function analyze(input, sr, progress = () => {}) {
  const duration = input.length / sr;
  // --- loudness & band energies on the input rate (22050 expected) ---
  let peak = 0, sumSq = 0;
  for (let i = 0; i < input.length; i++) { const v = input[i]; sumSq += v * v; const a = v < 0 ? -v : v; if (a > peak) peak = a; }
  const rms = Math.sqrt(sumSq / Math.max(1, input.length));
  const winLen = Math.floor(sr * 3), stepLen = Math.floor(sr);
  const shortTerm = [];
  for (let s = 0; s + winLen <= input.length; s += stepLen) {
    let e = 0; for (let i = s; i < s + winLen; i++) e += input[i] * input[i];
    shortTerm.push(db(Math.sqrt(e / winLen)));
  }
  const gated = shortTerm.filter((v) => v > db(rms) - 20);
  const loudRange = gated.length > 3 ? percentile(gated, 0.95) - percentile(gated, 0.1) : 0;
  // energy curve (120 points)
  const curveN = 120, curve = new Float32Array(curveN);
  const seg = Math.max(1, Math.floor(input.length / curveN));
  for (let c = 0; c < curveN; c++) { let e = 0; const s0 = c * seg; for (let i = s0; i < Math.min(input.length, s0 + seg); i++) e += input[i] * input[i]; curve[c] = Math.sqrt(e / seg); }
  const cmax = Math.max(...curve) || 1;
  for (let c = 0; c < curveN; c++) curve[c] /= cmax;
  progress(0.1);

  // band energies & spectral centroid (2048-pt, non-overlapping)
  const bandPlan = fftPlan(2048), bandMag = new Float32Array(1024);
  const bandEdges = [20, 120, 250, 2000, 6000, sr / 2];
  const bandE = new Float64Array(bandEdges.length - 1);
  let centroidNum = 0, centroidDen = 0;
  const hzPerBin = sr / 2048;
  for (let s = 0; s + 2048 <= input.length; s += 4096) {
    magSpectrum(input, s, bandPlan, bandMag);
    for (let k = 1; k < 1024; k++) {
      const f = k * hzPerBin, p = bandMag[k] * bandMag[k];
      for (let b = 0; b < bandE.length; b++) if (f >= bandEdges[b] && f < bandEdges[b + 1]) { bandE[b] += p; break; }
      centroidNum += f * bandMag[k]; centroidDen += bandMag[k];
    }
  }
  const bandTotal = bandE.reduce((a, b) => a + b, 0) || 1;
  progress(0.2);

  // --- downsample to ~11 kHz for rhythm / harmony ---
  const factor = Math.max(1, Math.round(sr / 11025));
  const x = decimate(input, factor);
  const fs = sr / factor;

  // --- onset envelope (1024 FFT, hop 256) + log-band spectrogram for HPSS ---
  const oPlan = fftPlan(1024), oMag = new Float32Array(512);
  const hop = 256, fr = fs / hop;
  const nFrames = Math.max(1, Math.floor((x.length - 1024) / hop));
  const NB = 48;
  const bandOf = new Int16Array(512).fill(-1);
  for (let k = 1; k < 512; k++) {
    const f = (k * fs) / 1024;
    if (f < 30) continue;
    const b = Math.floor((Math.log2(f / 30) / Math.log2(fs / 2 / 30)) * NB);
    bandOf[k] = Math.min(NB - 1, b);
  }
  const spec = new Float32Array(nFrames * NB);
  const onset = new Float32Array(nFrames);
  const prev = new Float32Array(NB);
  for (let f = 0; f < nFrames; f++) {
    magSpectrum(x, f * hop, oPlan, oMag);
    const row = f * NB;
    for (let k = 1; k < 512; k++) { const b = bandOf[k]; if (b >= 0) spec[row + b] += oMag[k] * oMag[k]; }
    let flux = 0;
    for (let b = 0; b < NB; b++) {
      const v = Math.log1p(100 * Math.sqrt(spec[row + b]));
      const d = v - prev[b]; if (d > 0) flux += d;
      prev[b] = v;
    }
    onset[f] = flux;
    if ((f & 1023) === 0) progress(0.2 + 0.3 * (f / nFrames));
  }
  // high-pass the onset envelope (remove slow trend)
  const oenv = new Float32Array(nFrames);
  { const w = Math.round(fr * 0.5); let acc = 0; const q = [];
    for (let i = 0; i < nFrames; i++) { q.push(onset[i]); acc += onset[i]; if (q.length > w) acc -= q.shift(); oenv[i] = Math.max(0, onset[i] - acc / q.length); } }

  // --- HPSS on the log-band spectrogram: percussive share ---
  let hE = 0, pE = 0, hBass = 0, hMid = 0;
  const bandHz = (b) => 30 * Math.pow(fs / 2 / 30, (b + 0.5) / NB);
  { const T = 8, F = 4, colBuf = [], rowBuf = [];
    for (let f = 0; f < nFrames; f += 2) {
      for (let b = 0; b < NB; b++) {
        colBuf.length = 0; rowBuf.length = 0;
        for (let t = Math.max(0, f - T); t <= Math.min(nFrames - 1, f + T); t += 2) colBuf.push(spec[t * NB + b]);
        for (let c = Math.max(0, b - F); c <= Math.min(NB - 1, b + F); c++) rowBuf.push(spec[f * NB + c]);
        const H = median(colBuf), P = median(rowBuf);
        const v = spec[f * NB + b];
        const mh = (H * H) / (H * H + P * P + 1e-12);
        hE += v * mh; pE += v * (1 - mh);
        const hz = bandHz(b);
        if (hz < 250) hBass += v * mh; else if (hz < 2000) hMid += v * mh;
      }
    }
  }
  progress(0.55);

  // --- tempo (autocorrelation with a log-normal prior around 120 BPM) ---
  const minLag = Math.floor((60 / 220) * fr), maxLag = Math.ceil((60 / 50) * fr);
  const ac = new Float32Array(maxLag + 2);
  let mean = 0; for (let i = 0; i < nFrames; i++) mean += oenv[i]; mean /= nFrames || 1;
  for (let lag = minLag; lag <= maxLag + 1; lag++) {
    let s = 0; for (let i = 0; i + lag < nFrames; i++) s += (oenv[i] - mean) * (oenv[i + lag] - mean);
    ac[lag] = s / (nFrames - lag);
  }
  let bestLag = minLag, bestScore = -Infinity;
  for (let lag = minLag + 1; lag <= maxLag; lag++) {
    const bpm = (60 * fr) / lag;
    const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 120) / 0.9, 2));
    const sc = ac[lag] * prior;
    if (sc > bestScore && ac[lag] >= ac[lag - 1] && ac[lag] >= ac[lag + 1]) { bestScore = sc; bestLag = lag; }
  }
  // parabolic refinement
  const a0 = ac[bestLag - 1], a1 = ac[bestLag], a2 = ac[bestLag + 1];
  const off = (a0 - 2 * a1 + a2) ? 0.5 * (a0 - a2) / (a0 - 2 * a1 + a2) : 0;
  const period = bestLag + Math.max(-0.5, Math.min(0.5, off));
  const bpm = (60 * fr) / period;
  const rhythmStrength = a1 / (ac[minLag] > 0 ? Math.max(...ac.slice(minLag)) : 1);

  // --- beat tracking (dynamic programming) ---
  const score = new Float32Array(nFrames), back = new Int32Array(nFrames).fill(-1);
  const alpha = 100;
  let omax = 0; for (let i = 0; i < nFrames; i++) omax = Math.max(omax, oenv[i]);
  const on = oenv.map((v) => v / (omax || 1));
  for (let t = 0; t < nFrames; t++) {
    let best = 0, arg = -1;
    const lo = Math.max(0, Math.floor(t - 2 * period)), hi = Math.floor(t - period / 2);
    for (let tau = lo; tau <= hi; tau++) {
      const v = score[tau] - alpha * Math.pow(Math.log((t - tau) / period), 2) * 0.01;
      if (v > best || arg < 0) { best = v; arg = tau; }
    }
    score[t] = on[t] + (arg >= 0 ? Math.max(0, best) : 0);
    back[t] = arg;
  }
  let last = 0;
  for (let t = Math.max(0, nFrames - Math.ceil(period)); t < nFrames; t++) if (score[t] > score[last]) last = t;
  const beatFrames = [];
  for (let t = last; t >= 0; t = back[t]) { beatFrames.push(t); if (back[t] < 0) break; }
  beatFrames.reverse();
  let beats = beatFrames.map((f) => (f * hop + 512) / fs);
  if (beats.length < 4) { beats = []; for (let t = 0; t < duration; t += 60 / (bpm || 120)) beats.push(t); }
  progress(0.65);

  // --- chroma (4096 FFT, hop 1024 ≈ 93 ms) from spectral peaks, tuning-corrected ---
  // Only peaks that stand out from their ±1 semitone neighbourhood count, so drums,
  // noise and reverb tails add little; a global tuning offset is estimated first so
  // recordings that are not at A=440 still land on the right pitch classes.
  const cPlan = fftPlan(4096), cMag = new Float32Array(2048), cum = new Float64Array(2049);
  const cHop = 1024;
  const cFrames = Math.max(1, Math.floor((x.length - 4096) / cHop));
  const binHz = fs / 4096;
  const kLo = Math.max(2, Math.floor(35 / binHz)), kHi = Math.min(2045, Math.ceil(2100 / binHz));
  const cEnergy = new Float32Array(cFrames);
  function framePeaks(f, cb) {
    magSpectrum(x, f * cHop, cPlan, cMag);
    let e = 0;
    for (let k = 0; k < 2048; k++) { cum[k + 1] = cum[k] + cMag[k]; e += cMag[k] * cMag[k]; }
    cEnergy[f] = e;
    for (let k = kLo; k <= kHi; k++) {
      const m = cMag[k];
      if (m <= cMag[k - 1] || m < cMag[k + 1]) continue;
      const half = Math.max(4, Math.round(k * 0.06));
      const a = Math.max(0, k - half), b = Math.min(2048, k + half + 1);
      const ratio = m / ((cum[b] - cum[a]) / (b - a) + 1e-12);
      if (ratio < 2) continue;
      const l0 = Math.log(cMag[k - 1] + 1e-12), l1 = Math.log(m + 1e-12), l2 = Math.log(cMag[k + 1] + 1e-12);
      const den = l0 - 2 * l1 + l2;
      const d = den < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (l0 - l2)) / den)) : 0;
      cb((k + d) * binHz, Math.sqrt(m) * Math.min(1, Math.log(ratio / 2) / Math.log(4)));
    }
  }
  let tx = 0, ty = 0;
  const tStep = Math.max(1, Math.floor(cFrames / 400));
  for (let f = 0; f < cFrames; f += tStep) framePeaks(f, (hz, sal) => {
    if (hz < 100 || hz > 2000) return;
    const dev = 12 * Math.log2(hz / 440);
    tx += sal * Math.cos(2 * Math.PI * dev); ty += sal * Math.sin(2 * Math.PI * dev);
  });
  const tuning = tx || ty ? Math.atan2(ty, tx) / (2 * Math.PI) : 0; // semitones, −0.5…0.5
  progress(0.7);
  const chroma = new Float32Array(cFrames * 12), bass = new Float32Array(cFrames * 12);
  for (let f = 0; f < cFrames; f++) {
    framePeaks(f, (hz, sal) => {
      const midi = 12 * Math.log2(hz / 440) + 69 - tuning;
      const near = Math.round(midi);
      const w = Math.max(0, 1 - Math.abs(midi - near) * 2.5);
      if (!w) return;
      const pc = ((near % 12) + 12) % 12;
      if (hz >= 80) chroma[f * 12 + pc] += sal * w;
      if (hz < 180) bass[f * 12 + pc] += sal * w * (hz < 135 ? 1 : 0.25); // bass-guitar range
    });
    if ((f & 255) === 0) progress(0.7 + 0.2 * (f / cFrames));
  }
  const frameTime = (f) => (f * cHop + 2048) / fs;

  // beat-synchronous chroma
  const segs = [];
  const grid = [0, ...beats.filter((b) => b > 0.05), duration];
  const globalChroma = new Float64Array(12);
  for (let i = 0; i + 1 < grid.length; i++) {
    const t0 = grid[i], t1 = grid[i + 1];
    const c = new Float64Array(12), bc = new Float64Array(12);
    let e = 0, n = 0;
    for (let f = Math.max(0, Math.floor((t0 * fs - 2048) / cHop)); f < cFrames && frameTime(f) < t1; f++) {
      if (frameTime(f) < t0) continue;
      for (let p = 0; p < 12; p++) { c[p] += chroma[f * 12 + p]; bc[p] += bass[f * 12 + p]; }
      e += cEnergy[f]; n++;
    }
    if (!n) continue;
    const norm = Math.hypot(...c) || 1, bnorm = Math.max(...bc) || 1;
    for (let p = 0; p < 12; p++) { c[p] /= norm; bc[p] /= bnorm; globalChroma[p] += c[p] * Math.sqrt(e / n); }
    segs.push({ t0, t1, c, bc, e: e / n, flat: norm });
  }
  const eMed = median(segs.map((s) => s.e)) || 1;
  const key = detectKey(Array.from(globalChroma));

  // chord candidates
  const states = [];
  for (let r = 0; r < 12; r++) for (const ty of CHORD_TYPES) {
    const tpl = new Float64Array(12);
    ty.iv.forEach((iv, j) => { tpl[(r + iv) % 12] = j === 3 ? 0.7 : 1; });
    const tn = Math.hypot(...tpl);
    for (let p = 0; p < 12; p++) tpl[p] /= tn;
    states.push({ root: r, q: ty.q, w: ty.w, tpl, tones: ty.iv.map((iv) => (r + iv) % 12) });
  }
  const NS = states.length + 1; // last = no chord
  const scale0 = key.mode === 'major' ? MAJ_SCALE : MIN_SCALE;
  const emis = segs.map((s) => {
    const out = new Float64Array(NS);
    for (let i = 0; i < states.length; i++) {
      const st = states[i];
      let d = 0; for (let p = 0; p < 12; p++) d += s.c[p] * st.tpl[p];
      // the bass note says a lot about the chord; diatonic chords are a little more likely
      let bt = 0.24 * s.bc[st.root];
      for (let j = 1; j < st.tones.length; j++) bt += 0.05 * s.bc[st.tones[j]];
      const diat = scale0.includes((st.root - key.tonic + 12) % 12) ? 0.03 : 0;
      out[i] = d * st.w + bt + diat;
    }
    return out;
  });
  // How strongly does the winning chord usually stand out in this recording? Busy mixes
  // give small margins, so the switching threshold is scaled per song: otherwise a
  // dense track would sit on one chord for a whole section.
  const margins = emis.map((o) => {
    const a = Array.from(o.subarray(0, NS - 1)).sort((p, q) => p - q);
    return { top: a[a.length - 1], med: a[a.length >> 1] };
  });
  const S = Math.max(0.02, median(margins.map((m) => m.top - m.med)));
  emis.forEach((o, t) => { o[NS - 1] = margins[t].med + (segs[t].e < eMed * 0.03 ? 3 * S : 0.25 * S); });
  // Viterbi
  const beta = Math.max(6, Math.min(120, 4.2 / S)), switchCost = 2.2;
  let dp = new Float64Array(NS), bp = [];
  if (emis.length) for (let i = 0; i < NS; i++) dp[i] = beta * emis[0][i];
  for (let t = 1; t < emis.length; t++) {
    let bestPrev = 0; for (let i = 1; i < NS; i++) if (dp[i] > dp[bestPrev]) bestPrev = i;
    const nd = new Float64Array(NS), b = new Int16Array(NS);
    for (let i = 0; i < NS; i++) {
      const stay = dp[i], sw = dp[bestPrev] - switchCost;
      if (stay >= sw) { nd[i] = stay; b[i] = i; } else { nd[i] = sw; b[i] = bestPrev; }
      nd[i] += beta * emis[t][i];
    }
    bp.push(b); dp = nd;
  }
  const path = new Array(emis.length);
  if (emis.length) {
    let s = 0; for (let i = 1; i < NS; i++) if (dp[i] > dp[s]) s = i;
    for (let t = emis.length - 1; t >= 0; t--) { path[t] = s; if (t > 0) s = bp[t - 1][s]; }
  }
  // refine key with the chords themselves (diatonic fit + tonic weight), then name chords
  const rawChords = [];
  for (let t = 0; t < segs.length; t++) {
    const st = path[t] === NS - 1 ? null : states[path[t]];
    rawChords.push({ st, dur: segs[t].t1 - segs[t].t0 });
  }
  {
    const cand = [];
    for (let tonic = 0; tonic < 12; tonic++) for (const mode of ['major', 'minor']) {
      const scale = mode === 'major' ? MAJ_SCALE : MIN_SCALE;
      let fit = 0, total = 0;
      for (const { st, dur } of rawChords) {
        if (!st) continue;
        total += dur;
        const deg = (st.root - tonic + 12) % 12;
        const i = scale.indexOf(deg);
        if (i < 0) continue;
        const third = (scale[(i + 2) % 7] - deg + 12) % 12;
        const minorQ = st.q === 'm' || st.q === 'm7' || st.q === 'dim';
        const ok = st.q.startsWith('sus') || (third === 3) === minorQ;
        if (ok) fit += dur;
        if (deg === 0 && ok) fit += dur * 0.6;
        if (mode === 'major' && deg === 7 && ok) fit += dur * 0.2;
        if (mode === 'minor' && deg === 7) fit += dur * 0.2; // V or v in minor
      }
      const kkRot = Array.from({ length: 12 }, (_, i) => (mode === 'major' ? KK_MAJ : KK_MIN)[(i - tonic + 12) % 12]);
      const r = corr(Array.from(globalChroma), kkRot);
      const firstLast = rawChords.filter((c) => c.st);
      let ends = 0;
      for (const c of [firstLast[0], firstLast[firstLast.length - 1]]) if (c && c.st.root === tonic && ((c.st.q === 'm' || c.st.q === 'm7') === (mode === 'minor'))) ends += 0.08;
      cand.push({ tonic, mode, sc: (total ? fit / total : 0) * 0.7 + r * 0.3 + ends, r });
    }
    cand.sort((a, b) => b.sc - a.sc);
    const b = cand[0];
    key.tonic = b.tonic; key.mode = b.mode;
    key.flats = b.mode === 'major' ? [5, 10, 3, 8, 1, 6].includes(b.tonic) : [2, 7, 0, 5, 10, 3].includes(b.tonic);
    key.confidence = Math.max(0, Math.min(1, (b.sc - cand[1].sc) * 5 + 0.3));
  }
  const chords = [];
  for (let t = 0; t < segs.length; t++) {
    const s = path[t];
    const st = s === NS - 1 ? null : states[s];
    const label = st ? chordName(st.root, st.q, key.flats) : 'N';
    const last = chords[chords.length - 1];
    if (last && last.chord === label) last.end = segs[t].t1;
    else chords.push({ start: segs[t].t0, end: segs[t].t1, chord: label, root: st ? st.root : -1, q: st ? st.q : '', roman: st ? romanNumeral(st.root, st.q, key) : '' });
  }

  // time signature guess (3 vs 4) from beat-level accent pattern
  let meter = 4;
  if (beats.length > 24) {
    const acc = beats.map((b) => { const f = Math.round((b * fs - 512) / hop); return on[Math.max(0, Math.min(nFrames - 1, f))] || 0; });
    const ac3 = autocorrAt(acc, 3), ac4 = autocorrAt(acc, 4), ac2 = autocorrAt(acc, 2);
    if (ac3 > ac4 * 1.15 && ac3 > ac2) meter = 3;
  }

  progress(1);

  const share = (v) => v / bandTotal;
  const hpTotal = hE + pE || 1;
  return {
    version: 3,
    tuning: Math.round(tuning * 100),
    duration,
    tempo: Math.round(bpm * 10) / 10,
    rhythmStrength: Math.max(0, Math.min(1, rhythmStrength)),
    meter,
    beats: beats.map((b) => Math.round(b * 1000) / 1000),
    key: { tonic: key.tonic, mode: key.mode, name: `${noteName(key.tonic, key.flats)} ${key.mode === 'major' ? '장조' : '단조'}`, short: noteName(key.tonic, key.flats) + (key.mode === 'minor' ? 'm' : ''), confidence: key.confidence, flats: key.flats },
    chords: chords.map((c) => ({ ...c, start: Math.round(c.start * 1000) / 1000, end: Math.round(c.end * 1000) / 1000 })),
    ...summarizeChords(chords, duration),
    loudness: { rms: db(rms), peak: db(peak), crest: db(peak) - db(rms), range: loudRange },
    brightness: centroidDen ? centroidNum / centroidDen : 0,
    bands: { sub: share(bandE[0]), bass: share(bandE[1]), mid: share(bandE[2]), presence: share(bandE[3]), air: share(bandE[4]) },
    composition: {
      percussion: pE / hpTotal,
      bass: hBass / hpTotal,
      harmony: hMid / hpTotal,
      air: share(bandE[4]) + share(bandE[3]) * 0.3,
    },
    curve: Array.from(curve, (v) => Math.round(v * 1000) / 1000),
  };
}

// most common 4-chord loop and how long each chord sounds
export function summarizeChords(chords, duration) {
  const seq = chords.filter((c) => c.chord !== 'N' && c.end - c.start > 0.4).map((c) => c.chord);
  const loops = new Map();
  for (let i = 0; i + 4 <= seq.length; i++) {
    const k = seq.slice(i, i + 4).join(' – ');
    if (new Set(seq.slice(i, i + 4)).size < 3) continue;
    loops.set(k, (loops.get(k) || 0) + 1);
  }
  const top = [...loops.entries()].sort((a, b) => b[1] - a[1])[0];
  const uniq = new Map();
  for (const c of chords) if (c.chord !== 'N') uniq.set(c.chord, (uniq.get(c.chord) || 0) + (c.end - c.start));
  return {
    progression: top && top[1] >= 2 ? top[0] : null,
    chordUsage: [...uniq.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([chord, sec]) => ({ chord, share: sec / duration })),
  };
}

function autocorrAt(a, lag) {
  let s = 0, n = 0; const m = a.reduce((x, y) => x + y, 0) / a.length;
  for (let i = 0; i + lag < a.length; i++) { s += (a[i] - m) * (a[i + lag] - m); n++; }
  return n ? s / n : 0;
}

// ---------- the user's corrections ----------
const overlap = (a, b) => Math.min(a.end, b.end) - Math.max(a.start, b.start);
/** Edits are stored by time range, so they still land on the right chord if a later analysis moves a boundary. */
export function applyChordEdits(an, edits) {
  if (!edits?.length) return an;
  const chords = an.chords.map((c) => {
    const e = edits.find((x) => overlap(x, c) > 0.5 * Math.max(c.end - c.start, x.end - x.start));
    if (!e || (e.root === c.root && e.q === c.q)) return c;
    const auto = { root: c.root, q: c.q };
    if (e.root < 0) return { ...c, chord: 'N', root: -1, q: '', roman: '', auto };
    return { ...c, chord: chordName(e.root, e.q, an.key.flats), root: e.root, q: e.q, roman: romanNumeral(e.root, e.q, an.key), auto };
  });
  return { ...an, chords, ...summarizeChords(chords, an.duration) };
}
