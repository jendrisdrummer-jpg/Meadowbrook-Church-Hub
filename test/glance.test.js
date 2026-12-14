// Home's "Your church at a glance": one summary request, one card per area the account may open, and
// every number scoped like the page it summarises. The clock is fixed (Wed 18 Mar 2026), so nothing
// depends on today's date: the 30-day window is 17 Feb to 18 Mar, and last Sunday is 15 Mar.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { buildGlance } from '../server/glance.js';
import { glanceCard } from '../public/js/glance.js';
import { openDb } from '../server/db.js';
import { createApp } from '../server/index.js';
import { startSession } from '../server/auth.js';
import { glanceModel, slices, vsText } from '../public/js/glance-model.js';

const NOW = new Date('2026-03-18T15:00:00Z');
let server, base, db;
const cookies = {};

const get = async (who, url) => {
  const r = await fetch(`${base}/api${url}`, { headers: { cookie: cookies[who] } });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const cards = async (who, q = '') => {
  const r = await get(who, `/dashboard/glance${q}`);
  assert.equal(r.status, 200);
  return Object.fromEntries(r.body.cards.map((c) => [c.key, c]));
};

before(async () => {
  db = openDb(':memory:');
  server = createApp({ db, uploadDir: fs.mkdtempSync(path.join(os.tmpdir(), 'mb-gl-')), now: () => NOW }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  db.exec(`INSERT INTO campuses (id, name, short_name, timezone) VALUES (1, 'North', 'North', 'America/Chicago'), (2, 'South', 'South', 'America/Chicago');`);
  const make = (key, role, campuses, flags = '') => {
    // Plain volunteers are linked to an archived person (never counted); an unlinked one sees only public things.
    const pid = role === 'volunteer' && !flags ? db.prepare("INSERT INTO people (first_name, last_name, archived) VALUES (?, 'Acct', 1)").run(key).lastInsertRowid : null;
    const id = db.prepare(`INSERT INTO users (email, role, campus_ids, person_id${flags ? ', ' + flags.split('=')[0] : ''}) VALUES (?, ?, ?, ?${flags ? ', 1' : ''})`).run(`${key}@mb.org`, role, campuses, pid).lastInsertRowid;
    startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies[key] = v.split(';')[0]; } }, id);
  };
  make('admin', 'admin', null);
  make('finadmin', 'admin', null, 'finance=1');
  make('nstaff', 'staff', '[1]');
  make('sstaff', 'staff', '[2]');
  make('leader', 'leader', '[1]');
  make('volunteer', 'volunteer', null);
  make('coursemgr', 'volunteer', '[1]', 'courses=1');
  make('groupteam', 'volunteer', '[1]', 'life_groups=1');
  make('leaderfin', 'leader', '[1]', 'finance=1');
  make('volfin', 'volunteer', null, 'finance=1');

  // People: created inside (10 Mar, 18 Feb) and outside (16 Feb, 1 Jan) the window, at both campuses.
  const person = (first, campus, status, created, extra = 0) => db.prepare('INSERT INTO people (first_name, last_name, campus_id, status, created_at, archived) VALUES (?, ?, ?, ?, ?, ?)').run(first, 'T', campus, status, created, extra);
  person('A', 1, 'member', '2026-03-10 09:00:00'); person('B', 1, 'guest', '2026-02-18 09:00:00');
  person('C', 1, 'member', '2026-02-16 09:00:00'); person('D', 1, 'regular', '2026-01-01 09:00:00');
  person('E', 2, 'member', '2026-03-11 09:00:00'); person('F', 2, 'guest', '2026-03-12 09:00:00');
  person('G', 1, 'member', '2026-03-12 09:00:00', 1); // archived: never counted

  // Sundays: a headcount at North (15 Mar, 80) and at South (15 Mar, 30), nothing else.
  const svc = (campus, at) => Number(db.prepare('INSERT INTO services (campus_id, title, starts_at) VALUES (?, ?, ?)').run(campus, 'S', at).lastInsertRowid);
  const sn = svc(1, '2026-03-15T10:00'); const ss = svc(2, '2026-03-15T10:00');
  db.prepare('INSERT INTO headcounts (service_id, area, count) VALUES (?, ?, ?)').run(sn, 'main', 80);
  db.prepare('INSERT INTO headcounts (service_id, area, count) VALUES (?, ?, ?)').run(ss, 'main', 30);

  // Groups: two at North (one has a type), one at South, one church-wide.
  db.prepare('INSERT INTO groups (name, campus_id, group_type) VALUES (?, ?, ?)').run('N1', 1, 'Men');
  db.prepare('INSERT INTO groups (name, campus_id) VALUES (?, ?)').run('N2', 1);
  db.prepare('INSERT INTO groups (name, campus_id) VALUES (?, ?)').run('S1', 2);
  db.prepare('INSERT INTO groups (name, campus_id) VALUES (?, NULL)').run('Wide');
  db.prepare('INSERT INTO groups (name, campus_id, archived) VALUES (?, ?, 1)').run('Old', 1); // archived: never counted
  const pid = (n) => db.prepare('SELECT id FROM people WHERE first_name = ?').get(n).id;
  const gid = (n) => db.prepare('SELECT id FROM groups WHERE name = ?').get(n).id;
  for (const [g, p] of [['N1', 'A'], ['N1', 'B'], ['N2', 'C'], ['S1', 'E'], ['S1', 'F'], ['Wide', 'D']]) db.prepare('INSERT INTO group_members (group_id, person_id) VALUES (?, ?)').run(gid(g), pid(p));

  // Courses: one at North (A finished 1 Mar), one at South (E finished 2 Mar).
  const cls = (title, campus) => Number(db.prepare('INSERT INTO classes (title, campus_id) VALUES (?, ?)').run(title, campus).lastInsertRowid);
  const cn = cls('North course', 1); const cs = cls('South course', 2);
  for (const [c, p, done] of [[cn, 'A', '2026-03-01 10:00:00'], [cn, 'C', null], [cs, 'E', '2026-03-02 10:00:00']]) {
    db.prepare('INSERT INTO class_enrolments (class_id, person_id) VALUES (?, ?)').run(c, pid(p));
    if (done) db.prepare("INSERT INTO class_completions (class_id, person_id, completed_at, method) VALUES (?, ?, ?, 'manual')").run(c, pid(p), done);
  }

  // Outreach: connect cards (North 1 inside, South 1 inside, North 1 old), a form at each campus with responses.
  const card = (campus, at) => db.prepare('INSERT INTO connect_cards (campus_id, first_name, created_at) VALUES (?, ?, ?)').run(campus, 'X', at);
  card(1, '2026-03-05 10:00:00'); card(2, '2026-03-06 10:00:00'); card(1, '2026-01-05 10:00:00');
  const form = (slug, campus) => Number(db.prepare("INSERT INTO forms (slug, title, campus_id) VALUES (?, ?, ?)").run(slug, slug, campus).lastInsertRowid);
  const fn = form('north-form', 1); const fs2 = form('south-form', 2);
  for (const [f, at] of [[fn, '2026-03-07 10:00:00'], [fn, '2026-03-08 10:00:00'], [fs2, '2026-03-09 10:00:00']]) db.prepare("INSERT INTO form_responses (form_id, name, answers, created_at) VALUES (?, 'n', '{}', ?)").run(f, at);
  const ev = (title, campus, at) => db.prepare("INSERT INTO events (title, campus_id, starts_at, calendar_id) VALUES (?, ?, ?, (SELECT id FROM calendars WHERE name = 'Members'))").run(title, campus, at);
  ev('North picnic', 1, '2026-03-28T12:00'); ev('South picnic', 2, '2026-03-29T12:00'); ev('Old', 1, '2026-03-01T12:00');

  // Giving: 5000 in the window, 2000 before it.
  db.prepare("INSERT INTO gifts (name, amount_cents, status, given_on, method, source) VALUES ('G', 5000, 'succeeded', '2026-03-10', 'card', 'online')").run();
  db.prepare("INSERT INTO gifts (name, amount_cents, status, given_on, method, source) VALUES ('G', 2000, 'succeeded', '2026-01-20', 'card', 'online')").run();
});
after(() => server.close());

