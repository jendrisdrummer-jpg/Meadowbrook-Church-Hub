// Migration 37: accounts on the old 'light' default follow the device, and a saved member app
// Home layout gets the "This week" card at the top once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { openDb, SCHEMA_VERSION, getSetting } from '../server/db.js';
import { UNDO_57 } from './fixtures/undo-57.js';

// Migrations 38 to 55 undone, so version 36 can run 37 and everything after it again.
const UNDO_38_TO_51 = 'DROP TABLE calendar_source_events; DROP TABLE calendar_sources; DROP TABLE media_views; DROP TABLE study_sessions; DROP TABLE serving_rule_services; DROP TABLE serving_rules; ALTER TABLE assignments DROP COLUMN outside_rule; ALTER TABLE teams DROP COLUMN members_set_rules; DROP TABLE site_assets; DROP TABLE site_publishes; DROP TABLE site_pages; ALTER TABLE users DROP COLUMN app_layout; ALTER TABLE users DROP COLUMN deletion_requested_at; ALTER TABLE users DROP COLUMN site_editor; ALTER TABLE groups DROP COLUMN group_type; ALTER TABLE users DROP COLUMN app_editor; ALTER TABLE users DROP COLUMN home_layout; ALTER TABLE users DROP COLUMN courses; ALTER TABLE users DROP COLUMN life_groups; DROP TABLE class_completions; DROP TABLE class_progress; DROP TABLE class_enrolments; DROP TABLE class_managers; DROP TABLE class_steps; DROP TABLE classes; DROP TABLE checkin_events; ALTER TABLE checkin_devices DROP COLUMN app_version; ALTER TABLE checkin_devices DROP COLUMN app_version_at; DROP TABLE study_pending_people; DROP TABLE study_completions; DROP TABLE study_people; DROP TABLE studies; DROP TABLE study_requests; DROP TABLE study_materials; ALTER TABLE users DROP COLUMN studies; DROP INDEX IF EXISTS checkins_service; DROP INDEX IF EXISTS messages_reply; DROP INDEX IF EXISTS message_files_message; DROP INDEX IF EXISTS push_subscriptions_user; PRAGMA user_version = 36';

test('migration 37: themes move to device, saved layouts get This week first, once', () => {
  assert.ok(SCHEMA_VERSION >= 37);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-m37-'));
  const file = path.join(dir, 'x.db');
  try {
    let db = openDb(file);
    db.prepare("INSERT INTO users (email, role, theme) VALUES ('a@t.test', 'staff', 'light'), ('b@t.test', 'staff', 'dark'), ('c@t.test', 'volunteer', 'light')").run();
    const saved = { tabs: [{ id: 'home', type: 'home' }], home: [{ id: 'welcome', type: 'welcome', size: 'F' }, { id: 'times', type: 'times', size: 'F' }] };
    db.prepare("INSERT INTO settings (key, value) VALUES ('app_config', ?)").run(JSON.stringify(saved));
    db.exec(`${UNDO_57}; ${UNDO_38_TO_51}`); // also undo migrations 38 to 51, which run again with 37
    db.close();

    db = openDb(file); // runs 37
    assert.deepEqual(db.prepare('SELECT email, theme FROM users ORDER BY email').all().map((u) => [u.email, u.theme]),
      [['a@t.test', 'device'], ['b@t.test', 'dark'], ['c@t.test', 'device']]);
    const cfg = getSetting(db, 'app_config');
    // 37 puts This week first; 54 (the Home redesign) then adds the leaders' cards (not Needs your attention) around it, and 56 the staff cards after This week's services and Quick links.
    assert.deepEqual(cfg.home.map((w) => w.type), ['quickactions', 'thisweek', 'weekservices', 'lastsunday', 'biblestudies', 'lifegroups', 'quicklinks', 'welcome', 'times']);
    assert.deepEqual(cfg.home[7], saved.home[0], 'existing widgets kept as they were');
    assert.deepEqual(cfg.tabs, saved.tabs);

    // Running it again (e.g. a layout that already has the card) adds nothing.
    db.exec(`${UNDO_57}; ${UNDO_38_TO_51}`); // also undo migrations 38 to 51, which run again with 37
    db.close();
    db = openDb(file);
    assert.deepEqual(getSetting(db, 'app_config').home.map((w) => w.type), ['quickactions', 'thisweek', 'weekservices', 'lastsunday', 'biblestudies', 'lifegroups', 'quicklinks', 'welcome', 'times']);
    db.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('migration 37 leaves a church with no saved layout alone', () => {
  const db = openDb(':memory:');
  assert.equal(getSetting(db, 'app_config'), null);
});
