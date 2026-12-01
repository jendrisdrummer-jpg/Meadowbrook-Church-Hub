// Audit M4: with sign-in open to anyone, an account that isn't linked to a person in People sees only
// what a signed-out visitor sees (plus its own account basics) until an admin links it. Staff, leaders,
// admins and accounts an admin gave a switch are never limited. Dates are fixed, never today's.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { openDb, setSetting } from '../server/db.js';
import { createApp } from '../server/index.js';
import crypto from 'node:crypto';
import { startSession, userForEmail, toUser, WAITING_SQL } from '../server/auth.js';
import { streams } from '../server/live.js';

process.env.MB_DEV_LOGIN = '1';
delete process.env.MB_ADMIN_EMAILS;

let db, server, base, dir;
const cookies = {};
const ids = {};
const run = (sql, ...args) => Number(db.prepare(sql).run(...args).lastInsertRowid);

function account(key, role, { person = null, flags = '' } = {}) {
  const id = run(`INSERT INTO users (email, role, person_id${flags ? `, ${flags}` : ''}) VALUES (?, ?, ?${flags ? ', 1' : ''})`, `${key}@mb.org`, role, person);
  ids[key] = id;
  startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies[key] = v.split(';')[0]; } }, id);
  return id;
}

before(async () => {
  db = openDb(':memory:');
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-unlinked-'));
  fs.writeFileSync(path.join(dir, 'pic.jpg'), 'not really a photo');
  server = createApp({ db, uploadDir: dir }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  db.exec("INSERT INTO campuses (id, name, short_name, timezone) VALUES (1, 'North', 'North', 'America/Chicago')");

  ids.pat = run("INSERT INTO people (first_name, last_name, campus_id, photo) VALUES ('Pat', 'Served', 1, '/uploads/pic.jpg')");
  ids.lee = run("INSERT INTO people (first_name, last_name, campus_id) VALUES ('Lee', 'Linked', 1)");
  ids.nora = run("INSERT INTO people (first_name, last_name, email, campus_id) VALUES ('Nora', 'Newcomer', 'nora@example.org', 1)");

  // A service with a roster, a group with a member, a group chat, a public and a members-only event, a published message.
  const svc = ids.svc = run("INSERT INTO services (campus_id, title, starts_at, duration_min) VALUES (1, 'Sunday', '2030-03-03T10:00', 60)");
  const team = run("INSERT INTO teams (name, campus_id) VALUES ('Greeters', 1)");
  const pos = run("INSERT INTO positions (team_id, name) VALUES (?, 'Door')", team);
  run("INSERT INTO assignments (service_id, position_id, person_id, status, sent_at) VALUES (?, ?, ?, 'accepted', '2030-02-01 09:00:00')", svc, pos, ids.pat);
  const grp = run("INSERT INTO groups (name, campus_id, group_type) VALUES ('Tuesday Men', 1, 'Men')");
  run('INSERT INTO group_members (group_id, person_id) VALUES (?, ?)', grp, ids.pat);
  ids.chat = run("INSERT INTO chats (kind, name) VALUES ('group', 'Greeters chat')");
  run('INSERT INTO chat_members (chat_id, person_id) VALUES (?, ?)', ids.chat, ids.pat);
  ids.pub = run("INSERT INTO events (title, starts_at, visibility, published, signup) VALUES ('Open Picnic', '2030-06-01T10:00', 'public', 1, 1)");
  ids.members = run("INSERT INTO events (title, starts_at, visibility, published, signup) VALUES ('Members Retreat', '2030-06-08T10:00', 'members', 1, 1)");
  run("INSERT INTO media (video_id, title, yt_title, status, day, recorded_at, campus_id) VALUES ('v1', 'Standing Firm', 'Standing Firm', 'published', '2030-01-06', '2030-01-06T16:00:00Z', 1)");

  account('admin', 'admin');                                          // unlinked on purpose: role-granted access stays
  account('staff', 'staff');
  account('leader', 'leader');
  account('vol', 'volunteer', { person: ids.lee });
  account('wait', 'volunteer');                                       // came in through sign-up, not linked
  account('waitfin', 'volunteer', { flags: 'finance' });              // an admin gave it a switch: not limited
  account('waitcourses', 'volunteer', { flags: 'courses' });
});
after(() => { server.closeAllConnections(); server.close(); fs.rmSync(dir, { recursive: true, force: true }); });

async function call(who, method, url, body) {
  const res = await fetch(`${base}${url.startsWith('/uploads') ? '' : '/api'}${url}`, {
    method, headers: { 'content-type': 'application/json', 'x-mb': '1', ...(who ? { cookie: cookies[who] } : {}) }, body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}

const LOCKED = [
  ['GET', '/services?from=2030-01-01&to=2030-12-31'], ['GET', '/services?all=1&from=2030-01-01&to=2030-12-31'], ['GET', '/services/1'], ['GET', '/my/schedule'], ['GET', '/groups'], ['GET', '/chats'], ['GET', '/chats/unread'],
  ['GET', '/chats/stream'], ['GET', '/search?q=pat'], ['GET', '/campuses'], ['GET', '/settings'], ['GET', '/songs'], ['GET', '/tasks'], ['GET', '/tasks/summary'],
  ['GET', '/notifications'], ['GET', '/dashboard'], ['GET', '/forms'], ['GET', '/classes'], ['GET', '/me/person'], ['GET', '/me/studies'], ['GET', '/giving/mine'],
  ['GET', '/people'], ['GET', '/teams'], ['GET', '/users'], ['POST', '/blockouts', { start_date: '2030-05-01', end_date: '2030-05-02' }],
  ['POST', '/feedback', { category: 'bug', body: 'hi' }], ['GET', '/uploads/pic.jpg'],
];

test('an unlinked volunteer account reaches no roster, directory, group, chat or personal route', async () => {
  for (const [method, url, body] of LOCKED) {
    const r = await call('wait', method, url, body);
    assert.equal(r.status, 403, `${method} ${url}`);
    assert.match(r.data.error, /isn’t connected to your church profile yet/, url);
    assert.equal(r.data.not_linked, true, url);
  }
});

test('the same routes work for a linked volunteer, so the limit is only about the link', async () => {
  for (const url of ['/services?from=2030-01-01&to=2030-12-31', '/groups', '/chats', '/campuses', '/songs', '/tasks']) assert.equal((await call('vol', 'GET', url)).status, 200, url);
  assert.equal((await call('vol', 'GET', '/uploads/pic.jpg')).status, 200);
  // A linked volunteer sees who is serving (the roster, with photos): exactly what a waiting account must not.
  const all = (await call('vol', 'GET', '/services?all=1&from=2030-01-01&to=2030-12-31')).data;
  assert.ok(all.some((s) => s.title === 'Sunday'));
  const plan = await call('vol', 'GET', `/services/${ids.svc}`);
  assert.equal(plan.status, 200);
  assert.match(JSON.stringify(plan.data), /Pat/);
  assert.equal((await call('wait', 'GET', '/services?all=1&from=2030-01-01&to=2030-12-31')).status, 403);
  assert.equal((await call('wait', 'GET', `/services/${ids.svc}`)).status, 403);
});

test('an unlinked account gets only public events, and sees none that are members-only', async () => {
  const list = (await call('wait', 'GET', '/events?from=2030-01-01')).data;
  assert.deepEqual(list.map((e) => e.title), ['Open Picnic']);
  assert.equal((await call('wait', 'GET', `/events/${ids.pub}`)).status, 200);
  assert.equal((await call('wait', 'GET', `/events/${ids.members}`)).status, 404, 'a members-only event is not there for a waiting account');
  // The same account, once linked, and a linked volunteer, see both.
  assert.deepEqual((await call('vol', 'GET', '/events?from=2030-01-01')).data.map((e) => e.title), ['Open Picnic', 'Members Retreat']);
  // A guest sees exactly what the waiting account sees.
  assert.deepEqual((await call(null, 'GET', '/events?from=2030-01-01')).data.map((e) => e.title), ['Open Picnic']);
});

test('public things still work: messages, giving page, push key, signing up for a public event, the app config', async () => {
  const watch = await call('wait', 'GET', '/watch');
  assert.equal(watch.status, 200);
  assert.ok(watch.data.items.some((m) => m.title === 'Standing Firm'));
  assert.equal((await call('wait', 'GET', '/giving/config')).status, 200);
  assert.equal((await call('wait', 'GET', '/push/key')).status, 200);
  const cfg = await call('wait', 'GET', '/app/config');
  assert.equal(cfg.status, 200);
  assert.equal(cfg.data.user.limited, true);
  assert.equal(cfg.data.user.linked, false);
  assert.equal((await call('vol', 'GET', '/app/config')).data.user.limited, false);
  assert.equal((await call(null, 'GET', '/app/config')).data.user, null);
  // Signing up for an event is allowed as a visitor would (typed details, never the account), and a members-only one is not.
  const open = await call('wait', 'POST', `/events/${ids.pub}/signups`, { name: 'Wendy Wait', email: 'wendy@example.org', count: 1 });
  assert.ok([200, 201].includes(open.status), `public event sign-up: ${open.status}`);
  assert.equal(db.prepare('SELECT user_id FROM event_signups WHERE event_id = ?').get(ids.pub).user_id, null, 'recorded as a visitor, not tied to the account');
  assert.equal((await call('wait', 'POST', `/events/${ids.members}/signups`, { name: 'Wendy Wait', email: 'wendy@example.org', count: 1 })).status, 404);
});

test('a waiting account keeps its own basics: who am I, its theme, and asking the office', async () => {
  const me = await call('wait', 'GET', '/me');
  assert.equal(me.status, 200);
  assert.equal(me.data.limited, true);
  assert.equal(me.data.personId, null);
  assert.equal((await call('wait', 'PATCH', '/me', { theme: 'dark' })).status, 200);
  assert.equal(db.prepare('SELECT theme FROM users WHERE id = ?').get(ids.wait).theme, 'dark');
  const before = db.prepare("SELECT COUNT(*) n FROM notifications WHERE kind = 'account'").get().n;
  assert.deepEqual((await call('wait', 'POST', '/me/link-request')).data, { linked: false, notified: true });
  assert.deepEqual((await call('wait', 'POST', '/me/link-request')).data, { linked: false, notified: false });
  assert.equal(db.prepare("SELECT COUNT(*) n FROM notifications WHERE kind = 'account'").get().n, before + 1, 'the office is told once');
  assert.equal(db.prepare('SELECT person_id FROM users WHERE id = ?').get(ids.wait).person_id, null, 'asking never links');
  // A waiting account is a limited one, not a signed-out one: other writes still need a session and the x-mb header.
  assert.equal((await call(null, 'GET', '/me')).status, 401);
});

test('staff, leaders, admins and switch holders are unaffected even with no linked person', async () => {
  for (const who of ['admin', 'staff', 'leader', 'waitfin', 'waitcourses']) {
    const me = (await call(who, 'GET', '/me')).data;
    assert.equal(me.limited, false, who);
    assert.equal(me.personId, null, `${who} is unlinked`);
    for (const url of ['/services?from=2030-01-01&to=2030-12-31', '/groups', '/chats', '/campuses', '/songs']) assert.equal((await call(who, 'GET', url)).status, 200, `${who} ${url}`);
    assert.equal((await call(who, 'GET', '/uploads/pic.jpg')).status, 200, `${who} photos`);
    assert.deepEqual((await call(who, 'GET', '/events?from=2030-01-01')).data.map((e) => e.title), ['Open Picnic', 'Members Retreat'], who);
  }
  assert.equal((await call('staff', 'GET', '/people')).status, 200);
  assert.equal((await call('admin', 'GET', '/users')).status, 200);
});

test('linking the account restores access at once, and only an admin can do it', async () => {
  // Nobody below admin links, and the waiting account cannot link itself.
  for (const who of ['wait', 'vol', 'leader', 'staff']) assert.equal((await call(who, 'PATCH', `/users/${ids.wait}`, { person_id: ids.nora })).status, 403, who);
  assert.equal((await call('wait', 'GET', '/groups')).status, 403);
  // The office lists it, with a suggestion only (the email matches), and nothing was linked by that.
  const list = (await call('admin', 'GET', '/users')).data;
  assert.ok(list.unlinked.some((u) => u.id === ids.wait));
  assert.equal(db.prepare('SELECT person_id FROM users WHERE id = ?').get(ids.wait).person_id, null);
  // Linked by an admin: the same cookie now sees everything a linked volunteer does.
  assert.equal((await call('admin', 'PATCH', `/users/${ids.wait}`, { person_id: ids.nora })).status, 200);
  for (const url of ['/services?from=2030-01-01&to=2030-12-31', '/groups', '/chats', '/campuses']) assert.equal((await call('wait', 'GET', url)).status, 200, url);
  assert.equal((await call('wait', 'GET', '/uploads/pic.jpg')).status, 200);
  assert.deepEqual((await call('wait', 'GET', '/events?from=2030-01-01')).data.map((e) => e.title), ['Open Picnic', 'Members Retreat']);
  assert.equal((await call('wait', 'GET', '/me')).data.limited, false);
  // Unlinking puts it back where it was.
  assert.equal((await call('admin', 'PATCH', `/users/${ids.wait}`, { person_id: null })).status, 200);
  assert.equal((await call('wait', 'GET', '/groups')).status, 403);
});

test('someone already in People who signs in under “anyone” gets an unlinked account that is never linked by its email', async () => {
  setSetting(db, 'sign_in_policy', 'anyone');
  const u = userForEmail(db, 'Nora@Example.org', { first_name: 'Nora' });
  assert.equal(u.person_id, null, 'matching email in People: unlinked, never auto-linked');
  assert.equal(u.role, 'volunteer');
  let cookie;
  startSession(db, { secure: false }, { setHeader: (_k, v) => { cookie = v.split(';')[0]; } }, u.id);
  cookies.signup = cookie;
  assert.equal((await call('signup', 'GET', '/me')).data.limited, true);
  assert.equal((await call('signup', 'GET', '/services?from=2030-01-01&to=2030-12-31')).status, 403);
  assert.equal((await call('signup', 'GET', '/groups')).status, 403);
  assert.equal((await call('signup', 'GET', '/chats')).status, 403);
  assert.deepEqual((await call('signup', 'GET', '/events?from=2030-01-01')).data.map((e) => e.title), ['Open Picnic']);
});

// ---- unconfirmed self sign-ups (owner decision 1 Dec 2026, option a)
function signIn(key, email, profile) {
  const u = userForEmail(db, email, profile);
  ids[key] = u.id;
  startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies[key] = v.split(';')[0]; } }, u.id);
  return u;
}
const stranger = () => db.prepare('SELECT * FROM people WHERE id = ?').get(ids.strangerPerson);

