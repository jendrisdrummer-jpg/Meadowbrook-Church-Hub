// Calendar V1 PR 1: the Hub's own calendar. Who may see an event (the one access function), who may add and change one
// (only Calendar editors), suggestions and their review, repeats, private events, campus limits, and an event that is not
// released yet (it must be gone on every path). Dates are fixed in 2027 and 2099; nothing here depends on today.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { openDb, setSetting } from '../server/db.js';
import { createApp } from '../server/index.js';
import { startSession } from '../server/auth.js';
import { teamCalendar, buildRule, repeatOf } from '../server/calendar-events.js';

let db, server, base;
const cookies = {};
const ids = {};
const run = (sql, ...args) => Number(db.prepare(sql).run(...args).lastInsertRowid);
const clock = Date.parse('2027-01-10T15:00:00Z');

before(async () => {
  db = openDb(':memory:');
  server = createApp({ db, uploadDir: fs.mkdtempSync(path.join(os.tmpdir(), 'mb-calhub-')), now: () => new Date(clock) }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  db.exec("INSERT INTO campuses (id, name, short_name, timezone) VALUES (1, 'North', 'North', 'America/Chicago'), (2, 'South', 'South', 'America/Chicago')");
  ids.teamPastoral = run("INSERT INTO teams (name) VALUES ('Pastoral')");
  ids.teamYouth = run("INSERT INTO teams (name) VALUES ('Youth')");
  const person = (name, { status = 'member', campus = 1, household = null } = {}) => run('INSERT INTO people (first_name, last_name, status, campus_id, household_id) VALUES (?, ?, ?, ?, ?)', name, 'Test', status, campus, household);
  const hh = run("INSERT INTO households (name) VALUES ('Parents')");
  // [key, role, campus list, person?, flags]
  const accounts = [['admin', 'admin', null, true], ['adminN', 'admin', '[1]', true], ['editor', 'staff', null, true, 'calendar_editor'], ['editorV', 'volunteer', null, true, 'calendar_editor'],
    ['editorN', 'staff', '[1]', true, 'calendar_editor'], ['staff', 'staff', null, true], ['staffN', 'staff', '[1]', true], ['leader', 'leader', null, true], ['vol', 'volunteer', null, true],
    ['youth', 'volunteer', null, true], ['parent', 'volunteer', null, true], ['waiting', 'volunteer', null, false], ['other', 'staff', null, true]];
  for (const [key, role, campuses, linked, flag] of accounts) {
    const pid = linked ? person(key, { household: key === 'parent' ? hh : null }) : null;
    ids[`p_${key}`] = pid;
    ids[key] = run(`INSERT INTO users (email, role, campus_ids, person_id${flag ? `, ${flag}` : ''}) VALUES (?, ?, ?, ?${flag ? ', 1' : ''})`, `${key}@mb.org`, role, campuses, pid);
    startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies[key] = v.split(';')[0]; } }, ids[key]);
  }
  run('INSERT INTO team_members (team_id, person_id) VALUES (?, ?)', ids.teamYouth, ids.p_youth);
  // The parent's child is on the Youth team (the households rule is for a later PR; this only proves the parent is not on it).
  const kid = person('Kid', { household: hh });
  run('INSERT INTO team_members (team_id, person_id) VALUES (?, ?)', ids.teamYouth, kid);
  ids.youthCal = teamCalendar(db, ids.teamYouth);
  ids.pastoralCal = teamCalendar(db, ids.teamPastoral);
  ids.church = db.prepare("SELECT id FROM calendars WHERE name = 'Church events'").get().id;
  ids.members = db.prepare("SELECT id FROM calendars WHERE name = 'Members'").get().id;
});

after(() => server.close());

