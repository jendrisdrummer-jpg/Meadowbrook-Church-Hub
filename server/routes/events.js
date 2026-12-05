// Events: what's coming up (revivals, youth nights, potlucks…) on the app's calendar, made in the
// hub. An event can take sign-ups: how many are coming, a few questions, an optional cap, and a
// price per person paid by card through Stripe. Guests can sign up without an account; a private
// key on each sign-up lets them see (and, for free events, cancel) their own.
import { Router } from 'express';
import { createLimiter, ipAllowed } from '../ratelimit.js';
import crypto from 'node:crypto';
import { canCampus, campusFilter, siteOrigin, rank } from '../auth.js';
import { getSetting, tx } from '../db.js';
import { HttpError, bad, notFound, forbidden, int, str, audit, localNow } from '../http.js';
import { calendarAccess, isCalendarEditor, requireCalendarEditor } from '../calendar-access.js';
import { EVENT, hubRows, expandRows, prepare, insertEvent, updateEvent, deleteEvent } from '../calendar-events.js';
import { parseDay, dayText } from '../recur.js';
import { stripe, stripeConfigured, publishableKey } from '../stripe.js';
import { sendMail, canSendMail } from '../mail.js';
import { notify } from '../notify.js';
import { toCsv } from '../csv.js';
import { cleanAnswers, answerOf } from '../questions.js';

