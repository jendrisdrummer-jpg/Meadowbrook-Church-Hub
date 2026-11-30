// Serving rules: the week maths, who may set a rule, the team setting, scheduling around a rule
// (candidates, autofill, the manual-override warning), the request text, and merging people.
// Every date is fixed (March 2026 has five Sundays: 1, 8, 15, 22, 29), so nothing depends on today.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { openDb } from '../server/db.js';
import { createApp } from '../server/index.js';
import { startSession } from '../server/auth.js';
import { weekOfMonth, onEveryOtherWeek, summary, outsideRule } from '../server/serving-rules.js';
import { notifyScheduled } from '../server/notify.js';

let server, base, db;
const cookies = {};
const ID = {};

before(async () => {
  db = openDb(':memory:');
  server = createApp({ db, uploadDir: fs.mkdtempSync(path.join(os.tmpdir(), 'mb-sr-')) }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  db.exec(`INSERT INTO campuses (id, name, short_name, timezone) VALUES (1, 'North', 'North', 'America/Chicago'), (2, 'South', 'South', 'America/Chicago');`);
  const person = (key, first, campus = 1) => { ID[key] = Number(db.prepare('INSERT INTO people (first_name, last_name, campus_id, email) VALUES (?, ?, ?, ?)').run(first, 'Test', campus, `${key}@example.org`).lastInsertRowid); };
  const user = (key, role, campuses, personKey) => {
    const id = Number(db.prepare('INSERT INTO users (email, role, campus_ids, person_id) VALUES (?, ?, ?, ?)').run(`${key}@mb.org`, role, campuses, personKey ? ID[personKey] : null).lastInsertRowid);
    ID[`u_${key}`] = id;
    startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies[key] = v.split(';')[0]; } }, id);
  };
  for (const [k, n] of [['sarah', 'Sarah'], ['vic', 'Vic'], ['tom', 'Tom'], ['lee', 'Lee'], ['nora', 'Nora'], ['dup', 'Dupe'], ['sam', 'Sam']]) person(k, n);
  person('lux', 'Lux', 2);
  ID.team = Number(db.prepare("INSERT INTO teams (name, campus_id) VALUES ('Worship', 1)").run().lastInsertRowid);
  ID.greet = Number(db.prepare("INSERT INTO teams (name, campus_id) VALUES ('Greeters', 1)").run().lastInsertRowid);
  ID.pos = Number(db.prepare('INSERT INTO positions (team_id, name) VALUES (?, ?)').run(ID.team, 'Vocals').lastInsertRowid);
  ID.gpos = Number(db.prepare('INSERT INTO positions (team_id, name) VALUES (?, ?)').run(ID.greet, 'Door').lastInsertRowid);
  const member = (team, who, pos, leader = 0) => db.prepare('INSERT INTO team_members (team_id, person_id, position_id, is_leader) VALUES (?, ?, ?, ?)').run(team, ID[who], pos, leader);
  member(ID.team, 'sarah', ID.pos); member(ID.team, 'vic', ID.pos); member(ID.team, 'tom', ID.pos, 1); member(ID.team, 'dup', ID.pos);
  member(ID.greet, 'lee', ID.gpos, 1); member(ID.greet, 'sarah', ID.gpos); member(ID.team, 'lux', ID.pos);
  ID.nine = Number(db.prepare("INSERT INTO service_types (campus_id, name, day_of_week, start_time) VALUES (1, 'Sunday 9:00 AM', 0, '09:00')").run().lastInsertRowid);
  ID.eleven = Number(db.prepare("INSERT INTO service_types (campus_id, name, day_of_week, start_time) VALUES (1, 'Sunday 11:00 AM', 0, '11:00')").run().lastInsertRowid);
  ID.southType = Number(db.prepare("INSERT INTO service_types (campus_id, name, day_of_week, start_time) VALUES (2, 'South 10:00', 0, '10:00')").run().lastInsertRowid);
  const svc = (key, at, type = ID.nine) => {
    ID[key] = Number(db.prepare('INSERT INTO services (campus_id, service_type_id, title, starts_at) VALUES (1, ?, ?, ?)').run(type, key, at).lastInsertRowid);
    db.prepare('INSERT INTO service_needs (service_id, position_id, count) VALUES (?, ?, 1)').run(ID[key], ID.pos);
  };
  svc('mar1', '2026-03-01T09:00'); svc('mar8', '2026-03-08T09:00'); svc('mar15', '2026-03-15T09:00'); svc('mar22', '2026-03-22T09:00'); svc('mar29', '2026-03-29T09:00');
  svc('mar15late', '2026-03-15T11:00', ID.eleven); svc('apr5', '2026-04-05T09:00'); svc('apr12', '2026-04-12T09:00');
  svc('special', '2026-03-12T19:00', null); // a one-time service with no type
  svc('far2nd', '2099-03-08T09:00'); svc('far3rd', '2099-03-15T09:00'); // always in the future, for the member app's list
  user('admin', 'admin', null); user('staff', 'staff', null); user('southstaff', 'staff', '[2]');
  user('sarah', 'volunteer', null, 'sarah'); user('vic', 'volunteer', null, 'vic'); user('tom', 'leader', null, 'tom'); user('lee', 'leader', null, 'lee'); user('nora', 'volunteer', null, 'nora');
});
after(() => server.close());

