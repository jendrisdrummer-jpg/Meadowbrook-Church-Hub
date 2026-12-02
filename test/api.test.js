// End-to-end API tests against an in-memory database.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { openDb } from '../server/db.js';
import { createApp } from '../server/index.js';
import { startSession } from '../server/auth.js';
import http from 'node:http';
import { sendReminders } from '../server/notify.js';
import { sendTaskReminders, nextDue } from '../server/routes/tasks.js';
import { syncCalls } from '../server/routes/calls.js';
import { coverFee } from '../server/stripe.js';
import { outbox } from '../server/mail.js';

process.env.MB_PUSH_ALLOW_LOCAL = '1';

let server, base, db, upDir;
const cookies = {};

before(async () => {
  db = openDb(':memory:');
  upDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-up-'));
  server = createApp({ db, uploadDir: upDir }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  // Accounts: an admin, a North-campus-only staffer, and a volunteer.
  db.exec(`INSERT INTO campuses (id, name, short_name, timezone) VALUES (1, 'Meadowbrook North', 'North', 'America/Chicago'), (2, 'Meadowbrook South', 'South', 'America/Chicago');`);
  for (const [key, email, role, campuses] of [['admin', 'admin@mb.org', 'admin', null], ['north', 'north@mb.org', 'staff', '[1]'], ['vol', 'vol@mb.org', 'volunteer', null]]) {
    const id = db.prepare('INSERT INTO users (email, role, campus_ids) VALUES (?, ?, ?)').run(email, role, campuses).lastInsertRowid;
    const res = { setHeader: (_k, v) => { cookies[key] = v.split(';')[0]; } };
    startSession(db, { secure: false }, res, id);
  }
});

after(() => server.close());

const addDays = (day, n) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
// The first Sunday at least `minDays` from today.
function nextSunday(minDays = 0) {
  const d = addDays(new Date().toISOString().slice(0, 10), minDays);
  return addDays(d, (7 - new Date(`${d}T12:00:00Z`).getUTCDay()) % 7);
}

async function api(role, method, url, body) {
  const res = await fetch(base + '/api' + url, {
    method,
    headers: { 'content-type': 'application/json', 'x-mb': '1', ...(role ? { cookie: cookies[role] } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text();
  return { status: res.status, data };
}

test('requires sign-in and the app header', async () => {
  assert.equal((await api(null, 'GET', '/people')).status, 401);
  const res = await fetch(base + '/api/people', { method: 'POST', headers: { cookie: cookies.admin, 'content-type': 'application/json' }, body: '{}' });
  assert.equal(res.status, 403);
  // Other sites (YouTube's player) see our address, never a page.
  assert.equal((await fetch(`${base}/healthz`)).headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
});

test('people, households and duplicate detection', async () => {
  const a = await api('admin', 'POST', '/people', { first_name: 'Sarah', last_name: 'Miller', email: 'Sarah@Example.com', campus_id: 1, new_household: true });
  assert.equal(a.status, 201);
  assert.equal(a.data.email, 'sarah@example.com');
  assert.ok(a.data.household_id);
  const dup = await api('admin', 'POST', '/people', { first_name: 'sarah', last_name: 'miller', email: 'sarah@example.com' });
  assert.equal(dup.status, 409);
  const kid = await api('admin', 'POST', '/people', { first_name: 'Emma', last_name: 'Miller', birthdate: '2019-05-01', household_id: a.data.household_id, household_role: 'child', campus_id: 1, allergies: 'Peanuts' });
  assert.equal(kid.status, 201);
  const detail = await api('admin', 'GET', `/people/${a.data.id}`);
  assert.equal(detail.data.household.members.length, 2);
  const search = await api('admin', 'GET', '/people?q=mill');
  assert.equal(search.data.total, 2);
});

test('campus permissions keep staff to their campus', async () => {
  const south = await api('admin', 'POST', '/people', { first_name: 'Tom', last_name: 'South', campus_id: 2 });
  assert.equal((await api('north', 'GET', `/people/${south.data.id}`)).status, 403);
  assert.equal((await api('north', 'POST', '/people', { first_name: 'X', campus_id: 2 })).status, 403);
  const list = await api('north', 'GET', '/people');
  assert.ok(list.data.rows.every((p) => p.campus_id !== 2));
  assert.equal((await api('vol', 'GET', '/people')).status, 403);
});

test('teams, service types, scheduling, conflicts and responses', async () => {
  const team = await api('admin', 'POST', '/teams', { name: 'Worship', positions: ['Vocals', 'Drums'] });
  const t = (await api('admin', 'GET', `/teams/${team.data.id}`)).data;
  const [vocals, drums] = t.positions;
  assert.equal((await api('admin', 'POST', `/teams/${team.data.id}/positions`, { name: 'drums' })).status, 400); // no duplicates
  assert.equal((await api('admin', 'PATCH', `/positions/${vocals.id}`, { name: 'Drums' })).status, 400);
  const drummer = (await api('admin', 'POST', '/people', { first_name: 'Dan', last_name: 'Drums', campus_id: 1, email: 'vol@mb.org' })).data;
  db.prepare('UPDATE users SET person_id = ? WHERE email = ?').run(drummer.id, 'vol@mb.org');
  await api('admin', 'PUT', `/teams/${team.data.id}/members/${drummer.id}`, { position_ids: [drums.id] });
  // Serves at both campuses, so the clash below is about the overlap rather than the campus.
  assert.equal((await api('admin', 'PUT', `/people/${drummer.id}/serving-campuses`, { campus_ids: [1, 2] })).status, 200);

  // Two repeating Sunday services starting next week, at overlapping times on different campuses.
  const sunday = nextSunday(7);
  const st = await api('admin', 'POST', '/series', { campus_id: 1, starts_on: sunday, start_time: '09:00', needs: [{ position_id: drums.id, count: 1 }, { position_id: vocals.id, count: 2 }] });
  assert.equal(st.status, 201);
  const st2 = await api('admin', 'POST', '/series', { campus_id: 2, starts_on: sunday, start_time: '09:30', needs: [{ position_id: drums.id, count: 1 }] });

  const services = (await api('admin', 'GET', `/services?from=${sunday}&to=${addDays(sunday, 20)}`)).data;
  assert.equal(services.filter((s) => s.service_type_id === st.data.id).length, 3);
  const north = services.find((s) => s.service_type_id === st.data.id);
  const south = services.find((s) => s.service_type_id === st2.data.id && s.starts_at.slice(0, 10) === north.starts_at.slice(0, 10));
  assert.equal(north.starts_at, `${sunday}T09:00`);
  assert.equal(north.needed, 3);

  const fill = await api('admin', 'POST', `/services/${north.id}/autofill`, { team_id: team.data.id });
  assert.deepEqual(fill.data.added.map((a) => a.position), ['Drums']);
  // Same person can't be booked at the overlapping South service.
  const clash = await api('admin', 'POST', `/services/${south.id}/assignments`, { position_id: drums.id, person_id: drummer.id });
  assert.equal(clash.status, 409);
  assert.match(clash.data.error, /Already serving Drums at North/);

  // Spots are drafts until requests are sent; then the volunteer sees and accepts theirs.
  assert.equal((await api('vol', 'GET', '/my/schedule')).data.assignments.length, 0);
  assert.equal((await api('admin', 'POST', '/assignments/send', { service_ids: [north.id] })).data.sent, 1);
  const mine = await api('vol', 'GET', '/my/schedule');
  assert.equal(mine.data.assignments.length, 1);
  assert.equal((await api('vol', 'PATCH', `/assignments/${mine.data.assignments[0].id}`, { status: 'accepted' })).status, 200);
  const svc = await api('vol', 'GET', `/services/${north.id}`);
  assert.equal(svc.status, 200);
  assert.equal(svc.data.positions.find((p) => p.id === drums.id).assignments[0].status, 'accepted');
  // Volunteers can look at any service, without contact details, drafts or decline reasons.
  const other = await api('vol', 'GET', `/services/${south.id}`);
  assert.equal(other.status, 200);
  assert.ok(other.data.positions.every((p) => p.assignments.length && p.assignments.every((a) => a.sent_at && a.email === undefined && a.phone === undefined)));
  const all = (await api('vol', 'GET', `/services?all=1&from=${sunday}&to=${addDays(sunday, 6)}`)).data;
  assert.ok(all.some((x) => x.id === south.id));
  assert.equal(all.find((x) => x.id === north.id).my_status, 'accepted');
  assert.ok(!(await api('vol', 'GET', `/services?from=${sunday}&to=${addDays(sunday, 6)}`)).data.some((x) => x.id === south.id));

  // Blockouts block scheduling.
  const later = services.find((s) => s.service_type_id === st.data.id && s.id !== north.id);
  await api('vol', 'POST', '/blockouts', { start_date: later.starts_at.slice(0, 10), reason: 'Vacation' });
  const blocked = await api('admin', 'POST', `/services/${later.id}/assignments`, { position_id: drums.id, person_id: drummer.id });
  assert.equal(blocked.status, 409);
  assert.match(blocked.data.error, /Vacation/);

  // Plan items and copying a plan.
  const song = await api('admin', 'POST', '/songs', { title: 'Way Maker', default_key: 'E' });
  await api('admin', 'POST', `/services/${north.id}/items`, { kind: 'header', title: 'Worship' });
  const items = await api('admin', 'POST', `/services/${north.id}/items`, { kind: 'song', song_id: song.data.id, length_sec: 300 });
  assert.equal(items.data[1].title, 'Way Maker');
  assert.equal(items.data[1].song_key, 'E');
  const copied = await api('admin', 'POST', `/services/${later.id}/copy-plan`, { from_service_id: north.id });
  assert.equal(copied.data.length, 2);
  // Song files: charts and audio on a song show in every plan that uses it.
  const up = (who, type, name, body, key = '') => fetch(`${base}/api/songs/${song.data.id}/files?name=${encodeURIComponent(name)}&key=${key}`, { method: 'POST', headers: { cookie: cookies[who], 'x-mb': '1', 'content-type': type }, body });
  assert.equal((await up('vol', 'application/pdf', 'Way Maker - Chords', '%PDF-1.4 x')).status, 403);
  assert.equal((await up('admin', 'application/x-msdownload', 'virus', 'MZ')).status, 400);
  const chart = await (await up('admin', 'application/pdf', 'Way Maker - Chords', '%PDF-1.4 chart', 'E')).json();
  const lyrics = await (await up('admin', 'application/pdf', 'Way Maker Lyrics', '%PDF-1.4 lyrics')).json();
  const audio = await (await up('admin', 'audio/mpeg', 'Way Maker (rehearsal)', 'ID3fake')).json();
  assert.deepEqual([chart.kind, chart.song_key, lyrics.kind, audio.kind], ['chart', 'E', 'lyrics', 'audio']);
  const plan = (await api('vol', 'GET', `/services/${north.id}`)).data.items.find((i) => i.song_id === song.data.id);
  assert.deepEqual(plan.files.map((f) => f.name).sort(), ['Way Maker (rehearsal)', 'Way Maker - Chords', 'Way Maker Lyrics']);
  assert.ok(!('file' in plan.files[0])); // the stored name stays private
  const got = await fetch(`${base}/api/song-files/${audio.id}`, { headers: { cookie: cookies.vol } });
  assert.equal(got.headers.get('content-type'), 'audio/mpeg');
  assert.equal(await got.text(), 'ID3fake');
  const part = await fetch(`${base}/api/song-files/${audio.id}`, { headers: { cookie: cookies.vol, range: 'bytes=0-2' } });
  assert.equal(part.status, 206); // audio can be scrubbed
  assert.equal((await fetch(`${base}/api/song-files/${audio.id}`)).status, 401);
  await api('admin', 'PATCH', `/song-files/${lyrics.id}`, { kind: 'sheet', song_key: 'D' });
  assert.equal((await api('vol', 'GET', `/songs/${song.data.id}/files`)).data.find((f) => f.id === lyrics.id).kind, 'sheet');
  assert.equal((await api('vol', 'GET', '/songs')).data.find((x) => x.id === song.data.id).file_count, 3);
  assert.equal((await api('vol', 'DELETE', `/song-files/${lyrics.id}`)).status, 403);
  await api('admin', 'DELETE', `/song-files/${lyrics.id}`);
  assert.equal((await api('vol', 'GET', `/song-files/${lyrics.id}`)).status, 404);
});

test('repeating services: skip one, change the future, stop the series', async () => {
  const start = nextSunday(70);
  const created = await api('admin', 'POST', '/series', { campus_id: 1, starts_on: start, start_time: '18:00', every_weeks: 2, title: 'Evening' });
  const list = async () => (await api('admin', 'GET', `/services?from=${start}&to=${addDays(start, 42)}`)).data.filter((s) => s.service_type_id === created.data.id);
  let rows = await list();
  assert.deepEqual(rows.map((s) => s.starts_at.slice(0, 10)), [0, 14, 28, 42].map((n) => addDays(start, n)));
  assert.equal(rows[0].title, 'Evening');

  // Deleting one service skips that date for good.
  await api('admin', 'DELETE', `/services/${rows[1].id}`);
  rows = await list();
  assert.equal(rows.length, 3);
  assert.ok(!rows.some((s) => s.starts_at.startsWith(addDays(start, 14))));

  // Changing the series from the third date on moves only those services.
  await api('admin', 'PATCH', `/series/${created.data.id}`, { from_date: addDays(start, 28), start_time: '18:30' });
  rows = await list();
  assert.deepEqual(rows.map((s) => s.starts_at.slice(11)), ['18:00', '18:30', '18:30']);

  // One service can need different positions without changing the others.
  const pos = (await api('admin', 'GET', '/teams')).data[0].positions[0];
  await api('admin', 'PUT', `/services/${rows[0].id}/needs`, { needs: [{ position_id: pos.id, count: 4 }] });
  rows = await list();
  assert.deepEqual(rows.map((s) => s.needed), [4, 0, 0]);

  // Stopping the series removes it from that date on.
  const stop = await api('admin', 'DELETE', `/series/${created.data.id}?from=${addDays(start, 28)}`);
  assert.equal(stop.data.removed, 2);
  assert.equal((await list()).length, 1);
  assert.ok((await api('admin', 'GET', '/series')).data.some((t) => t.id === created.data.id));

  // Deleting it from today on removes every upcoming service and takes it off the list; past ones stay.
  db.prepare("INSERT INTO services (campus_id, service_type_id, starts_at, duration_min) VALUES (1, ?, '2020-01-05T18:00', 60)").run(created.data.id);
  await api('admin', 'DELETE', `/series/${created.data.id}?from=${new Date().toISOString().slice(0, 10)}`);
  assert.equal((await list()).length, 0);
  assert.ok(!(await api('admin', 'GET', '/series')).data.some((t) => t.id === created.data.id));
  assert.ok(db.prepare("SELECT 1 FROM services WHERE service_type_id = ? AND starts_at = '2020-01-05T18:00'").get(created.data.id));
});

test('roll call marks people and families, and feeds follow-up lists', async () => {
  const day = new Date(Date.now() - 2 * 864e5).toISOString().slice(0, 10);
  const svc = (await api('admin', 'POST', '/services', { campus_id: 1, starts_at: `${day}T10:00` })).data;
  const roll = (await api('admin', 'GET', `/services/${svc.id}/roll`)).data;
  const sarah = roll.people.find((p) => p.first_name === 'Sarah');
  const family = roll.people.filter((p) => p.household_id === sarah.household_id).map((p) => p.id);
  assert.ok(family.length >= 2);
  let r = await api('admin', 'POST', `/services/${svc.id}/roll`, { person_ids: family, present: true });
  assert.equal(r.data.present, family.length);
  r = await api('admin', 'POST', `/services/${svc.id}/roll`, { person_ids: [sarah.id], present: false });
  assert.equal(r.data.present, family.length - 1);
  assert.equal((await api('vol', 'GET', `/services/${svc.id}/roll`)).status, 403);
  const follow = (await api('admin', 'GET', '/attendance/people')).data;
  assert.ok(follow.first_time.some((p) => family.includes(p.id) && p.id !== sarah.id));
  const hist = (await api('admin', 'GET', `/people/${family.find((id) => id !== sarah.id)}/attendance`)).data;
  assert.equal(hist.recent.length, 1);
});

test('order-of-service details, one start row, locking and edit permissions', async () => {
  const day = nextSunday(30);
  const svc = (await api('admin', 'POST', '/services', { campus_id: 1, starts_at: `${day}T10:00` })).data;
  let items = (await api('admin', 'POST', `/services/${svc.id}/items`, { kind: 'item', category: 'Announcement', title: 'Service Huddle', length_sec: 2100, info: 'Pastor Dallas' })).data;
  assert.equal(items[0].category, 'Announcement');
  assert.equal(items[0].info, 'Pastor Dallas');
  await api('admin', 'POST', `/services/${svc.id}/items`, { kind: 'header', title: 'Pre-service', is_start: true });
  items = (await api('admin', 'POST', `/services/${svc.id}/items`, { kind: 'header', title: 'Service Start', is_start: true })).data;
  assert.deepEqual(items.map((i) => i.is_start), [0, 0, 1]);

  // Staff (North) can edit; a lock stops them but not an admin.
  assert.equal((await api('north', 'POST', `/services/${svc.id}/items`, { kind: 'item', title: 'Welcome' })).status, 201);
  assert.equal((await api('north', 'PATCH', `/services/${svc.id}`, { locked: true })).status, 200);
  const blocked = await api('north', 'POST', `/services/${svc.id}/items`, { kind: 'item', title: 'Nope' });
  assert.equal(blocked.status, 400);
  assert.match(blocked.data.error, /locked/);
  assert.equal((await api('north', 'PATCH', `/services/${svc.id}`, { title: 'Changed' })).status, 400);
  assert.equal((await api('admin', 'POST', `/services/${svc.id}/items`, { kind: 'item', title: 'Admin fix' })).status, 201);
  const seen = (await api('north', 'GET', `/services/${svc.id}`)).data;
  assert.equal(seen.can_edit_plan, false);
  assert.equal((await api('north', 'PATCH', `/services/${svc.id}`, { locked: false })).status, 200);

  // Settings can raise who may edit plans.
  await api('admin', 'PATCH', '/settings', { plan_edit_role: 'admin' });
  assert.equal((await api('north', 'POST', `/services/${svc.id}/items`, { kind: 'item', title: 'Nope' })).status, 403);
  await api('admin', 'PATCH', '/settings', { plan_edit_role: 'leader' });
  assert.equal((await api('admin', 'PATCH', '/settings', { schedule_role: 'everyone' })).status, 400);
});

test('profile fields: milestones, validation, filtering, visibility and import', async () => {
  const fields = (await api('admin', 'GET', '/profile-fields')).data;
  const by = (label) => fields.find((f) => f.label === label);
  assert.ok(by('Baptism date') && by('Holy Ghost date') && by("Baptized in Jesus' name") && by('Filled with the Holy Ghost') && by('Classes completed'));
  assert.ok(!by('New birth'), 'the New birth steps are replaced by check marks');
  const sarah = (await api('admin', 'GET', '/people?q=sarah')).data.rows[0];
  const put = (values, role = 'admin') => api(role, 'PUT', `/people/${sarah.id}/profile`, { values });
  assert.equal((await put({ [by('Baptism date').id]: 'last spring' })).status, 400);
  assert.equal((await put({ [by('Leadership track').id]: 'Maybe' })).status, 400);
  assert.equal((await put({ [by('Baptism date').id]: '2025-04-20', [by("Baptized in Jesus' name").id]: true, [by('Filled with the Holy Ghost').id]: false, [by('Classes completed').id]: ['Foundations'] })).status, 200);
  const prof = (await api('admin', 'GET', `/people/${sarah.id}/profile`)).data;
  assert.equal(prof.values[by('Baptism date').id], '2025-04-20');
  assert.deepEqual(prof.values[by('Classes completed').id], ['Foundations']);

  // Filter the directory by a milestone.
  const q = (f, v) => api('admin', 'GET', `/people?field_id=${by(f).id}&field_value=${encodeURIComponent(v)}`).then((r) => r.data.rows.map((p) => p.id));
  assert.deepEqual(await q("Baptized in Jesus' name", 'yes'), [sarah.id]);
  assert.deepEqual(await q('Filled with the Holy Ghost', 'no'), [sarah.id]);
  assert.deepEqual(await q('Filled with the Holy Ghost', 'yes'), []);
  assert.deepEqual(await q('Classes completed', 'Foundations'), [sarah.id]);
  assert.ok(!(await q('Baptism date', 'unset')).includes(sarah.id));
  assert.ok((await q('Baptism date', 'set')).includes(sarah.id));

  // A staff-only field is hidden from leaders; a volunteer can't read profiles at all.
  const secret = (await api('admin', 'POST', '/profile-fields', { label: 'Pastoral notes', type: 'longtext', section: 'Care', visibility: 'staff' })).data;
  db.prepare("INSERT INTO users (email, role) VALUES ('leader@mb.org', 'leader')").run();
  const lid = db.prepare("SELECT id FROM users WHERE email = 'leader@mb.org'").get().id;
  const res = { setHeader: (_k, v) => { cookies.leader = v.split(';')[0]; } };
  (await import('../server/auth.js')).startSession(db, { secure: false }, res, lid);
  assert.ok(!(await api('leader', 'GET', '/profile-fields')).data.some((f) => f.id === secret.id));
  assert.equal((await api('vol', 'GET', `/people/${sarah.id}/profile`)).status, 403);
  assert.equal((await put({ [by('Baptism date').id]: '2025-01-01' }, 'leader')).status, 403);

  // Options are required for choice fields; types can't change once answered.
  assert.equal((await api('admin', 'POST', '/profile-fields', { label: 'Empty', type: 'choice' })).status, 400);
  assert.equal((await api('admin', 'PATCH', `/profile-fields/${by('Baptism date').id}`, { type: 'text' })).status, 400);

  // CSV columns named like a field import into it.
  const csv = "First Name,Last Name,Email,Baptism Date,Filled with the Holy Ghost\nGina,Holt,gina@x.com,5/4/2024,yes\n";
  const pv = await fetch(base + '/api/import/preview', { method: 'POST', headers: { cookie: cookies.admin, 'x-mb': '1', 'content-type': 'text/csv' }, body: csv }).then((r) => r.json());
  assert.equal(pv.mapping[`field:${by('Baptism date').id}`], 'Baptism Date');
  await api('admin', 'POST', '/import/people', { csv, mapping: pv.mapping });
  const gina = (await api('admin', 'GET', '/people?q=gina')).data.rows[0];
  const gp = (await api('admin', 'GET', `/people/${gina.id}/profile`)).data.values;
  assert.equal(gp[by('Baptism date').id], '2024-05-04');
  assert.equal(gp[by('Filled with the Holy Ghost').id], true);
});

test('service templates: fill-in slots, apply, save-as, and repeating services', async () => {
  const tpl = (await api('admin', 'POST', '/templates', { name: 'Sunday Morning' })).data;
  assert.equal((await api('north', 'POST', '/templates', { name: 'Church-wide from staff' })).status, 403);
  assert.equal((await api('vol', 'GET', '/templates')).status, 403);
  await api('admin', 'POST', `/templates/${tpl.id}/items`, { kind: 'item', category: 'Announcement', title: 'Service Huddle', length_sec: 2100 });
  await api('admin', 'POST', `/templates/${tpl.id}/items`, { kind: 'header', title: 'Service Start', is_start: true });
  let items = (await api('admin', 'POST', `/templates/${tpl.id}/items`, { kind: 'song' })).data;
  assert.equal(items.at(-1).placeholder, 1);
  await api('admin', 'POST', `/templates/${tpl.id}/items`, { kind: 'item', category: 'Message', title: 'Sermon', length_sec: 2100, placeholder: true });
  const pos = (await api('admin', 'GET', '/teams')).data[0].positions[0];
  await api('admin', 'PUT', `/templates/${tpl.id}/needs`, { needs: [{ position_id: pos.id, count: 2 }] });

  // A one-off service started from the template gets its plan and positions.
  const day = nextSunday(90);
  const svc = (await api('admin', 'POST', '/services', { campus_id: 1, starts_at: `${day}T10:00`, template_id: tpl.id })).data;
  let full = (await api('admin', 'GET', `/services/${svc.id}`)).data;
  assert.deepEqual(full.items.map((i) => i.title), ['Service Huddle', 'Service Start', 'Song', 'Sermon']);
  assert.equal(full.positions.find((p) => p.id === pos.id).needed, 2);
  const listed = (await api('admin', 'GET', `/services?from=${day}&to=${day}`)).data.find((x) => x.id === svc.id);
  assert.equal(listed.to_fill, 2);

  // Filling a slot clears its flag.
  const song = (await api('admin', 'POST', '/songs', { title: 'Firm Foundation' })).data;
  const slot = full.items.find((i) => i.title === 'Song');
  await api('admin', 'PATCH', `/items/${slot.id}`, { song_id: song.id, title: 'Firm Foundation' });
  full = (await api('admin', 'GET', `/services/${svc.id}`)).data;
  assert.equal(full.items.find((i) => i.id === slot.id).placeholder, 0);

  // Apply again (append) and replace.
  assert.equal((await api('admin', 'POST', `/services/${svc.id}/apply-template`, { template_id: tpl.id })).data.length, 8);
  assert.equal((await api('admin', 'POST', `/services/${svc.id}/apply-template`, { template_id: tpl.id, replace: true })).data.length, 4);

  // Save a real service as a template.
  const copy = (await api('admin', 'POST', '/templates', { name: 'Copy', from_service_id: svc.id })).data;
  assert.equal((await api('admin', 'GET', `/templates/${copy.id}`)).data.items.length, 4);

  // A repeating service linked to the template fills each new service.
  const series = (await api('admin', 'POST', '/series', { campus_id: 1, starts_on: nextSunday(95), start_time: '11:00', template_id: tpl.id })).data;
  const first = (await api('admin', 'GET', `/services/${series.first_service_id}`)).data;
  assert.equal(first.items.length, 4);
  assert.equal(first.positions.find((p) => p.id === pos.id).needed, 2);
});

test('month schedule: grid, members and filling the month for one team', async () => {
  const team = await api('admin', 'POST', '/teams', { name: 'Greeters', campus_id: 2, positions: ['Door'] });
  const door = (await api('admin', 'GET', `/teams/${team.data.id}`)).data.positions[0];
  const people = [];
  for (const name of ['Ann', 'Bo', 'Cy']) {
    const p = (await api('admin', 'POST', '/people', { first_name: name, last_name: 'Greeter', campus_id: 2 })).data;
    await api('admin', 'PUT', `/teams/${team.data.id}/members/${p.id}`, { position_ids: [door.id] });
    people.push(p);
  }
  // Wednesdays for four weeks, one greeter each.
  const first = addDays(nextSunday(35), 3);
  const st = await api('admin', 'POST', '/series', { campus_id: 2, starts_on: first, start_time: '19:00', ends_on: addDays(first, 21), needs: [{ position_id: door.id, count: 1 }] });
  db.prepare("INSERT INTO blockouts (person_id, start_date, end_date, reason) VALUES (?, ?, ?, 'Trip')").run(people[0].id, first, first);
  const month = first.slice(0, 7);

  assert.equal((await api('vol', 'GET', `/schedule?month=${month}`)).status, 403);
  const grid = (await api('admin', 'GET', `/schedule?month=${month}&series_id=${st.data.id}&team_id=${team.data.id}`)).data;
  assert.ok(grid.services.length >= 1 && grid.services.every((x) => x.service_type_id === st.data.id && x.starts_at.startsWith(month)));
  assert.deepEqual(grid.positions.map((p) => p.name), ['Door']);
  assert.equal(grid.cells[`${grid.services[0].id}:${door.id}`].needed, 1);
  assert.equal(grid.members.length, 3);
  assert.equal(grid.members.find((m) => m.id === people[0].id).away[0].reason, 'Trip');

  const fill = await api('admin', 'POST', '/schedule/autofill', { service_ids: grid.services.map((x) => x.id), team_id: team.data.id });
  assert.equal(fill.data.added.length, grid.services.length);
  const after = (await api('admin', 'GET', `/schedule?month=${month}&series_id=${st.data.id}&team_id=${team.data.id}`)).data;
  // Shared fairly, and nobody scheduled while away.
  const counts = after.members.map((m) => m.month_count);
  assert.ok(Math.max(...counts) - Math.min(...counts) <= 1);
  const firstCell = after.cells[`${after.services[0].id}:${door.id}`];
  if (after.services[0].starts_at.startsWith(first)) assert.notEqual(firstCell.assignments[0].person_id, people[0].id);
  // North-only staff can't schedule South services.
  assert.equal((await api('north', 'POST', '/schedule/autofill', { service_ids: [after.services[0].id], team_id: team.data.id })).status, 403);
});

test('notifications: scheduled, declined to leaders, reminders, push and preferences', async (t) => {
  // A stand-in push service that records what it receives.
  const got = [];
  const pushServer = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => { got.push({ url: req.url, headers: req.headers, body: Buffer.concat(chunks) }); res.writeHead(201).end(); });
  }).listen(0);
  await new Promise((r) => pushServer.once('listening', r));
  t.after(() => { pushServer.closeAllConnections(); pushServer.close(); });
  const endpoint = `http://127.0.0.1:${pushServer.address().port}/push/vol`;

  const vol = db.prepare("SELECT person_id FROM users WHERE email = 'vol@mb.org'").get().person_id;
  await api('vol', 'POST', '/notifications/read', {}); // earlier tests scheduled them too
  const lead = (await api('admin', 'POST', '/people', { first_name: 'Lee', last_name: 'Leader', campus_id: 1 })).data;
  db.prepare("UPDATE users SET person_id = ? WHERE email = 'north@mb.org'").run(lead.id);
  const team = await api('admin', 'POST', '/teams', { name: 'Parking', campus_id: 1, positions: ['Lot'] });
  const lot = (await api('admin', 'GET', `/teams/${team.data.id}`)).data.positions[0];
  await api('admin', 'PUT', `/teams/${team.data.id}/members/${vol}`, { position_ids: [lot.id] });
  await api('admin', 'PUT', `/teams/${team.data.id}/members/${lead.id}`, { position_ids: [lot.id], is_leader: true });

  assert.equal((await api('vol', 'POST', '/push/subscriptions', { endpoint: 'https://evil.example.com/x', keys: { p256dh: 'a', auth: 'b' } })).status, 400);
  const key = (await api('vol', 'GET', '/me/notify')).data.public_key;
  assert.equal(Buffer.from(key, 'base64url').length, 65);
  const crypto = await import('node:crypto');
  const ua = crypto.createECDH('prime256v1'); ua.generateKeys();
  const sub = await api('vol', 'POST', '/push/subscriptions', { endpoint, keys: { p256dh: ua.getPublicKey('base64url'), auth: crypto.randomBytes(16).toString('base64url') }, device: 'Test phone' });
  assert.equal(sub.status, 201);

  // Scheduled: an inbox item and a push with Accept/Decline.
  const day = nextSunday(21);
  const svc = (await api('admin', 'POST', '/services', { campus_id: 1, starts_at: `${day}T08:00` })).data;
  const a = await api('admin', 'POST', `/services/${svc.id}/assignments`, { position_id: lot.id, person_id: vol });
  assert.equal((await api('vol', 'GET', '/notifications')).data.unread, 0); // a draft until sent
  await api('admin', 'POST', '/assignments/send', { service_ids: [svc.id] });
  let inbox = (await api('vol', 'GET', '/notifications')).data;
  assert.equal(inbox.unread, 1);
  assert.match(inbox.items[0].title, /scheduled: Lot/);
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(got.length, 1);
  assert.equal(got[0].headers['content-encoding'], 'aes128gcm');
  assert.match(got[0].headers.authorization, /^vapid t=.+, k=/);
  // Scheduling the same spot again doesn't notify twice.
  await api('admin', 'POST', `/services/${svc.id}/assignments`, { position_id: lot.id, person_id: vol });
  assert.equal((await api('vol', 'GET', '/notifications')).data.unread, 1);

  // Declining tells the team leader.
  await api('vol', 'PATCH', `/assignments/${a.data.id}`, { status: 'declined', reason: 'Out of town' });
  const leaderBox = (await api('north', 'GET', '/notifications')).data;
  assert.match(leaderBox.items[0].title, /Dan Drums can’t make it/);
  assert.match(leaderBox.items[0].body, /Out of town/);

  // Reminders a day ahead, once; turned-off kinds stay in the inbox but aren't pushed.
  await api('vol', 'PATCH', '/me/notify', { reminder: false, reminders: false, scheduled: true });
  const soon = new Date(Date.now() + 24 * 3600e3).toLocaleString('sv-SE', { timeZone: 'America/Chicago' }).replace(' ', 'T').slice(0, 16);
  const svc2 = (await api('admin', 'POST', '/services', { campus_id: 1, starts_at: soon })).data;
  const a2 = await api('admin', 'POST', `/services/${svc2.id}/assignments`, { position_id: lot.id, person_id: vol });
  assert.equal(sendReminders(db), 0); // drafts get no reminders
  db.prepare("UPDATE assignments SET sent_at = datetime('now', '-2 days') WHERE id = ?").run(a2.data.id);
  assert.ok(sendReminders(db) >= 1);
  assert.equal(sendReminders(db), 0);
  inbox = (await api('vol', 'GET', '/notifications')).data;
  assert.ok(inbox.items.some((n) => n.kind === 'reminder' && /Lot at/.test(n.body)));
  await api('vol', 'POST', '/notifications/read', {});
  assert.equal((await api('vol', 'GET', '/notifications')).data.unread, 0);
  pushServer.close();
});

test('member app: public config, App Builder rules, connect cards', async () => {
  // Guests (no sign-in) can load the app and send a connect card.
  const cfg = await api(null, 'GET', '/app/config');
  assert.equal(cfg.status, 200);
  assert.equal(cfg.data.user, null);
  assert.ok(cfg.data.config.tabs.some((t) => t.type === 'more'));
  assert.equal((await api(null, 'GET', '/connect-cards')).status, 401);

  // Only staff edit the app, and the bottom bar holds 5 tabs.
  const next = structuredClone(cfg.data.config);
  next.give_url = 'https://give.example.org';
  next.tabs.splice(1, 0, { id: 'about', type: 'page', label: 'About', icon: 'info', on: false, title: 'Who we are', body: 'Hi' });
  assert.equal((await api('vol', 'PUT', '/app/config', next)).status, 403);
  assert.equal((await api('admin', 'PUT', '/app/config', { ...next, tabs: next.tabs.map((t) => ({ ...t, on: true })) })).status, 400);
  assert.equal((await api('admin', 'PUT', '/app/config', { ...next, give_url: 'javascript:alert(1)' })).status, 400);
  const saved = await api('admin', 'PUT', '/app/config', next);
  assert.equal(saved.status, 200);
  assert.equal(saved.data.tabs.at(-1).type, 'more');
  assert.equal((await api(null, 'GET', '/app/config')).data.config.give_url, 'https://give.example.org');

  await api('admin', 'POST', '/notifications/read', {});
  assert.equal((await api(null, 'POST', '/public/connect', { first_name: 'Gus' })).status, 400);
  const sent = await api(null, 'POST', '/public/connect', { first_name: 'Gus', last_name: 'Guest', email: 'gus@example.com', phone: '555-123-4567', campus_id: 1, first_time: true, interests: ['Baptism', 'Not a real choice'], message: 'Pray for my mom' });
  assert.equal(sent.status, 201);
  const cards = (await api('admin', 'GET', '/connect-cards')).data;
  const card = cards.find((c) => c.id === sent.data.id);
  assert.deepEqual(card.interests, ['Baptism']);
  assert.equal(card.first_time, 1);
  assert.match((await api('admin', 'GET', '/notifications')).data.items[0].title, /New connect card: Gus Guest/);
  // South-only staff don't see North cards.
  assert.ok(!(await api('north', 'GET', '/connect-cards')).data.some((c) => c.campus_id === 2));
  await api('admin', 'PATCH', `/connect-cards/${card.id}`, { done: true });
  assert.ok(!(await api('admin', 'GET', '/connect-cards')).data.some((c) => c.id === card.id));
  assert.ok((await api('admin', 'GET', '/connect-cards?status=done')).data.some((c) => c.id === card.id));

  // Signed in, the app knows who you are.
  assert.equal((await api('vol', 'GET', '/app/config')).data.user.role, 'volunteer');

  // Home screen widgets: an old "buttons" block becomes one Button widget per button.
  const { setSetting } = await import('../server/db.js');
  setSetting(db, 'app_config', { ...saved.data, home: [{ id: 'old', type: 'buttons', items: [{ label: 'Give', tab: 'give' }, { label: 'Events', url: 'https://ev.example.org' }] }, { id: 'hi', type: 'text', title: 'Hi', text: 'There' }] });
  const up = (await api(null, 'GET', '/app/config')).data.config.home;
  assert.deepEqual(up.map((w) => [w.type, w.size]), [['button', 'M'], ['button', 'M'], ['text', 'F']]);
  assert.equal(up[0].icon, 'heart');
  assert.equal(up[1].url, 'https://ev.example.org');
  // Sizes and styles are checked; pictures must be ones uploaded here.
  const base2 = (await api(null, 'GET', '/app/config')).data.config;
  const home = [
    { id: 'g', type: 'button', size: 'T', style: 'color', color: '#AA3300', label: 'Give', icon: 'gift', tab: 'give' },
    { id: 's', type: 'serving', size: 'S', style: 'nope' },
  ];
  const w1 = await api('admin', 'PUT', '/app/config', { ...base2, home });
  assert.equal(w1.status, 200);
  // A Square button (saved before there were two widths) is half width now: Medium. Its custom color is kept.
  assert.deepEqual(w1.data.home[0], { id: 'g', type: 'button', size: 'M', style: 'color', color: '#aa3300', label: 'Give', icon: 'gift', tab: 'give' });
  assert.deepEqual([w1.data.home[1].size, w1.data.home[1].style], ['T', 'card']); // Small isn’t a width any more: a narrow old size becomes half width; an unknown look falls back to the card default
  assert.equal((await api('admin', 'PUT', '/app/config', { ...base2, home: [{ id: 'p', type: 'image', size: 'L', image: 'https://evil.example/x.jpg' }] })).status, 400);
  assert.equal((await api('admin', 'PUT', '/app/config', { ...base2, home: [{ id: 'p', type: 'image', size: 'L' }] })).status, 400);
  assert.equal((await api('admin', 'PUT', '/app/config', { ...base2, home: [{ id: 'x', type: 'clock' }] })).status, 400);
  const cd = await api('admin', 'PUT', '/app/config', { ...base2, home: [{ id: 'cd', type: 'countdown', size: 'W', campus_id: 2, title: 'Join us' }, { id: 'cd2', type: 'countdown', campus_id: 'x' }] });
  assert.deepEqual(cd.data.home.map((w) => [w.type, w.size, w.campus_id]), [['countdown', 'W', 2], ['countdown', 'W', null]]);
  // Upload a picture (staff only); anyone can see it, signed in or not.
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const upload = (who) => fetch(`${base}/api/app/images`, { method: 'POST', headers: { cookie: cookies[who], 'x-mb': '1', 'content-type': 'image/png' }, body: png });
  assert.equal((await upload('vol')).status, 403);
  const pic = await (await upload('admin')).json();
  assert.match(pic.url, /^\/uploads\/app\/[0-9a-f]+\.png$/);
  assert.equal((await fetch(base + pic.url)).status, 200);
  const w2 = await api('admin', 'PUT', '/app/config', { ...base2, home: [{ id: 'p', type: 'image', size: 'W', image: pic.url, title: 'Revival', url: 'https://ev.example.org' }] });
  assert.equal(w2.status, 200);
  assert.equal(w2.data.home[0].image, pic.url);
  assert.equal((await fetch(`${base}/uploads/x.png`)).status, 401); // other uploads still need sign-in
});

test('sign-in returns to where it started, on this site only', async () => {
  const go = async (next) => {
    const res = await fetch(`${base}/auth/google?next=${encodeURIComponent(next)}`, { redirect: 'manual' });
    return res.headers.getSetCookie().find((c) => c.startsWith('mb_next='));
  };
  process.env.GOOGLE_CLIENT_ID = 'test-client';
  try {
    assert.match(await go('/app/#/serve'), /mb_next=%2Fapp%2F%23%2Fserve/);
    assert.match(await go('//evil.example.com'), /mb_next=%2F;/);
    assert.match(await go('https://evil.example.com'), /mb_next=%2F;/);
    assert.match(await go('/\\evil.example.com'), /mb_next=%2F;/);
  } finally { delete process.env.GOOGLE_CLIENT_ID; }
  const app = await fetch(`${base}/app`, { redirect: 'manual' });
  assert.equal(app.headers.get('location'), '/app/');
  assert.equal((await fetch(`${base}/app/`)).status, 200);
  const man = await (await fetch(`${base}/app/manifest.webmanifest`)).json();
  assert.equal(man.scope, '/app/');
});

test('email sign-in: codes, passwords, new people from the app, and deleting accounts', async () => {
  const auth = async (path, body, cookie) => {
    const res = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-mb': '1', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
    return { status: res.status, data: await res.json(), cookie: res.headers.getSetCookie().find((c) => c.startsWith('mb_session='))?.split(';')[0] };
  };
  const lastCode = (to) => outbox.filter((m) => m.to === to).at(-1).subject.match(/^(\d{6})/)[1];

  // Someone new to the church creates an account from the app.
  assert.equal((await auth('/auth/code', { email: 'not-an-email' })).status, 400);
  assert.equal((await auth('/auth/code', { email: 'newbie@example.com' })).status, 200);
  const code = lastCode('newbie@example.com');
  assert.equal((await auth('/auth/code/verify', { email: 'newbie@example.com', code: '000000' })).status, 400);
  let r = await auth('/auth/code/verify', { email: 'newbie@example.com', code });
  assert.equal(r.data.need_name, true);
  r = await auth('/auth/code/verify', { email: 'newbie@example.com', code, first_name: 'Nora', last_name: 'Newbie' });
  assert.equal(r.data.need_password, true);
  r = await auth('/auth/code/verify', { email: 'newbie@example.com', code, first_name: 'Nora', last_name: 'Newbie', password: 'short' });
  assert.equal(r.status, 400);
  r = await auth('/auth/code/verify', { email: 'newbie@example.com', code, first_name: 'Nora', last_name: 'Newbie', password: 'correct horse 1' });
  assert.equal(r.status, 200);
  assert.ok(r.cookie);
  // The code can't be used twice.
  assert.equal((await auth('/auth/code/verify', { email: 'newbie@example.com', code, password: 'another pass 1' })).status, 400);
  const me = await fetch(base + '/api/me', { headers: { cookie: r.cookie } }).then((x) => x.json());
  assert.equal(me.role, 'volunteer');
  const nora = db.prepare("SELECT * FROM people WHERE email = 'newbie@example.com'").get();
  assert.ok(nora.signed_up_at);
  assert.ok((await api('admin', 'GET', '/signups')).data.some((p) => p.id === nora.id));
  await api('admin', 'PATCH', `/signups/${nora.id}`, { welcomed: true });
  assert.ok(!(await api('admin', 'GET', '/signups')).data.some((p) => p.id === nora.id));

  // Next time: email and password.
  assert.equal((await auth('/auth/password', { email: 'newbie@example.com', password: 'wrong password' })).status, 401);
  assert.equal((await auth('/auth/password', { email: 'NEWBIE@example.com', password: 'correct horse 1' })).status, 200);

  // Someone already in People can sign in, but isn't duplicated and isn't linked: an admin does that.
  const before = db.prepare('SELECT COUNT(*) n FROM people').get().n;
  await auth('/auth/code', { email: 'sarah@example.com' });
  r = await auth('/auth/code/verify', { email: 'sarah@example.com', code: lastCode('sarah@example.com'), password: 'sarahs password' });
  assert.equal(r.status, 200);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM people').get().n, before);
  const sarahUser = db.prepare("SELECT * FROM users WHERE email = 'sarah@example.com'").get();
  assert.equal(sarahUser.person_id, null);

  // The accounts list shows extra access only (search finds anyone); admins can delete accounts.
  const list = (await api('admin', 'GET', '/users')).data;
  assert.ok(list.users.every((u) => u.role !== 'volunteer' || !u.active));
  assert.ok((await api('admin', 'GET', '/users?q=newbie')).data.users.some((u) => u.email === 'newbie@example.com'));
  const adminId = db.prepare("SELECT id FROM users WHERE email = 'admin@mb.org'").get().id;
  assert.equal((await api('admin', 'DELETE', `/users/${adminId}`)).status, 400);
  assert.equal((await api('vol', 'DELETE', `/users/${sarahUser.id}`)).status, 403);
  assert.equal((await api('admin', 'DELETE', `/users/${sarahUser.id}`)).status, 200);
  assert.ok(!db.prepare('SELECT 1 FROM users WHERE id = ?').get(sarahUser.id));
  assert.ok(db.prepare("SELECT 1 FROM people WHERE email = 'sarah@example.com'").get());
});

test('sending requests: drafts, one notice per person, email reply links, removal notices', async () => {
  const team = await api('admin', 'POST', '/teams', { name: 'Ushers', campus_id: 2, positions: ['Door', 'Aisle'] });
  const [door, aisle] = (await api('admin', 'GET', `/teams/${team.data.id}`)).data.positions;
  const pat = (await api('admin', 'POST', '/people', { first_name: 'Pat', last_name: 'Usher', email: 'pat@example.com', campus_id: 2 })).data;
  const noEmail = (await api('admin', 'POST', '/people', { first_name: 'Ned', last_name: 'Noemail', campus_id: 2 })).data;
  const s1 = (await api('admin', 'POST', '/services', { campus_id: 2, starts_at: `${nextSunday(28)}T10:00` })).data;
  const s2 = (await api('admin', 'POST', '/services', { campus_id: 2, starts_at: `${nextSunday(35)}T10:00` })).data;
  for (const [s, p, pos] of [[s1, pat, door], [s2, pat, aisle], [s1, noEmail, aisle]]) {
    await api('admin', 'POST', `/services/${s.id}/assignments`, { position_id: pos.id, person_id: p.id });
  }
  // Drafts show on the service, unsent, with who can't be reached.
  const detail = (await api('admin', 'GET', `/services/${s1.id}`)).data;
  assert.ok(detail.positions.flatMap((p) => p.assignments).every((a) => a.sent_at === null));
  const unsent = (await api('admin', 'GET', `/assignments/unsent?service_ids=${s1.id},${s2.id}`)).data;
  assert.equal(unsent.length, 3);
  assert.equal(unsent.find((a) => a.person_id === noEmail.id).reachable, false);
  // Schedulers who put themselves on get their own request too.
  const me = db.prepare("SELECT person_id FROM users WHERE email = 'admin@mb.org'").get();
  if (!me.person_id) db.prepare("UPDATE users SET person_id = ? WHERE email = 'admin@mb.org'").run(noEmail.id);
  // Leaders of other teams can't send this team's requests.
  assert.equal((await api('north', 'POST', '/assignments/send', { service_ids: [s1.id, s2.id] })).data.sent, 0);

  const before = outbox.length;
  const sent = (await api('admin', 'POST', '/assignments/send', { service_ids: [s1.id, s2.id], team_id: team.data.id })).data;
  assert.deepEqual([sent.sent, sent.people], [3, 2]);
  assert.ok((await api('admin', 'GET', '/notifications')).data.items.some((n) => /You’re scheduled: Aisle/.test(n.title)));
  const mails = outbox.slice(before).filter((m) => m.to === 'pat@example.com');
  assert.equal(mails.length, 1);
  assert.match(mails[0].subject, /scheduled 2 times/);
  assert.equal((await api('admin', 'GET', `/assignments/unsent?service_ids=${s1.id},${s2.id}`)).data.length, 0);

  // The email's link works without signing in, and only with the right signature.
  const [, id, sig] = mails[0].text.match(/\/r\/(\d+)\/([\w-]+)/);
  const pub = (path, body) => fetch(`${base}/api/public/assignments/${path}`, body ? { method: 'POST', headers: { 'content-type': 'application/json', 'x-mb': '1' }, body: JSON.stringify(body) } : {});
  assert.equal((await pub(`${id}/${sig.slice(0, -1)}${sig.endsWith('x') ? 'y' : 'x'}`)).status, 404); // a changed signature (never the same one)
  const info = await (await pub(`${id}/${sig}`)).json();
  assert.equal(info.first_name, 'Pat');
  await api('admin', 'POST', '/notifications/read', {});
  const mailsBefore = outbox.length;
  assert.equal((await pub(`${id}/${sig}`, { status: 'declined', reason: 'Traveling' })).status, 200);
  // The person who sent the request hears back (app and email), even without leading the team.
  const reply = (await api('admin', 'GET', '/notifications')).data.items[0];
  assert.match(reply.title, /Pat Usher can’t make it/);
  assert.match(reply.body, /Traveling/);
  assert.ok(outbox.slice(mailsBefore).some((m) => /Pat Usher can’t make it/.test(m.subject)));
  // Accepts are quiet unless someone turns them on.
  const accepted = async () => (await api('admin', 'GET', '/notifications')).data.items.filter((n) => n.kind === 'accepted').length;
  const otherSpot = db.prepare('SELECT id FROM assignments WHERE person_id = ? AND id != ?').get(pat.id, Number(id));
  const sig2 = (await import('../server/notify.js')).assignmentSig(db, otherSpot.id, pat.id);
  await pub(`${otherSpot.id}/${sig2}`, { status: 'accepted' });
  assert.equal(await accepted(), 0);
  await api('admin', 'PATCH', '/me/notify', { accepted: true });
  assert.equal((await api('admin', 'GET', '/me/notify')).data.prefs.accepted, true);
  await pub(`${otherSpot.id}/${sig2}`, { status: 'declined' });
  await pub(`${otherSpot.id}/${sig2}`, { status: 'accepted' });
  assert.equal(await accepted(), 1);
  await api('admin', 'PATCH', '/me/notify', { accepted: false });
  assert.equal(db.prepare('SELECT status, decline_reason FROM assignments WHERE id = ?').get(id).decline_reason, 'Traveling');
  assert.equal((await fetch(`${base}/r/${id}/${sig}`)).status, 200);

  // Taking someone off after they were told sends a short note; drafts go quietly.
  const other = db.prepare('SELECT id FROM assignments WHERE person_id = ? AND id != ?').get(pat.id, Number(id));
  const n = outbox.length;
  await api('admin', 'DELETE', `/assignments/${other.id}`);
  assert.match(outbox.at(-1).subject, /Schedule change/);
  assert.match(JSON.stringify(outbox.at(-1)), /We’ve found cover for .*\. Thank you for being willing\./);
  assert.doesNotMatch(JSON.stringify(outbox.at(-1)), /no longer needed/i);
  assert.equal(outbox.length, n + 1);
  await api('admin', 'POST', `/services/${s2.id}/assignments`, { position_id: door.id, person_id: pat.id });
  const draft = db.prepare('SELECT id FROM assignments WHERE person_id = ? AND service_id = ? AND position_id = ?').get(pat.id, s2.id, door.id);
  await api('admin', 'DELETE', `/assignments/${draft.id}`);
  assert.equal(outbox.length, n + 1);
});

test('leading a team gives leader access, and takes it back only if it came from there', async () => {
  const team = await api('admin', 'POST', '/teams', { name: 'Media', campus_id: 1, positions: ['Camera'] });
  const tid = team.data.id;
  const mia = (await api('admin', 'POST', '/people', { first_name: 'Mia', last_name: 'Media', email: 'mia@example.com', campus_id: 1 })).data;
  const role = () => db.prepare('SELECT role, role_auto FROM users WHERE person_id = ?').get(mia.id);
  await api('admin', 'PUT', `/teams/${tid}/members/${mia.id}`, { position_ids: [] });
  assert.equal(role(), undefined);
  // Made a leader before having an account: no account is made from her email.
  await api('admin', 'PUT', `/teams/${tid}/members/${mia.id}`, { position_ids: [], is_leader: true });
  assert.equal(role(), undefined);
  // An admin adds her account and links it by hand: the team-leader rule applies at that moment.
  assert.equal((await api('admin', 'POST', '/users', { email: 'mia@example.com', role: 'volunteer', person_id: mia.id })).status, 201);
  assert.deepEqual({ ...role() }, { role: 'leader', role_auto: 1 });
  await api('admin', 'PUT', `/teams/${tid}/members/${mia.id}`, { position_ids: [], is_leader: true });
  assert.deepEqual({ ...role() }, { role: 'leader', role_auto: 1 });
  assert.equal((await api('admin', 'GET', `/people/${mia.id}`)).data.account.role, 'leader');
  // No longer leading: back to volunteer.
  await api('admin', 'PUT', `/teams/${tid}/members/${mia.id}`, { position_ids: [] });
  assert.deepEqual({ ...role() }, { role: 'volunteer', role_auto: 0 });
  // Access set by hand stays, whatever happens on teams.
  await api('admin', 'PUT', `/teams/${tid}/members/${mia.id}`, { position_ids: [], is_leader: true });
  const uid = db.prepare('SELECT id FROM users WHERE person_id = ?').get(mia.id).id;
  await api('admin', 'PATCH', `/users/${uid}`, { role: 'staff' });
  await api('admin', 'DELETE', `/teams/${tid}/members/${mia.id}`);
  assert.deepEqual({ ...role() }, { role: 'staff', role_auto: 0 });
});

test('leaders see contact details but not health information, private notes or pickups', async () => {
  // A family at North: a parent and a child, each with health information and private notes.
  const hh = (await api('admin', 'POST', '/households', { name: 'Privacy Household', campus_id: 1 })).data;
  const make = async (b) => (await api('admin', 'POST', '/people', { campus_id: 1, household_id: hh.id, force: true, ...b })).data;
  const parent = await make({ first_name: 'Pat', last_name: 'Private', household_role: 'adult', email: 'pat@private.org',
    allergies: 'PARENT-ALLERGY-CANARY', medical_notes: 'PARENT-MEDICAL-CANARY', notes: 'PASTORAL-CANARY' });
  const child = await make({ first_name: 'Kit', last_name: 'Private', household_role: 'child', birthdate: '2019-05-01',
    allergies: 'CHILD-ALLERGY-CANARY', medical_notes: 'CHILD-MEDICAL-CANARY', notes: 'CHILD-NOTES-CANARY' });
  await api('admin', 'PATCH', `/households/${hh.id}`, { notes: 'HOUSEHOLD-NOTES-CANARY' });
  await api('admin', 'POST', `/households/${hh.id}/pickups`, { name: 'Gran Private', relationship: 'Grandmother', phone: '555-0100' });

  // Someone who gets leader access only because they lead a team (any team: here, parking).
  const team = await api('admin', 'POST', '/teams', { name: 'Parking', campus_id: 1, positions: ['Lot'] });
  const lee = (await api('admin', 'POST', '/people', { first_name: 'Lee', last_name: 'Lot', email: 'lee@lot.org', campus_id: 1 })).data;
  await api('admin', 'POST', '/users', { email: 'lee@lot.org', role: 'volunteer', person_id: lee.id });
  await api('admin', 'PUT', `/teams/${team.data.id}/members/${lee.id}`, { position_ids: [], is_leader: true });
  const leeUser = db.prepare('SELECT id, role FROM users WHERE person_id = ?').get(lee.id);
  assert.equal(leeUser.role, 'leader');
  startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies.lee = v.split(';')[0]; } }, leeUser.id);

  for (const id of [parent.id, child.id]) {
    const seen = await api('lee', 'GET', `/people/${id}`);
    assert.equal(seen.status, 200);
    assert.ok(seen.data.first_name && seen.data.teams && seen.data.household.members.length === 2, 'contact and serving details still shown');
    const text = JSON.stringify(seen.data);
    assert.ok(!/CANARY/.test(text), `no health information, private notes or household notes for a leader: ${text.match(/[A-Z-]*CANARY/g)}`);
    for (const k of ['allergies', 'medical_notes', 'notes']) assert.equal(k in seen.data, false, k);
    assert.equal('pickups' in seen.data.household, false, 'pickup list is staff-only');
    assert.equal('notes' in seen.data.household, false);
  }

  // Staff and admins still see everything, as before.
  for (const role of ['admin', 'north']) {
    const full = (await api(role, 'GET', `/people/${child.id}`)).data;
    assert.equal(full.medical_notes, 'CHILD-MEDICAL-CANARY');
    assert.equal(full.allergies, 'CHILD-ALLERGY-CANARY');
    assert.equal(full.notes, 'CHILD-NOTES-CANARY');
    assert.equal(full.household.notes, 'HOUSEHOLD-NOTES-CANARY');
    assert.deepEqual(full.household.pickups.map((p) => p.name), ['Gran Private']);
  }
  assert.equal((await api('vol', 'GET', `/people/${child.id}`)).status, 403);

  // Check-in keeps children's allergies and medical notes, but never sends an adult's.
  // (Lee needs check-in authorisation first; see the check-in access test.)
  await api('admin', 'PATCH', `/users/${leeUser.id}`, { checkin: true });
  const roster = (await api('lee', 'GET', '/checkin/roster?campus_id=1')).data;
  const family = roster.households.find((h) => h.id === hh.id);
  const kid = family.members.find((m) => m.id === child.id);
  const adult = family.members.find((m) => m.id === parent.id);
  assert.equal(kid.allergies, 'CHILD-ALLERGY-CANARY');
  assert.equal(kid.medical_notes, 'CHILD-MEDICAL-CANARY');
  assert.equal(adult.allergies, null);
  assert.equal(adult.medical_notes, null);
  assert.ok(!JSON.stringify(roster).includes('PARENT-'), 'no adult health information anywhere in the roster');
  assert.ok(!JSON.stringify(roster).includes('PASTORAL-CANARY'));

  // The same on the list of who is checked in today: the child's notes, never an adult's.
  const today = roster.today;
  const ins = db.prepare("INSERT INTO checkins (id, campus_id, person_id, kind, day, checked_in_at) VALUES (?, 1, ?, ?, ?, datetime('now'))");
  ins.run('privacy-kid', child.id, 'kid', today);
  ins.run('privacy-adult', parent.id, 'volunteer', today);
  const active = (await api('lee', 'GET', `/checkin/active?campus_id=1&day=${today}`)).data;
  assert.equal(active.find((c) => c.id === 'privacy-kid').medical_notes, 'CHILD-MEDICAL-CANARY');
  assert.equal(active.find((c) => c.id === 'privacy-adult').allergies, null);
  assert.ok(!JSON.stringify(active).includes('PARENT-'), 'no adult health information in the active list');
  db.prepare("DELETE FROM checkins WHERE id LIKE 'privacy-%'").run();
});

