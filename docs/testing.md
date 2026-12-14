# Testing

How the hub is tested and what "tested" means here. The QA Engineer owns this page.

**Rule: a feature is "passing" only when it was actually run and observed working.** Say exactly
what was run, as whom, at what size, and what was seen. "Should work" is not a result.

## Layers

| Layer | Tool | Command | What it covers |
|---|---|---|---|
| API end-to-end | `node:test`, in-memory SQLite, stand-in servers for Google/Stripe/Daily/YouTube/Mux | `npm test` | Every area's routes, permissions, workflows, background jobs called directly. `test/api.test.js`, `test/forms.test.js` (own app per test), `test/studies.test.js` (Bible studies, with a fixed clock), `test/audit-fixes.test.js` (the weekly audit's server fixes; the reply-link clock is injected through `createApp({ now })`), `test/migration-43-indexes.test.js` (`EXPLAIN QUERY PLAN` shows each slow lookup uses its index) |
| Shared rules | `node:test` | `npm test` | Check-in room rules (`test/rules.test.js`), service worker (`test/sw.test.js`), the website builder’s registry, validator and renderer (`test/website-r5.test.js` for R5: move rules, drop targets, the “+” points, the typing-message validator with hostile input, paste cleaning, undo grouping and the frame protocol; `test/website-registry.test.js`: link table, limits, XSS in every kind of text, heading order, default theme contrast), its page API and preview (`test/website-pages.test.js`: 401/403 on every route, `x-mb`, address rules, soft delete, draft conflicts, preview headers) the page editor’s logic (`test/website-editor.test.js`: every change as a pure function, undo history, autosave rules, the text-box form, the words the panel uses, a scan that the editor trusts nothing from its frame, and the R3 shell: the Screen switch’s sizes, the Pages drawer and outline markup (escaping, one current page, Move buttons on every row), the rail and top bar, the Edit text list, and source checks that the Hub steps aside and Escape closes the innermost thing first) the Edit the website switch (`test/website-switch.test.js`) and the Website Pages screen (`test/website-menu.test.js`: 401/403 on the menu routes, `x-mb`, the menu check (unknown, Home, repeated, nested, unnamed, too long, over the limits), reorder, duplicate (addresses, Home, deleted), delete and restore against the menu, the audit lines, the version check (409), folder names that aren’t text, the settings audit keys, and the move rules the screen shares in `public/js/website/menu-ops.js`) the Website space (`test/website-overview.test.js`: who may open the Overview data, its shape and the last-saved name, the Plan your visit check, deleted and published counts, the embedded preview’s headers, the menu, the phone dropdown and the search entries) |
| Browser smoke / regression | Playwright (installed globally, not a project dependency) | `npm run test:ui` | Every main hub and member app page (including Help, `#/help`, in both) as admin, campus staff and volunteer, at desktop (1360px) and phone (390px): script errors, server errors, error screens, sideways scrolling, plus a screenshot of each. Report and screenshots in `data/ui-smoke/` (git-ignored; `UI_SMOKE_OUT=<folder>` saves them elsewhere). `--only=website` runs just the Website checks as the admin: the Images screen, uploads and what is refused, the photo drawer, and photos on a page in the editor (light and dark screenshots). A slow Classes load followed by a move to Bible studies must leave the studies header intact (guards the stale-page pattern; source scan in `test/page-chrome.test.js`) |
| Workflow checks | Playwright scripts or by hand | — | The workflows below, for features that changed |
| CI | GitHub Actions (`.github/workflows/test.yml`) | automatic | `npm test` on every pull request and push to `main` |

Installing Playwright once on a computer (free): `npm i -g playwright && npx playwright install
chromium`. Claude Code's cloud sessions already have it.

## Writing API tests

- Add to `test/api.test.js` (one `test()` per area/workflow) using the `api(role, method, url, body)`
  helper and the `admin`, `north` (campus-limited staff) and `vol` accounts.
- Test the workflow, not just one call: create → act → check what others now see.
- Test permissions every time: a lower role gets 403; the campus-limited account can't see the
  other campus.
- Outside services: a local `http.createServer` stand-in plus the `MB_*_API` override; restore
  env vars in `t.after`.
- **Fixed clock (when a test needs a particular date or time):** `mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-02-21T15:30:00Z') })`
  from `node:test`, at the top of `before`, **before any session or pairing is made**; `mock.timers.reset()` in `after`; move it with
  `mock.timers.setTime(...)` (for the next day, or a time-zone edge) and put it back in a `finally`. Only `Date` is mocked, so the
  HTTP stack and timers keep working. Example: `test/checkin-record.test.js`.
