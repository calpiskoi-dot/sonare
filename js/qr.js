// QR codes for links, after ISO/IEC 18004: byte mode, error correction level L, up to version 20 (858 bytes).
// The mask is always number 0. Every mask is valid, and a login link is random enough not to need the best one.
const CHECKS = [7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28]; // check bytes per block, by version
const BLOCKS = [1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8];
const FORMAT = 0x77C4; // "level L, mask 0" with its own error correction

/** Bytes that fit in a version, data and check bytes together. */
function capacity(v) {
  const n = Math.floor(v / 7) + 2;
  return ((16 * v + 128) * v + 64 - (v > 1 ? (25 * n - 10) * n - 55 : 0) - (v > 6 ? 36 : 0)) >> 3;
}
const room = (v) => capacity(v) - CHECKS[v - 1] * BLOCKS[v - 1];

// ---------- Reed-Solomon check bytes, in GF(256) with the polynomial 0x11D ----------
function mul(a, b) {
  let z = 0;
  for (let i = 7; i >= 0; i--) z = (z << 1) ^ ((z >> 7) * 0x11D) ^ (((b >> i) & 1) * a);
  return z;
}
function checkBytes(data, n) {
  const gen = new Uint8Array(n), rest = new Uint8Array(n);
  gen[n - 1] = 1;
  for (let i = 0, root = 1; i < n; i++, root = mul(root, 2)) for (let j = 0; j < n; j++) gen[j] = mul(gen[j], root) ^ (j + 1 < n ? gen[j + 1] : 0);
  for (const b of data) {
    const f = b ^ rest[0];
    rest.copyWithin(0, 1);
    rest[n - 1] = 0;
    for (let i = 0; i < n; i++) rest[i] ^= mul(gen[i], f);
  }
  return rest;
}

/** The text with its header and padding, split into blocks, each with check bytes, and interleaved. */
function codewords(bytes, v) {
  let bits = '0100' + bytes.length.toString(2).padStart(v < 10 ? 8 : 16, '0') + [...bytes].map((b) => b.toString(2).padStart(8, '0')).join('') + '0000';
  bits = bits.slice(0, room(v) * 8);
  bits = bits.padEnd(Math.ceil(bits.length / 8) * 8, '0').padEnd(room(v) * 8, '1110110000010001');
  const data = Uint8Array.from(bits.match(/.{8}/g), (b) => parseInt(b, 2));
  const count = BLOCKS[v - 1], checks = CHECKS[v - 1], short = Math.floor(capacity(v) / count) - checks, long = capacity(v) % count;
  const blocks = [];
  for (let i = 0, at = 0; i < count; i++) { // the last blocks may be one byte longer
    const part = data.subarray(at, at += short + (i >= count - long ? 1 : 0));
    blocks.push([part, checkBytes(part, checks)]);
  }
  const out = [];
  for (const [kind, n] of [[0, short + 1], [1, checks]]) for (let i = 0; i < n; i++) for (const b of blocks) if (i < b[kind].length) out.push(b[kind][i]);
  return out;
}

/** Rows of 0 (light) and 1 (dark). */
export function qrMatrix(text) {
  const bytes = new TextEncoder().encode(text);
  let v = 1;
  while (v <= 20 && room(v) * 8 < 4 + (v < 10 ? 8 : 16) + bytes.length * 8) v++;
  if (v > 20) throw new Error('QR 코드로 만들기에는 너무 길어요');
  const size = v * 4 + 17, grid = Array.from({ length: size }, () => new Uint8Array(size)), fixed = Array.from({ length: size }, () => new Uint8Array(size));
  const set = (x, y, dark) => { grid[y][x] = dark; fixed[y][x] = 1; };
  const square = (cx, cy, r, light) => {
    for (let y = Math.max(0, cy - r); y <= Math.min(size - 1, cy + r); y++) for (let x = Math.max(0, cx - r); x <= Math.min(size - 1, cx + r); x++) set(x, y, !light.includes(Math.max(Math.abs(x - cx), Math.abs(y - cy))));
  };
  for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  for (const [x, y] of [[3, 3], [size - 4, 3], [3, size - 4]]) square(x, y, 4, [2, 4]);
  if (v > 1) {
    const n = Math.floor(v / 7) + 2, step = Math.ceil((v * 4 + 4) / (n * 2 - 2)) * 2, at = [6, ...Array.from({ length: n - 1 }, (_, i) => size - 7 - step * (n - 2 - i))];
    for (const y of at) for (const x of at) if (!(x === 6 && (y === 6 || y === size - 7)) && !(y === 6 && x === size - 7)) square(x, y, 2, [1]);
  }
  for (let i = 0; i < 15; i++) {
    const dark = (FORMAT >> i) & 1;
    if (i < 8) { set(8, i < 6 ? i : i + 1, dark); set(size - 1 - i, 8, dark); } else { set(i === 8 ? 7 : 14 - i, 8, dark); set(8, size - 15 + i, dark); }
  }
  set(8, size - 8, 1);
  if (v > 6) {
    let rest = v;
    for (let i = 0; i < 12; i++) rest = (rest << 1) ^ ((rest >> 11) * 0x1F25);
    for (let i = 0; i < 18; i++) { const a = size - 11 + (i % 3), b = Math.floor(i / 3), dark = ((v << 12 | rest) >> i) & 1; set(a, b, dark); set(b, a, dark); }
  }
  // the data runs up and down in columns two wide, from the right, around the fixed parts
  const data = codewords(bytes, v);
  let i = 0;
  for (let right = size - 1; right > 0; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) for (const x of [right, right - 1]) {
      const y = (right + 1) & 2 ? step : size - 1 - step;
      if (fixed[y][x]) continue;
      grid[y][x] = (((data[i >> 3] || 0) >> (7 - (i & 7))) & 1) ^ ((x + y) % 2 === 0);
      i++;
    }
  }
  return grid;
}

/** The code as a picture, with the white border that cameras need. */
export function qrSvg(text) {
  const grid = qrMatrix(text), n = grid.length + 8;
  const d = grid.map((row, y) => [...row.join('').matchAll(/1+/g)].map((m) => `M${m.index + 4} ${y + 4}h${m[0].length}v1h-${m[0].length}z`).join('')).join('');
  return `<svg viewBox="0 0 ${n} ${n}" role="img" aria-label="QR 코드" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h${n}v${n}H0z"/><path fill="#000" d="${d}"/></svg>`;
}
