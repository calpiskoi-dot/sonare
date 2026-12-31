import { icon, ytMark } from './icons.js';
import {
  lib, loadLibrary, artUrl, addDirectory, setRootCloud, sweepUnreadable, addFiles, addDemo, scanRoot, removeRoot, clearAll, canPickDirectory,
  updateTracks, toggleArtistFav, createPlaylist, savePlaylist, deletePlaylist, norm, splitArtists, artistNames, addSongs, removeSongs, ensurePermission,
} from './library.js';
import {
  player, initPlayer, playTracks, playNext, addToQueue, startRadio, toggle, next, prev, seek, jumpTo, setVolume, toggleMute,
  pause, setShuffle, cycleRepeat, setRadio, removeFromQueue, moveInQueue, clearQueue, signalPath, QUALITY, setDsp, EQ_FREQS, EQ_PRESETS,
  refreshOutputs, outputs, setOutput, canSelectOutput, outputLabel, isIOS, graphActive,
} from './player.js';
import { renderPanel, updateLive, TABS, lyricsSettings } from './insights.js';
import { openPractice, practicePage } from './practice.js';
import { loadPracticeLog, clearLog } from './practice-log.js';
import { downloadBackup, restoreBackup } from './backup.js';
import { yt, trackOf, coverUrl, smallCoverUrl, loadYouTube, wipe as wipeYouTube } from './youtube.js';
import { ytMedia } from './youtube-player.js';
import { searchSection, hasResults, playlistCards, playlistCount, listInfo, settingsSection, watchUrl, listUrl, preload, submitClient, find, ytActions, reloadList, refreshSongs } from './youtube-page.js';
import { mountViz, kickViz, stopViz, paintBackdrop } from './viz.js';

