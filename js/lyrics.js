// Lyrics: embedded tags → sidecar .lrc → LRCLIB (online, optional). Cached per track.
import { db } from './db.js';
import { getTrackFile, getSiblingText } from './library.js';
import { readTags } from './tags.js';
import { songFromTitle } from './youtube-core.js';

const RECHECK = 7 * 86400000; // look again for lyrics that weren't online a week ago
const mem = new Map();
export const lyricsSettings = {
  get online() { return localStorage.getItem('sonare.onlineLyrics') !== 'off'; },
  set online(v) { localStorage.setItem('sonare.onlineLyrics', v ? 'on' : 'off'); },
};

// Parse LRC (with [mm:ss.xx] stamps, several per line, [offset:+/-ms], and <mm:ss.xx> word stamps)
export function parseLrc(text) {
  if (!text) return null;
  const lines = [];
  let offset = 0, synced = false;
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    const off = raw.match(/^\[offset:\s*([+-]?\d+)\]/i);
    if (off) { offset = +off[1] / 1000; continue; }
    if (/^\[(ar|ti|al|by|au|length|re|ve|#):/i.test(raw)) continue;
    const stamps = [...raw.matchAll(/\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g)];
    const content = raw.replace(/\[[^\]]*\]/g, '').replace(/<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g, '').trim();
    if (stamps.length) {
      synced = true;
      for (const m of stamps) {
        const frac = m[3] ? +m[3] / 10 ** m[3].length : 0;
        lines.push({ t: +m[1] * 60 + +m[2] + frac, text: content });
      }
    } else if (!synced) lines.push({ t: null, text: raw.trim() });
  }
  if (synced) {
    const out = lines.filter((l) => l.t != null).map((l) => ({ t: Math.max(0, l.t - offset), text: l.text }));
    out.sort((a, b) => a.t - b.t);
    // drop a trailing empty stamp
    while (out.length && !out[out.length - 1].text) out.pop();
    return out.length ? { synced: true, lines: out } : null;
  }
  const plain = lines.map((l) => ({ t: null, text: l.text }));
  while (plain.length && !plain[0].text) plain.shift();
  while (plain.length && !plain[plain.length - 1].text) plain.pop();
  return plain.length ? { synced: false, lines: plain } : null;
}

async function fromEmbedded(t) {
  try {
    const f = await getTrackFile(t);
    const m = await readTags(f, t.path);
    return m.lyrics ? parseLrc(m.lyrics) : null;
  } catch { return null; }
}

async function fromSidecar(t) {
  try {
    const txt = await getSiblingText(t, ['lrc', 'txt']);
    return txt ? parseLrc(txt) : null;
  } catch { return null; }
}

async function fromLrclib(song) {
  const t = song.yt ? { ...songFromTitle(song.title, song.artist), duration: song.duration } : song;
  if (!t.title) return null;
  if (!lyricsSettings.online || t.root === 'demo') return null;
  const base = 'https://lrclib.net/api';
  const artist = (t.artist || '').split(/,|&| feat\.? /i)[0].trim();
  const q = new URLSearchParams({ track_name: t.title || '', artist_name: artist });
  const down = (r) => r.status >= 500 || r.status === 429;
  const pick = (r) => (r?.syncedLyrics ? parseLrc(r.syncedLyrics) : r?.plainLyrics ? parseLrc(r.plainLyrics) : null);
  try {
    const full = new URLSearchParams(q);
    if (t.album) full.set('album_name', t.album);
    if (t.duration) full.set('duration', Math.round(t.duration));
    let r = await fetch(`${base}/get?${full}`);
    if (r.ok) { const got = pick(await r.json()); if (got) return { ...got, source: 'LRCLIB' }; }
    else if (down(r)) return { failed: true };
    r = await fetch(`${base}/search?${q}`);
    if (!r.ok) return down(r) ? { failed: true } : null;
    const list = await r.json();
    if (!Array.isArray(list) || !list.length) return null;
    list.sort((a, b) => (b.syncedLyrics ? 1 : 0) - (a.syncedLyrics ? 1 : 0) || Math.abs((a.duration || 0) - t.duration) - Math.abs((b.duration || 0) - t.duration));
    const best = list.find((x) => !t.duration || !x.duration || Math.abs(x.duration - t.duration) < 6) || null;
    const got = pick(best);
    return got ? { ...got, source: 'LRCLIB' } : null;
  } catch { return { failed: true }; } // offline or the server is down: not the same as "no lyrics"
}

// returns { synced, lines:[{t,text}], source } or { none: true }
export async function getLyrics(t, { force = false } = {}) {
  if (!force && mem.has(t.id)) return mem.get(t.id);
  if (!force) {
    try { const c = await db.get('kv', 'lyr:' + t.id); if (c && !(c.none && Date.now() - (c.at || 0) > RECHECK)) { mem.set(t.id, c); return c; } } catch { /* ignore */ }
  }
  let res = null;
  if (t.demoLyrics) res = { ...parseLrc(t.demoLyrics), source: '데모' };
  if (!res && !t.yt) { const e = await fromEmbedded(t); if (e) res = { ...e, source: '파일 태그' }; }
  if (!res?.synced && !t.yt) { const s = await fromSidecar(t); if (s && (!res || s.synced)) res = { ...s, source: '.lrc 파일' }; }
  let failed = false;
  if (!res?.synced) { const o = await fromLrclib(t); failed = !!o?.failed; if (o && !failed && (!res || o.synced)) res = o; }
  if (failed) return res || { none: true, failed }; // not cached, so the next look tries again
  const out = res || { none: true, checkedOnline: lyricsSettings.online, at: Date.now() };
  mem.set(t.id, out);
  // don't cache a miss for long if online lookup was off (user may turn it on)
  if (!out.none || out.checkedOnline) db.put('kv', out, 'lyr:' + t.id).catch(() => {});
  return out;
}

export function lineIndexAt(lines, time) {
  let lo = 0, hi = lines.length - 1, ans = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (lines[mid].t <= time + 0.15) { ans = mid; lo = mid + 1; } else hi = mid - 1; }
  return ans;
}

export async function clearLyrics(id) { mem.delete(id); await db.del('kv', 'lyr:' + id); }
