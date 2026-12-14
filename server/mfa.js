// Two-step sign-in: an emailed code, or authenticator-app codes (TOTP, RFC 6238) with one-time backup codes.
// This file holds the pieces with no web routes: the code maths, encrypting the secret at rest, backup
// codes, emailed codes, and the rule for who must use it. The routes are in mfa-routes.js; auth.js asks mfaApplies().
//
// - The authenticator secret is encrypted (AES-256-GCM) with a key made from the MB_MFA_KEY environment variable
//   (Render). Without that key nobody can choose the authenticator app, and people who use it get an emailed code
//   instead, so nobody is let in with one step and nobody is locked out. The email method needs no key.
// - A used time step is remembered per person, so the same code can't be used twice.
// - Secrets and codes are never logged.
import crypto from 'node:crypto';
import { encodeQr } from './qr.js';
import { churchName, getSetting, tx } from './db.js';
import { sendMail } from './mail.js';
import { publicDemoOn } from './demo-profile.js';

export const MIN_KEY_LENGTH = 32; // `openssl rand -hex 32` gives 64

// ---------------------------------------------------------------- who must use it, and whether it is on
// Admins, and anyone with the Finance switch. Worked out from the account every time, so granting either later applies at once.
export const mfaRequired = (user) => Boolean(user) && (user.role === 'admin' || Boolean(user.finance));

// The church's rollout switch (Settings → Sign-in & accounts). Off until an admin turns it on, so a deploy surprises nobody.
// While it is off nobody is held for a second step unless they chose to set it up; once they have, it applies to them.
export const RULE_KEY = 'require_two_step';
export const ruleOn = (db) => getSetting(db, RULE_KEY, false) === true;
// Is the second step in force for this account right now (the sign-in must pass it)? Worked out on every request.
export const mfaApplies = (db, user) => mfaRequired(user) && !publicDemoOn() && (isEnrolled(db, user.id) || ruleOn(db));

// 'ok' | 'missing' | 'short'
export function mfaKeyState(env = process.env) {
  const k = String(env.MB_MFA_KEY ?? '').trim();
  if (!k) return 'missing';
  return k.length >= MIN_KEY_LENGTH ? 'ok' : 'short';
}
export const mfaAvailable = (env = process.env) => mfaKeyState(env) === 'ok';

export const KEY_MISSING_MESSAGE = 'Authenticator apps can’t be used yet, because this server has no MB_MFA_KEY. Choose “Email me a code” instead, or ask an admin to add the key in Render (Environment).';

// ---------------------------------------------------------------- base32 (RFC 4648)
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32Encode(buf) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const b of buf) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits) out += B32[(value << (5 - bits)) & 31];
  return out;
}
export function base32Decode(text) {
  const clean = String(text).toUpperCase().replace(/[\s=-]/g, '');
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of clean) {
    const i = B32.indexOf(ch);
    if (i < 0) throw new Error('Not base32.');
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

// ---------------------------------------------------------------- TOTP
export const STEP_SECONDS = 30;
export const newSecret = () => crypto.randomBytes(20); // 160 bits, as the RFC recommends for SHA-1

// HOTP (RFC 4226): HMAC-SHA-1 of the counter, cut down to `digits` digits.
export function hotp(secret, counter, digits = 6) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac('sha1', secret).update(msg).digest();
  const o = h[h.length - 1] & 15;
  const n = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 10 ** digits).padStart(digits, '0');
}
export const totpStep = (nowMs) => Math.floor(nowMs / 1000 / STEP_SECONDS);
export const totp = (secret, nowMs, digits = 6) => hotp(secret, totpStep(nowMs), digits);

const sameText = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

// The time step a typed code matches (this one or one either side, for a slow phone clock), or null.
// Steps at or before `lastStep` are refused, so a code that was already used can't be used again.
// All three candidates are always compared, in constant time, whatever the first answer is.
export function matchTotp(secret, given, nowMs, lastStep = 0) {
  const code = String(given ?? '').replace(/\s/g, '');
  const now = totpStep(nowMs);
  let found = null;
  for (const step of [now - 1, now, now + 1]) {
    const same = sameText(hotp(secret, step), code.length === 6 ? code : '------');
    if (same && step > lastStep && (found === null || step > found)) found = step;
  }
  return found;
}

