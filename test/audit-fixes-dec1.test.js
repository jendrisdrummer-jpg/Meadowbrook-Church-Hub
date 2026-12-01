// Security-audit fixes that don't change who can do what: chat upload limits and orphan clean-up, push
// subscriptions ending with the account, recurring gifts matched by email only when unlinked, audit lines
// for six more actions (ids and counts, never names), a nameless event sign-up push, no church name in code,
// and the 25 MB people import running ahead of the 2 MB JSON limit. Fixed dates only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import http from 'node:http';
import { openDb, purgeStale, getSetting } from '../server/db.js';
import { createApp } from '../server/index.js';
import { startSession } from '../server/auth.js';
import { signOutRequest } from '../public/js/signout.js';

process.env.MB_PUSH_ALLOW_LOCAL = '1';
let db, server, base, dir;
const cookies = {};
const run = (sql, ...args) => Number(db.prepare(sql).run(...args).lastInsertRowid);
const person = (first, email = '') => run("INSERT INTO people (first_name, last_name, email, campus_id) VALUES (?, 'Test', ?, 1)", first, email);
const user = (key, role, extra = {}) => {
  const pid = person(key, `${key}@d1.test`);
  const id = run('INSERT INTO users (email, role, person_id, finance, announce) VALUES (?, ?, ?, ?, ?)', `${key}@d1.test`, role, pid, extra.finance ? 1 : 0, extra.announce ? 1 : 0);
  startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies[key] = v.split(';')[0]; } }, id);
  return { id, pid };
};
const api = async (who, method, url, body) => {
  const res = await fetch(`${base}/api${url}`, { method, headers: { 'content-type': 'application/json', 'x-mb': '1', ...(who ? { cookie: cookies[who] } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const ct = res.headers.get('content-type') || '';
  return { status: res.status, data: ct.includes('json') ? await res.json() : await res.text() };
};
const audits = (action) => db.prepare('SELECT user_id, detail FROM audit_log WHERE action = ? ORDER BY id').all(action);
let ids;

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-d1-'));
  db = openDb(':memory:');
  run("INSERT INTO campuses (name, short_name, timezone) VALUES ('Main', 'Main', 'America/Chicago')");
  ids = { admin: user('admin', 'admin', { finance: true, announce: true }), vol: user('vol', 'volunteer'), ann: user('ann', 'volunteer'), bob: user('bob', 'volunteer') };
  server = createApp({ db, uploadDir: dir }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.closeAllConnections(); server.close(); fs.rmSync(dir, { recursive: true, force: true }); });

// ---------------------------------------------------------------- M2 chat uploads
const upload = (who, chat, bytes = Buffer.from('x')) => fetch(`${base}/api/chats/${chat}/files`, { method: 'POST', headers: { cookie: cookies[who], 'x-mb': '1', 'content-type': 'application/octet-stream', 'x-file-type': 'text/plain', 'x-file-name': 'a.txt' }, body: bytes });

test('chat uploads are limited to 60 files an hour per account, with a kind 429', async () => {
  const chat = (await api('admin', 'POST', '/chats', { name: 'Uploads', person_ids: [ids.vol.pid, ids.ann.pid] })).data.id;
  for (let i = 0; i < 60; i++) assert.equal((await upload('vol', chat)).status, 201, `upload ${i + 1}`);
  const over = await upload('vol', chat);
  assert.equal(over.status, 429);
  assert.match((await over.json()).error, /lot of files/);
  assert.equal((await upload('ann', chat)).status, 201, 'another account is not held back');
});

test('chat uploads are also limited to 500 MB an hour', async () => {
  const chat = (await api('admin', 'POST', '/chats', { name: 'Big', person_ids: [ids.bob.pid] })).data.id;
  const mb20 = Buffer.alloc(20 * 1048576);
  for (let i = 0; i < 25; i++) assert.equal((await upload('bob', chat, mb20)).status, 201, `file ${i + 1}`); // 500 MB
  assert.equal((await upload('bob', chat)).status, 429);
});

test('the daily clean-up removes chat uploads never sent with a message, after a day, and their files', () => {
  // Its own database: the fixed 2030 clock would otherwise end the other tests' sign-ins.
  const db = openDb(':memory:');
  const run = (sql, ...args) => Number(db.prepare(sql).run(...args).lastInsertRowid);
  const now = new Date('2030-01-15T12:00:00Z');
  const chat = run("INSERT INTO chats (kind, name) VALUES ('group', 'Clean')");
  const msg = run("INSERT INTO messages (chat_id, body) VALUES (?, 'hi')", chat);
  fs.mkdirSync(path.join(dir, 'chat'), { recursive: true });
  const add = (name, messageId, at) => {
    fs.writeFileSync(path.join(dir, 'chat', name), 'x');
    return run('INSERT INTO message_files (chat_id, message_id, name, mime, size, file, created_at) VALUES (?, ?, ?, ?, 1, ?, ?)', chat, messageId, name, 'text/plain', name, at);
  };
  const oldOrphan = add('old-orphan.txt', null, '2030-01-14 11:59:59');
  const newOrphan = add('new-orphan.txt', null, '2030-01-14 12:00:01');
  const attached = add('attached.txt', msg, '2029-01-01 00:00:00');
  assert.equal(purgeStale(db, now, { uploadDir: dir }).orphans, 1);
  const left = db.prepare('SELECT id FROM message_files WHERE chat_id = ?').all(chat).map((f) => f.id);
  assert.deepEqual(left.sort(), [newOrphan, attached].sort());
  assert.ok(!left.includes(oldOrphan));
  assert.ok(!fs.existsSync(path.join(dir, 'chat', 'old-orphan.txt')), 'file removed from disk');
  assert.ok(fs.existsSync(path.join(dir, 'chat', 'new-orphan.txt')) && fs.existsSync(path.join(dir, 'chat', 'attached.txt')));
  assert.equal(purgeStale(db, now, { uploadDir: dir }).orphans, 0, 'a second run finds nothing');
});

// ---------------------------------------------------------------- M3 push after sign-out
const sub = (userId, n) => run("INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth) VALUES (?, ?, 'k', 'a')", userId, `https://push.example/${userId}/${n}`);
const subsOf = (userId) => db.prepare('SELECT COUNT(*) n FROM push_subscriptions WHERE user_id = ?').get(userId).n;

test('deactivating or deleting an account removes all its push subscriptions', async () => {
  const a = user('gone1', 'volunteer');
  const b = user('gone2', 'volunteer');
  sub(a.id, 1); sub(a.id, 2); sub(b.id, 1);
  const keeper = sub(ids.vol.id, 99);
  assert.equal((await api('admin', 'PATCH', `/users/${a.id}`, { active: false })).status, 200);
  assert.equal(subsOf(a.id), 0, 'deactivated: none left');
  assert.equal((await api('admin', 'DELETE', `/users/${b.id}`)).status, 200);
  assert.equal(subsOf(b.id), 0, 'deleted: none left');
  assert.ok(db.prepare('SELECT 1 FROM push_subscriptions WHERE id = ?').get(keeper), 'other accounts are untouched');
});

test('signing out takes this device off push first, and never waits on it', async () => {
  const calls = [];
  const fetchFn = async (url, opts) => { calls.push(['fetch', url, opts.method, opts.headers['x-mb']]); return { ok: true }; };
  await signOutRequest({ disable: async () => { calls.push(['disable']); }, fetchFn });
  assert.deepEqual(calls.map((c) => c[0]), ['disable', 'fetch'], 'push first, then sign-out');
  assert.deepEqual(calls[1].slice(1), ['/auth/logout', 'POST', '1']);
  calls.length = 0;
  await signOutRequest({ disable: async () => { throw new Error('no push here'); }, fetchFn });
  assert.deepEqual(calls.map((c) => c[0]), ['fetch'], 'a push error still signs out');
  calls.length = 0;
  await signOutRequest({ disable: () => new Promise(() => {}), fetchFn, waitMs: 20 });
  assert.deepEqual(calls.map((c) => c[0]), ['fetch'], 'a hung push call still signs out');
  calls.length = 0;
  await signOutRequest({ fetchFn });
  assert.deepEqual(calls.map((c) => c[0]), ['fetch'], 'push not set up');
});

test('both sign-out buttons go through signOutRequest', () => {
  for (const f of ['../public/js/app.js', '../public/js/member/main.js']) {
    const src = fs.readFileSync(new URL(f, import.meta.url), 'utf8');
    assert.match(src, /signOutRequest\(\{ disable: await loadDisablePush\(\) \}\)/, f);
    assert.ok(!/fetch\('\/auth\/logout'/.test(src), `${f} no longer posts to /auth/logout directly`);
  }
});

// ---------------------------------------------------------------- L1 recurring gifts
test('someone sharing an email cannot see or cancel a recurring gift linked to another person', async () => {
  const fund = db.prepare('SELECT id FROM funds LIMIT 1').get().id;
  const a = user('gina', 'volunteer');
  const b = user('hal', 'volunteer');
  db.prepare("UPDATE people SET email = 'shared@home.test' WHERE id IN (?, ?)").run(a.pid, b.pid);
  const linked = run("INSERT INTO recurring_gifts (person_id, email, amount_cents, every, subscription_id, fund_id) VALUES (?, 'shared@home.test', 500, 'month', 'sub_linked', ?)", a.pid, fund);
  const loose = run("INSERT INTO recurring_gifts (person_id, email, amount_cents, every, subscription_id, fund_id) VALUES (NULL, 'shared@home.test', 700, 'month', 'sub_loose', ?)", fund);
  const mineIds = async (who) => (await api(who, 'GET', '/giving/mine')).data.recurring.map((x) => x.id);
  assert.ok((await mineIds('gina')).includes(linked), 'the owner sees it');
  assert.ok(!(await mineIds('hal')).includes(linked), 'someone sharing the email does not');
  assert.ok((await mineIds('hal')).includes(loose), 'an unlinked gift still matches by email');
  assert.equal((await api('hal', 'POST', `/giving/recurring/${linked}/cancel`, {})).status, 404);
  assert.equal(db.prepare('SELECT status FROM recurring_gifts WHERE id = ?').get(linked).status, 'active');
});

test('a Stripe subscription whose email is shared by two people is not guessed onto one of them', async (t) => {
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_d1';
  t.after(() => { delete process.env.STRIPE_WEBHOOK_SECRET; });
  const fund = db.prepare('SELECT id FROM funds LIMIT 1').get().id;
  person('Twin1', 'twins@home.test'); person('Twin2', 'twins@home.test'); const solo = person('Solo', 'solo@home.test');
  const hook = (type, object) => {
    const raw = JSON.stringify({ id: `evt_${crypto.randomUUID()}`, type, data: { object } });
    const ts = Math.floor(Date.now() / 1000);
    const sig = crypto.createHmac('sha256', 'whsec_d1').update(`${ts}.${raw}`).digest('hex');
    return fetch(`${base}/stripe/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'stripe-signature': `t=${ts},v1=${sig}` }, body: raw });
  };
  const sub = (id, email) => ({ mode: 'subscription', subscription: id, customer: `cus_${id}`, metadata: { fund_id: String(fund), amount_cents: '1000', fee_cents: '0', every: 'month' }, customer_details: { email, name: 'X' } });
  assert.equal((await hook('checkout.session.completed', sub('sub_twins', 'twins@home.test'))).status, 200);
  assert.equal((await hook('checkout.session.completed', sub('sub_solo', 'solo@home.test'))).status, 200);
  assert.equal(db.prepare("SELECT person_id FROM recurring_gifts WHERE subscription_id = 'sub_twins'").get().person_id, null);
  assert.equal(db.prepare("SELECT person_id FROM recurring_gifts WHERE subscription_id = 'sub_solo'").get().person_id, solo);
});

// ---------------------------------------------------------------- L2 audit lines
test('six more actions write an audit line with ids or counts only', async () => {
  // Announcement edit and cancel
  const an = run("INSERT INTO announcements (title, body, send_at) VALUES ('SECRET-TITLE', 'b', ?)", new Date(Date.now() + 30 * 864e5).toISOString().replace('T', ' ').slice(0, 19));
  assert.equal((await api('admin', 'PATCH', `/announcements/${an}`, { title: 'SECRET-NEW-TITLE' })).status, 200);
  assert.equal((await api('admin', 'PATCH', `/announcements/${an}`, { canceled: true })).status, 200);
  assert.deepEqual(audits('announcement.edit').map((a) => JSON.parse(a.detail)), [{ id: an }]);
  assert.deepEqual(audits('announcement.cancel').map((a) => JSON.parse(a.detail)), [{ id: an }]);

  // Connect card delete
  const card = run("INSERT INTO connect_cards (campus_id, first_name, last_name, email) VALUES (1, 'Zed', 'Guestman', 'zed@guest.test')");
  assert.equal((await api('admin', 'DELETE', `/connect-cards/${card}`)).status, 200);
  assert.deepEqual(audits('connect_card.delete').map((a) => JSON.parse(a.detail)), [{ id: card }]);

  // Giving settings
  assert.equal((await api('admin', 'PATCH', '/finance/settings', { fee_percent: 2.9 })).status, 200);
  assert.deepEqual(audits('finance.settings').map((a) => JSON.parse(a.detail)), [{ fee_percent: true, fee_fixed: false }]);

  // Event sign-ups CSV
  const ev = (await api('admin', 'POST', '/admin/events', { title: 'Picnic', starts_at: '2031-06-01T10:00', published: true, signup: true })).data.id;
  run("INSERT INTO event_signups (event_id, name, email, count, status, key) VALUES (?, 'Pat Private', 'pat@x.test', 1, 'confirmed', 'k1')", ev);
  const csv = await api('admin', 'GET', `/admin/events/${ev}/signups.csv`);
  assert.equal(csv.status, 200);
  assert.ok(csv.data.includes('Pat Private'));
  assert.deepEqual(audits('event.signups_export').map((a) => JSON.parse(a.detail)), [{ event: ev, rows: 1 }]);

  // Song file delete
  const song = run("INSERT INTO songs (title) VALUES ('Hymn')");
  const sf = run("INSERT INTO song_files (song_id, kind, name, file, mime, size) VALUES (?, 'sheet', 'a.pdf', 'zzz.pdf', 'application/pdf', 1)", song);
  assert.equal((await api('admin', 'DELETE', `/song-files/${sf}`)).status, 200);
  assert.deepEqual(audits('song.file_delete').map((a) => JSON.parse(a.detail)), [{ id: sf, song }]);

  // Chat members
  const chat = (await api('admin', 'POST', '/chats', { name: 'Members', person_ids: [] })).data.id;
  assert.equal((await api('admin', 'POST', `/chats/${chat}/members`, { person_ids: [ids.vol.pid, ids.ann.pid] })).status, 200);
  assert.equal((await api('admin', 'DELETE', `/chats/${chat}/members/${ids.ann.pid}`)).status, 200);
  assert.deepEqual(audits('chat.members.add').map((a) => JSON.parse(a.detail)), [{ chat, added: 2 }]);
  assert.deepEqual(audits('chat.members.remove').map((a) => JSON.parse(a.detail)), [{ chat, removed: 1, self: false }]);

  const all = db.prepare("SELECT detail FROM audit_log WHERE action IN ('announcement.edit','announcement.cancel','connect_card.delete','finance.settings','event.signups_export','song.file_delete','chat.members.add','chat.members.remove')").all().map((r) => r.detail).join('\n');
  assert.ok(!/SECRET|Zed|Guestman|zed@|Pat Private|pat@|Test/.test(all), 'no names or text in the lines');
  for (const a of audits('connect_card.delete')) assert.equal(a.user_id, ids.admin.id);
});

// ---------------------------------------------------------------- L4 event sign-up push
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

test('an event sign-up push names the event but never the guest; the inbox keeps the name', async (t) => {
  const pushes = [];
  const ps = http.createServer((req, res) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => { pushes.push(Buffer.concat(c)); res.writeHead(201).end(); }); }).listen(0);
  await new Promise((r) => ps.once('listening', r));
  t.after(() => { ps.closeAllConnections(); ps.close(); });
  const ua = crypto.createECDH('prime256v1'); ua.generateKeys();
  const authSecret = crypto.randomBytes(16);
  assert.ok((await api('admin', 'POST', '/push/subscriptions', { endpoint: `http://127.0.0.1:${ps.address().port}/push/admin`, keys: { p256dh: ua.getPublicKey('base64url'), auth: authSecret.toString('base64url') } })).status < 300);
  const ev = (await api('admin', 'POST', '/admin/events', { title: 'Harvest Supper', starts_at: '2031-10-01T18:00', published: true, signup: true })).data.id;
  const join = await api(null, 'POST', `/events/${ev}/signups`, { name: 'Gretchen Guest', email: 'gretchen@guest.test', count: 1, answers: {} });
  assert.equal(join.status, 201, JSON.stringify(join.data));
  for (let i = 0; i < 100 && !pushes.length; i++) await new Promise((r) => setTimeout(r, 20));
  assert.ok(pushes.length, 'a push arrived');
  const p = decryptPush(pushes[0], ua, authSecret);
  assert.equal(p.title, 'New event sign-up');
  assert.equal(p.body, 'Someone signed up for Harvest Supper.');
  assert.ok(!/Gretchen|gretchen/.test(JSON.stringify(p)));
  const inbox = JSON.stringify((await api('admin', 'GET', '/notifications')).data);
  assert.ok(inbox.includes('Gretchen Guest signed up for Harvest Supper'), 'the inbox keeps the detail');
});

// ---------------------------------------------------------------- I1 church name
test('the church name has no built-in value: neutral default, and the stored name is what shows', async () => {
  const fresh = openDb(':memory:');
  assert.equal(getSetting(fresh, 'church_name', null), null, 'a new install stores no name');
  const adminA = (await api('admin', 'GET', '/settings')).data;
  assert.equal(adminA.church_name, 'Church');
  assert.equal((await fetch(`${base}/auth/options`).then((r) => r.json())).churchName, 'Church');
  assert.equal((await api('admin', 'PATCH', '/settings', { church_name: 'Grace Chapel' })).status, 200);
  assert.equal((await fetch(`${base}/auth/options`).then((r) => r.json())).churchName, 'Grace Chapel');
  assert.equal((await api('admin', 'GET', '/settings')).data.church_name, 'Grace Chapel');
  const src = ['../server/routes/setup.js', '../server/auth.js', '../server/routes/checkin.js', '../public/app.html', '../public/privacy.html']
    .map((f) => [f, fs.readFileSync(new URL(f, import.meta.url), 'utf8')]);
  for (const [f, text] of src) assert.ok(!/Meadowbrook/.test(text), `${f} names no church`);
});

test('with no church name saved, the giving statement organisation is used before the neutral word, and Checks warns', async () => {
  const { productionChecks } = await import('../server/routes/checks.js');
  const check = () => productionChecks(db, {}).checks.find((c) => c.id === 'church_name');
  db.prepare("DELETE FROM settings WHERE key IN ('church_name', 'statement_info')").run();
  assert.equal((await fetch(`${base}/auth/options`).then((r) => r.json())).churchName, 'Church');
  assert.equal(check().status, 'warn');
  assert.match(check().detail, /Church name not set/);
  assert.equal((await api('admin', 'GET', '/admin/production-checks')).data.checks.find((c) => c.id === 'church_name').status, 'warn');
  db.prepare("INSERT INTO settings (key, value) VALUES ('statement_info', ?)").run(JSON.stringify({ org: 'Hope Fellowship' }));
  assert.equal((await fetch(`${base}/auth/options`).then((r) => r.json())).churchName, 'Hope Fellowship');
  assert.equal((await api('admin', 'GET', '/settings')).data.church_name, 'Hope Fellowship');
  assert.equal(check().status, 'warn', 'a fallback is not the church setting its own name');
  db.prepare("INSERT INTO settings (key, value) VALUES ('church_name', '\"  \"')").run();
  assert.equal(check().status, 'warn', 'blank counts as not set');
  db.prepare("UPDATE settings SET value = '\"Grace Chapel\"' WHERE key = 'church_name'").run();
  assert.equal(check().status, 'ok');
  assert.equal((await fetch(`${base}/auth/options`).then((r) => r.json())).churchName, 'Grace Chapel');
});

// ---------------------------------------------------------------- I4 people import size
test('the people import takes a body over 2 MB; every other route still stops at 2 MB', async () => {
  const csv = `First Name,Notes\n${'Zed,' + 'x'.repeat(3 * 1048576)}\n`;
  const big = await api('admin', 'POST', '/import/people', { csv, mapping: { first_name: 'First Name' }, dry_run: true });
  assert.equal(big.status, 200, JSON.stringify(big.data).slice(0, 200));
  assert.equal((await api('admin', 'POST', '/people', { first_name: 'Big', notes: 'y'.repeat(3 * 1048576) })).status, 413);
  // The import is still admin only, and the larger limit stops at 25 MB.
  assert.equal((await api('vol', 'POST', '/import/people', { csv: 'First Name\nZed', mapping: {} })).status, 403);
  assert.equal((await api(null, 'POST', '/import/people', { csv: 'x' })).status, 401);
  assert.equal((await api('admin', 'POST', '/import/people', { csv: 'x'.repeat(26 * 1048576), mapping: {} })).status, 413);
});
