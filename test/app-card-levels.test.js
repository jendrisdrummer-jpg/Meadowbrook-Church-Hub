// Who sees a member app card, by level (visitors, waiting accounts, volunteers/members, team leaders, staff, admins), for a whole
// card and for one Quick links tile or Link list link. The older single audiences keep working as sets of levels; a church can
// only narrow a card (its built-in audience is a ceiling); a wider choice is trimmed on the server. Nothing reads today's date.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { openDb, setSetting } from '../server/db.js';
import { createApp } from '../server/index.js';
import { startSession } from '../server/auth.js';
import { WIDGETS, LEVEL_IDS, AUDIENCE_LEVELS, DEFAULT_APP, ceilingOf, levelsOf, itemLevelsOf, levelsLabel, canSeeCard, canSeeItem, whoIs } from '../public/js/app-widgets.js';

let server, base, db, dir;
const cookies = {};
const run = (sql, ...a) => Number(db.prepare(sql).run(...a).lastInsertRowid);
const WHO = ['visitor', 'waiting', 'volunteer', 'leader', 'staff', 'admin']; // the accounts below, one per level
const user = { visitor: null, waiting: { limited: true, role: 'volunteer' }, volunteer: { role: 'volunteer' }, leader: { role: 'leader' }, staff: { role: 'staff' }, admin: { role: 'admin' } };
const seesCard = (w, level) => canSeeCard(w, whoIs(user[level]));
const seen = (w) => WHO.filter((l) => seesCard(w, l));