test('a volunteer with no extra switches gets no cards at all', async () => {
  const r = await get('volunteer', '/dashboard/glance');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.cards, []);
});

test('the request needs a sign-in and a campus the account may see', async () => {
  assert.equal((await fetch(`${base}/api/dashboard/glance`)).status, 401);
  assert.equal((await get('nstaff', '/dashboard/glance?campus_id=2')).status, 403);
  assert.equal((await get('admin', '/dashboard/glance?campus_id=2')).status, 200);
});

test('admin: every area except Giving (that needs the Finance flag, even for admins)', async () => {
  const c = await cards('admin');
  assert.deepEqual(Object.keys(c), ['people', 'sundays', 'grow', 'groups', 'outreach', 'online']);
  assert.equal(c.giving, undefined);
});

test('people: 30-day window, archived left out, status split', async () => {
  const p = (await cards('admin')).people;
  assert.equal(p.total, 6);
  assert.equal(p.new_30, 4); // A, B, E, F; C is a day before the window
  assert.deepEqual(p.by_status, { member: 3, regular: 1, guest: 2, inactive: 0 });
  assert.equal(p.can_add, true);
});

test('campus staff only get their own campus; a campus picked in the sidebar narrows further', async () => {
  const n = await cards('nstaff');
  assert.equal(n.people.total, 4);
  assert.equal(n.people.new_30, 2);
  assert.equal(n.sundays.latest.total, 80);
  assert.equal(n.outreach.cards_30, 1);
  assert.equal(n.outreach.forms_30, 2);
  assert.equal(n.outreach.events, 1); // North picnic only
  const s = await cards('sstaff');
  assert.equal(s.people.total, 2);
  assert.equal(s.sundays.latest.total, 30);
  assert.equal(s.outreach.forms_30, 1);
  const picked = await cards('admin', '?campus_id=2');
  assert.equal(picked.people.total, 2);
  assert.equal(picked.sundays.latest.total, 30);
  assert.equal(picked.outreach.total_30, 2);
});

