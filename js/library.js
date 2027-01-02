// Library: import, persistence, derived indexes (albums, artists, genres, composers, tags).
import { db } from './db.js';
import { readTags, isAudioName } from './tags.js';
import { toRecord, applyRecord, RecordMatcher } from './records.js';
import { demoTracks, demoAudioFile, demoCover } from './demo.js';

const listeners = new Set();
export const lib = {
  tracks: new Map(),
  albums: new Map(),
  artists: new Map(),
  genres: new Map(),
  composers: new Map(),
  tags: new Map(),
  playlists: [],
  roots: [],
  version: 0,
  on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
};
function emit(type = 'change', detail) { lib.version++; for (const fn of listeners) fn(type, detail); }

export const norm = (s) => (s || '').toString().trim().toLowerCase().normalize('NFC');
const dirOf = (p) => p.split('/').slice(0, -1).join('/');

export function albumKeyFor(t) {
  const aa = norm(t.albumArtist);
  return norm(t.album || '알 수 없는 앨범') + '|' + (aa || norm(dirOf(t.path || '')) || norm(t.artist));
}

export function splitArtists(s) {
  if (!s) return [];
  return s.split(/\s*(?:,|;|\s&\s|\sfeat\.?\s|\sft\.?\s|\sfeaturing\s|\s\/\s)\s*/i).map((x) => x.trim()).filter(Boolean);
}

/** Who a song is listed under. A YouTube channel is one name; YouTube's own artist channels end in "- Topic". */
export const artistNames = (t) => (t.yt ? [(t.artist || '').replace(/ - Topic$/, '')].filter(Boolean) : splitArtists(t.artist));

// ---------- YouTube songs ----------
// Saved songs from YouTube sit among the tracks but have no file and no album. Only the id and what the user added
// are stored here; title, channel and picture come from youtube.js, which has to keep those fresh.
const newSong = (id) => ({ id, yt: true, root: 'youtube', path: '', addedAt: Date.now(), plays: 0, lastPlayed: 0, fav: false, tags: [], albumTags: [], albumFav: false });
const stored = (t) => (t.yt ? Object.fromEntries(Object.keys(newSong(t.id)).map((k) => [k, t[k]])) : t);
let describe = (t) => t;
export function setDescriber(fn) { describe = fn; }
/** Adds YouTube songs to the library and returns their tracks. */
export function addSongs(ids) {
  for (const id of ids) if (!lib.tracks.has(id)) { const t = describe(newSong(id)); lib.tracks.set(id, t); saveTrack(t); }
  derive(); emit('meta');
  return ids.map((id) => lib.tracks.get(id));
}
export async function removeSongs(ids) {
  for (const id of ids) lib.tracks.delete(id);
  derive(); emit('meta');
  await db.delMany('tracks', ids);
}
/** YouTube told us something new about these songs. */
export function songsChanged(ids) {
  const mine = ids.map((id) => lib.tracks.get(id)).filter(Boolean);
  if (!mine.length) return;
  mine.forEach(describe);
  derive(); emit('meta');
}

