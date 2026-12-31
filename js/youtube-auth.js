// Google sign-in for YouTube. The device keeps a refresh token and gets new access tokens by itself, so a login lasts until someone
// ends it. Everything goes straight from this browser to Google. The user types in the client id and secret, and they stay on the
// user's own devices: YouTube's rules don't allow API credentials in a public repository.
import { readHandover, handoverLink, signInError } from './youtube-core.js';

const SCOPE = 'https://www.googleapis.com/auth/youtube.readonly';
/** Where Google sends the browser back to. This exact address has to be registered with Google. */
export const HOME = new URL('./', location.href).href;

const get = (k) => localStorage.getItem(`sonare.yt.${k}`);
const set = (k, v) => (v == null ? localStorage.removeItem(`sonare.yt.${k}`) : localStorage.setItem(`sonare.yt.${k}`, v));
const getJson = (k) => { try { return JSON.parse(get(k)); } catch { return null; } };
const setJson = (k, v) => set(k, JSON.stringify(v));

// ---------- what the address brings along ----------
/** Google's answer to a sign-in, or a login from another device. Taken out of the address right away, so it is used only once. */
export let arrived = readHandover(location.href);
if (arrived) {
  arrived.link = location.href;
  history.replaceState(null, '', `${HOME}#/settings`);
}
export const clearArrived = () => { arrived = null; };

// ---------- the login ----------
export const connected = () => !!get('on');
/** kept: this device renews the login by itself. until: when Google ends it anyway, for apps in "Testing". */
export const loginState = () => { const r = getJson('refresh'); return { kept: !!r, until: r?.until || null }; };
/** The app registered with Google: the one last tried, or else the one in use. */
export const registration = () => { const p = getJson('pending'); return { id: p?.id || get('client') || '', secret: p?.secret || get('secret') || '' }; };

const readToken = () => { const t = getJson('token'); return t?.until > Date.now() ? t.value : null; };
/** Whether YouTube can be asked without bothering the user. */
export const hasToken = () => !!readToken() || loginState().kept;
export const dropToken = () => set('token', null);
function keepToken(d) {
  // a minute early, so a request never leaves with a token that is about to end
  setJson('token', { value: d.access_token, until: Date.now() + (d.expires_in - 60) * 1000 });
  return d.access_token;
}
/** Ends the login on this device only. The registration stays for the next time. */
export function endLogin() { for (const k of ['token', 'refresh', 'on', 'pending']) set(k, null); }

const LOGIN_IS_OVER = ['invalid_grant', 'invalid_client', 'deleted_client', 'unauthorized_client'];
async function askGoogle({ id, secret }, params) {
  let r;
  try { r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', body: new URLSearchParams({ client_id: id, client_secret: secret, ...params }) }); }
  catch { throw new Error('Google에 연결하지 못했어요. 인터넷 연결을 확인해 주세요'); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(signInError(d.error || r.status)), { ended: LOGIN_IS_OVER.includes(d.error) });
  return d;
}
async function renew() {
  const { value } = getJson('refresh');
  const d = await askGoogle({ id: get('client'), secret: get('secret') }, { grant_type: 'refresh_token', refresh_token: value });
  if (getJson('refresh')?.value !== value) throw new Error('로그인이 바뀌었어요. 다시 시도해 주세요'); // signed out meanwhile
  return keepToken(d);
}
let renewing = null;
/** An access token for the YouTube API. Throws an error with .ended when the user has to sign in again. */
export const freshToken = async () => readToken() || (renewing ||= (loginState().kept ? renew() : askInWindow()).finally(() => { renewing = null; }));

// ---------- signing in ----------
const base64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
const random = () => base64(crypto.getRandomValues(new Uint8Array(32)));
/** Leaves for Google's sign-in page. The registration only replaces the old one once the sign-in works. */
export async function startSignIn({ id, secret }) {
  const state = random(), verifier = random();
  setJson('pending', { id, secret, state, verifier });
  const challenge = base64(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  location.assign(`https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
    client_id: id, redirect_uri: HOME, response_type: 'code', scope: SCOPE, state, code_challenge: challenge, code_challenge_method: 'S256',
    access_type: 'offline', prompt: 'select_account consent', // Google only gives a refresh token together with the consent screen
  })}`);
}
/** Whether this device asked for the answer. A home screen app may have asked while Google answers in Safari. */
export const isMine = (answer) => getJson('pending')?.state === answer.state;
export async function finishSignIn(answer) {
  const p = getJson('pending');
  if (!isMine(answer)) throw new Error('이 기기에서 시작한 로그인이 아니거나 이미 끝났어요. 다시 로그인해 주세요');
  if (answer.error) throw new Error(signInError(answer.error));
  const d = await askGoogle(p, { grant_type: 'authorization_code', code: answer.code, code_verifier: p.verifier, redirect_uri: HOME });
  if (!d.scope?.split(' ').includes(SCOPE)) throw new Error('YouTube 보기 권한을 허용해야 재생목록을 불러올 수 있어요');
  if (!d.refresh_token) throw new Error('Google이 로그인을 유지할 정보를 주지 않았어요. 다시 로그인해 주세요');
  takeLogin({ ...p, refresh: d.refresh_token, until: d.refresh_token_expires_in ? Date.now() + d.refresh_token_expires_in * 1000 : null });
  keepToken(d);
}

// ---------- the user's other devices ----------
export function takeLogin({ id, secret, refresh, until }) {
  endLogin();
  set('client', id); set('secret', secret); setJson('refresh', { value: refresh, until }); set('on', '1');
}
/** A link that signs in another device with this login, so the registration is typed in only once. */
export const loginLink = () => { const r = getJson('refresh'); return handoverLink(HOME, { id: get('client'), secret: get('secret'), refresh: r.value, until: r.until }); };

// ---------- registrations without a secret ----------
// Logins from before Sonare asked for the secret. Google renews those for an hour at a time, in a window that has to open right after a click.
export const needsWindow = () => connected() && !loginState().kept;
let gis = null;
export function prepareWindow() {
  return gis ||= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.onload = () => resolve(window.google.accounts.oauth2);
    s.onerror = () => { gis = null; s.remove(); reject(new Error('Google 로그인에 연결하지 못했어요. 인터넷 연결을 확인해 주세요')); };
    document.head.append(s);
  });
}
async function askInWindow() {
  const oauth = await prepareWindow();
  return keepToken(await new Promise((resolve, reject) => {
    const fail = (e) => reject(new Error(signInError(e.type || e.error)));
    oauth.initTokenClient({ client_id: get('client'), scope: SCOPE, prompt: '', callback: (r) => (r.error ? fail(r) : resolve(r)), error_callback: fail }).requestAccessToken();
  }));
}
