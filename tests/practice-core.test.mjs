import test from 'node:test';
import assert from 'node:assert/strict';
import { chordSteps, sectionFrom, Judge } from '../js/practice-core.js';
import { applyChordEdits } from '../js/analysis-core.js';

const chord = (start, root, q = '') => ({ start, end: start + 2, root, q, chord: `${root}${q}` });
const steps = () => chordSteps([chord(0, 0), chord(2, 7), chord(4, 9, 'm'), chord(6, 5)]);

test('a chord passes once all its notes were pressed', () => {
  const j = new Judge(steps());
  const log = [];
  j.onStep = (s, how) => log.push([s.chord.root, how]);
  assert.equal(j.press(60, 0, true).passed, false);
  j.press(64, 0, true);
  assert.equal(j.press(67, 0, true).passed, true);
  assert.equal(j.press(61, 2, true).verdict, 'wrong');
  for (const n of [67, 71, 74]) j.press(n, 2, true);
  assert.deepEqual(log, [[0, 'clean'], [7, 'retried']]);
});

test('nothing is asked after the last step of a repeated section', () => {
  const j = new Judge(steps());
  j.last = 1;
  j.goto(1);
  j.skip();
  assert.equal(j.step, null);
  assert.equal(j.isOpen(4), false);
  j.goto(0);
  assert.equal(j.step.chord.root, 0);
});

test('a section covers the requested length and stays inside the song', () => {
  assert.deepEqual(sectionFrom(steps(), 1, 4), { a: 1, b: 2 });
  assert.deepEqual(sectionFrom(steps(), 3, 8), { a: 3, b: 3 });
  assert.deepEqual(sectionFrom(steps(), -1, 100), { a: 0, b: 3 });
});

test('chord corrections change name, degree and keep the automatic result', () => {
  const an = { key: { tonic: 0, mode: 'major', flats: false }, duration: 8, chords: [chord(0, 0), chord(2, 7), chord(4, 9, 'm')] };
  const out = applyChordEdits(an, [{ start: 2.1, end: 4.1, root: 4, q: 'm' }, { start: 4, end: 6, root: -1, q: '' }]);
  assert.equal(out.chords[0], an.chords[0]);
  assert.deepEqual([out.chords[1].chord, out.chords[1].roman, out.chords[1].auto], ['Em', 'iii', { root: 7, q: '' }]);
  assert.equal(out.chords[2].chord, 'N');
  assert.equal(chordSteps(out.chords).length, 2);
});
