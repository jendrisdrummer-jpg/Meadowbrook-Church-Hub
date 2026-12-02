// Website rework R6: photos. The picture checker (real files from a phone-like source, then hostile ones), the upload API (who may,
// what is kept, what is refused, the 500 limit, the demo), the picture files' own guarded route, and how the renderer draws
// photos, galleries and background photos (fixed classes only, never inline styles). Own database, fixed names, fake pictures
// built here or the small real ones in test/fixtures: nothing depends on today's date.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import http from 'node:http';
import zlib from 'node:zlib';
import { openDb, SCHEMA_VERSION } from '../server/db.js';
import { createApp } from '../server/index.js';
import { startSession } from '../server/auth.js';
import { inspectImage, ImageProblem, IMAGE_LIMITS } from '../server/site/images.js';
import { MAX_PHOTOS } from '../server/routes/site-images.js';
import { assetMap } from '../server/site/asset-map.js';
import { signFile, verifyFile, TOKEN_SECONDS } from '../server/site/file-token.js';
import { fixture, FIXTURES, SECRET } from './fixtures/site-images.js';
import { renderPage } from '../public/js/site/render.js';
import { cleanDoc, publishWarnings, LIMITS } from '../public/js/site/registry.js';
import * as ops from '../public/js/site/ops.js';
import { targetSize, pickProblem, MAX_PICK } from '../public/js/website/upload.js';
import { photoUrl, fileSize, descriptionState, rendererAssets, whereUsed, meterWords, sizeNote } from '../public/js/website/photos.js';

// ---------------------------------------------------------------- building pictures by hand

const crc = (buf) => { const b = Buffer.alloc(4); b.writeUInt32BE(zlib.crc32(buf)); return b; };
const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const t = Buffer.from(type, 'latin1'); return Buffer.concat([len, t, data, crc(Buffer.concat([t, data]))]); };
const SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
// A PNG with the stated size whose picture data is `bytes` of filler: valid in structure (the server never decodes pixels).
const fakePng = (w, h, bytes = 40, extra = []) => {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([SIG, chunk('IHDR', ihdr), ...extra, chunk('IDAT', Buffer.alloc(bytes, 7)), chunk('IEND', Buffer.alloc(0))]);
};
const pngChunks = (b) => { const out = []; for (let i = 8; i + 12 <= b.length;) { const n = b.readUInt32BE(i); out.push(b.toString('latin1', i + 4, i + 8)); i += 12 + n; } return out; };
const jpegMarkers = (b) => {
  const out = [];
  let i = 2;
  while (i < b.length) {
    const m = b[i + 1];
    out.push(m.toString(16));
    if (m === 0xd9) break;
    const len = b.readUInt16BE(i + 2);
    i += 2 + len;
    if (m === 0xda) { while (!(b[i] === 0xff && b[i + 1] !== 0x00 && !(b[i + 1] >= 0xd0 && b[i + 1] <= 0xd7))) i++; }
  }
  return out;
};
const webpChunks = (b) => { const out = []; for (let i = 12; i + 8 <= b.length;) { const n = b.readUInt32LE(i + 4); out.push(b.toString('latin1', i, i + 4)); i += 8 + n + (n & 1); } return out; };
const problem = (buf) => { try { inspectImage(buf); } catch (e) { assert.ok(e instanceof ImageProblem, `${e}`); return e.message; } return null; };
// Edits the stored size of a real JPEG (its frame header) to make a "big picture" without building one.
const jpegWithSize = (w, h) => { const b = Buffer.from(fixture('jpegProgressive')); const i = b.indexOf(Buffer.from([0xff, 0xc2])); b.writeUInt16BE(h, i + 5); b.writeUInt16BE(w, i + 7); return b; };

// ---------------------------------------------------------------- the checker: real pictures

test('checker: real JPEG, PNG and WebP files pass and keep their size; nothing but the picture is kept', () => {
  for (const [name, ext] of [['jpegExif', 'jpg'], ['jpegProgressive', 'jpg'], ['jpegGray', 'jpg'], ['pngText', 'png'], ['pngPlain', 'png'], ['webpExif', 'webp'], ['webpLossless', 'webp'], ['webpAlpha', 'webp']]) {
    const r = inspectImage(fixture(name));
    assert.equal(r.ext, ext, name);
    assert.deepEqual([r.width, r.height], [40, 30], name);
    assert.ok(r.clean.length <= fixture(name).length, `${name} is never bigger`);
    assert.ok(!r.clean.includes(SECRET), `${name}: the hidden text is gone`);
    assert.ok(!r.clean.includes('Exif') && !r.clean.includes('XMP') && !r.clean.includes('http://ns.adobe.com'), `${name}: no EXIF or XMP left`);
  }
});

test('checker: a phone photo’s EXIF (with GPS), colour profile and comment are stripped from the JPEG; the picture data is untouched', () => {
  const src = fixture('jpegExif');
  assert.ok(src.includes(SECRET) && src.includes('Exif'), 'the fixture really carries them');
  const r = inspectImage(src);
  assert.ok(!r.clean.includes(SECRET) && !r.clean.includes('ICC_PROFILE') && !r.clean.includes('Exif'));
  const kept = jpegMarkers(r.clean).filter((m) => /^e|^fe/.test(m) && m !== 'ee');
  assert.deepEqual(kept, [], 'no APPn and no comment segments');
  assert.ok(jpegMarkers(r.clean).includes('da') && jpegMarkers(r.clean).at(-1) === 'd9');
  // The compressed picture is copied byte for byte.
  const scan = (b) => b.subarray(b.indexOf(Buffer.from([0xff, 0xda])));
  assert.ok(scan(src).equals(scan(r.clean)), 'scan data is identical');
});

test('checker: PNG text, EXIF and profile chunks are dropped; the header, palette and picture chunks stay; web sets only the allowed list', () => {
  assert.ok(pngChunks(fixture('pngText')).some((c) => ['tEXt', 'iTXt', 'eXIf', 'iCCP'].includes(c)), 'the fixture carries them');
  const out = pngChunks(inspectImage(fixture('pngText')).clean);
  assert.deepEqual(out.filter((c) => !['IHDR', 'PLTE', 'tRNS', 'IDAT', 'IEND', 'sRGB', 'gAMA', 'cHRM', 'sBIT'].includes(c)), []);
  assert.equal(out[0], 'IHDR'); assert.equal(out.at(-1), 'IEND'); assert.ok(out.includes('IDAT'));
});

test('checker: WebP EXIF, XMP and colour profile are dropped, with sizes rewritten so the file still decodes as RIFF', () => {
  assert.ok(webpChunks(fixture('webpExif')).some((c) => ['EXIF', 'XMP ', 'ICCP'].includes(c)), 'the fixture carries them');
  const r = inspectImage(fixture('webpExif'));
  assert.deepEqual(webpChunks(r.clean).filter((c) => !['VP8X', 'ALPH', 'VP8 ', 'VP8L'].includes(c)), []);
  assert.equal(r.clean.readUInt32LE(4), r.clean.length - 8, 'the RIFF size matches');
  assert.equal(r.clean.toString('latin1', 8, 12), 'WEBP');
  const a = inspectImage(fixture('webpAlpha'));
  assert.ok(webpChunks(a.clean).includes('ALPH') || webpChunks(a.clean).includes('VP8L'), 'transparency is kept');
});

test('checker: anything after the end of the picture is dropped (a script or a second picture tucked on the end)', () => {
  for (const [name, tail] of [['jpegExif', Buffer.from('<script>alert(1)</script>GPS')], ['pngPlain', Buffer.from('<html>tail')]]) {
    const r = inspectImage(Buffer.concat([fixture(name), tail]));
    assert.ok(!r.clean.includes('<script>') && !r.clean.includes('<html>'), name);
  }
  const w = Buffer.concat([fixture('webpAlpha'), Buffer.from('<script>x</script>')]);
  assert.ok(!inspectImage(w).clean.includes('<script>'));
});

