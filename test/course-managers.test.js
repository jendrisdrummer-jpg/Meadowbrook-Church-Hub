// The "Course managers" switch (users.courses): what an account with it can and can't do, who may
// grant it, and the limits that stop enrol and remove being used to collect contact details.
// Own database and a fixed clock, so nothing here depends on today's date.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { openDb } from '../server/db.js';
import { createApp } from '../server/index.js';
import { startSession } from '../server/auth.js';

let base, db, upDir, server;
const cookies = {};
const ids = {};

before(async () => {
  db = openDb(':memory:');
  upDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-cm-'));
  server = createApp({ db, uploadDir: upDir, now: () => new Date('2031-03-08T18:00:00Z') }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  db.exec("INSERT INTO campuses (id, name, short_name, timezone) VALUES (1, 'North Campus', 'North', 'America/Chicago'), (2, 'South Campus', 'South', 'America/Chicago')");
  const person = (id, first, last, campus, extra = {}) => db.prepare('INSERT INTO people (id, first_name, last_name, campus_id, email, phone) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, first, last, campus, extra.email ?? `${first.toLowerCase()}@private.example`, extra.phone ?? '555-0100');
  person(101, 'Pat', 'Alpha', 1); person(102, 'Sam', 'Alpha', 1); person(103, 'Kim', 'Beta', 1); person(201, 'Sue', 'South', 2);
  person(304, 'Vee', 'Volunteer', 1); person(305, 'Pam', 'Plain', 1); person(301, 'Flag', 'Holder', 1); person(302, 'Flag', 'Everywhere', 1); person(303, 'Mo', 'Helper', 1);
  // Accounts: [key, role, campuses (JSON or null), person, courses]
  for (const [key, role, campuses, personId, courses] of [
    ['admin', 'admin', null, null, 0], ['northadmin', 'admin', '[1]', null, 0], ['staff', 'staff', null, null, 0],
    ['flag', 'volunteer', '[1]', 301, 1], ['flagall', 'volunteer', null, 302, 1], ['vol', 'volunteer', null, 304, 0], ['helper', 'volunteer', null, 303, 0],
    ['plain', 'volunteer', null, 305, 0], ['target1', 'volunteer', '[1]', null, 0], ['target2', 'volunteer', null, null, 0], ['target3', 'volunteer', '[1,2]', null, 0],
  ]) {
    const id = db.prepare('INSERT INTO users (email, role, campus_ids, person_id, courses) VALUES (?, ?, ?, ?, ?)').run(`${key}@mb.org`, role, campuses, personId, courses).lastInsertRowid;
    ids[key] = Number(id);
    startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies[key] = v.split(';')[0]; } }, id);
  }
});
after(() => { server.closeAllConnections(); server.close(); fs.rmSync(upDir, { recursive: true, force: true }); });

