import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../js/analysis-core.js';

const SR = 22050, BAR = 2;
const TONES = { '': [0, 4, 7], m: [0, 3, 7], 7: [0, 4, 7, 10], m7: [0, 3, 7, 10], maj7: [0, 4, 7, 11] };

// Two-second chords with a bass note, struck on every beat (120 BPM)
function play(prog, times) {
  const bars = Array.from({ length: times }, () => prog).flat();
  const x = new Float32Array(bars.length * BAR * SR);
  const note = (midi, start, gain, harmonics) => {
    const from = Math.floor(start * SR), len = Math.floor(0.5 * SR);
    for (let h = 1; h <= harmonics; h++) {
      const w = (2 * Math.PI * h * 440 * 2 ** ((midi - 69) / 12)) / SR;
      for (let i = 0; i < len; i++) x[from + i] += (gain / h ** 1.3) * Math.sin(w * i) * Math.min(1, i / 150) * Math.exp((-1.5 * i) / SR) * Math.min(1, (len - i) / 200);
    }
  };
  bars.forEach(([root, q], b) => {
    for (let beat = 0; beat < 4; beat++) {
      note(36 + root, b * BAR + beat / 2, 0.2, 4);
      for (const iv of TONES[q]) note(60 + ((root + iv) % 12), b * BAR + beat / 2, 0.12, 6);
    }
  });
  return x;
}
// chord sounding in the middle of each bar
function heard(prog, times) {
  const { chords } = analyze(play(prog, times), SR);
  return Array.from({ length: prog.length * times }, (_, b) => {
    const c = chords.find((k) => k.start <= (b + 0.5) * BAR && k.end > (b + 0.5) * BAR);
    return [c.root, c.q];
  });
}
const expected = (prog, times) => Array.from({ length: times }, () => prog).flat();

test('dominant sevenths are told apart from plain major chords', () => {
  const jazz = [[2, 'm7'], [7, '7'], [0, 'maj7'], [9, 'm7']];
  assert.deepEqual(heard(jazz, 3), expected(jazz, 3));
});

test('plain triads do not turn into sevenths', () => {
  const pop = [[0, ''], [7, ''], [9, 'm'], [5, '']];
  assert.deepEqual(heard(pop, 3), expected(pop, 3));
});