test('checker: an animated PNG keeps only its first still frame; an animated WebP is refused', () => {
  const apng = fakePng(40, 30, 40, [chunk('acTL', Buffer.alloc(8, 1)), chunk('fcTL', Buffer.alloc(26, 2))]);
  assert.ok(pngChunks(apng).includes('acTL'));
  assert.ok(!pngChunks(inspectImage(apng).clean).some((c) => ['acTL', 'fcTL', 'fdAT'].includes(c)));
  assert.match(problem(fixture('webpAnimated')), /Animated/);
});

// ---------------------------------------------------------------- the checker: hostile files

test('checker: type spoofing. The first bytes decide, not a name or a content type', () => {
  assert.match(problem(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')), /isn’t a photo/);
  assert.match(problem(Buffer.from('<!DOCTYPE html><html><script>1</script>')), /isn’t a photo/);
  assert.match(problem(Buffer.from('<?xml version="1.0"?><svg/>')), /isn’t a photo/);
  assert.match(problem(Buffer.from('GIF89a......')), /GIF/);
  assert.match(problem(fixture('gif')), /GIF/);
  assert.match(problem(Buffer.from('MZ\x90\x00 an executable')), /isn’t a JPEG, PNG or WebP/);
  assert.match(problem(Buffer.from('%PDF-1.7 hello')), /isn’t a JPEG, PNG or WebP/);
  const ftyp = (brand) => Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from(`ftyp${brand}`, 'latin1'), Buffer.alloc(12)]);
  assert.match(problem(ftyp('heic')), /HEIC/);
  assert.match(problem(ftyp('avif')), /AVIF/);
  assert.match(problem(Buffer.alloc(0)), /Choose/);
  assert.match(problem(Buffer.alloc(3, 0xff)), /isn’t a JPEG|damaged/);
  // A picture's start with something else after it is not a picture.
  assert.match(problem(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from('<script>alert(1)</script>')])), /damaged/);
});

test('checker: truncated, damaged and lying files are refused with a kind sentence', () => {
  for (const name of ['jpegExif', 'jpegProgressive', 'pngPlain', 'pngText', 'webpAlpha', 'webpExif']) {
    const b = fixture(name);
    for (const cut of [20, Math.floor(b.length / 2), b.length - 3]) assert.match(problem(b.subarray(0, cut)) || 'accepted', /damaged|isn’t a/, `${name} cut at ${cut}`);
  }
  const bad = Buffer.from(fixture('pngPlain')); bad[bad.length - 20] ^= 0xff; // a flipped bit in the picture data: its checksum fails
  assert.match(problem(bad), /damaged/);
  const lie = Buffer.from(fixture('webpAlpha')); // VP8X says a different size from the picture inside
  const x = lie.indexOf('VP8X');
  if (x > 0) { lie.writeUIntLE(5, x + 12, 3); assert.match(problem(lie), /damaged/); }
  const arith = Buffer.from(fixture('jpegProgressive')); arith[arith.indexOf(Buffer.from([0xff, 0xc2])) + 1] = 0xc9; // arithmetic coding
  assert.match(problem(arith), /kind of JPEG/);
});

test('checker: pixel sizes are capped (the long side, the total, and too small)', () => {
  assert.equal(problem(jpegWithSize(2560, 1000)), null, 'at the cap');
  assert.match(problem(jpegWithSize(2561, 100)), /larger than we keep/);
  assert.match(problem(jpegWithSize(40000, 40000)), /larger than we keep/);
  assert.match(problem(jpegWithSize(2560, 2560)), /larger than we keep/, 'too many pixels in all');
  assert.match(problem(fakePng(4, 4)), /too small/);
  assert.match(problem(fakePng(0, 10)), /damaged|too small/);
  assert.equal(problem(fakePng(2560, 2000)), null);
  assert.match(problem(fakePng(9000, 9000)), /larger than we keep/);
});

// ---------------------------------------------------------------- the API

let server, base, db, upDir;
const cookies = {};
const U = {};

before(async () => {
  db = openDb(':memory:');
  upDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-siteimg-'));
  server = createApp({ db, uploadDir: upDir }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  db.exec(`INSERT INTO campuses (id, name, short_name, timezone, sort) VALUES (1, 'North Campus', 'North', 'America/Chicago', 1), (2, 'South Campus', 'South', 'America/Chicago', 2);
    INSERT INTO settings (key, value) VALUES ('church_name', '"Test Church"');`);
  for (const [key, role, campuses, flag] of [['admin', 'admin', null, 0], ['north', 'admin', '[1]', 0], ['northSwitch', 'admin', '[1]', 1], ['staff', 'staff', null, 0], ['vol', 'volunteer', null, 0], ['volFlag', 'volunteer', null, 1], ['gone', 'volunteer', null, 1]]) {
    const id = Number(db.prepare('INSERT INTO users (email, role, campus_ids, site_editor) VALUES (?, ?, ?, ?)').run(`${key}@mb.org`, role, campuses, flag).lastInsertRowid);
    U[key] = id;
    startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies[key] = v.split(';')[0]; } }, id);
  }
  db.prepare('UPDATE users SET active = 0 WHERE id = ?').run(U.gone);
});
after(() => { server.close(); fs.rmSync(upDir, { recursive: true, force: true }); });

