// Per-track music panels: synced lyrics, chord progression, analysis (key, tempo, sound make-up, credits).
import { getLyrics, lineIndexAt, clearLyrics, lyricsSettings } from './lyrics.js';
import { analyzeTrack, cachedAnalysis, loadAnalysis, clearAnalysis } from './analysis.js';
import { getTrackFile } from './library.js';
import { readTags } from './tags.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtTime = (s) => { s = Math.max(0, Math.floor(s || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const pct = (v) => `${Math.round(v * 100)}%`;

export const TABS = [
  { id: 'info', label: '정보' },
  { id: 'lyrics', label: '가사' },
  { id: 'chords', label: '코드' },
  { id: 'analysis', label: '분석' },
];

// ---------- lyrics ----------
async function renderLyrics(el, t, ctx) {
  el.innerHTML = '<div class="ins-wait">가사를 찾는 중…</div>';
  const ly = await getLyrics(t);
  if (ctx.stale()) return;
  if (ly.none) {
    el.innerHTML = `<div class="ins-empty"><b>가사를 찾지 못했어요</b>
      <p>파일에 들어 있는 가사, 같은 폴더의 <span class="kbd">곡이름.lrc</span> 파일${lyricsSettings.online ? ', 온라인 가사 데이터베이스(LRCLIB)' : ''} 순서로 찾아요.${lyricsSettings.online ? '' : ' 설정에서 온라인 가사 검색을 켜면 더 많이 찾을 수 있어요.'}</p>
      <button class="btn ghost" data-ins="relyrics">${'다시 찾기'}</button></div>`;
    return;
  }
  el.innerHTML = `<div class="lyrics ${ly.synced ? 'synced' : 'plain'}">${ly.lines.map((l, i) =>
    `<p data-li="${i}" ${l.t != null ? `data-t="${l.t}"` : ''} class="${l.text ? '' : 'gap'}"><span>${l.text ? esc(l.text) : '♪'}</span></p>`).join('')}
    <div class="ins-src">출처: ${esc(ly.source || '')}${ly.synced ? ' · 실시간 동기화' : ' · 시간 정보 없음'}</div></div>`;
  el._lyrics = ly;
  el._li = -2;
  if (ctx.live) updateLive(el, 'lyrics', ctx.time());
}

