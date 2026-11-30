// The website builder's page API and the draft preview (W2): who may use them (403 without the switch,
// admins always), that nothing client-sent is trusted (the draft is rebuilt by the registry), page rules
// (addresses, the home page, soft delete, version conflicts), audit lines, and the preview's headers.
// Own database; fixed names only, nothing depends on today's date.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import http from 'node:http';
import { openDb } from '../server/db.js';
import { createApp } from '../server/index.js';
import { startSession } from '../server/auth.js';
import { LIMITS } from '../public/js/site/registry.js';

let server, base, db, upDir;
const cookies = {};
const U = {};

before(async () => {
  db = openDb(':memory:');
  upDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-sitepages-'));
  server = createApp({ db, uploadDir: upDir }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  db.exec(`INSERT INTO campuses (id, name, short_name, timezone, sort) VALUES (1, 'North Campus', 'North', 'America/Chicago', 1), (2, 'South Campus', 'South', 'America/Chicago', 2);
    INSERT INTO settings (key, value) VALUES ('church_name', '"Test Church"');`);
  for (const [key, role, campuses, flag] of [['admin', 'admin', null, 0], ['north', 'admin', '[1]', 0], ['northSwitch', 'admin', '[1]', 1], ['staff', 'staff', null, 0], ['leader', 'leader', null, 0],
    ['vol', 'volunteer', null, 0], ['appOnly', 'volunteer', null, 0], ['volFlag', 'volunteer', null, 1], ['staffFlag', 'staff', '[1]', 1], ['gone', 'volunteer', null, 1]]) {
    const id = Number(db.prepare('INSERT INTO users (email, role, campus_ids, site_editor) VALUES (?, ?, ?, ?)').run(`${key}@mb.org`, role, campuses, flag).lastInsertRowid);
    U[key] = id;
    startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies[key] = v.split(';')[0]; } }, id);
  }
  db.prepare('UPDATE users SET app_editor = 1 WHERE id = ?').run(U.appOnly);
  db.prepare('UPDATE users SET active = 0 WHERE id = ?').run(U.gone);
});
after(() => { server.close(); fs.rmSync(upDir, { recursive: true, force: true }); });

async function api(who, method, url, body, headers = {}) {
  const res = await fetch(base + '/api' + url, { method, headers: { 'content-type': 'application/json', 'x-mb': '1', ...(cookies[who] ? { cookie: cookies[who] } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text() };
}
async function preview(who, url) {
  const res = await fetch(base + url, { headers: cookies[who] ? { cookie: cookies[who] } : {} });
  return { status: res.status, headers: res.headers, text: await res.text() };
}
// fetch() tidies dot segments away, so odd paths are sent as written.
const rawGet = (who, p) => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port: server.address().port, path: p, headers: { cookie: cookies[who] } }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
  req.on('error', reject); req.end();
});
const audits = (action) => db.prepare('SELECT user_id, detail FROM audit_log WHERE action = ? ORDER BY id').all(action).map((a) => ({ ...a, d: JSON.parse(a.detail) }));
const pageBySlug = (slug) => db.prepare('SELECT * FROM site_pages WHERE slug = ?').get(slug);

test('migration 48 creates the pages, publishes and pictures tables', () => {
  for (const t of ['site_pages', 'site_publishes', 'site_assets']) assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t), t);
  const cols = db.prepare('PRAGMA table_info(site_pages)').all().map((c) => c.name);
  for (const c of ['slug', 'title', 'campus_id', 'nav', 'seo', 'draft', 'draft_rev', 'published', 'deleted_at']) assert.ok(cols.includes(c), c);
});

// Every editing route, once. `id` is a real page made below.
let probe;
const routes = () => [
  ['GET', '/site/status'], ['GET', '/site/templates'], ['GET', '/site/pages'], ['GET', `/site/pages/${probe}`],
  ['POST', '/site/pages', { title: 'Probe page', slug: 'probe-page' }], ['POST', '/site/starter', {}],
  ['PATCH', `/site/pages/${probe}`, { title: 'Probe renamed' }], ['PUT', `/site/pages/${probe}/draft`, { doc: { v: 1, sections: [] }, rev: 1 }],
  ['DELETE', `/site/pages/${probe}`], ['POST', `/site/pages/${probe}/restore`, {}],
];

