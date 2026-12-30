// YouTube account: Google sign-in, playlists, liked videos, search. Playback is in youtube-player.js.
// Everything goes straight from this browser to Google. The OAuth client id is typed in by the user and stays on
// this device: YouTube's rules don't allow API credentials in a public repository.
import { db } from './db.js';
import { lib, artUrl, thumbUrl, setDescriber, songsChanged } from './library.js';
import { isYouTubeId, YT_PREFIX, LIKED, toVideo, toPlaylist, prune, apiError, isClientId } from './youtube-core.js';

const SCOPE = 'https://www.googleapis.com/auth/youtube.readonly';
const API = 'https://www.googleapis.com/youtube/v3/';
const MAX_ITEMS = 1000;

const listeners = new Set();
const emit = () => { for (const fn of listeners) fn(); };

export const yt = {
  account: null,    // { title, thumb, at }
  playlists: null,  // { items: [{ id, title, count, thumb }], at }
  lists: {},        // playlist id -> { ids, at, more }
  videos: {},       // video id -> record from toVideo
  changed: emit,
  on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  get clientId() { return localStorage.getItem('sonare.yt.client') || ''; },
  get connected() { return !!localStorage.getItem('sonare.yt.on'); },
};

// ---------- tracks ----------
const views = new Map();
function describeSong(t) {
  const videoId = t.id.slice(YT_PREFIX.length), v = yt.videos[videoId];
  return Object.assign(t, { videoId, title: v?.title || 'YouTube 동영상', artist: v?.artist || '', duration: v?.duration || 0, thumb: v?.thumb || '', embeddable: v?.embeddable !== false, album: 'YouTube', albumKey: t.id });
}
setDescriber(describeSong);
/** The song for a queue id, from the library or from YouTube. */
export function trackOf(id) {
  const mine = lib.tracks.get(id);
  if (mine || !isYouTubeId(id)) return mine;
  const videoId = id.slice(YT_PREFIX.length);
  const v = yt.videos[videoId];
  const old = views.get(id);
  if (old && old.src === v) return old.track;
  const track = describeSong({ id, yt: true });
  views.set(id, { src: v, track });
  return track;
}
/** Cover picture for an album key; YouTube songs use their own id as the key. */
export async function coverUrl(key) { return isYouTubeId(key) ? trackOf(key).thumb || null : artUrl(key); }
/** The same cover, small: for cards, rows and blurred backgrounds. */
export async function smallCoverUrl(key) { return isYouTubeId(key) ? trackOf(key).thumb || null : thumbUrl(key); }

/** What the player itself reports about a video: names links played without signing in, and keeps the songs people play fresh. */
export function learnVideo(videoId, { title, author, duration }) {
  const old = yt.videos[videoId];
  if (!title || (old?.title && Date.now() - old.at < 86400000)) return; // known; once a day is enough to keep it fresh
  yt.videos[videoId] = { thumb: `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`, ...old, id: YT_PREFIX + videoId, videoId, title,
    artist: author && !old?.artist?.startsWith(author) ? author : old?.artist || '', duration: duration || old?.duration || 0, embeddable: true, at: Date.now() };
  save(); songsChanged([YT_PREFIX + videoId]); emit();
}

// ---------- saved copy ----------
let saving = Promise.resolve();
function save() {
  const data = { account: yt.account, playlists: yt.playlists, lists: yt.lists, videos: yt.videos };
  saving = saving.then(() => db.put('kv', structuredClone(data), 'youtube')).catch((e) => console.warn(e));
  return saving;
}
/** Call before the library loads: saved YouTube songs take their titles from here. */
export async function loadYouTube() {
  Object.assign(yt, prune(await db.get('kv', 'youtube'), Date.now()));
  await save();
}

// ---------- sign in ----------
let gis = null;
/** Loads Google's sign-in script. Call it early: the sign-in window has to open right after a click. */
export function prepareSignIn() {
  return gis ||= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.onload = () => resolve(window.google.accounts.oauth2);
    s.onerror = () => { gis = null; s.remove(); reject(new Error('Google 로그인에 연결하지 못했어요. 인터넷 연결을 확인해 주세요')); };
    document.head.append(s);
  });
}
const readToken = () => { try { const t = JSON.parse(localStorage.getItem('sonare.yt.token')); return t?.until > Date.now() ? t.value : null; } catch { return null; } };
export const hasToken = () => !!readToken();

const SIGN_IN_ERRORS = {
  popup_failed_to_open: '로그인 창이 막혔어요. 이 사이트의 팝업을 허용해 주세요',
  popup_closed: '로그인 창이 닫혔어요',
  access_denied: '로그인이 허용되지 않았어요',
};
async function requestToken(prompt) {
  const oauth = await prepareSignIn();
  const res = await new Promise((resolve, reject) => {
    const fail = (e) => reject(new Error(SIGN_IN_ERRORS[e.type || e.error] || `로그인하지 못했어요 (${e.type || e.error || '알 수 없는 오류'})`));
    oauth.initTokenClient({ client_id: yt.clientId, scope: SCOPE, prompt, callback: (r) => (r.error ? fail(r) : resolve(r)), error_callback: fail }).requestAccessToken();
  });
  if (!oauth.hasGrantedAllScopes(res, SCOPE)) throw new Error('YouTube 보기 권한을 허용해야 재생목록을 불러올 수 있어요');
  // a minute early, so a request never leaves with a token that is about to end
  localStorage.setItem('sonare.yt.token', JSON.stringify({ value: res.access_token, until: Date.now() + (res.expires_in - 60) * 1000 }));
  setTimeout(() => refreshSaved().catch((e) => console.warn(e)));
  return res.access_token;
}
let renewing = null;
// Google's sign-in for web pages lasts an hour. Asking again opens a window that closes by itself, so only do it after a click.
const freshToken = () => readToken() || (renewing ||= requestToken('').finally(() => { renewing = null; }));

