// Home's Bible studies glance card: last week's sessions and people, visibility, campus scoping. Fixed clock
// (Wed 18 Mar 2026: this week starts Sun 15 Mar, last week is Sun 8 to Sat 14 Mar).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { openDb } from '../server/db.js';
import { createApp } from '../server/index.js';
import { startSession } from '../server/auth.js';
import { glanceModel } from '../public/js/glance-model.js';

const NOW = new Date('2026-03-18T15:00:00Z');
let server, base, db;
const cookies = {};
const P = {};

before(async () => {
  db = openDb(':memory:');
  server = createApp({ db, uploadDir: fs.mkdtempSync(path.join(os.tmpdir(), 'mb-gs-')), now: () => NOW }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  db.exec(`INSERT INTO campuses (id, name, short_name, timezone) VALUES (1, 'North', 'North', 'America/Chicago'), (2, 'South', 'South', 'America/Chicago');`);
  const make = (key, role, campuses, flag = '') => {
    const id = db.prepare(`INSERT INTO users (email, role, campus_ids${flag ? `, ${flag}` : ''}) VALUES (?, ?, ?${flag ? ', 1' : ''})`).run(`${key}@mb.org`, role, campuses).lastInsertRowid;
    startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies[key] = v.split(';')[0]; } }, id);
  };
  make('admin', 'admin', null); make('nstaff', 'staff', '[1]'); make('sstaff', 'staff', '[2]');
  make('coord', 'volunteer', null, 'studies'); make('coursemgr', 'volunteer', '[1]', 'courses'); make('leader', 'leader', '[1]'); make('vol', 'volunteer', null);
  for (const n of ['t1', 't2', 't3', 's1', 's2', 's3', 's4']) P[n] = Number(db.prepare("INSERT INTO people (first_name, last_name) VALUES (?, 'T')").run(n).lastInsertRowid);
  const mat = Number(db.prepare("INSERT INTO study_materials (title) VALUES ('Foundations')").run().lastInsertRowid);
  const study = (campus, status = 'active') => Number(db.prepare('INSERT INTO studies (material_id, campus_id, started_on, status) VALUES (?, ?, ?, ?)').run(mat, campus, '2026-01-05', status).lastInsertRowid);
  const north1 = study(1); const north2 = study(1); const south = study(2); study(1, 'finished');
  const sess = (studyId, on, teacher, students) => db.prepare('INSERT INTO study_sessions (study_id, held_on, students, logged_for) VALUES (?, ?, ?, ?)')
    .run(studyId, on, JSON.stringify(students.map((n) => ({ id: P[n], name: n }))), P[teacher]);
  // Last week (8 to 14 Mar), edges included: Sunday 8th and Saturday 14th both count.
  sess(north1, '2026-03-08', 't1', ['s1', 's2']);
  sess(north1, '2026-03-14', 't1', ['s1']);
  sess(north2, '2026-03-10', 't2', ['s3']);
  sess(south, '2026-03-11', 't3', ['s4', 's1']);
  // Outside last week: the Saturday before, and this week so far (15 Mar on).
  sess(north1, '2026-03-07', 't1', ['s2']);
  sess(north1, '2026-03-16', 't1', ['s2']);
});
after(() => server.close());

const glance = async (who, q = '') => {
  const res = await fetch(`${base}/api/dashboard/glance${q}`, { headers: { cookie: cookies[who] } });
  return { status: res.status, cards: Object.fromEntries(((await res.json()).cards || []).map((c) => [c.key, c])) };
};

test('Bible studies card: last week’s sessions and people, counted from Sunday to Saturday', async () => {
  const s = (await glance('admin')).cards.grow.studies;
  assert.equal(s.sessions.last_week.count, 4);
  assert.equal(s.sessions.last_week.start, '2026-03-08');
  assert.equal(s.sessions.last_week.end, '2026-03-14');
  // t1, t2, t3 (teachers) and s1, s2, s3, s4 (students), each once.
  assert.equal(s.sessions.last_week.people, 7);
  assert.equal(s.sessions.active, 3, 'the finished study is not going');
  assert.equal(s.sessions.weeks.length, 8);
  assert.deepEqual(s.sessions.weeks.slice(-2).map((w) => [w.week, w.n]), [['2026-03-01', 1], ['2026-03-08', 4]], 'the chart ends at last week; this week so far is not in it');
});

test('Bible studies card: the same visibility and campus rule as the Bible studies page', async () => {
  assert.equal((await glance('nstaff')).cards.grow.studies.sessions.last_week.count, 3, 'North only');
  assert.equal((await glance('nstaff')).cards.grow.studies.sessions.active, 2);
  assert.equal((await glance('sstaff')).cards.grow.studies.sessions.last_week.count, 1, 'South only');
  assert.equal((await glance('admin', '?campus_id=2')).cards.grow.studies.sessions.last_week.count, 1, 'a campus picked in the sidebar is strict');
  assert.equal((await glance('nstaff', '?campus_id=2')).status, 403);
  const coord = (await glance('coord')).cards.grow;
  assert.equal(coord.studies.sessions.last_week.count, 4, 'the coordinator switch opens the page, any campus');
  assert.equal(coord.courses, null);
  // Whoever the page refuses gets no studies numbers: the course manager keeps a courses-only card, a leader or volunteer none.
  assert.equal((await glance('coursemgr')).cards.grow?.studies ?? null, null);
  assert.equal((await glance('leader')).cards.grow, undefined);
  assert.equal((await glance('vol')).cards.grow, undefined);
});

test('Bible studies card wording: headline, second line, courses link; kind when nothing was logged', () => {
  const ctx = { courseOne: 'Course', courseMany: 'Courses', fmtDate: (d) => d };
  const wk = [0, 0, 1, 2, 3, 2, 1, 4].map((n, i) => ({ week: `w${i}`, n }));
  const full = glanceModel({ key: 'grow', courses: { in_courses: 3, finished_30: 0, running: 1, can_add: false }, studies: { active: 2, finished_30: 0, sessions: { last_week: { count: 14, people: 22 }, weeks: wk, active: 2 } } }, ctx);
  assert.equal(full.title, 'Bible studies');
  assert.equal(full.big, '14');
  assert.equal(full.label, 'sessions · 22 people last week');
  assert.match(full.secondary, /^2 studies going/);
  assert.deepEqual(full.actions.map((a) => a.label), ['Bible studies', 'Courses']);
  assert.equal(full.chart.kind, 'spark');
  const one = glanceModel({ key: 'grow', courses: null, studies: { active: 1, finished_30: 0, sessions: { last_week: { count: 1, people: 1 }, weeks: wk, active: 1 } } }, ctx);
  assert.equal(one.label, 'session · 1 person last week');
  const quiet = glanceModel({ key: 'grow', courses: null, studies: { active: 2, finished_30: 0, sessions: { last_week: { count: 0, people: 0 }, weeks: wk, active: 2 } } }, ctx);
  assert.equal(quiet.big, '2', 'never a big 0');
  assert.match(quiet.secondary, /No sessions logged last week/);
  const none = glanceModel({ key: 'grow', courses: null, studies: { active: 0, finished_30: 0, sessions: { last_week: { count: 0, people: 0 }, weeks: wk, active: 0 } } }, ctx);
  assert.ok(none.sentence.length > 0);
  // The courses-only variant (a course manager) is the old Grow card.
  assert.equal(glanceModel({ key: 'grow', courses: { in_courses: 8, finished_30: 0, running: 1, can_add: false }, studies: null }, ctx).title, 'Grow');
});
