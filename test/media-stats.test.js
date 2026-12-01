// Media stats: the Hub counts video plays itself, anonymously. Counting (what counts, what is quietly
// ignored, the per-address limit), what is and isn't stored, who may read the numbers, the 7/30/90-day
// totals on a fixed clock (Wed 18 Mar 2026, 10:00 in Chicago), and Home's Online card.
// No test here depends on today's date.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { openDb, setSetting, SCHEMA_VERSION } from '../server/db.js';
import { createApp } from '../server/index.js';
import { startSession } from '../server/auth.js';
import { viewStats, addDays } from '../server/media-views.js';
import { glanceModel } from '../public/js/glance-model.js';

const NOW = new Date('2026-03-18T15:00:00Z');
const TODAY = '2026-03-18';
let server, base, db;
const cookies = {};
const ids = {}; // a published video, another, a hidden one, and one Mux is still making

const send = (role, method, url, body, raw) => fetch(`${base}/api${url}`, {
  method, headers: { 'content-type': 'application/json', ...(raw === 'nohdr' ? {} : { 'x-mb': '1' }), ...(role ? { cookie: cookies[role] } : {}) },
  body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
});
const view = (body, role) => send(role, 'POST', '/media/views', body);
const plain = (list) => list.map((r) => ({ ...r }));
const rows = () => plain(db.prepare('SELECT media_id, day, source, live, count FROM media_views ORDER BY media_id, day, source, live').all());
const total = () => db.prepare('SELECT COALESCE(SUM(count), 0) n FROM media_views').get().n;

before(async () => {
  db = openDb(':memory:');
  server = createApp({ db, uploadDir: fs.mkdtempSync(path.join(os.tmpdir(), 'mb-ms-')), now: () => NOW }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  db.exec("INSERT INTO campuses (id, name, short_name, timezone) VALUES (1, 'North', 'North', 'America/Chicago'), (2, 'South', 'South', 'America/Chicago')");
  for (const [key, role, campuses] of [['admin', 'admin', null], ['staff', 'staff', '[2]'], ['leader', 'leader', null], ['vol', 'volunteer', null]]) {
    const pid = role === 'volunteer' ? db.prepare("INSERT INTO people (first_name, last_name, archived) VALUES (?, 'Acct', 1)").run(key).lastInsertRowid : null; // linked: an unlinked volunteer sees only public things
    const id = db.prepare('INSERT INTO users (email, role, campus_ids, person_id) VALUES (?, ?, ?, ?)').run(`${key}@mb.org`, role, campuses, pid).lastInsertRowid;
    startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies[key] = v.split(';')[0]; } }, id);
  }
  const m = (video, title, day, status = 'published', extra = '') => Number(db.prepare(`INSERT INTO media (video_id, title, yt_title, status, day, recorded_at, campus_id${extra ? ', source, playback_id' : ''}) VALUES (?, ?, ?, ?, ?, ?, 1${extra ? ', ?, NULL' : ''})`)
    .run(video, title, title, status, day, `${day}T16:00:00Z`, ...(extra ? ['mux'] : [])).lastInsertRowid);
  ids.a = m('vidA', 'Standing Firm', '2026-03-08');
  ids.b = m('vidB', 'Good Soil', '2026-03-01');
  ids.hidden = m('vidH', 'Hidden one', '2026-03-01', 'hidden');
  ids.making = m('muxM', 'Still processing', '2026-03-15', 'published', 'mux'); // a Mux video with no playback id yet
});
after(() => server.close());

test('the migration is last, adds the table, and records the day counting began', () => {
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION);
  assert.deepEqual(db.prepare('PRAGMA table_info(media_views)').all().map((c) => c.name), ['media_id', 'day', 'source', 'live', 'count']);
  assert.match(JSON.parse(db.prepare("SELECT value FROM settings WHERE key = 'media_views_since'").get().value), /^\d{4}-\d{2}-\d{2}$/);
});

test('a play is counted once per request, per video, day, place and live-or-recorded', async () => {
  assert.equal((await view({ id: ids.a, source: 'app' })).status, 204);
  assert.equal((await view({ id: ids.a, source: 'app' })).status, 204);
  assert.equal((await view({ id: ids.a, source: 'website' })).status, 204);
  assert.equal((await view({ id: ids.b, source: 'website' }, 'admin')).status, 204);
  assert.deepEqual(rows(), [
    { media_id: ids.a, day: TODAY, source: 'app', live: 0, count: 2 },
    { media_id: ids.a, day: TODAY, source: 'website', live: 0, count: 1 },
    { media_id: ids.b, day: TODAY, source: 'website', live: 0, count: 1 },
  ]);
});

