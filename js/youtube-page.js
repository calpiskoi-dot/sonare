// The YouTube parts of Sonare's own screens: search results, playlists, one playlist, the account in settings.
import { icon, ytMark } from './icons.js';
import { yt, trackOf, prepareSignIn, hasToken, setClientId, signIn, signOut, refreshAccount, refreshList, refreshSaved, searchVideos, searchedVideos } from './youtube.js';
import { YT_PREFIX, LIKED, parseVideoLink } from './youtube-core.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const enc = encodeURIComponent;
const STALE = 3600000; // an hour: older lists are read again when opened, if that needs no sign-in window

export const watchUrl = (t) => `https://www.youtube.com/watch?v=${enc(t.videoId)}`;
export const listUrl = (id) => `https://www.youtube.com/playlist?list=${enc(id)}`;
const out = (href, label) => `<a class="yt-link" href="${href}" target="_blank" rel="noopener">${label}</a>`;
const tracksOf = (ids) => ids.filter((id) => yt.videos[id]).map((id) => trackOf(YT_PREFIX + id));

// ---------- work in progress ----------
// what: 'account', 'sign in', 'list <id>' or 'search <words>'
const busy = new Set();
const failed = new Map();
let redraw = () => {};
async function run(what, fn) {
  if (busy.has(what)) return;
  busy.add(what); failed.delete(what); redraw();
  try { await fn(); } catch (e) { console.warn(e); failed.set(what, e.message || String(e)); }
  busy.delete(what); redraw();
}
const errorOf = (what) => (failed.has(what) ? `<p class="yt-error" role="alert">${esc(failed.get(what))}</p>` : '');

// ---------- search ----------
/** Under the library's own results. YouTube allows 100 searches a day, so it only asks on Enter or a click. */
export function searchSection(q, rows, moreButton) {
  const head = (more = '') => `<div class="section-title">YouTube${more}</div>`;
  if (parseVideoLink(q)) return `${head()}<button class="btn primary" data-act="yt-play-link" data-q="${esc(q)}">${icon('play')}이 링크 재생</button>`;
  if (!yt.connected) return `${head()}<p class="muted">계정을 연결하면 YouTube에서도 함께 찾습니다. <button class="linkbtn" data-act="yt-settings">YouTube 연결</button></p>`;
  const ids = searchedVideos(q), what = `search ${q}`;
  if (!ids) return `${head()}${errorOf(what)}${busy.has(what) ? '<p class="muted">찾는 중…</p>' : `<button class="btn" data-act="yt-find" data-q="${esc(q)}">${icon('search')}YouTube에서 찾기</button>`}`;
  const tracks = tracksOf(ids);
  if (!tracks.length) return `${head()}<p class="muted">YouTube에도 결과가 없습니다.</p>`;
  return `${head(moreButton(tracks))}${rows(tracks)}`;
}
export const hasResults = (q) => !!searchedVideos(q)?.length;

// ---------- playlists ----------
export function playlistCards() {
  if (!yt.connected) return `<div class="section-title">YouTube</div><p class="muted">계정을 연결하면 YouTube 재생목록과 좋아요한 동영상이 여기에 함께 보입니다. <button class="linkbtn" data-act="yt-settings">YouTube 연결</button></p>`;
  const card = (id, title, sub, cover) => `<div class="list-card" data-act="yt-list" data-id="${esc(id)}"><div class="mosaic single"><div class="cover">${cover}</div></div><div><div class="lc-title">${esc(title)}</div><div class="lc-sub">${ytMark}${sub}</div></div></div>`;
  const liked = yt.lists[LIKED];
  return `<div class="section-title">YouTube<button class="more" data-act="yt-refresh">새로 고침</button></div>${errorOf('account')}
    <div class="list-rows">${card(LIKED, '좋아요한 동영상', liked ? `${liked.ids.length}${liked.more ? '+' : ''}곡` : '', `<div class="ph">${icon('heart')}</div>`)}
    ${(yt.playlists?.items || []).map((p) => card(p.id, p.title, `${p.count}곡`, p.thumb ? `<img class="loaded" src="${esc(p.thumb)}" alt="" loading="lazy">` : '<div class="ph">♪</div>')).join('')}</div>
    ${!yt.playlists && busy.has('account') ? '<p class="muted">재생목록을 불러오는 중…</p>' : ''}`;
}
export const playlistCount = () => (yt.connected ? (yt.playlists?.items.length || 0) + 1 : 0);
/** Everything the playlist screen needs to draw a YouTube playlist like one of Sonare's own. */
export function listInfo(id) {
  const list = yt.lists[id], what = `list ${id}`;
  return {
    title: id === LIKED ? '좋아요한 동영상' : yt.playlists?.items.find((p) => p.id === id)?.title || '재생목록',
    tracks: tracksOf(list?.ids || []),
    note: `${errorOf(what)}${busy.has(what) && !list ? '<p class="muted">불러오는 중…</p>' : !list && !failed.has(what) ? '<button class="btn" data-act="yt-refresh" data-id="' + esc(id) + '">불러오기</button>' : list && !list.ids.length ? '<p class="muted">재생할 수 있는 동영상이 없습니다.</p>' : ''}`,
    more: !!list?.more && !busy.has(what),
  };
}