test('kids check-in is for staff, stations and authorised accounts; card messages are staff only; leader access is audited', async () => {
  // A leader only because they lead a non-kids team.
  const team = await api('admin', 'POST', '/teams', { name: 'Greeters', campus_id: 1, positions: ['Door'] });
  const gwen = (await api('admin', 'POST', '/people', { first_name: 'Gwen', last_name: 'Greet', email: 'gwen@greet.org', campus_id: 1 })).data;
  await api('admin', 'POST', '/users', { email: 'gwen@greet.org', role: 'volunteer', person_id: gwen.id });
  await api('admin', 'PUT', `/teams/${team.data.id}/members/${gwen.id}`, { position_ids: [], is_leader: true });
  const user = db.prepare('SELECT id, role FROM users WHERE person_id = ?').get(gwen.id);
  assert.equal(user.role, 'leader');
  const granted = db.prepare("SELECT detail FROM audit_log WHERE action = 'user.leader_auto' ORDER BY id DESC LIMIT 1").get();
  assert.deepEqual(JSON.parse(granted.detail), { user_id: user.id, person_id: gwen.id, granted: true });
  startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies.gwen = v.split(';')[0]; } }, user.id);

  // Not authorised: every check-in route refuses, with a plain reason.
  const refused = [
    await api('gwen', 'GET', '/checkin/roster?campus_id=1'),
    await api('gwen', 'GET', '/checkin/active?campus_id=1'),
    await api('gwen', 'POST', '/checkin/checkins', { campus_id: 1, checkins: [] }),
    await api('gwen', 'POST', '/checkin/checkout', { campus_id: 1, ids: [] }),
    await api('gwen', 'DELETE', '/checkin/checkins/nope'),
  ];
  for (const r of refused) assert.equal(r.status, 403);
  assert.match(refused[0].data.error, /authorised/);
  // Staff still can, within their campus; volunteers can't.
  assert.equal((await api('north', 'GET', '/checkin/roster?campus_id=1')).status, 200);
  assert.equal((await api('north', 'GET', '/checkin/roster?campus_id=2')).status, 403);
  assert.equal((await api('vol', 'GET', '/checkin/roster?campus_id=1')).status, 403);

  // An admin authorises Gwen (children's ministry): she can use check-in; the account list shows it.
  assert.equal((await api('north', 'PATCH', `/users/${user.id}`, { checkin: true })).status, 403, 'only admins grant it');
  await api('admin', 'PATCH', `/users/${user.id}`, { checkin: true });
  assert.equal((await api('gwen', 'GET', '/checkin/roster?campus_id=1')).status, 200);
  assert.equal((await api('gwen', 'GET', '/checkin/active?campus_id=1')).status, 200);
  assert.equal((await api('admin', 'GET', '/users')).data.users.find((u) => u.id === user.id).checkin, true);
  // Campus limits hold on every check-in route, asked directly through the API.
  const southHh = (await api('admin', 'POST', '/households', { name: 'South Household', campus_id: 2 })).data;
  const southKid = (await api('admin', 'POST', '/people', { first_name: 'Sam', last_name: 'South', household_id: southHh.id, household_role: 'child',
    campus_id: 2, birthdate: '2019-03-01', medical_notes: 'SOUTH-MEDICAL-CANARY', force: true })).data;
  const southDay = (await api('admin', 'GET', '/checkin/roster?campus_id=2')).data.today;
  db.prepare("INSERT INTO checkins (id, campus_id, person_id, kind, day, checked_in_at) VALUES ('south-guard-1', 2, ?, 'kid', ?, datetime('now'))").run(southKid.id, southDay);
  await api('admin', 'PATCH', `/users/${user.id}`, { campus_ids: [1] });
  assert.equal((await api('gwen', 'GET', '/checkin/roster?campus_id=2')).status, 403);
  assert.equal((await api('gwen', 'GET', '/checkin/active?campus_id=2')).status, 403);
  assert.equal((await api('gwen', 'POST', '/checkin/checkins', { campus_id: 2, records: [{ id: 'south-guard-2', person_id: southKid.id, checked_in_at: new Date().toISOString() }] })).status, 403);
  assert.equal((await api('gwen', 'POST', '/checkin/checkout', { campus_id: 2, ids: ['south-guard-1'] })).status, 403);
  assert.equal((await api('gwen', 'DELETE', '/checkin/checkins/south-guard-1')).status, 403);
  assert.equal(db.prepare("SELECT checked_out_at FROM checkins WHERE id = 'south-guard-1'").get().checked_out_at, null, 'nothing changed');
  // Their own campus's roster holds that campus's families and unassigned ones (Faith Teams has
  // no campuses), but never a family assigned to another campus.
  const looseHh = (await api('admin', 'POST', '/households', { name: 'Unassigned Household', campus_id: null })).data;
  await api('admin', 'POST', '/people', { first_name: 'Una', last_name: 'Loose', household_id: looseHh.id, household_role: 'child', birthdate: '2020-01-01', force: true });
  const northRoster = (await api('gwen', 'GET', '/checkin/roster?campus_id=1')).data;
  assert.equal(northRoster.households.some((h) => h.id === southHh.id), false);
  assert.ok(!JSON.stringify(northRoster).includes('SOUTH-MEDICAL-CANARY'));
  assert.equal(northRoster.households.some((h) => h.id === looseHh.id), true, 'unassigned families are included on purpose');
  assert.equal((await api('admin', 'GET', '/checkin/roster?campus_id=2')).data.households.some((h) => h.id === looseHh.id), true);
  // Once staff assign the family a campus, it appears only there.
  assert.equal((await api('admin', 'PATCH', `/households/${looseHh.id}`, { campus_id: 2 })).status, 200);
  assert.equal((await api('gwen', 'GET', '/checkin/roster?campus_id=1')).data.households.some((h) => h.id === looseHh.id), false);
  assert.equal((await api('admin', 'GET', '/checkin/roster?campus_id=2')).data.households.some((h) => h.id === looseHh.id), true);
  // Checking a South child in at North (by guessing their id) is skipped, so they never appear in
  // North's list of who's checked in, with or without their notes.
  const sneaky = await api('gwen', 'POST', '/checkin/checkins', { campus_id: 1, records: [{ id: 'south-guard-3', person_id: southKid.id, checked_in_at: new Date().toISOString() }] });
  assert.equal(sneaky.status, 201);
  assert.deepEqual(sneaky.data, []);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM checkins WHERE id = 'south-guard-3'").get().n, 0);
  db.prepare("INSERT INTO checkins (id, campus_id, person_id, kind, day, checked_in_at) VALUES ('south-guard-4', 1, ?, 'kid', ?, datetime('now'))").run(southKid.id, southDay);
  assert.ok(!JSON.stringify((await api('gwen', 'GET', `/checkin/active?campus_id=1&day=${southDay}`)).data).includes('SOUTH-MEDICAL-CANARY'), 'even a stray row never shows another campus\'s child');
  // A checkout by ids at their own campus can't reach another campus's child either.
  await api('gwen', 'POST', '/checkin/checkout', { campus_id: 1, ids: ['south-guard-1'] });
  assert.equal(db.prepare("SELECT checked_out_at FROM checkins WHERE id = 'south-guard-1'").get().checked_out_at, null);
  db.prepare("DELETE FROM checkins WHERE id LIKE 'south-guard-%'").run();
  await api('admin', 'PATCH', `/users/${user.id}`, { campus_ids: 'all' });

  // Taken away again: refused at once.
  await api('admin', 'PATCH', `/users/${user.id}`, { checkin: false });
  assert.equal((await api('gwen', 'GET', '/checkin/roster?campus_id=1')).status, 403);
  // Authorising a volunteer account doesn't give it check-in (leader access is still needed).
  const volId = db.prepare("SELECT id FROM users WHERE email = 'vol@mb.org'").get().id;
  await api('admin', 'PATCH', `/users/${volId}`, { checkin: true });
  assert.equal((await api('vol', 'GET', '/checkin/roster?campus_id=1')).status, 403);
  await api('admin', 'PATCH', `/users/${volId}`, { checkin: false });

  // Connect cards: leaders see who and what they ticked, never the message; staff see it.
  const sent = await fetch(base + '/api/public/connect', { method: 'POST', headers: { 'content-type': 'application/json', 'x-mb': '1' },
    body: JSON.stringify({ first_name: 'Casey', email: 'casey@visit.org', phone: '555-123-4567', campus_id: 1, message: 'PRAYER-CANARY please pray for my family' }) });
  assert.equal(sent.status, 201);
  const forLeader = (await api('gwen', 'GET', '/connect-cards')).data.find((c) => c.first_name === 'Casey');
  assert.equal(forLeader.has_message, true);
  assert.equal('message' in forLeader, false);
  assert.ok(!JSON.stringify((await api('gwen', 'GET', '/connect-cards')).data).includes('PRAYER-CANARY'));
  assert.match((await api('north', 'GET', '/connect-cards')).data.find((c) => c.first_name === 'Casey').message, /PRAYER-CANARY/);

  // No longer leading: leader access goes, and that's audited too.
  await api('admin', 'DELETE', `/teams/${team.data.id}/members/${gwen.id}`);
  const revoked = db.prepare("SELECT detail FROM audit_log WHERE action = 'user.leader_auto' ORDER BY id DESC LIMIT 1").get();
  assert.deepEqual(JSON.parse(revoked.detail), { user_id: user.id, person_id: gwen.id, granted: false });
  // Authorisation never lingers: dropping to volunteer or deleting the account removes it.
  await api('admin', 'PATCH', `/users/${user.id}`, { checkin: true });
  await api('admin', 'PATCH', `/users/${user.id}`, { role: 'volunteer' });
  assert.equal((await api('admin', 'GET', '/users?q=gwen')).data.users.find((u) => u.id === user.id).checkin, false);
  await api('admin', 'PATCH', `/users/${user.id}`, { role: 'leader' });
  assert.equal((await api('gwen', 'GET', '/checkin/roster?campus_id=1')).status, 403, 'it does not come back by itself');
  const temp = (await api('admin', 'POST', '/users', { email: 'temp-checkin@example.org', role: 'leader', checkin: true })).data.id;
  await api('admin', 'DELETE', `/users/${temp}`);
  assert.equal(db.prepare("SELECT value FROM settings WHERE key = 'checkin_user_ids'").get().value.includes(String(temp)), false);
});

