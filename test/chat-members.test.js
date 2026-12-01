// Group chats: only leaders and above change who is in them or who runs them. Own file and database.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { openDb } from '../server/db.js';
import { createApp } from '../server/index.js';
import { startSession } from '../server/auth.js';

let server, base, db, upDir;
const cookies = {};
const P = {};

before(async () => {
  db = openDb(':memory:');
  upDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-chatmem-'));
  server = createApp({ db, uploadDir: upDir }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  db.exec(`INSERT INTO campuses (id, name, short_name, timezone) VALUES (1, 'North', 'N', 'America/Chicago'), (2, 'South', 'S', 'America/Chicago');`);
  // [key, role, campus of the person, campus limit on the account]
  for (const [key, role, campus, limit] of [
    ['admin', 'admin', 1, null], ['staff', 'staff', 1, null], ['lead', 'leader', 1, null], ['nlead', 'leader', 1, '[1]'],
    ['vol', 'volunteer', 1, null], ['vol2', 'volunteer', 1, null], ['north', 'volunteer', 1, null], ['south', 'volunteer', 2, null],
  ]) {
    P[key] = Number(db.prepare('INSERT INTO people (first_name, last_name, email, campus_id) VALUES (?, ?, ?, ?)').run(key, 'Test', `${key}@mb.org`, campus).lastInsertRowid);
    if (['north', 'south'].includes(key)) continue; // people only, no account
    const id = db.prepare('INSERT INTO users (email, role, campus_ids, person_id) VALUES (?, ?, ?, ?)').run(`${key}@mb.org`, role, limit, P[key]).lastInsertRowid;
    startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies[key] = v.split(';')[0]; } }, id);
  }
});
after(() => server.close());

