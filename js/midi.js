// Web MIDI: connect a digital piano / controller, follow hot-plugging, optionally pass notes on
// to another port (e.g. a virtual port that Kontakt listens to).
const listeners = new Set();
const emit = (e) => { for (const fn of listeners) fn(e); };

export const midi = {
  supported: typeof navigator !== 'undefined' && 'requestMIDIAccess' in navigator,
  state: 'idle', // idle | asking | on | denied
  inputs: [],
  outputs: [],
  outId: localStorage.getItem('sonare.midiOut') || '',
  on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
};
let access = null;
let asking = null;

const usable = (map) => [...map.values()].filter((p) => p.state === 'connected');

// A port we send to must not be read back, or every note would loop forever.
const isEcho = (input) => { const o = access.outputs.get(midi.outId); return !!o && o.name === input.name; };

function refresh() {
  midi.outputs = usable(access.outputs).map((p) => ({ id: p.id, name: p.name || 'MIDI 출력' }));
  const ins = usable(access.inputs);
  for (const p of access.inputs.values()) p.onmidimessage = null;
  const active = ins.filter((p) => !isEcho(p));
  for (const p of active) p.onmidimessage = (e) => onMessage(e.data, p.id);
  const gone = midi.inputs.some((i) => !active.some((p) => p.id === i.id));
  midi.inputs = active.map((p) => ({ id: p.id, name: p.name || 'MIDI 건반' }));
  if (gone) emit({ type: 'reset' }); // unplugged mid-note: no note-off will come
  emit({ type: 'ports' });
}

// Turns raw bytes into an event, or null for messages we don't use (clock, active sensing, …).
export function parseMessage([status, d1, d2 = 0]) {
  switch (status & 0xf0) {
    case 0x90: return d2 ? { type: 'on', note: d1, velocity: d2 } : { type: 'off', note: d1 };
    case 0x80: return { type: 'off', note: d1 };
    case 0xb0:
      if (d1 === 64) return { type: 'pedal', down: d2 >= 64 };
      if (d1 === 120 || d1 === 123) return { type: 'reset' };
      return null;
    default: return null;
  }
}
function onMessage(data, port) {
  if (midi.outId && data[0] < 0xf0) send(data);
  const e = parseMessage(data);
  if (e) emit({ ...e, port });
}

export function send(data) {
  const o = access?.outputs.get(midi.outId);
  if (!o) return false;
  try { o.send(data); return true; } catch { return false; }
}
export function setMidiOut(id) {
  if (midi.outId) send([0xb0, 123, 0]); // don't leave notes hanging on the old port
  midi.outId = id;
  localStorage.setItem('sonare.midiOut', id);
  if (access) refresh();
}

export function connectMidi() {
  if (!midi.supported || access) return Promise.resolve(!!access);
  if (asking) return asking;
  midi.state = 'asking'; emit({ type: 'ports' });
  asking = navigator.requestMIDIAccess().then((a) => {
    access = a;
    midi.state = 'on';
    a.onstatechange = refresh;
    refresh();
    return true;
  }, () => {
    midi.state = 'denied';
    emit({ type: 'ports' });
    return false;
  }).finally(() => { asking = null; });
  return asking;
}

export function midiStatus() {
  if (!midi.supported) return { ok: false, text: 'MIDI 미지원 브라우저' };
  if (midi.state === 'asking') return { ok: false, text: '연결 허용을 기다리는 중…' };
  if (midi.state === 'denied') return { ok: false, text: 'MIDI 권한이 꺼져 있음' };
  if (midi.state !== 'on') return { ok: false, text: '피아노 연결' };
  if (!midi.inputs.length) return { ok: false, text: '연결된 피아노 없음' };
  return { ok: true, text: midi.inputs.map((i) => i.name).join(', ') };
}