async function api(who, method, url, body, headers = {}) {
  const res = await fetch(`${base}/api${url}`, { method, headers: { 'content-type': 'application/json', 'x-mb': '1', ...(who ? { cookie: cookies[who] } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data = text;
  try { data = JSON.parse(text); } catch { /* text */ }
  return { status: res.status, data };
}
const make = async (who, extra = {}) => {
  const r = await api(who, 'POST', '/calendar/events', { title: 'Event', starts_at: '2027-03-06T10:00', status: 'live', calendar_id: ids.church, ...extra });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
};
const month = (who, q = 'from=2027-03-01&to=2027-03-31') => api(who, 'GET', `/calendar?${q}`);
const titles = (r) => r.data.events.map((e) => e.title);
const audits = (action) => db.prepare('SELECT * FROM audit_log WHERE action = ?').all(action);

// ---------------------------------------------------------------- the editor switch
test('the Calendar editor switch: only church-wide admins grant it, it is audited, and admins always have it', async () => {
  assert.equal((await api('admin', 'GET', '/me')).data.calendarEditor, true);
  assert.equal((await api('editor', 'GET', '/me')).data.calendarEditor, true);
  assert.equal((await api('staff', 'GET', '/me')).data.calendarEditor, false);
  const grant = (who, id, on) => api(who, 'PATCH', `/users/${id}`, { calendar_editor: on });
  assert.equal((await grant('staff', ids.other, true)).status, 403, 'staff cannot');
  assert.equal((await grant('editor', ids.other, true)).status, 403, 'an editor cannot grant it to someone else');
  assert.equal((await grant('adminN', ids.other, true)).status, 403, 'a campus-limited admin cannot');
  assert.equal((await grant('admin', ids.other, true)).status, 200);
  assert.equal((await api('other', 'GET', '/me')).data.calendarEditor, true);
  assert.deepEqual(audits('user.calendar_editor').map((a) => JSON.parse(a.detail)), [{ user_id: ids.other, granted: true }]);
  assert.equal((await grant('admin', ids.other, true)).status, 200);
  assert.equal(audits('user.calendar_editor').length, 1, 'a re-sent, unchanged value writes nothing');
  assert.equal((await grant('admin', ids.other, false)).status, 200);
  assert.equal((await api('other', 'GET', '/me')).data.calendarEditor, false);
  assert.equal(audits('user.calendar_editor').length, 2);
  // A new account created with the switch by a campus-limited admin is refused too.
  assert.equal((await api('adminN', 'POST', '/users', { email: 'new@mb.org', role: 'staff', calendar_editor: true })).status, 403);
});

test('only editors add events; staff, leaders, volunteers and waiting accounts get 403, guests 401, and the x-mb header is needed', async () => {
  const body = { title: 'Nope', starts_at: '2027-03-06T10:00', calendar_id: ids.church };
  for (const who of ['staff', 'staffN', 'leader', 'vol', 'youth', 'waiting']) assert.equal((await api(who, 'POST', '/calendar/events', body)).status, 403, who);
  assert.equal((await api(null, 'POST', '/calendar/events', body)).status, 401);
  const noHeader = await fetch(`${base}/api/calendar/events`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: cookies.admin }, body: JSON.stringify(body) });
  assert.equal(noHeader.status, 403);
  for (const who of ['admin', 'editor', 'editorV']) assert.equal((await api(who, 'POST', '/calendar/events', { ...body, title: `By ${who}` })).status, 201, who);
  assert.equal(audits('calendar.event.create').length >= 3, true);
  // The old events routes follow the same rule: staff cannot add or change either.
  assert.equal((await api('staff', 'POST', '/admin/events', { title: 'Old way', starts_at: '2027-03-06T10:00' })).status, 403);
  assert.equal((await api('editor', 'POST', '/admin/events', { title: 'Old way', starts_at: '2027-03-06T10:00' })).status, 201);
});

test('an event: all day or timed, place, campus, end before start refused; the editor sees notes, others never', async () => {
  const timed = await make('editor', { title: 'Concert', starts_at: '2027-03-07T18:00', ends_at: '2027-03-07T20:00', location: 'Sanctuary', campus_id: 1, notes: 'Pay the band' });
  assert.deepEqual([timed.starts_at, timed.ends_at, timed.location, timed.campus_id, timed.notes], ['2027-03-07T18:00', '2027-03-07T20:00', 'Sanctuary', 1, 'Pay the band']);
  const allDay = await make('editor', { title: 'Retreat', all_day: true, starts_at: '2027-03-12T00:00', ends_at: '2027-03-14T23:59' });
  assert.equal(allDay.all_day, true);
  const bad = await api('editor', 'POST', '/calendar/events', { title: 'Backwards', starts_at: '2027-03-07T18:00', ends_at: '2027-03-07T17:00', calendar_id: ids.church });
  assert.equal(bad.status, 400);
  assert.equal((await api('editor', 'POST', '/calendar/events', { title: '  ', starts_at: '2027-03-07T18:00', calendar_id: ids.church })).status, 400);
  const view = await month('staff');
  assert.equal(view.status, 200);
  const c = view.data.events.find((e) => e.title === 'Concert');
  assert.deepEqual([c.starts_at, c.ends_at, c.location, c.all_day], ['2027-03-07T18:00', '2027-03-07T20:00', 'Sanctuary', false]);
  const r = view.data.events.find((e) => e.title === 'Retreat');
  assert.deepEqual([r.all_day, r.starts_at, r.end_date], [true, '2027-03-12', '2027-03-14']);
  assert.equal((await api('staff', 'GET', `/calendar/events/${timed.id}`)).data.notes, undefined, 'notes are for editors only');
  assert.equal((await api('editor', 'GET', `/calendar/events/${timed.id}`)).data.notes, 'Pay the band');
  assert.equal((await api('staff', 'GET', `/admin/events/${timed.id}`)).data.notes, '');
  assert.equal((await api('staff', 'PATCH', `/calendar/events/${timed.id}`, { title: 'Hijack' })).status, 403);
  assert.equal((await api('staff', 'DELETE', `/calendar/events/${timed.id}`)).status, 403);
  assert.equal((await api('staff', 'POST', `/calendar/events/${timed.id}/cancel`, {})).status, 403);
  assert.equal((await api('editor', 'PATCH', `/calendar/events/${timed.id}`, { location: 'Chapel' })).data.location, 'Chapel');
  assert.equal(audits('calendar.event.update').length >= 1, true);
});

// ---------------------------------------------------------------- who sees what
test('calendars decide who sees an event: public, members, and a team’s own calendar', async () => {
  const pub = await make('editor', { title: 'Open picnic', starts_at: '2027-04-03T11:00', calendar_id: ids.church });
  const mem = await make('editor', { title: 'Members lunch', starts_at: '2027-04-04T11:00', calendar_id: ids.members });
  const team = await make('editor', { title: 'Youth night', starts_at: '2027-04-05T19:00', calendar_id: ids.youthCal });
  const both = await make('editor', { title: 'Youth and all', starts_at: '2027-04-06T19:00', calendar_id: ids.members, team_ids: [ids.teamYouth] });
  const q = 'from=2027-04-01&to=2027-04-30';
  const has = async (who, t) => titles(await month(who, q)).includes(t);
  // The signed-out visitor, over the app's routes.
  const guest = (await api(null, 'GET', '/events?from=2027-04-01&to=2027-04-30')).data.map((e) => e.title);
  assert.deepEqual(guest, ['Open picnic']);
  assert.equal((await api(null, 'GET', `/events/${pub.id}`)).status, 200);
  for (const e of [mem, team, both]) assert.equal((await api(null, 'GET', `/events/${e.id}`)).status, 404);
  // Waiting accounts are treated as signed out.
  assert.deepEqual((await api('waiting', 'GET', '/events?from=2027-04-01&to=2027-04-30')).data.map((e) => e.title), ['Open picnic']);
  assert.equal((await api('waiting', 'GET', `/calendar?${q}`)).status, 403);
  // Volunteers see public and members calendars; only the Youth team (and editors) see the Youth calendar.
  assert.equal(await has('vol', 'Open picnic'), true);
  assert.equal(await has('vol', 'Members lunch'), true);
  assert.equal(await has('vol', 'Youth night'), false);
  assert.equal(await has('vol', 'Youth and all'), true);
  assert.equal(await has('youth', 'Youth night'), true);
  assert.equal(await has('parent', 'Youth night'), false, 'the families rule comes with the levels PR');
  assert.equal(await has('staff', 'Youth night'), false, 'staff without the editor switch have no special sight (levels come later)');
  assert.equal((await api('vol', 'GET', `/calendar/events/${team.id}`)).status, 404);
  assert.equal((await api('youth', 'GET', `/events/${team.id}`)).status, 200);
  for (const who of ['editor', 'editorV', 'admin']) assert.equal(await has(who, 'Youth night'), true, who);
  // Detail lists only the calendars the viewer can see (F13).
  const detailV = (await api('vol', 'GET', `/calendar/events/${both.id}`)).data;
  assert.deepEqual(detailV.calendars.map((c) => c.name), ['Members']);
  assert.deepEqual(detailV.teams, []);
  const detailY = (await api('youth', 'GET', `/calendar/events/${both.id}`)).data;
  assert.deepEqual(detailY.teams.map((t) => t.name), ['Youth']);
  // Search and the glance count follow the same function.
  const found = async (who, text) => (await api(who, 'GET', `/search?q=${encodeURIComponent(text)}`)).data.groups.find((g) => g.key === 'events' || g.label === 'Events')?.items?.length || 0;
  assert.equal(await found('staff', 'Youth night'), 0);
  assert.equal(await found('editor', 'Youth night'), 1);
});

test('drafts and the legacy flags: a draft is for editors, and published is set only for a live event on a public or members calendar', async () => {
  const draft = await make('editor', { title: 'Draft day', starts_at: '2027-05-01T10:00', status: 'draft' });
  const row = (id) => db.prepare('SELECT published, visibility, status FROM events WHERE id = ?').get(id);
  assert.deepEqual({ ...row(draft.id) }, { published: 0, visibility: 'members', status: 'draft' });
  assert.equal(titles(await month('vol', 'from=2027-05-01&to=2027-05-31')).includes('Draft day'), false);
  assert.equal(titles(await month('staff', 'from=2027-05-01&to=2027-05-31')).includes('Draft day'), false);
  assert.equal(titles(await month('editor', 'from=2027-05-01&to=2027-05-31')).includes('Draft day'), true);
  assert.equal((await api('vol', 'GET', `/calendar/events/${draft.id}`)).status, 404);
  assert.equal((await api('staff', 'GET', `/calendar/events/${draft.id}`)).status, 404);
  assert.equal((await api('staff', 'GET', `/admin/events/${draft.id}`)).status, 404);
  // Going live on the public calendar sets both flags; moving it to a team calendar clears them, so an old version can't show it.
  await api('editor', 'PATCH', `/calendar/events/${draft.id}`, { status: 'live', calendar_id: ids.church });
  assert.deepEqual({ ...row(draft.id) }, { published: 1, visibility: 'public', status: 'live' });
  await api('editor', 'PATCH', `/calendar/events/${draft.id}`, { calendar_id: ids.youthCal });
  assert.equal(row(draft.id).published, 0);
  await api('editor', 'PATCH', `/calendar/events/${draft.id}`, { calendar_id: ids.members });
  assert.deepEqual({ ...row(draft.id) }, { published: 1, visibility: 'members', status: 'live' });
  await api('editor', 'PATCH', `/calendar/events/${draft.id}`, { private: 'busy' });
  assert.equal(row(draft.id).published, 0, 'a private event is never published for old code');
  await api('editor', 'PATCH', `/calendar/events/${draft.id}`, { private: '' });
  // Changing a calendar's audience re-checks every event on it.
  assert.equal(row(draft.id).published, 1);
  await api('editor', 'PATCH', `/calendar/admin/calendars/${ids.members}`, { audience: 'rules' });
  assert.equal(row(draft.id).published, 0);
  await api('editor', 'PATCH', `/calendar/admin/calendars/${ids.members}`, { audience: 'members' });
  assert.equal(row(draft.id).published, 1);
});

test('cancelling keeps the event, struck through; sign-ups close; editors can bring it back', async () => {
  const e = await make('editor', { title: 'Picnic that rained', starts_at: '2099-06-01T11:00', signup: true });
  const cancelled = await api('editor', 'POST', `/calendar/events/${e.id}/cancel`, {});
  assert.equal(cancelled.status, 200);
  assert.equal(cancelled.data.status, 'cancelled');
  const listed = (await api(null, 'GET', '/events?from=2099-06-01&to=2099-06-30')).data.find((x) => x.id === e.id);
  assert.equal(listed.cancelled, true);
  assert.equal(listed.sign_ups.open, false);
  assert.equal(listed.sign_ups.closed, 'This event has been cancelled.');
  assert.equal((await api(null, 'POST', `/events/${e.id}/signups`, { name: 'G', email: 'g@x.org', count: 1 })).status, 400);
  const grid = (await month('vol', 'from=2099-06-01&to=2099-06-30')).data.events.find((x) => x.event_id === e.id);
  assert.deepEqual([grid.status, grid.cancelled], ['cancelled', true]);
  assert.equal((await api('leader', 'POST', `/calendar/events/${e.id}/reinstate`, {})).status, 403);
  assert.equal((await api('editor', 'POST', `/calendar/events/${e.id}/reinstate`, {})).data.status, 'live');
  assert.equal(audits('calendar.event.cancel').length >= 1, true);
});

// ---------------------------------------------------------------- private events
test('a private event shows others as Busy (or nothing); details go to its maker, the people named and church-wide admins', async () => {
  const busy = await make('editor', { title: 'Counselling', starts_at: '2027-06-02T14:00', ends_at: '2027-06-02T15:00', private: 'busy', location: 'Study', notes: 'private', people: [ids.p_leader], description: 'secret' });
  const hidden = await make('editor', { title: 'Hidden meeting', starts_at: '2027-06-03T14:00', private: 'hidden' });
  const q = 'from=2027-06-01&to=2027-06-30';
  // The maker and church-wide admins see everything; the named person sees details of the busy one.
  for (const who of ['editor', 'admin']) {
    const ev = (await month(who, q)).data.events.map((e) => e.title);
    assert.deepEqual(ev.filter((t) => ['Counselling', 'Hidden meeting'].includes(t)), ['Counselling', 'Hidden meeting'], who);
  }
  assert.equal((await month('leader', q)).data.events.find((e) => e.title === 'Counselling').title, 'Counselling');
  // Everyone else: another editor sees "Busy" only, can't open it or change it; the hidden one is not there at all.
  for (const who of ['editorV', 'adminN', 'staff', 'vol']) {
    const events = (await month(who, q)).data.events;
    const b = events.find((e) => e.busy);
    assert.ok(b || who === 'vol' || who === 'staff', `${who} sees Busy`);
    if (b) assert.deepEqual([b.title, b.location, b.description, b.event_id, b.can_edit], ['Busy', '', undefined, null, false], who);
    assert.equal(events.some((e) => e.title === 'Hidden meeting' || e.title === 'Counselling'), false, who);
    assert.equal((await api(who, 'GET', `/calendar/events/${hidden.id}`)).status, 404, who);
    assert.equal((await api(who, 'PATCH', `/calendar/events/${busy.id}`, { title: 'Mine now' })).status, ['editorV', 'adminN'].includes(who) ? 403 : 403, who);
    assert.equal((await api(who, 'GET', `/events/${busy.id}`)).status, 404, 'the app never lists a private event');
  }
  assert.equal((await api('editorV', 'GET', `/calendar/events/${busy.id}`)).data.title, 'Busy');
  assert.equal((await api('editorV', 'GET', `/calendar/events/${busy.id}`)).data.notes, undefined);
  // The guest sees neither.
  assert.deepEqual((await api(null, 'GET', '/events?from=2027-06-01&to=2027-06-30')).data, []);
  // A private event takes no sign-ups.
  assert.equal((await api('editor', 'POST', '/calendar/events', { title: 'x', starts_at: '2027-06-04T10:00', private: 'busy', signup: true, calendar_id: ids.church })).status, 400);
});

// ---------------------------------------------------------------- repeats
test('repeats: weekly, monthly on the second Tuesday, until a date; one date changed, cancelled, or the rest changed', async () => {
  assert.equal(buildRule({ freq: 'monthly', by: 'weekday' }, '2027-01-12T19:00').rrule, 'FREQ=MONTHLY;BYDAY=2TU');
  assert.deepEqual(repeatOf('FREQ=WEEKLY;BYDAY=TU,TH;UNTIL=20271231'), { freq: 'weekly', interval: 1, end: 'until', days: [2, 4], until: '2027-12-31' });
  assert.throws(() => buildRule({ freq: 'hourly' }, '2027-01-12T19:00'), /how it repeats/);
  assert.throws(() => buildRule({ freq: 'weekly', end: 'until', until: '2027-01-01' }, '2027-01-12T19:00'), /last date/);

  const team = await make('editor', { title: 'Team meeting', starts_at: '2027-01-12T19:00', ends_at: '2027-01-12T20:30', repeat: { freq: 'monthly', by: 'weekday', end: 'until', until: '2027-06-30' }, calendar_id: ids.members });
  assert.equal(team.repeats_words, 'Monthly on the second Tuesday');
  const all = (await month('vol', 'from=2027-01-01&to=2027-12-31')).data.events.filter((e) => e.title.startsWith('Team'));
  assert.deepEqual(all.map((e) => e.starts_at), ['2027-01-12T19:00', '2027-02-09T19:00', '2027-03-09T19:00', '2027-04-13T19:00', '2027-05-11T19:00', '2027-06-08T19:00']);
  assert.equal(all[0].ends_at, '2027-01-12T20:30');
  // One date: a different time and place. The others stay as they were.
  const one = await api('editor', 'PATCH', `/calendar/events/${team.id}`, { scope: 'this', on_date: '2027-03-09', starts_at: '2027-03-09T18:00', ends_at: '2027-03-09T19:00', location: 'Chapel', title: 'Team meeting (early)' });
  assert.equal(one.status, 200);
  let list = (await month('vol', 'from=2027-01-01&to=2027-12-31')).data.events.filter((e) => e.title.startsWith('Team'));
  const mar = list.find((e) => e.on_date === '2027-03-09');
  assert.deepEqual([mar.title, mar.starts_at, mar.ends_at, mar.location], ['Team meeting (early)', '2027-03-09T18:00', '2027-03-09T19:00', 'Chapel']);
  assert.equal(list.find((e) => e.on_date === '2027-02-09').title, 'Team meeting');
  // One date cancelled: it stays, struck through.
  await api('editor', 'POST', `/calendar/events/${team.id}/cancel`, { scope: 'this', on_date: '2027-04-13' });
  list = (await month('vol', 'from=2027-01-01&to=2027-12-31')).data.events.filter((e) => e.title.startsWith('Team'));
  assert.equal(list.find((e) => e.on_date === '2027-04-13').cancelled, true);
  assert.equal(list.find((e) => e.on_date === '2027-05-11').cancelled, false);
  assert.equal((await api('editor', 'GET', `/calendar/events/${team.id}`)).data.status, 'live');
  // This and the following: the old series stops the day before; a new one starts, keeping its link to the first.
  const split = await api('editor', 'PATCH', `/calendar/events/${team.id}`, { scope: 'following', on_date: '2027-05-11', title: 'Leaders meeting', starts_at: '2027-05-11T07:00', ends_at: '2027-05-11T08:00' });
  assert.equal(split.status, 200);
  assert.notEqual(split.data.id, team.id);
  assert.equal(db.prepare('SELECT series_of FROM events WHERE id = ?').get(split.data.id).series_of, team.id);
  list = (await month('vol', 'from=2027-01-01&to=2027-12-31')).data.events.filter((e) => e.title.startsWith('Team') || e.title.startsWith('Leaders'));
  assert.deepEqual(list.map((e) => [e.title, e.starts_at]).slice(-3), [['Team meeting', '2027-04-13T19:00'], ['Leaders meeting', '2027-05-11T07:00'], ['Leaders meeting', '2027-06-08T07:00']]);
  assert.equal(list.filter((e) => e.title.startsWith('Leaders')).length, 2, 'the new series keeps the old end date');
  // Weekly on chosen days, and a COUNT.
  const weekly = await make('editor', { title: 'Run club', starts_at: '2027-03-02T06:00', repeat: { freq: 'weekly', days: [2, 4], end: 'count', count: 5 }, calendar_id: ids.church });
  assert.deepEqual((await month('vol', 'from=2027-03-01&to=2027-03-31')).data.events.filter((e) => e.event_id === weekly.id).map((e) => e.on_date), ['2027-03-02', '2027-03-04', '2027-03-09', '2027-03-11', '2027-03-16']);
  // Splitting a series that counts is refused with a plain reason; deleting one date is a cancel, not a gap.
  assert.equal((await api('editor', 'PATCH', `/calendar/events/${weekly.id}`, { scope: 'following', on_date: '2027-03-09', title: 'x' })).status, 400);
  // The app's /events lists a repeating event once per date, and sign-ups are refused on a repeat.
  const app = (await api(null, 'GET', '/events?from=2027-03-01&to=2027-03-31')).data.filter((e) => e.id === weekly.id);
  assert.equal(app.length, 5);
  assert.equal((await api('editor', 'POST', '/calendar/events', { title: 'x', starts_at: '2027-03-02T06:00', repeat: { freq: 'weekly' }, signup: true, calendar_id: ids.church })).status, 400);
  // A series with no end stops five years on, however far we look.
  const open = await make('editor', { title: 'Forever', starts_at: '2027-01-01T08:00', repeat: { freq: 'yearly' }, calendar_id: ids.church });
  const years = (await month('vol', 'from=2027-01-01&to=2031-12-31')).status;
  assert.equal(years, 400, 'a window over 400 days is refused');
  const far = (await month('vol', 'from=2033-01-01&to=2033-12-31')).data.events.filter((e) => e.event_id === open.id);
  assert.equal(far.length, 0);
  assert.equal((await month('vol', 'from=2031-01-01&to=2031-12-31')).data.events.filter((e) => e.event_id === open.id).length, 1);
});

test('duplicate makes a draft copy with no sign-ups; delete removes it; duplicating needs the editor switch', async () => {
  const e = await make('editor', { title: 'Original', starts_at: '2099-07-04T10:00', signup: true });
  await api(null, 'POST', `/events/${e.id}/signups`, { name: 'Gus', email: 'g@x.org', count: 1 });
  assert.equal((await api('staff', 'POST', `/calendar/events/${e.id}/duplicate`)).status, 403);
  const copy = await api('editor', 'POST', `/calendar/events/${e.id}/duplicate`);
  assert.equal(copy.status, 201);
  assert.deepEqual([copy.data.title, copy.data.status], ['Original (copy)', 'draft']);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM event_signups WHERE event_id = ?').get(copy.data.id).n, 0);
  assert.equal(db.prepare("SELECT import_uid FROM events WHERE id = ?").get(copy.data.id).import_uid, '');
  assert.equal((await api('staff', 'DELETE', `/calendar/events/${copy.data.id}`)).status, 404, 'a draft is not even visible to staff');
  assert.equal((await api('staff', 'DELETE', `/calendar/events/${e.id}`)).status, 403);
  assert.equal((await api('editor', 'DELETE', `/calendar/events/${copy.data.id}`)).status, 200);
  assert.equal((await api('editor', 'GET', `/calendar/events/${copy.data.id}`)).status, 404);
});

// ---------------------------------------------------------------- suggestions
test('suggestions: leaders and staff may suggest, volunteers may not; only the suggester and editors see them; approve and decline tell the person', async () => {
  const body = { title: 'Women’s tea', starts_at: '2027-08-14T14:00', location: 'Hall', private: 'busy', notes: 'sneaky', price: '20', signup: true, calendar_id: ids.church };
  assert.equal((await api('vol', 'POST', '/calendar/suggestions', body)).status, 403);
  assert.equal((await api('waiting', 'POST', '/calendar/suggestions', body)).status, 403);
  assert.equal((await api(null, 'POST', '/calendar/suggestions', body)).status, 401);
  assert.equal((await api('editor', 'POST', '/calendar/suggestions', body)).status, 403, 'editors just add the event');
  const made = await api('leader', 'POST', '/calendar/suggestions', body);
  assert.equal(made.status, 201);
  const id = made.data.id;
  const saved = db.prepare('SELECT status, private, notes, signup, price_cents, suggested_by FROM events WHERE id = ?').get(id);
  assert.deepEqual({ ...saved }, { status: 'suggested', private: '', notes: '', signup: 0, price_cents: 0, suggested_by: ids.leader }, 'a suggestion carries no private, notes, sign-ups or price');
  // Where it shows.
  assert.equal((await api('leader', 'GET', `/calendar/events/${id}`)).status, 200);
  for (const who of ['staff', 'vol', 'adminN']) assert.equal((await api(who, 'GET', `/calendar/events/${id}`)).status, 404, who);
  assert.equal((await api(null, 'GET', `/events/${id}`)).status, 404);
  assert.equal(titles(await month('editor', 'from=2027-08-01&to=2027-08-31')).includes('Women’s tea'), false, 'not on the calendar yet');
  const lists = async (who) => (await api(who, 'GET', '/calendar/suggestions')).data.suggestions.map((s) => s.title);
  assert.deepEqual(await lists('leader'), ['Women’s tea']);
  assert.deepEqual(await lists('editor'), ['Women’s tea']);
  assert.deepEqual(await lists('staff'), []);
  assert.deepEqual(await lists('vol'), []);
  assert.equal((await month('editor')).data.suggestions_waiting >= 1, true);
  assert.equal((await month('leader')).data.suggestions_waiting, 0);
  // The suggester can't approve their own; staff can't either; an editor outside the reach of a campus can't.
  for (const who of ['leader', 'staff', 'vol']) assert.equal((await api(who, 'POST', `/calendar/suggestions/${id}/approve`, {})).status, who === 'leader' ? 403 : 404, who);
  const note = db.prepare("SELECT COUNT(*) n FROM notifications WHERE user_id = ?").get(ids.editor).n;
  assert.equal(note >= 1, true, 'the editors were told');
  // Approve with a change: it goes live on the calendar chosen, and the suggester hears.
  const ok = await api('editor', 'POST', `/calendar/suggestions/${id}/approve`, { calendar_id: ids.members, location: 'Fellowship hall' });
  assert.equal(ok.status, 200);
  assert.deepEqual([ok.data.status, ok.data.location], ['live', 'Fellowship hall']);
  assert.equal(titles(await month('vol', 'from=2027-08-01&to=2027-08-31')).includes('Women’s tea'), true);
  assert.equal(db.prepare("SELECT title FROM notifications WHERE user_id = ? AND kind = 'calendar'").all(ids.leader).some((n) => /on the calendar/.test(n.title)), true);
  assert.equal((await api('editor', 'POST', `/calendar/suggestions/${id}/approve`, {})).status, 400, 'already dealt with');
  // Decline with a note: nothing goes live; the suggester sees the note.
  const two = (await api('staff', 'POST', '/calendar/suggestions', { title: 'Bake sale', starts_at: '2027-08-20T09:00' })).data;
  const no = await api('editor', 'POST', `/calendar/suggestions/${two.id}/decline`, { note: 'We have a sale that week already.' });
  assert.deepEqual([no.data.status, no.data.review_note], ['declined', 'We have a sale that week already.']);
  const mine = (await api('staff', 'GET', '/calendar/suggestions')).data.suggestions.find((s) => s.id === two.id);
  assert.equal(mine.review_note, 'We have a sale that week already.');
  assert.equal(titles(await month('editor', 'from=2027-08-01&to=2027-08-31')).includes('Bake sale'), false);
  assert.equal((await api('vol', 'POST', `/calendar/suggestions/${two.id}/decline`, {})).status, 404);
  assert.equal(audits('calendar.suggestion.approve').length, 1);
  assert.equal(audits('calendar.suggestion.decline').length, 1);
});

test('suggestions are limited to 20 a day per account, and who may suggest is the church’s setting', async () => {
  for (let i = 0; i < 20; i++) assert.equal((await api('other', 'POST', '/calendar/suggestions', { title: `S${i}`, starts_at: '2027-09-01T10:00' })).status, 201);
  assert.equal((await api('other', 'POST', '/calendar/suggestions', { title: 'S21', starts_at: '2027-09-01T10:00' })).status, 429);
  assert.equal((await api('leader', 'POST', '/calendar/suggestions', { title: 'Fine', starts_at: '2027-09-01T10:00' })).status, 201);
  setSetting(db, 'calendar_suggest_roles', ['staff']);
  assert.equal((await api('leader', 'POST', '/calendar/suggestions', { title: 'Not now', starts_at: '2027-09-01T10:00' })).status, 403);
  setSetting(db, 'calendar_suggest_roles', ['leader', 'staff']);
});

// ---------------------------------------------------------------- campuses
test('a campus-limited editor works only on events at their campuses; church-wide and other campuses are refused', async () => {
  const n = await api('editorN', 'POST', '/calendar/events', { title: 'North picnic', starts_at: '2027-10-02T11:00', campus_id: 1, calendar_id: ids.church, status: 'live' });
  assert.equal(n.status, 201);
  assert.equal((await api('editorN', 'POST', '/calendar/events', { title: 'South picnic', starts_at: '2027-10-02T11:00', campus_id: 2, calendar_id: ids.church })).status, 403);
  assert.equal((await api('editorN', 'POST', '/calendar/events', { title: 'Wide picnic', starts_at: '2027-10-02T11:00', calendar_id: ids.church })).status, 403, 'church-wide needs an editor with no campus limit');
  assert.equal((await api('editorN', 'POST', '/calendar/events', { title: 'Youth', starts_at: '2027-10-02T11:00', campus_id: 1, calendar_id: ids.youthCal })).status, 403, 'a church-wide rules calendar is not theirs');
  const south = await make('editor', { title: 'South only', starts_at: '2027-10-03T11:00', campus_id: 2 });
  const wide = await make('editor', { title: 'Wide event', starts_at: '2027-10-04T11:00' });
  assert.equal((await api('editorN', 'PATCH', `/calendar/events/${south.id}`, { title: 'x' })).status, 403);
  assert.equal((await api('editorN', 'PATCH', `/calendar/events/${wide.id}`, { title: 'x' })).status, 403);
  assert.equal((await api('editorN', 'PATCH', `/calendar/events/${n.data.id}`, { campus_id: 2 })).status, 403, 'and they cannot move it to another campus');
  assert.equal((await api('editorN', 'PATCH', `/calendar/events/${n.data.id}`, { title: 'North picnic 2' })).status, 200);
  assert.equal((await api('editorN', 'DELETE', `/calendar/events/${south.id}`)).status, 403);
  // A campus-limited admin is an editor only at their campuses.
  assert.equal((await api('adminN', 'PATCH', `/calendar/events/${south.id}`, { title: 'x' })).status, 403);
  assert.equal((await api('adminN', 'POST', '/calendar/events', { title: 'North admin', starts_at: '2027-10-05T11:00', campus_id: 1, calendar_id: ids.church })).status, 201);
  // A draft at another campus is not even visible to them.
  const draft = await make('editor', { title: 'South draft', starts_at: '2027-10-06T11:00', campus_id: 2, status: 'draft' });
  assert.equal((await api('editorN', 'GET', `/calendar/events/${draft.id}`)).status, 404);
  assert.equal((await api('editor', 'GET', `/calendar/events/${draft.id}`)).status, 200);
});

// ---------------------------------------------------------------- calendars (settings)
test('calendar editors make and archive calendars; others cannot; a campus-limited editor only for their campus; changes are audited', async () => {
  const body = { name: 'Women’s ministry', color: '#aa3366', audience: 'rules', see_role: 'leader' };
  for (const who of ['staff', 'leader', 'vol', 'waiting']) assert.equal((await api(who, 'POST', '/calendar/admin/calendars', body)).status, 403, who);
  assert.equal((await api(null, 'POST', '/calendar/admin/calendars', body)).status, 401);
  assert.equal((await api('editor', 'POST', '/calendar/admin/calendars', { ...body, color: 'red' })).status, 400);
  const made = await api('editor', 'POST', '/calendar/admin/calendars', body);
  assert.equal(made.status, 201);
  assert.equal(made.data.see_role, 'leader');
  const e = await make('editor', { title: 'Tea', starts_at: '2027-11-02T10:00', calendar_id: made.data.id });
  assert.equal(titles(await month('leader', 'from=2027-11-01&to=2027-11-30')).includes('Tea'), true);
  assert.equal(titles(await month('vol', 'from=2027-11-01&to=2027-11-30')).includes('Tea'), false);
  assert.equal((await api('vol', 'GET', `/calendar/events/${e.id}`)).status, 404);
  assert.equal((await api('editorN', 'POST', '/calendar/admin/calendars', body)).status, 403, 'church-wide');
  assert.equal((await api('editorN', 'POST', '/calendar/admin/calendars', { ...body, campus_id: 1 })).status, 201);
  assert.equal((await api('editorN', 'PATCH', `/calendar/admin/calendars/${made.data.id}`, { name: 'x' })).status, 403);
  assert.equal((await api('editor', 'PATCH', `/calendar/admin/calendars/${made.data.id}`, { archived: true })).status, 200);
  assert.equal((await api('leader', 'GET', '/calendar/calendars')).data.calendars.some((c) => c.id === made.data.id), false);
  assert.equal(audits('calendar.create').length >= 2, true);
  assert.equal(audits('calendar.archive').length, 1);
  assert.equal(audits('calendar.rule').length, 0, 'no rule change was sent');
  // What the form needs: only calendars you can add to are marked so.
  const list = (await api('editorN', 'GET', '/calendar/calendars')).data;
  assert.equal(list.calendars.find((c) => c.id === ids.church).can_add, true);
  assert.equal(list.calendars.find((c) => c.id === ids.youthCal)?.can_add ?? false, false);
  assert.equal((await api('vol', 'GET', '/calendar/calendars')).data.calendars.every((c) => !c.can_add), true);
});

// ---------------------------------------------------------------- an event waiting for its release is gone on every path
test('an unreleased event is removed before every other rule: list, detail, app, admin, sign-ups, search, Home counts, suggestions; planners still see it', async () => {
  const rel = run("INSERT INTO calendar_releases (name, release_at, created_by) VALUES ('2099 calendar', '2099-12-15T10:00', ?)", ids.admin);
  run('INSERT INTO calendar_release_teams (release_id, team_id) VALUES (?, ?)', rel, ids.teamPastoral);
  const planner = ids.p_other;
  run('INSERT INTO team_members (team_id, person_id) VALUES (?, ?)', ids.teamPastoral, planner);
  const e = await make('editor', { title: 'Easter 2099', starts_at: '2099-04-05T09:00', signup: true, calendar_id: ids.church });
  db.prepare('UPDATE events SET release_id = ? WHERE id = ?').run(rel, e.id);
  const same = (await api('editor', 'GET', `/calendar/events/${e.id}`)).status;
  assert.equal(same, 404, 'even the editor who made it: an editor who is not in the planning group does not see it');
  const q = 'from=2099-04-01&to=2099-04-30';
  const hidden = async (who) => {
    if (who && who !== 'waiting') assert.equal(titles(await month(who, q)).includes('Easter 2099'), false, `${who}: calendar list`);
    assert.notEqual((await api(who, 'GET', `/calendar/events/${e.id}`)).status, 200, `${who}: detail`);
    assert.equal((await api(who, 'GET', `/events?${q}`)).data.some((x) => x.id === e.id), false, `${who}: /events`);
    assert.equal((await api(who, 'GET', `/events/${e.id}`)).status, 404, `${who}: /events/:id`);
    if (who && who !== 'vol' && who !== 'youth' && who !== 'leader' && who !== 'waiting') {
      assert.equal((await api(who, 'GET', '/admin/events')).data.some((x) => x.id === e.id), false, `${who}: admin list`);
      assert.equal((await api(who, 'GET', `/admin/events/${e.id}`)).status, 404, `${who}: admin detail`);
      assert.equal((await api(who, 'GET', `/admin/events/${e.id}/signups`)).status, 404, `${who}: sign-up list`);
      assert.equal((await api(who, 'GET', `/admin/events/${e.id}/signups.csv`)).status, 404, `${who}: sign-up csv`);
    }
    if (who && who !== 'vol' && who !== 'waiting') {
      const groups = (await api(who, 'GET', '/search?q=Easter')).data.groups;
      assert.equal(JSON.stringify(groups).includes('Easter 2099'), false, `${who}: search`);
    }
    assert.equal((await api(who, 'POST', `/events/${e.id}/signups`, { name: 'G', email: 'g@x.org', count: 1 })).status, who === 'planner' ? 400 : who && who !== 'waiting' ? 404 : 404, `${who}: sign-up`);
  };
  for (const who of [null, 'waiting', 'vol', 'leader', 'staff', 'editor', 'editorV', 'editorN', 'adminN']) await hidden(who);
  // A suggestion made into someone else's batch can't reach it either: editing and approving go through the same 404.
  assert.equal((await api('leader', 'PATCH', `/calendar/events/${e.id}`, { title: 'x' })).status, 404);
  assert.equal((await api('staff', 'POST', `/calendar/events/${e.id}/duplicate`)).status, 404);
  assert.equal((await api('editor', 'DELETE', `/calendar/events/${e.id}`)).status, 404);
  // Home: the outreach card counts upcoming events for staff; the waiting one is not in it (a planner, also staff, does count it).
  const outreach = async (who) => Object.fromEntries((await api(who, 'GET', '/dashboard/glance')).data.cards.map((c) => [c.key, c])).outreach;
  const before = (await outreach('staff')).events;
  assert.equal((await outreach('other')).events, before + 1, 'only the planner’s count has it');
  // Church-wide admins plan every batch, and so does a member of the planning group; the rest of the access rules still apply to them.
  assert.equal((await api('admin', 'GET', `/calendar/events/${e.id}`)).status, 200);
  assert.equal((await api('other', 'GET', `/calendar/events/${e.id}`)).status, 200, 'a planning-group member sees it');
  assert.equal(titles(await month('other', q)).includes('Easter 2099'), true);
  assert.equal((await api('other', 'GET', `/events/${e.id}`)).status, 200);
  assert.equal(titles(await month('admin', q)).includes('Easter 2099'), true);
  assert.equal((await api('adminN', 'GET', `/calendar/events/${e.id}`)).status, 404, 'a campus-limited admin is not a church-wide admin');
  // And after the release it follows the normal rules.
  db.prepare("UPDATE calendar_releases SET released_at = '2099-12-15T16:00:00Z' WHERE id = ?").run(rel);
  assert.equal(titles(await month('vol', q)).includes('Easter 2099'), true);
  assert.equal((await api('editor', 'GET', `/calendar/events/${e.id}`)).status, 200);
});

// ---------------------------------------------------------------- the old routes
test('the events the app already shows still work: the app list, sign-ups on live events, the legacy shape', async () => {
  const e = await make('editor', { title: 'Potluck', starts_at: '2099-03-01T18:00', signup: true, capacity: 5, calendar_id: ids.church });
  const listed = (await api(null, 'GET', '/events?from=2099-03-01&to=2099-03-31')).data.find((x) => x.id === e.id);
  assert.equal(listed.published, true);
  assert.deepEqual([listed.sign_ups.open, listed.sign_ups.spots_left], [true, 5]);
  assert.equal('notes' in listed, false);
  assert.equal('created_by' in listed, false);
  const join = await api(null, 'POST', `/events/${e.id}/signups`, { name: 'Gus', email: 'gus@x.org', count: 1 });
  assert.equal(join.status, 201);
  // Staff can see who signed up (they can't change anything); a volunteer can't.
  assert.equal((await api('staff', 'GET', `/admin/events/${e.id}/signups`)).status, 200);
  assert.equal((await api('vol', 'GET', `/admin/events/${e.id}/signups`)).status, 403);
  assert.equal((await api('editorV', 'GET', `/admin/events/${e.id}/signups`)).status, 200, 'an editor can, whatever their role');
  assert.equal((await api('staff', 'POST', `/admin/events/${e.id}/signups`, { name: 'Phil', count: 1 })).status, 403, 'adding people to a list is editing');
  assert.equal((await api('editor', 'POST', `/admin/events/${e.id}/signups`, { name: 'Phil', count: 1 })).status, 201);
  assert.equal((await api('editor', 'PATCH', `/admin/events/${e.id}`, { published: false })).data.published, false);
  assert.equal((await api(null, 'GET', `/events/${e.id}`)).status, 404);
});

test('a Busy event never opens through the sign-up routes: staff get a 404, the maker and admins still get the list', async () => {
  const e = await make('editor', { title: 'Counselling circle', starts_at: '2027-07-02T14:00', signup: true, description: 'secret', location: 'Study' });
  db.prepare("UPDATE events SET private = 'busy' WHERE id = ?").run(e.id); // sign-ups can't be set on a private event through the API, so the row is made this way
  for (const who of ['staff', 'editorV']) {
    assert.equal((await api(who, 'GET', `/admin/events/${e.id}/signups`)).status, 404, who);
    assert.equal((await api(who, 'GET', `/admin/events/${e.id}/signups.csv`)).status, 404, who);
    assert.equal((await api(who, 'POST', `/admin/events/${e.id}/signups`, { name: 'Phil', count: 1 })).status, who === 'staff' ? 403 : 404, who);
  }
  for (const who of ['editor', 'admin']) {
    const r = await api(who, 'GET', `/admin/events/${e.id}/signups`);
    assert.equal(r.status, 200, who);
    assert.equal(r.data.event.title, 'Counselling circle');
    assert.equal((await api(who, 'GET', `/admin/events/${e.id}/signups.csv`)).status, 200, who);
  }
});
