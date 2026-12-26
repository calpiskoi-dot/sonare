// Piano practice: the song stops at each chord until the right keys are pressed on a MIDI piano.
import { icon } from './icons.js';
import { lib, getTrackFile, artUrl } from './library.js';
import { paintBackdrop } from './viz.js';
import { player, pause as pausePlayer } from './player.js';
import { analyzeTrack } from './analysis.js';
import { pretty, chordTitle, keyName, voicing } from './insights.js';
import { midi, connectMidi, midiStatus, setMidiOut, send } from './midi.js';
import { createPiano } from './piano.js';
import { chordSteps, Judge } from './practice-core.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtTime = (s) => { s = Math.max(0, Math.floor(s || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const STOP_EARLY = 0.06; // stop just before the change so the next chord isn't given away
const FADE = 0.03;

export const prefs = Object.assign({ level: 'full', rate: 1, song: 0.7, keys: 0.8, sound: 'piano' }, JSON.parse(localStorage.getItem('sonare.practice') || '{}'));
function setPref(k, v) { prefs[k] = v; localStorage.setItem('sonare.practice', JSON.stringify(prefs)); }

// ---------- audio (own context: low latency, independent of the main player) ----------
let ctx = null, songGain = null, piano = null;
const audio = new Audio();
audio.preload = 'auto';
audio.setAttribute('playsinline', '');
function ensureAudio() {
  if (!ctx) {
    ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
    songGain = ctx.createGain();
    ctx.createMediaElementSource(audio).connect(songGain);
    songGain.connect(ctx.destination);
    piano = createPiano(ctx);
  }
  if (ctx.setSinkId && (ctx.sinkId || '') !== (player.sinkId || '')) ctx.setSinkId(player.sinkId || '').catch(() => {});
  if (ctx.state !== 'running') ctx.resume();
  applyVolumes();
}
const curve = (v) => v * v;
function applyVolumes() {
  piano.out.gain.value = curve(prefs.keys);
  if (!S || S.sounding) rampSong(curve(prefs.song), 0.02);
}
function rampSong(to, sec) {
  const t = ctx.currentTime, g = songGain.gain;
  g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(to, t + sec);
}

// ---------- session ----------
let S = null; // { track, an, steps, judge, running, waiting, sounding, … }
let raf = 0, stopTimer = 0;
export const isPracticing = () => !!S;

export async function openPractice(id) {
  const track = lib.tracks.get(id);
  if (!track) return;
  closePractice();
  pausePlayer();
  const s = (S = { track, running: false, waiting: false, sounding: false, marks: new Map(), pointers: new Map(), shown: null, lo: 0, hi: 0, done: false });
  ensureAudio();
  if (midi.supported) connectMidi();
  shell();
  const alive = () => S === s;
  try {
    const [an, file] = await Promise.all([
      analyzeTrack(track, (p) => { const b = alive() && $('[data-pr-prog]', root()); if (b) b.style.width = `${Math.round(p * 100)}%`; }),
      getTrackFile(track),
      piano.load().catch(() => { s.noSamples = true; }),
    ]);
    if (!alive()) return;
    s.an = an;
    s.steps = chordSteps(an.chords);
    if (!s.steps.length) throw new Error('이 곡에서는 코드를 찾지 못했어요');
    s.judge = new Judge(s.steps, prefs.level);
    s.url = URL.createObjectURL(file);
    audio.src = s.url;
    audio.preservesPitch = true;
    audio.defaultPlaybackRate = audio.playbackRate = prefs.rate;
    stage();
    if (s.noSamples) note('피아노 소리를 불러오지 못했어요. 연결을 확인하고 다시 열어 주세요.');
    setRunning(true);
    raf = requestAnimationFrame(tick);
  } catch (e) {
    if (alive()) $('.pr-main', root()).innerHTML = `<div class="ins-empty"><b>연습을 시작하지 못했어요</b><p>${esc(e.message || e)}</p></div>`;
  }
}

export function closePractice() {
  if (!S) return;
  const s = S;
  S = null;
  cancelAnimationFrame(raf);
  clearTimeout(stopTimer);
  audio.pause();
  audio.removeAttribute('src'); audio.load();
  if (s.url) URL.revokeObjectURL(s.url);
  piano?.allOff();
  const el = root();
  el.classList.remove('open');
  el.innerHTML = '';
}

