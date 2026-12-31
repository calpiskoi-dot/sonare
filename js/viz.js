// Now Playing spectrum bars.
//
// The Web Audio clock advances in bursts (one hardware buffer at a time, often 20-100 ms), so
// AnalyserNode.getByteFrequencyData returns the same picture for several frames and then jumps.
// Instead we read the raw samples and slide our own FFT window through them with the display clock,
// so every frame has new data whatever the refresh rate (60-540 Hz).
import { getAnalyser, player } from './player.js';

const BARS = 96, N = 2048;
const FFT_INTERVAL = 4;             // ms; above 250 Hz the easing fills the frames in between
const ATTACK = 28, RELEASE = 110;   // ms, time based so the motion is the same at any refresh rate

// ---------- FFT ----------
const cos = new Float32Array(N / 2), sin = new Float32Array(N / 2), win = new Float32Array(N), rev = new Uint16Array(N);
for (let i = 0; i < N / 2; i++) { cos[i] = Math.cos((2 * Math.PI * i) / N); sin[i] = Math.sin((2 * Math.PI * i) / N); }
for (let i = 0; i < N; i++) {
  win[i] = 0.42 - 0.5 * Math.cos((2 * Math.PI * i) / N) + 0.08 * Math.cos((4 * Math.PI * i) / N);
  rev[i] = (rev[i >> 1] >> 1) | (i & 1 ? N / 2 : 0);
}
const re = new Float32Array(N), im = new Float32Array(N);
function fft(src, at) {
  for (let i = 0; i < N; i++) { re[rev[i]] = src[at + i] * win[i]; }
  im.fill(0);
  for (let half = 1; half < N; half *= 2) {
    const step = N / 2 / half;
    for (let i = 0; i < N; i += half * 2) {
      for (let j = 0, k = 0; j < half; j++, k += step) {
        const a = i + j, b = a + half;
        const xr = re[b] * cos[k] + im[b] * sin[k], xi = im[b] * cos[k] - re[b] * sin[k];
        re[b] = re[a] - xr; im[b] = im[a] - xi;
        re[a] += xr; im[a] += xi;
      }
    }
  }
}
// same scale as getByteFrequencyData: -100..-30 dB → 0..1
const level = (bin) => Math.max(0, Math.min(1, (20 * Math.log10(Math.hypot(re[bin], im[bin]) / N + 1e-9) + 100) / 70));
const pos = Float32Array.from({ length: BARS }, (_, i) => 2 * Math.pow((N / 2) * 0.36, i / BARS));

// ---------- animation ----------
const target = new Float32Array(BARS), mid = new Float32Array(BARS), shown = new Float32Array(BARS);
let raf = 0, cv = null, g = null, sizer = null, w = 0, h = 0;
let samples = null, clock = 0, last = 0, lastFft = 0;

function analyse(an, now, dt) {
  const { currentTime, sampleRate } = an.context;
  if (samples?.length !== an.fftSize) samples = new Float32Array(an.fftSize);
  // follow the display clock; it runs a hair fast and is held at the newest sample, so it never drifts behind
  clock = Math.min(currentTime, clock + (dt / 1000) * 1.002);
  const oldest = currentTime - (samples.length - N) / sampleRate;
  if (clock < oldest) clock = oldest;
  if (now - lastFft < FFT_INTERVAL - 0.5) return;
  lastFft = now;
  an.getFloatTimeDomainData(samples);
  fft(samples, Math.max(0, Math.min(samples.length - N, samples.length - N - Math.round((currentTime - clock) * sampleRate))));
  for (let i = 0; i < BARS; i++) {
    const b = Math.floor(pos[i]), f = pos[i] - b;
    const v = level(b) * (1 - f) + level(b + 1) * f;
    target[i] = v * v;
  }
}

