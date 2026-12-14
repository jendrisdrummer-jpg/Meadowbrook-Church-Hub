// Calendar V1 PR 1b: releases. A batch of events with a release time in the church's time zone, a planning group of teams
// who alone see and edit it until then, and an optional announcement. Unreleased events are gone on every path for
// everyone outside the group, and appear by the normal rules at the release time. The clock is fixed and injected; nothing
// here depends on today's date.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { openDb, setSetting } from '../server/db.js';
import { createApp } from '../server/index.js';
import { startSession } from '../server/auth.js';
import { releaseDue, remindDue, releaseInstant } from '../server/calendar-releases.js';

let db, server, base;
const cookies = {};
const ids = {};
const run = (sql, ...args) => Number(db.prepare(sql).run(...args).lastInsertRowid);
let clock = Date.parse('2027-03-01T12:00:00Z');
const now = () => new Date(clock);
const at = (iso) => { clock = Date.parse(iso); };

before(async () => {
  db = openDb(':memory:');
  server = createApp({ db, uploadDir: fs.mkdtempSync(path.join(os.tmpdir(), 'mb-calrel-')), now }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  db.exec("INSERT INTO campuses (id, name, short_name, timezone) VALUES (1, 'North', 'North', 'America/Chicago'), (2, 'South', 'South', 'America/Chicago')");
  ids.pastoral = run("INSERT INTO teams (name) VALUES ('Pastoral')");
  ids.operations = run("INSERT INTO teams (name) VALUES ('Operations')");
  ids.strategic = run("INSERT INTO teams (name) VALUES ('Strategic')");
  ids.youth = run("INSERT INTO teams (name) VALUES ('Youth')");
  setSetting(db, 'calendar_planning_teams', [ids.pastoral, ids.operations, ids.strategic]);
  // [key, role, campus list, flag, team]
  const accounts = [['admin', 'admin', null], ['adminN', 'admin', '[1]'], ['editor', 'staff', null, 'calendar_editor'], ['editorP', 'staff', null, 'calendar_editor', 'pastoral'],
    ['editorN', 'staff', '[1]', 'calendar_editor'], ['planner', 'staff', null, null, 'operations'], ['plannerV', 'volunteer', null, null, 'strategic'], ['staff', 'staff', null],
    ['leader', 'leader', null], ['vol', 'volunteer', null], ['youth', 'volunteer', null, null, 'youth'], ['waiting', 'volunteer', 'x']];
  for (const [key, role, campuses, flag, team] of accounts) {
    const pid = campuses === 'x' ? null : run("INSERT INTO people (first_name, last_name, status, campus_id) VALUES (?, 'Test', 'member', 1)", key);
    ids[`p_${key}`] = pid;
    ids[`u_${key}`] = run(`INSERT INTO users (email, role, campus_ids, person_id${flag ? `, ${flag}` : ''}) VALUES (?, ?, ?, ?${flag ? ', 1' : ''})`, `${key}@mb.org`, role, campuses === 'x' ? null : campuses, pid);
    if (team) run('INSERT INTO team_members (team_id, person_id) VALUES (?, ?)', ids[team], pid);
    startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies[key] = v.split(';')[0]; } }, ids[`u_${key}`]);
  }
  ids.church = db.prepare("SELECT id FROM calendars WHERE name = 'Church events'").get().id;
  ids.members = db.prepare("SELECT id FROM calendars WHERE name = 'Members'").get().id;
});
after(() => server.close());