test('a stranger who signs up is linked to a new guest person but is still waiting', async () => {
  setSetting(db, 'sign_in_policy', 'anyone');
  const u = signIn('stranger', 'Sam.Stranger@Example.net', { first_name: 'Sam', last_name: 'Stranger' });
  ids.strangerPerson = u.person_id;
  assert.ok(u.person_id, 'a person was created and linked at birth');
  assert.equal(stranger().status, 'guest');
  assert.ok(stranger().signed_up_at);
  const me = (await call('stranger', 'GET', '/me')).data;
  assert.equal(me.limited, true);
  for (const url of ['/services?from=2030-01-01&to=2030-12-31', '/groups', '/chats', '/people', '/uploads/pic.jpg']) assert.equal((await call('stranger', 'GET', url)).status, 403, url);
  assert.deepEqual((await call('stranger', 'GET', '/events?from=2030-01-01')).data.map((e) => e.title), ['Open Picnic']);
  const cfg = (await call('stranger', 'GET', '/app/config')).data.user;
  assert.deepEqual([cfg.limited, cfg.linked], [true, true], 'the app can tell “waiting to be confirmed” from “not connected”');
});

test('staff confirm a sign-up by status; the same cookie opens, and guest or inactive keep it closed', async () => {
  const url = '/services?from=2030-01-01&to=2030-12-31';
  assert.equal((await call('stranger', 'GET', url)).status, 403);
  assert.equal((await call('stranger', 'PATCH', `/people/${ids.strangerPerson}`, { status: 'regular' })).status, 403, 'a waiting account cannot confirm itself');
  assert.equal((await call('leader', 'PATCH', `/people/${ids.strangerPerson}`, { status: 'regular' })).status, 403, 'staff only');
  assert.equal((await call('staff', 'PATCH', `/people/${ids.strangerPerson}`, { status: 'regular' })).status, 200);
  assert.equal((await call('stranger', 'GET', url)).status, 200);
  assert.equal((await call('stranger', 'GET', '/me')).data.limited, false);
  assert.equal((await call('stranger', 'GET', '/uploads/pic.jpg')).status, 200);
  for (const [status, open] of [['guest', 403], ['member', 200], ['inactive', 403], ['regular', 200]]) {
    assert.equal((await call('staff', 'PATCH', `/people/${ids.strangerPerson}`, { status })).status, 200);
    assert.equal((await call('stranger', 'GET', url)).status, open, status);
  }
  assert.equal((await call('staff', 'PATCH', `/people/${ids.strangerPerson}`, { status: 'guest' })).status, 200);
  assert.equal((await call('stranger', 'GET', '/groups')).status, 403, 'back to guest locks it again');
});