// Fade the song in and out so stopping at a chord doesn't click
function soundSong(on) {
  if (S.sounding === on) return;
  S.sounding = on;
  clearTimeout(stopTimer);
  if (on) {
    rampSong(curve(prefs.song), 0.012);
    const s = S;
    audio.play().catch((e) => {
      if (S !== s || e.name === 'AbortError') return;
      setRunning(false);
      note(e.name === 'NotAllowedError' ? '재생 버튼을 눌러 시작해 주세요.' : '이 브라우저가 이 파일을 재생하지 못했어요.');
    });
  } else {
    rampSong(0, FADE);
    stopTimer = setTimeout(() => audio.pause(), FADE * 1000 + 10);
  }
}
function setRunning(on) {
  if (!S?.judge) return;
  if (on && S.done) restart();
  S.running = on;
  if (on) { if (ctx.state !== 'running') ctx.resume(); pausePlayer(); }
  soundSong(on && !S.waiting);
  paint();
}
function restart() { S.judge.reset(0); S.done = false; S.waiting = false; audio.currentTime = 0; $('.pr-result', root())?.remove(); }
function seekTo(time) {
  const stats = S.judge.stats;
  S.judge.reset(time);
  S.judge.stats = stats;
  S.waiting = false; S.done = false;
  $('.pr-result', root())?.remove();
  audio.currentTime = Math.max(0, time);
  if (S.running) soundSong(true);
  paint();
}
function stepBack() {
  const j = S.judge;
  const i = Math.max(0, j.index - (S.waiting || j.isOpen(audio.currentTime) ? 1 : 2));
  seekTo(S.steps[i].start);
}
function skipStep() {
  const j = S.judge;
  if (!j.step) return;
  const t = j.step.start;
  j.skip();
  if (!S.waiting && audio.currentTime < t) audio.currentTime = t;
  pass();
}
function pass() {
  S.waiting = false;
  if (S.running) soundSong(true);
  paint();
}

function tick() {
  if (!S) return;
  raf = requestAnimationFrame(tick);
  const j = S.judge, t = audio.currentTime;
  if (S.running && !S.waiting && j.step && t >= j.step.start - STOP_EARLY) {
    S.waiting = true;
    soundSong(false);
  }
  paint();
}

// ---------- keys ----------
function keyDown(n, velocity, source) {
  if (!S) return;
  // External sound: a MIDI piano drives Kontakt itself; screen keys reach it only through a chosen port
  if (prefs.sound === 'piano') piano.on(n, velocity);
  else if (source === 'screen') { if (!(midi.outId && send([0x90, n, velocity]))) piano.on(n, velocity); }
  if (!S.judge) return;
  if (n < S.lo || n > S.hi) buildKeyboard(true);
  const r = S.running ? S.judge.press(n, audio.currentTime, S.waiting) : { verdict: 'free' };
  if (!S.running) S.judge.held.add(n);
  S.marks.set(n, r.verdict);
  markKey(n);
  if (r.passed) { flash(); pass(); } else paint();
}
function keyUp(n, source) {
  if (!S) return;
  if (source === 'screen' && prefs.sound !== 'piano') send([0x80, n, 0]);
  piano.off(n);
  S.judge?.release(n);
  S.marks.delete(n);
  markKey(n);
  if (S.judge) paint();
}
midi.on((e) => {
  if (e.type === 'ports') { paintMidi(); return; }
  if (!S) return;
  if (e.type === 'on') keyDown(e.note, e.velocity, 'midi');
  else if (e.type === 'off') keyUp(e.note, 'midi');
  else if (e.type === 'pedal') { if (prefs.sound === 'piano') piano.pedal(e.down); }
  else if (e.type === 'reset') { piano.allOff(); for (const n of [...S.marks.keys()]) keyUp(n, 'midi'); }
});

// ---------- view ----------
const root = () => $('#practice');
const seg = (name, items, value) => `<div class="pr-seg" data-pr-seg="${name}">${items.map(([v, l]) => `<button class="${String(value) === String(v) ? 'on' : ''}" aria-pressed="${String(value) === String(v)}" data-v="${v}">${l}</button>`).join('')}</div>`;

