// Dialog for correcting a chord the analysis got wrong. Works from the chord tab and from practice.
import { icon } from './icons.js';
import { loadAnalysis, saveChordEdits } from './analysis.js';
import { chordName } from './analysis-core.js';
import { CHORD_TONES } from './practice-core.js';
import { pretty, keyName } from './insights.js';

const QUALITIES = [['', '메이저'], ['m', '마이너'], ['7', '7'], ['maj7', 'maj7'], ['m7', 'm7'], ['sus4', 'sus4'], ['dim', 'dim']];
const time = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** at: start time of the chord to open with. onSave gets the corrected analysis. */
export async function openChordEditor(track, at, onSave) {
  const an = await loadAnalysis(track.id);
  if (!an) return;
  const chords = an.chords.filter((c) => c.root >= 0 || c.auto);
  if (!chords.length) return;
  let i = Math.max(0, chords.findIndex((c) => c.end > at + 0.01));
  let root, q, all;
  const pick = () => { ({ root, q } = chords[i]); all = false; };
  pick();
  const m = document.querySelector('#modal');
  const close = () => { m.classList.remove('open'); m.innerHTML = ''; };
  const flats = an.key.flats;
  const label = (c) => (c.root < 0 ? '없음' : pretty(chordName(c.root, c.q, flats)));
  const paint = () => {
    const c = chords[i];
    const same = chords.filter((x) => x.root === c.root && x.q === c.q);
    const changed = root !== c.root || q !== c.q;
    m.innerHTML = `<div class="dialog chord-edit" role="dialog" aria-label="코드 고치기">
      <h3>코드 고치기</h3>
      <div class="ce-pick"><button class="iconbtn" data-ce="prev" aria-label="앞 코드" ${i ? '' : 'disabled'}>${icon('back')}</button>
        <div><small>${time(c.start)} · ${i + 1}번째 / ${chords.length}</small><b>${label({ root, q })}</b>
        <span>${root < 0 ? '연습에서 묻지 않아요' : CHORD_TONES[q].map((x) => pretty(keyName((root + x) % 12, flats))).join('  ')}</span></div>
        <button class="iconbtn" data-ce="next" aria-label="다음 코드" ${i < chords.length - 1 ? '' : 'disabled'}>${icon('forward')}</button></div>
      <div class="ce-roots">${Array.from({ length: 12 }, (_, r) => `<button data-root="${r}" aria-pressed="${r === root}" class="${r === root ? 'on' : ''}">${pretty(keyName(r, flats))}</button>`).join('')}</div>
      <div class="ce-quals">${QUALITIES.map(([v, l]) => `<button data-q="${v}" aria-pressed="${root >= 0 && v === q}" class="${root >= 0 && v === q ? 'on' : ''}">${l}</button>`).join('')}<button data-ce="none" aria-pressed="${root < 0}" class="${root < 0 ? 'on' : ''}">코드 없음</button></div>
      ${same.length > 1 ? `<label class="ce-all"><input type="checkbox" ${all ? 'checked' : ''}>이 곡의 ${label(c)} ${same.length}곳을 모두 바꾸기</label>` : ''}
      ${c.auto ? `<p class="ce-auto">자동 분석 결과는 ${label(c.auto)}예요. <button class="linkbtn" data-ce="auto">되돌리기</button></p>` : ''}
      <div class="btn-row"><button class="btn ghost" data-x>닫기</button><button class="btn primary" data-ce="save" ${changed ? '' : 'disabled'}>저장</button></div></div>`;
    m.classList.add('open');
  };
  const save = async (list, to) => {
    await saveChordEdits(track.id, list, to);
    close();
    onSave(await loadAnalysis(track.id));
  };
  m.onclick = (e) => {
    if (e.target === m || e.target.closest('[data-x]')) return close();
    const b = e.target.closest('button');
    if (!b) return;
    const c = chords[i];
    if (b.dataset.root) { if (root < 0) q = c.q || ''; root = +b.dataset.root; }
    else if ('q' in b.dataset) { q = b.dataset.q; if (root < 0) root = c.root >= 0 ? c.root : c.auto.root; }
    else switch (b.dataset.ce) {
      case 'none': root = -1; q = ''; break;
      case 'prev': i--; pick(); break;
      case 'next': i++; pick(); break;
      case 'auto': save([c], null); return;
      case 'save': save(all ? chords.filter((x) => x.root === c.root && x.q === c.q) : [c], { root, q }); return;
      default: return;
    }
    const sel = b.dataset.root ? `[data-root="${b.dataset.root}"]` : 'q' in b.dataset ? `[data-q="${b.dataset.q}"]` : `[data-ce="${b.dataset.ce}"]`;
    paint();
    m.querySelector(sel)?.focus();
  };
  m.onchange = (e) => { if (e.target.type === 'checkbox') all = e.target.checked; };
  paint();
  m.querySelector('.ce-roots .on, .ce-roots button').focus();
}
