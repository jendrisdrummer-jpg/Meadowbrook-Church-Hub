// The member app's redesigned Home (phase 1): each account's own layout (users.app_layout, migration 54), who may see
// which card, the account's switches in /app/config, the two-width sizes and the old layouts that must keep working.
// Own database; nothing here reads today's date.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { openDb, SCHEMA_VERSION, setSetting } from '../server/db.js';
import { createApp } from '../server/index.js';
import { startSession } from '../server/auth.js';
import { WIDGETS, DEFAULT_APP, SIZES, canSeeCard, whoIs, audienceOf, isLocked, normaliseSize, widthOf, upgradeHome } from '../public/js/app-widgets.js';
import { arrange } from '../public/js/home-layout.js';
import { campusServices, compactTimes } from '../public/js/member/campus-times.js';
import { UNDO_57 } from './fixtures/undo-57.js';

let server, base, db, dir;
const cookies = {};
const U = {};
const run = (sql, ...a) => Number(db.prepare(sql).run(...a).lastInsertRowid);

before(async () => {
  db = openDb(':memory:');
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-redesign-'));
  server = createApp({ db, uploadDir: dir }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  db.exec("INSERT INTO campuses (id, name, short_name, timezone) VALUES (1, 'North', 'North', 'America/Chicago'), (2, 'South', 'South', 'America/Chicago')");
  const member = run("INSERT INTO people (first_name, last_name, status, campus_id) VALUES ('Mia', 'Member', 'member', 1)");
  const attPerson = run("INSERT INTO people (first_name, last_name, status, campus_id) VALUES ('Ann', 'Attends', 'regular', 2)");
  const waiting = run("INSERT INTO people (first_name, last_name, status, signed_up_at) VALUES ('Wes', 'Waiting', 'guest', '2030-01-01 00:00:00')");
  const lead = run("INSERT INTO people (first_name, last_name, status) VALUES ('Lou', 'Leader', 'member')");
  const rows = [
    ['vol', 'volunteer', member, ''], ['att', 'volunteer', attPerson, 'attendance'], ['waiting', 'volunteer', waiting, ''],
    ['leader', 'leader', lead, ''], ['admin', 'admin', null, ''],
  ];
  for (const [key, role, person, flag] of rows) {
    const id = run(`INSERT INTO users (email, role, person_id${flag ? `, ${flag}` : ''}) VALUES (?, ?, ?${flag ? ', 1' : ''})`, `${key}@mb.org`, role, person);
    U[key] = id;
    startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies[key] = v.split(';')[0]; } }, id);
  }
  // The church's saved Home: one of everything that matters, plus an announcement (locked) and a visitors-only button.
  setSetting(db, 'app_config', {
    ...DEFAULT_APP,
    home: [
      { id: 'attention', type: 'attention', size: 'F', style: 'card' },
      { id: 'quickactions', type: 'quickactions', size: 'F', style: 'card' },
      { id: 'news', type: 'announcement', size: 'F', style: 'soft', title: 'Christmas Eve', text: 'Two services' },
      { id: 'welcome', type: 'welcome', size: 'F', style: 'card', title: 'Welcome' },
      { id: 'thisweek', type: 'thisweek', size: 'F', style: 'card' },
      { id: 'quicklinks', type: 'quicklinks', size: 'F', style: 'card' },
      { id: 'times', type: 'times', size: 'F', style: 'card', audience: 'visitors' },
    ],
  });
});
after(() => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); });

