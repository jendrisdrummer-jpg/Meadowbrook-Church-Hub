// The small groups team switch (users.life_groups) and the church's own name for small groups.
// A volunteer with the switch runs groups at their campuses (create, edit, archive, leaders, roster
// with phone and email) and nothing else. Own database; nothing depends on today's date.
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
const P = {}; // people by key
const U = {}; // account ids by key

before(async () => {
  db = openDb(':memory:');
  upDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-lifegroups-'));
  server = createApp({ db, uploadDir: upDir }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  db.exec(`INSERT INTO campuses (id, name, short_name, timezone) VALUES (1, 'Meadowbrook North', 'North', 'America/Chicago'), (2, 'Meadowbrook South', 'South', 'America/Chicago');`);
  const person = (key, first, campus, role = 'adult') => {
    P[key] = Number(db.prepare('INSERT INTO people (first_name, last_name, email, phone, campus_id, household_role, allergies, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(first, 'Test', `${key}@mb.org`, `555-${key.length}000`, campus, role, 'Peanuts', 'Private note').lastInsertRowid);
  };
  person('admin', 'Ada', 1); person('cadmin', 'Cal', 1); person('team', 'Tess', 1); person('teamnone', 'Nell', 1); person('teamboth', 'Bo', 1);
  person('vol', 'Vic', 1); person('tv1', 'Tom', 1); person('tv2', 'Tia', 2); person('tv3', 'Ted', 1);
  person('mem', 'Mia', 1); person('mem2', 'Max', 1); person('lead', 'Lee', 1); person('far', 'Faye', 2); person('kid', 'Kit', 1, 'child');
  const account = (key, role, campuses, flag = 0, linked = true) => {
    const id = Number(db.prepare('INSERT INTO users (email, role, campus_ids, life_groups, person_id) VALUES (?, ?, ?, ?, ?)').run(`${key}@mb.org`, role, campuses, flag, linked ? P[key] : null).lastInsertRowid);
    U[key] = id;
    startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies[key] = v.split(';')[0]; } }, id);
  };
  account('admin', 'admin', null); account('cadmin', 'admin', '[1]');
  account('team', 'volunteer', '[1]', 1);          // the switch, North only
  account('teamnone', 'volunteer', null, 1);       // the switch with no campus list (fails closed on 2 campuses)
  account('teamboth', 'volunteer', '[1,2]', 1);    // the switch at both campuses
  account('vol', 'volunteer', null);
  account('tv1', 'volunteer', null); account('tv2', 'volunteer', null); account('tv3', 'volunteer', null);
  account('lead', 'volunteer', null);
});
after(() => { server.close(); fs.rmSync(upDir, { recursive: true, force: true }); });