// ---------- settings ----------
let editClient = false;
const row = (title, desc, control = '') => `<div class="set-row"><div class="sr-text"><div class="sr-title">${title}</div><div class="sr-desc">${desc}</div></div>${control}</div>`;
function setup() {
  return `<div class="yt-setup"><div class="sr-title">YouTube 연결</div>
    <p>내 재생목록과 좋아요한 동영상을 Sonare에서 재생할 수 있습니다. Google에 이 앱을 한 번 등록해야 하고, 무료입니다.</p>
    <ol>
      <li>${out('https://console.cloud.google.com/projectcreate', 'Google Cloud')}에서 새 프로젝트를 만듭니다.</li>
      <li>${out('https://console.cloud.google.com/apis/library/youtube.googleapis.com', 'YouTube Data API v3')}를 사용 설정합니다.</li>
      <li>${out('https://console.cloud.google.com/auth/overview', 'Google 인증 플랫폼')}을 시작합니다. 대상은 ‘외부’로 고르고, ‘대상’ 메뉴의 테스트 사용자에 YouTube Premium 계정의 이메일을 추가합니다.</li>
      <li>${out('https://console.cloud.google.com/auth/clients', '클라이언트')} 메뉴에서 ‘웹 애플리케이션’ 클라이언트를 만들고, ‘승인된 자바스크립트 원본’에 아래 주소를 넣습니다.<div class="yt-origin"><code>${esc(location.origin)}</code><button class="btn ghost" data-act="yt-copy-origin">복사</button></div></li>
      <li>만들어진 클라이언트 ID를 여기에 붙여 넣습니다. 클라이언트 보안 비밀번호는 필요 없습니다.</li>
    </ol>
    <form class="yt-client" data-yt-form="client"><input name="id" type="text" value="${esc(yt.clientId)}" placeholder="000000-xxxx.apps.googleusercontent.com" aria-label="클라이언트 ID" autocomplete="off" spellcheck="false"><button class="btn primary">저장</button></form>${errorOf('client')}</div>`;
}
export function settingsSection() {
  const waiting = busy.has('sign in');
  const account = yt.connected ? row(esc(yt.account?.title || '연결됨'), '검색과 플레이리스트에서 YouTube 곡을 함께 보여 줍니다.', '<button class="btn ghost" data-act="yt-sign-out">로그아웃</button>')
    : yt.clientId && !editClient ? `${row('Google 계정으로 로그인', `YouTube Premium을 쓰는 계정을 골라 주세요. 재생목록을 읽기만 하고 바꾸지 않습니다. <button class="linkbtn" data-act="yt-edit-client">클라이언트 ID 바꾸기</button>${errorOf('sign in')}`, `<button class="btn primary" data-act="yt-sign-in" ${waiting ? 'disabled' : ''}>${waiting ? '로그인하는 중…' : '로그인'}</button>`)}`
      : setup();
  return `<div class="section-title" id="ytSettings">YouTube</div><div class="set-group">${account}
    ${row('소리와 광고', `YouTube 플레이어가 직접 재생하므로 이퀄라이저, 볼륨 레벨링, 출력 장치 선택은 적용되지 않습니다. Premium은 이 브라우저의 ${out('https://www.youtube.com', 'youtube.com')} 로그인을 따릅니다. 광고가 나오면 거기에도 Premium 계정으로 로그인해 주세요.`)}
    ${row('정보 사용', `YouTube API 서비스를 사용합니다. 쓰면 ${out('https://www.youtube.com/t/terms', 'YouTube 서비스 약관')}에 동의하는 것이며, Google은 ${out('https://policies.google.com/privacy', '개인정보처리방침')}에 따라 정보를 다룹니다. Sonare는 채널 이름, 재생목록, 동영상 정보를 이 기기에만 최대 30일 동안 보관합니다. 로그아웃하면 저장한 곡의 제목을 뺀 나머지가 지워지고, ${out('https://myaccount.google.com/permissions', 'Google 계정 설정')}에서도 권한을 거둘 수 있습니다.`)}</div>`;
}