// ---------- helpers ----------
const canPickCloud = canPickDirectory && !isIOS && /Mac/.test(navigator.platform);
// Phones, upright and on their side. The same condition is in app.css.
const phone = matchMedia('(max-width: 820px), (max-height: 500px) and (pointer: coarse)');
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const enc = encodeURIComponent;
const dec = decodeURIComponent;
const fmtTime = (s) => { s = Math.max(0, Math.floor(s || 0)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`; };
const fmtLong = (s) => { const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60); return h ? `${h}시간 ${m}분` : `${m}분`; };
const fmtNum = (n) => n.toLocaleString('ko-KR');
const initial = (s) => (s || '?').trim().charAt(0).toUpperCase();
const collator = new Intl.Collator('ko', { numeric: true, sensitivity: 'base' });
const sortName = (s) => (s || '').replace(/^(the|a|an)\s+/i, '');
const ago = (ts) => {
  const d = (Date.now() - ts) / 1000;
  if (d < 60) return '방금'; if (d < 3600) return `${Math.floor(d / 60)}분 전`; if (d < 86400) return `${Math.floor(d / 3600)}시간 전`;
  if (d < 86400 * 7) return `${Math.floor(d / 86400)}일 전`; return new Date(ts).toLocaleDateString('ko-KR');
};
function fmtBadge(a) {
  if (a.quality === 'hires') return `<span class="badge hires">${a.maxBits || 24}/${(a.maxRate / 1000).toString().replace(/\.0$/, '')}</span>`;
  if (a.quality === 'lossy') return '';
  return '';
}
function fmtTrackFormat(t) {
  if (t.yt) return t.embeddable ? 'YouTube' : '재생 불가';
  if (t.lossless) return `${t.codec}${t.bitDepth ? ` ${t.bitDepth}/${(t.sampleRate / 1000).toString().replace(/\.0$/, '')}` : ''}`;
  return `${t.codec}${t.bitrate ? ` ${t.bitrate}k` : ''}`;
}

const state = {
  albumFocus: JSON.parse(localStorage.getItem('sonare.albumFocus') || '{"sort":"artist","quality":"","genre":"","decade":"","fav":false}'),
  artistSort: 'name',
  trackSort: { key: 'artist', dir: 1 },
  lists: {},
  searchAll: {}, // list -> the search whose rows are all shown
  scroll: {},
  theme: localStorage.getItem('sonare.theme') || 'dark',
};

// ---------- theme ----------
function applyTheme() {
  const t = state.theme === 'system' ? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : state.theme;
  document.documentElement.classList.toggle('light', t === 'light');
  $('meta[name=theme-color]')?.setAttribute('content', t === 'light' ? '#f6f6f7' : '#141416');
}
matchMedia('(prefers-color-scheme: light)').addEventListener?.('change', applyTheme);

// ---------- covers (lazy) ----------
function coverHtml(albumKey, label = '', cls = '', extra = '') {
  return `<div class="cover ${cls}" data-art="${esc(albumKey || '')}"><div class="ph">${esc(initial(label))}</div>${extra}</div>`;
}
const io = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    io.unobserve(e.target);
    loadCover(e.target);
  }
}, { rootMargin: '400px' });
async function loadCover(el) {
  const key = el.dataset.art;
  if (!key || el.querySelector('img')) return;
  const url = await (el.matches('.hero-inner > .cover') ? coverUrl : smallCoverUrl)(key);
  if (!url || el.querySelector('img')) return;
  const img = new Image();
  img.decoding = 'async';
  img.alt = '';
  img.onload = () => { img.classList.add('loaded'); el.querySelector('.ph')?.remove(); };
  img.src = url;
  el.prepend(img);
}
function hydrate(root = document) {
  for (const el of root.querySelectorAll('.cover[data-art]')) if (!el.querySelector('img')) io.observe(el);
  // cards, rows and links are plain elements: let Tab reach them (Enter is handled in the keydown listener)
  for (const el of root.querySelectorAll('[data-act]:not(button):not([tabindex])')) { el.tabIndex = 0; if (el.dataset.act !== 'row' && el.dataset.act !== 'practice') el.setAttribute('role', 'link'); }
}
// Re-rendering replaces the elements, so put keyboard focus back on the one that had it
function keepFocus(root, draw) {
  const el = root.contains(document.activeElement) ? document.activeElement : null;
  const attrs = el && ['act', 'key', 'id', 'i', 'href', 'list'].filter((k) => el.dataset[k] != null).map((k) => `[data-${k}="${CSS.escape(el.dataset[k])}"]`).join('');
  draw();
  if (attrs) root.querySelector(attrs)?.focus({ preventScroll: true });
}

// ---------- menus / popovers / modal / toast ----------
let openPop = null;
function closePop() { openPop?.remove(); openPop = null; $('.pop-scrim')?.remove(); }
function showPop(html, anchor, cls = '') {
  const r = anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : { left: anchor.x, right: anchor.x, top: anchor.y, bottom: anchor.y };
  closePop();
  const el = document.createElement('div');
  el.className = 'popover ' + cls;
  el.innerHTML = html;
  // on a phone it comes up from the bottom, within reach of the thumb (not over a YouTube video, which nothing may cover)
  if (phone.matches && !videoShown()) {
    const scrim = document.createElement('div');
    scrim.className = 'pop-scrim';
    scrim.onclick = closePop; // on click, not on touch: the tap must not reach what is underneath
    el.classList.add('sheet');
    document.body.append(scrim, el);
    dragAway(el, { from: () => el.scrollTop <= 0, away: closePop });
    return openPop = el;
  }
  document.body.appendChild(el);
  const w = el.offsetWidth, h = el.offsetHeight;
  let x = Math.min(r.left, innerWidth - w - 10);
  let y = r.bottom + 6;
  if (y + h > innerHeight - 10) y = Math.max(10, r.top - h - 6);
  const v = videoShown() && $('#ytDock').getBoundingClientRect(); // nothing may cover a YouTube video
  if (v && x < v.right && x + w > v.left && y < v.bottom && y + h > v.top) {
    const above = v.top - 18, below = innerHeight - v.bottom - 18;
    y = above > below ? Math.max(10, v.top - h - 8) : v.bottom + 8;
    el.style.maxHeight = `${Math.max(above, below)}px`;
  }
  el.style.left = Math.max(10, x) + 'px';
  el.style.top = y + 'px';
  openPop = el;
  return el;
}
function menu(anchor, items, title = '') {
  const html = (title ? `<div class="sheet-title">${esc(title)}</div>` : '') + items.map((it, i) => {
    if (it === '-') return '<div class="menu-sep"></div>';
    if (it.header) return `<div class="menu-label">${esc(it.header)}</div>`;
    return `<button class="menu-item" data-mi="${i}">${it.icon ? icon(it.icon) : ''}<span>${esc(it.label)}</span></button>`;
  }).join('');
  const el = showPop(html, anchor);
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-mi]');
    if (!b) return;
    const it = items[+b.dataset.mi];
    closePop();
    it.fn?.(b);
  });
}
document.addEventListener('pointerdown', (e) => { if (openPop && !openPop.contains(e.target) && !e.target.closest('[data-keep-pop], .pop-scrim')) closePop(); }, true);

// Swiping down follows the finger and puts a sheet or the now playing screen away; sideways is up to the caller
function dragAway(el, { from = () => true, away, across, side }) {
  let x = 0, y = 0, at = 0, dir = '', moved = 0;
  const reset = () => { el.style.transition = el.style.transform = ''; if (side?.()) side().style.transform = ''; dir = ''; };
  el.addEventListener('touchstart', (e) => {
    dir = e.touches.length === 1 && from(e) ? '?' : '';
    ({ clientX: x, clientY: y } = e.touches[0]);
    at = e.timeStamp; moved = 0;
  }, { passive: true });
  el.addEventListener('touchmove', (e) => {
    if (!dir) return;
    const dx = e.touches[0].clientX - x, dy = e.touches[0].clientY - y;
    if (dir === '?') {
      if (Math.hypot(dx, dy) < 8) return;
      dir = dy > Math.abs(dx) ? 'down' : across && Math.abs(dx) > Math.abs(dy) && side()?.contains(e.target) ? 'side' : '';
      if (!dir) return;
      el.style.transition = 'none';
    }
    if (e.cancelable) e.preventDefault();
    moved = dir === 'down' ? Math.max(0, dy) : dx;
    if (dir === 'down') el.style.transform = `translateY(${moved}px)`;
    else side().style.transform = `translateX(${moved * 0.6}px)`;
  }, { passive: false });
  el.addEventListener('touchend', (e) => {
    const was = dir, speed = Math.abs(moved) / Math.max(1, e.timeStamp - at); // px per ms
    reset();
    if (was === 'down' && (moved > 110 || (moved > 30 && speed > 0.5))) away();
    if (was === 'side' && (Math.abs(moved) > 80 || (Math.abs(moved) > 30 && speed > 0.5))) across(moved < 0 ? 1 : -1);
  });
  el.addEventListener('touchcancel', reset);
}

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove('show'), 2200);
}
function promptDialog(title, value = '', placeholder = '') {
  return new Promise((resolve) => {
    const m = $('#modal');
    m.innerHTML = `<form class="dialog"><h3>${esc(title)}</h3><input type="text" value="${esc(value)}" placeholder="${esc(placeholder)}" autocomplete="off"><div class="btn-row"><button type="button" class="btn ghost" data-x>취소</button><button class="btn primary">확인</button></div></form>`;
    m.classList.add('open');
    const inp = $('input', m);
    setTimeout(() => { inp.focus(); inp.select(); }, 30);
    const done = (v) => { m.classList.remove('open'); m.innerHTML = ''; resolve(v); };
    $('form', m).onsubmit = (e) => { e.preventDefault(); done(inp.value.trim() || null); };
    $('[data-x]', m).onclick = () => done(null);
    m.onclick = (e) => { if (e.target === m) done(null); };
  });
}
function confirmDialog(title, body, okLabel = '확인') {
  return new Promise((resolve) => {
    const m = $('#modal');
    m.innerHTML = `<div class="dialog"><h3>${esc(title)}</h3><p class="muted" style="line-height:1.6">${esc(body)}</p><div class="btn-row"><button class="btn ghost" data-x>취소</button><button class="btn primary" data-ok>${esc(okLabel)}</button></div></div>`;
    m.classList.add('open');
    const done = (v) => { m.classList.remove('open'); m.innerHTML = ''; resolve(v); };
    $('[data-ok]', m).onclick = () => done(true);
    $('[data-x]', m).onclick = () => done(false);
  });
}

// ---------- shared menus ----------
function playlistPicker(anchor, ids) {
  menu(anchor, [
    { header: '플레이리스트에 추가' },
    { icon: 'plus', label: '새 플레이리스트…', fn: async () => { const n = await promptDialog('새 플레이리스트', '', '이름'); if (n) { await createPlaylist(n, ids); toast(`'${n}'에 ${ids.length}곡 추가`); } } },
    ...(lib.playlists.length ? ['-'] : []),
    ...lib.playlists.map((p) => ({ icon: 'playlist', label: p.name, fn: async () => { p.tracks.push(...ids); await savePlaylist(p); toast(`'${p.name}'에 ${ids.length}곡 추가`); } })),
  ]);
}
async function editTags(tracks, field, title) {
  const current = [...new Set(tracks.flatMap((t) => t[field] || []))];
  const v = await promptDialog(title, current.join(', '), '쉼표로 구분 (예: 드라이브, 새벽)');
  if (v === null) return;
  const tags = v.split(',').map((x) => x.trim()).filter(Boolean);
  updateTracks(tracks, (t) => { t[field] = tags; });
  toast('태그를 저장했습니다');
}
function albumMenu(anchor, key) {
  const a = lib.albums.get(key);
  if (!a) return;
  const ids = a.tracks.map((t) => t.id);
  menu(anchor, [
    { icon: 'play', label: '지금 재생', fn: () => playTracks(ids, 0, { shuffle: false }) },
    { icon: 'shuffle', label: '셔플 재생', fn: () => playTracks(ids, 0, { shuffle: true }) },
    { icon: 'playNext', label: '다음에 재생', fn: () => { playNext(ids); toast('다음 곡으로 추가했습니다'); } },
    { icon: 'addQueue', label: '대기열에 추가', fn: () => { addToQueue(ids); toast('대기열에 추가했습니다'); } },
    { icon: 'radio', label: '이 앨범으로 라디오 시작', fn: () => startRadio(ids) },
    '-',
    { icon: 'playlist', label: '플레이리스트에 추가…', fn: (b) => playlistPicker(anchor, ids) },
    { icon: a.fav ? 'heartFill' : 'heart', label: a.fav ? '즐겨찾기 해제' : '즐겨찾기', fn: () => updateTracks(a.tracks, (t) => { t.albumFav = !a.fav; }) },
    { icon: 'tag', label: '태그 편집…', fn: () => editTags(a.tracks, 'albumTags', '앨범 태그') },
    '-',
    { icon: 'artist', label: '아티스트로 이동', fn: () => go(`/artist/${enc(norm(splitArtists(a.albumArtist)[0] || a.albumArtist))}`) },
  ], a.title);
}
function openOnYouTube(id) { pause(); window.open(watchUrl(trackOf(id)), '_blank', 'noopener'); }
function youtubeItems(anchor, t) {
  const id = t.id, saved = lib.tracks.has(id), name = artistNames(t)[0];
  return [
    ...(t.embeddable ? [
      { icon: 'play', label: '지금 재생', fn: () => playTracks([id], 0, { shuffle: false }) },
      { icon: 'playNext', label: '다음에 재생', fn: () => { playNext([id]); toast('다음 곡으로 추가했습니다'); } },
      { icon: 'addQueue', label: '대기열에 추가', fn: () => { addToQueue([id]); toast('대기열에 추가했습니다'); } },
      '-'] : []),
    saved ? { icon: 'close', label: '라이브러리에서 빼기', fn: () => { removeSongs([id]); toast('라이브러리에서 뺐습니다'); } }
      : { icon: 'plus', label: '라이브러리에 추가', fn: () => { addSongs([id]); toast('라이브러리에 추가했습니다'); } },
    { icon: 'playlist', label: '플레이리스트에 추가…', fn: () => playlistPicker(anchor, [id]) },
    { icon: t.fav ? 'heartFill' : 'heart', label: t.fav ? '즐겨찾기 해제' : '즐겨찾기', fn: () => updateTracks(addSongs([id]), (x) => { x.fav = !x.fav; }) },
    { icon: 'tag', label: '태그 편집…', fn: () => editTags(addSongs([id]), 'tags', '트랙 태그') },
    '-',
    ...(name && lib.artists.has(norm(name)) ? [{ icon: 'artist', label: '아티스트로 이동', fn: () => go(`/artist/${enc(norm(name))}`) }] : []),
    { icon: 'expand', label: 'YouTube에서 열기', fn: () => openOnYouTube(id) },
  ];
}
function trackMenu(anchor, id, pos = -1) {
  const t = trackOf(id);
  if (!t) return;
  const pl = pos >= 0 && lib.playlists.find((p) => p.id === parseHash().arg);
  const size = pl && state.plPos.length;
  menu(anchor, [
    ...(pl ? [
      { icon: 'close', label: '이 플레이리스트에서 빼기', fn: () => removeFromPlaylist(pl, pos) },
      ...(pos > 0 ? [{ icon: 'up', label: '위로 옮기기', fn: () => moveInPlaylist(pl, pos, pos - 1) }] : []),
      ...(pos < size - 1 ? [{ icon: 'down', label: '아래로 옮기기', fn: () => moveInPlaylist(pl, pos, pos + 1) }] : []),
      '-'] : []),
    ...(t.yt ? youtubeItems(anchor, t) : fileItems(anchor, t)),
  ], t.title);
}
function fileItems(anchor, t) {
  const id = t.id;
  return [
    { icon: 'play', label: '지금 재생', fn: () => playTracks([id], 0, { shuffle: false }) },
    { icon: 'playNext', label: '다음에 재생', fn: () => { playNext([id]); toast('다음 곡으로 추가했습니다'); } },
    { icon: 'addQueue', label: '대기열에 추가', fn: () => { addToQueue([id]); toast('대기열에 추가했습니다'); } },
    { icon: 'radio', label: '이 곡으로 라디오 시작', fn: () => startRadio([id]) },
    '-',
    { icon: 'playlist', label: '플레이리스트에 추가…', fn: () => playlistPicker(anchor, [id]) },
    { icon: t.fav ? 'heartFill' : 'heart', label: t.fav ? '즐겨찾기 해제' : '즐겨찾기', fn: () => updateTracks([t], (x) => { x.fav = !x.fav; }) },
    { icon: 'tag', label: '태그 편집…', fn: () => editTags([t], 'tags', '트랙 태그') },
    '-',
    { icon: 'album', label: '앨범으로 이동', fn: () => go(`/album/${enc(t.albumKey)}`) },
    { icon: 'artist', label: '아티스트로 이동', fn: () => go(`/artist/${enc(norm(splitArtists(t.artist)[0]))}`) },
    { icon: 'track', label: '가사·코드·분석', fn: () => openInsights(id, 'chords') },
    { icon: 'piano', label: '피아노 연습', fn: () => openPractice(id) },
    ...(yt.connected ? [{ icon: 'video', label: 'YouTube에서 찾기', fn: () => findOnYouTube(`${splitArtists(t.artist)[0] || ''} ${t.title}`.trim()) }] : []),
    { icon: 'info', label: '파일 정보', fn: () => showInfo(t) },
  ];
}
// Positions on screen skip tracks that are missing from the library; state.plPos has their real places.
async function removeFromPlaylist(p, pos) {
  p.tracks.splice(state.plPos[pos], 1);
  await savePlaylist(p);
  toast(`'${p.name}'에서 뺐습니다`);
}
async function moveInPlaylist(p, from, to) {
  if (from === to) return;
  const a = state.plPos[from], b = state.plPos[to];
  p.tracks.splice(b, 0, p.tracks.splice(a, 1)[0]);
  await savePlaylist(p);
}
function showInfo(t) {
  const m = $('#modal');
  const rows = [['제목', t.title], ['아티스트', t.artist], ['앨범', t.album], ['앨범 아티스트', t.albumArtist], ['작곡가', t.composer], ['장르', (t.genres || []).join(', ')], ['연도', t.year],
    ['트랙', [t.discNo && `디스크 ${t.discNo}`, t.trackNo && `${t.trackNo}번`].filter(Boolean).join(' · ')], ['형식', fmtTrackFormat(t)], ['채널', t.channels], ['길이', t.duration ? fmtTime(t.duration) : t.unread ? '재생하면 표시됩니다' : '알 수 없음'],
    ['ReplayGain', t.rgTrack != null ? `${t.rgTrack} dB (트랙)${t.rgAlbum != null ? ` / ${t.rgAlbum} dB (앨범)` : ''}` : '없음'], ['재생 횟수', t.plays || 0], ['경로', t.path]];
  m.innerHTML = `<div class="dialog" style="width:min(560px,100%)"><h3>파일 정보</h3><div style="display:grid;grid-template-columns:110px 1fr;gap:8px 14px;font-size:13px">${rows.filter((r) => r[1] !== '' && r[1] != null).map((r) => `<div class="faint">${r[0]}</div><div style="overflow-wrap:anywhere">${esc(r[1])}</div>`).join('')}</div><div class="btn-row"><button class="btn" data-x>닫기</button></div></div>`;
  m.classList.add('open');
  $('[data-x]', m).onclick = () => { m.classList.remove('open'); };
  m.onclick = (e) => { if (e.target === m) m.classList.remove('open'); };
}

function showUnreadable(r) {
  const m = $('#modal');
  m.innerHTML = `<div class="dialog" style="width:min(560px,100%)"><h3>읽을 수 없어 뺀 파일</h3><p class="muted" style="font-size:13px">원본 파일은 그대로 있습니다. 파일을 고치거나 다시 받은 뒤 폴더를 다시 스캔하면 즐겨찾기와 재생 기록까지 함께 돌아옵니다.</p>
    <div class="scroll" style="max-height:50vh;font-size:13px;line-height:1.8;overflow-wrap:anywhere">${Object.keys(r.unreadable || {}).sort(collator.compare).map((p) => `<div>${esc(p)}</div>`).join('')}</div><div class="btn-row"><button class="btn" data-x>닫기</button></div></div>`;
  m.classList.add('open');
  m.onclick = (e) => { if (e.target === m || e.target.closest('[data-x]')) m.classList.remove('open'); };
}

// ---------- components ----------
function albumCard(a) {
  return `<div class="card" data-act="open-album" data-key="${esc(a.key)}">
    ${coverHtml(a.key, a.title, '', `${a.quality === 'hires' ? fmtBadge(a) : ''}<button class="hover-more" data-act="album-menu" data-key="${esc(a.key)}" aria-label="더 보기">${icon('more')}</button><button class="hover-play" data-act="play-album" data-key="${esc(a.key)}" aria-label="재생">${icon('play')}</button>`)}
    <div class="card-title" title="${esc(a.title)}">${esc(a.title)}</div>
    <div class="card-sub">${esc(a.albumArtist)}${a.year ? ` · ${a.year}` : ''}</div>
  </div>`;
}
// who a song is by, with YouTube's icon on the songs that come from there
const byline = (t) => `${t.yt ? ytMark : ''}${esc(t.artist)}`;
function songCard(t) {
  return `<div class="card" data-act="play-song" data-id="${esc(t.id)}">
    ${coverHtml(t.albumKey, t.title, '', `<button class="hover-more" data-act="track-menu" data-id="${esc(t.id)}" aria-label="더 보기">${icon('more')}</button><button class="hover-play" data-act="play-song" data-id="${esc(t.id)}" aria-label="재생">${icon('play')}</button>`)}
    <div class="card-title" title="${esc(t.title)}">${esc(t.title)}</div><div class="card-sub">${byline(t)}</div></div>`;
}
function artistCover(ar) {
  const first = [...ar.albums][0];
  return coverHtml(first || ar.tracks[0]?.albumKey, ar.name, 'round');
}
// A YouTube channel can be anyone who uploads. YouTube's own artist channels, which end in "- Topic", are listed as artists
const listedArtists = () => [...lib.artists.values()].filter((a) => a.albums.size || a.tracks.some((t) => t.artist.endsWith(' - Topic')));
function artistCard(ar) {
  return `<div class="card artist" data-act="nav" data-href="/artist/${enc(ar.key)}">${artistCover(ar)}
    <div class="card-title">${esc(ar.name)}</div><div class="card-sub">${ar.albums.size ? `앨범 ${ar.albums.size} · ` : ''}트랙 ${ar.tracks.length}</div></div>`;
}
function mosaic(keys) {
  const k = [...new Set(keys)].slice(0, 4);
  if (k.length < 4) return `<div class="mosaic single">${coverHtml(k[0], '♪')}</div>`;
  return `<div class="mosaic">${k.map((x) => coverHtml(x, '')).join('')}</div>`;
}
function playingMark(id) {
  if (player.current?.id !== id) return null;
  return `<span class="eq-bars ${player.playing ? '' : 'paused'}"><i></i><i></i><i></i></span>`;
}
function trackRow(t, i, list, opts = {}) {
  const mark = playingMark(t.id);
  const num = i < 0 ? '' : opts.num === 'track' ? (t.trackNo || '') : i + 1;
  const off = t.yt && !t.embeddable; // the uploader only allows it on YouTube itself
  return `<div class="trow ${player.current?.id === t.id ? 'playing' : ''} ${off ? 'off' : ''}" data-act="${opts.act || 'row'}" data-list="${list}" data-i="${i}" data-id="${esc(t.id)}" ${opts.reorder ? `draggable="true" data-pi="${i}"` : ''} ${opts.style ? `style="${opts.style}"` : ''}>
    <div class="t-num">${mark || `<span class="n">${num}</span>`}<button class="iconbtn sm play-i" data-act="${opts.act || 'play-row'}" data-list="${list}" data-i="${i}" data-id="${esc(t.id)}" aria-label="${opts.act ? '연습 시작' : '재생'}">${icon('play')}</button></div>
    <div class="t-main">${opts.cover ? coverHtml(t.albumKey, t.album, 'mini-cover') : ''}<div class="t-text"><div class="t-title">${esc(t.title)}</div>
      ${opts.sub !== false || t.yt ? `<div class="t-sub">${byline(t)}${opts.cover && opts.compact && !t.yt ? ` · ${esc(t.album)}` : ''}</div>` : ''}</div></div>
    ${opts.album === false ? '' : t.yt ? '<div class="t-col t-album"></div>' : `<div class="t-col t-album link" data-act="nav" data-href="/album/${enc(t.albumKey)}">${esc(t.album)}</div>`}
    <div class="t-fmt">${esc(fmtTrackFormat(t))}</div>
    <div class="t-dur">${t.duration ? fmtTime(t.duration) : t.unread ? `<span title="재생하면 iCloud에서 받아 곡 정보를 채웁니다">${icon('cloud')}</span>` : '–'}</div>
    <div class="t-act"><button class="iconbtn sm fav-btn ${t.fav ? 'on' : ''}" data-act="fav-track" data-id="${esc(t.id)}" aria-label="즐겨찾기">${icon(t.fav ? 'heartFill' : 'heart')}</button><button class="iconbtn sm" data-act="track-menu" data-id="${esc(t.id)}" ${opts.reorder ? `data-pos="${i}"` : ''} aria-label="더 보기">${icon('more')}</button></div>
  </div>`;
}
function playRow(el) {
  if (+el.dataset.i < 0) toast('올린 사람이 다른 앱에서의 재생을 막아 둔 동영상입니다');
  else playTracks(state.lists[el.dataset.list], +el.dataset.i, { shuffle: false });
}
function trackList(tracks, list, opts = {}) {
  const plays = (t) => !t.yt || t.embeddable;
  state.lists[list] = tracks.filter(plays).map((t) => t.id);
  let i = 0; // positions in the list that plays
  if (opts.reorder) { state.lists[list] = tracks.map((t) => t.id); return `<div class="tracks">${tracks.map((t, k) => trackRow(t, k, list, opts)).join('')}</div>`; }
  return `<div class="tracks ${opts.album === false ? 'compact' : ''}">${tracks.map((t) => trackRow(t, plays(t) ? i++ : -1, list, opts)).join('')}</div>`;
}
function playButtons(list, extra = '') {
  return `<div class="btn-row"><button class="btn primary" data-act="play-list" data-list="${list}">${icon('play')}재생</button>
    <button class="btn" data-act="shuffle-list" data-list="${list}">${icon('shuffle')}셔플</button>
    <button class="btn" data-act="radio-list" data-list="${list}">${icon('radio')}라디오</button>${extra}</div>`;
}

// ---------- views ----------
const views = {};

views.home = () => {
  const albums = [...lib.albums.values()];
  const songs = [...lib.tracks.values()].filter((t) => t.yt);
  const played = new Map(player.history.filter((h) => trackOf(h.id)?.yt).reverse().map((h) => [h.id, h.at])); // id -> last time
  if (!albums.length && !songs.length && !played.size) return emptyLibrary();
  const hr = new Date().getHours();
  const greet = hr < 5 ? '깊은 밤이네요' : hr < 11 ? '좋은 아침이에요' : hr < 17 ? '좋은 오후예요' : '좋은 저녁이에요';
  // albums and single YouTube songs share the rows, newest first
  const merge = (as, at, ys) => [...as.map((a) => [at(a), albumCard(a)]), ...ys.map(([t, when]) => [when, songCard(t)])].sort((a, b) => b[0] - a[0]).slice(0, 18).map((x) => x[1]);
  const recentAdded = merge(albums, (a) => a.addedAt, songs.map((t) => [t, t.addedAt]));
  const recentPlayed = merge(albums.filter((a) => a.lastPlayed), (a) => a.lastPlayed, [...played].map(([id, at]) => [trackOf(id), at]));
  const favs = albums.filter((a) => a.fav).slice(0, 18);
  const rediscover = albums.filter((a) => !a.lastPlayed || Date.now() - a.lastPlayed > 30 * 86400000).sort(() => Math.random() - 0.5).slice(0, 12);
  const topArtists = [...lib.artists.values()].filter((a) => a.plays).sort((a, b) => b.plays - a.plays).slice(0, 12);
  const dur = [...lib.tracks.values()].reduce((s, t) => s + (t.duration || 0), 0);
  const row = (title, items, href, fn = albumCard) => items.length ? `<div class="section-title">${title}${href ? `<a class="more" href="#${href}">모두 보기</a>` : ''}</div><div class="row-scroll">${items.map(fn).join('')}</div>` : '';
  return `<div class="page">
    <div class="hero-home"><h1>${greet}</h1><div class="muted">라이브러리에 ${fmtNum(lib.tracks.size)}곡, ${fmtLong(dur)} 분량의 음악이 있습니다.</div>
    <div class="stats">
      <div class="stat" data-act="nav" data-href="/artists"><b>${fmtNum(listedArtists().length)}</b><span>아티스트</span></div>
      <div class="stat" data-act="nav" data-href="/albums"><b>${fmtNum(albums.length)}</b><span>앨범</span></div>
      <div class="stat" data-act="nav" data-href="/tracks"><b>${fmtNum(lib.tracks.size)}</b><span>트랙</span></div>
      <div class="stat" data-act="nav" data-href="/composers"><b>${fmtNum(lib.composers.size)}</b><span>작곡가</span></div>
    </div></div>
    ${row('최근 재생', recentPlayed, '/history', (x) => x)}
    ${row('최근 추가', recentAdded, '/albums?sort=added', (x) => x)}
    ${row('즐겨찾는 앨범', favs, '/favorites')}
    ${row('자주 듣는 아티스트', topArtists, '/artists', artistCard)}
    ${row('다시 들어볼 만한 앨범', rediscover, null)}
  </div>`;
};

function emptyLibrary() {
  return `<div class="page"><div class="empty"><div class="empty-art"></div><h2>음악을 가져오세요</h2>
    <p>컴퓨터의 음악 폴더를 연결하면 태그와 앨범아트를 읽어 라이브러리를 만듭니다. 파일은 기기 밖으로 전송되지 않습니다.</p>
    ${importButtons()}
    <p class="faint" style="font-size:12.5px;margin-top:22px">${canPickDirectory ? '폴더 연결은 파일을 복사하지 않고 원래 위치에서 바로 재생합니다.' + (canPickCloud ? '<br>iCloud 폴더는 곡을 재생할 때만 내려받습니다.' : '') : '이 브라우저에서는 선택한 파일을 앱 저장공간에 복사해 둡니다. Windows·macOS의 Chrome 또는 Edge에서는 폴더를 복사 없이 연결할 수 있습니다.'}</p>
  </div></div>`;
}
function importButtons() {
  return `<div class="btn-row" style="justify-content:inherit">
    ${canPickDirectory ? `<button class="btn primary" data-act="add-dir">${icon('folder')}음악 폴더 연결</button>` : ''}
    ${canPickCloud ? `<button class="btn" data-act="add-dir-cloud">${icon('cloud')}iCloud 폴더 연결</button>` : ''}
    ${!canPickDirectory && !isIOS ? `<button class="btn primary" data-act="add-dir-upload">${icon('folder')}폴더 선택</button>` : ''}
    <button class="btn ${canPickDirectory || !isIOS ? '' : 'primary'}" data-act="add-files">${icon('file')}파일 선택</button>
    <button class="btn ghost" data-act="add-demo">${icon('sparkle')}데모 라이브러리</button>
  </div>`;
}

views.albums = (q) => {
  const f = state.albumFocus;
  if (q.sort) f.sort = q.sort;
  let albums = [...lib.albums.values()];
  const all = albums;
  if (f.quality) albums = albums.filter((a) => a.quality === f.quality);
  if (f.genre) albums = albums.filter((a) => a.genres.some((g) => norm(g) === f.genre));
  if (f.decade) albums = albums.filter((a) => a.year && Math.floor(a.year / 10) * 10 === +f.decade);
  if (f.fav) albums = albums.filter((a) => a.fav);
  const sorters = {
    artist: (a, b) => collator.compare(sortName(a.albumArtist), sortName(b.albumArtist)) || (a.year || 0) - (b.year || 0),
    title: (a, b) => collator.compare(sortName(a.title), sortName(b.title)),
    year: (a, b) => (b.year || 0) - (a.year || 0),
    added: (a, b) => b.addedAt - a.addedAt,
    played: (a, b) => b.lastPlayed - a.lastPlayed,
    plays: (a, b) => b.plays - a.plays,
  };
  albums.sort(sorters[f.sort] || sorters.artist);
  const genres = [...lib.genres.values()].sort((a, b) => b.albums.size - a.albums.size);
  const decades = [...new Set(all.filter((a) => a.year).map((a) => Math.floor(a.year / 10) * 10))].sort();
  localStorage.setItem('sonare.albumFocus', JSON.stringify(f));
  state.lists.albums = albums.flatMap((a) => a.tracks.map((t) => t.id));
  return `<div class="page">
    <div class="page-head"><h1 class="page-title">앨범</h1><div class="page-sub">${fmtNum(albums.length)}${albums.length !== all.length ? ` / ${fmtNum(all.length)}` : ''}</div></div>
    <div class="focusbar">
      <select class="chip" data-focus="sort">${[['artist', '아티스트순'], ['title', '제목순'], ['year', '발매연도순'], ['added', '최근 추가순'], ['played', '최근 재생순'], ['plays', '많이 들은 순']].map(([v, l]) => `<option value="${v}" ${f.sort === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <button class="chip ${f.fav ? 'on' : ''}" data-act="focus-fav">${icon('heart')}즐겨찾기</button>
      <button class="chip ${f.quality === 'hires' ? 'on' : ''}" data-act="focus-q" data-q="hires">고해상도</button>
      <button class="chip ${f.quality === 'cd' ? 'on' : ''}" data-act="focus-q" data-q="cd">CD 음질</button>
      <button class="chip ${f.quality === 'lossy' ? 'on' : ''}" data-act="focus-q" data-q="lossy">손실 압축</button>
      <select class="chip" data-focus="genre"><option value="">모든 장르</option>${genres.map((g) => `<option value="${esc(g.key)}" ${f.genre === g.key ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}</select>
      <select class="chip" data-focus="decade"><option value="">모든 연대</option>${decades.map((d) => `<option value="${d}" ${+f.decade === d ? 'selected' : ''}>${d}년대</option>`).join('')}</select>
      <span class="spacer"></span>
      <button class="chip" data-act="shuffle-list" data-list="albums">${icon('shuffle')}셔플</button>
    </div>
    ${albums.length ? `<div class="grid">${albums.map(albumCard).join('')}</div>` : '<p class="muted">조건에 맞는 앨범이 없습니다.</p>'}
  </div>`;
};

views.album = (q, key) => {
  const a = lib.albums.get(key);
  if (!a) return notFound();
  const discs = new Map();
  for (const t of a.tracks) { const d = t.discNo || 1; if (!discs.has(d)) discs.set(d, []); discs.get(d).push(t); }
  state.lists.album = a.tracks.map((t) => t.id);
  let idx = 0;
  const body = [...discs.entries()].map(([d, ts]) => `${a.discs > 1 ? `<div class="disc-head">디스크 ${d}</div>` : ''}${ts.map((t) => trackRow(t, idx++, 'album', { num: 'track', album: false, sub: t.artist !== a.albumArtist })).join('')}`).join('');
  const artistLinks = splitArtists(a.albumArtist).map((n) => `<span class="link" data-act="nav" data-href="/artist/${enc(norm(n))}">${esc(n)}</span>`).join(', ');
  const fmt = a.tracks[0];
  const others = [...(lib.artists.get(norm(splitArtists(a.albumArtist)[0]))?.albums || [])].filter((k) => k !== a.key).map((k) => lib.albums.get(k)).filter(Boolean);
  return `<div class="page">
    <div class="hero"><div class="hero-bg" data-bg="${esc(a.key)}"></div><div class="hero-inner">
      ${coverHtml(a.key, a.title)}
      <div class="hero-text"><div class="hero-kicker">앨범</div><h1 class="hero-title">${esc(a.title)}</h1>
        <div class="hero-artist">${artistLinks}</div>
        <div class="hero-meta">${a.year ? `<span>${a.year}</span><span class="dot"></span>` : ''}${a.genres.slice(0, 3).map((g) => `<span class="link" data-act="nav" data-href="/genre/${enc(norm(g))}">${esc(g)}</span>`).join(', ')}${a.genres.length ? '<span class="dot"></span>' : ''}<span>${a.tracks.length}곡</span><span class="dot"></span><span>${fmtLong(a.duration)}</span><span class="dot"></span><span>${esc(fmtTrackFormat(fmt))}</span></div>
        ${a.tags.length ? `<div class="tag-list">${a.tags.map((t) => `<span class="tag" data-act="nav" data-href="/tag/${enc(norm(t))}">${icon('tag')}${esc(t)}</span>`).join('')}</div>` : ''}
        ${playButtons('album', `<button class="iconbtn fav-btn ${a.fav ? 'on' : ''}" data-act="fav-album" data-key="${esc(a.key)}" aria-label="즐겨찾기">${icon(a.fav ? 'heartFill' : 'heart')}</button><button class="iconbtn" data-act="album-menu" data-key="${esc(a.key)}" aria-label="더 보기">${icon('more')}</button>`)}
      </div></div></div>
    <div class="tracks compact">${body}</div>
    ${others.length ? `<div class="section-title">${esc(splitArtists(a.albumArtist)[0])}의 다른 앨범</div><div class="row-scroll">${others.map(albumCard).join('')}</div>` : ''}
  </div>`;
};

views.artists = () => {
  const artists = listedArtists();
  artists.sort(state.artistSort === 'plays' ? (a, b) => b.plays - a.plays : state.artistSort === 'albums' ? (a, b) => b.albums.size - a.albums.size : (a, b) => collator.compare(sortName(a.name), sortName(b.name)));
  return `<div class="page"><div class="page-head"><h1 class="page-title">아티스트</h1><div class="page-sub">${fmtNum(artists.length)}</div></div>
    <div class="focusbar"><select class="chip" data-artist-sort>${[['name', '이름순'], ['albums', '앨범 많은 순'], ['plays', '많이 들은 순']].map(([v, l]) => `<option value="${v}" ${state.artistSort === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
    <button class="chip ${state.artistFav ? 'on' : ''}" data-act="artist-fav-filter">${icon('heart')}즐겨찾기</button></div>
    <div class="grid">${artists.filter((a) => !state.artistFav || a.fav).map(artistCard).join('')}</div></div>`;
};

views.artist = (q, key) => {
  const ar = lib.artists.get(key);
  if (!ar) return notFound();
  const albums = [...ar.albums].map((k) => lib.albums.get(k)).filter(Boolean).sort((a, b) => (b.year || 0) - (a.year || 0));
  const main = albums.filter((a) => splitArtists(a.albumArtist).some((n) => norm(n) === key));
  const appears = albums.filter((a) => !main.includes(a));
  const top = [...ar.tracks].sort((a, b) => (b.plays || 0) - (a.plays || 0) || (b.fav ? 1 : 0) - (a.fav ? 1 : 0)).slice(0, 8);
  const songs = ar.tracks.filter((t) => t.yt);
  state.lists.artist = [...albums.flatMap((a) => a.tracks.filter((t) => splitArtists(t.artist).some((n) => norm(n) === key) || main.includes(a))), ...songs].map((t) => t.id);
  const genres = [...new Set(albums.flatMap((a) => a.genres))].slice(0, 4);
  const years = albums.map((a) => a.year).filter(Boolean);
  return `<div class="page">
    <div class="hero artist"><div class="hero-bg" data-bg="${esc(albums[0]?.key || songs[0]?.albumKey || '')}"></div><div class="hero-inner">
      ${artistCover(ar)}
      <div class="hero-text"><div class="hero-kicker">아티스트</div><h1 class="hero-title">${esc(ar.name)}</h1>
      <div class="hero-meta">${albums.length ? `<span>앨범 ${albums.length}</span><span class="dot"></span>` : ''}<span>트랙 ${ar.tracks.length}</span>${years.length ? `<span class="dot"></span><span>${Math.min(...years)}${Math.max(...years) !== Math.min(...years) ? `–${Math.max(...years)}` : ''}</span>` : ''}${genres.length ? `<span class="dot"></span>${genres.map((g) => `<span class="link" data-act="nav" data-href="/genre/${enc(norm(g))}">${esc(g)}</span>`).join(', ')}` : ''}</div>
      ${playButtons('artist', `<button class="iconbtn fav-btn ${ar.fav ? 'on' : ''}" data-act="fav-artist" data-key="${esc(ar.key)}" aria-label="즐겨찾기">${icon(ar.fav ? 'heartFill' : 'heart')}</button>${yt.connected ? `<button class="btn ghost" data-act="yt-find" data-q="${esc(ar.name)}">${icon('video')}YouTube에서 찾기</button>` : ''}`)}
      </div></div></div>
    <div class="section-title">인기 트랙</div>${trackList(top, 'artistTop', { cover: true, compact: true, sub: false })}
    ${main.length ? `<div class="section-title">앨범</div><div class="grid">${main.map(albumCard).join('')}</div>` : ''}
    ${appears.length ? `<div class="section-title">참여한 앨범</div><div class="grid">${appears.map(albumCard).join('')}</div>` : ''}
    ${songs.length && albums.length ? `<div class="section-title">YouTube</div>${trackList(songs, 'artistSongs', { cover: true, album: false, sub: false })}` : ''}
  </div>`;
};

views.tracks = () => {
  const s = state.trackSort;
  const tracks = [...lib.tracks.values()];
  const by = {
    title: (a, b) => collator.compare(a.title, b.title),
    artist: (a, b) => collator.compare(sortName(a.artist), sortName(b.artist)) || collator.compare(a.album, b.album) || (a.discNo || 1) - (b.discNo || 1) || (a.trackNo || 0) - (b.trackNo || 0),
    album: (a, b) => collator.compare(a.album, b.album) || (a.discNo || 1) - (b.discNo || 1) || (a.trackNo || 0) - (b.trackNo || 0),
    duration: (a, b) => (a.duration || 0) - (b.duration || 0),
    added: (a, b) => (a.addedAt || 0) - (b.addedAt || 0),
  };
  tracks.sort((a, b) => by[s.key](a, b) * s.dir);
  state.lists.tracks = tracks.map((t) => t.id);
  const arrow = (k) => (s.key === k ? (s.dir > 0 ? ' ↑' : ' ↓') : '');
  return `<div class="page"><div class="page-head"><h1 class="page-title">트랙</h1><div class="page-sub">${fmtNum(tracks.length)}</div></div>
    <div class="focusbar">${playButtons('tracks')}<span class="spacer"></span><button class="chip ${s.key === 'added' ? 'on' : ''}" data-act="track-sort" data-k="added">최근 추가</button></div>
    <div class="trow thead"><div></div><div class="sortable" data-act="track-sort" data-k="title">제목${arrow('title')} · <span class="sortable" data-act="track-sort" data-k="artist">아티스트${arrow('artist')}</span></div><div class="t-album sortable" data-act="track-sort" data-k="album">앨범${arrow('album')}</div><div class="t-fmt">형식</div><div class="t-dur sortable" data-act="track-sort" data-k="duration">길이${arrow('duration')}</div><div></div></div>
    <div class="vlist" data-vlist="tracks" style="height:${tracks.length * 52}px"></div></div>`;
};
function renderVList() {
  const box = $('[data-vlist]');
  if (!box) return;
  const ids = state.lists[box.dataset.vlist];
  const view = $('#view');
  const top = box.getBoundingClientRect().top - view.getBoundingClientRect().top;
  // in steps of 8 rows, so that most scroll events change nothing
  const first = Math.floor(-top / 52 / 8) * 8;
  const start = Math.max(0, first - 8);
  const end = Math.min(ids.length, first + Math.ceil(view.clientHeight / 52) + 24);
  const look = `${lib.version}-${player.current?.id}-${player.playing}`, range = `${start}-${end}-${look}`;
  if (box._range === range) return;
  box._range = range;
  const row = (i) => { const t = lib.tracks.get(ids[i]); return t ? trackRow(t, i, box.dataset.vlist, { cover: true, style: `top:${i * 52}px` }) : ''; };
  if (box._look !== look || !box._rows) {
    box._look = look;
    let html = '';
    for (let i = start; i < end; i++) html += row(i);
    keepFocus(box, () => { box.innerHTML = html; });
    box._rows = new Map([...box.children].map((el) => [+el.dataset.i, el]));
  } else { // scrolling: keep the rows that stay, their covers are already there
    for (const [i, el] of box._rows) if (i < start || i >= end) { el.remove(); box._rows.delete(i); }
    let html = '';
    for (let i = start; i < end; i++) if (!box._rows.has(i)) html += row(i);
    const tpl = document.createElement('template');
    tpl.innerHTML = html;
    for (const el of [...tpl.content.children]) { box._rows.set(+el.dataset.i, el); box.append(el); }
  }
  hydrate(box);
}

function groupCards(items, href, emptyMsg) {
  if (!items.length) return `<p class="muted">${emptyMsg}</p>`;
  return `<div class="list-rows">${items.map((g) => {
    const keys = g.albums ? [...g.albums] : g.tracks.map((t) => t.albumKey);
    return `<div class="list-card" data-act="nav" data-href="${href}/${enc(g.key)}">${mosaic(keys.length ? keys : g.tracks.map((t) => t.albumKey))}<div><div class="lc-title">${esc(g.name)}</div><div class="lc-sub">${g.albums ? `앨범 ${new Set(keys).size} · ` : ''}트랙 ${g.tracks.length}</div></div></div>`;
  }).join('')}</div>`;
}

views.genres = () => {
  const gs = [...lib.genres.values()].sort((a, b) => b.tracks.length - a.tracks.length);
  return `<div class="page"><div class="page-head"><h1 class="page-title">장르</h1><div class="page-sub">${gs.length}</div></div>
    ${gs.length ? `<div class="grid" style="--card:200px">${gs.map((g) => `<div class="genre-card" data-act="nav" data-href="/genre/${enc(g.key)}"><div class="g-bg" data-bg="${esc([...g.albums][0] || '')}"></div><span>${esc(g.name)}</span><small>앨범 ${g.albums.size} · 트랙 ${g.tracks.length}</small></div>`).join('')}</div>` : '<p class="muted">장르 태그가 있는 음악이 없습니다.</p>'}</div>`;
};
views.genre = (q, key) => {
  const g = lib.genres.get(key);
  if (!g) return notFound();
  const albums = [...g.albums].map((k) => lib.albums.get(k)).filter(Boolean).sort((a, b) => collator.compare(a.albumArtist, b.albumArtist));
  state.lists.genre = g.tracks.map((t) => t.id);
  const artists = [...new Set(g.tracks.flatMap((t) => splitArtists(t.artist).map(norm)))].map((k) => lib.artists.get(k)).filter(Boolean).sort((a, b) => b.tracks.length - a.tracks.length).slice(0, 14);
  return `<div class="page"><div class="hero"><div class="hero-bg" data-bg="${esc(albums[0]?.key || '')}"></div><div class="hero-inner"><div class="hero-text"><div class="hero-kicker">장르</div><h1 class="hero-title">${esc(g.name)}</h1>
    <div class="hero-meta"><span>앨범 ${albums.length}</span><span class="dot"></span><span>트랙 ${g.tracks.length}</span></div>${playButtons('genre')}</div></div></div>
    ${artists.length ? `<div class="section-title">아티스트</div><div class="row-scroll">${artists.map(artistCard).join('')}</div>` : ''}
    <div class="section-title">앨범</div><div class="grid">${albums.map(albumCard).join('')}</div></div>`;
};
views.composers = () => {
  const cs = [...lib.composers.values()].sort((a, b) => collator.compare(a.name, b.name));
  return `<div class="page"><div class="page-head"><h1 class="page-title">작곡가</h1><div class="page-sub">${cs.length}</div></div>${groupCards(cs, '/composer', '작곡가 정보가 있는 트랙이 없습니다.')}</div>`;
};
views.composer = (q, key) => {
  const c = lib.composers.get(key);
  if (!c) return notFound();
  const ts = [...c.tracks].sort((a, b) => collator.compare(a.album, b.album) || (a.trackNo || 0) - (b.trackNo || 0));
  return `<div class="page"><div class="page-head"><div><div class="hero-kicker">작곡가</div><h1 class="page-title">${esc(c.name)}</h1></div><div class="page-sub">트랙 ${ts.length}</div></div>
    ${playButtons('composer')}${trackList(ts, 'composer', { cover: true })}</div>`;
};
views.tags = () => {
  const ts = [...lib.tags.values()].sort((a, b) => collator.compare(a.name, b.name));
  return `<div class="page"><div class="page-head"><h1 class="page-title">태그</h1><div class="page-sub">${ts.length}</div></div>
    <p class="muted" style="margin-top:-6px;margin-bottom:22px">앨범이나 트랙의 ··· 메뉴에서 ‘태그 편집’으로 나만의 분류를 만들 수 있습니다.</p>
    ${groupCards(ts.map((t) => ({ ...t, albums: t.albums.size ? t.albums : null })), '/tag', '아직 태그가 없습니다.')}</div>`;
};
views.tag = (q, key) => {
  const tg = lib.tags.get(key);
  if (!tg) return notFound();
  const albums = [...tg.albums].map((k) => lib.albums.get(k)).filter(Boolean);
  const albumTrackIds = albums.flatMap((a) => a.tracks.map((t) => t.id));
  state.lists.tag = [...new Set([...albumTrackIds, ...tg.tracks.map((t) => t.id)])];
  return `<div class="page"><div class="page-head"><div><div class="hero-kicker">태그</div><h1 class="page-title">${esc(tg.name)}</h1></div></div>${playButtons('tag')}
    ${albums.length ? `<div class="section-title">앨범</div><div class="grid">${albums.map(albumCard).join('')}</div>` : ''}
    ${tg.tracks.length ? `<div class="section-title">트랙</div>${trackList(tg.tracks, 'tagTracks', { cover: true })}` : ''}</div>`;
};
views.playlists = () => {
  return `<div class="page"><div class="page-head"><h1 class="page-title">플레이리스트</h1><div class="page-sub">${lib.playlists.length + playlistCount()}</div><span style="flex:1"></span><button class="btn" data-act="new-playlist">${icon('plus')}새 플레이리스트</button></div>
    ${lib.playlists.length ? `<div class="list-rows">${lib.playlists.map((p) => {
      const ts = p.tracks.map(trackOf).filter(Boolean);
      return `<div class="list-card" data-act="nav" data-href="/playlist/${p.id}">${mosaic(ts.map((t) => t.albumKey))}<div><div class="lc-title">${esc(p.name)}</div><div class="lc-sub">${ts.length}곡 · ${fmtLong(ts.reduce((s, t) => s + (t.duration || 0), 0))}</div></div></div>`;
    }).join('')}</div>` : '<p class="muted">트랙이나 앨범의 ··· 메뉴에서 플레이리스트에 추가할 수 있습니다.</p>'}
    ${playlistCards()}</div>`;
};
views.playlist = (q, id) => {
  const p = lib.playlists.find((x) => x.id === id);
  if (!p) return notFound();
  state.plPos = p.tracks.map((tid, i) => (trackOf(tid) ? i : -1)).filter((i) => i >= 0);
  const ts = state.plPos.map((i) => trackOf(p.tracks[i]));
  return `<div class="page"><div class="hero"><div class="hero-bg" data-bg="${esc(ts[0]?.albumKey || '')}"></div><div class="hero-inner">
    <div class="cover" style="display:grid;grid-template-columns:1fr 1fr">${[...new Set(ts.map((t) => t.albumKey))].slice(0, 4).map((k) => coverHtml(k, '')).join('') || '<div class="ph">♪</div>'}</div>
    <div class="hero-text"><div class="hero-kicker">플레이리스트</div><h1 class="hero-title">${esc(p.name)}</h1><div class="hero-meta"><span>${ts.length}곡</span><span class="dot"></span><span>${fmtLong(ts.reduce((s, t) => s + (t.duration || 0), 0))}</span></div>
    ${playButtons('playlist', `<button class="iconbtn" data-act="playlist-menu" data-id="${p.id}" aria-label="더 보기">${icon('more')}</button>`)}</div></div></div>
    ${ts.length ? trackList(ts, 'playlist', { cover: true, reorder: true }) : '<p class="muted">비어 있는 플레이리스트입니다.</p>'}</div>`;
};
views.favorites = () => {
  const albums = [...lib.albums.values()].filter((a) => a.fav);
  const tracks = [...lib.tracks.values()].filter((t) => t.fav);
  const artists = [...lib.artists.values()].filter((a) => a.fav);
  return `<div class="page"><div class="page-head"><h1 class="page-title">즐겨찾기</h1></div>
    ${!albums.length && !tracks.length && !artists.length ? `<p class="muted">하트 아이콘을 눌러 즐겨찾기에 추가하세요. 즐겨찾기한 곡은 라디오에서 더 자주 나옵니다.</p>` : ''}
    ${artists.length ? `<div class="section-title">아티스트</div><div class="row-scroll">${artists.map(artistCard).join('')}</div>` : ''}
    ${albums.length ? `<div class="section-title">앨범</div><div class="grid">${albums.map(albumCard).join('')}</div>` : ''}
    ${tracks.length ? `<div class="section-title">트랙</div>${playButtons('favTracks')}${trackList(tracks, 'favTracks', { cover: true })}` : ''}</div>`;
};
views.history = () => {
  const items = player.history.map((h) => ({ t: trackOf(h.id), at: h.at })).filter((x) => x.t).slice(0, 300);
  state.lists.history = items.map((x) => x.t.id);
  return `<div class="page"><div class="page-head"><h1 class="page-title">재생 기록</h1><div class="page-sub">${items.length}</div></div>
    ${items.length ? `<div class="tracks">${items.map((x, i) => trackRow(x.t, i, 'history', { cover: true })).join('').replace(/<div class="t-fmt">/g, () => `<div class="t-fmt">`)}</div>` : '<p class="muted">아직 재생 기록이 없습니다.</p>'}</div>`;
};

views.practice = () => {
  const { list, html } = practicePage(ago);
  return html(trackList(list, 'practice', { cover: true, album: false, compact: true, act: 'practice' }));
};

// a playlist on YouTube, shown like one of Sonare's own
views.ytlist = (q, id) => {
  const { title, tracks: ts, note, more } = listInfo(id);
  return `<div class="page"><div class="hero"><div class="hero-bg" data-bg="${esc(ts[0]?.albumKey || '')}"></div><div class="hero-inner">
    <div class="cover" style="display:grid;grid-template-columns:1fr 1fr">${ts.length >= 4 ? ts.slice(0, 4).map((t) => coverHtml(t.albumKey, '')).join('') : ts.length ? `<div style="grid-column:span 2">${coverHtml(ts[0].albumKey, '')}</div>` : '<div class="ph">♪</div>'}</div>
    <div class="hero-text"><div class="hero-kicker">YouTube 플레이리스트</div><h1 class="hero-title">${esc(title)}</h1><div class="hero-meta"><span>${ts.length}${more ? '+' : ''}곡</span><span class="dot"></span><span>${fmtLong(ts.reduce((s, t) => s + t.duration, 0))}</span></div>
    ${ts.length ? `<div class="btn-row"><button class="btn primary" data-act="play-list" data-list="ytList">${icon('play')}재생</button><button class="btn" data-act="shuffle-list" data-list="ytList">${icon('shuffle')}셔플</button><button class="iconbtn" data-act="ytlist-menu" data-id="${esc(id)}" aria-label="더 보기">${icon('more')}</button></div>` : ''}</div></div></div>
    ${note}${ts.length ? trackList(ts, 'ytList', { cover: true, album: false }) : ''}${more ? `<p class="faint">처음 ${ts.length}곡까지만 불러왔습니다.</p>` : ''}</div>`;
};
views.youtube = () => views.playlists(); // its address in the first version

views.search = (q) => {
  const term = norm(q.q || '');
  if (!term) return `<div class="page"><div class="page-head"><h1 class="page-title">검색</h1></div><p class="muted">내 음악과 YouTube를 함께 검색합니다. YouTube는 Enter를 누르면 찾고, 동영상 링크를 붙여 넣어도 됩니다.</p></div>`;
  const words = term.split(/\s+/);
  const match = (s) => { const n = norm(s); return words.every((w) => n.includes(w)); };
  const artists = [...lib.artists.values()].filter((a) => match(a.name)).slice(0, 12);
  const albums = [...lib.albums.values()].filter((a) => match(`${a.title} ${a.albumArtist}`)).slice(0, 24);
  const tracks = [...lib.tracks.values()].filter((t) => match(`${t.title} ${t.artist} ${t.album}`)).slice(0, 50);
  const composers = [...lib.composers.values()].filter((c) => match(c.name)).slice(0, 8);
  const genres = [...lib.genres.values()].filter((g) => match(g.name)).slice(0, 8);
  const none = !artists.length && !albums.length && !tracks.length && !composers.length && !genres.length;
  const all = (list) => state.searchAll[list] === q.q;
  const some = (list, items) => (all(list) ? items : items.slice(0, 8));
  const more = (list, items) => (items.length > 8 && !all(list) ? `<button class="more" data-act="search-all" data-list="${list}">더 보기</button>` : '');
  return `<div class="page"><div class="page-head"><h1 class="page-title">‘${esc(q.q)}’</h1></div>
    ${none && !hasResults(q.q) ? '<p class="muted">내 라이브러리에는 없습니다.</p>' : ''}
    ${artists.length ? `<div class="section-title">아티스트</div><div class="row-scroll">${artists.map(artistCard).join('')}</div>` : ''}
    ${albums.length ? `<div class="section-title">앨범</div><div class="row-scroll">${albums.map(albumCard).join('')}</div>` : ''}
    ${tracks.length ? `<div class="section-title">트랙${more('search', tracks)}</div>${trackList(some('search', tracks), 'search', { cover: true })}` : ''}
    ${searchSection(q.q, (songs) => trackList(some('ytSearch', songs), 'ytSearch', { cover: true, album: false }), (songs) => more('ytSearch', songs))}
    ${composers.length ? `<div class="section-title">작곡가</div>${groupCards(composers, '/composer', '')}` : ''}
    ${genres.length ? `<div class="section-title">장르</div>${groupCards(genres, '/genre', '')}` : ''}</div>`;
};

views.settings = () => {
  const d = player.dsp;
  const sw = (on, act, extra = '') => `<button class="switch ${on ? 'on' : ''}" data-act="${act}" ${extra} role="switch" aria-checked="${on}"></button>`;
  const roots = lib.roots.map((r) => `<div class="root-row">${icon(r.cloud ? 'cloud' : r.kind === 'handle' ? 'folder' : r.kind === 'demo' ? 'sparkle' : 'file')}<div style="flex:1;min-width:0"><div>${esc(r.name)}</div><div class="faint" style="font-size:12px">${r.kind === 'handle' ? '폴더 연결 (원본 위치에서 재생)' : r.kind === 'demo' ? '생성된 데모 음악' : '앱 저장공간에 복사됨'} · ${[...lib.tracks.values()].filter((t) => t.root === r.id).length}곡${Object.keys(r.unreadable || {}).length ? ` · <button class="linkbtn" data-act="show-unreadable" data-id="${r.id}">읽을 수 없어 뺀 파일 ${fmtNum(Object.keys(r.unreadable).length)}개</button>` : ''}</div>
      ${r.kind === 'handle' && (canPickCloud || r.cloud) ? `<div class="root-cloud">${sw(!!r.cloud, 'root-cloud', `data-id="${r.id}" aria-label="iCloud 곡을 재생할 때만 내려받기"`)}<span>iCloud 곡을 재생할 때만 내려받기<br><small>${r.cloud ? '아직 재생하지 않은 곡은 파일 이름으로 보입니다. 끄고 다시 스캔하면 모든 곡을 내려받아 정보를 읽습니다.' : '끄면 스캔할 때 iCloud 곡이 모두 내려받아질 수 있습니다.'}</small></span></div>` : ''}</div>
    ${r.kind === 'handle' ? `<button class="iconbtn" data-act="rescan" data-id="${r.id}" title="다시 스캔">${icon('refresh')}</button>` : ''}<button class="iconbtn" data-act="remove-root" data-id="${r.id}" title="제거">${icon('trash')}</button></div>`).join('');
  return `<div class="page settings"><div class="page-head"><h1 class="page-title">설정</h1></div>
    <div class="section-title">라이브러리</div>
    <div class="set-group">${roots || '<div class="set-row"><div class="sr-text muted">연결된 폴더가 없습니다.</div></div>'}<div class="set-row" style="justify-content:flex-start">${importButtons()}</div></div>

    ${settingsSection()}

    <div class="section-title">오디오</div>
    <div class="set-group">
      <div class="set-row"><div class="sr-text"><div class="sr-title">DSP 엔진</div><div class="sr-desc">이퀄라이저와 정확한 볼륨 레벨링에 필요합니다. 끄면 원본 신호를 그대로 시스템에 전달합니다.${isIOS ? ' iPhone에서는 켜면 화면이 잠겼을 때 재생이 멈출 수 있습니다.' : ''} 변경 후 앱을 다시 열어야 완전히 해제됩니다.</div></div>${sw(d.enabled, 'dsp-enabled')}</div>
      <div class="set-row"><div class="sr-text"><div class="sr-title">볼륨 레벨링</div><div class="sr-desc">ReplayGain 태그를 읽어 곡마다 음량을 맞춥니다.</div></div>
        <div class="seg" data-seg="leveling">${[['off', '끔'], ['track', '트랙'], ['album', '앨범']].map(([v, l]) => `<button class="${d.leveling === v ? 'on' : ''}" data-v="${v}">${l}</button>`).join('')}</div></div>
      <div class="set-row"><div class="sr-text"><div class="sr-title">이퀄라이저</div><div class="sr-desc">10밴드 그래픽 EQ${d.enabled ? '' : ' (DSP 엔진을 켜야 동작합니다)'}</div></div>
        <select class="chip" data-eq-preset>${Object.keys(EQ_PRESETS).map((k) => `<option ${d.eqPreset === k ? 'selected' : ''}>${esc(k)}</option>`).join('')}${!EQ_PRESETS[d.eqPreset] ? `<option selected>${esc(d.eqPreset)}</option>` : ''}</select>${sw(d.eqOn, 'eq-on')}</div>
      <div class="eq" style="${d.eqOn ? '' : 'opacity:.45'}">${EQ_FREQS.map((f, i) => `<div class="eq-band"><b>${d.eq[i] > 0 ? '+' : ''}${d.eq[i]}</b><input type="range" min="-12" max="12" step="0.5" value="${d.eq[i]}" data-band="${i}" aria-label="${f}Hz"><small>${f >= 1000 ? f / 1000 + 'k' : f}</small></div>`).join('')}</div>
      <div class="set-row"><div class="sr-text"><div class="sr-title">프리앰프</div><div class="sr-desc">${d.preamp > 0 ? '+' : ''}${d.preamp} dB</div></div><input type="range" min="-12" max="6" step="0.5" value="${d.preamp}" data-preamp style="width:200px"></div>
      <div class="set-row"><div class="sr-text"><div class="sr-title">자동 헤드룸</div><div class="sr-desc">EQ로 올린 만큼 전체 음량을 낮춰 클리핑을 막습니다.</div></div>${sw(d.headroom, 'headroom')}</div>
    </div>

    <div class="section-title">출력</div>
    <div class="set-group">
      <div class="set-row"><div class="sr-text"><div class="sr-title">출력 장치</div><div class="sr-desc">${canSelectOutput ? '이 앱의 소리만 다른 장치로 보낼 수 있습니다.' : '이 브라우저에서는 시스템 설정의 출력 장치를 사용합니다.'}</div></div>
      ${canSelectOutput ? `<button class="btn" data-act="zone-menu" data-keep-pop>${icon('speaker')}${esc(outputLabel())}</button>` : ''}</div>
      <div class="set-row"><div class="sr-text"><div class="sr-title">온라인 가사 검색</div><div class="sr-desc">파일과 .lrc에서 가사를 못 찾으면 LRCLIB(무료 가사 데이터베이스)에서 곡 제목·아티스트로 찾아봅니다. 음악 파일은 전송되지 않아요.</div></div>${sw(lyricsSettings.online, 'lyrics-online')}</div>
      <div class="set-row"><div class="sr-text"><div class="sr-title">라디오</div><div class="sr-desc">대기열이 끝나면 라이브러리에서 비슷한 곡을 골라 계속 재생합니다.</div></div>${sw(player.radio, 'radio-toggle')}</div>
    </div>

    <div class="section-title">화면</div>
    <div class="set-group">
      <div class="set-row"><div class="sr-text"><div class="sr-title">테마</div></div><div class="seg" data-seg="theme">${[['dark', '다크'], ['light', '라이트'], ['system', '시스템']].map(([v, l]) => `<button class="${state.theme === v ? 'on' : ''}" data-v="${v}">${l}</button>`).join('')}</div></div>
    </div>

    <div class="section-title">앱으로 설치</div>
    <div class="set-group">
      <div class="set-row"><div class="sr-text"><div class="sr-desc" style="line-height:1.8">
      <b>Windows 11 / macOS</b>: Chrome 또는 Edge 주소창 오른쪽의 설치 아이콘을 누르면 독립 앱으로 실행됩니다.<br>
      <b>macOS Safari</b>: 파일 메뉴 → ‘Dock에 추가’.<br>
      <b>iPhone</b>: Safari 공유 버튼 → ‘홈 화면에 추가’. 홈 화면에서 실행하면 전체 화면으로 열리고 잠금 화면에서 재생을 제어할 수 있습니다.</div></div></div>
    </div>

    <div class="keys-help"><div class="section-title">단축키</div>
    <div class="set-group"><div class="set-row"><div class="sr-desc" style="line-height:2.1">
      <span class="kbd">Space</span> 재생/일시정지 · <span class="kbd">←</span> <span class="kbd">→</span> 10초 이동 · <span class="kbd">Shift</span>+<span class="kbd">←</span>/<span class="kbd">→</span> 이전/다음 곡 · <span class="kbd">↑</span> <span class="kbd">↓</span> 볼륨 · <span class="kbd">/</span> 검색 · <span class="kbd">F</span> 지금 재생 화면 · <span class="kbd">Q</span> 대기열 · <span class="kbd">L</span> 가사 · <span class="kbd">C</span> 코드 · <span class="kbd">P</span> 피아노 연습 · <span class="kbd">Esc</span> 닫기</div></div></div></div>

    <div class="section-title">백업</div>
    <div class="set-group"><div class="set-row"><div class="sr-text"><div class="sr-title">내 기록 백업</div><div class="sr-desc">즐겨찾기, 태그, 플레이리스트, 재생 기록, 고친 코드, 연습 기록을 파일 하나로 저장합니다. 음악 파일은 들어가지 않습니다. 복원하면 지금 기록에 합쳐집니다.<br>${+localStorage.getItem('sonare.lastBackup') ? `마지막 백업: ${ago(+localStorage.getItem('sonare.lastBackup'))}` : '아직 백업하지 않았습니다.'}</div></div>
      <div class="btn-row"><button class="btn" data-act="backup">백업 저장</button><button class="btn ghost" data-act="restore">복원</button></div></div></div>

    <div class="section-title">저장공간</div>
    <div class="set-group"><div class="set-row"><div class="sr-text"><div class="sr-desc" data-storage>계산 중…</div></div><button class="btn danger" data-act="clear-all">${icon('trash')}라이브러리 초기화</button></div></div>
  </div>`;
};

function notFound() { return `<div class="page"><div class="empty"><h2>찾을 수 없습니다</h2><p>항목이 라이브러리에서 제거되었을 수 있습니다.</p><div class="btn-row"><button class="btn" data-act="nav" data-href="/home">홈으로</button></div></div></div>`; }

// ---------- router ----------
function parseHash() {
  const h = location.hash.slice(1) || '/home';
  const [path, qs] = h.split('?');
  const parts = path.split('/').filter(Boolean);
  const q = Object.fromEntries(new URLSearchParams(qs || ''));
  return { name: parts[0] || 'home', arg: parts[1] ? dec(parts.slice(1).join('/')) : null, q, path: h };
}
export function go(path) { if (npOpen) { npOpen = false; renderNP(); } if (location.hash.slice(1) !== path) location.hash = path; else render(); }
let currentPath = null;
function render(keepScroll = false) {
  const r = parseHash();
  const view = $('#view');
  if (currentPath && !keepScroll) state.scroll[currentPath] = view.scrollTop;
  const fn = views[r.name] || views.home;
  const prevPath = currentPath;
  currentPath = r.path;
  const top = keepScroll ? view.scrollTop : state.scroll[r.path] || 0;
  if (keepScroll) {
    const sideways = () => $$('.focusbar, .row-scroll', view);
    const was = sideways().map((el) => el.scrollLeft);
    keepFocus(view, () => { view.innerHTML = fn(r.q, r.arg); hydrate(view); });
    sideways().forEach((el, i) => { if (was[i]) el.scrollLeft = was[i]; });
  }
  else { view.innerHTML = fn(r.q, r.arg); hydrate(view); }
  hydrateBgs(view);
  rowArrows();
  $('#topbar').classList.toggle('deep', !['home', 'albums', 'artists', 'search'].includes(r.name)); // phones show a back button here
  view.scrollTop = prevPath === r.path || keepScroll ? top : (navTypeBack ? top : 0);
  navTypeBack = false;
  renderVList();
  // nav highlight
  const section = { album: 'albums', artist: 'artists', genre: 'genres', composer: 'composers', tag: 'tags', playlist: 'playlists', ytlist: 'playlists', youtube: 'playlists' }[r.name] || r.name;
  $$('.nav-item[data-href], #tabbar [data-href]').forEach((b) => b.classList.toggle('active', b.dataset.href === '/' + section));
  if (r.name === 'search' && $('#search').value !== (r.q.q || '')) $('#search').value = r.q.q || '';
  if (r.name !== 'search' && document.activeElement !== $('#search')) $('#search').value = '';
  if (r.name === 'settings') updateStorage();
  preload(r);
  onScroll();
}
let navTypeBack = false;
addEventListener('popstate', () => { navTypeBack = true; });
addEventListener('hashchange', () => { closePop(); closeSidebar(); render(); });

async function hydrateBgs(root) {
  for (const el of root.querySelectorAll('[data-bg]')) {
    const key = el.dataset.bg, url = await smallCoverUrl(key);
    if (!url || !el.isConnected) continue;
    if (trackOf(key)?.yt) { el.classList.add('live'); el.style.backgroundImage = `url("${url}")`; continue; } // pixels of another site can't be read
    // blurred once, instead of a CSS blur that is worked out again while scrolling
    const c = document.createElement('canvas'), hero = el.classList.contains('hero-bg');
    el.replaceChildren(c);
    paintBackdrop(c, url, hero ? { blur: 60, over: el.clientWidth || 1000, saturate: 1.3, brightness: 1 } : { blur: 18, over: 260, brightness: 0.6 });
  }
}
// With a mouse there is no way to push a row of covers sideways, so give it arrows
function rowArrows() {
  for (const row of $$('#view .row-scroll')) {
    const title = row.previousElementSibling;
    if (!title?.matches('.section-title')) continue;
    $('.row-nav', title)?.remove();
    row.onscroll = null;
    if (row.scrollWidth <= row.clientWidth + 4) continue;
    title.insertAdjacentHTML('beforeend', `<span class="row-nav"><button class="iconbtn sm" data-act="row-nav" data-d="-1" aria-label="이전 항목">${icon('back')}</button><button class="iconbtn sm" data-act="row-nav" data-d="1" aria-label="다음 항목">${icon('forward')}</button></span>`);
    const [a, b] = $$('.row-nav button', title);
    (row.onscroll = () => { a.disabled = row.scrollLeft < 4; b.disabled = row.scrollLeft > row.scrollWidth - row.clientWidth - 4; })();
  }
}
let arrowTimer = 0;
addEventListener('resize', () => { clearTimeout(arrowTimer); arrowTimer = setTimeout(() => { rowArrows(); renderVList(); }, 150); });
// Ask the browser not to clear the library when disk space runs low
function protectStorage() { navigator.storage?.persist?.().catch(() => {}); }
async function updateStorage() {
  const el = $('[data-storage]');
  if (!el || !navigator.storage?.estimate) { if (el) el.textContent = ''; return; }
  const e = await navigator.storage.estimate();
  const mb = (x) => (x / 1048576).toFixed(0) + 'MB';
  el.textContent = `앱 저장공간 ${mb(e.usage || 0)} 사용 중 (가능 ${mb(e.quota || 0)}). 폴더 연결 방식은 음악 파일을 복사하지 않습니다.`;
  protectStorage();
}

// ---------- re-render on data change (preserving scroll) ----------
let rerenderTimer = null;
function softRender() { clearTimeout(rerenderTimer); rerenderTimer = setTimeout(() => { render(true); updateSidebar(); }, 50); }
lib.on((type, detail) => {
  if (type === 'tags') followRename(detail);
  if (type !== 'played') softRender(); else updateSidebar();
  if (type === 'art') { lastShown = npBuiltFor = null; }
  if (type === 'tags' || type === 'art') { updateNowbar(); renderQueue(); renderNP(); }
});
// Reading a song's tags can rename the album or artist whose page is open: stay on it under its new address
function followRename({ was, now }) {
  const { name, arg } = parseHash();
  if (!(name in was) || arg !== was[name] || now[name] === arg || lib[name + 's'].has(arg)) return;
  history.replaceState(history.state, '', `#/${name}/${enc(now[name])}`);
  currentPath = parseHash().path;
}
// changes when a song's tags arrive after it was picked
const shownAs = (t) => (t ? t.id + (t.unread ? '|unread' : '') + (t.yt ? `|${t.title}` : '') : '');

// ---------- sidebar ----------
function sidebarHtml() {
  const item = (href, ic, label, count) => `<button class="nav-item" data-act="nav" data-href="${href}">${icon(ic)}<span>${label}</span>${count != null ? `<span class="count">${fmtNum(count)}</span>` : ''}</button>`;
  return `<div class="brand"><div class="brand-mark"></div>Sonare</div>
    <div class="navs scroll">
    ${item('/home', 'home', '홈')}
    <div class="nav-sec">라이브러리</div>
    ${item('/artists', 'artist', '아티스트', listedArtists().length)}
    ${item('/albums', 'album', '앨범', lib.albums.size)}
    ${item('/tracks', 'track', '트랙', lib.tracks.size)}
    ${item('/composers', 'composer', '작곡가', lib.composers.size)}
    ${item('/genres', 'genre', '장르', lib.genres.size)}
    ${item('/tags', 'tag', '태그', lib.tags.size)}
    <div class="nav-sec">내 음악</div>
    ${item('/favorites', 'heart', '즐겨찾기')}
    ${item('/playlists', 'playlist', '플레이리스트', lib.playlists.length + playlistCount())}
    ${item('/history', 'history', '재생 기록')}
    ${item('/practice', 'piano', '피아노 연습')}
    </div>
    <div class="sidebar-foot">${item('/settings', 'settings', '설정')}</div>`;
}
function updateSidebar() {
  $('#sidebar').innerHTML = sidebarHtml();
  const r = parseHash();
  const section = { album: 'albums', artist: 'artists', genre: 'genres', composer: 'composers', tag: 'tags', playlist: 'playlists', ytlist: 'playlists', youtube: 'playlists' }[r.name] || r.name;
  $$('.nav-item[data-href]').forEach((b) => b.classList.toggle('active', b.dataset.href === '/' + section));
}
function closeSidebar() { $('#sidebar').classList.remove('open'); $('#scrim').classList.remove('show'); }

// ---------- now bar ----------
function nowbarHtml() {
  return `<div class="nb-left" data-act="open-np"><div class="cover" id="nbCover"><div class="ph">♪</div></div><div style="min-width:0"><div class="nb-title" id="nbTitle">재생 중인 곡 없음</div><div class="nb-sub" id="nbSub"></div></div></div>
  <div class="nb-center"><div class="transport">
    <button class="iconbtn hide-m" data-act="shuffle" id="shuffleBtn" aria-label="셔플">${icon('shuffle')}</button>
    <button class="iconbtn hide-m" data-act="prev" aria-label="이전">${icon('prev')}</button>
    <button class="playbtn" data-act="toggle" id="playBtn" aria-label="재생">${icon('play')}</button>
    <button class="iconbtn" data-act="next" aria-label="다음">${icon('next')}</button>
    <button class="iconbtn hide-m" data-act="repeat" id="repeatBtn" aria-label="반복">${icon('repeat')}</button>
  </div>
  <div class="progress"><span id="tCur">0:00</span><div class="bar" data-seek><div class="track"><div class="fill" id="pFill"></div></div><div class="knob" id="pKnob"></div></div><span id="tDur">0:00</span></div></div>
  <div class="nb-right">
    <button class="zone-btn" data-act="signal-path" data-keep-pop id="zoneBtn" title="시그널 패스"><i class="sp-dot" id="spDot"></i><span id="zoneName">${esc(outputLabel())}</span></button>
    <button class="iconbtn hide-m ${player.radio ? 'on' : ''}" data-act="radio" id="radioBtn" title="라디오">${icon('radio')}</button>
    <button class="iconbtn" data-act="queue" id="queueBtn" title="대기열">${icon('queue')}</button>
    <button class="iconbtn hide-m" data-act="mute" id="muteBtn" title="음소거">${icon('volume')}</button>
    <input class="vol" type="range" min="0" max="1" step="0.01" value="${player.volume}" id="vol" aria-label="볼륨">
  </div>
  <div class="mini-progress"><div id="miniFill"></div></div>`;
}
let lastShown = null;
const nowLine = (t) => (t.yt ? byline(t) : esc([t.artist, t.album].filter(Boolean).join(' — ')));
async function updateNowbar() {
  const t = player.current;
  document.body.classList.toggle('idle', !t); // phones leave the empty bar out
  $('#playBtn').innerHTML = icon(player.playing ? 'pause' : 'play');
  $('#shuffleBtn').classList.toggle('on', player.shuffle);
  $('#repeatBtn').classList.toggle('on', player.repeat !== 'off');
  $('#repeatBtn').innerHTML = icon(player.repeat === 'one' ? 'repeatOne' : 'repeat');
  $('#radioBtn').classList.toggle('on', player.radio);
  $('#zoneName').textContent = outputLabel();
  const sp = signalPath();
  $('#spDot').style.background = sp ? QUALITY[sp.overall].color : 'var(--text-3)';
  if (player.error) { $('#nbSub').innerHTML = `<span class="nb-error">${esc(player.error)}</span>`; }
  if (shownAs(t) !== lastShown) {
    lastShown = shownAs(t);
    $('#nbTitle').textContent = t ? t.title : '재생 중인 곡 없음';
    if (!player.error) $('#nbSub').innerHTML = t ? nowLine(t) : '';
    const c = $('#nbCover');
    c.dataset.art = t?.albumKey || '';
    c.innerHTML = '<div class="ph">♪</div>';
    if (t) loadCover(c);
    document.title = t ? [t.title, t.artist].filter(Boolean).join(' · ') : 'Sonare';
  } else if (!player.error && t) $('#nbSub').innerHTML = nowLine(t);
  if (player.fetching && !player.error) $('#nbSub').textContent = FETCHING;
  updateTime();
}
const FETCHING = '파일을 받아 오는 중…';
// timeupdate only fires ~4×/s; while lyrics or chords are on screen, follow playback every frame
let liveRaf = 0;
function kickLive() {
  if (liveRaf || !player.playing) return;
  const step = () => {
    liveRaf = 0;
    if (!npOpen || !player.playing || (npTab !== 'lyrics' && npTab !== 'chords') || document.hidden) return;
    updateLive($('#npPanel'), npTab, player.time);
    liveRaf = requestAnimationFrame(step);
  };
  liveRaf = requestAnimationFrame(step);
}
function updateTime() {
  const d = player.duration, c = scrub == null ? player.time : scrub * d;
  const pct = d ? (c / d) * 100 : 0;
  $('#tCur').textContent = fmtTime(c);
  $('#tDur').textContent = fmtTime(d);
  $('#pFill').style.width = pct + '%';
  $('#pKnob').style.left = pct + '%';
  $('#miniFill').style.width = pct + '%';
  if (npOpen && npTab !== 'info') { updateLive($('#npPanel'), npTab, c); if (npTab !== 'analysis') kickLive(); }
  if (npOpen) {
    $('#npCur').textContent = fmtTime(c);
    $('#npDur').textContent = fmtTime(d);
    $('#npFill').style.width = pct + '%';
    $('#npKnob').style.left = pct + '%';
  }
}

// Seek bars: the time follows the finger and the song jumps once, on release. Seeking all the way along
// the drag made the sound stutter.
let scrub = null; // where the finger is, 0..1
function bindSeek(bar) {
  const pos = (e) => { const r = bar.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)); };
  const end = () => { bar.onpointermove = bar.onpointerup = bar.onpointercancel = null; bar.classList.remove('drag'); scrub = null; };
  bar.addEventListener('pointerdown', (e) => {
    if (!player.current || e.button) return;
    const id = player.current.id;
    bar.setPointerCapture(e.pointerId);
    bar.classList.add('drag');
    const move = (ev) => { scrub = pos(ev); updateTime(); };
    move(e);
    bar.onpointermove = move;
    bar.onpointerup = (ev) => { const to = pos(ev); end(); if (player.current?.id === id) seek(to * player.duration); updateTime(); };
    bar.onpointercancel = () => { end(); updateTime(); };
  });
}

// ---------- queue panel ----------
let queueOpen = false;
let queueLimit = 100; // long queues are drawn in portions
function renderQueue() {
  const p = $('#queuePanel');
  p.classList.toggle('open', queueOpen);
  $('#queueBtn').classList.toggle('on', queueOpen);
  placeVideo();
  if (!queueOpen) return;
  const q = player.queue;
  const rf = player.radioFrom;
  const item = (id, i) => {
    const t = trackOf(id);
    if (!t) return '';
    return `<div class="q-item ${i === player.index ? 'current' : ''} ${i < player.index ? 'past' : ''}" data-act="q-jump" data-i="${i}" draggable="true" data-qi="${i}">
      ${coverHtml(t.albumKey, t.album)}<div class="q-text"><div class="q-title">${esc(t.title)}</div><div class="q-sub">${byline(t)}</div></div>
      <span class="faint" style="font-size:12px">${t.duration ? fmtTime(t.duration) : '–'}</span>
      ${i !== player.index ? `<button class="iconbtn sm" data-act="q-remove" data-i="${i}" aria-label="제거">${icon('close')}</button>` : ''}</div>`;
  };
  const past = q.slice(Math.max(0, player.index - 3), player.index).map((id, k) => item(id, Math.max(0, player.index - 3) + k)).join('');
  const upEnd = rf > player.index ? rf : q.length;
  const more = Math.max(0, upEnd - player.index - 1 - queueLimit);
  const up = q.slice(player.index + 1, upEnd - more).map((id, k) => item(id, player.index + 1 + k)).join('');
  const radio = rf > player.index && !more ? q.slice(rf).map((id, k) => item(id, rf + k)).join('') : '';
  const remaining = q.slice(player.index + 1).reduce((s, id) => s + (trackOf(id)?.duration || 0), 0);
  const top = $('.qp-body', p)?.scrollTop || 0;
  p.innerHTML = `<div class="qp-head"><h3>대기열</h3><button class="iconbtn sm" data-act="q-clear" title="대기열 비우기">${icon('trash')}</button><button class="iconbtn sm" data-act="queue" aria-label="닫기">${icon('close')}</button></div>
    <div class="qp-body scroll">
      ${!q.length ? '<p class="muted" style="padding:10px">대기열이 비어 있습니다.</p>' : ''}
      ${past ? `<div class="q-label">이전 곡</div>${past}` : ''}
      ${player.current ? `<div class="q-label">지금 재생 중</div>${item(q[player.index], player.index)}` : ''}
      ${up ? `<div class="q-label">다음 곡 · ${fmtLong(remaining)}</div>${up}` : ''}
      ${more ? `<button class="q-more" data-act="q-more">${fmtNum(more)}곡 더 있음</button>` : ''}
      ${radio ? `<div class="q-label">${icon('radio')} 라디오가 고른 곡</div>${radio}` : ''}
      ${player.radio && !radio && !more && player.current ? `<div class="q-label">${icon('radio')} 대기열이 끝나면 라디오가 이어서 재생합니다</div>` : ''}
    </div>`;
  hydrate(p);
  const body = $('.qp-body', p);
  body.scrollTop = top;
  const rest = $('.q-more', p);
  if (rest) body.onscroll = () => { if (body.scrollTop + body.clientHeight > rest.offsetTop - 600) { body.onscroll = null; showMoreQueue(); } };
}
function showMoreQueue() { queueLimit += 200; renderQueue(); }
// drag & drop reorder: queue items (data-qi) and playlist rows (data-pi)
let drag = null;
const dropTarget = (e) => { const it = drag && e.target.closest?.(`[data-${drag.kind}]`); return it || null; };
document.addEventListener('dragstart', (e) => {
  const it = e.target.closest?.('[data-qi],[data-pi]');
  if (!it) return;
  const kind = it.dataset.qi != null ? 'qi' : 'pi';
  drag = { kind, from: +it.dataset[kind] };
  it.classList.add('dragging');
  e.dataTransfer.effectAllowed = 'move';
});
document.addEventListener('dragover', (e) => {
  const it = dropTarget(e);
  if (!it) return;
  e.preventDefault();
  $$('.drop-before,.drop-after').forEach((x) => x.classList.remove('drop-before', 'drop-after'));
  const r = it.getBoundingClientRect();
  it.classList.add(e.clientY > r.top + r.height / 2 ? 'drop-after' : 'drop-before');
});
document.addEventListener('drop', (e) => {
  const it = dropTarget(e);
  if (it) {
    e.preventDefault();
    const { kind, from } = drag, r = it.getBoundingClientRect();
    let to = +it.dataset[kind] + (e.clientY > r.top + r.height / 2 ? 1 : 0);
    if (from < to) to--;
    if (kind === 'qi') moveInQueue(from, to);
    else { const p = lib.playlists.find((x) => x.id === parseHash().arg); if (p) moveInPlaylist(p, from, to); }
  }
  drag = null;
});
document.addEventListener('dragend', () => { drag = null; $$('.dragging,.drop-before,.drop-after').forEach((x) => x.classList.remove('dragging', 'drop-before', 'drop-after')); });

// ---------- now playing overlay ----------
let npOpen = false;
let npTab = 'info', npBuiltFor = null;
function renderNP(force = false) {
  const np = $('#nowplaying');
  np.classList.toggle('open', npOpen);
  if (!npOpen) { npBuiltFor = null; stopViz(); placeVideo(); return; }
  const t = player.current;
  if (t?.yt && npTab !== 'lyrics') npTab = 'info';
  if (!force && npBuiltFor === shownAs(t) && np.firstChild) { patchNP(); return; }
  npBuiltFor = shownAs(t);
  const nxt = trackOf(player.queue[player.index + 1]);
  const sp = signalPath();
  const panel = t && npTab !== 'info';
  scrub = null;
  np.innerHTML = `<div class="np-bg ${t?.yt ? 'tint' : ''}" ${t?.yt ? `style="--h:${[...t.videoId].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7)}"` : ''}><canvas id="npBg"></canvas></div><canvas class="viz" id="viz"></canvas>
    <div class="np-top"><button class="iconbtn" data-act="close-np" aria-label="닫기">${icon('down')}</button><span style="flex:1"></span>
      <button class="iconbtn" data-act="queue" aria-label="대기열">${icon('queue')}</button>${t ? `<button class="iconbtn" data-act="track-menu" data-id="${esc(t.id)}" aria-label="더 보기">${icon('more')}</button>` : ''}</div>
    <div class="np-body ${panel ? 'panel' : ''}"><div class="np-cover ${t?.yt ? 'video' : ''}" id="npCover"></div>
      <div class="np-info">${t ? `<h1 class="np-title">${esc(t.title)}</h1>
        <div class="np-artist">${artistNames(t).map((n) => !lib.artists.has(norm(n)) ? esc(n) : `<span class="link" data-act="nav-np" data-href="/artist/${enc(norm(n))}">${esc(n)}</span>`).join(', ')}</div>
        ${t.yt ? `<div class="np-album"><button class="link" data-act="yt-open" data-id="${esc(t.id)}">${ytMark}YouTube에서 열기</button></div>` : `<div class="np-album"><span class="link" data-act="nav-np" data-href="/album/${enc(t.albumKey)}">${esc(t.album)}</span>${t.year ? ` · ${t.year}` : ''}</div>`}
        <div class="np-tabs" role="tablist">${TABS.filter((x) => !t.yt || x.id === 'info' || x.id === 'lyrics').map((x) => `<button role="tab" class="${npTab === x.id ? 'on' : ''}" data-act="np-tab" data-tab="${x.id}">${x.label}</button>`).join('')}</div>
        ${t.yt ? '' : `<div class="np-format" data-act="signal-path" data-keep-pop><i class="sp-dot" style="background:${sp ? QUALITY[sp.overall].color : ''}"></i>${esc(fmtTrackFormat(t))} · ${sp ? QUALITY[sp.overall].label : ''}</div>`}
        <div class="np-next" id="npFetching" hidden>${FETCHING}</div>
        ${nxt ? `<div class="np-next">다음 곡 <b>${esc(nxt.title)}</b>${nxt.artist ? ` · ${esc(nxt.artist)}` : ''}</div>` : ''}
        ${panel ? '<div class="np-panel scroll" id="npPanel"></div>' : ''}` : '<h1 class="np-title">재생 중인 곡 없음</h1>'}</div></div>
    <div class="np-bottom"><div class="progress"><span id="npCur">0:00</span><div class="bar" id="npBar"><div class="track"><div class="fill" id="npFill"></div></div><div class="knob" id="npKnob"></div></div><span id="npDur">0:00</span></div>
      <div class="np-controls">
        <button class="iconbtn" data-act="shuffle" id="npShuffle" aria-label="셔플">${icon('shuffle')}</button>
        <button class="iconbtn" data-act="prev" aria-label="이전">${icon('prev')}</button>
        <button class="playbtn" data-act="toggle" id="npPlay" aria-label="재생">${icon('play')}</button>
        <button class="iconbtn" data-act="next" aria-label="다음">${icon('next')}</button>
        <button class="iconbtn" data-act="repeat" id="npRepeat" aria-label="반복">${icon('repeat')}</button>
        ${t ? `<button class="iconbtn fav-btn" id="npFav" data-act="fav-track" data-id="${esc(t.id)}" aria-label="즐겨찾기">${icon('heart')}</button>` : ''}
      </div></div>`;
  bindSeek($('#npBar'));
  if (t) coverUrl(t.albumKey).then((u) => { if (u && player.current === t && npOpen) { $('#npCover').innerHTML = `<img src="${esc(u)}" alt="">`; if (!t.yt) paintBackdrop($('#npBg'), u).then((c) => c && document.documentElement.style.setProperty('--strip', `rgb(${c.map((v) => Math.round(v * 0.75))})`)); } });
  if (panel) renderPanel(npTab, $('#npPanel'), t, { live: true, time: () => player.time, seek });
  hydrate(np);
  patchNP();
  updateTime();
  mountViz($('#viz'));
  placeVideo();
  npSize.disconnect();
  npSize.observe($('#npCover'));
}
// The video is one element for the whole session (moving it would reload it), laid over the cover on the
// now playing screen and in the corner everywhere else.
const videoShown = () => !!player.current?.yt && ytMedia.src === player.current.videoId;
function placeVideo() {
  const dock = $('#ytDock'), on = videoShown(), big = on && npOpen && !queueOpen;
  document.body.classList.toggle('yt-on', on);
  document.body.classList.toggle('yt-mini', on && !big);
  if (big) {
    const c = $('#npCover').getBoundingClientRect(), screen = $('#nowplaying').getBoundingClientRect(); // it may still be sliding in
    Object.assign(dock.style, { left: `${c.left - screen.left}px`, top: `${c.top - screen.top}px`, width: `${c.width}px`, height: `${c.height}px` });
  } else dock.removeAttribute('style');
  if (!on) return;
  // dialogs open in the largest space the video leaves
  const v = dock.getBoundingClientRect(), w = innerWidth, h = innerHeight;
  const rooms = [[(w - v.right) * h, `20px 20px 20px ${v.right + 20}px`], [v.top * w, `20px 20px ${h - v.top + 20}px`], [(h - v.bottom) * w, `${v.bottom + 20}px 20px 20px`]];
  document.body.style.setProperty('--dialog-room', rooms.sort((a, b) => b[0] - a[0])[0][1]);
}
const npSize = new ResizeObserver(placeVideo);
addEventListener('resize', () => placeVideo());
function patchNP() {
  const t = player.current;
  const set = (id, on, ic) => { const b = $('#' + id); if (!b) return; b.classList.toggle('on', on); if (ic) b.innerHTML = icon(ic); };
  set('npShuffle', player.shuffle);
  set('npRepeat', player.repeat !== 'off', player.repeat === 'one' ? 'repeatOne' : 'repeat');
  set('npFav', !!t?.fav, t?.fav ? 'heartFill' : 'heart');
  const wait = $('#npFetching'); if (wait) wait.hidden = !player.fetching;
  const pb = $('#npPlay'); if (pb) pb.innerHTML = icon(player.playing ? 'pause' : 'play');
  kickViz();
}
function openInsights(id, tab = 'chords') {
  const t = lib.tracks.get(id);
  if (!t) return;
  if (player.current?.id === id) { npTab = tab; npOpen = true; renderNP(true); return; }
  const m = $('#modal');
  m.innerHTML = `<div class="dialog ins-dialog"><div class="ins-head"><div><h3>${esc(t.title)}</h3><div class="muted">${esc(t.artist)} · ${esc(t.album)}</div></div><button class="iconbtn" data-x aria-label="닫기">${icon('close')}</button></div>
    <div class="np-tabs light">${TABS.filter((x) => x.id !== 'info').map((x) => `<button class="${x.id === tab ? 'on' : ''}" data-tab="${x.id}">${x.label}</button>`).join('')}</div>
    <div class="ins-body scroll" id="insBody"></div>
    <div class="btn-row"><button class="btn primary" data-play>${icon('play')}재생하며 보기</button></div></div>`;
  m.classList.add('open');
  const show = (k) => { $$('[data-tab]', m).forEach((b) => b.classList.toggle('on', b.dataset.tab === k)); renderPanel(k, $('#insBody'), t, {}); };
  show(tab);
  const close = () => { m.classList.remove('open'); m.innerHTML = ''; };
  m.onclick = (e) => {
    if (e.target === m || e.target.closest('[data-x]')) return close();
    const b = e.target.closest('[data-tab]'); if (b) show(b.dataset.tab);
    if (e.target.closest('[data-play]')) { const k = $('[data-tab].on', m)?.dataset.tab || tab; close(); playTracks([id], 0, { shuffle: false }).then(() => { npTab = k; npOpen = true; renderNP(true); }); }
  };
}

// ---------- signal path / zone popovers ----------
function showSignalPath(anchor) {
  const sp = signalPath();
  const html = sp ? `<h4><i class="sp-dot" style="background:${QUALITY[sp.overall].color}"></i>시그널 패스 · ${QUALITY[sp.overall].label}</h4>
    ${sp.stages.map((s) => `<div class="sp-stage"><i class="sp-dot" style="background:${QUALITY[s.q].color}"></i><div><b>${esc(s.title)}</b><span>${esc(s.detail)}</span></div></div>`).join('')}
    <div class="sp-legend">${Object.values(QUALITY).map((q) => `<span><i style="background:${q.color}"></i>${q.label}</span>`).join('')}</div>
    ${canSelectOutput ? `<div class="menu-sep" style="margin:12px 0 8px"></div><button class="menu-item" data-act="zone-menu" data-keep-pop>${icon('speaker')}<span>출력 장치 변경</span></button>` : ''}`
    : player.current?.yt ? '<h4>YouTube</h4><p class="muted" style="margin:0;line-height:1.6">YouTube 플레이어가 직접 소리를 내기 때문에 이퀄라이저, 볼륨 레벨링, 출력 장치 선택은 적용되지 않습니다.</p>'
    : `<h4>시그널 패스</h4><p class="muted" style="margin:0">재생 중인 곡이 없습니다.</p>${canSelectOutput ? `<div class="menu-sep" style="margin:12px 0 8px"></div><button class="menu-item" data-act="zone-menu" data-keep-pop>${icon('speaker')}<span>출력 장치: ${esc(outputLabel())}</span></button>` : ''}`;
  showPop(html, anchor, 'sp-pop');
}
async function showZones(anchor) {
  await refreshOutputs();
  const unnamed = outputs.length && outputs.every((o) => !o.label);
  menu(anchor, [
    { header: '출력 장치' },
    ...(outputs.length ? outputs : [{ deviceId: '', label: '' }]).map((o, i) => ({
      icon: (player.sinkId || 'default') === (o.deviceId || 'default') || (!player.sinkId && i === 0) ? 'check' : 'speaker',
      label: o.label || (o.deviceId === 'default' || !o.deviceId ? '시스템 기본 출력' : `출력 장치 ${i}`),
      fn: () => { setOutput(o.deviceId === 'default' ? '' : o.deviceId); toast('출력 장치를 바꿨습니다'); },
    })),
    ...(unnamed ? ['-', { icon: 'info', label: '장치 이름 표시 (권한 요청)', fn: async () => { try { const s = await navigator.mediaDevices.getUserMedia({ audio: true }); s.getTracks().forEach((x) => x.stop()); toast('장치 이름을 불러왔습니다'); } catch { toast('권한이 거부되었습니다'); } } }] : []),
  ]);
}

// ---------- import ----------
async function runImport(fn, rethrowBlocked = false) {
  const bar = $('#importBar');
  bar.classList.add('show');
  bar.innerHTML = `<div class="ib-title">음악을 가져오는 중…</div><div class="ib-path"></div><div class="ib-bar"><div></div></div>`;
  let last = 0;
  const progress = (i, n, path) => {
    if (Date.now() - last < 80 && i !== n) return;
    last = Date.now();
    $('.ib-title', bar).textContent = n ? `음악을 가져오는 중… ${fmtNum(i)} / ${fmtNum(n)}` : '음악을 가져오는 중…';
    $('.ib-path', bar).textContent = path || '';
    $('.ib-bar div', bar).style.width = n ? (i / n) * 100 + '%' : '5%';
  };
  try {
    const before = lib.tracks.size;
    const res = await fn(progress);
    protectStorage();
    const added = lib.tracks.size - before;
    const left = res?.skipped ? ` · 읽을 수 없는 파일 ${fmtNum(res.skipped)}개는 뺐습니다` : '';
    toast((added > 0 ? `${fmtNum(added)}곡을 추가했습니다` : added < 0 ? `라이브러리를 새로 고쳤습니다. ${fmtNum(-added)}곡이 빠졌습니다` : '라이브러리를 새로 고쳤습니다') + left);
    if (location.hash.includes('settings') === false) go('/home');
  } catch (e) {
    bar.classList.remove('show');
    if (rethrowBlocked && (e.name === 'SecurityError' || e.name === 'NotAllowedError' || e instanceof TypeError)) throw e;
    if (e.name !== 'AbortError') toast(e.message || '가져오기에 실패했습니다');
  }
  bar.classList.remove('show');
}
function pickFiles(dir) {
  const inp = document.createElement('input');
  inp.type = 'file';
  inp.multiple = true;
  if (dir) inp.webkitdirectory = true;
  else inp.accept = 'audio/*,.flac,.m4a,.mp3,.wav,.aif,.aiff,.ogg,.opus,.alac,image/*';
  inp.onchange = () => { if (inp.files.length) runImport((p) => addFiles(inp.files, p)); };
  inp.click();
}

// ---------- YouTube ----------
const findOnYouTube = (q) => find(q, { go, playTracks });
yt.on(() => {
  if (['search', 'playlists', 'ytlist', 'youtube', 'playlist', 'history'].includes(parseHash().name)) softRender(); else updateSidebar();
  if (player.queue.some((id) => trackOf(id)?.yt)) { updateNowbar(); renderQueue(); renderNP(); }
});
document.addEventListener('submit', (e) => {
  if (e.target.matches('[data-yt-form]')) { e.preventDefault(); submitClient(e.target); }
  if (e.target.id === 'searchForm') { e.preventDefault(); submitSearch(); } // not keydown: Enter also finishes a Hangul syllable
});
// these need the song's own sound, which YouTube's player doesn't hand over
function needsFile() { if (player.current?.yt) toast('YouTube 곡에서는 코드·피아노 연습을 쓸 수 없습니다'); return !!player.current && !player.current.yt; }

// ---------- event delegation ----------
const actions = {
  nav: (el) => {
    if (location.hash.slice(1) === el.dataset.href) { closeSidebar(); $('#view').scrollTo({ top: 0, behavior: 'smooth' }); } // already here: back to the top
    else go(el.dataset.href);
  },
  'row-nav': (el) => { const row = el.closest('.section-title').nextElementSibling; row.scrollBy({ left: el.dataset.d * row.clientWidth * 0.85, behavior: 'smooth' }); },
  'nav-np': (el) => { npOpen = false; renderNP(); go(el.dataset.href); },
  'open-album': (el) => go(`/album/${enc(el.dataset.key)}`),
  'play-album': (el) => { const a = lib.albums.get(el.dataset.key); if (a) playTracks(a.tracks.map((t) => t.id), 0, { shuffle: false }); },
  'album-menu': (el) => albumMenu(el, el.dataset.key),
  'track-menu': (el) => trackMenu(el, el.dataset.id, +(el.dataset.pos ?? -1)),
  'play-row': (el) => playRow(el),
  row: (el, e) => { if (e.detail >= 2 || matchMedia('(pointer: coarse)').matches) playRow(el); },
  'play-list': (el) => playTracks(state.lists[el.dataset.list] || [], 0, { shuffle: false }),
  'shuffle-list': (el) => playTracks(state.lists[el.dataset.list] || [], 0, { shuffle: true }),
  'radio-list': (el) => { const ids = state.lists[el.dataset.list] || []; if (ids.length) startRadio([ids[Math.floor(Math.random() * Math.min(ids.length, 20))]]); },
  'fav-track': (el) => { const song = trackOf(el.dataset.id), t = song?.yt ? addSongs([song.id])[0] : song; if (t) { updateTracks([t], (x) => { x.fav = !x.fav; }); if (npOpen) renderNP(); } },
  'fav-album': (el) => { const a = lib.albums.get(el.dataset.key); if (a) updateTracks(a.tracks, (t) => { t.albumFav = !a.fav; }); },
  'fav-artist': (el) => toggleArtistFav(el.dataset.key),
  'artist-fav-filter': () => { state.artistFav = !state.artistFav; render(true); },
  'focus-fav': () => { state.albumFocus.fav = !state.albumFocus.fav; render(true); },
  'focus-q': (el) => { state.albumFocus.quality = state.albumFocus.quality === el.dataset.q ? '' : el.dataset.q; render(true); },
  'track-sort': (el) => { const k = el.dataset.k; state.trackSort = { key: k, dir: state.trackSort.key === k ? -state.trackSort.dir : k === 'added' ? -1 : 1 }; render(true); },
  ...ytActions({ go, toast, playTracks, confirmDialog, onChange: () => softRender() }),
  'search-all': (el) => { state.searchAll[el.dataset.list] = parseHash().q.q; render(true); },
  'yt-open': (el) => openOnYouTube(el.dataset.id),
  'play-song': (el) => playTracks([el.dataset.id], 0, { shuffle: false }),
  'ytlist-menu': (el) => {
    const id = el.dataset.id, { title, tracks } = listInfo(id), ids = tracks.filter((t) => t.embeddable).map((t) => t.id);
    menu(el, [
      { icon: 'playNext', label: '다음에 재생', fn: () => { playNext(ids); toast('다음 곡으로 추가했습니다'); } },
      { icon: 'addQueue', label: '대기열에 추가', fn: () => { addToQueue(ids); toast('대기열에 추가했습니다'); } },
      '-',
      { icon: 'playlist', label: '내 플레이리스트에 추가…', fn: () => playlistPicker(el, ids) },
      { icon: 'plus', label: '모든 곡을 라이브러리에 추가', fn: () => { addSongs(ids); toast(`${title}의 ${fmtNum(ids.length)}곡을 라이브러리에 추가했습니다`); } },
      '-',
      { icon: 'refresh', label: '새로 고침', fn: () => reloadList(id) },
      { icon: 'expand', label: 'YouTube에서 보기', fn: () => window.open(listUrl(id), '_blank', 'noopener') },
    ]);
  },
  practice: (el) => { $('#modal').classList.remove('open'); $('#modal').innerHTML = ''; openPractice(el.dataset.id); },
  'open-np': () => { if (player.current) { npOpen = true; renderNP(true); } },
  'np-tab': (el) => { npTab = el.dataset.tab; renderNP(true); },
  'close-np': () => { npOpen = false; renderNP(); },
  toggle: () => toggle(),
  next: () => next(),
  prev: () => prev(),
  shuffle: () => { setShuffle(!player.shuffle); toast(player.shuffle ? '셔플 켜짐' : '셔플 꺼짐'); },
  repeat: () => { cycleRepeat(); toast({ off: '반복 끔', all: '전체 반복', one: '한 곡 반복' }[player.repeat]); },
  radio: () => { setRadio(!player.radio); toast(player.radio ? '라디오 켜짐: 대기열이 끝나면 비슷한 곡을 이어서 재생합니다' : '라디오 꺼짐'); },
  mute: () => toggleMute(),
  queue: () => { queueOpen = !queueOpen; queueLimit = 100; if (queueOpen && npOpen && !phone.matches) { npOpen = false; renderNP(); } renderQueue(); },
  'q-jump': (el, e) => { if (!e.target.closest('[data-act="q-remove"]')) jumpTo(+el.dataset.i); },
  'q-remove': (el) => removeFromQueue(+el.dataset.i),
  'q-clear': () => clearQueue(),
  'q-more': () => showMoreQueue(),
  'signal-path': (el) => showSignalPath(el),
  'zone-menu': (el) => showZones(el),
  'add-dir': async () => {
    // Some embedded/sandboxed contexts expose the API but refuse it: fall back to a folder upload.
    try { await runImport((p) => addDirectory(p), true); } catch { pickFiles(true); }
  },
  'add-dir-cloud': () => runImport((p) => addDirectory(p, { cloud: true })),
  'root-cloud': (el) => { const r = lib.roots.find((x) => x.id === el.dataset.id); if (!r) return; const again = Object.keys(r.unreadable || {}).length; setRootCloud(r, !r.cloud).then(() => { if (again && r.cloud) runImport((p) => scanRoot(r, p)); }); },
  'show-unreadable': (el) => { const r = lib.roots.find((x) => x.id === el.dataset.id); if (r) showUnreadable(r); },
  'add-dir-upload': () => pickFiles(true),
  'add-files': () => pickFiles(false),
  'add-demo': () => runImport(() => addDemo()),
  rescan: (el) => { const r = lib.roots.find((x) => x.id === el.dataset.id); if (r) runImport((p) => scanRoot(r, p)); },
  'remove-root': async (el) => { if (await confirmDialog('라이브러리에서 제거', '이 위치의 곡을 라이브러리에서 제거합니다. 원본 파일은 지워지지 않고, 같은 곡을 다시 가져오면 즐겨찾기와 재생 기록이 돌아옵니다.', '제거')) await removeRoot(el.dataset.id); },
  'clear-all': async () => { if (await confirmDialog('라이브러리 초기화', '모든 곡, 플레이리스트, 즐겨찾기, 연습 기록, 앱에 복사한 파일을 지웁니다. 원본 폴더의 파일은 그대로 남습니다.', '초기화')) { await clearAll(); await wipeYouTube(); clearLog(); go('/home'); } },
  backup: async () => {
    try { await downloadBackup(); render(true); } catch (e) { if (e.name !== 'AbortError') toast('백업 파일을 만들지 못했습니다'); }
  },
  restore: () => {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = '.json,application/json';
    inp.onchange = async () => {
      if (!inp.files.length) return;
      try {
        const { matched, waiting } = await restoreBackup(inp.files[0]);
        toast(`${fmtNum(matched)}곡의 기록을 복원했습니다${waiting ? ` · ${fmtNum(waiting)}곡은 음악을 가져오면 이어집니다` : ''}`);
      } catch (e) { toast(e.message || '복원하지 못했습니다'); }
    };
    inp.click();
  },
  'new-playlist': async () => { const n = await promptDialog('새 플레이리스트', '', '이름'); if (n) { const p = await createPlaylist(n); go(`/playlist/${p.id}`); } },
  'playlist-menu': (el) => {
    const p = lib.playlists.find((x) => x.id === el.dataset.id);
    menu(el, [
      { icon: 'edit', label: '이름 바꾸기', fn: async () => { const n = await promptDialog('이름 바꾸기', p.name); if (n) { p.name = n; savePlaylist(p); } } },
      { icon: 'trash', label: '삭제', fn: async () => { if (await confirmDialog('플레이리스트 삭제', `'${p.name}'을(를) 삭제합니다.`, '삭제')) { await deletePlaylist(p.id); go('/playlists'); } } },
    ]);
  },
  'dsp-enabled': () => { setDsp({ enabled: !player.dsp.enabled }); render(true); },
  'eq-on': () => { setDsp({ eqOn: !player.dsp.eqOn }); render(true); },
  headroom: () => { setDsp({ headroom: !player.dsp.headroom }); render(true); },
  'radio-toggle': () => { setRadio(!player.radio); render(true); },
  'lyrics-online': () => { lyricsSettings.online = !lyricsSettings.online; render(true); },
  menu: () => { $('#sidebar').classList.add('open'); $('#scrim').classList.add('show'); },
  back: () => {
    const from = location.hash;
    history.back();
    setTimeout(() => { if (location.hash === from) go('/home'); }, 300); // opened right on this page: nothing to go back to
  },
  forward: () => history.forward(),
  'focus-search': () => { if (parseHash().name !== 'search') go('/search'); $('#search').focus(); } // at once: iOS only opens the keyboard during the tap,
};
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const fn = actions[el.dataset.act];
  if (!fn) return;
  // let inner action buttons win over the card/row they sit in
  e.stopPropagation();
  if (el.dataset.act !== 'row') e.preventDefault();
  fn(el, e);
});
document.addEventListener('contextmenu', (e) => {
  const row = e.target.closest('[data-act="row"]');
  const card = e.target.closest('[data-act="open-album"]');
  if (row) { e.preventDefault(); trackMenu({ x: e.clientX, y: e.clientY }, row.dataset.id, +(row.dataset.pi ?? -1)); }
  else if (card) { e.preventDefault(); albumMenu({ x: e.clientX, y: e.clientY }, card.dataset.key); }
});
document.addEventListener('change', (e) => {
  const t = e.target;
  if (t.dataset.focus) { state.albumFocus[t.dataset.focus] = t.value; render(true); }
  else if (t.matches('[data-artist-sort]')) { state.artistSort = t.value; render(true); }
  else if (t.matches('[data-eq-preset]')) { if (EQ_PRESETS[t.value]) setDsp({ eqPreset: t.value, eq: [...EQ_PRESETS[t.value]], eqOn: true }); render(true); }
  else if (t.matches('[data-band]') || t.matches('[data-preamp]')) render(true);
});
document.addEventListener('input', (e) => {
  const t = e.target;
  if (t.id === 'vol') setVolume(+t.value);
  else if (t.matches('[data-band]')) { const eq = [...player.dsp.eq]; eq[+t.dataset.band] = +t.value; setDsp({ eq, eqPreset: '사용자 지정' }); t.parentElement.querySelector('b').textContent = (t.value > 0 ? '+' : '') + t.value; }
  else if (t.matches('[data-preamp]')) setDsp({ preamp: +t.value });
});
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-seg] button');
  if (!b) return;
  const seg = b.parentElement.dataset.seg;
  if (seg === 'leveling') setDsp({ leveling: b.dataset.v });
  if (seg === 'theme') { state.theme = b.dataset.v; localStorage.setItem('sonare.theme', state.theme); applyTheme(); }
  render(true);
});

