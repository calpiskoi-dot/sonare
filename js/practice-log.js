// Practice history: one entry per session, kept in memory and saved as a single IndexedDB value.
import { db } from './db.js';

const KEY = 'practiceLog';
const LIMIT = 500;
let log = [];

export async function loadPracticeLog() { try { log = (await db.get('kv', KEY)) || []; } catch { log = []; } }
const store = () => db.put('kv', log, KEY).catch(() => {});

export const newSession = (id) => ({ at: Date.now(), id, sec: 0, clean: 0, retried: 0, skipped: 0, chords: {} });
export function countChord(s, name, how) {
  s[how]++;
  const c = (s.chords[name] ||= { n: 0, miss: 0 });
  c.n++;
  if (how !== 'clean') c.miss++;
}
/** Adds the session or updates it if it was saved before. Sessions without a single chord are not kept. */
export function saveSession(s) {
  if (!(s.clean + s.retried + s.skipped)) return;
  const i = log.findIndex((x) => x.at === s.at && x.id === s.id);
  if (i >= 0) log[i] = s; else log.unshift(s);
  log = log.slice(0, LIMIT);
  store();
}
export const score = (s) => { const n = s.clean + s.retried + s.skipped; return n ? Math.round((s.clean / n) * 100) : 0; };

export function hardChords(sessions, { min = 1, limit = 5 } = {}) {
  const sum = new Map();
  for (const s of sessions) for (const [name, c] of Object.entries(s.chords)) {
    const x = sum.get(name) || { name, n: 0, miss: 0 };
    x.n += c.n; x.miss += c.miss;
    sum.set(name, x);
  }
  return [...sum.values()].filter((x) => x.miss && x.n >= min).sort((a, b) => b.miss / b.n - a.miss / a.n || b.miss - a.miss).slice(0, limit);
}
export function summary(now = Date.now()) {
  const week = log.filter((s) => now - s.at < 7 * 86400000);
  const tracks = new Map(); // newest session of each track
  for (const s of log) if (!tracks.has(s.id)) tracks.set(s.id, s);
  return { sessions: log.length, weekSec: week.reduce((a, s) => a + s.sec, 0), weekDays: new Set(week.map((s) => new Date(s.at).toDateString())).size, recent: [...tracks.values()], hard: hardChords(log.slice(0, 60), { min: 3 }) };
}

export const exportLog = () => log;
export async function importLog(items) {
  const seen = new Set(log.map((s) => `${s.at}|${s.id}`));
  log = [...log, ...items.filter((s) => !seen.has(`${s.at}|${s.id}`))].sort((a, b) => b.at - a.at).slice(0, LIMIT);
  await store();
}
export function clearLog() { log = []; }
