// YouTube screens: setup, sign in, playlists, search, one playlist.
import { icon } from './icons.js';
import { yt, trackOf, prepareSignIn, hasToken, setClientId, signIn, signOut, refreshAccount, refreshList, searchVideos, searchedVideos } from './youtube.js';
import { YT_PREFIX, LIKED, parseVideoLink } from './youtube-core.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const enc = encodeURIComponent;
const fmtTime = (s) => { const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = String(Math.floor(s % 60)).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`; };
const STALE = 3600000; // an hour: older lists are read again when opened, if that needs no sign-in window

export const watchUrl = (t) => `https://www.youtube.com/watch?v=${enc(t.videoId)}`;
const listUrl = (id) => `https://www.youtube.com/playlist?list=${enc(id)}`;
const out = (href, label) => `<a class="yt-link" href="${href}" target="_blank" rel="noopener">${label}</a>`;

let busy = '';  // what is being read right now
let failed = ''; // the last error, shown on the page

// ---------- pieces ----------
function searchForm(q = '') {
  return `<form class="yt-search" data-yt-form="search"><label class="search">${icon('search')}<input name="q" type="search" value="${esc(q)}" placeholder="${yt.connected ? 'YouTube 검색 또는 링크 붙여넣기' : 'YouTube 링크 붙여넣기'}" aria-label="YouTube 검색 또는 링크" autocomplete="off" enterkeyhint="go"></label><button class="btn">${yt.connected ? '찾기' : '재생'}</button></form>`;
}
const notice = () => `${failed ? `<p class="yt-error" role="alert">${esc(failed)}</p>` : ''}`;
const waiting = () => (busy ? '<p class="muted">불러오는 중…</p>' : '');
function footer() {
  return `<div class="yt-foot faint">YouTube 콘텐츠는 YouTube API 서비스로 제공됩니다. 쓰면 ${out('https://www.youtube.com/t/terms', 'YouTube 서비스 약관')}에 동의하는 것이며, Google은 ${out('https://policies.google.com/privacy', '개인정보처리방침')}에 따라 정보를 다룹니다.
    Sonare는 채널 이름, 재생목록, 동영상 정보를 읽기만 하고 이 기기에만 최대 30일 동안 보관합니다. 로그아웃하면 모두 지워지고, ${out('https://myaccount.google.com/permissions', 'Google 계정 설정')}에서도 권한을 거둘 수 있습니다.</div>`;
}
function rows(ids, list, state, playingMark) {
  const tracks = ids.map((id) => trackOf(YT_PREFIX + id));
  const playable = tracks.filter((t) => t.embeddable);
  state.lists[list] = playable.map((t) => t.id);
  let n = 0;
  return `<div class="tracks compact yt-rows">${tracks.map((t) => {
    const i = t.embeddable ? n++ : -1;
    const mark = playingMark(t.id);
    return `<div class="trow ${mark ? 'playing' : ''} ${i < 0 ? 'off' : ''}" ${i < 0 ? '' : `data-act="row" data-list="${list}" data-i="${i}"`} data-id="${esc(t.id)}">
      <div class="t-num">${i < 0 ? '' : `${mark || `<span class="n">${i + 1}</span>`}<button class="iconbtn sm play-i" data-act="play-row" data-list="${list}" data-i="${i}" data-id="${esc(t.id)}" aria-label="재생">${icon('play')}</button>`}</div>
      <div class="t-main"><div class="cover yt-thumb" data-art="${esc(t.id)}"><div class="ph">♪</div></div><div class="t-text"><div class="t-title" title="${esc(t.title)}">${esc(t.title)}</div><div class="t-sub">${esc(t.artist)}</div></div></div>
      <div class="t-fmt">${i < 0 ? '앱에서 재생 불가' : ''}</div><div class="t-dur">${t.duration ? fmtTime(t.duration) : '–'}</div>
      <div class="t-act"><button class="iconbtn sm" data-act="track-menu" data-id="${esc(t.id)}" aria-label="더 보기">${icon('more')}</button></div></div>`;
  }).join('')}</div>`;
}
const playRow = (list) => `<button class="btn primary" data-act="play-list" data-list="${list}">${icon('play')}재생</button><button class="btn" data-act="shuffle-list" data-list="${list}">${icon('shuffle')}셔플</button>`;

// ---------- setup and sign in ----------
function setupCard() {
  return `<div class="set-group yt-card"><h2>YouTube 계정 연결</h2>
    <p>내 재생목록과 좋아요한 동영상을 Sonare에서 재생할 수 있습니다. Google에 이 앱을 한 번 등록해야 하고, 무료입니다.</p>
    <ol>
      <li>${out('https://console.cloud.google.com/projectcreate', 'Google Cloud')}에서 새 프로젝트를 만듭니다.</li>
      <li>${out('https://console.cloud.google.com/apis/library/youtube.googleapis.com', 'YouTube Data API v3')}를 사용 설정합니다.</li>
      <li>${out('https://console.cloud.google.com/auth/overview', 'Google 인증 플랫폼')}을 시작합니다. 대상은 ‘외부’로 고르고, ‘대상’ 메뉴의 테스트 사용자에 YouTube Premium 계정의 이메일을 추가합니다.</li>
      <li>${out('https://console.cloud.google.com/auth/clients', '클라이언트')} 메뉴에서 ‘웹 애플리케이션’ 클라이언트를 만들고, ‘승인된 자바스크립트 원본’에 아래 주소를 넣습니다.<div class="yt-origin"><code>${esc(location.origin)}</code><button class="btn ghost" data-act="yt-copy-origin">복사</button></div></li>
      <li>만들어진 클라이언트 ID를 여기에 붙여 넣습니다. 클라이언트 보안 비밀번호는 필요 없습니다.</li>
    </ol>
    <form class="yt-search" data-yt-form="client"><input class="yt-input" name="id" type="text" value="${esc(yt.clientId)}" placeholder="000000-xxxx.apps.googleusercontent.com" aria-label="클라이언트 ID" autocomplete="off" spellcheck="false"><button class="btn primary">저장</button></form>
    ${notice()}</div>`;
}
function signInCard() {
  return `<div class="set-group yt-card"><h2>Google 계정으로 로그인</h2>
    <p>YouTube Premium을 쓰는 계정을 골라 주세요. Sonare는 재생목록을 읽기만 하고 바꾸지 않습니다.</p>
    <div class="btn-row"><button class="btn primary" data-act="yt-sign-in" ${busy ? 'disabled' : ''}>${busy ? '로그인하는 중…' : 'Google 계정으로 로그인'}</button><button class="btn ghost" data-act="yt-edit-client">클라이언트 ID 바꾸기</button></div>
    ${notice()}</div>`;
}
const premiumNote = () => `<p class="faint yt-premium">동영상은 이 브라우저의 youtube.com 로그인을 따릅니다. 광고가 나오면 ${out('https://www.youtube.com', 'youtube.com')}에도 Premium 계정으로 로그인하고, YouTube 쿠키를 막지 않았는지 확인해 주세요.</p>`;

// ---------- pages ----------
let editClient = false;
export function youtubePage({ q }, state, playingMark) {
  const head = `<div class="page-head"><h1 class="page-title">YouTube</h1>${yt.connected ? `<div class="page-sub">${esc(yt.account?.title || '')}</div><span style="flex:1"></span><button class="iconbtn" data-act="yt-refresh" title="새로 고침" aria-label="새로 고침">${icon('refresh')}</button><button class="btn ghost" data-act="yt-sign-out">로그아웃</button>` : ''}</div>`;
  if (!yt.connected) return `<div class="page">${head}${yt.clientId && !editClient ? signInCard() : setupCard()}<div class="section-title">로그인 없이 재생</div>${searchForm()}${premiumNote()}${footer()}</div>`;
  if (q) {
    const ids = searchedVideos(q);
    return `<div class="page">${head}${searchForm(q)}${notice()}${ids ? (ids.length ? rows(ids, 'ytSearch', state, playingMark) : '<p class="muted">검색 결과가 없습니다.</p>') : waiting() || `<button class="btn" data-act="yt-search-again" data-q="${esc(q)}">‘${esc(q)}’ 검색</button>`}${footer()}</div>`;
  }
  const lists = yt.playlists?.items || [];
  const card = (id, title, sub, cover) => `<div class="card" data-act="nav" data-href="/youtube/${enc(id)}"><div class="cover yt-list">${cover}</div><div class="card-title" title="${esc(title)}">${esc(title)}</div><div class="card-sub">${sub}</div></div>`;
  return `<div class="page">${head}${searchForm()}${notice()}
    <div class="section-title">내 재생목록</div>
    <div class="grid yt-grid">${card(LIKED, '좋아요한 동영상', yt.lists[LIKED] ? `동영상 ${yt.lists[LIKED].ids.length}${yt.lists[LIKED].more ? '+' : ''}개` : 'YouTube', `<div class="ph">${icon('heart')}</div>`)}
      ${lists.map((p) => card(p.id, p.title, `동영상 ${p.count}개`, p.thumb ? `<img class="loaded" src="${esc(p.thumb)}" alt="" loading="lazy">` : '<div class="ph">♪</div>')).join('')}</div>
    ${yt.playlists ? '' : waiting() || '<button class="btn" data-act="yt-refresh">재생목록 불러오기</button>'}
    ${premiumNote()}${footer()}</div>`;
}
export function youtubeListPage(id, state, playingMark) {
  const list = yt.lists[id], title = id === LIKED ? '좋아요한 동영상' : yt.playlists?.items.find((p) => p.id === id)?.title || '재생목록';
  const ids = (list?.ids || []).filter((v) => yt.videos[v]);
  return `<div class="page"><div class="page-head"><div><div class="hero-kicker">YouTube</div><h1 class="page-title">${esc(title)}</h1></div>${list ? `<div class="page-sub">${ids.length}${list.more ? '+' : ''}</div>` : ''}</div>
    <div class="focusbar">${ids.length ? playRow('ytList') : ''}<button class="btn ghost" data-act="yt-refresh" data-id="${esc(id)}">${icon('refresh')}새로 고침</button>${out(listUrl(id), 'YouTube에서 보기')}</div>
    ${notice()}${ids.length ? rows(ids, 'ytList', state, playingMark) : waiting() || (list ? '<p class="muted">재생할 수 있는 동영상이 없습니다.</p>' : '')}
    ${list?.more && !busy ? `<p class="faint">처음 ${ids.length}개까지만 불러왔습니다.</p>` : ''}${footer()}</div>`;
}

// ---------- behaviour ----------
let redraw = () => {};
async function run(what, fn) {
  if (busy === what) return;
  busy = what; failed = ''; redraw();
  let error = '';
  try { await fn(); } catch (e) { console.warn(e); error = e.message || String(e); }
  if (busy !== what) return; // something newer took over
  busy = ''; failed = error; redraw();
}
let page = null;
/** Called after a YouTube page is drawn. Reads what is missing, but never opens a sign-in window by itself. */
export function preloadYouTube({ path, arg }) {
  if (page !== path) { page = path; if (failed) { failed = ''; queueMicrotask(() => redraw()); } }
  if (yt.clientId) prepareSignIn().catch(() => {});
  if (!yt.connected || !hasToken() || busy || failed) return;
  const old = (x) => !x || Date.now() - x.at > STALE;
  if (arg) { if (old(yt.lists[arg])) run(`list ${arg}`, () => refreshList(arg)); }
  else if (old(yt.playlists)) run('account', refreshAccount);
}
export function submitYouTube(form, { go, toast, playTracks }) {
  const text = new FormData(form);
  if (form.dataset.ytForm === 'client') {
    try { setClientId(text.get('id').trim()); editClient = false; failed = ''; prepareSignIn().catch(() => {}); } catch (e) { failed = e.message; }
    redraw();
    return;
  }
  const q = text.get('q').trim();
  if (!q) return;
  const video = parseVideoLink(q);
  if (video) { playTracks([YT_PREFIX + video], 0, { shuffle: false }); form.reset(); return; }
  if (!yt.connected) { toast('YouTube 동영상 링크를 붙여 넣어 주세요'); return; }
  search(q, go);
}
function search(q, go) {
  run(`search ${q}`, () => searchVideos(q)); // first, while the click still allows a sign-in window
  go(`/youtube?q=${enc(q)}`);
}
export function ytActions({ go, toast, confirmDialog, onSignOut }) {
  redraw = () => { if (location.hash.startsWith('#/youtube')) yt.changed(); };
  return {
    'yt-sign-in': () => run('sign in', signIn),
    'yt-sign-out': async () => {
      if (!(await confirmDialog('YouTube 로그아웃', '이 기기에 저장한 재생목록 정보를 지우고 대기열에서 YouTube 곡을 뺍니다. YouTube에 있는 재생목록은 그대로입니다.', '로그아웃'))) return;
      onSignOut();
      busy = '';
      await signOut();
      go('/youtube');
    },
    'yt-edit-client': () => { editClient = true; redraw(); },
    'yt-copy-origin': () => navigator.clipboard.writeText(location.origin).then(() => toast('주소를 복사했습니다'), () => toast('복사하지 못했습니다. 주소를 직접 선택해 주세요')),
    'yt-refresh': (el) => { const id = el.dataset.id; run(id ? `list ${id}` : 'account', () => (id ? refreshList(id) : refreshAccount())); },
    'yt-search-again': (el) => search(el.dataset.q, go),
  };
}
