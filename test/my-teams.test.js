// The member app's My teams screen reads GET /schedule (and /teams, /chats, POST /services/:id/remind) exactly as the Hub does.
// This checks the screen's own list-making (public/js/member/my-teams-model.js) and the permission edges it relies on:
// volunteers and waiting accounts are refused, a leader gets only the teams they lead, campus-limited staff only their campus,
// and the reminder keeps its limits. Every date is worked out from "now", so nothing depends on what day it is.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { readFileSync } from 'node:fs';
import { openDb } from '../server/db.js';
import { createApp } from '../server/index.js';
import { startSession } from '../server/auth.js';
import { buildMyTeams, monthsToLoad, localStamp, kindOf } from '../public/js/member/my-teams-model.js';

let server, base, db;
const cookies = {};
const ids = {};
const addDays = (day, n) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const today = () => new Date().toISOString().slice(0, 10);

before(async () => {
  db = openDb(':memory:');
  server = createApp({ db, uploadDir: fs.mkdtempSync(path.join(os.tmpdir(), 'mb-myteams-')) }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  db.exec("INSERT INTO campuses (id, name, short_name, timezone) VALUES (1, 'North', 'North', 'UTC'), (2, 'South', 'South', 'UTC')");
  const person = (key, campus) => { ids[key] = Number(db.prepare('INSERT INTO people (first_name, last_name, campus_id, email) VALUES (?, ?, ?, ?)').run(key, 'Test', campus, `${key.toLowerCase()}@example.org`).lastInsertRowid); };
  const make = (key, role, campuses, personId) => {
    const id = db.prepare('INSERT INTO users (email, role, campus_ids, person_id) VALUES (?, ?, ?, ?)').run(`${key}@mb.org`, role, campuses, personId ?? null).lastInsertRowid;
    startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies[key] = v.split(';')[0]; } }, id);
  };
  const team = (key, campus) => {
    ids[key] = Number(db.prepare('INSERT INTO teams (name, campus_id) VALUES (?, ?)').run(`Team ${key}`, campus).lastInsertRowid);
    ids[`pos${key}`] = Number(db.prepare('INSERT INTO positions (team_id, name) VALUES (?, ?)').run(ids[key], `Role ${key}`).lastInsertRowid);
  };
  team('A', 1); team('B', 1); team('C', 2);
  for (const n of ['Lena', 'Ann', 'Cara', 'Dan', 'Bob', 'Otto', 'Sue', 'Vic']) person(n, n === 'Sue' ? 2 : 1);
  db.prepare('INSERT INTO team_members (team_id, person_id, is_leader) VALUES (?, ?, 1), (?, ?, 1), (?, ?, 1)').run(ids.A, ids.Lena, ids.B, ids.Otto, ids.C, ids.Sue);
  make('admin', 'admin', null);
  make('staff', 'staff', null);
  make('nstaff', 'staff', '[1]');
  make('lena', 'leader', '[1]', ids.Lena);
  make('sue', 'leader', '[2]', ids.Sue);
  make('vic', 'volunteer', null, ids.Vic);
  make('waiting', 'volunteer', null, null); // signed in, not linked to a person yet

  const svc = (campus, title, days) => Number(db.prepare('INSERT INTO services (campus_id, title, starts_at) VALUES (?, ?, ?)').run(campus, title, `${addDays(today(), days)}T10:00`).lastInsertRowid);
  ids.svc = svc(1, 'North service', 3);
  ids.svcS = svc(2, 'South service', 3);
  db.prepare('INSERT INTO service_needs (service_id, position_id, count) VALUES (?, ?, 2), (?, ?, 2), (?, ?, 1)').run(ids.svc, ids.posA, ids.svc, ids.posB, ids.svcS, ids.posC);
  const assign = (p, pos, status, sent, reason = '', reminded = null) => db.prepare('INSERT INTO assignments (service_id, position_id, person_id, status, decline_reason, sent_at, nudged_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(ids.svc, ids[`pos${pos}`], ids[p], status, reason, sent ? '2020-01-01 00:00:00' : null, reminded);
  assign('Ann', 'A', 'accepted', true);
  assign('Cara', 'A', 'declined', true, 'Sick kid A');
  assign('Dan', 'B', 'pending', true);
  assign('Bob', 'A', 'pending', true);
});
after(() => server.close());

