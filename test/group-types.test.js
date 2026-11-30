// Group types (the church's own list in the group_types setting) and the groups-page description (group_intro).
// Own database; nothing depends on today's date.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { openDb } from '../server/db.js';
import { createApp } from '../server/index.js';
import { startSession } from '../server/auth.js';
import { html } from '../public/js/lib.js';

let server, base, db, upDir;
const cookies = {};

before(async () => {
  db = openDb(':memory:');
  upDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-grouptypes-'));
  server = createApp({ db, uploadDir: upDir }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  db.exec("INSERT INTO campuses (id, name, short_name, timezone) VALUES (1, 'North', 'N', 'America/Chicago')");
  const P = {};
  for (const [key, role, flag] of [['admin', 'admin', 0], ['staff', 'staff', 0], ['team', 'volunteer', 1], ['vol', 'volunteer', 0]]) {
    P[key] = Number(db.prepare("INSERT INTO people (first_name, last_name, email, campus_id, household_role) VALUES (?, 'Test', ?, 1, 'adult')").run(key, `${key}@mb.org`).lastInsertRowid);
    const id = db.prepare('INSERT INTO users (email, role, life_groups, person_id) VALUES (?, ?, ?, ?)').run(`${key}@mb.org`, role, flag, P[key]).lastInsertRowid;
    startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies[key] = v.split(';')[0]; } }, id);
  }
});
after(() => { server.close(); fs.rmSync(upDir, { recursive: true, force: true }); });