test('unlinked accounts: the office is told once, only an admin links them, and nothing links automatically', async () => {
  const adminId = db.prepare("SELECT id FROM users WHERE email = 'admin@mb.org'").get().id;
  // An account an admin added without choosing a person (nobody in People has this email).
  const made = await api('admin', 'POST', '/users', { email: 'newstaff@example.org', role: 'volunteer' });
  assert.equal(made.status, 201);
  const uid = made.data.id;
  startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies.unlinked = v.split(';')[0]; } }, uid);
  // Waiting accounts reach no schedule at all until linked (audit M4); the app config tells them why.
  assert.equal((await api('unlinked', 'GET', '/my/schedule')).status, 403);
  assert.equal((await api('unlinked', 'GET', '/app/config')).data.user.linked, false);
  assert.equal((await api('unlinked', 'GET', '/app/config')).data.user.limited, true);

  // Showing the "we've told the office" screen asks once; admins get one notification, not one per visit.
  const notes = () => db.prepare("SELECT title, url FROM notifications WHERE user_id = ? AND kind = 'account'").all(adminId);
  const before = notes().length;
  assert.deepEqual((await api('unlinked', 'POST', '/me/link-request')).data, { linked: false, notified: true });
  assert.deepEqual((await api('unlinked', 'POST', '/me/link-request')).data, { linked: false, notified: false });
  assert.equal(notes().length, before + 1);
  assert.match(notes().at(-1).title, /newstaff@example\.org/);
  assert.equal(notes().at(-1).url, '/#/settings/accounts');
  // Asking never links the account to anyone, even when People has someone who could match.
  await api('admin', 'POST', '/people', { first_name: 'Newstaff', last_name: 'Example', campus_id: 1, force: true });
  await api('unlinked', 'POST', '/me/link-request');
  assert.equal(db.prepare('SELECT person_id FROM users WHERE id = ?').get(uid).person_id, null);

  // Admins see it in the list of unlinked accounts; nobody else can see that list or link.
  const list = await api('admin', 'GET', '/users');
  assert.ok(list.data.unlinked.some((u) => u.id === uid && u.link_requested_at));
  const person = (await api('admin', 'POST', '/people', { first_name: 'Nora', last_name: 'Newstaff', email: 'nora@church.org', campus_id: 1 })).data;
  for (const role of ['north', 'vol', 'unlinked']) {
    assert.equal((await api(role, 'GET', '/users')).status, 403, role);
    assert.equal((await api(role, 'PATCH', `/users/${uid}`, { person_id: person.id })).status, 403, role);
  }
  assert.equal(db.prepare('SELECT person_id FROM users WHERE id = ?').get(uid).person_id, null);

  // An admin links it to the person they chose; the account then sees that person's schedule.
  assert.equal((await api('admin', 'PATCH', `/users/${uid}`, { person_id: 999999 })).status, 404);
  assert.equal((await api('admin', 'PATCH', `/users/${uid}`, { person_id: person.id })).status, 200);
  assert.equal((await api('unlinked', 'GET', '/my/schedule')).data.linked, true);
  assert.equal((await api('admin', 'GET', '/users')).data.unlinked.some((u) => u.id === uid), false);
  assert.deepEqual((await api('unlinked', 'POST', '/me/link-request')).data, { linked: true, notified: false });
  // One person, one account: a second account can't be linked to the same person.
  const other = (await api('admin', 'POST', '/users', { email: 'second@example.org', role: 'volunteer' })).data.id;
  const dup = await api('admin', 'PATCH', `/users/${other}`, { person_id: person.id });
  assert.equal(dup.status, 409);
  assert.match(dup.data.error, /already has an account/);
  // The same checks apply when an admin creates an account for a chosen person.
  assert.equal((await api('admin', 'POST', '/users', { email: 'third@example.org', role: 'volunteer', person_id: person.id })).status, 409);
  assert.equal((await api('admin', 'POST', '/users', { email: 'fourth@example.org', role: 'volunteer', person_id: 999999 })).status, 404);
});

test('feedback: anyone signed in sends it, admins triage it, and "You said, we did" shows what was done', async () => {
  const adminId = db.prepare("SELECT id FROM users WHERE email = 'admin@mb.org'").get().id;
  assert.equal((await api(null, 'POST', '/feedback', { body: 'hi' })).status, 401);
  assert.equal((await api('vol', 'POST', '/feedback', { category: 'bug' })).status, 400, 'needs the text');
  const sent = await api('vol', 'POST', '/feedback', { category: 'bug', severity: 'blocks_sunday', body: 'VOL-CANARY The accept button did nothing', page: '/services/3', campus_id: 1 });
  assert.equal(sent.status, 201);
  const note = db.prepare("SELECT title, body, url FROM notifications WHERE user_id = ? AND kind = 'feedback' ORDER BY id DESC LIMIT 1").get(adminId);
  assert.match(note.title, /^Blocks Sunday: Bug from /);
  assert.ok(!note.body.includes('VOL-CANARY'), 'the feedback text never goes into a notification');
  assert.equal(note.url, '/#/feedback');
  await api('north', 'POST', '/feedback', { category: 'idea', severity: 'nice_to_have', body: 'NORTH-CANARY a ministry idea' });

  // Each person sees only their own; admins see everything, with who sent it and where from.
  const volList = (await api('vol', 'GET', '/feedback')).data;
  assert.equal(volList.length, 1);
  assert.equal(volList[0].page, '/services/3');
  assert.ok(!JSON.stringify(volList).includes('NORTH-CANARY'));
  assert.equal('admin_note' in volList[0], false);
  const all = (await api('admin', 'GET', '/feedback')).data;
  const mine = all.find((f) => f.id === sent.data.id);
  assert.equal(mine.sender_email, 'vol@mb.org');
  assert.equal(mine.role, 'volunteer');
  assert.ok(all.some((f) => /NORTH-CANARY/.test(f.body)));

  // Only admins triage.
  for (const role of ['vol', 'north']) assert.equal((await api(role, 'PATCH', `/feedback/${sent.data.id}`, { status: 'done' })).status, 403);
  await api('admin', 'PATCH', `/feedback/${sent.data.id}`, { status: 'planned', admin_note: 'ADMIN-ONLY-CANARY repro on iPhone' });
  assert.equal((await api('vol', 'GET', '/feedback')).data[0].status, 'planned');
  assert.ok(!JSON.stringify((await api('vol', 'GET', '/feedback')).data).includes('ADMIN-ONLY-CANARY'));
  assert.equal((await api('admin', 'GET', '/feedback?status=planned')).data.every((f) => f.status === 'planned'), true);

  // Done, with a note: the sender sees what happened, and everyone sees it under "You said, we did",
  // without the sender's name or their original words.
  const done = await api('admin', 'PATCH', `/feedback/${sent.data.id}`, { status: 'done', done_note: 'Accept now works from the notification' });
  assert.ok(done.data.done_at);
  assert.equal((await api('vol', 'GET', '/feedback')).data[0].done_note, 'Accept now works from the notification');
  const record = (await api('north', 'GET', '/feedback/done')).data;
  assert.ok(record.some((d) => d.done_note === 'Accept now works from the notification'));
  assert.ok(!JSON.stringify(record).match(/VOL-CANARY|vol@mb\.org|ADMIN-ONLY-CANARY/));
  // A campus-limited admin sees only their campuses' feedback (and feedback with no campus); a sender
  // can only tag a campus they belong to.
  const southAdminId = db.prepare("INSERT INTO users (email, role, campus_ids) VALUES ('southadmin@mb.org', 'admin', '[2]')").run().lastInsertRowid;
  startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies.southadmin = v.split(';')[0]; } }, southAdminId);
  const southView = (await api('southadmin', 'GET', '/feedback')).data;
  assert.equal(southView.some((f) => f.id === sent.data.id), false, 'campus 1 feedback hidden from a campus 2 admin');
  assert.ok(southView.some((f) => /NORTH-CANARY/.test(f.body)), 'feedback with no campus is shown');
  const tagged = await api('north', 'POST', '/feedback', { category: 'idea', body: 'tag test', campus_id: 2 });
  assert.equal(db.prepare('SELECT campus_id FROM feedback WHERE id = ?').get(tagged.data.id).campus_id, null);
  db.prepare('DELETE FROM users WHERE id = ?').run(southAdminId); // later tests count admins
  // Re-opening clears the done date.
  assert.equal((await api('admin', 'PATCH', `/feedback/${sent.data.id}`, { status: 'looking' })).data.done_at, null);
});

