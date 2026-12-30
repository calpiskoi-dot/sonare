// What the user has built up on a track (favourites, plays, tags), and how to recognise that track
// again after its file was moved, renamed or imported on another device. No DOM or storage here.
const key = (s) => (s || '').toString().trim().toLowerCase().normalize('NFC');
const baseName = (p) => key((p || '').split('/').pop());

export function toRecord(t) {
  return {
    id: t.id, path: t.path, size: t.size, mtime: t.mtime, title: t.title, artist: t.artist, album: t.album,
    discNo: t.discNo || null, trackNo: t.trackNo || null, duration: t.duration || 0, addedAt: t.addedAt || 0,
    plays: t.plays || 0, lastPlayed: t.lastPlayed || 0, fav: !!t.fav, albumFav: !!t.albumFav, tags: t.tags || [], albumTags: t.albumTags || [],
    ...(t.unread ? { unread: true } : {}),
  };
}

const titleKey = (r) => [r.title, r.artist, r.album].map(key).join('\n');
const sameLength = (a, b) => Math.abs((a.duration || 0) - (b.duration || 0)) < 1.5;
const sameNumber = (a, b) => (a.discNo || 1) === (b.discNo || 1) && (a.trackNo || 0) === (b.trackNo || 0);

/** Hands out each record at most once; returns null rather than guess between equally good candidates. */
export class RecordMatcher {
  constructor(records) {
    this.left = new Map(records.map((r) => [r.id, r]));
    this.bySize = new Map();
    this.byTitle = new Map();
    const add = (map, k, r) => { if (!map.has(k)) map.set(k, []); map.get(k).push(r); };
    for (const r of this.left.values()) { if (r.size) add(this.bySize, r.size, r); add(this.byTitle, titleKey(r), r); }
  }
  take(t) {
    // A song whose file was never opened (iCloud) or could not be read has no length and only a guessed title: go by size and file name
    const guessed = (r) => t.unread || r.unread || !r.duration;
    const usable = (r) => this.left.has(r.id) && (guessed(r) || sameLength(r, t));
    const size = (this.bySize.get(t.size) || []).filter(usable);
    const title = (this.byTitle.get(titleKey(t)) || []).filter((r) => usable(r) && !guessed(r) && sameNumber(r, t));
    const only = (list) => (list.length === 1 ? list[0] : null);
    const named = (list) => list.filter((r) => baseName(r.path) === baseName(t.path));
    // identical copies of one file are interchangeable, so there the first one will do
    const hit = title.find((r) => r.size === t.size && r.path === t.path)
      || title.find((r) => r.size === t.size && baseName(r.path) === baseName(t.path))
      || only(title) || only(named(title))
      || size.find((r) => guessed(r) && r.path === t.path)
      || only(named(size)) // untagged files: the album name comes from the folder, so it changed too
      || only(size.filter((r) => r.mtime === t.mtime));
    if (hit) this.left.delete(hit.id);
    return hit || null;
  }
  get rest() { return [...this.left.values()]; }
}

/** Adds what the record knows to a track without losing anything the track already has. */
export function applyRecord(t, r) {
  const union = (a, b) => [...new Set([...(a || []), ...(b || [])])];
  t.plays = Math.max(t.plays || 0, r.plays || 0);
  t.lastPlayed = Math.max(t.lastPlayed || 0, r.lastPlayed || 0);
  t.fav = !!(t.fav || r.fav);
  t.albumFav = !!(t.albumFav || r.albumFav);
  t.tags = union(t.tags, r.tags);
  t.albumTags = union(t.albumTags, r.albumTags);
  if (r.addedAt) t.addedAt = Math.min(t.addedAt || Infinity, r.addedAt);
  return t;
}
