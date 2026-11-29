// The "Edit the website" switch (users.site_editor, website builder step W1): who may use the Website
// API, who may grant the switch (church-wide, so only an admin who covers every campus), and that it
// is audited. Own database; nothing here depends on today's date.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { openDb, SCHEMA_VERSION } from '../server/db.js';
import { createApp } from '../server/index.js';
import { startSession } from '../server/auth.js';

let server, base, db, upDir;
const cookies = {};
const U = {};

before(async () => {
  db = openDb(':memory:');
  upDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-site-'));
  server = createApp({ db, uploadDir: upDir }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  db.exec(`INSERT INTO campuses (id, name, short_name, timezone) VALUES (1, 'North', 'North', 'America/Chicago'), (2, 'South', 'South', 'America/Chicago');`);
  for (const [key, role, campuses, flag] of [['admin', 'admin', null, 0], ['north', 'admin', '[1]', 0], ['staff', 'staff', null, 0], ['staffFlag', 'staff', null, 1],
    ['leader', 'leader', null, 0], ['leaderFlag', 'leader', null, 1], ['vol', 'volunteer', null, 0], ['volFlag', 'volunteer', null, 1], ['gone', 'volunteer', null, 1],
    ['northFlag', 'volunteer', '[1]', 1], ['appOnly', 'volunteer', null, 0]]) {
    const id = Number(db.prepare('INSERT INTO users (email, role, campus_ids, site_editor) VALUES (?, ?, ?, ?)').run(`${key}@mb.org`, role, campuses, flag).lastInsertRowid);
    U[key] = id;
    startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies[key] = v.split(';')[0]; } }, id);
  }
  db.prepare('UPDATE users SET app_editor = 1 WHERE id = ?').run(U.appOnly);
  db.prepare('UPDATE users SET active = 0 WHERE id = ?').run(U.gone);
});
after(() => { server.close(); fs.rmSync(upDir, { recursive: true, force: true }); });

