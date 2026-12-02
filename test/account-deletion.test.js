// "Delete my account" (Apple 5.1.1(v)): a request an admin reviews. Asking marks the account (once), signs
// out its other devices and stops its pushes, and tells admins in generic words. An admin then deletes the
// account (and only the account: the person in People stays) or cancels the request. Fixed data, never today's date.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { openDb, SCHEMA_VERSION } from '../server/db.js';
import { createApp } from '../server/index.js';
import { startSession } from '../server/auth.js';
import { productionChecks } from '../server/routes/checks.js';

process.env.MB_DEV_LOGIN = '1';
process.env.MB_PUSH_ALLOW_LOCAL = '1'; // lets the test push stand-in on 127.0.0.1 be a subscription
delete process.env.MB_ADMIN_EMAILS;
delete process.env.MB_PUBLIC_DEMO;

let db, server, base, dir;
const cookies = {};
const ids = {};
const run = (sql, ...args) => Number(db.prepare(sql).run(...args).lastInsertRowid);
const one = (sql, ...args) => db.prepare(sql).get(...args);
const count = (sql, ...args) => one(sql, ...args).n;

function account(key, role, { person = null, campuses = null } = {}) {
  const id = run('INSERT INTO users (email, role, person_id, campus_ids) VALUES (?, ?, ?, ?)', `${key}@mb.org`, role, person, campuses);
  ids[key] = id;
  startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies[key] = v.split(';')[0]; } }, id);
  return id;
}
const person = (first, last, campus = 1, email = '') => run('INSERT INTO people (first_name, last_name, campus_id, email, status) VALUES (?, ?, ?, ?, ?)', first, last, campus, email, 'member');
const sub = (userId, n) => run("INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth) VALUES (?, ?, 'k', 'a')", userId, `https://push.example/${userId}/${n}`);
const subsOf = (userId) => count('SELECT COUNT(*) n FROM push_subscriptions WHERE user_id = ?', userId);
const audits = (action) => db.prepare('SELECT * FROM audit_log WHERE action = ?').all(action);