async function api(who, method, url, body) {
  const res = await fetch(base + '/api' + url, { method, headers: { 'content-type': 'application/json', 'x-mb': '1', ...(cookies[who] ? { cookie: cookies[who] } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text() };
}
const cfgFor = async (who) => (await api(who, 'GET', '/app/config')).data;

test('migration 54: users.app_layout, empty until someone customises', () => {
  assert.ok(SCHEMA_VERSION >= 54);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION);
  assert.ok(db.prepare('PRAGMA table_info(users)').all().some((c) => c.name === 'app_layout'));
  assert.equal(db.prepare('SELECT app_layout FROM users WHERE id = ?').get(U.vol).app_layout, null);
});

test('/app/config tells the app the account’s switches and campuses, and nothing about anyone else', async () => {
  const guest = await cfgFor(null);
  assert.equal(guest.user, null);
  const vol = (await cfgFor('vol')).user;
  assert.equal(vol.role, 'volunteer');
  assert.equal(vol.campus_id, 1);
  assert.deepEqual(vol.switches, { attendance: false, announce: false, studies: false, courses: false, life_groups: false, app_editor: false });
  assert.equal(vol.app_layout, null);
  assert.equal((await cfgFor('att')).user.switches.attendance, true);
  const admin = (await cfgFor('admin')).user;
  assert.equal(admin.switches.announce, true, 'the same derived switches the hub uses');
  assert.equal(admin.switches.app_editor, true);
});

test('who sees which card: visitors, signed-in people, leaders, and accounts with the Attendance switch', () => {
  const visitor = whoIs(null);
  const waiting = whoIs({ role: 'volunteer', limited: true });
  const member = whoIs({ role: 'volunteer', switches: {} });
  const attendance = whoIs({ role: 'volunteer', attendance: true });
  const leader = whoIs({ role: 'leader', switches: {} });
  const card = (type, extra = {}) => ({ id: type, type, ...extra });
  assert.equal(waiting.signedIn, false, 'a waiting account sees the visitor Home');
  // Welcome is for visitors and waiting accounts only.
  assert.deepEqual([visitor, waiting, member, leader].map((w) => canSeeCard(card('welcome'), w)), [true, true, false, false]);
  // Your week is for signed-in people.
  assert.deepEqual([visitor, waiting, member, leader].map((w) => canSeeCard(card('thisweek'), w)), [false, false, true, true]);
  // The leaders' cards need a leader; Quick actions also opens for the Attendance switch.
  assert.deepEqual([visitor, member, attendance, leader].map((w) => canSeeCard(card('attention'), w)), [false, false, false, true]);
  assert.deepEqual([visitor, member, attendance, leader].map((w) => canSeeCard(card('weekservices'), w)), [false, false, false, true]);
  assert.deepEqual([visitor, member, attendance, leader].map((w) => canSeeCard(card('quickactions'), w)), [false, false, true, true]);
  // A church can narrow an "everyone" card; it can't widen a leaders' card or a visitors' one.
  assert.equal(audienceOf(card('button', { audience: 'visitors' })), 'visitors');
  assert.equal(canSeeCard(card('button', { audience: 'visitors' }), member), false);
  assert.equal(canSeeCard(card('button', { audience: 'members' }), visitor), false);
  assert.equal(audienceOf(card('attention', { audience: 'everyone' })), 'leaders');
  assert.equal(canSeeCard(card('attention', { audience: 'members' }), member), false);
  assert.equal(canSeeCard(card('nonsense'), leader), false);
});

test('saving a layout: validation, locked cards, and each role’s own cards', async () => {
  const ok = { order: ['quicklinks', 'thisweek'], hidden: ['quicklinks'] };
  assert.equal((await api(null, 'PUT', '/me/app-layout', ok)).status, 401);
  assert.equal((await api(null, 'DELETE', '/me/app-layout')).status, 401);

  // A member: order and hide their own cards.
  let r = await api('vol', 'PUT', '/me/app-layout', ok);
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.app_layout, ok);
  assert.deepEqual(JSON.parse(db.prepare('SELECT app_layout FROM users WHERE id = ?').get(U.vol).app_layout), ok);
  assert.deepEqual((await cfgFor('vol')).user.app_layout, ok, 'it comes back with the app’s config, on any device');
  assert.equal(db.prepare('SELECT app_layout FROM users WHERE id = ?').get(U.admin).app_layout, null, 'only their own row');

  // Cards the account may not see can't be named, whether in the order or the hidden list.
  for (const bad of [{ order: ['attention'], hidden: [] }, { order: [], hidden: ['quickactions'] }, { order: ['welcome'], hidden: [] }, { order: ['times'], hidden: [] }, { order: ['nope'], hidden: [] }]) {
    r = await api('vol', 'PUT', '/me/app-layout', bad);
    assert.equal(r.status, 400, JSON.stringify(bad));
    assert.match(r.data.error, /isn’t on your Home any more/);
  }
  // Malformed lists.
  for (const bad of [{ order: 'x', hidden: [] }, { order: [], hidden: [1] }, { order: ['thisweek', 'thisweek'], hidden: [] }, { hidden: [] }, { order: Array.from({ length: 61 }, (_, i) => `c${i}`), hidden: [] }, null]) {
    assert.equal((await api('vol', 'PUT', '/me/app-layout', bad)).status, 400, JSON.stringify(bad)?.slice(0, 40));
  }
  // Announcements are locked on: they can be moved but never hidden.
  r = await api('vol', 'PUT', '/me/app-layout', { order: ['news', 'thisweek'], hidden: ['news'] });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /can’t be turned off/);
  assert.equal((await api('vol', 'PUT', '/me/app-layout', { order: ['thisweek', 'news'], hidden: [] })).status, 200);
  // The Please reply card isn't a layout card, so it can't be named at all.
  assert.equal((await api('vol', 'PUT', '/me/app-layout', { order: ['reply'], hidden: [] })).status, 400);

  // The cards per role.
  assert.equal((await api('leader', 'PUT', '/me/app-layout', { order: ['attention', 'quickactions'], hidden: ['attention'] })).status, 200);
  assert.equal((await api('att', 'PUT', '/me/app-layout', { order: ['quickactions'], hidden: [] })).status, 200);
  assert.equal((await api('att', 'PUT', '/me/app-layout', { order: ['attention'], hidden: [] })).status, 400, 'the Attendance switch opens Quick actions, not the dashboard cards');
  assert.equal((await api('admin', 'PUT', '/me/app-layout', { order: ['attention', 'thisweek', 'quicklinks'], hidden: [] })).status, 200);
  assert.equal((await api('admin', 'PUT', '/me/app-layout', { order: ['welcome'], hidden: [] })).status, 400, 'welcome is for visitors, even for an admin');
  // A waiting account is a visitor to the app: it has no Customise, and the server's usual lock for unconfirmed accounts refuses it.
  assert.equal((await cfgFor('waiting')).user.limited, true);
  assert.equal((await api('waiting', 'PUT', '/me/app-layout', { order: ['welcome'], hidden: [] })).status, 403);
  assert.equal((await api('waiting', 'DELETE', '/me/app-layout')).status, 403);
});

