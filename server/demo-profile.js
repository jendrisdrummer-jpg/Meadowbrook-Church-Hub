// Public demo mode (MB_PUBLIC_DEMO=1): a separate, free web service that shows a made-up church to
// friends and prospects. This file holds only the light, dependency-free pieces the rest of the
// server asks about (is demo mode on, which accounts, which routes are shut), so auth.js and
// mail.js can import it without pulling in the seed. Starting, seeding and the nightly reset are
// in publicdemo.js. See docs/public-demo.md.

// On only for the exact value 1. Anything else (unset, 0, true, yes) leaves the live behaviour alone.
export const publicDemoOn = (env = process.env) => env.MB_PUBLIC_DEMO === '1';

// The made-up church the demo seeds. Seed data only; nothing outside the demo reads these.
export const NOT_IN_DEMO = 'Not available in the demo.';
export const DEMO_DOMAIN = 'gracecommunity.example'; // .example never receives mail
export const DEMO_CHURCH = 'Grace Community Church';

// The five one-click accounts: the only accounts /auth/demo can ever sign into.
// key: what the button sends; email: the pre-made account; role: what it is kept at.
export const DEMO_ACCOUNTS = {
  pastor: { email: `pastor@${DEMO_DOMAIN}`, role: 'admin', label: 'Admin', note: '' },
  staff: { email: `staff@${DEMO_DOMAIN}`, role: 'staff', label: 'Staff', note: '', studies: 1 }, // the Bible studies coordinator switch
  leader: { email: `leader@${DEMO_DOMAIN}`, role: 'leader', label: 'Team leader', note: '' },
  volunteer: { email: `volunteer@${DEMO_DOMAIN}`, role: 'volunteer', label: 'Volunteer', note: '' },
  // Someone who signed up but staff haven't confirmed yet (the "waiting" rule, limitUnlinked in auth.js). Seeded as a
  // volunteer with no switches, linked to a self-signed-up guest; sign-in puts that back (see /auth/demo).
  waiting: { email: `waiting@${DEMO_DOMAIN}`, role: 'volunteer', label: 'Waiting account', note: '', waiting: true },
};

export const isDemoAccount = (email) => Object.values(DEMO_ACCOUNTS).some((a) => a.email === String(email).trim().toLowerCase());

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
  ['MB_CALENDAR_SOURCE_URL', 'the church\'s secret Google calendar address'],
  ['MB_ADMIN_EMAILS', 'real admin accounts'],
  ['MB_DEV_LOGIN', 'test sign-in'],
  ['MB_MFA_KEY', 'two-step sign-in'],
  // Settings that point at the live church's addresses, folders or sender name.
  ['PUBLIC_URL', 'the live Hub\'s address'], ['MB_APP_URL', 'the live member app\'s address'], ['GOOGLE_WORKSPACE_DOMAIN', 'the church\'s Google domain'],
  ['MB_SMTP_HOST', 'email'], ['MB_MAIL_FROM', 'email'], ['MB_BACKUP_DIR', 'backups'],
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
  [/^(GET|POST)$/, /^\/auth\/(google|code|password|dev)(\/|$)/i],
  // Stripe's notices and Stripe-backed giving.
  [/^POST$/, /^\/stripe\/webhook$/i],
  [/^POST$/, /^\/api\/giving\/(checkout|payment-method)$/i],
  // Files: photos, chat files, song files, app pictures, icons, media uploads.
  [/^(POST|PUT)$/, /^\/api\/(chats\/[^/]+\/files|songs\/[^/]+\/files|app\/images|site\/images|people\/[^/]+\/photo|app-icon\/[^/]+|media\/uploads|media\/[^/]+\/upload(\/done)?)$/i],
  // YouTube, Mux, podcast hosting and Drive backups.
  [/^(POST|PUT|PATCH|DELETE)$/, /^\/api\/media\/(setup|sync|mux|live|playlist-extras)(\/|$)/i],
  [/^POST$/, /^\/api\/media$/i], // "add a video" looks the link up on YouTube
  [/^(POST|DELETE)$/, /^\/api\/backups\/(run|drive)$/i],
  // Push notifications and video calls.
  [/^(POST|DELETE)$/, /^\/api\/push\//i],
  [/^(POST|DELETE)$/, /^\/api\/me\/deletion-request$/i], // the demo's accounts stay; nobody is asked to review a request there
  [/^POST$/, /^\/api\/(chats\/[^/]+\/calls|calls\/[^/]+\/(join|end))$/i],
];
// Express 5 matches paths without regard to case and with or without a trailing slash, so the path
// is lower-cased and trimmed first and the patterns ignore case: /API/Chats/1/Files/ is the same route.
export const blockedInDemo = (method, path) => {
  const m = String(method).toUpperCase();
  const p = String(path).toLowerCase().replace(/\/+$/, '') || '/';
  return BLOCKED.some(([mm, pp]) => mm.test(m) && pp.test(p));
};

// Imports can be big: in the demo, only so many an hour in total.
const IMPORTS_PER_HOUR = 30;
const imports = { hour: -1, n: 0 };
export const resetImportCount = () => { imports.hour = -1; imports.n = 0; };

// Express middleware: shut those routes in demo mode.
export const demoGuard = (req, res, next) => {
  if (blockedInDemo(req.method, req.path)) return res.status(403).json({ error: NOT_IN_DEMO });
  if (req.method === 'POST' && /^\/api\/(studies\/)?import\//i.test(req.path)) {
    const hour = Math.floor(Date.now() / 3600e3);
    if (imports.hour !== hour) { imports.hour = hour; imports.n = 0; }
    if (++imports.n > IMPORTS_PER_HOUR) return res.status(429).json({ error: 'Too many imports in the demo this hour. Try again later.' });
  }
  return next();
};