// ---------- behaviour ----------
/** Called after a screen is drawn. Reads what is missing, but never opens a sign-in window by itself. */
export function preload({ name, arg }) {
  if (yt.clientId && ['search', 'playlists', 'ytlist', 'settings'].includes(name)) prepareSignIn().catch(() => {});
  if (!yt.connected || !hasToken()) return;
  const old = (x) => !x || Date.now() - x.at > STALE;
  if (name === 'ytlist' && old(yt.lists[arg]) && !failed.has(`list ${arg}`)) run(`list ${arg}`, () => refreshList(arg));
  if ((name === 'playlists' || name === 'ytlist') && old(yt.playlists) && !failed.has('account')) run('account', refreshAccount);
}
export function submitClient(form) {
  failed.delete('client');
  try { setClientId(new FormData(form).get('id').trim()); editClient = false; prepareSignIn().catch(() => {}); } catch (e) { failed.set('client', e.message); }
  redraw();
}
/** Enter in the search box, or a "YouTube에서 찾기" button. */
export function find(q, { go, playTracks }) {
  const video = parseVideoLink(q);
  if (video) { playTracks([YT_PREFIX + video], 0, { shuffle: false }); return true; }
  if (yt.connected && !searchedVideos(q)) run(`search ${q}`, () => searchVideos(q)); // first, while the click still allows a sign-in window
  go(`/search?q=${enc(q)}`);
  return false;
}
export function ytActions({ go, toast, playTracks, confirmDialog, onChange }) {
  redraw = onChange;
  return {
    'yt-find': (el) => find(el.dataset.q, { go, playTracks }),
    'yt-play-link': (el) => find(el.dataset.q, { go, playTracks }),
    'yt-settings': () => { go('/settings'); requestAnimationFrame(() => document.querySelector('#ytSettings')?.scrollIntoView({ block: 'start' })); },
    'yt-sign-in': () => run('sign in', signIn),
    'yt-sign-out': async () => {
      if (!(await confirmDialog('YouTube 로그아웃', '이 기기에 저장한 재생목록 정보를 지웁니다. 라이브러리와 플레이리스트에 넣은 곡, YouTube에 있는 재생목록은 그대로입니다.', '로그아웃'))) return;
      await signOut();
      redraw();
    },
    'yt-edit-client': () => { editClient = true; redraw(); },
    'yt-copy-origin': () => navigator.clipboard.writeText(location.origin).then(() => toast('주소를 복사했습니다'), () => toast('복사하지 못했습니다. 주소를 직접 선택해 주세요')),
    // read a new playlist right away, while the click still allows a sign-in window
    'yt-list': (el) => { const id = el.dataset.id; if (!yt.lists[id]) run(`list ${id}`, () => refreshList(id)); go(`/ytlist/${enc(id)}`); },
    'yt-refresh': (el) => { const id = el.dataset.id; run(id ? `list ${id}` : 'account', () => (id ? refreshList(id) : refreshAccount())); },
  };
}
export const reloadList = (id) => run(`list ${id}`, () => refreshList(id));
export const refreshSongs = () => refreshSaved().catch((e) => console.warn(e));