async function api(who, method, url, body, headers = {}) {
  const res = await fetch(base + '/api' + url, { method, headers: { 'content-type': 'application/json', 'x-mb': '1', cookie: cookies[who], ...headers }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text() };
}
const rule = (who, personKey, team, body) => api(who, 'PUT', `/people/${ID[personKey]}/teams/${team}/rule`, body);
const third = { weeks: [3] };
const reset = () => { db.exec('DELETE FROM serving_rules; DELETE FROM assignments; DELETE FROM audit_log;'); db.prepare('UPDATE teams SET members_set_rules = 1').run(); };

// ---------------------------------------------------------------- the week maths
test('week of the month: the Nth time that weekday falls in its month, including a 5th Sunday', () => {
  assert.deepEqual(['2026-03-01', '2026-03-07', '2026-03-08', '2026-03-15', '2026-03-22', '2026-03-29', '2026-03-31', '2026-04-05'].map(weekOfMonth), [1, 1, 2, 3, 4, 5, 5, 1]);
});

test('every other week: counts whole weeks from the date given, across months and before it', () => {
  const on = (d) => onEveryOtherWeek('2026-03-01', d);
  assert.deepEqual(['2026-03-01', '2026-03-08', '2026-03-15', '2026-03-22', '2026-03-29', '2026-04-05', '2026-04-12'].map(on), [true, false, true, false, true, false, true]);
  assert.equal(on('2026-02-22'), false); // one week before the start
  assert.equal(on('2026-02-15'), true);
  assert.equal(on('2026-12-20'), true); // 42 weeks on
  assert.equal(on('2026-12-27'), false); // 43
});

test('summary words', () => {
  assert.equal(summary({ weeks: [3] }, { day: 'Sunday' }), '3rd Sundays only');
  assert.equal(summary({ weeks: [1, 3], max_per_month: 2 }, { day: 'Sunday', typeNames: ['9:00'] }), '1st and 3rd Sundays only · at most 2 a month · 9:00 only');
  assert.equal(summary({ weeks: [1, 3, 5] }, { day: 'Sunday' }), '1st, 3rd and 5th Sundays only');
  assert.equal(summary({ every_other_from: '2026-03-01' }, { day: 'Sunday' }), 'Every other Sunday');
  assert.equal(summary({ weeks: [] }), 'Any week');
});

// ---------------------------------------------------------------- who may set a rule
test('a volunteer sets only their own rule, and only when the team allows it', async () => {
  reset();
  assert.equal((await rule('sarah', 'sarah', ID.team, third)).status, 200);
  assert.equal((await rule('sarah', 'vic', ID.team, third)).status, 403); // someone else's
  assert.equal((await rule('vic', 'sarah', ID.team, third)).status, 403);
  assert.equal((await rule('nora', 'nora', ID.team, third)).status, 400); // not on the team
  assert.equal((await rule('nora', 'sarah', ID.team, third)).status, 403);
  assert.equal((await api('sarah', 'DELETE', `/people/${ID.sarah}/teams/${ID.team}/rule`)).status, 200);

  // The team turns it off: the volunteer gets a kind 403, leaders and staff still can.
  assert.equal((await api('tom', 'PATCH', `/teams/${ID.team}`, { members_set_rules: false })).status, 200);
  const off = await rule('sarah', 'sarah', ID.team, third);
  assert.equal(off.status, 403);
  assert.match(off.data.error, /team leaders set the serving pattern for Worship/);
  assert.equal((await api('sarah', 'DELETE', `/people/${ID.sarah}/teams/${ID.team}/rule`)).status, 403);
  assert.equal((await rule('tom', 'sarah', ID.team, third)).status, 200);
  assert.equal((await rule('staff', 'sarah', ID.team, { weeks: [1] })).status, 200);
  // Still allowed on a different team that has the setting on.
  assert.equal((await rule('sarah', 'sarah', ID.greet, third)).status, 200);
  assert.equal(db.prepare('SELECT weeks FROM serving_rules WHERE person_id = ? AND team_id = ?').get(ID.sarah, ID.team).weeks, '1');
});

test('a leader sets rules only for their own team; staff by campus', async () => {
  reset();
  assert.equal((await rule('tom', 'vic', ID.team, third)).status, 200);
  assert.equal((await rule('lee', 'vic', ID.team, third)).status, 403); // leads Greeters, not Worship
  assert.equal((await rule('lee', 'sarah', ID.team, third)).status, 403);
  assert.equal((await rule('lee', 'sarah', ID.greet, third)).status, 200); // but Greeters, yes
  assert.equal((await rule('tom', 'sarah', ID.greet, third)).status, 403); // Tom doesn't lead Greeters
  assert.equal((await rule('tom', 'nora', ID.team, third)).status, 400); // not on the team
  assert.equal((await rule('southstaff', 'vic', ID.team, third)).status, 403); // North people, South-only staff
  assert.equal((await rule('southstaff', 'lux', ID.team, third)).status, 403); // North team
  assert.equal((await rule('staff', 'vic', ID.team, { weeks: [2] })).status, 200);
  assert.equal((await rule('admin', 'vic', ID.team, { weeks: [4] })).status, 200);
  assert.equal((await rule('tom', 'vic', 99999, third)).status, 403); // not a leader of anything with that id
  assert.equal((await rule('staff', 'vic', 99999, third)).status, 404);
  // A leader of Worship whose account is limited to the South campus can't reach North people or a North team.
  const timId = Number(db.prepare("INSERT INTO people (first_name, last_name, campus_id) VALUES ('Tim', 'Test', 2)").run().lastInsertRowid);
  db.prepare('INSERT INTO team_members (team_id, person_id, position_id, is_leader) VALUES (?, ?, ?, 1)').run(ID.team, timId, ID.pos);
  const id = Number(db.prepare("INSERT INTO users (email, role, campus_ids, person_id) VALUES ('southtom@mb.org', 'leader', '[2]', ?)").run(timId).lastInsertRowid);
  startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies.southtom = v.split(';')[0]; } }, id);
  assert.equal((await rule('southtom', 'vic', ID.team, third)).status, 403);
});