// ---------------------------------------------------------------- the key, and the secret at rest
// One sub-key per purpose, all derived from MB_MFA_KEY, so the secret encryption and the backup-code hashing never share a key.
function subKey(info) {
  const raw = String(process.env.MB_MFA_KEY ?? '').trim();
  if (raw.length < MIN_KEY_LENGTH) throw new Error('MB_MFA_KEY is not set.');
  return Buffer.from(crypto.hkdfSync('sha256', raw, 'church-hub two-step', info, 32));
}
const aesKey = () => subKey('totp secret v1');
// `userId` is bound in as extra authenticated data, so an encrypted secret copied onto another account never decrypts.
export function sealSecret(secret, userId) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', aesKey(), iv);
  c.setAAD(Buffer.from(`user:${userId}`));
  const ct = Buffer.concat([c.update(secret), c.final()]);
  return ['v1', iv, c.getAuthTag(), ct].map((p) => (Buffer.isBuffer(p) ? p.toString('base64url') : p)).join('.');
}
export function openSecret(stored, userId) {
  const [v, iv, tag, ct] = String(stored).split('.');
  if (v !== 'v1' || !iv || !tag || !ct) throw new Error('Unreadable secret.');
  const d = crypto.createDecipheriv('aes-256-gcm', aesKey(), Buffer.from(iv, 'base64url'));
  d.setAAD(Buffer.from(`user:${userId}`));
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(ct, 'base64url')), d.final()]);
}

const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Tells the account's owner by email that two-step was turned on or reset (kind: 'enable' | 'reset'), so a change they didn't make is noticed.
// Never holds a code or key. A failure to send is logged without detail and never stops the change.
export async function sendMfaNotice(db, userId, kind) {
  try {
    const u = db.prepare('SELECT email FROM users WHERE id = ?').get(userId);
    if (!u?.email) return;
    const church = churchName(db);
    const what = kind === 'enable' ? 'was just set up on' : 'was just reset on';
    const tail = 'If this wasn’t you, tell an admin straight away.';
    await sendMail({
      to: u.email,
      subject: `Two-step sign-in ${kind === 'enable' ? 'was set up' : 'was reset'} on your ${church} Hub account`,
      text: `Two-step sign-in ${what} your ${church} Hub account.\n\n${tail}`,
      html: `<div style="font-family:system-ui,sans-serif;max-width:420px"><p>Two-step sign-in ${what} your ${esc(church)} Hub account.</p><p>${tail}</p></div>`,
    });
  } catch { console.error('Sending the two-step notice failed.'); }
}

// ---------------------------------------------------------------- emailed codes
export const EMAIL_CODE_MINUTES = 10;
const emailCodeHash = (salt, userId, code) => crypto.createHash('sha256').update(`mfa-email:${salt}:${userId}:${code}`).digest('hex');
const DUMMY_SALT = '0000000000000000';