// search box: typing filters the library, Enter asks YouTube as well
let searchTimer = null;
function submitSearch() {
  const box = $('#search'), q = box.value.trim();
  if (!q) return;
  clearTimeout(searchTimer);
  if (findOnYouTube(q)) box.value = '';
  if (matchMedia('(pointer: coarse)').matches) box.blur(); // puts the on-screen keyboard away
}
function onSearchInput() {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    const v = $('#search').value.trim();
    const target = v ? `/search?q=${enc(v)}` : '/search';
    if (location.hash.startsWith('#/search')) history.replaceState(null, '', '#' + target);
    else history.pushState(null, '', '#' + target);
    render();
  }, 180);
}

// keyboard
// A click on the video puts the keyboard inside YouTube's frame. Take it back, so that Space and the arrows keep working
addEventListener('blur', () => setTimeout(() => {
  const el = document.activeElement;
  if (el?.id === 'ytPlayer' && el.matches(':hover')) { el.blur(); window.focus(); }
}));
document.addEventListener('keydown', (e) => {
  const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) && document.activeElement.type !== 'range';
  if (e.key === 'Escape') {
    if ($('#modal').classList.contains('open')) { $('#modal [data-x]')?.click(); return; }
    if (openPop) closePop(); else if (npOpen) { npOpen = false; renderNP(); } else if (queueOpen) { queueOpen = false; renderQueue(); } else if (typing) document.activeElement.blur();
    return;
  }
  if (typing || e.metaKey || e.ctrlKey || e.altKey) {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') { e.preventDefault(); $('#search').focus(); }
    return;
  }
  if (e.key === 'Enter') {
    const el = e.target.closest?.('[data-act]:not(button)');
    if (!el || el !== e.target) return;
    e.preventDefault();
    if (el.dataset.act === 'row') playRow(el);
    else el.click();
    return;
  }
  switch (e.key) {
    case ' ': e.preventDefault(); toggle(); break;
    case 'ArrowRight': e.preventDefault(); e.shiftKey ? next() : seek(player.time + 10); break;
    case 'ArrowLeft': e.preventDefault(); e.shiftKey ? prev() : seek(player.time - 10); break;
    case 'ArrowUp': e.preventDefault(); setVolume(player.volume + 0.05); break;
    case 'ArrowDown': e.preventDefault(); setVolume(player.volume - 0.05); break;
    case '/': e.preventDefault(); $('#search').focus(); break;
    case 'f': case 'F': actions[npOpen ? 'close-np' : 'open-np'](); break;
    case 'q': case 'Q': actions.queue(); break;
    case 'l': case 'L': if (player.current) { npTab = npOpen && npTab === 'lyrics' ? 'info' : 'lyrics'; npOpen = true; renderNP(true); } break;
    case 'c': case 'C': if (needsFile()) { npTab = npOpen && npTab === 'chords' ? 'info' : 'chords'; npOpen = true; renderNP(true); } break;
    case 'm': case 'M': toggleMute(); break;
    case 'p': case 'P': if (needsFile()) openPractice(player.current.id); else if (!player.current) go('/practice'); break;
  }
});