// ---------- derive ----------
function derive() {
  const albums = new Map(), artists = new Map(), genres = new Map(), composers = new Map(), tags = new Map();
  const getArtist = (name) => {
    const k = norm(name);
    if (!artists.has(k)) artists.set(k, { key: k, name, albums: new Set(), tracks: [] });
    return artists.get(k);
  };
  for (const t of lib.tracks.values()) {
    if (!t.yt) {
      let a = albums.get(t.albumKey);
      if (!a) {
        a = { key: t.albumKey, title: t.album || '알 수 없는 앨범', albumArtist: t.albumArtist, tracks: [], year: t.year, genres: new Set(),
          addedAt: t.addedAt, lastPlayed: 0, plays: 0, fav: false, tags: new Set(), artistSet: new Set(), lossless: true, maxRate: 0, maxBits: 0, codecs: new Set(), duration: 0 };
        albums.set(t.albumKey, a);
      }
      a.tracks.push(t);
      if (t.year && (!a.year || t.year < a.year)) a.year = t.year;
      t.genres?.forEach((g) => a.genres.add(g));
      a.addedAt = Math.max(a.addedAt || 0, t.addedAt || 0);
      a.lastPlayed = Math.max(a.lastPlayed, t.lastPlayed || 0);
      a.plays += t.plays || 0;
      a.artistSet.add(t.artist || '알 수 없는 아티스트');
      a.lossless = a.lossless && !!t.lossless;
      a.maxRate = Math.max(a.maxRate, t.sampleRate || 0);
      a.maxBits = Math.max(a.maxBits, t.bitDepth || 0);
      a.codecs.add(t.codec);
      a.duration += t.duration || 0;
      if (!a.albumArtist && t.albumArtist) a.albumArtist = t.albumArtist;
    }

    for (const name of artistNames(t)) getArtist(name).tracks.push(t);
    for (const g of t.genres || []) {
      if (!genres.has(norm(g))) genres.set(norm(g), { key: norm(g), name: g, albums: new Set(), tracks: [] });
      const ge = genres.get(norm(g)); ge.tracks.push(t);
    }
    for (const c of splitArtists(t.composer)) {
      if (!composers.has(norm(c))) composers.set(norm(c), { key: norm(c), name: c, tracks: [] });
      composers.get(norm(c)).tracks.push(t);
    }
    for (const tg of t.tags || []) {
      if (!tags.has(norm(tg))) tags.set(norm(tg), { key: norm(tg), name: tg, albums: new Set(), tracks: [] });
      tags.get(norm(tg)).tracks.push(t);
    }
  }
  for (const a of albums.values()) {
    a.tracks.sort((x, y) => (x.discNo || 1) - (y.discNo || 1) || (x.trackNo || 999) - (y.trackNo || 999) || (x.title || '').localeCompare(y.title || ''));
    if (!a.albumArtist) a.albumArtist = a.artistSet.size > 1 ? '여러 아티스트' : [...a.artistSet][0];
    a.discs = new Set(a.tracks.map((t) => t.discNo || 1)).size;
    a.genres = [...a.genres];
    a.fav = a.tracks.every((t) => t.albumFav) || a.tracks.some((t) => t.albumFav);
    a.tags = [...new Set(a.tracks.flatMap((t) => t.albumTags || []))];
    for (const tg of a.tags) {
      if (!tags.has(norm(tg))) tags.set(norm(tg), { key: norm(tg), name: tg, albums: new Set(), tracks: [] });
      tags.get(norm(tg)).albums.add(a.key);
    }
    const hires = a.maxRate > 48000 || a.maxBits > 16;
    a.quality = !a.lossless ? 'lossy' : hires ? 'hires' : 'cd';
    for (const name of splitArtists(a.albumArtist)) getArtist(name).albums.add(a.key);
    for (const t of a.tracks) {
      for (const name of splitArtists(t.artist)) getArtist(name).albums.add(a.key);
      for (const g of t.genres || []) genres.get(norm(g))?.albums.add(a.key);
    }
  }
  for (const ar of artists.values()) {
    ar.plays = ar.tracks.reduce((s, t) => s + (t.plays || 0), 0);
    ar.fav = !!lib.artistFavs?.has(ar.key);
  }
  Object.assign(lib, { albums, artists, genres, composers, tags });
}

// ---------- load / save ----------
export async function loadLibrary() {
  const [tracks, roots, playlists, artistFavs] = await Promise.all([
    db.getAll('tracks'), db.getAll('roots'), db.getAll('playlists'), db.get('kv', 'artistFavs'),
  ]);
  lib.tracks = new Map(tracks.map((t) => [t.id, t.yt ? describe(t) : t]));
  lib.roots = roots;
  lib.playlists = playlists.sort((a, b) => a.created - b.created);
  lib.artistFavs = new Set(artistFavs || []);
  derive();
  emit('load');
}

let saveTimer = null;
const dirty = new Set();
export function saveTrack(t) {
  dirty.add(t.id);
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    const items = [...dirty].map((id) => lib.tracks.get(id)).filter(Boolean);
    dirty.clear();
    await db.putMany('tracks', items.map(stored));
  }, 300);
}
export function updateTracks(tracks, fn) {
  for (const t of tracks) { fn(t); saveTrack(t); }
  derive();
  emit('meta');
}
export async function toggleArtistFav(key) {
  if (lib.artistFavs.has(key)) lib.artistFavs.delete(key); else lib.artistFavs.add(key);
  await db.put('kv', [...lib.artistFavs], 'artistFavs');
  derive(); emit('meta');
}