test('groups: campus-limited staff do not count other campuses or church-wide groups they are not in', async () => {
  const all = (await cards('admin')).groups;
  assert.equal(all.groups, 4);
  const n = (await cards('nstaff')).groups;
  assert.equal(n.groups, 2); // North's two; "Wide" has no campus and nstaff is not in it
  assert.equal(n.people, 3);
  assert.deepEqual(n.by_type, []); // the church has set no group types
});

test('Life groups team: only the groups card, and only their campus plus church-wide', async () => {
  const c = await cards('groupteam');
  assert.deepEqual(Object.keys(c), ['groups']);
  assert.equal(c.groups.groups, 3); // N1, N2 and the church-wide group
});

test('course managers get Grow limited to their campus, and nothing else', async () => {
  const c = await cards('coursemgr');
  assert.deepEqual(Object.keys(c), ['grow']);
  assert.equal(c.grow.courses.finished_30, 1);
  assert.equal(c.grow.courses.in_courses, 2);
  assert.equal(c.grow.studies, null);
  assert.equal(c.grow.courses.can_add, true);
});

test('leaders get People and Sundays only', async () => {
  const c = await cards('leader');
  assert.deepEqual(Object.keys(c), ['people', 'sundays']);
  assert.equal(c.people.can_add, false);
  assert.equal(c.people.total, 4);
});

test('Giving appears only with the Finance flag, and counts the window', async () => {
  const c = await cards('finadmin');
  assert.equal(c.giving.total_cents, 5000);
  assert.equal(c.giving.gifts, 1);
  assert.equal(c.giving.prev_cents, 2000);
  assert.equal(c.giving.weeks.length, 8);
  assert.equal((await cards('nstaff')).giving, undefined);
});

test('the weekly lists are 8 Sundays, oldest first, ending on the clock’s week', async () => {
  const o = (await cards('admin')).outreach;
  assert.equal(o.weeks.length, 8);
  assert.equal(o.weeks[7].week, '2026-03-15');
  assert.equal(o.weeks[0].week, '2026-01-25');
  assert.equal(o.weeks.find((w) => w.week === '2026-03-01').n, 3); // cards on 5 and 6 Mar, form on 7 Mar
  assert.equal(o.weeks.find((w) => w.week === '2026-03-08').n, 2); // forms on 8 and 9 Mar
});

// ---------------------------------------------------------------- the front end's model
const ctx = { me: {}, groupOne: 'Life group', groupMany: 'Life groups', courseOne: 'Course', courseMany: 'Courses', fmtDate: (d) => d };

test('every chart has a text alternative that spells out its numbers', () => {
  const m = glanceModel({ key: 'people', new_30: 4, total: 6, by_status: { member: 3, regular: 1, guest: 2, inactive: 0 }, can_add: true }, ctx);
  assert.equal(m.chart.alt, 'People by status: members 3, guests 2 and regulars 1.');
  const o = glanceModel({ key: 'outreach', total_30: 4, cards_30: 1, forms_30: 3, prev_30: 2, weeks: [{ n: 0 }, { n: 2 }, { n: 5 }], events: 0, next_event: null }, ctx);
  assert.equal(o.chart.alt, 'Form responses and connect cards each week: 0, 2, 5.');
  assert.equal(o.secondary, 'No events coming up · ↑ 100% vs the 30 days before');
});

