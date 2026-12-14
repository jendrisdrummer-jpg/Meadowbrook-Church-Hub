// Two-step sign-in routes (/auth/mfa/*): the second step after sign-in, first-time setup, and "use a new phone".
// They sit outside /api on purpose: a session that still needs its second step (req.mfaUser, see loadUser in
// auth.js) can reach these, sign-out, and nothing else. The /api gate is `mfaGate` below.
import { churchName, tx } from './db.js';
import { audit } from './http.js';
import { rotateSession } from './auth.js';
import { closeStreams } from './live.js';
import { createLimiter, ipBucket, ipWide } from './ratelimit.js';
import {
  mfaRequired, mfaAvailable, KEY_MISSING_MESSAGE, enrollment, isEnrolled, clearMfa, newSecret, sealSecret, openSecret, otpauthUrl, groupKey,
  matchTotp, qrFor, sendMfaNotice, newBackupCodes, backupHash, sameHash, looksLikeBackup, BACKUP_COUNT,
} from './mfa.js';

const TRIES = 5;
const WINDOW = 15 * 60e3;
export const TOO_MANY = 'Too many wrong codes. Wait about 15 minutes, then try again.';
const WRONG = 'That code isn’t right. Use the newest one in your authenticator app. If it keeps failing, check your phone’s date and time are set automatically.';
const WRONG_BACKUP = 'That backup code isn’t right, or it has already been used.';

// Everything under /api answers 401 {needs_mfa:true} while the second step is still to do. /api/me gets the same
// minimal answer, so a page that asks "who am I?" learns to send the person to the second-step screen.
export function mfaGate(req, res, next) {
  if (!req.mfaUser) return next();
  res.status(401).json({ error: 'Please finish signing in with your authenticator code.', needs_mfa: true });
}

