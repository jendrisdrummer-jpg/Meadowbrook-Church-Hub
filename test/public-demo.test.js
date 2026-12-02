// Public demo mode (MB_PUBLIC_DEMO=1): off means the live Hub is unchanged; on means one-click
// made-up accounts only, a throwaway database, no real services, and a fresh church every night.
// Nothing here depends on today's date: the clock is passed in, and dates are only compared to each other.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import { openDb, hashToken } from '../server/db.js';
import { createApp } from '../server/index.js';
import { DEMO_ACCOUNTS, REAL_ONLY, blockedInDemo, demoEnvProblems, resetImportCount } from '../server/demo-profile.js';
import { createDemo, demoDirProblem, demoStartupProblems, runPublicDemo } from '../server/publicdemo.js';
import { sendMail, outbox, canSendMail } from '../server/mail.js';
import { sendPush } from '../server/push.js';
import { repoRoot } from '../server/sample.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-demo-test-'));
const servers = [];
after(() => { servers.forEach((s) => s.close()); fs.rmSync(tmp, { recursive: true, force: true }); });

// createApp reads the environment when it starts, so set it first and put it back after.
async function withEnv(vars, fn) {
  const names = [...REAL_ONLY.map(([n]) => n), 'MB_PUBLIC_DEMO', 'MB_DEV_LOGIN', 'MB_DEMO_DIR'];
  const saved = Object.fromEntries(names.map((k) => [k, process.env[k]]));
  for (const k of names) delete process.env[k];
  Object.assign(process.env, vars);
  try { return await fn(); } finally {
    for (const k of names) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  }
}
const listen = async (handler) => {
  const server = http.createServer(handler).listen(0);
  servers.push(server);
  await new Promise((r) => server.once('listening', r));
  return `http://127.0.0.1:${server.address().port}`;
};
const json = (base, url, body, headers = {}) => fetch(base + url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-mb': '1', ...headers }, body: JSON.stringify(body) });

// ------------------------------------------------------------------ off: nothing changes
test('without MB_PUBLIC_DEMO the demo routes and pages do not exist', async () => {
  await withEnv({}, async () => {
    const base = await listen(createApp({ db: openDb(':memory:'), uploadDir: tmp }));
    assert.equal((await json(base, '/auth/demo', { who: 'pastor' })).status, 404, 'demo sign-in is not there');
    const options = await (await fetch(`${base}/auth/options`)).json();
    assert.equal('demo' in options, false);
    assert.equal(options.dev, false);
    const page = await (await fetch(`${base}/login`)).text();
    assert.ok(!page.includes('demo-banner'), 'no banner script on the sign-in page');
    assert.ok(!(await (await fetch(`${base}/`)).text()).includes('demo-banner'));
    for (const url of ['/', '/login', '/app/']) assert.ok(!(await (await fetch(base + url)).text()).includes('Switch role'), `no switch-role marker on ${url}`);
    assert.equal((await fetch(`${base}/js/demo-banner.js`)).status, 200, 'static file exists but no page loads it');
    // Real routes are not shut: an upload route answers with its own guard (401), not the demo's 403.
    const r = await fetch(`${base}/api/chats/1/files`, { method: 'POST', headers: { 'x-mb': '1', 'content-type': 'text/plain' }, body: 'x' });
    assert.equal(r.status, 401);
    assert.equal((await fetch(`${base}/auth/google`, { redirect: 'manual' })).status, 500, 'Google sign-in answers as it always did (not configured here)');
  });
});

test('only the exact value 1 turns demo mode on', async () => {
  for (const v of ['', '0', 'true', 'yes', 'on']) {
    await withEnv({ MB_PUBLIC_DEMO: v }, async () => {
      const base = await listen(createApp({ db: openDb(':memory:'), uploadDir: tmp }));
      assert.equal((await json(base, '/auth/demo', { who: 'pastor' })).status, 404, `MB_PUBLIC_DEMO=${JSON.stringify(v)}`);
    });
  }
});

// ------------------------------------------------------------------ on: the one-click sign-in
test('demo sign-in signs into the five fixed accounts and nothing else', async () => {
  await withEnv({ MB_PUBLIC_DEMO: '1', MB_DEMO_DIR: path.join(tmp, 'signin') }, async () => {
    const demo = createDemo({ createApp, dir: path.join(tmp, 'signin') });
    const base = await listen(demo.handler);
    const options = await (await fetch(`${base}/auth/options`)).json();
    assert.deepEqual(options.demo.map((a) => a.key), ['pastor', 'staff', 'leader', 'volunteer', 'waiting']);
    assert.equal(options.google, false); assert.equal(options.email, false); assert.equal(options.signups, false); assert.equal(options.dev, false);
    for (const [key, account] of Object.entries(DEMO_ACCOUNTS)) {
      const r = await json(base, '/auth/demo', { who: key });
      assert.equal(r.status, 200, key);
      const cookie = r.headers.get('set-cookie').split(';')[0];
      const me = await (await fetch(`${base}/api/me`, { headers: { cookie } })).json();
      assert.equal(me.email, account.email); assert.equal(me.role, account.role); assert.equal(me.demo, true);
    }
    // Only a fixed key works: an email, an unknown key, or an object-prototype name does not.
    for (const who of ['pastor@gracecommunity.example', 'admin', '__proto__', 'constructor', '', undefined, ['pastor']]) {
      assert.equal((await json(base, '/auth/demo', { who })).status, 400, JSON.stringify(who));
    }
    assert.equal((await fetch(`${base}/auth/demo`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"who":"pastor"}' })).status, 403, 'needs the x-mb header like every other write');
    assert.equal((await fetch(`${base}/auth/demo`)).status, 404, 'not a GET');
    // A visitor who changed an account's role gets it back on the next click.
    demo.db.prepare('UPDATE users SET role = ?, active = 0 WHERE email = ?').run('volunteer', DEMO_ACCOUNTS.pastor.email);
    const again = await json(base, '/auth/demo', { who: 'pastor' });
    assert.equal(again.status, 200);
    assert.equal((await (await fetch(`${base}/api/me`, { headers: { cookie: again.headers.get('set-cookie').split(';')[0] } })).json()).role, 'admin');
  });
});

test('switching role signs the first session out and the second is the new role', async () => {
  await withEnv({ MB_PUBLIC_DEMO: '1', MB_DEMO_DIR: path.join(tmp, 'switch') }, async () => {
    const demo = createDemo({ createApp, dir: path.join(tmp, 'switch') });
    const base = await listen(demo.handler);
    const me = (cookie) => fetch(`${base}/api/me`, { headers: { cookie } });
    const first = await json(base, '/auth/demo', { who: 'staff' });
    const staff = first.headers.get('set-cookie').split(';')[0];
    assert.equal((await (await me(staff)).json()).role, 'staff');
    // What the Switch role button does: the existing sign-out, then the existing one-click sign-in.
    const out = await json(base, '/auth/logout', {}, { cookie: staff });
    assert.equal(out.status, 200);
    assert.equal((await me(staff)).status, 401, 'the first session has ended');
    const second = await json(base, '/auth/demo', { who: 'volunteer' });
    const volunteer = second.headers.get('set-cookie').split(';')[0];
    const now = await (await me(volunteer)).json();
    assert.equal(now.role, 'volunteer'); assert.equal(now.demo, true);
    // The menu's labels come from the sign-in options: Admin, not Pastor (admin).
    const options = await (await fetch(`${base}/auth/options`)).json();
    assert.deepEqual(options.demo.map((a) => a.label), ['Admin', 'Staff', 'Team leader', 'Volunteer', 'Waiting account']);
    assert.ok(options.demo.every((a) => !a.note));
  });
});

test('the Waiting account really is waiting, and a staff confirm lasts only until the next demo sign-in', async () => {
  const email = DEMO_ACCOUNTS.waiting.email;
  // Off: the key does not exist at all.
  await withEnv({}, async () => {
    const base = await listen(createApp({ db: openDb(':memory:'), uploadDir: tmp }));
    assert.equal((await json(base, '/auth/demo', { who: 'waiting' })).status, 404);
  });
  await withEnv({ MB_PUBLIC_DEMO: '1' }, async () => {
    const demo = createDemo({ createApp, dir: path.join(tmp, 'waiting'), log: () => {} });
    const base = await listen(demo.handler);
    const signIn = async (who) => (await json(base, '/auth/demo', { who })).headers.get('set-cookie').split(';')[0];
    const get = (url, cookie) => fetch(base + url, { headers: { cookie } });
    const row = () => demo.db.prepare('SELECT u.id, u.role, u.person_id, p.status, p.signed_up_at FROM users u LEFT JOIN people p ON p.id = u.person_id WHERE u.email = ?').get(email);
    // Seeded as a volunteer with no switches, linked to a self sign-up who is still a guest.
    const seeded = row();
    assert.equal(seeded.role, 'volunteer'); assert.equal(seeded.status, 'guest'); assert.ok(seeded.signed_up_at);
    const waiting = await signIn('waiting');
    const me = await (await get('/api/me', waiting)).json();
    assert.equal(me.email, email); assert.equal(me.limited, true); assert.equal(me.demo, true);
    // Locked like any waiting account: People answers 403 not_linked; the app's config and a visitor's routes stay open.
    const locked = await get('/api/people', waiting);
    assert.equal(locked.status, 403); assert.equal((await locked.json()).not_linked, true);
    assert.equal((await get('/api/app/config', waiting)).status, 200);
    // Staff confirm them (status Member): the account is no longer waiting...
    const staff = await signIn('staff');
    const confirm = await fetch(`${base}/api/people/${seeded.person_id}`, { method: 'PATCH', headers: { 'content-type': 'application/json', 'x-mb': '1', cookie: staff }, body: JSON.stringify({ status: 'member' }) });
    assert.equal(confirm.status, 200);
    assert.equal((await (await get('/api/me', waiting)).json()).limited, false);
    // ...and also link it elsewhere and promote it by hand; the next demo sign-in undoes all of it.
    const other = demo.db.prepare("SELECT id FROM people WHERE id != ? AND id NOT IN (SELECT person_id FROM users WHERE person_id IS NOT NULL) ORDER BY id LIMIT 1").get(seeded.person_id).id;
    demo.db.prepare("UPDATE users SET role = 'staff', person_id = ?, finance = 1 WHERE id = ?").run(other, seeded.id);
    const again = await signIn('waiting');
    const back = row();
    assert.equal(back.person_id, seeded.person_id); assert.equal(back.status, 'guest'); assert.equal(back.role, 'volunteer');
    assert.equal((await (await get('/api/me', again)).json()).limited, true);
    assert.equal((await get('/api/people', again)).status, 403);
    // If the person was removed, the account is simply unlinked, which is waiting too.
    demo.db.prepare('UPDATE users SET person_id = NULL WHERE id = ?').run(seeded.id);
    demo.db.prepare('DELETE FROM people WHERE id = ?').run(seeded.person_id);
    const unlinked = await signIn('waiting');
    assert.equal((await (await get('/api/me', unlinked)).json()).limited, true);
    // Unknown keys still do not work.
    for (const who of ['waiting@gracecommunity.example', 'Waiting', 'unconfirmed']) assert.equal((await json(base, '/auth/demo', { who })).status, 400, who);
  });
});

test('demo sign-in is rate limited', async () => {
  await withEnv({ MB_PUBLIC_DEMO: '1' }, async () => {
    const base = await listen(createApp({ db: openDb(':memory:'), uploadDir: tmp }));
    let last = 0;
    for (let i = 0; i < 130 && last !== 429; i++) last = (await json(base, '/auth/demo', { who: 'nobody' })).status;
    assert.equal(last, 429);
  });
});

test('other ways in are shut in the demo, and real services answer "Not available in the demo."', async () => {
  await withEnv({ MB_PUBLIC_DEMO: '1' }, async () => {
    const base = await listen(createApp({ db: openDb(':memory:'), uploadDir: tmp }));
    for (const [url, body] of [['/auth/password', { email: 'a@b.co', password: 'x' }], ['/auth/code', { email: 'a@b.co' }], ['/auth/code/verify', { email: 'a@b.co', code: '123456' }], ['/auth/dev', { email: 'a@b.co' }]]) {
      assert.equal((await json(base, url, body)).status, 403, url);
    }
    assert.equal((await fetch(`${base}/auth/google`)).status, 403);
    assert.equal((await fetch(`${base}/auth/google/drive`)).status, 403);
    for (const [method, url] of [['POST', '/api/chats/1/files'], ['POST', '/api/songs/1/files'], ['POST', '/api/people/1/photo'], ['POST', '/api/app/images'], ['PUT', '/api/media/setup'],
      ['POST', '/api/media/sync'], ['POST', '/api/media'], ['POST', '/api/backups/run'], ['POST', '/api/push/subscriptions'], ['POST', '/api/giving/checkout'], ['POST', '/stripe/webhook']]) {
      const r = await fetch(base + url, { method, headers: { 'x-mb': '1', 'content-type': 'text/plain' }, body: 'x' });
      assert.equal(r.status, 403, `${method} ${url}`);
      assert.equal((await r.json()).error, 'Not available in the demo.');
    }
    // Reading is fine: the Library and Settings pages still load.
    assert.notEqual((await fetch(`${base}/api/media/setup`)).status, 403);
  });
});

test('the pages carry the banner in demo mode', async () => {
  await withEnv({ MB_PUBLIC_DEMO: '1' }, async () => {
    const base = await listen(createApp({ db: openDb(':memory:'), uploadDir: tmp }));
    for (const url of ['/', '/login', '/app/', '/checkin', '/give']) {
      const page = await (await fetch(base + url)).text();
      assert.ok(page.includes('/js/demo-banner.js') && page.includes('/css/demo.css'), url);
    }
  });
  const script = fs.readFileSync(path.join(repoRoot, 'public/js/demo-banner.js'), 'utf8');
  assert.ok(script.includes('All names and data are made up. Changes reset every night.'));
  assert.ok(script.includes('Switch role') && script.includes('/auth/logout') && script.includes('/auth/demo'));
});

test('which routes are shut is a closed list', () => {
  assert.equal(blockedInDemo('POST', '/api/chats/7/files'), true);
  assert.equal(blockedInDemo('GET', '/api/chats/7/files'), false);
  assert.equal(blockedInDemo('GET', '/api/people'), false);
  assert.equal(blockedInDemo('PATCH', '/api/people/3'), false);
  assert.equal(blockedInDemo('POST', '/api/people/3/photo'), true);
  assert.equal(blockedInDemo('POST', '/api/site/images'), true, 'website photo uploads');
  assert.equal(blockedInDemo('POST', '/API/Site/Images/'), true, 'case and a trailing slash make no difference');
  assert.equal(blockedInDemo('GET', '/api/site/images'), false);
});

// ------------------------------------------------------------------ safe start
test('the demo refuses a /data path or anything outside the temp and data folders', () => {
  assert.match(demoDirProblem('/data'), /\/data/);
  assert.match(demoDirProblem('/data/demo'), /real church/);
  assert.match(demoDirProblem('/data/../data/x'), /\/data/);
  assert.match(demoDirProblem('/var/lib/church'), /refuses to start/);
  assert.match(demoDirProblem('/home/church/hub'), /refuses to start/);
  assert.equal(demoDirProblem(path.join(os.tmpdir(), 'x')), null);
  assert.equal(demoDirProblem(path.join(repoRoot, 'data', 'demo')), null);
  const link = path.join(tmp, 'to-data');
  fs.symlinkSync('/data', link);
  assert.match(demoDirProblem(path.join(link, 'x')), /\/data/, 'a link into /data does not get around it');
});

test('the demo refuses to start when real keys are in the environment, and never prints them', () => {
  assert.deepEqual(demoEnvProblems({}), []);
  for (const [name] of REAL_ONLY) {
    const problems = demoEnvProblems({ [name]: 'SECRET-VALUE-123' });
    assert.equal(problems.length, 1, name);
    assert.ok(problems[0].includes(name) && !problems[0].includes('SECRET-VALUE-123'), name);
  }
  assert.equal(demoEnvProblems({ VAPID_PRIVATE_KEY: 'x' }).length, 1, 'push keys');
  assert.equal(demoEnvProblems({ STRIPE_SECRET_KEY: '  ' }).length, 0, 'blank is not set');
  assert.ok(demoStartupProblems({ GOOGLE_CLIENT_ID: 'x' }, path.join(os.tmpdir(), 'x')).length > 0);
  assert.ok(demoStartupProblems({}, '/data/demo').length > 0);
  // The real thing: the server process exits with an error and writes nothing.
  const run = (env) => spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/index.js'], { cwd: repoRoot, encoding: 'utf8', timeout: 30000, env: { PATH: process.env.PATH, PORT: '0', MB_PUBLIC_DEMO: '1', ...env } });
  const dataDir = path.join(tmp, 'x', 'data');
  const a = run({ MB_DEMO_DIR: '/data/demo-test' });
  assert.equal(a.status, 1); assert.match(a.stderr, /will not start/); assert.match(a.stderr, /\/data/);
  const b = run({ MB_DEMO_DIR: path.join(os.tmpdir(), 'mb-never-made'), STRIPE_SECRET_KEY: 'sk_live_SECRET-VALUE-123' });
  assert.equal(b.status, 1); assert.match(b.stderr, /STRIPE_SECRET_KEY/); assert.ok(!b.stderr.includes('SECRET-VALUE-123') && !b.stdout.includes('SECRET-VALUE-123'));
  assert.equal(fs.existsSync(path.join(os.tmpdir(), 'mb-never-made')), false, 'no folder or database was made');
  assert.equal(fs.existsSync(dataDir), false);
});

test('the demo will not delete a database that is not marked as sample data', async () => {
  const dir = path.join(tmp, 'unmarked');
  fs.mkdirSync(dir);
  const db = openDb(path.join(dir, 'demo-1.db')); // a real-looking database: migrated, no sample marker
  db.close();
  await assert.rejects(withEnv({}, () => createDemo({ createApp, dir })), /not marked as sample data/);
  assert.ok(fs.existsSync(path.join(dir, 'demo-1.db')), 'left alone');
});

// ------------------------------------------------------------------ nothing leaves the demo
test('outbound services are off in demo mode', async () => {
  await withEnv({ MB_PUBLIC_DEMO: '1', MB_DEMO_DIR: path.join(tmp, 'out') }, async () => {
    const realFetch = globalThis.fetch;
    const { demo, server } = runPublicDemo({ createApp, port: 0 });
    servers.push(server);
    try {
      // Every call to another site is refused (Stripe, YouTube, Mux, Drive, push services…).
      for (const url of ['https://api.stripe.com/v1/charges', 'https://www.googleapis.com/youtube/v3/videos', 'https://api.mux.com/video/v1/assets', 'https://push.example/abc']) {
        await assert.rejects(fetch(url), /Offline mode/, url);
      }
      // Email stays in the outbox even if mail were configured; sign-in by email is off.
      process.env.MB_SMTP_USER = 'x@example.org'; process.env.MB_SMTP_PASS = 'pw';
      const before = outbox.length;
      await sendMail({ to: 'someone@example.org', subject: 'Hi', text: 'Hello' });
      assert.equal(outbox.length, before + 1, 'kept, not sent');
      assert.equal(canSendMail(), false);
      assert.equal(await sendPush({ endpoint: 'https://push.example/abc', p256dh: 'x', auth: 'y' }, {}, {}, 'mailto:a@b.co'), 0, 'no push');
      // This server answers.
      assert.equal((await realFetch(`http://127.0.0.1:${server.address().port}/healthz`)).status, 200);
      // Nothing was written outside the demo's own folder.
      assert.equal(demo.dir, path.join(tmp, 'out'));
    } finally { globalThis.fetch.restore?.(); delete process.env.MB_SMTP_USER; delete process.env.MB_SMTP_PASS; }
  });
});

// ------------------------------------------------------------------ the made-up church and the reset
test('the demo church is made up: Grace Community, two campuses, no real names or addresses', async () => {
  await withEnv({}, async () => {
    const demo = createDemo({ createApp, dir: path.join(tmp, 'seed') });
    const db = demo.db;
    const one = (sql) => db.prepare(sql).get();
    assert.equal(JSON.parse(one("SELECT value FROM settings WHERE key = 'church_name'").value), 'Grace Community Church');
    assert.equal(one("SELECT value FROM settings WHERE key = 'sample_data'").value, '1');
    assert.deepEqual(db.prepare('SELECT short_name FROM campuses ORDER BY id').all().map((c) => c.short_name), ['North', 'South']);
    for (const t of ['people', 'users']) {
      const bad = db.prepare(`SELECT email FROM ${t} WHERE email != '' AND email NOT LIKE '%@example.com' AND email NOT LIKE '%.example'`).all();
      assert.deepEqual(bad, [], `${t} emails are all reserved example addresses`);
    }
    const text = JSON.stringify([db.prepare('SELECT name, address FROM campuses').all(), db.prepare('SELECT name FROM teams').all(), db.prepare('SELECT title FROM events').all(), db.prepare('SELECT title FROM media').all(), db.prepare('SELECT name FROM groups').all(), db.prepare("SELECT value FROM settings WHERE key NOT LIKE 'vapid%'").all()]);
    assert.ok(!/meadow/i.test(text + JSON.stringify(db.prepare('SELECT address, city FROM households').all())), 'nothing Meadowbrook-like: no names, streets or places');
    for (const a of Object.values(DEMO_ACCOUNTS)) assert.equal(one(`SELECT role FROM users WHERE email = '${a.email}'`)?.role, a.role, a.email);
    // Adult-heavy, with children for check-in.
    const adults = one("SELECT COUNT(*) n FROM people WHERE household_role = 'adult'").n;
    const kids = one("SELECT COUNT(*) n FROM people WHERE household_role = 'child'").n;
    assert.ok(adults > kids && kids >= 10, `${adults} adults, ${kids} children`);
    // Services on both sides of "now", relative to the clock the seed used.
    assert.ok(one("SELECT COUNT(*) n FROM services WHERE date(starts_at) < date('now', '-1 day')").n > 0);
    assert.ok(one("SELECT COUNT(*) n FROM services WHERE date(starts_at) > date('now')").n > 0);
    assert.deepEqual(db.prepare('SELECT DISTINCT group_type FROM groups ORDER BY group_type').all().map((g) => g.group_type), ['Growth', 'Serve', 'Social']);
    for (const t of ['classes', 'songs', 'events', 'forms', 'studies', 'media', 'households']) assert.ok(one(`SELECT COUNT(*) n FROM ${t}`).n > 0, t);
    assert.equal(one("SELECT COUNT(*) n FROM media WHERE thumbnail != '' OR image != ''").n, 0, 'no pictures');
    assert.equal(one("SELECT COUNT(*) n FROM events WHERE image != ''").n, 0, 'no pictures');
  });
});

test('the 3 a.m. reset happens once a day, and a reset gives back a fresh church', async () => {
  await withEnv({ MB_PUBLIC_DEMO: '1' }, async () => {
    const demo = createDemo({ createApp, dir: path.join(tmp, 'reset'), log: () => {} });
    const base = await listen(demo.handler);
    // A visitor's changes, and a signed-in session.
    demo.db.prepare("INSERT INTO people (first_name, last_name) VALUES ('Visitor', 'Test')").run();
    const cookie = (await json(base, '/auth/demo', { who: 'pastor' })).headers.get('set-cookie').split(';')[0];
    assert.equal((await fetch(`${base}/api/me`, { headers: { cookie } })).status, 200);
    const before = demo.db;
    // The clock is passed in. Not 3 a.m.: nothing happens.
    assert.equal(demo.nightly(new Date(2031, 4, 10, 2, 59)), false);
    assert.equal(demo.nightly(new Date(2031, 4, 10, 4, 0)), false);
    assert.equal(demo.db, before);
    assert.equal(demo.nightly(new Date(2031, 4, 10, 3, 0)), true, 'at 3 a.m.');
    assert.equal(demo.nightly(new Date(2031, 4, 10, 3, 30)), false, 'only once that day');
    assert.equal(demo.nightly(new Date(2031, 4, 11, 3, 5)), true, 'and again the next night');
    assert.equal(demo.db.prepare("SELECT COUNT(*) n FROM people WHERE first_name = 'Visitor'").get().n, 0, 'the visitor’s change is gone');
    assert.equal((await fetch(`${base}/api/me`, { headers: { cookie } })).status, 401, 'signed out');
    // The new church works straight away.
    assert.equal((await json(base, '/auth/demo', { who: 'volunteer' })).status, 200);
    assert.equal((await fetch(`${base}/healthz`)).status, 200);
  });
});

// ------------------------------------------------------------------ the security review's fixes
const BLOCKED_URLS = [['POST', '/api/chats/1/files'], ['POST', '/api/songs/1/files'], ['POST', '/api/people/1/photo'], ['POST', '/api/app/images'], ['POST', '/api/app-icon/512'],
  ['POST', '/api/media/uploads'], ['POST', '/api/media/1/upload'], ['PUT', '/api/media/setup'], ['POST', '/api/backups/run'], ['POST', '/api/push/subscriptions'], ['POST', '/api/giving/checkout'], ['POST', '/api/chats/1/calls'], ['GET', '/auth/google']];

test('the shut routes stay shut however the address is written (case, trailing slash)', async () => {
  for (const [m, u] of BLOCKED_URLS) {
    for (const v of [u, u.toUpperCase(), `${u}/`, `${u.toUpperCase()}//`, u.replace(/\/(\w)/g, (_x, c) => `/${c.toUpperCase()}`)]) assert.equal(blockedInDemo(m, v), true, `${m} ${v}`);
  }
  assert.equal(blockedInDemo('GET', '/API/People/'), false);
  await withEnv({ MB_PUBLIC_DEMO: '1' }, async () => {
    const base = await listen(createApp({ db: openDb(':memory:'), uploadDir: tmp }));
    for (const [m, u] of BLOCKED_URLS) {
      for (const v of [u.toUpperCase(), `${u}/`, u.toUpperCase() + '/']) {
        const r = await fetch(base + v, { method: m, headers: { 'x-mb': '1', 'content-type': 'text/plain' }, body: m === 'GET' ? undefined : 'x' });
        assert.equal(r.status, 403, `${m} ${v}`);
      }
    }
  });
});

// A signed-in session made straight in the database, so a test can reach a handler.
const sessionFor = (db, email, role) => {
  const id = Number(db.prepare('INSERT INTO users (email, role) VALUES (?, ?)').run(email, role).lastInsertRowid);
  const token = crypto.randomBytes(24).toString('base64url');
  db.prepare("INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, '2999-01-01T00:00:00.000Z')").run(hashToken(token), id);
  return { id, cookie: `mb_session=${token}` };
};

test('each file-writing handler refuses in demo mode even if the address check were skipped', async () => {
  // The app is made with demo mode off (so no address guard is installed); the flag is then turned on.
  const uploads = fs.mkdtempSync(path.join(tmp, 'handlers-'));
  await withEnv({}, async () => {
    const db = openDb(':memory:');
    const { cookie } = sessionFor(db, 'admin@example.org', 'admin');
    const base = await listen(createApp({ db, uploadDir: uploads }));
    process.env.MB_PUBLIC_DEMO = '1';
    for (const [url, type] of [['/api/app/images', 'image/png'], ['/api/chats/1/files', 'application/octet-stream'], ['/api/songs/1/files', 'application/octet-stream'], ['/api/people/1/photo', 'image/png'], ['/api/app-icon/512', 'image/png']]) {
      const r = await fetch(base + url, { method: 'POST', headers: { 'x-mb': '1', cookie, 'content-type': type }, body: Buffer.from('not a real file') });
      assert.equal(r.status, 403, url);
      assert.equal((await r.json()).error, 'Not available in the demo.', url);
    }
    assert.deepEqual(fs.readdirSync(uploads), [], 'nothing was written');
    delete process.env.MB_PUBLIC_DEMO;
    // And with the flag off the same handler answers as it always did (not the demo's message).
    const live = await fetch(`${base}/api/chats/1/files`, { method: 'POST', headers: { 'x-mb': '1', cookie, 'content-type': 'application/octet-stream' }, body: Buffer.from('x') });
    assert.notEqual((await live.json()).error, 'Not available in the demo.');
  });
});

test('visitors’ files go with a reset, and each generation has its own folder', async () => {
  await withEnv({}, async () => {
    const demo = createDemo({ createApp, dir: path.join(tmp, 'files'), log: () => {} });
    const first = demo.uploadDir;
    fs.writeFileSync(path.join(first, 'visitor.png'), 'pretend photo');
    demo.reset();
    assert.equal(fs.existsSync(path.join(first, 'visitor.png')), false, 'the file is gone');
    assert.equal(fs.existsSync(first), false);
    assert.notEqual(demo.uploadDir, first);
    assert.ok(fs.existsSync(demo.uploadDir) && fs.readdirSync(demo.uploadDir).length === 0, 'the new folder is empty');
  });
});

test('the demo starts again early when its database and uploads grow past the ceiling', async () => {
  await withEnv({}, async () => {
    const demo = createDemo({ createApp, dir: path.join(tmp, 'grow'), log: () => {}, maxBytes: 50e6 });
    assert.equal(demo.growth(), false, 'a fresh church is far under it');
    const before = demo.db;
    const big = path.join(demo.uploadDir, 'big.bin');
    fs.writeFileSync(big, Buffer.alloc(51e6));
    assert.ok(demo.bytes() > 50e6);
    assert.equal(demo.tick(new Date(2031, 4, 10, 12, 0)), true, 'noon, but over the ceiling');
    assert.notEqual(demo.db, before);
    assert.equal(fs.existsSync(big), false);
    assert.equal(demo.growth(), false);
  });
});

test('a failed reset leaves the running church alone, leaves nothing partial, and is tried again', async () => {
  await withEnv({}, async () => {
    let calls = 0; let failNext = false;
    const flaky = (opts) => { calls++; if (failNext) throw new Error('boom'); return createApp(opts); };
    const dir = path.join(tmp, 'flaky');
    const demo = createDemo({ createApp: flaky, dir, log: () => {} });
    const before = demo.db;
    failNext = true;
    assert.throws(() => demo.nightly(new Date(2031, 4, 10, 3, 0)), /boom/);
    assert.equal(demo.db, before, 'still the old church');
    assert.deepEqual(fs.readdirSync(dir).filter((f) => /demo-2|uploads-2/.test(f)), [], 'no partial database or folder');
    failNext = false;
    assert.equal(demo.nightly(new Date(2031, 4, 10, 3, 1)), true, 'the same night is tried again');
    assert.notEqual(demo.db, before);
    assert.equal(demo.nightly(new Date(2031, 4, 10, 3, 2)), false, 'and then it counts as done');
  });
});

test('the demo’s own accounts cannot be deleted or changed, and sign-in puts them back as seeded', async () => {
  await withEnv({ MB_PUBLIC_DEMO: '1' }, async () => {
    const demo = createDemo({ createApp, dir: path.join(tmp, 'accounts'), log: () => {} });
    const base = await listen(demo.handler);
    const cookie = (await json(base, '/auth/demo', { who: 'pastor' })).headers.get('set-cookie').split(';')[0];
    const id = (email) => demo.db.prepare('SELECT id FROM users WHERE email = ?').get(email).id;
    const call = (method, url, body) => fetch(base + url, { method, headers: { 'content-type': 'application/json', 'x-mb': '1', cookie }, body: body ? JSON.stringify(body) : undefined });
    // The sequence: delete the pastor, change the pastor's role, change the others.
    assert.equal((await call('DELETE', `/api/users/${id(DEMO_ACCOUNTS.pastor.email)}`)).status, 403);
    assert.equal((await call('PATCH', `/api/users/${id(DEMO_ACCOUNTS.pastor.email)}`, { role: 'volunteer' })).status, 403);
    for (const k of ['staff', 'leader', 'volunteer', 'waiting']) {
      assert.equal((await call('PATCH', `/api/users/${id(DEMO_ACCOUNTS[k].email)}`, { role: 'admin', finance: true })).status, 403, k);
      assert.equal((await call('DELETE', `/api/users/${id(DEMO_ACCOUNTS[k].email)}`)).status, 403, k);
    }
    assert.equal(demo.db.prepare('SELECT role FROM users WHERE email = ?').get(DEMO_ACCOUNTS.pastor.email).role, 'admin');
    assert.equal((await json(base, '/auth/demo', { who: 'pastor' })).status, 200, 'the pastor can still sign in');
    // Other accounts in the demo database are still ordinary ones.
    const other = Number(demo.db.prepare("INSERT INTO users (email, role) VALUES ('someone@gracecommunity.example', 'volunteer')").run().lastInsertRowid);
    assert.equal((await call('DELETE', `/api/users/${other}`)).status, 200);
    // Whatever got through some other way is undone at sign-in: role, switches, campuses.
    demo.db.prepare("UPDATE users SET role = 'volunteer', active = 0, campus_ids = '[1]', finance = 1, announce = 1, studies = 0, site_editor = 1, role_auto = 1 WHERE email IN (?, ?)").run(DEMO_ACCOUNTS.staff.email, DEMO_ACCOUNTS.pastor.email);
    assert.equal((await json(base, '/auth/demo', { who: 'staff' })).status, 200);
    const u = demo.db.prepare('SELECT role, active, campus_ids, finance, announce, studies, site_editor, role_auto FROM users WHERE email = ?').get(DEMO_ACCOUNTS.staff.email);
    assert.deepEqual({ ...u }, { role: 'staff', active: 1, campus_ids: null, finance: 0, announce: 0, studies: 1, site_editor: 0, role_auto: 0 });
    assert.equal((await json(base, '/auth/demo', { who: 'pastor' })).status, 200);
    assert.equal(demo.db.prepare('SELECT studies, campus_ids FROM users WHERE email = ?').get(DEMO_ACCOUNTS.pastor.email).studies, 0);
  });
});

test('imports are capped per hour in the demo', async () => {
  resetImportCount();
  await withEnv({ MB_PUBLIC_DEMO: '1' }, async () => {
    const base = await listen(createApp({ db: openDb(':memory:'), uploadDir: tmp }));
    let last = 0;
    for (let i = 0; i < 40 && last !== 429; i++) last = (await json(base, '/api/import/preview', {})).status;
    assert.equal(last, 429);
  });
  resetImportCount();
});

test('the demo logs no email text or address', async () => {
  await withEnv({ MB_PUBLIC_DEMO: '1' }, async () => {
    const saved = process.env.NODE_TEST_CONTEXT; delete process.env.NODE_TEST_CONTEXT;
    const lines = []; const realLog = console.log; console.log = (...a) => lines.push(a.join(' '));
    try { await sendMail({ to: 'secret.person@example.org', subject: 'Private subject', text: 'Private body' }); } finally { console.log = realLog; process.env.NODE_TEST_CONTEXT = saved; }
    assert.deepEqual(lines, ['[demo] email suppressed']);
  });
});

test('settings: only real settings are written, and long values are refused (live and demo alike)', async () => {
  await withEnv({}, async () => {
    const db = openDb(':memory:');
    const { cookie } = sessionFor(db, 'admin@example.org', 'admin');
    const base = await listen(createApp({ db, uploadDir: tmp }));
    const patch = (body) => fetch(`${base}/api/settings`, { method: 'PATCH', headers: { 'content-type': 'application/json', 'x-mb': '1', cookie }, body: JSON.stringify(body) });
    assert.equal((await patch({ constructor: 'x', toString: 'x', hasOwnProperty: 'x', __proto__: 'x' })).status, 200);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM settings WHERE key IN ('constructor', 'toString', 'hasOwnProperty')").get().n, 0, 'nothing written for names that only exist on every object');
    assert.equal((await patch({ church_name: 'A'.repeat(120) })).status, 200);
    assert.equal((await patch({ church_name: 'A'.repeat(121) })).status, 400);
    assert.equal((await patch({ church_name: '   ' })).status, 400);
    assert.equal((await patch({ app_short_name: 'B'.repeat(501) })).status, 400);
    assert.equal((await patch({ headcount_areas: Array.from({ length: 21 }, () => 'x') })).status, 400);
    assert.equal((await patch({ headcount_areas: ['Auditorium', 'Online'] })).status, 200);
  });
});
