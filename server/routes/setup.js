// Campuses, kids' rooms, service types, church settings and user accounts.
import express, { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { requireRole, requireAllCampuses, ALL_CAMPUSES_MESSAGE, accountInReach, canCampus, rank, ROLES, SIGN_IN_POLICIES, wouldBeAdmin } from '../auth.js';
import { getSetting, churchName, setSetting, updateFields, ensureAccountLinkIndex, duplicateAccountLinks } from '../db.js';
import { bad, notFound, forbidden, int, str, required, oneOf, audit, HttpError } from '../http.js';
import { notify } from '../notify.js';
import { publicDemoOn, NOT_IN_DEMO, isDemoAccount } from '../demo-profile.js';
import { createLimiter } from '../ratelimit.js';
import { closeStreams } from '../live.js';
import { revokeCheckin, canCheckin } from './checkin.js';
import { syncLeaderAccessFor } from './teams.js';
import { linkSuggestion } from '../link-suggestion.js';
import { EMPTY_PALETTE, normalisePalette, validatePalette } from '../../public/js/palette.js';
import { GROUP_LABEL, GROUP_LABEL_PLURAL, GROUP_INTRO, MAX_GROUP_TYPES, MAX_GROUP_TYPE_LENGTH, MAX_GROUP_INTRO, cleanGroupTypes, cleanGroupIntro } from '../group-label.js';
import { COURSE_DEFAULTS, cleanLabel } from '../classes.js';
import { canSeeGoogle, canOpenCalendar, canSuggest, calendarAccess } from '../calendar-access.js';
import { mfaRequired, mfaAvailable, isEnrolled, secondStepMethod, clearMfa, sendMfaNotice, ruleOn, RULE_KEY, requiredWithoutMfa } from '../mfa.js';

export default function setupRoutes(db, { uploadDir } = {}) {
  const r = Router();
  const campus = (id) => db.prepare('SELECT * FROM campuses WHERE id = ?').get(id);

  // ---------------------------------------------------------------- app icon
  // The installed app's home-screen icon, one PNG per size (the page resizes the upload).
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
  r.post('/app-icon/:size', requireRole('admin'), requireAllCampuses, express.raw({ type: 'image/png', limit: '2mb' }), (req, res) => {
    if (publicDemoOn()) return res.status(403).json({ error: NOT_IN_DEMO }); // the demo takes no files, whatever the address looked like
    if (!['180', '192', '512'].includes(req.params.size)) throw bad('Sizes are 180, 192 and 512.');
    if (!Buffer.isBuffer(req.body) || !req.body.subarray(0, 4).equals(PNG)) throw bad('Send a PNG image.');
    fs.mkdirSync(path.join(uploadDir, 'app-icon'), { recursive: true });
    fs.writeFileSync(path.join(uploadDir, 'app-icon', `${req.params.size}.png`), req.body);
    setSetting(db, 'app_icon_version', Date.now());
    res.json({ ok: true });
  });
  r.delete('/app-icon', requireRole('admin'), requireAllCampuses, (_req, res) => {
    fs.rmSync(path.join(uploadDir, 'app-icon'), { recursive: true, force: true });
    setSetting(db, 'app_icon_version', Date.now());
    res.json({ ok: true });
  });

  // ---------------------------------------------------------------- campuses
  r.get('/campuses', requireRole('volunteer'), (_req, res) => {
    res.json(db.prepare('SELECT * FROM campuses ORDER BY active DESC, sort, name').all());
  });

  r.post('/campuses', requireRole('admin'), requireAllCampuses, (req, res) => {
    const b = req.body || {};
    const info = db.prepare('INSERT INTO campuses (name, short_name, address, timezone, color, sort) VALUES (?, ?, ?, ?, ?, ?)')
      .run(required(b.name, 'Name'), str(b.short_name, 20), str(b.address), validTz(b.timezone), color(b.color), int(b.sort) ?? 0);
    if (b.attendance_mode !== undefined) db.prepare('UPDATE campuses SET attendance_mode = ? WHERE id = ?').run(oneOf(b.attendance_mode, ['names', 'headcount', 'both'], 'both'), info.lastInsertRowid);
    audit(db, req, 'campus.create', b.name);
    res.status(201).json(campus(info.lastInsertRowid));
  });

  r.patch('/campuses/:id', requireRole('admin'), (req, res) => {
    if (!campus(req.params.id)) throw notFound('Campus');
    if (!canCampus(req.user, req.params.id)) throw forbidden(); // a campus-limited admin edits only their own campuses
    const b = { ...req.body };
    if (b.timezone !== undefined) b.timezone = validTz(b.timezone);
    if (b.color !== undefined) b.color = color(b.color);
    if (b.name !== undefined) b.name = required(b.name, 'Name');
    if (b.attendance_mode !== undefined) b.attendance_mode = oneOf(b.attendance_mode, ['names', 'headcount', 'both'], 'both'); // which screen Take attendance opens first
    updateFields(db, 'campuses', req.params.id, b, ['name', 'short_name', 'address', 'timezone', 'color', 'active', 'sort', 'attendance_mode']);
    res.json(campus(req.params.id));
  });

  // ---------------------------------------------------------------- rooms
  r.get('/rooms', requireRole('volunteer'), (req, res) => {
    const id = int(req.query.campus_id);
    const rows = id
      ? db.prepare('SELECT * FROM rooms WHERE campus_id = ? AND archived = 0 ORDER BY sort, name').all(id)
      : db.prepare('SELECT * FROM rooms WHERE archived = 0 ORDER BY campus_id, sort, name').all();
    res.json(rows);
  });

  const roomFields = (b) => ({
    name: b.name !== undefined ? required(b.name, 'Room name') : undefined,
    min_age_months: b.min_age_months !== undefined ? int(b.min_age_months, 'Minimum age') : undefined,
    max_age_months: b.max_age_months !== undefined ? int(b.max_age_months, 'Maximum age') : undefined,
    min_grade: b.min_grade !== undefined ? int(b.min_grade, 'Minimum grade') : undefined,
    max_grade: b.max_grade !== undefined ? int(b.max_grade, 'Maximum grade') : undefined,
    capacity: b.capacity !== undefined ? int(b.capacity, 'Capacity') : undefined,
    sort: b.sort !== undefined ? int(b.sort) ?? 0 : undefined,
    archived: b.archived,
  });

  r.post('/rooms', requireRole('staff'), (req, res) => {
    const campusId = int(req.body?.campus_id, 'Campus');
    if (!campus(campusId)) throw bad('Pick a campus.');
    if (!canCampus(req.user, campusId)) throw forbidden();
    const f = roomFields({ sort: 0, ...req.body });
    const info = db.prepare(`INSERT INTO rooms (campus_id, name, min_age_months, max_age_months, min_grade, max_grade, capacity, sort)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(campusId, required(f.name, 'Room name'), f.min_age_months ?? null, f.max_age_months ?? null, f.min_grade ?? null, f.max_grade ?? null, f.capacity ?? null, f.sort ?? 0);
    res.status(201).json(db.prepare('SELECT * FROM rooms WHERE id = ?').get(info.lastInsertRowid));
  });

  r.patch('/rooms/:id', requireRole('staff'), (req, res) => {
    const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(req.params.id);
    if (!room) throw notFound('Room');
    if (!canCampus(req.user, room.campus_id)) throw forbidden();
    updateFields(db, 'rooms', room.id, roomFields(req.body || {}), ['name', 'min_age_months', 'max_age_months', 'min_grade', 'max_grade', 'capacity', 'sort', 'archived']);
    res.json(db.prepare('SELECT * FROM rooms WHERE id = ?').get(room.id));
  });

  // ---------------------------------------------------------------- settings
  const SETTINGS = {
    church_name: 'Church',                     // neutral until the church sets its own (Settings → Church)
    group_label: GROUP_LABEL,                  // what this church calls small groups (singular and plural)
    group_label_plural: GROUP_LABEL_PLURAL,
    group_types: [],                           // this church's kinds of group (empty = none, and the type choice is hidden)
    group_intro: GROUP_INTRO,                  // the church's own words at the top of the groups page
    account_contact: '',                       // who to contact about an account or its data, shown on "Delete my account" (blank: the church office)
    brand_color: '#135fd1',                    // the primary colour: the Hub, the member app, emails and the website all read this
    brand_palette: EMPTY_PALETTE,              // optional secondary, accent, dark, light ('' = worked out from the primary); website only for now
    workspace_domain: '',
    sign_in_policy: 'anyone',
    plan_edit_role: 'leader',
    schedule_role: 'team_leaders',
    label_size: 'brother-62x29',
    checkin_print_parent_tag: true,
    headcount_areas: ['Auditorium', 'Overflow', 'Online'],
    reminder_hours: 48,
    app_short_name: '',
    max_code_emails_per_hour: 200,             // server-wide ceiling on sign-in code emails
    video_minutes_limit: 9000,                 // Daily's free plan is 10,000 participant-minutes a month
    course_label: COURSE_DEFAULTS.course_label,               // what this church calls a "class": Settings → Church
    course_label_plural: COURSE_DEFAULTS.course_label_plural,
  };

  // Only admins see the server-wide code-email cap; knowing it helps no one else.
  const ADMIN_ONLY = ['max_code_emails_per_hour'];
  r.get('/settings', requireRole('volunteer'), (req, res) => {
    res.json({
      ...Object.fromEntries(Object.entries(SETTINGS).filter(([k]) => req.user.role === 'admin' || !ADMIN_ONLY.includes(k)).map(([k, v]) => [k, getSetting(db, k, v)])),
      brand_palette: normalisePalette(getSetting(db, 'brand_palette', null)), // always the four roles, '' where not set
      church_name: churchName(db),
      app_icon_version: getSetting(db, 'app_icon_version', 0),
      custom_app_icon: fs.existsSync(path.join(uploadDir, 'app-icon', '512.png')),
      require_two_step: ruleOn(db), // the rollout switch for two-step sign-in (changed through /two-step/rule, not here)
      app_url: `${(process.env.MB_APP_URL || '').trim().replace(/\/+$/, '')}/app/`,
    });
  });

  r.patch('/settings', requireRole('admin'), requireAllCampuses, (req, res) => {
    for (const [k, v] of Object.entries(req.body || {})) {
      if (!Object.hasOwn(SETTINGS, k)) continue; // not `in`: "constructor" and "toString" are not settings
      if (typeof v !== typeof SETTINGS[k] || Array.isArray(v) !== Array.isArray(SETTINGS[k])) throw bad(`Invalid value for ${k}.`);
      if (k === 'sign_in_policy' && !SIGN_IN_POLICIES.includes(v)) throw bad('Unknown sign-in option.');
      if ((k === 'group_label' || k === 'group_label_plural') && !(v.trim() && v.trim().length <= 30)) throw bad('Give the name up to 30 letters, for example “Small group” and “Small groups”.');
      if (k === 'group_types') {
        const types = cleanGroupTypes(v);
        if (!types) throw bad(`Give up to ${MAX_GROUP_TYPES} types, each up to ${MAX_GROUP_TYPE_LENGTH} letters and none twice, for example “Serve, Growth, Social”.`);
        setSetting(db, k, types); continue;
      }
      if (k === 'group_intro') {
        const text = cleanGroupIntro(v);
        if (text.length > MAX_GROUP_INTRO) throw bad(`Keep the description to ${MAX_GROUP_INTRO} letters or fewer.`);
        setSetting(db, k, text || GROUP_INTRO); continue; // blank puts the default back
      }
      if (k === 'brand_palette') {
        const p = validatePalette(v);
        if (p.error) throw bad(p.error);
        setSetting(db, k, p.value); continue;
      }
      if (k === 'church_name' && !(v.trim() && v.length <= 120)) throw bad('Give the church name up to 120 letters.');
      if (typeof v === 'string' && v.length > 500) throw bad(`Keep ${k.replace(/_/g, ' ')} to 500 letters or fewer.`);
      if (Array.isArray(v) && (v.length > 20 || v.some((x) => typeof x !== 'string' || x.length > 60))) throw bad(`Give up to 20 entries of up to 60 letters for ${k.replace(/_/g, ' ')}.`);
      if (k === 'brand_color' && !/^#[0-9a-f]{6}$/i.test(v)) throw bad('Colours look like #135fd1.');
      if (k === 'plan_edit_role' && !['leader', 'staff', 'admin'].includes(v)) throw bad('Unknown option.');
      if (k === 'reminder_hours' && !(Number.isInteger(v) && v >= 0 && v <= 168)) throw bad('Reminders can go out up to 168 hours (a week) ahead, or 0 for none.');
      if (k === 'schedule_role' && !['team_leaders', 'staff', 'admin'].includes(v)) throw bad('Unknown option.');
      if (k === 'max_code_emails_per_hour' && !(Number.isInteger(v) && v >= 1 && v <= 100_000)) throw bad('Use a whole number from 1 to 100,000.');
      if (k === 'video_minutes_limit' && !(Number.isInteger(v) && v >= 0 && v <= 10_000_000)) throw bad('The limit is a number of minutes (0 turns video calls off).');
      if (k === 'course_label' || k === 'course_label_plural') { setSetting(db, k, cleanLabel(v, SETTINGS[k])); continue; } // blank puts the default back
      setSetting(db, k, k === 'workspace_domain' ? str(v).toLowerCase().replace(/^@/, '') : k.startsWith('group_label') ? v.trim() : v);
    }
    // What a church calls small groups is worth seeing in the log, so those two keys carry their new values.
    audit(db, req, 'settings.update', Object.keys(req.body || {}).filter((k) => Object.hasOwn(SETTINGS, k)).map((k) => (k.startsWith('group_label') && k in SETTINGS ? `${k}=${String(req.body[k]).trim()}` : k === 'group_types' && Array.isArray(req.body[k]) ? `${k}=${req.body[k].map((t) => String(t).trim()).join('|').slice(0, 300)}` : k)).join(','));
    res.json({ ok: true });
  });

  // ---------------------------------------------------------------- users
  // Campus-limited admins (req.user.campusIds is a list) manage only the accounts in reach (see
  // accountInReach in auth.js) and can't hand out more than they have. The server is the guard;
  // the Settings and person-page dialogs just hide what these rules would refuse.
  const SELF_MSG = 'Ask an admin who covers every campus to change your own access.';
  const OUT_MSG = 'That account is outside your campuses. Ask an admin who covers every campus.';
  const WIDER_MSG = 'That access is for admins who cover every campus. Ask one of them to change it.';
  const loadAccount = (id) => db.prepare('SELECT u.*, p.campus_id person_campus_id FROM users u LEFT JOIN people p ON p.id = u.person_id WHERE u.id = ?').get(id);
  const within = (list, mine) => list.every((c) => mine.includes(Number(c)));
  // campus lists are stored as JSON text or null; compare them as sets
  const sameCampuses = (a, b) => (a == null || b == null ? a == null && b == null : JSON.stringify([...JSON.parse(a)].sort()) === JSON.stringify([...JSON.parse(b)].sort()));

  r.get('/me', (req, res) => {
    if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
    // canCheckin only decides whether the menu shows Kids check-in; the check-in routes enforce it themselves.
    // A planning-group member of a release that hasn't gone out can open the Calendar to add that batch's events.
    const planner = calendarAccess(db, req.user).plannedReleaseIds().length > 0;
    // Two-step sign-in, for the "Use a new phone" choice on My profile (nothing secret).
    const me = { ...req.user, mfa: { required: mfaRequired(req.user), enrolled: isEnrolled(db, req.user.id), method: secondStepMethod(db, req.user.id), available: mfaAvailable() }, canCheckin: canCheckin(db, req.user), canCalendar: canOpenCalendar(db, req.user) || canSeeGoogle(db, req.user) || planner, canSuggestEvent: canSuggest(db, req.user), canPlanEvents: planner };
    res.json(publicDemoOn() ? { ...me, demo: true } : me); // demo: tells the pages to say "Not available in the demo"
  });

  // Personal preferences anyone can change for themselves. `theme` is no longer used by the UI: light/dark
  // is now chosen per device (localStorage 'mb.themeChoice'); the column and this route stay, harmlessly.
  r.patch('/me', requireRole('volunteer'), (req, res) => {
    if (req.body?.theme !== undefined) {
      db.prepare('UPDATE users SET theme = ? WHERE id = ?').run(oneOf(req.body.theme, ['light', 'dark', 'device'], 'light'), req.user.id);
    }
    res.json({ ok: true });
  });

  // A waiting account (req.user.limited) asks the office for help. At most one notice a week per account;
  // nothing is ever linked or confirmed automatically. With no person, admins are asked to link it. With a
  // person (a new self sign-up), staff are asked to confirm them; the sign-up itself already sent the
  // "App sign-up" notice, so userForEmail starts the week then and the first reminder comes a week later.
  r.post('/me/link-request', requireRole('volunteer'), (req, res) => {
    if (!req.user.limited) return res.json({ linked: true, notified: false });
    const u = db.prepare('SELECT link_requested_at FROM users WHERE id = ?').get(req.user.id);
    const recent = u?.link_requested_at && Date.parse(`${u.link_requested_at}Z`) > Date.now() - 7 * 864e5;
    if (recent) return res.json({ linked: false, notified: false });
    db.prepare("UPDATE users SET link_requested_at = datetime('now') WHERE id = ?").run(req.user.id);
    if (req.user.personId) {
      const staff = db.prepare("SELECT id FROM users WHERE active = 1 AND role IN ('staff', 'admin')").all().map((a) => a.id);
      notify(db, staff, {
        kind: 'connect',
        title: `Waiting for confirmation: ${req.user.name}`,
        body: `${req.user.email} signed up in the app and can only see public things. To give them access, set their status to Regular attender or Member in People.`,
        url: '/#/connect?tab=signups',
        // The lock screen gets no name or email: they were typed by the person signing up.
        push_title: 'Someone is waiting for confirmation',
        push_body: 'Open the Hub to confirm a new app sign-up.',
        app_url: `${(process.env.PUBLIC_URL || '').trim().replace(/\/+$/, '')}/#/connect?tab=signups`,
      });
    } else {
      const admins = db.prepare("SELECT id FROM users WHERE active = 1 AND role = 'admin'").all().map((a) => a.id);
      notify(db, admins, {
        kind: 'account',
        title: `Account needs linking: ${req.user.email}`,
        body: 'They signed in, but their account isn’t linked to a person in People. Link it in Settings → Sign-in & accounts.',
        url: '/#/settings/accounts',
        push_title: 'An account needs linking',
        push_body: 'Open the Hub to link it to a person.',
        app_url: `${(process.env.PUBLIC_URL || '').trim().replace(/\/+$/, '')}/#/settings/accounts`,
      });
    }
    audit(db, req, 'user.link_request', req.user.email);
    res.json({ linked: false, notified: true });
  });

  // ---------------------------------------------------------------- "Delete my account" (Apple 5.1.1(v))
  // A request, not an instant delete: an admin reviews it (Settings → Sign-in & accounts), because the person's record
  // in People (family, giving statements the church must keep, serving history) is the church's to handle by hand.
  // Open to a waiting account as well (limitUnlinked's own-account list). It only ever marks the caller's own account.
  // Keys carry the email as well as the id: SQLite hands a deleted account's id to the next new account.
  const deletionLimit = createLimiter();
  const DELETION_ASKS_PER_HOUR = 5;
  const deletionState = (userId) => db.prepare('SELECT deletion_requested_at FROM users WHERE id = ?').get(userId)?.deletion_requested_at ?? null;

  r.get('/me/deletion-request', requireRole('volunteer'), (req, res) => {
    const contact = getSetting(db, 'account_contact', '');
    res.json({ requested_at: deletionState(req.user.id), church_name: churchName(db), contact: typeof contact === 'string' ? contact.trim() : '' });
  });

  r.post('/me/deletion-request', requireRole('volunteer'), (req, res) => {
    if (publicDemoOn()) throw new HttpError(403, NOT_IN_DEMO);
    if (!deletionLimit.hit(`ask:${req.user.id}:${req.user.email}`, DELETION_ASKS_PER_HOUR, 3600e3)) throw new HttpError(429, 'That’s a lot of tries. Please wait a little and try again.');
    // Asking again changes nothing: one request, one notice, one audit line.
    const already = deletionState(req.user.id);
    if (already) return res.json({ requested: true, requested_at: already, already: true });
    db.prepare("UPDATE users SET deletion_requested_at = datetime('now') WHERE id = ? AND deletion_requested_at IS NULL").run(req.user.id);
    // Safety step: other devices are signed out right away (this one stays signed in so the person can read what
    // happens next), and push subscriptions are removed for every device, this one included, so notifications are off
    // everywhere. (If they change their mind, they turn notifications on again in the app.)
    const others = db.prepare('SELECT token FROM sessions WHERE user_id = ? AND token != ?').all(req.user.id, req.sessionHash ?? '');
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND token != ?').run(req.user.id, req.sessionHash ?? '');
    for (const o of others) closeStreams({ token: o.token });
    db.prepare('DELETE FROM push_subscriptions WHERE user_id = ?').run(req.user.id);
    // Generic words everywhere (inbox and lock screen): the list in Settings says who.
    // At most one notice per account a day (asking, withdrawing and asking again is still recorded and audited), and only to
    // admins who could manage that account: admins covering every campus always, a campus-limited admin only in reach.
    const target = loadAccount(req.user.id);
    const admins = deletionLimit.hit(`notice:${req.user.id}:${req.user.email}`, 1, 24 * 3600e3)
      ? db.prepare("SELECT id, campus_ids FROM users WHERE active = 1 AND role = 'admin' AND id != ?").all(req.user.id)
        .filter((a) => accountInReach({ id: a.id, campusIds: a.campus_ids ? JSON.parse(a.campus_ids) : null }, target)).map((a) => a.id)
      : [];
    notify(db, admins, {
      kind: 'account',
      title: 'Someone asked to delete their account',
      body: 'Open Settings → Sign-in & accounts to review the request. Their record in People stays until you decide what to do with it.',
      url: '/#/settings/accounts',
      push_title: 'An account deletion request',
      push_body: 'Open the Hub to review it.',
      app_url: `${(process.env.PUBLIC_URL || '').trim().replace(/\/+$/, '')}/#/settings/accounts`,
    });
    audit(db, req, 'user.deletion_request', req.user.email);
    res.json({ requested: true, requested_at: deletionState(req.user.id), already: false });
  });

  // Changing their mind. Nothing was deleted, so this just clears the request.
  r.delete('/me/deletion-request', requireRole('volunteer'), (req, res) => {
    if (publicDemoOn()) throw new HttpError(403, NOT_IN_DEMO);
    if (!deletionLimit.hit(`ask:${req.user.id}:${req.user.email}`, DELETION_ASKS_PER_HOUR, 3600e3)) throw new HttpError(429, 'That’s a lot of tries. Please wait a little and try again.');
    if (deletionState(req.user.id)) {
      db.prepare('UPDATE users SET deletion_requested_at = NULL WHERE id = ?').run(req.user.id);
      audit(db, req, 'user.deletion_withdraw', req.user.email);
    }
    res.json({ requested: false });
  });

  // Accounts with more than volunteer access, or (?q=) anyone matching a search. Everyone in
  // People gets a volunteer account by signing in, so those don't need listing.
  r.get('/users', requireRole('admin'), (req, res) => {
    const limited = Boolean(req.user.campusIds);
    const reach = (u) => !limited || accountInReach(req.user, u);
    const q = str(req.query.q, 100).toLowerCase();
    const rows = db.prepare(`SELECT u.id, u.email, u.role, u.person_id, u.campus_ids, u.active, u.last_login, u.created_at, u.finance, u.announce, u.attendance, u.app_editor, u.site_editor, u.calendar_editor, u.studies, u.courses, u.life_groups,
        u.password_hash IS NOT NULL has_password, EXISTS (SELECT 1 FROM user_mfa m WHERE m.user_id = u.id AND m.enabled_at IS NOT NULL) mfa_on, u.role_auto, p.first_name, p.last_name, p.campus_id person_campus_id
      FROM users u LEFT JOIN people p ON p.id = u.person_id
      WHERE ${q ? "(lower(u.email) LIKE ? OR lower(p.first_name || ' ' || p.last_name) LIKE ?)" : "(u.role != 'volunteer' OR u.active = 0 OR u.finance = 1 OR u.announce = 1 OR u.attendance = 1 OR u.app_editor = 1 OR u.site_editor = 1 OR u.calendar_editor = 1 OR u.studies = 1 OR u.courses = 1 OR u.life_groups = 1)"}
      ORDER BY u.role = 'volunteer', u.email LIMIT ${limited ? 5000 : 200}`).all(...(q ? [`%${q}%`, `%${q}%`] : []));
    const checkinIds = getSetting(db, 'checkin_user_ids', []);
    const volunteers = db.prepare("SELECT COUNT(*) n FROM users WHERE role = 'volunteer' AND active = 1").get().n;
    const withEmail = db.prepare("SELECT COUNT(*) n FROM people WHERE archived = 0 AND email != ''").get().n;
    // Active accounts not linked to anyone in People: an admin links each one by hand.
    // (A campus-limited admin sees only the accounts they could manage, in all three lists.)
    const unlinked = db.prepare(`SELECT id, email, role, last_login, created_at, link_requested_at, campus_ids, finance, announce, app_editor, site_editor, calendar_editor, studies, courses FROM users
      WHERE person_id IS NULL AND active = 1 ORDER BY link_requested_at IS NULL, link_requested_at DESC, created_at DESC LIMIT ${limited ? 5000 : 200}`).all()
      .filter((u) => reach(u)).slice(0, 200).map(({ campus_ids: _c, finance: _f, announce: _a, app_editor: _e, site_editor: _w, calendar_editor: _ce, studies: _s, courses: _k, ...u }) => {
        // The person with the same email, shown only when this admin could link to them (a hint; an admin always confirms).
        const sg = linkSuggestion(db, u);
        const { campus_id: sgCampus, ...suggestion } = sg || {};
        return { ...u, suggestion: sg && canCampus(req.user, sgCampus) ? suggestion : null };
      });
    // People sharing one email (trimmed, case ignored), to tidy before suggestions work well. A campus-limited
    // admin sees a group only when every person in it is in their reach (checked across the whole group, then the list is trimmed for display).
    const shared = db.prepare(`SELECT lower(trim(email)) e FROM people WHERE archived = 0 AND trim(email) != '' GROUP BY e HAVING COUNT(*) > 1 ORDER BY e LIMIT 300`).all()
      .map(({ e }) => ({ email: e, people: db.prepare(`SELECT p.id, p.first_name, p.last_name, p.campus_id, c.short_name campus_short, c.name campus_name FROM people p LEFT JOIN campuses c ON c.id = p.campus_id
        WHERE p.archived = 0 AND lower(trim(p.email)) = ? ORDER BY p.last_name COLLATE NOCASE, p.first_name COLLATE NOCASE`).all(e) }))
      .filter((g) => g.people.every((p) => canCampus(req.user, p.campus_id))).slice(0, 100)
      .map((g) => ({ email: g.email, people: g.people.slice(0, 20).map((p) => ({ id: p.id, name: `${p.first_name} ${p.last_name}`.trim(), campus: p.campus_id == null ? '' : (p.campus_short || p.campus_name) })) }));
    const duplicates = duplicateAccountLinks(db).map((d) => ({ ...d, accounts: d.accounts.filter((a) => reach(loadAccount(a.id))) })).filter((d) => !limited || d.accounts.length > 1);
    // Accounts that asked to be deleted, oldest first (a campus-limited admin sees only those they could manage).
    const deletionRequests = db.prepare(`SELECT u.id, u.email, u.role, u.person_id, u.campus_ids, u.last_login, u.deletion_requested_at, u.finance, u.announce, u.app_editor, u.site_editor, u.calendar_editor, u.studies, u.courses,
        p.first_name, p.last_name, p.campus_id person_campus_id
      FROM users u LEFT JOIN people p ON p.id = u.person_id WHERE u.deletion_requested_at IS NOT NULL ORDER BY u.deletion_requested_at, u.id LIMIT ${limited ? 5000 : 200}`).all()
      .filter((u) => reach(u)).slice(0, 200)
      .map((u) => ({ id: u.id, email: u.email, role: u.role, person_id: u.person_id, person_name: u.first_name ? `${u.first_name} ${u.last_name}`.trim() : '', last_login: u.last_login, requested_at: u.deletion_requested_at }));
    res.json({
      deletion_requests: deletionRequests,
      users: rows.filter((u) => reach({ ...u, person_campus_id: u.person_campus_id })).slice(0, 200)
        .map(({ person_campus_id: _p, ...u }) => ({ ...u, attendance: Boolean(u.attendance), studies: Boolean(u.studies), courses: Boolean(u.courses), life_groups: Boolean(u.life_groups), has_password: Boolean(u.has_password), mfa_on: Boolean(u.mfa_on), mfa_required: mfaRequired(u), campus_ids: u.campus_ids ? JSON.parse(u.campus_ids) : null, checkin: checkinIds.includes(u.id) })),
      mfa_key: mfaAvailable(), // false: Render has no usable MB_MFA_KEY, so two-step can't be turned on yet
      volunteers, people_with_email: withEmail, unlinked, shared_emails: shared, duplicate_links: duplicates,
    });
  });

  // Campus-limited admins reach only the accounts they could manage anywhere else.
  function checkReach(req, u) {
    if (!req.user.campusIds) return;
    if (u.id === req.user.id) throw new HttpError(403, SELF_MSG);
    if (!accountInReach(req.user, loadAccount(u.id))) throw new HttpError(403, OUT_MSG);
  }
  // Removes the sign-in (and its sessions and devices). The person stays in People. One path for "Delete account" in
  // the account dialog and for approving a "Delete my account" request, so both do exactly the same, and both are audited.
  function removeAccount(req, u, action = 'user.delete') {
    if (publicDemoOn() && isDemoAccount(u.email)) throw new HttpError(403, 'The demo’s own accounts can’t be changed or removed.');
    checkReach(req, u);
    // Its next sign-in would make it an admin again (MB_ADMIN_EMAILS): leave that to an admin who covers every campus.
    if (req.user.campusIds && wouldBeAdmin(db, u.email)) throw new HttpError(403, OUT_MSG);
    if (u.id === req.user.id) throw bad('You can’t delete your own account. Ask another admin.');
    if (u.role === 'admin' && db.prepare("SELECT COUNT(*) n FROM users WHERE role = 'admin' AND active = 1").get().n <= 1) {
      throw bad('This is the only admin. Make someone else an admin first.');
    }
    db.prepare('DELETE FROM push_subscriptions WHERE user_id = ?').run(u.id); // no pushes to a deleted account's devices
    db.prepare('DELETE FROM users WHERE id = ?').run(u.id); // sessions and other sign-in rows go with it
    closeStreams({ userId: u.id });
    revokeCheckin(db, u.id);
    audit(db, req, action, u.email);
    ensureAccountLinkIndex(db); // a duplicate may just have been resolved
  }

  // The rollout switch: require two-step sign-in for admins and people with the Finance switch. Off until an admin turns it on.
  // Admin-only and audited. This route is behind the second step like every other, so an admin who has two-step set up can only
  // change it from a session that has passed it. Turning it off also needs an admin who covers every campus (a limited admin may turn it on).
  r.put('/two-step/rule', requireRole('admin'), (req, res) => {
    if (typeof req.body?.on !== 'boolean') throw bad('Say whether two-step sign-in is required.');
    if (!req.body.on && req.user.campusIds) throw new HttpError(403, ALL_CAMPUSES_MESSAGE);
    if (publicDemoOn()) throw new HttpError(403, NOT_IN_DEMO);
    setSetting(db, RULE_KEY, req.body.on);
    audit(db, req, 'mfa.rule', { on: req.body.on });
    res.json({ ok: true, on: req.body.on, ...requiredWithoutMfa(db) });
  });

  // Two-step reset (lost phone, no backup codes): the person sets it up again on their next request. An admin who covers every
  // campus can reset anyone; a campus-limited admin only accounts they could manage anyway, which never includes an admin or a
  // Finance holder (accountInReach), so they can't reset one. This route is behind the second step like every other, so nobody
  // can reset their own two-step without having passed it. Audited by ids only.
  r.post('/users/:id/mfa-reset', requireRole('admin'), (req, res) => {
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
    if (!u) throw notFound('Account');
    if (publicDemoOn() && isDemoAccount(u.email)) throw new HttpError(403, 'The demo’s own accounts can’t be changed or removed.');
    if (u.id === req.user.id) throw new HttpError(403, 'You can’t reset your own two-step sign-in here. Open your menu and choose “Use a new phone”, or ask another admin.');
    checkReach(req, u);
    if (!db.prepare('SELECT 1 FROM user_mfa WHERE user_id = ?').get(u.id)) throw new HttpError(409, 'That account hasn’t set up two-step sign-in, so there’s nothing to reset.');
    clearMfa(db, u.id);
    closeStreams({ userId: u.id }); // its open chat streams stop; the next request goes to setup
    audit(db, req, 'mfa.reset', { id: u.id });
    sendMfaNotice(db, u.id, 'reset');
    res.json({ ok: true });
  });

  r.delete('/users/:id', requireRole('admin'), (req, res) => {
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
    if (!u) throw notFound('Account');
    removeAccount(req, u);
    res.json({ ok: true });
  });

  // A "Delete my account" request, decided by an admin: delete the account (as above; the person's record in People
  // is left alone, to archive or edit by hand) or cancel the request.
  // Order matters: an admin outside this account's campus gets 403 whether or not it asked, so a 409 can't reveal it.
  const requestedAccount = (req) => {
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
    if (!u) throw notFound('Account');
    if (publicDemoOn() && isDemoAccount(u.email)) throw new HttpError(403, 'The demo’s own accounts can’t be changed or removed.');
    checkReach(req, u);
    if (!u.deletion_requested_at) throw new HttpError(409, 'That account hasn’t asked to be deleted, or the request was already dealt with.');
    return u;
  };
  r.post('/users/:id/deletion-request/approve', requireRole('admin'), (req, res) => {
    removeAccount(req, requestedAccount(req), 'user.deletion_approve');
    res.json({ ok: true });
  });
  r.post('/users/:id/deletion-request/cancel', requireRole('admin'), (req, res) => {
    const u = requestedAccount(req);
    db.prepare('UPDATE users SET deletion_requested_at = NULL WHERE id = ?').run(u.id);
    audit(db, req, 'user.deletion_cancel', u.email);
    res.json({ ok: true });
  });

  // The Attendance switch lets a volunteer-level account take attendance at its campuses. On a church with
  // more than one campus the account must have a campus list (no list would mean every campus), and a
  // campus-limited admin may only use campuses of their own. `list` is the stored JSON text or null.
  // Course managers (users.courses) work at the account's campuses, so a campus-limited admin may grant it only
  // to an account whose campus list sits wholly inside their own (no list would mean every campus, and
  // church-wide courses). An unrestricted admin may leave it on all campuses, as for staff.
  function checkCourseCampuses(req, list) {
    if (!req.user.campusIds) return;
    if (list == null || !within(JSON.parse(list), req.user.campusIds)) throw new HttpError(403, WIDER_MSG);
  }
  // The small groups team switch follows the same rule (it reaches only the account's campuses).
  function checkAttendanceCampuses(req, list, what = 'takes attendance at') {
    if (db.prepare('SELECT COUNT(*) n FROM campuses').get().n <= 1) return;
    if (list == null) throw bad(`Choose which campuses this person ${what}.`);
    if (req.user.campusIds && !within(JSON.parse(list), req.user.campusIds)) throw new HttpError(403, WIDER_MSG);
  }

  // The person an admin chose to link an account to: must exist, not be archived, and not already
  // have another account (one person, one sign-in). null unlinks. Every write that sets a user's
  // person goes through this (or the merge check in people.js), so the rule holds on every path.
  function linkablePerson(value, userId, req) {
    const pid = int(value);
    if (pid == null) return null;
    const p = db.prepare('SELECT campus_id FROM people WHERE id = ? AND archived = 0').get(pid);
    if (!p) throw notFound('Person');
    if (!canCampus(req.user, p.campus_id)) throw forbidden(); // a campus-limited admin links only their campuses' people
    if (db.prepare('SELECT 1 FROM users WHERE person_id = ? AND id != ?').get(pid, userId ?? 0)) throw new HttpError(409, 'That person already has an account. Unlink it there first.');
    return pid;
  }

  // Kids' check-in access for a leader account (staff and admins always have it). Kept as a
  // setting until the child-safety plan's check-in access flag replaces it.
  function setCheckin(userId, on) {
    const ids = new Set(getSetting(db, 'checkin_user_ids', []));
    if (on) ids.add(userId); else ids.delete(userId);
    setSetting(db, 'checkin_user_ids', [...ids]);
  }

  r.post('/users', requireRole('admin'), (req, res) => {
    const b = req.body || {};
    const email = required(b.email, 'Email').toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw bad('That email doesn’t look right.');
    if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) throw bad('There is already an account for that email.');
    // Only the person the admin chose, checked like any link. Never guessed from the email.
    const role = oneOf(b.role, ROLES, 'volunteer');
    let campusIds = b.campus_ids;
    if (req.user.campusIds) {
      // A campus-limited admin can't make an admin or grant church-wide flags, and the new account
      // stays inside their campuses (it defaults to all of theirs).
      if (role === 'admin' || b.finance || b.announce || b.app_editor || b.site_editor || b.calendar_editor || b.studies) throw new HttpError(403, WIDER_MSG);
      if (campusIds === undefined) campusIds = [...req.user.campusIds];
      else {
        const l = campusList(campusIds);
        if (l === null || !within(JSON.parse(l), req.user.campusIds)) throw new HttpError(403, WIDER_MSG);
      }
    }
    const person = b.person_id != null && b.person_id !== '' ? linkablePerson(b.person_id, null, req) : null;
    if (b.attendance) checkAttendanceCampuses(req, campusList(campusIds));
    if (b.life_groups) checkAttendanceCampuses(req, campusList(campusIds), 'runs groups at');
    if (b.courses) checkCourseCampuses(req, campusList(campusIds));
    const info = db.prepare("INSERT INTO users (email, role, person_id, campus_ids, finance, announce, attendance, app_editor, site_editor, calendar_editor, studies, courses, life_groups, theme) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'device')")
      .run(email, role, person, campusList(campusIds), b.finance ? 1 : 0, b.announce ? 1 : 0, b.attendance ? 1 : 0, b.app_editor ? 1 : 0, b.site_editor ? 1 : 0, b.calendar_editor ? 1 : 0, b.studies ? 1 : 0, b.courses ? 1 : 0, b.life_groups ? 1 : 0);
    if (b.courses) audit(db, req, 'user.courses', { user_id: Number(info.lastInsertRowid), granted: true });
    if (b.site_editor) audit(db, req, 'user.site_editor', { user_id: Number(info.lastInsertRowid), granted: true });
    if (b.calendar_editor) audit(db, req, 'user.calendar_editor', { user_id: Number(info.lastInsertRowid), granted: true });
    if (b.life_groups) audit(db, req, 'user.life_groups', { user_id: Number(info.lastInsertRowid), granted: true });
    audit(db, req, 'user.create', `${email} as ${b.role}${b.checkin ? ' + check-in' : ''}${b.attendance ? ' + attendance' : ''}${b.app_editor ? ' + edit the app' : ''}${b.site_editor ? ' + edit the website' : ''}${b.calendar_editor ? ' + calendar editor' : ''}${b.studies ? ' + Bible studies' : ''}${b.courses ? ' + course manager' : ''}${b.life_groups ? ' + small groups team' : ''}`);
    if (person) {
      audit(db, req, 'user.link', { user_id: Number(info.lastInsertRowid), person_id: person });
      // The dialogs always send a role; Volunteer (the default) isn't a hand choice of more access.
      if (b.role === undefined || b.role === 'volunteer') syncLeaderAccessFor(db, person, req); // a team leader gets leader access, as always
    }
    // Kids' check-in against the final access (after the team-leader rule); volunteers never have it.
    if (b.checkin && db.prepare('SELECT role FROM users WHERE id = ?').get(Number(info.lastInsertRowid)).role !== 'volunteer') setCheckin(Number(info.lastInsertRowid), true);
    res.status(201).json({ id: Number(info.lastInsertRowid) });
  });

  // The rules for a campus-limited admin editing an account. Fields the dialog re-sends unchanged are
  // dropped (so they never error and never write); anything that would change is checked.
  function dropUnchanged(b, changed, keepCampus) {
    for (const k of ['finance', 'announce', 'attendance', 'app_editor', 'site_editor', 'calendar_editor', 'studies', 'courses', 'life_groups', 'active', 'checkin', 'person_id']) if (!changed[k]) delete b[k];
    if (!changed.campus_ids && !keepCampus) delete b.campus_ids;
  }
  function scopePatch(req, u, b) {
    const C = req.user.campusIds;
    const wantCampus = b.campus_ids !== undefined ? campusList(b.campus_ids) : undefined;
    const changed = {
      campus_ids: wantCampus !== undefined && !sameCampuses(wantCampus, u.campus_ids),
      finance: b.finance !== undefined && Boolean(b.finance) !== Boolean(u.finance),
      announce: b.announce !== undefined && Boolean(b.announce) !== Boolean(u.announce),
      app_editor: b.app_editor !== undefined && Boolean(b.app_editor) !== Boolean(u.app_editor),
      site_editor: b.site_editor !== undefined && Boolean(b.site_editor) !== Boolean(u.site_editor),
      calendar_editor: b.calendar_editor !== undefined && Boolean(b.calendar_editor) !== Boolean(u.calendar_editor),
      studies: b.studies !== undefined && Boolean(b.studies) !== Boolean(u.studies),
      life_groups: b.life_groups !== undefined && Boolean(b.life_groups) !== Boolean(u.life_groups), // allowed inside their campuses; checked in PATCH
      attendance: b.attendance !== undefined && Boolean(b.attendance) !== Boolean(u.attendance), // allowed inside their campuses; checked in PATCH
      courses: b.courses !== undefined && Boolean(b.courses) !== Boolean(u.courses), // likewise
      active: b.active !== undefined && Boolean(b.active) !== Boolean(u.active),
      checkin: b.checkin !== undefined && Boolean(b.checkin) !== getSetting(db, 'checkin_user_ids', []).includes(u.id),
      person_id: b.person_id !== undefined && int(b.person_id) !== u.person_id,
    };
    if (b.role !== undefined) changed.role = true; // an unchanged role was already dropped
    if (u.id === req.user.id) {
      if (Object.values(changed).some(Boolean)) throw new HttpError(403, SELF_MSG);
    } else {
      if (!accountInReach(req.user, loadAccount(u.id))) throw new HttpError(403, OUT_MSG);
      if (b.role === 'admin' || changed.finance || changed.announce || changed.app_editor || changed.site_editor || changed.calendar_editor || changed.studies) throw new HttpError(403, WIDER_MSG);
      if (changed.campus_ids && (wantCampus === null || !within(JSON.parse(wantCampus), C))) throw new HttpError(403, WIDER_MSG);
      if (['leader', 'staff'].includes(b.role ?? u.role)) {
        const ids = changed.campus_ids ? JSON.parse(wantCampus) : u.campus_ids ? JSON.parse(u.campus_ids) : null;
        if (ids == null) { b.campus_ids = [...C]; return dropUnchanged(b, changed, true); } // no list means every campus: give them the admin's own
        if (!within(ids, C)) throw new HttpError(403, WIDER_MSG);
      }
    }
    dropUnchanged(b, changed, false);
  }

  r.patch('/users/:id', requireRole('admin'), (req, res) => {
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
    if (!u) throw notFound('Account');
    if (publicDemoOn() && isDemoAccount(u.email)) throw new HttpError(403, 'The demo’s own accounts can’t be changed or removed.');
    const b = { ...req.body };
    if (b.role !== undefined) b.role = oneOf(b.role, ROLES, u.role);
    // The account dialog always sends the current role: an unchanged role isn't a hand change, so
    // automatic (team-leader) access stays automatic and can still be taken back on unlink.
    if (b.role !== undefined && b.role === u.role) delete b.role;
    if (req.user.campusIds) scopePatch(req, u, b);
    if (b.campus_ids !== undefined) b.campus_ids = campusList(b.campus_ids);
    // Only a changed person is checked, so an account that already shares a person (see docs/account-links.md)
    // can still be edited, and unlinked.
    if (b.person_id !== undefined) b.person_id = int(b.person_id) === u.person_id ? u.person_id : linkablePerson(b.person_id, u.id, req);
    // Never let the last admin lock everyone out.
    if (u.role === 'admin' && ((b.role && b.role !== 'admin') || b.active === false || b.active === 0)) {
      const admins = db.prepare("SELECT COUNT(*) n FROM users WHERE role = 'admin' AND active = 1").get().n;
      if (admins <= 1) throw bad('This is the only admin. Make someone else an admin first.');
    }
    // Finance (who gave what) is its own permission, separate from staff/admin.
    if (b.finance !== undefined) b.finance = Boolean(b.finance);
    if (b.announce !== undefined) b.announce = Boolean(b.announce);
    if (b.attendance !== undefined) b.attendance = Boolean(b.attendance);
    if (b.app_editor !== undefined) b.app_editor = Boolean(b.app_editor);
    if (b.site_editor !== undefined) b.site_editor = Boolean(b.site_editor);
    if (b.calendar_editor !== undefined) b.calendar_editor = Boolean(b.calendar_editor);
    if (b.studies !== undefined) b.studies = Boolean(b.studies);
    if (b.courses !== undefined) b.courses = Boolean(b.courses);
    if (b.life_groups !== undefined) b.life_groups = Boolean(b.life_groups);
    // Attendance needs a campus list (more than one campus); checked against the list the account will have.
    const willAttend = b.attendance !== undefined ? b.attendance : Boolean(u.attendance);
    if (willAttend && (b.attendance === true && !u.attendance || b.campus_ids !== undefined)) checkAttendanceCampuses(req, b.campus_ids !== undefined ? b.campus_ids : u.campus_ids);
    // Course managers: granting (or moving the campuses of an account that has it) is checked against the list the account will have.
    const willCourses = b.courses !== undefined ? b.courses : Boolean(u.courses);
    if (willCourses && ((b.courses === true && !u.courses) || b.campus_ids !== undefined)) checkCourseCampuses(req, b.campus_ids !== undefined ? b.campus_ids : u.campus_ids);
    // Same for the small groups team switch: it reaches only the campuses on the account.
    const willRunGroups = b.life_groups !== undefined ? b.life_groups : Boolean(u.life_groups);
    if (willRunGroups && (b.life_groups === true && !u.life_groups || b.campus_ids !== undefined)) checkAttendanceCampuses(req, b.campus_ids !== undefined ? b.campus_ids : u.campus_ids, 'runs groups at');
    updateFields(db, 'users', u.id, b, ['role', 'campus_ids', 'person_id', 'active', 'finance', 'announce', 'attendance', 'app_editor', 'site_editor', 'calendar_editor', 'studies', 'courses', 'life_groups']);
    if (b.person_id !== undefined && b.person_id !== u.person_id) {
      audit(db, req, b.person_id == null ? 'user.unlink' : 'user.link', { user_id: u.id, person_id: b.person_id, from_person_id: u.person_id });
    }
    // Access chosen by hand is never changed automatically by team leadership.
    if (b.role !== undefined) db.prepare('UPDATE users SET role_auto = 0 WHERE id = ?').run(u.id);
    // Linking (an admin's choice): a team leader gets leader access, the usual team-leader rule.
    // Unlinking: leader access that came only from leading a team goes with it.
    if (b.role === undefined && b.person_id !== undefined && b.person_id !== u.person_id) {
      if (b.person_id != null) syncLeaderAccessFor(db, b.person_id, req);
      else if (u.role_auto && u.role === 'leader') {
        db.prepare("UPDATE users SET role = 'volunteer', role_auto = 0 WHERE id = ?").run(u.id);
        revokeCheckin(db, u.id);
        audit(db, req, 'user.leader_auto', { user_id: u.id, person_id: u.person_id, granted: false });
      }
    }
    // Kids' check-in last, against the final access (the team-leader rule above may have changed it):
    // volunteers never keep it.
    if (b.checkin !== undefined) setCheckin(u.id, Boolean(b.checkin));
    if (db.prepare('SELECT role FROM users WHERE id = ?').get(u.id).role === 'volunteer') revokeCheckin(db, u.id);
    // A link moved off a person can resolve a duplicate, so try the one-account rule again.
    if (b.person_id !== undefined && b.person_id !== u.person_id && u.person_id != null) ensureAccountLinkIndex(db);
    if (b.active === false || b.active === 0) {
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
      db.prepare('DELETE FROM push_subscriptions WHERE user_id = ?').run(u.id); // a deactivated account's devices stop getting pushes
    }
    // Open live pages end now; they reconnect with the new access, or fail if signed out.
    if (['role', 'campus_ids', 'person_id', 'active'].some((k) => b[k] !== undefined)) closeStreams({ userId: u.id });
    // Granting or taking back the Bible studies coordinator switch gets its own line, easy to find.
    if (b.studies !== undefined && Boolean(b.studies) !== Boolean(u.studies)) audit(db, req, 'user.studies', { user_id: u.id, granted: b.studies });
    // Edit the website: its own line for every real change (a re-sent, unchanged value writes nothing).
    if (b.site_editor !== undefined && Boolean(b.site_editor) !== Boolean(u.site_editor)) audit(db, req, 'user.site_editor', { user_id: u.id, granted: b.site_editor });
    // Calendar editor: its own line for every real grant or removal (a re-sent, unchanged value writes nothing).
    if (b.calendar_editor !== undefined && Boolean(b.calendar_editor) !== Boolean(u.calendar_editor)) audit(db, req, 'user.calendar_editor', { user_id: u.id, granted: b.calendar_editor });
    // Likewise the small groups team switch: every grant and removal has its own line.
    if (b.life_groups !== undefined && Boolean(b.life_groups) !== Boolean(u.life_groups)) audit(db, req, 'user.life_groups', { user_id: u.id, granted: b.life_groups });
    if (b.courses !== undefined && Boolean(b.courses) !== Boolean(u.courses)) audit(db, req, 'user.courses', { user_id: u.id, granted: b.courses });
    // Course managers: taking the switch back also takes back what it let them make or look after. Their per-course manager
    // rows go (so a course they created is no longer theirs to see), and if their campuses narrow while the switch stays on,
    // only the courses now outside their reach go. Staff and admins keep their own access by role, so their rows stay.
    const nowRow = db.prepare('SELECT role, courses, campus_ids FROM users WHERE id = ?').get(u.id);
    if (rank(nowRow.role) < rank('staff')) {
      let gone = [];
      let via = '';
      if (u.courses && !nowRow.courses) {
        via = 'switch_off';
        gone = db.prepare('SELECT class_id FROM class_managers WHERE user_id = ?').all(u.id).map((m) => m.class_id);
      } else if (nowRow.courses && b.campus_ids !== undefined) {
        via = 'campus_change';
        const list = nowRow.campus_ids ? JSON.parse(nowRow.campus_ids) : null; // null = every campus: nothing falls outside
        gone = list ? db.prepare('SELECT m.class_id, c.campus_id FROM class_managers m JOIN classes c ON c.id = m.class_id WHERE m.user_id = ?').all(u.id)
          .filter((m) => m.campus_id == null || !list.includes(Number(m.campus_id))).map((m) => m.class_id) : [];
      }
      for (const classId of gone) {
        db.prepare('DELETE FROM class_managers WHERE class_id = ? AND user_id = ?').run(classId, u.id);
        audit(db, req, 'class.manager.remove', { class: classId, user: u.id, via });
      }
    }
    audit(db, req, 'user.update', { id: u.id, ...req.body });
    res.json({ ok: true });
  });

  return r;
}

function campusList(v) {
  if (v == null || v === 'all') return null;
  if (!Array.isArray(v)) throw bad('campus_ids must be a list or "all".');
  // "All campuses" is the string 'all', never a list. A list is the exact campuses; an empty one would
  // save an account that can reach none, which is never what the dialog shows, so it's refused.
  const ids = [...new Set(v.map((x) => int(x, 'Campus')))];
  if (!ids.length || ids.includes(null)) throw bad('Choose All campuses, or at least one campus.');
  return JSON.stringify(ids);
}

function validTz(tz) {
  tz = str(tz) || 'America/Chicago';
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return tz;
  } catch {
    throw bad('Unknown time zone.');
  }
}

function color(c) {
  return /^#[0-9a-f]{6}$/i.test(c || '') ? c : '#2f7d4f';
}
