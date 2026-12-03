// The member app's People lookup reads GET /people?q=, GET /people/:id and the new read-only GET /people/:id/groups.
// Checks the link helpers and the permission edges: volunteers and waiting accounts are refused, campus-limited staff only
// reach their campuses, and the groups list is never wider than what the caller could already open. No test depends on today's date.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { readFileSync } from 'node:fs';
import { openDb } from '../server/db.js';
import { createApp } from '../server/index.js';
import { startSession } from '../server/auth.js';
import { telHref, smsHref, mailHref, searchable, fullName } from '../public/js/member/people-model.js';

let server, base, db;
const cookies = {};
const ids = {};

before(async () => {
  db = openDb(':memory:');
  server = createApp({ db, uploadDir: fs.mkdtempSync(path.join(os.tmpdir(), 'mb-people-')) }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  db.exec("INSERT INTO campuses (id, name, short_name, timezone) VALUES (1, 'North', 'North', 'UTC'), (2, 'South', 'South', 'UTC')");
  const person = (key, campus, extra = {}) => { ids[key] = Number(db.prepare('INSERT INTO people (first_name, last_name, campus_id, email, phone) VALUES (?, ?, ?, ?, ?)').run(key, 'Rivera', campus, `${key.toLowerCase()}@example.org`, extra.phone ?? '555-010-0000').lastInsertRowid); };
  const make = (key, role, campuses, personId) => {
    const id = db.prepare('INSERT INTO users (email, role, campus_ids, person_id) VALUES (?, ?, ?, ?)').run(`${key}@mb.org`, role, campuses, personId ?? null).lastInsertRowid;
    startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies[key] = v.split(';')[0]; } }, id);
  };
  for (const n of ['Lena', 'Ann', 'Sue', 'Vic']) person(n, 1);
  person('Far', 2);
  ids.team = Number(db.prepare("INSERT INTO teams (name, campus_id, color) VALUES ('Welcome', 1, '#aa5500')").run().lastInsertRowid);
  ids.pos = Number(db.prepare("INSERT INTO positions (team_id, name) VALUES (?, 'Greeter')").run(ids.team).lastInsertRowid);
  db.prepare('INSERT INTO team_members (team_id, person_id, position_id, is_leader) VALUES (?, ?, ?, 0)').run(ids.team, ids.Ann, ids.pos);
  const group = (name, campus, archived = 0) => Number(db.prepare('INSERT INTO groups (name, campus_id, archived) VALUES (?, ?, ?)').run(name, campus, archived).lastInsertRowid);
  ids.g1 = group('Tuesday study', 1); ids.g2 = group('Hidden group', 1); ids.g3 = group('South group', 2); ids.g4 = group('Old group', 1, 1);
  const join = (g, p, lead = 0) => db.prepare('INSERT INTO group_members (group_id, person_id, is_leader) VALUES (?, ?, ?)').run(ids[g], ids[p], lead);
  join('g1', 'Ann'); join('g1', 'Lena', 1); join('g2', 'Ann'); join('g4', 'Ann'); join('g3', 'Far');
  make('admin', 'admin', null);
  make('staff', 'staff', null);
  make('nstaff', 'staff', '[1]');
  make('sstaff', 'staff', '[2]');
  make('lena', 'leader', '[1]', ids.Lena); // a leader who is in one of Ann's groups
  make('sue', 'leader', '[1]', ids.Sue); // a leader in none of them
  make('vic', 'volunteer', null, ids.Vic);
  make('waiting', 'volunteer', null, null);
});
after(() => server.close());

async function api(role, url) {
  const res = await fetch(`${base}/api${url}`, { headers: { 'x-mb': '1', ...(role ? { cookie: cookies[role] } : {}) } });
  return { status: res.status, data: res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text() };
}

test('links: only a real number dials or texts, only a real address emails', () => {
  assert.equal(telHref('(555) 123-4567'), 'tel:5551234567');
  assert.equal(smsHref('+1 555 123 4567'), 'sms:+15551234567');
  assert.equal(telHref('555-123-4567 ext. 2'), 'tel:55512345672', 'digits only, nothing else gets into the link');
  assert.equal(telHref('"><script>'), '');
  assert.equal(telHref(''), '');
  assert.equal(telHref(null), '');
  assert.equal(mailHref('sam@example.org'), 'mailto:sam@example.org');
  assert.equal(mailHref('sam@example.org?bcc=x@y.co'), '', 'a query tacked onto the address is not linked');
  assert.equal(mailHref('not an email'), '');
  assert.equal(mailHref('a@b.co,c@d.co'), '');
  assert.equal(searchable(' a '), false);
  assert.equal(searchable('Sa'), true);
  assert.equal(fullName({ first_name: 'Samuel', nickname: 'Sam', last_name: 'Rivera' }), 'Sam Rivera');
});