test('quick actions: at most three, and only ones this account can use', () => {
  const people = { key: 'people', new_30: 0, total: 0, by_status: {}, can_add: false };
  assert.deepEqual(glanceModel(people, ctx).actions.map((a) => a.label), ['All people', 'Guests']);
  assert.deepEqual(glanceModel({ ...people, can_add: true }, ctx).actions.map((a) => a.label), ['All people', 'Guests', 'Add a person']);
  const online = { key: 'online', added_30: 2, total: 10, needs_look: 0, views_30: 0, days: [] };
  assert.deepEqual(glanceModel(online, ctx).actions.map((a) => a.label), ['Media stats', 'Media']);
  assert.deepEqual(glanceModel(online, { ...ctx, me: { appEditor: true, siteEditor: true } }).actions.map((a) => a.label), ['Media stats', 'Media', 'App']);
});

test('the church’s own words are used for groups and courses', () => {
  const g = glanceModel({ key: 'groups', people: 3, groups: 2, by_type: [], label: 'Life groups', can_add: true }, ctx);
  assert.equal(g.title, 'Life groups');
  assert.deepEqual(g.actions.map((a) => a.label), ['All life groups', 'Add a life group']);
  const k = glanceModel({ key: 'grow', courses: { in_courses: 2, finished_30: 1, running: 1, can_add: true }, studies: null }, { ...ctx, courseOne: 'Class', courseMany: 'Classes' });
  assert.deepEqual(k.actions.map((a) => a.label), ['Classes', 'Add a class']);
});

test('groups card: the headline is the number of groups, with people from the Hub underneath', () => {
  const m = glanceModel({ key: 'groups', people: 12, groups: 6, by_type: [], label: 'Life groups', can_add: false }, ctx);
  assert.equal(m.big, '6');
  assert.equal(m.label, 'life groups meeting');
  assert.equal(m.secondary, '12 people from the Hub');
  const one = glanceModel({ key: 'groups', people: 1, groups: 1, by_type: [], label: 'Life groups' }, ctx);
  assert.equal(one.label, 'life group meeting');
  assert.equal(one.secondary, '1 person from the Hub');
  assert.equal(glanceModel({ key: 'groups', people: 0, groups: 2, by_type: [] }, ctx).secondary, '');
});

test('no empty filler: a card with nothing to say is dropped', () => {
  assert.equal(glanceModel({ key: 'sundays', latest: null, weeks: [], spots: { needed: 0, filled: 0 } }, ctx), null);
  assert.equal(glanceModel({ key: 'online', added_30: 0, total: 0, needs_look: 0, views_30: 0, days: [] }, ctx), null);
  assert.equal(glanceModel({ key: 'groups', people: 0, groups: 0, by_type: [] }, ctx), null);
});

