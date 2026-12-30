// Piano practice: the song stops at each chord until the right keys are pressed on a MIDI piano.
import { icon } from './icons.js';
import { lib, getTrackFile, artUrl } from './library.js';
import { paintBackdrop } from './viz.js';
import { player, pause as pausePlayer } from './player.js';
import { analyzeTrack } from './analysis.js';
import { openChordEditor } from './chord-edit.js';
import { newSession, countChord, saveSession, hardChords, score, summary } from './practice-log.js';
import { pretty, chordTitle, keyName, voicing } from './insights.js';
import { midi, connectMidi, midiStatus, setMidiOut, send } from './midi.js';
import { createPiano } from './piano.js';
import { chordSteps, sectionFrom, Judge } from './practice-core.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtTime = (s) => { s = Math.max(0, Math.floor(s || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const STOP_EARLY = 0.06; // stop just before the change so the next chord isn't given away
const FADE = 0.03;
const RAMP_FROM = 0.5, RAMP_STEP = 0.1; // repeating a section: slow start, faster after each clean pass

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
  const s = (S = { track, running: false, waiting: false, sounding: false, marks: new Map(), pointers: new Map(), shown: null, lo: 0, hi: 0, done: false, loop: null, ramp: false, rate: prefs.rate, vt: 0, session: newSession(id) });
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
    s.judge.onStep = (step, how) => {
      countChord(s.session, step.chord.chord, how);
      if (how !== 'clean' && s.loop) s.loop.clean = false;
    };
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
  saveSession(s.session);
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
  dispatchEvent(new Event('sonare:practice-closed'));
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
function restart() {
  saveSession(S.session);
  S.session = newSession(S.track.id);
  S.judge.reset(0);
  S.done = false; S.waiting = false;
  if (S.loop) { S.loop.laps = 0; S.loop.clean = true; S.judge.goto(S.loop.a); }
  audio.currentTime = S.loop ? S.steps[S.loop.a].start : 0;
  $('.pr-result', root())?.remove();
}
function seekTo(time) {
  if (S.loop && (time < S.steps[S.loop.a].start || time >= S.steps[S.loop.b].end)) time = S.steps[S.loop.a].start;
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
  const i = Math.max(S.loop ? S.loop.a : 0, j.index - (S.waiting || j.isOpen(audio.currentTime) ? 1 : 2));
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

// ---------- repeating a section ----------
function toggleLoop() {
  if (!S.steps.length) return;
  if (S.done) restart();
  const j = S.judge;
  if (S.loop) { S.loop = null; j.last = Infinity; S.ramp = false; setRate(prefs.rate); }
  else {
    const from = S.waiting || j.isOpen(audio.currentTime) ? j.index : j.index - 1;
    const { a, b } = sectionFrom(S.steps, from, (4 * (S.an.meter || 4) * 60) / (S.an.tempo || 120));
    setLoop(a, b);
    note('이 구간을 반복해요. 아래에서 시작과 끝을 옮길 수 있어요.');
  }
  paintLoop();
  paint();
}
function setLoop(a, b) {
  const n = S.steps.length - 1;
  a = Math.max(0, Math.min(a, n)); b = Math.max(a, Math.min(b, n));
  if (S.loop?.a === a && S.loop.b === b) return;
  S.loop = { a, b, laps: 0, clean: true };
  S.judge.last = b;
  if (S.judge.index < a || S.judge.index > b) toLoopStart();
  paintLoop();
  paint();
}
function toLoopStart() {
  S.judge.goto(S.loop.a);
  audio.currentTime = Math.max(0, S.steps[S.loop.a].start - STOP_EARLY / 2);
  S.waiting = S.running;
  soundSong(false);
}
function lap() {
  const l = S.loop;
  l.laps++;
  if (S.ramp && l.clean && S.rate < 1) {
    setRate(Math.min(1, Math.round((S.rate + RAMP_STEP) * 100) / 100));
    note(`한 번에 다 맞혔어요. 속도를 ${Math.round(S.rate * 100)}%로 올려요.`);
  }
  l.clean = true;
  toLoopStart();
  paintLoop();
}
function toggleRamp() {
  S.ramp = !S.ramp;
  if (S.loop) S.loop.clean = S.judge.index === S.loop.a; // a pass already under way doesn't count
  setRate(S.ramp ? RAMP_FROM : prefs.rate);
  paintLoop();
}
function setRate(rate) { S.rate = rate; audio.playbackRate = rate; paintOpts(); }

// ---------- correcting a chord ----------
function editChord() {
  const step = S.shownStep;
  if (!step) return;
  const s = S, resume = S.running;
  setRunning(false);
  openChordEditor(S.track, step.start, (an) => {
    if (S !== s) return;
    replaceAnalysis(an);
    if (resume) setRunning(true);
  });
}
function replaceAnalysis(an) {
  const old = S.steps, j = S.judge;
  S.an = an;
  S.steps = j.steps = chordSteps(an.chords);
  const at = (i) => { const k = S.steps.findIndex((x) => x.start >= (old[i]?.start ?? Infinity) - 0.01); return k < 0 ? S.steps.length : k; };
  j.goto(at(j.index));
  if (S.loop && S.steps.length) {
    const a = Math.min(at(S.loop.a), S.steps.length - 1);
    let b = at(S.loop.b);
    if (S.steps[b]?.start !== old[S.loop.b].start) b--; // the last chord was removed
    Object.assign(S.loop, { a, b: Math.max(a, b) });
    j.last = S.loop.b;
  } else { S.loop = null; j.last = Infinity; }
  S.waiting = false;
  S.shown = null;
  buildLane(); paintLoop(); paint();
}

let lastTick = 0;
function tick(now) {
  if (!S) return;
  raf = requestAnimationFrame(tick);
  const dt = Math.max(0, Math.min(0.25, (now - lastTick) / 1000));
  lastTick = now;
  if (S.running) S.session.sec += dt;
  if (S.running && S.loop && !S.waiting && S.judge.index > S.loop.b && audio.currentTime >= loopEnd()) lap();
  const j = S.judge, t = audio.currentTime;
  moveLane(t, dt);
  if (S.running && !S.waiting && j.step && t >= j.step.start - STOP_EARLY) {
    S.waiting = true;
    soundSong(false);
  }
  paint();
}

const loopEnd = () => Math.min(S.steps[S.loop.b].end, dur() - 0.1) - STOP_EARLY;
const dur = () => audio.duration || S.an.duration;

// ---------- keys ----------
function keyDown(n, velocity, source) {
  if (!S) return;
  // External sound: a MIDI piano drives Kontakt itself; screen keys reach it only through a chosen port
  if (prefs.sound === 'piano') piano.on(n, velocity);
  else if (source === 'screen') { if (!(midi.outId && send([0x90, n, velocity]))) piano.on(n, velocity); }
  if (!S.judge) return;
  if (n < S.lo || n > S.hi) buildKeyboard(true);
  // the first chord of a repeated section may come a little early, like any other chord
  if (S.running && S.loop && !S.waiting && S.judge.index > S.loop.b) {
    const last = S.steps[S.loop.b];
    if (audio.currentTime >= last.end - Math.min(0.6, (last.end - last.start) / 2) && S.steps[S.loop.a].tones.includes(n % 12) && !last.tones.includes(n % 12)) lap();
  }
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
        <div class="cc-notes" data-pr-notes></div>
        <button class="pr-edit" data-pr="edit">${icon('edit')}코드가 틀렸나요?</button></div>
      <div class="pr-lane" aria-hidden="true"><div class="pr-lane-in" data-pr-lane></div></div>
    </div>
    <div class="pr-kb" data-pr-kb></div>
    <div class="pr-foot">
      <div class="progress"><span data-pr-cur>0:00</span><div class="bar" data-pr-bar><div class="track"><div class="fill" data-pr-fill></div></div><div class="pr-range" data-pr-range hidden><i data-pr-handle="a"></i><i data-pr-handle="b"></i></div></div><span data-pr-dur>${fmtTime(an.duration)}</span></div>
      <div class="pr-controls">
        <button class="iconbtn" data-pr="restart" title="처음부터" aria-label="처음부터">${icon('refresh')}</button>
        <button class="iconbtn" data-pr="back" title="이전 코드 (←)" aria-label="이전 코드">${icon('prev')}</button>
        <button class="playbtn" data-pr="toggle" aria-label="재생/일시정지">${icon('play')}</button>
        <button class="iconbtn" data-pr="skip" title="이 코드 건너뛰기 (→)" aria-label="이 코드 건너뛰기">${icon('next')}</button>
        <button class="iconbtn" data-pr="loop" title="구간 반복 (L)" aria-label="구간 반복" aria-pressed="false">${icon('repeat')}</button>
        <span class="pr-score" data-pr-score></span>
      </div>
      <div class="pr-loop" data-pr-loop hidden></div>
      <div class="pr-opts" data-pr-opts></div>
    </div>`;
  paintOpts();
  buildLane();
  buildKeyboard();
  paint();
}
function buildLane() {
  const box = $('[data-pr-lane]', root());
  const lens = S.steps.map((s) => s.end - s.start).sort((a, b) => a - b);
  S.pxs = Math.max(56, Math.min(200, 150 / (lens[lens.length >> 1] || 2))); // a typical chord is about 150 px wide
  box.innerHTML = S.steps.map((s, i) => `<button tabindex="-1" data-lane="${i}" style="left:${(s.start * S.pxs).toFixed(1)}px;width:${Math.max(8, (s.end - s.start) * S.pxs - 5).toFixed(1)}px"><b>${esc(chordLabel(s))}</b></button>`).join('');
  S.lane = box;
  S.blocks = [...box.children];
}
// The media clock moves in small jumps, so glide between its readings; only a transform changes per frame
function moveLane(t, dt) {
  const want = S.sounding ? S.vt + dt * S.rate : S.vt;
  S.vt = Math.abs(t - want) > 0.2 ? t : want + (t - want) * Math.min(1, dt * 8);
  if (S.vt === S.vtShown) return;
  S.vtShown = S.vt;
  S.lane.style.transform = `translate3d(${(-S.vt * S.pxs).toFixed(2)}px,0,0)`;
}
function paintLoop() {
  const box = $('[data-pr-loop]', root()), l = S.loop;
  const btn = $('[data-pr="loop"]', root());
  btn.classList.toggle('on', !!l);
  btn.setAttribute('aria-pressed', !!l);
  box.hidden = !l;
  const range = $('[data-pr-range]', root());
  range.hidden = !l;
  S.blocks.forEach((b, i) => b.classList.toggle('out', !!l && (i < l.a || i > l.b)));
  if (!l) return;
  const from = S.steps[l.a], to = S.steps[l.b];
  range.style.left = `${(from.start / dur()) * 100}%`;
  range.style.width = `${((to.end - from.start) / dur()) * 100}%`;
  const focused = box.contains(document.activeElement) && document.activeElement.dataset.pr;
  const step = (k, name, s) => `<span class="pr-step">${name}<button data-pr="${k}-" aria-label="${name}을 앞으로">${icon('back')}</button><b>${esc(chordLabel(s))}</b><button data-pr="${k}+" aria-label="${name}을 뒤로">${icon('forward')}</button></span>`;
  box.innerHTML = `${step('a', '시작', from)}${step('b', '끝', to)}<span class="pr-laps">${fmtTime(from.start)}–${fmtTime(to.end)} · 코드 ${l.b - l.a + 1}개 · ${l.laps + 1}번째</span>
    <button class="pr-ramp ${S.ramp ? 'on' : ''}" data-pr="ramp" aria-pressed="${S.ramp}" title="50%에서 시작해, 한 번에 다 맞힐 때마다 10%씩 빨라져요">점점 빠르게</button>`;
  if (focused) $(`[data-pr="${focused}"]`, box)?.focus();
}
function paintOpts() {
  const box = $('[data-pr-opts]', root());
  if (!box) return;
  const ext = prefs.sound !== 'piano';
  box.innerHTML = `<label>확인${seg('level', [['full', '코드 전체'], ['root', '근음만']], prefs.level)}</label>
    <label>속도${seg('rate', [[0.5, '50%'], [0.75, '75%'], [1, '100%']], S.rate)}${[0.5, 0.75, 1].includes(S.rate) ? '' : `<b>${Math.round(S.rate * 100)}%</b>`}</label>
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

function chordLabel(s) { return s ? pretty(s.chord.chord) : ''; }
function paint() {
  if (!S?.judge || !S.keys) return;
  const el = root(), j = S.judge, t = audio.currentTime;
  const playing = S.running && !S.done;
  const ask = S.waiting || j.isOpen(t);
  const cur = j.prev && t < j.prev.end ? j.prev : null;
  const step = ask ? j.step : cur || j.step || (S.loop ? j.prev : null);
  const passed = !!step && step === j.prev;
  const missing = ask ? j.missing() : [];

  // time: every frame; the rest only when something changed
  S.fill ||= $('[data-pr-fill]', el);
  S.fill.style.transform = `scaleX(${Math.min(1, t / dur()).toFixed(4)})`;
  const clock = fmtTime(t);
  if (clock !== S.clock) $('[data-pr-cur]', el).textContent = S.clock = clock;
  const sig = [j.index, ask, passed, S.waiting, playing, S.done, missing.join(), j.level, j.stats.wrong, j.stats.skipped, step?.start, S.loop?.laps].join('|');
  if (sig === S.shown) return;
  S.shown = sig;
  S.shownStep = step;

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
  const at = step ? S.steps.indexOf(step) : S.steps.length;
  S.blocks.forEach((b, i) => { b.classList.toggle('now', i === at); b.classList.toggle('past', i < at); });
  $('.pr-edit', el).hidden = !step;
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
  const hard = hardChords([S.session], { limit: 4 });
  saveSession(S.session);
  paint();
  $('.pr-stage', root()).insertAdjacentHTML('beforeend', `<div class="pr-result"><div><b>${total ? Math.round((st.clean / total) * 100) : 0}%</b><span>한 번에 맞힌 코드</span></div>
    <div><b>${st.clean}</b><span>한 번에</span></div><div><b>${st.retried}</b><span>다시 눌러서</span></div><div><b>${st.skipped}</b><span>건너뜀</span></div>
    ${hard.length ? `<p>어려웠던 코드 ${hard.map((h) => `<em>${esc(pretty(h.name))}</em>`).join('')}</p>` : ''}
    <button class="btn primary" data-pr="restart">${icon('refresh')}다시 연습</button></div>`);
}
audio.addEventListener('ended', () => { if (S?.judge) { if (S.loop) lap(); else finish(); } });
audio.addEventListener('error', () => { if (S?.judge && audio.getAttribute('src')) { setRunning(false); note('이 브라우저가 이 파일을 재생하지 못했어요.'); } });

// ---------- events ----------
const commands = {
  close: closePractice,
  toggle: () => setRunning(!S.running),
  restart: () => { restart(); setRunning(true); },
  back: stepBack,
  skip: skipStep,
  edit: editChord,
  loop: toggleLoop,
  ramp: toggleRamp,
  'a-': () => setLoop(S.loop.a - 1, S.loop.b),
  'a+': () => setLoop(Math.min(S.loop.a + 1, S.loop.b), S.loop.b),
  'b-': () => setLoop(S.loop.a, S.loop.b - 1),
  'b+': () => setLoop(S.loop.a, S.loop.b + 1),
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
  if (name === 'rate') { setRate(prefs.rate); return; }
  if (name === 'level') { S.judge.level = prefs.level; paint(); }
  if (name === 'sound') { piano.allOff(); paintOpts(); }
});
document.addEventListener('input', (e) => { const k = e.target.dataset?.prVol; if (k) { setPref(k, +e.target.value); applyVolumes(); } });
document.addEventListener('change', (e) => { if (e.target.matches?.('[data-midi-out]')) setMidiOut(e.target.value); });
document.addEventListener('pointerdown', (e) => {
  if (!S) return;
  const handle = e.target.closest('[data-pr-handle]');
  if (handle && S.loop) { dragHandle(handle, e); return; }
  const block = e.target.closest('[data-lane]');
  if (block && S.judge) { seekTo(S.steps[+block.dataset.lane].start); return; }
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
function dragHandle(handle, e) {
  e.preventDefault();
  const r = $('[data-pr-bar]', root()).getBoundingClientRect(), end = handle.dataset.prHandle;
  const nearest = (x, edge) => { let best = 0; S.steps.forEach((s, i) => { if (Math.abs(s[edge] - x) < Math.abs(S.steps[best][edge] - x)) best = i; }); return best; };
  handle.setPointerCapture(e.pointerId);
  handle.onpointermove = (ev) => {
    if (!S?.loop) return;
    const x = ((ev.clientX - r.left) / r.width) * dur();
    if (end === 'a') setLoop(Math.min(nearest(x, 'start'), S.loop.b), S.loop.b); else setLoop(S.loop.a, nearest(x, 'end'));
  };
  handle.onpointerup = handle.onpointercancel = () => { handle.onpointermove = null; };
}
for (const type of ['pointerup', 'pointercancel']) document.addEventListener(type, (e) => {
  if (!S?.pointers.has(e.pointerId)) return;
  const n = S.pointers.get(e.pointerId);
  S.pointers.delete(e.pointerId);
  keyUp(n, 'screen');
});
// Runs before the app's own shortcuts while practice is open
addEventListener('keydown', (e) => {
  if (!S || e.metaKey || e.ctrlKey || e.altKey) return;
  if ($('#modal.open')) { // the chord editor is on top
    e.stopImmediatePropagation();
    if (e.key === 'Escape') { e.preventDefault(); $('#modal [data-x]')?.click(); }
    return;
  }
  const act = { ' ': 'toggle', ArrowLeft: 'back', ArrowRight: 'skip', Escape: 'close', l: 'loop', L: 'loop' }[e.key];
  const field = /INPUT|SELECT/.test(e.target.tagName) && e.key.startsWith('Arrow');
  e.stopImmediatePropagation();
  if (!act || field || (act !== 'close' && !S.judge)) return;
  e.preventDefault();
  commands[act]();
}, true);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden || !S) return;
  if (S.running) setRunning(false);
  saveSession(S.session);
});
addEventListener('resize', () => { if (S?.judge && S.keys) { buildKeyboard(); paint(); } });
player.on((type) => { if (type === 'state' && player.playing && S?.running) setRunning(false); });