function frame(now) {
  raf = 0;
  const an = getAnalyser();
  if (!an || !cv?.isConnected) return;
  const dt = Math.max(0, Math.min(100, now - last));
  last = now;
  if (player.playing) analyse(an, now, dt); else target.fill(0);
  let moving = player.playing;
  g.clearRect(0, 0, w, h);
  g.beginPath();
  const bw = w / BARS;
  for (let i = 0; i < BARS; i++) {
    // two easing stages: speed changes gradually too, not just position
    const k = 1 - Math.exp(-dt / ((target[i] > mid[i] ? ATTACK : RELEASE) / 2));
    mid[i] += (target[i] - mid[i]) * k;
    shown[i] += (mid[i] - shown[i]) * (1 - Math.exp(-dt / (ATTACK / 2)));
    if (shown[i] > 0.0005) moving = true;
    const x = Math.round(i * bw) + 1, bh = shown[i] * h; // fractional height: antialiased, so slow moves don't step
    g.rect(x, h - bh, Math.round((i + 1) * bw) - 1 - x, bh);
  }
  g.fill();
  if (moving) raf = requestAnimationFrame(frame);
}

/** Start drawing if there is something to draw; the loop ends by itself once paused and settled. */
export function kickViz() {
  if (raf || !cv?.isConnected || !getAnalyser()) return;
  last = performance.now();
  raf = requestAnimationFrame(frame);
}
export function mountViz(canvas) {
  stopViz();
  cv = canvas;
  g = cv.getContext('2d');
  const resize = () => {
    // setting a canvas size reallocates it, so only do it when the size really changed
    const r = Math.min(2, devicePixelRatio || 1);
    const nw = Math.max(1, Math.round(cv.clientWidth * r)), nh = Math.max(1, Math.round(cv.clientHeight * r));
    if (nw !== w || nh !== h || cv.width !== nw || cv.height !== nh) { w = cv.width = nw; h = cv.height = nh; }
    g.fillStyle = 'rgba(255,255,255,0.5)';
    kickViz();
  };
  sizer = new ResizeObserver(resize);
  sizer.observe(cv);
  resize();
}
export function stopViz() {
  cancelAnimationFrame(raf); raf = 0;
  sizer?.disconnect(); sizer = null; cv = null;
}

// ---------- backdrop ----------
/**
 * Paint a blurred, darkened cover once into a tiny canvas that CSS scales up. A live CSS blur() behind
 * the bars is recomputed on the GPU for every frame, which is what limits high refresh rate displays.
 */
export async function paintBackdrop(canvas, url, { blur = 80, over = Math.max(innerWidth, innerHeight) + 160, saturate = 1.4, brightness = 0.55 } = {}) {
  const img = new Image();
  img.src = url;
  try { await img.decode(); } catch { return; }
  if (!canvas.isConnected) return;
  const S = 96;
  canvas.width = canvas.height = S;
  const c = canvas.getContext('2d', { willReadFrequently: true });
  const side = Math.min(img.naturalWidth, img.naturalHeight);
  c.imageSmoothingQuality = 'high';
  c.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, S, S);
  const data = c.getImageData(0, 0, S, S), px = data.data;
  const sigma = (blur * S) / over; // in screen px, on a picture shown `over` px wide
  const R = Math.ceil(sigma * 3), kern = [];
  for (let i = -R; i <= R; i++) kern.push(Math.exp(-(i * i) / (2 * sigma * sigma)));
  const sum = kern.reduce((a, b) => a + b, 0);
  let a = Float32Array.from(px), b = new Float32Array(a.length);
  for (const [dx, dy] of [[1, 0], [0, 1]]) {
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) for (let ch = 0; ch < 3; ch++) {
      let v = 0;
      for (let i = -R; i <= R; i++) {
        const xx = Math.max(0, Math.min(S - 1, x + i * dx)), yy = Math.max(0, Math.min(S - 1, y + i * dy));
        v += a[(yy * S + xx) * 4 + ch] * kern[i + R];
      }
      b[(y * S + x) * 4 + ch] = v / sum;
    }
    [a, b] = [b, a];
  }
  for (let i = 0; i < px.length; i += 4) {
    const l = 0.213 * a[i] + 0.715 * a[i + 1] + 0.072 * a[i + 2];
    for (let ch = 0; ch < 3; ch++) px[i + ch] = Math.max(0, Math.min(255, l + (a[i + ch] - l) * saturate)) * brightness;
    px[i + 3] = 255;
  }
  c.putImageData(data, 0, 0);
  const at = ((S - 12) * S + S / 2) * 4; // the bottom edge, for the strip below the page on some iPhones
  return [px[at], px[at + 1], px[at + 2]];
}
