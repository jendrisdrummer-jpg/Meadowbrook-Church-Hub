// The Website Pages screen (R2): the site menu stored in the settings table (folders, limits, strict checks), the
// duplicate route, deleting a page that is in the menu, who may use each route, the audit lines, and the pure move
// rules the screen shares with the server's limits. Own database; fixed names only, nothing depends on today's date.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { openDb } from '../server/db.js';
import { createApp } from '../server/index.js';
import { startSession } from '../server/auth.js';
import * as M from '../public/js/website/menu-ops.js';

let server, base, db, upDir;
const cookies = {};
const ids = {};

before(async () => {
  db = openDb(':memory:');
  upDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-sitemenu-'));
  server = createApp({ db, uploadDir: upDir }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  db.exec(`INSERT INTO campuses (id, name, short_name, timezone, sort) VALUES (1, 'North Campus', 'North', 'America/Chicago', 1);
    INSERT INTO settings (key, value) VALUES ('church_name', '"Test Church"');`);
  for (const [key, role, campuses, flag] of [['admin', 'admin', null, 0], ['flagged', 'volunteer', null, 1], ['vol', 'volunteer', null, 0], ['northAdmin', 'admin', '[1]', 0]]) {
    const id = Number(db.prepare('INSERT INTO users (email, role, campus_ids, site_editor) VALUES (?, ?, ?, ?)').run(`${key}@mb.org`, role, campuses, flag).lastInsertRowid);
    startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies[key] = v.split(';')[0]; } }, id);
  }
});
after(() => { server.close(); fs.rmSync(upDir, { recursive: true, force: true }); });