// ---------- art ----------
const artCache = new Map();
export async function artUrl(albumKey) {
  if (!albumKey) return null;
  if (artCache.has(albumKey)) return artCache.get(albumKey);
  const p = db.get('art', albumKey).then((b) => (b ? URL.createObjectURL(b) : null));
  artCache.set(albumKey, p);
  return p;
}
async function saveArt(albumKey, blob) {
  await db.put('art', blob, albumKey);
  await db.del('art', THUMB + albumKey);
  artCache.delete(albumKey);
  thumbCache.delete(albumKey);
}

// Covers in files are often 1500-3000 px. Decoding those for every card and row is what makes scrolling
// stutter on a phone, so lists use a small copy, made the first time a cover is shown and kept.
const THUMB = 'thumb:', THUMB_PX = 512;
const thumbCache = new Map();
let shrinking = Promise.resolve(); // one at a time: a full size cover takes tens of MB while it is decoded
export function thumbUrl(albumKey) {
  if (!albumKey) return Promise.resolve(null);
  if (thumbCache.has(albumKey)) return thumbCache.get(albumKey);
  const p = (async () => {
    const small = await db.get('art', THUMB + albumKey);
    if (small) return URL.createObjectURL(small);
    const blob = await db.get('art', albumKey);
    if (!blob) return null;
    const made = await (shrinking = shrinking.then(() => shrink(blob)).catch(() => null));
    if (!made) return artUrl(albumKey); // small enough already, or not something a canvas can read
    if (thumbCache.get(albumKey) === p) db.put('art', made, THUMB + albumKey).catch(() => {}); // unless the cover changed meanwhile
    return URL.createObjectURL(made);
  })();
  thumbCache.set(albumKey, p);
  return p;
}
async function shrink(blob) {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const k = THUMB_PX / Math.min(img.naturalWidth, img.naturalHeight);
    if (k > 0.8) return null;
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * k);
    c.height = Math.round(img.naturalHeight * k);
    const g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, 0, 0, c.width, c.height);
    const out = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85));
    c.width = c.height = 0; // Safari holds on to canvas memory otherwise
    return out;
  } finally { URL.revokeObjectURL(url); }
}

// ---------- import ----------
export const canPickDirectory = typeof window !== 'undefined' && 'showDirectoryPicker' in window;

async function* walk(dir, prefix = '') {
  for await (const [name, h] of dir.entries()) {
    if (name.startsWith('.')) continue;
    if (h.kind === 'directory') yield* walk(h, prefix + name + '/');
    else yield { path: prefix + name, handle: h };
  }
}

const COVER_NAMES = /^(cover|folder|front|album|albumart|artwork)[^/]*\.(jpe?g|png|webp)$/i;

// Tracks that left the library are remembered here, so their favourites, plays and playlist places
// come back when the same music shows up again (moved file, re-added folder, restored backup).
const loadLost = async () => (await db.get('kv', 'lost')) || [];
async function rememberLost(records) {
  const all = new Map((await loadLost()).map((r) => [r.id, r]));
  for (const r of records) all.set(r.id, r);
  await db.put('kv', [...all.values()], 'lost');
}

// What the file itself says about a song, as stored on the track
const TAG_FIELDS = ['title', 'artist', 'albumArtist', 'album', 'trackNo', 'discNo', 'year', 'genres', 'composer', 'duration', 'codec',
  'sampleRate', 'bitDepth', 'channels', 'bitrate', 'lossless', 'rgTrack', 'rgAlbum'];