function shell() {
  const el = root(), t = S.track;
  el.innerHTML = `<div class="np-bg"><canvas data-pr-bg></canvas></div>
    <div class="pr-top"><button class="iconbtn" data-pr="close" aria-label="닫기">${icon('down')}</button>
      <div class="pr-title"><b>${esc(t.title)}</b><span>${esc(t.artist)}</span></div>
      <button class="pr-midi" data-pr="midi"><i></i><span></span></button></div>
    <div class="pr-main"><div class="ins-wait"><div>코드를 분석하는 중…</div><div class="ins-bar"><div data-pr-prog></div></div></div></div>
    <div class="pr-note" role="status"></div>`;
  el.classList.add('open');
  artUrl(t.albumKey).then((u) => { const bg = $('[data-pr-bg]', el); if (u && bg) paintBackdrop(bg, u); });
  paintMidi();
}
function stage() {
  const an = S.an;
  $('.pr-main', root()).innerHTML = `
    <div class="pr-stage">
      <div class="pr-now"><div class="pr-state" data-pr-state aria-live="polite"></div>
        <div class="cc-name" data-pr-name></div>
        <div class="cc-desc" data-pr-desc></div>
        <div class="cc-notes" data-pr-notes></div></div>
      <div class="pr-next"><small>다음</small><b data-pr-next></b><span data-pr-next2></span></div>
    </div>
    <div class="pr-kb" data-pr-kb></div>
    <div class="pr-foot">
      <div class="progress"><span data-pr-cur>0:00</span><div class="bar" data-pr-bar><div class="track"><div class="fill" data-pr-fill></div></div></div><span data-pr-dur>${fmtTime(an.duration)}</span></div>
      <div class="pr-controls">
        <button class="iconbtn" data-pr="restart" title="처음부터" aria-label="처음부터">${icon('refresh')}</button>
        <button class="iconbtn" data-pr="back" title="이전 코드 (←)" aria-label="이전 코드">${icon('prev')}</button>
        <button class="playbtn" data-pr="toggle" aria-label="재생/일시정지">${icon('play')}</button>
        <button class="iconbtn" data-pr="skip" title="이 코드 건너뛰기 (→)" aria-label="이 코드 건너뛰기">${icon('next')}</button>
        <span class="pr-score" data-pr-score></span>
      </div>
      <div class="pr-opts" data-pr-opts></div>
    </div>`;
  paintOpts();
  buildKeyboard();
  paint();
}
function paintOpts() {
  const box = $('[data-pr-opts]', root());
  if (!box) return;
  const ext = prefs.sound !== 'piano';
  box.innerHTML = `<label>확인${seg('level', [['full', '코드 전체'], ['root', '근음만']], prefs.level)}</label>
    <label>속도${seg('rate', [[0.5, '50%'], [0.75, '75%'], [1, '100%']], prefs.rate)}</label>
    <label>건반 소리${seg('sound', [['piano', '내장 피아노'], ['external', 'Kontakt']], prefs.sound)}</label>
    <label>노래<input type="range" min="0" max="1" step="0.01" value="${prefs.song}" data-pr-vol="song" aria-label="노래 음량"></label>
    ${ext ? outSelect() : `<label>건반<input type="range" min="0" max="1" step="0.01" value="${prefs.keys}" data-pr-vol="keys" aria-label="건반 음량"></label>`}
    ${ext ? '<p>Sonare는 건반 소리를 내지 않아요. Kontakt를 따로 켜고 같은 피아노를 MIDI 입력으로 골라 주세요. Kontakt가 피아노를 못 잡으면 ‘신호 전달’에서 가상 MIDI 포트를 고르세요.</p>' : ''}`;
}
function outSelect() {
  const known = midi.outputs.some((o) => o.id === midi.outId);
  return `<label>신호 전달<select data-midi-out><option value="">안 함</option>${midi.outputs.map((o) => `<option value="${esc(o.id)}" ${o.id === midi.outId ? 'selected' : ''}>${esc(o.name)}</option>`).join('')}${midi.outId && !known ? '<option selected value="' + esc(midi.outId) + '">연결 안 됨</option>' : ''}</select></label>`;
}
function paintMidi() {
  const st = midiStatus();
  for (const b of $$('.pr-midi')) { b.classList.toggle('ok', st.ok); $('span', b).textContent = st.text; }
  const help = $('[data-midi-help]');
  if (help) help.textContent = midiHelp();
  if (S?.judge && prefs.sound !== 'piano') paintOpts();
}
export function midiHelp() {
  if (!midi.supported) return '이 브라우저는 MIDI를 지원하지 않아요. Windows나 Mac의 Chrome 또는 Edge에서 열면 피아노를 연결할 수 있어요. 여기서는 화면 건반을 눌러 연습할 수 있어요.';
  if (midi.state === 'denied') return '주소창 왼쪽의 사이트 설정에서 MIDI를 ‘허용’으로 바꾼 뒤 새로고침해 주세요.';
  if (midi.state === 'on' && !midi.inputs.length) return '피아노를 켜고 USB로 연결하면 자동으로 잡혀요. 블루투스 피아노는 먼저 컴퓨터의 블루투스(Mac은 ‘오디오 MIDI 설정’)에서 연결해 주세요.';
  if (midi.state === 'on') return '연결됐어요. 아래에서 곡을 골라 시작하세요.';
  return '처음 한 번 브라우저가 MIDI 사용을 물어보면 허용해 주세요.';
}

