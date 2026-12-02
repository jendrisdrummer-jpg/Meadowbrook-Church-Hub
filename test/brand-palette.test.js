// The church brand palette (website-designs plan, WD1): the pure fill rules, the settings validation, who may change it, and that
// the Hub and the member app still read only the primary colour. Own database; nothing depends on today's date.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { openDb } from '../server/db.js';
import { createApp } from '../server/index.js';
import { startSession } from '../server/auth.js';
import { fillPalette, normalisePalette, validatePalette, readableOn, isHex, DEFAULT_PRIMARY, EMPTY_PALETTE, PALETTE_ROLES } from '../public/js/palette.js';
import { hexToHsl } from '../public/js/contrast.js';

let server, base, db, upDir;
const cookies = {};

before(async () => {
  db = openDb(':memory:');
  upDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-palette-'));
  server = createApp({ db, uploadDir: upDir }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  db.exec("INSERT INTO campuses (id, name, short_name, timezone) VALUES (1, 'North', 'N', 'America/Chicago'), (2, 'South', 'S', 'America/Chicago')");
  for (const [key, role, campuses] of [['admin', 'admin', null], ['limited', 'admin', '[1]'], ['staff', 'staff', null], ['vol', 'volunteer', null]]) {
    const pid = Number(db.prepare("INSERT INTO people (first_name, last_name, email, campus_id, household_role) VALUES (?, 'Test', ?, 1, 'adult')").run(key, `${key}@mb.org`).lastInsertRowid);
    const id = db.prepare('INSERT INTO users (email, role, campus_ids, person_id) VALUES (?, ?, ?, ?)').run(`${key}@mb.org`, role, campuses, pid).lastInsertRowid;
    startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies[key] = v.split(';')[0]; } }, id);
  }
});
after(() => { server.close(); fs.rmSync(upDir, { recursive: true, force: true }); });