test('being welcomed does not confirm anyone', async () => {
  assert.equal((await call('leader', 'PATCH', `/signups/${ids.strangerPerson}`, { welcomed: true })).status, 200);
  assert.equal((await call('stranger', 'GET', '/me')).data.limited, true);
});

test('a guest staff added by hand (no sign-up date) is not waiting', async () => {
  const guest = run("INSERT INTO people (first_name, last_name, status, campus_id) VALUES ('Gus', 'Guest', 'guest', 1)");
  account('gus', 'volunteer', { person: guest });
  assert.equal((await call('gus', 'GET', '/me')).data.limited, false);
  assert.equal((await call('gus', 'GET', '/groups')).status, 200);
});

test('an unconfirmed sign-up that an admin gave a switch to is not limited', async () => {
  const other = run("INSERT INTO people (first_name, last_name, status, signed_up_at) VALUES ('Tess', 'Switch', 'guest', '2030-01-01 00:00:00')");
  account('swit', 'volunteer', { person: other, flags: 'announce' });
  assert.equal((await call('swit', 'GET', '/me')).data.limited, false, 'a switch is a deliberate grant');
});

test('link-request: a waiting linked sign-up asks staff once a week, not twice with the sign-up notice', async () => {
  db.prepare("UPDATE people SET status = 'guest' WHERE id = ?").run(ids.strangerPerson);
  const staffNotes = () => db.prepare("SELECT COUNT(*) n FROM notifications WHERE user_id = ? AND title LIKE 'Waiting for confirmation%'").get(ids.staff).n;
  assert.ok(db.prepare('SELECT link_requested_at FROM users WHERE id = ?').get(ids.stranger).link_requested_at, 'the sign-up notice started the week');
  assert.deepEqual((await call('stranger', 'POST', '/me/link-request', {})).data, { linked: false, notified: false });
  assert.equal(staffNotes(), 0);
  db.prepare("UPDATE users SET link_requested_at = datetime('now', '-8 days') WHERE id = ?").run(ids.stranger);
  assert.deepEqual((await call('stranger', 'POST', '/me/link-request', {})).data, { linked: false, notified: true });
  assert.equal(staffNotes(), 1);
  assert.deepEqual((await call('stranger', 'POST', '/me/link-request', {})).data, { linked: false, notified: false }, 'once a week at most');
  assert.equal(staffNotes(), 1);
  // A confirmed or hand-added person is not waiting, so there is nothing to ask.
  assert.deepEqual((await call('vol', 'POST', '/me/link-request', {})).data, { linked: true, notified: false });
  // The no-person case still asks the admins to link it.
  db.prepare('UPDATE users SET link_requested_at = NULL WHERE id = ?').run(ids.wait);
  assert.equal((await call('wait', 'POST', '/me/link-request', {})).data.notified, true);
  assert.ok(db.prepare("SELECT 1 FROM notifications WHERE user_id = ? AND title LIKE 'Account needs linking%'").get(ids.admin));
});

