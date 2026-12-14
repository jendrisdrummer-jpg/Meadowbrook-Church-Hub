// Settings → Checks (admins): is this server set up safely for real use? Each check is a yes/no
// with a plain explanation. It never shows a secret; only non-secret values (like MB_TRUST_PROXY)
// are echoed. On Render (RENDER is set) the production expectations apply; elsewhere they're
// shown for information.
import { Router } from 'express';
import { requireRole, WAITING_SQL } from '../auth.js';
import { getSetting } from '../db.js';
import { mailConfigured } from '../mail.js';
import { backupStatus } from '../backup.js';
import { isOffline } from '../offline.js';
import { devLoginAllowed, devLoginRequested } from '../devlogin.js';
import { mfaKeyState, requiredWithoutMfa, ruleOn } from '../mfa.js';
import { sourceConfigured, sourceRow, errorWords, testBaseRequested, testBaseAllowed } from '../calendar-source.js';

// `ip` is the requesting admin's own address as this server sees it; it is shown to them and not stored.
// `codeCapHitAt` is when the sign-in code limit for new accounts last refused someone (ms; 0 = never).
export function productionChecks(db, env = process.env, { ip, codeCapHitAt = 0, now = () => new Date() } = {}) {
  const hosted = Boolean(env.RENDER);
  const out = [];
  const add = (id, label, status, detail) => out.push({ id, label, status, detail }); // status: ok | warn | bad | info

  const dev = devLoginRequested(env);
  // Set but refused on a live server: sign-in stays safe, but the leftover setting should still go.
  add('dev_login', 'Test sign-in is off', dev ? (hosted ? 'bad' : 'warn') : 'ok',
    !dev ? 'MB_DEV_LOGIN isn’t set.'
      : devLoginAllowed(env) ? 'MB_DEV_LOGIN is on: anyone who opens the sign-in page can sign in as anyone. Remove it in the host’s environment settings.'
        : 'MB_DEV_LOGIN is set but ignored, because this server looks live. Remove it in the host’s environment settings.');

  const tp = (env.MB_TRUST_PROXY ?? '').trim();
  // A small number of proxy hops (Render today: its Cloudflare edge plus its load balancer = 2). The
  // number is right when "Your address as this server sees it" matches a what-is-my-IP site; "true"
  // or a list would let visitors forge their address, so only 1–2 count as set.
  const hops = /^[12]$/.test(tp);
  add('trust_proxy', 'Real visitor addresses (MB_TRUST_PROXY)', hops ? 'ok' : hosted ? 'bad' : 'info',
    hops ? `Set to ${tp} proxy hop${tp === '1' ? '' : 's'}. Check the next row matches a “what is my IP” site; on Render it is 2.`
      : `Set to “${tp || '(not set)'}”. On a host it must be a number of proxy hops (on Render, 2), or rate limits see the proxy’s address (or a forged one) instead of the visitor’s.`);

  if (ip) {
    add('your_address', 'Your address as this server sees it', 'info',
      `${ip}. Compare it with a “what is my IP” site: if they differ, MB_TRUST_PROXY is probably wrong, and rate limits are counting the proxy’s address instead of each visitor’s.`);
  }

  add('offline', 'Offline mode is off', isOffline() ? (hosted ? 'bad' : 'warn') : 'ok',
    isOffline() ? 'MB_OFFLINE is on: no email, push, backups or reminders go out. It is for restore drills on a laptop only.' : 'Off.');

  const named = getSetting(db, 'church_name', '');
  add('church_name', 'The church’s name is set', typeof named === 'string' && named.trim() ? 'ok' : 'warn',
    typeof named === 'string' && named.trim() ? 'Set in Settings → Church.' : 'Church name not set — add it in Settings so emails and the sign-in page show it.');

  const policy = getSetting(db, 'sign_in_policy', 'anyone');
  add('sign_in_policy', 'Only invited people can create accounts', policy === 'invited' ? 'ok' : 'warn',
    policy === 'invited' ? 'Sign-in is set to “invited”.' : `Sign-in is set to “${policy}”. For the staff beta, “invited” is recommended (Settings → Sign-in & accounts).`);

  if (codeCapHitAt && Date.now() - codeCapHitAt < 3600e3) {
    add('code_cap', 'Sign-in code limit for new accounts reached in the last hour', 'warn',
      'New addresses asked for more codes than max_code_emails_per_hour allows, so some got none. People who already have accounts are not affected. If this wasn’t a real rush of sign-ups, someone may be flooding the form: set the sign-in policy to “invited”.');
  }

  const google = Boolean((env.GOOGLE_CLIENT_ID || '').trim() && (env.GOOGLE_CLIENT_SECRET || '').trim());
  add('email', 'Email can be sent', mailConfigured() ? 'ok' : 'bad',
    mailConfigured() ? 'Email settings are present (MB_SMTP_USER and MB_SMTP_PASS).' : 'No email settings: no sign-in codes, schedule requests, reminders or receipts by email.');
  add('sign_in_methods', 'People have a way to sign in', google || mailConfigured() ? 'ok' : 'bad',
    [google && 'Google sign-in', mailConfigured() && 'email codes'].filter(Boolean).join(' and ') || 'Neither Google sign-in nor email codes is set up.');

  const b = backupStatus(db);
  const last = db.prepare("SELECT created_at FROM backups WHERE status = 'ok' ORDER BY id DESC LIMIT 1").get()?.created_at;
  const ageH = last ? (Date.now() - Date.parse(`${last.replace(' ', 'T')}Z`)) / 3600e3 : null;
  add('backup_password', 'Backups are encrypted', b.password_set ? 'ok' : 'bad', b.password_set ? 'MB_BACKUP_PASSWORD is set.' : 'MB_BACKUP_PASSWORD isn’t set, so no backups are made.');
  add('backup_recent', 'A backup finished in the last 36 hours', ageH !== null && ageH < 36 ? 'ok' : 'bad',
    last ? `Last good backup: ${last} UTC.` : 'No backup has finished yet.');
  add('backup_drive', 'Backups also go to Google Drive', b.drive ? 'ok' : 'warn', b.drive ? `Connected as ${b.drive.email}.` : 'Only on this server’s disk. Connect Google Drive in Settings → Backups.');

  const admins = db.prepare("SELECT COUNT(*) n FROM users WHERE role = 'admin' AND active = 1").get().n;
  add('admins', 'At least two admins', admins >= 2 ? 'ok' : 'warn', `${admins} active admin${admins === 1 ? '' : 's'}.`);

  // Two-step sign-in (admins and Finance holders): the church's rollout switch, and whether authenticator apps can be used.
  const keyState = mfaKeyState(env);
  const mfa = requiredWithoutMfa(db);
  const ruleIsOn = ruleOn(db);
  add('two_step_rule', 'Two-step sign-in is required', ruleIsOn ? (mfa.missing ? 'info' : 'ok') : 'info',
    ruleIsOn
      ? `On for admins and people with the Finance switch. ${mfa.missing ? `${mfa.missing} of ${mfa.required} of them haven’t set it up yet; they’ll be asked at their next sign-in.` : `All ${mfa.required} of them have set it up.`}`
      : `Off for now (Settings → Sign-in & accounts). Nobody is held for a second step unless they chose to set it up. ${mfa.missing} of ${mfa.required} admins and Finance holders haven’t set it up yet.`);
  add('two_step', 'Authenticator apps are ready', keyState === 'ok' ? 'ok' : 'warn',
    keyState === 'ok' ? 'MB_MFA_KEY is set, so people can use an authenticator app or an emailed code.'
      : `${keyState === 'missing' ? 'MB_MFA_KEY isn’t set' : 'MB_MFA_KEY is set but too short (it needs at least 32 characters)'}, so the authenticator app can’t be used for now. Emailed codes still work, and anyone already on an authenticator app is sent an emailed code instead (nobody is let in with one step or locked out). Add a long random value (for example 64 characters from “openssl rand -hex 32”) in Render → Environment, and keep a copy somewhere safe: without it, saved authenticator codes can’t be read.`);

  const dupes = db.prepare('SELECT COUNT(*) n FROM (SELECT person_id FROM users WHERE person_id IS NOT NULL GROUP BY person_id HAVING COUNT(*) > 1)').get().n;
  add('one_account_per_person', 'One account per person', dupes ? 'bad' : 'ok',
    dupes ? `${dupes} ${dupes === 1 ? 'person has' : 'people have'} more than one account linked. See docs/account-links.md.` : 'No one has two accounts linked.');

  // Accounts that can only see public things: no person linked, or a self sign-up not yet confirmed (status
  // Regular attender or Member). After a deploy, check this number is who you expect; staff clear them in People.
  const waiting = db.prepare(`SELECT COUNT(*) n FROM users u LEFT JOIN people p ON p.id = u.person_id WHERE ${WAITING_SQL}`).get().n;
  add('waiting_accounts', 'Accounts waiting for confirmation', 'info',
    waiting ? `${waiting} ${waiting === 1 ? 'account is' : 'accounts are'} waiting and can only see public things. Accounts with no person: an admin links them in Settings → Sign-in & accounts. Sign-ups: look in Connect → App sign-ups and set the person’s status to Regular attender or Member.`
      : 'No one is waiting.');

  // People who asked, in the app, to have their account deleted (Apple 5.1.1(v)). The app tells them the office replies within a
  // few days, so this is where an admin sees the clock. Review them in Settings → Sign-in & accounts.
  const asked = db.prepare('SELECT COUNT(*) n, MIN(deletion_requested_at) oldest FROM users WHERE deletion_requested_at IS NOT NULL').get();
  add('deletion_requests', 'Account deletion requests', asked.n ? 'warn' : 'ok',
    asked.n ? `${asked.n} ${asked.n === 1 ? 'person has' : 'people have'} asked to delete their account (the oldest on ${asked.oldest} UTC). The app promises a reply within a few days. Review them in Settings → Sign-in & accounts. Deleting an account never removes the person’s record in People.`
      : 'No one is waiting.');

  // The Google calendar copy (Calendar page). Only facts: set or not, last good fetch, last error code. Never the address.
  // Optional, so "not added yet" is information, and a failed fetch is a warning (the last good copy stays on the page).
  const cal = sourceRow(db);
  const calSet = sourceConfigured(env);
  const staleH = cal.last_ok_at ? (now().getTime() - Date.parse(cal.last_ok_at)) / 3600e3 : null;
  const calIgnored = testBaseRequested(env) && !testBaseAllowed(env); // RENDER or NODE_ENV=production
  add('calendar_source', 'Google calendar copy', !calSet ? 'info' : cal.held_at || cal.error_code || calIgnored || staleH === null || staleH > 2 ? 'warn' : 'ok',
    !calSet ? 'Not added yet. It is optional: add MB_CALENDAR_SOURCE_URL in Render (see docs/api.md) to show the Google calendar on the Calendar page.'
      : [`Address set (MB_CALENDAR_SOURCE_URL).`,
        cal.last_ok_at ? `Last good fetch: ${cal.last_ok_at.replace('T', ' ').slice(0, 19)} UTC.` : 'No good fetch yet.',
        cal.error_code ? `Last error: ${cal.error_code} (${errorWords(cal.error_code)}); the last good copy is still shown.` : (staleH !== null && staleH > 2 ? 'The copy is over 2 hours old with no error: the Hub may have been restarted recently.' : ''),
        calIgnored ? 'MB_CALENDAR_TEST_BASE is set but ignored, because this server looks live. Remove it from the environment settings.' : ''].filter(Boolean).join(' '));

  return { hosted, checks: out, ready: !out.some((c) => c.status === 'bad') };
}

export default function checkRoutes(db, { codeCapHitAt = () => 0, now = () => new Date() } = {}) {
  const r = Router();
  r.get('/admin/production-checks', requireRole('admin'), (req, res) => res.json(productionChecks(db, process.env, { ip: req.ip, codeCapHitAt: codeCapHitAt(), now })));
  return r;
}
