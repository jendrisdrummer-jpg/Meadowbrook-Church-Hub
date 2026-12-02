// The Website space (R1): the Overview's data route and who may use it, the embedded preview used for its small
// pictures, and the space's menu (what is on it, where you are, what the Hub's search offers). Own database;
// fixed names only, nothing depends on today's date.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { openDb } from '../server/db.js';
import { createApp } from '../server/index.js';
import { startSession } from '../server/auth.js';
import { inSiteSpace, normalise, siteNav, sitePick, siteSearchItems, SITE_MENU, buildSiteMenu, THEME_SCREEN_ENABLED } from '../public/js/website/space.js';

let server, base, db, upDir;
const cookies = {};
const U = {};

before(async () => {
  db = openDb(':memory:');
  upDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-siteov-'));
  server = createApp({ db, uploadDir: upDir }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  db.exec(`INSERT INTO campuses (id, name, short_name, timezone, sort) VALUES (1, 'North Campus', 'North', 'America/Chicago', 1);
    INSERT INTO settings (key, value) VALUES ('church_name', '"Test Church"');
    INSERT INTO people (id, first_name, last_name) VALUES (900, 'Amy', 'Tester');`);
  for (const [key, role, campuses, flag, person] of [['admin', 'admin', null, 0, 900], ['northAdmin', 'admin', '[1]', 0, null], ['northFlag', 'admin', '[1]', 1, null], ['vol', 'volunteer', null, 0, null], ['volFlag', 'volunteer', null, 1, null]]) {
    const id = Number(db.prepare('INSERT INTO users (email, role, campus_ids, site_editor, person_id) VALUES (?, ?, ?, ?, ?)').run(`${key}@mb.org`, role, campuses, flag, person).lastInsertRowid);
    U[key] = id;
    startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies[key] = v.split(';')[0]; } }, id);
  }
});
after(() => { server.close(); fs.rmSync(upDir, { recursive: true, force: true }); });

