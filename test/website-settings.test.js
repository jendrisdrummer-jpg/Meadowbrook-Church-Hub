// Website rework R7: the site's own settings. The pure checks (what is kept, what is refused, in plain words), the API (guards,
// version conflicts, photos must exist, audit), the announcement bar (escaped, dismissible with no script) and the page title.
// Own database, fixed names; nothing depends on today's date.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { openDb } from '../server/db.js';
import { createApp } from '../server/index.js';
import { startSession } from '../server/auth.js';
import { DEFAULTS, SITE_LIMITS, cleanSiteSettings, patternProblem, pageTitle, announcement, httpsUrl } from '../public/js/site/site-settings.js';
import { renderAnnouncement } from '../public/js/site/render.js';

const none = () => null;
const ok = (g, s) => cleanSiteSettings({ general: g, seo: s }, structuredClone(DEFAULTS), (n) => (n === 'abc123' ? { width: 100, height: 100 } : n === 'wide1' ? { width: 300, height: 100 } : null));

// ---------------------------------------------------------------- the pure checks

test('settings: defaults are empty and church-neutral; nothing church-specific is in the code', () => {
  assert.equal(DEFAULTS.general.name, ''); assert.equal(DEFAULTS.general.announce.on, false); assert.equal(DEFAULTS.seo.title_pattern, '{page} · {church}');
  const src = fs.readFileSync(new URL('../public/js/site/site-settings.js', import.meta.url), 'utf8') + fs.readFileSync(new URL('../server/routes/site-settings.js', import.meta.url), 'utf8') + fs.readFileSync(new URL('../server/site/settings.js', import.meta.url), 'utf8');
  assert.ok(!/meadowbrook/i.test(src));
});

test('settings: the announcement bar needs words when on, is cut at 120, and its link must be allowed', () => {
  assert.match(ok({ announce: { on: true, text: '  ' } }).errors.announce_text, /write the message/);
  assert.match(ok({ announce: { text: 'x'.repeat(121) } }).errors.announce_text, /120/);
  assert.equal(ok({ announce: { text: 'x'.repeat(120) } }).errors.announce_text, undefined);
  for (const bad of ['javascript:alert(1)', 'http://x.org', '//evil.org', 'data:text/html,x', '/a b', 'ftp://x']) assert.match(ok({ announce: { on: true, text: 'Hi', link: bad } }).errors.announce_link, /won’t work/, bad);
  const good = ok({ announce: { on: true, text: 'Services move to 10 am', link: '/plan-your-visit', dismissible: false } });
  assert.deepEqual(good.errors, {}); assert.deepEqual(good.value.general.announce, { on: true, text: 'Services move to 10 am', link: '/plan-your-visit', dismissible: false });
  assert.equal(announcement({ announce: { on: false, text: 'Hi' } }), null);
  assert.equal(announcement({ announce: { on: true, text: '   ' } }), null);
  assert.deepEqual(announcement({ announce: { on: true, text: 'Hi‮\u0000', link: 'javascript:1' } }), { text: 'Hi', link: '', dismissible: true });
});