test('use the church’s layout: DELETE clears it, and a church change reaches a customised person', async () => {
  assert.equal((await api('vol', 'PUT', '/me/app-layout', { order: ['quicklinks', 'thisweek'], hidden: [] })).status, 200);
  const r = await api('vol', 'DELETE', '/me/app-layout');
  assert.equal(r.status, 200);
  assert.equal(r.data.app_layout, null);
  assert.equal((await cfgFor('vol')).user.app_layout, null);
  // A card the church adds later is placed in its default slot for someone who customised (arrange does the placing).
  const available = ['thisweek', 'quicklinks', 'newcard', 'events'];
  assert.deepEqual(arrange(available, { order: ['quicklinks', 'thisweek', 'events'], hidden: ['quicklinks'] }).map((c) => c.id), ['quicklinks', 'newcard', 'thisweek', 'events']);
});

test('a card the church removes can’t be named any more (and an old saved choice is just ignored when drawing)', async () => {
  assert.equal((await api('vol', 'PUT', '/me/app-layout', { order: ['quicklinks'], hidden: [] })).status, 200);
  const cfg = (await cfgFor('admin')).config;
  const saved = await api('admin', 'PUT', '/app/config', { ...cfg, home: cfg.home.filter((w) => w.id !== 'quicklinks') });
  assert.equal(saved.status, 200);
  assert.equal((await api('vol', 'PUT', '/me/app-layout', { order: ['quicklinks'], hidden: [] })).status, 400);
  assert.deepEqual((await cfgFor('vol')).user.app_layout.order, ['quicklinks'], 'the old choice stays on the account; the app draws only cards that still exist');
});

