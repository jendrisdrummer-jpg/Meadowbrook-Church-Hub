// A small QR code encoder, just enough for the two-step sign-in setup screen: byte mode, error
// correction level M, versions 1 to 10 (up to 213 bytes). No dependencies. The setup screen also
// shows the key as text and an "open in my authenticator app" link, so the code is a convenience.
//
// encodeQr(text) -> { version, size, rows }, where rows is `size` strings of "1" (dark) and "0".
// Written against ISO/IEC 18004; test/qr.test.js checks the output by reading it back.

// Error correction level M, per version: codewords of correction per block, then the blocks as
// [count, data codewords each] groups.
const M_TABLE = {
  1: [10, [[1, 16]]],
  2: [16, [[1, 28]]],
  3: [26, [[1, 44]]],
  4: [18, [[2, 32]]],
  5: [24, [[2, 43]]],
  6: [16, [[4, 27]]],
  7: [18, [[4, 31]]],
  8: [22, [[2, 38], [2, 39]]],
  9: [22, [[3, 36], [2, 37]]],
  10: [26, [[4, 43], [1, 44]]],
};
const ALIGN = { 1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50] };
export const MAX_VERSION = 10;
const FORMAT_M = 0; // the two format bits for level M

const dataCodewords = (v) => M_TABLE[v][1].reduce((n, [count, each]) => n + count * each, 0);
// Bytes that fit: 4 mode bits, an 8-bit length (16 from version 10), then 8 bits a byte.
export const capacity = (v) => Math.floor((dataCodewords(v) * 8 - 4 - (v >= 10 ? 16 : 8)) / 8);

// ---------------------------------------------------------------- Reed-Solomon over GF(256), x^8+x^4+x^3+x^2+1
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d; }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
}
const gfMul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

function generator(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    poly.forEach((c, j) => { next[j] ^= c; next[j + 1] ^= gfMul(c, EXP[i]); });
    poly = next;
  }
  return poly; // highest power first, leading 1
}

function remainder(data, degree) {
  const gen = generator(degree);
  const rem = new Array(degree).fill(0);
  for (const b of data) {
    const factor = b ^ rem.shift();
    rem.push(0);
    if (factor) for (let i = 0; i < degree; i++) rem[i] ^= gfMul(gen[i + 1], factor);
  }
  return rem;
}

// ---------------------------------------------------------------- the message
function dataBytes(bytes, version) {
  const bits = [];
  const put = (value, count) => { for (let i = count - 1; i >= 0; i--) bits.push((value >>> i) & 1); };
  put(0b0100, 4); // byte mode
  put(bytes.length, version >= 10 ? 16 : 8);
  for (const b of bytes) put(b, 8);
  const total = dataCodewords(version) * 8;
  put(0, Math.min(4, total - bits.length)); // terminator
  while (bits.length % 8) bits.push(0);
  const out = [];
  for (let i = 0; i < bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  for (let pad = 0xec; out.length < dataCodewords(version); pad ^= 0xec ^ 0x11) out.push(pad);
  return out;
}

// Splits the data into blocks, adds each block's correction codewords, and interleaves them.
function codewords(data, version) {
  const [ecLen, groups] = M_TABLE[version];
  const blocks = [];
  let at = 0;
  for (const [count, each] of groups) {
    for (let i = 0; i < count; i++) { blocks.push(data.slice(at, at + each)); at += each; }
  }
  const ecs = blocks.map((b) => remainder(b, ecLen));
  const out = [];
  for (let i = 0; i < Math.max(...blocks.map((b) => b.length)); i++) for (const b of blocks) if (i < b.length) out.push(b[i]);
  for (let i = 0; i < ecLen; i++) for (const e of ecs) out.push(e[i]);
  return out;
}

// ---------------------------------------------------------------- the grid
const sizeOf = (version) => 17 + 4 * version;

// Which modules belong to the fixed patterns (finders, timing, alignment, format and version areas), not the message.
export function functionMask(version) {
  const size = sizeOf(version);
  const f = Array.from({ length: size }, () => new Array(size).fill(false));
  const box = (x0, y0, w, h) => { for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) if (y >= 0 && y < size && x >= 0 && x < size) f[y][x] = true; };
  box(0, 0, 9, 9); box(size - 8, 0, 8, 9); box(0, size - 8, 9, 8); // finders, their gaps and the format bits beside them
  for (let i = 0; i < size; i++) { f[6][i] = true; f[i][6] = true; } // timing
  const a = ALIGN[version];
  for (const cy of a) for (const cx of a) {
    if ((cx === 6 && cy === 6) || (cx === 6 && cy === a.at(-1)) || (cx === a.at(-1) && cy === 6)) continue;
    box(cx - 2, cy - 2, 5, 5);
  }
  if (version >= 7) { box(size - 11, 0, 3, 6); box(0, size - 11, 6, 3); }
  return f;
}