test('settings: contact, social and app links are checked; https only', () => {
  const r = ok({ contact: { phone: '(555) 010-2030 x4', email: 'office@church.org', hours: 'Tue to Fri' }, social: { facebook: 'https://facebook.com/x' }, apps: { ios: 'https://apps.apple.com/app/1' } });
  assert.deepEqual(r.errors, {}); assert.equal(r.value.general.contact.phone, '(555) 010-2030 x4'); assert.equal(r.value.general.social.facebook, 'https://facebook.com/x');
  assert.match(ok({ contact: { phone: 'call me <b>' } }).errors.phone, /digits/);
  for (const e of ['nope', 'a@b', '<x>@y.org', 'a b@c.org', 'a@b.org, c@d.org', 'javascript:alert(1)//@x.org']) assert.match(ok({ contact: { email: e } }).errors.email, /email address/, e);
  for (const u of ['http://x.org', 'javascript:alert(1)', '//x.org', 'facebook.com/x', 'https://user:pw@x.org', 'mailto:a@b.org', 'https://x.org/' + 'a'.repeat(301)]) { const e = ok({ social: { instagram: u } }).errors; assert.match(e.social_instagram, /https:\/\//, u); }
  assert.match(ok({ apps: { android: 'http://play.google.com/x' } }).errors.apps_android, /https:\/\//);
  assert.equal(ok({ social: { nonsense: 'https://x.org' } }).value.general.social.nonsense, undefined, 'unknown networks are ignored');
  assert.equal(httpsUrl('https://x.org/a?b=c'), 'https://x.org/a?b=c'); assert.equal(httpsUrl('/x'), '');
  assert.match(ok({ contact: { hours: 'x'.repeat(121) } }).errors.hours, /120/);
  assert.match(ok({ name: 'x'.repeat(81) }).errors.name, /80/);
});

test('settings: photos must exist; a favicon must be close to square', () => {
  assert.equal(ok({ logo: 'abc123' }).value.general.logo, 'abc123');
  assert.match(ok({ logo: 'ghost' }).errors.logo, /wasn’t found/);
  assert.match(ok({ logo: '"><x' }).errors.logo, /isn’t one of your photos/);
  assert.match(ok({ favicon: 'wide1' }).errors.favicon, /square/);
  assert.equal(ok({ favicon: 'abc123' }).errors.favicon, undefined);
  assert.equal(ok({ logo: '' }).value.general.logo, '');
  assert.match(ok(null, { share_image: 'ghost' }).errors.share_image, /wasn’t found/);
});

test('settings: the title pattern allows only {page} and {church}, and needs {page}', () => {
  assert.equal(patternProblem('{page} · {church}'), ''); assert.equal(patternProblem('{church} | {page}'), ''); assert.equal(patternProblem('{page}'), '');
  for (const p of ['', '   ', 'Welcome', '{church}', '{page} {x}', '{page} {', '} {page}', '{page}'.repeat(20), 5, null]) assert.notEqual(patternProblem(p), '', String(p));
  assert.equal(pageTitle('{page} · {church}', { page: 'Kids', church: 'Grace' }), 'Kids · Grace');
  assert.equal(pageTitle('{page} · {church}', { page: 'Kids', church: '' }), 'Kids', 'no leftover separator');
  assert.equal(pageTitle('{page} · {church}', { page: 'Home', church: 'Grace', home: true }), 'Grace');
  assert.equal(pageTitle('{church} | {page}', { page: 'Kids', church: 'Grace' }), 'Grace | Kids');
  assert.equal(pageTitle('bad', { page: 'Kids', church: 'G' }), 'Kids · G', 'a bad pattern falls back to the default');
  assert.match(ok(null, { title_pattern: 'Welcome' }).errors.title_pattern, /\{page\}/);
  assert.equal(ok(null, { title_pattern: '{church} – {page}' }).value.seo.title_pattern, '{church} – {page}');
  assert.match(ok(null, { description: 'x'.repeat(301) }).errors.description, /300/);
  assert.equal(ok(null, { noindex: 'yes' }).value.seo.noindex, false, 'only a real true turns it on');
  assert.equal(SITE_LIMITS.announce, 120);
});

test('settings: only what is sent changes, and junk shapes change nothing', () => {
  const r = cleanSiteSettings({ general: { name: 'Grace' } }, structuredClone(DEFAULTS), none);
  assert.equal(r.value.general.name, 'Grace'); assert.deepEqual(r.value.seo, DEFAULTS.seo); assert.equal(r.value.general.powered_by, true);
  for (const junk of [null, 'x', 5, [], { general: 'x' }, { general: [1], seo: [2] }, { general: { announce: 'x' } }]) { const x = cleanSiteSettings(junk, structuredClone(DEFAULTS), none); assert.deepEqual(x.value.seo, DEFAULTS.seo); }
  assert.ok(cleanSiteSettings({ general: { announce: 'x' } }, structuredClone(DEFAULTS), none).errors.announce);
});

// ---------------------------------------------------------------- the announcement bar

test('announcement bar: escaped, dismissible with no script, link checked, off when empty', () => {
  const g = { announce: { on: true, text: '<script>alert(1)</script> & "quotes"', link: 'https://example.org/x', dismissible: true } };
  const out = renderAnnouncement(g);
  assert.ok(!out.includes('<script>')); assert.match(out, /&lt;script&gt;alert\(1\)&lt;\/script&gt; &amp; &quot;quotes&quot;/);
  assert.match(out, /<input type="checkbox" class="ann-x" id="ann-x" aria-label="Close this announcement">/);
  assert.match(out, /<label class="ann-close" for="ann-x" aria-hidden="true">/);
  assert.match(out, /<a href="https:\/\/example\.org\/x" target="_blank" rel="noopener">Learn more/);
  assert.ok(!/ style=|onclick|<script/.test(out));
  assert.ok(!renderAnnouncement({ announce: { on: true, text: 'Hi', dismissible: false } }).includes('ann-x'));
  assert.match(renderAnnouncement({ announce: { on: true, text: 'Hi', link: '/kids' } }, { base: '/site-preview' }), /href="\/site-preview\/kids"/);
  assert.ok(!renderAnnouncement({ announce: { on: true, text: 'Hi', link: 'javascript:alert(1)' } }).includes('<a '));
  assert.equal(renderAnnouncement({ announce: { on: false, text: 'Hi' } }), '');
  assert.equal(renderAnnouncement({}), ''); assert.equal(renderAnnouncement(null), '');
  const css = fs.readFileSync(new URL('../public/site/site.css', import.meta.url), 'utf8');
  assert.match(css, /\.ann-x:checked ~ \.ann-bar \{ display: none; \}/);
});

// ---------------------------------------------------------------- the API

let server, base, db, upDir;
const cookies = {};
before(async () => {
  db = openDb(':memory:');
  upDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-siteset-'));
  server = createApp({ db, uploadDir: upDir }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  db.exec(`INSERT INTO campuses (id, name, short_name, timezone, sort) VALUES (1, 'North Campus', 'North', 'America/Chicago', 1);
    INSERT INTO settings (key, value) VALUES ('church_name', '"Grace <b>Church</b>"');`);
  db.exec("INSERT INTO site_assets (name, width, height, bytes, ext, title, uploaded_by) VALUES ('photo1', 200, 200, 9, 'png', 'Square', NULL), ('photo2', 400, 100, 9, 'png', 'Wide', NULL)");
  for (const [key, role, campuses, flag] of [['admin', 'admin', null, 0], ['north', 'admin', '[1]', 0], ['staff', 'staff', null, 0], ['vol', 'volunteer', null, 0], ['volFlag', 'volunteer', null, 1]]) {
    const id = Number(db.prepare('INSERT INTO users (email, role, campus_ids, site_editor) VALUES (?, ?, ?, ?)').run(`${key}@mb.org`, role, campuses, flag).lastInsertRowid);
    startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies[key] = v.split(';')[0]; } }, id);
  }
});
after(() => { server.close(); fs.rmSync(upDir, { recursive: true, force: true }); });
async function api(who, method, url, body, headers = {}) {
  const res = await fetch(base + '/api' + url, { method, headers: { 'content-type': 'application/json', 'x-mb': '1', ...(cookies[who] ? { cookie: cookies[who] } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text() };
}
const audits = () => db.prepare("SELECT user_id, detail FROM audit_log WHERE action = 'site.settings' ORDER BY id").all().map((a) => ({ ...a, d: JSON.parse(a.detail) }));

test('settings API: guards (401, 403, admins and the switch allowed, x-mb needed)', async () => {
  for (const [m, b] of [['GET'], ['PUT', { rev: 0, general: { name: 'X' } }]]) {
    assert.equal((await api(null, m, '/site/settings', b)).status, 401);
    for (const who of ['staff', 'vol', 'north']) assert.equal((await api(who, m, '/site/settings', b)).status, 403, `${m} as ${who}`);
  }
  assert.equal((await api('admin', 'GET', '/site/settings')).status, 200);
  assert.equal((await api('volFlag', 'GET', '/site/settings')).status, 200);
  const res = await fetch(`${base}/api/site/settings`, { method: 'PUT', headers: { 'content-type': 'application/json', cookie: cookies.admin }, body: JSON.stringify({ rev: 0, general: { name: 'No header' } }) });
  assert.equal(res.status, 403);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM settings WHERE key = 'site_settings'").get().n, 0, 'nothing written by refused calls');
});

test('settings API: reads defaults, saves a part, keeps the rest, bumps the version, audits the change', async () => {
  const first = (await api('admin', 'GET', '/site/settings')).data;
  assert.equal(first.rev, 0); assert.equal(first.church, 'Grace <b>Church</b>'); assert.equal(first.general.announce.on, false); assert.equal(first.seo.title_pattern, '{page} · {church}');
  const a = await api('volFlag', 'PUT', '/site/settings', { rev: 0, general: { name: 'Grace Community', announce: { on: true, text: 'Service at 10', link: '/plan-your-visit', dismissible: true }, logo: 'photo1', favicon: 'photo1' } });
  assert.equal(a.status, 200); assert.equal(a.data.rev, 1); assert.equal(a.data.general.name, 'Grace Community'); assert.equal(a.data.photos.logo.name, 'photo1');
  const b = await api('admin', 'PUT', '/site/settings', { rev: 1, seo: { title_pattern: '{church} | {page}', description: 'A church.', share_image: 'photo2', noindex: true } });
  assert.equal(b.status, 200); assert.equal(b.data.rev, 2); assert.equal(b.data.general.name, 'Grace Community', 'the other part is kept'); assert.equal(b.data.seo.noindex, true);
  const stored = JSON.parse(db.prepare("SELECT value FROM settings WHERE key = 'site_settings'").get().value);
  assert.equal(stored.rev, 2);
  const log = audits();
  assert.equal(log.length, 2); assert.equal(log[0].user_id, db.prepare("SELECT id FROM users WHERE email = 'volFlag@mb.org'").get().id);
  assert.deepEqual(log[0].d.changed['general.announce.text'], { from: '', to: 'Service at 10' }); assert.equal(log[1].d.changed['seo.noindex'].to, true);
});

test('settings API: a save from an older copy is refused with the newer one; bad values are refused and nothing is written', async () => {
  const before = (await api('admin', 'GET', '/site/settings')).data;
  const stale = await api('admin', 'PUT', '/site/settings', { rev: 0, general: { name: 'Stale' } });
  assert.equal(stale.status, 409); assert.match(stale.data.error, /Someone else changed/); assert.equal(stale.data.rev, before.rev); assert.notEqual(stale.data.general.name, 'Stale');
  const bads = [{ general: { announce: { on: true, text: '' } } }, { general: { announce: { link: 'javascript:alert(1)' } } }, { general: { logo: 'ghost' } }, { general: { favicon: 'photo2' } }, { general: { social: { facebook: 'http://x.org' } } },
    { general: { contact: { email: 'bad' } } }, { seo: { title_pattern: 'No tokens' } }, { seo: { share_image: 'nothere' } }, { seo: { description: 'x'.repeat(400) } }];
  for (const b of bads) { const r = await api('admin', 'PUT', '/site/settings', { rev: before.rev, ...b }); assert.equal(r.status, 400, JSON.stringify(b)); assert.ok(r.data.error && r.data.errors); }
  assert.equal((await api('admin', 'GET', '/site/settings')).data.rev, before.rev, 'still the same version');
  for (const b of [{ general: { name: 'x' } }, { rev: 'x', general: {} }, { rev: before.rev }, null]) assert.equal((await api('admin', 'PUT', '/site/settings', b)).status, 400, JSON.stringify(b));
});

test('a photo used by the settings can’t be deleted, and the library says where', async () => {
  const id = db.prepare("SELECT id FROM site_assets WHERE name = 'photo1'").get().id;
  const r = await api('admin', 'DELETE', `/site/images/${id}`);
  assert.equal(r.status, 409); assert.match(r.data.error, /Used on the (site logo|favicon)/);
  const item = (await api('admin', 'GET', '/site/images')).data.items.find((i) => i.name === 'photo1');
  assert.ok(item.used_on.some((u) => u.id === null && /logo/.test(u.title)));
  await api('admin', 'PUT', '/site/settings', { rev: (await api('admin', 'GET', '/site/settings')).data.rev, general: { logo: '', favicon: '' } });
  assert.equal((await api('admin', 'DELETE', `/site/images/${id}`)).status, 200);
});

test('the preview shows the announcement (escaped) and uses the title pattern; the site name replaces the church name', async () => {
  db.exec("INSERT OR IGNORE INTO site_assets (name, width, height, bytes, ext, title) VALUES ('photo3', 100, 100, 9, 'png', 'Icon')");
  await api('admin', 'PUT', '/site/settings', { rev: (await api('admin', 'GET', '/site/settings')).data.rev, general: { favicon: 'photo3', name: 'Grace <i>Community</i>', announce: { on: true, text: '<b>Hi</b>', link: '', dismissible: true } }, seo: { title_pattern: '{page} · {church}' } });
  const p = await api('admin', 'POST', '/site/pages', { title: 'Kids', slug: 'kids', template: 'blank' });
  assert.equal(p.status, 201);
  const text = await (await fetch(`${base}/site-preview/kids`, { headers: { cookie: cookies.admin } })).text();
  assert.match(text, /<title>Kids · Grace &lt;i&gt;Community&lt;\/i&gt;<\/title>/);
  assert.match(text, /&lt;b&gt;Hi&lt;\/b&gt;/); assert.ok(!text.includes('<b>Hi</b>') && !text.includes('<i>Community'));
  assert.ok(text.indexOf('class="ann ') < text.indexOf('<main'), 'the bar sits above the page');
  assert.ok(!/ style=/.test(text));
  const embed = await (await fetch(`${base}/site-preview/kids?embed=1`, { headers: { cookie: cookies.admin } })).text();
  assert.match(embed, /class="ann /);
  assert.match(text, /noindex/);
  assert.match(text, /<link rel="icon" href="\/uploads\/site\/photo3-800\?v=1&amp;t=\d+-[0-9a-f]{32}">/, 'the favicon is a signed link');
});

test('announcement bar: the link says what it is about, and room is kept for the close button', () => {
  const out = renderAnnouncement({ announce: { on: true, text: 'New time <b>9</b>', link: '/kids', dismissible: true } });
  assert.match(out, /Learn more<span class="sr-only"> about New time &lt;b&gt;9&lt;\/b&gt;<\/span>/);
  assert.match(out, /class="ann scheme-brand ann-dis"/);
  assert.match(renderAnnouncement({ announce: { on: true, text: 'Hi', link: 'https://example.org', dismissible: false } }), /about Hi \(opens in a new tab\)/);
  const css = fs.readFileSync(new URL('../public/site/site.css', import.meta.url), 'utf8');
  assert.match(css, /\.ann-dis \.ann-bar \{ padding-inline: /);
});
