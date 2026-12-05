// Calendar planning teams: being on one shows the hidden calendar early, so only admins change who is on it. A planning team is
// any team in an unreleased batch's planning group or in the default planning teams; ordinary teams are unchanged. Nothing here
// depends on today's date.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { openDb, setSetting } from '../server/db.js';
import { createApp } from '../server/index.js';
import { startSession } from '../server/auth.js';
import { isPlanningTeam, PLANNING_TEAM_MESSAGE } from '../server/calendar-access.js';
import { releaseDue } from '../server/calendar-releases.js';

let db, server, base;
const cookies = {};
const ids = {};
const run = (sql, ...args) => Number(db.prepare(sql).run(...args).lastInsertRowid);
const now = () => new Date('2027-03-01T12:00:00Z');

before(async () => {
  db = openDb(':memory:');
  server = createApp({ db, uploadDir: fs.mkdtempSync(path.join(os.tmpdir(), 'mb-planteam-')), now }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  db.exec("INSERT INTO campuses (id, name, short_name, timezone) VALUES (1, 'North', 'North', 'America/Chicago')");
  ids.default = run("INSERT INTO teams (name) VALUES ('Pastoral')");
  ids.batch = run("INSERT INTO teams (name) VALUES ('Operations')");
  ids.plain = run("INSERT INTO teams (name) VALUES ('Greeters')");
  setSetting(db, 'calendar_planning_teams', [ids.default]);
  const rel = run("INSERT INTO calendar_releases (name, release_at, created_by) VALUES ('2027', '2027-12-15T10:00', NULL)");
  ids.rel = rel;
  run('INSERT INTO calendar_release_teams (release_id, team_id) VALUES (?, ?)', rel, ids.batch);
  // [key, role, campus list, leads]
  for (const [key, role, campuses, leads] of [['admin', 'admin', null], ['adminN', 'admin', '[1]'], ['staff', 'staff', null], ['leader', 'leader', null, ['batch', 'plain']], ['target', 'volunteer', null]]) {
    const pid = run("INSERT INTO people (first_name, last_name, status, campus_id) VALUES (?, 'Test', 'member', 1)", key);
    ids[`p_${key}`] = pid;
    const uid = run('INSERT INTO users (email, role, campus_ids, person_id) VALUES (?, ?, ?, ?)', `${key}@mb.org`, role, campuses, pid);
    for (const t of leads || []) run('INSERT INTO team_members (team_id, person_id, is_leader) VALUES (?, ?, 1)', ids[t], pid);
    startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies[key] = v.split(';')[0]; } }, uid);
  }
});
after(() => server.close());

async function api(who, method, url, body) {
  const res = await fetch(`${base}/api${url}`, { method, headers: { 'content-type': 'application/json', 'x-mb': '1', cookie: cookies[who] }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data = text;
  try { data = JSON.parse(text); } catch { /* text */ }
  return { status: res.status, data };
}
const put = (who, team, person, body = {}) => api(who, 'PUT', `/teams/${ids[team]}/members/${ids[`p_${person}`]}`, body);
const del = (who, team, person) => api(who, 'DELETE', `/teams/${ids[team]}/members/${ids[`p_${person}`]}`);
const on = (team, person) => Boolean(db.prepare('SELECT 1 FROM team_members WHERE team_id = ? AND person_id = ?').get(ids[team], ids[`p_${person}`]));

test('staff cannot add themselves to a planning team, in the defaults or in a batch', async () => {
  for (const team of ['default', 'batch']) {
    const r = await put('staff', team, 'staff');
    assert.equal(r.status, 403);
    assert.equal(r.data.error, PLANNING_TEAM_MESSAGE);
    assert.equal(on(team, 'staff'), false);
  }
});

test('a team leader cannot add or remove anyone on a planning team', async () => {
  const r = await put('leader', 'batch', 'target');
  assert.equal(r.status, 403);
  assert.equal(r.data.error, PLANNING_TEAM_MESSAGE);
  assert.equal(on('batch', 'target'), false);
  run('INSERT INTO team_members (team_id, person_id) VALUES (?, ?)', ids.batch, ids.p_target);
  assert.equal((await del('leader', 'batch', 'target')).status, 403);
  assert.equal(on('batch', 'target'), true);
  assert.equal((await del('staff', 'batch', 'target')).status, 403);
  // Positions of someone already on the team are not a change of who is on it.
  assert.equal((await put('leader', 'batch', 'target', { position_ids: [] })).status, 200);
  db.prepare('DELETE FROM team_members WHERE team_id = ? AND person_id = ?').run(ids.batch, ids.p_target);
});

test('an admin can add and remove, church-wide or campus-limited', async () => {
  assert.equal((await put('admin', 'batch', 'target')).status, 200);
  assert.equal(on('batch', 'target'), true);
  assert.equal((await del('admin', 'batch', 'target')).status, 200);
  assert.equal((await put('adminN', 'default', 'target')).status, 200);
  assert.equal((await del('adminN', 'default', 'target')).status, 200);
  assert.equal(on('default', 'target'), false);
});

test('an ordinary team behaves as before', async () => {
  assert.equal((await put('staff', 'plain', 'staff')).status, 200);
  assert.equal((await put('leader', 'plain', 'target')).status, 200);
  assert.equal((await del('leader', 'plain', 'target')).status, 200);
  assert.equal(on('plain', 'target'), false);
});

test('team detail says whether it is a planning team, and a released batch makes it ordinary', async () => {
  assert.equal((await api('staff', 'GET', `/teams/${ids.batch}`)).data.planning, true);
  assert.equal((await api('staff', 'GET', `/teams/${ids.plain}`)).data.planning, false);
  assert.equal(isPlanningTeam(db, ids.batch), true);
  db.prepare("UPDATE calendar_releases SET release_at = '2027-02-01T10:00' WHERE id = ?").run(ids.rel);
  assert.equal(releaseDue(db, { now }), 1);
  assert.equal(isPlanningTeam(db, ids.batch), false);
  assert.equal((await put('staff', 'batch', 'staff')).status, 200);
  assert.equal(isPlanningTeam(db, ids.default), true, 'the defaults stay planning teams');
  assert.equal((await put('staff', 'default', 'target')).status, 403);
});