test('App sign-ups marks who is waiting; Settings → Checks counts them', async () => {
  const list = (await call('leader', 'GET', '/signups?status=done')).data;
  assert.equal(list.find((p) => p.id === ids.strangerPerson).waiting, true);
  await call('staff', 'PATCH', `/people/${ids.strangerPerson}`, { status: 'member' });
  assert.equal((await call('leader', 'GET', '/signups?status=done')).data.find((p) => p.id === ids.strangerPerson).waiting, false);
  await call('staff', 'PATCH', `/people/${ids.strangerPerson}`, { status: 'guest' });
  const { productionChecks } = await import('../server/routes/checks.js');
  const waiting = (n) => productionChecks(db, {}).checks.find((c) => c.id === 'waiting_accounts').detail.startsWith(n);
  // wait and signup (no person) and the stranger; gus (no sign-up date), vol, admin and switch holders are not counted.
  assert.ok(waiting('3 accounts are waiting'));
  await call('staff', 'PATCH', `/people/${ids.strangerPerson}`, { status: 'regular' });
  assert.ok(waiting('2 accounts are waiting'));
});

// ---- re-audit Low findings (L1 push wording, L2 audit detail, L3 streams, I1 SQL/JS parity)

// Reads one web push the way a phone would: decrypts the aes128gcm body (RFC 8291) with the subscriber's keys.
function decryptPush(body, ua, authSecret) {
  const salt = body.subarray(0, 16);
  const idlen = body[20];
  const asPublic = body.subarray(21, 21 + idlen);
  const shared = ua.computeSecret(asPublic);
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), ua.getPublicKey(), asPublic]);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', shared, authSecret, keyInfo, 32));
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const enc = body.subarray(21 + idlen);
  const d = crypto.createDecipheriv('aes-128-gcm', cek, nonce);
  d.setAuthTag(enc.subarray(enc.length - 16));
  const plain = Buffer.concat([d.update(enc.subarray(0, enc.length - 16)), d.final()]);
  return JSON.parse(plain.subarray(0, plain.length - 1).toString());
}