test('chat: team chats follow the roster, messages, files, reactions, groups and live updates', async (t) => {
  // People with accounts: a team leader, two team members, and someone not on the team.
  const person = async (first) => (await api('admin', 'POST', '/people', { first_name: first, last_name: 'Chat', campus_id: 1, email: `${first.toLowerCase()}@chat.org` })).data;
  const account = (key, p, role = 'volunteer') => {
    const id = db.prepare('INSERT INTO users (email, role, person_id) VALUES (?, ?, ?)').run(p.email, role, p.id).lastInsertRowid;
    startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies[key] = v.split(';')[0]; } }, id);
    return Number(id);
  };
  const [lena, gina, hank, otto] = [await person('Lena'), await person('Gina'), await person('Hank'), await person('Otto')];
  account('lena', lena, 'leader'); account('gina', gina); const hankId = account('hank', hank); account('otto', otto);
  const team = (await api('admin', 'POST', '/teams', { name: 'Greeters', campus_id: 1, positions: ['Door'] })).data;
  for (const [p, lead] of [[lena, true], [gina, false], [hank, false]]) await api('admin', 'PUT', `/teams/${team.id}/members/${p.id}`, { position_ids: [], is_leader: lead });

  const list = (await api('gina', 'GET', '/chats')).data;
  const chat = list.chats.find((c) => c.team_id === team.id);
  assert.ok(chat && chat.member && !chat.manage);
  assert.equal(chat.name, 'Greeters');
  assert.ok(!(await api('otto', 'GET', '/chats')).data.chats.some((c) => c.id === chat.id));
  assert.equal((await api('otto', 'GET', `/chats/${chat.id}`)).status, 404);
  assert.equal((await api('otto', 'POST', `/chats/${chat.id}/messages`, { body: 'hi' })).status, 404);
  // Staff see their campus's team chats without being on the team.
  const staffView = (await api('north', 'GET', '/chats')).data.chats.find((c) => c.id === chat.id);
  assert.ok(staffView && !staffView.member && staffView.manage);
  assert.equal((await api('gina', 'GET', `/chats/${chat.id}`)).data.members.length, 3);

  // Hank's phone gets pushes (a stand-in push service records them).
  const pushes = [];
  const pushServer = http.createServer((req, res) => { req.resume(); req.on('end', () => { pushes.push(req.url); res.writeHead(201).end(); }); }).listen(0);
  await new Promise((r) => pushServer.once('listening', r));
  t.after(() => { pushServer.closeAllConnections(); pushServer.close(); });
  const crypto = await import('node:crypto');
  const ua = crypto.createECDH('prime256v1'); ua.generateKeys();
  await api('hank', 'POST', '/push/subscriptions', { endpoint: `http://127.0.0.1:${pushServer.address().port}/push/hank`, keys: { p256dh: ua.getPublicKey('base64url'), auth: crypto.randomBytes(16).toString('base64url') } });

  // Hank keeps a live stream open on another page: he hears about new messages.
  const ctl = new AbortController();
  t.after(() => ctl.abort());
  const stream = await fetch(`${base}/api/chats/stream`, { headers: { cookie: cookies.hank }, signal: ctl.signal });
  assert.equal(stream.headers.get('content-type'), 'text/event-stream');
  const reader = stream.body.getReader();
  const heard = (async () => {
    let text = '';
    while (!text.includes('"type":"message"')) text += new TextDecoder().decode((await reader.read()).value);
    return text;
  })();

  // A photo upload, then a message with it that @mentions Hank.
  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  const up = await fetch(`${base}/api/chats/${chat.id}/files`, { method: 'POST', headers: { cookie: cookies.gina, 'x-mb': '1', 'content-type': 'application/octet-stream', 'x-file-type': 'image/png', 'x-file-name': encodeURIComponent('door plan.png') }, body: png }).then((r) => r.json());
  assert.equal(up.name, 'door plan.png');
  assert.equal((await fetch(base + up.url, { headers: { cookie: cookies.hank } })).status, 404); // not sent yet
  const sent = await api('gina', 'POST', `/chats/${chat.id}/messages`, { body: 'Doors open at 8:15 @Hank Chat', mentions: [hank.id, otto.id], file_ids: [up.id] });
  assert.equal(sent.status, 201);
  assert.deepEqual(sent.data.mentions, [hank.id]); // Otto isn't in this chat
  assert.equal(sent.data.files.length, 1);
  assert.match(await heard, /Doors open/);
  const file = await fetch(base + sent.data.files[0].url, { headers: { cookie: cookies.hank } });
  assert.equal(file.headers.get('content-type'), 'image/png');
  assert.equal((await fetch(base + sent.data.files[0].url, { headers: { cookie: cookies.otto } })).status, 404);
  const txt = await fetch(`${base}/api/chats/${chat.id}/files`, { method: 'POST', headers: { cookie: cookies.gina, 'x-mb': '1', 'content-type': 'application/octet-stream', 'x-file-type': 'text/html', 'x-file-name': 'x.html' }, body: '<script>alert(1)</script>' }).then((r) => r.json());
  await api('gina', 'POST', `/chats/${chat.id}/messages`, { file_ids: [txt.id] });
  const html = await fetch(base + txt.url, { headers: { cookie: cookies.hank } });
  assert.equal(html.headers.get('content-type'), 'application/octet-stream');
  assert.match(html.headers.get('content-disposition'), /^attachment/);

  await new Promise((r) => setTimeout(r, 200));
  assert.deepEqual(pushes, ['/push/hank', '/push/hank']); // one per message; nothing for Gina's own
  // Muted: quiet, unless someone @mentions him.
  await api('hank', 'PATCH', `/chats/${chat.id}/me`, { muted: true });
  await api('lena', 'POST', `/chats/${chat.id}/messages`, { body: 'Quiet one' });
  await api('lena', 'POST', `/chats/${chat.id}/messages`, { body: '@Hank Chat can you lock up?', mentions: [hank.id] });
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(pushes.length, 3);
  assert.equal((await api('hank', 'GET', '/chats/unread')).data.total, 0); // muted chats don't count on the badge
  await api('hank', 'PATCH', `/chats/${chat.id}/me`, { muted: false });

  // Unread counts, then read.
  assert.equal((await api('hank', 'GET', '/chats/unread')).data.total, 4);
  assert.equal((await api('gina', 'GET', '/chats/unread')).data.total, 2); // Lena's two
  await api('hank', 'POST', `/chats/${chat.id}/read`, {});
  assert.equal((await api('hank', 'GET', '/chats/unread')).data.total, 0);

  // Replies, reactions (tap again to take back), edits by the author only, deletes.
  const reply = await api('hank', 'POST', `/chats/${chat.id}/messages`, { body: 'Got it', reply_to: sent.data.id });
  assert.equal(reply.data.reply.id, sent.data.id);
  let r = await api('hank', 'POST', `/messages/${sent.data.id}/reactions`, { emoji: '👍' });
  assert.deepEqual(r.data.reactions, [{ emoji: '👍', user_ids: [hankId], names: ['Hank Chat'] }]);
  r = await api('hank', 'POST', `/messages/${sent.data.id}/reactions`, { emoji: '👍' });
  assert.deepEqual(r.data.reactions, []);
  assert.equal((await api('hank', 'POST', `/messages/${sent.data.id}/reactions`, { emoji: '💩' })).status, 400);
  assert.equal((await api('hank', 'PATCH', `/messages/${sent.data.id}`, { body: 'changed' })).status, 403);
  assert.ok((await api('gina', 'PATCH', `/messages/${sent.data.id}`, { body: 'Doors open at 8:00' })).data.edited_at);
  assert.equal((await api('hank', 'DELETE', `/messages/${sent.data.id}`)).status, 403);
  assert.equal((await api('lena', 'DELETE', `/messages/${sent.data.id}`)).status, 200); // the team leader can
  const msgs = (await api('gina', 'GET', `/chats/${chat.id}/messages`)).data.messages;
  const gone = msgs.find((m) => m.id === sent.data.id);
  assert.ok(gone.deleted && !gone.body && !gone.files.length);
  assert.equal(msgs.find((m) => m.id === reply.data.id).reply.deleted, true);
  assert.equal((await fetch(base + sent.data.files[0].url, { headers: { cookie: cookies.hank } })).status, 404);
  // Leaving the team means leaving its chat.
  await api('admin', 'DELETE', `/teams/${team.id}/members/${hank.id}`);
  assert.equal((await api('hank', 'GET', `/chats/${chat.id}`)).status, 404);

  // Groups: leaders and staff make them; only the people in them can see them.
  assert.equal((await api('gina', 'POST', '/chats', { name: 'Nope', person_ids: [] })).status, 403);
  const g = (await api('lena', 'POST', '/chats', { name: 'Welcome planning', person_ids: [gina.id] })).data;
  assert.ok(g.manage);
  assert.equal((await api('otto', 'GET', `/chats/${g.id}`)).status, 404);
  assert.equal((await api('gina', 'POST', `/chats/${g.id}/members`, { person_ids: [otto.id] })).status, 403);
  await api('lena', 'POST', `/chats/${g.id}/members`, { person_ids: [otto.id] });
  assert.equal((await api('otto', 'POST', `/chats/${g.id}/messages`, { body: 'Thanks for adding me' })).status, 201);
  assert.equal((await api('otto', 'DELETE', `/chats/${g.id}/members/${otto.id}`)).status, 200); // leave
  assert.equal((await api('otto', 'GET', `/chats/${g.id}`)).status, 404);
  assert.equal((await api('gina', 'PATCH', `/chats/${chat.id}`, { name: 'x' })).status, 400); // team chats follow the team
  await api('gina', 'PATCH', `/chats/${g.id}/me`, { muted: true });
  assert.equal((await api('gina', 'GET', '/chats')).data.chats.find((c) => c.id === g.id).muted, true);
  assert.equal((await api('gina', 'DELETE', `/chats/${g.id}`)).status, 403);
  assert.equal((await api('lena', 'DELETE', `/chats/${g.id}`)).status, 200);
});

test('tasks: team tasks, personal tasks, checklists, comments, repeating and reminders', async () => {
  const person = async (first) => (await api('admin', 'POST', '/people', { first_name: first, last_name: 'Task', campus_id: 1, email: `${first.toLowerCase()}@task.org` })).data;
  const account = (key, p) => {
    const id = db.prepare("INSERT INTO users (email, role, person_id) VALUES (?, 'volunteer', ?)").run(p.email, p.id).lastInsertRowid;
    startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies[key] = v.split(';')[0]; } }, id);
    return Number(id);
  };
  const [ava, ben, cal] = [await person('Ava'), await person('Ben'), await person('Cal')];
  const avaId = account('ava', ava); const benId = account('ben', ben); account('cal', cal);
  const team = (await api('admin', 'POST', '/teams', { name: 'Hospitality', campus_id: 1, positions: ['Coffee'] })).data;
  for (const p of [ava, ben]) await api('admin', 'PUT', `/teams/${team.id}/members/${p.id}`, { position_ids: [] });
  const inbox = async (key) => (await api(key, 'GET', '/notifications')).data.items.filter((n) => n.kind === 'task');

  // Anyone on the team can give a task to anyone on it; not to (or by) someone outside.
  assert.ok((await api('ben', 'GET', '/tasks/teams')).data.some((t) => t.id === team.id && t.members.length === 2));
  assert.equal((await api('ben', 'POST', '/tasks', { title: 'x', team_id: team.id, assignee_id: cal.id })).status, 400);
  assert.equal((await api('cal', 'POST', '/tasks', { title: 'x', team_id: team.id })).status, 400);
  const svc = (await api('admin', 'POST', '/services', { campus_id: 1, starts_at: `${nextSunday(7)}T09:00` })).data;
  const made = await api('ben', 'POST', '/tasks', { title: 'Buy coffee', team_id: team.id, assignee_id: ava.id, due_date: nextSunday(7), service_id: svc.id, repeat: 'weekly', checklist: ['Beans', 'Cups'] });
  assert.equal(made.status, 201);
  const id = made.data.id;
  assert.equal(made.data.checklist.length, 2);
  assert.equal(made.data.service.starts_at, `${nextSunday(7)}T09:00`);
  assert.match((await inbox('ava'))[0].title, /gave you a task/);
  assert.equal((await api('cal', 'GET', `/tasks/${id}`)).status, 404);
  assert.deepEqual((await api('ava', 'GET', '/tasks?view=mine')).data.map((t) => t.id), [id]);
  assert.deepEqual((await api('ben', 'GET', '/tasks?view=given')).data.map((t) => t.id), [id]);
  assert.ok((await api('ben', 'GET', `/tasks?view=team&team_id=${team.id}`)).data.some((t) => t.id === id));
  assert.equal((await api('cal', 'GET', `/tasks?view=team&team_id=${team.id}`)).status, 404);
  assert.equal((await api('north', 'GET', `/tasks/${id}`)).status, 200); // campus staff can see team tasks

  // Personal tasks: just for you.
  const own = await api('cal', 'POST', '/tasks', { title: 'Call the plumber' });
  assert.equal(own.data.assignee_id, cal.id);
  assert.equal((await api('ben', 'GET', `/tasks/${own.data.id}`)).status, 404);
  assert.equal((await api('cal', 'POST', '/tasks', { title: 'x', assignee_id: ava.id })).status, 400);

  // Checklist and comments; the giver hears about comments.
  let t = (await api('ava', 'PATCH', `/task-items/${made.data.checklist[0].id}`, { done: true })).data;
  assert.equal(t.items_done, 1);
  t = (await api('ava', 'POST', `/tasks/${id}/checklist`, { text: 'Creamer' })).data;
  assert.equal(t.checklist.length, 3);
  t = (await api('ava', 'POST', `/tasks/${id}/comments`, { body: 'Oat milk too?' })).data;
  assert.equal(t.thread[0].name, 'Ava Task');
  assert.match((await inbox('ben'))[0].title, /commented/);
  assert.equal((await api('ben', 'DELETE', `/task-comments/${t.thread[0].id}`)).status, 403);

  // Done: Ben hears, and the next week's task appears with the checklist unticked.
  const done = (await api('ava', 'PATCH', `/tasks/${id}`, { done: true })).data;
  assert.ok(done.done_at && done.next_id);
  assert.match((await inbox('ben'))[0].title, /finished a task/);
  const next = (await api('ava', 'GET', `/tasks/${done.next_id}`)).data;
  assert.equal(next.due_date, nextDue(nextSunday(7), 'weekly'));
  assert.deepEqual(next.checklist.map((i) => i.done), [0, 0, 0]);
  // Undo takes back the untouched next one; finishing again makes it again, just once.
  await api('ava', 'PATCH', `/tasks/${id}`, { done: false });
  assert.equal((await api('ava', 'GET', `/tasks/${done.next_id}`)).status, 404);
  const again = (await api('ava', 'PATCH', `/tasks/${id}`, { done: true })).data;
  await api('ava', 'PATCH', `/tasks/${id}`, { done: true });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM tasks WHERE title = ?').get('Buy coffee').n, 2);
  done.next_id = again.next_id;
  assert.equal(nextDue('2027-01-31', 'monthly'), '2027-02-28');

  // Only the giver, a team leader or staff delete; reassigning outside the team fails.
  assert.equal((await api('ava', 'DELETE', `/tasks/${done.next_id}`)).status, 403);
  assert.equal((await api('ava', 'PATCH', `/tasks/${done.next_id}`, { assignee_id: cal.id })).status, 400);

  // Reminders: overdue tasks get one notice; brand-new ones are skipped.
  const late = (await api('ben', 'POST', '/tasks', { title: 'Restock napkins', team_id: team.id, assignee_id: ava.id, due_date: '2020-01-01' })).data;
  sendTaskReminders(db);
  assert.ok(!(await inbox('ava')).some((n) => /Overdue/.test(n.title))); // made just now
  db.prepare("UPDATE tasks SET created_at = datetime('now', '-2 days'), reminded = 0 WHERE id = ?").run(late.id);
  sendTaskReminders(db);
  sendTaskReminders(db);
  assert.equal((await inbox('ava')).filter((n) => /Overdue: Restock/.test(n.title)).length, 1);
  assert.equal((await api('ava', 'GET', '/tasks/summary')).data.due >= 1, true);
  assert.ok(avaId && benId);
});

test('tasks in chats: cards that stay current, the Tasks tab, group tasks', async (t) => {
  const person = async (first) => (await api('admin', 'POST', '/people', { first_name: first, last_name: 'Card', campus_id: 1, email: `${first.toLowerCase()}@card.org` })).data;
  const account = (key, p, role = 'volunteer') => {
    const id = db.prepare('INSERT INTO users (email, role, person_id) VALUES (?, ?, ?)').run(p.email, role, p.id).lastInsertRowid;
    startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies[key] = v.split(';')[0]; } }, id);
  };
  const [dee, eli, fay] = [await person('Dee'), await person('Eli'), await person('Fay')];
  account('dee', dee, 'leader'); account('eli', eli); account('fay', fay);
  const team = (await api('admin', 'POST', '/teams', { name: 'Ushers', campus_id: 1, positions: ['Door'] })).data;
  for (const p of [dee, eli]) await api('admin', 'PUT', `/teams/${team.id}/members/${p.id}`, { position_ids: [] });
  const chat = (await api('eli', 'GET', '/chats')).data.chats.find((c) => c.team_id === team.id);

  // Eli watches the chat live while Dee gives him a task.
  const ctl = new AbortController();
  t.after(() => ctl.abort());
  const reader = (await fetch(`${base}/api/chats/stream?viewing=${chat.id}`, { headers: { cookie: cookies.eli }, signal: ctl.signal })).body.getReader();
  let heard = '';
  const hear = async (text) => { while (!heard.includes(text)) heard += new TextDecoder().decode((await reader.read()).value); };

  const task = (await api('dee', 'POST', '/tasks', { title: 'Count the offering', team_id: team.id, assignee_id: eli.id, due_date: '2030-01-06' })).data;
  await hear('"kind":"task"');
  let msgs = (await api('eli', 'GET', `/chats/${chat.id}/messages`)).data.messages;
  const card = msgs.find((m) => m.kind === 'task');
  assert.equal(card.task.title, 'Count the offering');
  assert.equal(card.task.assignee.first_name, 'Eli');
  assert.equal((await api('eli', 'GET', `/chats/${chat.id}`)).data.open_tasks, 1);
  assert.match((await api('dee', 'GET', '/chats')).data.chats.find((c) => c.id === chat.id).last.body, /New task: Count the offering/);

  // Ticking it off updates the card for everyone (and the Tasks tab).
  heard = '';
  await api('eli', 'PATCH', `/tasks/${task.id}`, { done: true });
  await hear('"type":"tasks"');
  msgs = (await api('dee', 'GET', `/chats/${chat.id}/messages`)).data.messages;
  assert.ok(msgs.find((m) => m.id === card.id).task.done_at);
  assert.equal(msgs.find((m) => m.id === card.id).task.done_by, 'Eli');
  const tab = (await api('eli', 'GET', `/tasks?view=chat&chat_id=${chat.id}`)).data;
  assert.deepEqual(tab.map((x) => [x.title, Boolean(x.done_at)]), [['Count the offering', true]]); // finished this week still shows
  assert.equal((await api('fay', 'GET', `/tasks?view=chat&chat_id=${chat.id}`)).status, 404);
  // Deleted: the card says so.
  await api('dee', 'DELETE', `/tasks/${task.id}`);
  msgs = (await api('eli', 'GET', `/chats/${chat.id}/messages`)).data.messages;
  assert.equal(msgs.find((m) => m.id === card.id).task, null);

  // Groups have tasks too: only for people in the group.
  const g = (await api('dee', 'POST', '/chats', { name: 'Parking lot crew', person_ids: [fay.id] })).data;
  assert.equal((await api('dee', 'POST', '/tasks', { title: 'Cones', chat_id: g.id, assignee_id: eli.id })).status, 400);
  assert.equal((await api('eli', 'POST', '/tasks', { title: 'Cones', chat_id: g.id })).status, 400); // not in it
  const cones = (await api('dee', 'POST', '/tasks', { title: 'Put out cones', chat_id: g.id, assignee_id: fay.id })).data;
  assert.equal(cones.group_name, 'Parking lot crew');
  assert.equal((await api('fay', 'GET', `/tasks?view=chat&chat_id=${g.id}`)).data.length, 1);
  assert.equal((await api('eli', 'GET', `/tasks/${cones.id}`)).status, 404);
  assert.ok((await api('fay', 'GET', '/tasks?view=team')).data.some((x) => x.id === cones.id));
  assert.ok((await api('fay', 'GET', '/tasks/teams')).data.some((x) => x.key === `chat:${g.id}` && x.members.length === 2));
  assert.ok((await api('fay', 'GET', `/chats/${g.id}/messages`)).data.messages.some((m) => m.task?.id === cones.id));
  // Moving it to a team takes it out of the group, and the person if they aren't on the team.
  const moved = (await api('dee', 'PATCH', `/tasks/${cones.id}`, { team_id: team.id, chat_id: null })).data;
  assert.deepEqual([moved.team_id, moved.chat_id, moved.assignee_id], [team.id, null, null]);
});

test('video calls: start, join with a private room, meetings, and the monthly limit', async (t) => {
  // A stand-in for Daily's API.
  const daily = { requests: [], usedSeconds: 0, present: 1 };
  const mock = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const json = body ? JSON.parse(body) : null;
      daily.requests.push({ method: req.method, url: req.url, body: json, auth: req.headers.authorization });
      const send = (o) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(o));
      if (req.method === 'POST' && req.url === '/rooms') return send({ name: json.name, url: `https://church.daily.co/${json.name}` });
      if (req.url === '/meeting-tokens') return send({ token: `tok-${json.properties.user_id}-${json.properties.is_owner}` });
      if (req.url.startsWith('/meetings')) return send({ data: [{ id: 'm1', ongoing: false, participants: [{ duration: daily.usedSeconds }] }] });
      if (req.url.endsWith('/presence')) return send({ total_count: daily.present, data: [] });
      if (req.method === 'DELETE') return send({ deleted: true });
      res.writeHead(404).end('{}');
    });
  }).listen(0);
  await new Promise((r) => mock.once('listening', r));
  t.after(() => { mock.closeAllConnections(); mock.close(); delete process.env.MB_DAILY_API_KEY; delete process.env.MB_DAILY_API_URL; });

  const person = async (first) => (await api('admin', 'POST', '/people', { first_name: first, last_name: 'Call', campus_id: 1, email: `${first.toLowerCase()}@call.org` })).data;
  const account = (key, p) => {
    const id = db.prepare("INSERT INTO users (email, role, person_id) VALUES (?, 'volunteer', ?)").run(p.email, p.id).lastInsertRowid;
    startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies[key] = v.split(';')[0]; } }, id);
    return Number(id);
  };
  const [gus, hal, ivy] = [await person('Gus'), await person('Hal'), await person('Ivy')];
  const gusId = account('gus', gus); const halId = account('hal', hal); account('ivy', ivy);
  const team = (await api('admin', 'POST', '/teams', { name: 'Tech', campus_id: 1, positions: ['Sound'] })).data;
  for (const p of [gus, hal]) await api('admin', 'PUT', `/teams/${team.id}/members/${p.id}`, { position_ids: [] });
  const chat = (await api('gus', 'GET', '/chats')).data.chats.find((c) => c.team_id === team.id);

  // Not set up yet: a clear message.
  assert.equal((await api('gus', 'POST', `/chats/${chat.id}/calls`, {})).status, 503);
  process.env.MB_DAILY_API_KEY = 'test-key';
  process.env.MB_DAILY_API_URL = `http://127.0.0.1:${mock.address().port}`;
  assert.equal((await api('gus', 'GET', '/calls/usage')).data.configured, true);

  // Start: a card in the chat and a notice for the team.
  const call = await api('gus', 'POST', `/chats/${chat.id}/calls`, {});
  assert.equal(call.status, 201);
  const card = (await api('hal', 'GET', `/chats/${chat.id}/messages`)).data.messages.find((m) => m.kind === 'call');
  assert.equal(card.call.id, call.data.id);
  assert.match((await api('hal', 'GET', '/notifications')).data.items[0].title, /Gus Call started a call in Tech/);
  assert.equal((await api('hal', 'POST', `/chats/${chat.id}/calls`, {})).data.id, call.data.id); // one at a time

  // Join: a private room that closes itself, and a pass per person (the starter runs it).
  const joined = (await api('gus', 'POST', `/calls/${call.data.id}/join`)).data;
  assert.match(joined.url, /^https:\/\/church\.daily\.co\/mb-/);
  assert.equal(joined.token, `tok-${gusId}-true`);
  const room = daily.requests.find((r) => r.method === 'POST' && r.url === '/rooms');
  assert.equal(room.body.privacy, 'private');
  assert.equal(room.body.properties.max_participants, undefined); // the free plan refuses it
  assert.ok(room.body.properties.exp > Date.now() / 1000);
  assert.equal(room.auth, 'Bearer test-key');
  assert.equal((await api('hal', 'POST', `/calls/${call.data.id}/join`)).data.token, `tok-${halId}-false`);
  assert.equal(daily.requests.filter((r) => r.url === '/rooms').length, 1); // same room
  assert.equal((await api('ivy', 'POST', `/calls/${call.data.id}/join`)).status, 404);
  assert.equal((await api('hal', 'POST', `/calls/${call.data.id}/end`)).status, 403);

  // Empty for 5 minutes: closed.
  daily.present = 0;
  await syncCalls(db);
  db.prepare("UPDATE calls SET empty_since = datetime('now', '-6 minutes') WHERE id = ?").run(call.data.id);
  await syncCalls(db);
  assert.ok(db.prepare('SELECT ended_at FROM calls WHERE id = ?').get(call.data.id).ended_at);
  assert.ok(daily.requests.some((r) => r.method === 'DELETE'));
  assert.ok((await api('hal', 'GET', `/chats/${chat.id}/messages`)).data.messages.find((m) => m.kind === 'call').call.ended_at);

  // Meetings: scheduled, opens 15 minutes early, with a reminder.
  const at = new Date(Date.now() + 3 * 3600e3).toISOString();
  const meeting = (await api('gus', 'POST', `/chats/${chat.id}/calls`, { title: 'Tech huddle', starts_at: at })).data;
  assert.equal(meeting.title, 'Tech huddle');
  assert.equal((await api('hal', 'POST', `/calls/${meeting.id}/join`)).status, 400);
  db.prepare('UPDATE calls SET starts_at = ? WHERE id = ?').run(new Date(Date.now() + 10 * 60e3).toISOString(), meeting.id);
  await syncCalls(db);
  assert.match((await api('hal', 'GET', '/notifications')).data.items[0].title, /Starting soon: Tech huddle/);

  // The monthly limit: once Daily's records show it's used up, nothing starts and live calls end.
  daily.present = 1;
  assert.equal((await api('hal', 'POST', `/calls/${meeting.id}/join`)).status, 200);
  await api('admin', 'PATCH', '/settings', { video_minutes_limit: 30 });
  daily.usedSeconds = 45 * 60;
  db.prepare("UPDATE settings SET value = json_set(value, '$.synced_at', 0) WHERE key = 'video_usage'").run();
  const u = (await api('admin', 'GET', '/calls/usage')).data;
  assert.deepEqual([u.minutes, u.limit, u.left], [45, 30, 0]);
  const told = (await api('admin', 'GET', '/notifications')).data.items.filter((n) => /Video calls paused/.test(n.title));
  assert.equal(told.length, 1); // admins hear once
  db.prepare("UPDATE settings SET value = json_set(value, '$.synced_at', 0) WHERE key = 'video_usage'").run();
  await api('admin', 'GET', '/calls/usage');
  assert.equal((await api('admin', 'GET', '/notifications')).data.items.filter((n) => /Video calls paused/.test(n.title)).length, 1);
  assert.equal((await api('gus', 'POST', `/chats/${chat.id}/calls`, {})).status, 403);
  assert.equal((await api('hal', 'POST', `/calls/${meeting.id}/join`)).status, 403);
  await syncCalls(db);
  assert.ok(db.prepare('SELECT ended_at FROM calls WHERE id = ?').get(meeting.id).ended_at);
  assert.equal((await api('admin', 'PATCH', '/settings', { video_minutes_limit: -1 })).status, 400);
});