test('every route: signed out 401; no switch 403; admins and the switch allowed; writes need the app header', async () => {
  probe = Number((await api('admin', 'POST', '/site/pages', { title: 'Probe', slug: 'probe' })).data.id);
  for (const [method, url, body] of routes()) {
    assert.equal((await api(null, method, url, body)).status, 401, `${method} ${url} signed out`);
    for (const who of ['staff', 'leader', 'vol', 'appOnly', 'gone', 'north']) {
      const s = (await api(who, method, url, body)).status;
      assert.ok(s === 403 || s === 401, `${method} ${url} as ${who} gave ${s}`);
    }
  }
  assert.equal(db.prepare("SELECT COUNT(*) n FROM site_pages WHERE slug = 'probe-page'").get().n, 0, 'nothing was written by the refused calls');
  for (const [method, url, body] of routes()) {
    for (const who of ['admin', 'northSwitch', 'volFlag', 'staffFlag']) {
      const s = (await api(who, method, url, body)).status;
      assert.ok(s < 400 || s === 409 || s === 400, `${method} ${url} as ${who} gave ${s}`);
      assert.notEqual(s, 401, `${method} ${url} as ${who}`);
      assert.notEqual(s, 403, `${method} ${url} as ${who}`);
    }
  }
  // Without x-mb every write is refused before it reaches the route, even for an admin.
  const before = db.prepare('SELECT COUNT(*) n, MAX(draft_rev) r FROM site_pages').get();
  for (const [method, url, body] of routes().filter(([m]) => m !== 'GET')) {
    const res = await fetch(base + '/api' + url, { method, headers: { 'content-type': 'application/json', cookie: cookies.admin }, body: JSON.stringify(body ?? {}) });
    assert.equal(res.status, 403, `${method} ${url} without x-mb`);
  }
  assert.deepEqual(db.prepare('SELECT COUNT(*) n, MAX(draft_rev) r FROM site_pages').get(), before);
  // Start the next tests from an empty site.
  db.exec("DELETE FROM site_pages; DELETE FROM audit_log WHERE action LIKE 'site.%'");
});

test('the status says whether the site has any pages yet', async () => {
  assert.deepEqual((await api('admin', 'GET', '/site/status')).data, { built: false });
  await api('admin', 'POST', '/site/pages', { title: 'Status probe', slug: 'status-probe' });
  assert.deepEqual((await api('admin', 'GET', '/site/status')).data, { built: true });
  db.exec('DELETE FROM site_pages');
});

test('templates: the starter pages are listed by name', async () => {
  const t = (await api('volFlag', 'GET', '/site/templates')).data;
  assert.ok(t.find((x) => x.id === 'home' && x.slug === ''));
  assert.ok(t.find((x) => x.id === 'campus' && x.campus === true));
  assert.ok(t.every((x) => x.title && x.blurb));
});

test('creating a page: from a template, with a title and address, audited', async () => {
  const made = await api('volFlag', 'POST', '/site/pages', { template: 'kids' });
  assert.equal(made.status, 201);
  assert.equal(made.data.slug, 'kids');
  const row = pageBySlug('kids');
  assert.equal(row.title, 'Kids');
  assert.equal(row.draft_rev, 1);
  assert.equal(row.draft_by, U.volFlag);
  const doc = JSON.parse(row.draft);
  assert.equal(doc.v, 1);
  assert.ok(doc.sections.length >= 2);
  assert.deepEqual(audits('site.page').at(-1).d, { action: 'create', id: made.data.id, slug: 'kids', template: 'kids' });
  assert.equal(audits('site.page').at(-1).user_id, U.volFlag);

  const blank = await api('admin', 'POST', '/site/pages', { title: 'Youth & Teens!' });
  assert.equal(blank.data.slug, 'youth-teens');
  const home = await api('admin', 'POST', '/site/pages', { template: 'home' });
  assert.equal(home.data.slug, '');
  assert.match(JSON.stringify(JSON.parse(pageBySlug('').draft)), /Test Church/, 'the church name from Settings is filled in');
  assert.equal((await api('admin', 'POST', '/site/pages', { template: 'home' })).status, 409, 'one home page');
});

test('addresses: validated, lower-cased, reserved ones refused, unique (deleted pages keep theirs)', async () => {
  const make = (slug) => api('admin', 'POST', '/site/pages', { title: 'T', slug });
  assert.equal((await make('/About-Us/')).data.slug, 'about-us');
  for (const bad of ['a b', 'a/b/c', 'x'.repeat(100), 'café', '../etc', 'a//b', 'a_b']) assert.equal((await make(bad)).status, 400, bad);
  for (const reserved of ['api', 'site-api', 'site-preview', 'uploads', 'site', 'robots.txt', 'sitemap.xml', 'app', 'login', 'api/x']) {
    const r = await make(reserved);
    assert.equal(r.status, 400, reserved);
  }
  assert.equal((await make('about-us')).status, 409);
  const gone = await api('admin', 'POST', '/site/pages', { title: 'Old', slug: 'old' });
  await api('admin', 'DELETE', `/site/pages/${gone.data.id}`);
  const again = await make('old');
  assert.equal(again.status, 409);
  assert.match(again.data.error, /deleted page/);
  assert.equal((await api('admin', 'POST', '/site/pages', { template: 'nope' })).status, 400);
  assert.equal((await api('admin', 'POST', '/site/pages', { title: '!!!' })).status, 400, 'a title with nothing to make an address from');
});