before(async () => {
  db = openDb(':memory:');
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-deletion-'));
  server = createApp({ db, uploadDir: dir }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  db.exec("INSERT INTO campuses (id, name, short_name, timezone) VALUES (1, 'North', 'North', 'America/Chicago'), (2, 'South', 'South', 'America/Chicago')");
  account('admin', 'admin');
  account('admin2', 'admin');
  account('north', 'admin', { campuses: '[1]' }); // a campus-limited admin
  account('staff', 'staff');
});
after(() => { server.closeAllConnections(); server.close(); fs.rmSync(dir, { recursive: true, force: true }); });

async function call(who, method, url, body, headers = {}) {
  const res = await fetch(`${base}/api${url}`, {
    method, headers: { 'content-type': 'application/json', 'x-mb': '1', ...(who ? { cookie: cookies[who] } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}

test('migration 53 adds the request column, empty for everyone', () => {
  assert.ok(SCHEMA_VERSION >= 53);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION);
  assert.ok(db.prepare('PRAGMA table_info(users)').all().some((c) => c.name === 'deletion_requested_at'));
  assert.equal(count('SELECT COUNT(*) n FROM users WHERE deletion_requested_at IS NOT NULL'), 0);
});

test('asking creates one request; asking again changes nothing, tells no one twice and writes one audit line', async () => {
  const pid = person('Ruth', 'Asker', 1, 'ruth@mb.org');
  account('ruth', 'volunteer', { person: pid });
  const before = await call('ruth', 'GET', '/me/deletion-request');
  assert.equal(before.status, 200);
  assert.equal(before.data.requested_at, null);
  assert.equal(before.data.church_name, 'Church', 'the church name helper, with no built-in value');

  const first = await call('ruth', 'POST', '/me/deletion-request');
  assert.equal(first.status, 200);
  assert.equal(first.data.requested, true);
  assert.equal(first.data.already, false);
  assert.ok(first.data.requested_at);
  const stamp = one('SELECT deletion_requested_at d FROM users WHERE id = ?', ids.ruth).d;
  assert.equal(stamp, first.data.requested_at);

  const again = await call('ruth', 'POST', '/me/deletion-request');
  assert.equal(again.status, 200);
  assert.equal(again.data.already, true);
  assert.equal(again.data.requested_at, stamp, 'the first time stays');
  assert.equal(count("SELECT COUNT(*) n FROM users WHERE deletion_requested_at IS NOT NULL AND id = ?", ids.ruth), 1);
  assert.equal(audits('user.deletion_request').filter((a) => a.detail === 'ruth@mb.org').length, 1);
  for (const a of ['admin', 'admin2', 'north']) assert.equal(count("SELECT COUNT(*) n FROM notifications WHERE user_id = ? AND title = 'Someone asked to delete their account'", ids[a]), 1, `${a} told once`);
  assert.equal(count("SELECT COUNT(*) n FROM notifications WHERE user_id = ? AND title LIKE '%delete their account%'", ids.staff), 0, 'only admins');
  assert.equal(count("SELECT COUNT(*) n FROM notifications WHERE user_id = ? AND title LIKE '%delete their account%'", ids.ruth), 0, 'not the person themselves');
  assert.equal(count('SELECT COUNT(*) n FROM users WHERE id = ?', ids.ruth), 1, 'asking deletes nothing');
  assert.equal(count('SELECT COUNT(*) n FROM people WHERE id = ?', pid), 1);
});

test('the request needs the x-mb header and a signed-in account', async () => {
  const noHeader = await fetch(`${base}/api/me/deletion-request`, { method: 'POST', headers: { cookie: cookies.staff } });
  assert.equal(noHeader.status, 403);
  assert.equal(count('SELECT COUNT(*) n FROM users WHERE id = ? AND deletion_requested_at IS NOT NULL', ids.staff), 0);
  const noHeaderDel = await fetch(`${base}/api/me/deletion-request`, { method: 'DELETE', headers: { cookie: cookies.staff } });
  assert.equal(noHeaderDel.status, 403);
  assert.equal((await call(null, 'POST', '/me/deletion-request')).status, 401);
  assert.equal((await call(null, 'GET', '/me/deletion-request')).status, 401);
});

test('it is rate limited per account, and the limit counts repeated asks', async () => {
  account('rate', 'volunteer', { person: person('Rae', 'Rate') });
  for (let i = 0; i < 5; i++) assert.equal((await call('rate', 'POST', '/me/deletion-request')).status, 200, `try ${i + 1}`);
  const sixth = await call('rate', 'POST', '/me/deletion-request');
  assert.equal(sixth.status, 429);
  assert.match(sixth.data.error, /Please wait/);
  assert.equal((await call('rate', 'DELETE', '/me/deletion-request')).status, 429, 'taking it back shares the limit');
  assert.equal(count('SELECT COUNT(*) n FROM audit_log WHERE action = ? AND detail = ?', 'user.deletion_request', 'rate@mb.org'), 1);
  // Another account is not held up by it.
  assert.equal((await call('staff', 'GET', '/me/deletion-request')).status, 200);
});

test('a waiting account (not linked yet) can ask, look and take it back, and still reaches nothing else', async () => {
  account('wait', 'volunteer'); // no person: limited
  assert.equal((await call('wait', 'GET', '/people')).status, 403, 'it is waiting');
  assert.equal((await call('wait', 'GET', '/me/deletion-request')).status, 200);
  const asked = await call('wait', 'POST', '/me/deletion-request');
  assert.equal(asked.status, 200, JSON.stringify(asked.data));
  assert.equal(asked.data.requested, true);
  assert.equal(one('SELECT deletion_requested_at d FROM users WHERE id = ?', ids.wait).d !== null, true);
  assert.equal((await call('wait', 'GET', '/users')).status, 403, 'admin routes stay closed to it');
  assert.equal((await call('wait', 'POST', `/users/${ids.wait}/deletion-request/approve`)).status, 403, 'it cannot approve its own request');
  const back = await call('wait', 'DELETE', '/me/deletion-request');
  assert.equal(back.status, 200);
  assert.equal(back.data.requested, false);
  assert.equal(one('SELECT deletion_requested_at d FROM users WHERE id = ?', ids.wait).d, null);
  assert.equal(audits('user.deletion_withdraw').length >= 1, true);
});

test('asking signs out the other devices and stops pushes, keeps this device, and touches no one else', async () => {
  const pid = person('Dina', 'Devices', 1, 'dina@mb.org');
  account('dina', 'volunteer', { person: pid });
  // A second and third device for the same account, and a bystander with a device.
  const other = {};
  for (const k of ['phone', 'laptop']) startSession(db, { secure: false }, { setHeader: (_k, v) => { other[k] = v.split(';')[0]; } }, ids.dina);
  sub(ids.dina, 1); sub(ids.dina, 2);
  const keeper = sub(ids.staff, 1);
  assert.equal(count('SELECT COUNT(*) n FROM sessions WHERE user_id = ?', ids.dina), 3);
  assert.equal((await call('dina', 'POST', '/me/deletion-request')).status, 200);
  assert.equal(count('SELECT COUNT(*) n FROM sessions WHERE user_id = ?', ids.dina), 1, 'only this device stays signed in');
  assert.equal(subsOf(ids.dina), 0);
  assert.equal((await call('dina', 'GET', '/me')).status, 200, 'this device still works');
  const res = await fetch(`${base}/api/me`, { headers: { cookie: other.phone } });
  assert.equal(res.status, 401, 'the other devices are signed out');
  assert.ok(one('SELECT 1 x FROM push_subscriptions WHERE id = ?', keeper), 'others keep their devices');
  assert.ok(count('SELECT COUNT(*) n FROM sessions WHERE user_id = ?', ids.staff) >= 1);
});

test('the notice has no name or email, on the lock screen or in the inbox', async (t) => {
  const pushes = [];
  const ps = http.createServer((req, res) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => { pushes.push(Buffer.concat(c)); res.writeHead(201).end(); }); }).listen(0);
  await new Promise((r) => ps.once('listening', r));
  t.after(() => { ps.closeAllConnections(); ps.close(); });
  const ua = crypto.createECDH('prime256v1'); ua.generateKeys();
  const authSecret = crypto.randomBytes(16);
  const subscribed = await call('admin', 'POST', '/push/subscriptions', { endpoint: `http://127.0.0.1:${ps.address().port}/push/admin`, keys: { p256dh: ua.getPublicKey('base64url'), auth: authSecret.toString('base64url') } });
  assert.ok(subscribed.status < 300, JSON.stringify(subscribed.data));

  account('quincy', 'volunteer', { person: person('Quincy', 'Uniqueperson', 1, 'quincy.unique@mb.org') });
  assert.equal((await call('quincy', 'POST', '/me/deletion-request')).status, 200);
  for (let i = 0; i < 100 && !pushes.length; i++) await new Promise((r) => setTimeout(r, 20));
  assert.ok(pushes.length, 'a push arrived');
  const p = decryptPush(pushes[0], ua, authSecret);
  assert.equal(p.title, 'An account deletion request');
  assert.equal(p.body, 'Open the Hub to review it.');
  assert.doesNotMatch(JSON.stringify(p), /Quincy|Uniqueperson|quincy|mb\.org/i, 'no name or email in the push');
  const inbox = JSON.stringify((await call('admin', 'GET', '/notifications')).data);
  assert.match(inbox, /Someone asked to delete their account/);
  assert.doesNotMatch(inbox, /Quincy|Uniqueperson|quincy\.unique/i, 'nor in the inbox');
  assert.doesNotMatch(JSON.stringify(db.prepare('SELECT * FROM notifications WHERE title LIKE ?').all('%delete their account%')), /Quincy|quincy\.unique/i);
});

function decryptPush(buf, ua, authSecret) {
  const salt = buf.subarray(0, 16);
  const idlen = buf[20];
  const asPublic = buf.subarray(21, 21 + idlen);
  const rest = buf.subarray(21 + idlen);
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), ua.getPublicKey(), asPublic]);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', ua.computeSecret(asPublic), authSecret, keyInfo, 32));
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const d = crypto.createDecipheriv('aes-128-gcm', cek, nonce);
  d.setAuthTag(rest.subarray(rest.length - 16));
  const plain = Buffer.concat([d.update(rest.subarray(0, rest.length - 16)), d.final()]);
  return JSON.parse(plain.subarray(0, plain.lastIndexOf(2)).toString());
}