const tagFields = (m) => ({
  title: m.title, artist: m.artist || '알 수 없는 아티스트', albumArtist: m.albumArtist || '', album: m.album || '알 수 없는 앨범',
  trackNo: m.trackNo || null, discNo: m.discNo || null, year: m.year || null, genres: m.genres || [], composer: m.composer || '',
  duration: m.duration || 0, codec: m.codec, sampleRate: m.sampleRate || null, bitDepth: m.bitDepth || null,
  channels: m.channels || null, bitrate: m.bitrate || null, lossless: !!m.lossless, rgTrack: m.rgTrack ?? null, rgAlbum: m.rgAlbum ?? null,
});
// Tags guessed from the path alone, for files that must not be opened
const guessTags = async (path) => ({ ...(await readTags(new Blob([]), path)), lossless: /\.(flac|wav|aiff?|alac)$/i.test(path) });

// cloud: macOS downloads an iCloud file as soon as its contents are read, and a page can't tell which files are
// only in iCloud. So a scan looks at names, sizes and dates only; tags are read when the song is first played.
// Seconds, 0 when it plays but the length is unknown, null when this browser can't play the file at all
async function playableLength(file) {
  try { if (!(await file.slice(0, 1).arrayBuffer()).byteLength) return null; } catch { return null; }
  const el = new Audio(), url = URL.createObjectURL(file);
  try {
    return await new Promise((resolve) => {
      el.onloadedmetadata = () => resolve(isFinite(el.duration) ? el.duration : 0);
      el.onerror = () => resolve(null);
      setTimeout(resolve, 8000, 0); // no answer is not a reason to drop a song
      el.preload = 'metadata';
      el.src = url;
    });
  } finally { el.onerror = null; el.removeAttribute('src'); el.load(); URL.revokeObjectURL(url); }
}
const signature = (f) => `${f.size}|${f.lastModified}`;

// root.unreadable: path -> signature of the files left out of the library because they can't be played
async function ingest(entries, root, progress, { complete = false, cloud = false } = {}) {
  // complete: entries is everything under this root, so files missing from it have moved or gone
  // entries: [{path, getFile: async () => File, copyBlob: bool}]
  const existing = new Map([...lib.tracks.values()].filter((t) => t.root === root.id).map((t) => [t.path, t]));
  const covers = new Map(); // dir -> getFile
  const audio = [];
  for (const e of entries) {
    const name = e.path.split('/').pop();
    if (COVER_NAMES.test(name)) { if (!covers.has(dirOf(e.path))) covers.set(dirOf(e.path), e.getFile); }
    else if (isAudioName(name)) audio.push(e);
  }
  const rootId = root.id, skipped = {}, dropped = [];
  const seen = new Set();
  const present = new Set(audio.map((e) => e.path));
  const moved = new RecordMatcher(complete ? [...existing.values()].filter((t) => !present.has(t.path)) : []);
  const lost = new RecordMatcher(await loadLost());
  const revived = new Set(), foundAgain = new Set();
  const batch = [];
  const artDone = new Set();
  let i = 0;
  const now = Date.now();
  for (const e of audio) {
    i++;
    seen.add(e.path);
    progress?.(i, audio.length, e.path);
    try {
      const file = await e.getFile();
      const old = existing.get(e.path);
      // no duration: the file could not be read last time (e.g. not downloaded from iCloud yet), so try again
      const same = old && old.size === file.size && old.mtime === file.lastModified;
      if (same && old.duration && (cloud || !old.unread)) continue;
      if (cloud && old) { // new contents, or never read: keep what is known until it is played
        Object.assign(old, { size: file.size, mtime: file.lastModified, unread: true });
        batch.push(old);
        continue;
      }
      if (cloud && root.unreadable?.[e.path] === signature(file)) { skipped[e.path] = signature(file); continue; }
      const m = cloud ? await guessTags(e.path) : await readTags(file, e.path);
      if (!cloud && !m.duration) {
        const len = await playableLength(file);
        if (len === null) { skipped[e.path] = signature(file); if (old) dropped.push(old); continue; }
        m.duration = len;
      }
      const t = {
        ...(old || {}),
        id: old?.id, root: rootId, path: e.path, size: file.size, mtime: file.lastModified,
        ...tagFields(m), unread: cloud, noLength: !cloud && !m.duration, // plays, but nothing says how long it is
        addedAt: old?.addedAt || now, plays: old?.plays || 0, lastPlayed: old?.lastPlayed || 0, fav: old?.fav || false,
        tags: old?.tags || [], albumTags: old?.albumTags || [], albumFav: old?.albumFav || false,
      };
      if (!old) {
        const before = moved.take(t);
        const rec = before || lost.take(t);
        if (rec) applyRecord(t, rec);
        if (cloud && before && !before.unread) { for (const k of TAG_FIELDS) t[k] = before[k]; t.unread = false; } // moved, already read
        // keeping the id keeps playlists, history, lyrics and chord edits attached
        const free = (id) => !lib.tracks.has(id);
        if (rec && (before || free(rec.id))) { t.id = rec.id; (before ? revived : foundAgain).add(rec.id); }
        else { t.id = rootId + ':' + e.path; while (!free(t.id)) t.id += '~'; }
      }
      const id = t.id;
      t.albumKey = albumKeyFor(t);
      if (!cloud && !artDone.has(t.albumKey)) {
        let blob = null;
        if (m.picture?.data?.length) blob = new Blob([m.picture.data], { type: m.picture.mime });
        else if (covers.has(dirOf(e.path))) blob = await covers.get(dirOf(e.path))();
        if (blob) { await saveArt(t.albumKey, blob); artDone.add(t.albumKey); }
      }
      if (e.copyBlob) await db.put('blobs', file, id);
      lib.tracks.set(id, t);
      batch.push(t);
      if (batch.length >= 50) { await db.putMany('tracks', batch.splice(0)); }
    } catch (err) { console.warn('import failed', e.path, err); }
  }
  if (batch.length) await db.putMany('tracks', batch);
  if (foundAgain.size) await db.put('kv', (await loadLost()).filter((r) => !foundAgain.has(r.id)), 'lost');
  const gone = complete ? [...existing.values()].filter((t) => !seen.has(t.path) && !revived.has(t.id)) : [];
  // files added one by one don't say anything about the ones added before
  const before = complete ? {} : Object.fromEntries(Object.entries(root.unreadable || {}).filter(([p]) => !seen.has(p)));
  root.unreadable = { ...before, ...skipped };
  await db.put('roots', root);
  if (dropped.length) await drop(dropped);
  return { gone, skipped: Object.keys(skipped).length };
}