async function api(who, method, url, body, headers = {}) {
  const res = await fetch(base + '/api' + url, { method, headers: { 'content-type': 'application/json', 'x-mb': '1', ...(cookies[who] ? { cookie: cookies[who] } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text() };
}
const audits = (action) => db.prepare('SELECT user_id, detail FROM audit_log WHERE action = ?').all(action);
const flag = (id) => db.prepare('SELECT site_editor FROM users WHERE id = ?').get(id).site_editor;

test('the migration adds users.site_editor, off by default, and the schema version is current', () => {
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION);
  const col = db.prepare('PRAGMA table_info(users)').all().find((c) => c.name === 'site_editor');
  assert.ok(col);
  assert.equal(col.dflt_value, '0');
  assert.equal(col.notnull, 1);
  const id = Number(db.prepare("INSERT INTO users (email, role) VALUES ('fresh@mb.org', 'volunteer')").run().lastInsertRowid);
  assert.equal(flag(id), 0);
});

test('GET /site/status: admins and flagged accounts in; everyone else refused; signed-out gets 401', async () => {
  for (const who of ['admin', 'staffFlag', 'leaderFlag', 'volFlag', 'northFlag']) {
    const r = await api(who, 'GET', '/site/status');
    assert.equal(r.status, 200, who);
    assert.deepEqual(r.data, { built: false });
  }
  // Staff no longer reach it by role; Edit the app is a different switch.
  for (const who of ['staff', 'leader', 'vol', 'appOnly']) assert.equal((await api(who, 'GET', '/site/status')).status, 403, who);
  assert.equal((await api(null, 'GET', '/site/status')).status, 401);
});

test('the switch shows on /me and on the account, and admins who cover every campus always have it', async () => {
  assert.equal((await api('volFlag', 'GET', '/me')).data.siteEditor, true);
  assert.equal((await api('vol', 'GET', '/me')).data.siteEditor, false);
  assert.equal((await api('admin', 'GET', '/me')).data.siteEditor, true);
});

test('an account switched off loses access at once; a deactivated one has none', async () => {
  const r = await api('admin', 'PATCH', `/users/${U.leaderFlag}`, { site_editor: false });
  assert.equal(r.status, 200);
  assert.equal(flag(U.leaderFlag), 0);
  // The signed-in session is re-read on every request, so the next call is refused.
  assert.equal((await api('leaderFlag', 'GET', '/site/status')).status, 403);
  const back = await api('admin', 'PATCH', `/users/${U.leaderFlag}`, { site_editor: true });
  assert.equal(back.status, 200);
  assert.equal((await api('leaderFlag', 'GET', '/site/status')).status, 200);
  // A deactivated account cannot sign in at all, whatever its switch says.
  assert.equal((await api('gone', 'GET', '/site/status')).status, 401);
});

test('an unrestricted admin grants the switch (create and edit); each change is audited', async () => {
  const made = await api('admin', 'POST', '/users', { email: 'new-editor@mb.org', role: 'volunteer', site_editor: true });
  assert.equal(made.status, 201);
  assert.equal(flag(made.data.id), 1);
  assert.ok(audits('user.create').some((a) => /new-editor@mb\.org/.test(a.detail) && /edit the website/.test(a.detail)));
  const plain = await api('admin', 'POST', '/users', { email: 'plain@mb.org', role: 'volunteer' });
  assert.equal(flag(plain.data.id), 0);

  const before = audits('user.update').length;
  assert.equal((await api('admin', 'PATCH', `/users/${U.vol}`, { site_editor: true })).status, 200);
  assert.equal(flag(U.vol), 1);
  const rows = audits('user.update');
  assert.equal(rows.length, before + 1);
  assert.match(rows.at(-1).detail, /"site_editor":true/);
  assert.equal(rows.at(-1).user_id, U.admin);
  assert.equal((await api('vol', 'GET', '/site/status')).status, 200);
  await api('admin', 'PATCH', `/users/${U.vol}`, { site_editor: false });
  assert.equal(flag(U.vol), 0);
});

test('non-admins can never grant it (even to themselves)', async () => {
  for (const who of ['staff', 'staffFlag', 'leader', 'vol', 'volFlag']) {
    assert.equal((await api(who, 'PATCH', `/users/${U[who]}`, { site_editor: true })).status, 403, who);
    assert.equal((await api(who, 'POST', '/users', { email: `${who}-x@mb.org`, role: 'volunteer', site_editor: true })).status, 403, who);
  }
  assert.equal(flag(U.vol), 0);
});

test('a campus-limited admin cannot grant or take the switch, create an account with it, or reach an account that holds it', async () => {
  assert.equal((await api('north', 'PATCH', `/users/${U.vol}`, { site_editor: true })).status, 403);
  assert.equal(flag(U.vol), 0);
  assert.equal((await api('north', 'PATCH', `/users/${U.volFlag}`, { site_editor: false })).status, 403);
  assert.equal(flag(U.volFlag), 1);
  assert.equal((await api('north', 'POST', '/users', { email: 'north-new@mb.org', role: 'volunteer', site_editor: true })).status, 403);
  assert.equal(db.prepare("SELECT 1 FROM users WHERE email = 'north-new@mb.org'").get(), undefined);
  // An account already holding the switch is church-wide, so out of a campus-limited admin's reach.
  assert.equal((await api('north', 'PATCH', `/users/${U.northFlag}`, { active: false })).status, 403);
  const list = (await api('north', 'GET', '/users')).data;
  assert.ok(!list.users.some((u) => u.id === U.volFlag || u.id === U.northFlag));
  // An unchanged flag re-sent by the dialog is not a change, so it doesn't error for an account in reach.
  assert.equal((await api('north', 'POST', '/users', { email: 'north-ok@mb.org', role: 'volunteer', site_editor: false })).status, 201);
});

test('the unrestricted admin sees the switch on the accounts list and the person page', async () => {
  const list = (await api('admin', 'GET', '/users')).data;
  const row = list.users.find((u) => u.id === U.volFlag);
  assert.equal(row.site_editor, 1);
  assert.ok(list.users.every((u) => 'site_editor' in u));
  const person = db.prepare("INSERT INTO people (first_name, last_name) VALUES ('Pat', 'Editor')").run().lastInsertRowid;
  db.prepare('UPDATE users SET person_id = ? WHERE id = ?').run(Number(person), U.volFlag);
  const p = (await api('admin', 'GET', `/people/${person}`)).data;
  assert.equal(p.account.site_editor, 1);
});

test('changing the switch without the app header is refused (CSRF guard)', async () => {
  const res = await fetch(`${base}/api/users/${U.vol}`, { method: 'PATCH', headers: { 'content-type': 'application/json', cookie: cookies.admin }, body: JSON.stringify({ site_editor: true }) });
  assert.equal(res.status, 403);
  assert.equal(flag(U.vol), 0);
});

test('the grant has its own audit line, once per real change, never for a re-sent value', async () => {
  const n = () => audits('user.site_editor').length;
  const start = n();
  // A fresh account: create with the switch = one line; without it = none.
  const made = await api('admin', 'POST', '/users', { email: 'audit-a@mb.org', role: 'volunteer', site_editor: true });
  assert.equal(n(), start + 1);
  assert.equal(JSON.parse(audits('user.site_editor').at(-1).detail).granted, true);
  await api('admin', 'POST', '/users', { email: 'audit-b@mb.org', role: 'volunteer' });
  assert.equal(n(), start + 1);
  // Granting writes exactly one row; sending the same value again writes none.
  assert.equal((await api('admin', 'PATCH', `/users/${U.appOnly}`, { site_editor: true })).status, 200);
  assert.equal(n(), start + 2);
  const last = JSON.parse(audits('user.site_editor').at(-1).detail);
  assert.deepEqual(last, { user_id: U.appOnly, granted: true });
  assert.equal((await api('admin', 'PATCH', `/users/${U.appOnly}`, { site_editor: true })).status, 200);
  assert.equal(n(), start + 2);
  // Taking it back is one more line.
  assert.equal((await api('admin', 'PATCH', `/users/${U.appOnly}`, { site_editor: false })).status, 200);
  assert.equal(n(), start + 3);
  assert.equal(JSON.parse(audits('user.site_editor').at(-1).detail).granted, false);
  // Other edits to the same account don't write one.
  await api('admin', 'PATCH', `/users/${U.appOnly}`, { finance: true });
  assert.equal(n(), start + 3);
  assert.ok(made.data.id);
});

test('a campus-limited admin re-sending an unchanged switch gets 200 and nothing changes', async () => {
  const before = audits('user.site_editor').length;
  assert.equal((await api('north', 'PATCH', `/users/${U.vol}`, { site_editor: false })).status, 200);
  assert.equal(flag(U.vol), 0);
  assert.equal(audits('user.site_editor').length, before);
});

test('a campus-limited admin cannot delete an account that holds the switch', async () => {
  assert.equal((await api('north', 'DELETE', `/users/${U.volFlag}`)).status, 403);
  assert.ok(db.prepare('SELECT 1 FROM users WHERE id = ?').get(U.volFlag));
});

test('the person page says a flag holder is not editable for a campus-limited admin', async () => {
  const person = Number(db.prepare("INSERT INTO people (first_name, last_name, campus_id) VALUES ('Sam', 'Holder', 1)").run().lastInsertRowid);
  db.prepare('UPDATE users SET person_id = ? WHERE id = ?').run(person, U.northFlag);
  const north = (await api('north', 'GET', `/people/${person}`)).data;
  assert.equal(north.account.editable, false);
  const all = (await api('admin', 'GET', `/people/${person}`)).data;
  assert.equal(all.account.editable, true);
});

test('a campus-limited admin needs the switch; an admin with no campus limit never does; granting stays with the unrestricted admin', async () => {
  // Without the switch: refused, and /me says so.
  assert.equal((await api('north', 'GET', '/site/status')).status, 403);
  assert.equal((await api('north', 'GET', '/me')).data.siteEditor, false);
  assert.equal((await api('admin', 'GET', '/site/status')).status, 200);
  // A campus list that exists but is empty is still a limit.
  db.prepare("UPDATE users SET campus_ids = '[]' WHERE id = ?").run(U.north);
  assert.equal((await api('north', 'GET', '/site/status')).status, 403);
  db.prepare("UPDATE users SET campus_ids = '[1]' WHERE id = ?").run(U.north);
  // It can't grant the switch to anyone, itself included.
  assert.equal((await api('north', 'PATCH', `/users/${U.north}`, { site_editor: true })).status, 403);
  assert.equal((await api('north', 'PATCH', `/users/${U.vol}`, { site_editor: true })).status, 403);
  assert.equal(flag(U.north), 0);
  assert.equal((await api('north', 'GET', '/site/status')).status, 403);
  // An unrestricted admin grants it: now 200. Taking it back refuses again.
  assert.equal((await api('admin', 'PATCH', `/users/${U.north}`, { site_editor: true })).status, 200);
  assert.equal((await api('north', 'GET', '/site/status')).status, 200);
  assert.equal((await api('north', 'GET', '/me')).data.siteEditor, true);
  assert.equal((await api('admin', 'PATCH', `/users/${U.north}`, { site_editor: false })).status, 200);
  assert.equal((await api('north', 'GET', '/site/status')).status, 403);
  // An admin whose campus limit is lifted gets it back by role, with no switch.
  db.prepare('UPDATE users SET campus_ids = NULL WHERE id = ?').run(U.north);
  assert.equal((await api('north', 'GET', '/site/status')).status, 200);
  db.prepare("UPDATE users SET campus_ids = '[1]' WHERE id = ?").run(U.north);
});