test('only admins see and decide requests; nobody can act on someone else’s', async () => {
  const pid = person('Oscar', 'Other', 1, 'oscar@mb.org');
  account('oscar', 'volunteer', { person: pid });
  account('victim', 'volunteer', { person: person('Vera', 'Victim') });
  assert.equal((await call('victim', 'POST', '/me/deletion-request')).status, 200);
  // Oscar asking marks only Oscar.
  assert.equal((await call('oscar', 'POST', '/me/deletion-request')).status, 200);
  assert.equal(one('SELECT deletion_requested_at d FROM users WHERE id = ?', ids.victim).d !== null, true);
  // Oscar cannot cancel, approve or list Vera's request, and a withdrawal only touches his own.
  for (const who of ['oscar', 'staff']) {
    assert.equal((await call(who, 'POST', `/users/${ids.victim}/deletion-request/approve`)).status, 403, `${who} approve`);
    assert.equal((await call(who, 'POST', `/users/${ids.victim}/deletion-request/cancel`)).status, 403, `${who} cancel`);
    assert.equal((await call(who, 'GET', '/users')).status, 403, `${who} list`);
    assert.equal((await call(who, 'DELETE', `/users/${ids.victim}`)).status, 403, `${who} delete`);
  }
  assert.equal((await call('oscar', 'DELETE', '/me/deletion-request')).status, 200);
  assert.equal(one('SELECT deletion_requested_at d FROM users WHERE id = ?', ids.oscar).d, null);
  assert.equal(one('SELECT deletion_requested_at d FROM users WHERE id = ?', ids.victim).d !== null, true, 'Vera’s request is untouched');
  assert.equal(count('SELECT COUNT(*) n FROM users WHERE id = ?', ids.victim), 1);
  // Admins see the list, oldest first, with who asked.
  const list = (await call('admin', 'GET', '/users')).data.deletion_requests;
  const vera = list.find((r) => r.id === ids.victim);
  assert.equal(vera.email, 'victim@mb.org');
  assert.equal(vera.person_name, 'Vera Victim');
  assert.ok(vera.requested_at);
  assert.ok(!list.some((r) => r.id === ids.oscar), 'a withdrawn request is gone from the list');
});