async function api(who, method, url, body) {
  const res = await fetch(`${base}/api${url}`, { method, headers: { 'content-type': 'application/json', 'x-mb': '1', ...(who ? { cookie: cookies[who] } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data = text;
  try { data = JSON.parse(text); } catch { /* text */ }
  return { status: res.status, data };
}
const audits = (a) => db.prepare('SELECT * FROM audit_log WHERE action = ?').all(a);
const release = async (who, extra = {}) => {
  const r = await api(who, 'POST', '/calendar/releases', { name: '2027 calendar', release_at: '2027-12-15T10:00', ...extra });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
};
const evIn = async (who, rel, extra = {}) => {
  const r = await api(who, 'POST', '/calendar/events', { title: 'Easter', starts_at: '2027-03-28T09:00', status: 'live', calendar_id: ids.church, release_id: rel, ...extra });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
};
const titles = (r) => r.data.events.map((e) => e.title);
const win = 'from=2027-03-01&to=2027-03-31';

// Every path the plan lists, for one event, one person: true when they can see it.
async function sees(who, e) {
  const found = [];
  const month = await api(who, 'GET', `/calendar?${win}`);
  if (month.status === 200) found.push(['list', month.data.events.some((x) => x.event_id === e.id)]);
  found.push(['detail', (await api(who, 'GET', `/calendar/events/${e.id}`)).status === 200]);
  found.push(['events', (await api(who, 'GET', `/events?${win}`)).data?.some?.((x) => x.id === e.id) ?? false]);
  found.push(['events/:id', (await api(who, 'GET', `/events/${e.id}`)).status === 200]);
  found.push(['admin list', ((await api(who, 'GET', '/admin/events')).data?.some?.((x) => x.id === e.id)) ?? false]);
  found.push(['admin detail', (await api(who, 'GET', `/admin/events/${e.id}`)).status === 200]);
  found.push(['sign-ups', (await api(who, 'GET', `/admin/events/${e.id}/signups`)).status === 200]);
  found.push(['csv', (await api(who, 'GET', `/admin/events/${e.id}/signups.csv`)).status === 200]);
  const search = await api(who, 'GET', `/search?q=${encodeURIComponent(e.title)}`);
  found.push(['search', JSON.stringify(search.data).includes(`"id":${e.id},`)]);
  return Object.fromEntries(found);
}
const none = (m) => Object.entries(m).filter(([, v]) => v).map(([k]) => k);

test('who makes a batch: editors who cover every campus; the planning group starts as Pastoral, Operations and Strategic; the announcement is off unless ticked', async () => {
  const body = { name: '2027 calendar', release_at: '2027-12-15T10:00' };
  for (const who of ['staff', 'leader', 'vol', 'planner', 'plannerV', 'waiting', 'editorN', 'adminN']) assert.equal((await api(who, 'POST', '/calendar/releases', body)).status, 403, who);
  assert.equal((await api(null, 'POST', '/calendar/releases', body)).status, 401);
  assert.equal((await api('editor', 'POST', '/calendar/releases', { ...body, release_at: '2027-02-01T10:00' })).status, 400, 'a time that has passed');
  assert.equal((await api('editor', 'POST', '/calendar/releases', { ...body, name: ' ' })).status, 400);
  assert.equal((await api('editor', 'POST', '/calendar/releases', { ...body, release_at: 'tomorrow' })).status, 400);
  assert.equal((await api('editor', 'POST', '/calendar/releases', { ...body, team_ids: [999] })).status, 400);
  const made = await release('editorP');
  assert.deepEqual(made.team_ids.sort(), [ids.pastoral, ids.operations, ids.strategic].sort(), 'R2: the setting pre-fills the group');
  assert.equal(made.announce, false);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM announcements').get().n, 0, 'R1: nothing is scheduled unless ticked');
  assert.equal(audits('calendar.release.create').length, 1);
  // Changeable per release.
  const custom = await release('admin', { name: 'Youth only', team_ids: [ids.youth], release_at: '2027-12-16T10:00' });
  assert.deepEqual(custom.team_ids, [ids.youth]);
  // Ticking the announcement needs the Announcements permission (editors without it are refused; admins can).
  assert.equal((await api('editor', 'POST', '/calendar/releases', { ...body, name: 'Loud', announce: true })).status, 403);
  const loud = await release('admin', { name: 'Loud', announce: true, announce_title: 'The 2027 calendar is now available', release_at: '2027-12-17T10:00' });
  const ann = db.prepare('SELECT * FROM announcements WHERE id = (SELECT announcement_id FROM calendar_releases WHERE id = ?)').get(loud.id);
  assert.deepEqual([ann.status, ann.title, ann.send_at], ['scheduled', 'The 2027 calendar is now available', '2027-12-17 16:00:00'], '10:00 church time is 16:00 UTC in December');
  ids.rel = made.id; ids.relYouth = custom.id; ids.relLoud = loud.id;
});

test('the planning group: members see and edit only that batch’s events; other editors, staff and everyone else see nothing, before the release, on every path', async () => {
  const e = await evIn('admin', ids.rel, { title: 'Easter 2027' });
  assert.equal(e.release.name, '2027 calendar');
  const planners = ['admin', 'editorP', 'planner', 'plannerV'];
  for (const who of planners) {
    const m = await sees(who, e);
    assert.equal(m.list && m.detail && m.events && m['events/:id'], true, `${who} sees it: ${JSON.stringify(m)}`);
  }
  // The ones who never do: every path, one by one.
  for (const who of [null, 'waiting', 'vol', 'youth', 'leader', 'staff', 'editor', 'editorN', 'adminN']) assert.deepEqual(none(await sees(who, e)), [], `${who} must see nothing`);
  // A planner who is not an editor edits only that batch, and cannot set what only editors set.
  assert.equal((await api('plannerV', 'PATCH', `/calendar/events/${e.id}`, { location: 'Chapel', private: 'busy', signup: true, price: '10', notes: 'hello' })).status, 200);
  const row = db.prepare('SELECT location, private, signup, price_cents, notes FROM events WHERE id = ?').get(e.id);
  assert.deepEqual({ ...row }, { location: 'Chapel', private: '', signup: 0, price_cents: 0, notes: '' });
  assert.equal((await api('plannerV', 'PATCH', `/calendar/events/${e.id}`, { release_id: null })).status, 403, 'making it live early is for editors');
  assert.equal((await api('editorP', 'PATCH', `/calendar/events/${e.id}`, { notes: 'planning note' })).status, 200);
  const other = await api('admin', 'POST', '/calendar/events', { title: 'Not in a batch', starts_at: '2027-03-29T09:00', status: 'live', calendar_id: ids.church });
  assert.equal((await api('plannerV', 'PATCH', `/calendar/events/${other.data.id}`, { title: 'x' })).status, 403, 'only their batch');
  assert.equal((await api('plannerV', 'POST', '/calendar/events', { title: 'Loose', starts_at: '2027-03-30T09:00', calendar_id: ids.church })).status, 403, 'a planner adds only to a batch');
  assert.equal((await api('plannerV', 'POST', '/calendar/events', { title: 'Wrong batch', starts_at: '2027-03-30T09:00', calendar_id: ids.church, release_id: ids.relYouth })).status, 403, 'a batch they do not plan is not theirs to add to');
  const added = await evIn('plannerV', ids.rel, { title: 'By a planner' });
  assert.equal(db.prepare('SELECT release_id, published FROM events WHERE id = ?').get(added.id).published, 0, 'legacy flag stays 0 while unreleased');
  assert.equal((await api('plannerV', 'DELETE', `/calendar/events/${added.id}`)).status, 200);
  // An unreleased event takes no sign-ups and can't be cancelled and notified.
  assert.equal((await api(null, 'POST', `/events/${e.id}/signups`, { name: 'G', email: 'g@x.org', count: 1 })).status, 404);
  assert.equal((await api('admin', 'POST', `/calendar/events/${e.id}/cancel`, {})).status, 400);
  // Not even the Home counts for the editor outside the group (planner, also staff, does count it).
  const outreach = async (who) => Object.fromEntries((await api(who, 'GET', '/dashboard/glance')).data.cards.map((c) => [c.key, c])).outreach.events;
  assert.equal((await outreach('planner')) - (await outreach('staff')), 1);
  ids.event = e.id;
});

test('batches are listed to their managers and planners; an editor outside the group sees the batch but never its events or count', async () => {
  const list = async (who) => (await api(who, 'GET', '/calendar/releases')).data.releases;
  assert.deepEqual((await list('vol')).map((r) => r.id), []);
  assert.deepEqual((await list('planner')).map((r) => r.id).sort(), [ids.rel, ids.relLoud].sort(), 'the Operations planner sees the batches Operations plans, not the Youth one');
  assert.equal((await list('planner')).every((r) => r.can_manage === false), true);
  const outsider = (await list('editor')).find((r) => r.id === ids.rel);
  assert.deepEqual([outsider.planner, outsider.event_count, outsider.can_manage], [false, null, true]);
  assert.equal((await list('editorP')).find((r) => r.id === ids.rel).event_count >= 1, true);
  assert.equal((await api('editor', 'GET', `/calendar/releases/${ids.rel}`)).status, 404, 'its events and preview are the planners’');
  const p = (await api('planner', 'GET', `/calendar/releases/${ids.rel}`)).data;
  assert.equal(p.events.some((x) => x.id === ids.event), true);
  assert.equal(p.preview.by_audience.public >= 1, true);
  // Planners can't change the batch (R3).
  for (const who of ['planner', 'plannerV']) {
    assert.equal((await api(who, 'PATCH', `/calendar/releases/${ids.rel}`, { release_at: '2027-12-20T10:00' })).status, 403, who);
    assert.equal((await api(who, 'POST', `/calendar/releases/${ids.rel}/release`, {})).status, 403, who);
    assert.equal((await api(who, 'DELETE', `/calendar/releases/${ids.rel}`, {})).status, 403, who);
  }
});

test('the job: nothing before the minute, everything at it, in the church’s time zone (including the day the clocks change), then the normal rules', async () => {
  // The clocks go forward on 14 March 2027: 10:00 that morning is CDT, 15:00 UTC.
  const dst = await release('admin', { name: 'Spring forward', release_at: '2027-03-14T10:00', team_ids: [ids.operations] });
  assert.equal(new Date(releaseInstant(db, '2027-03-14T10:00')).toISOString(), '2027-03-14T15:00:00.000Z');
  assert.equal(new Date(releaseInstant(db, '2027-12-15T10:00')).toISOString(), '2027-12-15T16:00:00.000Z');
  const pub = await evIn('admin', dst.id, { title: 'Spring public', starts_at: '2027-03-20T10:00', calendar_id: ids.church });
  const team = await evIn('admin', dst.id, { title: 'Spring youth', starts_at: '2027-03-21T10:00', calendar_id: ids.church, team_ids: [ids.youth] });
  const rules = await evIn('admin', dst.id, { title: 'Spring team only', starts_at: '2027-03-22T10:00', calendar_id: db.prepare('SELECT id FROM calendars WHERE team_id = ?').get(ids.youth).id });
  at('2027-03-14T14:59:00Z');
  assert.equal(releaseDue(db, { now }), 0);
  assert.deepEqual(none(await sees('vol', pub)), []);
  assert.equal(db.prepare('SELECT released_at FROM calendar_releases WHERE id = ?').get(dst.id).released_at, null);
  at('2027-03-14T15:00:00Z');
  assert.equal(releaseDue(db, { now }), 1);
  assert.equal(releaseDue(db, { now }), 0, 'only once');
  const rel = db.prepare('SELECT released_at FROM calendar_releases WHERE id = ?').get(dst.id);
  assert.equal(rel.released_at, '2027-03-14T15:00:00.000Z');
  // Now by the normal rules: public to everyone, the team's own calendar to its team only.
  assert.equal((await api(null, 'GET', `/events/${pub.id}`)).status, 200);
  assert.equal((await api('vol', 'GET', `/calendar/events/${rules.id}`)).status, 404);
  assert.equal((await api('youth', 'GET', `/calendar/events/${rules.id}`)).status, 200);
  assert.equal((await api('waiting', 'GET', `/events/${pub.id}`)).status, 200);
  assert.equal((await api('vol', 'GET', `/events/${team.id}`)).status, 200, 'it is also on the public calendar');
  assert.deepEqual({ ...db.prepare('SELECT published, visibility, seq FROM events WHERE id = ?').get(pub.id) }, { published: 1, visibility: 'public', seq: 1 });
  assert.equal(db.prepare('SELECT published FROM events WHERE id = ?').get(rules.id).published, 0, 'a team-only event stays unpublished for older code');
  assert.deepEqual(JSON.parse(audits('calendar.release.released')[0].detail), { id: dst.id, name: 'Spring forward', events: 3 });
  // The planning group goes back to view-only; editors edit.
  assert.equal((await api('planner', 'PATCH', `/calendar/events/${pub.id}`, { location: 'x' })).status, 403);
  assert.equal((await api('planner', 'GET', `/calendar/events/${pub.id}`)).status, 200);
  assert.equal((await api('editor', 'PATCH', `/calendar/events/${pub.id}`, { location: 'Hall' })).status, 200);
  assert.equal((await api('editor', 'PATCH', `/calendar/releases/${dst.id}`, { name: 'x' })).status, 400, 'a released batch can’t change');
  // No notice went to anyone for these events (no per-event notices for a bulk release).
  assert.equal(db.prepare("SELECT COUNT(*) n FROM notifications WHERE title LIKE '%Spring%'").get().n, 0);
  assert.equal((await api('plannerV', 'POST', '/calendar/events', { title: 'Late', starts_at: '2027-04-01T09:00', calendar_id: ids.church, release_id: dst.id })).status, 403);
  assert.equal((await api('admin', 'POST', '/calendar/events', { title: 'Late', starts_at: '2027-04-01T09:00', calendar_id: ids.church, release_id: dst.id })).status, 400, 'a batch that has gone out takes no more');
  // After the release the month shows it to everyone the calendars allow.
  assert.equal(titles(await api('vol', 'GET', '/calendar?from=2027-03-01&to=2027-03-31')).includes('Spring public'), true);
});

test('Release now and Change date: editors only; the date moves the announcement; releasing early sends it then; it goes once', async () => {
  const loud = ids.relLoud;
  const ev = await evIn('admin', loud, { title: 'Loud event', starts_at: '2027-04-04T09:00' });
  assert.equal((await api('planner', 'POST', `/calendar/releases/${loud}/release`, {})).status, 403);
  assert.equal((await api('adminN', 'PATCH', `/calendar/releases/${loud}`, { release_at: '2027-12-18T10:00' })).status, 403);
  const moved = await api('editor', 'PATCH', `/calendar/releases/${loud}`, { release_at: '2027-12-18T09:30' });
  assert.equal(moved.status, 403, 'the announcement is ticked and this editor lacks the Announcements permission');
  const ok = await api('admin', 'PATCH', `/calendar/releases/${loud}`, { release_at: '2027-12-18T09:30' });
  assert.equal(ok.status, 200);
  const a = db.prepare('SELECT * FROM announcements WHERE id = (SELECT announcement_id FROM calendar_releases WHERE id = ?)').get(loud);
  assert.equal(a.send_at, '2027-12-18 15:30:00');
  assert.equal(audits('calendar.release.date').length, 1);
  assert.equal((await api('admin', 'PATCH', `/calendar/releases/${loud}`, { release_at: '2027-02-18T09:30' })).status, 400, 'a past time means Release now, which asks first');
  assert.deepEqual(none(await sees('vol', ev)), []);
  at('2027-03-15T12:00:00Z');
  const sent = await api('editor', 'POST', `/calendar/releases/${loud}/release`, {});
  assert.equal(sent.status, 200);
  assert.equal(sent.data.events, 1);
  assert.equal(db.prepare('SELECT status FROM announcements WHERE id = ?').get(a.id).status, 'sent');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM notifications WHERE kind = 'announcement' AND title = 'The 2027 calendar is now available'").get().n >= 1, true);
  assert.equal((await api('vol', 'GET', `/calendar/events/${ev.id}`)).status, 200);
  assert.equal((await api('editor', 'POST', `/calendar/releases/${loud}/release`, {})).status, 400);
  const sentTwice = db.prepare("SELECT COUNT(*) n FROM notifications WHERE title = 'The 2027 calendar is now available' AND user_id = ?").get(ids.u_vol).n;
  assert.equal(releaseDue(db, { now }), 0);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM notifications WHERE title = 'The 2027 calendar is now available' AND user_id = ?").get(ids.u_vol).n, sentTwice);
  assert.equal(audits('calendar.release.release_now').length, 1);
});

test('the announcement follows the tick box: untick cancels it, tick again schedules a new one, deleting the batch cancels it', async () => {
  const r = await release('admin', { name: 'Tick', release_at: '2027-11-01T10:00', announce: true });
  const aId = () => db.prepare('SELECT announcement_id FROM calendar_releases WHERE id = ?').get(r.id).announcement_id;
  const first = aId();
  await api('admin', 'PATCH', `/calendar/releases/${r.id}`, { announce: false });
  assert.equal(db.prepare('SELECT status FROM announcements WHERE id = ?').get(first).status, 'canceled');
  await api('admin', 'PATCH', `/calendar/releases/${r.id}`, { announce: true });
  assert.notEqual(aId(), first);
  assert.equal(db.prepare('SELECT status FROM announcements WHERE id = ?').get(aId()).status, 'scheduled');
  assert.equal((await api('admin', 'DELETE', `/calendar/releases/${r.id}`, {})).status, 200);
  assert.equal(db.prepare("SELECT status FROM announcements WHERE title = 'Tick is now available'").all().every((x) => x.status === 'canceled'), true);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM calendar_releases WHERE id = ?').get(r.id).n, 0);
});

test('deleting a batch with events asks what to do with them, and they never become visible', async () => {
  const a = await release('admin', { name: 'A', release_at: '2027-11-02T10:00', team_ids: [ids.operations] });
  const b = await release('admin', { name: 'B', release_at: '2027-11-03T10:00', team_ids: [ids.operations] });
  const e1 = await evIn('admin', a.id, { title: 'In A' });
  assert.equal((await api('admin', 'DELETE', `/calendar/releases/${a.id}`, {})).status, 400, 'say what happens to its events');
  assert.equal((await api('editor', 'DELETE', `/calendar/releases/${a.id}`, { events: 'delete' })).status, 403, 'an editor outside the group can’t decide for events they can’t see');
  assert.equal((await api('admin', 'DELETE', `/calendar/releases/${a.id}`, { events: 'move', move_to: a.id })).status, 400);
  assert.equal((await api('admin', 'DELETE', `/calendar/releases/${a.id}`, { events: 'move', move_to: db.prepare('SELECT id FROM calendar_releases WHERE released_at IS NOT NULL').get().id })).status, 400, 'a batch that has gone out');
  assert.equal((await api('admin', 'DELETE', `/calendar/releases/${a.id}`, { events: 'move', move_to: b.id })).status, 200);
  assert.equal(db.prepare('SELECT release_id FROM events WHERE id = ?').get(e1.id).release_id, b.id);
  assert.deepEqual(none(await sees('vol', e1)), []);
  assert.equal((await api('admin', 'DELETE', `/calendar/releases/${b.id}`, { events: 'delete' })).status, 200);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM events WHERE id = ?').get(e1.id).n, 0);
  assert.equal(audits('calendar.release.delete').length >= 2, true);
});

test('the day-before reminder goes once, to the planning group and the maker, with what will become visible', async () => {
  const r = await release('admin', { name: 'Soon', release_at: '2027-05-10T10:00', team_ids: [ids.operations] });
  await evIn('admin', r.id, { title: 'Soon event', starts_at: '2027-05-11T09:00' });
  at('2027-05-08T12:00:00Z');
  assert.equal(remindDue(db, { now }), 0, 'more than a day ahead');
  at('2027-05-09T20:00:00Z');
  assert.equal(remindDue(db, { now }), 1);
  assert.equal(remindDue(db, { now }), 0, 'once');
  const got = (u) => db.prepare("SELECT body FROM notifications WHERE user_id = ? AND title LIKE '%Soon%'").all(u);
  assert.equal(got(ids.u_planner).length, 1);
  assert.match(got(ids.u_planner)[0].body, /1 event become/);
  assert.equal(got(ids.u_admin).length, 1, 'the maker');
  assert.equal(got(ids.u_vol).length + got(ids.u_staff).length + got(ids.u_editor).length, 0);
});

test('defaults: the planning teams and the time zone are set by editors who cover every campus; a different zone moves the release', async () => {
  assert.equal((await api('staff', 'PUT', '/calendar/admin/settings', { planning_team_ids: [] })).status, 403);
  assert.equal((await api('editorN', 'PUT', '/calendar/admin/settings', { planning_team_ids: [] })).status, 403);
  assert.equal((await api('editor', 'PUT', '/calendar/admin/settings', { timezone: 'Mars/Base' })).status, 400);
  assert.equal((await api('editor', 'PUT', '/calendar/admin/settings', { planning_team_ids: [ids.pastoral] })).status, 200);
  const r = await release('editor', { name: 'Defaulted', release_at: '2028-01-05T09:00' });
  assert.deepEqual(r.team_ids, [ids.pastoral]);
  // L2: the zone can't move while a batch is waiting (its announcement keeps its old send time); the same zone is fine.
  assert.equal((await api('editor', 'PUT', '/calendar/admin/settings', { timezone: 'America/Los_Angeles' })).status, 400);
  assert.equal((await api('editor', 'PUT', '/calendar/admin/settings', { timezone: 'America/Chicago' })).status, 200);
  db.prepare("UPDATE calendar_releases SET released_at = '2027-03-01T00:00:00.000Z' WHERE released_at IS NULL").run();
  assert.equal((await api('editor', 'PUT', '/calendar/admin/settings', { timezone: 'America/Los_Angeles' })).status, 200);
  assert.equal(new Date(releaseInstant(db, '2028-01-05T09:00')).toISOString(), '2028-01-05T17:00:00.000Z');
  assert.equal(audits('calendar.settings').length, 3);
  await api('editor', 'PUT', '/calendar/admin/settings', { timezone: 'America/Chicago', planning_team_ids: [ids.pastoral, ids.operations, ids.strategic] });
});

test('a planner sees Busy for another person’s private event, never its title; hidden ones are not listed (H2)', async () => {
  const rel = await release('admin', { name: 'H2', release_at: '2027-12-20T10:00', team_ids: [ids.strategic] });
  const open = await evIn('admin', rel.id, { title: 'Open planning' });
  const busy = await evIn('admin', rel.id, { title: 'Counselling day', private: 'busy' });
  const hidden = await evIn('admin', rel.id, { title: 'Secret meeting', private: 'hidden' });
  const d = (await api('plannerV', 'GET', `/calendar/releases/${rel.id}`)).data;
  assert.deepEqual(d.events.filter((e) => e.id === null).map((e) => [e.title, e.starts_at]), [['Busy', busy.starts_at]]);
  assert.equal(d.events.some((e) => e.id === open.id && e.title === 'Open planning'), true);
  const text = JSON.stringify(d);
  assert.equal(text.includes('Counselling day') || text.includes('Secret meeting'), false, 'no private title leaks');
  assert.equal(JSON.stringify((await api('admin', 'GET', `/calendar/releases/${rel.id}`)).data.events).includes('Counselling day'), true, 'admins still see everything');
  assert.equal(hidden.id > 0, true);
});

test('only the planning group or an admin changes who plans a batch (M1)', async () => {
  const rel = await release('admin', { name: 'M1', release_at: '2027-12-21T10:00', team_ids: [ids.operations] });
  assert.equal((await api('editor', 'PATCH', `/calendar/releases/${rel.id}`, { team_ids: [ids.operations, ids.youth] })).status, 403, 'an editor outside the group can’t add a team');
  assert.deepEqual(db.prepare('SELECT team_id FROM calendar_release_teams WHERE release_id = ?').all(rel.id).map((t) => t.team_id), [ids.operations]);
  assert.equal((await api('editor', 'PATCH', `/calendar/releases/${rel.id}`, { name: 'M1 renamed', team_ids: [ids.operations] })).status, 200, 'sending the same group back is not a change');
  const own = await release('admin', { name: 'M1 pastoral', release_at: '2027-12-22T10:00', team_ids: [ids.pastoral] });
  assert.equal((await api('editorP', 'PATCH', `/calendar/releases/${own.id}`, { team_ids: [ids.pastoral, ids.youth] })).status, 200, 'a planner who is an editor may');
  assert.equal((await api('admin', 'PATCH', `/calendar/releases/${rel.id}`, { team_ids: [ids.operations, ids.youth] })).status, 200);
});

test('deleting a released batch keeps its live events; deleting a waiting one archives events with paid sign-ups (M2)', async () => {
  const out = await release('admin', { name: 'M2 out', release_at: '2027-12-23T10:00', team_ids: [ids.operations] });
  const live = await evIn('admin', out.id, { title: 'Goes live' });
  assert.equal((await api('admin', 'POST', `/calendar/releases/${out.id}/release`, {})).status, 200);
  assert.equal((await api('admin', 'DELETE', `/calendar/releases/${out.id}`, {})).status, 200, 'nothing to decide: they are live already');
  assert.deepEqual({ ...db.prepare('SELECT release_id, archived FROM events WHERE id = ?').get(live.id) }, { release_id: null, archived: 0 });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM calendar_releases WHERE id = ?').get(out.id).n, 0);
  assert.equal((await api('vol', 'GET', `/events/${live.id}`)).status, 200, 'still visible');

  const wait = await release('admin', { name: 'M2 wait', release_at: '2027-12-24T10:00', team_ids: [ids.operations] });
  const paid = await evIn('admin', wait.id, { title: 'Has payments' });
  const plain = await evIn('admin', wait.id, { title: 'No payments' });
  db.prepare("INSERT INTO event_signups (event_id, key, name, status, amount_cents) VALUES (?, 'k', 'Payer', 'confirmed', 500)").run(paid.id);
  assert.equal((await api('admin', 'DELETE', `/calendar/releases/${wait.id}`, { events: 'delete' })).status, 200);
  assert.deepEqual({ ...db.prepare('SELECT archived, published, release_id FROM events WHERE id = ?').get(paid.id) }, { archived: 1, published: 0, release_id: null }, 'kept, hidden, out of the batch');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM event_signups WHERE event_id = ?').get(paid.id).n, 1, 'the payment record stays');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM events WHERE id = ?').get(plain.id).n, 0);
});

test('nobody signs up for an event that is still waiting for its release, planners included (M3)', async () => {
  const rel = await release('admin', { name: 'M3', release_at: '2027-12-25T10:00', team_ids: [ids.strategic] });
  const e = await evIn('admin', rel.id, { title: 'Early bird', signup: true });
  assert.equal(db.prepare('SELECT signup FROM events WHERE id = ?').get(e.id).signup, 1);
  const person = { name: 'Pat', email: 'pat@example.org', count: 1 };
  assert.equal((await api('plannerV', 'POST', `/events/${e.id}/signups`, person)).status, 400);
  assert.equal((await api('admin', 'POST', `/events/${e.id}/signups`, person)).status, 400);
  assert.equal((await api('admin', 'POST', `/admin/events/${e.id}/signups`, { name: 'Pat', count: 1 })).status, 400);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM event_signups WHERE event_id = ?').get(e.id).n, 0);
  assert.equal((await api('admin', 'POST', `/calendar/releases/${rel.id}/release`, {})).status, 200);
  assert.equal((await api('admin', 'POST', `/admin/events/${e.id}/signups`, { name: 'Pat', count: 1 })).status, 201, 'open once released');
});

test('a duplicate stays in the same batch, so it stays hidden until the batch goes out (L1)', async () => {
  const rel = await release('admin', { name: 'L1', release_at: '2027-12-26T10:00', team_ids: [ids.operations] });
  const e = await evIn('admin', rel.id, { title: 'Original' });
  const dup = await api('admin', 'POST', `/calendar/events/${e.id}/duplicate`, {});
  assert.equal(dup.status, 201, JSON.stringify(dup.data));
  const id = dup.data.id ?? dup.data.event_id;
  assert.equal(db.prepare('SELECT release_id FROM events WHERE id = ?').get(id).release_id, rel.id);
  assert.equal((await api('vol', 'GET', `/events/${id}`)).status, 404);
});