test('giving: Stripe checkout, webhooks, recurring gifts, my giving, and finance-only reports', async (t) => {
  const stripeCalls = [];
  const mock = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const form = Object.fromEntries(new URLSearchParams(body));
      stripeCalls.push({ method: req.method, url: req.url, form });
      const send = (o) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(o));
      if (req.url === '/customers') return send({ id: 'cus_member' });
      if (req.url === '/checkout/sessions') return send({ id: `cs_test_${stripeCalls.length}`, client_secret: 'cs_secret' });
      if (req.url.startsWith('/checkout/sessions/')) return send({ status: 'complete', payment_status: 'paid', metadata: { fund_id: '1', amount_cents: '5000', fee_cents: '0', every: 'once' }, customer_details: { email: 'guest@give.org' } });
      if (req.url.startsWith('/payment_intents/pi_bank')) return send({ payment_method: { type: 'us_bank_account' } });
      if (req.url.startsWith('/payment_intents/')) return send({ payment_method: { type: 'card' } });
      if (req.url.startsWith('/subscriptions/sub_1') && req.method === 'GET') {
        return send({ id: 'sub_1', metadata: { fund_id: '4', amount_cents: '2000', fee_cents: '75', every: 'month', person_id: '' }, customer: { id: 'cus_member', email: 'rita@give.org', name: 'Rita Give' }, items: { data: [{ id: 'si_1', price: { product: 'prod_1' } }] } });
      }
      send({});
    });
  }).listen(0);
  await new Promise((r) => mock.once('listening', r));
  t.after(() => { mock.closeAllConnections(); mock.close(); for (const k of ['STRIPE_SECRET_KEY', 'STRIPE_PUBLISHABLE_KEY', 'STRIPE_WEBHOOK_SECRET', 'STRIPE_API_URL']) delete process.env[k]; });
  const crypto = await import('node:crypto');
  const hook = (type, object, secret = 'whsec_test') => {
    const raw = JSON.stringify({ id: `evt_${Math.random()}`, type, data: { object } });
    const ts = Math.floor(Date.now() / 1000);
    const sig = crypto.createHmac('sha256', secret).update(`${ts}.${raw}`).digest('hex');
    return fetch(`${base}/stripe/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'stripe-signature': `t=${ts},v1=${sig}` }, body: raw });
  };

  // Not set up: the app falls back to the giving link.
  assert.equal((await api(null, 'GET', '/giving/config')).data.enabled, false);
  assert.equal((await api(null, 'POST', '/giving/checkout', { amount: 10, fund_id: 1 })).status, 503);
  Object.assign(process.env, { STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_PUBLISHABLE_KEY: 'pk_test_x', STRIPE_WEBHOOK_SECRET: 'whsec_test', STRIPE_API_URL: `http://127.0.0.1:${mock.address().port}` });
  const cfg = (await api(null, 'GET', '/giving/config')).data;
  assert.equal(cfg.publishable_key, 'pk_test_x');
  assert.deepEqual([...new Set(cfg.funds.map((f) => f.section))], ['Main', 'Missions', 'Special Offering']);
  assert.equal(cfg.funds.find((f) => f.is_default).name, 'Tithe');

  // Guests give with a name and email; covering the fee adds exactly enough.
  assert.equal((await api(null, 'POST', '/giving/checkout', { amount: 100, fund_id: 1 })).status, 400);
  const tithe = cfg.funds.find((f) => f.name === 'Tithe').id;
  const guest = await api(null, 'POST', '/giving/checkout', { amount: '$100', fund_id: tithe, cover_fee: true, name: 'Gail Guest', email: 'Guest@Give.org' });
  assert.equal(guest.data.client_secret, 'cs_secret');
  let sent = stripeCalls.at(-1).form;
  assert.equal(coverFee(10000, 2.2, 30), 256);
  assert.equal(sent['line_items[0][price_data][unit_amount]'], '10256');
  assert.equal(sent.mode, 'payment');
  assert.deepEqual([sent['payment_method_types[0]'], sent['payment_method_types[1]']], ['card', 'us_bank_account']);
  assert.equal(sent.customer_email, 'guest@give.org');
  assert.equal(sent.ui_mode, 'embedded');
  assert.equal(sent.redirect_on_completion, 'if_required');
  assert.match(sent.return_url, /\/app\/give-done\?session_id=\{CHECKOUT_SESSION_ID\}$/);
  const back = await fetch(`${base}/app/give-done?session_id=cs_test_9`, { redirect: 'manual' });
  assert.equal(back.headers.get('location'), '/app/#/give?done=cs_test_9');

  // A member giving monthly: their own Stripe customer, a subscription.
  const rita = (await api('admin', 'POST', '/people', { first_name: 'Rita', last_name: 'Give', email: 'rita@give.org', campus_id: 1 })).data;
  const ritaUser = db.prepare("INSERT INTO users (email, role, person_id) VALUES ('rita@give.org', 'volunteer', ?)").run(rita.id).lastInsertRowid;
  startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies.rita = v.split(';')[0]; } }, ritaUser);
  const missions = cfg.funds.find((f) => f.name === 'Missions - Ukraine').id;
  await api('rita', 'POST', '/giving/checkout', { amount: 20, fund_id: missions, every: 'month', cover_fee: true });
  sent = stripeCalls.at(-1).form;
  assert.equal(sent.customer, 'cus_member');
  assert.equal(sent.mode, 'subscription');
  assert.equal(sent['line_items[0][price_data][recurring][interval]'], 'month');
  assert.equal(sent['subscription_data[metadata][person_id]'], String(rita.id));

  // Webhooks: signatures are checked; repeats don't double count.
  assert.equal((await hook('checkout.session.completed', {}, 'wrong')).status, 400);
  const paid = { mode: 'payment', payment_intent: 'pi_card', payment_status: 'paid', amount_total: 10256, created: Math.floor(Date.now() / 1000),
    metadata: { fund_id: String(tithe), amount_cents: '10000', fee_cents: '256', every: 'once', person_id: '', name: 'Gail Guest' }, customer_details: { email: 'guest@give.org', name: 'Gail Guest' } };
  assert.equal((await hook('checkout.session.completed', paid)).status, 200);
  await hook('checkout.session.completed', paid);
  const g1 = db.prepare("SELECT * FROM gifts WHERE stripe_ref = 'pi_card'").all();
  assert.equal(g1.length, 1);
  assert.deepEqual([g1[0].amount_cents, g1[0].fee_cents, g1[0].status, g1[0].method, g1[0].person_id], [10000, 256, 'succeeded', 'card', null]);
  assert.match(outbox.at(-1).text, /\$100\.00 to Tithe/);
  // Bank payments are pending until they clear.
  await hook('checkout.session.completed', { ...paid, payment_intent: 'pi_bank', payment_status: 'unpaid' });
  assert.equal(db.prepare("SELECT status, method FROM gifts WHERE stripe_ref = 'pi_bank'").get().status, 'pending');
  await hook('payment_intent.succeeded', { id: 'pi_bank' });
  assert.deepEqual({ ...db.prepare("SELECT status, method FROM gifts WHERE stripe_ref = 'pi_bank'").get() }, { status: 'succeeded', method: 'bank' });
  // Recurring: the first invoice may arrive before the checkout event.
  await hook('invoice.paid', { id: 'in_1', subscription: 'sub_1', amount_paid: 2075, payment_intent: 'pi_sub1', created: Math.floor(Date.now() / 1000) });
  await hook('checkout.session.completed', { mode: 'subscription', subscription: 'sub_1', customer: 'cus_member', metadata: { fund_id: String(missions), amount_cents: '2000', fee_cents: '75', every: 'month', person_id: String(rita.id) }, customer_details: { email: 'rita@give.org', name: 'Rita Give' } });
  const rg = db.prepare("SELECT * FROM recurring_gifts WHERE subscription_id = 'sub_1'").get();
  assert.equal(rg.person_id, rita.id);
  assert.deepEqual({ ...db.prepare("SELECT amount_cents, fee_cents, source, person_id FROM gifts WHERE stripe_ref = 'in_1'").get() }, { amount_cents: 2000, fee_cents: 75, source: 'recurring', person_id: rita.id });

  // Newer Stripe API versions put the subscription and payment elsewhere on the invoice.
  await hook('invoice.paid', { id: 'in_2', parent: { subscription_details: { subscription: 'sub_1' } }, payments: { data: [{ payment: { payment_intent: 'pi_sub2' } }] }, amount_paid: 2075, created: Math.floor(Date.now() / 1000) });
  assert.equal(db.prepare("SELECT recurring_id FROM gifts WHERE stripe_ref = 'in_2'").get().recurring_id, rg.id);
  await hook('charge.refunded', { refunded: true, payment_intent: 'pi_sub2' });
  assert.equal(db.prepare("SELECT status FROM gifts WHERE stripe_ref = 'in_2'").get().status, 'refunded');

  // My giving: Rita sees hers; someone else can't touch her recurring gift.
  const my = (await api('rita', 'GET', '/giving/mine')).data;
  assert.equal(my.total_cents, 2000);
  assert.equal(my.recurring[0].every_label, 'every month');
  assert.equal((await api('vol', 'POST', `/giving/recurring/${rg.id}/cancel`)).status, 404);
  assert.equal((await api('rita', 'PATCH', `/giving/recurring/${rg.id}`, { amount: 25 })).status, 200);
  assert.equal(stripeCalls.at(-1).form['items[0][price_data][unit_amount]'], String(2500 + coverFee(2500, 2.2, 30)));
  await api('rita', 'POST', `/giving/recurring/${rg.id}/cancel`);
  assert.equal(stripeCalls.at(-1).method, 'DELETE');
  assert.equal(db.prepare('SELECT status FROM recurring_gifts WHERE id = ?').get(rg.id).status, 'canceled');

  // Finance-only: even admins need the Finance permission to see who gave.
  assert.equal((await api('admin', 'GET', '/finance/summary')).status, 403);
  assert.equal((await api('rita', 'GET', '/finance/gifts')).status, 403);
  const adminId = db.prepare("SELECT id FROM users WHERE email = 'admin@mb.org'").get().id;
  await api('admin', 'PATCH', `/users/${adminId}`, { finance: true });
  assert.equal((await api('admin', 'GET', '/me')).data.finance, true);
  const sum = (await api('admin', 'GET', '/finance/summary')).data;
  assert.equal(sum.total, 10000 + 10000 + 2000);
  assert.equal(sum.by_fund.find((f) => f.name === 'Tithe').total, 20000);
  assert.ok(sum.by_method.some((m) => m.method === 'bank'));
  const donors = (await api('admin', 'GET', '/finance/donors')).data;
  assert.equal(donors[0].giver, 'Gail Guest');
  assert.ok(donors.some((d) => d.giver === 'Rita Give')); // first and last name, even with no nickname
  // Link the guest's gifts to her People record.
  const gail = (await api('admin', 'POST', '/people', { first_name: 'Gail', last_name: 'Guest', campus_id: 1 })).data;
  await api('admin', 'PATCH', `/finance/gifts/${g1[0].id}`, { person_id: gail.id });
  assert.equal(db.prepare("SELECT COUNT(*) n FROM gifts WHERE person_id = ?").get(gail.id).n, 2);
  const csv = await fetch(`${base}/api/finance/gifts.csv`, { headers: { cookie: cookies.admin } }).then((r) => r.text());
  assert.match(csv, /^Date,Giver,Email,Fund,Amount/);
  assert.match(csv, /Gail Guest/);
  // Refunds.
  await hook('charge.refunded', { refunded: true, payment_intent: 'pi_card' });
  assert.equal(db.prepare("SELECT status FROM gifts WHERE stripe_ref = 'pi_card'").get().status, 'refunded');

  // Funds: add, the default can't be hidden, a new default.
  const youth2 = (await api('admin', 'POST', '/finance/funds', { name: 'Missions - Haiti', section: 'Missions' })).data;
  assert.equal(youth2.section, 'Missions');
  assert.equal((await api('admin', 'PATCH', `/finance/funds/${tithe}`, { active: false })).status, 400);
  await api('admin', 'PATCH', `/finance/funds/${youth2.id}`, { is_default: true });
  assert.equal((await api(null, 'GET', '/giving/config')).data.funds.find((f) => f.is_default).name, 'Missions - Haiti');
  await api('admin', 'PATCH', `/finance/funds/${tithe}`, { is_default: true });
  assert.equal((await api('admin', 'PATCH', '/finance/settings', { fee_percent: 50 })).status, 400);
});

test('finance: cash and check batches, year-end statements (Finance only)', async () => {
  const fin = db.prepare("SELECT id FROM users WHERE email = 'admin@mb.org'").get().id;
  await api('admin', 'PATCH', `/users/${fin}`, { finance: true });
  const funds = (await api('admin', 'GET', '/finance/funds')).data.funds;
  const tithe = funds.find((f) => f.name === 'Tithe').id;
  const youth = funds.find((f) => f.name === 'Youth').id;
  const hh = (await api('admin', 'POST', '/people', { first_name: 'Cash', last_name: 'Giver', email: 'cash@give.org', campus_id: 1, new_household: true })).data;
  db.prepare("UPDATE households SET address = '12 Elm St', city = 'Springfield', state = 'IL', zip = '62701' WHERE id = ?").run(hh.household_id);
  const year = String(new Date().getFullYear() - 1);

  // A Sunday offering: two checks from a known giver, loose cash.
  assert.equal((await api('north', 'POST', '/finance/batches', {})).status, 403); // staff without Finance
  assert.equal((await api('admin', 'POST', '/finance/batches', { given_on: `${year}-03-01`, gifts: [{ amount: '', fund_id: tithe }] })).status, 400);
  const b = await api('admin', 'POST', '/finance/batches', { label: 'Sunday 9am', given_on: `${year}-03-01`, campus_id: 1, gifts: [
    { person_id: hh.id, fund_id: tithe, amount: '150.00', method: 'check', check_number: '1042' },
    { person_id: hh.id, fund_id: youth, amount: 25, method: 'check', check_number: '1043' },
    { name: 'Loose offering', fund_id: tithe, amount: '312.50', method: 'cash' },
  ] });
  assert.equal(b.status, 201);
  let batches = (await api('admin', 'GET', '/finance/batches')).data;
  assert.deepEqual([batches[0].label, batches[0].gifts, batches[0].total], ['Sunday 9am', 3, 48750]);
  // Fixing a typo replaces the batch's gifts.
  const one = (await api('admin', 'GET', `/finance/batches/${b.data.id}`)).data;
  await api('admin', 'PUT', `/finance/batches/${b.data.id}`, { ...one, gifts: one.gifts.map((g) => ({ ...g, amount: g.check_number === '1042' ? 160 : g.amount_cents / 100 })) });
  batches = (await api('admin', 'GET', '/finance/batches')).data;
  assert.equal(batches[0].total, 49750);

  // The weekly breakdown runs Sunday through Saturday, with cash, checks and online per fund.
  const wk = (await api('admin', 'GET', `/finance/week?start=${year}-03-01`)).data;
  assert.equal(new Date(`${wk.start}T12:00:00Z`).getUTCDay(), 0);
  assert.ok(wk.start <= `${year}-03-01` && wk.end >= `${year}-03-01`);
  assert.equal(new Date(`${wk.end}T12:00:00Z`).getUTCDay(), 6);
  assert.equal(wk.total, 49750);
  assert.deepEqual(wk.by_fund.find((f) => f.id === tithe).methods, { cash: 31250, check: 16000 });
  assert.equal(wk.previous.total, 0);
  assert.equal(wk.by_day.length, 1);
  assert.equal((await api('north', 'GET', '/finance/week')).status, 403);

  // Statements: the year's givers, a printable statement, emailing everyone once.
  const st = (await api('admin', 'GET', `/finance/statements?year=${year}`)).data;
  const d = st.donors.find((x) => x.person_id === hh.id);
  assert.equal(d.total, 18500);
  assert.ok(!st.donors.some((x) => x.name === 'Loose offering')); // anonymous cash has no statement
  await api('admin', 'PUT', '/finance/statement-info', { org: 'Meadowbrook Church', address: '100 Meadow Ln', ein: '12-3456789', signer: 'Pastor Rachel', note: 'No goods or services were provided.' });
  const page = await fetch(`${base}/api/finance/statements/${d.key}?year=${year}`, { headers: { cookie: cookies.admin } }).then((r) => r.text());
  assert.match(page, /Giving Statement/);
  assert.match(page, /EIN 12-3456789/);
  assert.match(page, /12 Elm St, Springfield, IL 62701/);
  assert.match(page, /\$185\.00/);
  assert.match(page, /Check #1042/);
  assert.equal((await fetch(`${base}/api/finance/statements/${d.key}?year=${year}`, { headers: { cookie: cookies.north } })).status, 403);
  const before = outbox.length;
  const sent = (await api('admin', 'POST', '/finance/statements/send', { year })).data;
  assert.ok(sent.sent >= 1);
  assert.ok(outbox.slice(before).some((m) => m.to === 'cash@give.org' && /\$185\.00/.test(m.html)));
  const again = (await api('admin', 'POST', '/finance/statements/send', { year })).data;
  assert.equal(again.sent, 0); // not twice
  assert.ok((await api('admin', 'GET', `/finance/statements?year=${year}`)).data.donors.find((x) => x.key === d.key).sent_at);

  // The giver downloads their own.
  const uid = db.prepare("INSERT INTO users (email, role, person_id) VALUES ('cash@give.org', 'volunteer', ?)").run(hh.id).lastInsertRowid;
  startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies.cash = v.split(';')[0]; } }, uid);
  const mine = await fetch(`${base}/api/giving/statement?year=${year}`, { headers: { cookie: cookies.cash } });
  assert.equal(mine.status, 200);
  assert.match(await mine.text(), /\$185\.00/);
  assert.equal((await fetch(`${base}/api/giving/statement?year=1999`, { headers: { cookie: cookies.cash } })).status, 404);

  await api('admin', 'DELETE', `/finance/batches/${b.data.id}`);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM gifts WHERE batch_id = ?').get(b.data.id).n, 0);
});

test('events: calendar, sign-ups with questions and a cap, paid sign-ups through Stripe, refunds', async (t) => {
  const calls = [];
  const mock = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const form = Object.fromEntries(new URLSearchParams(body));
      calls.push({ method: req.method, url: req.url, form });
      const send = (o) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(o));
      if (req.url === '/checkout/sessions') return send({ id: 'cs_event_1', client_secret: 'cs_event_secret' });
      if (req.url.startsWith('/checkout/sessions/')) return send({ id: 'cs_event_1', payment_status: 'unpaid' });
      send({ id: 're_1' });
    });
  }).listen(0);
  await new Promise((r) => mock.once('listening', r));
  t.after(() => { mock.closeAllConnections(); mock.close(); for (const k of ['STRIPE_SECRET_KEY', 'STRIPE_PUBLISHABLE_KEY', 'STRIPE_WEBHOOK_SECRET', 'STRIPE_API_URL']) delete process.env[k]; });
  const crypto = await import('node:crypto');
  const hook = (type, object) => {
    const raw = JSON.stringify({ id: `evt_${Math.random()}`, type, data: { object } });
    const ts = Math.floor(Date.now() / 1000);
    const sig = crypto.createHmac('sha256', 'whsec_test').update(`${ts}.${raw}`).digest('hex');
    return fetch(`${base}/stripe/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'stripe-signature': `t=${ts},v1=${sig}` }, body: raw });
  };
  const year = new Date().getFullYear() + 1;

  // Staff make events; volunteers can't. Drafts stay off the calendar.
  assert.equal((await api('vol', 'POST', '/admin/events', { title: 'Nope', starts_at: `${year}-03-01T18:00` })).status, 403);
  assert.equal((await api('admin', 'POST', '/admin/events', { title: 'Bad', starts_at: `${year}-03-01T18:00`, ends_at: `${year}-02-01T18:00` })).status, 400);
  const potluck = (await api('admin', 'POST', '/admin/events', {
    title: 'Fall Potluck', starts_at: `${year}-03-01T18:00`, ends_at: `${year}-03-01T20:00`, location: 'Fellowship hall', signup: true, capacity: 5, max_per: 4,
    questions: [{ id: 'dish', label: 'What are you bringing?', type: 'choice', options: ['Main', 'Side', 'Dessert'], required: true }, { id: 'kids', label: 'Bringing kids?', type: 'yesno' }],
  })).data;
  assert.equal(potluck.published, false);
  assert.ok(!(await api(null, 'GET', '/events')).data.some((e) => e.id === potluck.id));
  await api('admin', 'PATCH', `/admin/events/${potluck.id}`, { published: true });
  const listed = (await api(null, 'GET', '/events')).data.find((e) => e.id === potluck.id);
  assert.deepEqual([listed.sign_ups.open, listed.sign_ups.spots_left], [true, 5]);
  const members = (await api('admin', 'POST', '/admin/events', { title: 'Leaders retreat', starts_at: `${year}-04-01T09:00`, visibility: 'members', published: true })).data;
  assert.equal((await api(null, 'GET', `/events/${members.id}`)).status, 404); // members only
  assert.equal((await api('vol', 'GET', `/events/${members.id}`)).status, 200);
  assert.ok((await api(null, 'GET', `/events?from=${year}-03-01&to=${year}-03-31`)).data.some((e) => e.id === potluck.id));
  assert.ok(!(await api(null, 'GET', `/events?from=${year}-05-01&to=${year}-05-31`)).data.some((e) => e.id === potluck.id));

  // Guests sign up with a name and email; required questions and the cap are enforced.
  const join = (who, body) => api(who, 'POST', `/events/${potluck.id}/signups`, body);
  assert.equal((await join(null, { name: 'Gus', email: 'gus@x.org', count: 2, answers: {} })).status, 400);
  assert.equal((await join(null, { name: 'Gus', email: 'gus@x.org', count: 2, answers: { dish: 'Pizza' } })).status, 400);
  assert.equal((await join(null, { name: 'Gus', email: 'gus@x.org', count: 9, answers: { dish: 'Side' } })).status, 400); // more than 4 at once
  const mailsBefore = outbox.length;
  const gus = await join(null, { name: 'Gus Guest', email: 'Gus@X.org', count: 3, answers: { dish: 'Side', kids: 'yes' } });
  assert.equal(gus.status, 201);
  assert.equal(gus.data.status, 'confirmed');
  assert.match(outbox.slice(mailsBefore).find((m) => m.to === 'gus@x.org').subject, /You're signed up: Fall Potluck/);
  assert.equal((await join(null, { name: 'Late', email: 'late@x.org', count: 3, answers: { dish: 'Main' } })).data.error, 'Only 2 spots left.');
  // Signed in: the account fills in who it is, and the event shows "mine".
  const vol = await join('vol', { count: 2, answers: { dish: 'Dessert' } });
  assert.equal(vol.status, 201);
  assert.equal((await api('vol', 'GET', `/events/${potluck.id}`)).data.mine.id, vol.data.id);
  assert.equal((await api(null, 'GET', `/events/${potluck.id}`)).data.sign_ups.closed, 'This event is full.');
  // The key is needed to see someone else's sign-up; with it a guest can cancel a free one.
  assert.equal((await api(null, 'GET', `/event-signups/${gus.data.id}?key=nope`)).status, 404);
  assert.equal((await api(null, 'GET', `/event-signups/${gus.data.id}?key=${gus.data.key}`)).data.count, 3);
  assert.equal((await api(null, 'POST', `/event-signups/${gus.data.id}/cancel?key=${gus.data.key}`, {})).status, 200);
  assert.equal((await api(null, 'GET', `/events/${potluck.id}`)).data.sign_ups.spots_left, 3);

  // The hub's list, CSV and adding someone by hand.
  const list = (await api('admin', 'GET', `/admin/events/${potluck.id}/signups`)).data;
  assert.equal(list.rows[0].status, 'confirmed'); // confirmed sign-ups first
  assert.deepEqual(list.rows.map((r) => r.status).sort(), ['canceled', 'confirmed']);
  assert.equal(list.rows.find((r) => r.status === 'canceled').name, 'Gus Guest');
  assert.ok(!('key' in list.rows[0]));
  await api('admin', 'POST', `/admin/events/${potluck.id}/signups`, { name: 'Phone Call Phil', count: 1, answers: { dish: 'Main' } });
  await api('admin', 'POST', `/admin/events/${potluck.id}/signups`, { name: '=1+1', count: 1, answers: { dish: '@cmd' } });
  const csv = await fetch(`${base}/api/admin/events/${potluck.id}/signups.csv`, { headers: { cookie: cookies.admin } }).then((r) => r.text());
  assert.match(csv, /^Name,Email,Phone,People,What are you bringing\?,Bringing kids\?,Paid,Signed up/);
  assert.match(csv, /Phone Call Phil,,,1,Main/);
  assert.ok(!/Gus Guest/.test(csv));
  assert.ok(csv.includes("'=1+1,") && csv.includes("'@cmd"), 'leading = and @ are defused in the sign-up CSV');
  assert.equal((await api('vol', 'GET', `/admin/events/${potluck.id}/signups`)).status, 403);

  // Paid events: checkout by card, confirmed by the webhook, which doesn't count as a gift.
  const camp = (await api('admin', 'POST', '/admin/events', { title: 'Youth Camp', starts_at: `${year}-06-10T09:00`, published: true, signup: true, price: '125.00' })).data;
  assert.equal((await api(null, 'POST', `/events/${camp.id}/signups`, { name: 'Pam', email: 'pam@x.org', count: 2 })).status, 503); // Stripe not set up
  Object.assign(process.env, { STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_PUBLISHABLE_KEY: 'pk_test_x', STRIPE_WEBHOOK_SECRET: 'whsec_test', STRIPE_API_URL: `http://127.0.0.1:${mock.address().port}` });
  const pam = (await api(null, 'POST', `/events/${camp.id}/signups`, { name: 'Pam', email: 'pam@x.org', count: 2 })).data;
  assert.equal(pam.status, 'pending');
  assert.equal(pam.client_secret, 'cs_event_secret');
  const sent = calls.find((c) => c.url === '/checkout/sessions').form;
  assert.deepEqual([sent['line_items[0][quantity]'], sent['line_items[0][price_data][unit_amount]'], sent['metadata[kind]'], sent['payment_method_types[0]']], ['2', '12500', 'event', 'card']);
  assert.equal((await api(null, 'GET', `/event-signups/${pam.id}?key=${pam.key}`)).data.status, 'pending');
  assert.equal((await api('admin', 'PATCH', `/admin/events/${camp.id}`, { price: '100' })).status, 400); // someone's paying at this price
  const gifts = db.prepare('SELECT COUNT(*) n FROM gifts').get().n;
  await hook('checkout.session.completed', { id: 'cs_event_1', mode: 'payment', payment_status: 'paid', payment_intent: 'pi_camp', metadata: { kind: 'event', event_id: String(camp.id), signup_id: String(pam.id) } });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM gifts').get().n, gifts);
  const done = (await api(null, 'GET', `/event-signups/${pam.id}?key=${pam.key}`)).data;
  assert.deepEqual([done.status, done.amount_cents], ['confirmed', 25000]);
  assert.equal((await api(null, 'POST', `/event-signups/${pam.id}/cancel?key=${pam.key}`, {})).status, 400); // paid: refunds go through the church
  const campList = (await api('admin', 'GET', '/admin/events')).data.find((e) => e.id === camp.id);
  assert.deepEqual([campList.people, campList.paid], [2, 25000]);
  // Refund from the hub.
  await api('admin', 'POST', `/admin/event-signups/${pam.id}/cancel`, { refund: true });
  assert.deepEqual([calls.at(-1).url, calls.at(-1).form.payment_intent], ['/refunds', 'pi_camp']);
  assert.equal(db.prepare('SELECT status FROM event_signups WHERE id = ?').get(pam.id).status, 'refunded');
  // Events with payments are hidden, not deleted.
  await api('admin', 'DELETE', `/admin/events/${camp.id}`);
  assert.equal(db.prepare('SELECT archived FROM events WHERE id = ?').get(camp.id).archived, 1);
  await api('admin', 'DELETE', `/admin/events/${members.id}`);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM events WHERE id = ?').get(members.id).n, 0);
});

