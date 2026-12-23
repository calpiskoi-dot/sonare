// Practice logic without any UI: turns analyzed chords into steps and judges the keys pressed.
export const CHORD_TONES = { '': [0, 4, 7], m: [0, 3, 7], 7: [0, 4, 7, 10], maj7: [0, 4, 7, 11], m7: [0, 3, 7, 10], dim: [0, 3, 6], sus4: [0, 5, 7] };
const MIN_CHORD = 0.4; // seconds; shorter passing chords don't stop the song
const MAX_LEAD = 0.6; // how early (seconds) the next chord may be pressed

export function chordSteps(chords) {
  return chords.filter((c) => c.root >= 0 && c.end - c.start >= MIN_CHORD).map((c) => {
    const iv = CHORD_TONES[c.q] || CHORD_TONES[''];
    const tones = iv.map((x) => (c.root + x) % 12);
    // Four-note chords are commonly played without the fifth, so it is welcome but not required
    const need = tones.length > 3 ? tones.filter((_, i) => i !== 2) : tones;
    return { chord: c, start: c.start, end: c.end, tones, need };
  });
}

export class Judge {
  constructor(steps, level = 'full') {
    this.steps = steps;
    this.level = level; // full: whole chord | root: root note only
    this.held = new Set(); // MIDI notes physically down
    this.reset(0);
  }
  reset(time = 0) {
    const i = this.steps.findIndex((s) => s.end > time + 0.25);
    this.index = i < 0 ? this.steps.length : i;
    this.got = new Set();
    this.dirty = false;
    this.stats = { clean: 0, retried: 0, skipped: 0, wrong: 0 };
  }
  get step() { return this.steps[this.index] || null; }
  get prev() { return this.steps[this.index - 1] || null; }
  need(step = this.step) { return !step ? [] : this.level === 'root' ? [step.chord.root] : step.need; }
  lead(step = this.step) {
    const p = this.prev;
    return p ? Math.min(MAX_LEAD, Math.max(0, step.start - p.start) / 2) : MAX_LEAD;
  }
  isOpen(time) { const s = this.step; return !!s && time >= s.start - this.lead(s); }
  missing() {
    const have = new Set(this.got);
    for (const n of this.held) have.add(n % 12);
    return this.need().filter((pc) => !have.has(pc));
  }
  // Returns { verdict: 'right' | 'wrong' | 'free', passed }
  press(note, time, waiting = false) {
    this.held.add(note);
    const pc = note % 12;
    const open = waiting || this.isOpen(time);
    if (open && this.step.tones.includes(pc)) {
      this.got.add(pc); // rolled or broken chords count: notes add up until the chord is complete
      if (this.missing().length) return { verdict: 'right', passed: false };
      this.advance(this.dirty ? 'retried' : 'clean');
      return { verdict: 'right', passed: true };
    }
    // still inside the chord that is sounding
    const cur = this.prev;
    if (!waiting && cur && time < cur.end) {
      if (cur.tones.includes(pc)) return { verdict: 'right', passed: false };
    } else if (!open) return { verdict: 'free', passed: false };
    this.stats.wrong++;
    if (open) this.dirty = true;
    return { verdict: 'wrong', passed: false };
  }
  release(note) { this.held.delete(note); }
  skip() { if (this.step) this.advance('skipped'); }
  advance(how) {
    this.stats[how]++;
    this.index++;
    this.got = new Set();
    this.dirty = false;
  }
}
