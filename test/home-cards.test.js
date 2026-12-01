// Home's "This week" cards: the Away page's data (who may see whom, week edges, team filter) and the services
// summary the card counts from. Away uses a fixed clock (Wed 4 Mar 2026); services are relative to the real clock, like home-attention.test.js.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { openDb } from '../server/db.js';
import { createApp } from '../server/index.js';
import { startSession } from '../server/auth.js';

let server, base, db;
const cookies = {};
const ids = {};
const addDays = (day, n) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const realToday = () => new Date().toISOString().slice(0, 10);

before(async () => {
  db = openDb(':memory:');
  server = createApp({ db, uploadDir: fs.mkdtempSync(path.join(os.tmpdir(), 'mb-hc-')), now: () => new Date('2026-03-04T16:00:00Z') }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  db.exec(`INSERT INTO campuses (id, name, short_name, timezone) VALUES (1, 'North', 'North', 'America/Chicago'), (2, 'South', 'South', 'America/Chicago');`);
  const person = (key, campus) => { ids[key] = Number(db.prepare('INSERT INTO people (first_name, last_name, campus_id) VALUES (?, ?, ?)').run(key, 'Test', campus).lastInsertRowid); };
  for (const [k, c] of [['Lena', 1], ['Ann', 1], ['Bob', 1], ['Gus', 1], ['Sue', 2], ['Vic', 1]]) person(k, c);
  const team = (key, campus) => {
    ids[key] = Number(db.prepare('INSERT INTO teams (name, campus_id) VALUES (?, ?)').run(`Team ${key}`, campus).lastInsertRowid);
    ids[`pos${key}`] = Number(db.prepare('INSERT INTO positions (team_id, name) VALUES (?, ?)').run(ids[key], `Role ${key}`).lastInsertRowid);
  };
  team('A', 1); team('B', 1);
  const member = (t, who, lead = 0) => db.prepare('INSERT INTO team_members (team_id, person_id, is_leader, position_id) VALUES (?, ?, ?, ?)').run(ids[t], ids[who], lead, ids[`pos${t}`]);
  member('A', 'Lena', 1); member('A', 'Ann'); member('A', 'Gus'); member('B', 'Bob');
  const make = (key, role, campuses, personId) => {
    const id = db.prepare('INSERT INTO users (email, role, campus_ids, person_id) VALUES (?, ?, ?, ?)').run(`${key}@mb.org`, role, campuses, personId ?? null).lastInsertRowid;
    startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies[key] = v.split(';')[0]; } }, id);
  };
  make('admin', 'admin', null); make('nstaff', 'staff', '[1]'); make('sstaff', 'staff', '[2]'); make('lena', 'leader', '[1]', ids.Lena); make('vic', 'volunteer', null, ids.Vic);
  const away = (who, a, b, reason = '') => db.prepare('INSERT INTO blockouts (person_id, start_date, end_date, reason) VALUES (?, ?, ?, ?)').run(ids[who], a, b, reason);
  away('Ann', '2026-03-03', '2026-03-04', 'Trip');   // ends today: still away
  away('Ann', '2026-03-06', '2026-03-06');            // a second date, same person
  away('Bob', '2026-03-10', '2026-03-12');            // starts on the last day of the week
  away('Gus', '2026-03-11', '2026-03-12');            // the day after the week
  away('Sue', '2026-03-02', '2026-03-03');            // over before the week starts
  away('Sue', '2026-03-05', '2026-03-05', 'Conference');
});
after(() => server.close());

async function api(who, url) {
  const res = await fetch(`${base}/api${url}`, { headers: { 'x-mb': '1', ...(who ? { cookie: cookies[who] } : {}) } });
  return { status: res.status, data: await res.json().catch(() => null) };
}
const who = (d) => [...new Set(d.away.map((b) => b.first_name))].sort();

test('away: only team leaders and up can ask, and a bad date is refused kindly', async () => {
  assert.equal((await api(null, '/away')).status, 401);
  assert.equal((await api('vic', '/away')).status, 403);
  const bad = await api('admin', '/away?from=next-week');
  assert.equal(bad.status, 400);
  assert.match(bad.data.error, /real date/);
  assert.equal((await api('admin', '/away?from=2026-02-30')).status, 400);
});

test('away: a week is seven days from the start date, and both edges count', async () => {
  const d = (await api('admin', '/away')).data;
  assert.equal(d.today, '2026-03-04');
  assert.equal(d.from, '2026-03-04');
  assert.equal(d.to, '2026-03-10');
  assert.deepEqual(who(d), ['Ann', 'Bob', 'Sue'], 'Ann ends today, Bob starts on day 7; Gus (day 8) and Sue’s past date are out');
  assert.equal(d.count, 3, 'a person with two dates counts once');
  assert.equal(d.away.length, 4, 'but each date is a row');
  const next = (await api('admin', '/away?from=2026-03-11')).data;
  assert.equal(next.to, '2026-03-17');
  assert.deepEqual(who(next), ['Bob', 'Gus']);
  assert.deepEqual(who((await api('admin', '/away?from=2026-03-05')).data), ['Ann', 'Bob', 'Gus', 'Sue']);
  assert.deepEqual(who((await api('admin', '/away?from=2026-03-13')).data), []);
});

test('away: campus staff see their own campus only; the picker cannot reach another', async () => {
  assert.deepEqual(who((await api('nstaff', '/away')).data), ['Ann', 'Bob']);
  assert.deepEqual(who((await api('sstaff', '/away')).data), ['Sue']);
  assert.equal((await api('nstaff', '/away?campus_id=2')).status, 403);
  assert.deepEqual(who((await api('admin', '/away?campus_id=2')).data), ['Sue']);
  assert.deepEqual(who((await api('admin', '/away?campus_id=1')).data), ['Ann', 'Bob']);
});