async function api(who, method, url, body, headers = {}) {
  const res = await fetch(base + '/api' + url, { method, headers: { 'content-type': 'application/json', 'x-mb': '1', ...(cookies[who] ? { cookie: cookies[who] } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text() };
}
// A picture upload: raw bytes, one size per request.
async function send(who, query, buf, type = 'image/jpeg', headers = {}) {
  const res = await fetch(`${base}/api/site/images?${query}`, { method: 'POST', headers: { 'content-type': type, 'x-mb': '1', ...(cookies[who] ? { cookie: cookies[who] } : {}), ...headers }, body: buf });
  return { status: res.status, data: res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text() };
}
const file = async (who, p) => { const res = await fetch(base + p, { headers: cookies[who] ? { cookie: cookies[who] } : {} }); return { status: res.status, headers: res.headers, buf: Buffer.from(await res.arrayBuffer()) }; };
const audits = (action) => db.prepare('SELECT user_id, detail FROM audit_log WHERE action = ? ORDER BY id').all(action).map((a) => ({ ...a, d: JSON.parse(a.detail) }));
const siteDir = () => path.join(upDir, 'site');
const stored = () => (fs.existsSync(siteDir()) ? fs.readdirSync(siteDir()).sort() : []);
const reset = () => { db.exec("DELETE FROM site_assets; DELETE FROM site_pages; DELETE FROM audit_log WHERE action LIKE 'site.%'"); fs.rmSync(siteDir(), { recursive: true, force: true }); };

test('migration 52 adds what a photo needs to site_assets and nothing existing is changed', () => {
  assert.ok(SCHEMA_VERSION >= 52, 'photos are the 52nd migration; later ones may follow');
  const cols = db.prepare('PRAGMA table_info(site_assets)').all().map((c) => c.name);
  for (const c of ['id', 'name', 'width', 'height', 'bytes', 'alt', 'uploaded_by', 'created_at', 'ext', 'small_ext', 'small_bytes', 'title', 'decorative', 'focal_x', 'focal_y', 'crop', 'rev']) assert.ok(cols.includes(c), c);
});

// Every photo route, once. `id` is a real photo made first.
test('every photo route: signed out 401; no switch 403; admins and the switch allowed; writes need the app header', async () => {
  const made = await send('admin', 'size=1920&name=probe.jpg', fixture('jpegExif'));
  assert.equal(made.status, 201);
  const id = made.data.id;
  const routes = [['GET', '/site/images'], ['GET', `/site/images/${id}`], ['PATCH', `/site/images/${id}`, { description: 'x' }], ['DELETE', `/site/images/${id}`]];
  for (const [m, u, b] of routes) {
    assert.equal((await api(null, m, u, b)).status, 401, `${m} ${u} signed out`);
    for (const who of ['staff', 'vol', 'gone', 'north']) { const s = (await api(who, m, u, b)).status; assert.ok(s === 403 || s === 401, `${m} ${u} as ${who} gave ${s}`); }
  }
  // Uploads too: nothing is written for a refused caller.
  const files = stored().length;
  for (const who of [null, 'staff', 'vol', 'gone', 'north']) { const s = (await send(who, 'size=1920', fixture('jpegExif'))).status; assert.ok(s === 401 || s === 403, `upload as ${who} gave ${s}`); }
  assert.equal(stored().length, files);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM site_assets').get().n, 1);
  // No app header: refused before it reaches the route.
  for (const [m, u, b] of [['POST', '/site/images?size=1920', null], ...routes.filter(([x]) => x !== 'GET')]) {
    const res = await fetch(base + '/api' + u, { method: m, headers: { 'content-type': m === 'POST' ? 'image/jpeg' : 'application/json', cookie: cookies.admin }, body: m === 'POST' ? fixture('jpegExif') : b ? JSON.stringify(b) : undefined });
    assert.equal(res.status, 403, `${m} ${u} without x-mb`);
  }
  for (const who of ['admin', 'northSwitch', 'volFlag']) for (const [m, u] of routes.filter(([x]) => x === 'GET')) assert.equal((await api(who, m, u)).status, 200, `${m} ${u} as ${who}`);
  assert.equal((await api('volFlag', 'PATCH', `/site/images/${id}`, { description: 'A flagged volunteer may edit' })).status, 200);
  reset();
});

test('upload: both sizes are kept, only those (never the original), under random names that ignore the file name sent', async () => {
  reset();
  const big = await send('admin', 'size=1920&name=' + encodeURIComponent('../../etc/passwd; evil.php.jpg'), fixture('jpegExif'), 'image/jpeg', {});
  assert.equal(big.status, 201);
  const a = big.data;
  assert.match(a.name, /^[0-9a-f]{18}$/, 'a random name');
  assert.equal(a.title, 'passwd; evil.php', 'the shown name is only the last part of what was sent, never a path');
  assert.deepEqual([a.width, a.height, a.small, a.description, a.decorative, a.focal, a.crop, a.needs_description], [40, 30, false, '', false, [50, 50], '', true]);
  assert.ok(!('uploaded_by' in a) && !JSON.stringify(a).includes('@'), 'nothing about who uploaded');
  assert.deepEqual(stored(), [`${a.name}-1920.jpg`]);
  const small = await send('admin', `size=800&asset=${a.id}`, fixture('jpegProgressive'));
  assert.equal(small.status, 200);
  assert.equal(small.data.small, true);
  assert.deepEqual(stored(), [`${a.name}-1920.jpg`, `${a.name}-800.jpg`], 'two files per photo and nothing else');
  assert.ok(!stored().some((f) => /evil|passwd|probe/.test(f)));
  // What is on disk is the cleaned picture (no EXIF, no hidden text), not the upload.
  for (const f of stored()) { const b = fs.readFileSync(path.join(siteDir(), f)); assert.ok(!b.includes(SECRET) && !b.includes('Exif'), f); }
  assert.deepEqual(audits('site.image').map((x) => x.d.action), ['add', 'small']);
  assert.equal(audits('site.image')[0].user_id, U.admin);
  assert.ok(!JSON.stringify(audits('site.image')).includes('SECRET'));
});

test('upload: type spoofing is decided by the bytes, whatever the content type or file name says', async () => {
  reset();
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>');
  for (const type of ['image/jpeg', 'image/png', 'image/webp', 'application/octet-stream', 'text/html', 'image/svg+xml']) {
    const r = await send('admin', 'size=1920&name=photo.jpg', svg, type);
    assert.equal(r.status, 400, type);
    assert.match(r.data.error, /isn’t a photo/);
  }
  assert.equal((await send('admin', 'size=1920', fixture('gif'), 'image/png')).status, 400);
  assert.equal((await send('admin', 'size=1920', Buffer.from('<?php echo 1;'), 'image/jpeg')).status, 400);
  assert.equal((await send('admin', 'size=1920', Buffer.from('MZ\x90'), 'image/jpeg')).status, 400);
  assert.deepEqual(stored(), [], 'nothing stored for any of them');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM site_assets').get().n, 0);
  // A real picture is accepted even with a wrong content type: the bytes are what count.
  assert.equal((await send('admin', 'size=1920', fixture('pngPlain'), 'text/plain')).status, 201);
  assert.equal((await send('admin', 'size=1920', Buffer.from('{"a":1}'), 'application/json')).status, 400, 'a JSON body is not a picture');
  assert.equal((await send('admin', 'size=640', fixture('pngPlain'))).status, 400, 'an unknown size');
  assert.equal((await send('admin', '', fixture('pngPlain'))).status, 400);
  assert.equal((await send('admin', 'size=1920', Buffer.alloc(0))).status, 400, 'empty');
});

test('upload: too big a file, too big once shrunk, too many pixels, and a small copy that is another picture', async () => {
  reset();
  const huge = Buffer.concat([fixture('jpegExif'), Buffer.alloc(IMAGE_LIMITS.uploadBytes, 1)]);
  const r = await send('admin', 'size=1920', huge);
  assert.equal(r.status, 413);
  assert.match(r.data.error, /bigger than 10 MB/);
  const heavy = await send('admin', 'size=1920', fakePng(1000, 800, 4.5 * 1024 * 1024));
  assert.equal(heavy.status, 400);
  assert.match(heavy.data.error, /still too heavy/);
  assert.equal((await send('admin', 'size=1920', fakePng(3000, 2000))).status, 400);
  assert.equal((await send('admin', 'size=1920', jpegWithSize(40000, 40000))).status, 400);
  assert.deepEqual(stored(), []);
  const ok = await send('admin', 'size=1920', fakePng(1920, 1280, 50));
  assert.equal(ok.status, 201);
  assert.equal((await send('admin', `size=800&asset=${ok.data.id}`, fakePng(800, 800))).status, 400, 'a square is not the same picture as a 3:2');
  assert.equal((await send('admin', `size=800&asset=${ok.data.id}`, fakePng(1920, 1280))).status, 400, 'the small copy is small');
  assert.equal((await send('admin', 'size=800&asset=9999', fakePng(800, 533))).status, 404);
  assert.equal((await send('admin', `size=800&asset=${ok.data.id}`, fakePng(800, 533))).status, 200);
  assert.equal((await send('admin', `size=800&asset=${ok.data.id}`, fakePng(800, 534))).status, 200, 'a pixel of rounding is fine');
});

test('the photo library holds 500; a kind message when full that suggests deleting; deleting one makes room', async () => {
  reset();
  const ins = db.prepare("INSERT INTO site_assets (name, width, height, bytes, ext, title) VALUES (?, 40, 30, 100, 'png', 'Filler')");
  db.exec('BEGIN');
  for (let i = 0; i < MAX_PHOTOS - 1; i++) ins.run(`filler${String(i).padStart(4, '0')}`);
  db.exec('COMMIT');
  const last = await send('admin', 'size=1920', fixture('pngPlain'));
  assert.equal(last.status, 201, 'the 500th fits');
  const list = (await api('admin', 'GET', '/site/images')).data;
  assert.equal(list.count, 500); assert.equal(list.limit, 500);
  assert.equal(meterWords(list.count, list.limit), '500 of 500 photos');
  const full = await send('admin', 'size=1920', fixture('pngPlain'));
  assert.equal(full.status, 400);
  assert.match(full.data.error, /library is full \(500 of 500\)/);
  assert.match(full.data.error, /Delete photos you aren’t using/);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM site_assets').get().n, 500);
  assert.equal(stored().length, 1, 'no file was written for the refused one');
  assert.equal((await api('admin', 'DELETE', `/site/images/${last.data.id}`)).status, 200);
  assert.equal((await send('admin', 'size=1920', fixture('pngPlain'))).status, 201, 'room again');
  // Replacing a file never needs room.
  db.exec("INSERT INTO site_assets (name, width, height, bytes, ext, title) VALUES ('fillerzzzz', 40, 30, 100, 'png', 'x')");
  const rid = (await api('admin', 'GET', '/site/images')).data.items[0].id;
  assert.equal((await send('admin', `size=1920&replace=${rid}`, fixture('pngPlain'))).status, 200);
});

test('the demo takes no photo uploads, with a kind message, and writes nothing', async () => {
  reset();
  const was = process.env.MB_PUBLIC_DEMO;
  process.env.MB_PUBLIC_DEMO = '1';
  try {
    const r = await send('admin', 'size=1920', fixture('jpegExif'));
    assert.equal(r.status, 403);
    assert.match(r.data.error, /demo/i);
    assert.match(r.data.error, /On your own Hub you can add photos/);
  } finally { if (was === undefined) delete process.env.MB_PUBLIC_DEMO; else process.env.MB_PUBLIC_DEMO = was; }
  assert.deepEqual(stored(), []);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM site_assets').get().n, 0);
  assert.equal((await send('admin', 'size=1920', fixture('jpegExif'))).status, 201, 'and it works again when the demo is off');
});

test('the files are served only to the website team, with a fixed type and safe headers; the open /uploads folder never reaches them', async () => {
  reset();
  const a = (await send('admin', 'size=1920&name=lobby.jpg', fixture('jpegExif'))).data;
  await send('admin', `size=800&asset=${a.id}`, fixture('pngPlain'));
  const big = await file('admin', `/uploads/site/${a.name}-1920?v=${a.rev}`);
  assert.equal(big.status, 200);
  assert.equal(big.headers.get('content-type'), 'image/jpeg');
  assert.equal(big.headers.get('x-content-type-options'), 'nosniff');
  assert.match(big.headers.get('content-security-policy'), /default-src 'none'/);
  assert.match(big.headers.get('content-security-policy'), /sandbox/);
  assert.match(big.headers.get('cache-control'), /private.*immutable/);
  assert.ok(!big.buf.includes(SECRET), 'what is served has no hidden text');
  const small = await file('admin', `/uploads/site/${a.name}-800`);
  assert.equal(small.headers.get('content-type'), 'image/png', 'each size is served as what it is');
  assert.match(small.headers.get('cache-control'), /max-age=60/, 'no version in the address: a short cache');
  assert.equal((await file('volFlag', `/uploads/site/${a.name}-800`)).status, 200);
  assert.equal((await file('northSwitch', `/uploads/site/${a.name}-800`)).status, 200);
  for (const who of [null, 'staff', 'vol', 'gone', 'north']) assert.ok([401, 403].includes((await file(who, `/uploads/site/${a.name}-800`)).status), `as ${who}`);
  // Not through the generic folder either (it is for signed-in volunteers, and must not hold the website's files).
  for (const p of [`/uploads/site/${a.name}-1920.jpg`, `/uploads/SITE/${a.name}-1920.jpg`, `/uploads/%73ite/${a.name}-1920.jpg`, `/uploads/./site/${a.name}-1920.jpg`, `/uploads/x/../site/${a.name}-1920.jpg`]) {
    const raw = await new Promise((resolve, reject) => { const q = http.request({ host: '127.0.0.1', port: server.address().port, path: p, headers: { cookie: cookies.vol } }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); }); q.on('error', reject); q.end(); });
    assert.ok([403, 404].includes(raw), `${p} gave ${raw}`);
  }
  // Only well-formed names of photos that exist; nothing else in the folder can be named.
  for (const bad of ['../../../etc/passwd', 'x-800', `${a.name}-1000`, `${a.name}-800.jpg`, `${a.name}`, '%2e%2e%2f%2e%2e%2fetc%2fpasswd-800', 'ABCDEF0123456789AB-800']) assert.equal((await file('admin', `/uploads/site/${bad}`)).status, 404, bad);
  // A photo with no small copy answers the small address with the big file.
  const b = (await send('admin', 'size=1920', fixture('pngPlain'))).data;
  const fallback = await file('admin', `/uploads/site/${b.name}-800`);
  assert.equal(fallback.status, 200); assert.equal(fallback.headers.get('content-type'), 'image/png');
});

test('signed photo links: one photo, a few hours, no editor needed; anything else is refused', async () => {
  reset();
  const a = (await send('admin', 'size=1920&name=one.png', fixture('pngPlain'))).data;
  const b = (await send('admin', 'size=1920&name=two.png', fixture('pngPlain'))).data;
  assert.match(a.token, /^\d{9,12}-[0-9a-f]{32}$/);
  assert.ok(verifyFile(db, a.name, a.token));
  assert.ok(!verifyFile(db, b.name, a.token), 'a link for one photo never opens another');
  const now = Date.now();
  const old = signFile(db, a.name, now - (TOKEN_SECONDS + 5) * 1000);
  assert.ok(!verifyFile(db, a.name, old), 'expired');
  assert.ok(verifyFile(db, a.name, signFile(db, a.name, now), now));
  assert.ok(!verifyFile(db, a.name, signFile(db, a.name, now), now + (TOKEN_SECONDS + 5) * 1000));
  const [exp, sig] = a.token.split('-');
  for (const bad of [`${Number(exp) + 100000}-${sig}`, `${exp}-${sig.replace(/.$/, sig.endsWith('0') ? '1' : '0')}`, `${exp}`, '', 'x', `${exp}-${sig}00`, null, undefined, 5, ['a']]) assert.ok(!verifyFile(db, a.name, bad), String(bad));
  // The file route with no cookie at all: the signed address works, nothing else does.
  assert.equal((await file(null, `/uploads/site/${a.name}-1920?v=1&t=${a.token}`)).status, 200);
  assert.equal((await file(null, `/uploads/site/${a.name}-800?t=${a.token}`)).status, 200, 'the small address falls back to the big file');
  for (const p of [`/uploads/site/${a.name}-1920`, `/uploads/site/${a.name}-1920?t=${old}`, `/uploads/site/${b.name}-1920?t=${a.token}`, `/uploads/site/${a.name}-1920?t=${exp}-${'0'.repeat(32)}`]) assert.equal((await file(null, p)).status, 401, p);
  assert.equal((await file('vol', `/uploads/site/${b.name}-1920?t=${a.token}`)).status, 403, 'signed in without the switch and a link for another photo');
  assert.equal((await file('vol', `/uploads/site/${a.name}-1920?t=${a.token}`)).status, 200, 'the link itself is enough');
  const stolen = await file(null, `/uploads/site/${a.name}-1920?t=${a.token}`);
  assert.match(stolen.headers.get('cache-control'), /private/); assert.equal(stolen.headers.get('x-robots-tag'), 'noindex, nofollow');
  // Only an editor is handed links: the list needs the switch, and the preview needs it too.
  assert.equal((await api('vol', 'GET', '/site/images')).status, 403);
  assert.equal((await fetch(`${base}/site-preview/`)).status, 401);
  // The key lives in the church's settings, is made once and is not offered by the settings route.
  assert.match(JSON.parse(db.prepare("SELECT value FROM settings WHERE key = 'site_file_key'").get().value), /^[0-9a-f]{64}$/);
  const s = (await api('admin', 'GET', '/settings')).data;
  assert.ok(!JSON.stringify(s).includes('site_file_key'));
});

test('describe a photo: description, decoration only, focus point, crop and name are checked, and the change is audited', async () => {
  reset();
  const a = (await send('admin', 'size=1920&name=hall.png', fixture('pngPlain'))).data;
  const patch = (body, who = 'admin') => api(who, 'PATCH', `/site/images/${a.id}`, body);
  const ok = await patch({ description: '  Families talking in the lobby  ', focal: [25, 75], crop: '16-9', title: 'Lobby' });
  assert.equal(ok.status, 200);
  assert.deepEqual([ok.data.description, ok.data.focal, ok.data.crop, ok.data.title, ok.data.needs_description], ['Families talking in the lobby', [25, 75], '16-9', 'Lobby', false]);
  assert.equal((await patch({ decorative: true, description: '' })).data.needs_description, false, 'decoration needs no description');
  assert.equal((await patch({ decorative: false })).data.needs_description, true, 'and without it, a photo with no words needs them');
  for (const bad of [{ description: 'x'.repeat(201) }, { description: 5 }, { focal: [101, 0] }, { focal: [-1, 5] }, { focal: [1.5, 2] }, { focal: ['1', '2'] }, { focal: [1] }, { focal: 'x' }, { crop: 'circle' }, { crop: 'wide' }, { decorative: 'yes' }, { title: '' }, { title: '   ' }, { title: 7 }]) {
    assert.equal((await patch(bad)).status, 400, JSON.stringify(bad));
  }
  assert.equal((await patch([1, 2])).status, 200, 'an array is ignored like no changes');
  assert.equal((await api('admin', 'PATCH', '/site/images/9999', { description: 'x' })).status, 404);
  assert.equal((await api('admin', 'PATCH', '/site/images/abc', { description: 'x' })).status, 400);
  const row = db.prepare('SELECT alt, decorative, focal_x, focal_y, crop, title FROM site_assets WHERE id = ?').get(a.id);
  assert.deepEqual({ ...row }, { alt: '', decorative: 0, focal_x: 25, focal_y: 75, crop: '16-9', title: 'Lobby' });
  const log = audits('site.image').filter((x) => x.d.action === 'update');
  assert.ok(log.length >= 3);
  assert.deepEqual(log[0].d.changed.sort(), ['alt', 'crop', 'focal_x', 'focal_y', 'title']);
  assert.ok(log.every((x) => x.user_id === U.admin));
  // Hostile words are plain text: control characters go, and the API never returns markup unescaped (the screen escapes it).
  const evil = await patch({ description: '<img src=x onerror=alert(1)>‮\u0000 hi' });
  assert.equal(evil.status, 200);
  assert.ok(!/[\u0000‮]/.test(evil.data.description));
});

test('replace a photo: same shape only, the description stays, the version changes and the old files go', async () => {
  reset();
  const a = (await send('admin', 'size=1920&name=a.png', fakePng(1200, 800))).data;
  await send('admin', `size=800&asset=${a.id}`, fakePng(800, 533));
  await api('admin', 'PATCH', `/site/images/${a.id}`, { description: 'Keep me', focal: [10, 90] });
  const odd = await send('admin', `size=1920&replace=${a.id}`, fakePng(600, 1200));
  assert.equal(odd.status, 400);
  assert.match(odd.data.error, /different shape/);
  assert.equal((await send('admin', 'size=1920&replace=9999', fakePng(1200, 800))).status, 404);
  const done = await send('admin', `size=1920&replace=${a.id}`, fixture('jpegExif').length ? Buffer.from(jpegWithSize(1300, 850)) : null);
  assert.equal(done.status, 200);
  assert.deepEqual([done.data.description, done.data.focal, done.data.rev, done.data.small, done.data.width], ['Keep me', [10, 90], 2, false, 1300]);
  assert.deepEqual(stored(), [`${a.name}-1920.jpg`], 'the old big file (a PNG) and the old small one are gone');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM site_assets').get().n, 1);
  assert.equal(audits('site.image').at(-1).d.action, 'replace');
});

test('delete: refused while a page, a gallery or a background uses the photo (and says where), allowed after, files removed', async () => {
  reset();
  const [a, b, c, d] = [];
  const mk = async () => (await send('admin', 'size=1920', fixture('pngPlain'))).data;
  const photos = [await mk(), await mk(), await mk(), await mk()];
  const page = await api('admin', 'POST', '/site/pages', { title: 'Kids', slug: 'kids', template: 'blank' });
  const home = await api('admin', 'POST', '/site/pages', { title: 'Home', slug: '', template: 'blank' });
  const sec = (blocks, extra = {}) => ({ variant: 'stack', scheme: 'light', blocks, ...extra });
  const doc = { v: 1, sections: [
    sec([{ type: 'image', props: { asset: photos[0].name, alt: 'x' }, style: {} }, { type: 'columns', props: { ratio: '1-1', cols: [[{ type: 'gallery', props: { photos: [{ asset: photos[1].name, alt: 'g' }] }, style: {} }], []] }, style: {} }]),
    sec([], { bg: { asset: photos[2].name, focal: [50, 50], overlay: { tone: 'black', opacity: 40 } } }),
  ] };
  assert.equal((await api('admin', 'PUT', `/site/pages/${page.data.id}/draft`, { doc, rev: 1 })).status, 200);
  const home2 = await api('admin', 'GET', `/site/pages/${home.data.id}`);
  assert.equal((await api('admin', 'PUT', `/site/pages/${home.data.id}/draft`, { doc: { v: 1, sections: [sec([{ type: 'image', props: { asset: photos[0].name }, style: {} }])] }, rev: home2.data.draft_rev })).status, 200);
  const list = (await api('admin', 'GET', '/site/images')).data;
  const byName = Object.fromEntries(list.items.map((i) => [i.name, i]));
  assert.deepEqual(byName[photos[0].name].used_on.map((p) => p.title).sort(), ['Home', 'Kids']);
  assert.deepEqual(byName[photos[1].name].used_on.map((p) => p.title), ['Kids'], 'in a gallery inside a column');
  assert.deepEqual(byName[photos[2].name].used_on.map((p) => p.title), ['Kids'], 'as a background');
  assert.deepEqual(byName[photos[3].name].used_on, []);
  assert.equal(list.unused, 1);
  for (const [i, words] of [[0, /Used on “Home” and “Kids”\. Remove it there first\./], [1, /Used on “Kids”\. Remove it there first\./], [2, /Used on “Kids”/]]) {
    const r = await api('admin', 'DELETE', `/site/images/${photos[i].id}`);
    assert.equal(r.status, 409, `photo ${i}`);
    assert.match(r.data.error, words);
  }
  assert.ok(stored().includes(`${photos[0].name}-1920.png`), 'still there');
  const gone = await api('admin', 'DELETE', `/site/images/${photos[3].id}`);
  assert.equal(gone.status, 200);
  assert.ok(!stored().includes(`${photos[3].name}-1920.png`));
  assert.equal(db.prepare('SELECT COUNT(*) n FROM site_assets WHERE id = ?').get(photos[3].id).n, 0);
  assert.equal(audits('site.image').at(-1).d.action, 'delete');
  // Once the pages stop using it (one is emptied, one is deleted), the photo can go.
  assert.equal((await api('admin', 'PUT', `/site/pages/${home.data.id}/draft`, { doc: { v: 1, sections: [] }, rev: 2 })).status, 200);
  assert.equal((await api('admin', 'DELETE', `/site/pages/${page.data.id}`)).status, 200);
  assert.equal((await api('admin', 'DELETE', `/site/images/${photos[0].id}`)).status, 409, 'a deleted page can be brought back, so its photos stay');
  db.prepare('DELETE FROM site_pages WHERE id = ?').run(page.data.id);
  assert.equal((await api('admin', 'DELETE', `/site/images/${photos[0].id}`)).status, 200);
  void a; void b; void c; void d;
});

test('the list: counts for the filter chips, newest first, and a description counts when it is real words or the photo is decoration', async () => {
  reset();
  const a = (await send('admin', 'size=1920&name=one.png', fixture('pngPlain'))).data;
  const b = (await send('admin', 'size=1920&name=two.png', fixture('pngPlain'))).data;
  const c = (await send('admin', 'size=1920&name=three.png', fixture('pngPlain'))).data;
  await api('admin', 'PATCH', `/site/images/${a.id}`, { description: 'Words' });
  await api('admin', 'PATCH', `/site/images/${b.id}`, { decorative: true });
  const l = (await api('admin', 'GET', '/site/images')).data;
  assert.deepEqual(l.items.map((i) => i.id), [c.id, b.id, a.id], 'newest first');
  assert.equal(l.needs_description, 1); assert.equal(l.unused, 3); assert.equal(l.count, 3);
  assert.equal((await api('admin', 'GET', `/site/images/${a.id}`)).data.description, 'Words');
  assert.equal((await api('admin', 'GET', '/site/images/999')).status, 404);
});

test('a page can only name photos that exist, galleries keep 24 at most, and the preview draws them from the library', async () => {
  reset();
  const a = (await send('admin', 'size=1920&name=one.png', fakePng(1200, 800))).data;
  await send('admin', `size=800&asset=${a.id}`, fakePng(800, 533));
  await api('admin', 'PATCH', `/site/images/${a.id}`, { description: 'The lobby', focal: [30, 70], crop: '4-3' });
  const p = await api('admin', 'POST', '/site/pages', { title: 'Lobby', slug: 'lobby', template: 'blank' });
  const photos = Array.from({ length: 30 }, (_, i) => ({ asset: i === 1 ? 'nothere' : a.name, alt: `Photo ${i}` }));
  const doc = { v: 1, sections: [{ variant: 'stack', scheme: 'light', blocks: [{ type: 'image', props: { asset: a.name, alt: '' }, style: { shape: 'auto' } }, { type: 'image', props: { asset: 'ghost' }, style: {} }, { type: 'gallery', props: { photos }, style: { layout: 'mosaic' } }] }] };
  const saved = await api('admin', 'PUT', `/site/pages/${p.data.id}/draft`, { doc, rev: 1 });
  assert.equal(saved.status, 200);
  const blocks = saved.data.doc.sections[0].blocks;
  assert.equal(blocks[0].props.asset, a.name);
  assert.equal(blocks[1].props.asset, '', 'a photo that does not exist is dropped');
  assert.equal(blocks[2].props.photos.length, 24);
  assert.ok(blocks[2].props.photos.every((x) => x.asset === a.name));
  assert.ok(saved.data.problems.some((x) => /no longer exists/.test(x)) && saved.data.problems.some((x) => /24 photos/.test(x)));
  const res = await fetch(`${base}/site-preview/lobby`, { headers: { cookie: cookies.admin } });
  const text = await res.text();
  assert.equal(res.status, 200);
  assert.ok(text.includes(`/uploads/site/${a.name}-800?v=1&amp;t=`) && text.includes(` 800w`) && text.includes(`${a.name}-1920?v=1&amp;t=`) && text.includes(` 1200w`), 'the small and big copy, signed, with their widths');
  assert.ok(text.includes('alt="The lobby"'), 'the photo’s own description is used when the block has none');
  assert.match(text, /fx-30 fy-70/);
  assert.match(text, /shape-4-3/, 'the photo’s crop shapes an “as it is” picture');
  assert.match(res.headers.get('content-security-policy'), /img-src 'self'/);
  assert.ok(!/ style=/.test(text), 'no inline styles anywhere');
  // The same through the editor's canvas address.
  const edit = await (await fetch(`${base}/site-preview/lobby?edit=1`, { headers: { cookie: cookies.admin } })).text();
  assert.ok(!/ style=/.test(edit));
});

// ---------------------------------------------------------------- the renderer

const A = (name, extra = {}) => ({ [name]: { width: 1600, height: 1000, small: true, description: 'A lobby', decorative: false, focal: [50, 50], crop: '', rev: 3, ...extra } });
const page = (...sections) => ({ v: 1, sections: sections.map((s) => ({ variant: 'stack', scheme: 'light', space: 'm', width: 'normal', blocks: [], ...s })) });
const IMGB = (props = {}, style = {}) => ({ id: 'i1', type: 'image', props: { asset: 'abc123', alt: '', decorative: false, caption: '', link: '', ...props }, style });
const clean = (d, ctx = { keepAssetNames: true }) => cleanDoc(d, ctx).doc;

test('renderer: a photo draws with its sizes, true dimensions, description and focus classes; a decorative one has empty alt', () => {
  const out = renderPage(page({ blocks: [IMGB()] }), {}, { assets: A('abc123', { focal: [32, 68] }) }).html;
  assert.match(out, /<img src="\/uploads\/site\/abc123-800\?v=3" srcset="\/uploads\/site\/abc123-800\?v=3 800w, \/uploads\/site\/abc123-1920\?v=3 1600w" sizes="[^"]+" width="1600" height="1000" class=" ?fx-30 fy-70" alt="A lobby"/);
  assert.match(out, /fetchpriority="high"/);
  assert.ok(!/ style=/.test(out));
  assert.match(renderPage(page({ blocks: [IMGB({ alt: 'Mine' })] }), {}, { assets: A('abc123') }).html, /alt="Mine"/, 'the block’s own words win');
  assert.match(renderPage(page({ blocks: [IMGB({ decorative: true })] }), {}, { assets: A('abc123') }).html, /alt=""/);
  assert.match(renderPage(page({ blocks: [IMGB()] }), {}, { assets: A('abc123', { decorative: true }) }).html, /alt=""/, 'a decoration photo needs no words');
  const two = renderPage(page({ blocks: [IMGB(), { ...IMGB(), id: 'i2' }] }), {}, { assets: A('abc123') }).html;
  assert.equal((two.match(/fetchpriority="high"/g) || []).length, 1, 'only the first photo is urgent');
  assert.equal((two.match(/loading="lazy"/g) || []).length, 1);
  // Without the library's details, still a plain picture of the big copy.
  assert.match(renderPage(page({ blocks: [IMGB()] })).html, /<img src="\/uploads\/site\/abc123-1920"/);
  // A photo with no small copy never offers one.
  assert.ok(!/srcset/.test(renderPage(page({ blocks: [IMGB()] }), {}, { assets: A('abc123', { small: false }) }).html));
});

test('renderer: nothing is ever put in the page from a hostile name, focal point or crop', () => {
  for (const name of ['"><script>alert(1)</script>', 'a b', '../x', 'UPPER', 'a'.repeat(81), '']) {
    const out = renderPage(page({ blocks: [IMGB({ asset: name }), { type: 'gallery', id: 'g1', props: { photos: [{ asset: name, alt: '"><b>' }] }, style: {} }], bg: { asset: name, focal: [1, 1], overlay: { tone: 'scheme', opacity: 40 } } })).html;
    assert.ok(!/<script|<b>|onerror|\.\.\//.test(out), JSON.stringify(name));
    assert.ok(!out.includes('<img'), 'a bad name draws no picture');
  }
  const wild = renderPage(page({ blocks: [IMGB()] }), {}, { assets: A('abc123', { focal: ['50%;background:url(x)', { a: 1 }], crop: '"><x', rev: '1"><x', token: '1"><x&t=2', width: '9" onerror="x', height: 5, description: '"><i>x' }) }).html;
  assert.ok(!/onerror|<i>|<x|url\(|t=2/.test(wild), wild);
  assert.match(wild, /fx-50 fy-50/);
  // Focus classes snap to steps of 5 and clamp.
  const f = (x, y) => renderPage(page({ blocks: [IMGB()] }), {}, { assets: A('abc123', { focal: [x, y] }) }).html.match(/fx-(\d+) fy-(\d+)/).slice(1).join(',');
  assert.equal(f(0, 100), '0,100'); assert.equal(f(33, 67), '35,65'); assert.equal(f(-5, 400), '0,100'); assert.equal(f(2.5, 'x'), '50,50');
});

test('renderer: an empty photo spot shows only while editing (labelled), as a flat sketch in the sections gallery, and never on the published page', () => {
  const d = page({ blocks: [IMGB({ asset: '' })] });
  assert.ok(!/img-spot|<figure/.test(renderPage(d).html), 'published: nothing, so the page reads as its plain, type-led self');
  const edit = renderPage(d, {}, {}, { edit: true }).html;
  assert.match(edit, /class="img-spot"[^>]*aria-label="Photo spot\. Choose a photo for this block\."/);
  assert.match(edit, /Add your photo/);
  assert.match(edit, /3:2, a wide photo works best/);
  const sketch = renderPage(d, {}, {}, { sketch: true }).html;
  assert.match(sketch, /img-sketch/); assert.match(sketch, /Your photo/);
  assert.ok(!/Add your photo/.test(sketch));
  const emptyGal = page({ blocks: [{ id: 'g1', type: 'gallery', props: { photos: [] }, style: {} }] });
  assert.ok(!/gal/.test(renderPage(emptyGal).html)); assert.match(renderPage(emptyGal, {}, {}, { edit: true }).html, /Add your photos/);
});

test('renderer: a gallery is a list of links to the large copy, three layouts, every photo with its words', () => {
  const photos = [{ asset: 'abc123', alt: 'Own words' }, { asset: 'def456', alt: '' }];
  const assets = { ...A('abc123'), ...A('def456', { description: 'From the library' }) };
  for (const layout of ['grid', 'mosaic', 'strip']) {
    const out = renderPage(page({ blocks: [{ id: 'g1', type: 'gallery', props: { photos }, style: { layout } }] }), {}, { assets }).html;
    assert.match(out, new RegExp(`class="b b-gallery gal gal-${layout}`));
    assert.match(out, /<ul class="gal-list" role="list">/);
    assert.match(out, /<a href="\/uploads\/site\/abc123-1920\?v=3" target="_blank" rel="noopener">/);
    assert.match(out, /alt="Own words"/); assert.match(out, /alt="From the library"/);
    assert.match(out, /\(opens larger in a new tab\)/);
  }
  assert.ok(!/gal-wild/.test(renderPage(page({ blocks: [{ id: 'g1', type: 'gallery', props: { photos }, style: { layout: 'wild' } }] }), {}, { assets }).html), 'an unknown layout falls back to the grid');
});

test('renderer: a background photo is a picture and a cover from fixed classes; a dark cover turns the words light; no inline style', () => {
  const sec = (tone, opacity) => page({ blocks: [], bg: { asset: 'abc123', focal: [20, 80], overlay: { tone, opacity } } });
  const out = renderPage(sec('black', 60), {}, { assets: A('abc123') }).html;
  assert.match(out, /class="sec scheme-light v-stack sp-m w-normal has-bg bg-black"/);
  assert.match(out, /<div class="sec-bg" aria-hidden="true"><img [^>]*fx-20 fy-80[^>]*alt=""/);
  assert.match(out, /<div class="sec-ov ovt-black ov-60" aria-hidden="true">/);
  assert.ok(!/ style=/.test(out));
  assert.match(renderPage(sec('scheme', 37), {}, { assets: A('abc123') }).html, /ovt-scheme ov-35/, 'strength snaps to steps of 5');
  assert.match(renderPage(sec('pink', 999), {}, { assets: A('abc123') }).html, /ovt-scheme ov-80/, 'out of range: the nearest allowed (the editor and the server keep a document within it anyway)');
  assert.ok(!/sec-bg/.test(renderPage(page({ blocks: [] })).html), 'no photo, no background markup');
  const css = fs.readFileSync(new URL('../public/site/site.css', import.meta.url), 'utf8');
  for (let n = 0; n <= 100; n += 5) assert.ok(css.includes(`.fx-${n} {`) && css.includes(`.fy-${n} {`), `focus class ${n}`);
  for (let n = 0; n <= 80; n += 5) assert.ok(css.includes(`.ov-${n} {`), `cover class ${n}`);
  assert.ok(!/url\(/.test(css.replace(/\/\*[\s\S]*?\*\//g, '')), 'the stylesheet never names a file');
});

test('registry: gallery and background rules; warnings say what is missing; a photo’s own description counts', () => {
  const g = clean(page({ blocks: [{ id: 'g1', type: 'gallery', props: { photos: [{ asset: 'abc123', alt: '' }, { asset: 'abc123', alt: 'x'.repeat(300) }, { asset: 5 }, null, 'x'] }, style: { layout: 'nope' } }] }));
  const b = g.sections[0].blocks[0];
  assert.equal(b.props.photos.length, 2); assert.equal(b.props.photos[1].alt.length, 200); assert.equal(b.style.layout, undefined);
  assert.deepEqual(publishWarnings(g).filter((w) => /gallery/.test(w)).length, 2, 'needs words, and looks best with three or more');
  assert.deepEqual(publishWarnings(g, { abc123: { description: 'Words' } }).filter((w) => /needs a short description/.test(w)), []);
  assert.deepEqual(publishWarnings(clean(page({ blocks: [IMGB({ asset: 'abc123' })] })), { abc123: { description: 'A lobby' } }), []);
  assert.deepEqual(publishWarnings(clean(page({ blocks: [IMGB({ asset: 'abc123' })] })), { abc123: { description: '', decorative: true } }), []);
  assert.equal(publishWarnings(clean(page({ blocks: [IMGB({ asset: 'abc123' })] }))).length, 1);
  const light = clean(page({ blocks: [], bg: { asset: 'abc123', focal: [1, 2], overlay: { tone: 'scheme', opacity: 10 } } }));
  assert.ok(publishWarnings(light).some((w) => /cover over the background photo is very light/.test(w)));
  assert.ok(!publishWarnings(clean(page({ blocks: [], bg: { asset: 'abc123', focal: [1, 2], overlay: { tone: 'scheme', opacity: 40 } } }))).some((w) => /cover/.test(w)));
  assert.equal(LIMITS.galleryPhotos, 24);
});

test('ops: setting a background and the gallery are checked; the old page is never touched', () => {
  const d = { v: 1, sections: [{ id: 's00001', variant: 'stack', scheme: 'light', space: 'm', width: 'normal', anchor: '', blocks: [{ id: 'b00001', type: 'gallery', props: { photos: [] }, style: {} }, { id: 'b00002', type: 'image', props: { asset: '', alt: '', decorative: false, caption: '', link: '' }, style: {} }] }] };
  const r = ops.setBackground(d, 's00001', { asset: 'abc123', focal: [20, 130], overlay: { tone: 'wild', opacity: 99 } }).doc;
  assert.deepEqual(r.sections[0].bg, { asset: 'abc123', focal: [20, 50], overlay: { tone: 'scheme', opacity: 40 } });
  assert.equal(d.sections[0].bg, undefined);
  assert.equal(ops.setBackground(r, 's00001', null).doc.sections[0].bg, undefined);
  assert.throws(() => ops.setBackground(d, 's00001', { asset: '"><x' }), ops.OpError);
  assert.throws(() => ops.setBackground(d, 'b00001', null), ops.OpError);
  assert.throws(() => ops.setProp(d, 'b00001', 'photos', 'x'), ops.OpError);
  assert.throws(() => ops.setProp(d, 'b00001', 'photos', Array.from({ length: 25 }, () => ({ asset: 'abc123' }))), ops.OpError);
  assert.deepEqual(ops.setProp(d, 'b00001', 'photos', [{ asset: 'abc123', alt: 'a' }, { asset: 'bad name' }, null]).doc.sections[0].blocks[0].props.photos, [{ asset: 'abc123', alt: 'a' }]);
  assert.equal(ops.setProp(d, 'b00002', 'asset', 'a b c').doc.sections[0].blocks[1].props.asset, '');
});

test('assetMap: only the names a page uses, only what the renderer needs', () => {
  reset();
  db.exec("INSERT INTO site_assets (name, width, height, bytes, ext, small_ext, title, alt, focal_x, focal_y, crop, rev, uploaded_by) VALUES ('usedone', 100, 50, 9, 'png', 'png', 'T', 'Words', 10, 20, '4-3', 2, 1), ('other', 1, 1, 1, 'png', '', 'T', '', 50, 50, '', 1, 1)");
  const m = assetMap(db, [{ sections: [{ bg: { asset: 'usedone' }, blocks: [{ type: 'image', props: { asset: 'ghost' } }] }] }]);
  assert.deepEqual(Object.keys(m), ['usedone']);
  assert.match(m.usedone.token, /^\d{9,12}-[0-9a-f]{32}$/);
  assert.deepEqual({ ...m.usedone, token: 'x' }, { width: 100, height: 50, small: true, description: 'Words', decorative: false, focal: [10, 20], crop: '4-3', rev: 2, token: 'x' });
  assert.deepEqual(assetMap(db, [null, {}, { sections: 'x' }]), {});
  // Photos inside columns are found too (a gallery or a picture in a column of a columns block).
  db.exec("INSERT INTO site_assets (name, width, height, bytes, ext, title) VALUES ('incol1', 1, 1, 1, 'png', 'T'), ('incol2', 1, 1, 1, 'png', 'T'), ('incol3', 1, 1, 1, 'png', 'T')");
  const nested = { sections: [{ blocks: [{ type: 'columns', props: { cols: [[{ type: 'gallery', props: { photos: [{ asset: 'incol1' }, { asset: 7 }, { asset: 'incol2' }] } }], [{ type: 'image', props: { asset: 'incol3' } }]] } }] }] };
  assert.deepEqual(Object.keys(assetMap(db, nested)).sort(), ['incol1', 'incol2', 'incol3']);
});

// ---------------------------------------------------------------- the browser's helpers

test('upload helpers: sizes never grow a photo; what may be chosen is checked with kind words', () => {
  assert.deepEqual(targetSize(4000, 3000, 1920), { w: 1920, h: 1440 });
  assert.deepEqual(targetSize(3000, 4000, 800), { w: 600, h: 800 });
  assert.deepEqual(targetSize(500, 300, 1920), { w: 500, h: 300 }, 'never bigger than it was');
  assert.deepEqual(targetSize(10000, 1, 800), { w: 800, h: 1 });
  const f = (name, type, size = 1000) => ({ name, type, size });
  assert.equal(pickProblem(f('a.jpg', 'image/jpeg')), '');
  assert.equal(pickProblem(f('a.HEIC', 'image/heic')), '');
  assert.equal(pickProblem(f('a.heic', '')), '', 'some browsers give no type');
  assert.equal(pickProblem(f('a.png', 'application/octet-stream')), '');
  assert.match(pickProblem(f('big.jpg', 'image/jpeg', MAX_PICK + 1)), /bigger than 10 MB/);
  assert.equal(pickProblem(f('edge.jpg', 'image/jpeg', MAX_PICK)), '');
  assert.match(pickProblem(f('a.gif', 'image/gif')), /isn’t a photo we can use/);
  assert.match(pickProblem(f('a.svg', 'image/svg+xml')), /isn’t a photo we can use/);
  assert.match(pickProblem(f('a.pdf', 'application/pdf')), /isn’t a photo we can use/);
  assert.match(pickProblem(f('a.jpg', 'image/jpeg', 0)), /empty/);
  assert.match(pickProblem(null), /empty/);
});

test('photo helpers: addresses with the version, sizes in words, the three states, and where a photo is used', () => {
  assert.equal(photoUrl({ name: 'abc', rev: 4 }, 800), '/uploads/site/abc-800?v=4');
  assert.equal(photoUrl({ name: 'abc' }, 1920), '/uploads/site/abc-1920');
  assert.equal(fileSize(500), '1 KB'); assert.equal(fileSize(150 * 1024), '150 KB'); assert.equal(fileSize(2.5 * 1048576), '2.5 MB'); assert.equal(fileSize(-1), '');
  assert.equal(descriptionState({ description: '', decorative: false }), 'needs');
  assert.equal(descriptionState({ description: '  ', decorative: false }), 'needs');
  assert.equal(descriptionState({ description: '', decorative: true }), 'decoration');
  assert.equal(descriptionState({ description: 'Words', decorative: false }), 'ok');
  assert.equal(whereUsed([{ title: 'Kids' }]), '“Kids”');
  assert.equal(whereUsed([{ title: 'Kids' }, { title: 'Home' }]), '“Kids” and “Home”');
  assert.equal(whereUsed([1, 2, 3, 4, 5].map((n) => ({ title: `P${n}` }))), '“P1”, “P2” and “P3” and 2 more');
  assert.equal(whereUsed([]), '');
  assert.equal(meterWords(212), '212 of 500 photos');
  assert.match(sizeNote({ width: 800, height: 600 }), /small/); assert.equal(sizeNote({ width: 1920, height: 1280 }), '');
  assert.deepEqual(rendererAssets([{ name: 'n', width: 1, height: 2, small: true, description: 'd', decorative: false, focal: [1, 2], crop: '', rev: 1, token: 'tok', used_on: [{ id: 1 }], title: 'secret' }]), { n: { width: 1, height: 2, small: true, description: 'd', decorative: false, focal: [1, 2], crop: '', rev: 1, token: 'tok' } });
});

test('review fixes: the 800 px copy is audited; delete also counts the published copy and deleted pages; unsigned asset maps; covers and links for screen readers', async () => {
  reset();
  const a = (await send('admin', 'size=1920&name=x.jpg', fixture('jpegProgressive'))).data;
  const small = await send('admin', `size=800&asset=${a.id}`, fixture('jpegProgressive'));
  assert.equal(small.status, 200);
  const last = audits('site.image').at(-1);
  assert.equal(last.d.action, 'small'); assert.equal(last.d.id, a.id); assert.equal(last.d.name, a.name); assert.ok(last.d.bytes > 0);
  // Publish a page that uses the photo, take it out of the draft: still in use, and the sentence says it is the published page.
  const sec = (blocks) => ({ variant: 'stack', scheme: 'light', blocks });
  const withPhoto = { v: 1, sections: [sec([{ type: 'image', props: { asset: a.name, alt: 'x' }, style: {} }])] };
  const pg = await api('admin', 'POST', '/site/pages', { title: 'Visit', slug: 'visit', template: 'blank' });
  assert.equal((await api('admin', 'PUT', `/site/pages/${pg.data.id}/draft`, { doc: withPhoto, rev: 1 })).status, 200);
  db.prepare('UPDATE site_pages SET published = ? WHERE id = ?').run(JSON.stringify(withPhoto), pg.data.id);
  assert.equal((await api('admin', 'PUT', `/site/pages/${pg.data.id}/draft`, { doc: { v: 1, sections: [] }, rev: 2 })).status, 200);
  const r = await api('admin', 'DELETE', `/site/images/${a.id}`);
  assert.equal(r.status, 409);
  assert.match(r.data.error, /Used on “Visit” \(the published page\)\. Remove it there first\./);
  assert.deepEqual((await api('admin', 'GET', `/site/images/${a.id}`)).data.used_on.map((p) => p.note), ['published']);
  // Not published any more: free. A deleted page's draft still counts (it can come back).
  db.prepare('UPDATE site_pages SET published = NULL WHERE id = ?').run(pg.data.id);
  db.prepare('UPDATE site_pages SET draft = ? WHERE id = ?').run(JSON.stringify(withPhoto), pg.data.id);
  assert.equal((await api('admin', 'DELETE', `/site/pages/${pg.data.id}`)).status, 200);
  const r2 = await api('admin', 'DELETE', `/site/images/${a.id}`);
  assert.equal(r2.status, 409);
  assert.match(r2.data.error, /“Visit” \(a deleted page\)/);
  db.prepare('DELETE FROM site_pages WHERE id = ?').run(pg.data.id);
  assert.equal((await api('admin', 'DELETE', `/site/images/${a.id}`)).status, 200);
  // Public pages must not carry signatures.
  const b = (await send('admin', 'size=1920', fixture('pngPlain'))).data;
  const doc = { sections: [{ blocks: [{ type: 'image', props: { asset: b.name } }] }] };
  assert.match(assetMap(db, doc)[b.name].token, /^\d{9,12}-[0-9a-f]{32}$/);
  assert.equal(assetMap(db, doc, [], { sign: false })[b.name].token, '');
});

test('review fixes: a gallery link always has a name; a cover under words is never below 35; mosaic leaves no holes; whereUsed says where', () => {
  const assets = { ...A('abc123'), ...A('def456', { description: '' }) };
  const out = renderPage(page({ blocks: [{ id: 'g1', type: 'gallery', props: { photos: [{ asset: 'abc123', alt: '' }, { asset: 'def456', alt: '' }] }, style: {} }] }), {}, { assets }).html;
  assert.match(out, /Photo 2, opens larger in a new tab/);
  assert.ok(!/<a [^>]*>(<img[^>]*>)<\/a>/.test(out), 'no link without a name');
  const linked = renderPage(page({ blocks: [IMGB({ asset: 'def456', link: '/visit', decorative: true })] }), {}, { assets }).html;
  assert.match(linked, /Photo, opens its link/);
  const cover = (blocks, opacity) => renderPage(page({ blocks, bg: { asset: 'abc123', focal: [50, 50], overlay: { tone: 'black', opacity } } }), {}, { assets }).html;
  assert.match(cover([{ id: 'h1', type: 'heading', props: { text: 'Hi' }, style: {} }], 0), /ov-35/);
  assert.match(cover([{ id: 'c1', type: 'columns', props: { ratio: '1-1', cols: [[{ id: 't1', type: 'text', props: { body: [] }, style: {} }], []] }, style: {} }], 20), /ov-35/);
  assert.match(cover([], 0), /ov-0"/, 'no words, no floor');
  assert.match(cover([{ id: 'h1', type: 'heading', props: { text: 'Hi' }, style: {} }], 60), /ov-60/);
  const css = fs.readFileSync(new URL('../public/site/site.css', import.meta.url), 'utf8');
  assert.ok(css.includes('li:nth-child(5n + 1):nth-last-child(n + 5)'), 'the mosaic only makes a big photo where four more follow');
  assert.equal(whereUsed([{ title: 'Kids', note: 'published' }, { title: 'Old', note: 'deleted' }]), '“Kids” (the published page) and “Old” (a deleted page)');
});
