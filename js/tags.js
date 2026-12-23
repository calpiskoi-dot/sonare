// Audio metadata reader: ID3v2 + MPEG, FLAC, MP4/M4A, WAV, AIFF, OGG (Vorbis/Opus).
// Works on any Blob/File. Returns a plain object; never throws (falls back to {}).

const AUDIO_EXT = ['mp3', 'flac', 'm4a', 'mp4', 'aac', 'alac', 'wav', 'aif', 'aiff', 'ogg', 'oga', 'opus', 'wma', 'webm'];
export function isAudioName(name) {
  const ext = name.split('.').pop().toLowerCase();
  return AUDIO_EXT.includes(ext);
}

const utf8 = new TextDecoder('utf-8');
const utf16le = new TextDecoder('utf-16le');
const utf16be = new TextDecoder('utf-16be');
let eucKr = null;
try { eucKr = new TextDecoder('euc-kr'); } catch { /* not available */ }
const latin1 = new TextDecoder('latin1');

// Latin-1 frames written by Korean taggers are often really CP949/EUC-KR.
function decodeLegacy(bytes) {
  let high = false;
  for (const b of bytes) if (b >= 0x80) { high = true; break; }
  if (!high) return latin1.decode(bytes);
  // Valid UTF-8 first (some taggers lie about encoding)
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { /* not utf-8 */ }
  if (eucKr) {
    const s = eucKr.decode(bytes);
    if (!s.includes('\uFFFD')) return s;
  }
  return latin1.decode(bytes);
}

const clean = (s) => (s || '').replace(/\u0000+$/g, '').replace(/\u0000/g, '\u0000').trim();

async function readBytes(blob, start, len) {
  const end = Math.min(blob.size, start + len);
  if (start >= end) return new Uint8Array(0);
  return new Uint8Array(await blob.slice(start, end).arrayBuffer());
}

const ascii = (b, o, n) => String.fromCharCode(...b.subarray(o, o + n));
const u32 = (b, o) => ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3];
const u24 = (b, o) => (b[o] << 16) + (b[o + 1] << 8) + b[o + 2];
const u16 = (b, o) => (b[o] << 8) + b[o + 1];
const u32le = (b, o) => b[o] + (b[o + 1] << 8) + (b[o + 2] << 16) + ((b[o + 3] << 24) >>> 0);
const syncsafe = (b, o) => (b[o] << 21) | (b[o + 1] << 14) | (b[o + 2] << 7) | b[o + 3];

function parseNum(v) {
  if (v == null) return null;
  const m = String(v).match(/\d+/);
  return m ? parseInt(m[0], 10) : null;
}
function parseGain(v) {
  if (v == null) return null;
  const m = String(v).match(/[-+]?\d+(\.\d+)?/);
  return m ? parseFloat(m[0]) : null;
}

const ID3_GENRES = ['Blues','Classic Rock','Country','Dance','Disco','Funk','Grunge','Hip-Hop','Jazz','Metal','New Age','Oldies','Other','Pop','R&B','Rap','Reggae','Rock','Techno','Industrial','Alternative','Ska','Death Metal','Pranks','Soundtrack','Euro-Techno','Ambient','Trip-Hop','Vocal','Jazz+Funk','Fusion','Trance','Classical','Instrumental','Acid','House','Game','Sound Clip','Gospel','Noise','Alternative Rock','Bass','Soul','Punk','Space','Meditative','Instrumental Pop','Instrumental Rock','Ethnic','Gothic','Darkwave','Techno-Industrial','Electronic','Pop-Folk','Eurodance','Dream','Southern Rock','Comedy','Cult','Gangsta','Top 40','Christian Rap','Pop/Funk','Jungle','Native American','Cabaret','New Wave','Psychedelic','Rave','Showtunes','Trailer','Lo-Fi','Tribal','Acid Punk','Acid Jazz','Polka','Retro','Musical','Rock & Roll','Hard Rock'];

function splitGenres(g) {
  if (!g) return [];
  const out = [];
  for (let part of String(g).split(/\s*[;\/\u0000]\s*|\s*,\s*(?=[A-Z가-힣])/)) {
    part = part.trim();
    const m = part.match(/^\((\d+)\)(.*)$/);
    if (m) part = m[2].trim() || ID3_GENRES[+m[1]] || '';
    else if (/^\d+$/.test(part) && ID3_GENRES[+part]) part = ID3_GENRES[+part];
    if (part && !out.includes(part)) out.push(part);
  }
  return out;
}