// ---------- library page ----------
const minutes = (sec) => (sec < 60 ? '1분 미만' : sec < 3600 ? `${Math.round(sec / 60)}분` : `${Math.floor(sec / 3600)}시간 ${Math.round((sec % 3600) / 60)}분`);
function logHtml(ago) {
  const sum = summary();
  const recent = sum.recent.map((s) => ({ s, t: lib.tracks.get(s.id) })).filter((x) => x.t).slice(0, 5);
  if (!recent.length) return '';
  return `<div class="section-title">연습 기록</div><div class="set-group">
    <div class="set-row"><div class="sr-text"><div class="sr-title">이번 주</div></div><span>${sum.weekDays ? `${sum.weekDays}일 · ${minutes(sum.weekSec)}` : '아직 없어요'}</span></div>
    ${sum.hard.length ? `<div class="set-row"><div class="sr-text"><div class="sr-title">자주 틀리는 코드</div><div class="sr-desc">세 번 이상 만난 코드 중에서 한 번에 못 맞힌 비율이 높은 순서예요.</div></div><div class="hard-chords">${sum.hard.map((h) => `<span><b>${esc(pretty(h.name))}</b>${Math.round((h.miss / h.n) * 100)}%</span>`).join('')}</div></div>` : ''}
    ${recent.map(({ s, t }) => `<div class="set-row"><div class="sr-text"><div class="sr-title">${esc(t.title)}</div><div class="sr-desc">${ago(s.at)} · ${minutes(s.sec)} · 한 번에 맞힌 코드 ${score(s)}%</div></div><button class="btn" data-act="practice" data-id="${esc(t.id)}">다시 연습</button></div>`).join('')}</div>`;
}
export function practicePage(ago) {
  const recent = [...new Set(player.history.map((h) => h.id))].map((id) => lib.tracks.get(id)).filter((t) => t && !t.yt);
  const rest = [...lib.tracks.values()].filter((t) => !t.yt && !recent.includes(t));
  const list = [...(player.current && !player.current.yt ? [player.current] : []), ...recent.filter((t) => t !== player.current), ...rest.filter((t) => t !== player.current)].slice(0, 12);
  const st = midiStatus();
  return { list, html: (rows) => `<div class="page"><div class="page-head"><h1 class="page-title">피아노 연습</h1></div>
    <p class="muted pr-intro">노래가 코드마다 멈춰 기다려요. 피아노로 맞는 코드를 누르면 이어서 진행돼요.</p>
    <div class="set-group"><div class="set-row"><div class="sr-text"><div class="sr-title">MIDI 피아노</div><div class="sr-desc" data-midi-help>${esc(midiHelp())}</div></div><button class="pr-midi light ${st.ok ? 'ok' : ''}" data-pr="midi"><i></i><span>${esc(st.text)}</span></button></div>
      <div class="set-row"><div class="sr-text"><div class="sr-title">건반 소리</div><div class="sr-desc">내장 그랜드 피아노로 듣거나, Sonare 소리를 끄고 Kontakt를 함께 켜서 쓸 수 있어요.</div></div>${seg('sound', [['piano', '내장 피아노'], ['external', 'Kontakt']], prefs.sound)}</div></div>
    ${logHtml(ago)}
    <div class="section-title">곡 고르기</div>
    ${list.length ? `${rows}<p class="faint pr-credit">다른 곡은 트랙의 ··· 메뉴에서 ‘피아노 연습’을 누르세요.</p>` : '<p class="muted">먼저 음악을 가져와 주세요.</p>'}
    <p class="faint pr-credit">피아노 소리: <a class="link" href="https://github.com/sfzinstruments/SalamanderGrandPiano" target="_blank" rel="noopener">Salamander Grand Piano V3</a>, Alexander Holm, <a class="link" href="https://creativecommons.org/licenses/by/3.0/" target="_blank" rel="noopener">CC BY 3.0</a> (길이와 음량을 다듬음)</p></div>` };
}