before(async () => {
  db = openDb(':memory:');
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-levels-'));
  server = createApp({ db, uploadDir: dir }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  db.exec("INSERT INTO campuses (id, name, short_name, timezone) VALUES (1, 'North', 'North', 'America/Chicago')");
  const make = (key, role, flags = []) => {
    const pid = run("INSERT INTO people (first_name, last_name, status, campus_id) VALUES (?, 'T', 'member', 1)", key);
    const cols = ['email', 'role', 'person_id', ...flags];
    const id = run(`INSERT INTO users (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, `${key}@mb.org`, role, pid, ...flags.map(() => 1));
    startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies[key] = v.split(';')[0]; } }, id);
  };
  make('admin', 'admin');
  make('staff', 'staff');
  make('leader', 'leader');
  make('volunteer', 'volunteer');
  make('attendance', 'volunteer', ['attendance']);
  // An account still waiting to be connected: signed in, but not linked to a person.
  const w = run("INSERT INTO users (email, role) VALUES ('waiting@mb.org', 'volunteer')");
  startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies.waiting = v.split(';')[0]; } }, w);
});
after(() => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); });

async function api(who, method, url, body) {
  const res = await fetch(`${base}/api${url}`, { method, headers: { 'content-type': 'application/json', 'x-mb': '1', ...(cookies[who] ? { cookie: cookies[who] } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text() };
}
const base0 = async () => (await api('admin', 'GET', '/app/config')).data.config;
const save = async (home) => api('admin', 'PUT', '/app/config', { ...(await base0()), home });
const card = (type, extra = {}) => ({ id: extra.id || type, type, size: 'F', style: 'card', ...extra });
const homeFor = async (who) => (await api(who, 'GET', '/app/config')).data.config.home;

test('the six levels are in order, and each account is at the level it should be', () => {
  assert.deepEqual(LEVEL_IDS, WHO);
  assert.deepEqual(WHO.map((l) => whoIs(user[l]).level), WHO);
  assert.equal(whoIs({ role: 'volunteer', limited: true }).signedIn, false, 'a waiting account still draws the visitor Home');
  assert.equal(whoIs({ role: 'nonsense' }).level, 'volunteer');
});

test('the older audiences keep working: each is read as a set of levels', () => {
  assert.deepEqual(AUDIENCE_LEVELS.everyone, WHO);
  assert.deepEqual(seen(card('button', { audience: 'visitors' })), ['visitor', 'waiting']);
  assert.deepEqual(seen(card('button', { audience: 'members' })), ['volunteer', 'leader', 'staff', 'admin']);
  assert.deepEqual(seen(card('button')), WHO);
  assert.deepEqual(seen(card('welcome')), ['visitor', 'waiting']);
  assert.deepEqual(seen(card('thisweek')), ['volunteer', 'leader', 'staff', 'admin']);
  assert.deepEqual(seen(card('attention')), ['leader', 'staff', 'admin']);
  assert.deepEqual(seen(card('lastsunday')), ['staff', 'admin']);
  // A saved audience can't widen a card, as before.
  assert.deepEqual(seen(card('lastsunday', { audience: 'everyone' })), ['staff', 'admin']);
  assert.deepEqual(seen(card('welcome', { audience: 'members' })), ['visitor', 'waiting']);
  assert.equal(levelsLabel(AUDIENCE_LEVELS.staff), 'Staff');
  assert.equal(levelsLabel(['leader', 'staff']), 'Leaders, Staff');
  assert.equal(levelsLabel(['visitor', 'volunteer', 'leader', 'staff']), '4 levels');
});

test('a card’s built-in audience is a ceiling: levels only narrow it, in the browser’s rule and on read', () => {
  for (const [type, d] of Object.entries(WIDGETS)) {
    assert.deepEqual(ceilingOf(type), AUDIENCE_LEVELS[d.audience], type);
    // Asking for every level never gets past the ceiling.
    assert.deepEqual(levelsOf({ type, levels: WHO }), ceilingOf(type), type);
  }
  assert.deepEqual(seen(card('weekservices', { levels: ['volunteer', 'leader'] })), ['leader'], 'a leaders’ card can’t reach volunteers');
  assert.deepEqual(seen(card('biblestudies', { levels: ['leader', 'staff'] })), ['staff']);
  assert.deepEqual(seen(card('quicklinks', { levels: ['leader', 'staff'] })), ['leader', 'staff']);
  assert.deepEqual(seen(card('quicklinks', { levels: ['visitor', 'waiting'] })), ['visitor', 'waiting']);
  // Levels win over the older audience on the same card.
  assert.deepEqual(seen(card('button', { audience: 'visitors', levels: ['staff', 'admin'] })), ['staff', 'admin']);
});

test('Quick actions: the Attendance switch keeps working until the church narrows the card', () => {
  const att = { role: 'volunteer', attendance: true };
  const sees = (w, u) => canSeeCard(w, whoIs(u));
  assert.equal(sees(card('quickactions'), att), true);
  assert.equal(sees(card('quickactions'), { role: 'volunteer' }), false);
  assert.equal(sees(card('quickactions'), null), false);
  assert.equal(sees(card('quickactions'), { role: 'volunteer', limited: true, attendance: true }), false, 'a waiting account never');
  assert.equal(sees(card('quickactions', { levels: ['staff', 'admin'] }), att), false);
  assert.equal(sees(card('quickactions', { levels: ['staff', 'admin'] }), { role: 'staff' }), true);
});

test('saving: narrowing is kept, a wider choice is trimmed, and nothing left is refused', async () => {
  const r = await save([
    card('quicklinks', { id: 'q', levels: ['leader', 'staff', 'admin'] }),
    card('lastsunday', { id: 'ls', levels: WHO }),
    card('weekservices', { id: 'ws', levels: ['volunteer', 'leader', 'staff'] }),
    card('button', { id: 'b', label: 'Hi', icon: 'link', tab: 'home', levels: ['visitor', 'waiting', 'volunteer', 'leader', 'staff', 'admin'] }),
    card('welcome', { id: 'w', title: 'Hi', levels: ['visitor'] }),
    card('times', { id: 't', audience: 'visitors', levels: WHO }),
  ]);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const by = Object.fromEntries(r.data.home.map((w) => [w.id, w]));
  assert.deepEqual(by.q.levels, ['leader', 'staff', 'admin']);
  assert.equal(by.ls.levels, undefined, 'every level on a staff card is just its ceiling, so nothing is saved');
  assert.deepEqual(by.ws.levels, ['leader', 'staff'], 'volunteers trimmed off a leaders’ card');
  assert.equal(by.b.levels, undefined, 'every level is the same as no choice');
  assert.deepEqual(by.w.levels, ['visitor']);
  assert.equal(by.t.levels, undefined);
  assert.equal(by.t.audience, undefined, 'choosing every level replaces the older “visitors only”');
  // The save came back as the church would see it: Welcome for visitors only, not waiting accounts.
  assert.deepEqual(seen(by.w), ['visitor']);

  const none = await save([card('lastsunday', { levels: ['visitor', 'volunteer'] })]);
  assert.equal(none.status, 400);
  assert.match(none.data.error, /at least one level.*staff, admins/i);
  for (const levels of ['staff', [], ['nobody'], [7], ['staff', { x: 1 }]]) assert.equal((await save([card('quicklinks', { levels })])).status, 400, JSON.stringify(levels));
  // Leaving `levels` off keeps the older audience as it was.
  const old = await save([card('button', { id: 'o', label: 'x', icon: 'link', tab: 'home', audience: 'members' })]);
  assert.equal(old.data.home[0].audience, 'members');
  assert.equal(old.data.home[0].levels, undefined);
});

test('one tile or link: its own levels, never wider than its card, saved only when narrower', async () => {
  const tiles = [
    { dest: 'events' },
    { dest: 'give', levels: ['visitor'] },
    { label: 'Handbook', url: 'https://example.org/h', icon: 'book', levels: ['staff', 'admin'] },
    { dest: 'watch', levels: WHO },
  ];
  const r = await save([card('quicklinks', { id: 'q', tiles })]);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const t = r.data.home[0].tiles;
  assert.equal(t[0].levels, undefined);
  assert.deepEqual(t[1].levels, ['visitor']);
  assert.deepEqual(t[2].levels, ['staff', 'admin']);
  assert.equal(t[3].levels, undefined, 'as wide as the card, so nothing is saved');

  // Inside a card for leaders and staff, a tile asked for visitors and staff keeps only staff.
  const narrow = await save([card('quicklinks', { id: 'q', levels: ['leader', 'staff'], tiles: [{ dest: 'events', levels: ['visitor', 'staff'] }, { dest: 'watch' }] })]);
  assert.equal(narrow.status, 200);
  assert.deepEqual(narrow.data.home[0].tiles[0].levels, ['staff'], 'trimmed to the card');
  assert.equal(narrow.data.home[0].tiles[1].levels, undefined);
  // A tile with only levels the card doesn't have would never show: refused with a plain message.
  const dead = await save([card('quicklinks', { levels: ['leader', 'staff'], tiles: [{ dest: 'events', levels: ['visitor'] }, { dest: 'watch' }] })]);
  assert.equal(dead.status, 400);
  assert.match(dead.data.error, /Events.*at least one level/i);
  assert.equal((await save([card('quicklinks', { tiles: [{ dest: 'events', levels: ['nobody'] }, { dest: 'watch' }] })])).status, 400);

  // Link list: the same.
  const ll = await save([card('linklist', { id: 'l', title: 'Links', levels: ['volunteer', 'leader', 'staff', 'admin'], links: [
    { label: 'Everyone here', tab: 'home' }, { label: 'Leaders', tab: 'home', levels: ['leader'] }, { label: 'Too wide', url: 'https://example.org/x', levels: ['visitor', 'staff'] },
  ] })]);
  assert.equal(ll.status, 200, JSON.stringify(ll.data));
  assert.deepEqual(ll.data.home[0].links.map((x) => x.levels), [undefined, ['leader'], ['staff']]);
  assert.equal((await save([card('linklist', { levels: ['staff'], links: [{ label: 'x', tab: 'home', levels: ['visitor'] }] })])).status, 400);
  // The browser's rule agrees.
  const w = ll.data.home[0];
  assert.deepEqual(itemLevelsOf(w.links[1], w), ['leader']);
  assert.deepEqual(itemLevelsOf(w.links[0], w), ['volunteer', 'leader', 'staff', 'admin']);
  assert.equal(canSeeItem(w.links[2], w, whoIs({ role: 'leader' })), false);
});

test('each level’s view of the church’s Home: cards and items left out for who may not see them', async () => {
  const r = await save([
    card('welcome', { id: 'welcome', title: 'Hi' }),
    card('text', { id: 'public', title: 'For all' }),
    card('text', { id: 'waitonly', title: 'W', levels: ['visitor', 'waiting'] }),
    card('text', { id: 'visonly', title: 'V', levels: ['visitor'] }),
    card('text', { id: 'lead', title: 'L', levels: ['leader', 'staff', 'admin'] }),
    card('lastsunday', { id: 'ls' }),
    card('quicklinks', { id: 'q', tiles: [
      { dest: 'events' },
      { label: 'Visitors only', url: 'https://example.org/v', icon: 'link', levels: ['visitor'] },
      { label: 'Staff handbook', url: 'https://example.org/staff', icon: 'book', levels: ['staff', 'admin'] },
    ] }),
    card('linklist', { id: 'l', title: 'L', links: [{ label: 'All', tab: 'home' }, { label: 'Leaders up', tab: 'home', levels: ['leader', 'staff', 'admin'] }] }),
  ]);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const view = async (who) => (await homeFor(who)).map((w) => (w.tiles ? `${w.id}[${w.tiles.map((t) => t.label || t.dest).join('+')}]` : w.links ? `${w.id}[${w.links.map((x) => x.label).join('+')}]` : w.id));
  // The server hands each person only their level’s cards and items…
  assert.deepEqual(await view(null), ['welcome', 'public', 'waitonly', 'visonly', 'q[events+Visitors only]', 'l[All]']);
  assert.deepEqual(await view('waiting'), ['welcome', 'public', 'waitonly', 'q[events]', 'l[All]']);
  assert.deepEqual(await view('volunteer'), ['public', 'q[events]', 'l[All]']);
  assert.deepEqual(await view('attendance'), ['public', 'q[events]', 'l[All]']);
  assert.deepEqual(await view('leader'), ['public', 'lead', 'q[events]', 'l[All+Leaders up]']);
  assert.deepEqual(await view('staff'), ['public', 'lead', 'ls', 'q[events+Staff handbook]', 'l[All+Leaders up]']);
  // …except the people who edit the app, who need the whole thing to save it back (and the app draws only their own level’s).
  assert.equal((await homeFor('admin')).length, 8);
  const adminHome = await homeFor('admin');
  assert.deepEqual(adminHome.filter((w) => canSeeCard(w, whoIs(user.admin))).map((w) => w.id), ['public', 'lead', 'ls', 'q', 'l']);
  // The browser's own rule gives the same answer from the whole Home, for every level.
  const whole = adminHome;
  const drawn = (level) => whole.filter((w) => seesCard(w, level)).map((w) => w.id);
  assert.deepEqual(drawn('visitor'), ['welcome', 'public', 'waitonly', 'visonly', 'q', 'l']);
  assert.deepEqual(drawn('waiting'), ['welcome', 'public', 'waitonly', 'q', 'l']);
  const q = whole.find((w) => w.id === 'q');
  const tilesFor = (level) => q.tiles.filter((t) => canSeeItem(t, q, whoIs(user[level]))).map((t) => t.label || t.dest);
  assert.deepEqual(tilesFor('visitor'), ['events', 'Visitors only']);
  assert.deepEqual(tilesFor('volunteer'), ['events']);
  assert.deepEqual(tilesFor('admin'), ['events', 'Staff handbook']);
});

test('a waiting account sees public things only: nothing for signed-in people can be shown to it', async () => {
  for (const [type, d] of Object.entries(WIDGETS)) {
    if (d.audience === 'everyone' || d.audience === 'visitors') continue;
    assert.equal(ceilingOf(type).includes('waiting'), false, `${type} can’t be shown to waiting accounts`);
    assert.equal((await save([card(type, { levels: ['waiting'] })])).status, 400, type);
    assert.equal(seesCard(card(type), 'waiting'), false, type);
  }
  // A card shown to Waiting is one of the public ones, and a waiting account gets no personal data from the app’s endpoints.
  assert.equal((await save([card('events', { id: 'e', levels: ['waiting'] })])).status, 200);
  assert.deepEqual((await homeFor('waiting')).map((w) => w.id), ['e']);
  assert.equal((await api('waiting', 'GET', '/my/schedule')).status >= 400 || (await api('waiting', 'GET', '/my/schedule')).data?.assignments?.length === 0, true);
  assert.equal((await api('waiting', 'GET', '/attendance/summary?weeks=1')).status, 403);
});

test('the data behind leader and staff cards still refuses people below them, whatever the card says', async () => {
  // The card can't be widened, and the hub’s own endpoints are unchanged.
  assert.equal((await save([card('lastsunday', { levels: ['volunteer'] })])).status, 400);
  for (const who of ['visitor', 'waiting', 'volunteer', 'attendance']) {
    const key = who === 'visitor' ? null : who;
    assert.ok([401, 403].includes((await api(key, 'GET', '/attendance/summary?weeks=1')).status), `${who} can’t read attendance`);
  }
  assert.equal((await api('leader', 'GET', '/attendance/summary?weeks=1')).status, 200, 'leaders keep the Attendance page they had');
});

test('Customise Home: a person can only name cards their level may see', async () => {
  assert.equal((await save([card('text', { id: 'a', title: 'A' }), card('text', { id: 'staffnote', title: 'S', levels: ['staff', 'admin'] })])).status, 200);
  const body = (ids) => ({ order: ids, hidden: [] });
  assert.equal((await api('volunteer', 'PUT', '/me/app-layout', body(['a']))).status, 200);
  const no = await api('volunteer', 'PUT', '/me/app-layout', body(['a', 'staffnote']));
  assert.equal(no.status, 400);
  assert.equal((await api('staff', 'PUT', '/me/app-layout', body(['staffnote', 'a']))).status, 200);
  // Taking a level off afterwards: the card is gone from that person's list, and a saved choice naming it is refused as stale.
  assert.equal((await save([card('text', { id: 'a', title: 'A', levels: ['staff', 'admin'] })])).status, 200);
  assert.equal((await api('volunteer', 'PUT', '/me/app-layout', body(['a']))).status, 400);
});

test('old saved layouts need no migration: a Home with only audiences is read, served and re-saved', async () => {
  setSetting(db, 'app_config', { ...DEFAULT_APP, home: [
    card('button', { id: 'new', label: 'I’m new here', icon: 'hand', tab: 'connect', audience: 'visitors' }),
    card('button', { id: 'm', label: 'Members', icon: 'link', tab: 'home', audience: 'members' }),
    card('quicklinks', { id: 'q' }),
  ] });
  assert.deepEqual((await homeFor(null)).map((w) => w.id), ['new', 'q']);
  assert.deepEqual((await homeFor('waiting')).map((w) => w.id), ['new', 'q']);
  assert.deepEqual((await homeFor('volunteer')).map((w) => w.id), ['m', 'q']);
  const whole = await base0();
  const back = await api('admin', 'PUT', '/app/config', whole);
  assert.equal(back.status, 200);
  assert.deepEqual(back.data.home.map((w) => w.audience), ['visitors', 'members', undefined]);
  assert.equal(back.data.home.some((w) => w.levels), false, 'nothing is rewritten until a church chooses levels');
  assert.equal(back.data.home[2].tiles, undefined, 'the standard four Quick links tiles stay unsaved');
});