// Apply a Vorbis-comment-style key/value map (FLAC, OGG, MP4 freeform)
function applyVorbis(meta, map) {
  const g = (k) => map[k] && map[k][0];
  meta.title = g('TITLE') || meta.title;
  meta.artist = (map.ARTIST || []).join(', ') || meta.artist;
  meta.albumArtist = g('ALBUMARTIST') || g('ALBUM ARTIST') || g('ALBUM_ARTIST') || meta.albumArtist;
  meta.album = g('ALBUM') || meta.album;
  meta.trackNo = parseNum(g('TRACKNUMBER')) || meta.trackNo;
  meta.discNo = parseNum(g('DISCNUMBER')) || meta.discNo;
  meta.year = parseNum(g('DATE') || g('YEAR') || g('ORIGINALDATE')) || meta.year;
  if (map.GENRE) meta.genres = splitGenres(map.GENRE.join(';'));
  meta.composer = (map.COMPOSER || []).join(', ') || meta.composer;
  const lyr = g('LYRICS') || g('UNSYNCEDLYRICS') || g('SYNCEDLYRICS') || g('UNSYNCED LYRICS');
  if (lyr) meta.lyrics = lyr;
  const credits = [];
  for (const p of map.PERFORMER || []) {
    const m = p.match(/^(.*?)\s*\(([^)]+)\)\s*$/);
    credits.push(m ? { role: m[2], name: m[1] } : { role: '연주', name: p });
  }
  for (const [k, role] of [['LYRICIST', '작사'], ['ARRANGER', '편곡'], ['CONDUCTOR', '지휘'], ['PRODUCER', '프로듀서'], ['ENSEMBLE', '앙상블'], ['ORCHESTRA', '오케스트라']]) for (const n of map[k] || []) credits.push({ role, name: n });
  if (credits.length) meta.credits = credits;
  meta.rgTrack = parseGain(g('REPLAYGAIN_TRACK_GAIN')) ?? meta.rgTrack;
  meta.rgAlbum = parseGain(g('REPLAYGAIN_ALBUM_GAIN')) ?? meta.rgAlbum;
}

function parseVorbisComment(b, o, end, littleEndian = true) {
  const rd = littleEndian ? u32le : u32;
  const map = {};
  const vlen = rd(b, o); o += 4 + vlen;
  const n = rd(b, o); o += 4;
  for (let i = 0; i < n && o + 4 <= end; i++) {
    const len = rd(b, o); o += 4;
    const s = utf8.decode(b.subarray(o, o + len)); o += len;
    const eq = s.indexOf('=');
    if (eq > 0) {
      const k = s.slice(0, eq).toUpperCase();
      (map[k] = map[k] || []).push(s.slice(eq + 1));
    }
  }
  return map;
}

function parseFlacPicture(b, o) {
  const type = u32(b, o); o += 4;
  const mlen = u32(b, o); o += 4;
  const mime = ascii(b, o, mlen); o += mlen;
  const dlen = u32(b, o); o += 4 + dlen;
  o += 16; // width, height, depth, colors
  const len = u32(b, o); o += 4;
  return { type, mime: mime || 'image/jpeg', data: b.slice(o, o + len) };
}