test('link-request pushes carry no name or email, while the inbox keeps the detail', async () => {
  const ua = crypto.createECDH('prime256v1');
  ua.generateKeys();
  const authSecret = crypto.randomBytes(16);
  const endpoint = 'https://push.example/lowfix';
  run("INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, ui) VALUES (?, ?, ?, ?, 'app')", ids.staff, endpoint, ua.getPublicKey().toString('base64url'), authSecret.toString('base64url'));
  run("INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, ui) VALUES (?, ?, ?, ?, 'app')", ids.admin, `${endpoint}-admin`, ua.getPublicKey().toString('base64url'), authSecret.toString('base64url'));
  const sent = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if (String(url).startsWith('https://push.example/')) { sent.push(decryptPush(Buffer.from(opts.body), ua, authSecret)); return { status: 201 }; }
    return realFetch(url, opts);
  };
  try {
    setSetting(db, 'sign_in_policy', 'anyone');
    const u = signIn('pushy', 'pushy.person@example.net', { first_name: 'Pushy', last_name: 'Person' });
    sent.length = 0; // the sign-up's own notice is already generic; this test is about the link request
    db.prepare("UPDATE users SET link_requested_at = datetime('now', '-8 days') WHERE id = ?").run(u.id);
    assert.equal((await call('pushy', 'POST', '/me/link-request', {})).data.notified, true);
    // The no-person case (an admin links it) is just as quiet.
    db.prepare('UPDATE users SET link_requested_at = NULL WHERE id = ?').run(ids.wait);
    assert.equal((await call('wait', 'POST', '/me/link-request', {})).data.notified, true);
    await new Promise((r) => setTimeout(r, 100));
  } finally { globalThis.fetch = realFetch; }
  assert.equal(sent.length, 3, 'waiting notice to staff and admin, linking notice to the admin');
  assert.deepEqual(sent.map((m) => m.title).sort(), ['An account needs linking', 'Someone is waiting for confirmation', 'Someone is waiting for confirmation']);
  const text = JSON.stringify(sent).toLowerCase();
  for (const secret of ['pushy', 'example.net', 'wait@mb.org']) assert.ok(!text.includes(secret), `push must not contain ${secret}`);
  assert.ok(sent.every((m) => m.url), 'a tap opens the app');
  // The inbox still has the detail for people who open the Hub.
  assert.ok(db.prepare("SELECT 1 FROM notifications WHERE title LIKE 'Waiting for confirmation: Pushy%' AND body LIKE '%pushy.person@example.net%'").get());
});