// Takes songs that can't be played out of the library. The files stay, and so do the records for when they work again.
async function drop(tracks) {
  await forget(tracks);
  derive(); emit('dropped', tracks);
}

/** Takes out the songs that earlier versions left in the library at 0:00. */
let scanning = 0;
export async function sweepUnreadable() {
  if (scanning) return 0;
  let count = 0;
  for (const root of [...lib.roots]) {
    if (root.kind === 'demo') continue;
    const bad = [];
    for (const t of [...lib.tracks.values()]) {
      if (t.root !== root.id || t.duration || t.unread || t.noLength) continue;
      // A connected folder isn't opened here: that needs permission, and could wait on iCloud for every song.
      // The next scan looks at the files again and brings back the ones that play.
      const file = root.kind === 'copied' ? await db.get('blobs', t.id) : null;
      const len = file ? await playableLength(file) : null;
      if (lib.tracks.get(t.id) !== t) continue;
      if (len === null) { bad.push(t); (root.unreadable ||= {})[t.path] = file ? signature(file) : ''; } else { t.duration = len; t.noLength = !len; saveTrack(t); }
    }
    if (!bad.length) continue;
    await db.put('roots', root);
    await drop(bad);
    count += bad.length;
  }
  return count;
}

export async function addDirectory(progress, { cloud = false } = {}) {
  const handle = await window.showDirectoryPicker({ id: 'music', mode: 'read' });
  const id = 'r' + Date.now().toString(36);
  const root = { id, name: handle.name, handle, kind: 'handle', added: Date.now(), cloud };
  await db.put('roots', root);
  lib.roots.push(root);
  return scanRoot(root, progress);
}
export async function setRootCloud(root, cloud) {
  root.cloud = cloud;
  root.unreadable = {}; // some may only have failed to download
  await db.put('roots', root);
  if (cloud) { // songs an earlier scan failed to read get their tags when they are played
    const blank = [...lib.tracks.values()].filter((t) => t.root === root.id && !t.duration && !t.noLength);
    for (const t of blank) t.unread = true;
    await db.putMany('tracks', blank);
  }
  emit('meta');
}