test('writes need x-mb and a signed-in user', async () => {
  const noHeader = await fetch(`${base}/api/people/${ID.sarah}/teams/${ID.team}/rule`, { method: 'PUT', headers: { 'content-type': 'application/json', cookie: cookies.sarah }, body: JSON.stringify(third) });
  assert.equal(noHeader.status, 403);
  const anon = await fetch(`${base}/api/people/${ID.sarah}/teams/${ID.team}/rule`, { method: 'PUT', headers: { 'content-type': 'application/json', 'x-mb': '1' }, body: JSON.stringify(third) });
  assert.equal(anon.status, 401);
});

test('validation gives plain messages', async () => {
  reset();
  assert.match((await rule('tom', 'vic', ID.team, { weeks: [3], every_other_from: '2026-03-01' })).data.error, /either certain weeks or every other week/);
  assert.equal((await rule('tom', 'vic', ID.team, { weeks: [6] })).status, 400);
  assert.equal((await rule('tom', 'vic', ID.team, { max_per_month: 9 })).status, 400);
  assert.equal((await rule('tom', 'vic', ID.team, { every_other_from: 'soon' })).status, 400);
  assert.match((await rule('tom', 'vic', ID.team, { service_type_ids: [ID.southType] })).data.error, /Worship serves at/); // another campus's service
  assert.equal((await rule('tom', 'vic', ID.team, { weeks: [1], note: 'x'.repeat(300) })).status, 200);
  assert.equal(db.prepare('SELECT length(note) n FROM serving_rules WHERE person_id = ?').get(ID.vic).n, 120);
});

test('every change is audited, by the volunteer or by someone else', async () => {
  reset();
  await rule('sarah', 'sarah', ID.team, third);
  await rule('tom', 'sarah', ID.team, { weeks: [1] });
  await api('tom', 'DELETE', `/people/${ID.sarah}/teams/${ID.team}/rule`);
  const rows = db.prepare("SELECT user_id, action, detail FROM audit_log WHERE action LIKE 'serving_rule.%' ORDER BY id").all();
  assert.deepEqual(rows.map((r) => [r.action, r.user_id]), [['serving_rule.set', ID.u_sarah], ['serving_rule.set', ID.u_tom], ['serving_rule.clear', ID.u_tom]]);
  assert.equal(JSON.parse(rows[0].detail).by_self, true);
  assert.equal(JSON.parse(rows[1].detail).by_self, false);
  assert.equal(JSON.parse(rows[0].detail).rule, '3rd Sundays only');
  // The team setting is audited too.
  await api('tom', 'PATCH', `/teams/${ID.team}`, { members_set_rules: false });
  assert.equal(db.prepare("SELECT COUNT(*) n FROM audit_log WHERE action = 'team.serving_rules_setting'").get().n, 1);
});

test('the team setting is for leaders and staff, and the page shows how many people have rules', async () => {
  reset();
  assert.equal((await api('sarah', 'PATCH', `/teams/${ID.team}`, { members_set_rules: false })).status, 403);
  assert.equal((await api('lee', 'PATCH', `/teams/${ID.team}`, { members_set_rules: false })).status, 403);
  assert.equal((await api('staff', 'PATCH', `/teams/${ID.team}`, { members_set_rules: false })).status, 200);
  assert.equal((await api('tom', 'GET', `/teams/${ID.team}`)).data.members_set_rules, 0);
  assert.equal((await api('tom', 'PATCH', `/teams/${ID.team}`, { members_set_rules: true })).status, 200);
  assert.equal((await api('tom', 'GET', `/teams/${ID.team}`)).data.rule_count, 0);
  await rule('tom', 'sarah', ID.team, third);
  await rule('tom', 'vic', ID.team, { note: 'Back in the spring' }); // a note alone limits nothing
  await rule('tom', 'dup', ID.team, { max_per_month: 2 });
  assert.equal((await api('tom', 'GET', `/teams/${ID.team}`)).data.rule_count, 2);
  assert.equal((await api('staff', 'GET', `/teams/${ID.team}`)).data.rule_count, 2);
  // A leader of another team sees the roster as a volunteer would, with no count.
  assert.equal((await api('lee', 'GET', `/teams/${ID.team}`)).data.rule_count, undefined);
  // The volunteer's own list tells them whether they may change it.
  assert.equal((await api('sarah', 'GET', '/teams')).data.find((t) => t.id === ID.team).members_set_rules, 1);
});

test('the person page shows the rule; the note only to staff and that team’s leaders', async () => {
  reset();
  await rule('tom', 'vic', ID.team, { weeks: [1, 3], note: 'Back in the spring' });
  const asTom = (await api('tom', 'GET', `/people/${ID.vic}`)).data.teams.find((t) => t.id === ID.team);
  assert.equal(asTom.rule.summary, '1st and 3rd Sundays only');
  assert.equal(asTom.rule.note, 'Back in the spring');
  assert.equal(asTom.rule.updated_by_name, 'Tom');
  assert.equal(asTom.can_set_rule, true);
  const asLee = (await api('lee', 'GET', `/people/${ID.vic}`)).data.teams.find((t) => t.id === ID.team);
  assert.equal(asLee.rule, null); // a leader of another team gets no rule at all
  assert.equal(asLee.can_set_rule, false);
  assert.equal((await api('staff', 'GET', `/people/${ID.vic}`)).data.teams.find((t) => t.id === ID.team).rule.note, 'Back in the spring');
  // The person sees their own, note included, with the team's setting.
  const mine = (await api('vic', 'GET', '/my/schedule')).data.teams.find((t) => t.id === ID.team);
  assert.equal(mine.rule.note, 'Back in the spring');
  assert.equal(mine.members_set_rules, true);
  assert.deepEqual(mine.service_types.map((t) => t.name), ['Sunday 9:00 AM', 'Sunday 11:00 AM']);
});