export default function mfaRoutes(app, db, { now = () => new Date() } = {}) {
  // Wrong codes only, per account and per connection (IPv6 /64, and /48 more loosely), as for the emailed codes.
  const limits = createLimiter();
  const ipKeys = (ip) => [[`mfaip:${ipBucket(ip)}`, TRIES], ...(ipWide(ip) ? [[`mfaip:${ipWide(ip)}`, TRIES * 8]] : [])];
  const blocked = (userId, ip) => !limits.allowed(`mfa:${userId}`, TRIES, WINDOW) || ipKeys(ip).some(([k, max]) => !limits.allowed(k, max, WINDOW));
  const fail = (userId, ip) => {
    limits.record(`mfa:${userId}`, TRIES, WINDOW);
    for (const [k, max] of ipKeys(ip)) limits.record(k, max, WINDOW);
    // Only the try that fills the allowance gets here with the lock newly on; later tries are refused before they count.
    if (blocked(userId, ip)) audit(db, { user: { id: userId } }, 'mfa.fail_lockout', { id: userId });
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

  // Checks a typed code (authenticator or backup) for someone enrolled. Returns {ok, backupLeft?}; never throws on a wrong code.
  function checkCode(userId, given) {
    const row = enrollment(db, userId);
    if (!row?.enabled_at) return { ok: false };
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

  app.get('/auth/mfa/status', (req, res) => {
    const u = req.mfaUser || req.user;
    if (!u) return res.status(401).json({ error: 'Please sign in.' });
    if (!mfaRequired(u)) return res.json({ state: 'none' });
    const enrolled = isEnrolled(db, u.id);
    if (!mfaAvailable()) return res.json({ state: 'unavailable', enrolled, error: KEY_MISSING_MESSAGE });
    if (req.user) return res.json({ state: 'done', enrolled });
    res.json({ state: enrolled ? 'verify' : 'setup', enrolled });
  });

  // The second step: an authenticator code, or one of the backup codes.
  app.post('/auth/mfa/verify', (req, res) => {
    if (req.user && mfaRequired(req.user)) return res.json({ ok: true });
    const u = who(req, res);
    if (!u) return;
    if (!isEnrolled(db, u.id)) return res.status(409).json({ error: 'Two-step sign-in isn’t set up on this account yet.', setup: true });
    if (blocked(u.id, req.ip)) return res.status(429).json({ error: TOO_MANY });
    let r;
    try { r = checkCode(u.id, req.body?.code); } catch { return res.status(500).json({ error: 'We couldn’t check your code. Ask an admin to reset your two-step sign-in.' }); }
    if (!r.ok) { fail(u.id, req.ip); return res.status(400).json({ error: r.backup ? WRONG_BACKUP : WRONG }); }
    markDone(req, res);
    if (r.backup) log(u.id, 'mfa.backup_used', { left: r.left });
    res.json({ ok: true, ...(r.backup ? { backup_left: r.left } : {}) });
  });

  // Starts setup: makes the secret (or shows the one already waiting for its first code, so a refresh doesn't strand a phone).
  app.post('/auth/mfa/setup/start', (req, res) => {
    const u = who(req, res);
    if (!u) return;
    if (!mfaAvailable()) return res.status(503).json({ error: KEY_MISSING_MESSAGE, key_missing: true });
    if (isEnrolled(db, u.id)) return res.status(409).json({ error: 'Two-step sign-in is already set up on this account. For a new phone, sign in and choose “Use a new phone”, or ask an admin to reset it.' });
    // A waiting secret is shown only to the session that started it; any other session gets a fresh one (and the old one stops working).
    const pending = enrollment(db, u.id);
    let secret;
    try { secret = pending && pending.pending_session === req.sessionHash ? openSecret(pending.secret_enc, u.id) : null; } catch { secret = null; }
    if (!secret) {
      secret = newSecret();
      db.prepare(`INSERT INTO user_mfa (user_id, secret_enc, last_step, enabled_at, pending_session) VALUES (?, ?, 0, NULL, ?)
        ON CONFLICT(user_id) DO UPDATE SET secret_enc = excluded.secret_enc, last_step = 0, enabled_at = NULL, pending_session = excluded.pending_session`).run(u.id, sealSecret(secret, u.id), req.sessionHash);
    }
    const issuer = churchName(db);
    const link = otpauthUrl(secret, u.email, issuer);
    res.json({ key: groupKey(secret), otpauth: link, qr: qrFor(secret, u.email, issuer), issuer, account: u.email });
  });

  // Finishes setup: the first code proves the phone has the key. Then ten backup codes, shown once.
  app.post('/auth/mfa/setup/confirm', (req, res) => {
    const u = who(req, res);
    if (!u) return;
    if (!mfaAvailable()) return res.status(503).json({ error: KEY_MISSING_MESSAGE, key_missing: true });
    const row = enrollment(db, u.id);
    if (!row || row.enabled_at || row.pending_session !== req.sessionHash) return res.status(409).json({ error: 'Start the setup again to get a new key.' });
    if (blocked(u.id, req.ip)) return res.status(429).json({ error: TOO_MANY });
    let step = null;
    try { step = matchTotp(openSecret(row.secret_enc, u.id), req.body?.code, nowMs(), 0); } catch { return res.status(500).json({ error: 'We couldn’t check your code. Start the setup again.' }); }
    if (step === null) { fail(u.id, req.ip); return res.status(400).json({ error: WRONG }); }
    const codes = newBackupCodes();
    tx(db, () => {
      db.prepare("UPDATE user_mfa SET enabled_at = ?, last_step = ? WHERE user_id = ?").run(now().toISOString(), step, u.id);
      db.prepare('DELETE FROM user_mfa_backup WHERE user_id = ?').run(u.id);
      const ins = db.prepare('INSERT INTO user_mfa_backup (user_id, code_hash) VALUES (?, ?)');
      for (const c of codes) ins.run(u.id, backupHash(u.id, c));
    });
    markDone(req, res);
    log(u.id, 'mfa.enable');
    sendMfaNotice(db, u.id, 'enable');
    res.json({ ok: true, backup_codes: codes, count: BACKUP_COUNT });
  });

  // "Use a new phone": only from a session that has already passed the second step, and with a current code as well.
  // Removes the two-step and sends the person through setup again. Nobody can do this to themselves from a half-signed-in session.
  app.post('/auth/mfa/restart', (req, res) => {
    if (!req.user) return res.status(401).json(req.mfaUser ? { error: 'Finish signing in first.', needs_mfa: true } : { error: 'Please sign in.' });
    const u = who(req, res);
    if (!u) return;
    if (!isEnrolled(db, u.id)) return res.status(409).json({ error: 'Two-step sign-in isn’t set up on this account.' });
    if (blocked(u.id, req.ip)) return res.status(429).json({ error: TOO_MANY });
    let r;
    try { r = checkCode(u.id, req.body?.code); } catch { r = { ok: false }; }
    if (!r.ok) { fail(u.id, req.ip); return res.status(400).json({ error: r.backup ? WRONG_BACKUP : WRONG }); }
    clearMfa(db, u.id);
    closeStreams({ userId: u.id });
    log(u.id, 'mfa.reset', { by: u.id });
    sendMfaNotice(db, u.id, 'reset');
    res.json({ ok: true });
  });

  return { limits };
}