test('saving the church’s Home: who sees a card is kept for cards meant for everyone, and old sizes become full or half width', async () => {
  const cfg = (await cfgFor('admin')).config;
  const home = [
    { id: 'b1', type: 'button', size: 'T', style: 'soft', label: 'Give', icon: 'heart', tab: 'give', audience: 'visitors' },
    { id: 'b2', type: 'button', size: 'S', style: 'accent', label: 'Watch', icon: 'play', tab: 'watch', audience: 'bogus' },
    { id: 'a1', type: 'attention', size: 'M', style: 'card', audience: 'everyone' },
    { id: 's1', type: 'sermon', size: 'F', style: 'card' },
    { id: 'w1', type: 'welcome', size: 'W', style: 'card', title: 'Hi', audience: 'members' },
  ];
  const r = await api('admin', 'PUT', '/app/config', { ...cfg, home });
  assert.equal(r.status, 200);
  const by = Object.fromEntries(r.data.home.map((w) => [w.id, w]));
  assert.equal(by.b1.audience, 'visitors');
  assert.equal(by.b1.size, 'M', 'a Square button becomes half width');
  assert.equal(by.b2.audience, undefined, 'unknown audiences are dropped');
  assert.equal(by.b2.size, 'M');
  assert.equal(by.a1.audience, undefined, 'a leaders’ card stays a leaders’ card');
  assert.equal(by.a1.size, 'F', 'a card with one width keeps it');
  assert.equal(by.s1.size, 'L', 'full width');
  assert.equal(by.w1.audience, undefined, 'welcome is fixed to visitors');
  // Looks from before "Highlight" keep working: Brand color and Custom color stay as saved.
  const again = await api('admin', 'PUT', '/app/config', { ...cfg, home: [{ id: 'c', type: 'text', size: 'F', style: 'color', color: '#aa3300', title: 'x' }] });
  assert.equal(again.data.home[0].style, 'color');
  assert.equal(again.data.home[0].color, '#aa3300');
});

test('widths: every card has full width, half width where it makes sense, and old sizes map sensibly', () => {
  for (const [type, d] of Object.entries(WIDGETS)) {
    assert.ok(SIZES[d.full] && SIZES[d.full].w === 4, `${type} full is a full-width size`);
    if (d.half) assert.ok(SIZES[d.half].w === 2, `${type} half is half the width`);
    assert.ok(d.sizes.includes(d.size), `${type} starts at a size it has`);
    assert.ok(['everyone', 'visitors', 'members', 'leaders', 'staff'].includes(d.audience));
  }
  assert.equal(normaliseSize('button', 'S'), 'M');
  assert.equal(normaliseSize('button', 'T'), 'M');
  assert.equal(normaliseSize('button', 'L'), 'W');
  assert.equal(normaliseSize('tasks', 'T'), 'T', 'a size the card still has is kept');
  assert.equal(normaliseSize('sermon', 'W'), 'L');
  assert.equal(normaliseSize('welcome', 'M'), 'F', 'a card with one width is always full');
  assert.equal(normaliseSize('events', 'nonsense'), 'F');
  assert.equal(widthOf({ size: 'T' }), 'half');
  assert.equal(widthOf({ size: 'F' }), 'full');
  assert.equal(isLocked({ type: 'announcement' }), true);
  assert.equal(isLocked({ type: 'text' }), false);
});

