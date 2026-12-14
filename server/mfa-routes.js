// Two-step sign-in routes (/auth/mfa/*): the second step after sign-in (emailed code or authenticator), setup, and "change how I get my code".
// They sit outside /api on purpose: a session that still needs its second step (req.mfaUser, see loadUser in
// auth.js) can reach these, sign-out, and nothing else. The /api gate is `mfaGate` below.
import { churchName, tx } from './db.js';
import { audit } from './http.js';
import { rotateSession } from './auth.js';
import { closeStreams } from './live.js';
import { canSendMail } from './mail.js';
import { publicDemoOn } from './demo-profile.js';
import { createLimiter, ipAllowed, ipBucket, ipWide } from './ratelimit.js';
import {
  mfaRequired, ruleOn, mfaAvailable, KEY_MISSING_MESSAGE, enrollment, isEnrolled, secondStepMethod, clearMfa, newSecret, sealSecret, openSecret,
  otpauthUrl, groupKey, matchTotp, qrFor, sendMfaNotice, newBackupCodes, backupHash, sameHash, looksLikeBackup, BACKUP_COUNT,
  issueEmailCode, checkEmailCode, mailEmailCode, maskEmail, EMAIL_CODE_MINUTES,
} from './mfa.js';

const TRIES = 5;
const WINDOW = 15 * 60e3;
const TRIES_V4 = 20; // per IPv4 address in 15 minutes (a church office shares one)
const SENDS = 3; // emailed codes per account per 15 minutes
export const TOO_MANY = 'Too many wrong codes. Wait about 15 minutes, then try again.';
const TOO_MANY_SENDS = 'We’ve already sent a few codes. Check your inbox (and spam) for the newest one, or try again in about 15 minutes.';
const WRONG = 'That code isn’t right. Use the newest one in your authenticator app. If it keeps failing, check your phone’s date and time are set automatically.';
const WRONG_EMAIL = 'That code isn’t right, or it has expired. Use the newest email, or choose “Send a new code”.';
const WRONG_BACKUP = 'That backup code isn’t right, or it has already been used.';
const NO_BACKUP_NOW = 'Backup codes can’t be checked right now. Use the code we emailed you instead.';
const NO_MAIL = 'This server can’t send email yet, so it can’t send a code. Ask the church office to check the email settings.';

// Everything under /api answers 401 {needs_mfa:true} while the second step is still to do. /api/me gets the same
// minimal answer, so a page that asks "who am I?" learns to send the person to the second-step screen.
export function mfaGate(req, res, next) {
  if (!req.mfaUser) return next();
  res.status(401).json({ error: 'Please finish signing in with your code.', needs_mfa: true });
}