// ---------------------------------------------------------------- the rule itself
test('3rd Sundays only, including a month with five Sundays', () => {
  reset();
  db.prepare("INSERT INTO serving_rules (person_id, team_id, weeks) VALUES (?, ?, '3')").run(ID.sarah, ID.team);
  const out = (key) => outsideRule(db, ID.sarah, ID.team, db.prepare('SELECT * FROM services WHERE id = ?').get(ID[key]));
  assert.deepEqual(['mar1', 'mar8', 'mar15', 'mar22', 'mar29', 'apr5', 'apr12'].map((k) => out(k) === null), [false, false, true, false, false, false, false]);
  assert.equal(out('mar8'), '3rd Sundays only');
  db.prepare("UPDATE serving_rules SET weeks = '5'").run(); // the 5th Sunday only exists in some months
  assert.deepEqual(['mar22', 'mar29', 'apr5'].map((k) => out(k) === null), [false, true, false]);
  db.prepare("UPDATE serving_rules SET weeks = '1,3'").run();
  assert.deepEqual(['mar1', 'mar15', 'apr5', 'mar8'].map((k) => out(k) === null), [true, true, true, false]);
});

test('every other week from a date, across a month boundary', () => {
  reset();
  db.prepare("INSERT INTO serving_rules (person_id, team_id, every_other_from) VALUES (?, ?, '2026-03-01')").run(ID.sarah, ID.team);
  const out = (key) => outsideRule(db, ID.sarah, ID.team, db.prepare('SELECT * FROM services WHERE id = ?').get(ID[key]));
  assert.deepEqual(['mar1', 'mar8', 'mar15', 'mar22', 'mar29', 'apr5', 'apr12'].map((k) => out(k) === null), [true, false, true, false, true, false, true]);
});

test('at most N a month counts only this team, leaves out declined and this service, and counts days', () => {
  reset();
  db.prepare("INSERT INTO serving_rules (person_id, team_id, max_per_month) VALUES (?, ?, 2)").run(ID.sarah, ID.team);
  const out = (key) => outsideRule(db, ID.sarah, ID.team, db.prepare('SELECT * FROM services WHERE id = ?').get(ID[key]));
  const give = (svc, pos, status = 'pending') => Number(db.prepare('INSERT INTO assignments (service_id, position_id, person_id, status) VALUES (?, ?, ?, ?)').run(ID[svc], pos, ID.sarah, status).lastInsertRowid);
  assert.equal(out('mar15'), null);
  give('mar1', ID.pos); // a draft counts
  const second = give('mar8', ID.pos);
  assert.equal(out('mar15'), 'at most 2 a month'); // a third day
  assert.equal(out('mar8'), null); // this service is left out of its own count
  assert.equal(out('apr5'), null); // another month starts fresh
  db.prepare("UPDATE assignments SET status = 'declined' WHERE id = ?").run(second);
  assert.equal(out('mar15'), null); // declined days drop out
  give('mar22', ID.gpos); // another team's service day doesn't count
  assert.equal(out('mar15'), null);
  give('mar15late', ID.pos); // a second service the same day is still one day
  assert.equal(out('mar15'), null);
  assert.equal(out('mar29'), 'at most 2 a month'); // mar1 and mar15 are her two days
});

test('only these services: other types are outside, one-time services with no type are ignored', () => {
  reset();
  db.prepare("INSERT INTO serving_rules (person_id, team_id) VALUES (?, ?)").run(ID.sarah, ID.team);
  db.prepare('INSERT INTO serving_rule_services (person_id, team_id, service_type_id) VALUES (?, ?, ?)').run(ID.sarah, ID.team, ID.nine);
  const out = (key) => outsideRule(db, ID.sarah, ID.team, db.prepare('SELECT * FROM services WHERE id = ?').get(ID[key]));
  assert.equal(out('mar15'), null);
  assert.equal(out('mar15late'), 'Sunday 9:00 AM only');
  assert.equal(out('special'), null);
  // Rules combine: 3rd Sundays AND the 9:00.
  db.prepare("UPDATE serving_rules SET weeks = '3'").run();
  assert.equal(out('mar15'), null);
  assert.notEqual(out('mar15late'), null);
  assert.notEqual(out('mar8'), null);
  assert.equal(out('mar8'), '3rd Sundays only · Sunday 9:00 AM only');
});

test('someone with no rule, or a note only, is never outside', () => {
  reset();
  const s = db.prepare('SELECT * FROM services WHERE id = ?').get(ID.mar8);
  assert.equal(outsideRule(db, ID.sarah, ID.team, s), null);
  db.prepare("INSERT INTO serving_rules (person_id, team_id, note) VALUES (?, ?, 'Back in the spring')").run(ID.sarah, ID.team);
  assert.equal(outsideRule(db, ID.sarah, ID.team, s), null);
});

