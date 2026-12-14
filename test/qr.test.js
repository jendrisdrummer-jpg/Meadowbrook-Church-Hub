// The small in-repo QR encoder (byte mode, level M, versions 1 to 10). Checked by reading the grid back the way a
// scanner would: format bits, unmasking, un-interleaving, and Reed-Solomon syndromes (a different route from the one
// the encoder takes to write it). It was also read by a real decoder (OpenCV) at every version while writing it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeQr, capacity, functionMask, MAX_VERSION } from '../server/qr.js';
import { otpauthUrl, newSecret, qrFor } from '../server/mfa.js';

const EC_M = { 1: [10, [[1, 16]]], 2: [16, [[1, 28]]], 3: [26, [[1, 44]]], 4: [18, [[2, 32]]], 5: [24, [[2, 43]]], 6: [16, [[4, 27]]], 7: [18, [[4, 31]]], 8: [22, [[2, 38], [2, 39]]], 9: [22, [[3, 36], [2, 37]]], 10: [26, [[4, 43], [1, 44]]] };
const MASK = [(x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0, (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0, (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0];

// GF(256) arithmetic for the check, built separately from the encoder's.
const exp = []; const log = [];
for (let i = 0, x = 1; i < 255; i++) { exp[i] = x; log[x] = i; x = (x << 1) ^ (x & 128 ? 0x11d : 0); }
const mul = (a, b) => (a && b ? exp[(log[a] + log[b]) % 255] : 0);
// A block (data then correction codewords) is valid when it evaluates to 0 at alpha^0 .. alpha^(ec-1).
const syndromesZero = (block, ec) => Array.from({ length: ec }, (_, i) => block.reduce((acc, c) => mul(acc, exp[i]) ^ c, 0)).every((s) => s === 0);

function readBack({ version, size, rows }) {
  const m = rows.map((r) => [...r].map((c) => c === '1'));
  // Format information, from the copy beside the top-left finder: 15 bits, BCH-protected, XOR 0x5412.
  const bits = [[8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8], [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]];
  const fmt = bits.reduce((acc, [x, y], i) => acc | (m[y][x] ? 1 << i : 0), 0) ^ 0x5412;
  let rem = fmt >>> 10;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  assert.equal(rem & 0x3ff, fmt & 0x3ff, 'format bits pass their BCH check');
  assert.equal(fmt >>> 13, 0, 'error correction level M');
  const mask = (fmt >>> 10) & 7;
  // The second copy of the format bits matches the first.
  const second = Array.from({ length: 15 }, (_, i) => (i < 8 ? m[8][size - 1 - i] : m[size - 15 + i][8]));
  assert.deepEqual(second.map(Number), bits.map(([x, y]) => Number(m[y][x])), 'both format copies agree');
  // Data modules in reading order, unmasked.
  const fixed = functionMask(version);
  const out = [];
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let v = 0; v < size; v++) for (let j = 0; j < 2; j++) {
      const x = right - j; const y = ((right + 1) & 2) === 0 ? size - 1 - v : v;
      if (!fixed[y][x]) out.push(m[y][x] !== MASK[mask](x, y));
    }
  }
  const words = Array.from({ length: Math.floor(out.length / 8) }, (_, i) => out.slice(i * 8, i * 8 + 8).reduce((a, b) => (a << 1) | Number(b), 0));
  const [ec, groups] = EC_M[version];
  const sizes = groups.flatMap(([n, d]) => Array(n).fill(d));
  const maxData = Math.max(...sizes);
  const blocks = sizes.map(() => []);
  let at = 0;
  for (let i = 0; i < maxData; i++) sizes.forEach((d, b) => { if (i < d) blocks[b].push(words[at++]); });
  const ecs = sizes.map(() => []);
  for (let i = 0; i < ec; i++) sizes.forEach((_d, b) => ecs[b].push(words[at++]));
  assert.equal(at, words.length - 0, 'every codeword is accounted for');
  blocks.forEach((d, b) => assert.ok(syndromesZero([...d, ...ecs[b]], ec), `block ${b} is a valid Reed-Solomon codeword`));
  // The message: mode 0100, a length, the bytes.
  const data = blocks.flat();
  const bitsOut = data.flatMap((c) => Array.from({ length: 8 }, (_, i) => (c >>> (7 - i)) & 1));
  const take = (n, from) => bitsOut.slice(from, from + n).reduce((a, b) => (a << 1) | b, 0);
  assert.equal(take(4, 0), 0b0100, 'byte mode');
  const lenBits = version >= 10 ? 16 : 8;
  const len = take(lenBits, 4);
  return Buffer.from(Array.from({ length: len }, (_, i) => take(8, 4 + lenBits + i * 8))).toString('utf8');
}

test('every version reads back to the text it was given, with valid correction codes', () => {
  for (let v = 1; v <= MAX_VERSION; v++) {
    for (const n of [capacity(v), Math.max(1, capacity(v) - 9)]) {
      const text = Array.from({ length: n }, (_, i) => String.fromCharCode(33 + ((i * 7 + v) % 90))).join('');
      const q = encodeQr(text);
      assert.equal(q.version, n === capacity(v) ? v : q.version);
      assert.ok(q.version <= v);
      assert.equal(q.size, 17 + 4 * q.version);
      assert.equal(q.rows.length, q.size);
      assert.ok(q.rows.every((r) => r.length === q.size && /^[01]+$/.test(r)));
      assert.equal(readBack(q), text, `version ${q.version}, ${n} bytes`);
    }
  }
});

test('the fixed patterns are in place: finders, timing and the dark module', () => {
  const q = encodeQr('hello');
  const at = (x, y) => q.rows[y][x] === '1';
  for (const [ox, oy] of [[0, 0], [q.size - 7, 0], [0, q.size - 7]]) {
    for (let d = 0; d < 7; d++) for (const [x, y] of [[ox + d, oy], [ox + d, oy + 6], [ox, oy + d], [ox + 6, oy + d]]) assert.ok(at(x, y), 'finder border');
    for (let dx = 2; dx <= 4; dx++) for (let dy = 2; dy <= 4; dy++) assert.ok(at(ox + dx, oy + dy), 'finder centre');
    assert.ok(!at(ox + 1, oy + 1) && !at(ox + 5, oy + 5), 'finder gap');
  }
  for (let i = 8; i < q.size - 8; i++) { assert.equal(at(i, 6), i % 2 === 0, 'timing row'); assert.equal(at(6, i), i % 2 === 0, 'timing column'); }
  assert.ok(at(8, q.size - 8), 'the always-dark module');
});

test('an authenticator link of realistic length fits, and text that is too long is refused', () => {
  const secret = newSecret();
  const link = otpauthUrl(secret, 'someone.with.a.long.name@church.example.org', 'Grace Community Church');
  const q = encodeQr(link);
  assert.ok(q.version <= 10);
  assert.equal(readBack(q), link);
  // A truly huge label still gives a code: the label is cut short for the picture only.
  const big = qrFor(secret, `${'a'.repeat(190)}@example.org`, 'A'.repeat(100));
  assert.ok(big && big.size <= 17 + 40);
  assert.throws(() => encodeQr('x'.repeat(capacity(MAX_VERSION) + 1)), RangeError);
  assert.equal(capacity(10), 213);
  assert.equal(readBack(encodeQr('Café ☕ naïve')), 'Café ☕ naïve', 'UTF-8 bytes');
});

test('the same text always gives the same code', () => {
  assert.deepEqual(encodeQr('otpauth://totp/x?secret=ABC').rows, encodeQr('otpauth://totp/x?secret=ABC').rows);
});