// ---------- FLAC ----------
async function parseFlac(file, meta, startOffset = 0) {
  let pos = startOffset + 4;
  let last = false;
  let pictures = [];
  while (!last && pos < file.size) {
    const h = await readBytes(file, pos, 4);
    if (h.length < 4) break;
    last = (h[0] & 0x80) !== 0;
    const type = h[0] & 0x7f;
    const len = u24(h, 1);
    pos += 4;
    if (type === 0 || type === 4 || type === 6) {
      const b = await readBytes(file, pos, len);
      if (type === 0) {
        meta.sampleRate = (b[10] << 12) | (b[11] << 4) | (b[12] >> 4);
        meta.channels = ((b[12] >> 1) & 7) + 1;
        meta.bitDepth = (((b[12] & 1) << 4) | (b[13] >> 4)) + 1;
        const total = (b[13] & 0x0f) * 2 ** 32 + u32(b, 14);
        if (meta.sampleRate) meta.duration = total / meta.sampleRate;
      } else if (type === 4) {
        applyVorbis(meta, parseVorbisComment(b, 0, b.length, true));
      } else if (type === 6) {
        try { pictures.push(parseFlacPicture(b, 0)); } catch { /* bad picture */ }
      }
    }
    pos += len;
  }
  if (pictures.length) {
    const front = pictures.find((p) => p.type === 3) || pictures[0];
    meta.picture = front;
  }
  meta.codec = 'FLAC';
  meta.lossless = true;
  if (meta.duration) meta.bitrate = Math.round((file.size * 8) / meta.duration / 1000);
}

// ---------- ID3v2 ----------
function decodeText(b, enc) {
  if (!b.length) return '';
  switch (enc) {
    case 0: return decodeLegacy(b);
    case 1: {
      if (b[0] === 0xfe && b[1] === 0xff) return utf16be.decode(b.subarray(2));
      if (b[0] === 0xff && b[1] === 0xfe) return utf16le.decode(b.subarray(2));
      return utf16le.decode(b);
    }
    case 2: return utf16be.decode(b);
    default: return utf8.decode(b);
  }
}
function findTerm(b, o, enc) {
  if (enc === 1 || enc === 2) {
    for (let i = o; i + 1 < b.length; i += 2) if (b[i] === 0 && b[i + 1] === 0) return i;
    return b.length;
  }
  const i = b.indexOf(0, o);
  return i < 0 ? b.length : i;
}
function textFrame(d) {
  const enc = d[0];
  const s = decodeText(d.subarray(1), enc);
  return s.split('\u0000').map((x) => x.trim()).filter(Boolean);
}

