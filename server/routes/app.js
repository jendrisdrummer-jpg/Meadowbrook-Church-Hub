// The member app (app.<church domain>): what's on it, set in the dashboard's App Builder, and
// what guests can do without signing in (see service times, fill in a connect card).
import { Router } from 'express';
import { createLimiter, ipAllowed } from '../ratelimit.js';
import { requireRole, requireAppEditor, canCampus, campusFilter, rank, WAITING_SQL } from '../auth.js';
import { getSetting, setSetting } from '../db.js';
import { groupLabels } from '../group-label.js';
import { HttpError, bad, notFound, forbidden, int, str, required, audit, localNow } from '../http.js';
import { notify, notifyResponse, assignmentSig } from '../notify.js';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { stripeConfigured } from '../stripe.js';
import { publicDemoOn, NOT_IN_DEMO } from '../demo-profile.js';
import { courseLabels } from '../classes.js';
import { outsideNote } from '../serving-rules.js';
import { WIDGETS, STYLES, ICONS, MAX_LINKS, QUICK_MIN, QUICK_MAX, QUICK_LABEL_MAX, QUICK_DESTS, DEFAULT_APP, NARROWABLE, isHex, isAppImage, isDay, linkableTab, upgradeHome, normaliseSize, canSeeCard, canSeeItem, whoIs, isLocked, LEVELS, LEVEL_IDS, ceilingOf, levelsOf } from '../../public/js/app-widgets.js';

// Ready-made tab types. "more" (account, notifications, settings) is always last.
export const TAB_TYPES = ['home', 'serve', 'events', 'watch', 'give', 'connect', 'chat', 'tasks', 'page', 'link', 'more'];
export const BLOCK_TYPES = Object.keys(WIDGETS);

export { DEFAULT_APP };