test('old layouts: the “I’m new here” button is for visitors now, other buttons are untouched, old saved layouts still validate', async () => {
  const old = [
    { id: 'thisweek', type: 'thisweek', size: 'F', style: 'card' },
    { id: 'welcome', type: 'welcome', size: 'F', style: 'accent', title: 'Welcome home', text: 'We’re so glad you’re here.' },
    { id: 'new', type: 'button', size: 'M', style: 'accent', label: 'I’m new here', icon: 'hand', tab: 'connect' },
    { id: 'live', type: 'button', size: 'M', style: 'soft', label: 'Watch live', icon: 'play', tab: 'watch' },
    { id: 'serving', type: 'serving', size: 'T', style: 'card' },
    { id: 'give', type: 'button', size: 'T', style: 'soft', label: 'Give', icon: 'heart', tab: 'give' },
  ];
  const up = Object.fromEntries(upgradeHome(old).map((w) => [w.id, w]));
  assert.equal(up.new.audience, 'visitors');
  assert.equal(up.live.audience, undefined);
  assert.equal(up.give.size, 'M');
  assert.equal(up.serving.size, 'T');
  assert.equal(up.welcome.style, 'accent', 'the church’s look is kept');
  // A saved config in that shape is served and can be re-saved unchanged.
  setSetting(db, 'app_config', { ...DEFAULT_APP, home: old });
  // (The editor gets the whole Home; a visitor gets only the cards for visitors, see app-card-levels.test.js.)
  const served = (await cfgFor('admin')).config;
  assert.equal(served.home.find((w) => w.id === 'new').audience, 'visitors');
  assert.equal((await cfgFor(null)).config.home.find((w) => w.id === 'new').audience, 'visitors');
  const r = await api('admin', 'PUT', '/app/config', served);
  assert.equal(r.status, 200);
  assert.equal(r.data.home.length, old.length);
});

test('the default Home: leaders’ cards, visitors’ welcome, members’ week, and the signed-in tabs', () => {
  const types = DEFAULT_APP.home.map((w) => w.type);
  assert.ok(!types.includes('attention'), 'Needs your attention is not on the standard Home (owner, 2 Dec); churches can add it');
  for (const t of ['quickactions', 'weekservices', 'welcome', 'thisweek', 'quicklinks', 'events']) assert.ok(types.includes(t), t);
  assert.ok(!DEFAULT_APP.home.some((w) => w.type === 'serving'), 'the serving tile is retired for new churches');
  const on = DEFAULT_APP.tabs.filter((t) => t.on).map((t) => t.type);
  assert.deepEqual(on, ['home', 'serve', 'give', 'chat', 'more'], 'signed-in tabs: Give in the middle, Chat a tab, no Watch tab');
  // What each kind of person gets from the default Home.
  const see = (who) => DEFAULT_APP.home.filter((w) => canSeeCard(w, who)).map((w) => w.id);
  assert.deepEqual(see(whoIs(null)), ['welcome', 'quicklinks', 'sermon', 'events', 'times']);
  assert.deepEqual(see(whoIs({ role: 'volunteer', switches: {} })), ['thisweek', 'quicklinks', 'sermon', 'events', 'tasks']);
  assert.deepEqual(see(whoIs({ role: 'leader', switches: {} })), ['quickactions', 'thisweek', 'weekservices', 'quicklinks', 'sermon', 'events', 'tasks']);
});