// ---------------------------------------------------------------- scheduling
test('suggestions show people outside their rule last, with the reason', async () => {
  reset();
  await rule('tom', 'sarah', ID.team, third);
  // Vic has served more lately, so fair share alone would put Sarah first.
  db.prepare("INSERT INTO assignments (service_id, position_id, person_id, status) VALUES (?, ?, ?, 'accepted')").run(ID.mar1, ID.pos, ID.vic);
  const names = (list) => list.filter((c) => c.eligible).map((c) => c.first_name);
  const outside = (await api('tom', 'GET', `/services/${ID.mar8}/candidates?position_id=${ID.pos}`)).data;
  assert.equal(names(outside).at(-1), 'Sarah'); // after Vic, Tom and Dupe, who have no rule
  assert.ok(names(outside).indexOf('Vic') < names(outside).indexOf('Sarah'));
  const sarah = outside.find((c) => c.first_name === 'Sarah');
  assert.equal(sarah.outside_rule, true);
  assert.equal(sarah.rule_summary, '3rd Sundays only');
  assert.ok(sarah.conflicts.some((c) => c.level === 'rule' && c.text === 'Outside Sarah’s Worship rule: 3rd Sundays only'));
  assert.equal(outside.find((c) => c.first_name === 'Vic').outside_rule, false);
  // On her Sunday she is inside the rule and goes first again.
  const inside = (await api('tom', 'GET', `/services/${ID.mar15}/candidates?position_id=${ID.pos}`)).data;
  assert.equal(inside.find((c) => c.first_name === 'Sarah').outside_rule, false);
  assert.ok(names(inside).indexOf('Sarah') < names(inside).indexOf('Vic')); // fair share puts her ahead of Vic again
});

test('autofill leaves out people outside their rule, and says the spot is still open', async () => {
  reset();
  await rule('tom', 'sarah', ID.team, third);
  // Only Sarah is free: everyone else on the team is away.
  for (const k of ['vic', 'dup', 'tom', 'lux']) db.prepare("INSERT INTO blockouts (person_id, start_date, end_date) VALUES (?, '2026-03-08', '2026-03-08')").run(ID[k]);
  const res = await api('tom', 'POST', `/services/${ID.mar8}/autofill`, { team_id: ID.team });
  assert.equal(res.status, 200);
  assert.deepEqual(res.data.added, []);
  assert.equal(res.data.open, 1);
  // The same people on her Sunday: she is filled in.
  const ok = await api('tom', 'POST', `/services/${ID.mar15}/autofill`, { team_id: ID.team });
  assert.deepEqual(ok.data.added.map((a) => a.person), ['Sarah Test']);
  // The month autofill follows the rule too: only the 3rd Sunday gets her.
  db.exec('DELETE FROM assignments; DELETE FROM blockouts');
  const month = await api('tom', 'POST', '/schedule/autofill', { team_id: ID.team, service_ids: [ID.mar1, ID.mar8, ID.mar15, ID.mar22, ID.mar29] });
  const sarahs = db.prepare('SELECT s.starts_at FROM assignments a JOIN services s ON s.id = a.service_id WHERE a.person_id = ?').all(ID.sarah);
  assert.ok(month.data.added.length >= 3);
  assert.ok(sarahs.every((x) => x.starts_at.startsWith('2026-03-15'))); // never the 1st, 2nd, 4th or 5th
});

test('scheduling by hand outside the rule needs a confirmation, and the spot keeps the tag', async () => {
  reset();
  await rule('tom', 'sarah', ID.team, third);
  const body = { position_id: ID.pos, person_id: ID.sarah };
  const warn = await api('tom', 'POST', `/services/${ID.mar8}/assignments`, body);
  assert.equal(warn.status, 409);
  assert.equal(warn.data.outside_rule, true);
  assert.equal(warn.data.error, 'Outside Sarah’s Worship rule: 3rd Sundays only');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM assignments').get().n, 0);
  const sure = await api('tom', 'POST', `/services/${ID.mar8}/assignments`, { ...body, allow_outside_rule: true });
  assert.equal(sure.status, 201);
  assert.equal(db.prepare('SELECT outside_rule FROM assignments WHERE id = ?').get(sure.data.id).outside_rule, 1);
  // Inside the rule: no warning, no tag.
  const fine = await api('tom', 'POST', `/services/${ID.mar15}/assignments`, body);
  assert.equal(fine.status, 201);
  assert.equal(db.prepare('SELECT outside_rule FROM assignments WHERE id = ?').get(fine.data.id).outside_rule, 0);
  // The tag shows on the service page and the month grid, for the leaders who schedule the team.
  const page = (await api('tom', 'GET', `/services/${ID.mar8}`)).data;
  assert.equal(page.positions.find((p) => p.id === ID.pos).assignments[0].outside_rule, 1);
  const grid = (await api('tom', 'GET', `/schedule?month=2026-03&team_id=${ID.team}`)).data;
  assert.equal(grid.cells[`${ID.mar8}:${ID.pos}`].assignments[0].outside_rule, 1);
  assert.equal(grid.members.find((m) => m.id === ID.sarah).rule_summary, '3rd Sundays only');
  // A volunteer looking at who is serving never sees the tag.
  db.prepare("UPDATE assignments SET sent_at = datetime('now')").run();
  const asVol = (await api('vic', 'GET', `/services/${ID.mar8}`)).data;
  assert.equal(asVol.positions.find((p) => p.id === ID.pos).assignments[0].outside_rule, undefined);
  // Someone who may not schedule the team can't override.
  assert.equal((await api('lee', 'POST', `/services/${ID.mar8}/assignments`, { ...body, allow_outside_rule: true })).status, 403);
});

test('a person who is away still needs the stronger confirmation first', async () => {
  reset();
  await rule('tom', 'sarah', ID.team, third);
  db.prepare("INSERT INTO blockouts (person_id, start_date, end_date) VALUES (?, '2026-03-08', '2026-03-08')").run(ID.sarah);
  const res = await api('tom', 'POST', `/services/${ID.mar8}/assignments`, { position_id: ID.pos, person_id: ID.sarah, allow_outside_rule: true });
  assert.equal(res.status, 409);
  assert.equal(res.data.outside_rule, undefined);
  db.exec('DELETE FROM blockouts');
});

