// Migration 56: a church that already saved its member-app Home gets the staff cards (Last Sunday, Bible studies,
// Life groups) once, right after This week's services; nothing is added twice, existing cards stay as they were,
// and a damaged setting is left alone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { openDb, SCHEMA_VERSION } from '../server/db.js';
import { UNDO_57 } from './fixtures/undo-57.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-m56-'));
const rerun56 = (file, value) => {
  let d = openDb(file);
  d.prepare("DELETE FROM settings WHERE key = 'app_config'").run();
  if (value !== undefined) d.prepare("INSERT INTO settings (key, value) VALUES ('app_config', ?)").run(value);
  d.exec(`${UNDO_57}; PRAGMA user_version = 55`);
  d.close();
  d = openDb(file); // runs 56 (and 57) again
  return d;
};
const homeOf = (d) => JSON.parse(d.prepare("SELECT value FROM settings WHERE key = 'app_config'").get().value).home.map((w) => w.id);

test('migration 56 adds the staff cards once, after This week’s services', () => {
  assert.ok(SCHEMA_VERSION >= 56);
  const file = path.join(dir, 'a.db');
  const saved = { tabs: [], home: [
    { id: 'quickactions', type: 'quickactions', size: 'F', style: 'card' },
    { id: 'weekservices', type: 'weekservices', size: 'F', style: 'card' },
    { id: 'coffee', type: 'button', size: 'M', style: 'card', title: 'Order Coffee' },
  ] };
  let d = rerun56(file, JSON.stringify(saved));
  assert.deepEqual(homeOf(d), ['quickactions', 'weekservices', 'lastsunday', 'biblestudies', 'lifegroups', 'coffee']);
  const coffee = JSON.parse(d.prepare("SELECT value FROM settings WHERE key = 'app_config'").get().value).home.at(-1);
  assert.deepEqual(coffee, saved.home[2], 'existing cards are kept as they were');
  d.close();

  // Again: nothing is added twice.
  const now = fs.readFileSync(file);
  d = openDb(file);
  d.exec(`${UNDO_57}; PRAGMA user_version = 55`); d.close();
  d = openDb(file);
  assert.deepEqual(homeOf(d), ['quickactions', 'weekservices', 'lastsunday', 'biblestudies', 'lifegroups', 'coffee']);
  d.close();
  assert.ok(now.length);
});

test('migration 56 without This week’s services puts the staff cards first; a card already using the id is left alone; damaged settings are skipped', () => {
  const file = path.join(dir, 'b.db');
  let d = rerun56(file, JSON.stringify({ tabs: [], home: [{ id: 'times', type: 'times', size: 'F', style: 'card' }, { id: 'lifegroups', type: 'linklist', size: 'F', style: 'card', title: 'Groups', links: [] }] }));
  assert.deepEqual(homeOf(d), ['lastsunday', 'biblestudies', 'times', 'lifegroups'], 'the id lifegroups is taken by another kind of card, so it is not added');
  d.close();
  d = rerun56(path.join(dir, 'c.db'), 'not json');
  assert.equal(d.prepare("SELECT value FROM settings WHERE key = 'app_config'").get().value, 'not json');
  d.close();
});
