# Church calendar: implementation plan

Status: **Phase 0 built** on branch `claude/calendar-phase0` (commit dfd32d2, migration 55; pushed, not yet merged or deployed). Everything else is still a proposal. See the Phase 0 status in section 0.
**Owner answers, 2 Dec (night):** R1 yes (one optional announcement per release, off unless ticked). R2: the planning
group is the Pastoral, Operations and Strategic teams by default, changeable per release. R3 no (Calendar editors outside
the planning group don't see unreleased events). R4 yes (releases, import and copy-year come right after Phase 0).
Meeting links in Google descriptions: undecided for Phase 0 (shown to staff as built); the owner's direction for the Hub
calendar is that a team meeting links to that team's chat (and its call) instead of pasted Zoom/Meet links, so the
meeting stays tied to the calendar per team. A possible **Pastor** option (pastor-focused reports and permissions) is
being scoped separately; if it lands, it is a natural default member of the planning group.

Author: Chief Architect. **Revision 5** adds the owner's Phase 0 answers and the senior pastor's
**scheduled release of planned events** (section 4a). **Revision 4** recorded the owner's 2 Dec answers to the open questions
(section 16) and adds **Phase 0** (section 0). **Revision 3:** Revision 2 folded in the real `security-specialist` review
(findings F1 to F16) and the real `church-operations` review (items 1 to 7). Revision 3 adds the
owner's answers of 2 Dec: a dedicated **Calendar editor** permission (others only suggest), Hub-only
editing (tentative yes), Google allowed for team calendars with Private events as "Busy", the Google
admin not yet known, and multi-church (Steeple) as the main concern. Written against `origin/milestone-1`.

---

## Summary for the owner (one page)

> **How this works for every Steeple church**
> - Each church's calendars, viewing levels, rules and team settings are **its own data**, set up in
>   Settings. Nothing about any church (names, teams, campuses, colours) is in the program.
> - A new church picks a **starter template** during onboarding ("Small church", "Multi-campus" or
>   "Blank") and edits from there.
> - Settings are **simple by default**: Levels, Teams, People. Rules and other fine-tuning sit under
>   **Advanced**, hidden until needed. A one-campus church never sees campus options.
> - **Phone links work for every church with no setup.** Google live updates are **optional, per
>   church**; a church without Google simply uses the phone links.
> - For now each church's copy of the Hub has its own Google settings. When Steeple hosts many churches,
>   each church gets **its own Google service account or project**, so one church's problem can never
>   touch another's.

**What you get.** A **Calendar** area in the Hub that replaces the "MBC" Google calendar as the one
place the church's dates live, and **the only place they are edited** (MBC becomes a read-only
archive). The Hub's existing Events become part of it. Service times and each volunteer's serving dates
appear by themselves. Tag an event with a team (say Pastoral) and it is on that team's calendar.

**Who can add and edit: only Calendar editors.** Adding and editing events is a dedicated **Calendar
editor** permission: admins have it, and anyone else only if an admin gives it to them. Staff and team
leaders without it can **suggest** an event; it goes to the editors to approve.

**Who sees what, set in bulk.** In Calendar → Settings you put whole teams into a viewing level
("Everything", "My teams + church-wide", "Church-wide only") and fix the odd person by hand. Everyone
else starts at "Church-wide only". Any single event can be **Private** (for example a counselling
appointment): others see "Busy" (or nothing); only the editor who made it, the people named on it
and full admins see the details. Families of a team's members can be given a calendar (for example Youth families see Youth).

**Planning next year in private, then releasing it.** Staff can enter, say, all of 2027 now inside a
**Release** ("2027 calendar") with a release date and time (for example 15 Dec at 10:00 AM church
time) and a **planning group** of teams (at Meadowbrook: Pastoral, Operations and Strategic). Until
then only the planning group can see and edit those events; nobody else sees them anywhere, not in the
Hub, the app, search, phone links or Google. At the release time they appear for everyone according to
the normal rules, on phones and in Google at the same moment, optionally with one announcement ("The
2027 calendar is now available"). After release, planning-group members who aren't Calendar editors go
back to view-only.

**Cancelling and changing.** An event can be **Cancelled** (shown struck through, never silently
deleted), and one tap sends a notice to its teams and the people signed up.

**On people's phones (their own Calendar app).**
- **Everyone (V1):** an "Add to my phone's calendar" link, personal to each person, with exactly what
  they may see plus their serving dates and the events they signed up for. It can be switched off at
  any time. Honest limit: iPhones refresh every 5 to 60 minutes; Google Calendar and Android phones can
  take **up to a day**. That slowness is very likely why staff calendars don't match today.
- **Leadership (V2):** near-live updates through Google. The Hub keeps its own Google calendars and
  shares them, read-only, with each leader's own Google account. A personal Gmail works; nobody needs a
  church Workspace account. Someone on Yahoo either makes a free Google account with their Yahoo address
  or uses the phone link. Nobody can edit these in Google, so the Hub is always the place to edit.
  Team calendars (Pastoral team meetings included) go to Google with their titles; **Private events go
  only as "Busy"**. In plain words: Google the company stores a copy of what is synced, as it does for
  MBC today, but **no other person can see it unless the Hub shares it with them**.

**First step, Phase 0.** Before anyone changes how they work, the Hub shows the existing MBC
Google calendar on its own Calendar page, read-only, refreshed every 15 minutes, for staff and up (the
church can change that in calendar settings). **The Hub only reads MBC; it never adds, changes or
deletes anything in Google.** You paste MBC's secret iCal address into Render as
`MB_CALENDAR_SOURCE_URL` yourself; it never goes in chat, email or these documents. Google stays the place to edit until the switch-over. About 25 to 35 agent hours.

**Moving in.** 2027 is probably already in MBC. When the Hub's import is ready, it brings MBC in once
(straight from the Phase 0 copy, no file needed) (expect a manual pass to sort series into calendars, probably an afternoon); that
day MBC is frozen and everyone gets a short "how to get the calendar on your phone" guide. For later
years: repeating events, Duplicate, and "Copy to next year" that keeps 2nd Tuesdays on 2nd Tuesdays,
Christmas on its date and Easter-week events with Easter.

**Order of work and size.** Phase 0 about 25 to 35 agent hours. V1 in six pull requests (calendars
and events; releases; import and copy-year; settings and levels; phone links; cancel-and-notify),
about **100 to 135 agent hours** after Phase 0. None of it can be ready by 15 Dec 2026, so the 2027
calendar stays in Google this year and Phase 0 shows it in the Hub meanwhile. V2 (Google live sync
for leadership) about **40 to 50**. Later: private whole calendars for appointments, room booking with
clash warnings. **Nothing costs money**: V2 needs a free Google Cloud project, which whoever controls
the church's Google login can create (not known yet; only needed for V2).

**Already decided by you (2 Dec):** only admins and Calendar editors (the office admin to start) add
and edit, and they also run calendar settings, which live inside the Calendar section; staff and team
leaders suggest; the Hub becomes the only place to edit (tentative yes); 2027 is imported later; campus
behaviour as recommended but changeable; families rule yes; notices on cancellations, not on new
events; the 8 MBC viewers get levels from staff later; team calendars may go to Google, Private events
only as "Busy"; the Google owner is deferred to V2; Phase 0 first. Phase 0 reads MBC's secret address from Render, and the senior pastor's scheduled release is planned
(section 4a). **Still to decide:** eight smaller questions in section 16, each with my recommendation.

---

## 0. Phase 0 (PR 0): show the existing Google calendar in the Hub, read-only

**Build status (2 Dec 2026): built, awaiting the owner's merge.** Branch `claude/calendar-phase0`, commit dfd32d2, migration **55** (53 is carried from `claude/account-deletion`; 54 is held empty for `claude/app-redesign-a`). `npm test` 947/947; `npm run test:ui` 1247/1247 with a fake iCal server. Differences from the text below: the ETag and Last-Modified are kept in memory only (not in `calendar_sources`); "who sees it" and Refresh now sit on the Calendar page itself (a Settings dialog), since Calendar → Settings arrives with PR 1; an empty answer is held whenever the last copy had any events, and an admin's Confirm re-fetches accepting empty; recurrence overrides (RECURRENCE-ID) and BYSETPOS are supported. Still to do after merge: the owner sets `MB_CALENDAR_SOURCE_URL` in Render and checks a real Google calendar (not yet read for real). Not built, as planned: Hub-entered events, calendars, levels, import, phone links, member app view.

**Why:** the owner asked (2 Dec) to see MBC inside the Hub before anyone switches to entering events
in the Hub. Google stays the place to edit during Phase 0; the Hub only shows it.

**What it does:** a background job fetches the MBC calendar on a schedule and shows it on the Hub's
Calendar page as one calendar, **"From Google"** (the name is editable), read-only. No editing, no phone
links, no member-app view, no search, no notices.

**Source (decided 2 Dec: the secret iCal address; the owner will provide it):**
- **(1) Recommended: the calendar's secret iCal address** (Google Calendar → the calendar's settings →
  "Secret address in iCal format"). Needs no Google Cloud project and no Google admin, so it fits the
  fact that the Google owner is not decided. It carries titles, times, places, descriptions and repeat
  rules; **not** colour labels.