test('announcements: permission, audiences, guest phones, scheduling and cancel', async (t) => {
  const pushes = [];
  const pushServer = http.createServer((req, res) => { req.resume(); req.on('end', () => { pushes.push(req.url); res.writeHead(201).end(); }); }).listen(0);
  await new Promise((r) => pushServer.once('listening', r));
  t.after(() => { pushServer.closeAllConnections(); pushServer.close(); });
  const ep = (name) => `http://127.0.0.1:${pushServer.address().port}/push/${name}`;
  const crypto = await import('node:crypto');
  const ua = crypto.createECDH('prime256v1');
  ua.generateKeys();
  const keys = { p256dh: ua.getPublicKey('base64url'), auth: crypto.randomBytes(16).toString('base64url') };

  // Staff need the Announcements permission; admins always have it.
  assert.equal((await api('north', 'GET', '/announcements')).status, 403);
  assert.equal((await api('admin', 'GET', '/me')).data.announce, true);
  const northId = db.prepare("SELECT id FROM users WHERE email = 'north@mb.org'").get().id;
  await api('admin', 'PATCH', `/users/${northId}`, { announce: true });
  assert.equal((await api('north', 'GET', '/announcements')).status, 200);

  // A guest phone signs up for announcements (no account); bad endpoints are refused.
  assert.equal((await api(null, 'POST', '/push/guest', { endpoint: 'https://evil.example/x', keys: { p256dh: 'BNc', auth: 'x' } })).status, 400);
  const { publicKey } = (await import('../server/push.js')).vapidKeys(db);
  assert.equal((await api(null, 'GET', '/push/key')).data.public_key, publicKey);
  assert.equal((await api(null, 'POST', '/push/guest', { endpoint: ep('guest1'), keys, campus_id: 1 })).status, 201);

  // Who an audience reaches.
  const reach = async (audience) => (await api('north', 'POST', '/announcements/reach', { audience })).data;
  const everyone = await reach({ type: 'everyone' });
  assert.equal(everyone.people, db.prepare('SELECT COUNT(*) n FROM users WHERE active = 1').get().n);
  assert.ok(everyone.devices >= 1); // the guest phone
  assert.equal((await reach({ type: 'staff' })).people, db.prepare("SELECT COUNT(*) n FROM users WHERE active = 1 AND role IN ('staff', 'admin')").get().n);
  assert.equal((await api('north', 'POST', '/announcements', { title: 'Hi', audience: { type: 'campus', ids: [] } })).status, 400);
  assert.equal((await api('north', 'POST', '/announcements', { title: 'Hi', link: 'javascript:alert(1)' })).status, 400);
  assert.equal((await api('north', 'POST', '/announcements', { title: '' })).status, 400);

  // Send now: an inbox item for every account, and a push to the guest phone.
  const before = pushes.length;
  const sent = (await api('north', 'POST', '/announcements', { title: 'Service moved to 11am', body: 'Because of snow.', link: '#/events', audience: { type: 'everyone' } })).data;
  assert.equal(sent.status, 'sent');
  assert.equal(sent.people, everyone.people);
  const inbox = (await api('vol', 'GET', '/notifications')).data.items[0];
  assert.deepEqual([inbox.kind, inbox.title, inbox.body, inbox.app_url], ['announcement', 'Service moved to 11am', 'Because of snow.', '/app/#/events']);
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(pushes.slice(before).includes('/push/guest1'));

  // Scheduled: waits, can be canceled, and goes out when due.
  const later = new Date(Date.now() + 2 * 3600e3).toISOString();
  const s1 = (await api('north', 'POST', '/announcements', { title: 'Revival tonight', audience: { type: 'staff' }, send_at: later })).data;
  const s2 = (await api('north', 'POST', '/announcements', { title: 'Never mind', audience: { type: 'staff' }, send_at: later })).data;
  assert.equal(s1.status, 'scheduled');
  assert.equal((await api('north', 'POST', '/announcements', { title: 'Old', send_at: '2001-01-01T00:00:00Z' })).status, 400);
  await api('north', 'PATCH', `/announcements/${s2.id}`, { canceled: true });
  const { sendDueAnnouncements } = await import('../server/routes/announcements.js');
  assert.equal(sendDueAnnouncements(db), 0);
  db.prepare("UPDATE announcements SET send_at = datetime('now', '-1 minute') WHERE id IN (?, ?)").run(s1.id, s2.id);
  assert.equal(sendDueAnnouncements(db), 1);
  const rows = (await api('north', 'GET', '/announcements')).data;
  assert.deepEqual([rows.find((a) => a.id === s1.id).status, rows.find((a) => a.id === s2.id).status], ['sent', 'canceled']);
  assert.equal(rows.find((a) => a.id === s1.id).audience_label, 'Staff');
  assert.ok(!(await api('vol', 'GET', '/notifications')).data.items.some((n) => n.title === 'Revival tonight')); // staff only
  assert.equal((await api('north', 'PATCH', `/announcements/${s1.id}`, { canceled: true })).status, 400); // already sent

  // A guest phone that signs in becomes the account's device, not a guest.
  await api('vol', 'POST', '/push/subscriptions', { endpoint: ep('guest1'), keys, device: 'iPhone', ui: 'app' });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM guest_push').get().n, 0);
});

