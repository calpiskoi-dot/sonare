import test from 'node:test';
import assert from 'node:assert/strict';
import { parseVideoLink, parseDuration, toVideo, prune, apiError, isClientId, songFromTitle, KEEP_MS } from '../js/youtube-core.js';

test('finds the video in the links people paste', () => {
  const id = 'dQw4w9WgXcQ';
  for (const s of [`https://www.youtube.com/watch?v=${id}`, `https://youtu.be/${id}?si=abc&t=30`, `youtube.com/watch?list=PL1&v=${id}`, `https://music.youtube.com/watch?v=${id}&feature=share`,
    `https://m.youtube.com/shorts/${id}`, `https://www.youtube.com/live/${id}`, ` https://www.youtube-nocookie.com/embed/${id} `]) assert.equal(parseVideoLink(s), id, s);
  for (const s of ['아이유 밤편지', 'https://example.com/watch?v=dQw4w9WgXcQ', 'https://www.youtube.com/playlist?list=PL1', 'https://youtube.com.evil.test/watch?v=dQw4w9WgXcQ', 'dQw4w9WgXcQ', '']) assert.equal(parseVideoLink(s), null, s);
});

test('reads durations', () => {
  assert.equal(parseDuration('PT3M45S'), 225);
  assert.equal(parseDuration('PT1H2S'), 3602);
  assert.equal(parseDuration('P1DT1M'), 86460);
  assert.equal(parseDuration('P0D'), 0);
  assert.equal(parseDuration(undefined), 0);
});

test('keeps whether a video may be played in other apps', () => {
  const v = toVideo({ id: 'dQw4w9WgXcQ', snippet: { title: 'T', channelTitle: 'C', thumbnails: { default: { url: 'd' }, medium: { url: 'm' } } }, contentDetails: { duration: 'PT10S' }, status: { embeddable: false } }, 5);
  assert.deepEqual(v, { id: 'yt:dQw4w9WgXcQ', videoId: 'dQw4w9WgXcQ', title: 'T', artist: 'C', duration: 10, thumb: 'm', embeddable: false, at: 5 });
});

test('drops saved YouTube data after 30 days', () => {
  const now = KEEP_MS * 3, old = { at: now - KEEP_MS }, fresh = { at: now - KEEP_MS + 1 };
  assert.deepEqual(prune({ videos: { a: old, b: fresh }, lists: { x: old }, account: old, playlists: fresh }, now), { videos: { b: fresh }, lists: {}, account: null, playlists: fresh });
  assert.deepEqual(prune(undefined, now), { videos: {}, lists: {}, account: null, playlists: null });
});

test('explains API errors and checks client ids', () => {
  assert.match(apiError(403, { error: { errors: [{ reason: 'accessNotConfigured' }] } }).message, /사용 설정/);
  assert.match(apiError(500, null).message, /500/);
  assert.ok(isClientId('123-abc_d.apps.googleusercontent.com'));
  assert.ok(!isClientId('GOCSPX-secret'));
});

test('reads artist and song only from titles that say them clearly', () => {
  assert.deepEqual(songFromTitle('이브 EVE - 시간에 기대어 M/V', 'x'), { artist: '이브 EVE', title: '시간에 기대어' });
  assert.deepEqual(songFromTitle('이해원 (Haewon Lee) - 시간에 기대어 (Leaning On Time) | 최진 곡 [Live Clip]', 'x'), { artist: '이해원', title: '시간에 기대어' });
  assert.deepEqual(songFromTitle('시간에 기대어', '이해원 Haewon Lee - Topic'), { artist: '이해원 Haewon Lee', title: '시간에 기대어' });
  assert.deepEqual(songFromTitle('시간에 기대어 (가사 첨부)', 'HANKOOK NORE'), {});
});