test('approving deletes the account (sessions, devices) and only the account: the person and their history stay', async () => {
  const pid = person('Gail', 'Goes', 1, 'gail@mb.org');
  const team = run("INSERT INTO teams (name, campus_id) VALUES ('Greeters', 1)");
  const pos = run("INSERT INTO positions (team_id, name) VALUES (?, 'Door')", team);
  const svc = run("INSERT INTO services (campus_id, title, starts_at, duration_min) VALUES (1, 'Sunday', '2030-03-03T10:00', 60)");
  run("INSERT INTO assignments (service_id, position_id, person_id, status) VALUES (?, ?, ?, 'accepted')", svc, pos, pid);
  account('gail', 'volunteer', { person: pid });
  sub(ids.gail, 1);
  assert.equal((await call('gail', 'POST', '/me/deletion-request')).status, 200);
  const keep = { people: count('SELECT COUNT(*) n FROM people'), assignments: count('SELECT COUNT(*) n FROM assignments'), users: count('SELECT COUNT(*) n FROM users') };

  const gone = await call('admin', 'POST', `/users/${ids.gail}/deletion-request/approve`);
  assert.equal(gone.status, 200, JSON.stringify(gone.data));
  assert.equal(count('SELECT COUNT(*) n FROM users WHERE id = ?', ids.gail), 0, 'the account is gone');
  assert.equal(count('SELECT COUNT(*) n FROM sessions WHERE user_id = ?', ids.gail), 0);
  assert.equal(subsOf(ids.gail), 0);
  assert.equal((await call('gail', 'GET', '/me')).status, 401, 'the old session no longer works');
  assert.deepEqual({ ...one('SELECT first_name, last_name, email, status, archived FROM people WHERE id = ?', pid) }, { first_name: 'Gail', last_name: 'Goes', email: 'gail@mb.org', status: 'member', archived: 0 }, 'the person is untouched');
  assert.equal(count('SELECT COUNT(*) n FROM people'), keep.people);
  assert.equal(count('SELECT COUNT(*) n FROM assignments WHERE person_id = ?', pid), 1, 'serving history stays');
  assert.equal(count('SELECT COUNT(*) n FROM assignments'), keep.assignments);
  assert.equal(count('SELECT COUNT(*) n FROM users'), keep.users - 1, 'exactly one account went');
  const a = audits('user.deletion_approve').filter((x) => x.detail === 'gail@mb.org');
  assert.equal(a.length, 1);
  assert.equal(a[0].user_id, ids.admin, 'the audit names the admin who decided');
  // Deciding twice is refused kindly, and nobody is asked for a missing account.
  assert.equal((await call('admin', 'POST', `/users/${ids.gail}/deletion-request/approve`)).status, 404);
});