test('the request says it is outside the usual rule, so the volunteer can decline easily', async () => {
  reset();
  await rule('tom', 'sarah', ID.team, third);
  const out = await api('tom', 'POST', `/services/${ID.far2nd}/assignments`, { position_id: ID.pos, person_id: ID.sarah, allow_outside_rule: true });
  const inside = await api('tom', 'POST', `/services/${ID.far3rd}/assignments`, { position_id: ID.pos, person_id: ID.sarah });
  assert.equal(out.status, 201);
  db.exec('DELETE FROM notifications');
  notifyScheduled(db, [out.data.id]);
  const note = db.prepare('SELECT title, body FROM notifications WHERE user_id = ?').get(ID.u_sarah);
  assert.match(note.body, /This is outside your usual serving rule for Worship: 3rd Sundays only\./);
  db.exec('DELETE FROM notifications');
  notifyScheduled(db, [inside.data.id]);
  assert.doesNotMatch(db.prepare('SELECT body FROM notifications WHERE user_id = ?').get(ID.u_sarah).body, /usual serving rule/);
  // The member app card and the email reply page say it too.
  db.prepare("UPDATE assignments SET sent_at = datetime('now')").run();
  const mine = (await api('sarah', 'GET', '/my/schedule')).data.assignments;
  assert.equal(mine.find((a) => a.id === out.data.id).outside_rule_text, 'This is outside your usual serving rule for Worship: 3rd Sundays only.');
  assert.equal(mine.find((a) => a.id === inside.data.id).outside_rule_text, null);
  const { assignmentSig } = await import('../server/notify.js');
  const view = await fetch(`${base}/api/public/assignments/${out.data.id}/${assignmentSig(db, out.data.id, ID.sarah)}`).then((r) => r.json());
  assert.match(view.outside_rule_text, /outside your usual serving rule for Worship/);
});

// ---------------------------------------------------------------- merging and cleanup
test('merging two people moves a rule the kept person doesn’t have, and the kept rule wins otherwise', async () => {
  reset();
  await rule('tom', 'dup', ID.team, { weeks: [2], service_type_ids: [ID.nine], note: 'from the duplicate' });
  await rule('lee', 'dup', ID.greet, { weeks: [4] }); // dup isn't on Greeters
  db.prepare('INSERT INTO team_members (team_id, person_id, position_id) VALUES (?, ?, ?)').run(ID.greet, ID.dup, ID.gpos);
  await rule('lee', 'dup', ID.greet, { weeks: [4] });
  await rule('lee', 'sarah', ID.greet, { weeks: [1] }); // the kept person already has one here
  const res = await api('admin', 'POST', `/people/${ID.sarah}/merge`, { duplicate_id: ID.dup });
  assert.equal(res.status, 200);
  const moved = db.prepare('SELECT weeks, note FROM serving_rules WHERE person_id = ? AND team_id = ?').get(ID.sarah, ID.team);
  assert.equal(moved.weeks, '2');
  assert.equal(moved.note, 'from the duplicate');
  assert.deepEqual(db.prepare('SELECT service_type_id FROM serving_rule_services WHERE person_id = ? AND team_id = ?').all(ID.sarah, ID.team).map((r) => r.service_type_id), [ID.nine]);
  assert.equal(db.prepare('SELECT weeks FROM serving_rules WHERE person_id = ? AND team_id = ?').get(ID.sarah, ID.greet).weeks, '1');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM serving_rules WHERE person_id = ?').get(ID.dup).n, 0);
});

test('deleting a team or a service type removes the rules that depend on it', () => {
  reset();
  db.prepare("INSERT INTO serving_rules (person_id, team_id) VALUES (?, ?)").run(ID.vic, ID.team);
  db.prepare('INSERT INTO serving_rule_services (person_id, team_id, service_type_id) VALUES (?, ?, ?)').run(ID.vic, ID.team, ID.eleven);
  db.prepare('DELETE FROM service_types WHERE id = ?').run(ID.eleven);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM serving_rule_services').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM serving_rules').get().n, 1);
  db.prepare("INSERT INTO teams (id, name) VALUES (900, 'Temp')").run();
  db.prepare("INSERT INTO serving_rules (person_id, team_id) VALUES (?, 900)").run(ID.vic);
  db.prepare('DELETE FROM teams WHERE id = 900').run();
  assert.equal(db.prepare('SELECT COUNT(*) n FROM serving_rules WHERE team_id = 900').get().n, 0);
});

// ---------------------------------------------------------------- security review fixes
test('reach is checked before anything about the person or team is revealed', async () => {
  reset();
  // South-only staff, a North person who is not on the team: forbidden, with no first name in the answer.
  db.prepare("INSERT INTO users (email, role, campus_ids) VALUES ('s2@mb.org', 'staff', '[2]')").run();
  const r1 = await rule('southstaff', 'nora', ID.team, third);
  assert.equal(r1.status, 403);
  assert.doesNotMatch(JSON.stringify(r1.data), /Nora/);
  assert.equal((await rule('southstaff', 'nora', 99999, third)).status, 403); // not found reads the same
  // A North-only leader of Worship can't reach a South person.
  const nid = Number(db.prepare("INSERT INTO people (first_name, last_name, campus_id) VALUES ('Nick', 'North', 1)").run().lastInsertRowid);
  db.prepare('INSERT INTO team_members (team_id, person_id, position_id, is_leader) VALUES (?, ?, ?, 1)').run(ID.team, nid, ID.pos);
  const uid = Number(db.prepare("INSERT INTO users (email, role, campus_ids, person_id) VALUES ('nick@mb.org', 'leader', '[1]', ?)").run(nid).lastInsertRowid);
  startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies.nick = v.split(';')[0]; } }, uid);
  const r2 = await rule('nick', 'lux', ID.team, third);
  assert.equal(r2.status, 403);
  assert.doesNotMatch(JSON.stringify(r2.data), /Lux/);
  // A volunteer asking about a team they aren't on isn't told the team's name.
  db.prepare("INSERT INTO teams (id, name, campus_id) VALUES (901, 'Secret South Team', 2)").run();
  const r3 = await rule('sarah', 'sarah', 901, third);
  assert.equal(r3.status, 400);
  assert.doesNotMatch(JSON.stringify(r3.data), /Secret/);
  assert.match(r3.data.error, /You’re not on that team/);
});