function parseId3(b, meta) {
  const ver = b[3];
  const flags = b[5];
  const size = syncsafe(b, 6);
  let o = 10;
  const end = Math.min(b.length, 10 + size);
  if (flags & 0x40 && ver >= 3) { // extended header
    const ext = ver === 4 ? syncsafe(b, o) : u32(b, o) + 4;
    o += ext;
  }
  // whole-tag unsynchronisation (v2.3)
  let data = b;
  if (flags & 0x80 && ver < 4) {
    const out = [];
    for (let i = 0; i < end; i++) { out.push(b[i]); if (b[i] === 0xff && b[i + 1] === 0) i++; }
    data = new Uint8Array(out);
  }
  const map = {};
  const idLen = ver === 2 ? 3 : 4;
  const hdrLen = ver === 2 ? 6 : 10;
  while (o + hdrLen <= Math.min(end, data.length)) {
    const id = ascii(data, o, idLen);
    if (!/^[A-Z0-9]+$/.test(id)) break;
    let fsize = ver === 2 ? u24(data, o + 3) : ver === 4 ? syncsafe(data, o + 4) : u32(data, o + 4);
    // some v2.4 writers use non-syncsafe sizes
    if (ver === 4 && fsize > 0x7f && o + hdrLen + fsize < end) {
      const alt = u32(data, o + 4);
      const nextId = ascii(data, o + hdrLen + alt, 4);
      if (/^[A-Z0-9]{4}$/.test(nextId) && !/^[A-Z0-9]{4}$/.test(ascii(data, o + hdrLen + fsize, 4))) fsize = alt;
    }
    let fd = data.subarray(o + hdrLen, o + hdrLen + fsize);
    if (ver === 4 && data[o + 9] & 0x02) { // frame unsync
      const out = [];
      for (let i = 0; i < fd.length; i++) { out.push(fd[i]); if (fd[i] === 0xff && fd[i + 1] === 0) i++; }
      fd = new Uint8Array(out);
    }
    if (ver === 4 && data[o + 9] & 0x01) fd = fd.subarray(4); // data length indicator
    o += hdrLen + fsize;
    if (!fsize) continue;
    try {
      if (id === 'APIC' || id === 'PIC') {
        const enc = fd[0];
        let p = 1, mime;
        if (id === 'PIC') { const f = ascii(fd, 1, 3).toLowerCase(); mime = f === 'png' ? 'image/png' : 'image/jpeg'; p = 4; }
        else { const z = fd.indexOf(0, 1); mime = ascii(fd, 1, z - 1) || 'image/jpeg'; p = z + 1; }
        const ptype = fd[p]; p++;
        const t = findTerm(fd, p, enc); p = t + (enc === 1 || enc === 2 ? 2 : 1);
        if (!mime.includes('/')) mime = 'image/' + mime.toLowerCase().replace('jpg', 'jpeg');
        const pic = { type: ptype, mime, data: fd.slice(p) };
        if (!meta.picture || ptype === 3) meta.picture = pic;
      } else if (id === 'TXXX' || id === 'TXX') {
        const enc = fd[0];
        const t = findTerm(fd, 1, enc);
        const desc = decodeText(fd.subarray(1, t), enc).toUpperCase();
        const val = decodeText(fd.subarray(t + (enc === 1 || enc === 2 ? 2 : 1)), enc).replace(/\u0000/g, '');
        map['TXXX:' + desc] = [val];
      } else if (id === 'USLT' || id === 'ULT') {
        const enc = fd[0];
        const t = findTerm(fd, 4, enc);
        const text = decodeText(fd.subarray(t + (enc === 1 || enc === 2 ? 2 : 1)), enc).replace(/\u0000+$/, '');
        if (text && (!meta.lyrics || text.length > meta.lyrics.length)) meta.lyrics = text;
      } else if (id === 'TMCL' || id === 'TIPL' || id === 'IPLS' || id === 'IPL') {
        const parts = textFrame(fd);
        const credits = meta.credits || [];
        for (let i = 0; i + 1 < parts.length; i += 2) credits.push({ role: parts[i], name: parts[i + 1] });
        meta.credits = credits;
      } else if (id[0] === 'T') {
        map[id] = textFrame(fd);
      }
    } catch { /* skip broken frame */ }
  }
  const g = (...ids) => { for (const i of ids) if (map[i] && map[i].length) return map[i]; return null; };
  const one = (...ids) => { const v = g(...ids); return v ? v[0] : undefined; };
  meta.title = one('TIT2', 'TT2') || meta.title;
  const art = g('TPE1', 'TP1'); if (art) meta.artist = art.join(', ');
  meta.albumArtist = one('TPE2', 'TP2') || meta.albumArtist;
  meta.album = one('TALB', 'TAL') || meta.album;
  meta.trackNo = parseNum(one('TRCK', 'TRK')) || meta.trackNo;
  meta.discNo = parseNum(one('TPOS', 'TPA')) || meta.discNo;
  meta.year = parseNum(one('TDRC', 'TYER', 'TYE', 'TDOR', 'TORY')) || meta.year;
  const gen = g('TCON', 'TCO'); if (gen) meta.genres = splitGenres(gen.join(';'));
  const comp = g('TCOM', 'TCM'); if (comp) meta.composer = comp.join(', ');
  const lyricist = one('TEXT', 'TXT'); if (lyricist) (meta.credits = meta.credits || []).push({ role: '작사', name: lyricist });
  const tlen = parseNum(one('TLEN', 'TLE')); if (tlen) meta.duration = tlen / 1000;
  const rg = one('TXXX:REPLAYGAIN_TRACK_GAIN'); if (rg) meta.rgTrack = parseGain(rg);
  const rga = one('TXXX:REPLAYGAIN_ALBUM_GAIN'); if (rga) meta.rgAlbum = parseGain(rga);
  return 10 + size + (flags & 0x10 ? 10 : 0);
}

// ---------- MPEG audio frame (duration/bitrate) ----------
const MP3_BR = {
  '1-1': [0,32,64,96,128,160,192,224,256,288,320,352,384,416,448],
  '1-2': [0,32,48,56,64,80,96,112,128,160,192,224,256,320,384],
  '1-3': [0,32,40,48,56,64,80,96,112,128,160,192,224,256,320],
  '2-1': [0,32,48,56,64,80,96,112,128,144,160,176,192,224,256],
  '2-2': [0,8,16,24,32,40,48,56,64,80,96,112,128,144,160],
};
MP3_BR['2-3'] = MP3_BR['2-2'];
const MP3_SR = { 1: [44100, 48000, 32000], 2: [22050, 24000, 16000], 2.5: [11025, 12000, 8000] };

