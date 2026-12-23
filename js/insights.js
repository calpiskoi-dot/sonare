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
    `<p data-li="${i}" ${l.t != null ? `data-t="${l.t}"` : ''} class="${l.text ? '' : 'gap'}">${l.text ? esc(l.text) : '♪'}</p>`).join('')}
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
const chordLabel = (c) => (c === 'N' ? '–' : esc(c));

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

async function renderChords(el, t, ctx) {
  const an = await ensureAnalysis(el, t, ctx);
  if (!an) return;
  const bars = barsFrom(an);
  el._an = an; el._bars = bars; el._bi = -2; el._ci = null;
  el.innerHTML = `<div class="chords">
    <div class="chord-now"><div><div class="chord-big" data-cnow>–</div><div class="chord-roman" data-croman></div></div>
      <div class="chord-next"><span class="faint">다음</span><div data-cnext></div></div></div>
    <div class="chord-meta"><span><b>${esc(an.key.name)}</b> 키</span><span><b>${Math.round(an.tempo)}</b> BPM</span><span><b>${an.meter}/4</b> 박자</span>
      ${an.progression ? `<span>자주 나오는 진행 <b>${esc(an.progression)}</b></span>` : ''}</div>
    ${bars.length ? `<div class="chord-sheet" style="--meter:${an.meter}">${bars.map((b, i) => `<button class="bar-cell" data-bar="${i}" data-seekto="${b.start}"><span class="bar-no">${i + 1}</span>${b.chords.map(chordLabel).join(' ') || '–'}</button>`).join('')}</div>`
      : `<div class="chord-list">${an.chords.map((c) => `<button class="bar-cell" data-seekto="${c.start}">${chordLabel(c.chord)}</button>`).join('')}</div>`}
    <div class="ins-src">자동 분석 결과라 실제 악보와 다를 수 있어요 · <button class="linkbtn" data-ins="reanalyze">다시 분석</button></div></div>`;
  if (ctx.live) updateLive(el, 'chords', ctx.time());
  else el.querySelector('.chord-now')?.remove();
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
    const i = lineIndexAt(el._lyrics.lines, time);
    if (i === el._li) return;
    el._li = i;
    el.querySelectorAll('p.on').forEach((p) => p.classList.remove('on'));
    const p = el.querySelector(`[data-li="${i}"]`);
    if (p) {
      p.classList.add('on');
      const box = el;
      const top = p.offsetTop - box.clientHeight * 0.38;
      box.scrollTo({ top, behavior: 'smooth' });
    }
  } else if (kind === 'chords' && el._an) {
    const an = el._an;
    const c = chordAt(an, time);
    const key = c ? c.start : -1;
    if (key !== el._ci) {
      el._ci = key;
      const now = el.querySelector('[data-cnow]'), roman = el.querySelector('[data-croman]'), nx = el.querySelector('[data-cnext]');
      if (now) now.textContent = c && c.chord !== 'N' ? c.chord : '–';
      if (roman) roman.textContent = c?.roman || '';
      if (nx) {
        const i = c ? an.chords.indexOf(c) : an.chords.findIndex((x) => x.start > time) - 1;
        nx.innerHTML = an.chords.slice(i + 1).filter((x) => x.chord !== 'N').slice(0, 3).map((x) => `<span>${esc(x.chord)}</span>`).join('');
      }
    }
    const bars = el._bars || [];
    let bi = -1;
    for (let i = 0; i < bars.length; i++) if (time >= bars[i].start - 0.05) bi = i; else break;
    if (bi !== el._bi) {
      el._bi = bi;
      el.querySelectorAll('.bar-cell.on').forEach((b) => b.classList.remove('on'));
      const cell = el.querySelector(`[data-bar="${bi}"]`);
      if (cell) {
        cell.classList.add('on');
        const sheet = cell.parentElement;
        const top = cell.offsetTop - sheet.offsetTop;
        if (top < el.scrollTop + 60 || top > el.scrollTop + el.clientHeight - 80) el.scrollTo({ top: top - 80, behavior: 'smooth' });
      }
    }
  } else if (kind === 'analysis' && el._an) {
    const ph = el.querySelector('[data-playhead]');
    if (ph) ph.style.left = pct(Math.min(1, time / el._an.duration));
  }
}

export { lyricsSettings };