async function api(role, method, url, body) {
  const res = await fetch(`${base}/api${url}`, { method, headers: { 'content-type': 'application/json', 'x-mb': '1', ...(role ? { cookie: cookies[role] } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text();
  return { status: res.status, data };
}
const month = () => addDays(today(), 3).slice(0, 7);

// ---------------------------------------------------------------- what the screen reads
test('a leader gets the teams they lead, with their decline reasons, and nothing of another team', async () => {
  const { status, data } = await api('lena', 'GET', `/schedule?month=${month()}`);
  assert.equal(status, 200);
  assert.deepEqual([...new Set(data.positions.map((p) => p.team_id))], [ids.A]);
  assert.deepEqual(data.led_team_ids, [ids.A]);
  assert.equal(data.cells[`${ids.svc}:${ids.posA}`].assignments.find((a) => a.first_name === 'Cara').decline_reason, 'Sick kid A');
  assert.equal(data.cells[`${ids.svc}:${ids.posB}`], undefined);
  assert.ok(!JSON.stringify(data).includes('Dan'), 'a waiting person on another team is not in the answer');
  assert.equal(data.services.find((s) => s.id === ids.svc).can_schedule[ids.A], true);
});

test('staff see every team; campus-limited staff only their campus; the other campus’s leader only theirs', async () => {
  const teams = async (who) => { const d = (await api(who, 'GET', `/schedule?month=${month()}`)).data; return [[...new Set(d.positions.map((p) => p.team_id))].sort(), d.services.map((s) => s.id).sort()]; };
  assert.deepEqual(await teams('staff'), [[ids.A, ids.B, ids.C].sort(), [ids.svc, ids.svcS].sort()]);
  assert.deepEqual(await teams('admin'), [[ids.A, ids.B, ids.C].sort(), [ids.svc, ids.svcS].sort()]);
  assert.deepEqual(await teams('nstaff'), [[ids.A, ids.B].sort(), [ids.svc]]);
  assert.deepEqual(await teams('sue'), [[ids.C], [ids.svcS]]);
});

test('volunteers and waiting accounts are refused the schedule, and the team picker only lists a leader’s own teams', async () => {
  for (const who of ['vic', 'waiting']) {
    assert.equal((await api(who, 'GET', `/schedule?month=${month()}`)).status, 403, who);
    assert.equal((await api(who, 'POST', `/services/${ids.svc}/remind`, { team_id: ids.A })).status, 403, who);
    assert.equal((await api(who, 'GET', `/services/${ids.svc}/candidates?position_id=${ids.posA}`)).status, 403, who);
  }
  assert.equal((await api(null, 'GET', `/schedule?month=${month()}`)).status, 401);
  const mine = (await api('lena', 'GET', '/teams')).data.filter((t) => t.mine).map((t) => t.id);
  assert.deepEqual(mine, [ids.A]);
  assert.equal((await api('vic', 'GET', '/teams')).data.some((t) => 'mine' in t), false, 'a volunteer gets the plain list');
});

test('a leader cannot ask for another team’s schedule, or find people for its spots', async () => {
  assert.equal((await api('lena', 'GET', `/schedule?month=${month()}&team_id=${ids.B}`)).status, 403);
  assert.equal((await api('lena', 'GET', `/services/${ids.svc}/candidates?position_id=${ids.posB}`)).status, 403);
  assert.equal((await api('lena', 'GET', `/services/${ids.svc}/candidates?position_id=${ids.posA}`)).status, 200);
  assert.equal((await api('nstaff', 'GET', `/services/${ids.svcS}/candidates?position_id=${ids.posC}`)).status, 403, 'a service at another campus');
});

// ---------------------------------------------------------------- Remind keeps its limits
test('Remind: only the leader’s own team, nothing for others, and people reminded in the last 12 hours are skipped', async () => {
  const other = await api('lena', 'POST', `/services/${ids.svc}/remind`, { team_id: ids.B });
  assert.equal(other.status, 403, 'a team they do not lead');
  const none = await api('lena', 'POST', `/services/${ids.svc}/remind`, {});
  assert.deepEqual(none.data, { reminded: 1, skipped: 0 }, 'without a team it still only reaches the positions they may schedule (Bob), never Dan on Team B');
  const again = await api('lena', 'POST', `/services/${ids.svc}/remind`, { team_id: ids.A });
  assert.deepEqual(again.data, { reminded: 0, skipped: 1 }, 'the second tap skips the person reminded just now');
  assert.equal((await api('nstaff', 'POST', `/services/${ids.svcS}/remind`, { team_id: ids.C })).status, 403, 'another campus');
  const staff = await api('staff', 'POST', `/services/${ids.svc}/remind`, { team_id: ids.B });
  assert.deepEqual(staff.data, { reminded: 1, skipped: 0 });
});

// ---------------------------------------------------------------- the screen's lists
const NOW = new Date('2026-12-02T15:00:00');
const day = (n) => `${addDays(localStamp(NOW).slice(0, 10), n)}T10:00`;
const grid = () => ({
  services: [
    { id: 1, campus_id: 1, campus_name: 'North', campus_short: 'North', title: 'Sunday', starts_at: day(4), can_schedule: { 10: true, 20: false } },
    { id: 2, campus_id: 1, campus_name: 'North', campus_short: 'North', title: 'Sunday', starts_at: day(11), can_schedule: { 10: true, 20: false } },
    { id: 3, campus_id: 1, campus_name: 'North', campus_short: 'North', title: 'Past', starts_at: day(-2), can_schedule: { 10: true } },
    { id: 4, campus_id: 1, campus_name: 'North', campus_short: 'North', title: 'Far off', starts_at: day(90), can_schedule: { 10: true } },
  ],
  positions: [
    { id: 100, name: 'Greeter', team_id: 10, team_name: 'Welcome', team_color: '#aa5500' },
    { id: 200, name: 'Camera', team_id: 20, team_name: 'Media', team_color: '#0055aa' },
  ],
  cells: {
    '1:100': { needed: 3, assignments: [
      { id: 1, person_id: 1, first_name: 'Ann', last_name: 'A', status: 'accepted', sent_at: 'x' },
      { id: 2, person_id: 2, first_name: 'Bea', last_name: 'B', status: 'pending', sent_at: 'x' },
      { id: 3, person_id: 3, first_name: 'Cy', last_name: 'C', status: 'declined', sent_at: 'x', decline_reason: 'Away' },
    ] },
    '1:200': { needed: 1, assignments: [{ id: 4, person_id: 4, first_name: 'Di', last_name: 'D', status: 'pending', sent_at: 'x' }] },
    '2:100': { needed: 1, assignments: [{ id: 5, person_id: 5, first_name: 'Ed', last_name: 'E', status: 'pending', sent_at: null }, { id: 6, person_id: 3, first_name: 'Cy', last_name: 'C', status: 'declined', sent_at: 'x' }] },
    '3:100': { needed: 1, assignments: [] },
    '4:100': { needed: 1, assignments: [] },
  },
});

test('the weeks ahead: past and far-off services are left out, statuses are worked out, counts add up', () => {
  const m = buildMyTeams([grid()], { now: NOW, weeks: 8 });
  assert.deepEqual(m.services.map((s) => s.id), [1, 2]);
  const s1 = m.services[0];
  assert.deepEqual(s1.counts, { open: 1, waiting: 2, declined: 1, draft: 0 });
  const greeters = s1.teams.find((t) => t.id === 10).positions[0];
  assert.deepEqual(greeters.people.map((p) => p.kind), ['accepted', 'waiting', 'declined']);
  assert.equal(greeters.open, 1);
  assert.equal(kindOf({ status: 'pending', sent_at: null }), 'draft');
});

test('who has not replied: waiting people per team, and Remind counts only services the person may schedule', () => {
  const m = buildMyTeams([grid()], { now: NOW });
  assert.deepEqual(m.waiting.map((w) => [w.team.name, w.count, w.can, w.mayCount]), [['Media', 1, false, 0], ['Welcome', 1, true, 1]]);
  assert.deepEqual(m.waiting.find((w) => w.team.id === 10).services, [{ id: 1, n: 1 }]);
  assert.deepEqual(m.waiting.find((w) => w.team.id === 20).services, [], 'no Remind where they may not schedule');
  assert.deepEqual(m.drafts.map((d) => [d.team.name, d.count]), [['Welcome', 1]], 'someone added but not asked yet');
});

test('open spots and declines: a decline shows by name, a covered decline needs nothing, the rest are open spots', () => {
  const m = buildMyTeams([grid()], { now: NOW });
  // Service 1 is one short (Cy declined); on service 2 Cy's decline is already covered by Ed, so it needs nothing.
  assert.deepEqual(m.gaps.map((g) => [g.service_id, g.type, g.person?.first_name ?? null, g.reason || null]), [[1, 'declined', 'Cy', 'Away']]);
  assert.deepEqual(m.gaps.map((g) => g.can), [true]);
  const only = buildMyTeams([grid()], { now: NOW, teamId: 20 });
  assert.deepEqual(only.services.map((s) => s.teams.map((t) => t.id)), [[20]], 'one team only');
  assert.equal(only.gaps.length, 0);
  const g = grid();
  g.cells['1:100'].needed = 4;
  assert.deepEqual(buildMyTeams([g], { now: NOW }).gaps.filter((x) => x.service_id === 1).map((x) => x.type), ['declined', 'open'], 'two short: the decline first, then an open spot');
});

test('months to read cover today and the horizon; a service in two answers counts once', () => {
  assert.deepEqual(monthsToLoad(new Date('2026-12-02T15:00:00'), 8), ['2026-12', '2027-01']);
  assert.deepEqual(monthsToLoad(new Date('2026-12-30T15:00:00'), 4), ['2026-12', '2027-01']);
  assert.deepEqual(monthsToLoad(new Date('2026-12-02T15:00:00'), 1), ['2026-12']);
  const a = grid();
  assert.deepEqual(buildMyTeams([a, a], { now: NOW }).services.map((s) => s.id), [1, 2]);
});

// ---------------------------------------------------------------- the wiring
test('Quick actions → Schedule opens My teams in the app, the route is guarded for waiting accounts, and the Hub link keeps the back bar', () => {
  const widgets = readFileSync(new URL('../public/js/member/widgets.js', import.meta.url), 'utf8');
  assert.ok(widgets.includes("label: 'Schedule', ic: 'roster', to: '#/my-teams'"));
  const main = readFileSync(new URL('../public/js/member/main.js', import.meta.url), 'utf8');
  assert.match(main, /LOCKED_PAGES = \[[^\]]*'my-teams'/);
  const page = readFileSync(new URL('../public/js/member/my-teams.js', import.meta.url), 'utf8');
  assert.ok(page.includes("hubHref(app, '#/schedule')"), 'Open full schedule goes to the Hub with the back bar');
  assert.ok(!/\bpost\(|\.patch\(|\bdel\(/.test(page), 'the screen itself sends nothing; its actions are the Hub’s own dialogs');
});