test('GET /schedule?team_id= is limited to the team’s campus, and a missing team is 404', async () => {
  reset();
  assert.equal((await api('southstaff', 'GET', `/schedule?month=2026-03&team_id=${ID.team}`)).status, 403);
  assert.equal((await api('staff', 'GET', '/schedule?month=2026-03&team_id=99999')).status, 404);
  await rule('tom', 'vic', ID.team, { weeks: [1], note: 'Back in the spring' });
  const ok = await api('staff', 'GET', `/schedule?month=2026-03&team_id=${ID.team}`);
  assert.equal(ok.status, 200);
  assert.equal(ok.data.members.find((m) => m.id === ID.vic).rule_note, 'Back in the spring');
});

test('the person page sends a rule only to those who see the team in full', async () => {
  reset();
  await rule('tom', 'vic', ID.team, { weeks: [1], note: 'Back in the spring' });
  const asLee = (await api('lee', 'GET', `/people/${ID.vic}`)).data.teams.find((t) => t.id === ID.team);
  assert.equal(asLee.rule, null); // Lee leads Greeters, not Worship
  // South-only staff see a South person on a North team without the note.
  const sid = Number(db.prepare("INSERT INTO people (first_name, last_name, campus_id) VALUES ('Sue', 'South', 2)").run().lastInsertRowid);
  db.prepare('INSERT INTO team_members (team_id, person_id, position_id) VALUES (?, ?, ?)').run(ID.team, sid, ID.pos);
  db.prepare("INSERT INTO serving_rules (person_id, team_id, weeks, note) VALUES (?, ?, '2', 'private')").run(sid, ID.team);
  const asSouth = (await api('southstaff', 'GET', `/people/${sid}`)).data.teams.find((t) => t.id === ID.team);
  assert.equal(asSouth.rule?.note, undefined);
  // The person sees their own, note included.
  assert.equal((await api('vic', 'GET', '/my/schedule')).data.teams.find((t) => t.id === ID.team).rule.note, 'Back in the spring');
});

test('audit lines say what a rule was and whether the note changed; merge counts rules', async () => {
  reset();
  await rule('tom', 'vic', ID.team, { weeks: [1], note: 'a' });
  await rule('tom', 'vic', ID.team, { weeks: [3], note: 'a' });
  const rows = db.prepare("SELECT detail FROM audit_log WHERE action = 'serving_rule.set' ORDER BY id").all().map((r) => JSON.parse(r.detail));
  assert.equal(rows[0].was, null);
  assert.equal(rows[0].note_changed, true);
  assert.equal(rows[1].was, '1st Sundays only');
  assert.equal(rows[1].note_changed, false);
  const d2 = Number(db.prepare("INSERT INTO people (first_name, last_name, campus_id) VALUES ('Dee', 'Two', 1)").run().lastInsertRowid);
  db.prepare('INSERT INTO team_members (team_id, person_id, position_id) VALUES (?, ?, ?)').run(ID.team, d2, ID.pos);
  db.prepare("INSERT INTO serving_rules (person_id, team_id, weeks) VALUES (?, ?, '2')").run(d2, ID.team);
  await api('admin', 'POST', `/people/${ID.vic}/merge`, { duplicate_id: d2 });
  assert.match(db.prepare("SELECT detail FROM audit_log WHERE action = 'person.merge' ORDER BY id DESC").get().detail, /rules_moved: 0, rules_dropped: 1/);
});

test('members_set_rules is on only for true or 1', async () => {
  reset();
  for (const [value, want] of [[true, 1], [false, 0], ['false', 0], ['no', 0], [1, 1], [0, 0], ['1', 0]]) {
    await api('tom', 'PATCH', `/teams/${ID.team}`, { members_set_rules: value });
    assert.equal(db.prepare('SELECT members_set_rules v FROM teams WHERE id = ?').get(ID.team).v, want, String(value));
  }
});

// ---------------------------------------------------------------- leaving a team ends the rule
const ruleRows = (who, team) => db.prepare('SELECT COUNT(*) n FROM serving_rules WHERE person_id = ? AND team_id = ?').get(ID[who], team).n;
const addMember = (team, who, pos) => db.prepare('INSERT OR IGNORE INTO team_members (team_id, person_id, position_id) VALUES (?, ?, ?)').run(team, ID[who], pos);