const money = (c) => `$${(c / 100).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;
const HOLD_MIN = 35; // a spot is held this long while someone pays (Stripe's checkout lasts 30)
const emailOk = (e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e);

// "Saturday, October 19 · 6:00 PM", for emails.
function when(e) {
  const d = new Date(`${e.starts_at}:00`);
  const day = d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  return e.all_day ? day : `${day} · ${d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`;
}

export default function eventRoutes(db) {
  // Public sign-ups are limited per address (IPv6 per /64 and /48); one limiter per app.
  const limits = createLimiter();
  const r = Router();
  const tz = () => db.prepare('SELECT timezone FROM campuses ORDER BY sort, id LIMIT 1').get()?.timezone || 'UTC';
  const nowLocal = () => { const n = localNow(tz()); return `${n.date}T${n.time}`; };

  const parse = (e) => ({ ...e, all_day: Boolean(e.all_day), published: Boolean(e.published), signup: Boolean(e.signup), questions: JSON.parse(e.questions || '[]') });
  // Staff, and anyone with the Calendar editor switch, may see an event's sign-up list.
  const staffOrEditor = (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
    if (rank(req.user.role) < rank('staff') && !isCalendarEditor(req.user)) return res.status(403).json({ error: 'You don’t have access to that.' });
    next();
  };

  // People counted against the cap: confirmed, plus anyone still paying.
  const taken = (eventId) => db.prepare(`SELECT COALESCE(SUM(count), 0) n FROM event_signups WHERE event_id = ?
    AND (status = 'confirmed' OR (status = 'pending' AND created_at > datetime('now', '-${HOLD_MIN} minutes')))`).get(eventId).n;

  // What a visitor may know about sign-ups right now.
  function signupState(e) {
    if (!e.signup) return { open: false };
    const used = taken(e.id);
    const left = e.capacity ? Math.max(0, e.capacity - used) : null;
    const closes = e.signup_closes || e.starts_at;
    const closed = e.status === 'cancelled' ? 'This event has been cancelled.' : closes <= nowLocal() ? 'Sign-ups have closed.' : left === 0 ? 'This event is full.' : '';
    return { open: !closed, closed, spots_left: left, taken: used, closes };
  }

  // What the app and guests may see of an event: it must be live (or cancelled, shown as such) and pass the one calendar
  // access check (released, on a calendar this viewer sees, not private to them). Anything else is the same 404 as a missing one.
  const visible = (req, e) => {
    if (!e || e.archived || !['live', 'cancelled'].includes(e.status)) return false;
    const access = calendarAccess(db, req.user);
    return access.eventVisible(e) && access.presentation(e) === 'full';
  };
  const forPublic = (req, e) => {
    const { created_by: _c, archived: _a, notes: _n, suggested_by: _s, review_note: _r, import_uid: _i, source: _so, copy_rule: _cr, easter_offset: _eo, seq: _q, series_of: _so2, also_calendar_ids: _ac, ...rest } = parse(e);
    const mine = req.user ? db.prepare("SELECT id, key, count, status, amount_cents FROM event_signups WHERE event_id = ? AND user_id = ? AND status IN ('confirmed', 'pending') ORDER BY id DESC LIMIT 1").get(e.id, req.user.id) : null;
    return { ...rest, cancelled: e.status === 'cancelled', repeats: Boolean(e.rrule), sign_ups: signupState(e), mine: mine || null };
  };

  // ---------------------------------------------------------------- the app's calendar
  // ?from=YYYY-MM-DD&to=YYYY-MM-DD, or upcoming (from today). ?limit for the home screen. A repeating event comes once per date.
  r.get('/events', (req, res) => {
    const from = /^\d{4}-\d{2}-\d{2}$/.test(req.query.from) ? req.query.from : localNow(tz()).date;
    const to = /^\d{4}-\d{2}-\d{2}$/.test(req.query.to) ? req.query.to : '9999-12-31';
    const limit = Math.min(int(req.query.limit) || 200, 200);
    const access = calendarAccess(db, req.user);
    const rows = access.filterEvents(hubRows(db, to, from, "'live', 'cancelled'")).filter((e) => access.presentation(e) === 'full');
    // Single events as they are; repeating ones are worked out inside a window of about a year.
    const winTo = to > dayText(parseDay(from) + 400) ? dayText(parseDay(from) + 400) : to;
    const out = rows.filter((e) => !e.rrule).map((e) => ({ ...forPublic(req, e), on_date: e.starts_at.slice(0, 10) }));
    for (const { e, o } of expandRows(db, rows.filter((x) => x.rrule), from, winTo)) {
      const allDay = Boolean(e.all_day);
      out.push({ ...forPublic(req, e), starts_at: allDay ? `${o.starts_at.slice(0, 10)}T00:00` : o.starts_at, ends_at: allDay ? `${o.end_date}T23:59` : o.ends_at === o.starts_at && !e.ends_at ? null : o.ends_at, on_date: o.on_date, cancelled: o.cancelled });
    }
    out.sort((a, b) => a.starts_at.localeCompare(b.starts_at) || a.id - b.id);
    res.json(out.slice(0, limit));
  });

  r.get('/events/:id', (req, res) => {
    const e = db.prepare(`${EVENT} WHERE e.id = ?`).get(int(req.params.id));
    if (!visible(req, e)) throw notFound('Event');
    res.json({ ...forPublic(req, e), publishable_key: stripeConfigured() ? publishableKey() : '' });
  });

  // Body: { name, email, phone, count, answers: { [question id]: value } }
  r.post('/events/:id/signups', async (req, res) => {
    if (!ipAllowed(limits, 'signup', req.ip, 20, 10 * 60e3, { wide: 16 })) throw new HttpError(429, 'Too many tries. Please wait a few minutes.');
    const e = db.prepare(`${EVENT} WHERE e.id = ?`).get(int(req.params.id));
    if (!visible(req, e)) throw notFound('Event');
    if (calendarAccess(db, req.user).unreleased(e)) throw bad('Sign-ups open once this event has been released.'); // planners can see it early, but it isn't open yet
    const ev = parse(e);
    const b = req.body || {};
    const p = req.user?.personId ? db.prepare('SELECT id, first_name, last_name, nickname, email, phone FROM people WHERE id = ?').get(req.user.personId) : null;
    const who = {
      name: str(b.name, 120) || (p ? `${p.nickname || p.first_name} ${p.last_name}`.trim() : req.user?.name || ''),
      email: (str(b.email, 200) || p?.email || req.user?.email || '').toLowerCase(),
      phone: str(b.phone, 40) || p?.phone || '',
    };
    if (!who.name) throw bad('Please enter your name.');
    if (!emailOk(who.email)) throw bad('Please enter your email, so we can confirm your spot.');
    const count = int(b.count, 'How many') ?? 1;
    if (count < 1 || count > ev.max_per) throw bad(`Sign up between 1 and ${ev.max_per} people at a time.`);
    const answers = cleanAnswers(ev.questions, b.answers || {});
    const amount = ev.price_cents * count;
    if (amount && !stripeConfigured()) throw new HttpError(503, 'Online payments aren’t set up yet. Please contact the church office.');

    // Check the cap and save in one go, so two people can't take the last spot.
    const signup = tx(db, () => {
      const st = signupState(e);
      if (!st.open) throw bad(st.closed || 'Sign-ups aren’t open for this event.');
      if (st.spots_left !== null && count > st.spots_left) throw bad(`Only ${st.spots_left} spot${st.spots_left === 1 ? '' : 's'} left.`);
      const key = crypto.randomBytes(12).toString('hex');
      const id = db.prepare(`INSERT INTO event_signups (event_id, key, person_id, user_id, name, email, phone, count, answers, status, amount_cents)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(e.id, key, p?.id ?? null, req.user?.id ?? null, who.name, who.email, who.phone, count,
        JSON.stringify(answers), amount ? 'pending' : 'confirmed', amount).lastInsertRowid;
      return db.prepare('SELECT * FROM event_signups WHERE id = ?').get(id);
    });

    if (!amount) {
      await confirmed(signup);
      return res.status(201).json({ id: signup.id, key: signup.key, status: 'confirmed' });
    }
    const origin = siteOrigin(req);
    try {
      const session = await stripe('POST', '/checkout/sessions', {
        ui_mode: 'embedded',
        mode: 'payment',
        return_url: `${origin}/app/event-done?event=${e.id}&signup=${signup.id}&key=${signup.key}`,
        redirect_on_completion: 'if_required',
        payment_method_types: ['card'],
        customer_email: who.email,
        expires_at: Math.floor(Date.now() / 1000) + 30 * 60,
        line_items: [{ quantity: count, price_data: { currency: 'usd', unit_amount: ev.price_cents, product_data: { name: ev.title, description: when(ev) } } }],
        metadata: { kind: 'event', event_id: e.id, signup_id: signup.id },
        payment_intent_data: { metadata: { kind: 'event', event_id: e.id, signup_id: signup.id }, description: `${ev.title} (${count} × ${money(ev.price_cents)})` },
      });
      db.prepare('UPDATE event_signups SET stripe_session = ? WHERE id = ?').run(session.id, signup.id);
      res.status(201).json({ id: signup.id, key: signup.key, status: 'pending', client_secret: session.client_secret });
    } catch (err) {
      db.prepare("UPDATE event_signups SET status = 'canceled', canceled_at = datetime('now') WHERE id = ?").run(signup.id);
      throw new HttpError(502, err.message);
    }
  });

  // A sign-up's own page (the key comes back from signing up, and in the confirmation email).
  const own = (req) => {
    const s = db.prepare('SELECT * FROM event_signups WHERE id = ?').get(int(req.params.id));
    const ok = s && ((req.user && s.user_id === req.user.id) || (typeof req.query.key === 'string' && req.query.key.length === s.key.length && crypto.timingSafeEqual(Buffer.from(req.query.key), Buffer.from(s.key))));
    if (!ok) throw notFound('Sign-up');
    return s;
  };
  r.get('/event-signups/:id', async (req, res) => {
    let s = own(req);
    // Paid, but the webhook hasn't arrived yet: ask Stripe directly.
    if (s.status === 'pending' && s.stripe_session && stripeConfigured()) {
      const session = await stripe('GET', `/checkout/sessions/${s.stripe_session}`).catch(() => null);
      if (session?.payment_status === 'paid') s = await paid(s.id, session.payment_intent) || s;
    }
    const e = parse(db.prepare(`${EVENT} WHERE e.id = ?`).get(s.event_id));
    res.json({ id: s.id, status: s.status, count: s.count, amount_cents: s.amount_cents, name: s.name, email: s.email, event: { id: e.id, title: e.title, starts_at: e.starts_at, all_day: e.all_day, location: e.location, price_cents: e.price_cents } });
  });
  // Free sign-ups can be canceled by the person; paid ones go through the church (for a refund).
  r.post('/event-signups/:id/cancel', (req, res) => {
    const s = own(req);
    if (s.amount_cents && s.status === 'confirmed') throw bad('For a refund, please contact the church office.');
    db.prepare("UPDATE event_signups SET status = 'canceled', canceled_at = datetime('now') WHERE id = ? AND status IN ('confirmed', 'pending')").run(s.id);
    res.json({ ok: true });
  });

  async function confirmed(s) {
    const e = parse(db.prepare(`${EVENT} WHERE e.id = ?`).get(s.event_id));
    const church = getSetting(db, 'church_name', 'Church');
    if (e.created_by) {
      notify(db, [e.created_by], { kind: 'event', title: `${s.name} signed up for ${e.title}`, body: `${s.count} ${s.count === 1 ? 'person' : 'people'}${s.amount_cents ? ` · paid ${money(s.amount_cents)}` : ''}`, url: `/#/events/${e.id}/signups`, push_title: 'New event sign-up', push_body: `Someone signed up for ${e.title}.` }); // lock screens get no guest name; the inbox keeps it
    }
    if (!s.email || !canSendMail()) return;
    const hub = (process.env.PUBLIC_URL || '').trim().replace(/\/+$/, '');
    const link = hub ? `${hub}/app/#/events/${e.id}?signup=${s.id}&key=${s.key}` : '';
    const text = [`You're signed up for ${e.title}!`, `${when(e)}${e.location ? `\n${e.location}` : ''}${e.address ? `\n${e.address}` : ''}`,
      `${s.count} ${s.count === 1 ? 'person' : 'people'}${s.amount_cents ? ` · ${money(s.amount_cents)} paid` : ''}`,
      link ? `See or change your sign-up: ${link}` : '', `See you there,\n${church}`].filter(Boolean).join('\n\n');
    const esc = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    await sendMail({ to: s.email, subject: `You're signed up: ${e.title}`, text, html: text.split('\n\n').map((pp) => `<p>${esc(pp).replace(/\n/g, '<br>')}</p>`).join('') })
      .catch((err) => console.error('Event confirmation failed:', err.message));
  }

  // Payment went through (from the webhook, or checked when the person comes back).
  async function paid(signupId, pi) {
    const s = db.prepare('SELECT * FROM event_signups WHERE id = ?').get(signupId);
    if (!s || s.status === 'confirmed' || s.status === 'refunded') return s;
    db.prepare("UPDATE event_signups SET status = 'confirmed', stripe_pi = COALESCE(?, stripe_pi), canceled_at = NULL WHERE id = ?").run(pi || null, s.id);
    const now = db.prepare('SELECT * FROM event_signups WHERE id = ?').get(s.id);
    await confirmed(now);
    return now;
  }
  hooks.paid = paid;
  hooks.refunded = (pi) => db.prepare("UPDATE event_signups SET status = 'refunded', canceled_at = COALESCE(canceled_at, datetime('now')) WHERE stripe_pi = ?").run(pi);

  // ---------------------------------------------------------------- the hub
  // An event this account may open here: its campus is theirs, and it passes the same access check as everything else (an
  // unreleased event is a plain 404 for anyone who doesn't plan its batch).
  // Notes are for the people who can edit an event (F14); staff who only look never get them.
  const forStaff = (access, e) => { const { also_calendar_ids: _a, ...rest } = parse(e); const can = access.canEdit(e); if (!can) rest.notes = ''; return { ...rest, can_edit: can }; };
  const getEvent = (req, id) => {
    const e = db.prepare(`${EVENT} WHERE e.id = ?`).get(int(id));
    if (!e || e.archived) throw notFound('Event');
    const access = calendarAccess(db, req.user);
    if (!access.eventVisible(e) || access.presentation(e) !== 'full') throw notFound('Event'); // a Busy event shows no details anywhere, sign-ups included
    if (!canCampus(req.user, e.campus_id)) throw forbidden();
    return e;
  };

  r.get('/admin/events', staffOrEditor, (req, res) => {
    const past = req.query.scope === 'past';
    const access = calendarAccess(db, req.user);
    const cf = campusFilter(req.user, 'e.campus_id');
    const today = localNow(tz()).date;
    const rows = access.filterEvents(db.prepare(`${EVENT} WHERE e.archived = 0 AND e.status IN ('live', 'cancelled', 'draft') AND (${cf.sql} OR e.campus_id IS NULL)
      AND substr(COALESCE(e.ends_at, e.starts_at), 1, 10) ${past ? '<' : '>='} ? ORDER BY e.starts_at ${past ? 'DESC' : 'ASC'} LIMIT 600`).all(...cf.args, today)).slice(0, 300);
    const counts = db.prepare(`SELECT COALESCE(SUM(CASE WHEN status = 'confirmed' THEN count END), 0) people, COUNT(CASE WHEN status = 'confirmed' THEN 1 END) signups,
      COALESCE(SUM(CASE WHEN status = 'confirmed' THEN amount_cents END), 0) paid FROM event_signups WHERE event_id = ?`);
    res.json(rows.filter((e) => access.presentation(e) === 'full').map((e) => ({ ...forStaff(access, e), ...counts.get(e.id) })));
  });

  r.get('/admin/events/:id', staffOrEditor, (req, res) => {
    const e = getEvent(req, req.params.id);
    const access = calendarAccess(db, req.user);
    if (access.presentation(e) !== 'full') throw notFound('Event');
    res.json({ ...forStaff(access, e), sign_ups: signupState(e) });
  });

  // Adding, changing and deleting events is the Calendar editor's job (the calendar's own editor does the same through /calendar/events).
  r.post('/admin/events', requireCalendarEditor, (req, res) => {
    const access = calendarAccess(db, req.user);
    const prepared = prepare(db, req, access, req.body || {}, null, 'edit');
    const id = insertEvent(db, req, prepared);
    audit(db, req, 'event.create', prepared.fields.title);
    res.status(201).json(parse(db.prepare(`${EVENT} WHERE e.id = ?`).get(id)));
  });

  r.patch('/admin/events/:id', requireCalendarEditor, (req, res) => {
    const old = getEvent(req, req.params.id);
    const access = calendarAccess(db, req.user);
    if (!access.canEdit(old)) throw forbidden();
    const price = Math.round(Number(String(req.body?.price ?? '0').replace(/[$,\s]/g, '')) * 100);
    if (req.body?.price !== undefined && price !== old.price_cents && db.prepare("SELECT 1 FROM event_signups WHERE event_id = ? AND amount_cents > 0 AND status IN ('confirmed', 'pending')").get(old.id)) {
      throw bad('People have already paid for this event, so its price can’t change.');
    }
    updateEvent(db, req, access, old, req.body || {});
    res.json(parse(db.prepare(`${EVENT} WHERE e.id = ?`).get(old.id)));
  });

  r.delete('/admin/events/:id', requireCalendarEditor, (req, res) => {
    const e = getEvent(req, req.params.id);
    if (!calendarAccess(db, req.user).canEdit(e)) throw forbidden();
    deleteEvent(db, e);
    audit(db, req, 'event.delete', e.title);
    res.json({ ok: true });
  });

  const signupRows = (eventId) => db.prepare(`SELECT s.*, p.first_name, p.last_name FROM event_signups s LEFT JOIN people p ON p.id = s.person_id
    WHERE s.event_id = ? AND NOT (s.status = 'pending' AND s.created_at <= datetime('now', '-${HOLD_MIN} minutes')) AND NOT (s.status = 'canceled' AND s.amount_cents > 0 AND s.stripe_pi IS NULL)
    ORDER BY s.status != 'confirmed', s.created_at`).all(eventId).map(({ key: _k, ...s }) => ({ ...s, answers: JSON.parse(s.answers || '{}') }));

  r.get('/admin/events/:id/signups', staffOrEditor, (req, res) => {
    const e = getEvent(req, req.params.id);
    res.json({ event: forStaff(calendarAccess(db, req.user), e), sign_ups: signupState(e), rows: signupRows(e.id) });
  });

  r.get('/admin/events/:id/signups.csv', staffOrEditor, (req, res) => {
    const e = parse(getEvent(req, req.params.id));
    const rows = signupRows(e.id).filter((s) => s.status === 'confirmed').map((s) => [s.name, s.email, s.phone, s.count, ...e.questions.map((q) => answerOf(s.answers, q.id) || ''), (s.amount_cents / 100).toFixed(2), s.created_at]);
    audit(db, req, 'event.signups_export', { event: e.id, rows: rows.length }); // who took a list of names out, never the names
    res.setHeader('Content-Disposition', `attachment; filename="${e.title.replace(/[^\w -]/g, '').slice(0, 60) || 'event'} sign-ups.csv"`);
    res.type('text/csv').send(toCsv([['Name', 'Email', 'Phone', 'People', ...e.questions.map((q) => q.label), 'Paid', 'Signed up'], ...rows]));
  });

  // Staff add someone who signed up in person or by phone (paid at the door, or free).
  r.post('/admin/events/:id/signups', requireCalendarEditor, (req, res) => {
    const e = parse(getEvent(req, req.params.id));
    if (calendarAccess(db, req.user).unreleased(e)) throw bad('Sign-ups open once this event has been released.');
    const b = req.body || {};
    const p = b.person_id ? db.prepare('SELECT id, first_name, last_name, nickname, email, phone FROM people WHERE id = ?').get(int(b.person_id)) : null;
    const nm = str(b.name, 120) || (p ? `${p.nickname || p.first_name} ${p.last_name}`.trim() : '');
    if (!nm) throw bad('Enter a name or pick someone.');
    const count = Math.max(1, int(b.count, 'People') ?? 1);
    const answers = {};
    for (const q of e.questions) if (b.answers?.[q.id]) answers[q.id] = str(b.answers[q.id], 1000);
    const id = db.prepare(`INSERT INTO event_signups (event_id, key, person_id, name, email, phone, count, answers, status, amount_cents, added_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'confirmed', 0, ?)`).run(e.id, crypto.randomBytes(12).toString('hex'), p?.id ?? null, nm,
      (str(b.email, 200) || p?.email || '').toLowerCase(), str(b.phone, 40) || p?.phone || '', count, JSON.stringify(answers), req.user.id).lastInsertRowid;
    res.status(201).json({ id: Number(id) });
  });

  // Cancel a sign-up; a paid one can be refunded through Stripe at the same time.
  r.post('/admin/event-signups/:id/cancel', requireCalendarEditor, async (req, res) => {
    const s = db.prepare('SELECT * FROM event_signups WHERE id = ?').get(int(req.params.id));
    if (!s) throw notFound('Sign-up');
    getEvent(req, s.event_id);
    if (req.body?.refund && s.stripe_pi && s.status === 'confirmed') {
      if (rank(req.user.role) < rank('staff')) throw forbidden();
      await stripe('POST', '/refunds', { payment_intent: s.stripe_pi, metadata: { kind: 'event', signup_id: s.id } }).catch((e) => { throw new HttpError(502, e.message); });
      db.prepare("UPDATE event_signups SET status = 'refunded', canceled_at = datetime('now') WHERE id = ?").run(s.id);
      audit(db, req, 'event.refund', `${s.id} ${money(s.amount_cents)}`);
    } else {
      db.prepare("UPDATE event_signups SET status = 'canceled', canceled_at = datetime('now') WHERE id = ?").run(s.id);
    }
    res.json({ ok: true });
  });

  return r;
}

// The Stripe webhook (in giving.js) hands event payments here.
export const hooks = { paid: async () => null, refunded: () => {} };