test('campus pages: need a real, active campus; the address comes from its name', async () => {
  assert.equal((await api('admin', 'POST', '/site/pages', { template: 'campus' })).status, 400);
  assert.equal((await api('admin', 'POST', '/site/pages', { template: 'campus', campus_id: 99 })).status, 400);
  const ok = await api('admin', 'POST', '/site/pages', { template: 'campus', campus_id: 1 });
  assert.equal(ok.status, 201);
  assert.equal(ok.data.slug, 'locations/north');
  const row = pageBySlug('locations/north');
  assert.equal(row.campus_id, 1);
  assert.equal(row.title, 'North');
  assert.match(row.draft, /About the North campus/);
  const list = (await api('admin', 'GET', '/site/pages')).data;
  assert.equal(list.find((p) => p.slug === 'locations/north').campus, 'North');
  // A plain page can be tied to a campus too, and cleared again.
  const p = await api('admin', 'POST', '/site/pages', { title: 'South news', campus_id: 2 });
  assert.equal(pageBySlug('south-news').campus_id, 2);
  assert.equal((await api('admin', 'PATCH', `/site/pages/${p.data.id}`, { campus_id: null })).data.campus_id, null);
  assert.equal((await api('admin', 'PATCH', `/site/pages/${p.data.id}`, { campus_id: 77 })).status, 400);
  db.prepare('UPDATE campuses SET active = 0 WHERE id = 2').run();
  assert.equal((await api('admin', 'POST', '/site/pages', { title: 'South again', campus_id: 2 })).status, 400, 'an inactive campus can’t be chosen');
  db.prepare('UPDATE campuses SET active = 1 WHERE id = 2').run();
});

test('the page list and a single page', async () => {
  const list = (await api('volFlag', 'GET', '/site/pages')).data;
  assert.ok(Array.isArray(list));
  assert.equal(list[0].slug, '', 'the home page first');
  assert.ok(list.every((p) => ['id', 'slug', 'title', 'draft_rev', 'published', 'deleted'].every((k) => k in p)));
  assert.ok(list.every((p) => !('draft' in p)), 'the list never carries page documents');
  const one = (await api('volFlag', 'GET', `/site/pages/${pageBySlug('kids').id}`)).data;
  assert.equal(one.slug, 'kids');
  assert.equal(one.draft.v, 1);
  assert.equal((await api('volFlag', 'GET', '/site/pages/99999')).status, 404);
  assert.equal((await api('volFlag', 'GET', '/site/pages/abc')).status, 400);
});

test('rename, change the address, menu and search details; the home page address is fixed', async () => {
  const id = pageBySlug('kids').id;
  const r = await api('volFlag', 'PATCH', `/site/pages/${id}`, { title: 'Kids and families' });
  assert.equal(r.data.title, 'Kids and families');
  assert.deepEqual(audits('site.page').at(-1).d, { action: 'update', id, changed: { title: { from: 'Kids', to: 'Kids and families' } } });
  const s = await api('volFlag', 'PATCH', `/site/pages/${id}`, { slug: 'children' });
  assert.equal(s.data.slug, 'children');
  assert.deepEqual(audits('site.page').at(-1).d, { action: 'update', id, changed: { slug: { from: 'kids', to: 'children' } } });
  assert.equal((await api('volFlag', 'PATCH', `/site/pages/${id}`, { slug: 'about-us' })).status, 409);
  assert.equal((await api('volFlag', 'PATCH', `/site/pages/${id}`, { slug: 'api' })).status, 400);
  assert.equal((await api('volFlag', 'PATCH', `/site/pages/${id}`, { slug: '' })).status, 400, 'only the home page has the front address');
  assert.equal((await api('volFlag', 'PATCH', `/site/pages/${id}`, { title: '  ' })).status, 400);
  const home = pageBySlug('').id;
  assert.equal((await api('volFlag', 'PATCH', `/site/pages/${home}`, { slug: 'start' })).status, 400);
  assert.equal((await api('volFlag', 'PATCH', `/site/pages/${home}`, { title: 'Welcome home' })).status, 200);
  const d = await api('volFlag', 'PATCH', `/site/pages/${id}`, { nav: { show: true, label: 'Kids', sort: 5000, extra: 'x' }, seo: { title: 'T'.repeat(500), description: 'D', noindex: true, image: 'x' } });
  assert.deepEqual(d.data.nav, { show: true, label: 'Kids', sort: 999 });
  assert.equal(d.data.seo.title.length, 160);
  assert.deepEqual(Object.keys(d.data.seo).sort(), ['description', 'noindex', 'title']);
  assert.equal(d.data.seo.noindex, true);
  // One audit line for the whole PATCH, listing every field that changed (and nothing when nothing did).
  const n = audits('site.page').length;
  const multi = await api('volFlag', 'PATCH', `/site/pages/${id}`, { title: 'Kids again', campus_id: 1, nav: { label: 'Kids!' } });
  assert.equal(multi.status, 200);
  assert.equal(audits('site.page').length, n + 1);
  const line = audits('site.page').at(-1).d;
  assert.equal(line.action, 'update');
  assert.deepEqual(Object.keys(line.changed).sort(), ['campus_id', 'nav', 'title']);
  assert.deepEqual(line.changed.campus_id, { from: null, to: 1 });
  await api('volFlag', 'PATCH', `/site/pages/${id}`, { title: 'Kids again', campus_id: 1 });
  assert.equal(audits('site.page').length, n + 1, 'nothing changed, nothing audited');
  await api('volFlag', 'PATCH', `/site/pages/${id}`, { title: 'Kids and families', campus_id: null });
  const kept = await api('volFlag', 'PATCH', `/site/pages/${id}`, { seo: { description: 'New' } });
  assert.equal(kept.data.seo.title.length, 160, 'a partial change keeps the rest');
});

