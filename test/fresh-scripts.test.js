// Pages, scripts and styles must be re-checked by the browser on every load (no-cache), so an update never
// leaves a mix of old and new files (a stale app.js once undid the per-device light/dark choice).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { openDb } from '../server/db.js';
import { createApp } from '../server/index.js';

let server, base;
before(async () => {
  const up = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-fresh-'));
  server = createApp({ db: openDb(':memory:'), uploadDir: up }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

for (const url of ['/js/theme.js', '/js/app.js', '/js/member/main.js', '/css/app.css', '/', '/app/', '/login']) {
  test(`${url} is always re-checked (Cache-Control: no-cache)`, async () => {
    const res = await fetch(base + url, { redirect: 'manual' });
    assert.equal(res.status, 200, url);
    assert.equal(res.headers.get('cache-control'), 'no-cache', url);
  });
}

test('fonts and images keep normal caching', async () => {
  const res = await fetch(base + '/fonts/inter.woff2');
  assert.equal(res.status, 200);
  assert.notEqual(res.headers.get('cache-control'), 'no-cache');
});