async function parseMpeg(file, meta, start) {
  const b = await readBytes(file, start, 64 * 1024);
  for (let i = 0; i + 4 < b.length; i++) {
    if (b[i] !== 0xff || (b[i + 1] & 0xe0) !== 0xe0) continue;
    const vb = (b[i + 1] >> 3) & 3, lb = (b[i + 1] >> 1) & 3;
    const bri = b[i + 2] >> 4, sri = (b[i + 2] >> 2) & 3;
    if (vb === 1 || lb === 0 || bri === 0 || bri === 15 || sri === 3) continue;
    const ver = vb === 3 ? 1 : vb === 2 ? 2 : 2.5;
    const layer = 4 - lb;
    const br = MP3_BR[`${ver === 1 ? 1 : 2}-${layer}`][bri];
    const sr = MP3_SR[ver][sri];
    const mono = (b[i + 3] >> 6) === 3;
    const spf = layer === 1 ? 384 : layer === 3 && ver !== 1 ? 576 : 1152;
    meta.sampleRate = sr; meta.channels = mono ? 1 : 2; meta.codec = layer === 3 ? 'MP3' : `MPEG L${layer}`;
    meta.lossless = false;
    // Xing / Info / VBRI
    const sideInfo = ver === 1 ? (mono ? 17 : 32) : (mono ? 9 : 17);
    const x = i + 4 + sideInfo;
    const tag = ascii(b, x, 4);
    if ((tag === 'Xing' || tag === 'Info') && b[x + 7] & 1) {
      const frames = u32(b, x + 8);
      meta.duration = (frames * spf) / sr;
      meta.bitrate = Math.round(((file.size - start) * 8) / meta.duration / 1000);
      meta.vbr = tag === 'Xing';
    } else if (ascii(b, i + 36, 4) === 'VBRI') {
      const frames = u32(b, i + 36 + 14);
      meta.duration = (frames * spf) / sr;
      meta.bitrate = Math.round(((file.size - start) * 8) / meta.duration / 1000);
      meta.vbr = true;
    } else {
      meta.bitrate = br;
      if (!meta.duration) meta.duration = ((file.size - start) * 8) / (br * 1000);
    }
    return;
  }
}

