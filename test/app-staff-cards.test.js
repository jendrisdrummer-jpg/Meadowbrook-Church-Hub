// The member app's staff cards (Last Sunday, Bible studies, Life groups) and editable Quick links.
// Staff cards: who may see them (audience "staff": staff and admins only, whatever switches an account holds), that the data
// they read is the hub's own, scoped by role and campus, and the numbers the app builds from it. Quick links: the standard
// four until edited, and what a save accepts or refuses. Dates are worked out from the clock in the test, never typed in.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { openDb, setSetting } from '../server/db.js';
import { createApp } from '../server/index.js';
import { startSession } from '../server/auth.js';
import { WIDGETS, GROUPS, AUDIENCES, DEFAULT_APP, DEFAULT_QUICK, QUICK_DESTS, ICONS, canSeeCard, whoIs, audienceOf, quickTilesOf } from '../public/js/app-widgets.js';
import { lastSunday } from '../public/js/member/staff-cards.js';

const STAFF_CARDS = ['lastsunday', 'biblestudies', 'lifegroups'];
let server, base, db, dir;
const cookies = {};
const U = {};
const run = (sql, ...a) => Number(db.prepare(sql).run(...a).lastInsertRowid);
const iso = (d) => d.toISOString().slice(0, 10);
const addDays = (day, n) => iso(new Date(new Date(`${day}T12:00:00Z`).getTime() + n * 864e5));
const sundayOf = (day) => addDays(day, -new Date(`${day}T12:00:00Z`).getUTCDay());