const isBlack = (m) => [1, 3, 6, 8, 10].includes(m % 12);
function buildKeyboard(full = false) {
  const box = $('[data-pr-kb]', root());
  if (!box) return;
  const W = box.clientWidth, H = box.clientHeight;
  S.full ||= full;
  [S.lo, S.hi] = S.full ? [21, 108] : W < 700 ? [48, 83] : [36, 84];
  let whites = 0;
  for (let m = S.lo; m <= S.hi; m++) if (!isBlack(m)) whites++;
  const w = W / whites, bw = w * 0.6, bh = H * 0.62;
  let i = 0;
  const a = [], b = [];
  for (let m = S.lo; m <= S.hi; m++) {
    const label = w >= 18 || !isBlack(m) ? esc(pretty(keyName(m % 12, S.an.key.flats))) : '';
    if (isBlack(m)) b.push(`<g class="k b" data-m="${m}"><rect x="${i * w - bw / 2}" y="0" width="${bw}" height="${bh}" rx="3"/><text x="${i * w}" y="${bh - 10}">${label}</text></g>`);
    else {
      a.push(`<g class="k w" data-m="${m}"><rect x="${i * w + 0.5}" y="0" width="${w - 1}" height="${H}" rx="4"/><text x="${(i + 0.5) * w}" y="${H - 12}">${label}</text>${m % 12 === 0 ? `<text class="oct" x="${(i + 0.5) * w}" y="${H - 12}">C${m / 12 - 1}</text>` : ''}</g>`);
      i++;
    }
  }
  box.innerHTML = `<svg class="keyboard" viewBox="0 0 ${W} ${H}" role="img" aria-label="피아노 건반">${a.join('')}${b.join('')}</svg>`;
  S.keys = new Map($$('.k', box).map((k) => [+k.dataset.m, k]));
  for (const n of S.marks.keys()) markKey(n);
  S.shown = null;
}
function markKey(n) {
  const k = S.keys?.get(n);
  if (!k) return;
  const v = S.marks.get(n);
  k.classList.toggle('right', v === 'right');
  k.classList.toggle('wrong', v === 'wrong');
  k.classList.toggle('free', v === 'free');
}