// ---------- MP4 / M4A ----------
async function parseMp4(file, meta) {
  // walk top-level boxes to find moov (may be at the end)
  let pos = 0, moov = null;
  while (pos + 8 <= file.size) {
    const h = await readBytes(file, pos, 16);
    let size = u32(h, 0);
    const type = ascii(h, 4, 4);
    let hdr = 8;
    if (size === 1) { size = u32(h, 8) * 2 ** 32 + u32(h, 12); hdr = 16; }
    else if (size === 0) size = file.size - pos;
    if (size < 8) break;
    if (type === 'moov') { moov = await readBytes(file, pos + hdr, size - hdr); break; }
    pos += size;
  }
  if (!moov) return;
  const map = {};
  const walk = (b, s, e, path) => {
    let o = s;
    while (o + 8 <= e) {
      let size = u32(b, o);
      const type = ascii(b, o + 4, 4);
      if (size < 8 || o + size > e) size = e - o;
      const cs = o + 8, ce = o + size;
      const p = path + '/' + type;
      if (type === 'mvhd') {
        const v = b[cs];
        const ts = v === 1 ? u32(b, cs + 20) : u32(b, cs + 12);
        const dur = v === 1 ? u32(b, cs + 24) * 2 ** 32 + u32(b, cs + 28) : u32(b, cs + 16);
        if (ts) meta.duration = dur / ts;
      } else if (type === 'stsd') {
        // first sample entry
        const eo = cs + 8;
        const fmt = ascii(b, eo + 4, 4);
        meta.channels = u16(b, eo + 8 + 16);
        meta.bitDepth = u16(b, eo + 8 + 18);
        meta.sampleRate = u16(b, eo + 8 + 24);
        if (fmt === 'alac') {
          meta.codec = 'ALAC'; meta.lossless = true;
          // inner 'alac' config: bitDepth @ +5, sampleRate @ +20 of config payload
          const inner = eo + 36;
          if (ascii(b, inner + 4, 4) === 'alac') {
            const c = inner + 12;
            meta.bitDepth = b[c + 5];
            meta.sampleRate = u32(b, c + 20);
          }
        } else if (fmt === 'mp4a') { meta.codec = 'AAC'; meta.lossless = false; meta.bitDepth = null; }
        else if (fmt === 'fLaC') { meta.codec = 'FLAC'; meta.lossless = true; }
        else if (fmt === 'Opus') { meta.codec = 'Opus'; meta.lossless = false; meta.bitDepth = null; }
        else meta.codec = fmt.toUpperCase();
      } else if (path.endsWith('/ilst')) {
        // item: find 'data' child (and mean/name for ----)
        let q = cs, name = null, val = null, dtype = 0;
        while (q + 8 <= ce) {
          const sz = u32(b, q), t = ascii(b, q + 4, 4);
          if (sz < 8) break;
          if (t === 'name') name = utf8.decode(b.subarray(q + 12, q + sz));
          else if (t === 'data') { dtype = u32(b, q + 8) & 0xffffff; val = b.subarray(q + 16, q + sz); }
          q += sz;
        }
        if (val) {
          const key = type === '----' ? '----:' + (name || '').toUpperCase() : type;
          if (type === 'covr') { if (!map.covr) map.covr = { mime: dtype === 14 ? 'image/png' : 'image/jpeg', data: val.slice() }; }
          else if (type === 'trkn' || type === 'disk') map[key] = u16(val, 2);
          else if (type === 'gnre') map[key] = ID3_GENRES[u16(val, 0) - 1];
          else map[key] = utf8.decode(val);
        }
      }
      if (['trak', 'mdia', 'minf', 'stbl', 'udta', 'ilst', 'moov'].includes(type)) walk(b, cs, ce, p);
      else if (type === 'meta') walk(b, cs + 4, ce, p);
      o += size;
    }
  };
  walk(moov, 0, moov.length, '');
  const C = '\u00a9';
  meta.title = map[C + 'nam'] || meta.title;
  meta.artist = map[C + 'ART'] || meta.artist;
  meta.albumArtist = map.aART || meta.albumArtist;
  meta.album = map[C + 'alb'] || meta.album;
  meta.trackNo = map.trkn || meta.trackNo;
  meta.discNo = map.disk || meta.discNo;
  meta.year = parseNum(map[C + 'day']) || meta.year;
  const gen = map[C + 'gen'] || map.gnre; if (gen) meta.genres = splitGenres(gen);
  meta.composer = map[C + 'wrt'] || meta.composer;
  if (map['----:REPLAYGAIN_TRACK_GAIN']) meta.rgTrack = parseGain(map['----:REPLAYGAIN_TRACK_GAIN']);
  if (map['----:REPLAYGAIN_ALBUM_GAIN']) meta.rgAlbum = parseGain(map['----:REPLAYGAIN_ALBUM_GAIN']);
  if (map[C + 'lyr']) meta.lyrics = map[C + 'lyr'];
  if (map.covr) meta.picture = { type: 3, ...map.covr };
  if (meta.duration) meta.bitrate = Math.round((file.size * 8) / meta.duration / 1000);
}