function onScroll() {
  const v = $('#view');
  $('#topbar').classList.toggle('solid', v.scrollTop > 20);
  renderVList();
}

// ---------- player events ----------
player.on((type) => {
  if (type === 'time') { updateTime(); return; }
  if (type === 'volume') { $('#vol').value = player.muted ? 0 : player.volume; $('#muteBtn').innerHTML = icon(player.muted || player.volume === 0 ? 'mute' : 'volume'); return; }
  updateNowbar();
  placeVideo();
  if (type === 'track' || type === 'state') {
    // refresh playing marks in visible lists cheaply
    $$('.trow').forEach((r) => {
      const on = r.dataset.id === player.current?.id;
      r.classList.toggle('playing', on);
      const num = r.querySelector('.t-num');
      const bars = num?.querySelector('.eq-bars');
      if (on && !bars) num.insertAdjacentHTML('afterbegin', `<span class="eq-bars"><i></i><i></i><i></i></span>`), num.querySelector('.n')?.remove();
      if (on) num.querySelector('.eq-bars').classList.toggle('paused', !player.playing);
      if (!on && bars) { bars.remove(); num.insertAdjacentHTML('afterbegin', `<span class="n">${+r.dataset.i + 1}</span>`); }
    });
    const box = $('[data-vlist]'); if (box) { box._range = box._look = ''; renderVList(); }
  }
  if (type === 'track' || type === 'queue' || type === 'state') renderQueue();
  if (npOpen && (type === 'track' || type === 'queue')) renderNP(type === 'track');
  else if (npOpen && (type === 'state' || type === 'dsp')) patchNP();
  if (type === 'dsp' && openPop?.classList.contains('sp-pop')) closePop();
});