const chordLabel = (s) => (s ? pretty(s.chord.chord) : '');
function paint() {
  if (!S?.judge || !S.keys) return;
  const el = root(), j = S.judge, t = audio.currentTime;
  const playing = S.running && !S.done;
  const ask = S.waiting || j.isOpen(t);
  const cur = j.prev && t < j.prev.end ? j.prev : null;
  const step = ask ? j.step : cur || j.step;
  const passed = !!step && step === j.prev;
  const missing = ask ? j.missing() : [];

  // time: every frame; the rest only when something changed
  const d = audio.duration || S.an.duration;
  $('[data-pr-fill]', el).style.width = `${(t / d) * 100}%`;
  $('[data-pr-cur]', el).textContent = fmtTime(t);
  const sig = [j.index, ask, passed, S.waiting, playing, S.done, missing.join(), j.level, j.stats.wrong, j.stats.skipped, step?.start].join('|');
  if (sig === S.shown) return;
  S.shown = sig;

  const flats = S.an.key.flats;
  $('.pr-stage', el).className = `pr-stage ${S.waiting && playing ? 'wait' : ''} ${passed ? 'passed' : ''} ${S.done ? 'done' : ''}`;
  $('[data-pr-state]', el).textContent = !playing ? '일시정지' : S.waiting ? '노래가 기다리고 있어요' : passed ? '좋아요!' : ask ? '지금 누르세요' : '곧 나와요';
  $('[data-pr-name]', el).textContent = step ? chordLabel(step) : '끝까지 했어요';
  $('[data-pr-desc]', el).textContent = step ? chordTitle(step.chord, flats) : '';
  const need = j.need(step);
  $('[data-pr-notes]', el).innerHTML = step ? step.tones.map((pc) => {
    const done = passed || (ask && need.includes(pc) && !missing.includes(pc));
    return `<span class="${done ? 'done' : ''} ${need.includes(pc) ? '' : 'opt'}">${esc(pretty(keyName(pc, flats)))}</span>`;
  }).join('') : '';
  const ni = step ? S.steps.indexOf(step) + 1 : S.steps.length;
  $('[data-pr-next]', el).textContent = chordLabel(S.steps[ni]) || '—';
  $('[data-pr-next2]', el).textContent = S.steps.slice(ni + 1, ni + 4).map(chordLabel).join('  ');
  const st = j.stats;
  $('[data-pr-score]', el).textContent = `${Math.min(j.index, S.steps.length)} / ${S.steps.length} · 틀린 음 ${st.wrong}`;
  $('[data-pr="toggle"]', el).innerHTML = icon(playing ? 'pause' : 'play');

  const v = step ? voicing(step.chord) : { bass: [], hand: [] };
  const hand = j.level === 'root' ? [] : v.hand;
  for (const [m, k] of S.keys) {
    k.classList.toggle('on', hand.includes(m));
    k.classList.toggle('bass', v.bass.includes(m));
    k.classList.toggle('ghost', passed);
  }
}
function flash() {
  const n = $('.pr-now', root());
  n.classList.remove('hit'); void n.offsetWidth; n.classList.add('hit');
}
let noteTimer = 0;
function note(text) {
  const n = $('.pr-note', root());
  if (!n) return;
  n.textContent = text; n.classList.add('show');
  clearTimeout(noteTimer);
  noteTimer = setTimeout(() => n.classList.remove('show'), 5000);
}
function finish() {
  S.done = true; S.running = false; S.waiting = false; S.sounding = false;
  const st = S.judge.stats, total = st.clean + st.retried + st.skipped;
  paint();
  $('.pr-stage', root()).insertAdjacentHTML('beforeend', `<div class="pr-result"><div><b>${total ? Math.round((st.clean / total) * 100) : 0}%</b><span>한 번에 맞힌 코드</span></div>
    <div><b>${st.clean}</b><span>한 번에</span></div><div><b>${st.retried}</b><span>다시 눌러서</span></div><div><b>${st.skipped}</b><span>건너뜀</span></div>
    <button class="btn primary" data-pr="restart">${icon('refresh')}다시 연습</button></div>`);
}
audio.addEventListener('ended', () => { if (S?.judge) finish(); });
audio.addEventListener('error', () => { if (S?.judge && audio.getAttribute('src')) { setRunning(false); note('이 브라우저가 이 파일을 재생하지 못했어요.'); } });

