// Fixes from the every-role QA pass (Dec 1): kind validation (service length, offering date and method,
// chat message length), the same-email warning on a new person, and the menu flag for Kids check-in.
// Every date is fixed or far past/future, so none of this depends on today's date.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { openDb, setSetting } from '../server/db.js';
import { createApp } from '../server/index.js';
import { startSession } from '../server/auth.js';

let server, base, db;
const cookies = {};

before(async () => {
  db = openDb(':memory:');
  server = createApp({ db, uploadDir: fs.mkdtempSync(path.join(os.tmpdir(), 'mb-qf1-')) }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  db.exec("INSERT INTO campuses (id, name, short_name, timezone) VALUES (1, 'North', 'North', 'America/Chicago'), (2, 'South', 'South', 'America/Chicago')");
  db.exec("INSERT INTO funds (name) VALUES ('Tithe')");
  const make = (key, role, extra = {}) => {
    const id = Number(db.prepare('INSERT INTO users (email, role, finance, campus_ids) VALUES (?, ?, ?, ?)').run(`${key}@mb.test`, role, extra.finance || 0, extra.campuses || null).lastInsertRowid);
    startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies[key] = v.split(';')[0]; } }, id);
    return id;
  };
  make('admin', 'admin', { finance: 1 }); make('staff', 'staff'); make('nstaff', 'staff', { campuses: '[1]' });
  make('leader', 'leader'); const granted = make('granted', 'leader'); make('vol', 'volunteer');
  setSetting(db, 'checkin_user_ids', [granted]);
});
after(() => server.close());

async function api(who, method, url, body) {
  const res = await fetch(`${base}/api${url}`, { method, headers: { 'x-mb': '1', 'content-type': 'application/json', cookie: cookies[who] }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: await res.json().catch(() => null) };
}

test('a service can be at most 24 hours long, with a kind message', async () => {
  const day = '2031-05-04';
  const long = await api('admin', 'POST', '/services', { campus_id: 1, starts_at: `${day}T10:00`, duration_min: 1441 });
  assert.equal(long.status, 400);
  assert.match(long.data.error, /24 hours/);
  assert.equal((await api('admin', 'POST', '/services', { campus_id: 1, starts_at: `${day}T10:00`, duration_min: 1440 })).status, 201);
  const svc = (await api('admin', 'POST', '/services', { campus_id: 1, starts_at: `${day}T12:00`, duration_min: 60 })).data;
  assert.equal((await api('admin', 'PATCH', `/services/${svc.id}`, { duration_min: 99999 })).status, 400);
  assert.equal((await api('admin', 'POST', '/series', { campus_id: 1, starts_on: day, start_time: '10:00', duration_min: 5000, every_weeks: 1 })).status, 400);
});

test('cash batches: not a year ahead, and an unknown method is refused (never quietly cash)', async () => {
  const fund = db.prepare("SELECT id FROM funds WHERE name = 'Tithe'").get().id;
  const batch = (extra, gift = {}) => api('admin', 'POST', '/finance/batches', { given_on: '2020-03-01', campus_id: 1, gifts: [{ fund_id: fund, amount: '10', method: 'cash', ...gift }], ...extra });
  const far = await batch({ given_on: '2999-03-01' });
  assert.equal(far.status, 400);
  assert.match(far.data.error, /more than a year away/);
  const odd = await batch({}, { method: 'bitcoin' });
  assert.equal(odd.status, 400);
  assert.match(odd.data.error, /cash, check or other/);
  assert.equal((await batch({}, { method: 'check', check_number: '12' })).status, 201);
  const blank = await batch({}, { method: '' });
  assert.equal(blank.status, 201, 'left blank it is still cash');
  const saved = (await api('admin', 'GET', `/finance/batches/${blank.data.id}`)).data;
  assert.equal(saved.gifts[0].method, 'cash');
});

test('a new person with an email someone else uses is added, with a warning', async () => {
  const first = await api('admin', 'POST', '/people', { first_name: 'Ann', last_name: 'One', email: 'shared@example.org', campus_id: 1, new_household: true });
  assert.equal(first.status, 201);
  assert.equal(first.data.warning, undefined, 'nobody else has it yet');
  const second = await api('admin', 'POST', '/people', { first_name: 'Bob', last_name: 'Two', email: 'SHARED@example.org', campus_id: 1, new_household: true });
  assert.equal(second.status, 201, 'a family can share an email: it is allowed');
  assert.match(second.data.warning, /Someone already uses this email/);
  assert.equal(second.data.email_match.id, first.data.id);
  // A leader is told, but not who (nothing new leaks).
  const third = await api('leader', 'POST', '/people', { first_name: 'Cy', last_name: 'Three', email: 'shared@example.org', campus_id: 1, new_household: true });
  assert.equal(third.status, 201);
  assert.match(third.data.warning, /duplicate/);
  assert.equal(third.data.email_match, undefined);
  // Campus-limited staff are only warned about people at their own campuses.
  const south = await api('admin', 'POST', '/people', { first_name: 'Sue', last_name: 'South', email: 'south-only@example.org', campus_id: 2, new_household: true });
  assert.equal(south.status, 201);
  const mine = await api('nstaff', 'POST', '/people', { first_name: 'Nan', last_name: 'North', email: 'south-only@example.org', campus_id: 1, new_household: true });
  assert.equal(mine.status, 201);
  assert.equal(mine.data.warning, undefined);
});

test('a chat message over 4,000 characters is refused kindly, not cut short', async () => {
  const chat = (await api('admin', 'POST', '/chats', { name: 'Long talk', person_ids: [] })).data;
  const over = await api('admin', 'POST', `/chats/${chat.id}/messages`, { body: 'x'.repeat(4001) });
  assert.equal(over.status, 400);
  assert.match(over.data.error, /4,001 characters/);
  assert.match(over.data.error, /4,000/);
  const ok = await api('admin', 'POST', `/chats/${chat.id}/messages`, { body: 'y'.repeat(4000) });
  assert.equal(ok.status, 201);
  assert.equal(ok.data.body.length, 4000);
});

test('/me says whether the account can open Kids check-in (for the menu only)', async () => {
  assert.equal((await api('admin', 'GET', '/me')).data.canCheckin, true);
  assert.equal((await api('staff', 'GET', '/me')).data.canCheckin, true);
  assert.equal((await api('leader', 'GET', '/me')).data.canCheckin, false);
  assert.equal((await api('granted', 'GET', '/me')).data.canCheckin, true);
  assert.equal((await api('vol', 'GET', '/me')).data.canCheckin, false);
  assert.equal((await api('leader', 'GET', '/checkin/campuses')).status, 403, 'the route still enforces it');
});

test('a neutral favicon is served without signing in, and every page links it', async () => {
  const icon = await fetch(`${base}/icons/favicon.svg`);
  assert.equal(icon.status, 200);
  assert.match(icon.headers.get('content-type'), /svg/);
  const old = await fetch(`${base}/favicon.ico`, { redirect: 'manual' });
  assert.equal(old.status, 302);
  assert.equal(old.headers.get('location'), '/icons/favicon.svg');
  const pub = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'public');
  for (const f of ['app.html', 'login.html', 'app/index.html', 'checkin.html', 'give.html', 'respond.html', 'privacy.html']) {
    assert.match(fs.readFileSync(path.join(pub, f), 'utf8'), /<link rel="icon" href="\/icons\/favicon\.svg"/, f);
  }
});