test('check-in stations: pair an iPad with a code, what it can and can’t reach, remove it', async () => {
  // The iPad (signed out) asks for a code and waits.
  const pair = (await api(null, 'POST', '/checkin/pair', { device: 'iPad' })).data;
  assert.match(pair.code, /^[A-HJ-NP-Z2-9]{6}$/);
  assert.deepEqual((await api(null, 'GET', `/checkin/pair/${pair.secret}`)).data, { paired: false });
  assert.equal((await api(null, 'GET', '/checkin/pair/nope')).status, 404);

  // Staff enter the code in the hub. Volunteers can't; a wrong code doesn't pair.
  assert.equal((await api('vol', 'POST', '/checkin/devices', { code: pair.code, name: 'Lobby', campus_id: 1 })).status, 403);
  assert.equal((await api('admin', 'POST', '/checkin/devices', { code: 'ZZZZZZ', name: 'Lobby', campus_id: 1 })).status, 400);
  assert.equal((await api('north', 'POST', '/checkin/devices', { code: pair.code, name: 'Lobby', campus_id: 2 })).status, 403); // not their campus
  const made = await api('north', 'POST', '/checkin/devices', { code: `${pair.code.slice(0, 3)}-${pair.code.slice(3).toLowerCase()}`, name: 'Lobby iPad', campus_id: 1, print: false });
  assert.equal(made.status, 201);
  assert.equal((await api('admin', 'POST', '/checkin/devices', { code: pair.code, name: 'Again', campus_id: 1 })).status, 400); // used up

  // The iPad collects its sign-in once.
  const got = (await api(null, 'GET', `/checkin/pair/${pair.secret}`)).data;
  assert.equal(got.paired, true);
  assert.deepEqual([got.station.name, got.station.campusId, got.station.print], ['Lobby iPad', 1, false]);
  assert.equal((await api(null, 'GET', `/checkin/pair/${pair.secret}`)).status, 404);
  const as = (method, url, body) => fetch(`${base}/api${url}`, { method, headers: { 'x-mb': '1', 'x-station': got.token, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
    .then(async (r) => ({ status: r.status, data: await r.json().catch(() => ({})) }));

  // It can do check-in at its own campus, and nothing else.
  assert.equal((await as('GET', '/checkin/station')).data.name, 'Lobby iPad');
  assert.equal((await as('GET', '/campuses')).status, 200);
  assert.equal((await as('GET', '/checkin/roster?campus_id=1')).status, 200);
  assert.equal((await as('GET', '/checkin/roster?campus_id=2')).status, 403);
  assert.equal((await as('GET', '/people')).status, 401);
  assert.equal((await as('GET', '/people/1')).status, 401);
  assert.equal((await as('GET', '/finance/summary')).status, 401);
  assert.equal((await as('GET', '/checkin/devices')).status, 403);
  // A new family at the desk is added as guests at the station's campus.
  const parent = await as('POST', '/people', { first_name: 'New', last_name: 'Family', phone: '555-0100', campus_id: 2, status: 'member', new_household: true, force: true });
  assert.equal(parent.status, 201);
  assert.deepEqual([parent.data.status, parent.data.campus_id], ['guest', 1]);
  const kid = await as('POST', '/people', { first_name: 'Kid', last_name: 'Family', household_id: parent.data.household_id, household_role: 'child', force: true });
  assert.equal(kid.status, 201);
  const otherHousehold = db.prepare('INSERT INTO households (name, campus_id) VALUES (?, 2)').run('South Household').lastInsertRowid;
  assert.equal((await as('POST', '/people', { first_name: 'Sneaky', household_id: Number(otherHousehold), force: true })).status, 403);
  const rec = { id: crypto.randomUUID(), person_id: kid.data.id, kind: 'kid', security_code: 'K7Q2', station: 'Lobby iPad', checked_in_at: new Date().toISOString() };
  assert.equal((await as('POST', '/checkin/checkins', { campus_id: 1, records: [rec] })).status, 201);
  assert.ok((await as('GET', '/checkin/active?campus_id=1')).data.some((c) => c.id === rec.id));
  assert.ok(db.prepare('SELECT last_seen FROM checkin_devices WHERE name = ?').get('Lobby iPad').last_seen);

  // The hub lists, edits and removes it; a removed station is told to pair again.
  const list = (await api('admin', 'GET', '/checkin/devices')).data;
  const dev = list.find((d) => d.name === 'Lobby iPad');
  assert.equal(dev.device, 'iPad');
  assert.ok(!('token_hash' in dev));
  await api('admin', 'PATCH', `/checkin/devices/${dev.id}`, { name: 'Kids Wing', print: true });
  assert.deepEqual([(await as('GET', '/checkin/station')).data.name, (await as('GET', '/checkin/station')).data.print], ['Kids Wing', true]);
  await api('admin', 'DELETE', `/checkin/devices/${dev.id}`);
  const gone = await as('GET', '/checkin/roster?campus_id=1');
  assert.deepEqual([gone.status, gone.data.station_removed], [401, true]);
  db.prepare('DELETE FROM checkins WHERE id = ?').run(rec.id); // keep today's check-ins for the next test
});

test('search: people, songs, teams, services, events and tasks, only what you can see', async () => {
  const find = async (who, q) => (await api(who, 'GET', `/search?q=${encodeURIComponent(q)}`)).data;
  const keys = (d) => d.groups.map((g) => g.key);
  const south = (await api('admin', 'POST', '/people', { first_name: 'Zebulon', last_name: 'Quill', email: 'zq@example.org', phone: '555-867-5309', campus_id: 2 })).data;
  await api('admin', 'POST', '/songs', { title: 'Zebulon Anthem', author: 'Quill' });
  const year = new Date().getFullYear() + 1;
  await api('admin', 'POST', '/admin/events', { title: 'Zebulon Retreat', starts_at: `${year}-05-01T10:00`, published: true });
  await api('vol', 'POST', '/tasks', { title: 'Zebulon chairs' });

  assert.deepEqual((await find('admin', 'z')).groups, []); // too short
  const all = await find('admin', 'zebulon');
  assert.ok(['people', 'songs', 'events'].every((k) => keys(all).includes(k)));
  const person = all.groups.find((g) => g.key === 'people').items[0];
  assert.deepEqual([person.id, person.href], [south.id, `/people/${south.id}`]);
  assert.equal((await find('admin', '8675309')).groups.find((g) => g.key === 'people').items[0].id, south.id); // by phone
  assert.equal((await find('admin', 'zq@example')).groups.find((g) => g.key === 'people').items[0].id, south.id);
  // A North-only staff member doesn't find South people; volunteers don't search people, songs or events.
  assert.ok(!(await find('north', 'zebulon')).groups.find((g) => g.key === 'people'));
  const vol = await find('vol', 'zebulon');
  assert.deepEqual(keys(vol), ['tasks']); // only their own task
  assert.equal(vol.groups[0].items[0].title, 'Zebulon chairs');
  assert.ok(!(await find('admin', 'zebulon')).groups.some((g) => g.key === 'tasks')); // someone else's task
  // Wildcards are taken literally.
  assert.deepEqual((await find('admin', '%%')).groups, []);
  assert.equal((await api(null, 'GET', '/search?q=zebulon')).status, 401);
});

test('backups: encrypted database copies, Google Drive, uploaded files, keeping and cleaning up', async (t) => {
  const { encrypt, decrypt, connectDrive } = await import('../server/backup.js');
  const { DatabaseSync } = await import('node:sqlite');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-bk-'));
  const saved = { ...process.env };
  t.after(() => { for (const k of ['MB_BACKUP_PASSWORD', 'MB_BACKUP_DIR', 'MB_GOOGLE_API', 'MB_GOOGLE_TOKEN_URL', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET']) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });
  process.env.MB_BACKUP_DIR = dir;

  // Locking: only the right password opens it.
  const sealed = encrypt(Buffer.from('hello'), 'pw-1');
  assert.equal(decrypt(sealed, 'pw-1').toString(), 'hello');
  assert.throws(() => decrypt(sealed, 'wrong'), /Wrong password/);
  assert.throws(() => decrypt(Buffer.from('nope'), 'pw-1'), /isn’t a Church Hub backup/);

  // Admins only; without a password it fails and says how to fix it.
  assert.equal((await api('north', 'POST', '/backups/run', {})).status, 403);
  delete process.env.MB_BACKUP_PASSWORD;
  const nopw = await api('admin', 'POST', '/backups/run', {});
  assert.equal(nopw.status, 500);
  assert.match(nopw.data.error, /MB_BACKUP_PASSWORD/);
  assert.match((await api('admin', 'GET', '/notifications')).data.items[0].title, /backup didn’t finish/);

  // With a password and no Drive: a copy on this server that opens to the real database.
  process.env.MB_BACKUP_PASSWORD = 'correct horse battery staple';
  const local = await api('admin', 'POST', '/backups/run', {});
  assert.equal(local.status, 201);
  assert.equal(local.data.drive_id, null);
  const copy = path.join(dir, 'restored.db');
  fs.writeFileSync(copy, decrypt(fs.readFileSync(path.join(dir, local.data.name))));
  const restored = new DatabaseSync(copy);
  assert.equal(restored.prepare('SELECT COUNT(*) n FROM people').get().n, db.prepare('SELECT COUNT(*) n FROM people').get().n);
  restored.close();

  // The restore check: whole, current schema, same counts; a damaged copy fails it; the script never overwrites.
  const { checkRestored } = await import('../server/restore-check.js');
  const { SCHEMA_VERSION } = await import('../server/db.js');
  const good = checkRestored(copy);
  assert.equal(good.ok, true, good.problems.join('; '));
  assert.equal(good.integrity, 'ok');
  assert.equal(good.version, SCHEMA_VERSION);
  assert.equal(good.counts.people, db.prepare('SELECT COUNT(*) n FROM people').get().n);
  assert.equal(good.counts.assignments, db.prepare('SELECT COUNT(*) n FROM assignments').get().n);
  const broken = path.join(dir, 'broken.db');
  const bytes = fs.readFileSync(copy);
  fs.writeFileSync(broken, bytes.subarray(0, Math.floor(bytes.length / 2)));
  assert.equal(checkRestored(broken).ok, false);
  fs.writeFileSync(path.join(dir, 'junk.db'), 'not a database at all');
  assert.equal(checkRestored(path.join(dir, 'junk.db')).ok, false);
  const { execFileSync } = await import('node:child_process');
  const script = path.resolve('scripts/restore-backup.js');
  const env = { ...process.env, MB_BACKUP_PASSWORD: 'correct horse battery staple' };
  const run = (...a) => { try { return { code: 0, out: execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', script, ...a], { cwd: dir, env, encoding: 'utf8', stdio: 'pipe' }) }; } catch (e) { return { code: e.status, out: `${e.stdout}${e.stderr}` }; } };
  const drill = run(path.join(dir, local.data.name), 'drill.db', '--check');
  assert.equal(drill.code, 0, drill.out);
  assert.match(drill.out, /Restore check passed/);
  const again = run(path.join(dir, local.data.name), 'drill.db', '--check');
  assert.equal(again.code, 1);
  assert.match(again.out, /never overwrites/);
  assert.equal(fs.statSync(path.join(dir, 'drill.db')).mode & 0o777, 0o600, 'readable by you only');
  // The password can come from a hidden prompt (piped here) instead of the environment.
  const noEnv = { ...env }; delete noEnv.MB_BACKUP_PASSWORD;
  let piped;
  try { piped = { code: 0, out: execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', script, path.join(dir, local.data.name), 'prompted.db', '--check'], { cwd: dir, env: noEnv, input: 'correct horse battery staple\n', encoding: 'utf8', stdio: 'pipe' }) }; } catch (e) { piped = { code: e.status, out: `${e.stdout}${e.stderr}` }; }
  assert.equal(piped.code, 0, piped.out);
  // Never inside the code folder; --check on something that isn't a database fails loudly.
  const inRepo = run(path.join(dir, local.data.name), path.resolve('drill-in-repo.db'));
  assert.equal(inRepo.code, 1);
  assert.match(inRepo.out, /Not writing inside the code folder/);
  assert.ok(!fs.existsSync(path.resolve('drill-in-repo.db')));
  const notDb = run(path.join(dir, local.data.name), 'copy.sqlite', '--check');
  assert.equal(notDb.code, 3);
  assert.match(notDb.out, /Check skipped/);

  // Google Drive (a stand-in): the copy and new uploaded files go to a folder; unchanged files don't go again.
  const calls = [];
  let n = 0;
  const google = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      calls.push({ method: req.method, url: req.url, auth: req.headers.authorization, body: Buffer.concat(chunks) });
      const send = (o, status = 200) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(o));
      if (req.url === '/token') return send(String(Buffer.concat(chunks)).includes('refresh_token=rt-good') ? { access_token: 'at-1' } : { error: 'invalid_grant' }, String(Buffer.concat(chunks)).includes('rt-good') ? 200 : 400);
      if (req.method === 'DELETE') return res.writeHead(204).end();
      if (req.method === 'GET' && req.url.includes('alt=media')) return res.writeHead(200).end('drive-bytes');
      if (req.method === 'GET') return send({ id: req.url.split('/').pop().split('?')[0], trashed: false });
      send({ id: `f${++n}` });
    });
  }).listen(0);
  await new Promise((r) => google.once('listening', r));
  t.after(() => { google.closeAllConnections(); google.close(); });
  Object.assign(process.env, { MB_GOOGLE_API: `http://127.0.0.1:${google.address().port}`, MB_GOOGLE_TOKEN_URL: `http://127.0.0.1:${google.address().port}/token`, GOOGLE_CLIENT_ID: 'cid', GOOGLE_CLIENT_SECRET: 'cs' });
  fs.mkdirSync(path.join(upDir, 'songs'), { recursive: true });
  fs.writeFileSync(path.join(upDir, 'songs', 'chart.pdf'), '%PDF chart');
  connectDrive(db, { refresh_token: 'rt-good', email: 'office@church.org' });
  const first = await api('admin', 'POST', '/backups/run', {});
  assert.equal(first.status, 201);
  assert.ok(first.data.drive_id);
  assert.ok(first.data.files >= 1);
  const uploads = calls.filter((c) => c.url.startsWith('/upload/'));
  assert.ok(uploads.every((c) => c.auth === 'Bearer at-1'));
  assert.ok(uploads.some((c) => c.body.includes('"name":"songs__chart.pdf.enc"')));
  assert.ok(!uploads.some((c) => c.body.includes('%PDF chart'))); // files are locked before they leave
  const before = calls.length;
  const second = await api('admin', 'POST', '/backups/run', {});
  assert.equal(second.data.files, 0);
  fs.writeFileSync(path.join(upDir, 'songs', 'chart.pdf'), '%PDF chart v2 longer');
  const third = await api('admin', 'POST', '/backups/run', {});
  assert.equal(third.data.files, 1);
  assert.ok(calls.slice(before).some((c) => c.method === 'DELETE')); // the old copy of the changed file
  // Only the last 3 stay on this server's disk.
  assert.equal(fs.readdirSync(dir).filter((f) => f.endsWith('.enc')).length, 3);

  // Keeping: the newest 14, plus one a month for a year; older copies come out of Drive.
  const ins = db.prepare("INSERT INTO backups (name, size, status, drive_id, created_at) VALUES (?, 1, 'ok', ?, ?)");
  for (let d = 1; d <= 40; d++) ins.run(`old-${d}`, `old-${d}`, new Date(Date.now() - d * 864e5).toISOString().replace('T', ' ').slice(0, 19));
  for (let m = 2; m <= 16; m++) ins.run(`month-${m}`, `month-${m}`, new Date(Date.now() - m * 31 * 864e5).toISOString().replace('T', ' ').slice(0, 19));
  await api('admin', 'POST', '/backups/run', {});
  const inDrive = db.prepare("SELECT COUNT(*) n FROM backups WHERE status = 'ok' AND drive_id IS NOT NULL").get().n;
  assert.ok(inDrive <= 14 + 12 && inDrive >= 14, `kept ${inDrive}`);
  assert.equal(db.prepare("SELECT drive_id FROM backups WHERE name = 'month-16'").get().drive_id, null); // over a year old

  // The page, and downloading a copy (from this server's disk, or from Drive).
  const page = (await api('admin', 'GET', '/backups')).data;
  assert.deepEqual([page.password_set, page.drive.email, page.google_ready], [true, 'office@church.org', true]);
  const latest = page.backups.find((b) => b.local);
  const dl = await fetch(`${base}/api/backups/${latest.id}/download`, { headers: { cookie: cookies.admin } });
  assert.equal(decrypt(Buffer.from(await dl.arrayBuffer())).subarray(0, 15).toString(), 'SQLite format 3');
  const driveOnly = page.backups.find((b) => b.in_drive && !b.local);
  assert.equal(await (await fetch(`${base}/api/backups/${driveOnly.id}/download`, { headers: { cookie: cookies.admin } })).text(), 'drive-bytes');
  assert.equal((await fetch(`${base}/api/backups/${latest.id}/download`, { headers: { cookie: cookies.north } })).status, 403);

  // Drive access removed in Google: the backup still lands on this server, and says what to do.
  connectDrive(db, { refresh_token: 'rt-revoked', email: 'office@church.org' });
  const revoked = await api('admin', 'POST', '/backups/run', {});
  assert.equal(revoked.status, 500);
  assert.match(revoked.data.error, /Connect Google Drive again/);

  // Connecting goes through Google with Drive access limited to the hub's own files.
  const start = await fetch(`${base}/auth/google/drive`, { headers: { cookie: cookies.admin }, redirect: 'manual' });
  assert.match(start.headers.get('location'), /scope=openid\+email\+https%3A%2F%2Fwww\.googleapis\.com%2Fauth%2Fdrive\.file/);
  assert.match(start.headers.get('location'), /access_type=offline/);
  assert.equal((await fetch(`${base}/auth/google/drive`, { headers: { cookie: cookies.north }, redirect: 'manual' })).headers.get('location'), '/login');
  await api('admin', 'DELETE', '/backups/drive');
  assert.equal((await api('admin', 'GET', '/backups')).data.drive, null);
});

test('kids check-in assigns rooms, is idempotent and checks out by code', async () => {
  await api('admin', 'POST', '/rooms', { campus_id: 1, name: 'Nursery', min_age_months: 0, max_age_months: 23 });
  await api('admin', 'POST', '/rooms', { campus_id: 1, name: 'Preschool', min_age_months: 24, max_age_months: 71 });
  await api('admin', 'POST', '/rooms', { campus_id: 1, name: 'Elementary', min_grade: 0, max_grade: 5, min_age_months: 72, max_age_months: 143 });
  const roster = await api('admin', 'GET', '/checkin/roster?campus_id=1');
  const fam = roster.data.households.find((h) => h.members.some((m) => m.first_name === 'Emma'));
  assert.ok(fam);
  const emma = fam.members.find((m) => m.first_name === 'Emma');
  const rec = { id: 'test-checkin-0001', person_id: emma.id, kind: 'kid', security_code: 'K7XM', station: 'Lobby', checked_in_at: new Date().toISOString() };
  const first = await api('admin', 'POST', '/checkin/checkins', { campus_id: 1, records: [rec] });
  assert.equal(first.status, 201);
  assert.ok(first.data[0].room_id);
  await api('admin', 'POST', '/checkin/checkins', { campus_id: 1, records: [rec] });
  const active = await api('admin', 'GET', '/checkin/active?campus_id=1');
  assert.equal(active.data.length, 1);
  assert.equal(active.data[0].allergies, 'Peanuts');
  const out = await api('admin', 'POST', '/checkin/checkout', { campus_id: 1, security_code: 'k7xm' });
  assert.equal(out.data.checked_out, 1);
  assert.equal((await api('admin', 'POST', '/checkin/checkout', { campus_id: 1, security_code: 'K7XM' })).status, 404);
});

test('CSV import groups households and updates on re-import', async () => {
  const csv = 'Person ID,First Name,Last Name,Email,Mobile Phone,Birthdate,Family,Family Role,Campus\n'
    + 'ft1,John,Carter,john@c.com,555-111-2222,4/2/1980,Carter Family,Head,North\n'
    + 'ft2,Amy,Carter,amy@c.com,,1982-07-09,Carter Family,Spouse,North\n'
    + 'ft3,Leo,Carter,,,3/3/2018,Carter Family,Child,North\n'
    + ',,NoFirst,,,,,,\n';
  const preview = await fetch(base + '/api/import/preview', { method: 'POST', headers: { cookie: cookies.admin, 'x-mb': '1', 'content-type': 'text/csv' }, body: csv }).then((r) => r.json());
  assert.equal(preview.mapping.first_name, 'First Name');
  assert.equal(preview.mapping.household, 'Family');
  assert.equal(preview.mapping.external_id, 'Person ID');
  const dry = await api('admin', 'POST', '/import/people', { csv, mapping: preview.mapping, dry_run: true });
  assert.equal(dry.data.created, 3);
  assert.equal((await api('admin', 'GET', '/people?q=carter')).data.total, 0);
  const done = await api('admin', 'POST', '/import/people', { csv, mapping: preview.mapping });
  assert.deepEqual([done.data.created, done.data.households, done.data.skipped.length], [3, 1, 1]);
  const leo = (await api('admin', 'GET', '/people?q=leo')).data.rows[0];
  assert.equal(leo.household_role, 'child');
  assert.equal(leo.birthdate, '2018-03-03');
  assert.equal(leo.campus_id, 1);
  const again = await api('admin', 'POST', '/import/people', { csv, mapping: preview.mapping });
  assert.equal(again.data.updated, 3);
  assert.equal(again.data.created, 0);
});

test('the last admin cannot be demoted', async () => {
  const admin = db.prepare("SELECT id FROM users WHERE email = 'admin@mb.org'").get();
  const res = await api('admin', 'PATCH', `/users/${admin.id}`, { role: 'staff' });
  assert.equal(res.status, 400);
});

test('media: YouTube sync fills in from the order of service, own titles and trims, skipped, live now', async (t) => {
  const { splitTitle, isoSeconds, checkLive } = await import('../server/media.js');
  assert.deepEqual(splitTitle('Unshakable | Standing Firm', 'series_title'), { series: 'Unshakable', title: 'Standing Firm' });
  assert.deepEqual(splitTitle('Standing Firm | Pastor D', 'title_speaker'), { title: 'Standing Firm', speaker: 'Pastor D' });
  assert.deepEqual(splitTitle('Sunday Service', 'series_title'), { title: 'Sunday Service' });
  assert.equal(isoSeconds('PT1H2M3S'), 3723);

  const saved = { ...process.env };
  t.after(() => { for (const k of ['MB_YOUTUBE_SITE', 'MB_YOUTUBE_API', 'YOUTUBE_API_KEY']) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });

  // A past Sunday with a message in the order of service.
  const day = addDays(nextSunday(0), -14);
  const svc = (await api('admin', 'POST', '/services', { campus_id: 1, starts_at: `${day}T10:00` })).data;
  await api('admin', 'PATCH', `/services/${svc.id}`, { series: 'Unshakable' });
  await api('admin', 'POST', `/services/${svc.id}/items`, { kind: 'item', category: 'Message', title: 'Standing Firm', info: 'Pastor Dallas' });

  // A stand-in YouTube: the channel page, its feed, video pages and the Data API.
  const CH = 'UCabcdefghijklmnopqrstuv';
  const live = { on: true };
  const yt = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const send = (body, type = 'text/html') => res.writeHead(200, { 'content-type': type }).end(typeof body === 'string' ? body : JSON.stringify(body));
    if (u.pathname === '/@mbchurch') return send(`<link rel="canonical" href="https://www.youtube.com/channel/${CH}">`);
    if (u.pathname === '/feeds/videos.xml') {
      const entry = (id, title, published, shorts = false) => `<entry><yt:videoId>${id}</yt:videoId><title>${title}</title><link rel="alternate" href="https://www.youtube.com/${shorts ? `shorts/${id}` : `watch?v=${id}`}"/><published>${published}</published><media:group><media:thumbnail url="https://i.ytimg.com/vi/${id}/hqdefault.jpg" width="480" height="360"/><media:description>d</media:description></media:group></entry>`;
      return send(`<feed><title>MB Church &amp; Friends</title>${entry('liveLLLLLLL', 'Live', `${day}T20:00:00+00:00`)}${entry('upcomingUUU', 'Next week', `${day}T18:00:00+00:00`)}${entry('shortSSSSSS', 'Clip', `${day}T17:00:00+00:00`, true)}${entry('clipCCCCCCC', 'Promo', `${addDays(day, 2)}T17:00:00+00:00`)}${entry('serviceAAAA', 'Unshakable | Week 3', `${day}T15:30:00+00:00`)}</feed>`, 'application/xml');
    }
    if (u.pathname === '/watch') {
      const v = u.searchParams.get('v');
      if (v === 'serviceAAAA') return send('"videoDetails":{"videoId":"serviceAAAA","lengthSeconds":"5400","isLiveContent":true}');
      if (v === 'clipCCCCCCC') return send('"lengthSeconds":"180"');
      if (v === 'upcomingUUU') return send('"lengthSeconds":"0","isUpcoming":true');
      if (v === 'liveLLLLLLL') return send(live.on ? '"isLiveNow":true,"isLive":true' : '"lengthSeconds":"4000","isLiveContent":true');
      return res.writeHead(404).end();
    }
    if (u.pathname === '/api/channels') return send({ items: [{ id: CH, snippet: { title: 'MB Church' } }] }, 'application/json');
    if (u.pathname === '/api/playlistItems') return send({ items: ['serviceAAAA', 'liveLLLLLLL', 'oldOOOOOOOO'].map((videoId) => ({ contentDetails: { videoId } })) }, 'application/json');
    if (u.pathname === '/api/videos') {
      assert.equal(u.searchParams.get('key'), 'yt-key');
      const all = {
        serviceAAAA: { snippet: { title: 'x', liveBroadcastContent: 'none', publishedAt: `${day}T15:30:00Z` }, contentDetails: { duration: 'PT1H30M' } },
        oldOOOOOOOO: { snippet: { title: 'Old Sunday | Faith', liveBroadcastContent: 'none', publishedAt: '2024-03-03T16:00:00Z', thumbnails: { high: { url: 'https://i.ytimg.com/vi/old/hq.jpg' } } }, contentDetails: { duration: 'PT1H5M' } },
        liveLLLLLLL: { snippet: { title: 'Sunday Live | Revival', liveBroadcastContent: live.on ? 'live' : 'none', publishedAt: `${day}T20:00:00Z` }, contentDetails: { duration: live.on ? 'P0D' : 'PT1H10M' }, liveStreamingDetails: { actualStartTime: `${day}T20:00:00Z` } },
      };
      return send({ items: u.searchParams.get('id').split(',').filter((id) => all[id]).map((id) => ({ id, ...all[id] })) }, 'application/json');
    }
    res.writeHead(404).end();
  }).listen(0);
  t.after(() => yt.close());
  await new Promise((r) => yt.once('listening', r));
  process.env.MB_YOUTUBE_SITE = `http://127.0.0.1:${yt.address().port}`;
  process.env.MB_YOUTUBE_API = `http://127.0.0.1:${yt.address().port}/api`;
  delete process.env.YOUTUBE_API_KEY;

  // Staff only; the app's Watch is public and empty for now.
  assert.equal((await api('vol', 'GET', '/media')).status, 403);
  assert.deepEqual((await api(null, 'GET', '/watch')).data, { live: null, items: [] });
  assert.equal((await api('admin', 'POST', '/media/sync', {})).status, 400);

  // Without an API key: the @handle is found from its page, the latest videos from the feed.
  assert.equal((await api('north', 'PUT', '/media/setup', { channel: 'youtube.com/@mbchurch' })).status, 403, 'church-wide setup: admins who cover every campus');
  const setup = await api('admin', 'PUT', '/media/setup', { channel: 'youtube.com/@mbchurch', notify_live: true });
  assert.equal(setup.status, 200);
  assert.equal(setup.data.settings.channel_id, CH);
  assert.equal(setup.data.settings.channel_title, 'MB Church & Friends');
  assert.equal((await api('admin', 'POST', '/media/sync', { deep: true })).status, 400); // needs the key
  const first = await api('admin', 'POST', '/media/sync', {});
  assert.deepEqual(first.data, { added: 1, skipped: 2, review: 0 });

  // Live now: the app shows it, and everyone hears about it once.
  let watch = (await api(null, 'GET', '/watch')).data;
  assert.equal(watch.live.video_id, 'liveLLLLLLL');
  assert.equal((await api('vol', 'GET', '/notifications')).data.items.filter((n) => n.kind === 'media').length, 1);
  await api('admin', 'POST', '/media/sync', {});
  assert.equal((await api('vol', 'GET', '/notifications')).data.items.filter((n) => n.kind === 'media').length, 1);
  // The stream drops out and comes back (or YouTube is briefly unsure): still just the one notice.
  db.prepare("UPDATE settings SET value = 'null' WHERE key = 'media_live'").run();
  await api('admin', 'POST', '/media/sync', {});
  assert.equal((await api(null, 'GET', '/watch')).data.live.video_id, 'liveLLLLLLL');
  assert.equal((await api('vol', 'GET', '/notifications')).data.items.filter((n) => n.kind === 'media').length, 1);

  // The service's details came from the order of service, not the YouTube title.
  assert.equal(watch.items.length, 1);
  const m = watch.items[0];
  assert.equal(m.title, 'Standing Firm');
  assert.equal(m.speaker, 'Pastor Dallas');
  assert.equal(m.series, 'Unshakable');
  assert.equal(m.campus, 'North');
  assert.equal(m.day, day);
  assert.equal(m.length, 5400);

  // Skipped: the Short and the 3-minute clip, with why.
  const skipped = (await api('admin', 'GET', '/media?status=skipped')).data;
  assert.deepEqual(skipped.items.map((x) => x.skip_reason).sort(), ['A YouTube Short', 'Under 20 minutes']);

  // The app's own title and trim; YouTube's title is kept for reference.
  assert.equal((await api('admin', 'PATCH', `/media/${m.id}`, { start: '20:00', end: '10:00' })).status, 400);
  assert.equal((await api('admin', 'PATCH', `/media/${m.id}`, { start: 'soon' })).status, 400);
  assert.equal((await api('admin', 'PATCH', `/media/${m.id}`, { title: 'Standing Firm (Part 3)', start: '12:30', end: '1:20:00', topics: ['Faith', 'Faith', 'Prayer'], scripture: 'Eph 6:13' })).status, 200);
  const item = (await api(null, 'GET', `/watch/${m.id}`)).data;
  assert.equal(item.title, 'Standing Firm (Part 3)');
  assert.equal(item.start, 750);
  assert.equal(item.end, 4800);
  assert.equal(item.length, 4050);
  assert.deepEqual(item.topics, ['Faith', 'Prayer']);
  assert.equal((await api('admin', 'GET', `/media/${m.id}`)).data.yt_title, 'Unshakable | Week 3');
  // Trimming to the very end means "to the end".
  await api('admin', 'PATCH', `/media/${m.id}`, { end: '1:30:00' });
  assert.equal((await api(null, 'GET', `/watch/${m.id}`)).data.end, null);

  // A skipped one can be published; a hidden one leaves the app.
  const clip = skipped.items.find((x) => x.skip_reason.startsWith('Under'));
  await api('admin', 'PATCH', `/media/${clip.id}`, { status: 'published' });
  assert.equal((await api(null, 'GET', '/watch')).data.items.length, 2);
  await api('admin', 'PATCH', `/media/${clip.id}`, { status: 'hidden' });
  assert.equal((await api(null, 'GET', '/watch')).data.items.length, 1);
  assert.equal((await api(null, 'GET', `/watch/${clip.id}`)).status, 404);

  // Search in the hub finds it by topic.
  const found = (await api('admin', 'GET', '/search?q=prayer')).data.groups.find((g) => g.key === 'media');
  assert.equal(found.items[0].id, m.id);

  // With an API key: the stream ends, the live check brings the recording in, with whatever else
  // the channel has that the feed didn't show.
  process.env.YOUTUBE_API_KEY = 'yt-key';
  live.on = false;
  await checkLive(db);
  watch = (await api(null, 'GET', '/watch')).data;
  assert.equal(watch.live, null);
  const rec = watch.items.find((x) => x.video_id === 'liveLLLLLLL');
  assert.equal(rec.length, 4200);
  const deep = await api('admin', 'POST', '/media/sync', { deep: true });
  assert.deepEqual(deep.data, { added: 0, skipped: 0, review: 0 });
  const old = (await api(null, 'GET', '/watch')).data.items.find((x) => x.video_id === 'oldOOOOOOOO');
  assert.equal(old.title, 'Old Sunday | Faith'); // plain titles by default

  // Adding one by its address: one already here just comes back.
  const again = await api('admin', 'POST', '/media', { url: 'https://youtu.be/serviceAAAA' });
  assert.equal(again.data.existed, true);
  assert.equal((await api('admin', 'POST', '/media', { url: 'not a video' })).status, 400);
});

test('streaming through Mux: one stream key, live in the app during services, recordings, trimmed copies', async (t) => {
  const { muxTick } = await import('../server/mux.js');
  const saved = { ...process.env };
  t.after(() => { for (const k of ['MUX_TOKEN_ID', 'MUX_TOKEN_SECRET', 'MB_MUX_API']) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });

  // A stand-in Mux.
  const state = { status: 'idle', assets: [], clips: {}, deleted: [], simulcast: [], made: [] };
  let n = 0;
  const muxApi = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const u = new URL(req.url, 'http://x');
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : null;
      const send = (code, data) => res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(data));
      assert.equal(req.headers.authorization, `Basic ${Buffer.from('tok:sec').toString('base64')}`);
      if (req.method === 'POST' && u.pathname === '/video/v1/live-streams') {
        assert.deepEqual(body.playback_policy, ['public']);
        return send(201, { data: { id: 'ls1', stream_key: 'key-1', status: 'idle', playback_ids: [{ id: 'live-pb', policy: 'public' }] } });
      }
      if (req.method === 'POST' && u.pathname === '/video/v1/live-streams/ls1/reset-stream-key') return send(201, { data: { id: 'ls1', stream_key: 'key-2' } });
      if (req.method === 'POST' && u.pathname === '/video/v1/live-streams/ls1/simulcast-targets') { state.simulcast.push(body); return send(201, { data: { id: 'sim1', status: 'idle' } }); }
      if (req.method === 'DELETE' && u.pathname.startsWith('/video/v1/live-streams/ls1/simulcast-targets/')) return res.writeHead(204).end();
      if (req.method === 'GET' && u.pathname === '/video/v1/live-streams/ls1') return send(200, { data: { id: 'ls1', status: state.status, active_asset_id: state.status === 'active' ? 'rec1' : null, playback_ids: [{ id: 'live-pb', policy: 'public' }] } });
      if (req.method === 'GET' && u.pathname === '/video/v1/assets') { assert.equal(u.searchParams.get('live_stream_id'), 'ls1'); return send(200, { data: state.assets }); }
      if (req.method === 'POST' && u.pathname === '/video/v1/assets') {
        const id = `clip${++n}`;
        state.made.push(body);
        state.clips[id] = 'preparing';
        return send(201, { data: { id, status: 'preparing', playback_ids: [{ id: `${id}-pb`, policy: 'public' }] } });
      }
      if (req.method === 'POST' && u.pathname === '/video/v1/uploads') {
        state.uploads ||= {};
        const id = `upl${Object.keys(state.uploads).length + 1}`;
        state.uploads[id] = { status: 'waiting', cors: body.cors_origin };
        return send(201, { data: { id, url: `https://storage.example/${id}`, status: 'waiting' } });
      }
      const upl = /^\/video\/v1\/uploads\/(\w+)$/.exec(u.pathname);
      if (upl && req.method === 'GET') { const x = state.uploads?.[upl[1]]; return x ? send(200, { data: { id: upl[1], ...x } }) : send(404, {}); }
      const one = /^\/video\/v1\/assets\/(\w+)$/.exec(u.pathname);
      const sr = /^\/video\/v1\/assets\/(\w+)\/static-renditions$/.exec(u.pathname);
      if (sr && req.method === 'POST') { (state.renditions ||= []).push({ asset: sr[1], ...body }); return send(201, { data: { id: `sr-${sr[1]}`, status: 'preparing' } }); }
      if (one && req.method === 'GET') {
        const audio = state.audio?.[one[1]];
        return state.clips[one[1]] ? send(200, { data: { id: one[1], status: state.clips[one[1]], playback_ids: [{ id: `${one[1]}-pb` }],
          static_renditions: { files: audio ? [{ name: 'audio.m4a', resolution: 'audio-only', status: audio, filesize: '12345' }] : [] } } }) : send(404, {});
      }
      if (one && req.method === 'DELETE') { state.deleted.push(one[1]); return res.writeHead(204).end(); }
      send(404, { error: { messages: ['nope'] } });
    });
  }).listen(0);
  t.after(() => muxApi.close());
  await new Promise((r) => muxApi.once('listening', r));
  process.env.MB_MUX_API = `http://127.0.0.1:${muxApi.address().port}`;

  // Not set up: the hub says how.
  delete process.env.MUX_TOKEN_ID;
  assert.equal((await api('admin', 'GET', '/media/setup')).data.mux, undefined); // Mux has no staff screen
  assert.match((await api('admin', 'PUT', '/media/podcast', { enabled: true, email: 'a@mb.org' })).data.error, /isn’t set up/);
  assert.match((await api('admin', 'POST', '/media/mux/stream', {})).data.error, /MUX_TOKEN_ID/);
  process.env.MUX_TOKEN_ID = 'tok';
  process.env.MUX_TOKEN_SECRET = 'sec';

  // One stream key, made once; resetting is for admins.
  const made = await api('north', 'POST', '/media/mux/stream', {});
  assert.equal(made.data.stream_key, 'key-1');
  assert.equal(made.data.server, 'rtmps://global-live.mux.com:443/app');
  assert.equal((await api('north', 'POST', '/media/mux/stream', {})).data.stream_key, 'key-1');
  assert.equal((await api('north', 'POST', '/media/mux/reset-key', {})).status, 403);
  assert.equal((await api('admin', 'POST', '/media/mux/reset-key', {})).data.stream_key, 'key-2');
  assert.equal((await api('vol', 'GET', '/media/setup')).status, 403);

  // Forwarding to YouTube, and stopping.
  assert.equal((await api('admin', 'PUT', '/media/mux/youtube', { key: 'yt-abc' })).data.youtube_forward, true);
  assert.equal(state.simulcast[0].stream_key, 'yt-abc');
  assert.equal((await api('admin', 'PUT', '/media/mux/youtube', { key: '' })).data.youtube_forward, false);

  // A stream outside service times waits in the hub; showing it puts it in the app.
  db.prepare("DELETE FROM settings WHERE key IN ('media_live', 'media_live_notified')").run();
  const beforeNotes = (await api('vol', 'GET', '/notifications')).data.items.filter((x) => x.kind === 'media').length;
  db.prepare("DELETE FROM services WHERE starts_at >= date('now', '-1 day') AND starts_at <= date('now', '+1 day')").run();
  state.status = 'active';
  await muxTick(db);
  assert.equal((await api(null, 'GET', '/watch')).data.live, null);
  assert.equal((await api('admin', 'GET', '/media')).data.status.live.public, false);
  await api('admin', 'POST', '/media/live/show', {});
  const live = (await api(null, 'GET', '/watch')).data.live;
  assert.deepEqual([live.source, live.playback_id], ['mux', 'live-pb']);
  assert.equal((await api('vol', 'GET', '/notifications')).data.items.filter((x) => x.kind === 'media').length, beforeNotes + 1);

  // During a service it's live straight away, titled from the order of service.
  state.status = 'idle';
  await muxTick(db);
  assert.equal((await api(null, 'GET', '/watch')).data.live, null);
  const tz = 'America/Chicago';
  const nowLocal = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date());
  const p = Object.fromEntries(nowLocal.map((x) => [x.type, x.value]));
  const startsAt = `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
  const svc = (await api('admin', 'POST', '/services', { campus_id: 1, starts_at: startsAt })).data;
  await api('admin', 'POST', `/services/${svc.id}/items`, { kind: 'item', category: 'Message', title: 'Living Water', info: 'Pastor Dallas' });
  state.status = 'active';
  await muxTick(db);
  const live2 = (await api(null, 'GET', '/watch')).data.live;
  assert.equal(live2.title, 'Living Water');
  // Live again within a few hours of the last notice: nobody gets a second one.
  assert.equal((await api('vol', 'GET', '/notifications')).data.items.filter((x) => x.kind === 'media').length, beforeNotes + 1);

  // When it ends, the recording comes into the library from the service; YouTube stays out of it.
  state.status = 'idle';
  state.assets = [{ id: 'rec1', status: 'ready', duration: 5400.4, created_at: String(Math.floor(Date.now() / 1000)), playback_ids: [{ id: 'rec1-pb', policy: 'public' }] },
    { id: 'rec0', status: 'ready', duration: 300, created_at: String(Math.floor(Date.now() / 1000) - 3 * 86400), playback_ids: [{ id: 'rec0-pb', policy: 'public' }] }];
  const sync = await api('admin', 'POST', '/media/sync', {});
  assert.equal(sync.status, 200);
  const watch = (await api(null, 'GET', '/watch')).data;
  assert.equal(watch.live, null);
  const rec = watch.items.find((x) => x.source === 'mux');
  assert.equal(rec.title, 'Living Water');
  assert.equal(rec.speaker, 'Pastor Dallas');
  assert.equal(rec.playback_id, 'rec1-pb');
  assert.equal(rec.video_id, null);
  assert.equal(rec.length, 5400);
  assert.match(rec.picture, /^https:\/\/image\.mux\.com\/rec1-pb\/thumbnail\.jpg/);
  assert.equal((await api('admin', 'GET', '/media?status=skipped')).data.items.find((x) => x.source === 'mux').skip_reason, 'Under 20 minutes');
  await muxTick(db);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM media WHERE source = 'mux'").get().n, 2); // not twice

  // Trimming makes a trimmed copy; until it's ready the full recording plays between the points.
  assert.equal((await api('admin', 'PATCH', `/media/${rec.id}`, { start: '15:00', end: '1:20:00' })).status, 200);
  assert.deepEqual(state.made[0].input, [{ url: 'mux://assets/rec1', start_time: 900, end_time: 4800 }]);
  assert.equal(state.made[0].video_quality, 'basic');
  let item = (await api(null, 'GET', `/watch/${rec.id}`)).data;
  assert.deepEqual([item.playback_id, item.start, item.end, item.length], ['rec1-pb', 900, 4800, 3900]);
  state.clips.clip1 = 'ready';
  await muxTick(db);
  item = (await api(null, 'GET', `/watch/${rec.id}`)).data;
  assert.deepEqual([item.playback_id, item.start, item.end, item.length], ['clip1-pb', 0, null, 3900]);

  // A new trim replaces the old copy.
  await api('admin', 'PATCH', `/media/${rec.id}`, { start: '16:00' });
  assert.ok(state.deleted.includes('clip1'));
  assert.equal(state.made[1].input[0].start_time, 960);

  // After the set time, the full recording goes and the trim can't change any more.
  state.clips.clip2 = 'ready';
  await muxTick(db);
  db.prepare("UPDATE media SET clip_ready_at = datetime('now', '-31 days') WHERE id = ?").run(rec.id);
  await muxTick(db);
  assert.ok(state.deleted.includes('rec1'));
  item = (await api(null, 'GET', `/watch/${rec.id}`)).data;
  assert.equal(item.playback_id, 'clip2-pb');
  assert.equal((await api('admin', 'PATCH', `/media/${rec.id}`, { start: '20:00' })).status, 400);
  assert.equal((await api('admin', 'PATCH', `/media/${rec.id}`, { title: 'Living Water (Part 1)' })).status, 200);

  // A past service from YouTube moves to our own player: the file goes straight to Mux, and its
  // trim carries over as a trimmed copy.
  const yt = db.prepare("SELECT id, start_sec FROM media WHERE video_id = 'serviceAAAA'").get();
  assert.equal(yt.start_sec, 750);
  const up = await api('north', 'POST', `/media/${yt.id}/upload`, {});
  assert.equal(up.data.url, 'https://storage.example/upl1');
  assert.match(state.uploads.upl1.cors, /^http:\/\/127\.0\.0\.1:/);
  await api('north', 'POST', `/media/${yt.id}/upload/done`, {});
  assert.equal(db.prepare('SELECT upload_status FROM media WHERE id = ?').get(yt.id).upload_status, 'processing');
  // Still YouTube's player in the app until Mux has it ready.
  assert.equal((await api(null, 'GET', `/watch/${yt.id}`)).data.source, 'youtube');
  state.uploads.upl1 = { status: 'asset_created', asset_id: 'up1' };
  state.clips.up1 = 'ready';
  const madeBefore = state.made.length;
  await muxTick(db); // the check "done" started may still be running
  await muxTick(db);
  item = (await api(null, 'GET', `/watch/${yt.id}`)).data;
  assert.deepEqual([item.source, item.playback_id, item.start, item.title], ['mux', 'up1-pb', 750, 'Standing Firm (Part 3)']);
  assert.equal(state.made.length, madeBefore + 1);
  assert.equal(state.made.at(-1).input[0].url, 'mux://assets/up1');

  // A new video by upload: not in the app until it's ready.
  const fresh = await api('admin', 'POST', '/media/uploads', { title: 'Revival_Night.mp4' });
  assert.equal(fresh.status, 201);
  assert.equal((await api('admin', 'GET', `/media/${fresh.data.id}`)).data.title, 'Revival Night');
  assert.ok(!(await api(null, 'GET', '/watch')).data.items.some((x) => x.id === fresh.data.id));
  state.uploads.upl2 = { status: 'errored' };
  await muxTick(db);
  assert.equal(db.prepare('SELECT upload_status FROM media WHERE id = ?').get(fresh.data.id).upload_status, 'failed');

  // The old "only our own player" switch is gone: videos still on YouTube stay in the app.
  await api('admin', 'PUT', '/media/setup', { own_player_only: true });
  assert.ok((await api(null, 'GET', '/watch')).data.items.some((x) => x.source === 'youtube'));

  // The podcast: off until it's turned on, which needs an owner email.
  assert.equal((await fetch(`${base}/podcast.xml`)).status, 404);
  assert.equal((await api('vol', 'GET', '/media/podcast')).status, 403);
  assert.equal((await api('admin', 'PUT', '/media/podcast', { enabled: true })).status, 400);
  assert.equal((await api('admin', 'PUT', '/media/podcast', { enabled: true, email: 'Media@MB.org', description: 'Sunday & more' })).status, 200);
  // Audio is made from the trimmed copy (not while a trimmed copy is still being made).
  await muxTick(db);
  await muxTick(db);
  assert.ok(state.renditions.some((x) => x.asset === 'clip2' && x.resolution === 'audio-only'));
  assert.ok(!state.renditions.some((x) => x.asset === 'up1'));
  let pod = (await api('admin', 'GET', '/media/podcast')).data;
  assert.equal(pod.episodes.find((x) => x.id === rec.id).state, 'making');
  assert.match(pod.feed_url, /\/podcast\.xml$/);
  let feed = await (await fetch(`${base}/podcast.xml`)).text();
  assert.ok(!feed.includes('<item>'));
  state.audio = { clip2: 'ready' };
  await muxTick(db);
  feed = await (await fetch(`${base}/podcast.xml`)).text();
  assert.match(feed, /<itunes:email>media@mb\.org<\/itunes:email>/);
  assert.match(feed, /<description>Sunday &amp; more<\/description>/);
  assert.match(feed, /<title>Living Water \(Part 1\)<\/title>/);
  assert.match(feed, /<enclosure url="https:\/\/stream\.mux\.com\/clip2-pb\/audio\.m4a" length="12345" type="audio\/x-m4a"\/>/);
  assert.match(feed, /<itunes:duration>3840<\/itunes:duration>/);
  assert.equal((await api('admin', 'GET', '/media/podcast')).data.episodes.find((x) => x.id === rec.id).state, 'ready');
  // Left out of the podcast: gone from the feed.
  await api('admin', 'PATCH', `/media/${rec.id}`, { podcast: false });
  assert.ok(!(await (await fetch(`${base}/podcast.xml`)).text()).includes('<item>'));
});

test('remind people who haven’t replied: pending only, once per 12 hours, scoped to who may schedule', async () => {
  const team = (await api('admin', 'POST', '/teams', { name: 'Remind Crew', campus_id: 2, positions: ['Greeter'] })).data;
  const other = (await api('admin', 'POST', '/teams', { name: 'Other Crew', campus_id: 2, positions: ['Parker'] })).data;
  const [greeter] = (await api('admin', 'GET', `/teams/${team.id}`)).data.positions;
  const person = (first, role, key) => {
    const p = Number(db.prepare('INSERT INTO people (first_name, last_name, campus_id) VALUES (?, ?, 2)').run(first, 'Remind').lastInsertRowid);
    const u = Number(db.prepare('INSERT INTO users (email, role, person_id) VALUES (?, ?, ?)').run(`${first.toLowerCase()}@remind.org`, role, p).lastInsertRowid);
    if (key) startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies[key] = v.split(';')[0]; } }, u);
    return { p, u };
  };
  const pend = person('Pia', 'volunteer'), acc = person('Abe', 'volunteer'), dec = person('Dee', 'volunteer'), draft = person('Dru', 'volunteer');
  const lead = person('Lea', 'leader', 'remindLead'), otherLead = person('Olu', 'leader', 'remindOther'), vol = person('Vic', 'volunteer', 'remindVol');
  db.prepare('INSERT INTO team_members (team_id, person_id, is_leader) VALUES (?, ?, 1)').run(team.id, lead.p);
  db.prepare('INSERT INTO team_members (team_id, person_id, is_leader) VALUES (?, ?, 1)').run(other.id, otherLead.p);
  const svc = (await api('admin', 'POST', '/services', { campus_id: 2, starts_at: `${nextSunday(49)}T10:00` })).data;
  const add = async (who) => (await api('admin', 'POST', `/services/${svc.id}/assignments`, { position_id: greeter.id, person_id: who.p, force: true })).data;
  const [aPend, aAcc, aDec] = [await add(pend), await add(acc), await add(dec)];
  await api('admin', 'POST', '/assignments/send', { service_ids: [svc.id] });
  await api('admin', 'PATCH', `/assignments/${aAcc.id}`, { status: 'accepted' });
  await api('admin', 'PATCH', `/assignments/${aDec.id}`, { status: 'declined' });
  await add(draft); // never sent
  const inbox = (who) => db.prepare("SELECT COUNT(*) n FROM notifications WHERE user_id = ? AND kind = 'reminder'").get(who.u).n;

  // Not for volunteers, or a leader of a different team; a campus-limited scheduler can't reach another campus.
  assert.equal((await api('remindVol', 'POST', `/services/${svc.id}/remind`)).status, 403);
  // Nothing of theirs to remind: a quiet zero, so it doesn't reveal another team's pending requests.
  assert.deepEqual((await api('remindOther', 'POST', `/services/${svc.id}/remind`)).data, { reminded: 0, skipped: 0 });
  assert.equal((await api('remindOther', 'POST', `/services/${svc.id}/remind`, { team_id: team.id })).status, 403);
  assert.equal((await api('north', 'POST', `/services/${svc.id}/remind`)).status, 403);
  assert.equal(inbox(pend), 0);

  // The team's leader reminds: only the pending, sent request hears about it.
  const r1 = await api('remindLead', 'POST', `/services/${svc.id}/remind`, { team_id: team.id });
  assert.deepEqual([r1.status, r1.data.reminded, r1.data.skipped], [200, 1, 0]);
  assert.deepEqual([inbox(pend), inbox(acc), inbox(dec), inbox(draft)], [1, 0, 0, 0]);
  assert.match(db.prepare("SELECT title FROM notifications WHERE user_id = ? AND kind = 'reminder'").get(pend.u).title, /Can you serve/);

  // Again straight away: skipped, nothing new sent.
  const r2 = await api('remindLead', 'POST', `/services/${svc.id}/remind`);
  assert.deepEqual([r2.data.reminded, r2.data.skipped], [0, 1]);
  assert.equal(inbox(pend), 1);

  // Twelve hours later it can go again, and the automatic reminder is unaffected (reminded_at untouched).
  assert.equal(db.prepare('SELECT reminded_at FROM assignments WHERE id = ?').get(aPend.id).reminded_at, null);
  db.prepare("UPDATE assignments SET nudged_at = datetime('now', '-13 hours') WHERE id = ?").run(aPend.id);
  assert.equal((await api('admin', 'POST', `/services/${svc.id}/remind`)).data.reminded, 1);
  assert.equal(inbox(pend), 2);

  // A service that has already happened: refused, nothing sent.
  const tz = db.prepare('SELECT timezone FROM campuses WHERE id = 2').get().timezone || 'UTC';
  const localAt = (h) => new Date(Date.now() + h * 3600e3).toLocaleString('sv-SE', { timeZone: tz, hour12: false }).replace(' ', 'T').slice(0, 16);
  const pastSvc = (await api('admin', 'POST', '/services', { campus_id: 2, starts_at: localAt(-30) })).data;
  db.prepare("INSERT INTO assignments (service_id, position_id, person_id, status, sent_at) VALUES (?, ?, ?, 'pending', datetime('now', '-3 days'))").run(pastSvc.id, greeter.id, pend.p);
  assert.equal((await api('admin', 'POST', `/services/${pastSvc.id}/remind`)).status, 400);
  assert.equal(inbox(pend), 2);

  // Nudged a moment ago, then the automatic reminder window opens: no second message, but it is marked done.
  const soon = (await api('admin', 'POST', '/services', { campus_id: 2, starts_at: localAt(20) })).data;
  const aSoon = Number(db.prepare("INSERT INTO assignments (service_id, position_id, person_id, status, sent_at) VALUES (?, ?, ?, 'pending', datetime('now', '-3 days'))").run(soon.id, greeter.id, pend.p).lastInsertRowid);
  assert.equal((await api('admin', 'POST', `/services/${soon.id}/remind`)).data.reminded, 1);
  assert.equal(inbox(pend), 3);
  sendReminders(db);
  assert.equal(inbox(pend), 3);
  assert.ok(db.prepare('SELECT reminded_at FROM assignments WHERE id = ?').get(aSoon).reminded_at);
});

test('campus eligibility: shared team, per-volunteer campuses, autofill and manual overrides', async () => {
  const team = (await api('admin', 'POST', '/teams', { name: 'Shared Hosts', campus_id: null, positions: ['Host'] })).data;
  const host = (await api('admin', 'GET', `/teams/${team.id}`)).data.positions[0];
  const mk = async (name, campus_id) => {
    const p = (await api('admin', 'POST', '/people', { first_name: name, last_name: 'Eligible', ...(campus_id ? { campus_id } : {}) })).data;
    await api('admin', 'PUT', `/teams/${team.id}/members/${p.id}`, { position_ids: [host.id] });
    return p;
  };
  const A = await mk('Ava', 1);    // home North
  const B = await mk('Ben', 2);    // home South
  const C = await mk('Cal', 1);    // North and South by list
  const D = await mk('Dee', null); // no home campus, no list
  assert.equal((await api('admin', 'PUT', `/people/${C.id}/serving-campuses`, { campus_ids: [1, 2] })).status, 200);

  const day = nextSunday(120);
  const mkService = async (campus_id, time) => {
    const s = (await api('admin', 'POST', '/services', { campus_id, starts_at: `${day}T${time}` })).data;
    await api('admin', 'PUT', `/services/${s.id}/needs`, { needs: [{ position_id: host.id, count: 4 }] });
    return s;
  };
  const northSvc = await mkService(1, '08:00');
  const southSvc = await mkService(2, '13:00');
  const candList = async (svc) => (await api('admin', 'GET', `/services/${svc.id}/candidates?position_id=${host.id}`)).data;
  const cands = async (svc) => Object.fromEntries((await candList(svc)).map((c) => [c.id, c]));

  // Candidates: eligibility and the reason, ineligible people last.
  const n = await cands(northSvc);
  assert.equal(n[A.id].eligible, true);
  assert.equal(n[B.id].eligible, false);
  assert.equal(n[B.id].eligibility_reason, 'Serves at South only');
  assert.equal(n[C.id].eligible, true);
  assert.equal(n[D.id].eligible, true);
  assert.equal(n[D.id].eligibility_reason, 'Campus not set');
  const order = await candList(northSvc);
  assert.equal(order[order.length - 1].id, B.id);
  const s = await cands(southSvc);
  assert.equal(s[A.id].eligible, false);
  assert.equal(s[A.id].eligibility_reason, 'Serves at North only');
  assert.ok(s[B.id].eligible && s[C.id].eligible && s[D.id].eligible);

  // Autofill never assigns an ineligible person, even with spots left over.
  const fillN = await api('admin', 'POST', `/services/${northSvc.id}/autofill`, { team_id: team.id });
  assert.deepEqual(fillN.data.added.map((x) => x.person.split(' ')[0]).sort(), ['Ava', 'Cal', 'Dee']);
  const fillS = await api('admin', 'POST', '/schedule/autofill', { service_ids: [southSvc.id], team_id: team.id });
  assert.deepEqual(fillS.data.added.map((x) => x.person.split(' ')[0]).sort(), ['Ben', 'Cal', 'Dee']);

  // Manual: refused for another campus unless the override is explicit.
  const north2 = await mkService(1, '18:00');
  const refused = await api('admin', 'POST', `/services/${north2.id}/assignments`, { position_id: host.id, person_id: B.id });
  assert.equal(refused.status, 409);
  assert.equal(refused.data.error, 'Serves at South only');
  assert.equal((await api('admin', 'POST', `/services/${north2.id}/assignments`, { position_id: host.id, person_id: B.id, force: true })).status, 409);
  assert.equal((await api('admin', 'POST', `/services/${north2.id}/assignments`, { position_id: host.id, person_id: B.id, allow_other_campus: true })).status, 201);
  assert.equal((await api('admin', 'POST', `/services/${north2.id}/assignments`, { position_id: host.id, person_id: A.id })).status, 201);

  // The person record carries the list; an empty list falls back to the home campus.
  assert.deepEqual((await api('admin', 'GET', `/people/${C.id}`)).data.serving_campuses, [1, 2]);
  assert.deepEqual((await api('admin', 'GET', `/people/${A.id}`)).data.serving_campuses, []);
  assert.equal((await api('admin', 'PUT', `/people/${C.id}/serving-campuses`, { campus_ids: [] })).status, 200);
  assert.equal((await cands(southSvc))[C.id].eligible, false);
  assert.equal((await cands(northSvc))[C.id].eligible, true);
});

test('campus eligibility: who can set serving campuses', async () => {
  const p = (await api('admin', 'POST', '/people', { first_name: 'Pat', last_name: 'Serves', campus_id: 1 })).data;
  const leaderId = db.prepare("INSERT INTO users (email, role) VALUES ('lead-elig@mb.org', 'leader')").run().lastInsertRowid;
  startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies.lead = v.split(';')[0]; } }, leaderId);
  const url = `/people/${p.id}/serving-campuses`;

  assert.equal((await api('vol', 'PUT', url, { campus_ids: [1] })).status, 403);
  assert.equal((await api('lead', 'PUT', url, { campus_ids: [1] })).status, 403);
  // North-only staff can add North but not South.
  assert.equal((await api('north', 'PUT', url, { campus_ids: [1, 2] })).status, 403);
  assert.equal((await api('north', 'PUT', url, { campus_ids: [1] })).status, 200);
  assert.equal((await api('admin', 'PUT', url, { campus_ids: [1, 2] })).status, 200);
  // South was set by an admin: North staff can't remove it, and keep it when saving other changes.
  assert.equal((await api('north', 'PUT', url, { campus_ids: [1] })).status, 403);
  assert.equal((await api('north', 'PUT', url, { campus_ids: [1, 2] })).status, 200);
  assert.equal((await api('admin', 'PUT', url, { campus_ids: [9999] })).status, 400);
  assert.equal((await api('admin', 'PUT', url, {})).status, 400);
  assert.deepEqual((await api('admin', 'GET', `/people/${p.id}`)).data.serving_campuses, [1, 2]);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'person.serving_campuses'").get());
});

test('offline mode (restore drills): outgoing calls refused, this machine still reachable', async () => {
  const { enableOffline } = await import('../server/offline.js');
  const restore = enableOffline();
  try {
    await assert.rejects(fetch('https://fcm.googleapis.com/fcm/send/abc', { method: 'POST' }), /Offline mode: not contacting fcm\.googleapis\.com/);
    await assert.rejects(fetch(new URL('https://www.googleapis.com/drive/v3/files')), /Offline mode/);
    await assert.rejects(fetch(new Request('https://api.stripe.com/v1/charges')), /Offline mode/);
    assert.equal((await fetch(`${base}/api/me`)).status, 401, 'the local hub still answers');
    assert.equal(enableOffline(), restore, 'turning it on twice is harmless');
    // A local address that redirects elsewhere is refused too.
    const hop = http.createServer((_q, r) => { r.writeHead(302, { location: 'https://example.com/' }); r.end(); }).listen(0);
    await new Promise((r) => hop.once('listening', r));
    try { await assert.rejects(fetch(`http://127.0.0.1:${hop.address().port}/`)); } finally { hop.close(); }
  } finally { restore(); }
  assert.equal(fetch.offline, undefined);

  // Email stays in the outbox in offline mode even if SMTP settings are present; no connection is made.
  const { isOffline, listenHost } = await import('../server/offline.js');
  const { sendMail } = await import('../server/mail.js');
  const net = await import('node:net');
  let connections = 0;
  const smtp = net.createServer((c) => { connections++; c.destroy(); }).listen(0, '127.0.0.1');
  await new Promise((r) => smtp.once('listening', r));
  const keep = { ...process.env };
  try {
    Object.assign(process.env, { MB_OFFLINE: '1', MB_SMTP_USER: 'x@example.com', MB_SMTP_PASS: 'not-real', MB_SMTP_HOST: '127.0.0.1', MB_SMTP_PORT: String(smtp.address().port) });
    const n = outbox.length;
    await sendMail({ to: 'someone@example.com', subject: 'Offline test', text: 'hi' });
    assert.equal(outbox.length, n + 1);
    assert.equal(connections, 0);
    assert.equal(listenHost(), '127.0.0.1', 'only this computer can connect');
    for (const v of ['true', 'yes', 'on', 'TRUE']) { process.env.MB_OFFLINE = v; assert.equal(isOffline(), true, v); }
    for (const v of ['', '0', 'false', 'no']) { process.env.MB_OFFLINE = v; assert.equal(isOffline(), false, `"${v}"`); }
    assert.equal(listenHost(), undefined);
  } finally {
    smtp.close();
    for (const k of ['MB_OFFLINE', 'MB_SMTP_USER', 'MB_SMTP_PASS', 'MB_SMTP_HOST', 'MB_SMTP_PORT']) { if (keep[k] === undefined) delete process.env[k]; else process.env[k] = keep[k]; }
  }
});

