// site_theme v2 through the API and the preview page (WD2): v1 data is read as Classic and only rewritten on the next save, the
// design's own stylesheet and th-<id> class are on the page, and nothing is reachable by a free colour or an unknown theme.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { openDb } from '../server/db.js';
import { createApp } from '../server/index.js';
import { startSession } from '../server/auth.js';
import { presetLook } from '../public/js/site/theme.js';

let server, base, db, upDir, cookie;
before(async () => {
  db = openDb(':memory:');
  upDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-themev2-'));
  server = createApp({ db, uploadDir: upDir }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const id = Number(db.prepare("INSERT INTO users (email, role) VALUES ('a@mb.org', 'admin')").run().lastInsertRowid);
  startSession(db, { secure: false }, { setHeader: (_k, v) => { cookie = v.split(';')[0]; } }, id);
});
after(() => { server.close(); fs.rmSync(upDir, { recursive: true, force: true }); });
const api = async (method, url, body) => { const r = await fetch(`${base}/api${url}`, { method, headers: { cookie, 'content-type': 'application/json', 'x-mb': '1' }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, data: await r.json() }; };
const stored = () => JSON.parse(db.prepare("SELECT value FROM settings WHERE key = 'site_theme'").get().value);

test('an R8 (v1) theme in the database is read as Classic with every knob kept, and not rewritten by a read', async () => {
  const look = { ...presetLook('hearth'), shape: 'round', btn: 'pill', accent2: '#a8842c', head: 'lora' };
  db.prepare("INSERT INTO settings (key, value) VALUES ('site_theme', ?)").run(JSON.stringify({ v: 1, rev: 3, active: look, mine_id: null, mine: [{ id: 'mabcdefg', name: 'Ours', look: presetLook('signal') }] }));
  const t = (await api('GET', '/site/theme')).data;
  assert.equal(t.theme, 'classic');
  assert.deepEqual(t.themes.map((x) => x.id), ['classic']);
  for (const k of ['preset', 'shape', 'btn', 'accent2', 'head', 'body']) assert.equal(t.active[k], look[k], k);
  assert.equal(t.mine[0].look.preset, 'signal');
  assert.equal(stored().v, 1, 'reading changes nothing');
});

test('the next save writes v2 (a choice of design), and the API still answers with the same look', async () => {
  const before = (await api('GET', '/site/theme')).data;
  const r = await api('PUT', '/site/theme', { rev: before.rev, look: { motion: 'lively' } });
  assert.equal(r.status, 200);
  const s = stored();
  assert.equal(s.v, 2);
  assert.equal(s.active.theme, 'classic'); assert.equal(s.active.style, 'hearth');
  assert.deepEqual(s.active.fonts, { head: 'lora', body: 'inter' });
  assert.equal(s.active.classic.shape, 'round'); assert.equal(s.active.motion, 'lively');
  assert.equal(s.mine[0].look.theme, 'classic');
  assert.equal(r.data.active.motion, 'lively'); assert.equal(r.data.active.shape, 'round');
  assert.equal((await api('PUT', '/site/theme', { rev: r.data.rev, look: { theme: 'harbor', colours: '#ff0000' } })).status, 200, 'unknown fields are ignored, never stored');
  assert.ok(!JSON.stringify(stored()).includes('harbor') && !JSON.stringify(stored()).includes('#ff0000'));
});

test('the preview page carries th-classic and links the design’s own stylesheet before the church’s tokens', async () => {
  db.prepare("INSERT INTO site_pages (slug, title, draft, draft_rev) VALUES ('', 'Home', ?, 1)").run(JSON.stringify({ v: 1, sections: [] }));
  const res = await fetch(`${base}/site-preview/`, { headers: { cookie } });
  const text = await res.text();
  assert.equal(res.status, 200);
  assert.match(text, /<html lang="en" class="th-classic">/);
  const a = text.indexOf('/site/site.css'), b = text.indexOf('/site/themes/classic.css'), c = text.indexOf('/site/theme.css');
  assert.ok(a > 0 && b > a && c > b, 'base, then the design, then the church’s tokens');
  const css = await fetch(`${base}/site/themes/classic.css`);
  assert.equal(css.status, 200); assert.match(css.headers.get('content-type'), /text\/css/);
});