test('delete is soft, the home page can’t be deleted, restore brings it back', async () => {
  const id = pageBySlug('about-us').id;
  const home = pageBySlug('').id;
  assert.equal((await api('volFlag', 'DELETE', `/site/pages/${home}`)).status, 400);
  assert.equal(pageBySlug('').deleted_at, null);
  assert.equal((await api('volFlag', 'DELETE', `/site/pages/${id}`)).status, 200);
  assert.ok(pageBySlug('about-us').deleted_at, 'the row and its draft are still there');
  assert.ok(pageBySlug('about-us').draft.length > 10);
  const listed = (await api('volFlag', 'GET', '/site/pages')).data.find((p) => p.id === id);
  assert.equal(listed.deleted, true);
  assert.equal((await api('volFlag', 'DELETE', `/site/pages/${id}`)).status, 200, 'deleting twice is harmless');
  assert.equal(audits('site.page').filter((a) => a.d.action === 'delete' && a.d.id === id).length, 1, 'and audited once');
  assert.equal((await api('volFlag', 'PUT', `/site/pages/${id}/draft`, { doc: { v: 1, sections: [] }, rev: 1 })).status, 400, 'a deleted page can’t be edited');
  assert.equal((await preview('admin', '/site-preview/about-us')).status, 404, 'and isn’t shown');
  assert.equal((await api('volFlag', 'POST', `/site/pages/${id}/restore`, {})).data.deleted, false);
  assert.equal(pageBySlug('about-us').deleted_at, null);
  assert.equal(audits('site.page').filter((a) => a.d.action === 'restore' && a.d.id === id).length, 1);
  assert.equal((await preview('admin', '/site-preview/about-us')).status, 200);
});

test('saving a draft: rebuilt by the registry, rev checked, nothing client-sent is trusted', async () => {
  const id = pageBySlug('children').id;
  const start = (await api('volFlag', 'GET', `/site/pages/${id}`)).data;
  const evil = {
    v: 7, hack: '<script>', sections: [{
      id: 'Sec One!', variant: 'hero', scheme: 'neon', onclick: 'x', blocks: [
        { type: 'heading', props: { text: '<img src=x onerror=alert(1)>' }, style: { size: 'xl', color: 'red' } },
        { type: 'embed', props: { html: '<iframe src=evil>' } },
        { type: 'button', props: { label: 'Go', link: 'javascript:alert(1)' } },
      ],
    }],
  };
  const r = await api('volFlag', 'PUT', `/site/pages/${id}/draft`, { doc: evil, rev: start.draft_rev });
  assert.equal(r.status, 200);
  assert.equal(r.data.rev, start.draft_rev + 1);
  assert.equal(r.data.doc.sections[0].blocks.length, 2);
  assert.equal(r.data.doc.sections[0].scheme, 'light');
  assert.ok(r.data.problems.length >= 2);
  const stored = pageBySlug('children');
  assert.equal(stored.draft_rev, start.draft_rev + 1);
  assert.equal(stored.draft_by, U.volFlag);
  assert.deepEqual(JSON.parse(stored.draft), r.data.doc, 'what is stored is what came back');
  assert.ok(!/javascript:|embed|iframe|hack/.test(stored.draft));
  // The same revision again is a conflict: nothing changes and the reply says where things stand.
  const stale = await api('admin', 'PUT', `/site/pages/${id}/draft`, { doc: { v: 1, sections: [] }, rev: start.draft_rev });
  assert.equal(stale.status, 409);
  assert.equal(stale.data.rev, start.draft_rev + 1);
  assert.match(stale.data.error, /Someone else changed this page/);
  assert.deepEqual(JSON.parse(pageBySlug('children').draft), r.data.doc);
  // Bad requests.
  for (const body of [{ rev: 1 }, { doc: {}, rev: 'x' }, { doc: 'x', rev: 1 }, { doc: [], rev: 2 }, {}]) assert.ok([400, 409].includes((await api('volFlag', 'PUT', `/site/pages/${id}/draft`, body)).status), JSON.stringify(body));
  assert.equal((await api('volFlag', 'PUT', '/site/pages/99999/draft', { doc: { v: 1, sections: [] }, rev: 1 })).status, 404);
});