export async function ensurePermission(root, ask = true) {
  if (root.kind !== 'handle') return true;
  const opts = { mode: 'read' };
  if ((await root.handle.queryPermission?.(opts)) === 'granted') return true;
  if (!ask) return false;
  return (await root.handle.requestPermission?.(opts)) === 'granted';
}

export async function scanRoot(root, progress) {
  if (!(await ensurePermission(root))) throw new Error('폴더 접근 권한이 없습니다');
  progress?.(0, 0, '파일 목록을 읽는 중…');
  const entries = [];
  for await (const e of walk(root.handle)) entries.push({ path: e.path, getFile: () => e.handle.getFile() });
  scanning++;
  try {
    const { gone, skipped } = await ingest(entries, root, progress, { complete: true, cloud: !!root.cloud });
    if (gone.length) await forget(gone);
    return { skipped };
  } finally { scanning--; derive(); emit('import'); }
}

// Fallback (Safari, iOS, Firefox): copy chosen files into IndexedDB so they survive reloads.
export async function addFiles(fileList, progress) {
  const files = [...fileList];
  let root = lib.roots.find((r) => r.kind === 'copied');
  if (!root) {
    root = { id: 'copied', name: '앱에 저장된 파일', kind: 'copied', added: Date.now() };
    await db.put('roots', root); lib.roots.push(root);
  }
  // keep sidecar lyrics (.lrc) so they can be found later
  for (const f of files.filter((x) => /\.lrc$/i.test(x.name))) {
    const p = (f.webkitRelativePath || f.name).replace(/\.[^.]+$/, '');
    try { await db.put('kv', await f.text(), `lrc:${root.id}:${p}`); } catch { /* ignore */ }
  }
  const entries = files.filter((x) => !/\.lrc$/i.test(x.name)).map((f) => ({
    path: f.webkitRelativePath || f.name,
    getFile: async () => f,
    copyBlob: true,
  }));
  const { skipped } = await ingest(entries, root, progress);
  derive(); emit('import');
  return { skipped };
}

async function forget(tracks) {
  const ids = tracks.map((t) => t.id);
  await rememberLost(tracks.map(toRecord));
  await db.delMany('tracks', ids);
  ids.forEach((id) => lib.tracks.delete(id));
}

export async function removeRoot(rootId) {
  const tracks = [...lib.tracks.values()].filter((t) => t.root === rootId);
  await forget(tracks);
  await db.delMany('blobs', tracks.map((t) => t.id));
  await db.del('roots', rootId);
  lib.roots = lib.roots.filter((r) => r.id !== rootId);
  derive(); emit('import');
}

export async function clearAll() {
  for (const s of ['tracks', 'art', 'blobs', 'roots', 'playlists', 'kv']) await db.clear(s);
  lib.tracks.clear(); lib.roots = []; lib.playlists = []; lib.artistFavs = new Set();
  artCache.clear();
  thumbCache.clear();
  derive(); emit('import');
}

export async function addDemo() {
  const root = { id: 'demo', name: '데모 라이브러리', kind: 'demo', added: Date.now() };
  await db.put('roots', root); lib.roots = lib.roots.filter((r) => r.id !== 'demo').concat(root);
  const tracks = demoTracks();
  const lost = new Map((await loadLost()).map((r) => [r.id, r]));
  for (const t of tracks) {
    t.albumKey = albumKeyFor(t);
    const rec = lib.tracks.get(t.id) || lost.get(t.id);
    if (rec) applyRecord(t, rec);
  }
  const albums = new Map(tracks.map((t) => [t.albumKey, t]));
  await Promise.all([...albums].map(async ([key, t]) => saveArt(key, await demoCover(t.coverSeed, t.album, t.albumArtist || t.artist))));
  await db.putMany('tracks', tracks);
  for (const t of tracks) lib.tracks.set(t.id, t);
  derive(); emit('import');
}