test('approving an account that never asked is refused: this is not a second way to delete anyone', async () => {
  account('calm', 'volunteer', { person: person('Cal', 'Calm') });
  const r = await call('admin', 'POST', `/users/${ids.calm}/deletion-request/approve`);
  assert.equal(r.status, 409);
  assert.match(r.data.error, /hasn’t asked to be deleted/);
  assert.equal(count('SELECT COUNT(*) n FROM users WHERE id = ?', ids.calm), 1);
  assert.equal((await call('admin', 'POST', `/users/${ids.calm}/deletion-request/cancel`)).status, 409);
});

test('an admin cannot approve their own request, and cancel puts nothing on the account', async () => {
  assert.equal((await call('admin2', 'POST', '/me/deletion-request')).status, 200);
  const self = await call('admin2', 'POST', `/users/${ids.admin2}/deletion-request/approve`);
  assert.equal(self.status, 400);
  assert.match(self.data.error, /can’t delete your own account/);
  assert.equal(count('SELECT COUNT(*) n FROM users WHERE id = ?', ids.admin2), 1);
  // Another admin can decide it.
  const cancelled = await call('admin', 'POST', `/users/${ids.admin2}/deletion-request/cancel`);
  assert.equal(cancelled.status, 200);
  assert.equal(one('SELECT deletion_requested_at d FROM users WHERE id = ?', ids.admin2).d, null);
});

test('cancel keeps the account, clears the request and is audited; the person can ask again later', async () => {
  const pid = person('Cleo', 'Cancel', 1, 'cleo@mb.org');
  account('cleo', 'volunteer', { person: pid });
  assert.equal((await call('cleo', 'POST', '/me/deletion-request')).status, 200);
  const r = await call('admin', 'POST', `/users/${ids.cleo}/deletion-request/cancel`);
  assert.equal(r.status, 200);
  assert.equal(count('SELECT COUNT(*) n FROM users WHERE id = ?', ids.cleo), 1, 'the account stays');
  assert.equal(one('SELECT deletion_requested_at d FROM users WHERE id = ?', ids.cleo).d, null);
  assert.equal(audits('user.deletion_cancel').filter((x) => x.detail === 'cleo@mb.org').length, 1);
  assert.equal(count('SELECT COUNT(*) n FROM people WHERE id = ?', pid), 1);
  assert.equal((await call('cleo', 'GET', '/me/deletion-request')).data.requested_at, null);
  assert.equal((await call('cleo', 'POST', '/me/deletion-request')).data.already, false, 'a fresh request');
});