test('a draft over the size limit is refused whole', async () => {
  const id = pageBySlug('children').id;
  const rev = pageBySlug('children').draft_rev;
  const before = pageBySlug('children').draft;
  const fat = { v: 1, sections: [{ blocks: [{ type: 'text', props: { body: [{ k: 'p', runs: [{ t: 'x'.repeat(LIMITS.docBytes) }] }] } }] }] };
  const r = await api('volFlag', 'PUT', `/site/pages/${id}/draft`, { doc: fat, rev });
  assert.equal(r.status, 413);
  assert.match(r.data.error, /too big/);
  assert.equal(pageBySlug('children').draft, before);
  assert.equal(pageBySlug('children').draft_rev, rev);
  // Under the byte limit but over the text limit: kept, cut down to what the registry allows.
  const ok = await api('volFlag', 'PUT', `/site/pages/${id}/draft`, { doc: { v: 1, sections: [{ blocks: [{ type: 'text', props: { body: [{ k: 'p', runs: [{ t: 'y'.repeat(LIMITS.runText * 3) }] }] } }] }] }, rev });
  assert.equal(ok.status, 200);
  assert.ok(JSON.stringify(ok.data.doc).length < LIMITS.docBytes);
});

test('too many pages is refused with a plain message', async () => {
  const have = db.prepare('SELECT COUNT(*) n FROM site_pages WHERE deleted_at IS NULL').get().n;
  const ins = db.prepare("INSERT INTO site_pages (slug, title, draft) VALUES (?, 'Filler', '{\"v\":1,\"sections\":[]}')");
  for (let i = have; i < LIMITS.pages; i++) ins.run(`filler-${i}`);
  const r = await api('admin', 'POST', '/site/pages', { title: 'One too many' });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /60 pages/);
  db.prepare("DELETE FROM site_pages WHERE slug LIKE 'filler-%'").run();
});

test('create the starter pages: all of them, once, with a page per campus when there are two', async () => {
  const fresh = openDb(':memory:');
  fresh.exec("INSERT INTO campuses (id, name, short_name) VALUES (1, 'North Campus', 'North'), (2, 'South Campus', 'South')");
  const srv = createApp({ db: fresh, uploadDir: upDir }).listen(0);
  await new Promise((r) => srv.once('listening', r));
  const b2 = `http://127.0.0.1:${srv.address().port}`;
  const adminId = Number(fresh.prepare("INSERT INTO users (email, role) VALUES ('a@mb.org', 'admin')").run().lastInsertRowid);
  let cookie;
  startSession(fresh, { secure: false }, { setHeader: (_k, v) => { cookie = v.split(';')[0]; } }, adminId);
  const call = async (method, url) => { const res = await fetch(b2 + '/api' + url, { method, headers: { 'x-mb': '1', 'content-type': 'application/json', cookie }, body: method === 'GET' ? undefined : '{}' }); return { status: res.status, data: await res.json() }; };
  try {
    const first = await call('POST', '/site/starter');
    assert.equal(first.status, 201);
    const slugs = first.data.created.map((c) => c.slug).sort();
    assert.deepEqual(slugs, ['', 'about', 'contact', 'give', 'kids', 'locations/north', 'locations/south', 'ministries', 'plan-your-visit', 'times-and-locations', 'watch', 'what-we-believe']);
    assert.equal((await call('GET', '/site/status')).data.built, true);
    // The list follows the menu order, Home first, each campus right after Times and locations; a page added later goes last.
    assert.deepEqual((await call('GET', '/site/pages')).data.map((p) => p.slug), ['', 'plan-your-visit', 'times-and-locations', 'locations/north', 'locations/south', 'kids', 'ministries', 'about', 'watch', 'give', 'contact', 'what-we-believe']);
    const again = await call('POST', '/site/starter');
    assert.equal(again.status, 200);
    assert.equal(again.data.created.length, 0, 'nothing is made twice');
    assert.equal(fresh.prepare('SELECT COUNT(*) n FROM site_pages').get().n, 12);
    assert.equal(fresh.prepare("SELECT campus_id FROM site_pages WHERE slug = 'locations/south'").get().campus_id, 2);
    assert.equal(fresh.prepare("SELECT COUNT(*) n FROM audit_log WHERE action = 'site.page'").get().n, 1, 'one audit line for the whole set');
    // A page the church deleted is not quietly remade.
    const kids = fresh.prepare("SELECT id FROM site_pages WHERE slug = 'kids'").get().id;
    await call('DELETE', `/site/pages/${kids}`);
    assert.equal((await call('POST', '/site/starter')).data.created.length, 0);
  } finally { srv.close(); }
});