async function sweep() {
  try { const n = await sweepUnreadable(); if (n) toast(`재생할 수 없는 0:00 곡 ${fmtNum(n)}개를 뺐습니다. 설정에서 볼 수 있어요`); } catch (e) { console.warn(e); }
}

// An installed app can stay open for days: look for a new version when it comes back into view, and switch to it when nothing plays
async function keepUpdated() {
  const sw = navigator.serviceWorker, hadOne = !!sw.controller;
  let ready = false;
  const apply = () => { if (ready && !player.playing && !player.loading && !$('#practice').classList.contains('open') && !$('#importBar').classList.contains('show')) { ready = false; location.reload(); } };
  sw.addEventListener('controllerchange', () => { if (hadOne) { ready = true; apply(); } });
  document.addEventListener('visibilitychange', apply);
  const reg = await sw.register('sw.js');
  document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
}

// iOS often gives an app on the Home Screen a page that is shorter than the screen by the height of the status bar
// (WebKit bug 313800), and still reports the space for the home indicator. That strip already keeps the indicator
// clear, so the space must not be added again: the tab bar would float far above the bottom.
function fitScreen() {
  const full = innerWidth > innerHeight ? Math.min(screen.width, screen.height) : Math.max(screen.width, screen.height);
  const missing = full - innerHeight, short = missing > 20 && missing < 120; // more than that is the keyboard
  document.documentElement.classList.toggle('short', short);
  document.documentElement.style.setProperty('--sa-bottom', short ? `max(0px, env(safe-area-inset-bottom, 0px) - ${missing}px)` : '');
}
if (isIOS && navigator.standalone) {
  fitScreen();
  for (const type of ['resize', 'orientationchange', 'pageshow']) addEventListener(type, fitScreen);
  document.addEventListener('visibilitychange', fitScreen);
}

