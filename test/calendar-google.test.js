// Calendar Phase 0: the read-only "From Google" copy. A stand-in calendar server plays Google; nothing here reaches the
// internet. Dates come from a fixed, injectable clock (createApp({ now })), never from today.
//   - fetching: good copy, 304, failures keep the old copy, an empty answer is held until an admin confirms
//   - safety: only calendar.google.com addresses, no cross-host redirects, time and size limits, GET only,
//     the test override is ignored on a live server, and the secret address appears nowhere
//   - who sees it: the permission matrix, and nothing for volunteers, waiting accounts, guests or the member app
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { openDb } from '../server/db.js';
import { createApp } from '../server/index.js';
import { startSession } from '../server/auth.js';
import { refreshSource, sourceRow } from '../server/calendar-source.js';
import { productionChecks } from '../server/routes/checks.js';

// The secret address: every part of it is a made-up marker so a leak is easy to spot.
const TOKEN = 'SECRETTOKEN-9f3a1c';
const TOKEN2 = 'PRIVATEKEY-77be20';
const ADDRESS = `https://calendar.google.com/calendar/ical/team%40example.org/private-${TOKEN}/basic.ics?x=${TOKEN2}`;
const SECRETS = [TOKEN, TOKEN2, 'team%40example.org', 'team@example.org', '/calendar/ical/'];
const golden = fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'calendar', 'google-export.ics'), 'utf8');
const EMPTY = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Google Inc//Google Calendar 70.9054//EN\r\nX-WR-TIMEZONE:America/Chicago\r\nEND:VCALENDAR\r\n';

let clock = Date.parse('2027-01-10T15:00:00Z');
const now = () => new Date(clock);
const tick = (ms = 60e3) => { clock += ms; };

// ---------------------------------------------------------------- the stand-in Google
const seen = []; // every request the stand-in got: { method, path, headers }
let mode = 'ok';
let otherHits = 0;
let standIn, other, base, otherBase;
const sockets = new Set();
function serve(srv, handler) {
  srv.on('connection', (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)); });
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${srv.address().port}`))).then((b) => { handler.base = b; return b; });
}

before(async () => {
  standIn = http.createServer((req, res) => {
    seen.push({ method: req.method, path: req.url, headers: req.headers });
    if (mode === 'slow') return; // never answers
    if (mode === '404') { res.writeHead(404).end('nope'); return; }
    if (mode === 'html') { res.writeHead(200, { 'content-type': 'text/html' }).end('<html><body>Sign in to continue</body></html>'); return; }
    if (mode === 'empty') { res.writeHead(200, { 'content-type': 'text/calendar' }).end(EMPTY); return; }
    if (mode === 'big') { res.writeHead(200, { 'content-type': 'text/calendar' }); res.write('BEGIN:VCALENDAR\r\n'); res.end('X-PADDING:' + 'a'.repeat(900_000) + '\r\nEND:VCALENDAR\r\n'); return; }
    if (mode === 'big-declared') { res.writeHead(200, { 'content-length': '900000', 'content-type': 'text/calendar' }); res.end('BEGIN:VCALENDAR'); return; }
    if (mode === 'redirect-away') { res.writeHead(302, { location: `${otherBase}/stolen` }).end(); return; }
    if (mode === 'redirect-same') {
      if (req.url.startsWith('/final')) { res.writeHead(200, { 'content-type': 'text/calendar' }).end(golden); return; }
      res.writeHead(302, { location: '/final' }).end(); return;
    }
    if (mode === 'redirect-loop') { res.writeHead(302, { location: '/again' }).end(); return; }
    if (mode === 'etag') {
      if (req.headers['if-none-match'] === '"v1"') { res.writeHead(304).end(); return; }
      res.writeHead(200, { 'content-type': 'text/calendar', etag: '"v1"' }).end(golden); return;
    }
    res.writeHead(200, { 'content-type': 'text/calendar' }).end(golden);
  });
  other = http.createServer((req, res) => { otherHits++; res.writeHead(200).end(golden); });
  base = await serve(standIn, {});
  otherBase = await serve(other, {});
  await startHub();
});

// ---------------------------------------------------------------- the Hub under test
let server, hub, db;
const cookies = {};
const logs = []; // everything the server printed while these tests ran
const real = { log: console.log, warn: console.warn, error: console.error, info: console.info };
const bodies = []; // every response body the Hub sent, for the "secret address appears nowhere" check

async function startHub() {
  for (const k of Object.keys(real)) console[k] = (...a) => { logs.push(a.map((x) => (x instanceof Error ? `${x.message} ${x.stack}` : typeof x === 'string' ? x : JSON.stringify(x))).join(' ')); };
  process.env.MB_CALENDAR_SOURCE_URL = ADDRESS;
  process.env.MB_CALENDAR_TEST_BASE = base;
  db = openDb(':memory:');
  server = createApp({ db, uploadDir: fs.mkdtempSync(path.join(os.tmpdir(), 'mb-cal-')), now, calendar: { timeoutMs: 400, maxBytes: 300_000 } }).listen(0);
  await new Promise((r) => server.once('listening', r));
  hub = `http://127.0.0.1:${server.address().port}`;
  db.exec(`INSERT INTO campuses (id, name, short_name, timezone) VALUES (1, 'North', 'North', 'America/Chicago'), (2, 'South', 'South', 'America/Chicago');`);
  const person = (n, status = 'member') => Number(db.prepare('INSERT INTO people (first_name, last_name, status, campus_id) VALUES (?, ?, ?, 1)').run(n, 'Test', status).lastInsertRowid);
  // [key, role, campus list, linked person?]
  for (const [key, role, campuses, linked] of [['admin', 'admin', null, true], ['adminN', 'admin', '[1]', true], ['staff', 'staff', null, true], ['staffN', 'staff', '[1]', true],
    ['leader', 'leader', null, true], ['vol', 'volunteer', null, true], ['waiting', 'volunteer', null, false]]) {
    const id = db.prepare('INSERT INTO users (email, role, campus_ids, person_id) VALUES (?, ?, ?, ?)').run(`${key}@mb.org`, role, campuses, linked ? person(key) : null).lastInsertRowid;
    startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies[key] = v.split(';')[0]; } }, id);
  }
}