test('a campus-limited admin decides only for accounts they could manage anywhere else', async () => {
  const northP = person('Nia', 'North', 1);
  const southP = person('Sol', 'South', 2);
  account('nia', 'volunteer', { person: northP });
  account('sol', 'volunteer', { person: southP });
  for (const k of ['nia', 'sol']) assert.equal((await call(k, 'POST', '/me/deletion-request')).status, 200);
  const seen = (await call('north', 'GET', '/users')).data.deletion_requests.map((r) => r.id);
  assert.ok(seen.includes(ids.nia), 'sees their campus');
  assert.ok(!seen.includes(ids.sol), 'does not see the other campus');
  const out = await call('north', 'POST', `/users/${ids.sol}/deletion-request/approve`);
  assert.equal(out.status, 403);
  assert.match(out.data.error, /outside your campuses/);
  assert.equal((await call('north', 'POST', `/users/${ids.sol}/deletion-request/cancel`)).status, 403);
  assert.equal(count('SELECT COUNT(*) n FROM users WHERE id = ?', ids.sol), 1);
  assert.equal(one('SELECT deletion_requested_at d FROM users WHERE id = ?', ids.sol).d !== null, true);
  // An admin who covers every campus can.
  assert.equal((await call('admin', 'POST', `/users/${ids.sol}/deletion-request/approve`)).status, 200);
  // In their own campus, they can.
  assert.equal((await call('north', 'POST', `/users/${ids.nia}/deletion-request/approve`)).status, 200);
  assert.equal(count('SELECT COUNT(*) n FROM users WHERE id IN (?, ?)', ids.nia, ids.sol), 0);
  assert.equal(count('SELECT COUNT(*) n FROM people WHERE id IN (?, ?)', northP, southP), 2, 'both people stay');
  // Not their own, and not another admin's.
  assert.equal((await call('north', 'POST', '/me/deletion-request')).status, 200);
  const mine = await call('north', 'POST', `/users/${ids.north}/deletion-request/approve`);
  assert.equal(mine.status, 403);
  assert.match(mine.data.error, /covers every campus|every campus/);
});

test('the ordinary delete button still works the same way, with the same audit line', async () => {
  account('plain', 'volunteer', { person: person('Pia', 'Plain') });
  sub(ids.plain, 1);
  assert.equal((await call('admin', 'DELETE', `/users/${ids.plain}`)).status, 200);
  assert.equal(count('SELECT COUNT(*) n FROM users WHERE id = ?', ids.plain), 0);
  assert.equal(subsOf(ids.plain), 0);
  assert.equal(audits('user.delete').filter((x) => x.detail === 'plain@mb.org').length, 1);
});

test('the church’s own contact is shown to the person, and Checks counts what is waiting', async () => {
  assert.equal((await call('admin', 'PATCH', '/settings', { account_contact: 'office@example.org' })).status, 200);
  assert.equal((await call('staff', 'GET', '/me/deletion-request')).data.contact, 'office@example.org');
  assert.equal((await call('wait', 'GET', '/me/deletion-request')).data.contact, 'office@example.org', 'a waiting account sees it too');
  assert.equal((await call('admin', 'PATCH', '/settings', { church_name: 'Grace Chapel' })).status, 200);
  assert.equal((await call('staff', 'GET', '/me/deletion-request')).data.church_name, 'Grace Chapel');
  const row = productionChecks(db, {}).checks.find((c) => c.id === 'deletion_requests');
  assert.equal(row.status, 'warn');
  assert.match(row.detail, /asked to delete their account/);
  assert.match(row.detail, /never removes the person’s record/);
  db.prepare('UPDATE users SET deletion_requested_at = NULL').run();
  assert.equal(productionChecks(db, {}).checks.find((c) => c.id === 'deletion_requests').status, 'ok');
});