- **Dates:** never assume today's date (tests run on any day). Build dates relative to now
  (`nextSunday()`, `addDays()`), and make assertions that hold on any date, including month
  boundaries. A test that depends on the calendar is a bug.
- Background jobs: call them directly (`sendReminders(db)`, `muxTick(db)`); if a request already
  started one, await it, then call again.

## Core workflows (regression checklist)

Run the affected ones for every change, and all of them before a significant release.

| # | Workflow | Who | Must see |
|---|---|---|---|
| 1 | Add a person, then a family with children (allergies) | Staff | Person and household saved; kids show in check-in with allergy |
| 2 | Merge a duplicate person | Admin | One record left, history kept |
| 3 | Add someone to a team and position | Leader | Roster updated; team chat membership follows |
| 4 | Create a repeating service and an order of service from a template | Staff | Services appear on the calendar; plan filled |
| 5 | Schedule a volunteer, send requests, accept and decline; remind those who haven’t replied | Leader → volunteer | Push/inbox; decline reaches leader; reminders skip accepted/declined/unsent and repeat only after 12 hours; conflicts and away dates respected |
| 6 | Roll call and kids' check-in/out (also from a paired station) | Leader / station | Attendance recorded; name tags; check-out by code |
| 6a | Take attendance on a phone: pick a service, mark names and a family, add a guest and a child, enter a headcount; try a person page, People and Schedule by URL | Volunteer with the Attendance switch | Attendance saved and audited when late; every other page refused; kids' check-in still refused (`test/attendance-access.test.js`) |
| 7 | Create an event with sign-up questions (and a paid one) | Staff → guest | Event in app calendar; sign-up recorded; capacity honoured |
| 8 | Send an announcement (now and scheduled) | Announcements flag | Inbox + push; guests get push; audience respected |
| 9 | Chat: team chat, group, reply, mention, file, task card | Volunteer / leader | Live updates; unread counts; only members see it |
| 10 | Tasks: assign, remind, complete, repeat | Volunteer / leader | Notifications; next repeat created |
| 11 | Give online (one-time, recurring) and record a cash batch | Guest / Finance | Gift recorded; statements; non-Finance accounts see nothing |
| 12 | App Builder: add a card, change its width, Publish, swap a tab onto the bar | Admin, or staff with Edit the app | Publish shows the count; the member app shows the change; guests too |
| 12b | Customise Home: hide a card, reload, sign in on another device | Any signed-in member | The card stays hidden on every device; “Use the church’s layout” brings it back |
| 13 | Media: new video arrives, edit title/trim, watch in app | Staff → member | Trimmed playback; library filters |
| 14 | Sign in by Google / email code / password; sign out | Anyone | Correct role and campuses; policy respected |
| 15 | Permissions sweep | Volunteer, campus staff | Staff-only pages refused; other campus invisible (`npm run test:ui` covers page level) |
| 16a | Bible studies: a coordinator adds a material, starts a study for a request, a teacher updates lesson and marks a student finished, the coordinator undoes it, history is added on a profile and imported from a CSV | Admin, coordinator, teacher, student | Every role's edges, contact consent, completions outliving a study, notices without names (`test/studies.test.js`; `npm run test:ui` covers `/studies`, its tabs and the person card) |
| 18 | Two-step sign-in: an admin or Finance account signs in with a password, is held until the second step, chooses email or the app, sets it up (emailed code; or key, QR, backup codes), then signs in with a code; the rollout switch (off by default); changing method; app people get an emailed code when `MB_MFA_KEY` is unusable; an admin resets someone; a lost phone | Admin, Finance, staff | Held until the step (once the switch is on or they set it up), never for staff or volunteers without Finance, codes can't be reused, expire at 10 minutes, are tied to the asking session, 5 wrong tries lock and 3 sends per 15 minutes, resets are audited by ids, test sign-in and the demo are exempt (`test/two-step.test.js`, `test/qr.test.js`; `npm run test:ui` walks both methods and the Settings switch at desktop and phone, with `MB_MFA_KEY` set for the whole run and the emailed code read from the server's printed email) |
| 17 | Build a course (session with make-up, a YouTube video, a quiz), enrol people, name a manager, take attendance, mark someone absent and finish the make-up on a phone | Staff → manager → member | Make-up hidden until absent or the date passes; right answers never shown to members or managers; completion notice once; manager sees only their class (`test/classes.test.js`; `npm run test:ui` visits the pages with demo data) |
| 16 | Set up a form (questions, campus, who's told), copy its link, fill it in on a phone as a guest, read and finish the response, export CSV | Staff → guest | Response listed with answers; notice has no answer text; CSV opens with formulas defused; a signed-in form asks a guest to sign in; campus-limited staff don't see other campuses' responses (`test/forms.test.js`; `npm run test:ui` covers `/forms` pages and `/app/#/form/volunteer-interest` on a phone) |

`test/qa-pass.test.js` (pre-demo QA pass) covers team-leader access following the roster, campus-limited admins, email reply links, reminder timing, small-group chat privacy and campus edges. It also covers the fixed QA findings (household campus checks, account campus choices, person validation, check-in setup campuses, month autofill in a fixed far-future month). A test marked `todo` asserts the safe behaviour for a known open bug: it fails without failing the run, so turn `todo` off when the bug is fixed. None are open now.

Campus eligibility tests (`campus eligibility:` in `test/api.test.js`) build two campuses, a church-wide
team and volunteers with a home campus, a list and no campus at all. Dates come from `nextSunday()`.

## Calendar (Phase 0)

`test/calendar-ics.test.js` (time zones, the golden Google export in `test/fixtures/calendar/`, hostile and oversized input, repeat rules, all with fixed dates) and `test/calendar-google.test.js` (a stand-in Google server: fetch, 304, timeout, too big, wrong host, cross-host redirect, failures keep the copy, empty answer held, test override ignored on a live server, permission matrix, GET only, and a search of every response, log line and table for the secret address). The clock is `createApp({ now })`. `npm run test:ui` adds the Calendar page (month, list, Settings, light and dark, phone and desktop) against a local fake iCal server.

## Calendar (V1 PR 1)

`test/calendar-hub.test.js` (fixed dates in 2027 and 2099, a fixed `now`, never today): the Calendar editor switch (only church-wide admins grant it, audited, a campus-limited admin refused); who adds events (admin, editor, a volunteer editor yes; staff, leader, volunteer, waiting 403, guest 401, no `x-mb` 403); the see order for public, members and team calendars across guest, waiting, volunteer, team member, parent, staff, editors and admins; drafts and the legacy `published` flag (including a calendar changing audience); cancel and reinstate; private events (Busy, hidden, named people, another editor); repeats (second Tuesday, one date, cancel one date, this and following, weekly days, count, the five-year stop); duplicate and delete; suggestions (who may, what is stripped, who sees them, approve, decline, notices, 20 a day, the role setting); campus-limited editors and admins; calendars (create, rules, archive, campus limits, audit); an **unreleased event is absent on every path** (calendar list and detail, the app's `/events` and `/events/:id`, `/admin/events*`, sign-ups and their CSV, search, Home counts, edit, duplicate, delete) for guests, waiting accounts, volunteers, leaders, staff, editors outside the planning group and campus-limited admins, and present for a planning-group member and a church-wide admin, and for everyone by the normal rules after release; the old events routes still work. `test/fixtures/undo-57.js` undoes migration 57 for the older migration-replay tests.

`test/calendar-releases.test.js` (fixed injected clock, the church's zone, a DST day): who makes a batch and the defaults (R1 off unless ticked, R2 Pastoral/Operations/Strategic, per-release change); planners who aren't editors edit only their batch, can't set editor-only fields or go live early; every path (calendar list and detail, `/events`, `/events/:id`, `/admin/events*`, sign-ups, CSV, search, Home counts) is empty for guests, waiting accounts, volunteers, leaders, staff, editors outside the group and campus-limited admins before the release; the job releases nothing a minute early and everything at the minute (15:00 UTC on the day the clocks change, 16:00 UTC in December), then the normal rules apply and planners go view-only; Release now, Change date (moves the announcement), the announcement tick, deleting with events (asks, moves or deletes, never goes live), the day-before reminder once, and the defaults.

## Mobile and browser checks

- `npm run test:ui` must pass (it fails on any sideways scroll at 390px, measured against the real 390px width, because on a phone `innerWidth` grows to fit wide content and would hide it).
- Look at the phone screenshots of changed pages: tap targets, text wrapping, bottom bars.
- For member app changes, also check light and dark theme.
- Real-device checks the automated run can't do (note them in the PR as "not tested" if skipped):
  push notifications on iPhone (home screen app) and Android, camera/photo upload, name-tag
  printing, Stripe Apple Pay/Google Pay, Mux playback on iOS.

## Reporting a bug

Title · where (page/route, file:line if known) · who (role, campus) · steps · expected · actual ·
screenshot or test output · severity (blocks church use / annoying / cosmetic). Unfixed bugs go in
[tech-debt.md](tech-debt.md).