// A new 6-digit code for this person and session (that session's earlier ones stop working; other sessions' codes are left alone). Returns the plain code, to be emailed and then forgotten.
export function issueEmailCode(db, userId, sessionHash, at) {
  const code = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
  const salt = crypto.randomBytes(8).toString('hex');
  tx(db, () => {
    db.prepare('UPDATE mfa_email_codes SET used_at = ? WHERE user_id = ? AND session_hash = ? AND used_at IS NULL').run(at.toISOString(), userId, sessionHash);
    db.prepare('INSERT INTO mfa_email_codes (user_id, session_hash, salt, code_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(userId, sessionHash, salt, emailCodeHash(salt, userId, code), new Date(at.getTime() + EMAIL_CODE_MINUTES * 60e3).toISOString(), at.toISOString());
  });
  return code;
}
// Is this the newest, unexpired, unused code that this session asked for? If so it is spent. The hash is compared against something
// whether or not a code exists, in constant time, and a code can be spent only once even if two requests race.
export function checkEmailCode(db, userId, sessionHash, given, at) {
  const row = db.prepare('SELECT * FROM mfa_email_codes WHERE user_id = ? AND session_hash = ? AND used_at IS NULL AND expires_at > ? ORDER BY id DESC LIMIT 1').get(userId, sessionHash ?? '', at.toISOString());
  const clean = String(given ?? '').replace(/\s/g, '');
  const same = /^\d{6}$/.test(clean) && sameText(emailCodeHash(row?.salt ?? DUMMY_SALT, userId, clean), row?.code_hash ?? emailCodeHash(DUMMY_SALT, userId, 'x'));
  return Boolean(row && same && db.prepare('UPDATE mfa_email_codes SET used_at = ? WHERE id = ? AND used_at IS NULL').run(at.toISOString(), row.id).changes === 1);
}
// The email itself. Says only what the code is, how long it lasts and what to do if it wasn't them.
export async function mailEmailCode(db, to, code) {
  const church = churchName(db);
  const text = `Your ${church} Hub sign-in code is ${code}. It expires in ${EMAIL_CODE_MINUTES} minutes. If you didn’t just sign in, change your password and tell an admin.`;
  await sendMail({
    to,
    subject: `${code} is your ${church} Hub sign-in code`,
    text,
    html: `<div style="font-family:system-ui,sans-serif;max-width:420px"><p>Your ${esc(church)} Hub sign-in code is</p><p style="font-size:32px;font-weight:700;letter-spacing:6px;margin:12px 0">${code}</p><p>It expires in ${EMAIL_CODE_MINUTES} minutes. If you didn’t just sign in, change your password and tell an admin.</p></div>`,
  });
}
// "j***@example.org": enough to recognise the inbox, not enough to learn the address.
export const maskEmail = (e) => { const [a = '', d = ''] = String(e).split('@'); return `${a.slice(0, 1)}***@${d}`; };

// The link a phone opens to add the account to its authenticator app.
export function otpauthUrl(secret, account, issuer) {
  const i = encodeURIComponent(String(issuer).slice(0, 40));
  return `otpauth://totp/${i}:${encodeURIComponent(String(account).slice(0, 80))}?secret=${base32Encode(secret)}&issuer=${i}&algorithm=SHA1&digits=6&period=${STEP_SECONDS}`;
}
// The QR code for that link, or null. A very long address or church name can push the link past what the small QR encoder
// holds, so it is tried in full, then with the label cut short (the link button and the typed key are unaffected).
export function qrFor(secret, account, issuer) {
  for (const [a, i] of [[account, issuer], [String(account).slice(0, 40), String(issuer).slice(0, 20)], [String(account).slice(0, 20), String(issuer).slice(0, 10)]]) {
    try { const q = encodeQr(otpauthUrl(secret, a, i)); return { size: q.size, rows: q.rows }; } catch { /* too long: try a shorter label */ }
  }
  return null;
}
// The key as people type it: groups of four.
export const groupKey = (secret) => base32Encode(secret).match(/.{1,4}/g).join(' ');

// ---------------------------------------------------------------- backup codes
// Ten codes like "k7f3m-x2p9q": 10 characters from a 31-letter alphabet with nothing easy to mix up (no 0/o, 1/l/i).
const BACKUP_CHARS = 'abcdefghjkmnpqrstuvwxyz23456789';
export const BACKUP_COUNT = 10;
export function newBackupCodes() {
  return Array.from({ length: BACKUP_COUNT }, () => {
    const s = Array.from(crypto.randomBytes(10), (b) => BACKUP_CHARS[b % BACKUP_CHARS.length]).join('');
    return `${s.slice(0, 5)}-${s.slice(5)}`;
  });
}
// What a person typed, lined up with how codes are stored (letters and digits only, lower case).
export const cleanBackup = (v) => String(v ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
export const looksLikeBackup = (v) => cleanBackup(v).length === 10;
export const backupHash = (userId, code) => crypto.createHmac('sha256', subKey('backup code hmac v1')).update(`${userId}:${cleanBackup(code)}`).digest('hex');
export const sameHash = (a, b) => sameText(a, b);

// ---------------------------------------------------------------- the database side
export const enrollment = (db, userId) => db.prepare('SELECT * FROM user_mfa WHERE user_id = ?').get(userId);
export const isEnrolled = (db, userId) => Boolean(db.prepare('SELECT 1 FROM user_mfa WHERE user_id = ? AND enabled_at IS NOT NULL').get(userId));

// Removes a person's two-step and puts every session of theirs back to "needs the second step", so
// their next request goes to setup. One place for an admin's reset, the self-service restart and the escape-hatch script.
export function clearMfa(db, userId) {
  db.prepare('DELETE FROM user_mfa_backup WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM mfa_email_codes WHERE user_id = ?').run(userId);
  const gone = db.prepare('DELETE FROM user_mfa WHERE user_id = ?').run(userId).changes;
  db.prepare('UPDATE sessions SET mfa_at = NULL WHERE user_id = ?').run(userId);
  return gone > 0;
}

// What this person's second step is right now: 'email', 'totp', or null when they haven't set it up. A person on the authenticator app
// is asked for an emailed code while the server can't use its key, so they are never let in with one step or locked out.
export function secondStepMethod(db, userId) {
  const row = db.prepare('SELECT method FROM user_mfa WHERE user_id = ? AND enabled_at IS NOT NULL').get(userId);
  if (!row) return null;
  return row.method === 'totp' && !mfaAvailable() ? 'email' : row.method;
}

// Required people with no two-step yet (Settings → Checks): active admins and Finance holders.
export function requiredWithoutMfa(db) {
  const row = db.prepare(`SELECT COUNT(*) n, SUM(CASE WHEN EXISTS (SELECT 1 FROM user_mfa m WHERE m.user_id = u.id AND m.enabled_at IS NOT NULL) THEN 1 ELSE 0 END) done
    FROM users u WHERE u.active = 1 AND (u.role = 'admin' OR u.finance = 1)`).get();
  return { required: row.n, missing: row.n - (row.done ?? 0) };
}