before(async () => {
  db = openDb(':memory:');
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-staffcards-'));
  server = createApp({ db, uploadDir: dir }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  db.exec("INSERT INTO campuses (id, name, short_name, timezone) VALUES (1, 'North', 'North', 'America/Chicago'), (2, 'South', 'South', 'America/Chicago')");
  const person = (first, campus, status = 'member') => run('INSERT INTO people (first_name, last_name, status, campus_id) VALUES (?, ?, ?, ?)', first, 'T', status, campus);
  const make = (key, role, campuses, flags = []) => {
    const pid = person(key, 1);
    const cols = ['email', 'role', 'person_id', 'campus_ids', ...flags];
    const id = run(`INSERT INTO users (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, `${key}@mb.org`, role, pid, campuses, ...flags.map(() => 1));
    U[key] = id;
    startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies[key] = v.split(';')[0]; } }, id);
  };
  make('admin', 'admin', null);
  make('nstaff', 'staff', '[1]');
  make('sstaff', 'staff', '[2]');
  make('leader', 'leader', '[1]');
  // Accounts holding the switches that open the same pages in the hub: they must not gain these cards.
  make('leaderswitches', 'leader', '[1]', ['attendance', 'studies', 'life_groups']);
  make('volswitches', 'volunteer', '[1]', ['attendance', 'studies', 'life_groups']);
  make('vol', 'volunteer', '[1]');
  // An account still waiting to be connected (an unlinked sign-in): the app treats it like a visitor.
  U.waiting = run("INSERT INTO users (email, role) VALUES ('waiting@mb.org', 'volunteer')");
  startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies.waiting = v.split(';')[0]; } }, U.waiting);

  // Last Sunday (the Sunday before this week, from the clock): North 80, South 30. The Sunday before that: North 70 only.
  const last = addDays(sundayOf(iso(new Date())), -7);
  const svc = (campus, day) => run('INSERT INTO services (campus_id, title, starts_at) VALUES (?, ?, ?)', campus, 'Sunday', `${day}T10:00`);
  const count = (service, n) => db.prepare("INSERT INTO headcounts (service_id, area, count) VALUES (?, 'main', ?)").run(service, n);
  count(svc(1, last), 80); count(svc(2, last), 30); count(svc(1, addDays(last, -7)), 70);

  // Groups: two at North (3 people between them), one at South.
  const group = (name, campus) => run('INSERT INTO groups (name, campus_id) VALUES (?, ?)', name, campus);
  const g1 = group('N1', 1); const g2 = group('N2', 1); const g3 = group('S1', 2);
  const member = (g, p) => db.prepare('INSERT INTO group_members (group_id, person_id) VALUES (?, ?)').run(g, p);
  member(g1, person('a', 1)); member(g1, person('b', 1)); member(g2, person('c', 1)); member(g3, person('d', 2));

  // The church's saved Home carries the three staff cards, a Quick links card and a Button.
  setSetting(db, 'app_config', {
    ...DEFAULT_APP,
    home: [
      ...STAFF_CARDS.map((t) => ({ id: t, type: t, size: 'F', style: 'card' })),
      { id: 'quicklinks', type: 'quicklinks', size: 'F', style: 'card' },
    ],
  });
});
after(() => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); });

async function api(who, method, url, body) {
  const res = await fetch(`${base}/api${url}`, { method, headers: { 'content-type': 'application/json', 'x-mb': '1', ...(cookies[who] ? { cookie: cookies[who] } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text() };
}
const glance = async (who) => Object.fromEntries(((await api(who, 'GET', '/dashboard/glance')).data.cards || []).map((c) => [c.key, c]));

// ---------------------------------------------------------------- staff cards: who sees them
test('the staff cards are Staff cards: in Add a card with their own tag, nothing else about them is a surprise', () => {
  assert.equal(AUDIENCES.staff, 'Staff');
  assert.ok(GROUPS.some(([id]) => id === 'staff'));
  for (const t of STAFF_CARDS) {
    const d = WIDGETS[t];
    assert.ok(d, t);
    assert.equal(d.audience, 'staff');
    assert.equal(audienceOf({ type: t, audience: 'everyone' }), 'staff', 'a saved audience can’t widen it');
    assert.equal(d.group, 'staff');
    assert.notEqual(d.add, false, 'offered in Add a card');
    assert.deepEqual(d.fields, [], 'nothing to fill in: they only read');
  }
});

test('who sees the staff cards: staff and admins only, whatever switches anyone holds', () => {
  const card = (type) => ({ id: type, type, size: 'F', style: 'card' });
  const sees = (who) => STAFF_CARDS.every((t) => canSeeCard(card(t), whoIs(who)));
  const seesAny = (who) => STAFF_CARDS.some((t) => canSeeCard(card(t), whoIs(who)));
  const sw = { attendance: true, studies: true, life_groups: true, courses: true, announce: true };
  assert.ok(sees({ role: 'staff', switches: {} }));
  assert.ok(sees({ role: 'admin', switches: {} }));
  for (const role of ['volunteer', 'leader']) {
    assert.ok(!seesAny({ role, switches: {} }), role);
    assert.ok(!seesAny({ role, switches: sw }), `${role} with every switch`);
    assert.ok(!seesAny({ role, attendance: true, studies: true, lifeGroups: true }), `${role}, as the server sees the account`);
  }
  assert.ok(!seesAny(null), 'a visitor');
  assert.ok(!seesAny({ role: 'admin', limited: true }), 'an account waiting to be connected, even with a staff role');
  assert.ok(!seesAny({ role: 'staff', limited: true, switches: {} }));
});

test('the default Home gives the staff cards to staff and admins, after the leaders’ cards, and to nobody else', () => {
  const see = (who) => DEFAULT_APP.home.filter((w) => canSeeCard(w, whoIs(who))).map((w) => w.id);
  const mine = ['quickactions', 'thisweek', 'weekservices', 'lastsunday', 'biblestudies', 'lifegroups', 'quicklinks', 'sermon', 'events', 'tasks'];
  assert.deepEqual(see({ role: 'staff', switches: {} }), mine);
  assert.deepEqual(see({ role: 'admin', switches: {} }), mine);
  const without = (list) => list.filter((id) => !STAFF_CARDS.includes(id));
  assert.deepEqual(see({ role: 'leader', switches: { studies: true, life_groups: true, attendance: true } }), without(mine));
  assert.deepEqual(see({ role: 'volunteer', switches: { studies: true, life_groups: true } }), ['thisweek', 'quicklinks', 'sermon', 'events', 'tasks']);
  assert.deepEqual(see(null), ['welcome', 'quicklinks', 'sermon', 'events', 'times']);
  assert.deepEqual(see({ role: 'admin', limited: true }), ['welcome', 'quicklinks', 'sermon', 'events', 'times']);
  assert.ok(!DEFAULT_APP.home.some((w) => w.type === 'attention'), 'Needs your attention is still off the standard Home');
});

test('Customise Home only lists or accepts the staff cards for staff and admins', async () => {
  const mine = (who) => api(who, 'PUT', '/me/app-layout', { order: STAFF_CARDS, hidden: [] });
  for (const who of ['nstaff', 'sstaff', 'admin']) assert.equal((await mine(who)).status, 200, who);
  for (const who of ['leader', 'leaderswitches', 'volswitches', 'vol']) {
    const r = await mine(who);
    assert.equal(r.status, 400, who);
    assert.match(r.data.error, /isn’t on your Home/);
  }
  assert.equal((await mine('waiting')).status, 403, 'a waiting account has no layout to customise');
  assert.equal((await mine(null)).status, 401);
  // Hiding one is each person's own choice and doesn't touch the church's layout.
  assert.equal((await api('admin', 'PUT', '/me/app-layout', { order: STAFF_CARDS, hidden: ['lifegroups'] })).status, 200);
  assert.equal((await api('nstaff', 'GET', '/app/config')).data.config.home.filter((w) => STAFF_CARDS.includes(w.type)).length, 3);
});

test('the church can add the staff cards in the App Builder; they save as they are and can’t be narrowed to everyone', async () => {
  const cfg = (await api('admin', 'GET', '/app/config')).data.config;
  cfg.home = cfg.home.map((w) => (STAFF_CARDS.includes(w.type) ? { ...w, audience: 'visitors', title: 'Ours' } : w));
  const saved = (await api('admin', 'PUT', '/app/config', cfg)).data;
  const kept = saved.home.filter((w) => STAFF_CARDS.includes(w.type));
  assert.equal(kept.length, 3);
  for (const w of kept) { assert.equal(w.audience, undefined, 'only cards meant for everyone can be narrowed'); assert.equal(w.title, undefined); assert.equal(canSeeCard(w, whoIs(null)), false); }
  assert.equal((await api('leader', 'PUT', '/app/config', cfg)).status, 403, 'only people who may edit the app save it');
});

// ---------------------------------------------------------------- staff cards: the data they read
test('Last Sunday reads Attendance: staff and admins at their campuses, leaders and up only', async () => {
  const sum = async (who) => api(who, 'GET', '/attendance/summary?weeks=4');
  const all = lastSunday((await sum('admin')).data);
  assert.deepEqual(all.campuses, [{ name: 'North', n: 80 }, { name: 'South', n: 30 }]);
  assert.equal(all.total, 110);
  assert.equal(all.week, addDays(sundayOf(iso(new Date())), -7));
  // Campus scoping: the card only ever has the campuses the account covers.
  assert.deepEqual(lastSunday((await sum('nstaff')).data), { week: all.week, total: 80, campuses: [{ name: 'North', n: 80 }] });
  assert.deepEqual(lastSunday((await sum('sstaff')).data), { week: all.week, total: 30, campuses: [{ name: 'South', n: 30 }] });
  // Below leader (even with the Attendance switch) the data isn't offered, so the card has nothing to draw.
  assert.equal((await sum('volswitches')).status, 403);
  assert.equal((await sum('vol')).status, 403);
  assert.equal((await sum('waiting')).status, 403);
  assert.equal((await sum(null)).status, 401);
});

test('Last Sunday takes the latest Sunday that has a count, and says so plainly when there is none', () => {
  const sum = {
    weeks: [{ week: '2000-01-02', total: 10 }, { week: '2000-01-09', total: 70 }, { week: '2000-01-16', total: null }],
    services: [
      { week: '2000-01-09', campus_id: 1, campus: 'North Campus', campus_short: 'North', attendance: 40 },
      { week: '2000-01-09', campus_id: 1, campus: 'North Campus', campus_short: 'North', attendance: 20 },
      { week: '2000-01-09', campus_id: 2, campus: 'South Campus', campus_short: null, attendance: 10 },
      { week: '2000-01-02', campus_id: 1, campus: 'North Campus', campus_short: 'North', attendance: 10 },
    ],
  };
  assert.deepEqual(lastSunday(sum), { week: '2000-01-09', total: 70, campuses: [{ name: 'North', n: 60 }, { name: 'South Campus', n: 10 }] }, 'two services at a campus add up; the short name is used when there is one');
  assert.deepEqual(lastSunday({ weeks: [{ week: '2000-01-02', total: null }], services: [] }), { week: null });
  assert.deepEqual(lastSunday({}), { week: null });
  assert.deepEqual(lastSunday(null), { week: null });
});

test('Bible studies and Life groups read the hub’s Home summary: staff always, and campus-limited staff only their own', async () => {
  const a = await glance('admin');
  assert.ok(a.grow?.studies?.sessions?.last_week, 'admin: Bible studies');
  assert.equal(a.groups.groups, 3);
  assert.equal(a.groups.people, 4);
  const n = await glance('nstaff');
  assert.ok(n.grow?.studies?.sessions?.last_week, 'staff: Bible studies by role');
  assert.equal(n.groups.groups, 2, 'North staff count North’s groups');
  assert.equal(n.groups.people, 3);
  const s = await glance('sstaff');
  assert.equal(s.groups.groups, 1);
  assert.equal(s.groups.people, 1);
  assert.ok(typeof a.groups.label === 'string' && a.groups.label, 'the church’s own word for groups');
});

test('the switches open nothing new: the summary gives them only what their own page already gave, and the card stays hidden anyway', async () => {
  // A Bible studies coordinator or Small groups team member (any role) gets their area’s numbers from the hub’s Home, as before…
  const l = await glance('leaderswitches');
  assert.ok(l.grow?.studies, 'Bible studies coordinator');
  assert.ok(l.groups, 'Small groups team');
  // …campus-limited to their own campus…
  assert.equal(l.groups.groups, 2);
  // …and the member app shows these three cards to staff and admins only (see above).
  const none = await glance('vol');
  assert.deepEqual(Object.keys(none), []);
  const w = await glance('waiting');
  assert.deepEqual(Object.keys(w), []);
  assert.equal((await api(null, 'GET', '/dashboard/glance')).status, 401);
});

// ---------------------------------------------------------------- Quick links
const base4 = async () => (await api('admin', 'GET', '/app/config')).data.config;
const withTiles = async (tiles) => {
  const cfg = await base4();
  cfg.home = cfg.home.map((w) => (w.type === 'quicklinks' ? { ...w, tiles } : w));
  return cfg;
};
const saveTiles = async (tiles) => api('admin', 'PUT', '/app/config', await withTiles(tiles));
const web = (over = {}) => ({ label: 'Our blog', url: 'https://example.org/blog', icon: 'book', ...over });

test('Quick links starts as the standard four, and nothing changes for a church that never edits it', async () => {
  assert.deepEqual(DEFAULT_QUICK, [{ dest: 'give' }, { dest: 'events' }, { dest: 'watch' }, { dest: 'connect' }]);
  const card = DEFAULT_APP.home.find((w) => w.type === 'quicklinks');
  assert.equal(card.tiles, undefined, 'the standard Home stores no tiles');
  assert.deepEqual(quickTilesOf(card), DEFAULT_QUICK);
  // A saved Home from before tiles existed saves back unchanged, with no tiles added.
  const cfg = await base4();
  const saved = (await api('admin', 'PUT', '/app/config', cfg)).data;
  assert.equal(saved.home.find((w) => w.type === 'quicklinks').tiles, undefined);
  // null means "back to the standard four" too.
  assert.equal((await saveTiles(null)).data.home.find((w) => w.type === 'quicklinks').tiles, undefined);
});

test('Quick links: a good list saves in order, as places and websites, and comes back the same', async () => {
  const tiles = [{ dest: 'groups' }, web(), { dest: 'serve' }, { dest: 'giving' }, web({ label: 'Podcast', url: 'https://example.org/p?x=1', icon: 'music' }), { dest: 'myinfo' }];
  const r = await saveTiles(tiles);
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.home.find((w) => w.type === 'quicklinks').tiles, tiles);
  assert.deepEqual((await base4()).home.find((w) => w.type === 'quicklinks').tiles, tiles);
  // The smallest list, and the standard four written out.
  assert.equal((await saveTiles([{ dest: 'give' }, { dest: 'events' }])).status, 200);
  assert.equal((await saveTiles(DEFAULT_QUICK)).status, 200);
  // A place tile keeps only its place: anything else sent with it is dropped.
  const r2 = await saveTiles([{ dest: 'give', url: 'http://evil.example', label: 'x' }, { dest: 'events', icon: 'bell' }]);
  assert.deepEqual(r2.data.home.find((w) => w.type === 'quicklinks').tiles, [{ dest: 'give' }, { dest: 'events' }]);
  // Every place the app offers is a valid tile.
  for (const dest of Object.keys(QUICK_DESTS)) assert.equal((await saveTiles([{ dest }, { dest: dest === 'give' ? 'events' : 'give' }])).status, 200, dest);
});

test('Quick links: how many tiles', async () => {
  for (const tiles of [[], [{ dest: 'give' }], Object.keys(QUICK_DESTS).slice(0, 7).map((dest) => ({ dest }))]) {
    const r = await saveTiles(tiles);
    assert.equal(r.status, 400, `${tiles.length} tiles`);
    assert.match(r.data.error, /2 to 6 tiles/);
  }
  assert.equal((await saveTiles(Object.keys(QUICK_DESTS).slice(0, 6).map((dest) => ({ dest })))).status, 200, 'six is the most');
  for (const bad of ['give', { dest: 'give' }, 7, true]) assert.equal((await saveTiles(bad)).status, 400, JSON.stringify(bad));
});

test('Quick links: only places the app has, each once', async () => {
  for (const dest of ['nowhere', '', '__proto__', 'constructor', 'toString', 7, null, ['give']]) {
    const r = await saveTiles([{ dest }, { dest: 'events' }]);
    assert.equal(r.status, 400, JSON.stringify(dest));
  }
  const dup = await saveTiles([{ dest: 'give' }, { dest: 'events' }, { dest: 'give' }]);
  assert.equal(dup.status, 400);
  assert.match(dup.data.error, /twice/);
  for (const t of [null, 'give', 7, [], [{ dest: 'give' }]]) assert.equal((await saveTiles([t, { dest: 'events' }])).status, 400, JSON.stringify(t));
});

test('Quick links: websites need https, a short label and an icon from the set', async () => {
  const ok = { dest: 'events' };
  const bads = [
    web({ url: 'http://example.org' }), web({ url: 'javascript:alert(1)' }), web({ url: 'data:text/html,hi' }), web({ url: '//example.org' }),
    web({ url: 'ftp://example.org' }), web({ url: 'example.org' }), web({ url: 'https://' }), web({ url: 'https:// example.org' }), web({ url: '' }), web({ url: undefined }),
    web({ url: 7 }), web({ url: `https://example.org/${'a'.repeat(500)}` }),
    web({ label: '' }), web({ label: '   ' }), web({ label: undefined }), web({ label: 'x'.repeat(21) }), web({ label: 7 }),
    web({ icon: 'nope' }), web({ icon: '' }), web({ icon: undefined }), web({ icon: '<svg>' }), web({ icon: ['book'] }),
  ];
  for (const t of bads) {
    const r = await saveTiles([t, ok]);
    assert.equal(r.status, 400, JSON.stringify(t));
    assert.ok(r.data.error && !/undefined|object/i.test(r.data.error), `a plain message for ${JSON.stringify(t)}: ${r.data.error}`);
  }
  // Right at the limits, and any icon in the set.
  assert.equal((await saveTiles([web({ label: 'x'.repeat(20) }), ok])).status, 200);
  assert.equal((await saveTiles([web({ url: `https://example.org/${'a'.repeat(400)}` }), ok])).status, 200);
  for (const icon of ICONS) assert.equal((await saveTiles([web({ icon }), ok])).status, 200, icon);
  // Spaces around a label or address are trimmed; markup in a label is kept as plain text (the app escapes it when drawing).
  const r = await saveTiles([web({ label: '  <b>Hi</b>  ', url: '  https://example.org/x  ' }), ok]);
  assert.deepEqual(r.data.home.find((w) => w.type === 'quicklinks').tiles[0], { label: '<b>Hi</b>', url: 'https://example.org/x', icon: 'book' });
});

test('Quick links: only people who may edit the app can change it, and a new website is recorded in the audit log', async () => {
  const tiles = [web({ url: 'https://new-site.example/page' }), { dest: 'events' }];
  const cfg = await withTiles(tiles);
  for (const who of ['leader', 'nstaff', 'vol', 'waiting']) assert.equal((await api(who, 'PUT', '/app/config', cfg)).status, 403, who);
  assert.equal((await api(null, 'PUT', '/app/config', cfg)).status, 401);
  assert.equal((await api('admin', 'PUT', '/app/config', cfg)).status, 200);
  const row = db.prepare("SELECT detail FROM audit_log WHERE action = 'app.config' ORDER BY id DESC LIMIT 1").get();
  assert.match(String(row?.detail), /new-site\.example/);
});

test('Quick links: the card never gets a field it doesn’t have, and other cards ignore tiles', async () => {
  const cfg = await base4();
  cfg.home = cfg.home.map((w) => (w.type === 'quicklinks' ? { ...w, tiles: DEFAULT_QUICK, title: 'Hi', links: [{ label: 'x', url: 'https://x.example' }] } : { ...w, tiles: [{ dest: 'give' }] }));
  const out = (await api('admin', 'PUT', '/app/config', cfg)).data.home;
  assert.deepEqual(Object.keys(out.find((w) => w.type === 'quicklinks')).sort(), ['id', 'size', 'style', 'tiles', 'type']);
  for (const w of out.filter((x) => x.type !== 'quicklinks')) assert.equal(w.tiles, undefined, w.type);
});
