# Church calendar: implementation plan

Status: **proposal, waiting for the owner** (requested 2 Dec 2026). Plan only; nothing is built.
Author: Chief Architect. Reviews folded in: church operations (section 12) and security (section 13).
Reviews were written by the Chief Architect from those agents' briefs because this session could not
start other agents; the main session may run the real `church-operations` and `security-specialist`
agents on this file before approval (recommended for security, see step 0 in section 15).

---

## Summary for the owner (one page)

**What you get.** A **Calendar** area in the Hub that replaces the "MBC" Google calendar as the one
place where the church's dates live. The Hub's existing Events become part of it (they don't stay a
separate thing). Service times and each volunteer's serving dates appear automatically. Events can be
tagged with teams; tagging "Pastoral" puts the event on the Pastoral calendar.

**Who sees what, set in bulk.** In Settings → Calendar you make the church's calendars (for example
Church-wide, Members, Staff, Operations, Pastoral, Youth, one per campus) and say who may see each one
and who may add to it. You then put whole teams into a viewing level ("Everything", "My teams +
church-wide", "Church-wide only"), and fix the odd person by hand ("Jo sees Pastoral too"). Nothing
about Meadowbrook is written into the program: another church picks a starter template and edits it.

**On people's phones (their own Calendar app).**
- **Everyone (V1):** an "Add to my phone's calendar" link, personal to each person, showing exactly
  what they may see plus their own serving dates. It can be switched off at any time. Honest limit:
  iPhones refresh it every 5 to 60 minutes; Google Calendar and Android phones can take **up to a
  day**. That slowness is the same thing staff see today with the MBC "iCal" link.
- **Leadership (V2):** near-live updates through Google. The Hub keeps its own Google calendars and
  shares them, read-only, with each leader's own Google account (a personal Gmail works; no church
  Workspace account needed). Changes reach phones within minutes. Nobody can edit them in Google, so
  the Hub is always the one place to edit.

**Moving in.** A one-time import of the MBC calendar (and the others) from Google's export file, with
a preview where you choose which calendar each repeating series belongs to. For next year's bulk entry:
repeating events ("second Tuesday of each month until Dec 2027"), Duplicate, "Copy this year to next
year", and a spreadsheet (CSV) import.

**Order of work.** V1 (four pull requests): calendars and permissions, the Settings tab and starter
templates, phone links, import. V2: Google live sync for leadership. Later: private "busy only"
calendars and room booking with clash warnings. Rough size: V1 about 60 to 80 agent hours, V2 about
30 to 40.

**What costs money:** nothing in V1. V2 needs a free Google Cloud project; no paid service.

**Decisions I need from you** are listed in section 16 (who can add events, Hub-only editing, busy
only, rooms now or later, campus behaviour, who runs calendar settings, who the Google admin is, which
email the Hub shares with, and the Google approach).

---

## 1. Goal and scope

**In scope (V1 and V2):** church-defined calendars; events on one or more calendars and tagged teams;
the existing Events feature folded in; services and serving shown automatically; repeating events;
viewing levels for teams, per-person overrides; personal ICS feeds; ICS and CSV import; duplicate and
copy-to-next-year; starter templates; Google live sync for leadership (V2).

**Out of scope:** invitations and RSVPs to meetings (attendee lists), two-way sync (edits in Google
come back to the Hub), personal calendars for everyone, birthdays (privacy; phones already have them),
public holidays (phones already have them), room booking (phase 4), the public website calendar block
(website plan), a full approval chain for events (roadmap "not now" list), Outlook/Microsoft 365 push.

## 2. What already exists (reuse, don't rebuild)

| Piece | Where | Use |
|---|---|---|
| Events with sign-ups, questions, capacity, price, campus, `visibility` public/members, `published` | `events`, `event_signups` (migration 20), `server/routes/events.js`, `pages/events.js`, `member/events.js` | Becomes the calendar's event table (new columns, section 3). Sign-ups stay exactly as they are |
| Services from repeating service types | `services`, `service_types`, `routes/services.js` | Read live into a per-campus "Services" calendar, never copied |
| Serving schedule | `assignments` (sent, not declined), `/my/schedule` in `routes/services.js` | Read live into each person's own view and feed |
| Teams, leaders, campus on teams | `teams`, `team_members.is_leader` | Team calendars and team-based rules |
| Campus scoping | `canCampus`, `campusFilter` (`server/auth.js`) | Every add/edit route; campus calendars |
| Per-account switches pattern | `users.site_editor`, `users.app_editor` (migrations 47, 38) | Optional "Calendar settings" switch (decision D6) |
| Area settings behind their own endpoint | `checkin_safety` pattern (architecture.md) | Calendar settings that must not go through `PATCH /settings` |
| CSV parsing | `server/csv.js` | CSV import |
| Google OAuth and token refresh, test overrides `MB_GOOGLE_API`, `MB_GOOGLE_TOKEN_URL` | `server/auth.js`, `server/backup.js` | Pattern for the V2 client; same stand-in style in tests |
| Email | `server/mail.js` | Verifying a calendar email (V2) |
| Hashed tokens | `sessions`, `checkin_devices.token_hash` | Feed tokens stored as SHA-256 only |
| Rate limiter | `server/ratelimit.js` | Feed fetches, import |
| Task repeats (`REPEATS`, `nextDue`) | `routes/tasks.js` | Too simple to reuse for calendars; left alone |
| Background job pattern (`running ||= …`, takes `db`) | `server/index.js` | V2 sync job |