async function api(who, method, url, body) {
  const res = await fetch(base + '/api' + url, { method, headers: { 'content-type': 'application/json', 'x-mb': '1', ...(who ? { cookie: cookies[who] } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text() };
}
const patch = (who, body) => api(who, 'PATCH', '/settings', body);

// ---------------------------------------------------------------- the pure rules

test('fill rules are deterministic and pinned for a fixed primary', () => {
  const a = fillPalette('#135fd1', EMPTY_PALETTE), b = fillPalette('#135fd1', {});
  assert.deepEqual(a, b);
  assert.deepEqual(a, { primary: '#135fd1', secondary: '#2613d1', accent: '#ec9f2d', dark: '#171d26', light: '#f5f7fa', derived: { secondary: true, accent: true, dark: true, light: true } });
});

test('derived colours follow the plan: hue shifts, clamps and neutrals', () => {
  for (const primary of ['#135fd1', '#c0392b', '#2b7a4b', '#f4d03f', '#6a1b9a']) {
    const f = fillPalette(primary);
    const [ph] = hexToHsl(primary);
    const [sh, , sl] = hexToHsl(f.secondary), [ah, as, al] = hexToHsl(f.accent), [, , dl] = hexToHsl(f.dark), [, , ll] = hexToHsl(f.light);
    const hueGap = (x, y) => Math.min(Math.abs(x - y), 360 - Math.abs(x - y));
    assert.ok(sl >= 0.29 && sl <= 0.56, `${primary} secondary lightness ${sl}`);
    assert.ok(hueGap(sh, (ph + 30) % 360) < 3, `${primary} secondary hue`);
    assert.ok(hueGap(ah, (ph + 180) % 360) < 3 && as >= 0.55 && al >= 0.5 && al <= 0.6, `${primary} accent`);
    assert.ok(Math.abs(dl - 0.12) < 0.02, `${primary} dark`); // 8-bit rounding makes saturation read unreliably at the extremes, so lightness is what is pinned (the pinned colours above cover the rest)
    assert.ok(Math.abs(ll - 0.97) < 0.02, `${primary} light`);
  }
});

test('colours that were set are kept exactly; accent follows a given secondary; the rest are still worked out', () => {
  const f = fillPalette('#135fd1', { secondary: '#AA3366' });
  assert.equal(f.secondary, '#aa3366', 'stored lower case');
  assert.equal(f.accent, '#aa3366', 'accent is the secondary when only the secondary was given');
  assert.deepEqual(f.derived, { accent: true, dark: true, light: true });
  const g = fillPalette('#135fd1', { secondary: '#aa3366', accent: '#00ff00', dark: '#010203', light: '#fefefe' });
  assert.deepEqual({ ...g, derived: undefined }, { primary: '#135fd1', secondary: '#aa3366', accent: '#00ff00', dark: '#010203', light: '#fefefe', derived: undefined });
  assert.deepEqual(g.derived, {});
});

test('black, white and grey stay neutral; a bad primary falls back to the product default', () => {
  for (const p of ['#000000', '#ffffff', '#808080']) {
    const f = fillPalette(p);
    for (const r of ['secondary', 'accent']) assert.ok(hexToHsl(f[r])[1] < 0.08, `${p} ${r} stays grey`);
  }
  assert.equal(fillPalette('nonsense').primary, DEFAULT_PRIMARY);
  assert.equal(fillPalette(null, 7).secondary, fillPalette(DEFAULT_PRIMARY).secondary);
  assert.ok(PALETTE_ROLES.every((r) => isHex(fillPalette('#ffff00')[r])), 'every role is a hex colour for any primary');
});

test('reading never throws: bad stored values become empty', () => {
  for (const bad of [null, undefined, 5, 'x', [], { secondary: 'red', accent: 7, dark: '#12', light: null, extra: '#ffffff' }]) assert.deepEqual(normalisePalette(bad), EMPTY_PALETTE);
  assert.equal(normalisePalette({ accent: '#ABCDEF' }).accent, '#abcdef');
});

test('validation: hex or empty only, no unknown keys, version 1', () => {
  assert.deepEqual(validatePalette({}).value, EMPTY_PALETTE);
  assert.equal(validatePalette({ v: 1, accent: '#E07A1F', dark: '' }).value.accent, '#e07a1f');
  for (const bad of [null, [], 'x', 3, { accent: 'orange' }, { accent: '#fff' }, { accent: 5 }, { accent: '#e07a1fff' }, { primary: '#ffffff' }, { nope: '#ffffff' }, { v: 2 }, { accent: 'url(javascript:1)' }]) assert.ok(validatePalette(bad).error, JSON.stringify(bad));
});

test('words on a swatch are white or near-black, whichever reads better', () => {
  assert.equal(readableOn('#000000'), '#ffffff');
  assert.equal(readableOn('#ffffff'), '#111111');
});

// ---------------------------------------------------------------- the settings route

test('with nothing saved, GET /settings returns the four roles empty (worked out from the primary) and the primary unchanged', async () => {
  const s = (await api('admin', 'GET', '/settings')).data;
  assert.deepEqual(s.brand_palette, EMPTY_PALETTE);
  assert.equal(s.brand_color, '#135fd1');
});

test('an admin saves and clears colours; the primary does not move', async () => {
  assert.equal((await patch('admin', { brand_color: '#2b7a4b' })).status, 200);
  assert.equal((await patch('admin', { brand_palette: { v: 1, secondary: '#8A5A2B', accent: '#E07A1F', dark: '', light: '' } })).status, 200);
  let s = (await api('admin', 'GET', '/settings')).data;
  assert.deepEqual(s.brand_palette, { v: 1, secondary: '#8a5a2b', accent: '#e07a1f', dark: '', light: '' });
  assert.equal(s.brand_color, '#2b7a4b');
  assert.equal((await patch('admin', { brand_palette: { accent: '' } })).status, 200, 'the whole object is replaced: a role left out is cleared');
  s = (await api('admin', 'GET', '/settings')).data;
  assert.deepEqual(s.brand_palette, EMPTY_PALETTE);
  const log = db.prepare("SELECT detail FROM audit_log WHERE action = 'settings.update' ORDER BY id DESC LIMIT 1").get();
  assert.match(log.detail, /brand_palette/);
});

test('bad palettes are refused with a plain message and nothing is saved', async () => {
  await patch('admin', { brand_palette: { v: 1, accent: '#112233', secondary: '', dark: '', light: '' } });
  for (const bad of [{ accent: 'orange' }, { accent: '#fff' }, { primary: '#112233' }, { surprise: '#112233' }, { v: 9 }, [], 'x', 5, null, { accent: ['#112233'] }]) {
    const r = await patch('admin', { brand_palette: bad });
    assert.equal(r.status, 400, JSON.stringify(bad));
    assert.ok(r.data.error && !/undefined|\[object/.test(r.data.error), r.data.error);
  }
  assert.equal((await api('admin', 'GET', '/settings')).data.brand_palette.accent, '#112233', 'a refused save leaves the old colours');
});

test('who may change it: admins who cover every campus only', async () => {
  const body = { brand_palette: { v: 1, accent: '#445566', secondary: '', dark: '', light: '' } };
  assert.equal((await patch('staff', body)).status, 403);
  assert.equal((await patch('vol', body)).status, 403);
  assert.equal((await patch(null, body)).status, 401);
  assert.equal((await patch('limited', body)).status, 403, 'a campus-limited admin cannot change church-wide settings');
  assert.equal((await api('admin', 'GET', '/settings')).data.brand_palette.accent, '#112233', 'none of those changed it');
  // Staff can read it (the website editor shows swatches) but never write.
  assert.equal((await api('staff', 'GET', '/settings')).data.brand_palette.accent, '#112233');
});

test('the Hub and the member app still read only brand_color, byte for byte', async () => {
  await patch('admin', { brand_color: '#2b7a4b', brand_palette: { v: 1, secondary: '#8a5a2b', accent: '#e07a1f', dark: '#101010', light: '#fafafa' } });
  const cfg = (await api(null, 'GET', '/app/config')).data;
  assert.equal(cfg.brand_color, '#2b7a4b');
  assert.ok(!JSON.stringify(cfg).includes('e07a1f') && !JSON.stringify(cfg).includes('brand_palette'), 'no palette colour leaks into the app config');
  const man = await (await fetch(`${base}/app/manifest.webmanifest`)).json();
  assert.equal(man.theme_color, '#2b7a4b');
  assert.ok(!JSON.stringify(man).includes('e07a1f'));
});

test('the Settings screen: primary note in the words the owner chose, four optional pickers, no church values in the file', () => {
  const src = fs.readFileSync(new URL('../public/js/pages/settings.js', import.meta.url), 'utf8');
  assert.ok(src.includes('Your primary colour also changes how the Hub and the member app look.'));
  assert.match(src, /More colours/);
  assert.ok(!/Meadowbrook/.test(fs.readFileSync(new URL('../public/js/palette.js', import.meta.url), 'utf8')));
});
