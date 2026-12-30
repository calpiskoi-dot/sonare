import test from 'node:test';
import assert from 'node:assert/strict';
import { RecordMatcher, applyRecord, toRecord } from '../js/records.js';

const track = (o) => ({ id: o.path, size: 100, mtime: 1, title: 'Song', artist: 'A', album: 'B', trackNo: 1, duration: 60, ...o });

test('recognises a moved file, a renamed file and an edited tag', () => {
  const m = new RecordMatcher([track({ path: 'x/1.flac' })]);
  assert.equal(m.take(track({ path: 'y/1.flac', mtime: 9 })).id, 'x/1.flac');
  assert.equal(m.take(track({ path: 'z/1.flac' })), null, 'each record is used once');
  assert.equal(new RecordMatcher([track({ path: 'x/1.flac' })]).take(track({ path: 'x/new.flac', title: 'new' })).id, 'x/1.flac');
  assert.equal(new RecordMatcher([track({ path: 'x/1.flac' })]).take(track({ path: 'y/1.flac', size: 140, mtime: 9 })).id, 'x/1.flac');
});

test('recognises an untagged file whose album is just the folder name', () => {
  const m = new RecordMatcher([track({ path: 'x/1.wav', album: 'x' }), track({ path: 'x/2.wav', album: 'x', title: '2' })]);
  assert.equal(m.take(track({ path: 'y/2.wav', album: 'y', title: '2', mtime: 9 })).id, 'x/2.wav');
});

test('does not guess between different songs', () => {
  const m = new RecordMatcher([track({ path: 'a.wav', title: 'a' }), track({ path: 'b.wav', title: 'b' })]);
  assert.equal(m.take(track({ path: 'c.wav', title: 'c' })), null, 'two candidates of the same size and date');
  assert.equal(m.take(track({ path: 'd.wav', title: 'a', duration: 90 })), null, 'other length');
});

test('merging a record never loses anything', () => {
  const t = applyRecord(track({ path: 'a', plays: 3, fav: false, tags: ['x'], addedAt: 50 }), toRecord(track({ path: 'b', plays: 1, fav: true, tags: ['y'], addedAt: 20 })));
  assert.deepEqual([t.plays, t.fav, t.tags, t.addedAt], [3, true, ['x', 'y'], 20]);
});

test('recognises an iCloud song that was never opened by its size and file name', () => {
  const closed = (o) => track({ duration: 0, title: '01', artist: '?', album: 'dir', unread: true, ...o });
  assert.equal(new RecordMatcher([track({ path: 'x/01.flac' })]).take(closed({ path: 'y/01.flac', mtime: 9 })).id, 'x/01.flac', 'moved');
  assert.equal(new RecordMatcher([toRecord(closed({ path: 'x/01.flac' }))]).take(track({ path: 'x/01.flac', mtime: 9 })).id, 'x/01.flac', 'read later');
  assert.equal(new RecordMatcher([track({ path: 'x/01.flac' })]).take(closed({ path: 'y/01.flac', size: 140 })), null, 'same guessed title is not enough');
});

test('a song dropped as unreadable gets its records back once it can be read', () => {
  const bad = toRecord(track({ path: 'x/01.flac', duration: 0, title: '01', fav: true }));
  assert.equal(new RecordMatcher([bad]).take(track({ path: 'x/01.flac', mtime: 9 }))?.id, 'x/01.flac');
  assert.equal(new RecordMatcher([bad]).take(track({ path: 'x/02.flac' , mtime: 9 })), null);
});