Roadmap: this absorbs **H10** ("Events: repeat, duplicate, .ics feed, room conflicts"); room conflicts
become phase 4.

## 3. Data model

One migration per pull request that needs it, **appended at the next free number at build time**
(53 is likely taken by account deletion, and the held Mux archive #163 needs one too; the
`database-engineer` confirms numbers across held branches before each PR). All additive. New tables
hang off existing roots (people, users, teams, campuses, events) so a future `church_id` has a home.

### V1, PR 1: calendars and events
- **`calendars`**: `id`, `name` (≤ 60), `color`, `description`, `campus_id` (NULL = church-wide; FK
  SET NULL), `team_id` (NULL, or the team this is the calendar of; FK CASCADE; unique where set),
  `kind` (`events` | `services` | `team`; `busy` reserved for phase 3), `audience` (`public` = guests
  and the app's public calendar, `members` = any linked account, `rules` = see-rules decide), `sort`,
  `archived`, `created_at`. "Services" calendars are made one per campus by the migration and read
  `services` live.
- **`calendar_rules`**: `calendar_id` (CASCADE), `action` (`see` | `add`), `subject` (`everyone` |
  `role` | `team` | `team_leaders` | `campus` | `level`), `value` (role name, team id, campus id;
  `team_leaders` with no value = leaders of the calendar's own team). Primary key on all four.
- **`event_calendars`**: `event_id` (CASCADE), `calendar_id` (CASCADE). An event is on one or more
  calendars. Choosing a team in the editor adds that team's calendar here (the team calendar is made
  the first time it is needed, from the team's name and colour).
- **`events` new columns** (defaults keep today's rows valid): `rrule TEXT ''` (our subset, section 7),
  `recur_until TEXT ''` (cached end, for range queries), `notes TEXT ''` (staff-only, never in feeds),
  `source TEXT 'hub'` (`hub` | `import` | `csv`), `import_uid TEXT ''` (Google UID, so a re-import
  updates instead of duplicating), `seq INTEGER 0` (bumped on change; the ICS `SEQUENCE`),
  `updated_at TEXT`, `series_of INTEGER` (FK SET NULL; set when "this and following" splits a series).
  Index on `(import_uid)` where set, and `(recur_until)`.
- **`event_exceptions`**: `event_id` (CASCADE), `on_date` (the occurrence's original local date),
  `skip` 0/1, `starts_at`, `ends_at`, `title`, `location` (NULL = unchanged). Primary key
  `(event_id, on_date)`.
- **Migration data (additive inserts only):** one calendar for public events and one for members-only
  events (neutral starter names "Church events" and "Members"), every existing event linked to the one
  matching its `visibility`; one Services calendar per active campus; one see-rule each. No existing
  row is changed or deleted. `events.visibility` stays and is kept in step by the code during V1 so the
  member app and `GET /events` behave exactly as today.

### V1, PR 2: levels and overrides
- **`calendar_levels`**: `id`, `name` (≤ 40), `everything` 0/1, `my_teams` 0/1 (adds the calendars of
  every team the person is on), `sort`. Its listed calendars are `calendar_rules` rows with
  `subject = 'level'`, so "see" is one table.
- **`team_calendar_levels`**: `team_id` (CASCADE), `level_id` (CASCADE). The bulk setting.
- **`calendar_person_rules`**: `person_id` (CASCADE), `calendar_id` (CASCADE, NULL with
  `level_id` set = "give this person a level"), `level_id`, `effect` (`allow` | `deny`), `note` (≤ 120),
  `set_by` (user, SET NULL), `set_at`. Keyed on the person (not the account) so it survives a re-link
  and works for feeds. **Add to the merge list** in `POST /people/:id/merge` and database.md.
- **Settings keys** (per church, data not code): `calendar_default_level` (level id for linked accounts
  on no levelled team), `calendar_week_start`, `calendar_label` (the church's word, as with
  `group_label`). Kept out of `SETTINGS` and behind `PUT /calendar/settings` (the `checkin_safety`
  pattern) because they change who sees what.

### V1, PR 3: feeds
- **`calendar_feeds`**: `id`, `user_id` (CASCADE), `token_hash` (sha256 hex, UNIQUE), `hint` (last 4
  characters, for "the one ending …k3Qz"), `label` (≤ 40, "My iPhone"), `include_serving` 0/1,
  `created_at`, `last_used_at`, `use_count`, `revoked_at`, `revoked_by`. At most 5 live per account.

### V2: Google
- **`calendar_people`**: `person_id` PRIMARY KEY (CASCADE), `calendar_email` (≤ 254),
  `verified_at`, `verify_hash`, `verify_expires`, `google_live` 0/1 (person opted in), `updated_at`.
  Merge list too.
- **`gcal_calendars`**: `calendar_id` PK (CASCADE), `google_id`, `synced_at`, `error`.
- **`gcal_events`**: `event_id`, `on_date` (occurrence), `google_id`, `hash` (of what we sent),
  `etag`, `synced_at`. PK `(event_id, on_date)`.
- **`gcal_shares`**: `calendar_id`, `person_id`, `email` (what was shared, for un-sharing),
  `role` (`reader` | `freeBusyReader`), `acl_id`, `synced_at`.
- **`gcal_runs`**: append-only run log (triggers refuse UPDATE/DELETE, as `checkin_events`): `at`,
  `inserted`, `updated`, `deleted`, `shared`, `unshared`, `drift_fixed`, `errors`, `detail` (JSON,
  capped, ids only, never email addresses).

### Phase 3 and 4 (shape only)
- Busy-only: `calendars.kind = 'busy'`, `owner_person_id`, rule action `see_busy`.
- Rooms: a **new `facilities` table** (the name `rooms` is already kids' check-in rooms), and
  `event_facilities`. Clash check on save, warning only.

## 4. Permission model

### Who may **see** a calendar (and so its events), in this order; the first rule that answers wins
1. **Not signed in, or a waiting (unlinked) account:** only `audience = public` calendars. (Waiting
   accounts are already handled "as if signed out" by `limitUnlinked`; the calendar keeps that.)
2. **Admin with no campus limit, or the Calendar settings switch (D6):** every calendar. Busy-only
   calendars show "Busy" unless they own it (phase 3).
3. **Person "deny" for this calendar:** hidden. A deny beats teams and levels (that is the "see less"
   override). It cannot hide the person's own team calendars' events that they are tagged in via
   serving; serving is always theirs.
4. **Person "allow"** for this calendar, or a person-given level that includes it: shown.
5. **Calendar audience** `public` or `members` (and the account is linked): shown.
6. **Calendar see-rules:** `everyone`; `role` (the account's role or higher, e.g. staff); `team` (the
   person is on that team); `team_leaders`; `campus` (the person's home campus or serving campuses):
   any match shows it.
7. **Levels:** the union of every level from the person's teams (`team_calendar_levels`), plus
   `calendar_default_level` if they have none. A level with `everything` shows all non-busy calendars;
   `my_teams` adds their teams' calendars; listed calendars are added. **Most generous wins** across
   teams (being on two teams never shows you less).
8. Otherwise hidden.

An **event** is visible if **any** of its calendars is visible to the viewer and it is published (or
the viewer can edit it). The editor says plainly where an event will appear ("Shown on: Church-wide,
Pastoral"), because adding a private event to a public calendar publishes it.

**One function decides**: `calendarAccess(db, user)` in a new `server/calendar-access.js` returns
`{ see: Set, add: Set }` of calendar ids. Every route, the feed, search, and the V2 sync call it; no
route builds its own query. Pure enough to unit-test as a matrix.

### Who may **add** to a calendar
- Add-rules on the calendar (`role`, `team`, `team_leaders`, `everyone` is refused for add). Starter
  defaults: staff and up on church-wide calendars; staff and the team's leaders on a team calendar.
- **Editing or deleting** an event needs add rights on **every** calendar it is on (or admin), and the
  event's campus must pass `canCampus`. Creating at a campus needs `canCampus`; church-wide events need
  an account with no campus limit or an explicit add-rule (decision D5).
- Sign-up settings, price and the sign-up list stay `requireRole('staff')` as today; giving-style money
  rules are unchanged.

### Who may change calendar settings
Calendars, rules, levels, team levels and person overrides: admins with no campus limit, plus the
optional **Calendar settings** switch (`users.calendar_admin`, decision D6). A campus-limited holder
may manage only calendars at their campuses and may not change church-wide calendars or levels. Every
change is audited (`calendar.create/update/archive`, `calendar.rule`, `calendar.level`,
`calendar.team_level`, `calendar.person_rule`) with ids, never names of private calendars in
notifications.

**This is a permission change**: it needs the owner's approval and the security review (section 13).

## 5. Routes (one router: `server/routes/calendar.js`)

`events.js` keeps the public event and sign-up routes; it gains calendar links on create/edit and
reads visibility through `calendarAccess`. Everything else is in the calendar router.

| Route | Guard |
|---|---|
| `GET /calendar?from&to&calendars=` occurrences in a window (≤ 400 days), services and the viewer's serving included | volunteer+, linked; filtered by `calendarAccess` |
| `GET /calendar/calendars` the calendars the viewer may see, with `can_add` | volunteer+ |
| `POST/PATCH /calendar/events/:id` (via events, with `calendars`, `teams`, `rrule`, scope `this` / `following` / `all`), `POST /calendar/events/:id/duplicate`, `DELETE` | add rights on every calendar + `canCampus` |
| `GET/POST/PATCH /calendar/admin/calendars`, `/rules`, `/levels`, `/team-levels`, `/people/:id/rules`, `PUT /calendar/settings`, `POST /calendar/admin/template` | admin (all campuses) or `calendar_admin`; campus-limited as above |
| `GET /calendar/admin/preview?person_id=` "see what Jo sees" | same; audited |
| `GET/POST /calendar/feeds`, `DELETE /calendar/feeds/:id` own feeds; `DELETE /calendar/admin/people/:id/feeds` | own account; admin for others |
| `GET /cal/:token.ics` (outside `/api`, no session, no `x-mb`) | token only; section 9 |
| `POST /calendar/import/ics`, `/import/csv` (preview), `/import/:id/commit`, `POST /calendar/copy-year` | calendar admin |
| V2: `GET/PUT /me/calendar-email`, `POST /me/calendar-email/verify`, `GET /calendar/admin/google`, `POST /calendar/admin/google/sync-now` | own account; calendar admin |

Every non-GET needs `x-mb`. `GET /events` (public) keeps its output for guests byte-for-byte
(regression test).

## 6. Screens (phone first; `ui-ux-specialist` designs before build)

- **Calendar** (Hub sidebar, under the existing "Outreach"/Events area becoming its own entry; and a
  tab or Home card in the member app): phone default is an **agenda list** (Today, This week, next 60
  days) with coloured dots for calendars; month grid on wider screens; a "Calendars" filter sheet with
  ticks (remembered per device). Tapping an event opens a sheet: when, where, calendars, teams,
  "Repeats monthly on the 2nd Tuesday until 31 Dec 2027", Edit (if allowed).
- **Event editor** (full-screen sheet on phones): title, date, start/end or all day, campus, location,
  **Calendars** (chips) and **Teams** (picker; adds team calendars), **Repeat** (None, Daily, Weekly on
  …, Monthly on day N, Monthly on the Nth weekday, Yearly, Custom: every N, until or N times), notes
  (staff only), "Shown on …" line, sign-ups section (as today, single events only). On save of a
  repeating event: "Only this one / This and following / All".
- **Settings → Calendar** (calendar admins): tabs **Calendars** (list, colour, audience, see-rules,
  add-rules in plain words: "Who can see: Staff, Pastoral team"), **Levels** (name, Everything / My
  teams / listed calendars), **Teams** (a table of every team with a level dropdown, the bulk step),
  **People** (search a person, see their effective calendars with "why" for each line, add allow/deny),
  **Phone links** (counts, revoke for a person), **Import**, V2 **Google**. First visit with no
  calendars offers the starter templates.
- **More → My calendar on my phone** (member app and Hub): "Add to my phone's calendar" with buttons
  "iPhone / iPad" (`webcal://` link), "Google Calendar / Android" (opens Google's add-by-URL page),
  "Copy link"; the refresh honesty line; list of links with "last used", Turn off. V2: "Live updates
  through Google" with the calendar-email step.

## 7. Recurrence (hand-written, no dependency)

Stored as a small RRULE subset string, local wall times in the event's campus time zone (as services
are), so daylight saving never moves a 7 pm meeting.
- Supported: `FREQ=DAILY|WEEKLY|MONTHLY|YEARLY`, `INTERVAL`, `BYDAY` (weekly: several days; monthly:
  `2TU`, `-1SU`, i.e. 1st to 4th and last), `BYMONTHDAY` (1 to 31; a missing day, e.g. 31 in April, is
  skipped as Google does), `BYMONTH` (yearly), `UNTIL` (date, inclusive) or `COUNT`. Exceptions in
  `event_exceptions`.
- Not supported (import shows them as "needs a look" and offers to bring the next 24 months in as
  single events): `BYSETPOS`, `BYWEEKNO`, `BYYEARDAY`, hourly rules, `RDATE`.
- `server/recur.js`: `parseRule`, `formatRule` (plain English for the screen), `expand(event,
  exceptions, from, to, cap)`. Expansion is on read, for a window; hard cap 1,000 occurrences per series
  per request; an open-ended series stops at 5 years. Pure, takes dates as arguments (never "today").
- Size: about **250 lines plus 300 lines of tests**.

## 8. Services and serving (automatic)

- **Services** appear on each campus's Services calendar from `services` (title or the service type's
  name, `starts_at`, `duration_min`). Read on request, so changes in Services show at once. No copy.
  Default audience `members`; the church can change it.
- **Serving**: each person's sent, not-declined assignments appear on **their own** view and feed
  ("Serving: Sound, 9:00 service, Howard"). Never on anyone else's view, never in Google shared
  calendars (they are shared by team, not per person). Optional per feed (`include_serving`, on by
  default).

## 9. ICS feed design (V1)

- **Address:** `https://<hub>/cal/<token>.ics`, `token` = 32 random bytes, base64url (43 chars). Stored
  only as SHA-256; shown once at creation (and re-creatable). `webcal://` for Apple; Google's
  `calendar.google.com/calendar/r?cid=<url>` for Android/Google.
- **Each fetch resolves the account live:** inactive, deleted, unlinked-and-waiting (public only),
  revoked or unknown token all answer **404 with an empty body** (no oracle). Permission changes apply on
  the next fetch. Deactivating an account kills its feeds with no extra step.
- **Content:** events the account may see, window 60 days back to 18 months ahead, plus serving.
  Occurrences are **expanded** into single `VEVENT`s (UID `e<id>-<date>@<host>`, `SEQUENCE` from
  `seq`) rather than sending RRULEs: one code path with the screen, no client disagreements about
  exceptions. Times in UTC (`…Z`) computed from the campus time zone with `Intl`, so no `VTIMEZONE`
  block is needed; all-day as `VALUE=DATE`. Fields: SUMMARY, DTSTART/DTEND, LOCATION, a DESCRIPTION
  with the public description and calendar names, URL to the Hub. **Never:** staff `notes`, sign-up
  lists, names of attendees, emails or phone numbers. Busy-only (phase 3) sends "Busy" with
  `CLASS:PRIVATE` and nothing else.
- **Headers:** `text/calendar; charset=utf-8`, `Cache-Control: private, max-age=300`, `ETag` (304 on
  match), `Referrer-Policy: no-referrer`, `X-Robots-Tag: noindex`; `REFRESH-INTERVAL:PT15M` and
  `X-PUBLISHED-TTL:PT15M` (hints only; Google ignores them).
- **Limits:** 60 fetches per token per hour (429 after), per-address limiter too; 5,000 events cap;
  `last_used_at`/`use_count` updated at most once per 10 minutes. The token is never logged: the route
  logs the feed id only (check Render and our own error logs; the `devops-engineer` confirms Cloudflare
  logging settings).
- **Writer:** `server/ics.js` `writeCalendar` with line folding at 75 octets, escaping of `\ ; , \n`,
  CRLF. About **150 lines plus golden-file tests**.
- **Honest refresh note on screen:** iPhone 5 to 60 minutes (set in Settings → Calendar → Accounts →
  Fetch); Google Calendar (web and Android) 8 to 24 hours, not in our control; urgent changes (snow
  closures) go out by announcement or push, not by calendar.

## 10. Google live sync for leadership (V2; needs owner approval)

### What the coordinator's facts change
Today the MBC calendar is shared read-only with about 8 people, **all on personal addresses (7 Gmail,
1 Yahoo), none on church Workspace accounts.** So:
- Live sync must work by sharing with **any Google account**, not only Workspace accounts.
- A **non-Google address (e.g. Yahoo) cannot receive a Google calendar share** that shows on a phone.
  That person either (a) makes a free Google account using their existing Yahoo address
  ("use my current email" at sign-up), then gets the live share, or (b) uses the V1 phone link and
  accepts the slower refresh. The screen explains both.
- The Yahoo user (and anyone using MBC's "secret iCal address") is probably on an ICS subscription
  today, which refreshes slowly: **a likely cause of today's "calendars don't match"**, along with
  people who added MBC through different apps. The cutover (section 12) retires the secret address.

### Design: one-way, Hub to Google, read-only shares
- **Recommended: a Google Cloud service account that owns the calendars itself** (no domain-wide
  delegation). The Hub creates one Google calendar per Hub calendar chosen for live sync (for example
  Operations, Strategic, Pastoral, Church-wide, Staff), writes events into them, and **shares each with
  each eligible leader's verified calendar email** as `reader` ("See all event details"). Leaders get
  Google's "calendar shared with you" email once and click Add; after that it is on every device signed
  in to that Google account, updated within minutes.
- **Because every share is read-only, nobody can edit these calendars in Google.** That answers "edits
  in Google would be overwritten": they can't happen. Drift check anyway: each run compares Google's
  `etag`/`updated` for synced events in the window; anything changed is overwritten and counted in
  `drift_fixed`, and Settings → Calendar → Google shows it.
- **Who gets shares:** people whose level or person rule has the calendar **and** who are on a team
  whose level is marked "Live through Google" (or have a person override), **and** have a verified
  calendar email, **and** opted in. Leaving the team, losing the level, deactivation or an override
  removes the share on the next run (audited).
- **Which email:** a separate **calendar email** per person (`calendar_people`), not the profile email
  (decision D8). Reasons: leaders' Google accounts are often not the address the office has; the share
  sends church data to that address, so the person (or staff, at their request) must **verify** it by
  clicking a link sent to it before anything is shared. The profile email is offered as the suggestion.
- **Events pushed** as single occurrences (the same expansion as the feed) for 60 days back to 18
  months ahead; titles, times, location and public description; never staff notes. Serving is not
  pushed (shares are per calendar, not per person).

### Alternatives (for the owner's decision D7)
| Option | Workspace admin must | Pros | Cons |
|---|---|---|---|
| **A. Service account owns the calendars (recommended)** | Nothing in the Admin console. Someone with a Google account creates a free Cloud project, enables the Calendar API, creates a service account and a JSON key | Least privilege: it can touch only its own calendars. No consent screen, no app verification, no expiring tokens. Not tied to a staff member's account | Calendars are owned by the service account, not visible in the church's Workspace admin. Optionally shared with the church account as reader so the office can see them |
| B. Service account with domain-wide delegation, impersonating one dedicated Workspace user (e.g. a "calendar" user) | Admin console → Security → API controls → Domain-wide delegation: add the client id with scope `https://www.googleapis.com/auth/calendar`; create the dedicated user; Calendar → Sharing settings → External sharing for secondary calendars: "Share all information, but outsiders cannot change calendars" (needed for Gmail shares) | Calendars live inside the church's Workspace | Delegation can impersonate **any** user in the domain for that scope if the key leaks: a much bigger blast radius. May need a Workspace licence for the extra user (free on Google for Nonprofits) |
| C. OAuth "connect Google" as a church account (like Drive backups) | Calendar sharing settings as in B; the OAuth app needs the sensitive Calendar scope, so either published and verified by Google, or tokens expire every 7 days in Testing | Same screen pattern as Drive | Full access to **every** calendar of that account; verification or weekly re-connect; breaks if that person's password changes |

**Scopes:** A uses `https://www.googleapis.com/auth/calendar` on the service account's own calendars
only (a build-time spike checks whether the narrower `calendar.app.created` scope also covers sharing;
if it does, use it). **Secrets:** the service account key as `GOOGLE_CALENDAR_SA_KEY` (base64 JSON) in
Render env vars only, never in settings, code, docs, commits or chat; test override
`MB_GOOGLE_CALENDAR_API` (and the existing `MB_GOOGLE_TOKEN_URL`). The JWT for the service account is
signed with `node:crypto` (RS256), about 40 lines, no dependency. **Multi-church:** one platform service
account can own every church's calendars (calendar ids live in each church's database), so this
credential is per deployment today and per platform later, not per church.

### Sync engine (`server/gcal.js`, a background job taking `db`)
- Every **2 minutes**, and 10 seconds after any calendar change (debounced): build the desired state
  (calendars, occurrences in window with a content hash, shares from `calendarAccess`), compare with
  `gcal_*` tables, apply the differences. Idempotent; `running ||= …` guard; skipped in `MB_OFFLINE`.
- **Rate limits:** at most 300 writes per run, about 5 per second; first sync of a year (about 1,500
  occurrences) takes a few runs. Google errors `403 rateLimitExceeded`, `429`, `5xx`: exponential
  backoff per calendar (1, 2, 4 … up to 60 minutes), the rest continue. `410`/`404` on an event: forget
  the row and re-create. Share errors for an address with no Google account: marked on the person
  ("This email isn't a Google account") and not retried until it changes.
- **On failure:** the Hub keeps working; phones simply lag. Settings → Calendar → Google shows "Last
  synced", errors in plain words and "Sync now"; Settings → Checks gets a line ("Google calendar sync:
  last success …"); admins get one notification after 60 minutes of failure, not one per run.
- **Audit:** `gcal_runs` (append-only counts) plus `audit_log` for each share and unshare
  (`calendar.google.share`, ids only), key setup and "Sync now".

## 11. Import and bulk entry (V1, PR 4)

- **Google export file (.ics):** the office exports each calendar from Google Calendar (Settings →
  Import & export → Export, or the calendar's "Export"). Upload in Settings → Calendar → Import. The Hub
  parses it (`server/ics.js` `readCalendar`: unfolding, parameters, `TZID` and UTC times converted to
  campus local time, RRULE subset, EXDATE, overrides with `RECURRENCE-ID`; about **250 lines**), then
  shows a **preview grouped by series** with a calendar and team dropdown for each, "apply to all with
  this word in the title" (e.g. "Team" → Team meetings; "Pastoral" → Pastoral team), and counts. Commit
  is one transaction; `import_uid` stops duplicates on a second import.
- **Colour labels are not in Google's export file.** Mapping by the green "Team Meetings" colour needs
  the Google API: in V2, the church shares MBC with the service account as reader and the importer
  reads each event's colour (decision D9: is title mapping in V1 good enough, or wait for colour?).
- **CSV:** columns title, date, start, end, all day, calendars, teams, campus, location, repeat (plain
  words: "weekly", "monthly 2nd Tuesday", "until 2027-12-31"), description. Same preview. Template file
  downloadable.
- **Annual entry:** Duplicate (any event, to a new date), "Copy year": pick calendars and a year; each
  series moves to the same rule next year (2nd Tuesday stays 2nd Tuesday), single events move to the same
  weekday-of-month with a review list; nothing is saved until confirmed.
- Imports and copies are audited with counts; capped at 5,000 events and 2 MB per file; rate-limited.

## 12. Church operations review (perspective applied by the Chief Architect)

- **The office admin's January entry** is the make-or-break workflow. Copy-year plus the preview must
  take minutes, not a day; QA times it with a made-up year of 200 series.
- **Cutover, not big bang:** import MBC; run the Hub and MBC side by side for 2 to 4 weeks with the
  office entering in the Hub only; then rename MBC "MBC (old: use the Hub)", **reset its secret iCal
  address**, remove the 8 shares, and send the 8 people (and staff) a short "how to get the calendar on
  your phone" guide (`training-writer`). Leaders on Gmail are asked to set and verify their calendar
  email before V2 goes live.
- **Team meetings:** each meeting series is tagged with its team, so team members see their own
  meetings automatically and staff with "Everything" see all. No invites: matching today.
- **Sunday-morning pressure:** service times come from Services, so a changed Christmas Eve time shows
  everywhere without retyping. Urgent changes (weather) still go by announcement/push because phone
  calendars lag.
- **Campuses:** members at one campus normally want the other campus's services and church-wide events
  too, so campus calendars default to "members" audience; campus-limited staff can add only at their
  campus (D5).
- **Volunteers** see their serving on their phone calendar for the first time: likely the most
  appreciated part; declined requests drop off on the next refresh.
- **Small churches** pick "Small church" and are done in five minutes: one campus, three calendars,
  two levels.
- **Risk to watch:** too many calendars and rules confuse the office. Templates start small; the
  People tab's "why can Jo see this" answers support questions.

## 13. Security review (perspective applied by the Chief Architect; the real `security-specialist` should confirm before PR 1)

| # | Sev | Finding / required control |
|---|---|---|
| S1 | High | **One access function** (`calendarAccess`) used by list, detail, search, Home widgets, feed and Google sync. Test matrix covers every rule type, deny-beats-allow, campus-limited accounts, waiting accounts and guests. A route that queries `events` directly for display is a review failure |
| S2 | High | **Feed tokens:** 256-bit random, stored hashed, shown once, revocable, max 5 per account, live account check each fetch, 404 for every failure, not logged, rate-limited. Deactivating or deleting an account (including the account-deletion branch) must end its feeds; add that to its tests |
| S3 | High | **Google shares send church data off-site:** share only to a **verified** calendar email (link sent to that address, 24-hour expiry, hashed); never to the profile email by guess; unshare on any loss of access within one run; audit each |
| S4 | High | **Service account key** only in a Render env var; never in `settings`, logs, error messages or Checks output (Checks shows "set / not set"). Prefer option A (no domain-wide delegation). Key rotation steps in the runbook (`devops-engineer`) |
| S5 | Medium | **No PII in feeds or Google:** no staff notes, attendee or sign-up names, emails, phones; serving only in the person's own feed. Pastoral calendars should use discreet titles; the editor shows a hint on calendars marked "sensitive" (a flag on `calendars`) and those never go to Google unless the owner opts in |
| S6 | Medium | **Adding to a calendar publishes:** "Shown on …" line, and adding a `public` calendar to a private event asks to confirm |
| S7 | Medium | **Imports:** size and count caps, text lengths enforced, no HTML kept (plain text), URLs only `https://`, rate limit; preview never saves |
| S8 | Medium | **Settings changes are permission changes:** own endpoint, strict validation, audited; campus-limited calendar admins cannot widen church-wide calendars |
| S9 | Low | `GET /events` for guests must not change (snapshot test); members-only events stay 404 for guests and waiting accounts |
| S10 | Low | Feed and import routes added to [security.md](../../security.md) "what exists today" and the review checklist |

## 14. Phases

| Phase | Contents | Why this order |
|---|---|---|
| **V1 PR 1** | Migration (calendars, rules, event_calendars, event columns, exceptions, starter data), `recur.js`, `calendar-access.js`, calendar router (read + event edit with calendars/teams/repeat, duplicate), services and serving read live, Calendar page (agenda + month), Events page folded in | The core; useful on its own for staff |
| **V1 PR 2** | Levels, team levels, person rules, Settings → Calendar, preview-as, starter templates (`server/calendar-templates.js`: "Small church", "Multi-campus", "Blank"; generic names only), optional `calendar_admin` switch | Bulk permissions before anyone outside staff relies on it |
| **V1 PR 3** | Feeds (`calendar_feeds`, `ics.js` writer, `/cal/:token.ics`, My calendar on my phone screens) | Everyone gets it on their phone |
| **V1 PR 4** | Import (ICS, CSV), copy year, Meadowbrook cutover guide | Moving off MBC |
| **V2** | Calendar email + verification, `gcal.js` sync, shares, drift check, Checks line, colour-aware import via API | Near-live for leadership |
| Phase 3 | Busy-only calendars (personal appointments, "Busy" to others) | Needs D3 |
| Phase 4 | Facilities and clash warnings | Optional, per owner |

**Why not Google in V1:** it needs a Google Cloud setup and the owner's approval of an outside
integration, and leaders must verify an email; V1 can ship without waiting for any of that. The Google
setup (D7, D10) can be done in parallel so V2 starts as soon as V1 lands. If the owner prefers, V2 can
swap places with PR 4, but import is what lets the office stop using MBC.

**Estimate:** V1 about 60 to 80 agent hours across 4 PRs; V2 about 30 to 40; phase 3 about 10; phase 4
about 15 to 20.

## 15. Steps (who does what)

| # | Step | Agent | Read-only? | Depends on |
|---|---|---|---|---|
| 0 | Confirm this plan's security section; confirm church-operations section | `security-specialist`, `church-operations` | Yes (parallel) | this plan |
| 1 | Product check: scope matches the request, phase order | `product-manager` | Yes (parallel with 0) | this plan |
| 2 | **Owner approval** of plan and decisions D1 to D10 | owner | | 0, 1 |
| 3 | Screens: Calendar agenda/month, event editor with Repeat, Settings → Calendar, phone-link screen | `ui-ux-specialist` | Design only | 2 |
| 4 | Migration numbering across held branches; review of PR 1 and PR 2 schema | `database-engineer` | Yes | 2 |
| 5 | Build V1 PR 1 | `senior-developer` | No | 3, 4 |
| 6 | Test PR 1 (recurrence edge cases, permission matrix, `GET /events` snapshot, phone checks) | `qa-engineer` | Tests only | 5 |
| 7 | Build V1 PR 2, then 8 tests it | `senior-developer` → `qa-engineer` | No | 6 |
| 9 | Build V1 PR 3 (feeds), with `security-specialist` review of the diff, then QA on a real iPhone and Android | `senior-developer` → `security-specialist` → `qa-engineer` | Review read-only | 8 |
| 10 | Build V1 PR 4 (import), QA with a made-up Google export | `senior-developer` → `qa-engineer` | No | 9 |
| 11 | Final review of each PR against this plan | `chief-architect` | Yes | each QA step |
| 12 | Deploy plan per PR (migration rehearsal, backup, rollback note) | `devops-engineer` | Ops docs | 11 |
| 13 | Guides: office "enter next year", "get the calendar on your phone", leaders' Gmail step | `training-writer` | Guides only | 10 |
| 14 | V2: Google Cloud setup steps for the owner; env var inventory | `devops-engineer` | Ops docs | D7, D10 |
| 15 | V2 build, security review, QA against Google stand-in then a real test calendar | `senior-developer` → `security-specialist` → `qa-engineer` | | 14 |

Never two editing agents at once. Steps 0, 1 and 4 may run in parallel.

## 16. Owner decisions needed

| # | Question | Recommendation |
|---|---|---|
| D1 | **Who can add events?** | Staff and up on church-wide calendars; staff plus that team's leaders on team calendars; the church changes this per calendar |
| D2 | **Are all edits in the Hub?** | Yes. Google copies are read-only shares; MBC becomes a read-only archive after cutover |
| D3 | **Busy-only calendars** (private appointments shown as "Busy") now or later? | Later (phase 3) |
| D4 | **Rooms / facility booking** now or later? | Later (phase 4), warnings only |
| D5 | **Campus behaviour:** may members see the other campus's events? May campus-limited staff add church-wide events? | Members see both campuses by default; campus-limited staff add only at their campus |
| D6 | **Who runs Settings → Calendar?** | Admins plus a new "Calendar settings" switch for the office admin (a permission change: approve) |
| D7 | **Google approach** (section 10): A, B or C | A: service account owns the calendars |
| D8 | **Which email the Hub shares with:** profile email, or a separate verified "calendar email" | Separate calendar email, verified, profile email suggested |
| D9 | **Import:** title-based mapping in V1, or wait for colour mapping in V2? | Title mapping in V1; colour mapping later only if titles prove too messy |
| D10 | **Who is the Google admin** who makes the Cloud project (and, for B/C, the Workspace admin)? | Name one person; the `devops-engineer` writes their exact steps |
| D11 | Which Hub calendars go live to Google, and are any "sensitive" (pastoral) titles kept out of Google? | Operations, Strategic, Pastoral, Staff, Church-wide; Pastoral appointments use discreet titles |
| D12 | Approve the outside integration (Google Calendar API, free) | Required before V2 |

## 17. Tests

- **Unit (pure, fixed dates, never today):** `recur.js` (2nd Tuesday through 2027, last Sunday, 31st in
  short months, 29 Feb, `UNTIL` inclusive, `COUNT`, exceptions, DST weeks in America/Chicago and a
  southern-hemisphere zone, caps); `ics.js` writer (golden files, folding of long and multi-byte text,
  escaping) and reader (a made-up Google export with overrides, EXDATE, TZID, unsupported rules);
  `calendarAccess` matrix (each rule type, deny vs allow, most-generous level, default level,
  campus-limited, waiting, guest).
- **API:** lower role 403 on every write; campus-limited accounts can't add or see other campuses'
  restricted calendars; editing needs rights on every calendar; feed: revoked, unknown, deactivated,
  waiting (public only), no notes/emails in output, ETag 304, rate limit; import preview saves nothing;
  `GET /events` guest output unchanged; merge moves `calendar_person_rules` and `calendar_people`.
- **V2:** Google stand-in server: create, share, unshare on team change, 429 backoff, drift overwrite,
  unverified email never shared, no key in any response.
- **UI:** `npm run test:ui` adds the Calendar page and Settings → Calendar at phone width; a real iPhone
  and an Android phone subscribe to a feed (QA reports refresh times seen).
- Release checklist (`docs/release-checklist.md`) applies to V1 PR 1, PR 3 and V2.

## 18. Risks

| Risk | Mitigation |
|---|---|
| A leak through a route that forgets the access check | S1: one function, matrix tests, review rule |
| Feed URL forwarded or posted | Personal, revocable, shows "last used"; admin can revoke all for a person |
| Google refresh slowness blamed on the Hub | Honest text on screen and in the guide; V2 for leadership |
| Recurrence bugs (DST, month ends) | Pure module, heavy fixed-date tests; local wall times |
| Import mess (odd rules, duplicates) | Preview, `import_uid`, "needs a look" list, nothing saved until confirmed |
| Folding Events in breaks the member app or sign-ups | Columns additive; `visibility` kept in step; snapshot test of `GET /events` |
| Migration numbering clash with held branches | "Next free at build time", `database-engineer` checks |
| Rollback | Old code ignores new tables and columns; starter rows stay harmlessly |
| Multi-church | Calendars, levels, labels and templates are data; templates generic; feed path host-scoped; Google credential is platform-level; nothing closes the database-per-church path |
| Performance | Expansion per window with caps; feeds cached by ETag; one church's size is small |

## 19. Docs to update with the build

`docs/features.md` (Calendar rows), `database.md` (new tables, merge list), `api.md` (calendar router,
feed, env vars), `permissions.md` (calendar section with the resolution order), `security.md` (feeds,
Google), `architecture.md` (server files, background job, integration), `roadmap.md` (H10 absorbed),
guides by `training-writer`.

---

```
Summary: Plan for a Church calendar area: Hub calendars with see/add rules, team viewing levels and
  per-person overrides; existing Events folded in; services and serving read live; personal ICS feeds;
  ICS/CSV import and copy-year (V1, 4 PRs). V2: one-way Google sync via a service account that owns
  read-only calendars shared to leaders' verified personal Google accounts. Busy-only and rooms later.
Files: docs/plans/calendar/plan.md; read server/routes/events.js, server/db.js (migration 20),
  server/auth.js, server/backup.js, server/routes/services.js, docs/permissions.md, docs/security.md
Decisions needed: (owner) D1 to D12 in section 16
Next: security-specialist and church-operations confirm sections 13 and 12; product-manager checks
  scope; owner approves; then ui-ux-specialist and database-engineer, then senior-developer PR 1
Evidence: plan only; no code or tests run
```