function build(version, words, mask) {
  const size = sizeOf(version);
  const m = Array.from({ length: size }, () => new Array(size).fill(false));
  const set = (x, y, dark) => { if (x >= 0 && x < size && y >= 0 && y < size) m[y][x] = Boolean(dark); };
  for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const d = Math.max(Math.abs(dx), Math.abs(dy));
      set(cx + dx, cy + dy, d !== 2 && d !== 4);
    }
  }
  const a = ALIGN[version];
  for (const cy of a) for (const cx of a) {
    if ((cx === 6 && cy === 6) || (cx === 6 && cy === a.at(-1)) || (cx === a.at(-1) && cy === 6)) continue;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }
  // Format information (level M and the mask), written twice.
  let rem = (FORMAT_M << 3) | mask;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  const fmt = ((((FORMAT_M << 3) | mask) << 10) | rem) ^ 0x5412;
  const fb = (i) => (fmt >>> i) & 1;
  for (let i = 0; i <= 5; i++) set(8, i, fb(i));
  set(8, 7, fb(6)); set(8, 8, fb(7)); set(7, 8, fb(8));
  for (let i = 9; i < 15; i++) set(14 - i, 8, fb(i));
  for (let i = 0; i < 8; i++) set(size - 1 - i, 8, fb(i));
  for (let i = 8; i < 15; i++) set(8, size - 15 + i, fb(i));
  set(8, size - 8, true); // the always-dark module
  if (version >= 7) {
    let r = version;
    for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >>> 11) * 0x1f25);
    const vb = (version << 12) | r;
    for (let i = 0; i < 18; i++) {
      const bit = (vb >>> i) & 1;
      const p = size - 11 + (i % 3);
      const q = Math.floor(i / 3);
      set(p, q, bit); set(q, p, bit);
    }
  }
  // The message, two columns at a time, snaking up and down from the bottom right.
  const fixed = functionMask(version);
  let bit = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const y = ((right + 1) & 2) === 0 ? size - 1 - vert : vert;
        if (fixed[y][x]) continue;
        let dark = bit < words.length * 8 && ((words[bit >>> 3] >>> (7 - (bit & 7))) & 1) === 1;
        bit++;
        if (MASKS[mask](x, y)) dark = !dark;
        m[y][x] = dark;
      }
    }
  }
  return m;
}

const MASKS = [
  (x, y) => (x + y) % 2 === 0,
  (_x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

// The standard four penalty rules; the mask with the lowest score reads most reliably.
function penalty(m) {
  const size = m.length;
  let score = 0;
  const lines = [];
  for (let i = 0; i < size; i++) lines.push(m[i], m.map((row) => row[i]));
  for (const line of lines) {
    let run = 1;
    for (let i = 1; i <= size; i++) {
      if (i < size && line[i] === line[i - 1]) run++;
      else { if (run >= 5) score += 3 + (run - 5); run = 1; }
    }
    // 1:1:3:1:1 with four light modules on one side looks like a finder.
    const s = line.map((d) => (d ? '1' : '0')).join('');
    for (const p of ['10111010000', '00001011101']) for (let at = s.indexOf(p); at !== -1; at = s.indexOf(p, at + 1)) score += 40;
  }
  for (let y = 0; y < size - 1; y++) for (let x = 0; x < size - 1; x++) {
    if (m[y][x] === m[y][x + 1] && m[y][x] === m[y + 1][x] && m[y][x] === m[y + 1][x + 1]) score += 3;
  }
  const dark = m.reduce((n, row) => n + row.filter(Boolean).length, 0);
  const total = size * size;
  score += 10 * (Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1);
  return score;
}

export function encodeQr(text) {
  const bytes = [...Buffer.from(String(text), 'utf8')];
  let version = 1;
  while (version <= MAX_VERSION && capacity(version) < bytes.length) version++;
  if (version > MAX_VERSION) throw new RangeError(`That text is too long for the QR code (${bytes.length} bytes; the most is ${capacity(MAX_VERSION)}).`);
  const words = codewords(dataBytes(bytes, version), version);
  let best = null;
  for (let mask = 0; mask < 8; mask++) {
    const m = build(version, words, mask);
    const score = penalty(m);
    if (!best || score < best.score) best = { m, score, mask };
  }
  return { version, size: sizeOf(version), mask: best.mask, rows: best.m.map((row) => row.map((d) => (d ? '1' : '0')).join('')) };
}