test('campus times: one campus shows that campus with all its times; none, or both, shows every campus labelled', () => {
  const t = (campus_id, campus_name, day_of_week, start_time) => ({ campus_id, campus_name, campus_short: campus_name, day_of_week, start_time, address: '' });
  const times = [t(1, 'North', 0, '09:00'), t(1, 'North', 0, '11:00'), t(2, 'South', 0, '10:00')];
  const app = (user) => ({ user, times });
  const text = (g) => g.map((c) => `${c.short}: ${c.text}`);
  assert.deepEqual(text(campusServices(app({ campus_id: 1 }))), ['North: 9:00 & 11:00 AM']);
  assert.deepEqual(text(campusServices(app({ campus_id: 2 }))), ['South: 10:00 AM']);
  assert.deepEqual(text(campusServices(app({ campus_id: null, campus_ids: [2] }))), ['South: 10:00 AM'], 'an account limited to one campus counts');
  assert.deepEqual(text(campusServices(app({ campus_id: null, campus_ids: null }))), ['North: 9:00 & 11:00 AM', 'South: 10:00 AM'], 'no campus: both');
  assert.deepEqual(text(campusServices(app({ campus_id: null, campus_ids: [1, 2] }))), ['North: 9:00 & 11:00 AM', 'South: 10:00 AM'], 'both campuses: both');
  assert.deepEqual(text(campusServices(app(null))), ['North: 9:00 & 11:00 AM', 'South: 10:00 AM'], 'visitors: both');
  // The full list puts the person's own campus first and keeps the rest.
  assert.deepEqual(campusServices(app({ campus_id: 2 }), { all: true }).map((c) => c.short), ['South', 'North']);
  assert.deepEqual(campusServices(app({ campus_id: 3 }), { all: true }).map((c) => c.short), ['North', 'South'], 'a campus with no services falls back to all');
  assert.equal(compactTimes([{ start_time: '09:00' }, { start_time: '17:30' }]), '9:00 AM & 5:30 PM');
});

test('migration 54 on a saved Home: no duplicate ids, existing cards untouched, a damaged setting is left alone, and the result saves', async () => {
  const file = path.join(dir, 'm54.db');
  const rerun54 = (value) => {
    let d = openDb(file);
    d.prepare('DELETE FROM settings WHERE key = ?').run('app_config');
    d.prepare("INSERT INTO settings (key, value) VALUES ('app_config', ?)").run(value);
    d.exec(UNDO_57 + '; DROP TABLE calendar_source_events; DROP TABLE calendar_sources; ALTER TABLE users DROP COLUMN app_layout; PRAGMA user_version = 53');
    d.close();
    d = openDb(file); // runs 54
    return d;
  };
  // A saved card already uses the id "quicklinks" for another kind of card.
  const saved = { ...DEFAULT_APP, home: [{ id: 'quicklinks', type: 'linklist', size: 'F', style: 'card', title: 'Our links', links: [{ label: 'Give', tab: 'give' }] }, { id: 'times', type: 'times', size: 'F', style: 'card' }] };
  let d = rerun54(JSON.stringify(saved));
  const home = JSON.parse(d.prepare("SELECT value FROM settings WHERE key = 'app_config'").get().value).home;
  assert.equal(new Set(home.map((w) => w.id)).size, home.length, 'ids stay unique');
  assert.deepEqual(home.map((w) => `${w.id}:${w.type}`), ['quickactions:quickactions', 'quicklinks:linklist', 'weekservices:weekservices', 'lastsunday:lastsunday', 'biblestudies:biblestudies', 'lifegroups:lifegroups', 'times:times'], 'the other two cards are added, the existing one is kept as it was');
  // That layout can be saved from the App Builder.
  const s2 = createApp({ db: d, uploadDir: dir }).listen(0);
  await new Promise((r) => s2.once('listening', r));
  const id = Number(d.prepare("INSERT INTO users (email, role) VALUES ('m54@mb.org', 'admin')").run().lastInsertRowid);
  let cookie;
  startSession(d, { secure: false }, { setHeader: (_k, v) => { cookie = v.split(';')[0]; } }, id);
  const call = (method, body) => fetch(`http://127.0.0.1:${s2.address().port}/api/app/config`, { method, headers: { 'content-type': 'application/json', 'x-mb': '1', cookie }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({ status: r.status, data: await r.json() }));
  const cfg = (await call('GET')).data.config;
  assert.equal((await call('PUT', cfg)).status, 200);
  s2.close();
  d.close();
  // A setting that isn't valid JSON is skipped rather than failing the whole migration.
  d = rerun54('not json {');
  assert.equal(d.prepare("SELECT value FROM settings WHERE key = 'app_config'").get().value, 'not json {');
  assert.equal(d.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION);
  d.close();
});
