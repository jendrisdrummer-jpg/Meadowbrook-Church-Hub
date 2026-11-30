// Public demo mode (MB_PUBLIC_DEMO=1): a separate, free web service that shows a made-up church to
// friends and prospects. This file holds only the light, dependency-free pieces the rest of the
// server asks about (is demo mode on, which accounts, which routes are shut), so auth.js and
// mail.js can import it without pulling in the seed. Starting, seeding and the nightly reset are
// in publicdemo.js. See docs/public-demo.md.

// On only for the exact value 1. Anything else (unset, 0, true, yes) leaves the live behaviour alone.
export const publicDemoOn = (env = process.env) => env.MB_PUBLIC_DEMO === '1';

// The made-up church the demo seeds. Seed data only; nothing outside the demo reads these.
export const DEMO_DOMAIN = 'gracecommunity.example'; // .example never receives mail
export const DEMO_CHURCH = 'Grace Community Church';

// The four one-click accounts: the only accounts /auth/demo can ever sign into.
// key: what the button sends; email: the pre-made account; role: what it is kept at.
export const DEMO_ACCOUNTS = {
  pastor: { email: `pastor@${DEMO_DOMAIN}`, role: 'admin', label: 'Pastor', note: 'admin' },
  staff: { email: `staff@${DEMO_DOMAIN}`, role: 'staff', label: 'Staff', note: '' },
  leader: { email: `leader@${DEMO_DOMAIN}`, role: 'leader', label: 'Team leader', note: '' },
  volunteer: { email: `volunteer@${DEMO_DOMAIN}`, role: 'volunteer', label: 'Volunteer', note: '' },
};

// Settings that belong to a real church's real services (name, what it is for). Any of these in the environment means
// this is (or was copied from) a live Hub, so the demo refuses to start. Names only; values are
// never printed.
export const REAL_ONLY = [
  ['STRIPE_SECRET_KEY', 'Stripe'], ['STRIPE_PUBLISHABLE_KEY', 'Stripe'], ['STRIPE_WEBHOOK_SECRET', 'Stripe'],
  ['GOOGLE_CLIENT_ID', 'Google sign-in'], ['GOOGLE_CLIENT_SECRET', 'Google sign-in'],
  ['MB_BACKUP_PASSWORD', 'Drive backups'],
  ['MB_SMTP_USER', 'email'], ['MB_SMTP_PASS', 'email'],
  ['YOUTUBE_API_KEY', 'YouTube'], ['MUX_TOKEN_ID', 'Mux'], ['MUX_TOKEN_SECRET', 'Mux'],
  ['MB_DAILY_API_KEY', 'video calls'],
  ['MB_ADMIN_EMAILS', 'real admin accounts'],
  ['MB_DEV_LOGIN', 'test sign-in'],
];

// Plain-English reasons the demo must not start with this environment (empty list: fine).
export function demoEnvProblems(env = process.env) {
  const out = [];
  for (const [name, what] of REAL_ONLY) {
    if (String(env[name] ?? '').trim()) out.push(`${name} is set (${what}). The demo must never hold a real church's keys. Remove it from this service's environment settings.`);
  }
  for (const name of Object.keys(env)) {
    if (/^(MB_)?VAPID/i.test(name) && String(env[name] ?? '').trim()) out.push(`${name} is set (push notifications). The demo has no push. Remove it from this service's environment settings.`);
  }
  return out;
}

// Routes that would reach a real service, take a real file, or send something outside the demo.
// Each answers "Not available in the demo." instead. Method + path (the path as Express sees it).
const BLOCKED = [
  // Sign-in other than the one-click accounts: no Google, no emailed codes, no passwords, no test sign-in.
  [/^(GET|POST)$/, /^\/auth\/(google|code|password|dev)(\/|$)/],
  // Stripe's notices and Stripe-backed giving.
  [/^POST$/, /^\/stripe\/webhook$/],
  [/^POST$/, /^\/api\/giving\/(checkout|payment-method)$/],
  // Files: photos, chat files, song files, app pictures, icons, media uploads.
  [/^(POST|PUT)$/, /^\/api\/(chats\/[^/]+\/files|songs\/[^/]+\/files|app\/images|people\/[^/]+\/photo|app-icon\/[^/]+|media\/uploads|media\/[^/]+\/upload(\/done)?)$/],
  // YouTube, Mux, podcast hosting and Drive backups.
  [/^(POST|PUT|PATCH|DELETE)$/, /^\/api\/media\/(setup|sync|mux|live|playlist-extras)(\/|$)/],
  [/^POST$/, /^\/api\/media$/], // "add a video" looks the link up on YouTube
  [/^(POST|DELETE)$/, /^\/api\/backups\/(run|drive)$/],
  // Push notifications and video calls.
  [/^(POST|DELETE)$/, /^\/api\/push\//],
  [/^POST$/, /^\/api\/(chats\/[^/]+\/calls|calls\/[^/]+\/(join|end))$/],
];
export const blockedInDemo = (method, path) => BLOCKED.some(([m, p]) => m.test(String(method).toUpperCase()) && p.test(path));

// Express middleware: shut those routes in demo mode.
export const demoGuard = (req, res, next) => (blockedInDemo(req.method, req.path)
  ? res.status(403).json({ error: 'Not available in the demo.' })
  : next());