test('a status change is audited with from and to; other edits are not', async () => {
  const pid = signIn('audited', 'audited@example.net', { first_name: 'Ada', last_name: 'Audit' }).person_id;
  const last = () => JSON.parse(db.prepare("SELECT detail FROM audit_log WHERE action = 'person.update' ORDER BY id DESC LIMIT 1").get().detail);
  assert.equal((await call('staff', 'PATCH', `/people/${pid}`, { status: 'member' })).status, 200);
  assert.deepEqual(last().status, { from: 'guest', to: 'member' });
  assert.equal((await call('staff', 'PATCH', `/people/${pid}`, { status: 'member', last_name: 'Audited' })).status, 200);
  assert.equal(last().status, undefined, 'same status: nothing to record');
});

test('confirming or locking a sign-up closes its open streams; a hand-added guest’s are untouched', async () => {
  const u = signIn('streamer', 'streamer@example.net', { first_name: 'Stan', last_name: 'Stream' });
  const open = async (key) => {
    const ctl = new AbortController();
    const res = await fetch(`${base}/api/chats/stream`, { headers: { cookie: cookies[key] }, signal: ctl.signal });
    assert.equal(res.status, 200);
    res.body.getReader().read().catch(() => {});
    return ctl;
  };
  const mine = () => [...streams].filter((x) => x.userId === u.id).length;
  assert.equal((await call('staff', 'PATCH', `/people/${u.person_id}`, { status: 'regular' })).status, 200);
  const ctl = await open('streamer');
  assert.equal(mine(), 1);
  assert.equal((await call('staff', 'PATCH', `/people/${u.person_id}`, { status: 'regular', first_name: 'Stanley' })).status, 200);
  assert.equal(mine(), 1, 'no status change, stream stays');
  assert.equal((await call('staff', 'PATCH', `/people/${u.person_id}`, { status: 'guest' })).status, 200);
  assert.equal(mine(), 0, 'locking closes the stream');
  ctl.abort();
  // A person staff added by hand has no sign-up date: status changes there don't touch streams.
  const hand = run("INSERT INTO people (first_name, last_name, status, campus_id) VALUES ('Hank', 'Hand', 'guest', 1)");
  account('hank', 'volunteer', { person: hand });
  const c2 = await open('hank');
  assert.equal((await call('staff', 'PATCH', `/people/${hand}`, { status: 'member' })).status, 200);
  assert.equal([...streams].filter((x) => x.userId === ids.hank).length, 1);
  c2.abort();
});