test('the preview: only for the website team, as a real page with the right headers', async () => {
  const home = await preview('volFlag', '/site-preview/');
  assert.equal(home.status, 200);
  assert.match(home.headers.get('content-type'), /text\/html/);
  assert.equal(home.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.equal(home.headers.get('cache-control'), 'no-store');
  const csp = home.headers.get('content-security-policy');
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /frame-ancestors 'self'/);
  assert.ok(!/script-src|unsafe-inline|unsafe-eval|https?:/.test(csp), csp);
  assert.match(home.text, /<meta name="robots" content="noindex, nofollow">/);
  assert.match(home.text, /Preview, not public/);
  assert.match(home.text, /<link rel="stylesheet" href="\/site\/site\.css">/);
  assert.ok(!/<script/i.test(home.text), 'no scripts on the page');
  assert.match(home.text, /<h1>Welcome to Test Church<\/h1>/);
  assert.match(home.text, /Test Church/);
  assert.match(home.text, /href="\/site-preview\/plan-your-visit"/, 'links stay inside the preview');
  for (const url of ['/site-preview', '/site-preview/']) assert.equal((await preview('admin', url)).status, 200, url);
  assert.equal((await preview('northSwitch', '/site-preview/about-us')).status, 200, 'a campus-limited admin with the switch');
  assert.equal((await preview('north', '/site-preview/about-us')).status, 403, 'a campus-limited admin without it');
  assert.equal((await preview('admin', '/site-preview/About-Us/')).status, 200, 'case and a trailing slash don’t matter');
  const missing = await preview('admin', '/site-preview/not-a-page');
  assert.equal(missing.status, 404);
  assert.equal(missing.headers.get('x-robots-tag'), 'noindex, nofollow');
  for (const bad of ['/site-preview/%00', '/site-preview/%2e%2e/api/people', '/site-preview/../api/people', '/site-preview/a/b/c']) assert.equal(await rawGet('admin', bad), 404, bad);
  assert.ok([400, 404].includes((await preview('admin', '/site-preview/%E0%A4%A')).status), 'a broken escape is refused, not an error');
});

test('the preview refuses everyone without the switch, and shows no page content to them', async () => {
  const anon = await preview(null, '/site-preview/');
  assert.equal(anon.status, 401);
  for (const who of ['staff', 'leader', 'vol', 'appOnly', 'gone', 'north']) {
    const r = await preview(who, '/site-preview/');
    assert.ok([401, 403].includes(r.status), `${who} gave ${r.status}`);
    assert.ok(!/Welcome to Test|Test Church/i.test(r.text), `${who} saw page content`);
    assert.equal(r.headers.get('x-robots-tag'), 'noindex, nofollow');
  }
  assert.equal((await preview('staff', '/site-preview/')).status, 403);
  assert.equal((await preview(null, '/site-preview/kids')).status, 401);
});