test('unknown, hidden and not-yet-playable videos are ignored, with the same answer', async () => {
  const before = total();
  for (const body of [{ id: 99999, source: 'app' }, { id: ids.hidden, source: 'app' }, { id: ids.making, source: 'app' }]) {
    assert.equal((await view(body)).status, 204);
  }
  assert.equal(total(), before);
});

test('bad bodies are ignored: unknown places, extra fields, wrong types, no body', async () => {
  const before = total();
  const bad = [
    { id: ids.a, source: 'tv' }, { id: ids.a, source: 'hub' },  { id: ids.a, source: 'APP' }, { id: ids.a }, { id: ids.a, source: ['app'] },
    { id: String(ids.a), source: 'app' }, { id: 1.5, source: 'app' }, { id: -1, source: 'app' }, { id: ids.a, source: 'app', person_id: 3 },
    { id: ids.a, source: 'app', live: 'yes' }, { source: 'app' }, [],
    { source: 'app', live: true, id: ids.a }, // a live view names no video
  ];
  for (const body of bad) assert.equal((await view(body)).status, 204, JSON.stringify(body));
  // Text that isn't a JSON object is the parser's own refusal (400): nothing is read or counted.
  for (const text of ['{not json', '"nope"', '7', 'null']) assert.ok([204, 400].includes((await send(null, 'POST', '/media/views', text, 'x')).status), text);
  assert.equal(total(), before);
});

test('it needs the app header, like every other change', async () => {
  const before = total();
  assert.equal((await send(null, 'POST', '/media/views', { id: ids.a, source: 'app' }, 'nohdr')).status, 403);
  assert.equal(total(), before);
});

test('a body over 1 KB is refused before anything is read', async () => {
  const before = total();
  const r = await send(null, 'POST', '/media/views', { id: ids.a, source: 'app', pad: 'x'.repeat(2000) });
  assert.equal(r.status, 413);
  assert.equal(total(), before);
});

test('live views count only while a public stream is on, and are kept apart from recorded ones', async () => {
  const before = total();
  assert.equal((await view({ source: 'app', live: true })).status, 204);
  assert.equal(total(), before, 'nothing is live: nothing counted');
  setSetting(db, 'media_live', { source: 'youtube', video_id: 'liveX', title: 'Sunday live', public: false });
  await view({ source: 'app', live: true });
  assert.equal(total(), before, 'a stream that is not shown to the public is not counted');
  setSetting(db, 'media_live', { source: 'youtube', video_id: 'liveX', title: 'Sunday live', public: true });
  await view({ source: 'app', live: true });
  await view({ source: 'app', live: true, id: ids.a }); // names a video as well: not a valid live view
  assert.equal(total(), before + 1);
  assert.deepEqual(rows().filter((r) => r.live), [{ media_id: 0, day: TODAY, source: 'app', live: 1, count: 1 }]);
  setSetting(db, 'media_live', null);
});

test('nothing about the viewer is stored: no person, no address, no device', async () => {
  const audits = db.prepare('SELECT COUNT(*) n FROM audit_log').get().n;
  await send('admin', 'POST', '/media/views', { id: ids.a, source: 'app' }); // signed in, with their own cookie
  await fetch(`${base}/api/media/views`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-mb': '1', 'user-agent': 'SecretBrowser/9', 'x-forwarded-for': '203.0.113.9' }, body: JSON.stringify({ id: ids.a, source: 'app' }) });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM audit_log').get().n, audits, 'no audit entry');
  const cols = db.prepare('PRAGMA table_info(media_views)').all().map((c) => c.name);
  assert.deepEqual(cols, ['media_id', 'day', 'source', 'live', 'count']);
  // Search the whole database file's text for the address, the device and the account.
  const dump = JSON.stringify(db.prepare('SELECT * FROM media_views').all()) + JSON.stringify(db.prepare('SELECT * FROM audit_log').all()) + JSON.stringify(db.prepare('SELECT * FROM settings').all());
  for (const needle of ['127.0.0.1', '203.0.113.9', 'SecretBrowser', 'admin@mb.org', '::1']) assert.ok(!dump.includes(needle), `${needle} is not stored`);
});