// ---------- WAV ----------
async function parseWav(file, meta) {
  const b = await readBytes(file, 0, 256 * 1024);
  let o = 12, dataSize = 0, byteRate = 0;
  while (o + 8 <= b.length) {
    const id = ascii(b, o, 4), sz = u32le(b, o + 4);
    if (id === 'fmt ') {
      const fmt = b[o + 8] | (b[o + 9] << 8);
      meta.channels = b[o + 10] | (b[o + 11] << 8);
      meta.sampleRate = u32le(b, o + 12);
      byteRate = u32le(b, o + 16);
      meta.bitDepth = b[o + 22] | (b[o + 23] << 8);
      meta.codec = fmt === 3 ? 'WAV (float)' : 'WAV';
      meta.lossless = true;
    } else if (id === 'data') { dataSize = sz; break; }
    else if (id === 'LIST' && ascii(b, o + 8, 4) === 'INFO') {
      let q = o + 12;
      while (q + 8 <= o + 8 + sz && q + 8 <= b.length) {
        const k = ascii(b, q, 4), l = u32le(b, q + 4);
        const v = clean(decodeLegacy(b.subarray(q + 8, q + 8 + l)));
        if (k === 'INAM') meta.title = v; else if (k === 'IART') meta.artist = v;
        else if (k === 'IPRD') meta.album = v; else if (k === 'IGNR') meta.genres = splitGenres(v);
        else if (k === 'ICRD') meta.year = parseNum(v); else if (k === 'ITRK' || k === 'IPRT') meta.trackNo = parseNum(v);
        q += 8 + l + (l & 1);
      }
    } else if (id === 'id3 ' || id === 'ID3 ') {
      const t = b.subarray(o + 8, o + 8 + sz);
      if (ascii(t, 0, 3) === 'ID3') parseId3(t, meta);
    }
    o += 8 + sz + (sz & 1);
  }
  if (byteRate) meta.duration = (dataSize || file.size) / byteRate;
  if (meta.sampleRate) meta.bitrate = Math.round((meta.sampleRate * meta.bitDepth * meta.channels) / 1000);
}

// ---------- AIFF ----------
function ieee80(b, o) {
  const exp = ((b[o] & 0x7f) << 8) | b[o + 1];
  const hi = u32(b, o + 2), lo = u32(b, o + 6);
  if (!exp && !hi && !lo) return 0;
  return (hi * 2 ** (exp - 16383 - 31)) + (lo * 2 ** (exp - 16383 - 63));
}
async function parseAiff(file, meta) {
  const b = await readBytes(file, 0, 256 * 1024);
  let o = 12;
  while (o + 8 <= b.length) {
    const id = ascii(b, o, 4), sz = u32(b, o + 4);
    if (id === 'COMM') {
      meta.channels = u16(b, o + 8);
      const frames = u32(b, o + 10);
      meta.bitDepth = u16(b, o + 14);
      meta.sampleRate = Math.round(ieee80(b, o + 16));
      meta.duration = frames / meta.sampleRate;
      meta.codec = 'AIFF'; meta.lossless = true;
    } else if (id === 'ID3 ' || id === 'id3 ') {
      const t = b.subarray(o + 8, o + 8 + sz);
      if (ascii(t, 0, 3) === 'ID3') parseId3(t, meta);
    }
    o += 8 + sz + (sz & 1);
  }
  if (meta.sampleRate) meta.bitrate = Math.round((meta.sampleRate * meta.bitDepth * meta.channels) / 1000);
}

// ---------- OGG (Vorbis / Opus) ----------
async function parseOgg(file, meta) {
  const b = await readBytes(file, 0, 512 * 1024);
  // concatenate packet data of first pages
  const chunks = [];
  let o = 0;
  for (let page = 0; page < 40 && o + 27 < b.length && ascii(b, o, 4) === 'OggS'; page++) {
    const segs = b[o + 26];
    let len = 0;
    for (let i = 0; i < segs; i++) len += b[o + 27 + i];
    const ds = o + 27 + segs;
    chunks.push(b.subarray(ds, ds + len));
    o = ds + len;
  }
  const total = chunks.reduce((a, c) => a + c.length, 0);
  const d = new Uint8Array(total);
  let p = 0; for (const c of chunks) { d.set(c, p); p += c.length; }
  if (ascii(d, 1, 6) === 'vorbis') {
    meta.codec = 'Vorbis'; meta.channels = d[11]; meta.sampleRate = u32le(d, 12);
    const ci = findSeq(d, [3, 0x76, 0x6f, 0x72, 0x62, 0x69, 0x73]);
    if (ci >= 0) applyVorbis(meta, parseVorbisComment(d, ci + 7, d.length));
  } else if (ascii(d, 0, 8) === 'OpusHead') {
    meta.codec = 'Opus'; meta.channels = d[9]; meta.sampleRate = 48000;
    const ci = findSeq(d, [0x4f, 0x70, 0x75, 0x73, 0x54, 0x61, 0x67, 0x73]);
    if (ci >= 0) applyVorbis(meta, parseVorbisComment(d, ci + 8, d.length));
  } else if (ascii(d, 1, 4) === 'FLAC') {
    meta.codec = 'FLAC'; meta.lossless = true;
  }
  if (meta.codec !== 'FLAC') meta.lossless = false;
  // duration from last page granule position
  const tail = await readBytes(file, Math.max(0, file.size - 65536), 65536);
  for (let i = tail.length - 14; i >= 0; i--) {
    if (tail[i] === 0x4f && ascii(tail, i, 4) === 'OggS') {
      const gp = u32le(tail, i + 6) + u32le(tail, i + 10) * 2 ** 32;
      if (meta.sampleRate) meta.duration = gp / meta.sampleRate;
      break;
    }
  }
  if (meta.duration) meta.bitrate = Math.round((file.size * 8) / meta.duration / 1000);
}
function findSeq(b, seq) {
  outer: for (let i = 0; i + seq.length <= b.length; i++) {
    for (let j = 0; j < seq.length; j++) if (b[i + j] !== seq[j]) continue outer;
    return i;
  }
  return -1;
}