test('donut slices fold the smallest into Other, and change text handles a zero baseline', () => {
  const s = slices(['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((name, i) => ({ name, n: 10 - i })));
  assert.equal(s.length, 4); // the warning colour is never a category colour, so four slices at most
  assert.equal(s[3].name, 'Other');
  assert.equal(s[3].n, 7 + 6 + 5 + 4);
  assert.equal(vsText(5, 0), '');
  assert.equal(vsText(5, 5), 'same as the 30 days before');
});

test('flag holders below staff get their area’s card, matching that page’s own guard', async () => {
  assert.deepEqual(Object.keys(await cards('leaderfin')), ['people', 'sundays', 'giving']);
  assert.deepEqual(Object.keys(await cards('volfin')), ['giving']);
});

test('campus_id must be one whole number: "all" and a repeated value are 400', async () => {
  assert.equal((await get('admin', '/dashboard/glance?campus_id=all')).status, 400);
  assert.equal((await get('admin', '/dashboard/glance?campus_id=1&campus_id=2')).status, 400);
});

test('campus-limited staff do not count responses on church-wide forms', async () => {
  const wide = Number(db.prepare("INSERT INTO forms (slug, title, campus_id) VALUES ('wide-form', 'wide', NULL)").run().lastInsertRowid);
  db.prepare("INSERT INTO form_responses (form_id, name, answers, created_at) VALUES (?, 'n', '{}', '2026-03-10 10:00:00')").run(wide);
  assert.equal((await cards('nstaff')).outreach.forms_30, 2);
  assert.equal((await cards('admin')).outreach.forms_30, 4);
});

test('Sundays uses the campus’s own today: Saturday 8 PM Central picks the Sunday before', () => {
  db.prepare("INSERT INTO services (campus_id, title, starts_at) VALUES (1, 'S', '2026-03-08T10:00')").run();
  const sid = db.prepare("SELECT id FROM services WHERE starts_at = '2026-03-08T10:00'").get().id;
  db.prepare("INSERT INTO headcounts (service_id, area, count) VALUES (?, 'main', 55)").run(sid);
  const admin = { id: 1, role: 'admin', campusIds: null, finance: false };
  // 8 PM Saturday 14 Mar in Chicago is already Sunday 15 Mar in UTC; the 15th has not happened yet there.
  const utc = new Date('2026-03-15T01:00:00Z');
  const c = buildGlance(db, admin, { campusId: null, today: '2026-03-14', at: utc, spots: () => ({ needed: 0, filled: 0 }) }).find((x) => x.key === 'sundays');
  assert.equal(c.latest.week, '2026-03-08');
  assert.equal(c.latest.total, 55);
});

test('attendanceSummary can skip the list of years, and the request cannot ask for that', async () => {
  const { attendanceSummary } = await import('../server/routes/checkin.js');
  const admin = { id: 1, role: 'admin', campusIds: null };
  assert.deepEqual(attendanceSummary(db, admin, { weeks: 4 }, NOW, { years: false }).years, []);
  assert.deepEqual(attendanceSummary(db, admin, { weeks: 4 }, NOW).years, [2026]);
  const r = await get('admin', '/attendance/summary?weeks=4&years=false');
  assert.deepEqual(r.body.years, [2026]);
});

test('giving says so when Home is filtered to one campus', () => {
  const g = { key: 'giving', total_cents: 5000, gifts: 1, givers: 1, prev_cents: 0, weeks: [{ n: 0 }, { n: 5000 }, { n: 0 }] };
  assert.equal(glanceModel(g, { ...ctx, filtered: true }).scope, 'Whole church');
  assert.equal(glanceModel(g, ctx).scope, '');
});

test('a group type with markup comes out escaped', () => {
  const m = glanceModel({ key: 'groups', people: 3, groups: 2, by_type: [{ name: '<img onerror=x>', n: 2 }], label: 'Life groups', can_add: false }, ctx);
  const out = String(glanceCard(m));
  assert.ok(!out.includes('<img onerror=x>'));
  assert.ok(out.includes('&lt;img onerror=x&gt;'));
});

test('no big zeros: the next real fact, or one plain sentence', () => {
  const grow = glanceModel({ key: 'grow', courses: { in_courses: 8, finished_30: 0, running: 1, can_add: false }, studies: null }, ctx);
  assert.equal(grow.big, '8');
  assert.equal(grow.label, 'people in 1 course');
  assert.equal(glanceModel({ key: 'giving', total_cents: 0, gifts: 0, givers: 0, prev_cents: 0, weeks: [] }, ctx).sentence, 'No gifts recorded in the last 30 days.');
  assert.equal(glanceModel({ key: 'grow', courses: { in_courses: 0, finished_30: 0, running: 0, can_add: false }, studies: null }, ctx).sentence.length > 0, true);
});

test('people: the big number is the total when everyone is new (or no one is), else the 30-day count', () => {
  const by = { member: 3, regular: 1, guest: 2, inactive: 0 };
  const same = glanceModel({ key: 'people', new_30: 6, total: 6, by_status: by, can_add: false }, ctx);
  assert.deepEqual([same.big, same.label], ['6', 'people']);
  const none = glanceModel({ key: 'people', new_30: 0, total: 6, by_status: by, can_add: false }, ctx);
  assert.deepEqual([none.big, none.label], ['6', 'people']);
  const some = glanceModel({ key: 'people', new_30: 4, total: 6, by_status: by, can_add: false }, ctx);
  assert.deepEqual([some.big, some.label], ['4', 'new in the last 30 days']);
  assert.equal(some.chart.caption, 'All 6 people');
});

test('a sparkline needs at least two weeks with something in them', () => {
  const o = (weeks) => glanceModel({ key: 'outreach', total_30: 3, cards_30: 3, forms_30: 0, prev_30: 0, weeks: weeks.map((n) => ({ n })), events: 0, next_event: null }, ctx);
  assert.equal(o([0, 0, 0, 0]).chart, null);
  assert.equal(o([0, 0, 3, 0]).chart, null);
  assert.equal(o([0, 1, 3, 0]).chart.kind, 'spark');
});

test('Sundays no longer repeats the open-spots line', () => {
  const m = glanceModel({ key: 'sundays', latest: { week: '2026-03-15', total: 80, prev_total: 0 }, is_last_sunday: true, weeks: [{ total: 80 }], spots: { needed: 4, filled: 1 } }, ctx);
  assert.equal(m.secondary, '');
});
