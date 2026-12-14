// Two-step sign-in (authenticator codes) for admins and Finance holders. Nothing here depends on today's date:
// the clock is passed to the app, and codes are made from the secret at that fixed time.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { openDb } from '../server/db.js';
import { createApp } from '../server/index.js';
import { send } from '../server/live.js';
import { outbox } from '../server/mail.js';
import { hashPassword, startSession } from '../server/auth.js';
import { productionChecks } from '../server/routes/checks.js';
import {
  base32Encode, base32Decode, hotp, totp, matchTotp, sealSecret, backupHash, openSecret as open, mfaRequired, mfaKeyState, newBackupCodes,
} from '../server/mfa.js';

const KEY = 'test-only-mfa-key-0123456789abcdef0123456789abcdef';
const T0 = Date.UTC(2031, 5, 15, 12, 0, 0); // a fixed moment; the app's clock starts here
const PASSWORD = 'a long test password';

const saved = { MB_MFA_KEY: process.env.MB_MFA_KEY, MB_DEV_LOGIN: process.env.MB_DEV_LOGIN, MB_PUBLIC_DEMO: process.env.MB_PUBLIC_DEMO };
const closers = [];
afterEach(() => {
  while (closers.length) closers.pop()();
  for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
});

// A fresh app (so each test gets fresh rate limits) with a movable clock. createApp reads the environment as it starts.
async function start({ key = KEY, dev = false, demo = false } = {}) {
  if (key) process.env.MB_MFA_KEY = key; else delete process.env.MB_MFA_KEY;
  if (dev) process.env.MB_DEV_LOGIN = '1'; else delete process.env.MB_DEV_LOGIN;
  if (demo) process.env.MB_PUBLIC_DEMO = '1'; else delete process.env.MB_PUBLIC_DEMO;
  const db = openDb(':memory:');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-2fa-'));
  const clock = { t: T0 };
  const server = createApp({ db, uploadDir: dir, now: () => new Date(clock.t) }).listen(0);
  await new Promise((r) => server.once('listening', r));
  closers.push(() => { server.closeAllConnections(); server.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${server.address().port}`;
  // Like a browser: when the server swaps a session's cookie (it does once the second step passes), later calls with the old value use the new one.
  const jar = new Map();
  const call = async (cookie, method, url, body, headers = {}) => {
    const sent = cookie && (jar.get(cookie) || cookie);
    const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', 'x-mb': '1', ...(sent ? { cookie: sent } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    const fresh = (res.headers.getSetCookie?.()[0] || '').split(';')[0];
    if (fresh && cookie && fresh.startsWith('mb_session=') && fresh !== sent) jar.set(cookie, fresh);
    return { status: res.status, data, cookie: fresh || cookie };
  };
  // People: an unrestricted admin, a second admin, a campus-limited admin, a Finance holder, staff and a volunteer.
  const campus = Number(db.prepare("INSERT INTO campuses (name, short_name) VALUES ('North', 'N')").run().lastInsertRowid);
  const mk = (email, role, extra = '', campusIds = null) => {
    const pid = Number(db.prepare('INSERT INTO people (first_name, last_name, email) VALUES (?, ?, ?)').run(email.split('@')[0], 'Test', email).lastInsertRowid);
    return Number(db.prepare(`INSERT INTO users (email, role, person_id, password_hash, campus_ids ${extra ? ', ' + extra.split('=')[0] : ''}) VALUES (?, ?, ?, ?, ? ${extra ? ', ' + extra.split('=')[1] : ''})`)
      .run(email, role, pid, hashPassword(PASSWORD), campusIds ? JSON.stringify(campusIds) : null).lastInsertRowid);
  };
  const ids = {
    admin: mk('admin@example.org', 'admin'), admin2: mk('admin2@example.org', 'admin'), limited: mk('limited@example.org', 'admin', '', [campus]),
    finance: mk('finance@example.org', 'volunteer', 'finance=1'), staff: mk('staff@example.org', 'staff'), volunteer: mk('vol@example.org', 'volunteer'),
  };
  const signIn = (email) => call(null, 'POST', '/auth/password', { email, password: PASSWORD });
  // A session that has already passed the second step, made the way the server does (for tests that need an admin to act).
  const passed = (userId) => {
    let cookie;
    startSession(db, { secure: false }, { setHeader: (_k, v) => { cookie = v.split(';')[0]; } }, userId, { mfaDone: true });
    return cookie;
  };
  // Sets up two-step for a person through the real routes. Returns their secret and backup codes.
  const enrol = async (email) => {
    const s = await signIn(email);
    const st = await call(s.cookie, 'POST', '/auth/mfa/setup/start', {});
    assert.equal(st.status, 200);
    const secret = base32Decode(st.data.key);
    const done = await call(s.cookie, 'POST', '/auth/mfa/setup/confirm', { code: totp(secret, clock.t) });
    assert.equal(done.status, 200, JSON.stringify(done.data));
    return { secret, codes: done.data.backup_codes, cookie: s.cookie };
  };
  return { db, base, call, clock, ids, signIn, passed, enrol, campus };
}
const audits = (db, action) => db.prepare('SELECT * FROM audit_log WHERE action = ? ORDER BY id').all(action);

// ---------------------------------------------------------------- the maths
test('TOTP matches the RFC 6238 test vectors (SHA-1, 8 digits)', () => {
  const secret = Buffer.from('12345678901234567890');
  for (const [t, code] of [[59, '94287082'], [1111111109, '07081804'], [1111111111, '14050471'], [1234567890, '89005924'], [2000000000, '69279037'], [20000000000, '65353130']]) {
    assert.equal(totp(secret, t * 1000, 8), code, `T=${t}`);
  }
  // RFC 4226 appendix D: the counter-based values the time-based ones are built on.
  assert.deepEqual([0, 1, 2, 9].map((c) => hotp(secret, c, 6)), ['755224', '287082', '359152', '520489']);
});

test('base32 round-trips and matches the RFC 4648 examples', () => {
  assert.equal(base32Encode(Buffer.from('foobar')), 'MZXW6YTBOI');
  assert.equal(base32Decode('MZXW 6YTB-oi').toString(), 'foobar');
  const raw = Buffer.from(Array.from({ length: 20 }, (_, i) => i * 13 + 1));
  assert.deepEqual(base32Decode(base32Encode(raw)), raw);
  assert.equal(base32Encode(raw).length, 32);
});

test('codes are accepted one step either side, never further, and never twice', () => {
  const secret = Buffer.from('12345678901234567890');
  const now = 1_700_000_000_000;
  const step = Math.floor(now / 30000);
  const at = (s) => hotp(secret, s);
  assert.equal(matchTotp(secret, at(step), now, 0), step);
  assert.equal(matchTotp(secret, at(step - 1), now, 0), step - 1, 'a slow phone clock');
  assert.equal(matchTotp(secret, at(step + 1), now, 0), step + 1, 'a fast phone clock');
  assert.equal(matchTotp(secret, at(step - 2), now, 0), null);
  assert.equal(matchTotp(secret, at(step + 2), now, 0), null);
  assert.equal(matchTotp(secret, at(step), now, step), null, 'a code already used is refused');
  assert.equal(matchTotp(secret, at(step - 1), now, step), null, 'and so is an older one');
  assert.equal(matchTotp(secret, at(step + 1), now, step), step + 1, 'a newer one is fine');
  assert.equal(matchTotp(secret, '12345', now, 0), null);
  assert.equal(matchTotp(secret, 'abcdef', now, 0), null);
  assert.equal(matchTotp(secret, ` ${at(step).slice(0, 3)} ${at(step).slice(3)} `, now, 0), step, 'spaces are ignored');
});

test('the secret is encrypted with MB_MFA_KEY and bound to its account', () => {
  process.env.MB_MFA_KEY = KEY;
  const secret = Buffer.from('12345678901234567890');
  const sealed = sealSecret(secret, 7);
  assert.ok(!sealed.includes(base32Encode(secret)) && !sealed.includes(secret.toString('base64url')), 'not stored in the clear');
  assert.deepEqual(open(sealed, 7), secret);
  assert.throws(() => open(sealed, 8), 'another account can’t open it');
  assert.throws(() => open(`${sealed.slice(0, -2)}AA`, 7), 'a changed value is refused');
  process.env.MB_MFA_KEY = `${KEY}x`;
  assert.throws(() => open(sealed, 7), 'a different key can’t open it');
  delete process.env.MB_MFA_KEY;
  assert.throws(() => sealSecret(secret, 7), /MB_MFA_KEY/);
  assert.equal(mfaKeyState({}), 'missing');
  assert.equal(mfaKeyState({ MB_MFA_KEY: 'short' }), 'short');
  assert.equal(mfaKeyState({ MB_MFA_KEY: KEY }), 'ok');
  assert.ok(mfaRequired({ role: 'admin' }) && mfaRequired({ role: 'volunteer', finance: true }) && !mfaRequired({ role: 'staff', finance: false }));
  assert.equal(new Set(newBackupCodes()).size, 10);
  assert.match(newBackupCodes()[0], /^[a-z2-9]{5}-[a-z2-9]{5}$/);
});

// ---------------------------------------------------------------- who is held, and when
test('a required account reaches no API until the second step; staff and volunteers without Finance are unaffected', async () => {
  const t = await start();
  for (const email of ['admin@example.org', 'finance@example.org']) {
    const s = await t.signIn(email);
    assert.equal(s.status, 200);
    assert.equal(s.data.needs_mfa, true, `${email} is told a second step is next`);
    for (const url of ['/api/me', '/api/people', '/api/app/config', '/api/giving/summary']) {
      const r = await t.call(s.cookie, 'GET', url);
      assert.equal(r.status, 401, `${email} ${url}`);
      assert.equal(r.data.needs_mfa, true);
    }
    assert.equal((await t.call(s.cookie, 'POST', '/api/me/link-request', {})).status, 401);
    assert.equal((await t.call(s.cookie, 'GET', '/auth/mfa/status')).data.state, 'setup');
    const out = await t.call(s.cookie, 'POST', '/auth/logout', {}); // sign-out still works
    assert.equal(out.status, 200);
    assert.equal((await t.call(s.cookie, 'GET', '/api/me')).status, 401);
    assert.equal((await t.call(s.cookie, 'GET', '/api/me')).data.needs_mfa, undefined, 'signed out is just signed out');
  }
  for (const email of ['staff@example.org', 'vol@example.org']) {
    const s = await t.signIn(email);
    assert.equal(s.data.needs_mfa, false);
    assert.equal((await t.call(s.cookie, 'GET', '/api/me')).status, 200, email);
    assert.equal((await t.call(s.cookie, 'GET', '/auth/mfa/status')).data.state, 'none');
    assert.equal((await t.call(s.cookie, 'POST', '/auth/mfa/setup/start', {})).status, 403, 'not for them');
  }
});

test('setup: a code from the key turns it on, shows ten backup codes once, and the session is through', async () => {
  const t = await start();
  const s = await t.signIn('admin@example.org');
  const st = await t.call(s.cookie, 'POST', '/auth/mfa/setup/start', {});
  assert.equal(st.status, 200);
  assert.match(st.data.key, /^([A-Z2-7]{4} ){7}[A-Z2-7]{4}$/, 'the key in groups of four');
  assert.match(st.data.otpauth, /^otpauth:\/\/totp\/.+secret=[A-Z2-7]{32}&issuer=.+&algorithm=SHA1&digits=6&period=30$/);
  assert.equal(st.data.qr.rows.length, st.data.qr.size);
  assert.ok(!JSON.stringify(t.db.prepare('SELECT * FROM user_mfa').all()).includes(st.data.key.replace(/ /g, '')), 'never stored in the clear');
  const again = await t.call(s.cookie, 'POST', '/auth/mfa/setup/start', {});
  assert.equal(again.data.key, st.data.key, 'a refresh shows the same key, not a new one');
  const secret = base32Decode(st.data.key);
  const wrong = await t.call(s.cookie, 'POST', '/auth/mfa/setup/confirm', { code: '000000' });
  assert.equal(wrong.status, 400);
  assert.equal((await t.call(s.cookie, 'GET', '/api/me')).status, 401, 'a wrong code lets nothing through');
  const ok = await t.call(s.cookie, 'POST', '/auth/mfa/setup/confirm', { code: totp(secret, t.clock.t) });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.backup_codes.length, 10);
  assert.equal((await t.call(s.cookie, 'GET', '/api/me')).status, 200);
  assert.deepEqual((await t.call(s.cookie, 'GET', '/api/me')).data.mfa, { required: true, enrolled: true, available: true });
  const stored = t.db.prepare('SELECT code_hash FROM user_mfa_backup').all();
  assert.equal(stored.length, 10);
  for (const c of ok.data.backup_codes) assert.ok(!stored.some((r) => r.code_hash.includes(c.replace('-', ''))), 'backup codes are stored hashed');
  assert.equal(audits(t.db, 'mfa.enable').length, 1);
  assert.equal(audits(t.db, 'mfa.enable')[0].detail, JSON.stringify({ id: t.ids.admin }), 'ids only');
  assert.equal((await t.call(s.cookie, 'POST', '/auth/mfa/setup/start', {})).status, 409, 'already on');
});

test('each sign-in asks once; a used code is refused again; the plus-or-minus-one-step window holds', async () => {
  const t = await start();
  const e = await t.enrol('admin@example.org');
  t.clock.t += 30000; // the setup code is spent; the next 30 seconds' code is fresh
  const s2 = await t.signIn('admin@example.org');
  assert.equal((await t.call(s2.cookie, 'GET', '/auth/mfa/status')).data.state, 'verify');
  assert.equal((await t.call(s2.cookie, 'GET', '/api/people')).status, 401);
  const code = totp(e.secret, t.clock.t);
  const ok = await t.call(s2.cookie, 'POST', '/auth/mfa/verify', { code });
  assert.equal(ok.status, 200);
  // Once per sign-in, not per request.
  for (let i = 0; i < 3; i++) assert.equal((await t.call(s2.cookie, 'GET', '/api/me')).status, 200);
  // The same code on a new sign-in is a replay.
  const s3 = await t.signIn('admin@example.org');
  const replay = await t.call(s3.cookie, 'POST', '/auth/mfa/verify', { code });
  assert.equal(replay.status, 400);
  assert.equal((await t.call(s3.cookie, 'GET', '/api/me')).status, 401);
  // A code from the next 30 seconds works now (a fast phone), and the one after the next one does not.
  assert.equal((await t.call(s3.cookie, 'POST', '/auth/mfa/verify', { code: hotp(e.secret, Math.floor(t.clock.t / 30000) + 2) })).status, 400);
  assert.equal((await t.call(s3.cookie, 'POST', '/auth/mfa/verify', { code: hotp(e.secret, Math.floor(t.clock.t / 30000) + 1) })).status, 200);
});

test('backup codes work once each, and say so in the audit log', async () => {
  const t = await start();
  const e = await t.enrol('finance@example.org');
  const [first, second] = e.codes;
  const s2 = await t.signIn('finance@example.org');
  const used = await t.call(s2.cookie, 'POST', '/auth/mfa/verify', { code: first.toUpperCase().replace('-', ' ') }); // forgiving about case and spacing
  assert.equal(used.status, 200);
  assert.equal(used.data.backup_left, 9);
  assert.equal((await t.call(s2.cookie, 'GET', '/api/me')).status, 200);
  const s3 = await t.signIn('finance@example.org');
  const again = await t.call(s3.cookie, 'POST', '/auth/mfa/verify', { code: first });
  assert.equal(again.status, 400);
  assert.match(again.data.error, /already been used/);
  assert.equal((await t.call(s3.cookie, 'POST', '/auth/mfa/verify', { code: second })).status, 200, 'a different one still works');
  const log = audits(t.db, 'mfa.backup_used');
  assert.equal(log.length, 2);
  assert.ok(log.every((l) => !l.detail.includes(first) && !l.detail.includes(second)), 'the code itself is never logged');
  assert.equal(JSON.parse(log[0].detail).id, t.ids.finance);
});

test('five wrong codes in 15 minutes lock that account and that connection, and it is audited', async () => {
  const t = await start();
  const e = await t.enrol('admin@example.org');
  t.clock.t += 30000;
  const s = await t.signIn('admin@example.org');
  for (let i = 0; i < 5; i++) assert.equal((await t.call(s.cookie, 'POST', '/auth/mfa/verify', { code: '111111' })).status, 400, `try ${i + 1}`);
  const locked = await t.call(s.cookie, 'POST', '/auth/mfa/verify', { code: totp(e.secret, t.clock.t) });
  assert.equal(locked.status, 429, 'even the right code waits');
  assert.match(locked.data.error, /Too many wrong codes/);
  assert.equal((await t.call(s.cookie, 'GET', '/api/me')).status, 401);
  const log = audits(t.db, 'mfa.fail_lockout');
  assert.equal(log.length, 1, 'once, not on every refused try');
  assert.equal(log[0].detail, JSON.stringify({ id: t.ids.admin }));
});

test('the connection limit holds across accounts', async () => {
  const t = await start();
  const a = await t.enrol('admin@example.org');
  const f = await t.enrol('finance@example.org');
  t.clock.t += 30000;
  const sa = await t.signIn('admin@example.org');
  const sf = await t.signIn('finance@example.org');
  for (let i = 0; i < 3; i++) await t.call(sa.cookie, 'POST', '/auth/mfa/verify', { code: '111111' });
  for (let i = 0; i < 2; i++) await t.call(sf.cookie, 'POST', '/auth/mfa/verify', { code: '222222' });
  const r = await t.call(sa.cookie, 'POST', '/auth/mfa/verify', { code: totp(a.secret, t.clock.t) });
  assert.equal(r.status, 429, 'five wrong tries from one address, whoever they were for');
  assert.ok(f);
});

test('granting Finance makes an account required on its next request; taking it away ends that', async () => {
  const t = await start();
  const v = await t.signIn('vol@example.org');
  assert.equal((await t.call(v.cookie, 'GET', '/api/me')).status, 200);
  const adminCookie = t.passed(t.ids.admin);
  assert.equal((await t.call(adminCookie, 'PATCH', `/api/users/${t.ids.volunteer}`, { finance: true })).status, 200);
  const held = await t.call(v.cookie, 'GET', '/api/me');
  assert.equal(held.status, 401);
  assert.equal(held.data.needs_mfa, true);
  assert.equal((await t.call(v.cookie, 'GET', '/auth/mfa/status')).data.state, 'setup');
  assert.equal((await t.call(adminCookie, 'PATCH', `/api/users/${t.ids.volunteer}`, { finance: false })).status, 200);
  assert.equal((await t.call(v.cookie, 'GET', '/api/me')).status, 200);
  // The same for becoming an admin.
  assert.equal((await t.call(adminCookie, 'PATCH', `/api/users/${t.ids.staff}`, { role: 'admin' })).status, 200);
  const st = await t.signIn('staff@example.org');
  assert.equal(st.data.needs_mfa, true);
});

test('a session from before this feature is stepped up on its next request', async () => {
  const t = await start();
  let cookie;
  startSession(t.db, { secure: false }, { setHeader: (_k, v) => { cookie = v.split(';')[0]; } }, t.ids.admin); // the old way: no second step on record
  const r = await t.call(cookie, 'GET', '/api/people');
  assert.equal(r.status, 401);
  assert.equal(r.data.needs_mfa, true);
  assert.equal((await t.call(cookie, 'GET', '/auth/mfa/status')).data.state, 'setup');
});

test('the code sign-in and Google-style first steps are held too (any first step), and sessions still last 30 days', async () => {
  const t = await start();
  const s = await t.signIn('admin@example.org');
  const row = t.db.prepare('SELECT expires_at, mfa_at FROM sessions ORDER BY rowid DESC LIMIT 1').get();
  assert.equal(row.mfa_at, null);
  const days = (Date.parse(row.expires_at) - Date.now()) / 864e5;
  assert.ok(days > 29.9 && days <= 30, `about 30 days, got ${days}`);
  const e = await t.enrol('admin@example.org');
  assert.ok(e && s);
  assert.ok(t.db.prepare('SELECT mfa_at FROM sessions WHERE mfa_at IS NOT NULL').get(), 'passing the step is recorded on the session');
});

test('a live chat stream opened before the second step was needed stops once its session is held', async () => {
  const t = await start({ key: '' }); // no key yet: the admin signs in and opens chat as before
  let cookie;
  startSession(t.db, { secure: false }, { setHeader: (_k, v) => { cookie = v.split(';')[0]; } }, t.ids.admin);
  const ctl = new AbortController();
  const res = await fetch(`${t.base}/api/chats/stream`, { headers: { cookie }, signal: ctl.signal });
  assert.equal(res.status, 200);
  const reader = res.body.getReader();
  await reader.read(); // the retry line
  process.env.MB_MFA_KEY = KEY; // the owner sets the key: this session now needs its second step
  const next = reader.read();
  send([t.ids.admin], null, { type: 'x' });
  const { done } = await Promise.race([next, new Promise((r) => setTimeout(() => r({ done: false, timeout: true }), 1500))]);
  assert.equal(done, true, 'the stream was closed instead of sending');
  ctl.abort();
});

// ---------------------------------------------------------------- exemptions
test('test sign-in and the public demo are exempt', async () => {
  const dev = await start({ dev: true });
  const r = await dev.call(null, 'POST', '/auth/dev', { email: 'admin@example.org' });
  assert.equal(r.status, 200);
  assert.equal((await dev.call(r.cookie, 'GET', '/api/me')).status, 200, 'test sign-in goes straight in, even for an admin');
  closers.pop()();
  // The same account by a real first step is still held in a dev server.
  const dev2 = await start({ dev: true });
  assert.equal((await dev2.signIn('admin@example.org')).data.needs_mfa, true);
  closers.pop()();

  const demo = await start({ demo: true });
  demo.db.prepare("INSERT INTO users (email, role) VALUES ('pastor@gracecommunity.example', 'admin')").run();
  const d = await demo.call(null, 'POST', '/auth/demo', { who: 'pastor' });
  assert.equal(d.status, 200);
  assert.equal((await demo.call(d.cookie, 'GET', '/api/me')).status, 200);
  // Even an old-style session is not held in the demo.
  assert.equal((await demo.call(demo.passed(demo.ids.admin), 'GET', '/api/me')).status, 200);
  let plain;
  startSession(demo.db, { secure: false }, { setHeader: (_k, v) => { plain = v.split(';')[0]; } }, demo.ids.admin);
  assert.equal((await demo.call(plain, 'GET', '/api/me')).status, 200, 'the demo never asks for a code');
});

test('without MB_MFA_KEY nobody can turn it on, nobody is held, and Settings → Checks says so', async () => {
  const t = await start({ key: '' });
  const s = await t.signIn('admin@example.org');
  assert.equal(s.data.needs_mfa, false);
  assert.equal((await t.call(s.cookie, 'GET', '/api/me')).status, 200, 'an admin who can’t set it up is never locked out');
  const st = await t.call(s.cookie, 'POST', '/auth/mfa/setup/start', {});
  assert.equal(st.status, 503);
  assert.equal(st.data.key_missing, true);
  assert.match(st.data.error, /MB_MFA_KEY/);
  assert.equal(t.db.prepare('SELECT COUNT(*) n FROM user_mfa').get().n, 0, 'nothing was created');
  assert.equal((await t.call(s.cookie, 'POST', '/auth/mfa/setup/confirm', { code: '123456' })).status, 503);
  assert.equal((await t.call(s.cookie, 'GET', '/auth/mfa/status')).data.state, 'unavailable');
  assert.equal((await t.call(s.cookie, 'GET', '/api/users')).data.mfa_key, false);
  const row = productionChecks(t.db, {}).checks.find((c) => c.id === 'two_step');
  assert.equal(row.status, 'warn');
  assert.match(row.detail, /MB_MFA_KEY isn’t set/);
  assert.equal(productionChecks(t.db, { MB_MFA_KEY: 'short' }).checks.find((c) => c.id === 'two_step').status, 'warn');
});

test('Settings → Checks counts the required people who haven’t set it up', async () => {
  const t = await start();
  const row = () => productionChecks(t.db, { MB_MFA_KEY: KEY }).checks.find((c) => c.id === 'two_step');
  assert.match(row().detail, /4 of 4 accounts/, 'two admins, the limited admin and the Finance holder');
  assert.equal(row().status, 'info');
  await t.enrol('admin@example.org');
  assert.match(row().detail, /3 of 4/);
  for (const e of ['admin2@example.org', 'limited@example.org', 'finance@example.org']) await t.enrol(e);
  assert.equal(row().status, 'ok');
  assert.match(row().detail, /All 4/);
  assert.ok(!JSON.stringify(row()).includes(KEY), 'never shows the key');
});

// ---------------------------------------------------------------- reset and new phone
test('an admin can reset someone’s two-step; they set up again next time; it is audited by ids', async () => {
  const t = await start();
  const f = await t.enrol('finance@example.org');
  const adminCookie = t.passed(t.ids.admin);
  const list = await t.call(adminCookie, 'GET', '/api/users');
  assert.equal(list.data.users.find((u) => u.id === t.ids.finance).mfa_on, true);
  const r = await t.call(adminCookie, 'POST', `/api/users/${t.ids.finance}/mfa-reset`, {});
  assert.equal(r.status, 200);
  assert.equal(t.db.prepare('SELECT COUNT(*) n FROM user_mfa WHERE user_id = ?').get(t.ids.finance).n, 0);
  assert.equal(t.db.prepare('SELECT COUNT(*) n FROM user_mfa_backup WHERE user_id = ?').get(t.ids.finance).n, 0);
  const held = await t.call(f.cookie, 'GET', '/api/me'); // their open session is stepped back
  assert.equal(held.status, 401);
  assert.equal((await t.call(f.cookie, 'GET', '/auth/mfa/status')).data.state, 'setup');
  assert.equal((await t.call(adminCookie, 'POST', `/api/users/${t.ids.finance}/mfa-reset`, {})).status, 409, 'nothing left to reset');
  const log = audits(t.db, 'mfa.reset');
  assert.equal(log.length, 1);
  assert.equal(log[0].user_id, t.ids.admin, 'who did it');
  assert.equal(log[0].detail, JSON.stringify({ id: t.ids.finance }), 'who it was done to, ids only');
  // The old codes no longer work; a new setup does.
  const s = await t.signIn('finance@example.org');
  assert.equal((await t.call(s.cookie, 'POST', '/auth/mfa/verify', { code: f.codes[0] })).status, 409);
  await t.enrol('finance@example.org');
});

test('who may reset: not a campus-limited admin (an all-campus admin or anyone with Finance), not a non-admin, not the demo', async () => {
  const t = await start();
  await t.enrol('admin2@example.org');
  await t.enrol('finance@example.org');
  await t.enrol('limited@example.org');
  const lim = t.passed(t.ids.limited);
  for (const id of [t.ids.admin2, t.ids.finance, t.ids.limited]) {
    const r = await t.call(lim, 'POST', `/api/users/${id}/mfa-reset`, {});
    assert.equal(r.status, 403, `limited admin → ${id}`);
  }
  assert.equal(t.db.prepare('SELECT COUNT(*) n FROM user_mfa').get().n, 3, 'all still on');
  const staff = await t.signIn('staff@example.org');
  assert.equal((await t.call(staff.cookie, 'POST', `/api/users/${t.ids.finance}/mfa-reset`, {})).status, 403);
  // A half-signed-in admin (first step only) can't reset anyone, themselves included.
  const half = await t.signIn('admin@example.org');
  assert.equal((await t.call(half.cookie, 'POST', `/api/users/${t.ids.admin}/mfa-reset`, {})).status, 401);
  assert.equal((await t.call(half.cookie, 'POST', `/api/users/${t.ids.finance}/mfa-reset`, {})).status, 401);
  // An all-campus admin who has passed the step can.
  assert.equal((await t.call(t.passed(t.ids.admin), 'POST', `/api/users/${t.ids.admin2}/mfa-reset`, {})).status, 200);
});

test('"Use a new phone" needs a passed session and a current code, then starts setup again', async () => {
  const t = await start();
  const e = await t.enrol('admin@example.org');
  t.clock.t += 30000;
  const half = await t.signIn('admin@example.org');
  assert.equal((await t.call(half.cookie, 'POST', '/auth/mfa/restart', { code: totp(e.secret, t.clock.t) })).status, 401, 'not from a half-signed-in session');
  assert.equal(t.db.prepare('SELECT COUNT(*) n FROM user_mfa').get().n, 1);
  assert.equal((await t.call(e.cookie, 'POST', '/auth/mfa/restart', { code: '000000' })).status, 400, 'a wrong code changes nothing');
  assert.equal(t.db.prepare('SELECT COUNT(*) n FROM user_mfa').get().n, 1);
  const ok = await t.call(e.cookie, 'POST', '/auth/mfa/restart', { code: totp(e.secret, t.clock.t) });
  assert.equal(ok.status, 200);
  assert.equal((await t.call(e.cookie, 'GET', '/auth/mfa/status')).data.state, 'setup');
  assert.equal(audits(t.db, 'mfa.reset')[0].detail, JSON.stringify({ id: t.ids.admin, by: t.ids.admin }));
});

test('the escape-hatch script resets one account and leaves the rest alone', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-2fa-script-'));
  try {
    const file = path.join(dir, 'x.db');
    process.env.MB_MFA_KEY = KEY;
    const db = openDb(file);
    const mk = (email) => Number(db.prepare("INSERT INTO users (email, role) VALUES (?, 'admin')").run(email).lastInsertRowid);
    const [a, b] = [mk('a@example.org'), mk('b@example.org')];
    for (const id of [a, b]) {
      db.prepare("INSERT INTO user_mfa (user_id, secret_enc, enabled_at) VALUES (?, ?, datetime('now'))").run(id, sealSecret(Buffer.from('12345678901234567890'), id));
      db.prepare("INSERT INTO user_mfa_backup (user_id, code_hash) VALUES (?, 'x')").run(id);
      db.prepare("INSERT INTO sessions (token, user_id, expires_at, mfa_at) VALUES (?, ?, '2099-01-01T00:00:00.000Z', '2031-01-01T00:00:00.000Z')").run(`t${id}`, id);
    }
    db.close();
    const run = (...args) => spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'scripts/reset-two-step.js', ...args], { env: { ...process.env, MB_DB: file }, encoding: 'utf8' });
    assert.equal(run().status, 2, 'needs an email');
    assert.equal(run('nobody@example.org').status, 1, 'unknown email changes nothing');
    const r = run('A@Example.org');
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /was reset/);
    const after = openDb(file);
    assert.equal(after.prepare('SELECT COUNT(*) n FROM user_mfa WHERE user_id = ?').get(a).n, 0);
    assert.equal(after.prepare('SELECT COUNT(*) n FROM user_mfa WHERE user_id = ?').get(b).n, 1, 'someone else untouched');
    assert.equal(after.prepare('SELECT mfa_at FROM sessions WHERE user_id = ?').get(a).mfa_at, null);
    assert.ok(after.prepare('SELECT mfa_at FROM sessions WHERE user_id = ?').get(b).mfa_at);
    assert.equal(audits(after, 'mfa.reset')[0].detail, JSON.stringify({ id: a, via: 'script' }));
    after.close();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------- security review fixes
test('H1: a waiting setup key is shown only to the session that started it', async () => {
  const t = await start();
  const a = await t.signIn('admin@example.org');
  const b = await t.signIn('admin@example.org'); // a second sign-in (another browser)
  const ka = (await t.call(a.cookie, 'POST', '/auth/mfa/setup/start', {})).data.key;
  assert.equal((await t.call(a.cookie, 'POST', '/auth/mfa/setup/start', {})).data.key, ka, 'the same session keeps its key on refresh');
  const kb = (await t.call(b.cookie, 'POST', '/auth/mfa/setup/start', {})).data.key;
  assert.notEqual(kb, ka, 'another session gets a fresh key, never A’s');
  // A's key no longer works from B, and A can't finish with a key that was replaced.
  const codeA = totp(base32Decode(ka), t.clock.t);
  assert.equal((await t.call(b.cookie, 'POST', '/auth/mfa/setup/confirm', { code: codeA })).status, 400);
  assert.equal((await t.call(a.cookie, 'POST', '/auth/mfa/setup/confirm', { code: codeA })).status, 409);
  assert.equal((await t.call(b.cookie, 'GET', '/api/me')).status, 401);
  assert.equal((await t.call(b.cookie, 'POST', '/auth/mfa/setup/confirm', { code: totp(base32Decode(kb), t.clock.t) })).status, 200);
});

test('M2: an admin can’t reset their own two-step from the account screen', async () => {
  const t = await start();
  await t.enrol('admin@example.org');
  const me = t.passed(t.ids.admin);
  const r = await t.call(me, 'POST', `/api/users/${t.ids.admin}/mfa-reset`, {});
  assert.equal(r.status, 403);
  assert.match(r.data.error, /Use a new phone/);
  assert.equal(t.db.prepare('SELECT COUNT(*) n FROM user_mfa WHERE user_id = ?').get(t.ids.admin).n, 1, 'still on');
});

test('M1: an email goes out when two-step is set up or reset, with no code or key in it', async () => {
  const t = await start();
  t.db.prepare("INSERT INTO settings (key, value) VALUES ('church_name', '\"Grace Church\"')").run();
  outbox.length = 0;
  const e = await t.enrol('finance@example.org');
  const mails = () => outbox.filter((m) => m.to === 'finance@example.org');
  assert.equal(mails().length, 1);
  assert.match(mails()[0].text, /Two-step sign-in was just set up on your Grace Church Hub account\./);
  assert.match(mails()[0].text, /If this wasn’t you, tell an admin straight away\./);
  const everything = JSON.stringify(mails());
  assert.ok(!everything.includes(base32Encode(e.secret)) && !e.codes.some((c) => everything.includes(c)), 'no key or codes');
  // Admin reset.
  assert.equal((await t.call(t.passed(t.ids.admin), 'POST', `/api/users/${t.ids.finance}/mfa-reset`, {})).status, 200);
  assert.equal(mails().length, 2);
  assert.match(mails()[1].text, /was just reset on your Grace Church Hub account/);
  // "Use a new phone".
  const e2 = await t.enrol('finance@example.org');
  assert.equal(mails().length, 3);
  t.clock.t += 30000;
  assert.equal((await t.call(e2.cookie, 'POST', '/auth/mfa/restart', { code: totp(e2.secret, t.clock.t) })).status, 200);
  assert.equal(mails().length, 4);
  assert.match(mails()[3].text, /was just reset/);
});

test('M1: the escape-hatch script sends the notice too (it names the church and never a code)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-2fa-mail-'));
  try {
    const file = path.join(dir, 'x.db');
    process.env.MB_MFA_KEY = KEY;
    const db = openDb(file);
    const id = Number(db.prepare("INSERT INTO users (email, role) VALUES ('a@example.org', 'admin')").run().lastInsertRowid);
    db.prepare("INSERT INTO user_mfa (user_id, secret_enc, enabled_at) VALUES (?, ?, datetime('now'))").run(id, sealSecret(Buffer.from('12345678901234567890'), id));
    db.close();
    const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'scripts/reset-two-step.js', 'a@example.org'], { env: { ...process.env, MB_DB: file, NODE_TEST_CONTEXT: '', MB_DEV_LOGIN: '1' }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /To a@example.org: Two-step sign-in was reset on your Church Hub account/);
    assert.match(r.stdout, /If this wasn’t you, tell an admin straight away\./);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('L2: passing the second step swaps the session token; the old one is worthless', async () => {
  const t = await start();
  const e = await t.enrol('admin@example.org');
  t.clock.t += 30000;
  const raw = async (cookie, method, url, body) => (await fetch(t.base + url, { method, headers: { 'content-type': 'application/json', 'x-mb': '1', cookie }, body: body && JSON.stringify(body) })).status;
  const s = await t.signIn('admin@example.org'); // the cookie a thief might have seen before the code
  const res = await fetch(`${t.base}/auth/mfa/verify`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-mb': '1', cookie: s.cookie }, body: JSON.stringify({ code: totp(e.secret, t.clock.t) }) });
  assert.equal(res.status, 200);
  const fresh = res.headers.getSetCookie()[0].split(';')[0];
  assert.notEqual(fresh, s.cookie);
  assert.match(res.headers.getSetCookie()[0], /HttpOnly/);
  assert.equal(await raw(s.cookie, 'GET', '/api/me'), 401, 'the old cookie is dead');
  assert.equal(await raw(s.cookie, 'GET', '/auth/mfa/status'), 401);
  assert.equal(await raw(fresh, 'GET', '/api/me'), 200, 'the new one works');
  assert.equal(t.db.prepare('SELECT COUNT(*) n FROM sessions WHERE user_id = ? AND mfa_at IS NOT NULL').get(t.ids.admin).n >= 1, true);
});

test('L3: backup codes are stored as an HMAC under a key from MB_MFA_KEY, not a bare hash', async () => {
  const t = await start();
  const e = await t.enrol('admin@example.org');
  const plain = (c) => crypto.createHash('sha256').update(`mfa-backup:${t.ids.admin}:${c.replace('-', '')}`).digest('hex');
  const stored = t.db.prepare('SELECT code_hash FROM user_mfa_backup WHERE user_id = ?').all(t.ids.admin).map((r) => r.code_hash);
  assert.equal(stored.length, 10);
  assert.ok(e.codes.every((c) => !stored.includes(plain(c))), 'not a plain sha256');
  assert.ok(stored.every((h) => /^[0-9a-f]{64}$/.test(h)));
  assert.ok(stored.includes(backupHash(t.ids.admin, e.codes[0])));
  const before = backupHash(t.ids.admin, e.codes[0]);
  process.env.MB_MFA_KEY = `${KEY}-other`;
  assert.notEqual(backupHash(t.ids.admin, e.codes[0]), before, 'a different server key gives different hashes');
});