async function api(who, method, url, body) {
  const res = await fetch(base + '/api' + url, { method, headers: { 'content-type': 'application/json', 'x-mb': '1', ...(who ? { cookie: cookies[who] } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text() };
}
const setTypes = (list) => api('admin', 'PATCH', '/settings', { group_types: list });

test('by default there are no types and a plain, generic description', async () => {
  const s = (await api('vol', 'GET', '/settings')).data;
  assert.deepEqual(s.group_types, []);
  assert.match(s.group_intro, /^Groups are where people connect/);
  assert.ok(!/Serve|Growth|Social/.test(JSON.stringify(s.group_types)), 'no church’s words are built in');
});

test('with no types set, any type is refused and no type is fine', async () => {
  assert.equal((await api('admin', 'POST', '/groups', { name: 'A', campus_id: 1, group_type: 'Serve' })).status, 400);
  const ok = await api('admin', 'POST', '/groups', { name: 'A', campus_id: 1 });
  assert.equal(ok.status, 201);
  assert.equal(ok.data.group_type, '');
  assert.equal((await api('admin', 'POST', '/groups', { name: 'A2', campus_id: 1, group_type: '' })).status, 201);
  assert.equal((await api('admin', 'PATCH', `/groups/${ok.data.id}`, { group_type: 'Growth' })).status, 400);
});

test('the types setting is checked: count, length, duplicates, who may change it', async () => {
  assert.equal((await setTypes(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'])).status, 400, 'nine is too many');
  assert.equal((await setTypes(['x'.repeat(31)])).status, 400);
  assert.equal((await setTypes(['Serve', 'serve'])).status, 400, 'duplicates ignore capitals');
  assert.equal((await setTypes(['Serve', '   '])).status, 400, 'blank names');
  assert.equal((await setTypes(['Serve', 5])).status, 400);
  assert.equal((await api('admin', 'PATCH', '/settings', { group_types: 'Serve' })).status, 400, 'a list, not a string');
  assert.equal((await api('staff', 'PATCH', '/settings', { group_types: ['Serve'] })).status, 403, 'admins only');
  assert.equal((await api('team', 'PATCH', '/settings', { group_types: ['Serve'] })).status, 403);
  assert.deepEqual((await api('vol', 'GET', '/settings')).data.group_types, [], 'nothing was saved by the refusals');
  assert.equal((await setTypes(['x'.repeat(30)])).status, 200, '30 letters is allowed');
  assert.equal((await setTypes(['  Serve ', 'Growth', 'Social'])).status, 200);
  assert.deepEqual((await api('vol', 'GET', '/settings')).data.group_types, ['Serve', 'Growth', 'Social'], 'trimmed');
  const log = db.prepare("SELECT detail FROM audit_log WHERE action = 'settings.update' ORDER BY id DESC LIMIT 1").get();
  assert.match(log.detail, /group_types=Serve\|Growth\|Social/, 'the new list is in the log, like the label settings');
});

test('a group’s type must be one of the current types', async () => {
  const made = await api('admin', 'POST', '/groups', { name: 'Neighbors', campus_id: 1, group_type: 'Serve' });
  assert.equal(made.status, 201);
  assert.equal(made.data.group_type, 'Serve');
  assert.equal((await api('admin', 'POST', '/groups', { name: 'B', campus_id: 1, group_type: 'Sports' })).status, 400);
  assert.equal((await api('admin', 'POST', '/groups', { name: 'B', campus_id: 1, group_type: 'Serve!' })).status, 400);
  const id = made.data.id;
  assert.equal((await api('admin', 'PATCH', `/groups/${id}`, { group_type: 'growth' })).data.group_type, 'Growth', 'capitals are matched and the church’s spelling is stored');
  assert.equal((await api('admin', 'PATCH', `/groups/${id}`, { group_type: 'Sports' })).status, 400);
  assert.equal((await api('admin', 'PATCH', `/groups/${id}`, { group_type: '' })).data.group_type, '', 'No type');
  assert.equal((await api('admin', 'PATCH', `/groups/${id}`, { name: 'Neighbors 2' })).status, 200, 'editing other things leaves the type alone');
  assert.equal(db.prepare('SELECT group_type FROM groups WHERE id = ?').get(id).group_type, '');
  assert.equal((await api('admin', 'GET', '/groups')).data.groups.find((g) => g.id === id).group_type, '');
});

test('a type dropped from the list stays on the group, and can be kept or cleared', async () => {
  const id = (await api('admin', 'POST', '/groups', { name: 'Craft night', campus_id: 1, group_type: 'Social' })).data.id;
  assert.equal((await setTypes(['Serve', 'Growth'])).status, 200);
  const g = (await api('admin', 'GET', `/groups/${id}`)).data;
  assert.equal(g.group_type, 'Social', 'shown as stored');
  assert.equal((await api('admin', 'PATCH', `/groups/${id}`, { name: 'Craft night!', group_type: 'Social' })).status, 200, 'saving the edit form with the old type unchanged works');
  assert.equal((await api('admin', 'PATCH', `/groups/${id}`, { group_type: 'Growth' })).data.group_type, 'Growth');
  assert.equal((await api('admin', 'PATCH', `/groups/${id}`, { group_type: 'Social' })).status, 400, 'once changed, the dropped type can’t be picked again');
  // Emptying the list turns types off but existing groups keep their value.
  assert.equal((await setTypes([])).status, 200);
  assert.equal(db.prepare('SELECT group_type FROM groups WHERE id = ?').get(id).group_type, 'Growth');
  assert.equal((await setTypes(['Serve', 'Growth', 'Social'])).status, 200);
});

test('permissions are unchanged: the small groups team can set a type, a plain volunteer can’t edit groups', async () => {
  const made = await api('team', 'POST', '/groups', { name: 'Team made', campus_id: 1, group_type: 'Serve' });
  assert.equal(made.status, 201);
  assert.equal((await api('team', 'PATCH', `/groups/${made.data.id}`, { group_type: 'Social' })).data.group_type, 'Social');
  assert.equal((await api('team', 'PATCH', `/groups/${made.data.id}`, { group_type: 'Nope' })).status, 400);
  assert.equal((await api('staff', 'PATCH', `/groups/${made.data.id}`, { group_type: 'Growth' })).data.group_type, 'Growth');
  assert.equal((await api('vol', 'POST', '/groups', { name: 'No', campus_id: 1, group_type: 'Serve' })).status, 403);
  assert.equal((await api('vol', 'PATCH', `/groups/${made.data.id}`, { group_type: 'Serve' })).status, 403);
  assert.equal(db.prepare('SELECT group_type FROM groups WHERE id = ?').get(made.data.id).group_type, 'Growth');
  assert.equal((await api('vol', 'GET', `/groups/${made.data.id}`)).status, 403, 'a non-member still can’t open it');
  assert.equal((await api(null, 'PATCH', `/groups/${made.data.id}`, { group_type: 'Serve' })).status, 401);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'group.update' AND detail LIKE '%Social%'").get(), 'a type change is audited');
});

test('the description: a plain sentence by default, limited to 600 letters, blank restores the default', async () => {
  assert.equal((await api('staff', 'PATCH', '/settings', { group_intro: 'Hi' })).status, 403);
  assert.equal((await api('admin', 'PATCH', '/settings', { group_intro: 'x'.repeat(601) })).status, 400);
  assert.equal((await api('admin', 'PATCH', '/settings', { group_intro: 7 })).status, 400);
  assert.equal((await api('admin', 'PATCH', '/settings', { group_intro: 'x'.repeat(600) })).status, 200);
  const text = 'First line.\r\nSecond <b>line</b> & “more”.\u0000';
  assert.equal((await api('admin', 'PATCH', '/settings', { group_intro: text })).status, 200);
  const saved = (await api('vol', 'GET', '/settings')).data.group_intro;
  assert.equal(saved, 'First line.\nSecond <b>line</b> & “more”.', 'line breaks kept, control characters out');
  assert.equal((await api('admin', 'PATCH', '/settings', { group_intro: '   ' })).status, 200);
  assert.match((await api('vol', 'GET', '/settings')).data.group_intro, /^Groups are where people connect/);
});

test('the page shows the description escaped', () => {
  const out = String(html`<p>${'<img src=x onerror=alert(1)>\nline two'}</p>`);
  assert.ok(!out.includes('<img'), out);
  assert.ok(out.includes('&lt;img'), out);
});
