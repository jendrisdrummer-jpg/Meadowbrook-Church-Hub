// The last-admin escape hatch: takes two-step sign-in off one account, so its owner sets it up again at their next
// sign-in. For when every admin is locked out (a lost phone and no backup codes, and no other admin to reset it in
// Settings → Sign-in & accounts). Run it in Render's Shell on the service:
//
//   node scripts/reset-two-step.js person@church.example
//
// It changes only that account's two-step rows and its sessions' "second step done" marks; nothing else. It writes
// an audit entry (mfa.reset, ids only). Take a backup first if you want one (Settings → Backups).
import { openDb } from '../server/db.js';
import { clearMfa, sendMfaNotice } from '../server/mfa.js';

const email = String(process.argv[2] || '').trim().toLowerCase();
if (!email || !email.includes('@')) {
  console.error('Usage: node scripts/reset-two-step.js person@church.example');
  process.exit(2);
}
const db = openDb();
const user = db.prepare('SELECT id FROM users WHERE lower(email) = ?').get(email);
if (!user) {
  console.error('No account has that email address. Nothing was changed.');
  process.exit(1);
}
const had = clearMfa(db, user.id);
db.prepare('INSERT INTO audit_log (user_id, action, detail) VALUES (NULL, ?, ?)').run('mfa.reset', JSON.stringify({ id: user.id, via: 'script' }));
if (had) await sendMfaNotice(db, user.id, 'reset');
console.log(had ? 'Two-step sign-in was reset. They will set it up again the next time they sign in.' : 'That account had no two-step sign-in set up. Nothing needed changing.');