- (2) Google Calendar API, read-only, through the V2 service account after MBC is shared with it. Gives
  colours, but needs the Cloud project and its owner first. Deferred to V2.

**The secret address is a secret.** Anyone who has it can read the whole MBC calendar, team meetings
included, with no sign-in. **Decided by the owner (2 Dec): option (a), the Render env var
`MB_CALENDAR_SOURCE_URL`, pasted by the owner into Render only.** For the record, the two options were:
| Option | How | For | Against |
|---|---|---|---|
| **(a) Render env var now** (`MB_CALENDAR_SOURCE_URL`) | The owner pastes it into Render; the Hub reads it at start | Follows the "secrets only in Render" rule as it is; no exception needed; never in the database or backups | One source per deployment; changing it needs Render; not per-church friendly for Steeple onboarding |
| (b) Admin-only setting, write-only | An admin with no campus limit pastes it in Calendar → Settings → Google source; **never shown again** (the screen shows only "Saved" and the host); stored in `settings` under its own key, not in `SETTINGS`, returned by no API, like `site_file_key` | Each church sets its own: per-church friendly | Needs an **owner exception** to the secrets rule, and a stronger one than `site_file_key` (that key only guards website photos; this one reads a third-party calendar). It would sit in the database, the encrypted backups and any laptop copy |

*Decision:* (a) now for Meadowbrook; (b) only if Steeple onboarding later needs it, and then only
with the owner's explicit exception. **Read-only guarantee:** Phase 0 only ever sends `GET` requests to
that address; there is no code path that writes to Google, and the secret address itself gives no
write access.

**Controls either way:** the address must be `https://calendar.google.com/…` (host allow-list; no
redirects to other hosts; `MB_OFFLINE` blocks it as it blocks everything); fetch timeout 30 seconds, at
most 5 MB; **the address is never logged, shown, audited or put in an error message** (errors store a
code such as `http_404`, `too_big`, `parse_failed`); Settings → Checks shows only "set / not set" and the
last good fetch time. If the address leaks or at cutover, the office uses Google's "Reset" for the
secret address, which kills the old one (and Phase 0 stops until the new one is saved).

**Fetching:** every 15 minutes (plus "Refresh now" for editors), with `If-None-Match` /
`If-Modified-Since`. A good fetch replaces the stored copy **in one transaction**; a failed or empty
fetch keeps the last good copy and shows "Last updated 2 hours ago: Google didn't answer" on the
calendar. An answer with zero events when the last copy had many is treated as suspicious and kept for
an editor to confirm, so a Google hiccup never empties the calendar. The job takes `db` and uses the
`running ||= …` guard. So "updates on refresh" means within about 15 minutes of a change in Google,
or at once with Refresh now.

**What is stored:** `calendar_sources` (`id`, `name`, `kind` = `ics_url`, `visible_to`, `last_fetch_at`,
`last_ok_at`, `etag`, `error_code`, `event_count`; the address itself is not here under option (a)) and
`calendar_source_events` (`source_id` CASCADE, `uid`, `recurrence_id`, `title`, `starts_at`, `ends_at`,
`all_day`, `location`, `description` (plain text, 2,000 characters at most), `rrule`, `exdates`,
`status`, `private`). The parser drops ATTENDEE, ORGANIZER, ATTACH and all `X-` properties (F8);
`CLASS:PRIVATE`/`CONFIDENTIAL` events are stored as "Busy" only. Repeats are expanded on read with
`recur.js`; rules outside our subset show their first date with "Repeats: see Google". One migration,
next free number at build time.

**Who sees it (same permission idea as later):** the whole MBC calendar includes team meetings, so the
"From Google" calendar is **staff and up only by default** (`visible_to`: `staff` default, or `admins`,
or `leaders`; set by admins and Calendar editors with no campus limit). Campus limits can't apply
(Google events carry no campus), so a campus-limited staff member sees all of it; the screen says so.
Guests, volunteers, waiting accounts and the member app see nothing from it. All of it goes through the
same `calendarAccess` function PR 1 builds out, started small here.

**Hand-over to Hub-entered events (cutover):** Phase 0's stored events are exactly what the import
needs. At cutover (after PR 4) the office presses **"Bring these into the Hub"**: the import preview
(section 11) opens on the stored Google copy (no file to download), the office does the mapping pass,
commits, and each new Hub event keeps the Google UID as `import_uid`. Then the Google source is switched
off and its stored copy deleted (only `calendar_source_events`), MBC is frozen and its secret address
reset. Until cutover, **nobody enters the same events in the Hub** (they would show twice); Phase 0
shows a note on the Calendar page saying Google is still the place to edit.

**Size:** about **25 to 35 agent hours**. About 15 of those are work pulled forward from PR 1 and PR 4
(`recur.js`, the ICS reader, the Calendar page's agenda and month views, the access function's first
version), so V1 after Phase 0 drops to about **85 to 115**.

## 1. Goal and scope

**In scope (Phase 0, V1, V2):** a read-only "From Google" calendar first (Phase 0); church-defined calendars; events on one home calendar plus others, tagged
teams; the existing Events folded in (every events route moves to one access check); services and
serving read live; repeating events; private events; the Calendar editor permission and suggestions;
sensitive calendars; cancelled state and change notices; viewing levels for teams, per-person overrides, a "families of team X" rule; personal ICS
feeds; ICS and CSV import; Duplicate and copy-year; starter templates; closure, away and rental event
kinds; Google live sync for leadership (V2).

**Out of scope:** meeting invitations and attendee RSVPs; two-way sync; personal calendars for
everyone; birthdays and public holidays (phones have them); room booking (phase 4); volunteer slots on
events (section 16, open question 7); a separate "call time" for serving (the Hub has none; same question); the public
website calendar block (website plan); multi-step approval chains (only "suggest an event", approved by one editor);
Outlook/Microsoft 365 push.

## 2. What already exists (reuse, don't rebuild)

| Piece | Where | Use |
|---|---|---|
| Events with sign-ups, questions, capacity, price, campus, `visibility`, `published` | `events`, `event_signups` (migration 20), `server/routes/events.js`, `pages/events.js`, `member/events.js` | Becomes the calendar's event table (new columns). Sign-ups and payments unchanged |
| Search over events | `server/routes/search.js:54` | Moves to `calendarAccess` (F1) |
| Services from repeating service types | `services`, `service_types`, `routes/services.js` | Read live into per-campus Services calendars, never copied |
| Serving schedule | `assignments`, `/my/schedule` (`routes/services.js:673`) | Read live into each person's own view and feed |
| Teams and leaders; households | `teams`, `team_members.is_leader`; `people.household_id` | Team calendars, team rules, the families rule |
| Waiting accounts | `limitUnlinked` (`server/auth.js:170`, mounted `server/index.js:114`) | Already limits unconfirmed and unlinked accounts to public things; the calendar relies on it and adds no new route to its visitor list except as below |
| Campus scoping | `canCampus`, `campusFilter` | All writes, and the campus step of the see order |
| Switch granted only by full admins | `app_editor`, `site_editor` (`routes/setup.js:350, 405`, `WIDER_MSG`) | The `calendar_editor` switch copies this exactly (F9) |
| Area settings behind their own endpoint | `checkin_safety` pattern | Calendar settings |
| Notifications, push, email | `server/notify.js`, `push.js`, `mail.js` | Change notices; calendar-email verification |
| Announcements flag | `users.announce` | Needed to notify a whole calendar's audience |
| CSV | `server/csv.js` (`toCsv`) | CSV import parsing and every CSV output (F8) |
| Hashed tokens, rate limiter | `sessions`, `checkin_devices.token_hash`, `server/ratelimit.js` | Feed tokens, verification tokens, limits |
| Live-server check | `devLoginAllowed` (`server/devlogin.js`: `RENDER` or `NODE_ENV=production`) | Ignoring Google test overrides in production (F10) |
| Append-only record pattern | `checkin_events`, `server/checkin-events.js` | `gcal_runs` |

Absorbs roadmap **H10** (repeat, duplicate, .ics feed; room conflicts become phase 4).

## 2a. Multi-church (Steeple): how the design stays church-neutral

The owner's main concern. The rules this plan follows, so every Steeple church can use it as it is:

1. **Everything a church sets is its own data.** Calendars, levels, rules, team levels, person
   overrides, who may suggest, the calendar's name (`calendar_label`), week start and the Google choice
   live in that church's tables and `settings`. Nothing church-specific in code, defaults or wording.
2. **Starter templates are part of onboarding.** `server/calendar-templates.js` holds generic templates
   ("Small church", "Multi-campus", "Blank": neutral names such as Church-wide, Members, Staff, Youth,
   one calendar per campus, and the three levels). A new church picks one in its setup steps; applying it
   only inserts rows it then owns and can change. Templates never overwrite existing calendars.
3. **Simple by default.** Calendar → Settings opens on Levels, Teams and People. Calendars and their
   rules, the sensitive flag, suggestion roles and Google sit under **Advanced**. A one-campus church
   never sees campus controls.
4. **Google is optional and per church.** With nothing set up, a church uses the phone links only and
   loses nothing else. Today each church's copy of the Hub has its own key in its own environment. When
   Steeple hosts many churches in one service, each church gets **its own service account (or Cloud
   project)**, its id in that church's settings and its key in the platform's secret store, so a leaked
   key, a quota limit or a suspended account affects one church only (security finding F16). Recorded in
   [mobile-and-multichurch](../mobile-and-multichurch/plan.md) as a requirement, not built now.