export default function mfaRoutes(app, db, { now = () => new Date() } = {}) {
  // Wrong codes only, per account and per connection (IPv6 /64, and /48 more loosely), as for the emailed codes.
  const limits = createLimiter();
  // A shared office address (IPv4) gets 20 wrong tries; an IPv6 /64 stays at 5, with the looser /48 bucket on top.
  const ipKeys = (ip) => [[`mfaip:${ipBucket(ip)}`, /^(v6:|raw:)/.test(ipBucket(ip)) ? TRIES : TRIES_V4], ...(ipWide(ip) ? [[`mfaip:${ipWide(ip)}`, TRIES * 8]] : [])];
  const blocked = (userId, ip) => !limits.allowed(`mfa:${userId}`, TRIES, WINDOW) || ipKeys(ip).some(([k, max]) => !limits.allowed(k, max, WINDOW));
  const fail = (userId, ip) => {
    limits.record(`mfa:${userId}`, TRIES, WINDOW);
    for (const [k, max] of ipKeys(ip)) limits.record(k, max, WINDOW);
    // Only the try that fills the allowance gets here with the lock newly on; later tries are refused before they count.
    if (blocked(userId, ip)) audit(db, { user: { id: userId } }, 'mfa.fail_lockout', { id: userId });
  };
  // Emails sent: a few per account, and per connection, so the form can't be used to fill someone's inbox.
  const sendLimits = createLimiter();
  const sendAllowed = (userId, ip) => {
    if (!sendLimits.allowed(`mfasend:${userId}`, SENDS, WINDOW)) return false;
    if (!ipAllowed(sendLimits, 'mfasendip', ip, SENDS * 4, WINDOW)) return false;
    sendLimits.record(`mfasend:${userId}`, SENDS, WINDOW);
    return true;
  };
  const log = (userId, action, extra = {}) => audit(db, { user: { id: userId } }, action, { id: userId, ...extra }); // ids only, never a code or key
  const nowMs = () => now().getTime();

  // Who is asking: a session that still needs its second step, or one that has passed it. Only for admins and Finance holders.
  const who = (req, res) => {
    const u = req.mfaUser || req.user;
    if (!u) { res.status(401).json({ error: 'Please sign in.' }); return null; }
    if (!mfaRequired(u)) { res.status(403).json({ error: 'Two-step sign-in is for admins and people who handle giving.' }); return null; }
    return u;
  };
  // The second step passed: the session gets a new token, so one that leaked earlier is no use.
  const markDone = (req, res) => { if (req.sessionHash) rotateSession(db, req, res, now().toISOString()); };

  // Emails a new code to the account's address and says so, or answers the request itself (and returns false).
  async function emailCode(req, res, u) {
    if (!canSendMail()) { res.status(503).json({ error: NO_MAIL }); return false; }
    if (!u.email) { res.status(400).json({ error: 'This account has no email address to send a code to. Ask another admin for help.' }); return false; }
    if (!sendAllowed(u.id, req.ip)) { res.status(429).json({ error: TOO_MANY_SENDS }); return false; }
    const code = issueEmailCode(db, u.id, req.sessionHash, now());
    try { await mailEmailCode(db, u.email, code); } catch { console.error('Sending the two-step code failed.'); res.status(502).json({ error: 'We couldn’t send the email just now. Please try again in a minute.' }); return false; }
    return true;
  }

  // Checks a typed second-step code for someone enrolled. Returns {ok, backup?, left?, unavailable?}; never throws on a wrong code.
  function checkCode(req, userId, given) {
    const method = secondStepMethod(db, userId);
    if (!method) return { ok: false };
    if (method === 'email') {
      // A person on the authenticator app while the key is unusable can't use a backup code either: say so rather than "wrong".
      if (enrollment(db, userId).method === 'totp' && looksLikeBackup(given) && !/^\d{6}$/.test(String(given).replace(/\s/g, ''))) return { ok: false, unavailable: true };
      return { ok: checkEmailCode(db, userId, req.sessionHash, given, now()), email: true };
    }
    const row = enrollment(db, userId);
    if (looksLikeBackup(given) && !/^\d{6}$/.test(String(given).replace(/\s/g, ''))) {
      const hash = backupHash(userId, given);
      const rows = db.prepare('SELECT id, code_hash FROM user_mfa_backup WHERE user_id = ? AND used_at IS NULL').all(userId);
      let hit = null;
      for (const r of rows) if (sameHash(r.code_hash, hash)) hit = r; // every row is compared, whatever the first answer
      if (!hit || db.prepare("UPDATE user_mfa_backup SET used_at = ? WHERE id = ? AND used_at IS NULL").run(now().toISOString(), hit.id).changes !== 1) return { ok: false, backup: true };
      return { ok: true, backup: true, left: rows.length - 1 };
    }
    const step = matchTotp(openSecret(row.secret_enc, userId), given, nowMs(), row.last_step);
    // The step is saved only if it is still newer than the last one used, so two requests can't both spend one code.
    if (step === null || db.prepare('UPDATE user_mfa SET last_step = ? WHERE user_id = ? AND last_step < ?').run(step, userId, step).changes !== 1) return { ok: false };
    return { ok: true };
  }
  const wrongMessage = (r) => (r.unavailable ? NO_BACKUP_NOW : r.backup ? WRONG_BACKUP : r.email ? WRONG_EMAIL : WRONG);

  app.get('/auth/mfa/status', (req, res) => {
    const u = req.mfaUser || req.user;
    if (!u) return res.status(401).json({ error: 'Please sign in.' });
    if (!mfaRequired(u) || publicDemoOn()) return res.json({ state: 'none' });
    const enrolled = isEnrolled(db, u.id);
    const method = secondStepMethod(db, u.id);
    const row = enrollment(db, u.id);
    const out = {
      enrolled, method, fallback: Boolean(enrolled && row.method === 'totp' && method === 'email'),
      methods: { email: canSendMail(), totp: mfaAvailable() },
      to: maskEmail(u.email || ''), google: req.sessionVia === 'google', rule: ruleOn(db),
    };
    // A person who is signed in but hasn't set it up (the church hasn't switched the rule on) sees the choice as an option, not a gate.
    if (req.user) return res.json({ ...out, state: enrolled ? 'done' : 'setup', voluntary: !enrolled });
    res.json({ ...out, state: enrolled ? 'verify' : 'setup' });
  });

  // "Send a new code": emails a fresh code to the account's address, for the second step, for setting up the email method,
  // or for "Change how I get my code". The code works only in the session that asked.
  app.post('/auth/mfa/email/send', async (req, res) => {
    const u = who(req, res);
    if (!u) return;
    if (!(await emailCode(req, res, u))) return;
    res.json({ ok: true, to: maskEmail(u.email), minutes: EMAIL_CODE_MINUTES });
  });

  // The second step: the emailed code, an authenticator code, or one of the backup codes.
  app.post('/auth/mfa/verify', (req, res) => {
    if (req.user && mfaRequired(req.user) && isEnrolled(db, req.user.id)) return res.json({ ok: true });
    const u = who(req, res);
    if (!u) return;
    if (!isEnrolled(db, u.id)) return res.status(409).json({ error: 'Two-step sign-in isn’t set up on this account yet.', setup: true });
    if (blocked(u.id, req.ip)) return res.status(429).json({ error: TOO_MANY });
    let r;
    try { r = checkCode(req, u.id, req.body?.code); } catch { return res.status(500).json({ error: 'We couldn’t check your code. Ask an admin to reset your two-step sign-in.' }); }
    // Backup codes can't be checked while the key is unusable; that isn't a wrong guess, so it doesn't count toward the lock.
    if (!r.ok) { if (!r.unavailable) fail(u.id, req.ip); return res.status(400).json({ error: wrongMessage(r) }); }
    markDone(req, res);
    if (r.backup) log(u.id, 'mfa.backup_used', { left: r.left });
    res.json({ ok: true, ...(r.backup ? { backup_left: r.left } : {}) });
  });

  // Saves a waiting setup for this session (any earlier waiting one is replaced and stops working).
  const savePending = (userId, method, secretEnc, sessionHash) => db.prepare(`INSERT INTO user_mfa (user_id, method, secret_enc, last_step, enabled_at, pending_session) VALUES (?, ?, ?, 0, NULL, ?)
    ON CONFLICT(user_id) DO UPDATE SET method = excluded.method, secret_enc = excluded.secret_enc, last_step = 0, enabled_at = NULL, pending_session = excluded.pending_session`).run(userId, method, secretEnc, sessionHash);

  // Starts setup with the chosen method ('email' unless the body says 'totp').
  // Email: sends the first code. Authenticator: makes the secret (or shows the one already waiting for its first code, so a refresh doesn't strand a phone).
  app.post('/auth/mfa/setup/start', async (req, res) => {
    const u = who(req, res);
    if (!u) return;
    const method = req.body?.method === undefined ? 'email' : req.body.method;
    if (method !== 'email' && method !== 'totp') return res.status(400).json({ error: 'Choose how you’d like to get your code.' });
    if (isEnrolled(db, u.id)) return res.status(409).json({ error: 'Two-step sign-in is already set up on this account. To change it, sign in and choose “Change how I get my code”, or ask an admin to reset it.' });
    if (method === 'email') {
      if (!canSendMail()) return res.status(503).json({ error: NO_MAIL });
      savePending(u.id, 'email', null, req.sessionHash);
      if (!(await emailCode(req, res, u))) return;
      return res.json({ method: 'email', to: maskEmail(u.email), minutes: EMAIL_CODE_MINUTES });
    }
    if (!mfaAvailable()) return res.status(503).json({ error: KEY_MISSING_MESSAGE, key_missing: true });
    // A waiting secret is shown only to the session that started it; any other session gets a fresh one (and the old one stops working).
    const pending = enrollment(db, u.id);
    let secret;
    try { secret = pending && pending.method === 'totp' && pending.pending_session === req.sessionHash && pending.secret_enc ? openSecret(pending.secret_enc, u.id) : null; } catch { secret = null; }
    if (!secret) {
      secret = newSecret();
      savePending(u.id, 'totp', sealSecret(secret, u.id), req.sessionHash);
    }
    // A session that has only done the first step also needs a code from the account's own inbox to finish, so a stolen password alone
    // can't enrol an attacker's phone. (When the server can't send mail this is skipped; see docs/security.md.)
    const emailToo = Boolean(req.mfaUser) && canSendMail();
    if (emailToo && !(await emailCode(req, res, u))) return;
    const issuer = churchName(db);
    const link = otpauthUrl(secret, u.email, issuer);
    res.json({ method: 'totp', ...(emailToo ? { email_code: true, to: maskEmail(u.email), minutes: EMAIL_CODE_MINUTES } : {}), key: groupKey(secret), otpauth: link, qr: qrFor(secret, u.email, issuer), issuer, account: u.email });
  });

  // Finishes setup: the first code proves the inbox, or the phone has the key. The authenticator app then gets ten backup codes, shown once.
  app.post('/auth/mfa/setup/confirm', (req, res) => {
    const u = who(req, res);
    if (!u) return;
    const row = enrollment(db, u.id);
    if (!row || row.enabled_at || row.pending_session !== req.sessionHash) return res.status(409).json({ error: 'Start the setup again.' });
    if (row.method === 'totp' && !mfaAvailable()) return res.status(503).json({ error: KEY_MISSING_MESSAGE, key_missing: true });
    if (blocked(u.id, req.ip)) return res.status(429).json({ error: TOO_MANY });
    let step = 0;
    if (row.method === 'email') {
      if (!checkEmailCode(db, u.id, req.sessionHash, req.body?.code, now())) { fail(u.id, req.ip); return res.status(400).json({ error: WRONG_EMAIL }); }
    } else {
      step = null;
      const needEmail = Boolean(req.mfaUser) && canSendMail();
      try { step = matchTotp(openSecret(row.secret_enc, u.id), req.body?.code, nowMs(), 0); } catch { return res.status(500).json({ error: 'We couldn’t check your code. Start the setup again.' }); }
      if (step === null) { fail(u.id, req.ip); return res.status(400).json({ error: WRONG }); }
      if (needEmail && !checkEmailCode(db, u.id, req.sessionHash, req.body?.email_code, now())) { fail(u.id, req.ip); return res.status(400).json({ error: WRONG_EMAIL, email_code: true }); }
    }
    const codes = row.method === 'totp' ? newBackupCodes() : [];
    tx(db, () => {
      db.prepare("UPDATE user_mfa SET enabled_at = ?, last_step = ? WHERE user_id = ?").run(now().toISOString(), step, u.id);
      db.prepare('DELETE FROM user_mfa_backup WHERE user_id = ?').run(u.id);
      const ins = db.prepare('INSERT INTO user_mfa_backup (user_id, code_hash) VALUES (?, ?)');
      for (const c of codes) ins.run(u.id, backupHash(u.id, c));
    });
    markDone(req, res);
    log(u.id, 'mfa.enable', { method: row.method });
    sendMfaNotice(db, u.id, 'enable');
    res.json({ ok: true, method: row.method, backup_codes: codes, count: codes.length });
  });

  // "Change how I get my code" (or a new phone): only from a session that has already passed the second step, and with a current code as well.
  // Removes the two-step and sends the person through setup again. Nobody can do this to themselves from a half-signed-in session.
  app.post('/auth/mfa/restart', (req, res) => {
    if (!req.user) return res.status(401).json(req.mfaUser ? { error: 'Finish signing in first.', needs_mfa: true } : { error: 'Please sign in.' });
    const u = who(req, res);
    if (!u) return;
    if (!isEnrolled(db, u.id)) return res.status(409).json({ error: 'Two-step sign-in isn’t set up on this account.' });
    if (blocked(u.id, req.ip)) return res.status(429).json({ error: TOO_MANY });
    let r;
    try { r = checkCode(req, u.id, req.body?.code); } catch { r = { ok: false }; }
    if (!r.ok) { if (!r.unavailable) fail(u.id, req.ip); return res.status(400).json({ error: wrongMessage(r) }); }
    clearMfa(db, u.id);
    closeStreams({ userId: u.id });
    log(u.id, 'mfa.reset', { by: u.id });
    sendMfaNotice(db, u.id, 'reset');
    res.json({ ok: true });
  });

  return { limits, sendLimits };
}
