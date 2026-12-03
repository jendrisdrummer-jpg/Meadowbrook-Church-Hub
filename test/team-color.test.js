// PATCH /teams/:id accepts a colour only in the same #rrggbb shape POST /teams uses; anything else is refused and nothing is saved.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { openDb } from '../server/db.js';
import { createApp } from '../server/index.js';
import { startSession } from '../server/auth.js';

let server, base, db, cookie, teamId;

before(async () => {
  db = openDb(':memory:');
  server = createApp({ db, uploadDir: fs.mkdtempSync(path.join(os.tmpdir(), 'mb-teamcolor-')) }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const uid = db.prepare("INSERT INTO users (email, role) VALUES ('admin@mb.org', 'admin')").run().lastInsertRowid;
  startSession(db, { secure: false }, { setHeader: (_k, v) => { cookie = v.split(';')[0]; } }, uid);
  teamId = Number(db.prepare("INSERT INTO teams (name, color) VALUES ('Welcome', '#aa5500')").run().lastInsertRowid);
});
after(() => server.close());

const patch = async (body) => {
  const res = await fetch(`${base}/api/teams/${teamId}`, { method: 'PATCH', headers: { 'x-mb': '1', 'content-type': 'application/json', cookie }, body: JSON.stringify(body) });
  return res.status;
};
const saved = () => db.prepare('SELECT color FROM teams WHERE id = ?').get(teamId).color;

test('a team colour that is not #rrggbb is refused and the saved colour does not change', async () => {
  for (const bad of ['red;x', 'red', '#12345', '#gggggg', '', '#aa5500; background:url(x)']) {
    assert.equal(await patch({ color: bad }), 400, JSON.stringify(bad));
    assert.equal(saved(), '#aa5500');
  }
  assert.equal(await patch({ color: 5 }), 400);
  assert.equal(saved(), '#aa5500');
});

test('a valid colour still saves, and a PATCH without a colour leaves it alone', async () => {
  assert.equal(await patch({ color: '#1A2b3C' }), 200);
  assert.equal(saved(), '#1A2b3C');
  assert.equal(await patch({ description: 'Hello' }), 200);
  assert.equal(saved(), '#1A2b3C');
});
