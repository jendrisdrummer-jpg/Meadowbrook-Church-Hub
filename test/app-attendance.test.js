// Take attendance inside the member app, and pull to refresh. The app uses the Hub's own routes, so this pins that the app's
// exact calls are allowed for the same people and refused for everyone else, plus the pure logic of the two features.
// Services are made relative to "now" at the campus's own clock, so nothing depends on the calendar day.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { openDb } from '../server/db.js';
import { createApp } from '../server/index.js';
import { startSession } from '../server/auth.js';
import { localNow } from '../server/http.js';
import { pickService, canTakeAttendance } from '../public/js/member/attendance-pick.js';
import { pullFor, isReady, isPull, THRESHOLD, MAX_PULL } from '../public/js/member/pull-refresh.js';

let server, base, db, upDir;
const cookies = {}, S = {}, P = {};
const dayOffset = (n) => new Date(Date.parse(`${localNow('America/Chicago').date}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

before(async () => {
  db = openDb(':memory:');
  upDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-appatt-'));
  server = createApp({ db, uploadDir: upDir }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  db.exec(`INSERT INTO campuses (id, name, short_name, timezone) VALUES (1, 'Meadowbrook North', 'North', 'America/Chicago'), (2, 'Meadowbrook South', 'South', 'America/Chicago');`);
  const service = (key, campus, startsAt) => { S[key] = Number(db.prepare('INSERT INTO services (campus_id, title, starts_at) VALUES (?, ?, ?)').run(campus, key, startsAt).lastInsertRowid); };
  service('north', 1, `${dayOffset(-2)}T10:00`);
  service('south', 2, `${dayOffset(-2)}T10:00`);
  const person = (key, first, campus) => { P[key] = Number(db.prepare('INSERT INTO people (first_name, last_name, campus_id) VALUES (?, ?, ?)').run(first, 'Test', campus).lastInsertRowid); };
  person('n', 'Nina', 1); person('s', 'Sam', 2);
  for (const [key, role, campuses, flag] of [['leader', 'leader', null, 0], ['northLeader', 'leader', '[1]', 0], ['vol', 'volunteer', null, 0], ['att', 'volunteer', '[1]', 1]]) {
    const id = Number(db.prepare('INSERT INTO users (email, role, campus_ids, attendance) VALUES (?, ?, ?, ?)').run(`${key}@mb.org`, role, campuses, flag).lastInsertRowid);
    startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies[key] = v.split(';')[0]; } }, id);
  }
});
after(() => { server.close(); fs.rmSync(upDir, { recursive: true, force: true }); });

async function api(who, method, url, body) {
  const res = await fetch(base + '/api' + url, { method, headers: { 'content-type': 'application/json', 'x-mb': '1', cookie: cookies[who] }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text() };
}

test('the app’s calls work for a leader: list, roll, mark, headcount, and an edit after saving', async () => {
  const list = await api('leader', 'GET', '/attendance/services');
  assert.equal(list.status, 200);
  assert.ok(list.data.services.some((s) => s.id === S.north) && list.data.services.some((s) => s.id === S.south));
  assert.equal((await api('leader', 'GET', `/services/${S.north}/roll`)).status, 200);
  assert.equal((await api('leader', 'POST', `/services/${S.north}/roll`, { person_ids: [P.n], present: true })).data.present, 1);
  assert.equal((await api('leader', 'PUT', `/services/${S.north}/headcounts`, { counts: { Auditorium: 80 } })).status, 200);
  // Editing later works the same way: unmark, change the count.
  assert.equal((await api('leader', 'POST', `/services/${S.north}/roll`, { person_ids: [P.n], present: false })).data.present, 0);
  const again = await api('leader', 'PUT', `/services/${S.north}/headcounts`, { counts: { Auditorium: 85 } });
  assert.equal(again.data.find((h) => h.area === 'Auditorium').count, 85);
  const after = await api('leader', 'GET', '/attendance/services');
  assert.equal(after.data.services.find((s) => s.id === S.north).headcount_total, 85);
});

test('the church’s headcount rooms are readable by every account the screen is for', async () => {
  for (const who of ['leader', 'att']) {
    const r = await api(who, 'GET', '/settings');
    assert.equal(r.status, 200);
    assert.ok(Array.isArray(r.data.headcount_areas));
  }
});

test('a volunteer without the switch is refused on every route the app uses', async () => {
  assert.equal((await api('vol', 'GET', '/attendance/services')).status, 403);
  assert.equal((await api('vol', 'GET', `/services/${S.north}/roll`)).status, 403);
  assert.equal((await api('vol', 'POST', `/services/${S.north}/roll`, { person_ids: [P.n], present: true })).status, 403);
  assert.equal((await api('vol', 'PUT', `/services/${S.north}/headcounts`, { counts: { Auditorium: 5 } })).status, 403);
});

test('the Attendance switch allows its own campus and nothing at another', async () => {
  const list = await api('att', 'GET', '/attendance/services');
  assert.equal(list.status, 200);
  assert.deepEqual(list.data.services.map((s) => s.id), [S.north]);
  assert.equal((await api('att', 'POST', `/services/${S.north}/roll`, { person_ids: [P.n], present: true })).status, 200);
  assert.equal((await api('att', 'GET', `/services/${S.south}/roll`)).status, 403);
  assert.equal((await api('att', 'POST', `/services/${S.south}/roll`, { person_ids: [P.s], present: true })).status, 403);
  assert.equal((await api('att', 'PUT', `/services/${S.south}/headcounts`, { counts: { Auditorium: 5 } })).status, 403);
});

test('a campus-limited leader sees and counts only their campus', async () => {
  const list = await api('northLeader', 'GET', '/attendance/services');
  assert.deepEqual(list.data.services.map((s) => s.id), [S.north]);
  assert.equal((await api('northLeader', 'GET', `/services/${S.south}/roll`)).status, 403);
  assert.equal((await api('northLeader', 'PUT', `/services/${S.south}/headcounts`, { counts: { Auditorium: 5 } })).status, 403);
});

test('the app config tells the app who has the Attendance switch (and nobody else gets it)', async () => {
  assert.equal((await api('att', 'GET', '/app/config')).data.user.switches.attendance, true);
  assert.ok(!(await api('vol', 'GET', '/app/config')).data.user.switches.attendance);
});

// ---------------------------------------------------------------- pure logic (any day: nothing reads the clock)
const svc = (id, at) => ({ id, starts_at: at, title: `S${id}` });
test('which service comes first: the one today closest to the time, else the next, else the latest', () => {
  const list = [svc(1, '2030-05-04T09:00'), svc(2, '2030-05-05T09:00'), svc(3, '2030-05-05T11:00'), svc(4, '2030-05-06T09:00')];
  assert.equal(pickService(list, '2030-05-05', 9 * 60 + 10).first.id, 2);
  assert.equal(pickService(list, '2030-05-05', 11 * 60 + 5).first.id, 3);
  assert.equal(pickService(list, '2030-05-05', 10 * 60).kind, 'now');
  assert.equal(pickService(list, '2030-05-04', 20 * 60).first.id, 1);
  const next = pickService(list.filter((s) => s.id !== 2 && s.id !== 3), '2030-05-05', 600);
  assert.deepEqual([next.kind, next.first.id], ['next', 4]);
  const recent = pickService(list.filter((s) => s.id === 1), '2030-05-05', 600);
  assert.deepEqual([recent.kind, recent.first.id], ['recent', 1]);
  assert.deepEqual(pickService([], '2030-05-05', 0), { first: null, kind: null, rest: [] });
});
test('the rest are today’s others, then other days newest first, each by time', () => {
  const list = [svc(1, '2030-05-04T09:00'), svc(2, '2030-05-05T09:00'), svc(3, '2030-05-05T11:00'), svc(4, '2030-05-06T11:00'), svc(5, '2030-05-06T09:00')];
  assert.deepEqual(pickService(list, '2030-05-05', 9 * 60).rest.map((s) => s.id), [3, 5, 4, 1]);
});
test('who sees the screen matches the Hub: leaders and up, or the switch', () => {
  assert.equal(canTakeAttendance(null), false);
  assert.equal(canTakeAttendance({ role: 'volunteer', switches: {} }), false);
  assert.equal(canTakeAttendance({ role: 'volunteer', switches: { attendance: 1 } }), true);
  for (const role of ['leader', 'staff', 'admin']) assert.equal(canTakeAttendance({ role, switches: {} }), true);
});
test('pull to refresh: resistance, a threshold of about 70px, a cap, and only downward vertical pulls', () => {
  assert.equal(pullFor(-20), 0);
  assert.ok(pullFor(50) < 50);
  assert.equal(pullFor(1000), MAX_PULL);
  assert.equal(THRESHOLD, 70);
  assert.equal(isReady(pullFor(100)), false);
  assert.equal(isReady(pullFor(130)), true);
  assert.equal(isPull(2, 30), true);
  assert.equal(isPull(40, 30), false); // sideways
  assert.equal(isPull(0, -30), false); // upward is scrolling
  assert.equal(isPull(0, 3), false);   // too small to tell
});
test('Quick actions: Take attendance opens in the app; Schedule still goes to the Hub and People opens the in-app lookup', () => {
  const src = fs.readFileSync(new URL('../public/js/member/widgets.js', import.meta.url), 'utf8');
  assert.match(src, /label: 'Take attendance'[^\n]*to: '#\/attendance'/);
  assert.match(src, /label: 'Schedule'[^\n]*hubHref\(app, '#\/schedule'\)/);
  assert.match(src, /label: 'People'[^\n]*to: '#\/find-people'/);
});