5. **Phone links need no setup**: the address is on the church's own host, so it keeps working under
   the database-per-church path.
6. **New tables hang off people, users, teams, campuses and events**, all data access goes through the
   `db` given to the router, and the sync job takes `db`, so a per-church database (or a `church_id`)
   fits without redesign.
7. **Time zones come from each campus**, never a fixed zone (tech-debt #25 is fixed in PR 1).

## 3. Data model

One migration per PR that needs it, **appended at the next free number at build time** (53 is likely
taken by account deletion; the held Mux archive #163 needs one too; the `database-engineer` confirms).
All additive. New tables hang off existing roots so a future `church_id` has a home.

### V1 PR 1: calendars and events
- **`calendars`**: `id`, `name` (≤ 60), `color`, `description`, `campus_id` (NULL = church-wide; SET
  NULL), `team_id` (the team this is the calendar of; CASCADE; unique where set), `kind` (`events` |
  `services` | `team`; `busy` reserved for phase 3), `audience` (see definitions below), `sensitive`
  0/1 (left out of "Everything" unless named, and off by default in phone links; it does **not** keep a
  calendar off Google, which is chosen per calendar), `sort`, `archived`, `created_at`.
- **Audience, defined carefully (F5):** `public` = anyone, signed out included (the app's and later the
  website's public calendar). `members` = any signed-in account that is **not waiting** (waiting accounts
  never reach these routes: `limitUnlinked` treats them as signed out). `rules` = only the see-rules and
  levels decide. There is **no "everyone" subject in rules**; "everyone" means `audience = public`.
- **`calendar_rules`**: `calendar_id` (CASCADE), `action` (`see` | `add`), `subject` (`role` | `team` |
  `team_leaders` | `team_families` | `campus` | `level`), `value`. PK on all four. (`add` rows are not
  used while adding is the Calendar editor permission; kept so a church could later narrow an editor to
  some calendars under Advanced.) `team_families` =
  people in the same household as a member of team X (families of the youth group see Youth); it gives
  sight of that calendar only, never names of the children on the team.
- **`events.release_id`** and the `calendar_releases` / `calendar_release_teams` tables (section 4a)
  are created in PR 1's migration so the access check exists from the start; their screens come in PR 1b.
- **`users.calendar_editor`** INTEGER 0: the **Calendar editor** switch (owner decision 2 Dec). Added in
  PR 1 because PR 1 replaces today's staff-only event editing.
- **`events` new columns** (defaults keep today's rows valid): `calendar_id` (the **home** calendar; SET
  NULL), `status` (`live` | `draft` | `suggested` | `declined` | `cancelled`), `suggested_by` (user, SET
  NULL), `review_note` (≤ 280), `private` (`''` | `busy` | `hidden`), `kind`
  (`event` | `closure` | `away` | `rental`), `rrule TEXT ''`, `recur_until TEXT ''`, `copy_rule`
  (`weekday` | `date` | `easter` | `''`), `easter_offset INTEGER`, `notes TEXT ''` (editors only),
  `source` (`hub` | `import` | `csv`), `import_uid TEXT ''`, `seq INTEGER 0`, `updated_at`,
  `series_of` (SET NULL; "this and following" splits). Indexes on `import_uid` (where set) and
  `recur_until`.
- **`event_calendars`**: `event_id` (CASCADE), `calendar_id` (CASCADE): the other calendars an event
  also appears on.
- **`event_people`**: `event_id` (CASCADE), `person_id` (CASCADE): people who see a private event's
  details. Merge list.
- **`event_exceptions`**: `event_id` (CASCADE), `on_date`, `skip`, `cancelled`, `starts_at`, `ends_at`,
  `title`, `location`. PK `(event_id, on_date)`.
- **Legacy flags kept honest (F1, rollback safety):** `events.published` is set to 1 **only** while
  the event is `live` and its home or another calendar it is on has audience `public` or `members`;
  `visibility` mirrors public/members. So if the code is rolled back, the old routes can never show a
  team-only, private or sensitive event.
- **Migration data (inserts only):** calendars "Church events" (public) and "Members" (members); each
  existing event gets the matching home calendar and `status` from `published`/`archived`; one Services
  calendar per active campus (audience members); levels are created in PR 2. Nothing existing is
  changed except setting the new columns.

### V1 PR 2: levels and overrides
- **`calendar_levels`**: `id`, `name` (≤ 40), `everything` 0/1 (every **non-sensitive** calendar;
  sensitive ones only if listed by name), `my_teams` 0/1, `sort`. Listed calendars are
  `calendar_rules` rows with `subject = 'level'`.
- **`team_calendar_levels`**: `team_id`, `level_id` (both CASCADE). The bulk setting.
- **`calendar_person_rules`**: `person_id` (CASCADE), `calendar_id` or `level_id`, `effect` (`allow` |
  `deny`), `note` (≤ 120), `set_by`, `set_at`. Keyed on the person. Merge list.
- **Settings keys** (per church, behind `PUT /calendar/settings`, not in `SETTINGS`):
  `calendar_default_level` (seeded to the template's "Church-wide only" level; **default level is
  church-wide only**, F5), `calendar_label`, `calendar_week_start`, `calendar_suggest_roles` (default
  leaders and staff), `calendar_campus_mode` (`all` = members see every campus's calendars, the
  default; `own` = members see church-wide plus their own campus's; the owner wants to be able to
  change this later, so it is a setting, not code).

### V1 PR 3: feeds
- **`calendar_feeds`**: `id`, `user_id` (CASCADE), `token_hash` (sha256, UNIQUE), `hint` (last 4
  characters), `label`, `include_serving` 1, `include_sensitive` 0, `created_at`, `last_used_at`,
  `use_count`, `revoked_at`, `revoked_by`, `revoke_reason`. Max 5 live per account.

### V1 PR 4 (import) and V1 PR 5 (notices)
- **`calendar_imports`**: `id`, `user_id` (CASCADE), `created_at`, `expires_at` (24 h), `kind`,
  `preview` JSON (capped), `committed_at`. Previews belong to the uploader only.
- **`event_notices`**: `event_id`, `sent_by`, `sent_at`, `what` (`cancelled` | `changed`),
  `to` JSON (`teams`, `signups`, `audience`), `count`. For "who was told".

### V2: Google
- **`calendar_people`**: `person_id` PK (CASCADE), `calendar_email`, `verified_at`, `google_live`,
  `updated_at`, `updated_by`. Merge list.
- **`calendar_email_tokens`**: `token_hash` PK, `person_id`, `email`, `expires_at` (24 h), `used_at`.
- **`gcal_calendars`** (`calendar_id`, `google_id`, `synced_at`, `error_code`), **`gcal_events`**
  (`event_id`, `on_date`, `google_id`, `hash`, `etag`, `synced_at`), **`gcal_shares`** (`calendar_id`,
  `person_id`, `email`, `role`, `acl_id`, `synced_at`), **`gcal_runs`** (append-only, triggers refuse
  UPDATE/DELETE: counts and error codes only, never emails).

### Later
- Phase 3, private whole calendars for appointments: `calendars.kind = 'busy'`, `owner_person_id`.
- Phase 4, rooms: new `facilities` and `event_facilities` (the name `rooms` is kids' check-in rooms).

## 4. Permission model

### Who may **see** a calendar, in this order (first answer wins)
0. **Unreleased events** (section 4a) are removed first for everyone except planners of their batch;
   nothing below can show them.
1. **Signed out, or a waiting account** (already treated as signed out by `limitUnlinked`): only
   `audience = public` calendars, and only `live` non-private events on them.
2. **Admin or `calendar_editor` with no campus limit:** every calendar (private
   events still show only "Busy" unless they are allowed its details, below).
3. **Person "deny"** for this calendar: hidden. Beats everything below. Their own serving and their own
   sign-ups are never hidden.
4. **Person "allow"**, or a level given to the person: shown.
5. **Audience** `public` or `members`: shown.
6. **See-rules:** `role` (that role or higher), `team`, `team_leaders`, `team_families`, `campus` (home
   or serving campus): any match shows it.
7. **Levels:** union of the levels of every team the person is on, else `calendar_default_level`.
   `everything` = all non-sensitive calendars; `my_teams` adds their teams' calendars; listed calendars
   added. Most generous wins.
8. Otherwise hidden.
9. **Campus step (F2), applied after 4 to 7:** for a campus-limited account, a `rules`-audience calendar
   with a campus outside its list is removed, and events with such a campus are removed from any
   calendar. Public and members calendars are not removed (any member sees them anyway).

**An event** is shown if any calendar it is `shown` on (home included) is visible and it is `live` or
`cancelled` (drafts only to editors; suggestions only to editors and the person who suggested it).
**Private** events show as "Busy" (time only) or not at all (`hidden`); their details go **only** to
the editor who made the event, its `event_people`, and admins with no campus limit. Other editors see
"Busy" and cannot open or change it. (So a pastor who keeps counselling appointments needs the editor
switch, or asks an editor to add them as Private with the pastor named.) **Event detail lists only the calendars the
viewer can see** (F13). **Notes** go only to editors (F14).

**One function decides:** `calendarAccess(db, user)` in `server/calendar-access.js` returns the
visible and addable calendar ids and an `eventVisible(event)` helper. **Every** route that returns
events uses it (F1): `GET /events`, `GET /events/:id`, sign-ups (`POST /events/:id/signups`,
`/event-signups/*`), `GET /admin/events`, `/admin/events/:id`, `/admin/events/:id/signups`,
`signups.csv`, admin sign-up add and cancel, `search.js`, dashboard and Home widgets that list events,
the new calendar routes, the feed and the V2 sync. Each gets a test that a hidden event is 404 and
absent from lists.

### Who may **add, edit, cancel** (owner decision, 2 Dec: exclusive)
- **Only Calendar editors** add, edit, cancel, delete, duplicate, copy a year and send change notices:
  admins, plus accounts an admin has given the **Calendar editor** switch (`users.calendar_editor`).
  Not all staff, and not team leaders by default. The switch is granted only by admins with no campus
  limit (the `app_editor` rule). A campus-limited editor works only on events at their campuses and on
  calendars of their campuses; church-wide events need an editor with no campus limit.
- **Everyone else may at most suggest.** Staff and team leaders (who may suggest is a church setting,
  `calendar_suggest_roles`, default "leaders and staff") fill in the same editor; it saves as
  `suggested`, visible only to them and to editors. Editors see a **Suggestions** list (badge on the
  menu), can change anything, choose the calendars, then **Approve** (goes `live`) or **Decline** with a
  short note. The person who suggested it is notified either way. Suggestions are rate-limited (20 a day
  per account) and audited.
- **Sign-ups, questions and price** are part of editing, so they need the editor switch too. Seeing an
  event's sign-up list stays staff-only (as today) plus editors, and behind `eventVisible`.
- **What changes for today's users:** today any staff member edits Events. After PR 1 only admins and
  editors can. Before PR 1 is deployed the owner names who gets the switch (answered: the office admin, A1); the deploy plan
  lists them so nobody is surprised.

### Who may change calendar settings (F9; owner decision 2 Dec)
**Admins and Calendar editors** (one switch, `calendar_editor`, for both editing and settings; there
is no separate settings switch). The switch is granted only by admins with no campus limit (same
`WIDER_MSG` rule as `app_editor`); every admin has it automatically. A campus-limited editor manages
only calendars at their campuses and never church-wide calendars, levels, the default level, the campus
setting or the Google source. "Preview as person" and revoking someone's feeds need that person to be
**in reach** (`canCampus` on their campus). Everything audited: `calendar.create/update/archive`,
`calendar.rule`, `calendar.level`, `calendar.team_level`, `calendar.person_rule`,
`calendar.preview_as`, `calendar.settings`, `calendar.source`, `calendar_editor` grant/remove (in
`user.update`).

**Where:** a **Settings area inside the Calendar section** (`#/calendar/settings`) is the one home for
everything calendar-related: Levels, Teams, People, Calendars, Editors, Google source (Phase 0) and,
later, Import and Google sync. Main Settings keeps a single "Calendar settings" link to it.

**This is a permission change** and needs the owner's approval (given 2 Dec for the editor model).

## 4a. Releases: planning events in private, then releasing them (senior pastor, 2 Dec)

**The need.** Staff enter next year's events early (all of 2027, say). They stay hidden from everyone
except a planning group until a release date and time; then they appear by the normal rules, in feeds
and Google at the same moment. Built for any church: names, dates and teams are data.

**Model.**
- **`calendar_releases`**: `id`, `name` (≤ 60, "2027 calendar"), `release_at` (local
  `YYYY-MM-DDTHH:MM` in the **church time zone**, a new setting `calendar_timezone` that defaults to the
  first campus's zone; fixes tech-debt #25 for this), `released_at` (UTC, NULL until released),
  `announce` 0/1, `announce_title`, `announce_body`, `announcement_id` (the scheduled announcement, if
  any), `created_by`, `created_at`, `updated_at`.
- **`calendar_release_teams`**: `release_id` (CASCADE), `team_id` (CASCADE): the **planning group**.
  New batches are pre-filled from the setting `calendar_planning_teams` (team ids; Meadowbrook sets
  Pastoral, Operations, Strategic) and can differ per batch.
- **`events.release_id`** (FK, **RESTRICT**): a batch with events can't be deleted by accident; "Delete
  this release" asks whether to delete its events or move them to another unreleased batch. A repeating
  series belongs to one batch as a whole.
- **Unreleased** = `release_id` is set and that release's `released_at` is NULL.

**Who sees and edits an unreleased event.** Only: members of that batch's planning-group teams, the
person who created the batch, and admins with no campus limit. **Not** other Calendar editors, not staff
by role, not people with "Everything" (owner question R3). For them the event does not exist.
Planning-group members may **view, add, edit and delete** events in that batch while it is unreleased,
even without the Calendar editor switch: an explicit grant per batch, set only by Calendar editors and
admins, which fits "editing is exclusive". Campus-limited planners edit only events at their campuses.
Once the batch is released the grant ends: they keep normal visibility, and only Calendar editors edit.
Moving an event out of a batch (making it live early) is for Calendar editors in the planning group or
admins.

**One check, everywhere.** `calendarAccess` gets an `unreleased` test that runs **before** every other
step of the see order: an unreleased event is invisible unless the viewer is a planner of its batch.
Because every path already goes through `calendarAccess` (F1), that one test covers Hub lists and
detail, `/events` and `/events/:id` (404), `/admin/events*`, sign-ups (refused: an unreleased event takes
no sign-ups), search, Home and glance cards (counts too), the member app, ICS feeds, suggestions'
duplicate hints, the V2 Google sync (unreleased events are never queued), notices ("Cancel and
notify" is refused for unreleased events with "This event hasn't been released yet"), copy-year and
import previews. The legacy `published` flag stays 0 while unreleased (rollback safety).

**Release.**
- A background job (every minute, takes `db`, `running ||= …` guard) releases any batch whose
  `release_at` has passed in the church time zone: one transaction sets `released_at`, sets each event's
  legacy flags per the F1 rule, bumps `seq`, and audits `calendar.release.released` with the count.
  Feeds show the events on their next fetch; the V2 sync picks them up on its next run (within about two
  minutes); Home and the app show them at once.
- **"Release now"** and **"Change date"** for Calendar editors and admins (a date in the past means
  release now, after a confirm). A **day-before reminder** goes to the planning group and the creator
  with a "What will become visible" preview (counts per calendar and per audience).
- **One optional announcement** per batch (owner question R1): when ticked, the Hub creates an ordinary
  **scheduled announcement** at the release time through the existing announcements feature (so it
  needs the Announcements switch or an admin); "Change date" moves it; releasing early sends it then;
  deleting the batch cancels it. **No per-event notices** are sent for a bulk release.

**Fit with the other steps.** Copy-year and import create their events **directly into a new or
chosen unreleased batch** (the default when the target year is in the future). The event editor gets a
"Release" field (None, or an unreleased batch the person plans). Phase 0 is not affected: the "From
Google" copy is Google's and has its own visibility; during the gap, Phase 0 keeps showing MBC.

**Audit:** `calendar.release.create/update/date/teams/delete/released/release_now`,
`calendar.event.*` with the release id, announcement scheduled/moved/cancelled.

**Placement and size (smallest path).** The `release_id` column and the `unreleased` test go into
**PR 1**, so the route-by-route audit is done once (about 3 hours). The batch screens, the job, Release
now / Change date, the reminder and the announcement are **PR 1b**, right after PR 1 (about 12 to 16
hours). Then, because the aim is to enter 2027 soon, **PR 4 (import and copy-year into a batch) moves
up to follow PR 1b**, before levels (PR 2) and phone links (PR 3) (owner question R4). Honest timing:
none of this can be built and deployed by **15 Dec 2026**; for the 2027 calendar this year, Google
stays where it is entered and Phase 0 shows it to staff meanwhile. The release feature is ready for the
next planning round, or for 2027 if the owner sets a later release date.

## 5. Routes (one new router, `server/routes/calendar.js`; `events.js` keeps public event and sign-up routes)

| Route | Guard |
|---|---|
| `GET /calendar?from&to&calendars&campus` occurrences (window ≤ 400 days), services, own serving and sign-ups | signed in, not waiting; `calendarAccess` |
| `GET /calendar/calendars` visible calendars with `can_edit`, `can_suggest`, grouped (My teams, Church, Campus) | same |
| `POST/PATCH/DELETE /calendar/events/:id` (scope `this`/`following`/`all`), `POST …/duplicate` (never copies `import_uid`, sign-ups or payments; F15), `POST …/cancel`, `POST …/notify` | `requireCalendarEditor` + `canCampus`; private events only for those allowed their details; notifying the whole audience also needs `announce` |
| `POST /calendar/suggestions` (same body as an event; saved as `suggested`), `GET /calendar/suggestions` (editors: all in reach; others: their own), `POST /calendar/suggestions/:id/approve|decline` | suggest: roles in `calendar_suggest_roles`, rate-limited; approve/decline: `requireCalendarEditor` |
| `/calendar/admin/*` calendars, rules, levels, team-levels, person rules, `PUT /calendar/settings`, `POST /calendar/admin/template`, `GET /calendar/admin/preview?person_id` | admins and Calendar editors (F9) (F9) |
| `GET/POST /calendar/feeds`, `DELETE /calendar/feeds/:id`, `DELETE /calendar/admin/people/:id/feeds` | own account (waiting accounts refused, F11); admins for people in reach |
| `GET /cal/:token.ics` (outside `/api`; no session, no `x-mb`) | token only (section 9) |
| `POST /calendar/import/ics|csv` (own body limit, F8), `GET /calendar/import/:id`, `POST /calendar/import/:id/commit`, `POST /calendar/copy-year` (preview, then commit) | Calendar editors with no campus limit; rights re-checked on commit |
| V2: `GET/PUT /me/calendar-email`, `POST /calendar-email/confirm` (POST with token), `PUT /calendar/admin/people/:id/calendar-email`, `GET /calendar/admin/google`, `POST …/google/sync-now`, `POST …/google/turn-off` | person themselves; unrestricted calendar admin (F3) |

All non-GET need `x-mb`.

## 6. Screens (phone first; `ui-ux-specialist` designs before build)

- **Calendar** page (Hub sidebar, and a member-app tab or Home card): phone default is an **agenda**
  (Today, This week, next 60 days), month grid on wide screens. Filter sheet with **campus defaulting to
  the person's home campus** (hidden in a one-campus church), then groups **My teams**, **Church**,
  **Campus**. Cancelled events struck through with "Cancelled". Private events as "Busy".
- **Event sheet:** when, where, the calendars **you** can see, teams, repeat in words, Edit.
- **Event editor** (full-screen on phones; Calendar editors. Others get the same form titled **Suggest
  an event**, with a "Send to the calendar editors" button and without Private, notices or price):
  title, kind (Event, Closure, Away, Rental), date/time or all
  day, campus, location, **Home calendar**, **Also show on** (chips), **Teams**, **Private** (Off / Show as busy / Hide) with **People who can see details**,
  **Repeat**, **Next year** (Same weekday / Same date / With Easter), notes (editors only), the line
  "Shown on: …", sign-ups (single events only). Repeating save asks "Only this one / This and following /
  All". A Rental's renter details live in notes, never in feeds.
- **Suggestions** (editors; badge on the Calendar menu): each suggestion opens in the editor with
  Approve and Decline (with a short note); the person who suggested it is told either way.
- **Cancel or change and notify** (editors): one button on the sheet: Cancel this event (or occurrence) / I
  changed it, then "Tell: its teams · people signed up · everyone who can see it (needs Announcements)"
  with a short message. Uses `notify()` (inbox, push, email per each person's settings); sign-ups by
  email from the existing sign-up email path. No notice when an event is added (held off by the owner).
- **Calendar → Settings** (`#/calendar/settings`; admins and Calendar editors; main Settings links
  here): opens on **Levels**, **Teams** (every team with a level dropdown: the bulk step), **People**
  (search, effective calendars with "why", allow/deny, preview as, feeds), **Calendars**, **Editors**
  (who has the switch; changed only by full admins); **Advanced**: see-rules, sensitive flag, campus
  setting, who may suggest, templates, Import, **Google source** (Phase 0) and V2 Google sync.
- **More → My calendar on my phone**: buttons "iPhone / iPad" (`webcal://`), "Google Calendar /
  Android", "Copy link", refresh honesty line, links with "last used" and Turn off; a sensitive-calendars
  switch with a warning ("anyone who gets this link sees these too"). V2: "Live updates through Google"
  with the calendar-email step.

## 7. Recurrence and copy-year (hand-written, no dependency)

- Stored as a small RRULE subset in local wall time of the event's campus zone (DST never moves a
  7 pm meeting). Supported: `FREQ=DAILY|WEEKLY|MONTHLY|YEARLY`, `INTERVAL`, `BYDAY` (weekly days;
  monthly `2TU`, `-1SU`), `BYMONTHDAY`, `BYMONTH`, `UNTIL` (inclusive) or `COUNT`; exceptions in
  `event_exceptions`. Unsupported rules (`BYSETPOS`, `BYWEEKNO`, `BYYEARDAY`, hourly, `RDATE`) are flagged
  on import with an offer to bring in 24 months as single events.
- `server/recur.js`: `parseRule`, `formatRule` (plain English), `expand(event, exceptions, from, to,
  cap)`; cap 1,000 per series per request; open-ended series stop at 5 years. Pure; dates passed in.
- **Copy-year** (`server/copy-year.js`, pure): series keep their rule with dates moved; single events
  follow `copy_rule`: **same weekday** of the same week of month (default), **same date** (Christmas
  Eve), or **Easter-relative** (Easter computed in code, about 20 lines; Good Friday = -2). **Flagged for
  a look:** 5th-weekday dates, events within two weeks of Easter with no rule, a weekday that lands on a
  closure, events from import with no rule. Events with sign-ups or a price are copied as **draft**,
  without sign-ups.
- Size: recurrence about 250 lines, copy-year about 120, plus about 400 lines of tests.

## 8. Services, serving and sign-ups (automatic)

- **Services** on each campus's Services calendar, read live from `services`.
- **Serving** appears only in the person's own view and feed: "Serving: Sound, 9:00 service, Howard"
  with "Check the Hub app for changes" in the description. **Pending requests** show as `TENTATIVE`
  ("Asked to serve: reply in the app"); declined ones drop off. The Hub has no separate call time, so the
  service's start time is used (section 16, open question 7).
- **Events the person signed up for** (confirmed sign-ups linked to their account) are included even if
  the calendar is otherwise outside their level.
- A parent's feed never contains their children's serving or check-ins, and no feed contains child
  names, allergies or medical details.

## 9. ICS feed design (V1 PR 3)

- **Address:** `https://<hub>/cal/<token>.ics`; token 32 random bytes base64url, stored only as
  SHA-256, shown once. `webcal://` for Apple; Google's add-by-URL link for Android.
- **Each fetch re-checks the account:** inactive, deleted, waiting, revoked or unknown token all give
  **404, empty body**. **Waiting accounts can't create feeds** (F11). **Link changes revoke** (F12): an
  admin linking, unlinking or re-linking the account, a person merge, deactivation and deletion revoke
  all its feeds (reason recorded).
- **Content:** what `calendarAccess` allows, 60 days back to 18 months ahead, plus serving and sign-ups.
  Sensitive calendars **off by default** (F4). Occurrences expanded into single `VEVENT`s (UID
  `e<id>-<date>@<host>`, `SEQUENCE` from `seq`), UTC times from the campus zone via `Intl` (no
  `VTIMEZONE`), all-day as `VALUE=DATE`, `STATUS:CANCELLED` for cancelled, `TENTATIVE` for pending
  serving. Private events: `SUMMARY:Busy`, `CLASS:PRIVATE`, nothing else (or left out when `hidden`).
- **Writer safety (F6):** `server/ics.js` builds every property from an **allow-list** (VCALENDAR:
  VERSION, PRODID, CALSCALE, METHOD, X-WR-CALNAME, REFRESH-INTERVAL, X-PUBLISHED-TTL; VEVENT: UID,
  DTSTAMP, DTSTART, DTEND, SUMMARY, LOCATION, DESCRIPTION, URL, STATUS, SEQUENCE, CLASS, TRANSP); text
  values have CR and CRLF turned into `\n`, control characters and Unicode bidi controls (U+202A–202E,
  U+2066–2069) stripped, `\ ; ,` escaped, lines folded at 75 octets without splitting a character. URL
  only `https://` to the Hub. Golden-file tests including hostile titles. About 150 lines.
- **Never in a feed:** notes, sign-up lists, names of attendees, emails, phones, renter details, child
  information.
- **Headers:** `text/calendar; charset=utf-8`, `Cache-Control: private, max-age=300`, `ETag` and 304,
  `Referrer-Policy: no-referrer`, `X-Robots-Tag: noindex`.
- **Limits (F13):** **per token**, 60 fetches an hour (429 after); a looser per-address limit only to
  blunt guessing; 5,000 events cap; `last_used_at` written at most every 10 minutes.
- **Token-in-logs risk (F16), documented in security.md:** the token is in the URL, so it can appear in
  Render's request log, Cloudflare logs, Google's fetcher and phone backups. Our code logs the feed id
  only. Mitigation: personal, revocable, "last used" visible, revoke on link changes, admin revoke-all.
- **Honest refresh text:** iPhone 5 to 60 minutes; Google Calendar and Android 8 to 24 hours; urgent
  changes go by "Cancel or change and notify", not by the calendar alone.

## 10. Google live sync for leadership (V2; needs owner approval)

### What today's setup tells us
MBC is shared read-only with about 8 people, all on **personal** addresses (7 Gmail, 1 Yahoo), none on
church Workspace accounts. So live sync must share with **any Google account**. A Yahoo address can't
receive a Google share that reaches a phone: that person makes a free Google account with their Yahoo
address, or uses the V1 phone link. People reading MBC through its "secret iCal address" refresh
slowly, a likely cause of today's mismatch; the cutover resets that address.

### Design: one-way, Hub to Google, read-only shares
- **Recommended (option A): a service account that owns the calendars itself**, with no domain-wide
  delegation. The Hub creates one Google calendar per Hub calendar chosen for live sync, writes events,
  and shares each as `reader` with each eligible leader's **verified calendar email**. Leaders click
  Google's "shared with you" email once. Because every share is read-only, **nobody can edit in Google**;
  a drift check overwrites anything changed anyway and counts it.
- **What goes to Google (owner decision, 2 Dec; replaces the review's whole-calendar ban in F4):** any
  calendar the church ticks for live sync, ordinary team calendars included (Pastoral team **meetings**
  sync with their titles). **Private events go only as "Busy"** (time, no title, place or description);
  `hidden` private events don't go at all. Pastoral counselling and similar items are entered as Private
  events, not kept off Google by banning a whole calendar. Notes, sign-ups and serving never go.
- **In plain words for the church:** Google (the company) stores a copy of whatever is synced, as it
  already does for MBC. **No other person can see those calendars unless the Hub shares them with
  that person**, and the Hub removes a share as soon as someone should no longer see it. Each calendar
  in Calendar → Settings → Google shows "Shared with N people" and the list.
- **Who gets shares:** people whose levels or person rules give the calendar, on a team whose level is
  marked "Live through Google" (or a person override), with a verified calendar email, who opted in.
- **Calendar email (F3):** separate from the profile email, set **only by the person** or by an
  **unrestricted Calendar editor or admin** (who may sit with someone to set it up; the link still goes to that
  address and the person clicks it). Changing it clears verification and **unshares the old address** on
  the next run. Verification tokens: single use, 24 hours, bound to person and email, stored hashed,
  confirmed by a **POST** from the page the link opens (so mail scanners can't confirm). Rate-limited
  (3 sends an hour per person), audited (`calendar_email.set`, `.verify`, `.clear`), and the person is
  notified of every change.
- **Events** pushed as single occurrences, 60 days back to 18 months ahead; never notes; no serving.

### Options (open question 8, V2)
| Option | Workspace admin must | Pros | Cons |
|---|---|---|---|
| **A. Service account owns the calendars (recommended)** | Nothing in the Admin console. Whoever controls the church's Google login (not known yet; only needed for V2), plus a backup person, creates a free Cloud project, enables the Calendar API, creates the service account and a key | Can touch only its own calendars; no consent screen, verification or expiring tokens; not tied to a staff login | Calendars aren't in the church's Workspace (can be shared to the church account as reader) |
| B. Domain-wide delegation impersonating one dedicated Workspace user | Admin console → Security → API controls → Domain-wide delegation with the client id and scope `…/auth/calendar`; create the user; Calendar sharing → "Share all information, but outsiders cannot change calendars" | Calendars inside Workspace | A leaked key can act as **any** domain user for calendars |
| C. "Connect Google" as a church account (like Drive) | Sharing setting as B; sensitive scope needs Google verification or tokens expire weekly | Familiar screen | Full access to all that account's calendars; fragile |

**Key and scopes (F10):** key in Render env var `GOOGLE_CALENDAR_SA_KEY` (base64 JSON) only. Parsed once
in a try block, checked for `type`, `client_email`, `private_key`; any failure reports "key not
usable" and never echoes any part of it. Only Google **error codes** and HTTP statuses are stored or
shown. Scope: `calendar.app.created` if the build spike shows it covers sharing; otherwise `calendar`,
which on option A reaches only the service account's own calendars. Test overrides
(`MB_GOOGLE_CALENDAR_API`, `MB_GOOGLE_TOKEN_URL`) are **ignored on a live server** (`RENDER` or
`NODE_ENV=production`, as `devLoginAllowed`). JWT signed with `node:crypto`, about 40 lines.

**Multi-church (F16):** one platform service account owning every church's calendars would make one
key a single point of failure for all churches and share one quota. Before multi-church: a service
account (or project) per church, its id kept in that church's settings, the key in the platform's
secret store. Recorded for `plans/mobile-and-multichurch`.

### Sync engine (`server/gcal.js`, background job taking `db`)
- Every 2 minutes and 10 seconds after a change. **Order in every pass (F7): unshares first**, then
  ACL reconcile (list each calendar's ACL from Google and remove anything not desired, including shares
  someone added by hand), then calendars, then events.
- **Unshare triggers:** leaving a team; the team's level changed or losing "Live through Google"; a
  level losing the calendar; a person deny, or an allow removed; calendar email changed, cleared or
  unverified; opting out; account deactivated, deleted, unlinked or re-linked; person archived or merged;
  campus or role change that removes access; calendar archived or removed from sync;
  the integration turned off.
- **Rate limits:** ≤ 300 writes a run, about 5 a second; backoff 1, 2, 4 … 60 minutes per calendar on
  `rateLimitExceeded`, 429 or 5xx; 404/410 on an event re-creates it. An address with no Google account
  is marked on the person and not retried until it changes.
- **Failure:** the Hub keeps working. Calendar → Settings → Google shows last sync and error codes;
  Settings → Checks has a line. **A failed unshare alerts admins at once** (notification and Checks
  red); other failures alert after 60 minutes.
- **"Turn off and remove all shares":** one confirmed action that stops sync and removes every share
  (then optionally deletes the Google calendars). The `devops-engineer` writes the runbook, including
  the last resort (disable the key in the Cloud console).
- **Audit:** `gcal_runs` (counts, error codes) and `audit_log` per share, unshare, turn-off, sync-now,
  key status change; ids only.

## 11. Import and bulk entry (V1 PR 4)

- **Google export (.ics) upload** and **CSV** (title, date, start, end, all day, home calendar, also
  show on, teams, campus, location, repeat in words, description; template file offered).
- **Parser (F8), `server/ics.js` `readCalendar`, about 250 lines:** per-route body limit 2 MB; at most
  5,000 events, 200 properties per event, 8 KB per value, 75 unfolded lines per property; unknown
  components skipped. **Dropped:** `ATTENDEE`, `ORGANIZER`, `ATTACH`, `X-ALT-DESC` and every other
  `X-` property; text kept plain. **Flagged in the preview:** `CLASS:PRIVATE`/`CONFIDENTIAL` events
  (default to Private), events whose description or location holds a meeting link (Zoom, Meet, Teams),
  unsupported rules, duplicates.
- **Preview:** grouped by series, with calendar/team dropdowns and "apply to all titles containing …"
  (e.g. "Team" → that team). **A manual mapping pass is expected:** Google's export file does **not**
  include colour labels, so the green "Team Meetings" colour can't be read; titles and the office's
  choices do the work. Previews belong to the uploader, expire after 24 hours, and save nothing.
- **Commit:** one transaction; **rights re-checked** at commit. A row with an `import_uid` that matches
  an existing event **updates it only if the importer may edit that event**, else it is skipped and
  listed. Audited with counts. Any CSV the Hub writes goes through `toCsv`.
- **Duplicate and Copy year** as in section 7, previewed before saving.
- **Effort, honestly:** QA times a made-up year of 200 series. Expect the first MBC import to take the
  office **two to four hours** including the mapping pass; copy-year in later years under an hour. The
  number is replaced with the measured one after QA.

## 12. Church operations (architect's draft plus the church-operations review)

- **The office's yearly entry** is the make-or-break workflow; copy-year rules (section 7) and the
  import preview exist for it.
- **Timing for 2027 (owner, 2 Dec):** 2027 is probably already in MBC; it is imported later, when PR 4
  lands, from the Phase 0 copy. Until then staff see MBC inside the Hub through Phase 0.
- **Cutover day:** import, then **freeze MBC** the same day (rename "MBC (old: use the Hub)", reset its
  secret iCal address, remove the 8 shares), and send the phone guide that day (`training-writer`).
  **The 8 current MBC viewers get no level automatically** (owner, 2 Dec): staff assign levels later in
  Calendar → Settings → People or Teams. Until then they see what the default level gives. Gmail users
  are told how V2 will reach them; the Yahoo user is offered the two options.
- **Team meetings:** each series tagged with its team; team members see their own; staff with
  "Everything" see all; no invites, as today.
- **Only Calendar editors add and edit** (owner decision). Team leaders and staff **suggest** events;
  the editors approve. Editors should answer suggestions within a few days, or leaders will go back to
  texting the office: the Suggestions badge and a weekly reminder to editors help.
- **Cancellations and changes** are where calendars fail people: cancelled stays visible struck
  through, and the notice goes to teams and sign-ups in one tap; whole-church notices need
  Announcements. Phone calendars lag, so the notice is what people actually see.
- **Closures and away days:** all-day Closure events (office closed, building closed) on church-wide
  calendars; staff Away days shown as Busy.
- **Rentals:** a Rental kind keeps renter details private. Clash warnings are phase 4 unless the owner
  says double-booking happens now (answered: A10).
- **Campuses:** members see both campuses (the `calendar_campus_mode` setting, so the church can switch
  to "own campus only" later); the filter starts on their home campus; one-campus churches never see
  campus controls.
- **Families:** the "families of team X" rule lets Youth or Kids parents see those calendars without
  being on the team; no child details anywhere in feeds.
- **Volunteers** get their serving on their phone (with "check the app" and tentative requests): likely
  the most appreciated part.
- **Small churches** pick "Small church": one campus, three calendars, two levels, five minutes.
- **Watch for:** too many calendars and rules. Settings opens on Levels/Teams/People; rules sit under
  Advanced; "why can Jo see this" answers questions.

## 13. Security controls (from the security review, F1 to F16)

| # | Sev | Control |
|---|---|---|
| F1 | High | Every event route, sign-ups and their CSV, search, Home widgets, feed and sync go through `calendarAccess`; a test per route. `published` set only for events on public or members calendars (rollback safety) |
| F2 | High | Campus filter applied after steps 4 to 7; step 2 is only admins or Calendar editors with no campus limit |
| F3 | High | Calendar email set only by the person or an unrestricted Calendar editor or admin; change clears verification and unshares; single-use, 24 h, person-and-email-bound tokens confirmed by POST; rate-limited, audited, person notified |
| F4 | High | **Changed by owner decision (2 Dec):** Private events go to Google only as "Busy"; ordinary team calendars (Pastoral team meetings included) may sync with titles, shared only with the people the Hub chooses; counselling-type items are Private events. Kept from F4: sensitive calendars off by default in feeds with a warning to turn on; excluded from "Everything" unless named. The `security-specialist` notes this as an accepted, owner-approved choice |
| F5 | Medium | Audiences defined (`public` = signed out too; `members` = signed in and not waiting); no "everyone" rule subject; default level "Church-wide only". Waiting accounts are already limited by `limitUnlinked` on milestone-1 |
| F6 | Medium | ICS writer allow-list, CR/CRLF converted, control and bidi characters stripped, folding; golden-file tests with hostile input |
| F7 | High | Unshares first each pass; ACL reconciled every run; failed unshare alerts at once; "Turn off and remove all shares" plus runbook; full trigger list (section 10) |
| F8 | Medium | Import drops ATTENDEE, ORGANIZER, ATTACH, X-ALT-DESC; flags private and meeting-link events; updates by UID only with edit rights; parser and body limits; uploader-only expiring previews; rights re-checked on commit; CSV out through `toCsv` |
| F9 | Medium | `calendar_editor` (editing and settings) granted only by unrestricted admins (like `app_editor`); preview-as and feed revoke need the target in reach; all audited |
| F10 | Medium | Key parsed safely and never echoed; only error codes stored; test overrides ignored on a live server; narrowest scope that works |
| F11 | Medium | Waiting accounts can't create feeds |
| F12 | Medium | Feeds revoked on link, unlink, re-link, merge, deactivation, deletion (account-deletion branch must call it) |
| F13 | Low | Feed rate limit per token; event detail lists only calendars the viewer can see |
| F14 | Low | Notes only to editors |
| F15 | Low | Duplicate doesn't copy `import_uid`, sign-ups or payments |
| P0 | High | Phase 0's secret iCal address is a credential to the whole MBC calendar: Render env var (option a) or write-only setting with an owner exception (option b); `https://calendar.google.com` only, no cross-host redirects; never logged, shown, audited or in errors; size and time limits; staff-only by default; reset at cutover |
| R1 | High | Unreleased events are removed by `calendarAccess` before every other rule; one test per path that an unreleased event is absent for a non-planner (Hub list and detail, `/events`, `/events/:id`, `/admin/events*`, sign-ups, search, Home and glance counts, member app, ICS feed, Google sync queue, suggestions, copy-year and import previews, Cancel and notify) and present after release |
| R2 | Medium | Event ids are sequential, so a non-planner can infer that some hidden event exists from a gap; nothing else is returned (same 404 as a missing event). Accepted as Low impact |
| R3 | Medium | Planning-group edit grant is per batch, set only by Calendar editors and admins, ends at release, audited; planners can't change the batch's date, teams or announcement |
| R4 | Medium | The release announcement goes through the existing scheduled announcements (Announcements switch or admin); it is cancelled if the batch is deleted and moved if the date changes |
| F16 | Low | Token-in-logs risk documented; multi-church service-account issue recorded; audit entries for feeds (`calendar.feed.create/revoke/revoke_all`), preview-as, email, Google actions |

## 14. Phases

| Phase | Contents | Size (agent hours) |
|---|---|---|
| **Phase 0 (PR 0)** | Read-only "From Google" calendar from MBC's secret address, polled every 15 minutes; Calendar page (agenda, month); `recur.js`; ICS reader; first `calendarAccess`; Calendar → Settings shell with Google source and who sees it (staff by default); Checks line | 25 to 35 |
| **V1 PR 1** (minus what Phase 0 built) | Migration (calendars, rules, event columns, event_calendars, event_people, exceptions, `users.calendar_editor`, starter rows); Calendar editor switch and suggestions; `release_id` and the `unreleased` check; `calendar-access.js` and **every existing event route and search moved onto it**; `recur.js`; calendar router (read, edit, duplicate, cancel, requests); services, serving and sign-ups read live; Private and Cancelled; kinds; Calendar page and editor; Events page folded in | 38 to 48 |
| **V1 PR 1b** | Releases (section 4a): batch screens, planning groups, release job, Release now / Change date, day-before reminder with preview, optional scheduled announcement, `calendar_timezone` | 12 to 16 |
| **V1 PR 2** | Levels, team levels, person rules, families rule, campus setting, Calendar → Settings (Levels/Teams/People/Editors/Advanced), preview-as, starter templates ("Small church", "Multi-campus", "Blank"; generic names) | 20 to 25 |
| **V1 PR 3** | Feeds, `ics.js` writer, `/cal/:token.ics`, My calendar on my phone, revoke-on-link-change | 12 to 15 |
| **V1 PR 4** | ICS and CSV import (the reader exists from Phase 0), "Bring these into the Hub" from the Phase 0 copy, copy-year with rules, cutover guide | 14 to 20 |
| **V1 PR 5** | Cancel (or change) and notify, `event_notices`. Notifying when an event is added is held off (owner, 2 Dec) | 6 to 10 |
| **V2** | Calendar email and verification, `gcal.js`, shares, ACL reconcile, drift check, turn-off, Checks line, runbook | 40 to 50 |
| Phase 3 | Private whole calendars for appointments | about 10 |
| Phase 4 | Facilities and clash warnings | 15 to 20 |

**Recommended order (owner question R4):** Phase 0 → PR 1 → PR 1b → **PR 4** (import and copy-year
into a release) → PR 2 → PR 3 → PR 5 → V2. Before PR 2, released events are visible by their calendar's
audience and see-rules only, which is enough for church-wide and staff calendars. PR 5 is small and can go before PR 4 if the owner wants notices sooner; it should land **before V2**
either way, because a notice reaches people faster than any calendar. Google setup (open question 8)
can happen in parallel with V1.

## 15. Steps (who does what)

| # | Step | Agent | Read-only? | Depends on |
|---|---|---|---|---|
| 1 | Check revision 4 still matches the request; phase order with Phase 0 first | `product-manager` | Yes | this plan |
| 2 | **Owner approval** of the plan and the open questions in section 16 (Phase 0 source, where the secret address lives, who sees it) | owner | | 1 |
| 2a | Phase 0 screens: Calendar agenda and month (read-only), Calendar → Settings shell with Google source | `ui-ux-specialist` | Design only | 2 |
| 2b | Phase 0 migration number; owner steps to copy MBC's secret address into Render (names only, never the value in chat or docs) | `database-engineer`, `devops-engineer` | Yes / ops docs (parallel) | 2 |
| 2c | Build Phase 0 | `senior-developer` | No | 2a, 2b |
| 2d | Security review of Phase 0 (secret handling, host allow-list, nothing logged, staff-only) → QA with a stand-in ICS server and a made-up calendar | `security-specialist` → `qa-engineer` | Review read-only | 2c |
| 2e | Final review, deploy plan; the owner adds the env var and deploys | `chief-architect`, `devops-engineer`, owner | | 2d |
| 3 | Screens: editor, cancel-and-notify, Calendar → Settings, phone links | `ui-ux-specialist` | Design only | 2 |
| 4 | Migration numbering across held branches; schema review for PRs 1 and 2 | `database-engineer` | Yes (parallel with 3) | 2 |
| 5 | Build PR 1 | `senior-developer` | No | 2e, 3, 4 |
| 6 | Security review of PR 1's diff (F1, F2, F5) | `security-specialist` | Yes | 5 |
| 7 | Test PR 1 (route-by-route access tests, recurrence, rollback flags, phone checks) | `qa-engineer` | Tests only | 6 |
| 7a | PR 1b (releases) → security review (R-rows in section 13) → QA, including the release job with a fixed clock | `senior-developer` → `security-specialist` → `qa-engineer` | | 7 |
| 7b | PR 4 moved here if the owner agrees (R4) | same | | 7a |
| 8 | PR 2 → security review (F9) → QA | `senior-developer` → `security-specialist` → `qa-engineer` | | 7 |
| 9 | PR 3 → security review (F6, F11 to F13, F16) → QA on a real iPhone and Android | same | | 8 |
| 10 | PR 4 → security review (F8) → QA with a made-up Google export; time the mapping pass | same | | 9 |
| 11 | PR 5 → QA | `senior-developer` → `qa-engineer` | | 10 (or after 7) |
| 12 | Final review of each PR | `chief-architect` | Yes | each QA |
| 13 | Deploy plan per PR (rehearsal, backup, rollback) | `devops-engineer` | Ops docs | 12 |
| 14 | Guides: office yearly entry and import, phone links, cutover message, leaders' Google step | `training-writer` | Guides only | 10 |
| 15 | V2: Cloud setup steps for the person who controls the church's Google login and a backup; env vars; turn-off runbook | `devops-engineer` | Ops docs | open question 8 |
| 16 | V2 build → security review (F3, F4, F7, F10) → QA against a stand-in, then a real test calendar | `senior-developer` → `security-specialist` → `qa-engineer` | | 15 |

Never two editing agents at once.

## 16. Decisions for the owner (plain words)

### Answered by the owner on 2 Dec

| # | Question | Answer | What the plan does |
|---|---|---|---|
| A1 | Who adds and edits events? | Only admins (automatically) and people given **Calendar editor**: the office admin to start | `users.calendar_editor`; section 4 |
| A2 | Who may suggest events? | Staff and team leaders | `calendar_suggest_roles` default leaders and staff |
| A3 | Is the Hub the only place to edit? | "I guess so": tentative yes; MBC becomes a read-only archive at cutover | Confirm on cutover day |
| A4 | 2027 timing | Probably already in Google; import it later | Phase 0 shows it meanwhile; PR 4 imports it |
| A5 | Who runs calendar settings? | Admins plus anyone with Calendar editor (no separate switch) | One switch for editing and settings; section 4 |
| A6 | Where do calendar settings live? | A **Settings area inside the Calendar section** for everything calendar-related; a link from main Settings | `#/calendar/settings` |
| A7 | Campus behaviour | As recommended (members see both campuses; campus-limited editors add only at their campus), and **changeable later** | `calendar_campus_mode` setting |
| A8 | Families rule | Yes | `team_families` see-rule |
| A9 | Notices | Notify on cancellations (and changes); **hold off** on notifying when an event is added | PR 5 without "added" notices |
| A10 | Rentals | As recommended: Rental events now with private details, clash warnings later | Phase 4 for rooms |
| A11 | The 8 current MBC viewers | **No levels automatically**; staff assign them later | Section 12 |
| A12 | Google: team calendars and privacy | Fine as long as only the people the Hub shares with can see them; Private events as "Busy"; counselling-type items as Private events | Section 10 |
| A13 | Who owns Google setup | **Not decided; deferred to V2** | Phase 0 uses the secret address, which needs no Google setup |
| A14 | Phase 0 | Wanted: show MBC in the Hub read-only first | Section 0 |
| A15 | Phase 0 source | MBC's secret iCal address, provided by the owner; reading only, never changing Google | Section 0 |
| A16 | Where the secret address lives | Render env var `MB_CALENDAR_SOURCE_URL`, pasted by the owner; never in chat | Section 0 |
| A17 | Scheduled release of planned events (senior pastor) | Wanted: hidden until a release date and time, visible and editable by Pastoral, Operations and Strategic until then | Section 4a, PR 1 + PR 1b |

### Still to decide
1. **Who sees "From Google"** in Phase 0? Not answered yet, so it starts as **staff and up**, and an
   admin or Calendar editor can change it in calendar settings at any time.
2. **R1, release announcement:** send one announcement at release time ("The 2027 calendar is now
   available")? *Recommend:* a tick box on each release, off by default, so each time is a choice.
3. **R2, planning group:** always Pastoral, Operations and Strategic, or chosen per release?
   *Recommend:* those three pre-filled from a setting, changeable per release.
4. **R3, other Calendar editors:** should Calendar editors who are not in the planning group (and
   staff with "Everything") see unreleased events? *Recommend:* no; only the planning group, the person
   who created the release and full admins.
5. **R4, order:** move import and copy-year (PR 4) up to right after releases, before levels and phone
   links, so next year can be entered sooner? *Recommend:* yes.
6. **Sensitive calendars:** which ones, if any, stay out of "Everything" and off phone links by default?
   *Recommend:* none at first.
7. **Leave out for now:** volunteer slots on events and a separate call time for serving?
   *Recommend:* leave out.
8. **For V2 only, later:** approve the free Google Calendar link (a service account that owns its own
   calendars), sharing to a "calendar email" each person confirms, and name who controls the church's
   Google login plus a backup. No answer needed until V1 is done.

Answered by the plan, not needing a decision: import maps by title (colours aren't in Google's export
file); which calendars sync to Google is ticked in Calendar → Settings at V2 time; the default level is
"Church-wide only".

## 17. Tests

- **Unit (fixed dates, never today):** `recur.js` (2nd Tuesday through 2027, last Sunday, 31st, 29 Feb,
  UNTIL, COUNT, exceptions, DST weeks in two zones, caps); `copy-year.js` (weekday, date, Easter
  2027 → 2028, flags); `ics.js` writer golden files with hostile text (CRLF, bidi, control characters,
  long multi-byte) and reader with a made-up Google export (overrides, EXDATE, TZID, ATTENDEE dropped,
  CLASS:PRIVATE flagged, limits); `calendarAccess` matrix (each step, deny vs allow, most-generous,
  default level, sensitive excluded from Everything, families, campus step, waiting, guest).
- **API:** a test per event route listed in F1 that a hidden event is 404 and absent; lower roles 403;
  campus-limited accounts; staff and leaders without the editor switch get 403 on every write and can only suggest; suggestions visible only to the suggester and editors; approve/decline notifies; campus-limited editors; `calendar_editor` grant refused for campus-limited admins; private event as Busy;
  notes hidden from non-editors; detail lists only visible calendars; `published` legacy flag rule;
  `calendar_editor` grant refused for campus-limited admins; feed: revoked, unknown, deactivated,
  re-linked, waiting (can't create), sensitive off, per-token 429, ETag; import: preview saves nothing,
  other user's preview 404, UID update without rights skipped; merge moves the new person-keyed rows;
  notices reach the right people only.
- **V2 (Google stand-in):** unshares before writes, ACL reconcile removes a hand-added share, each
  unshare trigger, failed unshare alerts, turn-off, private events pushed only as Busy (and hidden ones not at all), unverified email
  never shared, overrides ignored when `RENDER` is set, key never in output.
- **Releases (fixed clock, never today):** for each path in R1, an unreleased event is absent for
  staff, leaders, editors outside the planning group, volunteers, guests and feeds, and present for
  planners; after the job runs at the release time (church time zone, including a DST-change day) it
  appears by the normal rules everywhere; Release now and Change date; planners lose edit at release
  unless editors; non-planners can't edit or notify; the scheduled announcement is created, moved and
  cancelled correctly; copy-year and import land in the chosen batch; deleting a batch with events asks
  and never makes them live.
- **Phase 0:** stand-in ICS server (test override ignored on a live server): fetch, 304, timeout, too big,
  wrong host and cross-host redirect refused, parse failure keeps the last good copy, a sudden empty
  answer is held, the address never appears in any response, log line or audit row, volunteers and
  leaders get nothing (staff-only default), guests and the member app nothing, repeats expanded.
- **UI:** `npm run test:ui` adds Calendar and Calendar → Settings at phone width; real iPhone and
  Android subscription (QA reports refresh times seen).
- Release checklist applies to PR 1, PR 3 and V2.

## 18. Risks

| Risk | Mitigation |
|---|---|
| Leak through a route that skips the access check | F1: one function, a test per route, review rule |
| Rollback shows hidden events | `published` legacy rule |
| Feed link forwarded | Personal, revocable, last-used, revoke on link changes, sensitive off |
| Google shares outlive access | Unshares first, ACL reconcile, alerts, turn-off |
| Phone lag blamed on the Hub | Honest text; notices; V2 for leaders |
| Recurrence or copy-year mistakes | Pure modules, fixed-date tests, flagged items, previews |
| Import mess | Preview, mapping pass, UID rules, nothing saved until confirmed |
| Scope growth | Five small V1 PRs; rooms and appointment calendars kept for later |
| Migration numbering | Next free at build time, `database-engineer` checks |
| Multi-church | Everything per church is data; templates generic; feed path host-scoped; service-account-per-church note |

## 19. Docs to update with the build

`features.md`, `database.md` (tables, merge list), `api.md` (routes, env vars), `permissions.md` (a
Calendar section with the see order), `security.md` (feeds, token-in-logs, Google), `architecture.md`
(files, job, integration), `roadmap.md` (H10 absorbed), guides (`training-writer`).

---

```
Summary: Revision 5 of the Church calendar plan. Phase 0 answers recorded (secret iCal address in the
  Render env var MB_CALENDAR_SOURCE_URL, read-only, "From Google" visible to staff+ by default and
  changeable). Adds Releases (section 4a): named batches with a release time in the church time zone and
  a planning group of teams who alone see and edit them until release; one unreleased check first in
  calendarAccess covers every path; release job, Release now / Change date, optional scheduled
  announcement, no per-event notices; copy-year and import land in a batch. Column and check in PR 1,
  screens and job in PR 1b; recommend PR 4 next. Not achievable by 15 Dec 2026; Phase 0 covers the gap.
  Phase 0 25-35 h; V1 ~100-135 h; V2 ~40-50 h.
Files: docs/plans/calendar/plan.md
Decisions needed: (owner) eight open questions in section 16 (R1-R4 are about releases)
Next: product-manager check; owner answers; security-specialist reviews section 4a; then Phase 0 build
Evidence: plan only; no code or tests run
```