after(async () => {
  Object.assign(console, real);
  server.close();
  for (const s of sockets) s.destroy();
  standIn.close(); other.close();
  delete process.env.MB_CALENDAR_SOURCE_URL; delete process.env.MB_CALENDAR_TEST_BASE;
});

async function api(role, method, url, body) {
  const res = await fetch(`${hub}/api${url}`, { method, headers: { 'content-type': 'application/json', 'x-mb': '1', ...(role ? { cookie: cookies[role] } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  bodies.push(text);
  let data = text;
  try { data = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, data };
}
const refresh = async (role = 'admin') => { tick(); return api(role, 'POST', '/calendar/google/refresh'); };
const list = (role, q = 'from=2027-01-01&to=2027-12-31') => api(role, 'GET', `/calendar/google?${q}`);
const titles = (r) => r.data.events.map((e) => e.title);

test('a good fetch loads the copy, and only ever sends GET to the right path', async () => {
  const before = await list('admin');
  assert.equal(before.status, 200);
  assert.equal(before.data.source.configured, true);
  assert.equal(before.data.source.last_ok_at, null);
  assert.deepEqual(before.data.events, []);

  const r = await refresh();
  assert.equal(r.status, 200);
  assert.deepEqual([r.data.ok, r.data.code, r.data.held], [true, '', false]);
  assert.equal(r.data.source.event_count, 15);
  assert.equal(r.data.source.skipped, 1, 'one event had an unknown time zone');
  // The stand-in saw one GET, for the saved address's own path and query (the secret reached only the "Google" it was meant for).
  assert.equal(seen.length, 1);
  assert.equal(seen[0].method, 'GET');
  assert.equal(seen[0].path, `/calendar/ical/team%40example.org/private-${TOKEN}/basic.ics?x=${TOKEN2}`);
  assert.equal(sourceRow(db).error_code, '');
  assert.equal(sourceRow(db).last_ok_at, new Date(clock).toISOString());
});

test('what the page gets: repeats expanded, times in the calendar’s zone, private as Busy, no cancelled events', async () => {
  const r = await list('admin');
  assert.equal(r.data.zone, 'America/Chicago');
  assert.equal(r.data.truncated, false);
  const team = r.data.events.filter((e) => e.title.startsWith('Team meeting'));
  // Second Tuesdays at 7 pm, 9 March skipped (EXDATE), 13 April replaced by the Wednesday copy.
  assert.deepEqual(team.map((e) => e.starts_at), ['2027-01-12T19:00', '2027-02-09T19:00', '2027-04-14T19:00', '2027-05-11T19:00', '2027-06-08T19:00', '2027-07-13T19:00',
    '2027-08-10T19:00', '2027-09-14T19:00', '2027-10-12T19:00', '2027-11-09T19:00', '2027-12-14T19:00']);
  assert.equal(team[0].title, 'Team meeting');
  assert.equal(team[2].title, 'Team meeting (moved to Wednesday)');
  assert.equal(team[0].repeats_words, 'Monthly on the second Tuesday');
  assert.equal(team[0].location, 'Fellowship hall, room 2');
  assert.equal(team[0].description, 'Monthly team meeting.\nBring your notes.');
  // The UTC event shows in the calendar's zone (15:00 UTC is 9:00 in Chicago); the floating one stays where it was put.
  assert.equal(r.data.events.find((e) => e.title === 'Sunday afternoon concert').starts_at, '2027-02-07T09:00');
  assert.equal(r.data.events.find((e) => e.title === 'Floating time event').starts_at, '2027-03-01T18:00');
  // All-day events: a date, and for a three-day event the last day included.
  const retreat = r.data.events.find((e) => e.title === 'Men\'s retreat');
  assert.deepEqual([retreat.all_day, retreat.starts_at, retreat.end_date], [true, '2027-06-18', '2027-06-20']);
  assert.equal(r.data.events.find((e) => e.title === 'Christmas Eve service').starts_at, '2027-12-24');
  // Private and confidential: Busy, nothing else; cancelled and unknown-zone events are not here.
  const busy = r.data.events.filter((e) => e.busy);
  assert.deepEqual(busy.map((e) => [e.title, e.location, e.description]), [['Busy', '', ''], ['Busy', '', '']]);
  const text = JSON.stringify(r.data);
  for (const hidden of ['Counseling', 'Confidential notes', 'Elder meeting', 'Cancelled thing', 'Unknown zone', 'pat@example.org']) assert.ok(!text.includes(hidden), hidden);
  // A rule outside the subset shows its first date and says to see Google.
  const odd = r.data.events.filter((e) => e.title === 'Unsupported repeat');
  assert.equal(odd.length, 1);
  assert.equal(odd[0].repeats_words, 'Repeats: see Google');
  assert.equal(odd[0].repeats_unsupported, true);
  // A narrow window gets only what falls in it; markup is data here (the page escapes it on screen).
  const jan = await list('admin', 'from=2027-01-20&to=2027-01-21');
  assert.deepEqual(titles(jan), ['Youth night ATTENDEE:mailto:evil@example.org BEGIN:VEVENT X-EVIL:1', 'A very long title that Google folds across lines because it is longer than seventy-five characters, with a tail.']);
  assert.equal(jan.data.events[1].description, '<script>alert(1)</script> and a "quote" & <b>bold</b>');
});

test('dates: the default window comes from the injected clock in the calendar’s zone, and bad windows are refused', async () => {
  let r = await api('admin', 'GET', '/calendar/google');
  assert.deepEqual([r.data.today, r.data.from, r.data.to], ['2027-01-10', '2027-01-10', '2027-03-11']);
  // 3 am UTC on the 11th is still the evening of the 10th in Chicago.
  const saved = clock;
  clock = Date.parse('2027-01-11T03:00:00Z');
  assert.equal((await api('admin', 'GET', '/calendar/google')).data.today, '2027-01-10');
  clock = saved;
  for (const q of ['from=2027-02-30&to=2027-03-01', 'from=nope', 'from=2027-03-02&to=2027-03-01', 'from=2027-01-01&to=2028-03-01']) assert.equal((await api('admin', 'GET', `/calendar/google?${q}`)).status, 400, q);
  assert.equal((await api('admin', 'GET', '/calendar/google?from=2027-01-01&to=2028-02-04')).status, 200, '400 days is allowed');
  assert.equal((await api('admin', 'GET', '/calendar/google?from=2027-01-01&to=2027-01-01')).data.events.length, 0);
});

test('who sees it: staff and up by default; leaders, volunteers, waiting accounts and guests never', async () => {
  const expected = { admin: 200, adminN: 200, staff: 200, staffN: 200, leader: 403, vol: 403, waiting: 403 };
  for (const [who, status] of Object.entries(expected)) assert.equal((await list(who)).status, status, who);
  assert.equal((await list(null)).status, 401, 'a guest has no session');
  // A campus-limited staff member sees the same events as everyone: Google events have no campus.
  assert.deepEqual((await list('staffN')).data.events, (await list('admin')).data.events);
  // The menu shows Calendar to leaders and up (the Hub's own calendar opens for them; "From Google" stays staff and up).
  const flag = async (who) => (await api(who, 'GET', '/me')).data.canCalendar;
  assert.deepEqual([await flag('admin'), await flag('staff'), await flag('leader'), await flag('vol')], [true, true, true, false]);
});

test('an admin can narrow it to admins only or widen it to leaders; volunteers and waiting accounts stay out', async () => {
  const set = (who, visible_to) => api(who, 'PATCH', '/calendar/google/settings', { visible_to });
  assert.equal((await set('staff', 'admins')).status, 403);
  assert.equal((await set('leader', 'leaders')).status, 403);
  assert.equal((await set('vol', 'leaders')).status, 403);
  assert.equal((await set('adminN', 'admins')).status, 403, 'a campus-limited admin can’t change a church-wide setting');
  assert.equal((await set(null, 'admins')).status, 401);
  assert.equal((await set('admin', 'everyone')).status, 400);
  assert.equal((await set('admin', 'admins')).status, 200);
  for (const [who, status] of Object.entries({ admin: 200, adminN: 200, staff: 403, staffN: 403, leader: 403, vol: 403, waiting: 403 })) assert.equal((await list(who)).status, status, `admins only: ${who}`);
  assert.equal((await api('staff', 'GET', '/me')).data.canCalendar, true, 'the Calendar page still opens (the Hub’s own events); only the Google part is closed');
  assert.equal((await set('admin', 'leaders')).status, 200);
  for (const [who, status] of Object.entries({ admin: 200, staff: 200, leader: 200, vol: 403, waiting: 403 })) assert.equal((await list(who)).status, status, `leaders and up: ${who}`);
  assert.equal((await list(null)).status, 401);
  // Only an admin is told the setting itself.
  assert.equal((await list('admin')).data.source.visible_to, 'leaders');
  assert.equal((await list('leader')).data.source.visible_to, undefined);
  assert.equal((await list('leader')).data.can.refresh, false);
  assert.equal((await set('admin', 'staff')).status, 200); // back to the default
  // The name can be changed (and not blanked); the change is audited without the name.
  assert.equal((await api('admin', 'PATCH', '/calendar/google/settings', { name: '  MBC calendar  ' })).status, 200);
  assert.equal((await list('staff')).data.source.name, 'MBC calendar');
  assert.equal((await api('admin', 'PATCH', '/calendar/google/settings', { name: '   ' })).status, 400);
  const audits = db.prepare("SELECT detail FROM audit_log WHERE action = 'calendar.google.settings' ORDER BY id").all().map((a) => a.detail);
  assert.ok(audits.includes('visible_to=admins') && audits.includes('name'));
  assert.ok(!audits.some((d) => d.includes('MBC calendar')));
  // A request without the app header is refused like everywhere else.
  const bare = await fetch(`${hub}/api/calendar/google/settings`, { method: 'PATCH', headers: { cookie: cookies.admin, 'content-type': 'application/json' }, body: '{"visible_to":"admins"}' });
  assert.equal(bare.status, 403);
});

test('Refresh now and Confirm: admins only (confirm is for church-wide admins)', async () => {
  for (const who of ['staff', 'staffN', 'leader', 'vol', 'waiting']) assert.equal((await api(who, 'POST', '/calendar/google/refresh')).status, 403, who);
  assert.equal((await api(null, 'POST', '/calendar/google/refresh')).status, 401);
  for (const who of ['staff', 'leader', 'vol', 'adminN']) assert.equal((await api(who, 'POST', '/calendar/google/confirm-empty')).status, who === 'adminN' ? 403 : 403, who);
  // Pressing it twice in a row does one fetch.
  tick();
  const before = seen.length;
  assert.equal((await api('admin', 'POST', '/calendar/google/refresh')).data.recent, undefined);
  const again = await api('admin', 'POST', '/calendar/google/refresh');
  assert.equal(again.data.recent, true);
  assert.equal(seen.length, before + 1);
  assert.equal((await api('adminN', 'POST', '/calendar/google/refresh')).status, 200, 'a campus-limited admin may refresh (it changes nothing about who sees what)');
  assert.equal((await api('admin', 'POST', '/calendar/google/confirm-empty')).status, 400, 'nothing is waiting to be confirmed');
});

test('the member app, public events and search never carry Google events', async () => {
  for (const who of ['admin', 'staff', null]) {
    for (const url of ['/events', '/app/config', '/public/events']) {
      const r = await api(who, 'GET', url);
      assert.ok(!JSON.stringify(r.data).includes('Team meeting'), `${who} ${url}`);
    }
  }
  for (const q of ['team', 'meeting', 'christmas', 'retreat']) {
    const s = await api('admin', 'GET', `/search?q=${q}`);
    assert.equal(s.status, 200);
    assert.ok(!JSON.stringify(s.data.groups).match(/Team meeting|Christmas Eve|retreat/i), `search for ${q}`);
  }
  // Waiting accounts and volunteers can't reach the calendar routes at all, whatever they ask for.
  for (const who of ['waiting', 'vol']) for (const [m, u] of [['GET', '/calendar/google'], ['POST', '/calendar/google/refresh'], ['POST', '/calendar/google/confirm-empty'], ['PATCH', '/calendar/google/settings']]) {
    assert.equal((await api(who, m, u, m === 'PATCH' ? { visible_to: 'leaders' } : undefined)).status, 403, `${who} ${m} ${u}`);
  }
});

// ---------------------------------------------------------------- failures keep the old copy
const stillThere = async (note) => {
  const r = await list('admin');
  assert.equal(r.data.source.event_count, 15, note);
  assert.ok(r.data.events.some((e) => e.title === 'Team meeting'), note);
  return r;
};

test('a failed fetch keeps the last good copy and says why in plain words', async () => {
  const good = sourceRow(db).last_ok_at;
  const cases = [['404', 'http_404', 'Google didn’t answer'], ['html', 'parse_failed', 'Google sent something that isn’t a calendar'], ['big', 'too_big', 'Google’s calendar file was bigger than the Hub can read'],
    ['big-declared', 'too_big', null], ['redirect-loop', 'redirect_refused', null]];
  for (const [m, code, words] of cases) {
    mode = m;
    const r = await refresh();
    assert.equal(r.data.ok, false, m);
    assert.equal(r.data.code, code, m);
    if (words) assert.equal(r.data.error, words);
    const page = await stillThere(m);
    assert.equal(page.data.source.error_code, code);
    assert.equal(sourceRow(db).last_ok_at, good, 'the last good time does not move');
  }
  // The stand-in's own port was never left for a "redirect" to another host; see the cross-host test below.
  mode = 'ok';
  const r = await refresh();
  assert.equal(r.data.ok, true);
  assert.equal(sourceRow(db).error_code, '', 'a good fetch clears the error');
});

test('a Google that never answers times out; a closed door is a network error; both keep the copy', async () => {
  mode = 'slow';
  let r = await refresh();
  assert.equal(r.data.code, 'timeout');
  await stillThere('timeout');
  // Close the stand-in's door for a moment: nothing listening on that port.
  const probe = http.createServer().listen(0, '127.0.0.1');
  await new Promise((res) => probe.once('listening', res));
  const closed = `http://127.0.0.1:${probe.address().port}`;
  await new Promise((res) => probe.close(res));
  const out = await refreshSource(db, { now, env: { MB_CALENDAR_SOURCE_URL: ADDRESS, MB_CALENDAR_TEST_BASE: closed }, timeoutMs: 2000 });
  assert.equal(out.code, 'network');
  await stillThere('network');
  mode = 'ok';
  for (const s of sockets) if (s !== undefined) { /* idle sockets are fine */ }
});

test('a redirect to another host is refused and never followed; one within the host is', async () => {
  mode = 'redirect-away';
  otherHits = 0;
  const r = await refresh();
  assert.equal(r.data.code, 'redirect_refused');
  assert.equal(otherHits, 0, 'the other host was never contacted');
  await stillThere('redirect');
  mode = 'redirect-same';
  const ok = await refresh();
  assert.equal(ok.data.ok, true);
  assert.ok(seen.some((s) => s.path.startsWith('/final')), 'the same-host redirect was followed');
  mode = 'ok';
  await refresh();
});

test('304 Not Modified keeps the copy and counts as a good check', async () => {
  mode = 'etag';
  await refresh(); // 200 with an ETag
  const copy = (await list('admin')).data.events;
  const lastOk = sourceRow(db).last_ok_at;
  tick(20 * 60e3);
  const r = await refresh(); // sends If-None-Match, gets 304
  assert.equal(r.data.ok, true);
  assert.equal(seen.at(-1).headers['if-none-match'], '"v1"');
  assert.equal(seen.at(-1).method, 'GET');
  assert.deepEqual((await list('admin')).data.events, copy);
  assert.ok(sourceRow(db).last_ok_at > lastOk, 'the check counts as fresh');
  mode = 'ok';
});

// ---------------------------------------------------------------- an empty answer is held
test('a sudden empty answer is held until an admin confirms; a real answer clears the hold by itself', async () => {
  mode = 'empty';
  let r = await refresh();
  assert.deepEqual([r.data.ok, r.data.code, r.data.held], [false, 'held_empty', true]);
  await stillThere('held');
  let page = await list('staff');
  assert.equal(page.data.source.held, true);
  assert.equal(page.data.source.error, 'Google sent an empty calendar, so the Hub kept the last copy until an admin confirms');
  // Asking again while it is still empty stays held (it does not flap), and the copy stays.
  r = await refresh();
  assert.equal(r.data.held, true);
  await stillThere('held again');
  // Checks says so.
  const checks = (await api('admin', 'GET', '/admin/production-checks')).data.checks.find((c) => c.id === 'calendar_source');
  assert.equal(checks.status, 'warn');
  assert.match(checks.detail, /held_empty/);
  // Only a church-wide admin may confirm.
  for (const who of ['staff', 'leader', 'vol', 'adminN', 'waiting']) assert.equal((await api(who, 'POST', '/calendar/google/confirm-empty')).status, 403, who);
  await stillThere('after refused confirms');
  // A good answer arriving while held replaces the copy and clears the hold without anyone confirming.
  mode = 'ok';
  r = await refresh();
  assert.equal(r.data.ok, true);
  assert.equal(sourceRow(db).held_at, null);
  assert.equal((await list('admin')).data.source.held, false);

  // Now confirm properly: empty again, held, and an admin says it is real.
  mode = 'empty';
  assert.equal((await refresh()).data.held, true);
  tick();
  const c = await api('admin', 'POST', '/calendar/google/confirm-empty');
  assert.equal(c.status, 200);
  assert.deepEqual([c.data.ok, c.data.held], [true, false]);
  page = await list('admin');
  assert.deepEqual([page.data.source.event_count, page.data.events.length, page.data.source.held], [0, 0, false]);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'calendar.google.confirm_empty'").get());
  // With an empty copy already, another empty answer is simply accepted (nothing to protect).
  assert.equal((await refresh()).data.held, false);
  mode = 'ok';
  assert.equal((await refresh()).data.ok, true);
  assert.equal((await list('admin')).data.source.event_count, 15);
});

// ---------------------------------------------------------------- safety of the address
test('only https://calendar.google.com addresses are fetched', async () => {
  let calls = 0;
  const fetchFn = async () => { calls++; return new Response(golden, { status: 200 }); };
  const attempt = (url, extra = {}) => refreshSource(db, { now, fetchFn, env: { MB_CALENDAR_SOURCE_URL: url, ...extra } });
  for (const bad of ['https://evil.example/calendar/ical/x/basic.ics', 'http://calendar.google.com/calendar/ical/x/basic.ics', 'https://calendar.google.com.evil.example/calendar/ical/x/basic.ics',
    'https://evil.example/@calendar.google.com/x.ics', 'https://user:pw@calendar.google.com/calendar/ical/x/basic.ics', 'https://calendar.google.com:8443/calendar/ical/x/basic.ics',
    'https://www.google.com/calendar/ical/x/basic.ics', 'ftp://calendar.google.com/x', 'not a url', 'calendar.google.com/calendar/ical/x/basic.ics', 'file:///etc/passwd', 'javascript:alert(1)']) {
    const r = await attempt(bad);
    assert.equal(r.code, 'bad_address', bad);
  }
  assert.equal(calls, 0, 'nothing was requested for any of them');
  assert.equal(sourceRow(db).error_code, 'bad_address');
  assert.equal((await attempt('')).code, 'not_configured');
  assert.equal((await attempt('   ')).code, 'not_configured');
  assert.equal(calls, 0);
  // Upper-case host names are the same host.
  const ok = await attempt('https://CALENDAR.GOOGLE.COM/calendar/ical/x/basic.ics');
  assert.equal(ok.ok, true);
  assert.equal(calls, 1);
  // A test override can't be used to fetch from a host of the tester's choosing without also naming the saved address.
  assert.equal((await attempt('https://evil.example/x.ics', { MB_CALENDAR_TEST_BASE: base })).code, 'bad_address');
});

test('the test override is ignored on a live server (RENDER or NODE_ENV=production), like MB_DEV_LOGIN', async () => {
  const asked = [];
  const fetchFn = async (url) => { asked.push(new URL(url).href); return new Response(golden, { status: 200 }); };
  const run = (env) => refreshSource(db, { now, fetchFn, env: { MB_CALENDAR_SOURCE_URL: ADDRESS, MB_CALENDAR_TEST_BASE: base, ...env } });
  await run({});
  await run({ RENDER: 'true' });
  await run({ NODE_ENV: 'production' });
  await run({ RENDER: '1', NODE_ENV: 'production' });
  assert.equal(asked[0], `${base}/calendar/ical/team%40example.org/private-${TOKEN}/basic.ics?x=${TOKEN2}`, 'on a laptop the stand-in is used, with the same path');
  for (const live of asked.slice(1)) assert.equal(live, ADDRESS, 'on a live server the override is ignored and Google’s own address is used');
  // Settings → Checks warns about a leftover override on a live server, without printing either address.
  const row = productionChecks(db, { RENDER: '1', MB_CALENDAR_SOURCE_URL: ADDRESS, MB_CALENDAR_TEST_BASE: base }, { now }).checks.find((c) => c.id === 'calendar_source');
  assert.equal(row.status, 'warn');
  assert.match(row.detail, /MB_CALENDAR_TEST_BASE is set but ignored/);
  for (const s of [...SECRETS, base, 'calendar.google.com']) assert.ok(!row.detail.includes(s), `Checks row doesn't hold ${s}`);
  // NODE_ENV=production alone (no RENDER) is just as live.
  const prod = productionChecks(db, { NODE_ENV: 'production', MB_CALENDAR_SOURCE_URL: ADDRESS, MB_CALENDAR_TEST_BASE: base }, { now }).checks.find((c) => c.id === 'calendar_source');
  assert.match(prod.detail, /MB_CALENDAR_TEST_BASE is set but ignored/);
});

test('Settings → Checks shows only set / last good fetch / last error code', async () => {
  const fixed = productionChecks(db, { MB_CALENDAR_SOURCE_URL: '' }, { now }).checks.find((c) => c.id === 'calendar_source');
  assert.equal(fixed.status, 'info');
  assert.match(fixed.detail, /Not added yet/);
  mode = '404';
  await refresh();
  let row = (await api('admin', 'GET', '/admin/production-checks')).data.checks.find((c) => c.id === 'calendar_source');
  assert.equal(row.status, 'warn');
  assert.match(row.detail, /Address set/);
  assert.match(row.detail, /Last good fetch: 2027-01-/);
  assert.match(row.detail, /Last error: http_404/);
  mode = 'ok';
  await refresh();
  row = (await api('admin', 'GET', '/admin/production-checks')).data.checks.find((c) => c.id === 'calendar_source');
  assert.equal(row.status, 'ok');
  assert.ok(!/Last error/.test(row.detail));
  // Only admins reach Checks at all.
  assert.equal((await api('staff', 'GET', '/admin/production-checks')).status, 403);
  // Over two hours with no fetch at all is a warning too (the job may have stopped).
  const old = productionChecks(db, { MB_CALENDAR_SOURCE_URL: ADDRESS }, { now: () => new Date(clock + 3 * 3600e3) }).checks.find((c) => c.id === 'calendar_source');
  assert.equal(old.status, 'warn');
});

test('offline mode (MB_OFFLINE) never contacts Google, and the copy stays', async () => {
  let calls = 0;
  process.env.MB_OFFLINE = '1';
  try {
    const r = await refreshSource(db, { now, env: { MB_CALENDAR_SOURCE_URL: ADDRESS }, fetchFn: async () => { calls++; return new Response(golden, { status: 200 }); } });
    assert.equal(r.code, 'offline');
    assert.equal(calls, 0);
  } finally { delete process.env.MB_OFFLINE; }
  await stillThere('offline');
  assert.equal((await refresh()).data.ok, true, 'back online, the next refresh clears it');
});

test('hundreds of heavy repeat rules cannot hold the server: a 2027 window answers fast', async () => {
  const ins = db.prepare("INSERT INTO calendar_source_events (source_id, uid, title, starts_at, ends_at, tzid, rrule) VALUES (1, ?, 'Heavy', '2000-01-01T09:00:00', '2000-01-01T10:00:00', 'America/Chicago', ?)");
  const saved = db.prepare('SELECT * FROM calendar_source_events').all();
  db.exec('DELETE FROM calendar_source_events');
  for (let i = 0; i < 300; i++) { ins.run(`count-${i}`, 'FREQ=DAILY;COUNT=3660'); ins.run(`never-${i}`, 'FREQ=DAILY;BYMONTH=2;BYMONTHDAY=30'); }
  const started = Date.now();
  const r = await list('admin', 'from=2027-01-01&to=2027-01-31');
  const took = Date.now() - started;
  assert.equal(r.status, 200);
  assert.ok(took < 1000, `took ${took} ms`);
  assert.equal(r.data.truncated, true, 'the work budget was hit and the page says so');
  db.exec('DELETE FROM calendar_source_events');
  const back = db.prepare("INSERT INTO calendar_source_events (id, source_id, uid, recurrence_id, title, starts_at, ends_at, all_day, tzid, location, description, rrule, exdates, status, private) VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
  for (const e of saved) back.run(e.id, e.uid, e.recurrence_id, e.title, e.starts_at, e.ends_at, e.all_day, e.tzid, e.location, e.description, e.rrule, e.exdates, e.status, e.private);
  assert.equal((await list('admin')).data.truncated, false);
});

test('the code can only read: the only HTTP method in the calendar source is GET', () => {
  const src = fs.readFileSync(path.join(import.meta.dirname, '..', 'server', 'calendar-source.js'), 'utf8');
  const methods = [...src.matchAll(/method:\s*'([A-Z]+)'/g)].map((m) => m[1]);
  assert.deepEqual(methods, ['GET']);
  assert.ok(!/\.(put|patch|delete)\(|method:\s*['"](POST|PUT|PATCH|DELETE)/i.test(src));
  for (const s of seen) assert.equal(s.method, 'GET');
});

// ---------------------------------------------------------------- the secret address appears nowhere
test('the secret address is in no response, log line, audit row, database table or error', async () => {
  // Make some more errors with the address in play, then look everywhere.
  mode = '404';
  await refresh();
  mode = 'ok';
  await refresh();
  const where = (what, text) => { for (const s of SECRETS) assert.ok(!text.includes(s), `${what} contains "${s}"`); };
  where('a response', bodies.join('\n'));
  assert.ok(bodies.length > 50, 'many responses were checked');
  where('the server output', logs.join('\n'));
  assert.ok(logs.some((l) => l.includes('Google calendar copy: refresh failed (http_404)')), 'failures are logged as a code only');
  // Every table in the database, including the audit log.
  const dump = [];
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()) dump.push(JSON.stringify(db.prepare(`SELECT * FROM "${name}"`).all()));
  where('the database', dump.join('\n'));
  assert.ok(db.prepare("SELECT COUNT(*) n FROM audit_log WHERE action LIKE 'calendar.google.%'").get().n >= 4, 'the actions were audited');
  const detail = db.prepare("SELECT group_concat(detail, '|') d FROM audit_log WHERE action LIKE 'calendar.google.%'").get().d;
  assert.match(detail, /http_404|ok/);
  // Settings and Checks, for an admin.
  for (const url of ['/settings', '/admin/production-checks', '/me', '/calendar/google']) where(url, JSON.stringify((await api('admin', 'GET', url)).data));
});