// ---------- file access for playback ----------
export async function getTrackFile(t) {
  const root = lib.roots.find((r) => r.id === t.root);
  if (!root) throw new Error('라이브러리 폴더를 찾을 수 없습니다');
  if (root.kind === 'demo') return demoAudioFile(t);
  if (root.kind === 'copied') {
    const b = await db.get('blobs', t.id);
    if (!b) throw new Error('파일이 저장되어 있지 않습니다');
    return b;
  }
  if (!(await ensurePermission(root))) throw new Error('폴더 접근 권한이 필요합니다');
  if (root.cloud) {
    if (!fetching.has(t.id)) fetching.set(t.id, fetchCloudFile(root, t).finally(() => fetching.delete(t.id)));
    return fetching.get(t.id);
  }
  const [dir, name] = await locate(root, t);
  return (await dir.getFileHandle(name)).getFile();
}
async function locate(root, t) {
  let dir = root.handle;
  const parts = t.path.split('/');
  for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p);
  return [dir, parts.at(-1)];
}

// ---------- iCloud ----------
const fetching = new Map(); // track id -> the download that playback, lyrics and analysis share
export const isCloudTrack = (t) => !!lib.roots.find((r) => r.id === t?.root)?.cloud;

async function fetchCloudFile(root, t) {
  const [dir, name] = await locate(root, t);
  const h = await dir.getFileHandle(name);
  // reading one byte makes macOS bring the file down; the read finishes once it is there
  const pull = async () => { await (await h.getFile()).slice(0, 1).arrayBuffer(); };
  try { await pull().catch(pull); } catch { throw new Error('iCloud에서 곡을 받지 못했습니다. 인터넷 연결을 확인하고 다시 재생해 주세요'); }
  const file = await h.getFile(); // a File from before the download can go stale
  if (t.unread) {
    const ok = await fillTags(root, t, file, dir).catch((e) => { console.warn('tags not filled', t.path, e); return true; });
    if (!ok) throw new Error('재생할 수 없는 파일이라 라이브러리에서 뺐습니다');
  }
  return file;
}
// false when the file turned out not to be playable and the song was dropped
async function fillTags(root, t, file, dir) {
  const m = await readTags(file, t.path);
  if (!m.duration) {
    m.duration = await playableLength(file);
    if (m.duration === null) {
      (root.unreadable ||= {})[t.path] = signature(file);
      await db.put('roots', root);
      if (lib.tracks.get(t.id) === t) await drop([t]);
      return false;
    }
  }
  const was = { album: t.albumKey, artist: norm(t.artist) };
  Object.assign(t, tagFields(m), { size: file.size, mtime: file.lastModified, unread: false, noLength: !m.duration });
  t.albumKey = albumKeyFor(t);
  const changed = [t];
  // the rest of the album would otherwise stay behind as a second album until each song is played
  for (const s of lib.tracks.values()) {
    if (!s.unread || s.root !== t.root || dirOf(s.path) !== dirOf(t.path) || norm(s.album) !== norm(t.album)) continue;
    Object.assign(s, { album: t.album, albumArtist: t.albumArtist, year: t.year });
    s.albumKey = albumKeyFor(s);
    changed.push(s);
  }
  if (lib.tracks.get(t.id) !== t) return true; // removed from the library meanwhile
  await db.putMany('tracks', changed);
  derive(); emit('tags', { was, now: { album: t.albumKey, artist: norm(splitArtists(t.artist)[0]) } });
  fillArt(t.albumKey, m.picture, dir).catch(() => {}); // a cover file may be in iCloud too; the song doesn't wait for it
  return true;
}
async function fillArt(albumKey, picture, dir) {
  if (await db.get('art', albumKey)) return;
  let blob = picture?.data?.length ? new Blob([picture.data], { type: picture.mime }) : null;
  if (!blob) for await (const [n, h] of dir.entries()) if (h.kind === 'file' && COVER_NAMES.test(n)) { blob = await copyOf(await h.getFile()); break; }
  if (blob) { await saveArt(albumKey, blob); emit('art'); }
}
const copyOf = async (f) => new Blob([await f.arrayBuffer()], { type: f.type });

