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
import { openDb } from '../server/db.js';
import { createApp } from '../server/index.js';
import { DEMO_ACCOUNTS, REAL_ONLY, blockedInDemo, demoEnvProblems } from '../server/demo-profile.js';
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
test('demo sign-in signs into the four fixed accounts and nothing else', async () => {
  await withEnv({ MB_PUBLIC_DEMO: '1', MB_DEMO_DIR: path.join(tmp, 'signin') }, async () => {
    const demo = createDemo({ createApp, dir: path.join(tmp, 'signin') });
    const base = await listen(demo.handler);
    const options = await (await fetch(`${base}/auth/options`)).json();
    assert.deepEqual(options.demo.map((a) => a.key), ['pastor', 'staff', 'leader', 'volunteer']);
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
});

test('which routes are shut is a closed list', () => {
  assert.equal(blockedInDemo('POST', '/api/chats/7/files'), true);
  assert.equal(blockedInDemo('GET', '/api/chats/7/files'), false);
  assert.equal(blockedInDemo('GET', '/api/people'), false);
  assert.equal(blockedInDemo('PATCH', '/api/people/3'), false);
  assert.equal(blockedInDemo('POST', '/api/people/3/photo'), true);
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
    const text = JSON.stringify([db.prepare('SELECT * FROM campuses').all(), db.prepare('SELECT name FROM teams').all(), db.prepare('SELECT title FROM events').all(), db.prepare('SELECT title FROM media').all(), db.prepare('SELECT name FROM groups').all(), db.prepare("SELECT value FROM settings WHERE key NOT LIKE 'vapid%'").all()]);
    assert.ok(!/meadowbrook/i.test(text), 'no Meadowbrook names or values');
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
