// Backup file: everything the user added on top of the music files. The music itself is not included.
import { exportRecords, importRecords } from './library.js';
import { player, mergeHistory, isIOS } from './player.js';
import { exportEdits, importEdits } from './analysis.js';
import { exportLog, importLog } from './practice-log.js';

export async function downloadBackup() {
  const data = { app: 'sonare', version: 1, savedAt: Date.now(), ...(await exportRecords()), history: player.history, chordEdits: await exportEdits(), practice: exportLog() };
  const d = new Date();
  const name = `sonare-backup-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.json`;
  const file = new File([JSON.stringify(data)], name, { type: 'application/json' });
  if (isIOS && navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file] });
  else {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }
  localStorage.setItem('sonare.lastBackup', String(Date.now()));
}

// The file may have been edited or come from elsewhere: keep only the shapes the app expects.
const list = (v) => (Array.isArray(v) ? v : []);
const str = (v) => (typeof v === 'string' ? v : '');
const num = (v) => (Number.isFinite(v) && v >= 0 ? v : 0);
const strings = (v) => list(v).filter((x) => typeof x === 'string');
const QUALITIES = ['', 'm', '7', 'maj7', 'm7', 'dim', 'sus4'];
const isId = (v) => typeof v === 'string' && v.length > 0;

export function parseBackup(text) {
  let d;
  try { d = JSON.parse(text); } catch { d = null; }
  if (d?.app !== 'sonare' || !Array.isArray(d.tracks)) throw new Error('Sonare 백업 파일이 아니에요');
  if (d.version > 1) throw new Error('더 새로운 버전의 Sonare에서 만든 백업이에요. 앱을 새로고침한 뒤 다시 시도해 주세요');
  return {
    tracks: d.tracks.filter((r) => isId(r?.id)).map((r) => ({
      id: r.id, path: str(r.path), size: num(r.size), mtime: num(r.mtime), title: str(r.title), artist: str(r.artist), album: str(r.album),
      discNo: num(r.discNo) || null, trackNo: num(r.trackNo) || null, duration: num(r.duration), addedAt: num(r.addedAt), plays: num(r.plays), lastPlayed: num(r.lastPlayed),
      fav: r.fav === true, albumFav: r.albumFav === true, tags: strings(r.tags), albumTags: strings(r.albumTags),
    })),
    artistFavs: strings(d.artistFavs),
    playlists: list(d.playlists).filter((p) => /^[\w-]+$/.test(p?.id)).map((p) => ({ id: p.id, name: str(p.name) || '플레이리스트', created: num(p.created), tracks: strings(p.tracks) })),
    history: list(d.history).filter((h) => isId(h?.id) && num(h.at)).map((h) => ({ id: h.id, at: h.at })),
    chordEdits: list(d.chordEdits).filter((e) => isId(e?.id)).map((e) => ({
      id: e.id,
      edits: list(e.edits).filter((x) => x && num(x.end) > num(x.start) && Number.isInteger(x.root) && x.root >= -1 && x.root < 12 && QUALITIES.includes(x.q)).map(({ start, end, root, q }) => ({ start: num(start), end, root, q })),
    })),
    practice: list(d.practice).filter((s) => isId(s?.id) && num(s.at)).map((s) => ({
      at: s.at, id: s.id, sec: num(s.sec), clean: num(s.clean), retried: num(s.retried), skipped: num(s.skipped),
      chords: Object.fromEntries(Object.entries(s.chords && typeof s.chords === 'object' ? s.chords : {}).map(([k, c]) => [k, { n: num(c?.n), miss: num(c?.miss) }])),
    })),
  };
}

export async function restoreBackup(file) {
  const d = parseBackup(await file.text());
  const { mapId, matched, waiting } = await importRecords(d);
  const mapped = (items) => items.map((x) => ({ ...x, id: mapId(x.id) }));
  mergeHistory(mapped(d.history));
  await importEdits(mapped(d.chordEdits));
  await importLog(mapped(d.practice));
  return { matched, waiting };
}