// Text file next to the track with the same base name (e.g. song.lrc)
export async function getSiblingText(t, exts) {
  const root = lib.roots.find((r) => r.id === t.root);
  if (!root) return null;
  const base = t.path.replace(/\.[^.]+$/, '');
  if (root.kind === 'copied') {
    for (const ext of exts) if (ext === 'lrc') { const v = await db.get('kv', `lrc:${root.id}:${base}`); if (v) return v; }
    return null;
  }
  if (root.kind !== 'handle' || !(await ensurePermission(root, false))) return null;
  let h = root.handle;
  const parts = t.path.split('/');
  try { for (const p of parts.slice(0, -1)) h = await h.getDirectoryHandle(p); } catch { return null; }
  const name = parts.at(-1).replace(/\.[^.]+$/, '');
  for (const ext of exts) {
    try { return await (await (await h.getFileHandle(`${name}.${ext}`)).getFile()).text(); } catch { /* try next */ }
  }
  return null;
}

// ---------- playlists ----------
export async function createPlaylist(name, trackIds = []) {
  const p = { id: 'p' + Date.now().toString(36), name, tracks: trackIds, created: Date.now() };
  lib.playlists.push(p);
  await db.put('playlists', p);
  emit('playlists');
  return p;
}
export async function savePlaylist(p) { await db.put('playlists', p); emit('playlists'); }
export async function deletePlaylist(id) {
  lib.playlists = lib.playlists.filter((p) => p.id !== id);
  await db.del('playlists', id); emit('playlists');
}

// ---------- history ----------
export function markPlayed(t) {
  t.plays = (t.plays || 0) + 1;
  t.lastPlayed = Date.now();
  saveTrack(t);
  const a = lib.albums.get(t.albumKey);
  if (a) { a.lastPlayed = t.lastPlayed; a.plays++; }
  emit('played');
}

// ---------- backup ----------
export async function exportRecords() {
  const lost = (await loadLost()).filter((r) => !lib.tracks.has(r.id));
  return { tracks: [...[...lib.tracks.values()].map((t) => toRecord(stored(t))), ...lost], artistFavs: [...lib.artistFavs], playlists: lib.playlists };
}
/** Merges records into the library. Returns a function that maps a backed-up track id to the one used here. */
export async function importRecords({ tracks, artistFavs, playlists }) {
  const ids = new Map();
  const songs = tracks.filter((r) => r.id.startsWith('yt:'));
  const matcher = new RecordMatcher(tracks.filter((r) => !songs.includes(r)));
  const changed = songs.map((r) => {
    if (!lib.tracks.has(r.id)) lib.tracks.set(r.id, describe(newSong(r.id)));
    return applyRecord(lib.tracks.get(r.id), r);
  });
  for (const t of lib.tracks.values()) {
    if (t.yt) continue;
    const rec = matcher.left.get(t.id)?.title === t.title ? matcher.left.get(t.id) : matcher.take(t);
    if (!rec) continue;
    matcher.left.delete(rec.id);
    ids.set(rec.id, t.id);
    changed.push(applyRecord(t, rec));
  }
  // music that isn't here yet gets its records when it is imported; don't let it claim another track's id
  const waiting = matcher.rest.map((r) => {
    let id = r.id;
    while (lib.tracks.has(id)) id += '~';
    ids.set(r.id, id);
    return { ...r, id };
  });
  await rememberLost(waiting);
  await db.putMany('tracks', changed.map(stored));
  const mapId = (id) => ids.get(id) || id;
  for (const p of playlists) {
    const mine = lib.playlists.find((x) => x.id === p.id);
    const ordered = p.tracks.map(mapId);
    if (mine) mine.tracks.push(...ordered.filter((id) => !mine.tracks.includes(id)));
    else lib.playlists.push({ ...p, tracks: ordered });
  }
  lib.playlists.sort((a, b) => a.created - b.created);
  await db.putMany('playlists', lib.playlists);
  for (const k of artistFavs) lib.artistFavs.add(k);
  await db.put('kv', [...lib.artistFavs], 'artistFavs');
  derive(); emit('import');
  return { mapId, matched: changed.length, waiting: waiting.length };
}

export { derive };
