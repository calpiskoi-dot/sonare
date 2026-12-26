// Demo library: fictional albums with generated covers and synthesized audio,
// so the app can be tried without importing music.

const ALBUMS = [
  { album: 'Night Harbor', artist: 'Lumen Quartet', year: 2019, genre: 'Jazz', rate: 96000, bits: 24, seed: 11, key: 57,
    titles: ['Blue Lanterns', 'Harbor Lights', 'Slow Tide', 'Midnight Ferry', 'Last Call'] },
  { album: '새벽의 정원', artist: '윤하늘', year: 2022, genre: 'Ambient', rate: 48000, bits: 24, seed: 23, key: 62,
    titles: ['안개', '첫 빛', '이슬', '정원의 숨', '머무름'] },
  { album: 'Paper Satellites', artist: 'The Quiet Hours', year: 2016, genre: 'Indie Rock', rate: 44100, bits: 16, seed: 37, key: 64,
    titles: ['Orbit', 'Static Bloom', 'Paper Satellites', 'Low Earth', 'Reentry'] },
  { album: 'Études in Grey', artist: 'Mira Solenne', year: 2014, genre: 'Classical', rate: 96000, bits: 24, seed: 41, key: 60, composer: 'Mira Solenne',
    titles: ['Étude I. Andante', 'Étude II. Lento', 'Étude III. Moderato', 'Étude IV. Adagio', 'Étude V. Allegretto'] },
  { album: 'Concrete Summer', artist: 'Arden Vale', year: 2021, genre: 'Electronic', rate: 44100, bits: 16, seed: 53, key: 55,
    titles: ['Heatwave', 'Rooftops', 'Neon Rain', 'Underpass', 'Afterglow'] },
  { album: '도시의 밤', artist: '서윤 & 민재', year: 2023, genre: 'R&B', rate: 48000, bits: 16, seed: 67, key: 59,
    titles: ['한강', '불빛', '늦은 버스', '창가에서', '다시 아침'] },
];
const DUR = 30;
// Original sample lyrics for the demo album '도시의 밤' (synced, 30-second tracks)
const DEMO_LYRICS = [
  ['강물 위로 번지는 불빛', '오늘도 우린 말이 없지만', '바람이 대신 노래해', '천천히, 아주 천천히', '이 밤이 끝나지 않게', ''],
  ['창문마다 켜진 작은 별', '누군가의 하루가 저물어', '나는 그 빛을 세어 봐', '하나, 둘, 너의 이름', '불빛 속에 숨겨 둘게', ''],
  ['마지막 버스를 기다려', '졸린 눈으로 본 거리', '흔들리는 창에 기대', '집으로 가는 길이 좋아', '네가 생각나서 좋아', ''],
  ['창가에 앉아 비를 봐', '흐려진 유리 너머로', '지나간 계절이 보여', '조금 더 머물러 줄래', '이 노래가 끝날 때까지', ''],
  ['다시 아침이 오면', '어젯밤 얘기는 잊어도 돼', '햇살이 문을 두드려', '우린 또 걸어갈 거야', '도시의 밤을 지나서', ''],
];

export function demoTracks() {
  const out = [];
  const now = Date.now();
  ALBUMS.forEach((a, ai) => {
    a.titles.forEach((title, i) => {
      out.push({
        id: `demo:${ai}:${i}`, root: 'demo', path: `${a.artist}/${a.album}/${i + 1}.wav`, size: 0, mtime: 0,
        title, artist: a.artist, albumArtist: a.artist, album: a.album, trackNo: i + 1, discNo: 1, year: a.year,
        genres: [a.genre], composer: a.composer || a.artist, duration: DUR, codec: 'WAV', sampleRate: a.rate, bitDepth: a.bits,
        channels: 2, bitrate: Math.round((a.rate * a.bits * 2) / 1000), lossless: true, rgTrack: -2 - ((i * 7) % 5) / 2, rgAlbum: -3,
        addedAt: now - ai * 86400000 * 3 - i * 1000, plays: 0, lastPlayed: 0, fav: false, tags: [], albumTags: [], albumFav: false,
        coverSeed: a.seed, demoKey: a.key + (i % 3) * 2, demoSeed: a.seed * 10 + i,
        demoLyrics: ai === 5 ? DEMO_LYRICS[i].map((l, k) => `[00:${String(2 + k * 5).padStart(2, '0')}.00]${l}`).join('\n') : null,
      });
    });
  });
  return out;
}

function rng(seed) {
  let s = (Math.imul(seed + 1, 2654435761) ^ 0x9e3779b9) >>> 0;
  const f = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  for (let i = 0; i < 8; i++) f();
  return f;
}

