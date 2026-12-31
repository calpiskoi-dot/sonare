// The YouTube parts of Sonare's own screens: search results, playlists, one playlist, the account in settings.
import { icon, ytMark } from './icons.js';
import { isIOS } from './player.js';
import { qrSvg } from './qr.js';
import { yt, trackOf, signOut, resetAccount, refreshAccount, refreshList, refreshSaved, searchVideos, searchedVideos } from './youtube.js';
import { HOME, arrived, clearArrived, isMine, hasToken, loginState, registration, startSignIn, finishSignIn, takeLogin, loginLink, needsWindow, prepareWindow } from './youtube-auth.js';
import { YT_PREFIX, LIKED, parseVideoLink, isClientId, readHandover } from './youtube-core.js';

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
let redraw = () => {}, say = () => {};
async function run(what, fn) {
  if (busy.has(what)) return;
  busy.add(what); failed.delete(what); redraw();
  try { await fn(); } catch (e) { fail(what, e); }
  busy.delete(what); redraw();
}
function fail(what, e) {
  console.warn(e);
  failed.set(e.ended ? 'sign in' : what, e.message || String(e));
  if (e.ended) say(e.message); // the screen that asked no longer shows the account
}
const readAccount = () => run('account', async () => { await refreshAccount(); await refreshSaved(); });
async function signInBy(how) {
  await run('sign in', how);
  if (failed.has('sign in')) return;
  editing = false;
  resetAccount();
  await readAccount();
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
let editing = false; // the registration form is open although this device already has one
const draft = {};    // what has been typed into the forms, so that drawing the page again doesn't lose it
const row = (title, desc, control = '') => `<div class="set-row"><div class="sr-text"><div class="sr-title">${title}</div><div class="sr-desc">${desc}</div></div>${control}</div>`;
const block = (title, body) => `<div class="yt-setup"><div class="sr-title">${title}</div>${body}</div>`;
const button = (act, label, kind = 'ghost') => `<button class="btn ${kind}" data-act="${act}">${label}</button>`;
const link = (act, label) => `<button class="linkbtn" data-act="${act}">${label}</button>`;
const field = (name, label, value = '') => `<input name="${name}" type="text" value="${esc(draft[name] ?? value)}" placeholder="${label}" aria-label="${label}" autocomplete="off" autocapitalize="off" spellcheck="false">`;
const dateOf = (at) => new Intl.DateTimeFormat('ko', { month: 'long', day: 'numeric' }).format(at);

function register(title) {
  const r = registration(), { id, secret } = r.secret ? r : {}; // after a failed try, what was typed then. An id alone is from before, a new registration has another
  return block(title, `<p>Google에 나만 쓰는 앱을 한 번 등록하면 로그인이 계속 유지됩니다. 무료입니다.</p>
    <ol>
      <li>${out('https://console.cloud.google.com/auth/overview/personal', '개인용 앱 만들기')}를 YouTube Premium을 쓰는 계정으로 엽니다. 앱을 만든 계정만 로그인할 수 있습니다.</li>
      <li>애플리케이션 유형으로 ‘웹 애플리케이션(Web application)’을 고르고, ‘승인된 리디렉션 URI(Authorized redirect URIs)’에 아래 주소를 그대로 넣은 뒤 계속합니다.<div class="yt-origin"><code>${esc(HOME)}</code>${button('yt-copy-home', '복사')}</div></li>
      <li>나온 클라이언트 ID와 클라이언트 보안 비밀번호를 아래에 붙여 넣습니다. 보안 비밀번호는 Google 창을 닫으면 다시 볼 수 없습니다.</li>
      <li>${out('https://console.cloud.google.com/apis/library/youtube.googleapis.com', 'YouTube Data API v3')}를 사용 설정합니다. 위쪽에 방금 만든 프로젝트가 골라져 있는지 확인해 주세요.</li>
    </ol>
    <form class="yt-client" data-yt-form="client">${field('id', '클라이언트 ID', id)}${field('secret', '클라이언트 보안 비밀번호', secret)}<button class="btn primary">로그인</button></form>${errorOf('client')}`);
}
const paste = () => block('다른 기기의 로그인 가져오기', `<p>이미 로그인한 기기의 설정에서 ‘다른 기기 연결’을 열어 QR 코드를 찍거나 링크를 복사한 뒤, 그 링크를 여기에 붙여 넣습니다.</p>
    <form class="yt-client" data-yt-form="link">${field('link', '복사한 링크')}<button class="btn">연결</button></form>${errorOf('link')}`);

function account() {
  if (busy.has('sign in')) return row('로그인하는 중…', 'Google에서 로그인을 확인하고 있습니다.');
  if (yt.connected) {
    const { kept, until } = loginState();
    const lasts = !kept ? `지금은 한 시간마다 로그인을 다시 확인합니다. ${link('yt-register', '계속 로그인해 두기')}`
      : until ? `Google 앱이 테스트 상태라서 로그인이 ${dateOf(until)}에 끝납니다. ${link('yt-register', '계속 로그인해 두기')}` : '로그인을 계속 유지합니다.';
    return `${row(esc(yt.account?.title || '연결됨'), `${lasts}${errorOf('sign in')}${failed.has('account') ? `${errorOf('account')}${link('yt-refresh', '다시 시도')}` : ''}`, button('yt-sign-out', '로그아웃'))}
      ${kept ? row('다른 기기 연결', '아이폰 같은 내 다른 기기도 QR 코드나 링크로 바로 로그인합니다.', button('yt-share', 'QR 코드 보기')) : ''}
      ${editing ? forms(register('계속 로그인해 두기')) : ''}`;
  }
  const first = registration().secret && !editing
    ? row('Google 계정으로 로그인', `YouTube Premium을 쓰는 계정을 골라 주세요. 재생목록을 읽기만 하고 바꾸지 않습니다. ${link('yt-register', '등록 정보 바꾸기')}${errorOf('sign in')}`, button('yt-sign-in', '로그인', 'primary'))
    : register('처음 연결하기');
  return forms(first);
}
// a phone mostly takes over the login of a computer, where registering is easier
const forms = (first) => (matchMedia('(pointer: coarse)').matches ? paste() + first : first + paste());

/** A sign-in that came with the address, but belongs somewhere else or needs a yes first. */
function arrival() {
  if (!arrived || busy.has('sign in')) return '';
  return `<div class="set-group">${arrived.kind === 'login'
    ? block('다른 기기의 YouTube 로그인', `<p>${isIOS ? '홈 화면에 추가한 Sonare에서 쓰려면 링크를 복사한 뒤, 그 앱의 설정 → YouTube에 붙여 넣으세요.' : '이 브라우저에서 같은 계정으로 로그인합니다.'}</p>
      <div class="btn-row">${isIOS ? button('yt-copy-arrived', '링크 복사', 'primary') + button('yt-use-arrived', '이 브라우저에서 쓰기') : button('yt-use-arrived', '로그인', 'primary')}</div>`)
    : block('로그인을 시작한 Sonare로 돌아가 주세요', `<p>링크를 복사해 ${isIOS ? '홈 화면에 추가한 Sonare' : '로그인을 시작한 Sonare 앱'}의 설정 → YouTube에 붙여 넣으면 로그인이 끝납니다.</p>
      <div class="btn-row">${button('yt-copy-arrived', '링크 복사', 'primary') + button('yt-drop-arrived', '여기서 다시 로그인')}</div>`)}</div>`;
}

export function settingsSection() {
  const card = arrival();
  const premium = navigator.vendor.startsWith('Apple')
    ? 'Safari와 홈 화면 앱은 앱 안의 YouTube에 로그인 정보를 보내지 않아서, Premium을 쓰고 있어도 광고가 나올 수 있습니다. 광고 없이 들으려면 곡 메뉴의 ‘YouTube에서 열기’를 누르세요.'
    : `Premium은 이 브라우저의 ${out('https://www.youtube.com', 'youtube.com')} 로그인을 따릅니다. 광고가 나오면 거기에도 Premium 계정으로 로그인해 주세요.`;
  return `<div class="section-title" id="ytSettings">YouTube</div>${card}<div class="set-group">${card && !yt.connected ? '' : account()}
    ${row('소리와 광고', `YouTube 플레이어가 직접 재생하므로 이퀄라이저, 볼륨 레벨링, 출력 장치 선택은 적용되지 않습니다. ${premium}`)}
    ${row('정보 사용', `YouTube API 서비스를 사용합니다. 쓰면 ${out('https://www.youtube.com/t/terms', 'YouTube 서비스 약관')}에 동의하는 것이며, Google은 ${out('https://policies.google.com/privacy', '개인정보처리방침')}에 따라 정보를 다룹니다. Sonare는 로그인 정보와 채널 이름, 재생목록, 동영상 정보를 이 기기에만 보관하고, 동영상 정보는 30일 안에 새로 읽거나 지웁니다. 로그아웃하면 저장한 곡의 제목을 뺀 나머지가 지워집니다. 모든 기기에서 한 번에 끊으려면 ${out('https://myaccount.google.com/permissions', 'Google 계정 설정')}에서 권한을 거두세요.`)}</div>`;
}

/** The login of this device as a QR code, for the camera of another one. */
function showShare() {
  const m = document.querySelector('#modal');
  m.innerHTML = `<div class="dialog yt-share"><h3>다른 기기 연결</h3>${qrSvg(loginLink())}
    <p class="muted">아이폰 카메라로 찍거나, 링크를 복사해 다른 기기의 설정 → YouTube에 붙여 넣으세요. 이 링크로 내 재생목록과 좋아요한 동영상을 볼 수 있으니 다른 사람에게 보내지 마세요.</p>
    <div class="btn-row"><button class="btn ghost" data-act="yt-copy-login">링크 복사</button><button class="btn" data-x>닫기</button></div></div>`;
  m.classList.add('open');
  m.onclick = (e) => { if (e.target === m || e.target.closest('[data-x]')) { m.classList.remove('open'); m.innerHTML = ''; } };
}

// ---------- behaviour ----------
/** Called after a screen is drawn. Reads what is missing, but never opens a sign-in window by itself. */
export function preload({ name, arg }) {
  if (name === 'settings' && arrived) { arrive(); return; }
  if (needsWindow() && ['search', 'playlists', 'ytlist'].includes(name)) prepareWindow().catch(() => {});
  if (!yt.connected || !hasToken()) return;
  const old = (x) => !x || Date.now() - x.at > STALE;
  if (name === 'ytlist' && old(yt.lists[arg]) && !failed.has(`list ${arg}`)) run(`list ${arg}`, () => refreshList(arg));
  if ((name === 'playlists' || name === 'ytlist') && old(yt.playlists) && !failed.has('account')) readAccount();
}
let shown = null;
function arrive() {
  if (shown === arrived) return;
  shown = arrived;
  document.querySelector('#ytSettings')?.scrollIntoView({ block: 'start' });
  if (arrived.kind === 'answer' && isMine(arrived)) useAnswer(arrived);
}
function useAnswer(a) { clearArrived(); return signInBy(() => finishSignIn(a)); }
function useLogin(l) { clearArrived(); return signInBy(() => takeLogin(l)); }
export function submitForm(form) {
  const kind = form.dataset.ytForm, value = (name) => new FormData(form).get(name).trim();
  failed.delete(kind);
  if (kind === 'link') {
    const got = readHandover(value('link'));
    if (got) { delete draft.link; if (got.kind === 'login') useLogin(got); else useAnswer(got); return; }
    failed.set(kind, 'Sonare에서 복사한 링크가 아니에요');
  } else {
    const id = value('id'), secret = value('secret');
    if (isClientId(id) && secret && !isClientId(secret)) { startSignIn({ id, secret }).catch((e) => { fail(kind, e); redraw(); }); return; }
    failed.set(kind, isClientId(id) ? '클라이언트 보안 비밀번호를 넣어 주세요' : '클라이언트 ID는 .apps.googleusercontent.com으로 끝나요');
  }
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
  redraw = onChange; say = toast;
  document.addEventListener('input', (e) => { if (e.target.closest('[data-yt-form]')) draft[e.target.name] = e.target.value; });
  document.addEventListener('paste', (e) => { if (e.target.closest('[data-yt-form=link]')) setTimeout(() => e.target.form.requestSubmit()); });
  const copy = (text, done) => navigator.clipboard.writeText(text).then(() => toast(done), () => toast('복사하지 못했습니다'));
  return {
    'yt-find': (el) => find(el.dataset.q, { go, playTracks }),
    'yt-play-link': (el) => find(el.dataset.q, { go, playTracks }),
    'yt-settings': () => { go('/settings'); requestAnimationFrame(() => document.querySelector('#ytSettings')?.scrollIntoView({ block: 'start' })); },
    'yt-sign-in': () => startSignIn(registration()).catch((e) => { fail('sign in', e); redraw(); }),
    'yt-register': () => { editing = !editing; redraw(); },
    'yt-share': showShare,
    'yt-copy-login': () => copy(loginLink(), '링크를 복사했습니다'),
    'yt-copy-home': () => copy(HOME, '주소를 복사했습니다'),
    'yt-copy-arrived': () => copy(arrived.link, '링크를 복사했습니다. Sonare 앱에 붙여 넣으세요'),
    'yt-use-arrived': () => useLogin(arrived),
    'yt-drop-arrived': () => { clearArrived(); redraw(); },
    'yt-sign-out': async () => {
      if (!(await confirmDialog('YouTube 로그아웃', '이 기기에서만 로그아웃하고 저장한 재생목록 정보를 지웁니다. 다른 기기의 로그인, 라이브러리와 플레이리스트에 넣은 곡은 그대로입니다.', '로그아웃'))) return;
      await signOut();
      redraw();
    },
    // read a new playlist right away, while the click still allows a sign-in window
    'yt-list': (el) => { const id = el.dataset.id; if (!yt.lists[id]) run(`list ${id}`, () => refreshList(id)); go(`/ytlist/${enc(id)}`); },
    'yt-refresh': (el) => { const id = el.dataset.id; if (id) run(`list ${id}`, () => refreshList(id)); else readAccount(); },
  };
}
export const reloadList = (id) => run(`list ${id}`, () => refreshList(id));
export const refreshSongs = () => refreshSaved().catch((e) => { if (e.ended) fail('sign in', e); else console.warn(e); });