test('an address is limited per video (20) and overall (150), still 204, and another video still counts', async () => {
  const own = openDb(':memory:');
  for (let i = 1; i <= 9; i++) own.prepare("INSERT INTO media (id, video_id, title, yt_title, status, day, recorded_at) VALUES (?, ?, 'T', 'T', 'published', '2026-01-04', '2026-01-04T16:00:00Z')").run(i, `v${i}`);
  const s = createApp({ db: own, uploadDir: fs.mkdtempSync(path.join(os.tmpdir(), 'mb-ms-rl-')), now: () => NOW }).listen(0);
  await new Promise((r) => s.once('listening', r));
  try {
    const post = (id) => fetch(`http://127.0.0.1:${s.address().port}/api/media/views`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-mb': '1' }, body: JSON.stringify({ id, source: 'app' }) });
    const n = (id) => own.prepare('SELECT COALESCE(SUM(count), 0) n FROM media_views WHERE media_id = ?').get(id).n;
    for (let i = 0; i < 25; i++) assert.equal((await post(1)).status, 204, 'always the same answer');
    assert.equal(n(1), 20, 'one video: the first 20 count');
    await post(2);
    assert.equal(n(2), 1, 'a second video from the same address still counts');
    // Overall: 20 each for videos 3 to 9 brings the total to 20 + 1 + 140 = 161 tries; only 150 get through.
    for (let id = 3; id <= 9; id++) for (let i = 0; i < 20; i++) await post(id);
    assert.equal(own.prepare('SELECT SUM(count) n FROM media_views').get().n, 150);
  } finally { s.close(); }
});

test('the 1 KB limit is only for counting views: other routes still take big bodies', async () => {
  const description = 'x'.repeat(2048);
  const r = await send('admin', 'PATCH', `/media/${ids.a}`, { description });
  assert.equal(r.status, 200);
  assert.equal(db.prepare('SELECT description FROM media WHERE id = ?').get(ids.a).description.length, 2048);
});

test('stats: 7, 30 and 90 day totals, the daily list and the split, on a fixed clock', () => {
  const d = openDb(':memory:');
  d.exec("INSERT INTO media (id, video_id, title, yt_title, status, day, recorded_at) VALUES (1, 'a', 'Alpha', 'Alpha', 'published', '2026-01-04', '2026-01-04T16:00:00Z'), (2, 'b', 'Beta', 'Beta', 'published', '2026-01-11', '2026-01-11T16:00:00Z')");
  const put = (media_id, day, source, live, count) => d.prepare('INSERT INTO media_views (media_id, day, source, live, count) VALUES (?, ?, ?, ?, ?)').run(media_id, day, source, live, count);
  put(1, '2026-03-18', 'app', 0, 5);  // today: in every window
  put(1, '2026-03-12', 'website', 0, 2); // 6 days back: the 7-day window's first day is 12 March
  put(2, '2026-03-11', 'app', 0, 4); // 7 days back: outside 7, inside 30
  put(0, '2026-03-15', 'app', 1, 3); // live
  put(2, '2026-02-17', 'website', 0, 6); // 29 days back: the 30-day window's first day
  put(2, '2026-02-16', 'app', 0, 10); // 30 days back: outside 30, inside 90
  put(1, '2025-12-19', 'app', 0, 1); // 89 days back: the 90-day window's first day
  put(1, '2025-12-18', 'app', 0, 100); // 90 days back: in no window
  assert.equal(addDays(TODAY, -6), '2026-03-12');
  const s30 = viewStats(d, TODAY, 30);
  assert.deepEqual(s30.totals, { 7: 10, 30: 20, 90: 31 });
  assert.equal(s30.views, 20);
  assert.equal(s30.live, 3);
  assert.equal(s30.recorded, 17);
  assert.deepEqual(s30.by_source, [{ source: 'app', n: 12 }, { source: 'website', n: 8 }]);
  assert.equal(s30.daily.length, 30);
  assert.equal(s30.daily[0].day, '2026-02-17');
  assert.equal(s30.daily.at(-1).day, TODAY);
  assert.equal(s30.daily.reduce((a, x) => a + x.n, 0), 20);
  assert.deepEqual(s30.top.map((t) => [t.title, t.views, t.last_day]), [['Beta', 10, '2026-03-11'], ['Alpha', 7, '2026-03-18']], 'live views are not in the video list');
  const s90 = viewStats(d, TODAY, 90);
  assert.equal(s90.views, 31);
  assert.equal(s90.daily.length, 90);
  assert.equal(viewStats(d, TODAY, 7).views, 10);
  d.close();
});

test('the church’s own day decides which day a late-evening play lands on', async () => {
  const own = openDb(':memory:');
  own.exec("INSERT INTO campuses (id, name, short_name, timezone) VALUES (1, 'N', 'N', 'America/Chicago')");
  own.exec("INSERT INTO media (id, video_id, title, yt_title, status, day, recorded_at) VALUES (1, 'a', 'Alpha', 'Alpha', 'published', '2026-01-04', '2026-01-04T16:00:00Z')");
  // 03:00 UTC on the 18th is 10 pm on the 17th in Chicago.
  const s = createApp({ db: own, uploadDir: fs.mkdtempSync(path.join(os.tmpdir(), 'mb-ms-tz-')), now: () => new Date('2026-03-18T03:00:00Z') }).listen(0);
  await new Promise((r) => s.once('listening', r));
  try {
    await fetch(`http://127.0.0.1:${s.address().port}/api/media/views`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-mb': '1' }, body: JSON.stringify({ id: 1, source: 'app' }) });
    assert.deepEqual(plain(own.prepare('SELECT day FROM media_views').all()), [{ day: '2026-03-17' }]);
  } finally { s.close(); }
});

test('the stats are for staff and up (the Media area), nobody else, and everyone is signed in', async () => {
  assert.equal((await send(null, 'GET', '/media/stats')).status, 401);
  assert.equal((await send('vol', 'GET', '/media/stats')).status, 403);
  assert.equal((await send('leader', 'GET', '/media/stats')).status, 403);
  const staff = await send('staff', 'GET', '/media/stats'); // a campus-limited staffer still sees it: Media is church-wide
  assert.equal(staff.status, 200);
  const s = await staff.json();
  assert.equal(s.today, TODAY);
  assert.equal(s.days, 30);
  assert.ok(s.views >= 4);
  assert.deepEqual(Object.keys(s).sort(), ['by_source', 'daily', 'days', 'ever', 'live', 'recorded', 'since', 'today', 'top', 'totals', 'views']);
  assert.equal((await (await send('admin', 'GET', '/media/stats?days=7')).json()).days, 7);
  assert.equal((await (await send('admin', 'GET', '/media/stats?days=5')).json()).days, 30, 'only 7, 30 or 90');
});

test('a video’s own page shows its numbers, to staff only', async () => {
  const m = await (await send('staff', 'GET', `/media/${ids.a}`)).json();
  assert.ok(m.views.total >= 3);
  assert.equal(m.views.last_day, TODAY);
  assert.equal((await send('vol', 'GET', `/media/${ids.a}`)).status, 403);
});

test('Home’s Online card: staff only, 30-day views, a daily line, and a link to the stats page', async () => {
  const g = async (role, q = '') => (await (await send(role, 'GET', `/dashboard/glance${q}`)).json()).cards.find((c) => c.key === 'online');
  const c = await g('admin');
  assert.equal(c.views_30, total(), 'every test view is on the fixed day, inside the window');
  assert.equal(c.days.length, 30);
  assert.equal(c.total, 3); // published: a, b and the one still processing
  assert.equal(await g('leader'), undefined, 'leaders have no Media page, so no card');
  assert.equal(await g('vol'), undefined);
  // Media is church-wide: a campus-limited staffer and a campus picked in the sidebar see the same numbers.
  assert.equal((await g('staff', '?campus_id=2')).views_30, c.views_30);
  const card = glanceModel(c, { me: {} });
  assert.equal(card.label, c.views_30 === 1 ? 'view' : 'views');
  assert.equal(card.chip, 'Last 30 days');
  assert.equal(card.actions[0].href, '#/media/stats');
  assert.match(card.secondary, /3 videos published/);
});

test('the card words: views first, then what was published, and a plain fallback with no views', () => {
  const ctx = { me: {} };
  const k = glanceModel({ key: 'online', total: 12, added_30: 1, needs_look: 2, views_30: 412, days: [0, 3, 0, 5, 9] }, ctx);
  assert.equal(k.big, '412');
  assert.equal(k.label, 'views');
  assert.equal(k.chart.kind, 'spark');
  assert.equal(k.secondary, '12 videos published · 2 to look at');
  assert.equal(glanceModel({ key: 'online', total: 1, needs_look: 0, views_30: 1, days: [1] }, ctx).label, 'view');
  const none = glanceModel({ key: 'online', total: 12, needs_look: 0, views_30: 0, days: [] }, ctx);
  assert.equal(none.big, '12');
  assert.equal(none.label, 'videos published');
  assert.equal(none.secondary, 'No views counted in the last 30 days.');
  assert.equal(glanceModel({ key: 'online', total: 0, needs_look: 0, views_30: 0, days: [] }, ctx), null);
});