test('production checks: admins only; test sign-in, proxy setting and duplicates are flagged without secrets', async () => {
  assert.equal((await api('north', 'GET', '/admin/production-checks')).status, 403);
  const r = await api('admin', 'GET', '/admin/production-checks');
  assert.equal(r.status, 200);
  assert.ok(r.data.checks.every((c) => ['ok', 'warn', 'bad', 'info'].includes(c.status) && c.label && c.detail));
  const { productionChecks } = await import('../server/routes/checks.js');
  const byId = (env) => Object.fromEntries(productionChecks(db, env).checks.map((c) => [c.id, c]));
  const hosted = byId({ RENDER: 'true', MB_DEV_LOGIN: '1', MB_TRUST_PROXY: 'true', MB_SMTP_PASS: 'super-secret-value' });
  assert.equal(hosted.dev_login.status, 'bad');
  assert.equal(hosted.trust_proxy.status, 'bad');
  assert.match(hosted.trust_proxy.detail, /number of proxy hops/);
  const good = byId({ RENDER: 'true', MB_TRUST_PROXY: '1' });
  assert.equal(good.dev_login.status, 'ok');
  assert.equal(good.trust_proxy.status, 'ok');
  assert.equal(byId({ RENDER: 'true', MB_TRUST_PROXY: '2' }).trust_proxy.status, 'ok', 'Render: Cloudflare edge + load balancer');
  assert.equal(byId({ RENDER: 'true', MB_TRUST_PROXY: '3' }).trust_proxy.status, 'bad');
  assert.ok(!JSON.stringify(productionChecks(db, { RENDER: 'true', MB_SMTP_PASS: 'super-secret-value' })).includes('super-secret-value'), 'never shows a secret');
  assert.equal(byId({}).trust_proxy.status, 'info', 'not hosted: information only');
});

test('Fill open spots works on one team at a time: needs a team, needs permission, touches only that team', async () => {
  const mkTeam = async (name, position, first) => {
    const team = (await api('admin', 'POST', '/teams', { name, positions: [position] })).data;
    const pos = (await api('admin', 'GET', `/teams/${team.id}`)).data.positions[0];
    const p = (await api('admin', 'POST', '/people', { first_name: first, last_name: 'Onefill', campus_id: 1 })).data;
    await api('admin', 'PUT', `/teams/${team.id}/members/${p.id}`, { position_ids: [pos.id] });
    return { team, pos };
  };
  const A = await mkTeam('Fill Alpha', 'Alpha spot', 'Alma');
  const B = await mkTeam('Fill Beta', 'Beta spot', 'Bert');
  const svc = (await api('admin', 'POST', '/services', { campus_id: 1, starts_at: `${nextSunday(200)}T08:00` })).data;
  await api('admin', 'PUT', `/services/${svc.id}/needs`, { needs: [{ position_id: A.pos.id, count: 1 }, { position_id: B.pos.id, count: 1 }] });

  // No team (or a made-up one): a kind 400, and nothing is filled.
  const none = await api('admin', 'POST', `/services/${svc.id}/autofill`);
  assert.equal(none.status, 400);
  assert.match(none.data.error, /Choose one team to fill/);
  assert.equal((await api('admin', 'POST', `/services/${svc.id}/autofill`, { team_id: 999999 })).status, 404);
  const none2 = await api('admin', 'POST', '/schedule/autofill', { service_ids: [svc.id] });
  assert.equal(none2.status, 400);
  assert.match(none2.data.error, /Choose one team to fill/);

  // A person who can't schedule the team gets 403 on both routes.
  assert.equal((await api('admin', 'PATCH', '/settings', { schedule_role: 'admin' })).status, 200);
  try {
    assert.equal((await api('north', 'POST', `/services/${svc.id}/autofill`, { team_id: A.team.id })).status, 403);
    assert.equal((await api('north', 'POST', '/schedule/autofill', { service_ids: [svc.id], team_id: A.team.id })).status, 403);
  } finally {
    assert.equal((await api('admin', 'PATCH', '/settings', { schedule_role: 'team_leaders' })).status, 200);
  }

  // Filling one team adds only that team's people.
  const one = await api('admin', 'POST', `/services/${svc.id}/autofill`, { team_id: A.team.id });
  assert.equal(one.status, 200);
  assert.deepEqual(one.data.added.map((a) => a.position), ['Alpha spot']);
  let detail = (await api('admin', 'GET', `/services/${svc.id}`)).data;
  assert.equal(detail.positions.find((p) => p.id === B.pos.id).assignments.length, 0);
  const two = await api('admin', 'POST', '/schedule/autofill', { service_ids: [svc.id], team_id: B.team.id });
  assert.deepEqual(two.data.added.map((a) => a.position), ['Beta spot']);
  // New assignments are drafts: nobody has been told yet.
  for (const a of [...one.data.added, ...two.data.added]) {
    assert.equal(db.prepare('SELECT sent_at FROM assignments WHERE id = ?').get(a.id).sent_at, null);
  }

  // A leader of team A (and only A) may fill A, and only A gets filled.
  const lead = (await api('admin', 'POST', '/people', { first_name: 'Lena', last_name: 'Leadfill', campus_id: 1 })).data;
  await api('admin', 'PUT', `/teams/${A.team.id}/members/${lead.id}`, { position_ids: [A.pos.id], is_leader: true });
  const leadUser = db.prepare("INSERT INTO users (email, role, person_id) VALUES ('leadfill@mb.org', 'leader', ?)").run(lead.id).lastInsertRowid;
  startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies.leadfill = v.split(';')[0]; } }, leadUser);
  const newSvc = async (daysOut, campus = 1) => {
    const x = (await api('admin', 'POST', '/services', { campus_id: campus, starts_at: `${nextSunday(daysOut)}T08:00` })).data;
    await api('admin', 'PUT', `/services/${x.id}/needs`, { needs: [{ position_id: A.pos.id, count: 1 }, { position_id: B.pos.id, count: 1 }] });
    return x;
  };
  const filled = (id) => db.prepare('SELECT ps.name FROM assignments a JOIN positions ps ON ps.id = a.position_id WHERE a.service_id = ? ORDER BY ps.name').all(id).map((r) => r.name);
  const s2 = await newSvc(300);
  assert.equal((await api('leadfill', 'POST', `/services/${s2.id}/autofill`, { team_id: B.team.id })).status, 403, 'not their team');
  assert.equal((await api('leadfill', 'POST', '/schedule/autofill', { service_ids: [s2.id], team_id: B.team.id })).status, 403);
  assert.deepEqual(filled(s2.id), []);
  const mine = await api('leadfill', 'POST', `/services/${s2.id}/autofill`, { team_id: A.team.id });
  assert.equal(mine.status, 200);
  assert.ok(mine.data.added.length >= 1 && mine.data.added.every((a) => a.position === 'Alpha spot'));
  assert.deepEqual(filled(s2.id), ['Alpha spot'], 'only team A is filled');

  // A locked service: staff get a kind 400, an admin may still fill it.
  const s3 = await newSvc(310);
  assert.equal((await api('admin', 'PATCH', `/services/${s3.id}`, { locked: true })).status, 200);
  const locked = await api('north', 'POST', `/services/${s3.id}/autofill`, { team_id: A.team.id });
  assert.equal(locked.status, 400);
  assert.match(locked.data.error, /locked/);
  assert.deepEqual(filled(s3.id), []);
  const byAdmin = await api('admin', 'POST', `/services/${s3.id}/autofill`, { team_id: A.team.id });
  assert.equal(byAdmin.status, 200);
  assert.deepEqual(byAdmin.data.added.map((a) => a.position), ['Alpha spot']);

  // Staff limited to North can't fill a South service, on either route.
  const south = await newSvc(320, 2);
  assert.equal((await api('north', 'POST', `/services/${south.id}/autofill`, { team_id: A.team.id })).status, 403);
  assert.equal((await api('north', 'POST', '/schedule/autofill', { service_ids: [south.id], team_id: A.team.id })).status, 403);
  assert.deepEqual(filled(south.id), []);

  // A mixed list (one locked) fills only the unlocked service for staff.
  const open = await newSvc(330), shut = await newSvc(340);
  assert.equal((await api('admin', 'PATCH', `/services/${shut.id}`, { locked: true })).status, 200);
  const mixed = await api('north', 'POST', '/schedule/autofill', { service_ids: [open.id, shut.id], team_id: A.team.id });
  assert.equal(mixed.status, 200);
  assert.ok(mixed.data.added.length >= 1 && mixed.data.added.every((a) => a.service_id === open.id));
  assert.deepEqual(filled(shut.id), [], 'locked service untouched');
  assert.deepEqual(filled(open.id), ['Alpha spot']);
  assert.ok([...mine.data.added, ...mixed.data.added].every((a) => db.prepare('SELECT sent_at FROM assignments WHERE id = ?').get(a.id).sent_at === null));
});

test('member app service times skip a series that has not started and repeat nothing', async () => {
  const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
  const camp = Number(db.prepare("INSERT INTO campuses (name, short_name) VALUES ('Times Campus', 'TC')").run().lastInsertRowid);
  const add = (name, dow, time, starts) => db.prepare('INSERT INTO service_types (campus_id, name, day_of_week, start_time, starts_on) VALUES (?, ?, ?, ?, ?)').run(camp, name, dow, time, starts);
  add('Now A', 0, '09:00', day(-7)); add('Now B', 0, '09:00', day(-14)); add('Later', 3, '19:30', day(30));
  const mine = (await api(null, 'GET', '/app/config')).data.times.filter((t) => t.campus_id === camp);
  assert.deepEqual(mine.map((t) => `${t.day_of_week} ${t.start_time}`), ['0 09:00']);
});