async function api(who, method, url, body) {
  const res = await fetch(base + '/api' + url, { method, headers: { 'content-type': 'application/json', 'x-mb': '1', ...(cookies[who] ? { cookie: cookies[who] } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text() };
}
async function preview(who, url) {
  const res = await fetch(base + url, { headers: cookies[who] ? { cookie: cookies[who] } : {} });
  return { status: res.status, headers: res.headers, text: await res.text() };
}

test('the overview needs the Edit the website switch (admins without a campus limit always have it)', async () => {
  assert.equal((await api(null, 'GET', '/site/overview')).status, 401);
  for (const who of ['vol', 'northAdmin']) assert.equal((await api(who, 'GET', '/site/overview')).status, 403, who);
  for (const who of ['admin', 'volFlag', 'northFlag']) assert.equal((await api(who, 'GET', '/site/overview')).status, 200, who);
});

test('an empty site says so: no pages, nothing published, nothing to warn about', async () => {
  const r = await api('admin', 'GET', '/site/overview');
  assert.deepEqual(r.data.pages, []);
  assert.equal(r.data.published_count, 0);
  assert.equal(r.data.last_saved, null);
  assert.deepEqual(r.data.warnings, []);
  assert.equal(r.data.plan_button_in_view, null);
  assert.equal(r.data.church, 'Test Church');
});

test('after the starter pages: the list, who saved last, and the lines to fix before publishing', async () => {
  assert.equal((await api('admin', 'POST', '/site/starter')).status, 201);
  const home = db.prepare("SELECT id FROM site_pages WHERE slug = ''").get().id;
  db.prepare('UPDATE site_pages SET draft_by = ? WHERE id = ?').run(U.admin, home);
  const r = (await api('volFlag', 'GET', '/site/overview')).data;
  assert.ok(r.pages.length >= 10);
  assert.equal(r.pages[0].slug, '', 'Home comes first');
  assert.ok(r.pages.every((p) => p.published === false));
  assert.ok(!JSON.stringify(r).includes('"sections"'), 'never the page documents');
  assert.ok(r.warnings.some((w) => /square brackets/.test(w.text)), 'the starter words still in [brackets]');
  assert.ok(r.warnings.every((w) => w.id && w.title && w.text));
  assert.ok(r.warnings.length <= 60);
  assert.equal(typeof r.last_saved.at, 'string');
  assert.equal(r.plan_button_in_view, true, 'the starter Home has its Plan your visit button in the first section');
});

test('the last-saved name is a name from People, never an email', async () => {
  const home = db.prepare("SELECT id FROM site_pages WHERE slug = ''").get().id;
  db.prepare("UPDATE site_pages SET draft_at = '2999-01-01 00:00:00', draft_by = ? WHERE id = ?").run(U.admin, home);
  const r = (await api('admin', 'GET', '/site/overview')).data;
  assert.equal(r.last_saved.by, 'Amy Tester');
  assert.ok(!JSON.stringify(r).includes('@mb.org'));
});

test('the Plan your visit check follows the first section of Home', async () => {
  const home = db.prepare("SELECT id, draft FROM site_pages WHERE slug = ''").get();
  const doc = JSON.parse(home.draft);
  const moved = { ...doc, sections: [...doc.sections.slice(1), doc.sections[0]] };
  db.prepare('UPDATE site_pages SET draft = ? WHERE id = ?').run(JSON.stringify(moved), home.id);
  assert.equal((await api('admin', 'GET', '/site/overview')).data.plan_button_in_view, false);
  db.prepare('UPDATE site_pages SET draft = ? WHERE id = ?').run(home.draft, home.id);
  assert.equal((await api('admin', 'GET', '/site/overview')).data.plan_button_in_view, true);
});

test('deleted pages are left out, and a published page is counted', async () => {
  const about = db.prepare("SELECT id FROM site_pages WHERE slug = 'about'").get()?.id ?? db.prepare("SELECT id FROM site_pages WHERE slug != '' LIMIT 1").get().id;
  const before = (await api('admin', 'GET', '/site/overview')).data.pages.length;
  assert.equal((await api('admin', 'DELETE', `/site/pages/${about}`)).status, 200);
  const r = (await api('admin', 'GET', '/site/overview')).data;
  assert.equal(r.pages.length, before - 1);
  assert.ok(!r.pages.some((p) => p.id === about));
  const other = r.pages.find((p) => p.slug !== '').id;
  db.prepare("UPDATE site_pages SET published = '{}', published_at = '2000-01-01 00:00:00' WHERE id = ?").run(other);
  assert.equal((await api('admin', 'GET', '/site/overview')).data.published_count, 1);
});

test('the embedded preview is the page without the ribbon, with the same safe headers', async () => {
  const plain = await preview('admin', '/site-preview/');
  const embed = await preview('admin', '/site-preview/?embed=1');
  assert.equal(embed.status, 200);
  assert.match(plain.text, /Preview, not public/);
  assert.doesNotMatch(embed.text, /Preview, not public|class="skip"/);
  assert.match(embed.text, /<h1/);
  assert.equal(embed.headers.get('content-security-policy'), plain.headers.get('content-security-policy'));
  assert.doesNotMatch(embed.headers.get('content-security-policy'), /script-src/);
  assert.equal(embed.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.equal(embed.headers.get('cache-control'), 'no-store');
  // The embedded page is locked down on its own: framed only by us, nothing loads, and a sandbox with no allowances.
  const csp = embed.headers.get('content-security-policy');
  assert.match(csp, /frame-ancestors 'self'/);
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /(^|; )sandbox( |;|$)/);
  assert.doesNotMatch(csp, /allow-scripts|allow-same-origin/);
  assert.equal(embed.headers.get('x-frame-options'), 'SAMEORIGIN');
  assert.doesNotMatch(embed.text, /<script/);
  // The editor's canvas is unchanged by it.
  const edit = await preview('admin', '/site-preview/?edit=1&embed=1');
  assert.match(edit.text, /class="editing"/);
  assert.match(edit.headers.get('content-security-policy'), /script-src 'self'/);
});

test('the embedded preview shows nothing to people who may not see it', async () => {
  const signedOut = await preview(null, '/site-preview/?embed=1');
  const vol = await preview('vol', '/site-preview/?embed=1');
  assert.equal(signedOut.status, 401);
  assert.equal(vol.status, 403);
  assert.doesNotMatch(signedOut.text + vol.text, /Welcome to Test Church/);
});

test('the Theme screen is hidden until the theme gallery (WD4): one flag, nothing deleted', () => {
  assert.equal(THEME_SCREEN_ENABLED, false, 'WD4 turns this on when the new gallery replaces the old cards');
  assert.ok(!SITE_MENU.some((m) => m.path === '/website/theme'));
  assert.deepEqual(buildSiteMenu(true).map((m) => m.label), ['Overview', 'Pages', 'Theme', 'Images', 'Settings', 'Forms'], 'the flag brings it back');
  assert.ok(!/\/website\/theme/.test(String(siteNav('/website', 'Test Church'))));
  assert.ok(!/Theme/.test(String(sitePick('/website'))));
  assert.ok(!siteSearchItems().some((i) => /Theme/.test(i.label)));
  // The route and the screen's code are still there, so the address opens it for testing.
  assert.match(fs.readFileSync(new URL('../public/js/pages/website.js', import.meta.url), 'utf8'), /path === '\/website\/theme'/);
  assert.ok(fs.existsSync(new URL('../public/js/website/theme.js', import.meta.url)));
});

test('the Website menu: five items and a help link, with the current one marked', () => {
  assert.deepEqual(SITE_MENU.map((m) => m.label), ['Overview', 'Pages', 'Images', 'Settings', 'Forms']);
  const text = (p) => String(siteNav(p, 'Test Church'));
  assert.match(text('/website'), /aria-current="page"[^>]*>.*?<span>Overview/s);
  assert.equal((text('/website/pages').match(/aria-current="page"/g) || []).length, 1);
  assert.match(text('/website/pages'), /href="#\/website\/pages" class=" on"/);
  assert.doesNotMatch(text('/website/pages'), /General/, 'the Settings sub-items stay folded until you are in Settings');
  assert.match(text('/website/settings/seo'), /General[\s\S]*SEO/);
  assert.match(text('/website/settings'), /aria-current="page"[^>]*>[^]*?<span>General/, 'old #/website/settings means General');
  assert.match(text('/website'), /Back to the Hub/);
  assert.match(text('/website'), /Test Church/);
  assert.match(text('/website'), /href="#\/forms"/);
  assert.match(text('/website'), /opens another part of the Hub/);
  assert.match(text('/website'), /href="#\/help"/);
  assert.doesNotMatch(text('/website'), /Domain|Blog|Storage/, 'left out until built');
});

test('the space is #/website/... except the editor; the phone gets a dropdown of the same screens', () => {
  for (const p of ['/website', '/website/pages', '/website/theme', '/website/settings/seo']) assert.ok(inSiteSpace(p), p);
  for (const p of ['/website/edit/4', '/', '/websites', '/settings', null]) assert.ok(!inSiteSpace(p), String(p));
  assert.equal(normalise('/website/settings'), '/website/settings/general');
  const pick = String(sitePick('/website/pages'));
  assert.match(pick, /<option value="\/website\/pages" selected>Pages/);
  for (const w of ['Overview', 'Images', 'Settings: General', 'Settings: SEO', 'Forms']) assert.ok(pick.includes(w), w);
});

test('the Hub’s search finds the space’s screens, never Overview twice or the Forms link again', () => {
  const labels = siteSearchItems().map((i) => i.label);
  assert.deepEqual(labels, ['Website: Pages', 'Website: Images', 'Website: Settings: General', 'Website: Settings: SEO']);
});

test('every iframe on the Overview is fully sandboxed (no allow- flags at all)', () => {
  const src = fs.readFileSync(new URL('../public/js/website/overview.js', import.meta.url), 'utf8');
  const tags = src.match(/<iframe[^>]*>/g) || [];
  assert.ok(tags.length >= 2, 'the laptop and phone frames');
  for (const t of tags) {
    assert.match(t, /sandbox=""/);
    assert.doesNotMatch(t, /allow-/);
  }
});