test('WAITING_SQL and toUser(...).limited agree for every account', () => {
  // Cover each status with and without a sign-up date, switches, roles and an inactive account.
  let n = 0;
  for (const status of ['guest', 'regular', 'member', 'inactive']) {
    for (const signedUp of [null, '2030-01-01 00:00:00']) {
      const pid = run('INSERT INTO people (first_name, last_name, status, signed_up_at) VALUES (?, ?, ?, ?)', 'P', `${status}${n}`, status, signedUp);
      run('INSERT INTO users (email, role, person_id) VALUES (?, ?, ?)', `parity${n++}@mb.org`, 'volunteer', pid);
    }
  }
  run("INSERT INTO users (email, role, person_id, announce) VALUES ('parity-switch@mb.org', 'volunteer', ?, 1)", ids.pat);
  run("INSERT INTO users (email, role, active) VALUES ('parity-off@mb.org', 'volunteer', 0)");
  run("INSERT INTO users (email, role) VALUES ('parity-staff@mb.org', 'staff')");
  const rows = db.prepare(`SELECT u.*, p.first_name, p.last_name, p.nickname, p.photo, p.status AS person_status, p.signed_up_at AS person_signed_up_at
    FROM users u LEFT JOIN people p ON p.id = u.person_id WHERE u.active = 1`).all();
  const bySql = new Set(db.prepare(`SELECT u.id FROM users u LEFT JOIN people p ON p.id = u.person_id WHERE ${WAITING_SQL}`).all().map((r) => r.id));
  assert.ok(rows.length > 15);
  for (const row of rows) assert.equal(bySql.has(row.id), toUser(row).limited, `${row.email}`);
  assert.ok(bySql.size > 3 && bySql.size < rows.length, 'the fixtures include both waiting and open accounts');
});