test('search and person card: leaders and up, at their campuses; volunteers and waiting accounts are refused', async () => {
  for (const who of ['vic', 'waiting']) {
    assert.equal((await api(who, '/people?q=Ann')).status, 403, who);
    assert.equal((await api(who, `/people/${ids.Ann}`)).status, 403, who);
    assert.equal((await api(who, `/people/${ids.Ann}/groups`)).status, 403, who);
  }
  assert.equal((await api(null, `/people/${ids.Ann}/groups`)).status, 401);
  const lena = await api('lena', '/people?q=Ann&limit=25');
  assert.equal(lena.status, 200);
  assert.deepEqual(lena.data.rows.map((p) => p.first_name), ['Ann']);
  assert.equal(lena.data.rows[0].phone, '555-010-0000', 'a leader gets contact details at their campus, as in the Hub');
  assert.equal((await api('lena', '/people?q=Far')).data.rows.length, 0, 'not another campus');
  assert.equal((await api('lena', `/people/${ids.Far}`)).status, 403);
  assert.equal((await api('nstaff', '/people?q=Far')).data.rows.length, 0);
  assert.equal((await api('sstaff', '/people?q=Far')).data.rows.length, 1);
  const card = (await api('lena', `/people/${ids.Ann}`)).data;
  assert.ok(!('notes' in card) && !('medical_notes' in card), 'private fields stay with staff');
  assert.deepEqual(card.teams.map((t) => t.name), ['Welcome']);
});

test('a person’s groups: only groups the caller could already open, never archived, names only', async () => {
  const names = async (who, p) => { const r = await api(who, `/people/${ids[p]}/groups`); assert.equal(r.status, 200, who); return r.data.map((g) => g.name); };
  assert.deepEqual(await names('lena', 'Ann'), ['Tuesday study'], 'a leader sees the group they are in, not the other');
  assert.deepEqual(await names('sue', 'Ann'), [], 'a leader in none of them sees none');
  assert.deepEqual(await names('staff', 'Ann'), ['Hidden group', 'Tuesday study'], 'staff see every live group at their campuses');
  assert.deepEqual(await names('admin', 'Ann'), ['Hidden group', 'Tuesday study']);
  assert.deepEqual(await names('nstaff', 'Ann'), ['Hidden group', 'Tuesday study']);
  assert.deepEqual(await names('staff', 'Far'), ['South group']);
  const row = (await api('lena', `/people/${ids.Lena}/groups`)).data[0];
  assert.deepEqual(Object.keys(row).sort(), ['group_type', 'id', 'is_leader', 'name'], 'no roster, no contact');
  assert.equal(row.is_leader, true);
});

test('a person’s groups: campus-limited staff cannot reach another campus’s person or group', async () => {
  assert.equal((await api('nstaff', `/people/${ids.Far}/groups`)).status, 403);
  assert.equal((await api('sstaff', `/people/${ids.Ann}/groups`)).status, 403);
  assert.deepEqual((await api('sstaff', `/people/${ids.Far}/groups`)).data.map((g) => g.name), ['South group']);
  assert.equal((await api('staff', '/people/999999/groups')).status, 404);
});

test('a person’s groups: a leader at another campus is refused', async () => {
  assert.equal((await api('sue', `/people/${ids.Far}/groups`)).status, 403);
  assert.equal((await api('lena', `/people/${ids.Far}/groups`)).status, 403);
});

test('wiring: Quick actions → People opens the in-app lookup, the route is guarded for waiting accounts, and the screen only reads', () => {
  const widgets = readFileSync(new URL('../public/js/member/widgets.js', import.meta.url), 'utf8');
  assert.ok(widgets.includes("label: 'People', ic: 'people', to: '#/find-people'"));
  const main = readFileSync(new URL('../public/js/member/main.js', import.meta.url), 'utf8');
  assert.match(main, /LOCKED_PAGES = \[[^\]]*'find-people'/);
  const page = readFileSync(new URL('../public/js/member/people.js', import.meta.url), 'utf8');
  assert.ok(page.includes("hubHref(app, `#/people/${p.id}`)"), 'Open in Hub keeps the back bar');
  assert.ok(!/\bpost\(|\bpatch\(|\bdel\(|\bput\(/.test(page), 'no editing in the app');
});