test('removing someone from a team deletes their rule for that team only, and re-adding starts fresh', async () => {
  reset();
  addMember(ID.greet, 'vic', ID.gpos);
  await rule('tom', 'vic', ID.team, { weeks: [1, 3], service_type_ids: [ID.nine] });
  await rule('lee', 'vic', ID.greet, { weeks: [2] });
  const res = await api('tom', 'DELETE', `/teams/${ID.team}/members/${ID.vic}`);
  assert.equal(res.status, 200);
  assert.equal(ruleRows('vic', ID.team), 0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM serving_rule_services WHERE person_id = ? AND team_id = ?').get(ID.vic, ID.team).n, 0);
  assert.equal(ruleRows('vic', ID.greet), 1, 'their rule on another team stays');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM team_members WHERE person_id = ? AND team_id = ?').get(ID.vic, ID.team).n, 0);
  const line = db.prepare("SELECT detail FROM audit_log WHERE action = 'serving_rule.clear'").all().map((a) => a.detail).join();
  assert.match(line, /left_team/);
  // back on the team: no rule
  const back = await api('tom', 'PUT', `/teams/${ID.team}/members/${ID.vic}`, { position_ids: [ID.pos] });
  assert.equal(back.status, 200);
  assert.equal(ruleRows('vic', ID.team), 0);
  assert.equal((await api('tom', 'GET', `/people/${ID.vic}`)).status, 200);
});

test('changing someone’s positions on a team keeps their rule; leaving does not touch scheduled assignments', async () => {
  reset();
  await rule('tom', 'vic', ID.team, { weeks: [3] });
  const put = await api('tom', 'PUT', `/teams/${ID.team}/members/${ID.vic}`, { position_ids: [ID.pos] });
  assert.equal(put.status, 200);
  assert.equal(ruleRows('vic', ID.team), 1);
  db.prepare("INSERT INTO assignments (service_id, position_id, person_id, status) VALUES (?, ?, ?, 'accepted')").run(ID.mar15, ID.pos, ID.vic);
  assert.equal((await api('tom', 'DELETE', `/teams/${ID.team}/members/${ID.vic}`)).status, 200);
  assert.equal(ruleRows('vic', ID.team), 0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM assignments WHERE person_id = ?').get(ID.vic).n, 1);
});

test('removing a member without a rule still works, and removal guards are unchanged', async () => {
  reset();
  addMember(ID.team, 'vic', ID.pos);
  await rule('tom', 'vic', ID.team, { weeks: [3] });
  // a leader of another team, a volunteer, and no sign-in can't remove them, and the rule survives
  assert.equal((await api('lee', 'DELETE', `/teams/${ID.team}/members/${ID.vic}`)).status, 403);
  assert.equal((await api('vic', 'DELETE', `/teams/${ID.team}/members/${ID.vic}`)).status, 403);
  assert.equal((await api('nobody', 'DELETE', `/teams/${ID.team}/members/${ID.vic}`)).status, 401);
  assert.equal((await api('tom', 'DELETE', `/teams/${ID.team}/members/${ID.vic}`, undefined, { 'x-mb': '' })).status, 403); // no x-mb
  assert.equal(ruleRows('vic', ID.team), 1);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM team_members WHERE person_id = ? AND team_id = ?').get(ID.vic, ID.team).n, 1);
  assert.equal((await api('tom', 'DELETE', `/teams/${ID.team}/members/${ID.nora}`)).status, 200); // not a member, no rule
});

test('merging people (the only way a person is removed) leaves no rules behind for the duplicate', async () => {
  reset();
  db.prepare("INSERT INTO people (id, first_name, last_name, email) VALUES (901, 'Gone', 'Dup', 'gone@example.org')").run();
  db.prepare('INSERT INTO team_members (team_id, person_id, position_id) VALUES (?, 901, ?)').run(ID.team, ID.pos);
  db.prepare('INSERT INTO serving_rules (person_id, team_id, weeks) VALUES (901, ?, ?)').run(ID.team, '2');
  db.prepare('INSERT INTO serving_rules (person_id, team_id, weeks) VALUES (901, ?, ?)').run(ID.greet, '4');
  assert.equal((await api('admin', 'POST', `/people/${ID.nora}/merge`, { duplicate_id: 901 })).status, 200);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM serving_rules WHERE person_id = 901').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM serving_rule_services WHERE person_id = 901').get().n, 0);
});

test('deleting a person row removes their rules (cascade)', () => {
  reset();
  db.prepare("INSERT INTO people (id, first_name, last_name) VALUES (902, 'Temp', 'Person')").run();
  db.prepare('INSERT INTO serving_rules (person_id, team_id) VALUES (902, ?)').run(ID.team);
  db.prepare('INSERT INTO serving_rule_services (person_id, team_id, service_type_id) VALUES (902, ?, ?)').run(ID.team, ID.nine);
  db.prepare('DELETE FROM people WHERE id = 902').run();
  assert.equal(db.prepare('SELECT COUNT(*) n FROM serving_rules WHERE person_id = 902').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM serving_rule_services WHERE person_id = 902').get().n, 0);
});

test('deleting a position ends the rule only for people it was the last place of', async () => {
  reset();
  const second = Number(db.prepare('INSERT INTO positions (team_id, name) VALUES (?, ?)').run(ID.team, 'Keys').lastInsertRowid);
  addMember(ID.team, 'vic', ID.pos); // only on Vocals
  addMember(ID.team, 'nora', ID.pos); addMember(ID.team, 'nora', second); // also on Keys
  await rule('tom', 'vic', ID.team, { weeks: [1] });
  await rule('tom', 'nora', ID.team, { weeks: [2] });
  assert.equal((await api('tom', 'DELETE', `/positions/${ID.pos}`)).status, 200);
  assert.equal(ruleRows('vic', ID.team), 0);
  assert.equal(ruleRows('nora', ID.team), 1);
  assert.match(db.prepare("SELECT detail FROM audit_log WHERE action = 'serving_rule.clear'").all().map((a) => a.detail).join(), /left_team/);
});