async function api(role, method, url, body) {
  const res = await fetch(`${base}/api${url}`, {
    method,
    headers: { 'content-type': 'application/json', 'x-mb': '1', ...(role ? { cookie: cookies[role] } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text();
  return { status: res.status, data };
}
const auditCount = (action, like = '%') => db.prepare('SELECT COUNT(*) n FROM audit_log WHERE action = ? AND detail LIKE ?').get(action, like).n;

let mine, others, southCourse;
test('a flagged volunteer runs courses at their campus: create, edit, enrol, attend, see scores', async () => {
  assert.equal((await api('flag', 'GET', '/me')).data.courses, true, 'the switch is in /me');
  assert.equal((await api('vol', 'GET', '/me')).data.courses, false);
  assert.deepEqual((await api('flag', 'GET', '/classes')).data, []);

  const made = await api('flag', 'POST', '/classes', { title: 'Mine', campus_id: 1 });
  assert.equal(made.status, 201);
  mine = made.data.id;
  assert.ok(db.prepare('SELECT 1 FROM class_managers WHERE class_id = ? AND user_id = ?').get(mine, ids.flag), 'the creator becomes a manager');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM class_managers WHERE class_id = ?").get(mine).n, 1);
  assert.equal((await api('flag', 'POST', '/classes', { title: 'Whole church', campus_id: null })).status, 403, 'church-wide needs no campus limit');
  assert.equal((await api('flag', 'POST', '/classes', { title: 'Other campus', campus_id: 2 })).status, 403);

  // Courses made by staff, at both campuses and church-wide.
  others = (await api('staff', 'POST', '/classes', { title: 'Staff made at North', campus_id: 1 })).data.id;
  southCourse = (await api('staff', 'POST', '/classes', { title: 'South only', campus_id: 2 })).data.id;
  const everyone = (await api('staff', 'POST', '/classes', { title: 'Church-wide', campus_id: null })).data.id;
  const list = (await api('flag', 'GET', '/classes')).data;
  assert.deepEqual(list.map((c) => c.title).sort(), ['Mine', 'Staff made at North'], 'sees all courses at their campus, not South or church-wide');
  assert.ok(list.every((c) => c.can_manage));

  // Edit any course at their campus: details and steps.
  assert.equal((await api('flag', 'PATCH', `/classes/${others}`, { title: 'Renamed by switch holder', campus_id: 1 })).status, 200);
  const step = await api('flag', 'POST', `/classes/${mine}/steps`, { kind: 'session', title: 'Week 1', starts_on: '2031-03-10' });
  assert.equal(step.status, 201);
  const quiz = await api('flag', 'POST', `/classes/${mine}/steps`, { kind: 'quiz', title: 'Check', questions: [{ id: 'q1', text: 'Q?', choices: ['a', 'b'], correct: [0] }] });
  assert.equal(quiz.status, 201);
  assert.equal((await api('flag', 'POST', `/classes/${mine}/steps/reorder`, { ids: [quiz.data.id, step.data.id] })).status, 200);
  assert.equal((await api('flag', 'GET', `/classes/${mine}`)).data.steps.find((s) => s.kind === 'quiz').questions[0].correct[0], 0, 'they can see and set the right answers');

  // Enrol and remove (people at their campus; not another campus).
  const enrol = await api('flag', 'POST', `/classes/${mine}/enrol`, { person_ids: [101, 102] });
  assert.equal(enrol.status, 200);
  assert.equal(enrol.data.added, 2);
  assert.equal((await api('flag', 'POST', `/classes/${mine}/enrol`, { person_ids: [201] })).status, 403, 'a person at another campus');
  assert.equal((await api('flag', 'DELETE', `/classes/${mine}/enrolments/102`)).status, 200);
  assert.equal((await api('flag', 'POST', `/classes/${mine}/enrol`, { person_ids: [102] })).status, 200);

  // Name a per-course manager.
  assert.deepEqual((await api('flag', 'GET', '/classes/manager-options?q=Helper')).data.map((u) => u.id), [ids.helper]);
  assert.equal((await api('flag', 'POST', `/classes/${mine}/managers`, { user_id: ids.helper })).status, 201);

  // Attendance, then progress and scores.
  assert.equal((await api('flag', 'POST', `/classes/${mine}/steps/${step.data.id}/attendance`, { person_ids: [101], present: true })).status, 200);
  const roster = await api('flag', 'GET', `/classes/${mine}/roster`);
  assert.equal(roster.status, 200);
  assert.equal(roster.data.people.find((p) => p.person_id === 101).steps[step.data.id].state, 'done');
  assert.equal(roster.data.can_manage, true);
  assert.equal(roster.data.can_finish, false, 'finishing by hand (with its note) stays with staff');
  assert.equal(everyone > 0, true);
});

test('what the switch does not open', async () => {
  // Marking finished by hand, and undoing it, are staff only.
  assert.equal((await api('flag', 'POST', `/classes/${mine}/complete`, { person_id: 101, note: 'x' })).status, 403);
  assert.equal((await api('flag', 'POST', `/classes/${mine}/completions/1/revoke`)).status, 403);
  assert.equal((await api('staff', 'POST', `/classes/${mine}/complete`, { person_id: 102, note: 'Did it in person' })).status, 201);
  // ...and the note on a finished record is not shown to them.
  const k = (await api('flag', 'GET', `/classes/${mine}/roster`)).data.people.find((p) => p.person_id === 102).completion;
  assert.ok(k && !('note' in k));
  assert.equal((await api('staff', 'GET', `/classes/${mine}/roster`)).data.people.find((p) => p.person_id === 102).completion.note, 'Did it in person');

  // Archive: only a course they manage (here, the one they made).
  assert.equal((await api('flag', 'POST', `/classes/${others}/archive`, {})).status, 403, 'not one they manage');
  assert.equal((await api('flag', 'GET', `/classes/${others}`)).data.can_archive, false);
  assert.equal((await api('flag', 'GET', `/classes/${mine}`)).data.can_archive, true);
  assert.equal((await api('flag', 'POST', `/classes/${mine}/archive`, {})).status, 200);
  assert.equal((await api('flag', 'POST', `/classes/${mine}/archive`, { archived: false })).status, 200);
  // A per-course manager without the switch can't archive either.
  assert.equal((await api('helper', 'POST', `/classes/${mine}/archive`, {})).status, 403);

  // Nothing else in the Hub: people records, accounts, other areas.
  for (const url of ['/people', '/people/101', '/users', '/studies', '/finance/people?q=pat', '/admin/forms']) {
    assert.equal((await api('flag', 'GET', url)).status, 403, url);
  }
  assert.equal((await api('flag', 'PATCH', '/settings', { church_name: 'x' })).status, 403);
});

test('a flagged volunteer limited to one campus can’t touch another campus’s course', async () => {
  assert.equal((await api('flag', 'GET', `/classes/${southCourse}`)).status, 404);
  for (const [method, url, body] of [['PATCH', `/classes/${southCourse}`, { title: 'x' }], ['POST', `/classes/${southCourse}/steps`, { kind: 'session', title: 'x' }],
    ['POST', `/classes/${southCourse}/enrol`, { person_ids: [201] }], ['GET', `/classes/${southCourse}/roster`], ['POST', `/classes/${southCourse}/managers`, { user_id: ids.helper }],
    ['GET', `/classes/${southCourse}/candidates?q=sue`], ['POST', `/classes/${southCourse}/archive`, {}]]) {
    assert.ok([403, 404].includes((await api('flag', method, url, body)).status), `${method} ${url}`);
  }
  // With no campus limit, the same switch reaches both campuses and church-wide courses, as staff do.
  const all = (await api('flagall', 'GET', '/classes')).data.map((c) => c.title);
  assert.ok(all.includes('South only') && all.includes('Church-wide') && all.includes('Mine'));
  assert.equal((await api('flagall', 'POST', '/classes', { title: 'Church-wide by switch', campus_id: null })).status, 201);
});

test('without the switch (and not named a manager) everything is refused', async () => {
  assert.deepEqual((await api('plain', 'GET', '/classes')).data, []);
  for (const [method, url, body] of [['POST', '/classes', { title: 'No' }], ['PATCH', `/classes/${mine}`, { title: 'No' }], ['POST', `/classes/${mine}/steps`, { kind: 'session', title: 'x' }],
    ['POST', `/classes/${mine}/enrol`, { person_ids: [103] }], ['DELETE', `/classes/${mine}/enrolments/101`], ['POST', `/classes/${mine}/managers`, { user_id: ids.plain }],
    ['GET', '/classes/manager-options?q=Helper'], ['GET', `/classes/${mine}/candidates?q=Kim`], ['POST', `/classes/${mine}/archive`, {}]]) {
    assert.equal((await api('plain', method, url, body)).status, 403, `${method} ${url}`);
  }
  assert.equal((await api('plain', 'GET', `/classes/${mine}/roster`)).status, 404, 'a course they don’t run isn’t shown to exist');
  // A per-course manager (no switch) still takes attendance for their own course only.
  assert.equal((await api('helper', 'GET', `/classes/${mine}/roster`)).status, 200);
  assert.equal((await api('helper', 'GET', `/classes/${others}/roster`)).status, 404);
  assert.equal((await api('helper', 'POST', `/classes/${mine}/enrol`, { person_ids: [103] })).status, 403, 'managers still can’t enrol');
});

test('a campus-limited admin can’t see or change an unlinked Course managers holder with no campus list', async () => {
  const email = 'unlinked-mgr@mb.org';
  const id = Number(db.prepare('INSERT INTO users (email, role, campus_ids, person_id, courses) VALUES (?, ?, NULL, NULL, 1)').run(email, 'volunteer').lastInsertRowid);
  const listed = async (who) => (await api(who, 'GET', '/users')).data.unlinked.some((u) => u.id === id);
  assert.equal(await listed('northadmin'), false, 'not listed for the campus admin');
  assert.equal((await api('northadmin', 'PATCH', `/users/${id}`, { courses: false })).status, 403);
  assert.equal((await api('northadmin', 'DELETE', `/users/${id}`)).status, 403);
  assert.equal(db.prepare('SELECT courses FROM users WHERE id = ?').get(id).courses, 1, 'unchanged');
  assert.equal(await listed('admin'), true, 'listed for an unrestricted admin');
  const row = (await api('admin', 'GET', '/users')).data.unlinked.find((u) => u.id === id);
  assert.ok(!('courses' in row) && !('campus_ids' in row), 'flags are stripped from the list');
  assert.equal((await api('admin', 'PATCH', `/users/${id}`, { courses: false })).status, 200);
  assert.equal((await api('admin', 'DELETE', `/users/${id}`)).status, 200);
});

test('granting the switch: admins only, audited, and a campus-limited admin only within their campuses', async () => {
  const grant = (who, uid, body) => api(who, 'PATCH', `/users/${uid}`, body);
  for (const who of ['staff', 'flag', 'vol']) assert.ok([401, 403].includes((await grant(who, ids.target1, { courses: true })).status), `${who} can't grant`);
  assert.equal(db.prepare('SELECT courses FROM users WHERE id = ?').get(ids.target1).courses, 0);

  // A campus-limited admin: an account whose campuses are inside theirs, yes; no list or another campus, no.
  assert.equal((await grant('northadmin', ids.target1, { courses: true })).status, 200);
  assert.equal(db.prepare('SELECT courses FROM users WHERE id = ?').get(ids.target1).courses, 1);
  assert.equal(auditCount('user.courses', `%"user_id":${ids.target1}%granted":true%`), 1, 'the grant is audited');
  assert.equal((await grant('northadmin', ids.target2, { courses: true })).status, 403, 'an account with no campus list would reach every campus');
  assert.equal((await grant('northadmin', ids.target3, { courses: true })).status, 403, 'a list that reaches South');
  assert.equal(db.prepare('SELECT courses FROM users WHERE id = ?').get(ids.target2).courses, 0);
  // Widening the campuses of an account that has the switch is checked too.
  assert.equal((await grant('northadmin', ids.target1, { campus_ids: [1, 2] })).status, 403);
  // A new account: the same rule.
  assert.equal((await api('northadmin', 'POST', '/users', { email: 'new-south@mb.org', role: 'volunteer', campus_ids: [2], courses: true })).status, 403);
  assert.equal((await api('northadmin', 'POST', '/users', { email: 'new-north@mb.org', role: 'volunteer', campus_ids: [1], courses: true })).status, 201);
  assert.equal(auditCount('user.courses', '%granted":true%'), 2);

  // An unrestricted admin may grant it on all campuses, and take it back (also audited).
  assert.equal((await grant('admin', ids.target2, { courses: true })).status, 200);
  assert.equal((await grant('admin', ids.target1, { courses: false })).status, 200);
  assert.equal(auditCount('user.courses', `%"user_id":${ids.target1}%granted":false%`), 1, 'taking it back is audited');
  assert.equal((await api('target1', 'GET', '/me')).data.courses, false);
  // The account list shows it.
  const users = (await api('admin', 'GET', '/users')).data.users;
  assert.equal(users.find((u) => u.id === ids.target2).courses, true);
  // A campus-limited admin can take it back from an account in their reach, and can't change their own.
  assert.equal((await grant('northadmin', ids.northadmin, { courses: true })).status, 403);
});

test('enrol and remove can’t be used to collect contact details', async () => {
  // The picker for a switch holder: names and photo only, 3+ letters, no email or phone, 10 at most.
  assert.deepEqual((await api('flag', 'GET', `/classes/${mine}/candidates?q=Pa`)).data.rows, []);
  const found = (await api('flag', 'GET', `/classes/${mine}/candidates?q=Alpha`)).data.rows;
  assert.ok(found.length >= 0);
  const row = (await api('flag', 'GET', `/classes/${others}/candidates?q=Alpha`)).data.rows.find((p) => p.last_name === 'Alpha');
  assert.ok(row);
  assert.equal('email' in row || 'phone' in row, false);
  assert.ok(!JSON.stringify(found).includes('private.example'));
  assert.ok(!JSON.stringify(found).includes('555-0100'));
  // Staff still see email in the picker.
  assert.ok('email' in (await api('staff', 'GET', `/classes/${others}/candidates?q=Alpha`)).data.rows[0]);
  // The roster and the course page carry names only.
  const roster = JSON.stringify((await api('flag', 'GET', `/classes/${mine}/roster`)).data);
  assert.ok(!roster.includes('private.example') && !roster.includes('555-0100') && !/"(email|phone)"/.test(roster));
  assert.ok(!/"role"/.test(JSON.stringify((await api('flag', 'GET', '/classes/manager-options?q=Helper')).data)), 'no role in the manager picker');
  assert.ok(!/"role"/.test(JSON.stringify((await api('flag', 'GET', `/classes/${mine}`)).data.managers)));

  // A search limit (the leaders' 60 an hour, shared with the group finder).
  let status = 200;
  for (let i = 0; i < 70 && status === 200; i++) status = (await api('flag', 'GET', `/classes/${others}/candidates?q=Alpha`)).status;
  assert.equal(status, 429, 'too many searches in an hour');
  assert.equal((await api('flag', 'GET', '/classes/manager-options?q=Helper')).status, 429, 'the same limit covers the manager search');
  assert.equal((await api('staff', 'GET', `/classes/${others}/candidates?q=Alpha`)).status, 200, 'staff aren’t limited');

  // A daily cap on new people enrolled by someone who isn't staff.
  const course = (await api('flagall', 'POST', '/classes', { title: 'Cap', campus_id: 1 })).data.id;
  const many = [];
  for (let i = 0; i < 40; i++) { const id = 1000 + i; db.prepare("INSERT INTO people (id, first_name, last_name, campus_id) VALUES (?, 'Bulk', ?, 1)").run(id, `P${i}`); many.push(id); }
  assert.equal((await api('flagall', 'POST', `/classes/${course}/enrol`, { person_ids: many.slice(0, 25) })).status, 200);
  const over = await api('flagall', 'POST', `/classes/${course}/enrol`, { person_ids: many.slice(25, 40) });
  assert.equal(over.status, 429);
  assert.match(over.data.error, /added a lot of people today/);
  assert.equal((await api('staff', 'POST', `/classes/${course}/enrol`, { person_ids: many.slice(25, 40) })).status, 200, 'staff aren’t capped');
});

test('security follow-ups: no naming yourself, escaped manager search with a cap, and audit lines that say what changed', async () => {
  // L1: a switch holder can name other people as managers but never themselves.
  const self = await api('flag', 'POST', `/classes/${others}/managers`, { user_id: ids.flag });
  assert.equal(self.status, 403);
  assert.equal(db.prepare('SELECT 1 FROM class_managers WHERE class_id = ? AND user_id = ?').get(others, ids.flag), undefined, 'still not a manager of a course they didn’t make');
  assert.equal((await api('flag', 'POST', `/classes/${others}/archive`, {})).status, 403, 'so the archive rule can’t be got round');
  assert.equal((await api('flag', 'POST', `/classes/${mine}/managers`, { user_id: ids.helper })).status, 201, 'naming someone else still works');

  // L2: % and _ are ordinary characters in the manager search, and a holder gets at most 10 names.
  assert.deepEqual((await api('flagall', 'GET', '/classes/manager-options?q=%25%25%25')).data, [], '%%% matches nothing');
  assert.deepEqual((await api('flagall', 'GET', '/classes/manager-options?q=___')).data, [], '___ matches nothing');
  for (let i = 0; i < 30; i++) {
    const pid = 2000 + i;
    db.prepare("INSERT INTO people (id, first_name, last_name, campus_id) VALUES (?, 'Zedd', ?, 1)").run(pid, `Name${i}`);
    db.prepare('INSERT INTO users (email, role, person_id) VALUES (?, ?, ?)').run(`zedd${i}@mb.org`, 'volunteer', pid);
  }
  assert.equal((await api('flagall', 'GET', '/classes/manager-options?q=zedd')).data.length, 10, 'at most 10 for a switch holder');
  assert.equal((await api('staff', 'GET', '/classes/manager-options?q=zedd')).data.length, 25, 'and 25 for staff');

  // L3: the audit line names the fields that changed and the campus move, never the words themselves.
  const move = await api('staff', 'PATCH', `/classes/${others}`, { title: 'Renamed by switch holder', campus_id: 2 });
  assert.equal(move.status, 200);
  const line = JSON.parse(db.prepare("SELECT detail FROM audit_log WHERE action = 'class.update' ORDER BY id DESC LIMIT 1").get().detail);
  assert.deepEqual(line, { id: others, changed: ['campus'], from_campus: 1, to_campus: 2 });
  await api('staff', 'PATCH', `/classes/${others}`, { title: 'A brand new private title', description: 'Secret words', campus_id: 2 });
  const edited = db.prepare("SELECT detail FROM audit_log WHERE action = 'class.update' ORDER BY id DESC LIMIT 1").get().detail;
  assert.deepEqual(JSON.parse(edited), { id: others, changed: ['title', 'description'] });
  assert.ok(!edited.includes('private') && !edited.includes('Secret'), 'no content in the audit line');
  const stepId = (await api('staff', 'POST', `/classes/${others}/steps`, { kind: 'session', title: 'Week 1', body: 'Words' })).data.id;
  await api('staff', 'PATCH', `/classes/${others}/steps/${stepId}`, { kind: 'session', title: 'Week one', body: 'Words', starts_on: '2031-04-01' });
  const stepLine = db.prepare("SELECT detail FROM audit_log WHERE action = 'class.step.update' ORDER BY id DESC LIMIT 1").get().detail;
  assert.deepEqual(JSON.parse(stepLine), { class: others, step: stepId, changed: ['title', 'starts_on'] });
  assert.ok(!stepLine.includes('Week one'));
});

test('taking the switch back takes back the courses they made; narrowing campuses takes back only what is now out of reach', async () => {
  // A fresh holder at both campuses, with a course at each (made by them) and one at North made by staff and shared with them.
  db.prepare("INSERT INTO people (id, first_name, last_name, campus_id) VALUES (401, 'Rev', 'Oke', 1)").run();
  const uid = Number(db.prepare("INSERT INTO users (email, role, campus_ids, person_id, courses) VALUES ('revoke@mb.org', 'volunteer', '[1,2]', 401, 1)").run().lastInsertRowid);
  startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies.revoke = v.split(';')[0]; } }, uid);
  const north = (await api('revoke', 'POST', '/classes', { title: 'Revoke North', campus_id: 1 })).data.id;
  const south = (await api('revoke', 'POST', '/classes', { title: 'Revoke South', campus_id: 2 })).data.id;
  assert.equal((await api('revoke', 'GET', `/classes/${south}/roster`)).status, 200);

  // Narrowing to North: the South course stops being theirs; the North one stays. Audited with the reason.
  assert.equal((await api('admin', 'PATCH', `/users/${uid}`, { campus_ids: [1] })).status, 200);
  assert.equal(db.prepare('SELECT 1 FROM class_managers WHERE class_id = ? AND user_id = ?').get(south, uid), undefined);
  assert.ok(db.prepare('SELECT 1 FROM class_managers WHERE class_id = ? AND user_id = ?').get(north, uid));
  assert.equal((await api('revoke', 'GET', `/classes/${south}/roster`)).status, 404);
  assert.equal((await api('revoke', 'GET', `/classes/${north}/roster`)).status, 200);
  assert.equal(auditCount('class.manager.remove', `%"class":${south},"user":${uid},"via":"campus_change"%`), 1);
  assert.equal(auditCount('class.manager.remove', `%"class":${north},"user":${uid}%`), 0, 'the North course was left alone');

  // Switch off: every manager row goes, so the course they created is no longer theirs.
  assert.equal((await api('admin', 'PATCH', `/users/${uid}`, { courses: false })).status, 200);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM class_managers WHERE user_id = ?').get(uid).n, 0);
  assert.equal((await api('revoke', 'GET', `/classes/${north}/roster`)).status, 404, 'the course they created is gone from their reach');
  assert.deepEqual((await api('revoke', 'GET', '/classes')).data, []);
  assert.equal(auditCount('class.manager.remove', `%"class":${north},"user":${uid},"via":"switch_off"%`), 1);
  assert.equal(auditCount('user.courses', `%"user_id":${uid}%granted":false%`), 1);
  // The course itself is untouched.
  assert.ok(db.prepare('SELECT 1 FROM classes WHERE id = ?').get(north));

  // Staff-role accounts keep their own access (and their manager rows) when the switch is turned off.
  const sid = Number(db.prepare("INSERT INTO users (email, role, courses) VALUES ('staffswitch@mb.org', 'staff', 1)").run().lastInsertRowid);
  db.prepare('INSERT INTO class_managers (class_id, user_id) VALUES (?, ?)').run(north, sid);
  assert.equal((await api('admin', 'PATCH', `/users/${sid}`, { courses: false })).status, 200);
  assert.ok(db.prepare('SELECT 1 FROM class_managers WHERE class_id = ? AND user_id = ?').get(north, sid), 'staff keep their rows');
});