// ---------- events ----------
const commands = {
  close: closePractice,
  toggle: () => setRunning(!S.running),
  restart: () => { restart(); setRunning(true); },
  back: stepBack,
  skip: skipStep,
};
export async function midiButton() {
  if (await connectMidi() && midi.inputs.length) return midiStatus().text;
  return midiHelp();
}
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-pr]');
  if (b?.dataset.pr === 'midi') { const text = await midiButton(); if (S) note(text); return; }
  if (b && S && (S.judge || b.dataset.pr === 'close')) { commands[b.dataset.pr]?.(); return; }
  const o = e.target.closest('[data-pr-seg] button');
  if (!o) return;
  const name = o.parentElement.dataset.prSeg;
  setPref(name, name === 'rate' ? +o.dataset.v : o.dataset.v);
  // the same choice can be on the page behind the practice screen too
  for (const x of $$('[data-pr-seg="' + name + '"] button')) {
    const on = x.dataset.v === o.dataset.v;
    x.classList.toggle('on', on);
    x.setAttribute('aria-pressed', on);
  }
  if (!S?.judge) return;
  if (name === 'rate') audio.playbackRate = prefs.rate;
  if (name === 'level') { S.judge.level = prefs.level; paint(); }
  if (name === 'sound') { piano.allOff(); paintOpts(); }
});
document.addEventListener('input', (e) => { const k = e.target.dataset?.prVol; if (k) { setPref(k, +e.target.value); applyVolumes(); } });
document.addEventListener('change', (e) => { if (e.target.matches?.('[data-midi-out]')) setMidiOut(e.target.value); });
document.addEventListener('pointerdown', (e) => {
  if (!S) return;
  const bar = e.target.closest('[data-pr-bar]');
  if (bar && S.judge) { const r = bar.getBoundingClientRect(); seekTo(((e.clientX - r.left) / r.width) * (audio.duration || S.an.duration)); return; }
  const k = e.target.closest('[data-pr-kb] .k');
  if (!k) return;
  e.preventDefault();
  if (ctx.state !== 'running') ctx.resume();
  const n = +k.dataset.m;
  S.pointers.set(e.pointerId, n);
  keyDown(n, 88, 'screen');
});
for (const type of ['pointerup', 'pointercancel']) document.addEventListener(type, (e) => {
  if (!S?.pointers.has(e.pointerId)) return;
  const n = S.pointers.get(e.pointerId);
  S.pointers.delete(e.pointerId);
  keyUp(n, 'screen');
});
// Runs before the app's own shortcuts while practice is open
addEventListener('keydown', (e) => {
  if (!S || e.metaKey || e.ctrlKey || e.altKey) return;
  const act = { ' ': 'toggle', ArrowLeft: 'back', ArrowRight: 'skip', Escape: 'close' }[e.key];
  const field = /INPUT|SELECT/.test(e.target.tagName) && e.key.startsWith('Arrow');
  e.stopImmediatePropagation();
  if (!act || field || (act !== 'close' && !S.judge)) return;
  e.preventDefault();
  commands[act]();
}, true);
document.addEventListener('visibilitychange', () => { if (document.hidden && S?.running) setRunning(false); });
addEventListener('resize', () => { if (S?.judge) { buildKeyboard(); paint(); } });
player.on((type) => { if (type === 'state' && player.playing && S?.running) setRunning(false); });

// ---------- library page ----------
export function practicePage() {
  const recent = [...new Set(player.history.map((h) => h.id))].map((id) => lib.tracks.get(id)).filter(Boolean);
  const rest = [...lib.tracks.values()].filter((t) => !recent.includes(t));
  const list = [...(player.current ? [player.current] : []), ...recent.filter((t) => t !== player.current), ...rest.filter((t) => t !== player.current)].slice(0, 12);
  const st = midiStatus();
  return { list, html: (rows) => `<div class="page"><div class="page-head"><h1 class="page-title">피아노 연습</h1></div>
    <p class="muted pr-intro">노래가 코드마다 멈춰 기다려요. 피아노로 맞는 코드를 누르면 이어서 진행돼요.</p>
    <div class="set-group"><div class="set-row"><div class="sr-text"><div class="sr-title">MIDI 피아노</div><div class="sr-desc" data-midi-help>${esc(midiHelp())}</div></div><button class="pr-midi light ${st.ok ? 'ok' : ''}" data-pr="midi"><i></i><span>${esc(st.text)}</span></button></div>
      <div class="set-row"><div class="sr-text"><div class="sr-title">건반 소리</div><div class="sr-desc">내장 그랜드 피아노로 듣거나, Sonare 소리를 끄고 Kontakt를 함께 켜서 쓸 수 있어요.</div></div>${seg('sound', [['piano', '내장 피아노'], ['external', 'Kontakt']], prefs.sound)}</div></div>
    <div class="section-title">곡 고르기</div>
    ${list.length ? `${rows}<p class="faint pr-credit">다른 곡은 트랙의 ··· 메뉴에서 ‘피아노 연습’을 누르세요.</p>` : '<p class="muted">먼저 음악을 가져와 주세요.</p>'}
    <p class="faint pr-credit">피아노 소리: <a class="link" href="https://github.com/sfzinstruments/SalamanderGrandPiano" target="_blank" rel="noopener">Salamander Grand Piano V3</a>, Alexander Holm, <a class="link" href="https://creativecommons.org/licenses/by/3.0/" target="_blank" rel="noopener">CC BY 3.0</a> (길이와 음량을 다듬음)</p></div>` };
}