// ---------- chords ----------
function barsFrom(an) {
  const meter = an.meter || 4;
  const beats = an.beats.length > 4 ? an.beats : [];
  const bars = [];
  for (let i = 0; i < beats.length; i += meter) {
    const start = beats[i], end = beats[i + meter] ?? an.duration;
    const chords = [];
    for (let b = i; b < Math.min(beats.length, i + meter); b++) {
      const c = chordAt(an, beats[b] + 0.05);
      if (c && (!chords.length || chords[chords.length - 1] !== c.chord)) chords.push(c.chord);
    }
    bars.push({ start, end, chords });
  }
  return bars;
}
export function chordAt(an, time) {
  const cs = an.chords;
  let lo = 0, hi = cs.length - 1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (time < cs[m].start) hi = m - 1; else if (time >= cs[m].end) lo = m + 1; else return cs[m];
  }
  return null;
}
export const pretty = (c) => String(c ?? '').replace(/#/g, '♯').replace(/([A-G])b/g, '$1♭');
const chordLabel = (c) => (c === 'N' ? '–' : esc(pretty(c)));

async function ensureAnalysis(el, t, ctx) {
  let an = cachedAnalysis(t.id) || (await loadAnalysis(t.id));
  if (ctx.stale()) return null;
  if (an) return an;
  el.innerHTML = `<div class="ins-wait"><div>곡을 분석하는 중… <span data-prog>0%</span></div><div class="ins-bar"><div data-progbar></div></div>
    <p class="faint">키, 템포, 코드 진행, 사운드 구성을 이 기기 안에서 계산합니다. 파일은 밖으로 나가지 않아요.</p></div>`;
  try {
    an = await analyzeTrack(t, (p) => {
      if (ctx.stale()) return;
      const a = el.querySelector('[data-prog]'), b = el.querySelector('[data-progbar]');
      if (a) a.textContent = pct(p);
      if (b) b.style.width = pct(p);
    });
  } catch (e) {
    if (!ctx.stale()) el.innerHTML = `<div class="ins-empty"><b>분석하지 못했어요</b><p>${esc(e.message || e)}</p><button class="btn ghost" data-ins="reanalyze">다시 시도</button></div>`;
    return null;
  }
  return ctx.stale() ? null : an;
}

const QUALITY_KO = { '': '메이저', m: '마이너', 7: '도미넌트 세븐스', maj7: '메이저 세븐스', m7: '마이너 세븐스', dim: '디미니시', sus4: '서스 포' };
const INTERVALS = { '': [0, 4, 7], m: [0, 3, 7], 7: [0, 4, 7, 10], maj7: [0, 4, 7, 11], m7: [0, 3, 7, 10], dim: [0, 3, 6], sus4: [0, 5, 7] };
const SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
function harmonicFunction(roman) {
  const r = roman.replace(/^[♭♯]/, '').replace(/[^IViv]/g, '').toUpperCase();
  if (/^[♭♯]/.test(roman)) return '차용·경과 화음';
  return { I: '토닉 · 으뜸화음', IV: '서브도미넌트 · 버금딸림화음', II: '서브도미넌트 계열', V: '도미넌트 · 딸림화음', VII: '도미넌트 계열', VI: '토닉 대리', III: '토닉 대리' }[r] || '';
}
// Voicing on a 3-octave keyboard (C3–B5): bass root in octave 3, chord in octave 4
const KB_LO = 48, KB_HI = 83;
function voicing(c) {
  if (!c || c.root < 0) return { bass: [], hand: [] };
  const iv = INTERVALS[c.q] || INTERVALS[''];
  const base = 60 + c.root;
  return { bass: [48 + c.root], hand: iv.map((x) => base + x) };
}
function keyboardSvg(flats) {
  const names = flats ? FLAT : SHARP;
  const W = 24, H = 128, BW = 15, BH = 80;
  const whites = [], blacks = [];
  let wi = 0;
  for (let m = KB_LO; m <= KB_HI; m++) {
    const pc = m % 12;
    const black = [1, 3, 6, 8, 10].includes(pc);
    const label = names[pc].replace('#', '♯').replace(/^([A-G])b$/, '$1♭');
    if (black) blacks.push(`<g class="k b" data-m="${m}"><rect x="${wi * W - BW / 2}" y="0" width="${BW}" height="${BH}" rx="2.5"/><text x="${wi * W}" y="${BH - 9}">${label}</text></g>`);
    else { whites.push(`<g class="k w" data-m="${m}"><rect x="${wi * W + 0.5}" y="0" width="${W - 1}" height="${H}" rx="3"/><text x="${wi * W + W / 2}" y="${H - 11}">${label}</text>${pc === 0 ? `<text class="oct" x="${wi * W + W / 2}" y="${H - 28}">C${Math.floor(m / 12) - 1}</text>` : ''}</g>`); wi++; }
  }
  return `<svg class="keyboard" viewBox="0 0 ${wi * W} ${H}" preserveAspectRatio="none" role="img" aria-label="피아노 건반">${whites.join('')}${blacks.join('')}</svg>`;
}
function showChord(el, c, an) {
  const flats = an.key.flats;
  const names = flats ? FLAT : SHARP;
  const card = el.querySelector('[data-ccard]');
  if (!card) return;
  const has = c && c.chord !== 'N' && c.root >= 0;
  const notes = has ? (INTERVALS[c.q] || INTERVALS['']).map((x) => names[(c.root + x) % 12]) : [];
  card.classList.remove('swap'); void card.offsetWidth; card.classList.add('swap');
  card.querySelector('[data-cname]').textContent = has ? pretty(c.chord) : '—';
  card.querySelector('[data-cdesc]').textContent = has ? `${pretty(names[c.root])} ${QUALITY_KO[c.q] ?? ''}` : '코드 없음 (쉬는 구간)';
  card.querySelector('[data-cnotes]').innerHTML = notes.map((n, i) => `<span class="${i === 0 ? 'root' : ''}">${esc(pretty(n))}</span>`).join('');
  card.querySelector('[data-cfunc]').innerHTML = has && c.roman ? `<b>${esc(c.roman)}</b>${esc(harmonicFunction(c.roman))}` : '';
  const v = voicing(has ? c : null);
  el.querySelectorAll('.keyboard .k').forEach((k) => {
    const m = +k.dataset.m;
    k.classList.toggle('on', v.hand.includes(m));
    k.classList.toggle('bass', v.bass.includes(m));
  });
}

async function renderChords(el, t, ctx) {
  const an = await ensureAnalysis(el, t, ctx);
  if (!an) return;
  const bars = barsFrom(an);
  const flow = an.chords.filter((c) => c.chord !== 'N');
  el._an = an; el._bars = bars; el._bi = -2; el._ci = null; el._flow = flow;
  el.innerHTML = `<div class="chords">
    <div class="chord-meta"><span><b>${esc(pretty(an.key.name))}</b></span><span><b>${Math.round(an.tempo)}</b> BPM</span><span><b>${an.meter}/4</b></span>
      ${an.progression ? `<span class="prog">반복 진행 <b>${esc(pretty(an.progression))}</b></span>` : ''}</div>
    <div class="chord-stage">
      <div class="chord-card" data-ccard>
        <div class="cc-name" data-cname>—</div>
        <div class="cc-side"><div class="cc-desc" data-cdesc></div>
        <div class="cc-notes" data-cnotes></div>
        <div class="cc-func" data-cfunc></div></div>
      </div>
      <div class="kb-wrap">${keyboardSvg(an.key.flats)}<div class="kb-legend"><span><i class="lg-bass"></i>왼손 베이스</span><span><i class="lg-hand"></i>오른손 코드</span></div></div>
    </div>
    <div class="chord-flow${ctx.live ? "" : " static"}" data-flow>${flow.map((c, i) => `<button class="fchip" data-fi="${i}" ${ctx.live ? `data-seekto="${c.start}"` : ''} style="--w:${Math.max(64, Math.min(200, (c.end - c.start) * 26))}px"><b>${esc(pretty(c.chord))}</b><small>${esc(c.roman)}</small><i></i></button>`).join('')}</div>
    <details class="chord-sheet-wrap"><summary>전체 코드표 · ${bars.length || flow.length}${bars.length ? '마디' : '개'}</summary>
    ${bars.length ? `<div class="chord-sheet" style="--meter:${an.meter}">${bars.map((b, i) => `<button class="bar-cell" data-bar="${i}" ${ctx.live ? `data-seekto="${b.start}"` : ''}><span class="bar-no">${i + 1}</span>${b.chords.map(chordLabel).join(' ') || '–'}</button>`).join('')}</div>` : ''}
    </details>
    <div class="ins-src">자동 분석 결과라 실제 악보와 다를 수 있어요 · <button class="linkbtn" data-ins="reanalyze">다시 분석</button></div></div>`;
  if (!ctx.live) {
    // static view: tap a chord to see it on the keyboard
    showChord(el, flow[0], an);
    el.querySelector('[data-fi="0"]')?.classList.add('on');
    el.querySelector('[data-flow]').addEventListener('click', (e) => {
      const b = e.target.closest('[data-fi]');
      if (!b) return;
      el.querySelectorAll('.fchip.on').forEach((x) => x.classList.remove('on'));
      b.classList.add('on');
      showChord(el, flow[+b.dataset.fi], an);
    });
  } else updateLive(el, 'chords', ctx.time());
}

// ---------- analysis ----------
const credMem = new Map();
async function getCredits(t) {
  if (credMem.has(t.id)) return credMem.get(t.id);
  let list = [];
  try { const m = await readTags(await getTrackFile(t), t.path); list = m.credits || []; } catch { /* ignore */ }
  if (t.composer) list.unshift({ role: '작곡', name: t.composer });
  credMem.set(t.id, list);
  return list;
}
function level(v, lo, hi) { return v < lo ? '적음' : v < hi ? '보통' : '많음'; }

async function renderAnalysis(el, t, ctx) {
  const an = await ensureAnalysis(el, t, ctx);
  if (!an) return;
  const credits = await getCredits(t);
  if (ctx.stale()) return;
  const c = an.composition;
  const comp = [
    { k: '드럼·타악기', v: c.percussion, l: level(c.percussion, 0.12, 0.26), d: '짧고 강한 어택 성분' },
    { k: '베이스', v: c.bass, l: level(c.bass, 0.2, 0.45), d: '250Hz 아래의 지속음' },
    { k: '화성·중역', v: c.harmony, l: level(c.harmony, 0.12, 0.3), d: '기타, 건반, 보컬 같은 중역 지속음' },
    { k: '고역·공기감', v: c.air, l: level(c.air, 0.015, 0.05), d: '심벌, 현악기 배음, 숨소리' },
  ];
  const max = Math.max(...comp.map((x) => x.v), 0.001);
  const bright = an.brightness < 900 ? '어두운 편' : an.brightness < 1700 ? '균형 잡힌' : '밝은 편';
  const hints = [];
  if (c.percussion > 0.26) hints.push('드럼이 뚜렷한 리듬 중심'); else if (c.percussion < 0.1) hints.push('타악기가 거의 없는 잔잔한 편성');
  if (c.bass > 0.45) hints.push('베이스가 두꺼운 저음 중심');
  if (c.harmony > 0.3) hints.push('화성 악기·보컬이 앞에 나온 믹스');
  if (an.loudness.range < 4) hints.push('음량 변화가 적은 압축된 사운드'); else if (an.loudness.range > 12) hints.push('셈여림이 큰 다이내믹한 연주');
  if (an.tempo < 80) hints.push('느린 템포'); else if (an.tempo > 140) hints.push('빠른 템포');
  el._an = an;
  el.innerHTML = `<div class="analysis">
    <div class="stat-grid">
      <div><span>키</span><b>${esc(an.key.name)}</b><small>확신도 ${pct(an.key.confidence)}</small></div>
      <div><span>템포</span><b>${Math.round(an.tempo)} BPM</b><small>${an.meter}/4 박자</small></div>
      <div><span>평균 음량</span><b>${an.loudness.rms.toFixed(1)} dB</b><small>피크 ${an.loudness.peak.toFixed(1)} dBFS</small></div>
      <div><span>다이내믹 레인지</span><b>${an.loudness.range.toFixed(1)} dB</b><small>크레스트 ${an.loudness.crest.toFixed(1)} dB</small></div>
      <div><span>음색</span><b>${bright}</b><small>스펙트럼 중심 ${Math.round(an.brightness)} Hz</small></div>
      <div><span>쓰인 코드</span><b>${an.chordUsage.length}개 이상</b><small>${an.chordUsage.slice(0, 4).map((u) => esc(u.chord)).join(' · ')}</small></div>
    </div>
    <h4>사운드 구성 <small class="faint">스펙트럼 기반 추정</small></h4>
    <div class="comp">${comp.map((x) => `<div class="comp-row"><div class="comp-k">${x.k}<small>${x.d}</small></div><div class="comp-bar"><div style="width:${Math.max(3, (x.v / max) * 100)}%"></div></div><div class="comp-l">${x.l}</div></div>`).join('')}</div>
    ${hints.length ? `<div class="tag-list">${hints.map((h) => `<span class="tag">${esc(h)}</span>`).join('')}</div>` : ''}
    <h4>흐름</h4>
    <div class="energy" data-energy>${an.curve.map((v, i) => `<i style="height:${Math.max(3, v * 100)}%" data-seekto="${(i / an.curve.length) * an.duration}"></i>`).join('')}<b class="playhead" data-playhead></b></div>
    <div class="chord-strip">${an.chords.filter((x) => x.chord !== 'N').map((x) => `<span style="left:${(x.start / an.duration) * 100}%;width:${((x.end - x.start) / an.duration) * 100}%;--h:${(x.root * 30) % 360}" title="${esc(x.chord)} ${fmtTime(x.start)}"></span>`).join('')}</div>
    <h4>크레딧·악기 <small class="faint">파일 태그</small></h4>
    ${credits.length ? `<div class="credits">${credits.map((cr) => `<div><span>${esc(cr.role)}</span><b>${esc(cr.name)}</b></div>`).join('')}</div>`
      : '<p class="faint" style="margin:0">파일에 연주자·악기 정보(TMCL, PERFORMER 태그)가 없어요. 태그가 있는 파일이면 여기에 악기별 연주자가 표시됩니다.</p>'}
    <div class="ins-src">자동 분석 결과는 추정치예요 · <button class="linkbtn" data-ins="reanalyze">다시 분석</button></div></div>`;
  if (ctx.live) updateLive(el, 'analysis', ctx.time());
}

// ---------- public ----------
let token = 0;
export function renderPanel(kind, el, t, opts = {}) {
  const my = ++token;
  el.dataset.kind = kind;
  el._track = t;
  const ctx = { live: !!opts.live, time: opts.time || (() => 0), stale: () => my !== token || !el.isConnected };
  el.onclick = async (e) => {
    const s = e.target.closest('[data-seekto]');
    if (s && opts.seek) { opts.seek(+s.dataset.seekto); return; }
    const li = e.target.closest('[data-t]');
    if (li && opts.seek) { opts.seek(+li.dataset.t); return; }
    const a = e.target.closest('[data-ins]');
    if (!a) return;
    if (a.dataset.ins === 'reanalyze') { await clearAnalysis(t.id); renderPanel(kind, el, t, opts); }
    if (a.dataset.ins === 'relyrics') { await clearLyrics(t.id); renderPanel(kind, el, t, opts); }
  };
  if (kind === 'lyrics') return renderLyrics(el, t, ctx);
  if (kind === 'chords') return renderChords(el, t, ctx);
  if (kind === 'analysis') return renderAnalysis(el, t, ctx);
}

export function updateLive(el, kind, time) {
  if (!el) return;
  if (kind === 'lyrics' && el._lyrics?.synced) {
    const lines = el._lyrics.lines;
    const i = lineIndexAt(lines, time);
    if (i !== el._li) {
      el._li = i;
      el.querySelectorAll('p.on, p.past').forEach((p) => p.classList.remove('on', 'past'));
      for (let k = Math.max(0, i - 3); k < i; k++) el.querySelector(`[data-li="${k}"]`)?.classList.add('past');
      const p = el.querySelector(`[data-li="${i}"]`);
      if (p) {
        p.classList.add('on');
        el.scrollTo({ top: p.offsetTop - el.clientHeight * 0.36, behavior: 'smooth' });
      }
      el._cur = p;
    }
    // sweep across the current line until the next one starts
    if (el._cur && i >= 0) {
      const t0 = lines[i].t, t1 = lines[i + 1]?.t ?? t0 + 5;
      const prog = Math.max(0, Math.min(1, (time - t0) / Math.max(0.5, (t1 - t0) * 0.85)));
      el._cur.style.setProperty('--p', `${(prog * 100).toFixed(1)}%`);
    }
  } else if (kind === 'chords' && el._an) {
    const an = el._an;
    const c = chordAt(an, time);
    const key = c ? c.start : -1;
    if (key !== el._ci) {
      el._ci = key;
      showChord(el, c, an);
      const flow = el._flow || [];
      const fi = c ? flow.indexOf(c) : -1;
      el.querySelectorAll('.fchip.on, .fchip.past').forEach((x) => x.classList.remove('on', 'past'));
      flow.forEach((f, k) => { if (f.end <= time) el.querySelector(`[data-fi="${k}"]`)?.classList.add('past'); });
      const chip = fi >= 0 ? el.querySelector(`[data-fi="${fi}"]`) : null;
      el._chip = chip;
      if (chip) {
        chip.classList.add('on');
        const box = chip.parentElement;
        box.scrollTo({ left: chip.offsetLeft - box.clientWidth / 2 + chip.offsetWidth / 2, behavior: 'smooth' });
      }
    }
    if (el._chip && c) el._chip.style.setProperty('--p', `${Math.min(100, ((time - c.start) / (c.end - c.start)) * 100).toFixed(1)}%`);
    const bars = el._bars || [];
    let bi = -1;
    for (let i = 0; i < bars.length; i++) if (time >= bars[i].start - 0.05) bi = i; else break;
    if (bi !== el._bi) {
      el._bi = bi;
      el.querySelectorAll('.bar-cell.on').forEach((b) => b.classList.remove('on'));
      el.querySelector(`[data-bar="${bi}"]`)?.classList.add('on');
    }
  } else if (kind === 'analysis' && el._an) {
    const ph = el.querySelector('[data-playhead]');
    if (ph) ph.style.left = pct(Math.min(1, time / el._an.duration));
  }
}

export { lyricsSettings };
