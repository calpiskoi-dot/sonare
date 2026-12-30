// Playback engine: queue, transport, near-gapless preloading, DSP (EQ + leveling),
// radio continuation, signal path, output devices, Media Session.
import { lib, getTrackFile, isCloudTrack, markPlayed, norm, splitArtists } from './library.js';
import { trackOf, coverUrl } from './youtube.js';
import { isYouTubeId } from './youtube-core.js';
import { ytMedia } from './youtube-player.js';

export const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

export const EQ_FREQS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
export const EQ_PRESETS = {
  '플랫': [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  '저음 강조': [5, 4, 3, 1, 0, 0, 0, 0, 0, 0],
  '고음 강조': [0, 0, 0, 0, 0, 1, 2, 3, 4, 5],
  '보컬': [-2, -1, 0, 2, 3, 3, 2, 1, 0, -1],
  '라우드니스': [5, 3, 1, 0, -1, -1, 0, 1, 3, 4],
  '클래식': [3, 2, 1, 0, 0, 0, 0, 1, 2, 3],
  '재즈': [3, 2, 1, 2, -1, -1, 0, 1, 2, 3],
  '헤드폰 (하만 근사)': [4, 3.5, 2, 0, -1, 0, 1.5, 2.5, -1, -2],
};

const listeners = new Set();
const emit = (type) => { for (const fn of listeners) fn(type); };

const saved = JSON.parse(localStorage.getItem('sonare.player') || '{}');

export const player = {
  queue: saved.queue || [],
  radioFrom: saved.radioFrom ?? -1, // queue index where radio picks start
  index: saved.index ?? -1,
  playing: false,
  loading: false,
  fetching: false, // waiting noticeably long for the file, e.g. while iCloud downloads it
  shuffle: !!saved.shuffle,
  repeat: saved.repeat || 'off', // off | all | one
  radio: saved.radio ?? true,
  volume: saved.volume ?? 0.8,
  muted: false,
  sinkId: saved.sinkId || '',
  dsp: Object.assign({ enabled: !isIOS, eqOn: false, eq: [...EQ_PRESETS['플랫']], eqPreset: '플랫', preamp: 0, leveling: 'off', headroom: true }, saved.dsp || {}),
  history: saved.history || [],
  error: null,
  on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  get current() { return trackOf(this.queue[this.index]) || null; },
  get time() { return holdsCurrent() && media[cur].readyState ? media[cur].currentTime || 0 : restorePos; },
  get duration() { const d = holdsCurrent() ? media[cur].duration : NaN; return isFinite(d) && d > 0 ? d : this.current?.duration || 0; },
};

// ---------- elements ----------
const els = [new Audio(), new Audio()];
for (const e of els) { e.preload = 'auto'; e.crossOrigin = 'anonymous'; e.setAttribute('playsinline', ''); }
const YT_SLOT = 2; // YouTube songs play in YouTube's own player, outside the DSP graph
const media = [...els, ytMedia];
let cur = 0;
const urls = [null, null];
let preparedId = [null, null, null];
// while a file is on its way the element still holds the previous song
const holdsCurrent = () => !!media[cur].src && preparedId[cur] === player.queue[player.index];
let counted = false;
let restorePos = saved.position || 0;

function persist() {
  localStorage.setItem('sonare.player', JSON.stringify({
    queue: player.queue, index: player.index, radioFrom: player.radioFrom, shuffle: player.shuffle, repeat: player.repeat,
    radio: player.radio, volume: player.volume, dsp: player.dsp, sinkId: player.sinkId, position: player.time,
    history: player.history.slice(0, 200),
  }));
}
setInterval(() => player.playing && persist(), 5000);
addEventListener('pagehide', persist);

// ---------- DSP graph ----------
let ctx = null, chainIn = null, filters = [], preampNode, masterNode, analyser;
const levelNodes = [null, null];

function ensureGraph() {
  if (ctx || !player.dsp.enabled) return;
  const AC = window.AudioContext || window.webkitAudioContext;
  ctx = new AC({ latencyHint: 'playback' });
  chainIn = ctx.createGain();
  let node = chainIn;
  filters = EQ_FREQS.map((f, i) => {
    const b = ctx.createBiquadFilter();
    b.type = i === 0 ? 'lowshelf' : i === EQ_FREQS.length - 1 ? 'highshelf' : 'peaking';
    b.frequency.value = f; b.Q.value = 1.1;
    node.connect(b); node = b;
    return b;
  });
  preampNode = ctx.createGain(); node.connect(preampNode);
  masterNode = ctx.createGain(); preampNode.connect(masterNode);
  analyser = ctx.createAnalyser(); analyser.fftSize = 32768; // viz.js slides its own window through these samples
  masterNode.connect(analyser); analyser.connect(ctx.destination);
  els.forEach((e, i) => {
    const src = ctx.createMediaElementSource(e);
    levelNodes[i] = ctx.createGain();
    src.connect(levelNodes[i]); levelNodes[i].connect(chainIn);
  });
  if (player.sinkId && ctx.setSinkId) ctx.setSinkId(player.sinkId).catch(() => {});
  applyDsp();
}
export function getAnalyser() { return analyser; }
export function graphActive() { return !!ctx; }
export function contextRate() { return ctx?.sampleRate || null; }

function levelGainDb(t, el) {
  if (!t || player.dsp.leveling === 'off') return 0;
  const g = player.dsp.leveling === 'album' ? (t.rgAlbum ?? t.rgTrack) : (t.rgTrack ?? t.rgAlbum);
  return g ?? 0;
}
function eqHeadroom() {
  if (!player.dsp.eqOn || !player.dsp.headroom) return 0;
  return -Math.max(0, ...player.dsp.eq);
}

export function applyDsp() {
  const d = player.dsp;
  const vol = player.muted ? 0 : player.volume;
  if (ctx) {
    filters.forEach((f, i) => { f.gain.value = d.eqOn ? d.eq[i] : 0; });
    preampNode.gain.value = 10 ** (((d.eqOn ? d.preamp : 0) + eqHeadroom()) / 20);
    masterNode.gain.value = vol * vol; // perceptual curve
    els.forEach((e, i) => {
      e.volume = 1;
      const t = lib.tracks.get(preparedId[i]);
      if (levelNodes[i]) levelNodes[i].gain.value = 10 ** (levelGainDb(t) / 20);
    });
  } else {
    els.forEach((e, i) => {
      const t = lib.tracks.get(preparedId[i]);
      e.volume = Math.min(1, vol * vol * 10 ** (Math.min(0, levelGainDb(t)) / 20));
    });
  }
  ytMedia.volume = vol * vol;
  persist();
  emit('dsp');
}
export function setDsp(patch) {
  Object.assign(player.dsp, patch);
  if (player.dsp.enabled) ensureGraph();
  applyDsp();
}

// ---------- loading ----------
const pending = [null, null, null]; // the file each element is waiting for; a newer request replaces it
function prepare(slot, t) {
  if (pending[slot]?.id === t.id) return pending[slot].done;
  pending[slot] = null;
  if (preparedId[slot] === t.id && media[slot].src) return Promise.resolve();
  const job = { id: t.id };
  job.done = fetchInto(slot, t, job).finally(() => { if (pending[slot] === job) pending[slot] = null; });
  pending[slot] = job;
  return job.done;
}
async function fetchInto(slot, t, job) {
  if (slot === YT_SLOT) { preparedId[slot] = t.id; ytMedia.src = t.videoId; return; }
  const file = await getTrackFile(t);
  if (pending[slot] !== job) return; // files can arrive out of order when one is slow to read
  if (urls[slot]) URL.revokeObjectURL(urls[slot]);
  urls[slot] = URL.createObjectURL(file);
  preparedId[slot] = t.id;
  els[slot].src = urls[slot];
  els[slot].load();
}

let loadSeq = 0;
async function loadIndex(i, autoplay = true, startAt = 0) {
  if (i < 0 || i >= player.queue.length) return;
  const seq = ++loadSeq;
  player.fetching = false;
  restorePos = startAt;
  player.index = i;
  player.error = null;
  counted = false;
  const t = player.current;
  emit('track');
  if (!t) return;
  player.loading = true; emit('state');
  try {
    // if another element already holds this track (preloaded), swap to it
    const other = t.yt ? -1 : [0, 1].find((s) => s !== cur && preparedId[s] === t.id && els[s].src) ?? -1;
    media[cur].pause();
    if (other >= 0) {
      pending[other] = null;
      cur = other;
    } else {
      if (t.yt) cur = YT_SLOT; else if (cur === YT_SLOT) cur = 0;
      const slow = setTimeout(() => { if (seq === loadSeq) { player.fetching = true; emit('state'); } }, 400);
      try { await prepare(cur, t); } finally { clearTimeout(slow); if (seq === loadSeq) player.fetching = false; }
      if (seq !== loadSeq) return; // another track was picked meanwhile
    }
    const from = restorePos; // may have been moved while the file was on its way
    if (!from && media[cur].readyState > 0) media[cur].currentTime = 0;
    if (from) {
      const e = media[cur];
      const seek = () => { e.currentTime = from; };
      if (e.readyState >= 1 || t.yt) seek(); else e.addEventListener('loadedmetadata', seek, { once: true });
    }
    applyDsp();
    if (autoplay) {
      if (ctx?.state === 'suspended' && !t.yt) await ctx.resume();
      await media[cur].play();
    }
  } catch (err) {
    if (seq !== loadSeq) return;
    console.warn(err);
    player.error = err.name === 'NotSupportedError' ? '이 브라우저에서 재생할 수 없는 형식입니다' : (err.message || String(err));
    player.playing = false;
  }
  if (seq !== loadSeq) return;
  player.loading = false;
  updateMediaSession();
  persist();
  emit('state');
  fetchAhead();
}

// iCloud songs take a while to arrive, so get the next two while this one plays
let aheadTimer = null;
function fetchAhead() {
  clearTimeout(aheadTimer);
  aheadTimer = setTimeout(async () => {
    const seq = loadSeq;
    if (player.error || player.loading || !holdsCurrent() || player.repeat === 'one') return;
    for (const id of player.queue.slice(player.index + 1, player.index + 3)) {
      const t = lib.tracks.get(id);
      if (!t || !isCloudTrack(t)) continue;
      await getTrackFile(t).catch(() => {}); // it is tried again, with a message, when its turn comes
      if (seq !== loadSeq) return;
    }
  }, 1000);
}
lib.on((type, tracks) => {
  if (type !== 'dropped') return;
  const ids = new Set(tracks.map((t) => t.id));
  for (let i = player.queue.length - 1; i >= 0; i--) if (ids.has(player.queue[i])) removeFromQueue(i);
});
player.on((type) => { if (type === 'queue') fetchAhead(); });
lib.on((type) => { if (type === 'tags' || type === 'art') { updateMediaSession(); applyDsp(); } });

function nextIndex(manual) {
  if (player.repeat === 'one' && !manual) return player.index;
  if (player.index + 1 < player.queue.length) return player.index + 1;
  if (player.repeat === 'all' && player.queue.length) return 0;
  if (player.radio) {
    const added = radioPicks(8);
    if (added.length) {
      if (player.radioFrom < 0 || player.radioFrom > player.queue.length) player.radioFrom = player.queue.length;
      player.queue.push(...added);
      emit('queue');
      return player.index + 1;
    }
  }
  return -1;
}

function bindEvents(e, slot) {
  e.addEventListener('play', () => { if (slot === cur) { player.playing = true; if (e === ytMedia) player.error = null; emit('state'); setPlaybackState(); } });
  e.addEventListener('pause', () => { if (slot === cur) { player.playing = false; emit('state'); setPlaybackState(); persist(); } });
  e.addEventListener('timeupdate', () => {
    if (slot !== cur || !holdsCurrent()) return;
    emit('time');
    const t = player.current;
    if (!t) return;
    if (!counted && !t.yt && e.currentTime > Math.min(30, (player.duration || 60) / 2)) {
      counted = true;
      markPlayed(t);
      player.history.unshift({ id: t.id, at: Date.now() });
      player.history = player.history.slice(0, 500);
    }
    // preload next track ~20s before the end
    const remaining = player.duration - e.currentTime;
    if (remaining < 20 && player.repeat !== 'one') {
      const ni = player.index + 1 < player.queue.length ? player.index + 1 : player.repeat === 'all' ? 0 : -1;
      const nt = lib.tracks.get(player.queue[ni]), spare = cur === YT_SLOT ? 0 : 1 - cur;
      if (nt && preparedId[spare] !== nt.id) prepare(spare, nt).then(applyDsp).catch(() => {});
    }
    if ('mediaSession' in navigator && navigator.mediaSession.setPositionState && player.duration) {
      try { navigator.mediaSession.setPositionState({ duration: player.duration, position: Math.min(e.currentTime, player.duration), playbackRate: 1 }); } catch { /* ignore */ }
    }
  });
  e.addEventListener('ended', () => {
    if (slot !== cur) return;
    const ni = nextIndex(false);
    if (ni < 0) { player.playing = false; emit('state'); return; }
    if (ni === player.index) { e.currentTime = 0; e.play(); counted = false; return; }
    loadIndex(ni, true);
  });
  e.addEventListener('error', () => {
    if (slot !== cur || !e.src) return;
    player.error = e === ytMedia ? e.message : '재생 오류: 이 브라우저가 해당 파일을 디코딩하지 못했습니다';
    player.playing = false; player.loading = false;
    emit('state');
    if (e === ytMedia && player.index + 1 < player.queue.length) { // deleted or not allowed here: go on after the message was readable
      const seq = loadSeq;
      setTimeout(() => { if (seq === loadSeq && player.error && !player.playing) next(); }, 3000);
    }
  });
  e.addEventListener('blocked', () => { if (slot === cur) { player.error = e.message; player.playing = false; emit('state'); } });
  e.addEventListener('loadedmetadata', () => { if (slot === cur) emit('time'); });
}
media.forEach(bindEvents);

// ---------- public transport ----------
export async function playTracks(ids, start = 0, opts = {}) {
  if (!ids.length) return;
  let q = [...ids];
  let s = start;
  if (opts.shuffle || (player.shuffle && opts.shuffle !== false)) {
    if (opts.shuffle) q = shuffleArr(q);
    else q = [q[s], ...shuffleArr(q.filter((_, i) => i !== s))];
    s = 0;
    if (opts.shuffle) { player.shuffle = true; }
  }
  player.queue = q;
  player.radioFrom = -1;
  emit('queue');
  await loadIndex(s, true);
}
export function playNext(ids) {
  if (player.index < 0) return playTracks(ids);
  player.queue.splice(player.index + 1, 0, ...ids);
  if (player.radioFrom > player.index) player.radioFrom += ids.length;
  emit('queue'); persist();
}
export function addToQueue(ids) {
  if (player.index < 0) return playTracks(ids);
  const at = player.radioFrom > player.index ? player.radioFrom : player.queue.length;
  player.queue.splice(at, 0, ...ids);
  if (player.radioFrom > player.index) player.radioFrom += ids.length;
  emit('queue'); persist();
}
export async function startRadio(seedIds) {
  const picks = radioPicks(10, seedIds);
  const ids = [...seedIds.slice(0, 1), ...picks.filter((p) => p !== seedIds[0])];
  await playTracks(ids, 0, { shuffle: false });
  player.radioFrom = 1;
  player.radio = true;
  emit('queue');
}
export async function toggle() {
  if (player.index < 0) {
    const all = [...lib.tracks.keys()];
    if (all.length) return playTracks(shuffleArr(all));
    return;
  }
  const e = media[cur];
  if (player.loading && !holdsCurrent()) return; // it starts by itself once the file is here
  if (!holdsCurrent()) return loadIndex(player.index, true, restorePos);
  if (e.paused) { if (ctx?.state === 'suspended' && e !== ytMedia) await ctx.resume(); e.play().catch((err) => { player.error = err.message; emit('state'); }); }
  else e.pause();
}
export function pause() { media[cur].pause(); }
export function next() { const ni = nextIndex(true); if (ni >= 0) loadIndex(ni, true); }
export function prev() {
  if (player.time > 3 || player.index <= 0) { seek(0); return; }
  loadIndex(player.index - 1, true);
}
export function seek(sec) {
  const e = media[cur], to = Math.max(0, Math.min(sec, player.duration || sec));
  if (holdsCurrent()) e.currentTime = to; else restorePos = to; // nothing loaded yet after a restart
  emit('time');
}
export function jumpTo(i) { loadIndex(i, true); }
export function setVolume(v) { player.volume = Math.max(0, Math.min(1, v)); player.muted = false; applyDsp(); emit('volume'); }
export function toggleMute() { player.muted = !player.muted; applyDsp(); emit('volume'); }
export function setShuffle(on) {
  player.shuffle = on;
  if (on && player.index >= 0) {
    const rest = player.queue.splice(player.index + 1);
    player.queue.push(...shuffleArr(rest));
  }
  persist(); emit('queue');
}
export function cycleRepeat() {
  player.repeat = { off: 'all', all: 'one', one: 'off' }[player.repeat];
  persist(); emit('state');
}
export function setRadio(on) { player.radio = on; persist(); emit('state'); }
export function removeFromQueue(i) {
  if (i === player.index) return;
  player.queue.splice(i, 1);
  if (i < player.index) player.index--;
  if (player.radioFrom > i) player.radioFrom--;
  persist(); emit('queue');
}
export function moveInQueue(from, to) {
  const [id] = player.queue.splice(from, 1);
  player.queue.splice(to, 0, id);
  if (from === player.index) player.index = to;
  else if (from < player.index && to >= player.index) player.index--;
  else if (from > player.index && to <= player.index) player.index++;
  persist(); emit('queue');
}
export function mergeHistory(items) {
  const seen = new Set(player.history.map((h) => `${h.at}|${h.id}`));
  player.history = [...player.history, ...items.filter((h) => !seen.has(`${h.at}|${h.id}`))].sort((a, b) => b.at - a.at).slice(0, 500);
  persist();
}
export function clearQueue() {
  const t = player.queue[player.index];
  player.queue = t ? [t] : [];
  player.index = t ? 0 : -1;
  player.radioFrom = -1;
  persist(); emit('queue');
}
/** Signing out of YouTube: its songs leave the queue, the others stay. */
export function dropYouTubeSongs() {
  const current = player.current;
  if (current?.yt) { loadSeq++; media[cur].pause(); restorePos = 0; player.playing = player.loading = false; player.error = null; }
  const stays = (id) => !isYouTubeId(id);
  const before = player.queue.slice(0, player.index).filter(stays).length;
  if (player.radioFrom > 0) player.radioFrom = player.queue.slice(0, player.radioFrom).filter(stays).length;
  player.queue = player.queue.filter(stays);
  player.index = Math.min(before, player.queue.length - 1);
  persist(); emit(current?.yt ? 'track' : 'queue');
}

function shuffleArr(a) {
  a = [...a];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// ---------- radio ----------
function radioPicks(n, seedIds) {
  const seeds = (seedIds || player.queue.slice(Math.max(0, player.index - 4), player.index + 1)).map((id) => lib.tracks.get(id)).filter(Boolean);
  if (!seeds.length) return [];
  const exclude = new Set([...player.queue.slice(-60), ...player.history.slice(0, 80).map((h) => h.id), ...seeds.map((s) => s.id)]);
  const seedArtists = new Map(), seedGenres = new Map(), seedAlbums = new Set();
  let yearSum = 0, yearN = 0;
  for (const s of seeds) {
    for (const a of splitArtists(s.artist)) seedArtists.set(norm(a), (seedArtists.get(norm(a)) || 0) + 1);
    for (const g of s.genres || []) seedGenres.set(norm(g), (seedGenres.get(norm(g)) || 0) + 1);
    seedAlbums.add(s.albumKey);
    if (s.year) { yearSum += s.year; yearN++; }
  }
  const avgYear = yearN ? yearSum / yearN : null;
  const scored = [];
  for (const t of lib.tracks.values()) {
    if (exclude.has(t.id)) continue;
    let sc = 0;
    for (const a of splitArtists(t.artist)) sc += (seedArtists.get(norm(a)) || 0) * 2.5;
    for (const g of t.genres || []) sc += (seedGenres.get(norm(g)) || 0) * 2;
    if (avgYear && t.year) sc += Math.max(0, 1.5 - Math.abs(t.year - avgYear) / 6);
    if (seedAlbums.has(t.albumKey)) sc -= 1.5;
    if (t.fav) sc += 1.5;
    if (lib.albums.get(t.albumKey)?.fav) sc += 1;
    sc += Math.random() * 2.2;
    scored.push([sc, t]);
  }
  scored.sort((a, b) => b[0] - a[0]);
  const out = [];
  const perArtist = new Map();
  for (const [, t] of scored) {
    const k = norm(t.artist);
    if ((perArtist.get(k) || 0) >= 2) continue;
    perArtist.set(k, (perArtist.get(k) || 0) + 1);
    out.push(t.id);
    if (out.length >= n) break;
  }
  return out;
}

// ---------- signal path ----------
export const QUALITY = {
  lossless: { label: '무손실', color: 'var(--q-lossless)' },
  enhanced: { label: '향상됨', color: 'var(--q-enhanced)' },
  high: { label: '고음질', color: 'var(--q-high)' },
  low: { label: '저음질', color: 'var(--q-low)' },
};
export function signalPath() {
  const t = player.current;
  if (!t || t.yt) return null; // nothing is known about what YouTube's player does with the sound
  const stages = [];
  const fmtRate = (r) => (r ? (r / 1000).toString().replace(/\.0$/, '') + 'kHz' : '');
  const srcQ = t.lossless ? 'lossless' : (t.bitrate || 0) >= 256 ? 'high' : 'low';
  stages.push({ title: '원본', detail: [t.codec, t.bitDepth ? t.bitDepth + 'bit' : '', fmtRate(t.sampleRate), t.channels === 1 ? '모노' : t.channels > 2 ? `${t.channels}ch` : '스테레오', !t.lossless && t.bitrate ? t.bitrate + 'kbps' : ''].filter(Boolean).join(' · '), q: srcQ });
  stages.push({ title: '디코더', detail: `브라우저 내장 디코더 → 32bit float`, q: t.lossless ? 'lossless' : srcQ });
  const d = player.dsp;
  const lg = d.leveling !== 'off' ? levelGainDb(t) : 0;
  if (d.leveling !== 'off') stages.push({ title: '볼륨 레벨링', detail: `${d.leveling === 'album' ? '앨범' : '트랙'} 기준 ${lg > 0 ? '+' : ''}${lg.toFixed(1)} dB${!ctx && lg > 0 ? ' (DSP 꺼짐: 감쇠만 적용)' : ''}`, q: lg ? 'enhanced' : 'lossless' });
  if (ctx && d.eqOn) stages.push({ title: '이퀄라이저', detail: `10밴드 · ${d.eqPreset}${d.headroom ? ` · 헤드룸 ${eqHeadroom().toFixed(1)} dB` : ''}`, q: 'enhanced' });
  if (ctx && t.sampleRate && ctx.sampleRate !== t.sampleRate) stages.push({ title: '샘플레이트 변환', detail: `${fmtRate(t.sampleRate)} → ${fmtRate(ctx.sampleRate)}`, q: 'enhanced' });
  if (ctx) stages.push({ title: '볼륨', detail: player.volume >= 0.999 && !player.muted ? '소프트웨어 볼륨 100% (비트 퍼펙트 아님)' : `소프트웨어 볼륨 ${Math.round(player.volume * 100)}%`, q: player.volume >= 0.999 ? 'lossless' : 'enhanced' });
  else stages.push({ title: 'OS 믹서', detail: '시스템 오디오 엔진으로 직접 전달', q: srcQ === 'lossless' ? 'lossless' : srcQ });
  stages.push({ title: '출력', detail: outputLabel(), q: stages.at(-1).q });
  const rank = { lossless: 0, enhanced: 1, high: 2, low: 3 };
  const overall = stages.reduce((w, s) => (rank[s.q] > rank[w] ? s.q : w), 'lossless');
  return { stages, overall };
}

// ---------- outputs ----------
export let outputs = [];
export async function refreshOutputs() {
  try {
    const devs = await navigator.mediaDevices?.enumerateDevices();
    outputs = (devs || []).filter((d) => d.kind === 'audiooutput');
  } catch { outputs = []; }
  return outputs;
}
export const canSelectOutput = typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype;
export async function setOutput(id) {
  player.sinkId = id;
  for (const e of els) await e.setSinkId?.(id).catch(() => {});
  if (ctx?.setSinkId) await ctx.setSinkId(id).catch(() => {});
  persist(); emit('state');
}
export function outputLabel() {
  if (player.current?.yt) return '시스템 기본 출력'; // YouTube's player can't be sent to another device
  const d = outputs.find((o) => o.deviceId === player.sinkId);
  if (d?.label) return d.label;
  return isIOS ? '이 iPhone' : '시스템 기본 출력';
}

// ---------- Media Session ----------
async function updateMediaSession() {
  const t = player.current;
  if (!('mediaSession' in navigator) || !t) return;
  const art = await coverUrl(t.albumKey);
  navigator.mediaSession.metadata = new MediaMetadata({
    title: t.title, artist: t.artist, album: t.album,
    artwork: art ? [{ src: art, sizes: '512x512' }] : [],
  });
}
function setPlaybackState() { if ('mediaSession' in navigator) navigator.mediaSession.playbackState = player.playing ? 'playing' : 'paused'; }
if ('mediaSession' in navigator) {
  const ms = navigator.mediaSession;
  const h = (a, f) => { try { ms.setActionHandler(a, f); } catch { /* unsupported */ } };
  h('play', () => toggle());
  h('pause', () => toggle());
  h('previoustrack', prev);
  h('nexttrack', next);
  h('seekto', (d) => seek(d.seekTime));
  h('seekbackward', (d) => seek(player.time - (d.seekOffset || 10)));
  h('seekforward', (d) => seek(player.time + (d.seekOffset || 10)));
}

export function initPlayer() {
  if (player.dsp.enabled) {
    // AudioContext must be created after a user gesture on some browsers
    const once = () => { ensureGraph(); removeEventListener('pointerdown', once, true); removeEventListener('keydown', once, true); };
    addEventListener('pointerdown', once, true);
    addEventListener('keydown', once, true);
  }
  if (player.sinkId) setOutput(player.sinkId);
  refreshOutputs();
  navigator.mediaDevices?.addEventListener?.('devicechange', refreshOutputs);
  if (player.index >= player.queue.length) player.index = player.queue.length - 1;
  updateMediaSession();
  applyDsp();
}