const id = (v, i) => (str(v, 40).replace(/[^\w-]/g, '') || `x${i}`);
const url = (v) => {
  const s = str(v, 500);
  if (!s) return '';
  if (!/^https:\/\//i.test(s)) throw bad(`Links need to start with https:// (check ${s.slice(0, 60)})`);
  return s;
};

// The church's own date (its first campus's clock), so an announcement ends on the right day.
// `at` is for tests.
export const appToday = (db, at = new Date()) => localNow(db.prepare('SELECT timezone FROM campuses ORDER BY sort, id LIMIT 1').get()?.timezone || 'UTC', at).date;

// Where a button, picture, announcement or list link goes: a website, or a tab that exists.
// A tab link that matches no tab (deleted, a link tab, a switched-off page) is dropped, so the
// app never draws a dead link.
const cleanTarget = (k, tabs) => {
  if (k.url) return { url: url(k.url) };
  if (k.tab) { const t = id(k.tab, 0); if (linkableTab(tabs, t)) return { tab: t }; }
  return {};
};

// A set of levels from the App Builder: only known levels, and never more than `allowed` (a card's built-in audience, or for a
// tile or link the card's own levels). A wider choice is trimmed back rather than refused; a set with nothing left is refused.
// Returns undefined when the set is all of `allowed`, so "as wide as it can be" is saved as nothing at all.
function cleanLevels(v, allowed, what) {
  if (!Array.isArray(v) || v.length > LEVEL_IDS.length || v.some((x) => !LEVEL_IDS.includes(x))) throw bad(`Who sees ${what} isn’t right. Please choose from the list and try again.`);
  const kept = LEVEL_IDS.filter((l) => v.includes(l) && allowed.includes(l));
  if (!kept.length) {
    const names = LEVELS.filter((l) => allowed.includes(l.id)).map((l) => l.label.toLowerCase()).join(', ');
    throw bad(`${what[0].toUpperCase()}${what.slice(1)} needs at least one level that can see it. It can be shown to: ${names}.`);
  }
  return kept.length === allowed.length ? undefined : kept;
}
const withLevels = (item, k, cardLevels, what) => {
  if (k.levels == null) return item;
  const lv = cleanLevels(k.levels, cardLevels, what);
  return lv ? { ...item, levels: lv } : item;
};

// Quick links tiles: each is a place in the app ({ dest }) or a website ({ url, label, icon }). Refused rather than quietly
// fixed, so what the church sees in the builder is what gets saved: 2 to 6 tiles, a known place (each once), an https
// address, a short label and an icon from the app's own set.
function cleanTiles(v, cardLevels) {
  if (!Array.isArray(v)) throw bad('Quick links needs a list of tiles.');
  if (v.length < QUICK_MIN || v.length > QUICK_MAX) throw bad(`Quick links needs ${QUICK_MIN} to ${QUICK_MAX} tiles.`);
  const used = new Set();
  return v.map((t) => {
    if (!t || typeof t !== 'object' || Array.isArray(t)) throw bad('One of the Quick links tiles isn’t right. Please try again.');
    if (t.dest !== undefined) {
      if (typeof t.dest !== 'string' || !Object.hasOwn(QUICK_DESTS, t.dest)) throw bad('One of the Quick links tiles opens somewhere the app doesn’t have.');
      if (used.has(t.dest)) throw bad(`“${QUICK_DESTS[t.dest].label}” is in Quick links twice. Each place can be a tile once.`);
      used.add(t.dest);
      return withLevels({ dest: t.dest }, t, cardLevels, `the “${QUICK_DESTS[t.dest].label}” tile`);
    }
    const label = typeof t.label === 'string' ? t.label.trim() : '';
    if (!label) throw bad('Give each website tile in Quick links some text.');
    if (label.length > QUICK_LABEL_MAX) throw bad(`Quick links text is limited to ${QUICK_LABEL_MAX} characters so it fits on a tile (check “${label.slice(0, 30)}”).`);
    const link = typeof t.url === 'string' ? t.url.trim() : '';
    if (!link) throw bad(`Add a website for the “${label}” tile.`);
    if (link.length > 500) throw bad(`The website for “${label}” is too long.`);
    if (!/^https:\/\/[^\s/]/i.test(link)) throw bad(`Links need to start with https:// (check ${link.slice(0, 60)})`);
    if (!ICONS.includes(t.icon)) throw bad(`Choose an icon for the “${label}” tile from the list.`);
    return withLevels({ label, url: link, icon: t.icon }, t, cardLevels, `the “${label}” tile`);
  });
}

// Validates an App Builder save; unknown fields are dropped.
function cleanConfig(b) {
  if (!b || !Array.isArray(b.tabs) || !Array.isArray(b.home)) throw bad('Missing tabs or home screen.');
  const tabs = b.tabs.slice(0, 12).map((t, i) => {
    const type = TAB_TYPES.includes(t.type) ? t.type : null;
    if (!type) throw bad('Unknown tab type.');
    const tab = { id: id(t.id, i), type, label: required(t.label, 'Tab name').slice(0, 20), icon: ICONS.includes(t.icon) ? t.icon : 'info', on: t.on !== false || type === 'home' }; // Home is always on
    if (type === 'link') tab.url = url(t.url);
    if (type === 'page') { tab.title = str(t.title, 120); tab.body = str(t.body, 8000); }
    return tab;
  }).filter((t) => t.type !== 'more');
  tabs.push({ ...(b.tabs.find((t) => t.type === 'more') || DEFAULT_APP.tabs.at(-1)), id: 'more', type: 'more', on: true, label: str(b.tabs.find((t) => t.type === 'more')?.label, 20) || 'More', icon: 'menu' });
  if (tabs.filter((t) => t.on).length > 5) throw bad('Up to 5 tabs fit along the bottom of a phone (including More). Turn one off.');
  if (new Set(tabs.map((t) => t.id)).size !== tabs.length) throw bad('Two tabs have the same id.');
  const home = upgradeHome(b.home).slice(0, 40).map((k, i) => {
    const def = WIDGETS[k.type];
    if (!def) throw bad('Unknown home screen widget.');
    const w = { id: id(k.id, i), type: k.type, size: normaliseSize(k.type, k.size), style: STYLES[k.style] ? k.style : def.style };
    // Who sees it: a card meant for everyone can be narrowed to visitors or to signed-in people; the others are fixed by their kind.
    if (def.audience === 'everyone' && NARROWABLE.includes(k.audience)) w.audience = k.audience;
    // Or any set of the six levels, within what the card is for (a leaders’ card can’t be shown to a volunteer). It replaces the
    // older single audience.
    if (k.levels != null) {
      const lv = cleanLevels(k.levels, ceilingOf(k.type), `“${def.label}”`);
      delete w.audience;
      if (lv) w.levels = lv;
    }
    const cardLevels = levelsOf(w);
    if (w.style === 'color') w.color = isHex(k.color) ? k.color.toLowerCase() : '#135fd1';
    if (def.image && k.image) {
      if (!isAppImage(k.image)) throw bad('Pictures are uploaded in the App Builder.');
      w.image = k.image;
    }
    if (def.fields.includes('title')) w.title = str(k.title, 120);
    if (def.fields.includes('campus')) w.campus_id = Number.isInteger(Number(k.campus_id)) && Number(k.campus_id) > 0 ? Number(k.campus_id) : null;
    if (def.fields.includes('text')) w.text = str(k.text, 4000);
    if (def.fields.includes('label')) w.label = required(k.label, 'Button text').slice(0, 30);
    if (def.fields.includes('icon')) w.icon = ICONS.includes(k.icon) ? k.icon : 'link';
    if (def.fields.includes('link')) Object.assign(w, cleanTarget(k, tabs));
    if (k.type === 'announcement') {
      w.title = required(k.title, 'Announcement title').slice(0, 80);
      w.text = str(k.text, 300);
      if (k.ends) { if (!isDay(k.ends)) throw bad('The last day to show an announcement should look like 2026-12-31.'); w.ends = k.ends; }
    }
    // Quick links starts as the standard four (no tiles saved); null or a missing list keeps it so.
    if (def.fields.includes('tiles') && k.tiles != null) w.tiles = cleanTiles(k.tiles, cardLevels);
    if (def.fields.includes('links')) {
      w.links = (Array.isArray(k.links) ? k.links : []).slice(0, MAX_LINKS)
        .map((x) => withLevels({ label: str(x?.label, 40), ...cleanTarget(x || {}, tabs) }, x || {}, cardLevels, `the link “${str(x?.label, 40)}”`)).filter((x) => x.label && (x.url || x.tab));
    }
    if (k.type === 'image' && !w.image) throw bad('Add a picture to the Picture widget, or remove it.');
    return w;
  });
  if (new Set(home.map((w) => w.id)).size !== home.length) throw bad('Two widgets have the same id.');
  const c = b.connect || {};
  return {
    tabs,
    home,
    watch_url: url(b.watch_url),
    give_url: url(b.give_url),
    connect: {
      title: str(c.title, 120) || DEFAULT_APP.connect.title,
      intro: str(c.intro, 1000),
      interests: (Array.isArray(c.interests) ? c.interests : []).map((x) => str(x, 80)).filter(Boolean).slice(0, 12),
    },
  };
}

// Saved configs from before a tab type existed get it too (switched off), just before More.
export const appConfig = (db) => {
  const cfg = { ...DEFAULT_APP, ...getSetting(db, 'app_config', {}) };
  cfg.home = upgradeHome(cfg.home);
  for (const t of DEFAULT_APP.tabs) {
    if (!cfg.tabs.some((x) => x.type === t.type)) cfg.tabs = [...cfg.tabs.slice(0, -1), { ...t, on: false }, cfg.tabs.at(-1)];
  }
  return cfg;
};

// The Home this person gets: only the cards, and the Quick links tiles and Link list links, their level may see, so a link kept for
// staff isn't sitting in what a visitor downloads. People who can edit the app get all of it (the App Builder needs it to save); the app
// itself still draws only what their own level may see.
export function viewConfig(cfg, user) {
  if (user?.appEditor) return cfg;
  const who = whoIs(user);
  const trim = (w, key) => (Array.isArray(w[key]) ? { ...w, [key]: w[key].filter((x) => canSeeItem(x, w, who)) } : w);
  return { ...cfg, home: cfg.home.filter((w) => canSeeCard(w, who)).map((w) => trim(trim(w, 'tiles'), 'links')) };
}

export default function appRoutes(db, { uploadDir, now = () => new Date() } = {}) {
  const r = Router();
  // A per-address limit so the public connect card can't be used to flood the inbox. One per app,
  // so a test (or a restart) starts clean. IPv6 counts per /64 and /48 (server/ratelimit.js).
  const limits = createLimiter();
  const imageDir = path.join(uploadDir || 'data/uploads', 'app');

  // Pictures for home screen widgets. Everyone sees the app, so these are public (/uploads/app/).
  r.post('/app/images', requireAppEditor, express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: '8mb' }), (req, res) => {
    if (publicDemoOn()) return res.status(403).json({ error: NOT_IN_DEMO }); // the demo takes no files, whatever the address looked like
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw bad('Send a JPEG, PNG or WebP image.');
    // The file itself must be the picture type it claims to be.
    const b = req.body;
    const ext = b.length > 12 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? 'jpg'
      : b.length > 12 && b.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])) ? 'png'
        : b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP' ? 'webp' : null;
    if (!ext) throw bad('That file isn’t a JPEG, PNG or WebP picture.');
    // A cap per account, so the disk the database lives on can't be filled with pictures.
    if (!limits.hit(`appimg:${req.user.id}`, 30, 3600e3)) throw new HttpError(429, 'That’s a lot of pictures in an hour. Please try again a little later.');
    const name = `${crypto.randomBytes(9).toString('hex')}.${ext}`;
    fs.mkdirSync(imageDir, { recursive: true });
    fs.writeFileSync(path.join(imageDir, name), req.body);
    audit(db, req, 'app.image', { name, bytes: req.body.length });
    res.status(201).json({ url: `/uploads/app/${name}` });
  });

  // Everything the app needs to draw itself. Public: guests use the app without signing in.
  // The signed-in person's own home campus, so "This week" can show their campus's service.
  const personCampus = (req) => (req.user?.personId ? db.prepare('SELECT campus_id FROM people WHERE id = ?').get(req.user.personId)?.campus_id ?? null : null);

  r.get('/app/config', (req, res) => {
    // Only series that have started and not ended, and one row per campus, day and time even when
    // two series repeat the same slot.
    const seen = new Set();
    const times = db.prepare(`SELECT t.day_of_week, t.start_time, t.default_title, t.name, c.id campus_id, c.name campus_name, c.short_name campus_short, c.address
      FROM service_types t JOIN campuses c ON c.id = t.campus_id
      WHERE t.archived = 0 AND c.active = 1 AND t.day_of_week IS NOT NULL AND (t.starts_on IS NULL OR t.starts_on <= date('now')) AND (t.ends_on IS NULL OR t.ends_on >= date('now'))
      ORDER BY c.sort, t.day_of_week, t.start_time`).all()
      .filter((t) => { const k = `${t.campus_id}|${t.day_of_week}|${t.start_time}`; return seen.has(k) ? false : (seen.add(k), true); });
    res.json({
      church_name: getSetting(db, 'church_name', 'Church'),
      brand_color: getSetting(db, 'brand_color', '#135fd1'),
      ...(({ one, many }) => ({ course_label: one, course_label_plural: many }))(courseLabels(db)), // the church's word for a class, for "My courses"
      group_label: groupLabels(db).one,
      group_label_plural: groupLabels(db).many,
      campuses: db.prepare('SELECT id, name, short_name, address FROM campuses WHERE active = 1 ORDER BY sort, name').all(),
      times,
      config: viewConfig(appConfig(db), req.user),
      today: appToday(db),
      hub_url: (process.env.PUBLIC_URL || '').trim().replace(/\/+$/, ''),
      giving: stripeConfigured(),
      ...(publicDemoOn() ? { demo: true } : {}),
      user: req.user ? {
        id: req.user.id, name: req.user.name, role: req.user.role, linked: Boolean(req.user.personId), limited: req.user.limited, person_id: req.user.personId ?? null, campus_id: personCampus(req), photo: req.user.photo, theme: req.user.theme,
        // The account's own switches and campuses, so the app knows which cards to draw. They only describe this account; every
        // card still gets its data from an endpoint that checks the same rules (nothing here grants anything).
        campus_ids: req.user.campusIds,
        switches: { attendance: req.user.attendance, announce: req.user.announce, studies: req.user.studies, courses: req.user.courses, life_groups: req.user.lifeGroups, app_editor: req.user.appEditor },
        app_layout: req.user.appLayout,
      } : null,
    });
  });

  // ---------------------------------------------------------------- my Home layout (Customise Home)
  // A personal preference like the theme: only the signed-in account's own row, and it isn't audited. Body: { order: [cardId], hidden: [cardId] }.
  // Cards are named by the id they have in the church's layout. A person can only name cards this account may see, can't hide a locked
  // card (announcements) and can't add anything the church didn't turn on.
  const myCards = (user) => appConfig(db).home.filter((w) => canSeeCard(w, whoIs(user)));
  const cardIds = (v, what, cards) => {
    if (!Array.isArray(v) || v.length > 60) throw bad(`The ${what} list isn’t right. Please try again.`);
    if (v.some((x) => typeof x !== 'string') || new Set(v).size !== v.length) throw bad(`The ${what} list isn’t right. Please try again.`);
    if (v.some((x) => !cards.some((w) => w.id === x))) throw bad('One of those cards isn’t on your Home any more. Please refresh and try again.');
    return v;
  };
  r.put('/me/app-layout', requireRole('volunteer'), (req, res) => {
    const cards = myCards(req.user);
    const layout = { order: cardIds(req.body?.order, 'order', cards), hidden: cardIds(req.body?.hidden, 'hidden', cards) };
    const locked = cards.find((w) => isLocked(w) && layout.hidden.includes(w.id));
    if (locked) throw bad(`“${locked.title || WIDGETS[locked.type].label}” can’t be turned off. It’s news the church wants everyone to see.`);
    db.prepare('UPDATE users SET app_layout = ? WHERE id = ?').run(JSON.stringify(layout), req.user.id);
    res.json({ app_layout: layout });
  });
  // Back to the church's layout.
  r.delete('/me/app-layout', requireRole('volunteer'), (req, res) => {
    db.prepare('UPDATE users SET app_layout = NULL WHERE id = ?').run(req.user.id);
    res.json({ app_layout: null });
  });

  r.put('/app/config', requireAppEditor, (req, res) => {
    const config = cleanConfig(req.body);
    // Record any website the app now links to that it didn't before, so a changed link can be traced.
    const links = (c) => new Set(JSON.stringify(c).match(/https:\/\/[^"\\]+/gi) || []);
    const before = links(appConfig(db));
    const added = [...links(config)].filter((u) => !before.has(u)).slice(0, 20);
    setSetting(db, 'app_config', config);
    audit(db, req, 'app.config', added.length ? { new_links: added } : undefined);
    res.json(config);
  });

  // ---------------------------------------------------------------- email reply links
  // Accept or decline from the link in a "you're scheduled" email, without signing in.
  const signed = (req) => {
    const a = db.prepare(`SELECT a.*, s.starts_at, s.title, ps.name position, ps.team_id, t.name team, c.name campus, c.address, c.timezone, p.first_name, p.nickname
      FROM assignments a JOIN services s ON s.id = a.service_id JOIN positions ps ON ps.id = a.position_id JOIN teams t ON t.id = ps.team_id
      JOIN campuses c ON c.id = s.campus_id JOIN people p ON p.id = a.person_id WHERE a.id = ?`).get(int(req.params.id));
    const want = a ? assignmentSig(db, a.id, a.person_id) : 'x'.repeat(24);
    const got = String(req.params.sig || '').padEnd(24).slice(0, 24);
    if (!a || !a.sent_at || !crypto.timingSafeEqual(Buffer.from(want), Buffer.from(got))) throw notFound('That request');
    return a;
  };
  // "Past" is judged on the campus's own clock: a service's time is local, not UTC.
  const isPast = (a) => {
    let n;
    try { n = localNow(a.timezone || 'UTC', now()); } catch { n = localNow('UTC', now()); }
    return a.starts_at < `${n.date}T${n.time}`;
  };
  const view = (a) => ({ church_name: getSetting(db, 'church_name', 'Church'), brand_color: getSetting(db, 'brand_color', '#135fd1'), first_name: a.nickname || a.first_name,
    position: a.position, team: a.team, outside_rule_text: a.outside_rule ? outsideNote(db, a.person_id, a.team_id, a.team) : null, campus: a.campus, address: a.address, starts_at: a.starts_at, title: a.title, status: a.status, past: isPast(a) });

  r.get('/public/assignments/:id/:sig', (req, res) => res.json(view(signed(req))));
  r.post('/public/assignments/:id/:sig', (req, res) => {
    const a = signed(req);
    const status = req.body?.status === 'declined' ? 'declined' : req.body?.status === 'accepted' ? 'accepted' : null;
    if (!status) throw bad('Choose accept or decline.');
    if (view(a).past) throw bad('This date has already passed.');
    db.prepare("UPDATE assignments SET status = ?, decline_reason = ?, responded_at = datetime('now') WHERE id = ?")
      .run(status, status === 'declined' ? str(req.body?.reason, 300) : '', a.id);
    if (status !== a.status) notifyResponse(db, a.id, status);
    res.json(view({ ...a, status }));
  });

  // ---------------------------------------------------------------- connect cards
  r.post('/public/connect', (req, res) => {
    const b = req.body || {};
    if (b.website) return res.status(201).json({ ok: true }); // a hidden field only bots fill in
    if (!ipAllowed(limits, 'card', req.ip, 5, 10 * 60e3, { wide: 16 })) throw new HttpError(429, 'We couldn’t send your card just now. Please try again in a few minutes.');
    const first = required(b.first_name, 'First name').slice(0, 60);
    const email = str(b.email, 200).toLowerCase();
    const phone = str(b.phone, 40);
    // A phone number is required (email stays optional); 7 digits is the shortest real local number.
    if (!phone) throw bad('Please add a phone number so we can reach you.');
    if (phone.replace(/\D/g, '').length < 7) throw bad('That phone number doesn’t look right. For example: 555-123-4567.');
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw bad('That email doesn’t look right.');
    // The campus must be one of ours. With a single campus the form has no picker, so a missing one means that campus.
    const campuses = db.prepare('SELECT id FROM campuses ORDER BY sort, id LIMIT 2').all();
    let campusId = b.campus_id === '' || b.campus_id == null ? null : Number(b.campus_id);
    if (campusId != null && !Number.isInteger(campusId)) campusId = -1; // junk counts as unknown
    if (campusId == null && campuses.length === 1) campusId = campuses[0].id;
    if (campuses.length && campusId == null) throw bad('Please choose your campus.');
    if (campusId != null && !db.prepare('SELECT 1 FROM campuses WHERE id = ?').get(campusId)) throw bad('That campus isn’t available. Please choose one from the list.');
    const allowed = appConfig(db).connect.interests;
    const interests = (Array.isArray(b.interests) ? b.interests : []).filter((x) => allowed.includes(x));
    const info = db.prepare(`INSERT INTO connect_cards (campus_id, first_name, last_name, email, phone, first_time, interests, message)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(
      campusId ?? null,
      first, str(b.last_name, 60), email, phone, b.first_time ? 1 : 0, JSON.stringify(interests), str(b.message, 2000));
    // Staff (at that campus) hear about it in their inbox.
    const staff = db.prepare("SELECT id, campus_ids FROM users WHERE active = 1 AND role IN ('staff', 'admin')").all()
      .filter((u) => !u.campus_ids || !campusId || JSON.parse(u.campus_ids).includes(campusId)).map((u) => u.id);
    notify(db, staff, {
      kind: 'connect',
      title: `New connect card: ${first} ${str(b.last_name, 60)}`.trim(),
      body: [b.first_time ? 'First time here' : '', interests.join(', '), str(b.message, 120)].filter(Boolean).join(' · ') || 'Tap to follow up.',
      push_title: 'New connect card',
      push_body: 'A new connect card is waiting in the Hub.', // a stranger's words stay out of lock-screen pushes
      url: '/#/connect',
      app_url: `${(process.env.PUBLIC_URL || '').trim().replace(/\/+$/, '')}/#/connect`,
    });
    res.status(201).json({ ok: true, id: Number(info.lastInsertRowid) });
  });

  const card = (req, cardId) => {
    const c = db.prepare('SELECT * FROM connect_cards WHERE id = ?').get(cardId);
    if (!c) throw notFound('Connect card');
    if (!canCampus(req.user, c.campus_id)) throw forbidden();
    return c;
  };

  r.get('/connect-cards', requireRole('leader'), (req, res) => {
    const cf = campusFilter(req.user, 'k.campus_id');
    const open = req.query.status !== 'done';
    const rows = db.prepare(`SELECT k.*, c.short_name campus_short, c.name campus_name, p.first_name person_first, p.last_name person_last,
        (SELECT COALESCE(p2.nickname, p2.first_name) FROM users u JOIN people p2 ON p2.id = u.person_id WHERE u.id = k.done_by) done_by_name
      FROM connect_cards k LEFT JOIN campuses c ON c.id = k.campus_id LEFT JOIN people p ON p.id = k.person_id
      WHERE ${open ? 'k.done_at IS NULL' : 'k.done_at IS NOT NULL'} AND ${cf.sql}
      ORDER BY k.created_at DESC LIMIT 200`).all(...cf.args);
    // The message (often a prayer request or something personal) is for staff only.
    const staff = rank(req.user.role) >= rank('staff');
    res.json(rows.map(({ message, ...k }) => ({ ...k, ...(staff ? { message } : { has_message: Boolean(message) }), interests: JSON.parse(k.interests || '[]') })));
  });

  // Body: { done?: bool, person_id?: id|null }
  r.patch('/connect-cards/:id', requireRole('leader'), (req, res) => {
    const c = card(req, req.params.id);
    const b = req.body || {};
    if (b.person_id !== undefined) {
      const pid = int(b.person_id);
      if (pid && !db.prepare('SELECT 1 FROM people WHERE id = ?').get(pid)) throw notFound('Person');
      db.prepare('UPDATE connect_cards SET person_id = ? WHERE id = ?').run(pid, c.id);
    }
    if (b.done !== undefined) {
      db.prepare('UPDATE connect_cards SET done_at = ?, done_by = ? WHERE id = ?').run(b.done ? new Date().toISOString().replace('T', ' ').slice(0, 19) : null, b.done ? req.user.id : null, c.id);
    }
    res.json({ ok: true });
  });

  // People who created their own account in the app and haven't been welcomed yet.
  r.get('/signups', requireRole('leader'), (req, res) => {
    const cf = campusFilter(req.user, 'p.campus_id');
    const done = req.query.status === 'done';
    // `waiting`: this person's account can only see public things until their status is Regular attender or Member.
    res.json(db.prepare(`SELECT p.id, p.first_name, p.last_name, p.email, p.phone, p.campus_id, p.signed_up_at, p.welcomed_at, c.short_name campus_short,
        EXISTS (SELECT 1 FROM users u WHERE u.person_id = p.id AND ${WAITING_SQL}) waiting
      FROM people p LEFT JOIN campuses c ON c.id = p.campus_id
      WHERE p.signed_up_at IS NOT NULL AND p.archived = 0 AND p.welcomed_at IS ${done ? 'NOT ' : ''}NULL AND ${cf.sql}
      ORDER BY p.signed_up_at DESC LIMIT 200`).all(...cf.args).map((p) => ({ ...p, waiting: Boolean(p.waiting) })));
  });

  r.patch('/signups/:id', requireRole('leader'), (req, res) => {
    const p = db.prepare('SELECT id, campus_id FROM people WHERE id = ? AND signed_up_at IS NOT NULL').get(req.params.id);
    if (!p) throw notFound('Sign-up');
    if (!canCampus(req.user, p.campus_id)) throw forbidden();
    db.prepare('UPDATE people SET welcomed_at = ? WHERE id = ?').run(req.body?.welcomed ? new Date().toISOString().replace('T', ' ').slice(0, 19) : null, p.id);
    res.json({ ok: true });
  });

  r.delete('/connect-cards/:id', requireRole('staff'), (req, res) => {
    const c = card(req, req.params.id);
    db.prepare('DELETE FROM connect_cards WHERE id = ?').run(c.id);
    audit(db, req, 'connect_card.delete', { id: c.id }); // the id only: a card holds a guest's name and contact details
    res.json({ ok: true });
  });

  return r;
}