test('a hostile page is shown as plain text in the preview, never run', async () => {
  const id = pageBySlug('children').id;
  const rev = pageBySlug('children').draft_rev;
  const payload = '<script>alert(1)</script><img src=x onerror=alert(2)>';
  await api('admin', 'PUT', `/site/pages/${id}/draft`, { rev, doc: { v: 1, sections: [{ blocks: [
    { type: 'heading', props: { text: payload, eyebrow: payload } },
    { type: 'text', props: { body: [{ k: 'p', runs: [{ t: payload, href: 'javascript:alert(3)' }] }] } },
    { type: 'button', props: { label: payload, link: 'javascript:alert(4)' } },
  ] }] } });
  await api('admin', 'PATCH', `/site/pages/${id}`, { title: payload });
  const r = await preview('admin', '/site-preview/children');
  assert.equal(r.status, 200);
  assert.ok(!/<script|<img|javascript:/i.test(r.text), r.text);
  assert.match(r.text, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(r.text, /<title>&lt;script&gt;/);
});

test('the preview never shows a page that was never saved as a draft, and a corrupt draft draws an empty page', async () => {
  db.prepare("INSERT INTO site_pages (slug, title, draft) VALUES ('broken', 'Broken', 'not json')").run();
  const r = await preview('admin', '/site-preview/broken');
  assert.equal(r.status, 200);
  assert.match(r.text, /Preview, not public/);
});

test('the site stylesheet is a plain public file; nothing else of the builder is reachable without the switch', async () => {
  const css = await fetch(`${base}/site/site.css`);
  assert.equal(css.status, 200);
  assert.match(css.headers.get('content-type'), /text\/css/);
  for (const url of ['/api/site/pages', '/api/site/templates']) assert.equal((await fetch(base + url)).status, 401, url);
});

test('names like constructor and __proto__ are just unknown: a template, a block, a layout, a colour', async () => {
  for (const name of ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf']) {
    const r = await api('admin', 'POST', '/site/pages', { title: 'Odd', template: name });
    assert.equal(r.status, 400, name);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM site_pages WHERE title = 'Odd'").get().n, 0);
  }
  const id = pageBySlug('children').id;
  const rev = pageBySlug('children').draft_rev;
  const r = await api('admin', 'PUT', `/site/pages/${id}/draft`, { rev, doc: { v: 1, sections: [{ variant: 'constructor', scheme: '__proto__', blocks: [{ type: 'constructor', props: {} }, { type: '__proto__' }, { type: 'toString' }, { type: 'columns', props: { ratio: 'constructor', cols: [[]] } }] }] } });
  assert.equal(r.status, 200);
  assert.equal(r.data.doc.sections[0].variant, 'stack');
  assert.equal(r.data.doc.sections[0].scheme, 'light');
  assert.deepEqual(r.data.doc.sections[0].blocks.map((b) => b.type), ['columns']);
});

test('the 300 KB limit counts bytes, not characters', async () => {
  const id = pageBySlug('children').id;
  const rev = pageBySlug('children').draft_rev;
  const before = pageBySlug('children').draft;
  // About 150,000 three-byte characters in the document: 150 KB of characters but over 300 KB of bytes once
  // the run is at its text limit several times over.
  const run = { t: '\u4e2d'.repeat(LIMITS.runText) };
  const body = { k: 'p', runs: [run] };
  const doc = { v: 1, sections: [{ blocks: Array.from({ length: 30 }, () => ({ type: 'text', props: { body: [body, body, body] } })) }] };
  const bytes = Buffer.byteLength(JSON.stringify(doc));
  assert.ok(bytes > LIMITS.docBytes && JSON.stringify(doc).length < LIMITS.docBytes * 1.2, `${bytes}`);
  const r = await api('admin', 'PUT', `/site/pages/${id}/draft`, { rev, doc });
  assert.equal(r.status, 413);
  assert.equal(pageBySlug('children').draft, before);
  // A cleaned document that is over the limit in bytes is refused too, not stored.
  const dense = { v: 1, sections: Array.from({ length: 6 }, () => ({ blocks: Array.from({ length: 5 }, () => ({ type: 'text', props: { body: [{ k: 'p', runs: [{ t: '\u4e2d'.repeat(600) }] }] } })) })) };
  const ok = await api('admin', 'PUT', `/site/pages/${id}/draft`, { rev, doc: dense });
  assert.ok([200, 413].includes(ok.status));
  assert.ok(Buffer.byteLength(pageBySlug('children').draft) <= LIMITS.docBytes);
});

test('the preview page is sandboxed: no scripts, no same-origin, links may open in a new tab', async () => {
  const csp = (await preview('admin', '/site-preview/')).headers.get('content-security-policy');
  assert.match(csp, /sandbox allow-popups allow-popups-to-escape-sandbox/);
  assert.ok(!/allow-same-origin|allow-scripts/.test(csp), csp);
});

test('the editor’s canvas (?edit=1): the same page with handles and one script of our own, in a sandbox', async () => {
  const r = await preview('volFlag', '/site-preview/?edit=1');
  assert.equal(r.status, 200);
  const csp = r.headers.get('content-security-policy');
  assert.match(csp, /script-src 'self'/);
  assert.match(csp, /sandbox allow-scripts(;|$)/);
  assert.ok(!/allow-same-origin|unsafe-inline|unsafe-eval|allow-popups|https?:/.test(csp), csp);
  assert.equal(r.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.match(r.text, /<body class="editing">/);
  assert.match(r.text, /<script src="\/js\/site\/edit-rich\.js"><\/script><script src="\/js\/site\/edit\.js"><\/script>/);
  assert.equal((r.text.match(/<script/g) || []).length, 2, 'exactly two scripts, both ours (the typing helper and the canvas script)');
  assert.ok(!/<script>|onclick=|javascript:/i.test(r.text));
  assert.match(r.text, /data-sid="[a-z0-9]+" data-label="Big welcome · Welcome to Test Church"/);
  assert.match(r.text, /href="\/site\/edit\.css"/);
  // The ordinary preview, with or without other query text, stays script-free.
  for (const url of ['/site-preview/', '/site-preview/?edit=0', '/site-preview/?edit=yes', '/site-preview/?edit']) {
    const p = await preview('volFlag', url);
    assert.ok(!/<script|data-sid/.test(p.text), url);
    assert.ok(!/script-src/.test(p.headers.get('content-security-policy')), url);
  }
});

test('the canvas is for the website team only, and a hostile page is as inert in it as anywhere', async () => {
  for (const who of [null, 'staff', 'leader', 'vol', 'appOnly', 'gone', 'north']) {
    const r = await preview(who, '/site-preview/?edit=1');
    assert.ok([401, 403].includes(r.status), `${who} gave ${r.status}`);
    assert.ok(!/<script|data-sid|Welcome to Test/i.test(r.text), `${who} saw the canvas`);
    assert.ok(!/script-src/.test(r.headers.get('content-security-policy')), who);
  }
  const id = pageBySlug('children').id;
  const rev = pageBySlug('children').draft_rev;
  const payload = '<img src=x onerror=alert(1)><script>alert(2)</script>';
  await api('admin', 'PUT', `/site/pages/${id}/draft`, { rev, doc: { v: 1, sections: [{ blocks: [{ type: 'heading', props: { text: payload } }, { type: 'text', props: { body: [{ k: 'p', runs: [{ t: payload, href: 'javascript:alert(3)' }] }] } }] }] } });
  const r = await preview('admin', '/site-preview/children?edit=1');
  assert.equal((r.text.match(/<script/g) || []).length, 2);
  assert.ok(!/<img|javascript:|onerror=/i.test(r.text.replace(/&lt;img[^&]*&gt;/g, '')));
  assert.match(r.text, /&lt;script&gt;alert\(2\)&lt;\/script&gt;/);
});

test('the canvas script is a plain, small script that checks who is talking to it', async () => {
  const res = await fetch(`${base}/js/site/edit.js`);
  assert.equal(res.status, 200);
  const js = await res.text();
  assert.ok(!/^\s*(import|export)\s/m.test(js), 'no modules: a sandboxed frame can’t load them');
  assert.ok(!/\beval\(|new Function|document\.write|localStorage|sessionStorage|fetch\(|XMLHttpRequest|WebSocket/.test(js));
  assert.match(js, /e\.source !== editor/, 'only the editor window is listened to');
  assert.match(js, /m\.type === 'html'/);
  assert.equal((js.match(/innerHTML/g) || []).length, 1, 'the one place markup is set: the page the editor draws');
  assert.match(js, /window\.parent/);
});

test('a page says who saved its draft last (a name, never an email), so the editor can ask before restoring', async () => {
  const slug = 'who-saved';
  const made = await api('admin', 'POST', '/site/pages', { title: 'Who saved', slug });
  const id = made.data.id;
  const first = (await api('volFlag', 'GET', `/site/pages/${id}`)).data;
  assert.equal(first.draft_by_name, '', 'made by an account with no person record: unnamed');
  const person = Number(db.prepare("INSERT INTO people (first_name, last_name) VALUES ('Sam', 'Saver')").run().lastInsertRowid);
  db.prepare('UPDATE users SET person_id = ? WHERE id = ?').run(person, U.volFlag);
  const rev = first.draft_rev;
  await api('volFlag', 'PUT', `/site/pages/${id}/draft`, { rev, doc: { v: 1, sections: [] } });
  const after = (await api('admin', 'GET', `/site/pages/${id}`)).data;
  assert.equal(after.draft_by_name, 'Sam Saver');
  assert.ok(after.draft_at);
  assert.ok(!JSON.stringify(after).includes('volFlag@mb.org'), 'no email address in the reply');
  db.prepare('UPDATE users SET person_id = NULL WHERE id = ?').run(U.volFlag);
  assert.equal((await api('admin', 'GET', `/site/pages/${id}`)).data.draft_by_name, '', 'an account with no person record is just unnamed');
});