test('the public demo takes no requests', async () => {
  process.env.MB_PUBLIC_DEMO = '1';
  try {
    const r = await call('staff', 'POST', '/me/deletion-request');
    assert.equal(r.status, 403);
    assert.equal(r.data.error, 'Not available in the demo.');
    assert.equal(one('SELECT deletion_requested_at d FROM users WHERE id = ?', ids.staff).d, null);
  } finally { delete process.env.MB_PUBLIC_DEMO; }
});

test('the screens say what happens, use the church’s own words, and are wired into the member app and the Hub', () => {
  const read = (f) => fs.readFileSync(new URL(f, import.meta.url), 'utf8');
  const ui = read('../public/js/delete-account.js');
  for (const phrase of ['Your sign-in account will be deleted', 'usually within a few days', 'giving statements the church has to keep', 'serving history', 'Questions?']) assert.ok(ui.includes(phrase), phrase);
  assert.ok(!/Meadowbrook/.test(ui), 'no church named in code');
  assert.match(read('../public/js/member/main.js'), /#\/delete-account/);
  assert.match(read('../public/js/member/main.js'), /parts\[0\] === 'delete-account'/);
  assert.match(read('../public/js/app.js'), /openDeleteAccountDialog/);
});

// ---------------------------------------------------------------- security review follow-ups (L1 to L5)
import { userForEmail, toUser } from '../server/auth.js';
import { setSetting } from '../server/db.js';

test('L1: after approval, signing in again with that email makes a new, empty account that waits to be linked', async () => {
  setSetting(db, 'sign_in_policy', 'anyone');
  const pid = person('Rhea', 'Returns', 1, 'rhea@mb.org');
  account('rhea', 'volunteer', { person: pid });
  assert.equal((await call('rhea', 'POST', '/me/deletion-request')).status, 200);
  const oldId = ids.rhea;
  void oldId;
  assert.equal((await call('admin', 'POST', `/users/${oldId}/deletion-request/approve`)).status, 200);
  const again = userForEmail(db, 'rhea@mb.org', { first_name: 'Rhea' });
  assert.ok(again && again.email === 'rhea@mb.org', 'sign-in is not blocked');
  assert.equal(one('SELECT COUNT(*) n FROM users WHERE email = ?', 'rhea@mb.org').n, 1);
  assert.equal(again.deletion_requested_at, null);
  assert.equal(again.person_id, null, 'not linked to the old record');
  const row = db.prepare('SELECT u.*, p.status person_status, p.signed_up_at person_signed_up_at FROM users u LEFT JOIN people p ON p.id = u.person_id WHERE u.id = ?').get(again.id);
  assert.equal(toUser(row).limited, true, 'waiting to be linked');
});

test('L1, L2: the screens no longer say sign-in is blocked, and say notifications are off on all devices', () => {
  const read = (f) => fs.readFileSync(new URL(f, import.meta.url), 'utf8');
  const ui = read('../public/js/delete-account.js');
  const settings = read('../public/js/pages/settings.js');
  assert.ok(!/won[’']t be able to sign in/i.test(ui) && !/can[’']t sign in after this/i.test(settings));
  assert.ok(ui.includes('a new, empty account is made'));
  assert.ok(settings.includes('they get a new account that is waiting to be linked'));
  assert.ok(ui.includes('notifications are turned off on all your devices') && ui.includes('Notifications are turned off on all your devices'));
  assert.ok(!ui.includes('on your other devices were turned off'));
});

test('L3: asking, withdrawing and asking again is recorded each time but tells the admins once', async () => {
  account('repeat', 'volunteer', { person: person('Rex', 'Repeat') });
  const notes = () => count("SELECT COUNT(*) n FROM notifications WHERE user_id = ? AND title = 'Someone asked to delete their account'", ids.admin);
  const b = notes();
  assert.equal((await call('repeat', 'POST', '/me/deletion-request')).status, 200);
  assert.equal((await call('repeat', 'DELETE', '/me/deletion-request')).status, 200);
  assert.equal((await call('repeat', 'POST', '/me/deletion-request')).status, 200);
  assert.equal(notes(), b + 1);
  assert.equal(audits('user.deletion_request').filter((a) => a.detail === 'repeat@mb.org').length, 2, 'every request is still audited');
});

test('L4: a campus-limited admin gets 403, never 409, for an account outside their campuses that never asked', async () => {
  account('quiet', 'volunteer', { person: person('Quin', 'Quiet', 2) });
  for (const act of ['approve', 'cancel']) {
    assert.equal((await call('north', 'POST', `/users/${ids.quiet}/deletion-request/${act}`)).status, 403, act);
    assert.equal((await call('admin', 'POST', `/users/${ids.quiet}/deletion-request/${act}`)).status, 409, `${act}: an unrestricted admin may learn it`);
  }
  assert.equal((await call('north', 'POST', '/users/999999/deletion-request/approve')).status, 404);
});

test('L5: a request is told only to admins who could manage that account', async () => {
  account('southask', 'volunteer', { person: person('Sue', 'Southask', 2) });
  const notes = (who) => count("SELECT COUNT(*) n FROM notifications WHERE user_id = ? AND title = 'Someone asked to delete their account'", ids[who]);
  const b = { north: notes('north'), admin: notes('admin') };
  assert.equal((await call('southask', 'POST', '/me/deletion-request')).status, 200);
  assert.equal(notes('north'), b.north, 'the north admin hears nothing about a south account');
  assert.equal(notes('admin'), b.admin + 1, 'an admin for every campus does');
  account('northask', 'volunteer', { person: person('Nate', 'Northask', 1) });
  const n2 = notes('north');
  assert.equal((await call('northask', 'POST', '/me/deletion-request')).status, 200);
  assert.equal(notes('north'), n2 + 1, 'but is told about their own campus');
});

test('a campus-limited admin cannot cancel their own request through the admin route', async () => {
  account('north2', 'admin', { campuses: '[1]' });
  assert.equal((await call('north2', 'POST', '/me/deletion-request')).status, 200);
  assert.equal((await call('north2', 'POST', `/users/${ids.north2}/deletion-request/cancel`)).status, 403);
  assert.equal(one('SELECT deletion_requested_at d FROM users WHERE id = ?', ids.north2).d !== null, true);
  assert.equal((await call('north2', 'DELETE', '/me/deletion-request')).status, 200, 'their own route still works');
});

test('a waiting account still gets 403 on other deletion paths and its other routes', async () => {
  account('waiter2', 'volunteer');
  for (const url of ['/me/deletion-request/anything', '/ME/deletion-request', '/my/schedule']) {
    const r = await call('waiter2', 'GET', url);
    assert.equal(r.status, 403, url);
  }
  assert.equal((await call('waiter2', 'POST', '/me/deletion-request/anything')).status, 403);
});

test('asking closes the other devices’ live streams', async () => {
  const { streams } = await import('../server/live.js');
  account('streamy', 'volunteer', { person: person('Stu', 'Streamy') });
  const hashes = db.prepare('SELECT token FROM sessions WHERE user_id = ?').all(ids.streamy).map((r) => r.token);
  startSession(db, { secure: false }, { setHeader: () => {} }, ids.streamy);
  const other = db.prepare('SELECT token FROM sessions WHERE user_id = ?').all(ids.streamy).map((r) => r.token).find((t) => !hashes.includes(t));
  let ended = 0;
  const fake = { userId: ids.streamy, token: other, res: { end() { ended++; } }, stop() {} };
  streams.add(fake);
  assert.equal((await call('streamy', 'POST', '/me/deletion-request')).status, 200);
  assert.equal(ended, 1, 'the other device’s stream was ended');
  assert.ok(!streams.has(fake));
});