// ---------- boot ----------
async function boot() {
  applyTheme();
  // iOS zooms the page into a text field when it gets focus, unless this is set. Pinch zoom keeps working there
  if (isIOS) $('meta[name=viewport]').content += ', maximum-scale=1';
  document.body.insertAdjacentHTML('beforeend', `
    <div id="app">
      <div id="scrim"></div>
      <aside id="sidebar"></aside>
      <div id="main">
        <header id="topbar">
          <button class="iconbtn" id="backBtn" data-act="back" aria-label="뒤로">${icon('back')}</button>
          <span id="histBtns"><button class="iconbtn" data-act="back" aria-label="뒤로">${icon('back')}</button><button class="iconbtn" data-act="forward" aria-label="앞으로">${icon('forward')}</button></span>
          <form class="search" id="searchForm" role="search"><label>${icon('search')}<input id="search" type="search" placeholder="내 음악과 YouTube 검색" aria-label="내 음악과 YouTube 검색" autocomplete="off" enterkeyhint="search"></label></form>
          <div class="topbar-right"><button class="iconbtn" data-act="nav" data-href="/settings" aria-label="설정">${icon('settings')}</button></div>
        </header>
        <main id="view" class="scroll"></main>
      </div>
      <aside id="queuePanel"></aside>
    </div>
    <footer id="nowbar">${nowbarHtml()}</footer>
    <nav id="tabbar">
      <button data-act="nav" data-href="/home">${icon('home')}홈</button>
      <button data-act="nav" data-href="/albums">${icon('album')}앨범</button>
      <button data-act="nav" data-href="/artists">${icon('artist')}아티스트</button>
      <button data-act="focus-search" data-href="/search">${icon('search')}검색</button>
      <button data-act="menu">${icon('menu')}더 보기</button>
    </nav>
    <div id="nowplaying"></div>
    <div id="practice"></div>
    <div id="ytDock"><div id="ytPlayer"></div></div>
    <div id="modal"></div>
    <div id="toast"></div>
    <div id="importBar"></div>`);
  $('#scrim').onclick = closeSidebar;
  $('#view').addEventListener('scroll', onScroll, { passive: true });
  $('#search').addEventListener('input', onSearchInput);
  bindSeek($('[data-seek]'));
  dragAway($('#nowplaying'), {
    from: (e) => phone.matches && !videoShown() && !e.target.closest('.np-panel, .bar'),
    away: () => { npOpen = false; renderNP(); },
    side: () => $('#npCover'), across: (d) => (d > 0 ? next() : prev()),
  });
  await loadYouTube();
  await Promise.all([loadLibrary(), loadPracticeLog()]);
  refreshSongs();
  addEventListener('sonare:practice-closed', () => { if (parseHash().name === 'practice') render(true); });
  updateSidebar();
  initPlayer();
  render();
  updateNowbar();
  $('#vol').value = player.volume;
  hydrate($('#nowbar'));
  // re-check folder permission lazily (Chromium asks again after restart)
  for (const r of lib.roots) if (r.kind === 'handle') ensurePermission(r, false);
  sweep();
  try {
    if ('serviceWorker' in navigator && location.protocol !== 'file:' && window.top === window) keepUpdated().catch(() => {});
  } catch { /* sandboxed */ }
}
boot();