async function api(who, method, url, body) {
  const res = await fetch(base + '/api' + url, { method, headers: { 'content-type': 'application/json', 'x-mb': '1', ...(who ? { cookie: cookies[who] } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text() };
}
const audits = (action) => db.prepare('SELECT user_id, detail FROM audit_log WHERE action = ?').all(action).map((r) => ({ ...r, detail: JSON.parse(r.detail) }));

test('migration 44: users.life_groups exists and is off for everyone at first', () => {
  assert.ok(SCHEMA_VERSION >= 44);
  assert.equal(db.prepare("SELECT life_groups FROM users WHERE email = 'vol@mb.org'").get().life_groups, 0);
  assert.equal(db.prepare("SELECT life_groups FROM users WHERE email = 'team@mb.org'").get().life_groups, 1);
});

test('a volunteer with the switch runs groups: create, leader, members, archive, and sees phone and email', async () => {
  assert.equal((await api('team', 'GET', '/me')).data.lifeGroups, true);
  assert.equal((await api('team', 'GET', '/me')).data.role, 'volunteer');
  const empty = await api('team', 'GET', '/groups');
  assert.equal(empty.status, 200);
  assert.equal(empty.data.can_create, true);

  const made = await api('team', 'POST', '/groups', { name: 'Tuesday life group', description: 'Romans', campus_id: 1 });
  assert.equal(made.status, 201);
  const gid = made.data.id;
  assert.equal(made.data.chat_id, null, 'the chat is private to members, so the team isn’t pointed at it');
  assert.equal((await api('team', 'PATCH', `/groups/${gid}`, { name: 'Tuesday night' })).data.name, 'Tuesday night');

  // Find people (names and photos only), add a member and a leader, change leadership.
  const found = await api('team', 'GET', `/groups/${gid}/candidates?q=mi`);
  assert.deepEqual(found.data.map((p) => p.id), [P.mem]);
  assert.deepEqual(Object.keys(found.data[0]).sort(), ['first_name', 'id', 'last_name', 'nickname', 'photo']);
  assert.ok(!(await api('team', 'GET', `/groups/${gid}/candidates?q=ki`)).data.length, 'children aren’t offered');
  assert.equal((await api('team', 'PUT', `/groups/${gid}/members/${P.mem}`, {})).status, 200);
  assert.equal((await api('team', 'PUT', `/groups/${gid}/members/${P.lead}`, { is_leader: true })).status, 200);
  assert.equal((await api('team', 'PUT', `/groups/${gid}/members/${P.kid}`, {})).status, 400, 'adults only');
  assert.equal((await api('team', 'PUT', `/groups/${gid}/members/${P.far}`, {})).status, 404, 'a person at another campus is out of reach');

  // Contact details are visible; health data and notes never are.
  const view = await api('team', 'GET', `/groups/${gid}`);
  assert.equal(view.status, 200);
  assert.equal(view.data.can_manage, true);
  assert.equal(view.data.can_contact, true);
  assert.ok(view.data.roster.length === 2 && view.data.roster.every((m) => m.email && m.phone), 'the team sees phone and email');
  const seen = JSON.stringify(view.data);
  for (const secret of ['Peanuts', 'Private note', 'allergies', 'medical', 'birthdate']) assert.ok(!seen.includes(secret), `roster leaks ${secret}`);

  // Step the leader down, remove a member, archive and bring it back.
  assert.equal((await api('team', 'PUT', `/groups/${gid}/members/${P.lead}`, { is_leader: false })).status, 200);
  assert.equal((await api('team', 'DELETE', `/groups/${gid}/members/${P.mem}`)).status, 200);
  assert.equal((await api('team', 'DELETE', `/groups/${gid}/members/${P.lead}`)).status, 200);
  assert.equal((await api('team', 'GET', `/groups/${gid}`)).data.roster.length, 0);
  assert.equal((await api('team', 'PATCH', `/groups/${gid}`, { archived: true })).status, 200);
  assert.equal((await api('team', 'GET', '/groups')).data.groups.length, 0, 'archived groups leave the list');
  assert.equal((await api('team', 'GET', '/groups?archived=1')).data.groups.length, 1);
  assert.equal((await api('team', 'PATCH', `/groups/${gid}`, { archived: false })).status, 200);
  const acts = db.prepare("SELECT action FROM audit_log WHERE action LIKE 'group.%' AND user_id = ?").all(U.team).map((a) => a.action);
  for (const a of ['group.create', 'group.member_add', 'group.leader_add', 'group.leader_remove', 'group.member_remove', 'group.archive', 'group.unarchive']) assert.ok(acts.includes(a), `${a} audited`);
  // Staff don't audit looking at contact details today, so viewing isn't audited here either.
  assert.equal(db.prepare("SELECT COUNT(*) n FROM audit_log WHERE action LIKE '%view%' OR action LIKE '%contact%'").get().n, 0);
});

test('without the switch a volunteer is refused', async () => {
  const gid = (await api('admin', 'POST', '/groups', { name: 'Elders', campus_id: 1 })).data.id;
  assert.equal((await api('vol', 'POST', '/groups', { name: 'Nope', campus_id: 1 })).status, 403);
  assert.equal((await api('vol', 'PATCH', `/groups/${gid}`, { name: 'Hijack' })).status, 403);
  assert.equal((await api('vol', 'GET', `/groups/${gid}`)).status, 403);
  assert.equal((await api('vol', 'GET', `/groups/${gid}/candidates?q=mi`)).status, 403);
  assert.equal((await api('vol', 'PUT', `/groups/${gid}/members/${P.mem}`, {})).status, 403);
  assert.equal((await api('vol', 'DELETE', `/groups/${gid}/members/${P.mem}`)).status, 403);
  const list = await api('vol', 'GET', '/groups');
  assert.equal(list.data.can_create, false);
  assert.deepEqual(list.data.groups, []);
  assert.equal((await api(null, 'POST', '/groups', { name: 'Nope' })).status, 401);
  // A group's own leader keeps exactly what they had: no contact details, no leaders.
  await api('admin', 'PUT', `/groups/${gid}/members/${P.lead}`, { is_leader: true });
  const led = await api('lead', 'GET', `/groups/${gid}`);
  assert.equal(led.data.can_staff, false);
  assert.ok(led.data.roster.every((m) => !('email' in m) && !('phone' in m)));
});

test('a team volunteer limited to one campus cannot touch another campus’s groups, or church-wide ones', async () => {
  const south = (await api('admin', 'POST', '/groups', { name: 'South group', campus_id: 2 })).data.id;
  const wide = (await api('admin', 'POST', '/groups', { name: 'Church-wide group' })).data.id;
  assert.equal((await api('team', 'GET', `/groups/${south}`)).status, 403);
  assert.equal((await api('team', 'PATCH', `/groups/${south}`, { name: 'Hijack' })).status, 403);
  assert.equal((await api('team', 'PUT', `/groups/${south}/members/${P.mem}`, {})).status, 403);
  assert.equal((await api('team', 'GET', `/groups/${south}/candidates?q=mi`)).status, 403);
  assert.equal((await api('team', 'POST', '/groups', { name: 'Not here', campus_id: 2 })).status, 403);
  assert.equal((await api('team', 'POST', '/groups', { name: 'Church-wide' })).status, 403, 'a campus-limited account can’t make church-wide groups');
  const mine = await api('team', 'POST', '/groups', { name: 'North group', campus_id: 1 });
  assert.equal((await api('team', 'PATCH', `/groups/${mine.data.id}`, { campus_id: 2 })).status, 403, 'and can’t move one out of its campuses');
  assert.equal((await api('team', 'PATCH', `/groups/${mine.data.id}`, { campus_id: null })).status, 403);
  assert.equal((await api('team', 'GET', `/groups/${wide}`)).status, 403, 'church-wide groups are for accounts with no campus limit');
  assert.equal((await api('team', 'PATCH', `/groups/${wide}`, { name: 'Hijack' })).status, 403);
  const names = (await api('team', 'GET', '/groups')).data.groups.map((g) => g.name);
  assert.ok(names.includes('North group') && !names.includes('South group') && !names.includes('Church-wide group'));
  // Both campuses on the account: both are reachable.
  assert.equal((await api('teamboth', 'GET', `/groups/${south}`)).status, 200);
  assert.equal((await api('teamboth', 'PATCH', `/groups/${south}`, { name: 'South life group' })).status, 200);
  assert.equal((await api('teamboth', 'GET', `/groups/${wide}`)).status, 403);
});

test('the switch fails closed with no campus list on a church with more than one campus', async () => {
  const list = await api('teamnone', 'GET', '/groups');
  assert.equal(list.data.can_create, false);
  assert.equal((await api('teamnone', 'POST', '/groups', { name: 'Everywhere', campus_id: 1 })).status, 403);
  const gid = Number(db.prepare("SELECT id FROM groups WHERE name = 'Elders'").get().id);
  assert.equal((await api('teamnone', 'GET', `/groups/${gid}`)).status, 403);
});

test('the switch grants nothing else', async () => {
  for (const url of [`/people/${P.mem}`, '/people', '/studies', '/studies/materials', '/users', '/settings/backups', '/finance/funds', '/attendance/summary', '/connect', '/templates']) {
    const res = await api('team', 'GET', url);
    assert.ok([403, 404].includes(res.status), `${url} gave ${res.status}`);
    if (res.status === 404) continue;
  }
  assert.equal((await api('team', 'GET', `/people/${P.mem}`)).status, 403);
  assert.equal((await api('team', 'POST', '/teams', { name: 'Sneaky', campus_id: 1 })).status, 403);
  assert.equal((await api('team', 'PATCH', '/settings', { church_name: 'Mine now' })).status, 403);
  const me = db.prepare("SELECT role, role_auto, finance, announce, attendance, app_editor, studies FROM users WHERE email = 'team@mb.org'").get();
  assert.deepEqual({ ...me }, { role: 'volunteer', role_auto: 0, finance: 0, announce: 0, attendance: 0, app_editor: 0, studies: 0 });
  // A group never makes someone a leader of teams, even for the team's own leaders.
  const gid = (await api('team', 'POST', '/groups', { name: 'Leaders test', campus_id: 1 })).data.id;
  await api('team', 'PUT', `/groups/${gid}/members/${P.tv3}`, { is_leader: true });
  assert.equal(db.prepare("SELECT role FROM users WHERE email = 'tv3@mb.org'").get().role, 'volunteer');
});

test('granting and removing the switch is audited, and the lists show it', async () => {
  const before = audits('user.life_groups').length;
  assert.equal((await api('admin', 'PATCH', `/users/${U.tv1}`, { life_groups: true, campus_ids: [1] })).status, 200);
  assert.equal((await api('admin', 'PATCH', `/users/${U.tv1}`, { life_groups: true })).status, 200, 'saving it again changes nothing');
  let rows = audits('user.life_groups');
  assert.equal(rows.length, before + 1, 'only the real change is recorded');
  assert.deepEqual(rows.at(-1).detail, { user_id: U.tv1, granted: true });
  assert.equal(rows.at(-1).user_id, U.admin);
  const listed = (await api('admin', 'GET', '/users')).data.users.find((u) => u.id === U.tv1);
  assert.equal(listed.life_groups, true, 'accounts with the switch are listed even as volunteers');
  const acct = (await api('admin', 'GET', `/people/${P.tv1}`)).data.account;
  assert.equal(acct.life_groups, 1);
  assert.equal((await api('admin', 'PATCH', `/users/${U.tv1}`, { life_groups: false })).status, 200);
  rows = audits('user.life_groups');
  assert.deepEqual(rows.at(-1).detail, { user_id: U.tv1, granted: false });
  // Creating an account with it is audited too.
  const created = await api('admin', 'POST', '/users', { email: 'new@mb.org', role: 'volunteer', life_groups: true, campus_ids: [1] });
  assert.equal(created.status, 201);
  assert.deepEqual(audits('user.life_groups').at(-1).detail, { user_id: created.data.id, granted: true });
  // On more than one campus it needs a campus list, as Attendance does.
  assert.equal((await api('admin', 'PATCH', `/users/${U.tv3}`, { life_groups: true })).status, 400);
  assert.equal((await api('admin', 'POST', '/users', { email: 'nolist@mb.org', role: 'volunteer', life_groups: true })).status, 400);
  // Only admins can: staff and the team itself can't.
  assert.equal((await api('team', 'PATCH', `/users/${U.tv3}`, { life_groups: true, campus_ids: [1] })).status, 403);
});

test('a campus-limited admin grants it only for their own campuses', async () => {
  // In reach, inside their campuses: fine, and audited by them.
  assert.equal((await api('cadmin', 'PATCH', `/users/${U.tv1}`, { life_groups: true, campus_ids: [1] })).status, 200);
  assert.equal(audits('user.life_groups').at(-1).user_id, U.cadmin);
  // Campuses beyond theirs, or no list (every campus): refused.
  assert.equal((await api('cadmin', 'PATCH', `/users/${U.tv3}`, { life_groups: true, campus_ids: [1, 2] })).status, 403);
  assert.equal((await api('cadmin', 'PATCH', `/users/${U.tv3}`, { life_groups: true, campus_ids: [2] })).status, 403);
  assert.equal((await api('cadmin', 'PATCH', `/users/${U.tv3}`, { life_groups: true, campus_ids: 'all' })).status, 400, 'no list means every campus, so it needs one');
  assert.equal((await api('cadmin', 'PATCH', `/users/${U.tv3}`, { life_groups: true })).status, 400, 'a campus list is needed');
  // An account at another campus is out of reach altogether.
  assert.equal((await api('cadmin', 'PATCH', `/users/${U.tv2}`, { life_groups: true, campus_ids: [1] })).status, 403);
  assert.equal(db.prepare('SELECT life_groups FROM users WHERE id = ?').get(U.tv2).life_groups, 0);
  // Widening a flagged account past their campuses is refused; taking it back is allowed.
  assert.equal((await api('cadmin', 'PATCH', `/users/${U.tv1}`, { campus_ids: [1, 2] })).status, 403);
  // A new account: inside their campuses only.
  assert.equal((await api('cadmin', 'POST', '/users', { email: 'south@mb.org', role: 'volunteer', life_groups: true, campus_ids: [2] })).status, 403);
  assert.equal((await api('cadmin', 'POST', '/users', { email: 'north@mb.org', role: 'volunteer', life_groups: true, campus_ids: [1] })).status, 201);
  assert.equal((await api('cadmin', 'PATCH', `/users/${U.tv1}`, { life_groups: false })).status, 200);
  assert.deepEqual(audits('user.life_groups').at(-1).detail, { user_id: U.tv1, granted: false });
  // The switch never lets anyone give it away.
  assert.equal((await api('tv1', 'PATCH', `/users/${U.tv3}`, { life_groups: true, campus_ids: [1] })).status, 403);
});

test('the church’s own name for small groups: default, setting, validation, and where it shows', async () => {
  const def = (await api('vol', 'GET', '/settings')).data;
  assert.equal(def.group_label, 'Small group');
  assert.equal(def.group_label_plural, 'Small groups');
  const app = (await api(null, 'GET', '/app/config')).data;
  assert.equal(app.group_label, 'Small group');
  assert.equal(app.group_label_plural, 'Small groups');
  assert.equal((await api('vol', 'PATCH', '/settings', { group_label: 'X' })).status, 403, 'admins only');
  assert.equal((await api('cadmin', 'PATCH', '/settings', { group_label: 'X' })).status, 403, 'church-wide: admins who cover every campus');
  assert.equal((await api('admin', 'PATCH', '/settings', { group_label: '   ' })).status, 400);
  assert.equal((await api('admin', 'PATCH', '/settings', { group_label_plural: 'x'.repeat(31) })).status, 400);
  assert.equal((await api('admin', 'PATCH', '/settings', { group_label: 5 })).status, 400);
  assert.equal((await api('admin', 'PATCH', '/settings', { group_label: ' Life group ', group_label_plural: 'Life groups' })).status, 200);
  assert.equal((await api('vol', 'GET', '/settings')).data.group_label, 'Life group');
  assert.equal((await api(null, 'GET', '/app/config')).data.group_label_plural, 'Life groups');
  // Server messages that name the feature follow it.
  const noName = await api('team', 'POST', '/groups', { campus_id: 1 });
  assert.equal(noName.status, 400);
  assert.match(noName.data.error, /Life group name/);
  const gid = (await api('team', 'POST', '/groups', { name: 'Named', campus_id: 1 })).data.id;
  assert.match((await api('team', 'PUT', `/groups/${gid}/members/${P.kid}`, {})).data.error, /Life groups are for adults/);
  assert.match((await api('team', 'GET', '/groups/99999')).data.error, /Life group/);
  const chat = db.prepare('SELECT id FROM chats WHERE group_id = ?').get(gid).id;
  await api('admin', 'PUT', `/groups/${gid}/members/${P.admin}`, {});
  assert.match((await api('admin', 'POST', `/chats/${chat}/members`, { person_ids: [P.mem] })).data.error ?? '', /life group/);
  // It is audited like any setting.
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'settings.update' AND detail LIKE '%group_label%'").get());
  await api('admin', 'PATCH', '/settings', { group_label: 'Small group', group_label_plural: 'Small groups' });
});

test('on a church with one campus the switch needs no campus list, and church-wide groups are for accounts with no limit', async () => {
  db.exec("UPDATE people SET campus_id = 1 WHERE campus_id = 2; UPDATE groups SET campus_id = 1 WHERE campus_id = 2; DELETE FROM campuses WHERE id = 2");
  const wide = await api('teamnone', 'POST', '/groups', { name: 'Everyone' });
  assert.equal(wide.status, 201, 'no campus limit: church-wide is fine');
  assert.equal((await api('teamnone', 'PATCH', `/groups/${wide.data.id}`, { description: 'All of us' })).status, 200);
  assert.equal((await api('team', 'POST', '/groups', { name: 'Church-wide too' })).status, 403, 'a campus-limited account still can’t');
  assert.equal((await api('admin', 'PATCH', `/users/${U.tv3}`, { life_groups: true })).status, 200, 'no campus list needed with one campus');
});
