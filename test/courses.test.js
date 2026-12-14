// Courses (the Classes feature under the church's own word): the label setting, where it shows,
// search, people merge, and migration 44 on a database that already has Bible studies. Own database
// and a fixed clock, so nothing here depends on today's date.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { openDb, SCHEMA_VERSION } from '../server/db.js';
import { createApp } from '../server/index.js';
import { startSession } from '../server/auth.js';
import { courseLabels, cleanLabel, lowerLabel } from '../server/classes.js';
import { UNDO_57 } from './fixtures/undo-57.js';

let base, db, upDir, server;
const cookies = {};
const ids = {};

before(async () => {
  db = openDb(':memory:');
  upDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-courses-'));
  server = createApp({ db, uploadDir: upDir, now: () => new Date('2031-03-08T18:00:00Z') }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  db.exec("INSERT INTO campuses (id, name, short_name, timezone) VALUES (1, 'North Campus', 'North', 'America/Chicago'), (2, 'South Campus', 'South', 'America/Chicago')");
  for (const [id, f, l, c] of [[101, 'Pat', 'One', 1], [102, 'Pat', 'Dup', 1], [104, 'Mo', 'Manager', 1], [105, 'Una', 'Other', 1], [106, 'Vee', 'Volunteer', 1]]) {
    db.prepare('INSERT INTO people (id, first_name, last_name, campus_id) VALUES (?, ?, ?, ?)').run(id, f, l, c);
  }
  for (const [key, role, person] of [['admin', 'admin', null], ['staff', 'staff', null], ['vol', 'volunteer', 106], ['mgr', 'volunteer', 104], ['p1', 'volunteer', 101]]) {
    const id = db.prepare('INSERT INTO users (email, role, person_id) VALUES (?, ?, ?)').run(`${key}@mb.org`, role, person).lastInsertRowid;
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

test('the label has defaults, tidies what an admin types, and is only the admin’s to change', async () => {
  assert.deepEqual(courseLabels(db), { one: 'Course', many: 'Courses', oneLc: 'course', manyLc: 'courses' });
  // Everyone signed in reads it with the other settings; the app config (public) carries it too.
  const s = await api('vol', 'GET', '/settings');
  assert.equal(s.data.course_label, 'Course');
  assert.equal(s.data.course_label_plural, 'Courses');
  const app = await api(null, 'GET', '/app/config');
  assert.equal(app.data.course_label, 'Course');
  assert.equal(app.data.course_label_plural, 'Courses');

  for (const who of [null, 'vol', 'mgr', 'staff']) {
    const out = await api(who, 'PATCH', '/settings', { course_label: 'Nope' });
    assert.ok([401, 403].includes(out.status), `${who} refused`);
  }
  assert.equal(courseLabels(db).one, 'Course');
  assert.equal((await api('admin', 'PATCH', '/settings', { course_label: 5 })).status, 400, 'a number is not a word');

  assert.equal((await api('admin', 'PATCH', '/settings', { course_label: '  <b>Class</b>  ', course_label_plural: 'Classes' })).status, 200);
  assert.deepEqual(courseLabels(db), { one: 'b Class /b', many: 'Classes', oneLc: 'b Class /b', manyLc: 'classes' }, 'angle brackets become spaces');
  // Markup characters are stripped to spaces, and the label is one short line.
  assert.equal(cleanLabel('<script>x</script>', 'Course'), 'script x /script');
  assert.equal(cleanLabel('a'.repeat(100), 'Course').length, 30);
  assert.equal(cleanLabel('line\none', 'Course'), 'line one');
  // Blank puts the default back.
  assert.equal((await api('admin', 'PATCH', '/settings', { course_label: '', course_label_plural: '   ' })).status, 200);
  assert.deepEqual(courseLabels(db), { one: 'Course', many: 'Courses', oneLc: 'course', manyLc: 'courses' });
  // Mid-sentence form leaves a word with its own capitals alone.
  assert.equal(lowerLabel('Course'), 'course');
  assert.equal(lowerLabel('TEAM'), 'TEAM');
  assert.equal(lowerLabel('LifeGroup'), 'LifeGroup');
});

test('messages people read use the church’s word; routes keep the old name', async () => {
  assert.equal((await api('staff', 'GET', '/classes/9999')).data.error, 'That course wasn’t found.');
  await api('admin', 'PATCH', '/settings', { course_label: 'Pathway', course_label_plural: 'Pathways' });
  assert.equal((await api('staff', 'GET', '/classes/9999')).data.error, 'That pathway wasn’t found.');
  const made = await api('staff', 'POST', '/classes', { title: 'Basics', campus_id: null });
  assert.equal(made.status, 201);
  await api('staff', 'POST', `/classes/${made.data.id}/archive`, {});
  const enrol = await api('staff', 'POST', `/classes/${made.data.id}/enrol`, { person_ids: [101] });
  assert.equal(enrol.status, 400);
  assert.equal(enrol.data.error, 'This pathway is archived. Bring it back before adding people.');
  assert.equal((await api(null, 'GET', '/app/config')).data.course_label_plural, 'Pathways');
  await api('admin', 'PATCH', '/settings', { course_label: '', course_label_plural: '' });
});

test('search lists a course only to staff who run it and to its named managers', async () => {
  const a = (await api('staff', 'POST', '/classes', { title: 'Life Group Training', campus_id: null })).data.id;
  const b = (await api('staff', 'POST', '/classes', { title: 'Life Group Refresher', campus_id: null })).data.id;
  assert.equal((await api('staff', 'POST', `/classes/${a}/managers`, { user_id: ids.mgr })).status, 201);
  const groups = async (who) => (await api(who, 'GET', '/search?q=life%20group')).data.groups.find((g) => g.key === 'courses');
  const staff = await groups('staff');
  assert.equal(staff.label, 'Courses');
  assert.deepEqual(staff.items.map((i) => i.title).sort(), ['Life Group Refresher', 'Life Group Training']);
  assert.equal(staff.items[0].href.startsWith('/classes/'), true);
  const mgr = await groups('mgr');
  assert.deepEqual(mgr.items.map((i) => i.title), ['Life Group Training'], 'a manager finds only their own');
  assert.equal(await groups('vol'), undefined, 'a volunteer finds none');
  assert.equal(await groups('p1'), undefined, 'enrolled people use the app, not hub search');
  assert.ok(b);
});

test('merging a duplicate person moves their course enrolments, progress and finished records', async () => {
  const mk = async (title) => (await api('staff', 'POST', '/classes', { title, campus_id: null })).data.id;
  const only = await mk('Only the duplicate');
  const both = await mk('Both were in this');
  const step = async (cid, title) => (await api('staff', 'POST', `/classes/${cid}/steps`, { kind: 'session', title })).data.id;
  const sOnly = await step(only, 'Week 1');
  const sBoth1 = await step(both, 'Week 1');
  const sBoth2 = await step(both, 'Week 2');
  await api('staff', 'POST', `/classes/${only}/enrol`, { person_ids: [102] });
  await api('staff', 'POST', `/classes/${both}/enrol`, { person_ids: [101, 102] });
  await api('staff', 'POST', `/classes/${only}/steps/${sOnly}/attendance`, { person_ids: [102], present: true });
  await api('staff', 'POST', `/classes/${both}/steps/${sBoth1}/attendance`, { person_ids: [101], present: true });
  await api('staff', 'POST', `/classes/${both}/steps/${sBoth2}/attendance`, { person_ids: [102], present: true });
  // Attending the only step finished that course for the duplicate.
  assert.equal(db.prepare('SELECT COUNT(*) n FROM class_completions WHERE person_id = 102 AND revoked_at IS NULL').get().n, 1);

  const merged = await api('admin', 'POST', '/people/101/merge', { duplicate_id: 102 });
  assert.equal(merged.status, 200, JSON.stringify(merged.data));

  const roster = async (cid) => (await api('staff', 'GET', `/classes/${cid}/roster`)).data;
  const r1 = await roster(only);
  assert.deepEqual(r1.people.map((p) => p.person_id), [101], 'the enrolment moved to the kept person');
  assert.equal(r1.people[0].steps[sOnly].state, 'done');
  assert.ok(r1.people[0].completion, 'the finished record followed');
  const r2 = await roster(both);
  assert.deepEqual(r2.people.map((p) => p.person_id), [101], 'one enrolment, not two');
  assert.equal(r2.people[0].steps[sBoth1].state, 'done', 'the kept person’s own progress stays');
  assert.equal(r2.people[0].steps[sBoth2].state, 'done', 'the duplicate’s progress filled the gap');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM class_enrolments WHERE person_id = 102').get().n, 0);
  // The kept person's account sees it in the app.
  assert.equal((await api('p1', 'GET', '/me/classes')).data.length, 2);
});

test('migration 44 adds the course tables after Bible studies and the index migrations', () => {
  assert.ok(SCHEMA_VERSION >= 44, 'the course tables are the 44th migration (milestone-1 ended at 43); later ones may follow');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-m44-'));
  const file = path.join(dir, 'x.db');
  try {
    let d = openDb(file);
    for (const t of ['classes', 'class_steps', 'class_managers', 'class_enrolments', 'class_progress', 'class_completions', 'studies', 'checkin_events']) {
      assert.ok(d.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t), `${t} exists`);
    }
    d.prepare("INSERT INTO classes (title) VALUES ('Kept')").run();
    // A database behind at 43 gets 44 (and anything after it) on the next start, and nothing else changes.
    d.exec(UNDO_57 + '; DROP TABLE calendar_source_events; DROP TABLE calendar_sources; DROP TABLE media_views; DROP TABLE study_sessions; DROP TABLE serving_rule_services; DROP TABLE serving_rules; ALTER TABLE assignments DROP COLUMN outside_rule; ALTER TABLE teams DROP COLUMN members_set_rules; DROP TABLE site_assets; DROP TABLE site_publishes; DROP TABLE site_pages; ALTER TABLE users DROP COLUMN app_layout; ALTER TABLE users DROP COLUMN deletion_requested_at; ALTER TABLE users DROP COLUMN site_editor; ALTER TABLE groups DROP COLUMN group_type; ALTER TABLE users DROP COLUMN life_groups; ALTER TABLE users DROP COLUMN courses; DROP TABLE class_completions; DROP TABLE class_progress; DROP TABLE class_enrolments; DROP TABLE class_managers; DROP TABLE class_steps; DROP TABLE classes; PRAGMA user_version = 43');
    d.close();
    d = openDb(file);
    assert.equal(d.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION);
    assert.equal(d.prepare('SELECT COUNT(*) n FROM classes').get().n, 0);
    assert.ok(d.prepare("SELECT 1 FROM sqlite_master WHERE name = 'study_materials'").get(), 'Bible studies untouched');
    d.close();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
