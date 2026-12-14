# Merge log: Milestone 1

What was merged into the `milestone-1` integration branch, and why. Merging `milestone-1` into `main`
deploys to production and runs any migrations, so that step needs the owner's explicit approval. The
rules are in [master-product-roadmap.md](master-product-roadmap.md) §2.

| Date | PR | What | Checks before merge | Into |
|---|---|---|---|---|
| 2026-11-25 | #53 | GitHub Actions runs `npm test` on every PR and on pushes to `main` and `milestone-1` | CI green; local `npm test` 42/42 | milestone-1 |
| 2026-11-25 | #49 | Child-safety V1 plan and Subsplash cutover plan (docs only; approves the plan, implements nothing) | CI green; docs link test | milestone-1 |
| 2026-11-25 | #50 | Master roadmap revision 3, feedback record, merge log (docs only) | CI green; docs link test | milestone-1 |
| 2026-11-25 | #51 | Interim privacy fix: leaders no longer get health information, private notes, household notes or pickups on person pages; check-in never sends an adult's health data | CI green; npm test 43/43; test:ui 168/168; browser check; security review: approve, no findings | milestone-1 |
| 2026-11-25 | #52 | Kids' check-in only for paired stations, staff/admins and admin-authorised leaders (interim `checkin_user_ids`); families stay with their campus (unassigned households included on purpose); connect-card messages staff only; automatic leader access audited | CI green; npm test 44/44; test:ui 168/168; browser check; security review: approve with changes, M1 and L1 fixed in the PR with failing-first tests | milestone-1 |
| 2026-11-25 | #54 | Account onboarding: unlinked accounts tell the office (admins notified once a week per account); admins link accounts to people by hand; one person, one account. **Migration 30** (nullable `users.link_requested_at`) | CI green; npm test 45/45; test:ui 168/168; browser checks; security review: approve, L3 fixed | milestone-1 |
| 2026-11-25 | #55 | Feedback: anyone signed in can send feedback from the hub or app; admins triage it (status, admin note, "You said, we did" note); public list of completed items without names. **Migration 31** (`feedback`) | CI green; npm test 46/46; test:ui; browser check; security review: Lows fixed (campus-limited admins, tag campus, no text in push) | milestone-1 |
| 2026-11-25 | #56 | Campus eligibility: per-volunteer serving campuses (none = home campus only); candidates show why someone is ineligible; autofill skips them; manual other-campus assignment needs a confirm. **Migration 32** (`serving_campuses`) | CI green; npm test 48/48; test:ui 168/168; browser check; security review | milestone-1 |
| 2026-11-25 | #57 | Basic small groups with a members-only group chat; contact details staff only; leaders limited to their group's campus, audited, 30 adds a day. **Migration 33** (`groups`, `group_members`, `chats.group_id`) | CI; npm test 56/56; test:ui 174/174; security review 1 High, 3 Medium fixed with failing-first tests; re-review: no High/Medium, 5 of 7 Lows fixed (L2 sign-out streams: resolved by #64, which closes live chat on sign-out; L6 push text untested) | milestone-1 |
| 2026-11-25 | #58 | Scheduling loop: “Remind N who haven’t replied” (leader+, own teams only, 12-hour limit, upcoming services only, audited); Message team links; “Please reply” requests first. **Migration 34** (`assignments.nudged_at`) | CI; npm test 57/57; test:ui 174/174; browser check; security review: no High/Medium, L1 and L2 fixed with failing-first test | milestone-1 |
| 2026-11-25 | #59 | Backup restore drill: `npm run restore -- … --check` (read-only integrity, schema and counts check; never overwrites; 0600; refuses the code folder; hidden password prompt), offline mode `MB_OFFLINE` (no outgoing calls, email kept local, 127.0.0.1 only, no background jobs), `docs/restore-drill.md` | CI green; npm test 58/58; test:ui 174/174; live check that offline mode refuses network connections; security review: 1 High and 3 Medium fixed, all Lows fixed; session-token hashing left for the owner | milestone-1 |
| 2026-11-25 | #61 | Polish from the browser click-through: group finder "Keep typing…" for leaders below three letters; the Remind confirm isn't styled as destructive | CI green; npm test 57/57 (58/58 after merge); test:ui 174/174; Playwright check | milestone-1 |
| 2026-11-25 | #62 | Milestone 1 status table in the master roadmap; merge log (docs only) | Not recorded in the commit | milestone-1 |
| 2026-11-25 | #60 | Basic forms: staff set up forms in the hub (six question types, contact fields, public or signed-in, a person to tell), guests fill them in on a phone; responses staff-only, CSV, done/reopen. **Migration 35** (`forms`, `form_responses`) | CI green; npm test 81/81; test:ui 206/206; security review (1 Medium, 7 Low) fixed, re-review no High/Medium; QA click-through found a blocking Save bug, fixed, second click-through passed | milestone-1 |
| 2026-11-25 | #63 | In-app Help page (hub and member app): short how-tos by role for replying, away dates, scheduling, reminders, team chat, small groups, feedback, check-in access, getting help | CI green; npm test; test:ui; every step checked against the demo UI | milestone-1 |
| 2026-11-25 | #64 | Hashed sign-in session tokens (existing sessions converted at startup and capped to 24 hours); live chat closes on sign-out, deactivate, delete, role/campus/link changes and merges; streams re-check the session and fail closed | CI green; npm test 91/91; test:ui 218/218; security review: no High/Medium, 5 Lows fixed | milestone-1 |
| 2026-11-25 | #65 | Admin-only account linking (no automatic link by email anywhere); one account per person: audit script, 409 on every path, unique index created at startup only when no duplicates (no data changed) | CI green; npm test 105/105; test:ui 218/218; security review: M1 (dialog unlink kept leader access) and 6 Lows fixed; re-review no High/Medium | milestone-1 |
| 2026-11-25 | #66 | Linking follow-ups: check-in tick on link, team-leader rule on create and merge, honest wording about automatic leader access | CI green; npm test 106/106; test:ui 218/218 | milestone-1 |
| 2026-11-25 | #67 | IPv6-aware shared rate limits (/64 and /48), sign-in limiter hardening, code emails only to eligible addresses with a new-accounts cap and no timing tell, Settings → Checks, forms retention recommendation | CI green; npm test 127/127; test:ui 224/224; security review: 3 Medium + 5 Low fixed; re-review: 2 new Medium + 2 Low fixed; final check: no High/Medium, L1 and L2 fixed, L3 (warn-only ceiling for member codes) left to the owner | milestone-1 |
| 2026-11-25 | #68 | Staff beta readiness checklist (`beta-readiness.md`); merge-log rows for #64–#67; roadmap status after the security decisions (docs only) | Not recorded in the commit | milestone-1 |
| 2026-11-25 | #69 | Campus-limited admins: no changes to their own access; manage only accounts at their campuses; never grant admin, Finance, Announcements or wider campuses; team-leader rule never widens; church-wide settings, backups, import and profile fields for unrestricted admins only | CI green; npm test 146/146; test:ui 224/224; independent security review: 1 Medium + 3 Lows fixed, re-review confirms the owner's three requirements met; browser check (desktop and iPhone) passed after one fix | milestone-1 |
| 2026-11-25 | #70 | Beta launch checklist in four stages | CI; docs link check | milestone-1 |
| 2026-11-25 | #71 | Agent team: Product Manager and DevOps Engineer agents; product-innovation becomes read-only research; ownership and hand-off tables in `agent-workflow.md`; roster check in `test/docs.test.js` | CI; agent roster and docs link tests | milestone-1 |
| 2026-11-25 | #72 | Deploy and rollback runbook (`deploy-runbook.md`); status column for the beta checklist; restore drill uses `milestone-1`; tech-debt 12 and 13 | npm test 146/146; test:ui 224/224; migrations 30–35 rehearsed on made-up data | milestone-1 |
| 2026-11-26 | #73 | Roadmap, merge log and owner-decision list brought up to date (docs only) | CI green; npm test 146/146 | milestone-1 |
| 2026-11-26 | #74 | Visual refresh: ivory/charcoal surfaces, Fraunces + Inter (self-hosted, OFL), blue accent, time-of-day greeting; no layout or behaviour changes | CI green; npm test 147/147; test:ui 224/224; light/dark screenshots reviewed | milestone-1 |
| 2026-11-26 | #75 | Demo seed refuses to run on Render, outside `data/`, or over a file not marked as sample data (it could have wiped the production database) | CI green; npm test 151/151; test:ui 224/224 | milestone-1 |
| 2026-11-26 | #76 | QA and security fixes: campus checks on households and pickups (child safety), below-staff may join a family only as a child, household audit, access-dialog campuses, validation, no-access pages, phone layout | CI green; npm test 175/175; test:ui 230/230 (stricter phone width); QA browser re-test; security review H1/M1–M3 fixed | milestone-1 |
| 2026-11-26 | #77 | Leadership preview guide, personal testing checklist, feature inventory (docs only) | CI green; npm test | milestone-1 |