async function api(who, method, url, body) {
  const res = await fetch(base + '/api' + url, {
    method,
    headers: { 'content-type': 'application/json', 'x-mb': '1', cookie: cookies[who] },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text() };
}
const audits = (action) => db.prepare('SELECT detail FROM audit_log WHERE action = ? ORDER BY id').all(action).map((r) => JSON.parse(r.detail));

test('a volunteer, even a group admin, cannot add, remove or promote; they can still leave and post', async () => {
  const g = (await api('lead', 'POST', '/chats', { name: 'Welcome planning', person_ids: [P.vol, P.vol2] })).data;
  db.prepare('UPDATE chat_members SET is_admin = 1 WHERE chat_id = ? AND person_id = ?').run(g.id, P.vol);
  const detail = (await api('vol', 'GET', `/chats/${g.id}`)).data;
  assert.equal(detail.manage, true);
  assert.equal(detail.manage_members, false, 'the app hides the controls');
  assert.equal((await api('lead', 'GET', `/chats/${g.id}`)).data.manage_members, true);

  assert.equal((await api('vol', 'POST', `/chats/${g.id}/members`, { person_ids: [P.north] })).status, 403);
  assert.equal((await api('vol', 'DELETE', `/chats/${g.id}/members/${P.vol2}`)).status, 403);
  assert.equal((await api('vol', 'PATCH', `/chats/${g.id}/members/${P.vol2}`, { is_admin: true })).status, 403);
  assert.deepEqual((await api('lead', 'GET', `/chats/${g.id}`)).data.members.map((m) => m.person_id).sort(), [P.lead, P.vol, P.vol2].sort());
  assert.equal((await api('vol', 'POST', `/chats/${g.id}/messages`, { body: 'Hello' })).status, 201);
  assert.equal((await api('vol', 'DELETE', `/chats/${g.id}/members/${P.vol}`)).status, 200); // leave
  assert.equal((await api('vol', 'GET', `/chats/${g.id}`)).status, 404);
  assert.deepEqual(audits('chat.members.remove'), [{ chat: g.id, removed: 1, self: true }]);
});

test('a leader adds, promotes and removes, and each is audited with ids only; staff and admin unchanged', async () => {
  const g = (await api('lead', 'POST', '/chats', { name: 'Team leads', person_ids: [P.vol] })).data;
  const before = (n) => audits(n).length;
  const add0 = before('chat.members.add');
  assert.equal((await api('lead', 'POST', `/chats/${g.id}/members`, { person_ids: [P.vol2, P.north] })).status, 200);
  assert.deepEqual(audits('chat.members.add').slice(add0), [{ chat: g.id, added: 2 }]);
  assert.equal((await api('lead', 'POST', `/chats/${g.id}/members`, { person_ids: [P.vol2] })).status, 200); // already in: audited as nothing added
  assert.deepEqual(audits('chat.members.add').slice(add0 + 1), [{ chat: g.id, added: 0 }]);
  assert.equal((await api('lead', 'PATCH', `/chats/${g.id}/members/${P.vol2}`, { is_admin: true })).status, 200);
  assert.deepEqual(audits('chat.member.admin').pop(), { chat: g.id, person: P.vol2, admin: true });
  assert.equal((await api('lead', 'DELETE', `/chats/${g.id}/members/${P.north}`)).status, 200);
  assert.deepEqual(audits('chat.members.remove').pop(), { chat: g.id, removed: 1, self: false });
  assert.ok(!JSON.stringify(db.prepare('SELECT detail FROM audit_log WHERE action LIKE ?').all('chat.member%')).includes('Test'), 'no names');

  // Staff and admins who run a group (they must be in it to see it) work as before.
  for (const who of ['staff', 'admin']) {
    const own = (await api(who, 'POST', '/chats', { name: `${who} group`, person_ids: [] })).data;
    assert.equal((await api(who, 'POST', `/chats/${own.id}/members`, { person_ids: [P.vol] })).status, 200);
    assert.equal((await api(who, 'PATCH', `/chats/${own.id}/members/${P.vol}`, { is_admin: true })).status, 200);
    assert.equal((await api(who, 'DELETE', `/chats/${own.id}/members/${P.vol}`)).status, 200);
  }
  // A leader who is not a group admin still can't change it.
  assert.equal((await api('nlead', 'POST', `/chats/${g.id}/members`, { person_ids: [P.vol] })).status, 404);
});

test('a campus-limited leader only adds people at their own campuses', async () => {
  const g = (await api('nlead', 'POST', '/chats', { name: 'North only', person_ids: [P.south] })).data;
  assert.deepEqual((await api('nlead', 'GET', `/chats/${g.id}`)).data.members.map((m) => m.person_id), [P.nlead], 'South person ignored at creation');
  await api('nlead', 'POST', `/chats/${g.id}/members`, { person_ids: [P.south] });
  assert.ok(!db.prepare('SELECT 1 FROM chat_members WHERE chat_id = ? AND person_id = ?').get(g.id, P.south), 'other-campus person is not added');
  assert.equal((await api('nlead', 'POST', `/chats/${g.id}/members`, { person_ids: [P.north] })).status, 200);
  assert.ok(db.prepare('SELECT 1 FROM chat_members WHERE chat_id = ? AND person_id = ?').get(g.id, P.north));
  // An all-campus leader can add the South person.
  const g2 = (await api('lead', 'POST', '/chats', { name: 'Both', person_ids: [P.south] })).data;
  assert.ok(db.prepare('SELECT 1 FROM chat_members WHERE chat_id = ? AND person_id = ?').get(g2.id, P.south));
});

test('team chats keep following the roster; volunteers cannot make groups', async () => {
  const team = Number(db.prepare("INSERT INTO teams (name, campus_id) VALUES ('Greeters', 1)").run().lastInsertRowid);
  const tc = db.prepare("SELECT id FROM chats WHERE team_id = ?").get(team);
  if (tc) assert.equal((await api('lead', 'POST', `/chats/${tc.id}/members`, { person_ids: [P.vol] })).status, 400);
  assert.equal((await api('vol', 'POST', '/chats', { name: 'Nope', person_ids: [] })).status, 403);
});