test('away: a team leader sees only people on the teams they lead, and may only filter by those', async () => {
  const d = (await api('lena', '/away')).data;
  assert.deepEqual(who(d), ['Ann']);
  assert.deepEqual(d.teams.map((t) => t.name), ['Team A']);
  assert.deepEqual(d.away[0].teams, ['Team A']);
  assert.deepEqual(who((await api('lena', '/away?from=2026-03-11')).data), ['Gus']);
  assert.deepEqual(who((await api('lena', `/away?team_id=${ids.A}`)).data), ['Ann']);
  assert.equal((await api('lena', `/away?team_id=${ids.B}`)).status, 403, 'not a team they lead');
});

test('away: a team is listed once per person even when they hold two positions on it', async () => {
  const second = Number(db.prepare('INSERT INTO positions (team_id, name) VALUES (?, ?)').run(ids.B, 'Second role').lastInsertRowid);
  db.prepare('INSERT INTO team_members (team_id, person_id, is_leader, position_id) VALUES (?, ?, 0, ?)').run(ids.B, ids.Bob, second);
  const bob = (await api('admin', '/away')).data.away.find((b) => b.first_name === 'Bob');
  assert.deepEqual(bob.teams, ['Team B']);
});

test('away: staff can filter by team', async () => {
  const d = (await api('admin', '/away')).data;
  assert.deepEqual(d.teams.map((t) => t.name), ['Team A', 'Team B']);
  assert.deepEqual(who((await api('admin', `/away?team_id=${ids.B}`)).data), ['Bob']);
  assert.deepEqual(who((await api('admin', `/away?team_id=${ids.A}&from=2026-03-11`)).data), ['Gus']);
  assert.equal((await api('admin', '/away?team_id=99999')).status, 403);
});

test('home: the Away card summary counts people once and follows the same visibility', async () => {
  const admin = (await api('admin', '/dashboard')).data;
  assert.equal(admin.away.count, 3);
  assert.deepEqual(admin.away.names, ['Ann', 'Sue', 'Bob'], 'in the order their dates start');
  assert.deepEqual(admin.away.people.map((x) => [x.name, x.start_date, x.end_date]), [['Ann', '2026-03-03', '2026-03-04'], ['Sue', '2026-03-05', '2026-03-05'], ['Bob', '2026-03-10', '2026-03-12']], 'the short list: first name and first dates, one row each');
  const lena = (await api('lena', '/dashboard')).data;
  assert.deepEqual(lena.away, { count: 1, names: ['Ann'], people: [{ name: 'Ann', start_date: '2026-03-03', end_date: '2026-03-04' }] });
  assert.equal((await api('vic', '/dashboard')).data.away, undefined, 'volunteers get no away info');
});

test('home: the services card counts services and open spots the way each role sees them', async () => {
  const day = addDays(realToday(), 2);
  const svc = (campus) => Number(db.prepare('INSERT INTO services (campus_id, title, starts_at) VALUES (?, ?, ?)').run(campus, 'S', `${day}T10:00`).lastInsertRowid);
  ids.s1 = svc(1); ids.s2 = svc(1); ids.s3 = svc(2);
  const need = (s, p, n) => db.prepare('INSERT INTO service_needs (service_id, position_id, count) VALUES (?, ?, ?)').run(s, p, n);
  need(ids.s1, ids.posA, 3); need(ids.s1, ids.posB, 2); need(ids.s2, ids.posA, 1);
  db.prepare("INSERT INTO assignments (service_id, position_id, person_id, status, sent_at) VALUES (?, ?, ?, 'accepted', '2020-01-01 00:00:00')").run(ids.s1, ids.posA, ids.Ann);
  db.prepare("INSERT INTO assignments (service_id, position_id, person_id, status, sent_at) VALUES (?, ?, ?, 'declined', '2020-01-01 00:00:00')").run(ids.s1, ids.posB, ids.Bob);
  const sum = (d) => ({ n: d.services.length, open: d.services.reduce((a, s) => a + s.open_total, 0), needed: d.services.reduce((a, s) => a + s.needed, 0) });
  assert.deepEqual(sum((await api('admin', '/dashboard')).data), { n: 3, open: 5, needed: 6 }, 'A: 2+1 open, B: 2 open (a decline does not fill it)');
  assert.deepEqual(sum((await api('nstaff', '/dashboard')).data), { n: 2, open: 5, needed: 6 });
  assert.deepEqual(sum((await api('sstaff', '/dashboard')).data), { n: 1, open: 0, needed: 0 });
  assert.deepEqual(sum((await api('lena', '/dashboard')).data), { n: 2, open: 3, needed: 4 }, 'only Team A’s needs');
});

test('home: the Away card lists at most four people and counts the rest', async () => {
  for (const [n, a] of [['Cy', '2026-03-05'], ['Di', '2026-03-06'], ['Ed', '2026-03-07']]) {
    const id = Number(db.prepare('INSERT INTO people (first_name, last_name, campus_id) VALUES (?, ?, 1)').run(n, 'T').lastInsertRowid);
    db.prepare('INSERT INTO blockouts (person_id, start_date, end_date) VALUES (?, ?, ?)').run(id, a, a);
  }
  const d = (await api('admin', '/dashboard')).data;
  assert.equal(d.away.count, 6);
  assert.equal(d.away.people.length, 4);
  assert.deepEqual(d.away.people.map((x) => x.name), ['Ann', 'Cy', 'Sue', 'Di'], 'by start date, then last name');
});
