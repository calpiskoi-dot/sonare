// YouTube helpers without any browser or network dependency (tested in tests/youtube.test.mjs).

export const YT_PREFIX = 'yt:';
export const isYouTubeId = (id) => typeof id === 'string' && id.startsWith(YT_PREFIX);
export const LIKED = 'LL';

// YouTube's rules: data read from an account is deleted or refreshed within 30 days
export const KEEP_MS = 30 * 86400000;

const VIDEO = /^[\w-]{11}$/;
/** The video id in a pasted YouTube link, or null. */
export function parseVideoLink(text) {
  let u;
  try { u = new URL(/^https?:\/\//i.test(text.trim()) ? text.trim() : `https://${text.trim()}`); } catch { return null; }
  const host = u.hostname.toLowerCase().replace(/^(www|m|music)\./, '');
  const [first, second] = u.pathname.split('/').filter(Boolean);
  let id = null;
  if (host === 'youtu.be') id = first;
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') id = first === 'watch' ? u.searchParams.get('v') : ['shorts', 'embed', 'live'].includes(first) ? second : null;
  return VIDEO.test(id || '') ? id : null;
}

/** ISO 8601 duration ("PT1H2M3S") in seconds; 0 for live streams. */
export function parseDuration(s) {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(s || '');
  return m ? (+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0) : 0;
}

export const isClientId = (s) => /^[\w-]+\.apps\.googleusercontent\.com$/.test(s);

const thumbOf = (t) => (t?.medium || t?.high || t?.default)?.url || '';

/** A song-shaped record for the queue, from a videos.list item. */
export function toVideo(v, now) {
  return {
    id: YT_PREFIX + v.id, videoId: v.id, title: v.snippet?.title || '', artist: v.snippet?.channelTitle || '',
    duration: parseDuration(v.contentDetails?.duration), thumb: thumbOf(v.snippet?.thumbnails), embeddable: v.status?.embeddable !== false, at: now,
  };
}
export const toPlaylist = (p) => ({ id: p.id, title: p.snippet?.title || '', count: p.contentDetails?.itemCount || 0, thumb: thumbOf(p.snippet?.thumbnails) });

/** Drops everything older than 30 days from the saved copy. */
export function prune(saved, now) {
  const fresh = (x) => x && now - x.at < KEEP_MS;
  const pick = (o) => Object.fromEntries(Object.entries(o || {}).filter(([, v]) => fresh(v)));
  return { videos: pick(saved?.videos), lists: pick(saved?.lists), account: fresh(saved?.account) ? saved.account : null, playlists: fresh(saved?.playlists) ? saved.playlists : null };
}

const API_ERRORS = {
  quotaExceeded: '오늘 쓸 수 있는 YouTube 조회 횟수를 다 썼어요. 한국·일본 시간으로 오후 4~5시쯤 다시 채워져요',
  dailyLimitExceeded: '오늘 쓸 수 있는 YouTube 조회 횟수를 다 썼어요. 한국·일본 시간으로 오후 4~5시쯤 다시 채워져요',
  rateLimitExceeded: '요청이 너무 잦아요. 잠시 후 다시 시도해 주세요',
  accessNotConfigured: 'Google Cloud 프로젝트에서 YouTube Data API v3를 사용 설정해 주세요',
  playlistNotFound: '재생목록을 찾을 수 없어요',
  youtubeSignupRequired: '이 계정에는 YouTube 채널이 없어요',
};
/** Turns an API error body into { reason, message }. */
export function apiError(status, body) {
  const e = body?.error || {};
  const reason = e.errors?.[0]?.reason || '';
  return { reason, message: API_ERRORS[reason] || `YouTube에서 불러오지 못했어요 (${status}${reason ? ` ${reason}` : ''})` };
}

/** Artist and song from a video title such as "이브 EVE - 시간에 기대어 M/V", or {} when the title doesn't say it clearly. */
export function songFromTitle(title, channel) {
  const plain = title.replace(/\[[^\]]*\]|\([^)]*\)|【[^】]*】/g, ' ').split(/\s[|｜]\s/)[0]
    .replace(/\b(official\s*(music\s*)?(video|audio)|lyrics?\s*video|m\/v|mv|live clip|live)\b/gi, ' ').replace(/\s+/g, ' ').trim();
  const topic = / - Topic$/.exec(channel || '');
  if (topic) return plain ? { artist: channel.slice(0, topic.index), title: plain } : {};
  const m = /^(.+?)\s[-–—]\s(.+)$/.exec(plain);
  return m ? { artist: m[1].trim(), title: m[2].trim() } : {};
}