// ---------- filename / folder fallback ----------
export function guessFromPath(path) {
  const parts = path.split('/').filter(Boolean);
  const file = parts.pop() || '';
  const base = file.replace(/\.[^.]+$/, '');
  const out = {};
  const m = base.match(/^(?:(\d+)[-.](?=\d))?(\d{1,3})\s*[-._)]?\s+(.*)$/);
  if (m) {
    if (m[1]) out.discNo = +m[1];
    out.trackNo = +m[2];
    out.title = m[3];
  } else out.title = base;
  const t = out.title.match(/^(.+?)\s+-\s+(.+)$/);
  if (t && !parts.length) { out.artist = t[1]; out.title = t[2]; }
  let album = parts.pop();
  if (album && /^(cd|disc|disk)\s*\d+$/i.test(album)) { out.discNo = parseNum(album); album = parts.pop(); }
  if (album) {
    const yp = album.match(/^[\[(]?(\d{4})[\])]?\s*[-.]?\s+(.+)$/);
    if (yp) { out.year = +yp[1]; album = yp[2]; }
    const am = album.match(/^(.+?)\s+-\s+(.+)$/);
    if (am) { out.artist = out.artist || am[1]; out.album = am[2]; }
    else out.album = album;
    const ym = out.album.match(/^[\[(]?(\d{4})[\])]?\s*[-.]?\s*(.+)$/);
    if (ym) { out.year = +ym[1]; out.album = ym[2]; }
  }
  const artist = parts.pop();
  if (artist && !out.artist) out.artist = artist;
  return out;
}

// ---------- entry point ----------
export async function readTags(file, path = file.name) {
  const meta = { genres: [] };
  try {
    const head = await readBytes(file, 0, 16);
    const sig4 = ascii(head, 0, 4);
    let off = 0;
    if (ascii(head, 0, 3) === 'ID3') {
      const sz = syncsafe(head, 6) + 10;
      const tag = await readBytes(file, 0, sz + 16);
      off = parseId3(tag, meta);
      const after = ascii(tag, off, 4);
      if (after === 'fLaC') await parseFlac(file, meta, off);
      else await parseMpeg(file, meta, off);
    } else if (sig4 === 'fLaC') await parseFlac(file, meta);
    else if (ascii(head, 4, 4) === 'ftyp') await parseMp4(file, meta);
    else if (sig4 === 'RIFF' && ascii(head, 8, 4) === 'WAVE') await parseWav(file, meta);
    else if (sig4 === 'FORM' && /^AIF[FC]$/.test(ascii(head, 8, 4))) await parseAiff(file, meta);
    else if (sig4 === 'OggS') await parseOgg(file, meta);
    else if (head[0] === 0xff && (head[1] & 0xe0) === 0xe0) await parseMpeg(file, meta, 0);
  } catch (e) {
    console.warn('tag read failed', path, e);
  }
  const guess = guessFromPath(path);
  for (const k of ['title', 'artist', 'album', 'trackNo', 'discNo', 'year']) {
    if (!meta[k] && guess[k]) meta[k] = guess[k];
  }
  for (const k of ['title', 'artist', 'albumArtist', 'album', 'composer']) if (meta[k]) meta[k] = clean(meta[k]);
  if (!meta.codec) meta.codec = (path.split('.').pop() || '').toUpperCase();
  return meta;
}
