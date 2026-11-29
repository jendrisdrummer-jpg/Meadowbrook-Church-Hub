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
const audits = (action) => db.prepare('SELECT user_id, detail FROM audit_log WHERE action = ? ORDER BY id').all(action).map((r) => ({ ...r, detail: JSON.parse(r.detail) }));

test('migration 45: users.life_groups exists and is off for everyone at first', () => {
  assert.ok(SCHEMA_VERSION >= 45);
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
  const found = await api('team', 'GET', `/groups/${gid}/candidates?q=mia`);
  assert.deepEqual(found.data.map((p) => p.id), [P.mem]);
  assert.deepEqual(Object.keys(found.data[0]).sort(), ['first_name', 'id', 'last_name', 'nickname', 'photo']);
  assert.ok(!(await api('team', 'GET', `/groups/${gid}/candidates?q=kit`)).data.length, 'children aren’t offered');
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
  assert.equal((await api('vol', 'GET', `/groups/${gid}/candidates?q=mia`)).status, 403);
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

test('a team volunteer limited to one campus cannot touch another campus’s groups, but manages church-wide ones', async () => {
  const south = (await api('admin', 'POST', '/groups', { name: 'South group', campus_id: 2 })).data.id;
  const wide = (await api('admin', 'POST', '/groups', { name: 'Church-wide group' })).data.id;
  assert.equal((await api('team', 'GET', `/groups/${south}`)).status, 403);
  assert.equal((await api('team', 'PATCH', `/groups/${south}`, { name: 'Hijack' })).status, 403);
  assert.equal((await api('team', 'PUT', `/groups/${south}/members/${P.mem}`, {})).status, 403);
  assert.equal((await api('team', 'GET', `/groups/${south}/candidates?q=mia`)).status, 403);
  assert.equal((await api('team', 'POST', '/groups', { name: 'Not here', campus_id: 2 })).status, 403);
  const mine = await api('team', 'POST', '/groups', { name: 'North group', campus_id: 1 });
  assert.equal((await api('team', 'PATCH', `/groups/${mine.data.id}`, { campus_id: 2 })).status, 403, 'and can’t move one out of its campuses');
  const names = (await api('team', 'GET', '/groups')).data.groups.map((g) => g.name);
  assert.ok(names.includes('North group') && !names.includes('South group') && names.includes('Church-wide group'), 'church-wide groups are listed for the team');
  // Both campuses on the account: both are reachable.
  assert.equal((await api('teamboth', 'GET', `/groups/${south}`)).status, 200);
  assert.equal((await api('teamboth', 'PATCH', `/groups/${south}`, { name: 'South life group' })).status, 200);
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

test('flag-only accounts keep the leader limits: three letters, 60 searches an hour, 30 adds a day; staff are exempt', async () => {
  const gid = (await api('admin', 'POST', '/groups', { name: 'Limits', campus_id: 1 })).data.id;
  // A fresh team account, so earlier tests' searches don't count.
  const uid = Number(db.prepare("INSERT INTO users (email, role, campus_ids, life_groups) VALUES ('team2@mb.org', 'volunteer', '[1]', 1)").run().lastInsertRowid);
  startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies.team2 = v.split(';')[0]; } }, uid);
  assert.deepEqual((await api('team2', 'GET', `/groups/${gid}/candidates?q=mi`)).data, [], 'two letters aren’t enough');
  assert.equal((await api('team2', 'GET', `/groups/${gid}/candidates?q=mia`)).data.length, 1);
  assert.equal((await api('admin', 'GET', `/groups/${gid}/candidates?q=mi`)).data.length, 1, 'real staff may search from two letters');
  assert.equal((await api('team2', 'GET', `/groups/${gid}`)).data.can_finder_short, false);
  // 60 searches an hour in all (one is already used), then 429. Staff are never limited.
  let last;
  for (let i = 0; i < 59; i++) last = await api('team2', 'GET', `/groups/${gid}/candidates?q=mia`);
  assert.equal(last.status, 200);
  assert.equal((await api('team2', 'GET', `/groups/${gid}/candidates?q=mia`)).status, 429);
  for (let i = 0; i < 65; i++) last = await api('admin', 'GET', `/groups/${gid}/candidates?q=mia`);
  assert.equal(last.status, 200);
  // 30 adds a day, counted from the audit log.
  const ids = [];
  for (let i = 0; i < 31; i++) ids.push(Number(db.prepare("INSERT INTO people (first_name, last_name, campus_id, household_role) VALUES (?, 'Bulk', 1, 'adult')").run(`Bulk${i}`).lastInsertRowid));
  for (const id of ids.slice(0, 30)) assert.equal((await api('team2', 'PUT', `/groups/${gid}/members/${id}`, {})).status, 200);
  assert.equal((await api('team2', 'PUT', `/groups/${gid}/members/${ids[30]}`, {})).status, 429);
  assert.equal((await api('admin', 'PUT', `/groups/${gid}/members/${ids[30]}`, {})).status, 200, 'staff are unaffected');
  // Leaders can still be made by the team: that power is theirs, only the rate limits are shared.
  assert.equal((await api('team2', 'PUT', `/groups/${gid}/members/${ids[0]}`, { is_leader: true })).status, 200);
});

test('roster contact details are for adults only', async () => {
  const gid = (await api('team', 'POST', '/groups', { name: 'Adults only', campus_id: 1 })).data.id;
  await api('team', 'PUT', `/groups/${gid}/members/${P.mem2}`, {});
  assert.ok((await api('team', 'GET', `/groups/${gid}`)).data.roster[0].email);
  db.prepare("UPDATE people SET household_role = 'child' WHERE id = ?").run(P.mem2);
  const row = (await api('team', 'GET', `/groups/${gid}`)).data.roster[0];
  assert.equal(row.email, null);
  assert.equal(row.phone, null);
  assert.equal((await api('admin', 'GET', `/groups/${gid}`)).data.roster[0].email, null, 'staff get the same rule');
  db.prepare("UPDATE people SET household_role = 'adult' WHERE id = ?").run(P.mem2);
});

test('renaming or moving a group is audited, and the log carries the church’s group names', async () => {
  const gid = (await api('team', 'POST', '/groups', { name: 'Before', campus_id: 1 })).data.id;
  const count = () => audits('group.update').length;
  const n = count();
  assert.equal((await api('team', 'PATCH', `/groups/${gid}`, { description: 'Only the blurb' })).status, 200);
  assert.equal((await api('team', 'PATCH', `/groups/${gid}`, { name: 'Before', campus_id: 1 })).status, 200);
  assert.equal(count(), n, 'a change to the description, or no change, isn’t a rename or move');
  assert.equal((await api('team', 'PATCH', `/groups/${gid}`, { name: 'After' })).status, 200);
  assert.deepEqual(audits('group.update').at(-1).detail, { group_id: gid, from: { name: 'Before', campus_id: 1 }, to: { name: 'After', campus_id: 1 } });
  assert.equal(audits('group.update').at(-1).user_id, U.team);
  assert.equal((await api('teamboth', 'PATCH', `/groups/${gid}`, { campus_id: 2 })).status, 200);
  assert.deepEqual(audits('group.update').at(-1).detail, { group_id: gid, from: { name: 'After', campus_id: 1 }, to: { name: 'After', campus_id: 2 } });
  // The settings audit line names the new group labels.
  await api('admin', 'PATCH', '/settings', { group_label: 'Connect group', group_label_plural: 'Connect groups', church_name: 'Meadowbrook Church' });
  const line = db.prepare("SELECT detail FROM audit_log WHERE action = 'settings.update' ORDER BY id DESC LIMIT 1").get().detail;
  assert.match(line, /group_label=Connect group/);
  assert.match(line, /group_label_plural=Connect groups/);
  assert.match(line, /church_name(,|$)/, 'other settings still list only their names');
  await api('admin', 'PATCH', '/settings', { group_label: 'Small group', group_label_plural: 'Small groups' });
});

test('the team can’t add themselves to a group; admins and leaders still add as before', async () => {
  const gid = (await api('admin', 'POST', '/groups', { name: 'Self-add', campus_id: 1 })).data.id;
  const refused = await api('team', 'PUT', `/groups/${gid}/members/${P.team}`, {});
  assert.equal(refused.status, 403);
  assert.match(refused.data.error, /Someone else needs to add you/);
  assert.equal((await api('team', 'PUT', `/groups/${gid}/members/${P.team}`, { is_leader: true })).status, 403, 'not as a leader either');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM group_members WHERE group_id = ? AND person_id = ?').get(gid, P.team).n, 0);
  assert.equal((await api('team', 'GET', `/groups/${gid}`)).data.chat_id, null, 'and so no chat');
  // Someone else adding them is fine, and brings the chat with it.
  assert.equal((await api('admin', 'PUT', `/groups/${gid}/members/${P.team}`, {})).status, 200);
  assert.ok((await api('team', 'GET', `/groups/${gid}`)).data.chat_id, 'added means in the chat');
  // A group's own leader still adds people, and the team can still add others.
  await api('admin', 'PUT', `/groups/${gid}/members/${P.lead}`, { is_leader: true });
  assert.equal((await api('lead', 'PUT', `/groups/${gid}/members/${P.mem}`, {})).status, 200);
  assert.equal((await api('team', 'PUT', `/groups/${gid}/members/${P.mem2}`, {})).status, 200);
  assert.equal((await api('admin', 'PUT', `/groups/${gid}/members/${P.admin}`, {})).status, 200, 'an admin adding themselves works as before');
});

test('the team sees contact details only for members at its own campuses', async () => {
  const gid = (await api('admin', 'POST', '/groups', { name: 'Contacts', campus_id: 1 })).data.id;
  await api('admin', 'PUT', `/groups/${gid}/members/${P.mem}`, {});
  // A member who has since moved to the other campus (adds are checked only when someone joins).
  db.prepare('INSERT INTO group_members (group_id, person_id) VALUES (?, ?)').run(gid, P.far);
  const by = (res, id) => res.data.roster.find((m) => m.person_id === id);
  const north = await api('team', 'GET', `/groups/${gid}`);
  assert.ok(by(north, P.mem).email && by(north, P.mem).phone, 'same campus: present');
  assert.equal(by(north, P.far).email, null);
  assert.equal(by(north, P.far).phone, null);
  assert.ok(by(north, P.far).first_name, 'the name still shows');
  assert.ok(!('person_campus' in by(north, P.far)), 'no campus id leaks into the roster');
  const both = await api('teamboth', 'GET', `/groups/${gid}`);
  assert.ok(by(both, P.far).email, 'an account that covers both campuses sees both');
  assert.ok(by(await api('admin', 'GET', `/groups/${gid}`), P.far).email, 'admins are unchanged');
});

test('a campus-limited team member manages church-wide groups, but can’t add themselves, and sees contact only at their campuses', async () => {
  const made = await api('team', 'POST', '/groups', { name: 'Everyone life group' });
  assert.equal(made.status, 201, 'a campus-limited team member can make a church-wide group');
  const wide = made.data.id;
  assert.equal(made.data.campus_id, null);
  assert.equal((await api('team', 'PATCH', `/groups/${wide}`, { name: 'Everyone, renamed', description: 'All of us' })).status, 200);
  assert.ok((await api('team', 'GET', '/groups')).data.groups.some((g) => g.id === wide));
  assert.equal((await api('teamboth', 'GET', `/groups/${wide}`)).status, 200);
  assert.equal((await api('team', 'PUT', `/groups/${wide}/members/${P.team}`, {})).status, 403, 'still can’t add themselves');
  assert.equal((await api('team', 'PUT', `/groups/${wide}/members/${P.team}`, { is_leader: true })).status, 403);
  // Add, set a leader, remove; the finder offers people at their own campuses.
  assert.equal((await api('team', 'PUT', `/groups/${wide}/members/${P.mem}`, {})).status, 200);
  assert.equal((await api('team', 'PUT', `/groups/${wide}/members/${P.lead}`, { is_leader: true })).status, 200);
  assert.equal((await api('team', 'PUT', `/groups/${wide}/members/${P.far}`, {})).status, 404, 'a person at a campus they can’t reach isn’t offered or added');
  assert.deepEqual((await api('team', 'GET', `/groups/${wide}/candidates?q=max`)).data.map((p) => p.id), [P.mem2]);
  // Someone at the other campus, added by an admin, shows by name only.
  assert.equal((await api('admin', 'PUT', `/groups/${wide}/members/${P.far}`, {})).status, 200);
  const roster = (await api('team', 'GET', `/groups/${wide}`)).data.roster;
  assert.ok(roster.find((m) => m.person_id === P.mem).email, 'same campus: present');
  assert.equal(roster.find((m) => m.person_id === P.far).email, null);
  assert.equal(roster.find((m) => m.person_id === P.far).phone, null);
  assert.equal((await api('team', 'DELETE', `/groups/${wide}/members/${P.far}`)).status, 200);
  assert.equal((await api('team', 'PATCH', `/groups/${wide}`, { archived: true })).status, 200);
  assert.equal((await api('team', 'PATCH', `/groups/${wide}`, { archived: false })).status, 200);
  // Still nothing else: a campus group at another campus is out of reach.
  const south = (await api('admin', 'POST', '/groups', { name: 'South only', campus_id: 2 })).data.id;
  assert.equal((await api('team', 'GET', `/groups/${south}`)).status, 403);
  // Church-wide staff by role without the switch are unchanged: a campus-limited staff member isn't in charge there.
  assert.equal((await api('vol', 'GET', `/groups/${wide}`)).status, 403);
});

test('being added puts someone in the group chat automatically, with its full history', async () => {
  const gid = (await api('admin', 'POST', '/groups', { name: 'History', campus_id: 1 })).data.id;
  const chat = db.prepare('SELECT id FROM chats WHERE group_id = ?').get(gid).id;
  await api('admin', 'PUT', `/groups/${gid}/members/${P.mem}`, {});
  assert.ok([403, 404].includes((await api('vol', 'GET', `/chats/${chat}/messages`)).status), 'not on the roster: no chat');
  // mem has no account in this file, so a member who can post is the team member (added by an admin).
  await api('admin', 'PUT', `/groups/${gid}/members/${P.team}`, {});
  assert.equal((await api('team', 'POST', `/chats/${chat}/messages`, { body: 'Before you joined' })).status, 201);
  await api('team', 'PUT', `/groups/${gid}/members/${P.lead}`, {});
  const history = await api('lead', 'GET', `/chats/${chat}/messages`);
  assert.equal(history.status, 200);
  assert.deepEqual(history.data.messages.map((m) => m.body), ['Before you joined'], 'the earlier message is there');
  assert.equal((await api('lead', 'GET', '/groups')).data.groups.find((g) => g.id === gid).chat_id, chat);
  await api('team', 'DELETE', `/groups/${gid}/members/${P.lead}`);
  assert.ok([403, 404].includes((await api('lead', 'GET', `/chats/${chat}/messages`)).status), 'removed: out of the chat');
});

test('on a church with one campus the switch needs no campus list, and church-wide groups work for everyone on the team', async () => {
  db.exec("UPDATE people SET campus_id = 1 WHERE campus_id = 2; UPDATE groups SET campus_id = 1 WHERE campus_id = 2; DELETE FROM campuses WHERE id = 2");
  const wide = await api('teamnone', 'POST', '/groups', { name: 'Everyone' });
  assert.equal(wide.status, 201, 'no campus limit: church-wide is fine');
  assert.equal((await api('teamnone', 'PATCH', `/groups/${wide.data.id}`, { description: 'All of us' })).status, 200);
  assert.equal((await api('admin', 'PATCH', `/users/${U.tv3}`, { life_groups: true })).status, 200, 'no campus list needed with one campus');
});