export async function demoCover(seed, title, artist) {
  const size = 600;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const r = rng(seed);
  const hue = Math.floor((seed * 137.5 + r() * 30) % 360);
  const grad = g.createLinearGradient(0, 0, size, size);
  grad.addColorStop(0, `hsl(${hue} 45% ${18 + r() * 20}%)`);
  grad.addColorStop(1, `hsl(${(hue + 40 + r() * 80) % 360} 50% ${30 + r() * 25}%)`);
  g.fillStyle = grad; g.fillRect(0, 0, size, size);
  const style = seed % 3;
  for (let i = 0; i < 14; i++) {
    g.globalAlpha = 0.08 + r() * 0.25;
    g.fillStyle = `hsl(${(hue + r() * 120) % 360} 70% ${50 + r() * 30}%)`;
    g.strokeStyle = g.fillStyle;
    if (style === 0) { g.beginPath(); g.arc(r() * size, r() * size, 20 + r() * 180, 0, Math.PI * 2); g.fill(); }
    else if (style === 1) { g.lineWidth = 2 + r() * 10; g.beginPath(); const y = r() * size; g.moveTo(0, y); g.bezierCurveTo(size / 3, y + (r() - 0.5) * 300, size * 2 / 3, y + (r() - 0.5) * 300, size, y + (r() - 0.5) * 100); g.stroke(); }
    else { g.fillRect(r() * size, r() * size, 30 + r() * 200, 4 + r() * 60); }
  }
  g.globalAlpha = 1;
  g.fillStyle = 'rgba(255,255,255,0.92)';
  g.font = '600 38px Georgia, "Noto Serif KR", serif';
  g.fillText(title, 40, size - 80, size - 80);
  g.font = '400 24px -apple-system, "Segoe UI", "Malgun Gothic", sans-serif';
  g.fillStyle = 'rgba(255,255,255,0.7)';
  g.fillText(artist, 40, size - 44, size - 80);
  return new Promise((res) => c.toBlob(res, 'image/jpeg', 0.88));
}

// Simple generative piece: pad chords + arpeggio, written as a PCM WAV blob.
export async function demoAudio(t) {
  const sr = t.sampleRate || 44100, bits = t.bitDepth || 16, ch = 2;
  const n = Math.floor(sr * (t.duration || DUR));
  const L = new Float32Array(n), R = new Float32Array(n);
  const r = rng(t.demoSeed || 1);
  const base = t.demoKey || 60;
  const mtof = (m) => 440 * 2 ** ((m - 69) / 12);
  const prog = [[0, 4, 7, 11], [-3, 0, 4, 7], [5, 9, 12, 16], [7, 11, 14, 17]];
  const order = [0, 1, 2, 3].sort(() => r() - 0.5);
  const barLen = (t.duration || DUR) / 8;
  const genre = (t.genres || [])[0];
  const bright = genre === 'Electronic' ? 1.6 : genre === 'Ambient' ? 0.6 : 1;
  for (let bar = 0; bar < 8; bar++) {
    const chord = prog[order[bar % 4]];
    const s0 = Math.floor(bar * barLen * sr), s1 = Math.min(n, Math.floor((bar + 1) * barLen * sr) + Math.floor(sr * 0.6));
    for (const [vi, iv] of chord.entries()) {
      const f = mtof(base - 12 + iv);
      const pan = 0.3 + vi * 0.15;
      for (let s = s0; s < s1; s++) {
        const tt = (s - s0) / sr;
        const env = Math.min(1, tt / 0.8) * Math.min(1, (s1 - s) / (sr * 0.6));
        const v = (Math.sin(2 * Math.PI * f * tt) + 0.3 * Math.sin(4 * Math.PI * f * tt) * bright) * env * 0.06;
        L[s] += v * (1 - pan); R[s] += v * pan;
      }
    }
    // arpeggio
    const steps = 8;
    for (let k = 0; k < steps; k++) {
      const note = base + chord[Math.floor(r() * chord.length)] + (r() > 0.6 ? 12 : 0);
      const f = mtof(note);
      const st = s0 + Math.floor((k * barLen * sr) / steps);
      const len = Math.floor(sr * 0.9);
      const pan = r();
      for (let s = st; s < Math.min(n, st + len); s++) {
        const tt = (s - st) / sr;
        const env = Math.exp(-tt * 4) * Math.min(1, tt * 200);
        const v = Math.sin(2 * Math.PI * f * tt + Math.sin(2 * Math.PI * f * 2 * tt) * 0.5 * bright) * env * 0.09;
        L[s] += v * (1 - pan); R[s] += v * pan;
      }
    }
  }
  // fade out
  const fo = Math.floor(sr * 2);
  for (let s = n - fo; s < n; s++) { const g = (n - s) / fo; L[s] *= g; R[s] *= g; }
  const bps = bits / 8;
  const buf = new ArrayBuffer(44 + n * ch * bps);
  const v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + n * ch * bps, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, ch, true); v.setUint32(24, sr, true);
  v.setUint32(28, sr * ch * bps, true); v.setUint16(32, ch * bps, true); v.setUint16(34, bits, true);
  w(36, 'data'); v.setUint32(40, n * ch * bps, true);
  let o = 44;
  const max = 2 ** (bits - 1) - 1;
  for (let s = 0; s < n; s++) {
    for (const x of [L[s], R[s]]) {
      const q = Math.max(-1, Math.min(1, x)) * max | 0;
      if (bits === 16) { v.setInt16(o, q, true); o += 2; }
      else { v.setUint8(o, q & 255); v.setUint8(o + 1, (q >> 8) & 255); v.setUint8(o + 2, (q >> 16) & 255); o += 3; }
    }
  }
  return new Blob([buf], { type: 'audio/wav' });
}

// Main-thread side: runs demoAudio in a worker; requests for a song already being made share the result.
let worker = null;
const jobs = new Map();
export function demoAudioFile(t) {
  if (jobs.has(t.id)) return jobs.get(t.id).promise;
  if (!worker) {
    worker = new Worker(new URL('./demo-worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => {
      const job = jobs.get(data.id);
      jobs.delete(data.id);
      if (data.error) job?.reject(new Error(data.error)); else job?.resolve(data.blob);
    };
  }
  const job = {};
  job.promise = new Promise((resolve, reject) => { job.resolve = resolve; job.reject = reject; });
  jobs.set(t.id, job);
  const { id, sampleRate, bitDepth, duration, demoSeed, demoKey, genres } = t;
  worker.postMessage({ id, track: { sampleRate, bitDepth, duration, demoSeed, demoKey, genres } });
  return job.promise;
}