async function api(who, method, url, body, headers = {}) {
  const res = await fetch(base + '/api' + url, { method, headers: { 'content-type': 'application/json', 'x-mb': '1', ...headers, ...(cookies[who] ? { cookie: cookies[who] } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text() };
}
// A save the way the screen makes it: with the version it last read (unless the test says otherwise).
async function putMenu(who, body) {
  const rev = body.rev !== undefined ? body.rev : (await api(who, 'GET', '/site/menu')).data.rev;
  return api(who, 'PUT', '/site/menu', { ...body, rev });
}
const page = (id) => ({ type: 'page', id });
const audits = (action) => db.prepare('SELECT detail, user_id FROM audit_log WHERE action = ? ORDER BY id').all(action).map((a) => ({ ...JSON.parse(a.detail), user_id: a.user_id }));

test('who may use the menu routes: signed out 401, no switch 403, campus-limited admin 403, the switch or an admin 200', async () => {
  assert.equal((await api(null, 'GET', '/site/menu')).status, 401);
  assert.equal((await api(null, 'PUT', '/site/menu', { items: [] })).status, 401);
  for (const who of ['vol', 'northAdmin']) {
    assert.equal((await api(who, 'GET', '/site/menu')).status, 403, who);
    assert.equal((await api(who, 'PUT', '/site/menu', { items: [] })).status, 403, who);
    assert.equal((await api(who, 'POST', '/site/pages/1/duplicate')).status, 403, who);
  }
  for (const who of ['admin', 'flagged']) assert.equal((await api(who, 'GET', '/site/menu')).status, 200, who);
});

test('writes need the x-mb header', async () => {
  const res = await fetch(`${base}/api/site/menu`, { method: 'PUT', headers: { 'content-type': 'application/json', cookie: cookies.admin }, body: JSON.stringify({ items: [] }) });
  assert.equal(res.status, 403);
});

test('before anything is stored: an empty site has an empty menu, and the starter pages get a sensible one', async () => {
  const empty = await api('admin', 'GET', '/site/menu');
  assert.deepEqual(empty.data.items, []);
  assert.equal(empty.data.stored, false);
  assert.equal((await api('admin', 'POST', '/site/starter')).status, 201);
  const r = await api('admin', 'GET', '/site/menu');
  assert.equal(r.data.stored, false);
  assert.equal(r.data.items.length, 6, 'the first six main pages');
  assert.ok(r.data.items.every((i) => i.type === 'page'));
  assert.ok(r.data.home_id > 0 && !r.data.items.some((i) => i.id === r.data.home_id), 'Home is always first and is never in the list');
  assert.deepEqual(r.data.limits, { top: 6, folder: 6, label: 40, key: 12 });
  const list = (await api('admin', 'GET', '/site/pages')).data;
  for (const p of list) ids[p.slug || 'home'] = p.id;
});

test('saving a menu with a folder: stored, read back in order, audited', async () => {
  const items = [page(ids['plan-your-visit']), { type: 'folder', key: 'aboutus', label: 'About us', children: [ids.about, ids.ministries] }, page(ids.contact)];
  const put = await putMenu('admin', { items });
  assert.equal(put.status, 200);
  assert.deepEqual(put.data.items, items);
  const got = (await api('flagged', 'GET', '/site/menu')).data;
  assert.equal(got.stored, true);
  assert.deepEqual(got.items, items);
  const a = audits('site.menu').at(-1);
  assert.equal(a.action, 'update');
  assert.equal(a.pages, 4);
  assert.deepEqual(a.folders, ['About us']);
  assert.deepEqual(a.ids, [ids['plan-your-visit'], ids.about, ids.ministries, ids.contact]);
  assert.ok(Array.isArray(a.was_ids));
});

test('the menu is checked strictly, and a refused save changes nothing', async () => {
  const before = (await api('admin', 'GET', '/site/menu')).data.items;
  const bad = [
    ['not a list', { items: 'x' }],
    ['an unknown page', { items: [page(99999)] }],
    ['a page that is Home', { items: [page(ids.home)] }],
    ['a page listed twice', { items: [page(ids.kids), { type: 'folder', key: 'k', label: 'F', children: [ids.kids] }] }],
    ['a folder inside a folder', { items: [{ type: 'folder', key: 'k', label: 'F', children: [{ type: 'folder', key: 'j', label: 'G', children: [] }] }] }],
    ['an item that is neither', { items: [{ type: 'link', id: ids.kids }] }],
    ['a folder name that is an object', { items: [{ type: 'folder', key: 'k', label: {}, children: [] }] }],
    ['a folder name that is a number', { items: [{ type: 'folder', key: 'k', label: 123, children: [] }] }],
    ['a folder with no name', { items: [{ type: 'folder', key: 'k', label: '  ', children: [] }] }],
    ['a folder name that is too long', { items: [{ type: 'folder', key: 'k', label: 'x'.repeat(41), children: [] }] }],
    ['two folders with one id', { items: [{ type: 'folder', key: 'k', label: 'A', children: [] }, { type: 'folder', key: 'k', label: 'B', children: [] }] }],
    ['a folder without a list', { items: [{ type: 'folder', key: 'k', label: 'A' }] }],
    ['a page id that is text', { items: [{ type: 'page', id: String(ids.kids) }] }],
  ];
  for (const [name, body] of bad) {
    const r = await putMenu('admin', body);
    assert.equal(r.status, 400, name);
    assert.ok(typeof r.data.error === 'string' && r.data.error.length > 5, name);
  }
  assert.deepEqual((await api('admin', 'GET', '/site/menu')).data.items, before);
});

test('limits: six items at the top level, six pages in a folder', async () => {
  const slugs = ['plan-your-visit', 'times-and-locations', 'kids', 'ministries', 'about', 'watch', 'give'];
  const seven = slugs.map((s) => page(ids[s]));
  assert.equal((await putMenu('admin', { items: seven })).status, 400);
  assert.equal((await putMenu('admin', { items: seven.slice(0, 6) })).status, 200);
  const folder = { type: 'folder', key: 'big', label: 'Big', children: slugs.map((s) => ids[s]) };
  assert.equal((await putMenu('admin', { items: [folder] })).status, 400);
  folder.children.pop();
  assert.equal((await putMenu('admin', { items: [folder] })).status, 200);
});

test('reorder: the saved order is the order read back, and a folder keeps its pages', async () => {
  const a = [page(ids.kids), page(ids.give), { type: 'folder', key: 'more', label: 'More', children: [ids.watch] }];
  await putMenu('admin', { items: a });
  const b = [{ type: 'folder', key: 'more', label: 'More', children: [ids.watch, ids.kids] }, page(ids.give)];
  assert.equal((await putMenu('admin', { items: b })).status, 200);
  assert.deepEqual((await api('admin', 'GET', '/site/menu')).data.items, b);
  assert.equal(audits('site.menu').at(-1).was, 3);
});

test('a folder key that is not safe is replaced, and a missing one is made', async () => {
  const r = await putMenu('admin', { items: [{ type: 'folder', key: '<b>x</b>', label: 'One', children: [] }, { type: 'folder', label: 'Two', children: [] }] });
  assert.equal(r.status, 200);
  assert.ok(r.data.items.every((f) => /^[a-z0-9]{1,12}$/.test(f.key)));
  assert.notEqual(r.data.items[0].key, r.data.items[1].key);
});

test('duplicate: a copy with its own address, not published, not in the menu; Home and deleted pages cannot be copied', async () => {
  const src = (await api('admin', 'GET', `/site/pages/${ids.kids}`)).data;
  const r = await api('admin', 'POST', `/site/pages/${ids.kids}/duplicate`);
  assert.equal(r.status, 201);
  assert.equal(r.data.slug, `${src.slug}-copy`);
  assert.equal(r.data.title, `${src.title} (copy)`);
  const copy = (await api('admin', 'GET', `/site/pages/${r.data.id}`)).data;
  assert.deepEqual(copy.draft, src.draft);
  assert.equal(copy.published, false);
  assert.equal(copy.nav.show, false);
  const again = await api('admin', 'POST', `/site/pages/${ids.kids}/duplicate`);
  assert.equal(again.data.slug, `${src.slug}-copy-2`);
  assert.ok(!(await api('admin', 'GET', '/site/menu')).data.items.some((i) => i.id === r.data.id));
  assert.equal((await api('admin', 'POST', `/site/pages/${ids.home}/duplicate`)).status, 400);
  assert.equal((await api('admin', 'POST', '/site/pages/99999/duplicate')).status, 404);
  const gone = await api('admin', 'POST', `/site/pages/${ids.contact}/duplicate`);
  await api('admin', 'DELETE', `/site/pages/${gone.data.id}`);
  assert.equal((await api('admin', 'POST', `/site/pages/${gone.data.id}/duplicate`)).status, 400);
  const a = audits('site.page').filter((x) => x.action === 'duplicate');
  assert.equal(a[0].from, ids.kids);
  assert.equal(a[0].id, r.data.id);
});

test('deleting a page takes it out of the menu; restoring brings it back to "not in the menu"', async () => {
  await putMenu('admin', { items: [page(ids.about), { type: 'folder', key: 'f', label: 'F', children: [ids.give, ids.watch] }] });
  assert.equal((await api('admin', 'DELETE', `/site/pages/${ids.give}`)).status, 200);
  let m = (await api('admin', 'GET', '/site/menu')).data.items;
  assert.deepEqual(m, [page(ids.about), { type: 'folder', key: 'f', label: 'F', children: [ids.watch] }]);
  assert.equal((await api('admin', 'POST', `/site/pages/${ids.give}/restore`)).status, 200);
  m = (await api('admin', 'GET', '/site/menu')).data.items;
  assert.ok(!JSON.stringify(m).includes(`${ids.give}`), 'a restored page is not put back in the menu');
  // A deleted page cannot be saved into the menu either.
  await api('admin', 'DELETE', `/site/pages/${ids.give}`);
  assert.equal((await putMenu('admin', { items: [page(ids.give)] })).status, 400);
  assert.equal((await api('admin', 'DELETE', `/site/pages/${ids.home}`)).status, 400, 'Home stays');
  assert.ok(audits('site.page').some((x) => x.action === 'delete' && x.id === ids.give));
});

test('a folder name is only ever text: SQL and HTML in it do nothing (the screen escapes it)', async () => {
  const r = await putMenu('admin', { items: [{ type: 'folder', key: 'x', label: "<b>x</b>'; DROP TABLE site_pages;--", children: [] }] });
  assert.equal(r.status, 200);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM site_pages').get().n > 5, true);
  assert.equal(r.data.items[0].label, "<b>x</b>'; DROP TABLE site_pages;--".slice(0, 40));
});

test('moves on the menu (the rules the screen uses)', () => {
  const names = { 1: 'One', 2: 'Two', 3: 'Three', 4: 'Four' };
  const items = [page(1), { type: 'folder', key: 'f', label: 'F', children: [2, 3] }, page(4)];
  // up and down
  let r = M.moveBy(items, page(4), -1, names);
  assert.deepEqual(r.items.map((i) => i.type === 'folder' ? 'f' : i.id), [1, 4, 'f']);
  assert.match(r.said, /Four moved to position 2 of 3/);
  assert.match(M.moveBy(items, page(1), -1).error, /already first/);
  assert.match(M.moveBy(items, page(3), 1).error, /already last in “F”/);
  assert.deepEqual(M.moveBy(items, { type: 'folder', key: 'f' }, 1).items.map((i) => i.type === 'folder' ? 'f' : i.id), [1, 4, 'f']);
  // into and out of a folder
  r = M.place(items, page(1), 'f', 1, names);
  assert.deepEqual(r.items[0].children, [2, 1, 3]);
  assert.match(r.said, /One moved into “F”/);
  r = M.place(items, page(2), null, 0, names);
  assert.deepEqual(r.items.map((i) => i.type === 'folder' ? 'f' : i.id), [2, 1, 'f', 4]);
  // dropping lower in the same list lands where the line was drawn
  r = M.place(items, page(1), null, 3);
  assert.deepEqual(r.items.map((i) => i.type === 'folder' ? 'f' : i.id), ['f', 4, 1]);
  // a folder cannot go inside a folder; the original is never changed
  assert.match(M.place(items, { type: 'folder', key: 'f' }, 'f', 0).error, /inside another folder/);
  assert.equal(items.length, 3);
  assert.deepEqual(items[1].children, [2, 3]);
  // show and hide
  assert.deepEqual(M.flatIds(M.removeFromMenu(items, 2).items), [1, 3, 4]);
  assert.deepEqual(M.flatIds(M.addToMenu(items, 9).items), [1, 2, 3, 4, 9]);
  // folders
  assert.match(M.addFolder(items, '   ').error, /name/);
  assert.equal(M.addFolder(items, '  Visit   us ').items.at(-1).label, 'Visit us');
  assert.deepEqual(M.flatIds(M.removeFolder(items, 'f').items), [1, 4]);
  assert.equal(M.renameFolder(items, 'f', 'New').items[1].label, 'New');
});

test('the menu rules say no kindly at the limits', () => {
  const six = [1, 2, 3, 4, 5, 6].map(page);
  assert.match(M.addToMenu(six, 7).error, /room for 7 items, Home included/);
  assert.match(M.addFolder(six, 'More').error, /room for 7 items/);
  const full = [{ type: 'folder', key: 'f', label: 'Full', children: [1, 2, 3, 4, 5, 6] }, page(7)];
  assert.match(M.place(full, page(7), 'f', 0).error, /“Full” can hold 6 pages/);
});

test('two saves from the same version: the second is refused (409) and the first stays', async () => {
  const rev = (await api('admin', 'GET', '/site/menu')).data.rev;
  const a = await api('admin', 'PUT', '/site/menu', { items: [page(ids.kids)], rev });
  assert.equal(a.status, 200);
  assert.equal(a.data.rev, rev + 1);
  const b = await api('flagged', 'PUT', '/site/menu', { items: [page(ids.about)], rev });
  assert.equal(b.status, 409);
  assert.equal(b.data.rev, rev + 1);
  assert.deepEqual((await api('admin', 'GET', '/site/menu')).data.items, [page(ids.kids)]);
  assert.equal((await api('admin', 'PUT', '/site/menu', { items: [] })).status, 400, 'a save without a version is refused');
});

test('the settings audit line lists only real setting keys', async () => {
  const r = await api('admin', 'PATCH', '/settings', { church_name: 'Test Church', 'x<script>': 1, evil: 'y' });
  assert.ok(r.status < 500);
  const last = db.prepare("SELECT detail FROM audit_log WHERE action = 'settings.update' ORDER BY id DESC LIMIT 1").get();
  assert.ok(last, 'an audit line was written');
  assert.ok(/church_name/.test(last.detail) && !/script|evil/.test(last.detail), last.detail);
});