export function setClientId(id) {
  if (!isClientId(id)) throw new Error('클라이언트 ID는 .apps.googleusercontent.com으로 끝나요');
  localStorage.setItem('sonare.yt.client', id);
  emit();
}
export async function signIn() {
  await requestToken('select_account');
  Object.assign(yt, { account: null, playlists: null, lists: {} }); // it may be another account now
  localStorage.setItem('sonare.yt.on', '1');
  await refreshAccount();
}
export async function signOut() {
  const token = readToken();
  localStorage.removeItem('sonare.yt.token');
  localStorage.removeItem('sonare.yt.on');
  const keep = savedIds();
  Object.assign(yt, { account: null, playlists: null, lists: {}, videos: Object.fromEntries(Object.entries(yt.videos).filter(([id]) => keep.has(YT_PREFIX + id))) });
  searches.clear();
  await save();
  emit();
  if (token) (await prepareSignIn()).revoke(token, () => {});
}
/** Forgets everything read from YouTube. */
export async function wipe() {
  Object.assign(yt, { account: null, playlists: null, lists: {}, videos: {} });
  await save();
}

// ---------- API ----------
async function api(path, params) {
  const token = await freshToken();
  let r;
  try { r = await fetch(`${API}${path}?${new URLSearchParams(params)}`, { headers: { Authorization: `Bearer ${token}` } }); }
  catch { throw new Error('YouTube에 연결하지 못했어요. 인터넷 연결을 확인해 주세요'); }
  if (r.ok) return r.json();
  if (r.status === 401) { localStorage.removeItem('sonare.yt.token'); throw new Error('로그인이 끝났어요. 다시 시도해 주세요'); }
  const { reason, message } = apiError(r.status, await r.json().catch(() => null));
  throw Object.assign(new Error(message), { reason });
}

export async function refreshAccount() {
  const me = (await api('channels', { part: 'snippet', mine: true, maxResults: 1 })).items?.[0]?.snippet;
  yt.account = { title: me?.title || '', thumb: me?.thumbnails?.default?.url || '', at: Date.now() };
  const items = [];
  let pageToken = '';
  do {
    const r = await api('playlists', { part: 'snippet,contentDetails', mine: true, maxResults: 50, ...(pageToken && { pageToken }) });
    items.push(...r.items.map(toPlaylist));
    pageToken = r.nextPageToken;
  } while (pageToken && items.length < MAX_ITEMS);
  yt.playlists = { items, at: Date.now() };
  await save(); emit();
}

const VIDEO_PARTS = 'snippet,contentDetails,status';
function keep(items) {
  const now = Date.now();
  const ids = items.map((v) => { yt.videos[v.id] = toVideo(v, now); return v.id; });
  songsChanged(ids.map((id) => YT_PREFIX + id));
  return ids;
}
// Deleted and private videos are left out of the answer
async function fetchVideos(ids) {
  if (!ids.length) return [];
  const found = new Set(keep((await api('videos', { part: VIDEO_PARTS, id: ids.join(','), maxResults: 50 })).items));
  return ids.filter((id) => found.has(id));
}
// Songs the user keeps somewhere in Sonare. player.js adds its queue and history.
const keepers = [() => [...lib.tracks.keys()], () => lib.playlists.flatMap((p) => p.tracks)];
export function keepSongs(fn) { keepers.push(fn); }
const savedIds = () => new Set(keepers.flatMap((fn) => fn()).filter(isYouTubeId));
/** Titles may only be kept for 30 days, so read them again well before that, whenever we are signed in anyway. */
export async function refreshSaved() {
  if (!yt.connected || !hasToken()) return;
  const due = [...savedIds()].map((id) => id.slice(YT_PREFIX.length)).filter((id) => !(Date.now() - yt.videos[id]?.at < 7 * 86400000));
  for (let i = 0; i < due.length; i += 50) await fetchVideos(due.slice(i, i + 50));
  if (due.length) { await save(); emit(); }
}
/** Reads a whole playlist, showing it as the pages arrive. */
export async function refreshList(id) {
  const ids = [];
  let pageToken = '';
  do {
    const page = pageToken ? { pageToken } : {};
    let r;
    if (id === LIKED) {
      r = await api('videos', { part: VIDEO_PARTS, myRating: 'like', maxResults: 50, ...page });
      ids.push(...keep(r.items));
    } else {
      r = await api('playlistItems', { part: 'contentDetails', playlistId: id, maxResults: 50, ...page });
      ids.push(...await fetchVideos(r.items.map((x) => x.contentDetails.videoId)));
    }
    pageToken = r.nextPageToken;
    if (!yt.connected) return; // signed out meanwhile
    // keep the longer copy on screen until this one has caught up
    if (!pageToken || ids.length >= (yt.lists[id]?.ids.length || 0)) { yt.lists[id] = { ids: [...ids], at: Date.now(), more: !!pageToken }; emit(); }
  } while (pageToken && ids.length < MAX_ITEMS);
  await save();
}

const searches = new Map(); // only 100 searches a day, so going back to one doesn't ask again
export async function searchVideos(q) {
  if (!searches.has(q)) {
    const r = await api('search', { part: 'id', type: 'video', videoEmbeddable: true, maxResults: 25, q });
    searches.set(q, await fetchVideos(r.items.map((x) => x.id.videoId)));
    save();
  }
  return searches.get(q);
}
export const searchedVideos = (q) => searches.get(q)?.filter((id) => yt.videos[id]) || null;
