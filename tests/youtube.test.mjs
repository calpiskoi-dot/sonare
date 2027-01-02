import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { parseVideoLink, parseDuration, toVideo, prune, apiError, isClientId, handoverLink, readHandover, signInError, songFromTitle, KEEP_MS } from '../js/youtube-core.js';
import { qrMatrix } from '../js/qr.js';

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

test('hands a login to another device in a link', () => {
  const login = { id: '123-abc_d.apps.googleusercontent.com', secret: 'GOCSPX-a_b-C', refresh: '1//0gAb-c_d/e+f&g=h', until: null };
  const link = handoverLink('https://example.com/app/', login);
  assert.equal(new URL(link).search, '?connect'); // the login itself stays out of what a server gets to see
  assert.deepEqual(readHandover(` ${link}\n`), { kind: 'login', ...login });
  assert.equal(readHandover(handoverLink('https://example.com/app/', { ...login, until: 5 })).until, 5);
  for (const s of ['', 'hello', 'https://example.com/app/', 'https://example.com/app/?connect', 'https://example.com/app/?connect#c=1-a&s=x', 'https://example.com/app/?connect#s=x&r=y', link.replace('c=123-abc_d', 'c=evil.test%2F')]) assert.equal(readHandover(s), null, s);
});

test('recognises the answer from Google and explains errors', () => {
  assert.deepEqual(readHandover('https://example.com/app/?state=S&code=4%2F0A&scope=x'), { kind: 'answer', state: 'S', code: '4/0A', error: null });
  assert.deepEqual(readHandover('https://example.com/app/?error=access_denied&state=S#/x'), { kind: 'answer', state: 'S', code: null, error: 'access_denied' });
  assert.equal(readHandover('https://example.com/app/?code=1'), null);
  assert.match(signInError('invalid_grant'), /다시 로그인/);
  assert.match(signInError('unauthorized_client'), /보안 비밀번호/);
  assert.match(signInError(undefined), /알 수 없는/);
});

test('draws the same QR codes as other encoders', () => {
  // from the Python package qrcode 8: level L, mask 0, byte mode
  const text = `https://example.com/?connect#${'aZ9_-%2F'.repeat(40)}`;
  for (const [length, size, hash] of [[40, 29, '2ea6cfdd7db03658'], [243, 57, 'c0b87bd671bfb854']]) {
    const rows = qrMatrix(text.slice(0, length)).map((r) => r.join(''));
    assert.equal(rows.length, size);
    assert.equal(createHash('sha256').update(rows.join('\n')).digest('hex').slice(0, 16), hash);
  }
  assert.throws(() => qrMatrix('x'.repeat(859)));
});

test('reads artist and song only from titles that say them clearly', () => {
  assert.deepEqual(songFromTitle('이브 EVE - 시간에 기대어 M/V', 'x'), { artist: '이브 EVE', title: '시간에 기대어' });
  assert.deepEqual(songFromTitle('이해원 (Haewon Lee) - 시간에 기대어 (Leaning On Time) | 최진 곡 [Live Clip]', 'x'), { artist: '이해원', title: '시간에 기대어' });
  assert.deepEqual(songFromTitle('시간에 기대어', '이해원 Haewon Lee - Topic'), { artist: '이해원 Haewon Lee', title: '시간에 기대어' });
  assert.deepEqual(songFromTitle('시간에 기대어 (가사 첨부)', 'HANKOOK NORE'), {});
});