**Migrations waiting for the next deploy:** 30 (`users.link_requested_at`), 31 (`feedback`), 32 (`serving_campuses`), 33 (small groups), 34 (`assignments.nudged_at`), 35 (forms). All additive. They run automatically on
production when `milestone-1` is merged to `main`, which needs the owner's approval; take a backup first.

**Before deploy:** see [beta-readiness.md](beta-readiness.md) §1 (deployment gate) and the [deploy and rollback runbook](deploy-runbook.md). After a rollback to an older release, clear `sessions` and drop the one-account index (after a backup; exact steps in the runbook), and add no migrations to `main` until `milestone-1` is live. Migrations 30–35 rehearsed on made-up data on 2026-11-25 ([rehearsal record](deploy-runbook.md#rehearsal-record)).

**At go-live:** add serving campuses for volunteers who serve at more than one campus (otherwise they are only offered at their home campus).

**Deployed to production:** 26 November 2026, 11:18 AM CT, PR #79 (`main` at `b1099cc`, the tested `milestone-1` release `3e74bbf`): milestone 1, Part A (#81–#84) and Part B (#85, #86, #88–#93); B8 (#87) held back. Migrations 30–35 ran; the one-account index was created (no duplicates; no warning in the log); sessions were hashed. Live in under a minute, start-up log clean. Settings → Checks: "Nothing here blocks real use". Follow-up: `MB_TRUST_PROXY` changed from `1` to `2` on Render the same morning, because with `1` the hub saw Cloudflare's address; with `2` the address matches the visitor's (the Checks page is updated to accept it in the next release). Rollback: none.

**Later deploys on 26 November 2026** (each merged to `main` by the owner after a fresh backup; all live within a minute, Checks clean, no rollback):
- `31d2345` (#99): household save fix, Who's serving "All teams", dropdown pickers.
- `818b290` (#101): app-wide dropdowns, family search by member name, Christmas items and QA fixes, "Can't be reached" with a reason, Find a replacement.
- `ffdeb26` (#104): People page status change, back button that remembers your place, select several to set status or put them in one family.
- `26cc0f1` (#106): floating Select button, families take full rows in Take attendance, confirm before removing an accepted person.
- `7943719` (#109): B8 attendance access switch (migration 36), after a restore drill on real data (`restore-drill.md`).
- `d9ff826` (#112): attendance dashboard, "We've missed…" for all leaders, Home attendance card, the iPhone demo app (`mobile/`).

**Deployed 26 November 2026, about 9:47 PM CT:** PR #119 (`main` at `29b0425`), containing PR #117. Backup taken first (9:45 PM, Google Drive and server). Migrations 37–39 ran; live within a couple of minutes; Settings → Checks: "Nothing here blocks real use". Rollback: none. Contents as described below.

**Contents of that deploy:** PR #117 into `milestone-1`, then `milestone-1` → `main`. The member app polish for the iPhone app (shell awareness, Back and swipe-back, 16px inputs, tap targets, refresh on return), This week card, My info (phone, birthday, an adult's household address, Tell the office), App Builder fixes, Announcement and Link list widgets, the **Edit the app** flag, the empty-families cleanup tool, and Customise Home. Migrations: 37 (accounts on the old `light` default follow the device; This week added once at the top of a saved app layout), 38 (`users.app_editor`, off for everyone: staff without it lose App Builder access until an admin switches it on), 39 (`users.home_layout`). All additive or a one-time update of preferences. Take a backup first. After deploy: switch on Edit the app for anyone who edits the app; rebuild the iPhone app once in Xcode for swipe-back.

**Deployed 26 November 2026, about 11:10 PM CT:** PR #124 (Media rework, YouTube-first: messages playlist, skip words, Needs a look, new Library and edit panel, Mux and Podcast screens removed; plus #121 Media quick fixes). Backup taken first (11:08 PM). No migrations. Live; owner: "it's better". Rollback: none.

**Deployed 27 November 2026, about 12:50 AM CT:** PR #129 (#128: member-app accessibility pass, child-safety V1 release 1 "check-in record" (migration 40), brand colour check, staff guides, UI consistency fixes; #125: Media setup for admins with every campus, three new agents). Merged by the owner. Rollback: none so far.

**Deployed 27 November 2026, about 10:53 AM CT:** PR #135 (#133: hub accessibility polish, the iPhone app's in-app file viewer and permission wording, launch communication drafts, merge log; #134: QA fixes from the #129 regression, the Stations table on phones and long emails wrapping). Merged by the owner. No migrations. Rollback: none so far.

**Deployed 27 November 2026, about 8:46 PM CT:** PR #144. It contained #143 (Bible studies, Hub side: the coordinator flag, approved materials, personal studies, completions on profiles, the Bible studies page; migration 41, additive) and #142 (sign-in leak fixes: the same reply for every wrong code, a fixed amount of password work, limits on code guesses). Merged by the owner after a fresh backup. Rollback: none so far. After deploy: turn on "Bible studies coordinator" for the Bible study team leader.

**Deployed 27 November 2026, about 10:10 PM CT:** PR #150. It carried #147 (hardening from the independent reviews: `/healthz` checks the database, uploads are private and chat and song files are blocked, baseline security headers, a formula guard on the giving CSV, generic push text, fixed login error messages, stale-session clean-up, migration 42 with two indexes) and #149 (polish from the live regression; test sign-in refused in production; privacy page corrected), plus #146 (the demo guide) and #148 (the database-engineer agent). The owner merged it after a fresh backup and set up UptimeRobot on `/healthz`. Rollback: none so far.

**Deployed 27 November 2026, about 11:40 PM CT:** PR #155. It held the fixes from the full system audit:
- #152: phone layout. Repeating services and long tables are stacked on phones, and Settings moved beside the name.
- #153: server fixes. Migration 43 adds four indexes. The reply-link clock, re-scheduling, strict dates and amounts, friendlier errors and the phone check on My info are fixed.
- #154: screen and accessibility fixes, plus the changes the owner approved: merge moves everything, the full gifts CSV, past services can't be deleted, read notifications are cleared after 90 days, and the connect card requires a phone and a campus.

The owner merged it after a fresh backup, and Checks were clean. Rollback: none so far. Follow-up: Feedback was hidden by the new sidebar icons, which #156 fixes in the next deploy. The held child-safety migrations now renumber to 44–48.

**Deployed 28 November 2026, about 3:10 PM CT:** PR #158 (Settings, Help and Feedback as a labelled row under the name; merge log for #155).

**Deployed 28 November 2026, evening CT:** PR #165. It held:
- #159: the church logo in the sidebar corner.
- #160: leadership notes with real costs and lighter discipleship wording.
- #161: Tuesday polish. Take attendance shows today first with the campus and a "Now" tag; the reply card has Accept and Can't make it buttons; a "New" pill on roll call; the sign-in page puts email first and adds Show password; three Help how-tos.
- #164: QA fixes. A Finance-only person picker (`GET /finance/people`); phone layouts for the batch editor and the chat emoji strip; Undo when removing a group member; clearer statement wording; No access on Media; wording fixes.

No migrations. The owner merged it after a fresh backup; Checks were clean. Rollback: none so far.

**Deployed 28 November 2026, about 9:40 PM CT:** PR #173. It held:
- #168: Courses (built as Classes): sessions with make-ups, watch-to-the-end videos and quizzes, My courses in the app, a per-church name, and the Course managers switch (campus-scoped, audited, removed with the switch). Migration 44.
- #169: Life groups: a per-church name for groups and the Life groups team switch (no self-add, other-campus contact details hidden, church-wide groups for the whole team). Migration 45.
- #171: `/healthz` fails only when the database is older than the code, so later rollbacks pass Render's health check; runbook steps for rolling back past migration 44.
- Docs: #170 (website builder plan), #167 (website designer agent), #166 (merge log).

The owner merged it after a fresh backup; Render showed Live and Checks were clean. Rollback: none so far. After deploy: set the groups name to Life group / Life groups in Settings → Church; grant the Life groups team and Course managers switches.

**Deployed 29 November 2026, evening CT:** PR #181. It held:
- #176: group types (a per-church list, e.g. Serve, Growth, Social) and a church-written groups description. Migration 46.
- Website builder W1–W3 and polish (#172, #177, #179, #180): the "Edit the website" switch (campus-limited admins need it), pages, starter pages, a private draft preview, and the visual editor in a sandboxed frame. Not public yet. Migrations 47 and 48. Each step security-reviewed with findings fixed; the art director rated the editor ready on a laptop.
- #178: review follow-ups (revoked course completions can be re-earned, finished notice after commit, unlinked Course managers out of campus-limited admins' reach).
- #175 (art-director agent) and #174 (merge log): agent setup and docs only.

The owner merged it after a fresh backup; Render showed Live and Checks were clean. Rollback: none so far. Check-in service worker cache now v6. After deploy: set Kinds of groups to Serve, Growth, Social, paste the groups description, and give each Life group its type.

**Deployed 30 November 2026, morning CT:** PR #186. It held:
- #184: the new sidebar. A short top level (Home, My schedule, Chat, Tasks, then People, Sundays, Grow, Outreach, Online, Giving); opening an area swaps the sidebar to its pages with "← All" to go back; the phone More sheet is grouped the same way. Permissions unchanged.
- Docs only: #183 and #185 (website builder rework plan and owner decisions), #182 (merge log).

No migrations. The owner merged it after a fresh backup; Render showed Live and Checks were clean. Rollback: none so far.

**Deployed 30 November 2026, 9:47 AM CT:** PR #195. It held:
- #191: Home "Your church at a glance" cards (flag holders see their area's card; giving stays church-wide).
- #189: serving rules per team (e.g. "Worship on 3rd Sundays only"), with a per-team self-service switch. Migration 49.
- #162: two campuses: bulk serving campuses, one-tap add, roll call searches the whole church.
- #190: public demo mode (`MB_PUBLIC_DEMO=1`), for a separate free Render service only; never set on the live Hub.
- Website rework R1–R4: #193 (Website space and Overview), #196 (Pages screen with menu folders), #197 (full-screen page editor), #198 (floating toolbars, Blocks drawer, Sections gallery, Page settings).
- Docs only: #188 (serving rules plan), #187 (merge log).

Migration 49. The owner merged it after a fresh backup; Render showed Live and Checks were all green. Rollback: none so far.

**Deployed 30 November 2026, 10:41 AM CT:** PR #202. It held:
- #199: website rework R5. Drag and drop for sections and blocks, "+" insertion points, typing straight onto the page (bold, italic, links, lists), and spoken announcements. It had security, accessibility and art-director reviews, and the fixes are included.
- #192: sign-in can no longer redirect off-site through the `next=` link.
- #201: when someone leaves a team, their serving rule for that team is deleted.
- #203: the public demo gets a "Switch role" menu, and "Pastor (admin)" now reads "Admin". The live Hub never loads it.
- Docs only: #200 (merge log).

No migrations. The owner merged it after a fresh backup; Render showed Live and Checks were all green. Rollback: none so far.

Held: #194 (Bible study sessions, migration 50; owner decisions given 30 Nov, being finished) and #163 (the Mux and YouTube archive; 49 is shipped and 50 is taken by #194, so it becomes 51). The held child-safety stack renumbers after it.

**Deployed 1 December 2026, 4:31 PM CT:** PR #221 (`release/2026-12-01b`; it replaced #211 because the owner chose one deploy). It held:
- Approved on the preview on 30 Nov: #206 (Home redesign and the Away page), #194 (Bible study sessions, migration 50), #209 (Bible studies "Share a summary"), #207 (video views and Media stats, migration 51), #205 (profile "Teams and serving"), #208 (My profile and a Home link in sidebar areas).
- Overnight on 1 Dec:
  - #212: security audit fixes (push off on sign-out and deactivate, chat upload limit and clean-up, shared-email gifts, audit gaps, no guest names on lock screens, church name from Settings, large imports).
  - #213: fixes from the every-role test pass.
  - #215: leaving a slow page no longer overwrites the next page's header.
  - #216: design and usability fixes (dialogs close on page change, one No access screen, 44px phone targets).
  - #219: switches no longer squashed (found by the owner on the preview).
  - #214: only leaders and up manage group chat members.
  - #217: website step 6, photos (migration 52).
  - #218: website step 7, site settings.
- Docs only: #220 (the owner approved keeping the website photo signing key in `settings`).

Migrations 50, 51 and 52. The owner merged it after a fresh backup; Render showed Live and Checks were all green. Rollback: none so far.

Next: the sign-up change (audit M4: accounts waiting until staff link or confirm them, owner chose option (a)) is being built for the next deploy. #163 (Mux and YouTube archive) is still held and now needs migration 53 or later.

**Deployed 1 December 2026, 5:53 PM CT:** PR #225 (`release/2026-12-01c`). It held:
- #224: new and unconfirmed accounts see only public things until staff confirm them, or an admin links them (audit M4). Settings → Checks counts waiting accounts. Owner decision: any staff member can confirm a self sign-up.
- #223: the iPhone app is ready for TestFlight (beta bundle id, `mobile/TESTFLIGHT.md`). The owner uploaded build 1.0 (1) the same evening and installed it through internal testing.
- Docs only: #222 (merge log).

No migrations. The owner merged it after a fresh backup; Render showed Live and Checks reported "Nothing here blocks real use" (sign-in set to "directory" on purpose). Rollback: none so far.

**Deployed 1 December 2026, 9:43 PM CT:** PR #230 (`release/2026-12-02`, `main` at `854d930`). It held:
- #227: light/dark is chosen per device (default "Match my device") and no longer copied across the account.
- #229: pages, scripts and styles are served with `Cache-Control: no-cache`, so a browser can't keep an old `app.js` next to a new `theme.js` (the cause of light/dark reverting).
- #228: App sign-ups as cards on a phone; the lone Give tile on member Home is a compact row.
- Docs only: #226 (merge log).

No migrations (schema stays at 52). The owner merged it after a fresh backup; Render showed Live and Checks reported nothing wrong. The owner confirmed light/dark now stays per device on their phone and laptop. Rollback: none so far.

**Deployed 2 December 2026, 2:50 PM CT:** PR #240 (`release/2026-12-02b`, `main` at `30e8d8e`). It held:
- #233 and #241: member app redesign A, phase 1 (tabs with Give in the middle, new Home, leader cards, Customise Home, simpler App Builder); "Needs your attention" left off the standard Home (owner feedback).
- #242: staff cards on the app Home (Last Sunday, Bible studies, Life groups; staff and admin only) and editable Quick links (2 to 6 tiles), plus a small Groups screen.
- #231: in-app Delete my account request (Apple 5.1.1(v)).
- #236: Calendar Phase 0, a read-only copy of the church's Google calendar (off until `MB_CALENDAR_SOURCE_URL` is set).
- #234 and #239: website step 8 controls, with the Theme screen hidden until the new design gallery.
- #238: brand palette (optional extra colours in Settings; Hub and app still use the primary).
- #235 and #237: demo only (Switch role stays in the app; Visitor and Waiting account).
- Docs only: #232 (merge log).

Migrations 53 (`users.deletion_requested_at`), 54 (`users.app_layout`, and leader cards and Quick links added once to a saved Home layout) and 55 (`calendar_sources`, `calendar_source_events`), all additive. The owner merged it after a fresh backup; Render showed Live and Settings → Checks reported everything good. Rollback: none so far.

**Deployed 2 December 2026, 4:01 PM CT:** PR #247 (`release/2026-12-02c`, `main` at `ca738da`). It held:
- #246: the member app fits small phones and larger text (date, greeting, quick tiles, service rows, visitor Welcome card, Quick links grid), after beta tester and owner feedback.
- #243: Media reads the whole messages playlist on each check (with the API key), so new videos at the end of a long playlist are found.
- #245: migration 56, the staff cards added once to the church's saved member-app Home.
- Docs only: #244 (merge log).

Migration 56 (a one-time layout update, no schema change). The owner merged it after a fresh backup; Render showed Live and Settings → Checks was good. Rollback: none so far.

**Deployed 2 December 2026, 4:33 PM CT:** PR #250 (`release/2026-12-02d`, `main` at `26759e4`). It held #249: Hub pages opened from the member app show "Back to the app", and the Hub's Home returns to the app (beta tester feedback); and docs only #248 (merge log). No migrations. The owner merged it; Render showed Live and Settings → Checks was good. Rollback: none so far.

**Deployed 2 December 2026, 10:26 PM CT:** PR #253 (`release/2026-12-02e`, `main` at `b8ff2de`). It held #252 (pull down to refresh; Take attendance inside the app), #254 (who sees each App Builder card, tile and link, by level), #255 (My teams and People lookup inside the app; `GET /people/:id/groups`; team colour check on PATCH) and docs only #251. No migrations. The owner merged it; Settings → Checks after this deploy was not reported at the time (to confirm). Rollback: none so far.

**Deployed 13 December 2026, about 10:40 PM CT:** PR #259 (`release/2026-12-14a`, `main` at `12ba74d`). It held #257 (Hub calendar: calendars and see-rules, events with repeats, private Busy events, cancel and duplicate, the admin-granted Calendar editor switch, suggestions; team leaders now see Calendar in the menu) and #258 (hidden releases with a planning group and a release job; only admins change who is on a planning team). Migrations 57 and 58 (add only). The owner backed up and merged it; Settings → Checks after this deploy: to confirm. The 2027 release on 15 December is not needed this year (owner), so no release batch was made. Rollback: none so far.

**Open owner decisions:** kept in one place, [master roadmap §13](master-product-roadmap.md#13-decisions-and-facts-needed-before-implementation).
